import { defineConfig } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

// The renderer is bundled completely offline; the Electron main process loads
// dist/renderer/index.html from disk in production.
export default defineConfig({
  root: path.join(here, 'src', 'renderer'),
  base: './',
  plugins: [],
  server: {
    port: 5183,
    strictPort: true
  },
  build: {
    outDir: path.join(here, 'dist', 'renderer'),
    emptyOutDir: true,
    target: 'chrome130',
    sourcemap: false,
    assetsInlineLimit: 4096,
    chunkSizeWarningLimit: 1600
  }
});
