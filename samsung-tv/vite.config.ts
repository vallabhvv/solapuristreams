import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Samsung Tizen TVs run .wgt bundles over file:// where <script type="module" crossorigin>
 * can fail MIME/CORS checks on Chromium M56-M85. Convert the built entry tag to classic defer.
 */
function tizenClassicScriptPlugin(): Plugin {
  return {
    name: 'tizen-classic-script',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace(
        /<script\b([^>]*)\btype="module"([^>]*)><\/script>/gi,
        (_m, before, after) => {
          const cleaned = `${before}${after}`.replace(/\s*crossorigin\b(?:="[^"]*")?/gi, '');
          return `<script defer${cleaned}></script>`;
        },
      );
    },
  };
}

export default defineConfig({
  plugins: [react(), tizenClassicScriptPlugin()],
  // Relative paths are required for Tizen .wgt (file://) loading.
  base: './',
  build: {
    target: 'es2015',
    outDir: 'dist',
    assetsInlineLimit: 4096,
    rollupOptions: {
      output: {
        format: 'iife',
        name: 'SolapuriStreamsApp',
        inlineDynamicImports: true,
        entryFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash].[ext]',
      },
    },
  },
});
