import React from 'react';
import { trackHistoryResize } from './chat-scroll';
import { loadReadKeys, readKey, HISTORY_LIMIT } from './chat-history';
import { useChatViewport } from './use-chat-viewport';
import { conversationKey, messageConversation, shouldSendOnEnter, directPeers, type ChatMessage } from './chat-model';

type Props = {
  shown?: boolean; openRequest?: number; localNodeNum: number | undefined; messages: ChatMessage[]; peers: { num: number; name: string; lastHeard: number }[]; channels: { index: number; name: string }[];
  destination: string; channel: number; draft: string; sending: boolean; connected: boolean; locked: boolean; error: string;
  onSelect: (destination: string, channel: number) => void; onDraft: (text: string) => void; onSend: (event: React.FormEvent) => void;
  historyError: string; onClearHistory: () => boolean;
  nameOf: (num: number) => string;
};
const bytes = (text: string) => new TextEncoder().encode(text.trim()).length;
const clock = (date: Date) => date.toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' });
function delivery(result: string) {
  if (result.startsWith('Очікуємо')) return '◷ Очікуємо ACK';
  if (result.startsWith('Не підтверджено') || result.includes('невідом')) return '! Не підтверджено';
  return '✓ ACK отримано';
}
export function Messenger(p: Props) {
  const viewportRef = React.useRef<HTMLElement>(null);
  const [search, setSearch] = React.useState('');
  const [mobileChat, setMobileChat] = React.useState(false);
  useChatViewport(viewportRef, mobileChat && p.shown !== false);
  React.useEffect(() => { if (p.openRequest) setMobileChat(true); }, [p.openRequest]);
  const [readKeys, setReadKeys] = React.useState<string[]>(() => loadReadKeys(localStorage, p.localNodeNum));
  const [contactsOpen, setContactsOpen] = React.useState(false);
  const [chatInfoOpen, setChatInfoOpen] = React.useState(false);
  const announced = React.useRef(new Set(p.messages.map(item => item.key)));
  const [notification, setNotification] = React.useState<ChatMessage>();
  const [atBottom, setAtBottom] = React.useState(true);
  const list = React.useRef<HTMLDivElement>(null);
  const input = React.useRef<HTMLTextAreaElement>(null);
  const nearBottom = React.useRef(true);
  React.useEffect(() => list.current ? trackHistoryResize(list.current, nearBottom, setAtBottom) : undefined, []);
  const lastMessage = React.useRef<string | undefined>(undefined);
  const active = conversationKey(p.destination, p.channel);
  const visible = p.messages.filter(item => messageConversation(item) === active);
  const incomingKeys = visible.filter(item => !item.outgoing).map(item => item.key);
  const incomingKeySignature = incomingKeys.join(',');
  const isVisible = p.shown !== false && (mobileChat || window.matchMedia('(min-width: 681px)').matches);
  React.useEffect(() => {
    if (!isVisible || document.visibilityState === 'hidden') return;
    setReadKeys(keys => {
      const merged = [...new Set([...keys, ...incomingKeys])].slice(-HISTORY_LIMIT);
      return merged.length === keys.length && merged.every((key, index) => key === keys[index]) ? keys : merged;
    });
  }, [active, incomingKeySignature, isVisible]);
  React.useEffect(() => {
    if (p.localNodeNum !== undefined) {
      try { localStorage.setItem(readKey(p.localNodeNum), JSON.stringify(readKeys)); } catch { /* History storage error is shown by the parent. */ }
    }
  }, [readKeys, p.localNodeNum]);
  React.useEffect(() => {
    const fresh = p.messages.filter(item => !item.outgoing && !announced.current.has(item.key));
    announced.current = new Set(p.messages.map(item => item.key));
    const other = fresh.filter(item => messageConversation(item) !== active || !isVisible).at(-1);
    if (other) setNotification(other);
  }, [p.messages, active, isVisible]);
  React.useEffect(() => { if (isVisible && notification && messageConversation(notification) === active) setNotification(undefined); }, [active, isVisible, notification]);
  React.useEffect(() => {
    const latest = visible.at(-1);
    if (list.current && (nearBottom.current || (latest?.outgoing && latest.key !== lastMessage.current))) list.current.scrollTop = list.current.scrollHeight;
    lastMessage.current = latest?.key;
  }, [p.messages, active, mobileChat]);
  React.useEffect(() => { nearBottom.current = true; setAtBottom(true); if (list.current) list.current.scrollTop = list.current.scrollHeight; }, [active]);
  React.useEffect(() => { if (input.current) { input.current.style.height = 'auto'; input.current.style.height = `${Math.min(input.current.scrollHeight, 140)}px`; } }, [p.draft]);
  const channels = p.channels.length ? [...p.channels] : [{ index: 0, name: 'Основний' }];
  for (const item of p.messages) {
    if (item.to === 0xffffffff && !channels.some(channel => channel.index === item.channel)) channels.push({ index: item.channel, name: `Канал ${item.channel} · збережений` });
  }
  const peers = directPeers(p.peers.map(item => item.num), p.messages, p.localNodeNum);
  const conversations = [
    ...channels.map(item => ({ key: conversationKey('broadcast', item.index), destination: 'broadcast', channel: item.index, title: item.name, group: true })),
    ...peers.filter(num => p.messages.some(item => messageConversation(item) === conversationKey(String(num), 0)) || p.destination === String(num))
      .map(num => ({ key: conversationKey(String(num), 0), destination: String(num), channel: p.channel, title: p.nameOf(num), group: false })),
  ].map(item => { const history = p.messages.filter(message => messageConversation(message) === item.key); return { ...item, history, last: history.at(-1), unread: history.filter(message => !message.outgoing && !readKeys.includes(message.key)).length }; });
  const openChat = (target: string, selectedChannel: number) => { p.onSelect(target, selectedChannel); setMobileChat(true); setContactsOpen(false); setChatInfoOpen(false); };
  const lastHeard = (num: number) => { const value = p.peers.find(item => item.num === num)?.lastHeard; return value ? `Останній прийом: ${new Date(value * 1000).toLocaleString('uk-UA')}` : 'Час останнього прийому невідомий'; };
  const selected = conversations.find(item => item.key === active);
  const count = bytes(p.draft);
  return <section ref={viewportRef} className={`messenger ${mobileChat ? 'show-chat' : ''}`} aria-label="Месенджер">
    <aside className="conversation-panel">
      <div className="conversation-heading"><h2>Повідомлення</h2></div>
      <div className="my-connection"><strong>{p.localNodeNum === undefined ? 'Ваш прилад ще не вибраний' : `Ваш прилад: ${p.nameOf(p.localNodeNum)}`}</strong><span>{p.connected ? 'USB підключено · приймаємо з усіх налаштованих каналів' : 'USB не підключено · нові повідомлення не приймаються'}</span></div>
      <label className="chat-search"><span aria-hidden="true">⌕</span><input aria-label="Пошук розмов" placeholder="Пошук" value={search} onChange={event => setSearch(event.target.value)}/></label>
      <button type="button" className="new-chat" aria-expanded={contactsOpen} onClick={() => setContactsOpen(value => !value)}>＋ Нове повідомлення</button>
      {contactsOpen && <div className="contact-picker"><h3>Виберіть інший прилад</h3>{!peers.length && <p className="section-note">Інших приладів ще немає в базі.</p>}{peers.map(num => <button type="button" key={num} onClick={() => openChat(String(num), p.channel)}><strong>{p.nameOf(num)}</strong><span>{lastHeard(num)}</span></button>)}</div>}
      <nav className="conversation-list" aria-label="Канали та особисті розмови">
        {[true, false].map(group => <React.Fragment key={String(group)}><h3 className="chat-category">{group ? "Спільні канали" : "Особисті чати"}</h3>{conversations.filter(item => item.group === group && item.title.toLocaleLowerCase().includes(search.toLocaleLowerCase())).map(item => <button type="button" className={`conversation ${active === item.key ? 'selected' : ''}`} key={item.key} aria-current={active === item.key ? 'true' : undefined} onClick={() => openChat(item.destination, item.channel)}>
          <span className={`chat-avatar ${item.group ? 'group' : ''}`} aria-hidden="true">{item.group ? '#' : item.title.replace('Meshtastic ', '').slice(0, 2).toUpperCase()}</span>
          <span className="conversation-copy"><span className="conversation-title">{item.title}</span><span className="conversation-preview">{item.last ? `${item.last.outgoing ? 'Ви: ' : ''}${item.last.text}` : item.group ? 'Усім учасникам каналу' : 'Особиста розмова'}</span></span>
          <span className="conversation-extra">{item.last && <time>{clock(item.last.time)}</time>}{item.unread > 0 && <span className="unread">{item.unread}</span>}</span>
        </button>)}{!group && !conversations.some(item => !item.group) && <p className="sidebar-note">Тут з’явиться листування після першого повідомлення.</p>}</React.Fragment>)}
        {!conversations.some(item => item.title.toLocaleLowerCase().includes(search.toLocaleLowerCase())) && <p className="empty">Розмову не знайдено.</p>}
      </nav>
      <p className="sidebar-note">Вибір чату не змінює USB-підключення і не вимикає приймання інших чатів.</p>
    </aside>
    <div className="chat-panel">
      <div className="chat-heading"><button type="button" className="chat-back" aria-label="До списку розмов" onClick={() => setMobileChat(false)}>‹</button><span className="chat-avatar" aria-hidden="true">{p.destination === 'broadcast' ? '#' : selected?.title.replace('Meshtastic ', '').slice(0,2).toUpperCase()}</span><div><h2>{selected?.title || 'Основний'}</h2><p>{p.destination === 'broadcast' ? 'Спільний канал · окремо приєднуватися не потрібно' : `Особисто до ${selected?.title || p.nameOf(Number(p.destination))}`}</p></div><button type="button" className="chat-info-toggle" aria-expanded={chatInfoOpen} onClick={() => setChatInfoOpen(value => !value)}>Про чат</button></div>
      <div className="chat-connection-bar">{p.localNodeNum === undefined ? 'Ваш прилад не вибраний' : `Ваш прилад: ${p.nameOf(p.localNodeNum)}`} · {p.connected ? 'USB підключено' : 'USB відключено'}</div>
      {chatInfoOpen && <div className="chat-info-panel"><p><strong>Ви підключені до:</strong> {p.localNodeNum === undefined ? 'прилад не вибраний' : p.nameOf(p.localNodeNum)} · {p.connected ? 'USB активне' : 'USB відключено'}.</p>
        <p>{p.destination === 'broadcast' ? 'Текст надсилається всім приладам із сумісними радіоналаштуваннями та ключем цього каналу. Відкривати канал для приймання не потрібно.' : `Текст адресований лише приладу ${p.nameOf(Number(p.destination))}. Це не інше USB-підключення.`}</p>
        <h3>Інші відомі прилади · {p.peers.length}</h3><p className="section-note">Це база вашого приладу. Хто зараз відкрив цей чат або доступний по радіо — невідомо.</p>
        <ul>{p.peers.map(peer => <li key={peer.num}><strong>{peer.name}</strong><span>{lastHeard(peer.num)}</span></li>)}</ul>
        <p className="section-note">До 1000 повідомлень зберігаються лише в цьому застосунку або браузері для вашого приладу. Історія між телефоном і PC не синхронізується. Пропущені під час відключення тексти не завантажуються автоматично. Збереження починається з цієї версії.</p>
        <button type="button" className="clear-history" disabled={p.localNodeNum === undefined} onClick={() => { if (p.onClearHistory()) { setReadKeys([]); setNotification(undefined); } }}>Видалити локальну історію</button>
      </div>}
      {notification && <button type="button" className="incoming-notification" onClick={() => { const item = notification; openChat(item.to === 0xffffffff ? 'broadcast' : String(item.from), item.channel); setNotification(undefined); }}><strong>Нове · {notification.to === 0xffffffff ? channels.find(item => item.index === notification.channel)?.name || `Канал ${notification.channel}` : p.nameOf(notification.from)}</strong><span>{notification.text}</span><small>Відкрити повідомлення</small></button>}
      <div className="chat-history" ref={list} tabIndex={0} role="log" aria-label="Повідомлення вибраної розмови" aria-live="polite">
        <div className="chat-history-content">
        {!visible.length && <div className="chat-empty"><span aria-hidden="true">⌁</span><h3>Почніть розмову</h3><p>{p.connected ? 'Напишіть перше повідомлення.' : 'Підключіть USB-прилад, щоб надсилати й отримувати повідомлення.'}</p></div>}
        {visible.map((item, index) => <React.Fragment key={item.key}>
          {(index === 0 || visible[index-1].time.toDateString() !== item.time.toDateString()) && <div className="chat-date">{item.time.toLocaleDateString('uk-UA', { day: 'numeric', month: 'long' })}</div>}
          <article className={`chat-bubble ${item.outgoing ? 'outgoing' : 'incoming'}`}>
            {!item.outgoing && p.destination === 'broadcast' && <strong className="bubble-author">{p.nameOf(item.from)}</strong>}
            <p>{item.text}</p><div className="bubble-meta"><time dateTime={item.time.toISOString()}>{clock(item.time)}</time>{item.outgoing && <details className="delivery"><summary>{delivery(item.result)}</summary><p>{item.result}</p></details>}</div>
          </article>
        </React.Fragment>)}
        </div>
      </div>
      {!atBottom && <button className="latest-button" type="button" onClick={() => { if (list.current) list.current.scrollTop = list.current.scrollHeight; nearBottom.current = true; setAtBottom(true); }}>До останніх повідомлень</button>}
      <form className="chat-compose" onSubmit={p.onSend}>
        {p.historyError && <p className="notice" role="alert">{p.historyError}</p>}
        {p.error && <p className="notice" role="alert">{p.error}</p>}
        <div className="composer-row"><textarea ref={input} rows={1} aria-label="Повідомлення" placeholder={p.connected ? 'Повідомлення…' : 'Спочатку підключіть прилад'} value={p.draft} disabled={!p.connected || p.locked} onChange={event => p.onDraft(event.target.value)} onKeyDown={event => { if (shouldSendOnEnter(event, window.matchMedia('(hover: hover) and (pointer: fine)').matches)) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }}/><button className="send-button" type="submit" aria-label="Надіслати повідомлення" title="Надіслати повідомлення" disabled={!p.connected || p.locked || p.sending || !p.draft.trim() || count > 200}><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="m21 3-7 18-4-7-7-4L21 3Z"/><path d="m10 14 11-11"/></svg></button></div>
        <div className="composer-caption"><span>{p.sending ? 'Очікуємо підтвердження пакета…' : 'Історія зберігається на цьому пристрої'}</span><span className={count > 200 ? 'invalid' : ''}>{count}/200 байтів</span></div>
        <p className="keyboard-hint">Enter — надіслати · Shift + Enter — новий рядок · ACK ≠ прочитано</p>
      </form>
    </div>
  </section>;
}
