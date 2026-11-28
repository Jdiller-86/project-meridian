// Run against a production build (the dev server doesn't install an offline worker).
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { enterCampaign } from '../visual/enter-campaign.mjs';

const [origin, executablePath] = process.argv.slice(2);
const browser = await chromium.launch({executablePath});
try {
  const context = await browser.newContext({baseURL:origin});
  await context.addInitScript(() => localStorage.setItem('meridian-muted', 'true'));
  const musicRequests = new Set();
  context.on('request', request => {
    if (request.url().includes('/assets/music/')) musicRequests.add(new URL(request.url()).pathname);
  });
  const page = await context.newPage();
  await page.goto('/');
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, undefined, {timeout:120000});
  const catalogue = () => page.evaluate(async () => {
    const keys = await Promise.all((await caches.keys()).map(async name => (await caches.open(name)).keys()));
    return keys.flat().map(r => new URL(r.url).pathname);
  });
  const first = await catalogue();
  assert(first.includes('/index.html'));
  assert(!first.some(p => p.endsWith('.mp3')));
  assert.equal(musicRequests.size, 0, 'a muted fresh visit must not download audio');
  await page.locator('#start-sound').click();
  const title = '/assets/music/empires-beyond-the-horizon.mp3';
  const waitForRecording = path => page.waitForFunction(async path => {
    const a = document.querySelector('#soundtrack');
    return !a.paused && a.currentTime > 0 && a.currentSrc.endsWith(path) && !!await caches.match(path);
  }, path, {timeout:60000});
  await waitForRecording(title);
  await enterCampaign(page);
  const motif = '/assets/music/rome-theme-motif.mp3';
  await waitForRecording(motif);
  await context.setOffline(true);
  const result = await page.evaluate(async path => {
    const response = await fetch(path, {headers:{Range:'bytes=2000-2127'}});
    return [response.status, (await response.arrayBuffer()).byteLength];
  }, motif);
  assert.deepEqual(result, [206, 128]);
  await page.reload();
  await page.locator('#start-sound').click();
  await waitForRecording(title);
  assert.deepEqual((await catalogue()).filter(p => p.endsWith('.mp3')).sort(), [title, motif].sort());
  console.log('Fresh visit cached', first.length, 'game files and no music. Played the title and Rome motif, started a campaign, sought offline and replayed the title offline.');
} finally {
  await browser.close();
}
