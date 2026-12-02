import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
const { outputFiles } = await build({ entryPoints: ['src/chat-history.ts'], bundle: true, write: false, format: 'esm', platform: 'node' });
const { saveHistory, loadHistory, mergeHistory, HISTORY_LIMIT, loadReadKeys, readKey } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);
const storage = () => { const data = new Map(); return { getItem: k => data.get(k) ?? null, setItem: (k,v) => data.set(k,v), removeItem: k => data.delete(k) }; };
const message = overrides => ({ key: '34:5', id: 5, from: 34, to: 12, channel: 0, text: 'Привіт', time: new Date('2026-12-02T12:00:00Z'), outgoing: false, result: 'Отримано', ...overrides });
test('History survives a fresh load, belongs to one radio, and retains date and channel', () => {
  const disk = storage(); saveHistory(disk, 12, [message(), message({ key: '34:6', id: 6, to: 0xffffffff, channel: 2 })]);
  const restored = loadHistory(disk, 12);
  assert.equal(restored.length, 2); assert.equal(restored[0].text, 'Привіт'); assert.ok(restored[0].time instanceof Date); assert.equal(restored[1].channel, 2);
  assert.deepEqual(loadHistory(disk, 99), []);
});
test('Restore merges live arrivals once; current ACK wins over a saved pending status', () => {
  const saved = [message(), message({ key: 'sent', outgoing: true, from: 12, to: 34, result: 'Очікуємо підтвердження…' })];
  const live = [message(), { ...saved[1], result: 'ACK отримано; прочитання не підтверджено' }];
  const merged = mergeHistory(saved, live); assert.equal(merged.length, 2); assert.equal(merged[1].result, live[1].result);
  const disk = storage(); saveHistory(disk, 12, saved); assert.match(loadHistory(disk, 12)[1].result, /невідомий/);
});
test('Invalid or foreign messages are excluded and corrupt storage errors are observable', () => {
  const disk = storage(); saveHistory(disk, 12, [message(), message({ from: 12, outgoing: false }), message({ to: 99 }), message({ time: 'invalid' })]);
  assert.equal(loadHistory(disk, 12).length, 1);
  disk.setItem('army-mesh:history:v1:12', '{'); assert.throws(() => loadHistory(disk, 12));
  assert.throws(() => saveHistory({ setItem: () => { throw new Error('quota'); } }, 12, []), /quota/);
});
test('History is bounded; read markers remain separate for each local device', () => {
  const disk = storage(); saveHistory(disk, 12, Array.from({ length: HISTORY_LIMIT + 10 }, (_, i) => message({ key: String(i) })));
  assert.equal(loadHistory(disk, 12).length, HISTORY_LIMIT); assert.equal(loadHistory(disk, 12)[0].key, '10');
  disk.setItem(readKey(12), JSON.stringify(['34:5'])); assert.deepEqual(loadReadKeys(disk, 12), ['34:5']); assert.deepEqual(loadReadKeys(disk, 99), []);
  saveHistory(disk, 12, []); assert.deepEqual(loadHistory(disk, 12), []);
});
