import { defineConfig } from 'vite';
import { execFileSync } from 'node:child_process';

function gameVersion() {
  if (process.env.GITHUB_REF_TYPE === 'tag' && /^v\d+\.\d+\.\d+$/.test(process.env.GITHUB_REF_NAME ?? ''))
    return process.env.GITHUB_REF_NAME!;
  try {
    const description = execFileSync('git', ['describe', '--tags', '--match', 'v[0-9]*.[0-9]*.[0-9]*', '--abbrev=7'], {encoding:'utf8', stdio:['ignore','pipe','ignore']}).trim();
    const match = /^(v\d+\.\d+\.\d+)(?:-(\d+)-g([a-f0-9]+))?$/.exec(description);
    if (match) return match[2] ? match[1] + '+' + match[2] + '.' + match[3] : match[1];
  } catch { /* Source archives can run without Git metadata. */ }
  if (process.env.GITHUB_ACTIONS) throw new Error('No Meridian release tag found for this build.');
  return 'Development build';
}

export default defineConfig({
  plugins: [{name:'game-version', transformIndexHtml: html => html.replace('__MERIDIAN_VERSION__', gameVersion())}],
  server: {
    port: 5173,
    strictPort: true,
    proxy:process.env.VITE_ROOM_TEST === '1' ? {'/rooms/':'http://127.0.0.1:47833'} : undefined,
  },
  build: {
    target: 'es2022',
    rollupOptions: {
      output: {
        // The rules engine changes less often than the interface, so browsers can keep it cached.
        manualChunks: id => /[\\/]packages[\\/](sim-core|content)[\\/]|[\\/]node_modules[\\/](\.pnpm[\\/])?zod/.test(id) ? 'engine' : undefined,
      },
    },
  },
});
