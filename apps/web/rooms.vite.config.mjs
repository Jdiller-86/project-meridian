import { defineConfig } from 'vite';
export default defineConfig({
  publicDir:false,
  ssr:{noExternal:true},
  build:{ssr:'rooms/server.mjs', outDir:'dist-rooms', target:'node22', minify:false,
    rollupOptions:{output:{entryFileNames:'rooms.mjs'}}},
});
