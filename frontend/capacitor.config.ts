import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.fogmode.app',
  appName: 'Fog Mode',
  webDir: 'dist',
  server: {
    androidScheme: 'https'
  }
};

export default config;
