import React from 'react';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { coordinates, idOf, labelOf, type NetworkNode, type RadioReception } from './network-model';
const LazyMap = React.lazy(() => import('./node-map').then(module => ({ default: module.NodeMap })));
const PublicMap = registerPlugin<{ open(): Promise<void> }>('PublicMap');
export function NetworkView({ nodes, local, receptions, onMessage }: { nodes: NetworkNode[]; local?: number; receptions: Record<number, RadioReception>; onMessage: (num: number) => void }) {
  const [source, setSource] = React.useState<'radio' | 'public'>('radio');
  const [search, setSearch] = React.useState('');
  const [selected, setSelected] = React.useState<number>();
  const [publicLoaded, setPublicLoaded] = React.useState(false);
  const [publicError, setPublicError] = React.useState('');
  const native = Capacitor.isNativePlatform();
  const filtered = nodes.filter(node => `${labelOf(node)} ${idOf(node.num)}`.toLowerCase().includes(search.toLowerCase()));
  const positions = nodes.filter(node => coordinates(node.position));
  return <section className="network-view" aria-label="Мережа Meshtastic">
    <div className="network-source"><button type="button" aria-pressed={source === 'radio'} onClick={() => setSource('radio')}>Вузли мого приладу · {nodes.length}</button><button type="button" aria-pressed={source === 'public'} onClick={() => setSource('public')}>Публічна мапа · інтернет</button></div>
    {source === 'radio' ? <><div className="network-intro"><h2>Відомі вузли</h2><p>База підключеного приладу, а не сканер усіх передавачів. Наявність у списку не гарантує зв’язок зараз. З координатами: {positions.length}.</p></div>
      <div className="network-layout"><div className="network-list"><input aria-label="Пошук вузлів" placeholder="Назва або ID вузла" value={search} onChange={event => setSearch(event.target.value)}/>
        {!filtered.length && <p className="empty">{nodes.length ? 'Нічого не знайдено.' : 'Підключіть прилад і дочекайтеся пакетів від інших вузлів. Для появи на мапі вузол має передати координати.'}</p>}
        {filtered.map(node => { const point = coordinates(node.position), reception = receptions[node.num]; return <article className="network-node" key={node.num}><h3>{labelOf(node)} {node.num === local && <span className="count-tag">Ваш</span>}</h3><span className="mono">{idOf(node.num)}</span>
          <p>{node.lastHeard ? `Останній прийом: ${new Date(node.lastHeard*1000).toLocaleString('uk-UA')}` : 'Час останнього прийому невідомий'}</p>
          <p>{reception?.viaMqtt || node.viaMqtt ? 'Дані через MQTT' : reception ? 'Прийнято через радіо; можливі ретранслятори' : 'Запис із бази приладу'}</p>
          {reception?.rssi !== undefined && <p className="mono">Останній радіоприйом: RSSI {reception.rssi} dBm · SNR {reception.snr ?? '—'} dB</p>}
          <p>{point ? `Позиція: ${point[0].toFixed(5)}, ${point[1].toFixed(5)}${node.position?.time ? ` · ${new Date(node.position.time*1000).toLocaleString('uk-UA')}` : ' · час позиції невідомий'}` : 'Координати не передані'}</p>
          <div className="network-node-actions">{point && <button type="button" onClick={() => setSelected(node.num)}>На мапі</button>}{node.num !== local && <button type="button" onClick={() => onMessage(node.num)}>Написати</button>}</div>
        </article>; })}
      </div><React.Suspense fallback={<p className="empty">Завантажуємо мапу…</p>}><LazyMap nodes={nodes} local={local} selected={selected}/></React.Suspense></div>
      <p className="section-note">RSSI/SNR вимірюються на вашому приймачі для останнього радіопакета; при ретрансляції це не сигнал безпосередньо від початкового відправника. Ваші Heltec V3 не мають штатного GPS: координати мають надійти від телефона, зовнішнього GPS або ручного налаштування. У цьому екрані GPS і MQTT не вмикаються.</p>
    </> : <div className="public-map-panel"><h2>Публічна мапа MeshMap</h2><p>Позначки з публічного MQTT-сервера, отримані через інтернет. Це не вузли, які почув ваш прилад, і не підтверджена зона радіопокриття. Координати можуть бути приблизними або застарілими.</p>
      <p className="section-note">Перегляд не публікує координати, ID чи повідомлення ваших приладів. Мапа завантажується із зовнішнього сервісу meshmap.net.</p>
      {!publicLoaded && <button type="button" onClick={() => { if (native) { void PublicMap.open().catch(() => setPublicError('Не вдалося відкрити мапу. Скористайтеся посиланням нижче.')); } else setPublicLoaded(true); }}>Відкрити публічну мапу</button>}
      {publicError && <p className="notice">{publicError}</p>}
      {publicLoaded && <iframe title="MeshMap — публічні вузли з інтернету" src="https://meshmap.net/" sandbox="allow-scripts allow-same-origin allow-popups" allow="geolocation 'none'; microphone 'none'; camera 'none'" loading="lazy"/>}
      <a className="public-map-link" href="https://meshmap.net/" target="_blank" rel="noreferrer">Відкрити MeshMap окремо</a>
      <p className="section-note">На Android мапа відкривається всередині застосунку в окремому вікні без доступу до USB. Для повернення натисніть «Назад до army-mesh».</p>
    </div>}
  </section>;
}
