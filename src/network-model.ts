export type NodePosition = { latitudeI?: number; longitudeI?: number; time?: number; precisionBits?: number };
export type NetworkNode = { num: number; user?: { longName?: string; shortName?: string }; position?: NodePosition; lastHeard: number; viaMqtt?: boolean; hopsAway?: number };
export type RadioReception = { rssi?: number; snr?: number; time: number; viaMqtt: boolean };
export const idOf = (num: number) => `!${num.toString(16).padStart(8, '0')}`;
export const labelOf = (node: NetworkNode) => node.user?.longName || node.user?.shortName || idOf(node.num);
export function coordinates(position?: NodePosition): [number, number] | undefined {
  if (typeof position?.latitudeI !== 'number' || typeof position.longitudeI !== 'number') return;
  const lat = position.latitudeI / 1e7, lon = position.longitudeI / 1e7;
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return;
  return [lat, lon];
}
