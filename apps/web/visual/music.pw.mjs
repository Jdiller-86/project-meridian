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
  // Loads several saves and recordings; allow headroom under parallel load.
  test.setTimeout(120000);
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
      audio.duration > 110 && audio.currentTime > 0, track),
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
  await playing('rome-theme-motif');
  await music.evaluate(a => { a.currentTime = a.duration - .15; });
  await expect.poll(() => page.evaluate(() => !!window.endMusicRest)).toBe(true);
  await expect(music).toHaveJSProperty('paused', true);

  for (const [era, tracks] of [
    [1, ['cradle-of-dawn', 'dawn-of-civilization', 'first-fires', 'echoes-of-the-valley']],
    [2, ['court-and-countryside', 'feudal-lands', 'village-and-hearth', 'realms-and-borders']],
    [3, ['iron-and-steam', 'wheels-of-progress', 'age-of-machines', 'steam-and-ironworks']],
    [4, ['information-age', 'global-network', 'digital-horizon', 'skyline-and-silicon']],
  ]) {
    tracks.push('rome-forum-and-olive-groves-ambience');
    await page.evaluate(async era => {
      const { listSaves, loadGameState, saveGameState } = await import('/src/storage/saveStore.ts');
      const state = await loadGameState((await listSaves()).find(slot => slot.id === slot.campaignId).id);
      state.civs.find(c => c.isHuman).era = era;
      await saveGameState('manual', state);
    }, era);
    await page.locator('#btn-load').click();
    // The outgoing civilization ambience can also belong to the incoming era during the fade.
    await music.evaluate(a => { window.scoreLoaded = new Promise(resolve => a.addEventListener('loadedmetadata', resolve, {once:true})); });
    await page.locator('#save-list [data-kind=manual]').first().getByRole('button', {name:'Load', exact:true}).click();
    if (await page.locator('#turn-decisions').isVisible()) await page.locator('#decision-map').click();
    await page.evaluate(async () => { await window.scoreLoaded; });
    await expect.poll(() => music.evaluate((audio, tracks) => tracks.some(t => audio.currentSrc.endsWith(t + '.mp3')) && !audio.paused, tracks)).toBe(true);
    const initial = await music.evaluate(a => a.currentSrc.split('/').pop().replace('.mp3', ''));
    await playing(initial);
    await page.evaluate(() => { window.endMusicRest = null; });
    for (let i = 0; i < 4; i++) {
      // A busy machine can stall the seek before 'ended' fires; seek again rather than hang.
      await music.evaluate(a => new Promise(resolve => {
        const timer = setTimeout(resolve, 5000);
        a.addEventListener('ended', () => { clearTimeout(timer); resolve(); }, {once:true});
        a.currentTime = a.duration - .15;
      }));
      if (await page.evaluate(() => !!window.endMusicRest)) break;
    }
    await expect.poll(() => page.evaluate(() => !!window.endMusicRest)).toBe(true);
    await page.locator('#hud-turn').click();
    await expect(music).toHaveJSProperty('paused', true);
    await page.evaluate(() => window.endMusicRest());
    const next = tracks.filter(t => t !== initial);
    await expect.poll(() => music.evaluate((audio, names) => names.some(t => audio.currentSrc.endsWith('/' + t + '.mp3')) && !audio.paused && audio.currentTime > 0, next)).toBe(true);
  }
});

test('each civilization keeps its own ambience through all four eras', async ({page}) => {
  await page.goto('/');
  const rotations = await page.evaluate(async () => {
    const {SoundManager} = await import('/src/audio/SoundManager.ts');
    localStorage.setItem('meridian-muted', 'true');
    const audio = document.createElement('audio');
    audio.preload = 'none';
    const score = new SoundManager(audio);
    const filename = () => audio.src.split('/').pop().replace('.mp3', '');
    const later = window.setTimeout;
    let rest;
    window.setTimeout = (callback, ms, ...args) => {
      if (ms >= 120000 && ms <= 180000) { rest = callback; return 0; }
      return later(callback, ms, ...args);
    };
    const finish = () => {
      rest = undefined;
      audio.dispatchEvent(new Event('ended'));
      if (!rest) audio.dispatchEvent(new Event('ended'));
      if (!rest) throw Error('Missing quiet interval after ' + filename());
      rest();
    };
    try {
      const rows = [];
      for (const templateId of ['america', 'egypt', 'england', 'greece', 'mongolia', 'rome']) {
        score.setCampaign({era:1, templateId}, 'start');
        const motif = filename();
        for (const era of [1, 2, 3, 4]) {
          const before = filename();
          score.setCampaign({era, templateId}, 'update');
          if (filename() !== before) throw Error('Era change cut the current track short');
          const tracks = [];
          for (let i = 0; i < 10; i++) { finish(); tracks.push(filename()); }
          rows.push({templateId, era, motif, tracks});
        }
      }
      return rows;
    } finally { window.setTimeout = later; }
  });
  const eras = [
    ['cradle-of-dawn', 'dawn-of-civilization', 'echoes-of-the-valley', 'first-fires'],
    ['court-and-countryside', 'feudal-lands', 'realms-and-borders', 'village-and-hearth'],
    ['age-of-machines', 'iron-and-steam', 'steam-and-ironworks', 'wheels-of-progress'],
    ['digital-horizon', 'global-network', 'information-age', 'skyline-and-silicon'],
  ];
  const catalogue = new Set(['empires-beyond-the-horizon']);
  for (const {templateId, era, motif, tracks} of rotations) {
    expect(motif).toBe(templateId + '-theme-motif');
    const ambient = tracks.find(t => t.startsWith(templateId + '-') && t.endsWith('-ambience'));
    expect(ambient).toBeTruthy();
    const expected = [...eras[era - 1], ambient].sort();
    expect(tracks.slice(0, 5).sort()).toEqual(expected);
    expect(tracks.slice(5).sort()).toEqual(expected);
    expect(tracks[4]).not.toBe(tracks[5]);
    for (const t of [motif, ...tracks]) catalogue.add(t);
  }
  expect(catalogue.size).toBe(29);
  // Use the actual browser decoder on every recording, including the shorter English motif.
  for (const track of catalogue) {
    const seconds = await page.evaluate(async name => {
      const a = new Audio();
      a.preload = 'metadata';
      const ready = new Promise((ok, fail) => { a.onloadedmetadata = ok; a.onerror = fail; });
      a.src = '/assets/music/' + name + '.mp3';
      await ready;
      return a.duration;
    }, track);
    expect(seconds, track).toBeGreaterThan(110);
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
