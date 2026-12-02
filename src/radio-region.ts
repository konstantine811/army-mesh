import { create } from '@bufbuild/protobuf';
import { Protobuf } from '@meshtastic/core';
import type { RadioSettings } from './mesh-diagnostics';

export const regionOptions = [
  { value: Protobuf.Config.Config_LoRaConfig_RegionCode.UA_433, label: 'UA_433 · низький діапазон' },
  { value: Protobuf.Config.Config_LoRaConfig_RegionCode.UA_868, label: 'UA_868 · високий діапазон' },
];

export function regionConfig(source: RadioSettings, target: number): Protobuf.Config.Config {
  if (!regionOptions.some(option => option.value === target)) throw new Error('Непідтримуваний регіон');
  // Keep all fields, including protobuf $unknown, from the radio's actual response.
  // Construct only the outer message: create() from a partial nested message could drop unknown fields.
  const config = create(Protobuf.Config.ConfigSchema);
  config.payloadVariant = { case: 'lora', value: { ...source, region: target } };
  return config;
}

interface RegionWriter {
  setConfig(config: Protobuf.Config.Config): Promise<unknown>;
  commitEditSettings(): Promise<unknown>;
}

export async function writeRegion(device: RegionWriter, source: RadioSettings, target: number, isCurrent: () => boolean) {
  const config = regionConfig(source, target);
  if (!isCurrent()) throw new Error('USB-з’єднання вже закрито');
  await device.setConfig(config); // SDK begins an edit transaction and awaits the local device ACK.
  if (!isCurrent()) throw new Error('USB-з’єднання змінилося; збереження не підтверджене');
  await device.commitEditSettings();
}
