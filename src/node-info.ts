import { create, toBinary } from '@bufbuild/protobuf';
import { Protobuf, type Types } from '@meshtastic/core';

export function hasPublicKey(user: Protobuf.Mesh.User | undefined): boolean {
  return user?.publicKey instanceof Uint8Array && user.publicKey.length === 32;
}

interface NodeInfoSender {
  sendPacket(data: Uint8Array, port: number, destination: 'broadcast', channel: Types.ChannelNumber, wantAck: boolean, wantResponse: boolean): Promise<unknown>;
}

// Explicit user action only: share the radio's own public User record through the channel.
// Both peers can send this, so no automatic reply (or PKI fallback) is needed.
export async function publishOwnNodeInfo(device: NodeInfoSender, user: Protobuf.Mesh.User, channel: number) {
  if (!hasPublicKey(user)) throw new Error('Публічний ключ свого приладу ще не отриманий. Перепідключіть USB.');
  if (user.isLicensed) throw new Error('PKI недоступний у ліцензованому режимі цього приладу.');
  const publicUser = create(Protobuf.Mesh.UserSchema, {
    id: user.id, longName: user.longName, shortName: user.shortName,
    hwModel: user.hwModel, isLicensed: user.isLicensed, role: user.role,
    publicKey: user.publicKey, isUnmessagable: user.isUnmessagable,
  });
  const payload = toBinary(Protobuf.Mesh.UserSchema, publicUser);
  return device.sendPacket(payload, Protobuf.Portnums.PortNum.NODEINFO_APP, 'broadcast', channel as Types.ChannelNumber, true, false);
}

export function isBroadcastAckMissing(cause: unknown, destination: string | number): boolean {
  return destination === 'broadcast' && typeof cause === 'object' && cause !== null && 'error' in cause && cause.error === 5;
}
