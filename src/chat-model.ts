export type ChatMessage = { key: string; id?: number; from: number; to: number; channel: number; text: string; time: Date; outgoing: boolean; result: string };
export const conversationKey = (destination: string, channel: number) => destination === 'broadcast' ? `channel:${channel}` : `direct:${destination}`;
export function messageConversation(message: ChatMessage) {
  return message.to === 0xffffffff ? `channel:${message.channel}` : `direct:${message.outgoing ? message.to : message.from}`;
}
export function shouldSendOnEnter(event: { key: string; shiftKey: boolean; nativeEvent: { isComposing?: boolean } }, desktop: boolean) {
  return desktop && event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing;
}

export function directPeers(peers: number[], messages: ChatMessage[], localNodeNum: number | undefined) {
  if (localNodeNum === undefined) return [];
  return Array.from(new Set([...peers, ...messages.filter(item => item.to !== 0xffffffff)
    .map(item => item.outgoing ? item.to : item.from)]))
    .filter(num => num !== localNodeNum && num !== 0xffffffff);
}
