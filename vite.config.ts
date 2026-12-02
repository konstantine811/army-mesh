import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { nodePolyfills } from 'vite-plugin-node-polyfills';

// The published SDK bundles its logger with Node imports.
export default defineConfig({
  plugins: [react(), nodePolyfills({
    include: ['os', 'path', 'util'],
    overrides: { util: new URL('./src/browser-util.js', import.meta.url).pathname },
  })],
});
