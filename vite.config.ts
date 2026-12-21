import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
// src-tauri holds the Rust build (target/). Watching it makes Vite crash on Windows while cargo writes locked DLLs (EBUSY).
export default defineConfig({ plugins: [react()], clearScreen: false, server: { host: '127.0.0.1', port: 3020, strictPort: true, watch: { ignored: ['**/src-tauri/**'] } } });
