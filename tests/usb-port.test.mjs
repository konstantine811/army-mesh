import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { create, fromBinary, toBinary } from '@bufbuild/protobuf';
import { Protobuf, MeshDevice } from '@meshtastic/core';

const listeners = new Map();
const writes = [];
let closes = 0;
let openError;
globalThis.__usbTestPlugin = {
  async requestPort() { return { deviceId: 12, vendorId: 0x10c4, productId: 0xea60 }; },
  async open(options) { assert.equal(options.baudRate, 115200); if (openError) throw openError; },
  async write({ data }) { writes.push(data); },
  async close() { closes++; },
  async addListener(event, callback) {
    listeners.set(event, callback);
    return { async remove() { listeners.delete(event); } };
  },
};
const result = await build({
  stdin: { contents: "export * from './src/usb-port'; export * from './src/serial-transport'; export * from './src/mesh-diagnostics'; export * from './src/radio-region'; export * from './src/node-info';", resolveDir: process.cwd(), loader: 'ts' }, bundle: true, write: false, format: 'esm', platform: 'node',
  plugins: [{ name: 'native-bridge-fixture', setup(build) {
    build.onResolve({ filter: /^@capacitor\/core$/ }, () => ({ path: 'capacitor', namespace: 'fixture' }));
    build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: `
      export const Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android' };
      export const registerPlugin = () => globalThis.__usbTestPlugin;
    ` }));
  } }],
});
const { requestUsbPort, usbSupported, openSerialTransport, formatRoutingError, channelKeyMark, regionConfig, writeRegion, publishOwnNodeInfo, isBroadcastAckMissing } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`);

test('native USB works without navigator.serial; bytes round-trip and both listeners are removed', async () => {
  assert.equal(usbSupported, true);
  for (let cycle = 0; cycle < 3; cycle++) {
    const port = await requestUsbPort();
    assert.deepEqual(port.getInfo(), { usbVendorId: 0x10c4, usbProductId: 0xea60 });
    await port.open({ baudRate: 115200 });
    const reader = port.readable.getReader();
    const bytes = Uint8Array.from([0, 0x94, 0xc3, 255, 10]);
    listeners.get('data')({ data: Buffer.from(bytes).toString('base64') });
    assert.deepEqual((await reader.read()).value, bytes);
    const writer = port.writable.getWriter();
    await writer.write(bytes);
    assert.deepEqual(new Uint8Array(Buffer.from(writes.at(-1), 'base64')), bytes);
    await writer.close(); writer.releaseLock();
    await reader.cancel(); reader.releaseLock();
    await port.close();
    assert.equal(listeners.size, 0);
    assert.equal(port.readable, null);
  }
});

test('USB detach rejects a pending read and cleanup still succeeds', async () => {
  const port = await requestUsbPort();
  await port.open({ baudRate: 115200 });
  const reader = port.readable.getReader();
  const pending = reader.read();
  listeners.get('disconnected')({ message: 'USB removed' });
  await assert.rejects(pending, /USB removed/);
  reader.releaseLock();
  await port.close();
  assert.equal(listeners.size, 0);
});

test('permission denial removes listeners and closes the native connection', async () => {
  const port = await requestUsbPort();
  const before = closes;
  openError = new Error('Permission denied');
  await assert.rejects(port.open({ baudRate: 115200 }), /Permission denied/);
  openError = undefined;
  assert.equal(listeners.size, 0);
  assert.equal(closes, before + 1);
});


test('Meshtastic framing survives fragmented Android USB data and transport disconnect', async () => {
  const port = await requestUsbPort();
  const transport = await openSerialTransport(port);
  const reader = transport.fromDevice.getReader();
  const received = reader.read();
  listeners.get('data')({ data: Buffer.from([0x94, 0xc3, 0]).toString('base64') });
  listeners.get('data')({ data: Buffer.from([3, 8, 1, 2]).toString('base64') });
  assert.deepEqual((await received).value, { type: 'packet', data: Uint8Array.from([8, 1, 2]) });
  const writer = transport.toDevice.getWriter();
  await writer.write(Uint8Array.from([8, 1, 2]));
  // The output pipe may complete in the following microtask.
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual([...Buffer.from(writes.at(-1), 'base64')], [0x94, 0xc3, 0, 3, 8, 1, 2]);
  await writer.close(); writer.releaseLock();
  const drain = (async () => { while (!(await reader.read()).done) {} reader.releaseLock(); })();
  await transport.disconnect(); await drain;
  assert.equal(listeners.size, 0);
});


test('radio error 5 means exhausted retries, not a missing channel (6)', () => {
  assert.match(formatRoutingError({ error: 5 }), /MAX_RETRANSMIT, код 5/);
  assert.doesNotMatch(formatRoutingError({ error: 5 }), /NO_CHANNEL/);
  assert.match(formatRoutingError({ error: 6 }), /NO_CHANNEL, код 6/);
  assert.equal(formatRoutingError(new Error('USB disconnected')), 'USB disconnected');
});

test('channel key marks distinguish stored keys without exposing their bytes', async () => {
  assert.equal(await channelKeyMark(new Uint8Array()), 'Без шифрування');
  assert.equal(await channelKeyMark(Uint8Array.of(0)), 'Без шифрування');
  assert.equal(await channelKeyMark(Uint8Array.of(1)), 'Вбудований №1');
  const first = await channelKeyMark(new Uint8Array(16).fill(12));
  assert.match(first, /^SHA256 [a-f0-9]{16}$/);
  assert.equal(first, await channelKeyMark(new Uint8Array(16).fill(12)));
  assert.notEqual(first, await channelKeyMark(new Uint8Array(16).fill(13)));
});


test('region update preserves every other LoRa field and forward-compatible unknown fields', () => {
  const schema = Protobuf.Config.Config_LoRaConfigSchema;
  const source = create(schema, { region: 15, usePreset: true, modemPreset: 0,
    txEnabled: true, txPower: 7, channelNum: 3, hopLimit: 2, frequencyOffset: 0.1, ignoreIncoming: [123] });
  source.$unknown = [{ no: 999, wireType: 0, data: Uint8Array.of(7) }];
  const original = toBinary(schema, source);
  const config = regionConfig(source, 14);
  const decoded = fromBinary(Protobuf.Config.ConfigSchema, toBinary(Protobuf.Config.ConfigSchema, config));
  assert.equal(decoded.payloadVariant.case, 'lora');
  assert.equal(decoded.payloadVariant.value.region, 14);
  assert.equal(source.region, 15);
  decoded.payloadVariant.value.region = 15;
  assert.deepEqual(toBinary(schema, decoded.payloadVariant.value), original);
  assert.throws(() => regionConfig(source, 999), /Непідтримуваний/);
});

test('region commit follows acknowledged setConfig and never runs after a failure', async () => {
  const source = create(Protobuf.Config.Config_LoRaConfigSchema, { region: 15 });
  const calls = [];
  const writer = { async setConfig(config) { calls.push(['set', config.payloadVariant.value.region]); },
    async commitEditSettings() { calls.push(['commit']); } };
  await writeRegion(writer, source, 14, () => true);
  assert.deepEqual(calls, [['set', 14], ['commit']]);
  calls.length = 0;
  writer.setConfig = async () => { calls.push(['set']); throw new Error('No permission'); };
  await assert.rejects(writeRegion(writer, source, 14, () => true), /No permission/);
  assert.deepEqual(calls, [['set']]);
});

test('disconnect between set and commit prevents committing to a changed session', async () => {
  let current = true;
  let committed = false;
  const writer = { async setConfig() { current = false; }, async commitEditSettings() { committed = true; } };
  await assert.rejects(writeRegion(writer, create(Protobuf.Config.Config_LoRaConfigSchema), 14, () => current), /з’єднання змінилося/);
  assert.equal(committed, false);
});


test('real SDK encodes begin-edit, LoRa-only set-config, and commit for the local node', async () => {
  let input;
  const device = new MeshDevice({
    fromDevice: new ReadableStream({ start(controller) { input = controller; } }),
    toDevice: new WritableStream(),
    async disconnect() { input.close(); },
  });
  device.log.settings.minLevel = 7;
  const packets = [];
  device.sendPacket = async (bytes, port, destination) => {
    assert.equal(destination, 'self');
    assert.equal(port, Protobuf.Portnums.PortNum.ADMIN_APP);
    packets.push(fromBinary(Protobuf.Admin.AdminMessageSchema, bytes));
    return 1;
  };
  const source = create(Protobuf.Config.Config_LoRaConfigSchema, { region: 15, txPower: 7, channelNum: 3, usePreset: true });
  source.$unknown = [{ no: 999, wireType: 0, data: Uint8Array.of(7) }];
  await writeRegion(device, source, 14, () => true);
  assert.deepEqual(packets.map(packet => packet.payloadVariant.case), ['beginEditSettings', 'setConfig', 'commitEditSettings']);
  const saved = packets[1].payloadVariant.value.payloadVariant;
  assert.equal(saved.case, 'lora');
  assert.equal(saved.value.region, 14);
  saved.value.region = 15;
  assert.deepEqual(toBinary(Protobuf.Config.Config_LoRaConfigSchema, saved.value), toBinary(Protobuf.Config.Config_LoRaConfigSchema, source));
  await device.disconnect();
});


test('explicit node-info action shares the existing public key without requesting private config or changing keys', async () => {
  const key = new Uint8Array(32).fill(7);
  const user = create(Protobuf.Mesh.UserSchema, { id: '!0439a2e8', longName: 'Meshtastic a2e8', shortName: 'a2e8', publicKey: key,
    macaddr: new Uint8Array(6).fill(1) });
  const calls = [];
  const sender = { async sendPacket(...args) { calls.push(args); return 123; } };
  assert.equal(await publishOwnNodeInfo(sender, user, 0), 123);
  assert.equal(calls.length, 1);
  const [bytes, port, destination, channel, ack, response] = calls[0];
  assert.equal(port, Protobuf.Portnums.PortNum.NODEINFO_APP);
  assert.equal(destination, 'broadcast');
  assert.equal(channel, 0);
  assert.equal(ack, true);
  assert.equal(response, false);
  const decoded = fromBinary(Protobuf.Mesh.UserSchema, bytes);
  assert.equal(decoded.longName, user.longName);
  assert.deepEqual(decoded.publicKey, key);
  assert.equal(decoded.macaddr.length, 0);
  assert.deepEqual(user.publicKey, key);
});

test('node-info sharing rejects absent public keys and licensed-mode PKI without sending', async () => {
  let sent = false;
  const sender = { async sendPacket() { sent = true; } };
  await assert.rejects(publishOwnNodeInfo(sender, create(Protobuf.Mesh.UserSchema), 0), /Публічний ключ/);
  await assert.rejects(publishOwnNodeInfo(sender, create(Protobuf.Mesh.UserSchema, { publicKey: new Uint8Array(32), isLicensed: true }), 0), /ліцензованому/);
  assert.equal(sent, false);
});

test('broadcast MAX_RETRANSMIT stays unconfirmed; DM PKI errors remain explicit', () => {
  assert.equal(isBroadcastAckMissing({ error: 5 }, 'broadcast'), true);
  assert.equal(isBroadcastAckMissing({ error: 5 }, 123), false);
  assert.equal(isBroadcastAckMissing({ error: 35 }, 'broadcast'), false);
  assert.match(formatRoutingError({ error: 35 }), /публічного ключа/);
  assert.match(formatRoutingError({ error: 35 }), /PKI_UNKNOWN_PUBKEY, код 35/);
});
