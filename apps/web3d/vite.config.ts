import { defineConfig } from 'vite';

export default defineConfig({
  // Relative asset URLs so the build can be served from any folder.
  base: './',
  server: { port: 5183, strictPort: true },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
});
