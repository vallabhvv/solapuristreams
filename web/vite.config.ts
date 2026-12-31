import legacy from '@vitejs/plugin-legacy';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const at = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  // The second build is for old TV browsers (Samsung from 2017, LG from 2018); newer browsers never load it.
  // QUICK=1 leaves it out, for tests while working.
  // Browsers from Chrome 64 on take the first build, so it must not be newer than that: with 80 here, TVs of 2020 and 2021 stayed white.
  plugins: [react(), !process.env.QUICK && legacy({ targets: ['chrome >= 53', 'safari >= 12', 'firefox >= 78'], modernTargets: ['chrome >= 64', 'safari >= 12', 'firefox >= 78'], modernPolyfills: ['es.global-this', 'es.object.from-entries', 'es.object.has-own', 'es.array.flat', 'es.array.flat-map', 'es.array.at', 'es.array.find-last', 'es.string.at-alternative', 'es.string.match-all', 'es.string.replace-all', 'es.typed-array.at', 'es.promise.all-settled', 'es.promise.any', 'web.queue-microtask'] })],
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
  build: { outDir: 'dist', cssTarget: ['chrome64', 'safari12'], chunkSizeWarningLimit: 4000, reportCompressedSize: false, ...(process.env.QUICK && { minify: false }) },
});
