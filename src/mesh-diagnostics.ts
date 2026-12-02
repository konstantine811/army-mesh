import { Protobuf } from '@meshtastic/core';

export type RadioSettings = {
  region: number; usePreset: boolean; modemPreset: number; bandwidth: number;
  spreadFactor: number; codingRate: number; frequencyOffset: number;
  channelNum: number; overrideFrequency: number; txEnabled: boolean;
};

export function formatRoutingError(cause: unknown): string {
  if (cause instanceof Error) return cause.message;
  if (typeof cause === 'object' && cause && 'error' in cause && typeof cause.error === 'number') {
    const code = cause.error;
    const names: Record<number, string> = {
      1: 'Немає маршруту до одержувача',
      3: 'Час очікування вичерпано',
      4: 'Радіоінтерфейс недоступний',
      5: 'Вичерпано повторні спроби; ACK не отримано',
      6: 'Прилад не знайшов відповідний канал',
      7: 'Повідомлення завелике',
      34: 'Не вдалося зашифрувати особисте повідомлення PKI',
      35: 'Бракує публічного ключа для особистого повідомлення. Надішліть дані свого вузла з обох пристроїв і повторіть спробу',
      9: 'Досягнуто ліміту часу передавання; зачекайте',
    };
    const enumName = Protobuf.Mesh.Routing_Error[code] || 'UNKNOWN';
    return `${names[code] || 'Помилка маршрутизації'} (${enumName}, код ${code})`;
  }
  return String(cause);
}

export async function channelKeyMark(key: Uint8Array | undefined): Promise<string> {
  if (!key?.length || (key.length === 1 && key[0] === 0)) return 'Без шифрування';
  if (key.length === 1) return `Вбудований №${key[0]}`;
  // Compare stored custom keys without displaying their secret bytes.
  const hash = await crypto.subtle.digest('SHA-256', Uint8Array.from(key));
  return `SHA256 ${[...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join('').slice(0, 16)}`;
}
