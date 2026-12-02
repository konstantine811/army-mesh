import React from 'react';
import { create } from '@bufbuild/protobuf';
import { createRoot } from 'react-dom/client';
import { MeshDevice, Types, Protobuf } from '@meshtastic/core';
import { openSerialTransport } from './serial-transport';
import { requestUsbPort, usbSupported, nativeUsb, type UsbPort } from './usb-port';
import { formatRoutingError, channelKeyMark, type RadioSettings } from './mesh-diagnostics';
import { regionOptions, writeRegion } from './radio-region';
import { hasPublicKey, publishOwnNodeInfo, isBroadcastAckMissing } from './node-info';
import { HISTORY_LIMIT, loadHistory, saveHistory, mergeHistory, readKey } from './chat-history';
import { NetworkView } from './network-view';
import type { RadioReception } from './network-model';
import { Messenger } from './messenger';
import { conversationKey, type ChatMessage } from './chat-model';
import './style.css';

const androidApkUrl = import.meta.env.VITE_ANDROID_APK_URL?.trim() || '/downloads/army-mesh-0.7.1-debug.apk';

type Status = 'idle' | 'selecting' | 'opening' | 'reading' | 'connected' | 'closing' | 'error';
const labels: Record<Status, string> = { idle: 'Не підключено', selecting: 'Вибір порту', opening: 'Відкриття USB', reading: 'Читання вузла', connected: 'Підключено', closing: 'Відключення', error: 'Помилка з’єднання' };

type Message = ChatMessage;
const nodeId = (num: number) => `!${num.toString(16).padStart(8, '0')}`;
const textBytes = (text: string) => new TextEncoder().encode(text).length;

