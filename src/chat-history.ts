import { type ChatMessage } from './chat-model';
export const HISTORY_LIMIT = 1000;
const storageKey = (node: number) => `army-mesh:history:v1:${node}`;
type StorageAccess = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const validNumber = (value: unknown) => Number.isInteger(value) && Number(value) >= 0 && Number(value) <= 0xffffffff;
export function mergeHistory(saved: ChatMessage[], live: ChatMessage[]) {
  const merged = new Map<string, ChatMessage>();
  for (const item of [...saved, ...live]) merged.set(item.key, item);
  return [...merged.values()].sort((a,b) => a.time.getTime() - b.time.getTime()).slice(-HISTORY_LIMIT);
}
export function loadHistory(storage: StorageAccess, local: number): ChatMessage[] {
  const raw = storage.getItem(storageKey(local));
  if (!raw) return [];
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) throw new Error('Некоректний формат історії');
  return parsed.slice(-HISTORY_LIMIT).flatMap(item => {
    if (!item || typeof item !== 'object' || typeof item.key !== 'string' || typeof item.text !== 'string'
      || typeof item.result !== 'string' || typeof item.outgoing !== 'boolean' || !validNumber(item.from)
      || !validNumber(item.to) || !Number.isInteger(item.channel) || item.channel < 0 || item.channel > 7
      || typeof item.time !== 'string' || !Number.isFinite(Date.parse(item.time))) return [];
    if (item.outgoing ? item.from !== local : item.from === local || (item.to !== local && item.to !== 0xffffffff)) return [];
    return [{ key: item.key, id: validNumber(item.id) ? item.id : undefined, from: item.from, to: item.to,
      channel: item.channel, text: item.text, time: new Date(item.time), outgoing: item.outgoing,
      result: item.result === 'Очікуємо підтвердження…' ? 'Результат попереднього надсилання невідомий' : item.result }];
  });
}
export function saveHistory(storage: StorageAccess, local: number, messages: ChatMessage[]) {
  storage.setItem(storageKey(local), JSON.stringify(messages.slice(-HISTORY_LIMIT)));
}
export const readKey = (node: number) => `army-mesh:read:v1:${node}`;
export function loadReadKeys(storage: StorageAccess, local?: number): string[] {
  if (local === undefined) return [];
  try { const value = JSON.parse(storage.getItem(readKey(local)) || '[]'); return Array.isArray(value) ? value.filter(item => typeof item === 'string').slice(-HISTORY_LIMIT) : []; }
  catch { return []; }
}
