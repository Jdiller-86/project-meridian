import { writeFileSync } from 'node:fs';
import { defineConfig } from 'vite';
export default defineConfig({
  publicDir: false,
  ssr: { noExternal: true, target: 'webworker' },
  build: {
    ssr: 'rooms/pagesWorker.mjs',
    outDir: 'dist',
    emptyOutDir: false,
    target: 'es2022',
    minify: true,
    rollupOptions: { output: { entryFileNames: '_worker.js', format: 'es' } },
  },
  plugins: [{
    name: 'pages-routes',
    closeBundle() {
      writeFileSync('dist/_routes.json', JSON.stringify({ version: 1, include: ['/rooms/v1/*'], exclude: [] }, null, 2));
    },
  }],
});