function App() {
  const [chatRequest, setChatRequest] = React.useState(0);
  const [view, setView] = React.useState<'chat' | 'network'>('chat');
  const [receptions, setReceptions] = React.useState<Record<number, RadioReception>>({});
  const [status, setStatus] = React.useState<Status>('idle');
  const [node, setNode] = React.useState<Protobuf.Mesh.NodeInfo>();
  const [localNodeNum, setLocalNodeNum] = React.useState<number>();
  const [knownNodes, setKnownNodes] = React.useState<Protobuf.Mesh.NodeInfo[]>([]);
  const [radio, setRadio] = React.useState<RadioSettings>();
  const [targetRegion, setTargetRegion] = React.useState(14);
  const [savingRegion, setSavingRegion] = React.useState(false);
  const [regionResult, setRegionResult] = React.useState('');
  const regionBusy = React.useRef(false);
  const [configured, setConfigured] = React.useState(false);
  const [receivedPackets, setReceivedPackets] = React.useState(0);
  const [keyMarks, setKeyMarks] = React.useState<Record<number, string>>({});
  const [channels, setChannels] = React.useState<Protobuf.Channel.Channel[]>([]);
  const [messages, setMessages] = React.useState<Message[]>([]);
  const [historyError, setHistoryError] = React.useState('');
  React.useEffect(() => {
    if (localNodeNum === undefined) return;
    try { saveHistory(localStorage, localNodeNum, messages); setHistoryError(''); }
    catch { setHistoryError('Історію не вдалося зберегти на цьому пристрої. Нові повідомлення залишаються лише в поточному вікні.'); }
  }, [messages, localNodeNum]);
  const [destination, setDestination] = React.useState('broadcast');
  const [channel, setChannel] = React.useState(0);
  const [drafts, setDrafts] = React.useState<Record<string, string>>({});
  const draftKey = conversationKey(destination, channel);
  const draft = drafts[draftKey] || '';
  const setDraft = (value: string) => setDrafts(items => ({ ...items, [draftKey]: value }));
  const [sending, setSending] = React.useState(false);
  const [publishingInfo, setPublishingInfo] = React.useState(false);
  const [nodeInfoResult, setNodeInfoResult] = React.useState('');
  const nodeInfoBusy = React.useRef(false);
  const [sendError, setSendError] = React.useState('');
  React.useEffect(() => {
    let stale = false;
    void Promise.all(channels.map(async item => [item.index,
      item.role === 2 && !item.settings?.psk?.length ? 'Успадковує ключ основного каналу' : await channelKeyMark(item.settings?.psk),
    ] as const)).then(entries => { if (!stale) setKeyMarks(Object.fromEntries(entries)); }).catch(() => {
      if (!stale) setKeyMarks({});
    });
    return () => { stale = true; };
  }, [channels]);
  const sendBusy = React.useRef(false);
  const [error, setError] = React.useState('');
  const [portInfo, setPortInfo] = React.useState('Порт ще не вибрано');
  const session = React.useRef<{ device?: MeshDevice; transport?: Types.Transport; port?: UsbPort; timer?: ReturnType<typeof setTimeout>; stop: (() => void)[] }>({ stop: [] });
  const busy = React.useRef(false);
  const supported = usbSupported;
  const clearTimer = () => { clearTimeout(session.current.timer); };
  async function release() {
    clearTimer();
    const current = session.current;
    if (regionBusy.current) setRegionResult('USB-з’єднання закрито під час запису. Перепідключіть прилад і перевірте фактичний регіон у діагностиці.');
    if (nodeInfoBusy.current) setNodeInfoResult('З’єднання закрито; отримання даних іншим вузлом невідоме.');
    nodeInfoBusy.current = false; setPublishingInfo(false);
    regionBusy.current = false; setSavingRegion(false);
    sendBusy.current = false; setSending(false); setConfigured(false);
    setMessages(items => items.map(item => item.result === 'Очікуємо підтвердження…' ? { ...item, result: 'З’єднання закрито; результат невідомий' } : item));
    current.stop.forEach(stop => stop());
    session.current = { stop: [] };
    if (current.transport) {
      // A pending SDK write may still hold its writer lock. Always close both pipes.
      await current.device?.disconnect().catch(() => {});
      await current.transport.disconnect();
    } else if (current.port?.readable) await current.port.close();
  }
  React.useEffect(() => () => { void release().catch(console.error); }, []);

  async function connect() {
    if (busy.current) return;
    busy.current = true;
    setRegionResult(''); setNodeInfoResult(''); setTargetRegion(14);
    setReceptions({}); setRadio(undefined); setConfigured(false); setReceivedPackets(0); setKeyMarks({});
    setKnownNodes([]); setChannels([]); setMessages([]); setDrafts({}); setDestination('broadcast'); setChannel(0); setSendError('');
    setError(''); setNode(undefined); setLocalNodeNum(undefined); setPortInfo('Порт ще не вибрано'); setStatus('selecting');
    try {
      // Keep requestPort directly in the click gesture: Chrome requires user activation.
      const port = await requestUsbPort();
      session.current.port = port;
      const info = port.getInfo();
      setPortInfo(info.usbVendorId === undefined ? 'USB Serial' : `USB ${info.usbVendorId.toString(16).padStart(4, '0')}:${(info.usbProductId ?? 0).toString(16).padStart(4, '0')}`);
      setStatus('opening');
      const transport = await openSerialTransport(port);
      session.current.transport = transport;
      const device = new MeshDevice(transport);
      session.current.device = device;
      let localNum: number | undefined;
      let historyLoaded = false;
      const nodes = new Map<number, Protobuf.Mesh.NodeInfo>();
      const update = () => {
        const local = localNum === undefined ? undefined : nodes.get(localNum);
        if (local?.user && (local.user.longName || local.user.shortName)) {
          clearTimer(); setNode(local); setStatus('connected');
        }
      };
      session.current.stop.push(device.events.onMyNodeInfo.subscribe((info: Protobuf.Mesh.MyNodeInfo) => { localNum = info.myNodeNum;
        if (!historyLoaded) {
          historyLoaded = true;
          try { const saved = loadHistory(localStorage, info.myNodeNum); setMessages(items => mergeHistory(saved, items)); }
          catch { setHistoryError('Не вдалося прочитати збережену історію на цьому пристрої.'); }
        }
        setLocalNodeNum(localNum); update(); }));
      session.current.stop.push(device.events.onNodeInfoPacket.subscribe((info: Protobuf.Mesh.NodeInfo) => { nodes.set(info.num, info); setKnownNodes([...nodes.values()]); update(); }));
      session.current.stop.push(device.events.onDeviceStatus.subscribe((state: Types.DeviceStatusEnum) => {
        if (state === Types.DeviceStatusEnum.DeviceConfigured) setConfigured(true);
        if (state === Types.DeviceStatusEnum.DeviceDisconnected) {
          clearTimer(); setNode(undefined); setStatus('idle'); setError('USB-з’єднання втрачено. Перевірте кабель і підключіться знову.');
          void release().catch(console.error);
        }
      }));
      session.current.stop.push(device.events.onConfigPacket.subscribe((config: Protobuf.Config.Config) => {
        if (config.payloadVariant.case === 'lora') setRadio(config.payloadVariant.value as RadioSettings);
      }));
      session.current.stop.push(device.events.onMeshPacket.subscribe((packet: Protobuf.Mesh.MeshPacket) => {
        if (localNum !== undefined && packet.from !== localNum) {
          setReceivedPackets(count => count + 1);
          const existing = nodes.get(packet.from) || create(Protobuf.Mesh.NodeInfoSchema, { num: packet.from });
          if (packet.from > 0 && packet.from !== 0xffffffff) {
            nodes.set(packet.from, { ...existing, lastHeard: Math.max(existing.lastHeard, packet.rxTime || 0), viaMqtt: packet.viaMqtt }); setKnownNodes([...nodes.values()]);
            setReceptions(items => ({ ...items, [packet.from]: { rssi: packet.rxRssi < 0 && !packet.viaMqtt ? packet.rxRssi : undefined, snr: packet.rxRssi < 0 && !packet.viaMqtt ? packet.rxSnr : undefined, time: packet.rxTime, viaMqtt: packet.viaMqtt } }));
          }
        }
      }));
      session.current.stop.push(device.events.onChannelPacket.subscribe((info: Protobuf.Channel.Channel) => {
        setChannels(items => [...items.filter(item => item.index !== info.index), info].sort((a, b) => a.index - b.index));
      }));
      session.current.stop.push(device.events.onUserPacket.subscribe((packet: Types.PacketMetadata<Protobuf.Mesh.User>) => {
        const existing = nodes.get(packet.from);
        const base = existing || create(Protobuf.Mesh.NodeInfoSchema, { num: packet.from });
        const updated = { ...base, user: packet.data };
        if (!existing && packet.rxTime.getTime() > 0) updated.lastHeard = Math.floor(packet.rxTime.getTime() / 1000);
        nodes.set(packet.from, updated);
        setKnownNodes([...nodes.values()]); update();
      }));
      session.current.stop.push(device.events.onPositionPacket.subscribe((packet: Types.PacketMetadata<Protobuf.Mesh.Position>) => {
        const existing = nodes.get(packet.from) || create(Protobuf.Mesh.NodeInfoSchema, { num: packet.from });
        nodes.set(packet.from, { ...existing, position: packet.data });
        setKnownNodes([...nodes.values()]); update();
      }));
      session.current.stop.push(device.events.onMessagePacket.subscribe((packet: Types.PacketMetadata<string>) => {
        // sendText emits a local echo before any radio acknowledgement.
        if (packet.from === localNum) return;
        setMessages(items => items.some(item => item.id === packet.id && item.from === packet.from) ? items : [...items, {
          key: `${packet.from}:${packet.id}`, id: packet.id, from: packet.from, to: packet.to,
          channel: packet.channel, text: packet.data, time: packet.rxTime.getTime() > 0 ? packet.rxTime : new Date(), outgoing: false, result: 'Отримано',
        }].slice(-HISTORY_LIMIT));
      }));
      setStatus('reading');
      session.current.timer = setTimeout(() => {
        setError('За 20 секунд назва вузла не надійшла. Перевірте прошивку Meshtastic і повторіть підключення.');
        setStatus('error'); setNode(undefined);
        void release().catch(console.error);
      }, 20000);
      // The SDK waits for a queue acknowledgement even after node data arrives.
      // Do not hold the UI lock while waiting; ignore results from closed sessions.
      void device.configure().catch(cause => {
        if (session.current.device !== device) return;
        setError(`Не вдалося прочитати пристрій: ${String(cause)}`);
        setStatus('error'); setNode(undefined);
        void release().catch(console.error);
      });
    } catch (cause) {
      await release().catch(console.error);
      if ((cause instanceof DOMException && cause.name === 'NotFoundError') || (typeof cause === 'object' && cause && 'code' in cause && cause.code === 'CANCELLED')) setStatus('idle');
      else {
        setStatus('error');
        setError(`Не вдалося підключитися. ${cause instanceof Error ? cause.message : String(cause)}`);
      }
    } finally { busy.current = false; }
  }
  async function disconnect() {
    if (busy.current) return;
    busy.current = true; setStatus('closing');
    try { await release(); setStatus('idle'); setNode(undefined); setError(''); setPortInfo('Порт ще не вибрано'); }
    catch (cause) { setStatus('error'); setError(`Не вдалося закрити порт: ${String(cause)}`); }
    finally { busy.current = false; }
  }
  async function sendMessage(event: React.FormEvent) {
    event.preventDefault();
    const device = session.current.device;
    const text = draft.trim();
    if (!device || !node || status !== 'connected' || nodeInfoBusy.current || regionBusy.current || sendBusy.current || !text) return;
    if (textBytes(text) > 200) { setSendError('Скоротіть повідомлення до 200 байтів.'); return; }
    const target = destination === 'broadcast' ? 'broadcast' : Number(destination);
    if (target !== 'broadcast' && !knownNodes.some(item => item.num === target && item.num !== node.num)) { setSendError('Одержувача ще немає в поточній базі приладу. Дочекайтеся обміну даними вузлів.'); return; }
    if (!channels.some(item => item.role !== 0 && item.index === channel)) { setSendError('Цей канал не налаштований на підключеному приладі. Збережена історія доступна лише для перегляду.'); return; }
    sendBusy.current = true; setSending(true); setSendError('');
    const key = crypto.randomUUID();
    setMessages(items => [...items, { key, from: node.num, to: target === 'broadcast' ? 0xffffffff : target,
      channel, text, time: new Date(), outgoing: true, result: 'Очікуємо підтвердження…' }].slice(-HISTORY_LIMIT));
    setDraft('');
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        device.sendText(text, target, true, channel as Types.ChannelNumber),
        new Promise<never>((_, reject) => { timeout = setTimeout(() => reject(new Error('Час очікування вичерпано; доставка невідома')), 65000); }),
      ]);
      if (session.current.device !== device) return;
      setMessages(items => items.map(item => item.key === key ? { ...item, result: target === 'broadcast' ? 'Мережа підтвердила пакет; отримання всіма не гарантоване' : 'ACK отримано; прочитання не підтверджено' } : item));
    } catch (cause) {
      if (session.current.device !== device) return;
      const broadcastUnconfirmed = isBroadcastAckMissing(cause, target);
      const reason = broadcastUnconfirmed ? 'ACK від мережі не надійшов (код 5). Текст міг бути отриманий; перевірте інший пристрій.' : formatRoutingError(cause);
      setMessages(items => items.map(item => item.key === key ? { ...item, result: `Не підтверджено: ${reason}` } : item));
      setSendError(broadcastUnconfirmed ? '' : reason);
    } finally {
      clearTimeout(timeout);
      if (session.current.device === device) { sendBusy.current = false; setSending(false); }
    }
  }
  async function sendNodeInfo() {
    const device = session.current.device;
    if (!device || !node?.user || status !== 'connected' || !configured || nodeInfoBusy.current || sendBusy.current || regionBusy.current) return;
    nodeInfoBusy.current = true; setPublishingInfo(true); setNodeInfoResult('Надсилаємо дані свого вузла з публічним ключем у вибраний канал…');
    try {
      await publishOwnNodeInfo(device, node.user, channel);
      if (session.current.device !== device) return;
      setNodeInfoResult('Мережа підтвердила пакет даних. Надішліть дані також із другого приладу, потім повторіть особисте повідомлення.');
    } catch (cause) {
      if (session.current.device !== device) return;
      setNodeInfoResult(isBroadcastAckMissing(cause, 'broadcast')
        ? 'ACK для даних вузла не отримано; це не доводить втрату пакета. Надішліть дані з другого приладу та перевірте, чи з’явився публічний ключ у базі.'
        : `Обмін не підтверджений: ${formatRoutingError(cause)}`);
    } finally {
      if (session.current.device === device) { nodeInfoBusy.current = false; setPublishingInfo(false); }
    }
  }
  async function saveRegion() {
    const device = session.current.device;
    if (!device || !radio || !node || !configured || status !== 'connected' || nodeInfoBusy.current || regionBusy.current || sendBusy.current || targetRegion === radio.region) return;
    const regionName = Protobuf.Config.Config_LoRaConfig_RegionCode[targetRegion];
    const source = radio;
    const selectedRegion = targetRegion;
    // The browser asks confirmation for this exact local device and change.
    if (!window.confirm(`Змінити регіон ${nodeId(node.num)} з ${Protobuf.Config.Config_LoRaConfig_RegionCode[source.region]} на ${regionName}? Прилад може перезавантажитися. Канал і ключ не змінюються.`)) return;
    regionBusy.current = true; setSavingRegion(true); setRegionResult('Записуємо регіон. Дочекайтеся відповіді приладу…');
    try {
      await writeRegion(device, source, selectedRegion, () => session.current.device === device);
      if (session.current.device !== device) return;
      setRegionResult(`Прилад підтвердив команду збереження ${regionName}. Перепідключіть USB і перевірте, що в діагностиці прочитано саме ${regionName}.`);
    } catch (cause) {
      if (session.current.device !== device) return;
      setRegionResult(`Збереження не підтверджене: ${formatRoutingError(cause)}. Перед повторною спробою перепідключіть прилад і перевірте його фактичний регіон.`);
    } finally {
      if (session.current.device === device) { regionBusy.current = false; setSavingRegion(false); }
    }
  }
  const nameOf = (num: number) => knownNodes.find(item => item.num === num)?.user?.longName || nodeId(num);
  const activeChannels = channels.filter(item => item.role !== 0);
  const otherNodes = node ? knownNodes.filter(item => item.num !== node.num) : [];
  const active = status === 'connected' || status === 'reading';
  return <div className="shell">
    <nav className="control-rail" aria-label="Розділи застосунку"><a className="rail-logo" href="/" aria-label="army-mesh головна">am<span>●</span></a>
      <button type="button" title="Чати" aria-label="Чати" aria-pressed={view === 'chat'} onClick={() => setView('chat')}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-6 3V6a2 2 0 0 1 2-2Z"/><path d="M7 9h10M7 13h6"/></svg><span>Чати</span></button>
      <button type="button" title="Мережа та мапа" aria-label="Мережа та мапа" aria-pressed={view === 'network'} onClick={() => setView('network')}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="m3 5 6-2 6 2 6-2v16l-6 2-6-2-6 2V5Zm6-2v16m6-14v16"/></svg><span>Мапа</span></button>
      <div className={`rail-status ${active ? 'is-active' : ''}`} title={labels[status]}><i/><span>USB</span></div>
    </nav>
    <header><a className="brand" href="/" aria-label="army-mesh головна"><span className="brand-icon">⌁</span> army<span className="muted">-</span>mesh</a><div className="header-right"><div className="header-telemetry" aria-label="Стан мережі"><div><span>РАДІО</span><strong>{radio ? Protobuf.Config.Config_LoRaConfig_RegionCode[radio.region] : '—'}</strong></div><div><span>ІНШІ ВУЗЛИ</span><strong>{otherNodes.length.toString().padStart(2, '0')}</strong></div><div><span>ПОВІДОМЛЕННЯ</span><strong>{messages.length.toString().padStart(2, '0')}</strong></div></div><span className="header-download">{!nativeUsb && <a href={androidApkUrl} download>↓ Android APK</a>}</span><span className="version">{nativeUsb ? 'Android' : 'Web'} · 0.7.1</span></div></header>
    <main><h1 className="sr-only">Панель зв’язку</h1>
      <div className="dashboard-grid">
      <section className="card connection-card" aria-labelledby="connection-title">
        <div className="connection-main"><div className="connection-identity"><div className="connection-kicker">ЛОКАЛЬНИЙ ПРИЛАД</div><h2 id="connection-title">{node?.user?.longName || 'USB-прилад'}</h2><div className="connection-meta"><span className={`badge ${status}`} role="status"><i/>{labels[status]}</span>{node && <span className="mono">{nodeId(node.num)}</span>}{radio && <span className="radio-tag">{Protobuf.Config.Config_LoRaConfig_RegionCode[radio.region] || radio.region} · {radio.usePreset ? Protobuf.Config.Config_LoRaConfig_ModemPreset[radio.modemPreset] : 'Власний режим'}</span>}</div></div>
        <button className="connection-button" disabled={!supported || status === 'selecting' || status === 'opening' || status === 'closing'} onClick={() => void (active ? disconnect() : connect())}>{active ? 'Відключити' : status === 'selecting' ? 'Виберіть прилад…' : status === 'opening' ? 'Відкриваємо USB…' : status === 'closing' ? 'Відключення…' : 'Підключити USB'}</button></div>
        {status === 'opening' && nativeUsb && <p className="notice" role="status">Підтвердьте доступ до USB у вікні Android. Очікуємо до 45 секунд.</p>}
        {!supported && <p className="notice" role="alert">USB недоступний у цьому браузері. На Android установіть APK; на PC відкрийте сайт у браузері з підтримкою Web Serial.</p>}
        {error && <p className="notice" role="alert">{error}</p>}
        <div className="device-visual" aria-hidden="true"><svg viewBox="0 0 240 84" fill="none"><path d="M111 26V5m-5 27h28a8 8 0 0 1 8 8v31a8 8 0 0 1-8 8h-28a8 8 0 0 1-8-8V40a8 8 0 0 1 8-8Z"/><rect x="105" y="42" width="30" height="19" rx="3"/><path d="M111 70h18M82 36a25 25 0 0 0 0 30m-12-40a40 40 0 0 0 0 50m88-40a25 25 0 0 1 0 30m12-40a40 40 0 0 1 0 50"/></svg></div>
        <dl className="device-facts"><div><dt>Регіон</dt><dd>{radio ? Protobuf.Config.Config_LoRaConfig_RegionCode[radio.region] : '—'}</dd></div><div><dt>Режим</dt><dd>{radio ? radio.usePreset ? Protobuf.Config.Config_LoRaConfig_ModemPreset[radio.modemPreset] : 'Власний' : '—'}</dd></div><div><dt>Конфігурація</dt><dd>{configured ? 'Отримана' : 'Не отримана'}</dd></div></dl>
        <div className="reception-stats"><div><span>Інші вузли</span><strong>{otherNodes.length.toString().padStart(2, '0')}</strong></div><div><span>Прийняті пакети</span><strong>{receivedPackets.toString().padStart(2, '0')}</strong></div></div>
      </section>
      <section className="card mesh-section nodes-card" aria-labelledby="nodes-title">
        <details><summary id="nodes-title">Прилади та налаштування · {otherNodes.length} інших вузлів</summary>
        <p className="section-note">База приладу; доступність вузлів не підтверджена.</p>
        <div className="node-info-action"><button type="button" disabled={!configured || status !== 'connected' || savingRegion || sending || publishingInfo || !hasPublicKey(node?.user)} onClick={() => void sendNodeInfo()}>{publishingInfo ? 'Надсилаємо дані…' : 'Надіслати дані свого вузла'}</button><p className="section-note">Передає назву й публічний ключ у вибраний канал. Для особистих повідомлень натисніть на обох пристроях.</p>{nodeInfoResult && <p className="notice" role="status">{nodeInfoResult}</p>}</div>
        {!otherNodes.length && <p className="empty">Інших вузлів поки не отримано.</p>}
        <ul className="node-list">{otherNodes.map(item => <li key={item.num}>
          <div><strong>{item.user?.longName || item.user?.shortName || nodeId(item.num)}</strong><span className="mono">{nodeId(item.num)}</span><span className="section-note">{hasPublicKey(item.user) ? 'Публічний ключ є в базі' : 'Публічний ключ ще не отримано'}</span></div>
          {item.lastHeard > 0 && <span className="section-note">Чули: {new Date(item.lastHeard * 1000).toLocaleString('uk-UA')}</span>}
        </li>)}</ul>
        <details className="radio-diagnostics"><summary>Радіо та налаштування</summary>
          <p className="section-note">Порівняйте параметри обох приладів. Нижче можна окремо підтвердити зміну регіону.</p>
          <dl className="diagnostic-values"><div><dt>USB</dt><dd>{portInfo} · 115200 baud</dd></div>
            <div><dt>Конфігурація</dt><dd>{configured ? 'Завантажена' : status === 'connected' || status === 'reading' ? 'Завантажується…' : 'Немає активного з’єднання'}</dd></div>
            <div><dt>Пакетів від інших вузлів</dt><dd>{receivedPackets}</dd></div>
            <div><dt>Регіон</dt><dd>{radio ? Protobuf.Config.Config_LoRaConfig_RegionCode[radio.region] || `Код ${radio.region}` : 'Не отримано'}</dd></div>
            <div><dt>Режим LoRa</dt><dd>{radio ? radio.usePreset ? Protobuf.Config.Config_LoRaConfig_ModemPreset[radio.modemPreset] || `Код ${radio.modemPreset}` : `Власний: BW ${radio.bandwidth}, SF ${radio.spreadFactor}, CR ${radio.codingRate}` : 'Не отримано'}</dd></div>
            <div><dt>Частотний слот</dt><dd>{radio ? radio.channelNum || 'Авто — залежить від основного каналу та пресету' : 'Не отримано'}</dd></div>
            <div><dt>Задана частота</dt><dd>{radio ? radio.overrideFrequency ? `${radio.overrideFrequency} МГц` : 'Автоматична' : 'Не отримано'}</dd></div>
            <div><dt>Зсув частоти</dt><dd>{radio ? radio.frequencyOffset : 'Не отримано'}</dd></div>
            <div><dt>Передавач</dt><dd>{radio ? radio.txEnabled ? 'Увімкнений' : 'Вимкнений' : 'Не отримано'}</dd></div>
          </dl>
          {radio && (!radio.txEnabled || radio.region === 0) && <p className="notice">{radio.region === 0 ? 'У приладі не заданий регіон. ' : ''}{!radio.txEnabled ? 'Передавач вимкнений. ' : ''}Саме USB-підключення не забезпечує радіообмін.</p>}
          <div className="region-editor"><h3>Змінити регіон приладу</h3><p className="section-note">Оберіть діапазон, який підтримують модуль і антена. Зміна застосовується лише до під’єднаного приладу; він може перезавантажитися.</p>
            <label>Новий регіон<select value={targetRegion} disabled={!configured || status !== 'connected' || publishingInfo || savingRegion || sending} onChange={event => setTargetRegion(Number(event.target.value))}>{regionOptions.map(option => <option value={option.value} key={option.value}>{option.label}</option>)}</select></label>
            <button type="button" disabled={!radio || !node || !configured || status !== 'connected' || publishingInfo || savingRegion || sending || targetRegion === radio.region} onClick={() => void saveRegion()}>{savingRegion ? 'Зберігаємо…' : radio?.region === targetRegion ? 'Цей регіон уже встановлений' : `Застосувати ${Protobuf.Config.Config_LoRaConfig_RegionCode[targetRegion]}`}</button>
            {regionResult && <p className="notice" role="status">{regionResult}</p>}
          </div>
          <div className="diagnostic-channels">{activeChannels.map(item => <div key={item.index}><strong>Канал {item.index} · {item.role === 1 ? 'Основний' : 'Додатковий'}</strong><span>Назва: {item.settings?.name ? `«${item.settings.name}»` : 'Типова для пресету'}</span><span>Ключ: {keyMarks[item.index] || 'Обчислюється…'}</span></div>)}</div>
          <p className="section-note">Імена каналів чутливі до регістру. Позначки ключів дозволяють порівняти збережені ключі; самі ключі не показуються. Різні записи одного ключа можуть мати різні позначки.</p>
        </details>
        </details>
      </section>
      {view === 'network' && <NetworkView nodes={knownNodes} local={localNodeNum} receptions={receptions} onMessage={num => { setDestination(String(num)); setChatRequest(value => value + 1); setSendError(''); setView('chat'); }}/>}
      <div style={{display: view === 'chat' ? 'contents' : 'none'}}><Messenger shown={view === 'chat'} openRequest={chatRequest} key={localNodeNum ?? "no-device"} localNodeNum={localNodeNum} messages={messages} peers={otherNodes.map(item => ({ num: item.num, name: nameOf(item.num), lastHeard: item.lastHeard }))}
        channels={activeChannels.map(item => ({ index: item.index, name: item.settings?.name || (item.role === 1 ? 'Основний' : `Канал ${item.index}`) }))}
        destination={destination} channel={channel} draft={draft} sending={sending} connected={status === 'connected'} locked={publishingInfo || savingRegion}
        error={sendError} historyError={historyError} onClearHistory={() => {
          if (localNodeNum === undefined || !window.confirm('Видалити збережену історію цього приладу лише на цьому телефоні або PC?')) return false;
          setMessages([]); try { localStorage.removeItem(readKey(localNodeNum)); } catch { /* Storage status is shown separately. */ } return true;
        }} nameOf={nameOf} onDraft={setDraft} onSend={event => void sendMessage(event)}
        onSelect={(target, selectedChannel) => { setDestination(target); setChannel(selectedChannel); setSendError(''); }}/></div>

      </div>
    </main><footer><span>{nativeUsb ? 'Android USB' : 'Web USB'}</span><div>{!nativeUsb && androidApkUrl && <a href={androidApkUrl} target="_blank" rel="noreferrer">Android APK</a>}<a href="https://meshtastic.org/" target="_blank" rel="noreferrer">Meshtastic</a></div></footer>
  </div>;
}
createRoot(document.getElementById('root')!).render(<App/>);
