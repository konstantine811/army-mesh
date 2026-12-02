import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.armymesh.app',
  appName: 'army-mesh',
  webDir: 'dist',
  android: { allowMixedContent: false, adjustMarginsForEdgeToEdge: 'disable' },
};
export default config;
