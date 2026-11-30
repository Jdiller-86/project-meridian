import { createHash } from 'node:crypto';
import { readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const files = [];
const music = [];
for (const entry of await readdir(dist, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) continue;
  const fullPath = join(entry.parentPath, entry.name);
  const path = relative(dist, fullPath).split(sep).join('/');
  // The map loads packed sheets. The interface uses individual unit portraits.
  if (path.endsWith('.gif') ||
      /^assets\/(terrain_connected|ambient)\/[^/]+\/frames\//.test(path) ||
      (/^assets\/units\/[^/]+\/frames\//.test(path) && !/\/idle_(ne|se)\.png$/.test(path))) {
    await unlink(fullPath);
    continue;
  }
  if (path.startsWith('assets/music/') && path.endsWith('.mp3')) {
    music.push(path);
    continue;
  }
  // Keep alternate atlas formats and historical art available online for reference.
  if (path !== 'sw.js' && !/^assets\/(terrain|terrain_suite|cities\/ancient_city)\//.test(path) &&
      !/^assets\/ui\/(actions|codex|controls|eras|icons|techs)\/atlas\.(json|png)$/.test(path) &&
      !/^assets\/landmarks\/atlas\./.test(path) &&
      !path.startsWith('assets/ui/tactical/frames/') && !path.startsWith('assets/terrain_connected/roads/atlas.') &&
      !/^assets\/terrain_connected\/(ground|features|fog_cartography)\//.test(path)) files.push(path);
}
files.sort();
const hash = createHash('sha256');
for (const file of files) hash.update(file).update(await readFile(join(dist, file)));
const musicHash = createHash('sha256');
for (const file of music.sort()) musicHash.update(file).update(await readFile(join(dist, file)));
const musicCache = 'project-meridian-music-' + musicHash.digest('hex').slice(0, 16);
const cache = 'project-meridian-' + hash.digest('hex').slice(0, 16);
const version = (await readFile(join(dist, 'index.html'), 'utf8')).match(/id="start-version">([^<]+)</)?.[1];
if (!version) throw new Error('Missing build version');
await writeFile(
  join(dist, 'sw.js'),
  `
const CACHE = ${JSON.stringify(cache)};
const FILES = ${JSON.stringify(files.map((f) => (f === 'index.html' ? '/' : '/' + f)))};
const MUSIC_CACHE = ${JSON.stringify(musicCache)};
const MUSIC = new Set(${JSON.stringify(music.map((f) => '/' + f))});
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(FILES.map(url => new Request(url, {cache:'reload'})))));
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith('project-meridian-') && name !== CACHE && name !== MUSIC_CACHE) await caches.delete(name);
    await self.clients.claim();
  })());
});
// Fetch one complete recording so subsequent byte ranges can be served offline.
const filling = new Map();
async function recording(path, event) {
  const cache = await caches.open(MUSIC_CACHE);
  if (filling.has(path)) await filling.get(path);
  const hit = await cache.match(path);
  if (hit) return hit;
  const response = await fetch(path);
  if (response.status === 200) {
    const stored = cache.put(path, response.clone()).catch(() => {}).finally(() => filling.delete(path));
    filling.set(path, stored);
    event.waitUntil(stored);
  }
  return response;
}
self.addEventListener('message', event => {
  const reply = event.ports[0];
  if (reply && event.data === 'update-version') {
    reply.postMessage(${JSON.stringify(version)});
    return;
  }
  if (reply && (event.data === 'update-check' || event.data === 'update-apply')) {
    event.waitUntil((async () => {
      const tabs = await self.clients.matchAll({type:'window', includeUncontrolled:true});
      if (tabs.some(tab => tab.id !== event.source?.id && tab.url.startsWith(self.registration.scope))) {
        reply.postMessage('Save and close your other Meridian tabs, then try again.');
        return;
      }
      reply.postMessage('ready');
      if (event.data === 'update-apply') await self.skipWaiting();
    })());
    return;
  }
  const path = event.data?.played;
  if (MUSIC.has(path)) event.waitUntil(recording(path, event).then(response => response.body?.cancel()));
});
self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/rooms/')) return;
  event.respondWith((async () => {
    if (!MUSIC.has(url.pathname)) {
      const cache = await caches.open(CACHE);
      const cached = await cache.match(request.mode === 'navigate' ? '/' : request, {ignoreVary:true});
      if (cached) {
        return cached.redirected
          ? new Response(cached.body, { status: cached.status, statusText: cached.statusText, headers: cached.headers })
          : cached;
      }
      return fetch(request);
    }
    const cached = await recording(url.pathname, event);
    const range = request.headers.get('Range');
    // The initial open-ended read can stream immediately as a complete HTTP 200 response.
    if (!range || range === 'bytes=0-' || cached.status !== 200) return cached;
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
