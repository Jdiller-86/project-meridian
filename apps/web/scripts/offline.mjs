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
  .filter((path) =>
    !/^assets\/(terrain_connected|terrain_suite|cities|ambient)\/[^/]+\/frames\//.test(path) ||
    /^assets\/terrain_suite\/tiles\/frames\/\w+_0\.png$/.test(path),
  )
  .filter((path) => !/^assets\/units\/[^/]+\/frames\//.test(path) || /\/idle_(?:ne|se)\.png$/.test(path))
  .filter((path) => !/^assets\/terrain_connected\/(ground|features)\//.test(path))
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
    const cached = await cache.match(request.mode === 'navigate' ? '/index.html' : request);
    return cached || fetch(request);
  })());
});
`,
);
