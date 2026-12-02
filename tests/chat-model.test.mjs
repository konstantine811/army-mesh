import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
const { outputFiles } = await build({ entryPoints: ['src/chat-model.ts'], bundle: true, write: false, format: 'esm', platform: 'node' });
const { messageConversation, conversationKey, shouldSendOnEnter, directPeers } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);
test('Channel messages stay in their own channel; incoming and outgoing DM share a conversation', () => {
  assert.equal(messageConversation({ to: 0xffffffff, channel: 2 }), conversationKey('broadcast', 2));
  assert.notEqual(messageConversation({ to: 0xffffffff, channel: 2 }), conversationKey('broadcast', 0));
  assert.equal(messageConversation({ from: 12, to: 34, outgoing: true }), conversationKey('34', 0));
  assert.equal(messageConversation({ from: 34, to: 12, outgoing: false }), conversationKey('34', 2));
});
test('Desktop Enter sends, mobile Enter and Shift+Enter insert lines, composition never sends', () => {
  const event = { key: 'Enter', shiftKey: false, nativeEvent: { isComposing: false } };
  assert.equal(shouldSendOnEnter(event, true), true);
  assert.equal(shouldSendOnEnter(event, false), false);
  assert.equal(shouldSendOnEnter({ ...event, shiftKey: true }, true), false);
  assert.equal(shouldSendOnEnter({ ...event, nativeEvent: { isComposing: true } }, true), false);
});

test('Own node never becomes a conversation through peers, history, or reconnect without identity', () => {
  const history = [{ to: 12, from: 12, outgoing: true }, { to: 12, from: 34, outgoing: false }, { to: 0xffffffff, from: 12, outgoing: true }];
  assert.deepEqual(directPeers([12, 34, 34], history, 12), [34]);
  assert.deepEqual(directPeers([12, 34], history, undefined), []);
});
