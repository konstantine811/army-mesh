import { Types, Utils } from '@meshtastic/core';
import type { UsbPort } from './usb-port';

// Keep ownership of both serial pipes so closing also releases the read lock.
export async function openSerialTransport(port: UsbPort): Promise<Types.Transport> {
  await port.open({ baudRate: 115200 });
  const abort = new AbortController();
  const outgoing = Utils.toDeviceStream();
  const incoming = Utils.fromDeviceStream();
  let closing = false;
  let closingTask: Promise<void> | undefined;
  const writeDone = outgoing.readable.pipeTo(port.writable!, { signal: abort.signal }).catch(() => {});
  const readDone = port.readable!.pipeTo(incoming.writable, { signal: abort.signal }).catch(() => {});
  let pumpDone: Promise<void>;
  const fromDevice = new ReadableStream<Types.DeviceOutput>({
    start(controller) {
      pumpDone = (async () => {
        const reader = incoming.readable.getReader();
        try {
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            controller.enqueue(value);
          }
        } catch {
          // A removed USB cable and an intentional abort both end the stream.
        } finally {
          reader.releaseLock();
          if (!closing) controller.enqueue({ type: 'status', data: { status: Types.DeviceStatusEnum.DeviceDisconnected } });
          controller.close();
        }
      })();
    },
  });
  return {
    toDevice: outgoing.writable,
    fromDevice,
    disconnect() {
      return closingTask ??= (async () => {
        closing = true;
        abort.abort();
        await Promise.all([readDone, writeDone, pumpDone]);
        await port.close();
      })();
    },
  };
}
