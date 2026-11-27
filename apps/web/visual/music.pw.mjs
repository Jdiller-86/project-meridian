import { expect, test } from '@playwright/test';
import { enterCampaign } from './enter-campaign.mjs';

test('title and era recordings play, advance, and respect the saved sound preference', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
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
  await expect(page.locator('#start-sound')).toHaveText('Enable sound');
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
      const { loadGameState, saveGameState } = await import('/src/storage/saveStore.ts');
      const state = await loadGameState('autosave');
      state.civs.find(c => c.isHuman).era = era;
      await saveGameState('manual', state);
    }, era);
    await page.locator('#btn-load').click();
    await playing(first);
    await music.evaluate(audio => { audio.currentTime = audio.duration - .2; });
    await playing(second);
  }
});
