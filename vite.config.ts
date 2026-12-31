import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// The SuperCloud reads the assistant's tool definitions from mcp-tools.json next to the bundle (docs/SUPERCLOUD.md).
function toolManifest(): Plugin {
  return {
    name: 'paint-mcp-tools',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'mcp-tools.json', source: readFileSync('src/supercloud/mcp-tools.json', 'utf8') });
    },
  };
}

// `vite build --mode platform` builds the browser tool for the SuperCloud workplace: relative addresses, so the same
// bundle runs under /werkplek/app/paint/ on every customer site, and no desktop or network features.
export default defineConfig(({ mode }) => {
  const platform = mode === 'platform';
  return {
    plugins: [react(), ...(platform ? [toolManifest()] : [])],
    base: platform ? './' : '/',
    define: { __OPENAEC_PLATFORM__: JSON.stringify(platform) },
    build: platform ? { outDir: 'dist-platform', emptyOutDir: true } : {},
    clearScreen: false,
    // src-tauri and tests/saver hold Rust builds (target/). Watching them makes Vite crash on Windows while cargo writes locked DLLs (EBUSY).
    server: { host: '127.0.0.1', port: 3020, strictPort: true, watch: { ignored: ['**/src-tauri/**', '**/target/**'] } },
    // Only src/image.worker.ts imports ImageMagick, and Vite finds a worker's imports when the worker first loads.
    // Without a cached optimization it would then bundle the package and reload the page, dropping the file being opened.
    optimizeDeps: { include: ['@imagemagick/magick-wasm'] },
  };
});
