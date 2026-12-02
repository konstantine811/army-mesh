import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export type UsbPort = Pick<SerialPort, 'open' | 'close' | 'getInfo' | 'readable' | 'writable'>;
export const nativeUsb = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
export const usbSupported = nativeUsb || ('serial' in navigator && window.isSecureContext);

interface Device { deviceId: number; vendorId: number; productId: number }
interface UsbSerialPlugin {
  requestPort(): Promise<Device>;
  open(options: { deviceId: number; baudRate: number }): Promise<void>;
  write(options: { data: string }): Promise<void>;
  close(): Promise<void>;
  addListener(event: 'data', callback: (event: { data: string }) => void): Promise<PluginListenerHandle>;
  addListener(event: 'disconnected', callback: (event: { message: string }) => void): Promise<PluginListenerHandle>;
}
const UsbSerial = registerPlugin<UsbSerialPlugin>('UsbSerial');

export async function requestUsbPort(): Promise<UsbPort> {
  if (!nativeUsb) return navigator.serial.requestPort();
  const device = await UsbSerial.requestPort();
  let readable: ReadableStream<Uint8Array> | null = null;
  let writable: WritableStream<Uint8Array> | null = null;
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
  let ended = false;
  let handles: PluginListenerHandle[] = [];
  const cleanup = async () => {
    for (const handle of handles) await handle.remove();
    handles = [];
  };
  return {
    get readable() { return readable; },
    get writable() { return writable; },
    getInfo: () => ({ usbVendorId: device.vendorId, usbProductId: device.productId }),
    async open({ baudRate }) {
      readable = new ReadableStream({
        start(value) { controller = value; },
        cancel() { ended = true; },
      });
      try {
        handles.push(await UsbSerial.addListener('data', ({ data }) => {
          if (!ended) controller!.enqueue(Uint8Array.from(atob(data), char => char.charCodeAt(0)));
        }));
        handles.push(await UsbSerial.addListener('disconnected', ({ message }) => {
          if (!ended) { ended = true; controller!.error(new Error(message)); }
        }));
        await UsbSerial.open({ deviceId: device.deviceId, baudRate });
        writable = new WritableStream({
          async write(bytes) {
            let binary = '';
            for (const byte of bytes) binary += String.fromCharCode(byte);
            await UsbSerial.write({ data: btoa(binary) });
          },
        });
      } catch (cause) {
        await cleanup(); await UsbSerial.close().catch(() => {});
        throw cause;
      }
    },
    async close() {
      await cleanup();
      try { await UsbSerial.close(); }
      finally {
        if (!ended) { ended = true; controller?.close(); }
        readable = null; writable = null;
      }
    },
  };
}
