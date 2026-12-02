import React from 'react';
import * as L from './vendor/leaflet';
import './vendor/leaflet.css';
import './vendor/mapbox-logo.css';
import { MAPBOX_KEY, mapboxStyles, isPublicMapboxToken, mapboxTileUrl, loadMapboxConfig, type MapboxStyle } from './mapbox-config';
import { coordinates, idOf, labelOf, type NetworkNode } from './network-model';

const deploymentToken = import.meta.env.VITE_MAPBOX_ACCESS_TOKEN || '';

export function NodeMap({ nodes, local, selected }: { nodes: NetworkNode[]; local?: number; selected?: number }) {
  const element = React.useRef<HTMLDivElement>(null);
  const map = React.useRef<L.Map>(undefined);
  const markers = React.useRef<L.LayerGroup>(undefined);
  const firstFit = React.useRef(false);
  const [saved] = React.useState(() => loadMapboxConfig(localStorage, deploymentToken));
  const [tokenInput, setTokenInput] = React.useState(saved?.token || '');
  const [token, setToken] = React.useState(saved?.token || '');
  const [style, setStyle] = React.useState<MapboxStyle>(saved?.style || 'dark-v11');
  const [provider, setProvider] = React.useState<'mapbox' | 'osm'>('mapbox');
  const [configError, setConfigError] = React.useState('');
  const [settingsOpen, setSettingsOpen] = React.useState(!saved);
  const [tiles, setTiles] = React.useState(false);
  const [tileError, setTileError] = React.useState(false);
  React.useEffect(() => {
    const instance = L.map(element.current!, { zoomControl: true, attributionControl: true, scrollWheelZoom: false }).setView([49, 31], 5);
    map.current = instance; markers.current = L.layerGroup().addTo(instance);
    const observer = new ResizeObserver(() => instance.invalidateSize()); observer.observe(element.current!);
    return () => { observer.disconnect(); instance.remove(); map.current = undefined; firstFit.current = false; };
  }, []);
  React.useEffect(() => {
    const instance = map.current, layer = markers.current;
    if (!instance || !layer) return;
    layer.clearLayers();
    const points: L.LatLngTuple[] = [];
    for (const node of nodes) {
      const point = coordinates(node.position); if (!point) continue;
      points.push(point);
      const popup = document.createElement('div');
      const title = document.createElement('strong'); title.textContent = labelOf(node); popup.append(title);
      const detail = document.createElement('p'); detail.textContent = `${idOf(node.num)} · ${node.num === local ? 'Ваш прилад' : 'З бази приладу'}\nОстання передана позиція; актуальність і точність не гарантовані.`; popup.append(detail);
      const marker = L.circleMarker(point, { radius: node.num === selected ? 11 : 7, color: '#f2f2e9', weight: 2, fillColor: node.num === local ? '#d4c99b' : '#56678f', fillOpacity: 1 }).addTo(layer).bindPopup(popup);
      if (node.num === selected) { instance.setView(point, 12); marker.openPopup(); }
    }
    if (!firstFit.current && points.length) { instance.fitBounds(points, { padding: [30,30], maxZoom: 12 }); firstFit.current = true; }
  }, [nodes, local, selected]);
  React.useEffect(() => {
    if (!tiles || !map.current) return;
    if (provider === 'mapbox' && !isPublicMapboxToken(token)) return;
    setTileError(false);
    const attribution = provider === 'mapbox'
      ? '© <a href="https://www.mapbox.com/about/maps/" target="_blank" rel="noreferrer">Mapbox</a> © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> <a href="https://apps.mapbox.com/feedback/" target="_blank" rel="noreferrer">Improve this map</a>' + (style === 'satellite-streets-v12' ? ' © <a href="https://www.maxar.com/" target="_blank" rel="noreferrer">Maxar</a>' : '')
      : '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors';
    const layer = L.tileLayer(provider === 'mapbox' ? mapboxTileUrl(token, style) : 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution });
    // Tile errors leave all radio markers and the list usable.
    const events = layer as L.Layer & { on: (name: string, callback: () => void) => void; remove: () => void };
    events.on('tileerror', () => setTileError(true)); events.addTo(map.current);
    return () => { events.remove(); };
  }, [tiles, provider, token, style]);
  const fit = () => { const points = nodes.flatMap(node => { const point = coordinates(node.position); return point ? [point] : []; }); if (points.length) map.current?.fitBounds(points, { padding: [30,30], maxZoom: 12 }); };
  const applyMapbox = () => {
    const clean = tokenInput.trim();
    if (!isPublicMapboxToken(clean)) { setConfigError('Вставте публічний токен, що починається з pk. Секретні токени sk. не приймаються.'); return; }
    try { localStorage.setItem(MAPBOX_KEY, JSON.stringify({ token: clean, style })); setConfigError(''); }
    catch { setConfigError('Токен працюватиме в поточному вікні, але його не вдалося зберегти на пристрої.'); }
    setToken(clean); setProvider('mapbox'); setTiles(true); setSettingsOpen(false);
  };
  return <div className="node-map-panel"><div className="map-actions"><button type="button" onClick={fit} disabled={!nodes.some(node => coordinates(node.position))}>Показати всі позначки</button><button type="button" aria-expanded={settingsOpen} onClick={() => setSettingsOpen(value => !value)}>Налаштування Mapbox</button>{!tiles && token && <button type="button" onClick={() => { setProvider('mapbox'); setTiles(true); }}>Показати Mapbox · інтернет</button>}</div>
    {settingsOpen && <div className="mapbox-settings"><h3>Mapbox</h3><p className="section-note">Публічний токен pk. може бути заданий для всього сайту. Тут можна зберегти інший токен лише для цього пристрою. Секретний sk. тут не потрібний.</p>
      <label>Публічний токен<input type="password" autoComplete="off" spellCheck={false} value={tokenInput} onChange={event => setTokenInput(event.target.value)} placeholder="pk.…"/></label>
      <label>Стиль карти<select value={style} onChange={event => { setStyle(event.target.value as MapboxStyle); setTiles(false); }}>{mapboxStyles.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
      <div className="map-actions"><button type="button" onClick={applyMapbox}>Зберегти й показати Mapbox</button><button type="button" onClick={() => { setProvider('osm'); setTiles(true); setSettingsOpen(false); }}>OpenStreetMap без токена</button>{token && <button type="button" onClick={() => { try { localStorage.removeItem(MAPBOX_KEY); } catch { setConfigError('Не вдалося видалити збережений токен.'); return; } const fallback = loadMapboxConfig({ getItem: () => null }, deploymentToken); setToken(fallback?.token || ''); setTokenInput(fallback?.token || ''); setTiles(false); setConfigError(''); }}>Скинути локальний токен</button>}</div>
      <p className="section-note">Потрібен інтернет. Запити карт обліковуються у вашому Mapbox-акаунті за тарифом Static Tiles API. Якщо Mapbox повертає 401/403, перевірте токен і його URL-обмеження: поточна адреса — {window.location.origin}.</p>
    </div>}
    {configError && <p className="notice" role="status">{configError}</p>}
    <div className="node-map-wrap"><div className="node-map" ref={element} role="region" aria-label="Мапа вузлів із переданими координатами"/>{tiles && provider === 'mapbox' && <a className="mapbox-provider-logo" href="https://www.mapbox.com/about/maps/" target="_blank" rel="noreferrer" aria-label="Mapbox">Mapbox</a>}</div>
    <p className="section-note">{tiles ? tileError ? 'Основа карти не завантажилася. Для Mapbox перевірте токен, URL-обмеження та інтернет. Позначки й список вузлів залишаються доступними.' : `Основа: ${provider === 'mapbox' ? 'Mapbox' : 'OpenStreetMap'}. Потрібен інтернет. Повідомлення й ID вузлів не передаються сервісу карт.` : 'Без інтернету доступна схема позначок за координатами. Для вулиць налаштуйте Mapbox або оберіть OpenStreetMap.'} Вузол без координат є лише у списку.</p>
  </div>;
}
