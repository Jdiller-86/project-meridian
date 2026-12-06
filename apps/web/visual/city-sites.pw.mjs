import { expect, test } from '@playwright/test';
import { enterCampaign } from './enter-campaign.mjs';

// Hover each tile around the screen centre and return the first suggested-site reason found.
async function findSuggestion(page) {
  const feature = page.locator('#hud-feature');
  for (let ring = 0; ring <= 5; ring++)
    for (let dx = -ring; dx <= ring; dx++)
      for (let dy = -ring; dy <= ring; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
        await page.mouse.move(720 + (dx - dy) * 64, 450 + (dx + dy) * 32);
        const text = await feature.innerText();
        if (text.includes('Suggested city site')) return text;
      }
  return '';
}

test('a selected settler shows suggested city sites and says why each is good', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.locator('#campaign-choices:not([inert])').waitFor();
  await page.evaluate(async () => (await import('/visual/scenes.js')).prepareScene('unit-cycle'));
  await page.reload();
  await enterCampaign(page);
  for (let i = 0; i < 4 && await page.locator('#unit-name').innerText() !== 'Settler'; i++) await page.keyboard.press('n');
  await expect(page.locator('#unit-name')).toHaveText('Settler');
  const reason = await findSuggestion(page);
  expect(reason).toMatch(/^Suggested city site [123] · (only )?\d+ plots? that feed a citizen/);
  expect(reason).toMatch(/(tiles? away|settle here)/);
  await page.screenshot({ path: info.outputPath('city-sites.png') });

  // The suggestions can be turned off in Settings.
  await page.locator('#btn-settings').click();
  await page.locator('#settings-sites').uncheck();
  await page.keyboard.press('Escape');
  expect(await findSuggestion(page)).toBe('');
});
