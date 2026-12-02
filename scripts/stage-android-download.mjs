import { mkdir, copyFile, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const apk = new URL('../android/app/build/outputs/apk/debug/app-debug.apk', import.meta.url);
const destination = new URL('../dist/downloads/', import.meta.url);
const bytes = await readFile(apk);
await mkdir(destination, { recursive: true });
await copyFile(apk, new URL('army-mesh-0.7.1-debug.apk', destination));
await writeFile(new URL('army-mesh-0.7.1-debug.apk.sha256', destination), createHash('sha256').update(bytes).digest('hex') + '  army-mesh-0.7.1-debug.apk\n');
console.log('Android test APK staged in dist/downloads');
