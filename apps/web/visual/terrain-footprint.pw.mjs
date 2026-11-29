import { expect, test } from '@playwright/test';
import { enterCampaign } from './enter-campaign.mjs';

for (const renderer of ['webgl', 'canvas']) {
  test(`terrain stays inside surveyed tiles while panning and zooming with ${renderer}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto(renderer === 'canvas' ? '/?renderer=canvas' : '/');
    const result = await page.evaluate(async () => (await import('/visual/scenes.js')).checkTerrainFootprint());
    expect(result.renderer).toBe(renderer);
    for (const frame of result.frames) {
      expect(frame.parchment).toBeGreaterThan(300);
      expect(frame.painted).toBeGreaterThan(300);
      expect(frame.leaks).toBe(0);
      expect(frame.masksMatch).toBe(true);
    }
  });
}

test('compatibility link resumes a campaign and saves the next turn', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await enterCampaign(page);
  await page.goto('/?renderer=canvas');
  await expect(page.locator('#start-continue')).toBeVisible();
  await enterCampaign(page);
  expect(await page.locator('#app canvas').evaluate(canvas => Boolean(canvas.getContext('2d')))).toBe(true);
  await page.locator('#btn-end-turn').click();
  await page.locator('#decision-end').click();
  await expect(page.locator('#hud-turn')).toHaveText('2');
  await expect(page.locator('#hud')).not.toHaveAttribute('aria-busy', 'true');
  await page.goto('/');
  await enterCampaign(page);
  await expect(page.locator('#hud-turn')).toHaveText('2');
  expect(errors).toEqual([]);
});
