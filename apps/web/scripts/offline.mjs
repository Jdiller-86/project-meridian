// Run after Vite so every generated JS chunk, font and game atlas is available on first offline launch.
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const files = (await readdir(dist, { recursive: true, withFileTypes: true }))
  .filter((entry) => entry.isFile())
  .map((entry) => relative(dist, join(entry.parentPath, entry.name)).split(sep).join('/'))
  // The renderer uses packed sheets. Keep the individual terrain and unit frames used by the Codex.
  .filter((path) => !path.endsWith('.gif') && path !== 'sw.js')
  .filter((path) => !/^assets\/(terrain_connected|ambient)\/[^/]+\/frames\//.test(path))
  .filter((path) => !/^assets\/units\/[^/]+\/frames\//.test(path) || /\/idle_(?:ne|se)\.png$/.test(path))
  .filter((path) => !/^assets\/terrain_connected\/(ground|features|fog_cartography)\//.test(path))
  .filter((path) => !path.startsWith('assets/terrain_suite/'))
  .sort();
const hash = createHash('sha256');
for (const file of files) hash.update(file).update(await readFile(join(dist, file)));
const cache = 'project-meridian-' + hash.digest('hex').slice(0, 16);
await writeFile(
  join(dist, 'sw.js'),
  `
const CACHE = ${JSON.stringify(cache)};
const FILES = ${JSON.stringify(files.map((f) => '/' + f))};
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(FILES.map(url => new Request(url, {cache:'reload'})))));
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith('project-meridian-') && name !== CACHE) await caches.delete(name);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    // This cache holds one representation per static file. Module loads can send
    // an Origin header that differs from the installation request.
    const cached = await cache.match(request.mode === 'navigate' ? '/index.html' : request, { ignoreVary: true });
    if (!cached) return fetch(request);
    // Media players seek by byte range, including when the whole song is cached offline.
    const range = request.headers.get('Range');
    if (!range || !new URL(request.url).pathname.startsWith('/assets/music/')) return cached;
    const match = /^bytes=([0-9]*)-([0-9]*)$/.exec(range);
    if (!match || (!match[1] && !match[2])) return cached;
    const body = await cached.blob();
    const start = match[1] ? Number(match[1]) : Math.max(0, body.size - Number(match[2]));
    const end = match[1] && match[2] ? Math.min(Number(match[2]), body.size - 1) : body.size - 1;
    if (start > end || start >= body.size)
      return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + body.size } });
    return new Response(body.slice(start, end + 1), { status: 206, headers: {
      'Content-Type': 'audio/mpeg', 'Accept-Ranges': 'bytes', 'Content-Length': String(end - start + 1),
      'Content-Range': 'bytes ' + start + '-' + end + '/' + body.size,
    } });
  })());
});
`,
);
