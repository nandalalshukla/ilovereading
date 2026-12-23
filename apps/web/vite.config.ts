import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { offlineBundle } from './build/offline-bundle.ts';

export default defineConfig({
  plugins: [react(), offlineBundle()],
  build: {
    rolldownOptions: {
      output: {
        assetFileNames: (asset) => asset.names.includes('eng.traineddata.gz')
          // Keep the model's compressed bytes intact across static HTTP servers.
          ? 'assets/eng.traineddata-[hash].bin'
          : 'assets/[name]-[hash][extname]',
      },
    },
  },
});
