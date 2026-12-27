import legacy from '@vitejs/plugin-legacy';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const at = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  // The second build is for old TV browsers (Samsung from 2017, LG from 2018); newer browsers never load it.
  // QUICK=1 leaves it out, for tests while working.
  plugins: [react(), !process.env.QUICK && legacy({ targets: ['chrome >= 53', 'safari >= 12', 'firefox >= 78'], modernTargets: ['chrome >= 80', 'safari >= 14', 'firefox >= 80'] })],
  resolve: {
    alias: [
      // The Windows app's code runs unchanged; the parts of Windows it asks for are answered by src/pc/bridge.
      { find: /^@tauri-apps\/(?:api|plugin)[/-]([a-z]+)$/, replacement: at('./src/pc/bridge/$1.ts') },
      { find: '@solapuri/local-adapter', replacement: at('./src/pc/local-adapter/index.ts') },
      { find: '@solapuri/core', replacement: at('./src/pc/core/index.ts') },
      { find: /^@root\//, replacement: at('./') },
    ],
  },
  optimizeDeps: { exclude: ['@sqlite.org/sqlite-wasm'] },
  worker: { format: 'es' },
  build: { outDir: 'dist', chunkSizeWarningLimit: 4000 },
});
