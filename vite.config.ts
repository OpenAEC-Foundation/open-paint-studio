import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({
  plugins: [react()], clearScreen: false,
  // src-tauri holds the Rust build (target/). Watching it makes Vite crash on Windows while cargo writes locked DLLs (EBUSY).
  server: { host: '127.0.0.1', port: 3020, strictPort: true, watch: { ignored: ['**/src-tauri/**'] } },
  // Only src/image.worker.ts imports ImageMagick, and Vite finds a worker's imports when the worker first loads.
  // Without a cached optimization it would then bundle the package and reload the page, dropping the file being opened.
  optimizeDeps: { include: ['@imagemagick/magick-wasm'] },
});
