export const MAPBOX_KEY = 'army-mesh:mapbox:v1';
export const mapboxStyles = [{ value: 'dark-v11', label: 'Темна' }, { value: 'streets-v12', label: 'Вулиці' }, { value: 'satellite-streets-v12', label: 'Супутник і підписи' }] as const;
export type MapboxStyle = typeof mapboxStyles[number]['value'];
export const isPublicMapboxToken = (token: string) => /^pk\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token.trim()) && token.trim().length <= 4096;
export function mapboxTileUrl(token: string, style: string) {
  if (!isPublicMapboxToken(token) || !mapboxStyles.some(item => item.value === style)) throw new Error('Потрібен публічний токен Mapbox pk. і підтримуваний стиль.');
  return `https://api.mapbox.com/styles/v1/mapbox/${style}/tiles/256/{z}/{x}/{y}?access_token=${encodeURIComponent(token.trim())}`;
}
export function loadMapboxConfig(storage: Pick<Storage,'getItem'>, deploymentToken = ''): { token: string; style: MapboxStyle } | undefined {
  try {
    const saved = JSON.parse(storage.getItem(MAPBOX_KEY) || 'null');
    if (saved && typeof saved.token === 'string' && isPublicMapboxToken(saved.token) && mapboxStyles.some(item => item.value === saved.style)) return { token: saved.token.trim(), style: saved.style };
  } catch { /* A missing or invalid local preference must never break the map. */ }
  if (isPublicMapboxToken(deploymentToken)) return { token: deploymentToken.trim(), style: 'dark-v11' };
}
