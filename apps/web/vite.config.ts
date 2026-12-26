import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { offlineBundle, pdfAssets } from './build/offline-bundle.ts';

export default defineConfig({
  plugins: [react(), pdfAssets(), offlineBundle()],
  build: {
    // Parallel checkouts of the same workspace can build side by side.
    outDir: process.env.READER_OUT_DIR ?? 'dist',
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
