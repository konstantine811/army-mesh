import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
const { outputFiles } = await build({ stdin: { contents: "import {renderToStaticMarkup} from 'react-dom/server'; import React from 'react'; import {Messenger} from './src/messenger'; export const render = p => renderToStaticMarkup(React.createElement(Messenger,p));", resolveDir: process.cwd(), loader: 'tsx' }, bundle: true, write: false, format: 'esm', platform: 'node', packages: 'bundle', define: { 'process.env.NODE_ENV': '"production"' } });
// createRequire supports Node builtins used by react-dom/server in an ESM data URL.
import { createRequire } from 'node:module';
globalThis.require = createRequire(import.meta.url);
const { render } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);
globalThis.localStorage = { getItem: () => null };
globalThis.window = { matchMedia: () => ({ matches: true }) };
const props = { localNodeNum: 12, messages: [], peers: [{ num: 34, name: 'Radio34', lastHeard: 0 }], channels: [{ index: 0, name: 'Основний' }], destination: 'broadcast', channel: 0, draft: '', sending: false, connected: true, locked: false, error: '', historyError: '', onClearHistory: () => false, onSelect() {}, onDraft() {}, onSend() {}, nameOf: n => `Radio${n}` };
const incoming = { key: '34:1', id: 1, from: 34, to: 12, channel: 0, text: 'Особистий текст', time: new Date('2026-12-02T12:00:00Z'), outgoing: false, result: 'Отримано' };
test('Empty peers are contacts rather than extra rooms; local identity and channel meaning are visible', () => {
  const html = render(props);
  assert.match(html, /Ваш прилад: Radio12/); assert.match(html, /Спільні канали/); assert.match(html, /Особисті чати/); assert.match(html, /Нове повідомлення/);
  assert.doesNotMatch(html, /class="conversation-title">Radio34/);
});
test('Incoming DM appears as unread outside the active channel and remains in its own conversation', () => {
  const html = render({ ...props, messages: [incoming] });
  assert.match(html, /class="conversation-title">Radio34/); assert.match(html, /class="unread">1/);
  assert.doesNotMatch(html, /class="chat-bubble incoming"/);
  assert.match(render({ ...props, messages: [incoming], destination: '34' }), /class="chat-bubble incoming"/);
});
