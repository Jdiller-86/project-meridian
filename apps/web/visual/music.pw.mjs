import { expect, test } from '@playwright/test';
import { enterCampaign } from './enter-campaign.mjs';

test('music eases up from silence and follows the volume slider throughout the fade', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('meridian-muted', 'true');
    window.musicStarts = [];
    document.addEventListener('playing', event => {
      if (event.target.id === 'soundtrack') window.musicStarts.push(event.target.volume);
    }, true);
  });
  await page.goto('/');
  await page.locator('#start-sound').click();
  await page.locator('#start-settings').click();
  const music = page.locator('#soundtrack');
  await expect.poll(() => music.evaluate(a => a.volume)).toBeGreaterThan(.01);
  const { before, after } = await page.locator('#music-volume').evaluate(slider => {
    const audio = document.getElementById('soundtrack');
    const before = audio.volume;
    slider.value = '30';
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    return { before, after: audio.volume };
  });
  expect(before).toBeLessThan(.55);
  expect(after).toBeCloseTo(before * .30 / .55, 5);
  await expect.poll(() => music.evaluate(a => a.volume)).toBe(.30);
  await page.keyboard.press('Escape');
  await page.locator('#start-sound').click();
  await expect(music).toHaveJSProperty('volume', 0);
  await page.locator('#start-sound').click();
  await expect.poll(() => page.evaluate(() => window.musicStarts)).toEqual([0, 0]);
  await expect.poll(() => music.evaluate(a => a.volume)).toBe(.30);
});

test('title and era recordings play, advance, and respect the saved sound preference', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    const later = window.setTimeout.bind(window);
    window.setTimeout = (fn, ms, ...args) => {
      if (ms >= 120000 && ms <= 180000) {
        window.endMusicRest = fn;
        return later(fn, ms, ...args);
      }
      return later(fn, ms, ...args);
    };
  });
  await page.goto('/');
  const music = page.locator('#soundtrack');
  const playing = async (track) => {
    await expect.poll(() => music.evaluate((audio, name) =>
      audio.currentSrc.endsWith('/' + name + '.mp3') && !audio.paused &&
      audio.duration > 120 && audio.currentTime > 0, track),
    ).toBe(true);
  };
  // An ordinary menu gesture also unlocks audio in browsers that block autoplay.
  await page.locator('#start-codex').click();
  await playing('empires-beyond-the-horizon');
  await page.keyboard.press('Escape');
  await page.locator('#start-sound').click();
  await expect(music).toHaveJSProperty('paused', true);
  await page.reload();
  await expect(page.locator('#start-sound')).toHaveAttribute('aria-pressed', 'true');
  await enterCampaign(page);
  await expect(music).toHaveJSProperty('paused', true);
  await page.locator('#btn-mute').click();
  await playing('cradle-of-dawn');

  for (const [era, first, second] of [
    [2, 'court-and-countryside', 'feudal-lands'],
    [3, 'iron-and-steam', 'wheels-of-progress'],
    [4, 'information-age', 'global-network'],
  ]) {
    await page.evaluate(async era => {
      const { listSaves, loadGameState, saveGameState } = await import('/src/storage/saveStore.ts');
      const state = await loadGameState((await listSaves()).find(slot => slot.id === slot.campaignId).id);
      state.civs.find(c => c.isHuman).era = era;
      await saveGameState('manual', state);
    }, era);
    await page.locator('#btn-load').click();
    await page.locator('#save-list [data-kind=manual]').first().getByRole('button', {name:'Load', exact:true}).click();
    await page.locator('#decision-map').click();
    await expect.poll(() => music.evaluate((audio, tracks) => tracks.some(t => audio.currentSrc.endsWith(t + '.mp3')) && !audio.paused, [first, second])).toBe(true);
    const initial = await music.evaluate(a => a.currentSrc.split('/').pop().replace('.mp3', ''));
    await playing(initial);
    await page.evaluate(() => { window.endMusicRest = null; });
    for (let i = 0; i < 2; i++) {
      await music.evaluate(a => { a.currentTime = a.duration - .15; });
      await expect.poll(() => music.evaluate(a => a.paused || a.currentTime < 2)).toBe(true);
      if (await page.evaluate(() => !!window.endMusicRest)) break;
    }
    await expect.poll(() => page.evaluate(() => !!window.endMusicRest)).toBe(true);
    await page.locator('#hud-turn').click();
    await expect(music).toHaveJSProperty('paused', true);
    await page.evaluate(() => window.endMusicRest());
    await playing(initial === first ? second : first);
  }
});

test('menu dismissals play one brief paper tap through the effects volume', async ({ page }) => {
  await page.addInitScript(() => {
    window.paperCues = [];
    const outputs = new WeakMap();
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (destination, ...args) {
      outputs.set(this, destination);
      return connect.call(this, destination, ...args);
    };
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      const bus = outputs.get(outputs.get(this));
      if (bus instanceof GainNode) window.paperCues.push({ length: this.buffer.duration, gain: bus.gain.value });
      return start.apply(this, args);
    };
  });
  await page.goto('/');
  const cues = () => page.evaluate(() => window.paperCues);
  await page.locator('#start-settings').click();
  await page.locator('#effects-volume').press('ArrowLeft');
  await page.locator('#settings button[aria-label="Close settings"]').click();
  await expect.poll(cues).toHaveLength(1);
  const [tap] = await cues();
  expect(tap.gain).toBeCloseTo(.99);
  expect(tap.length).toBeLessThan(.1);

  await page.locator('#start-codex').click();
  await expect.poll(cues).toHaveLength(2);
  expect((await cues())[1].length).toBeGreaterThan(tap.length);
  await page.keyboard.press('Escape');
  await expect.poll(cues).toHaveLength(3);
  expect((await cues())[2].length).toBe(tap.length);

  await page.locator('#start-sound').click();
  await page.locator('#start-codex').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#codex-modal')).not.toBeVisible();
  await page.locator('#start-sound').click();
  await page.locator('#start-settings').click();
  await page.locator('#effects-volume').press('Home');
  await page.keyboard.press('Escape');
  await expect(page.locator('#settings')).not.toBeVisible();
  await expect.poll(cues).toHaveLength(3);
});
