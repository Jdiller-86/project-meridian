import { defineConfig, type Plugin } from 'vite';
import { cpSync, existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The 3D prototype is the shipped 2D game with its map swapped out.
 * Every screen, panel and piece of chrome comes from apps/web unchanged; only the
 * world renderer (IsoMapView) is replaced by the Three.js one in src/MapView3D.ts.
 */
const here = dirname(fileURLToPath(import.meta.url));
const web = resolve(here, '../web');
const webPublic = join(web, 'public');
const ownPublic = join(here, 'public3d');
const isoView = join(web, 'src/renderer/IsoMapView');
const view3d = join(here, 'src/MapView3D.ts');

// The 2D map's sprite atlases and the 147 MB soundtrack are not needed by the 3D map or the panels.
function shipped(rel: string) {
  const p = rel.split(sep).join('/');
  if (p.startsWith('assets/music/') || p.startsWith('assets/ambient/')) return false;
  if (/\.gif$/.test(p) || (!p.startsWith('assets/ui/') && /(^|\/)atlas\.(png|json)$/.test(p))) return false;
  if (p.startsWith('assets/units/')) return /\/frames\/idle_se\.png$/.test(p);
  if (p.startsWith('assets/terrain_connected/')) return p.startsWith('assets/terrain_connected/portraits/');
  return true;
}

const MIME: Record<string, string> = {
  '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.json': 'application/json',
  '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.cur': 'image/x-icon',
};

function meridianShell(): Plugin {
  return {
    name: 'meridian-3d-shell',
    enforce: 'pre',
    // Swap the 2D map renderer for the 3D one wherever the game loads it.
    async resolveId(source, importer) {
      if (!importer || importer === view3d || !/IsoMapView(\.js|\.ts)?$/.test(source)) return null;
      const target = resolve(dirname(importer), source).replace(/\.(js|ts)$/, '');
      return target === isoView ? view3d : null;
    },
    transformIndexHtml: {
      order: 'pre',
      handler: () => readFileSync(join(web, 'index.html'), 'utf8')
        .replace('/src/main.ts', '/src/entry.ts')
        .replace('__MERIDIAN_VERSION__', '3D prototype')
        .replace('<title>', '<meta name="claude:search" content="A playable 3D version of Meridian, a turn-based strategy game, drawn like an ink and watercolour sketchbook diorama. Found cities, move armies, research technologies and win through diplomacy, culture, economy or conquest on continuous 3D terrain. Similar to a 4X civilization game." />\n    <title>'),
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = decodeURIComponent((req.url ?? '').split('?')[0]!);
        const file = path.startsWith('/3d/') ? join(ownPublic, path.slice(4)) : join(webPublic, path);
        if (!path.includes('..') && path !== '/' && existsSync(file) && statSync(file).isFile()) {
          res.setHeader('Content-Type', MIME[extname(file)] ?? 'application/octet-stream');
          res.end(readFileSync(file));
          return;
        }
        next();
      });
    },
    writeBundle(options) {
      const out = options.dir!;
      const walk = (dir: string): string[] => readdirSync(dir).flatMap(n => {
        const f = join(dir, n);
        return statSync(f).isDirectory() ? walk(f) : [f];
      });
      for (const f of walk(webPublic)) {
        const rel = relative(webPublic, f);
        if (shipped(rel)) cpSync(f, join(out, rel), { recursive: true });
      }
      cpSync(ownPublic, join(out, '3d'), { recursive: true });
      // The game names its art with root paths (/assets/...). Artifact hosting serves the build
      // from a sub-folder, so make every one of them relative to the page.
      for (const f of walk(out)) {
        if (!/\.(js|css|html)$/.test(f)) continue;
        // Scripts resolve URLs against the page; stylesheets against their own folder.
        const depth = f.endsWith('.css') ? relative(out, dirname(f)).split(sep).filter(Boolean).length : 0;
        const up = depth ? '../'.repeat(depth) : './';
        const text = readFileSync(f, 'utf8');
        const fixed = text.replace(/(["'`(])\/(assets|icons|3d|manifest)(\/|\.)/g, `$1${up}$2$3`);
        if (fixed !== text) writeFileSync(f, fixed);
      }
    },
  };
}

export default defineConfig({
  base: './',
  publicDir: false,
  plugins: [meridianShell()],
  server: { port: 5183, strictPort: true, fs: { allow: [resolve(here, '../..')] } },
  build: { target: 'es2022', assetsDir: '_app', chunkSizeWarningLimit: 4000 },
});
