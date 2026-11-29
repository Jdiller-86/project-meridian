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

test('animated compatibility map paints consecutive frames and Settings switches the same campaign', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await page.locator('#start-settings').click();
  await page.getByLabel('Compatibility renderer').check();
  await page.getByRole('button', {name:'Close settings'}).click();
  await enterCampaign(page);
  const canvas = page.locator('#app canvas');
  const paintedFrames = await canvas.evaluate(async element => {
    const ctx = element.getContext('2d');
    if (!ctx) return [];
    const counts = [];
    for (let frame = 0; frame < 8; frame++) {
      await new Promise(resolve => requestAnimationFrame(resolve));
      const {data} = ctx.getImageData(0, 0, element.width, element.height);
      let painted = 0;
      for (let i = 0; i < data.length; i += 4 * 113) {
        if (Math.abs(data[i]-69) + Math.abs(data[i+1]-72) + Math.abs(data[i+2]-60) > 24) painted++;
      }
      counts.push(painted);
    }
    return counts;
  });
  expect(paintedFrames).toHaveLength(8);
  expect(Math.min(...paintedFrames)).toBeGreaterThan(500);
  await page.locator('#btn-end-turn').click();
  await page.locator('#decision-end').click();
  await expect(page.locator('#hud-turn')).toHaveText('2');
  await expect(page.locator('#hud')).not.toHaveAttribute('aria-busy', 'true');
  const back = page.getByRole('button', {name:'Back to map'});
  if (await back.isVisible()) await back.click();
  await page.locator('#btn-settings').click();
  await expect(page.getByLabel('Compatibility renderer')).toBeChecked();
  await page.getByLabel('Compatibility renderer').uncheck();
  await page.getByRole('button', {name:'Save and switch renderer'}).click();
  await expect(page.locator('#settings')).toBeHidden();
  await expect(page.locator('#hud-turn')).toHaveText('2');
  await expect(page.locator('#hud:not([inert])')).toBeVisible();
  expect(await canvas.evaluate(element => Boolean(element.getContext('webgl2') || element.getContext('webgl')))).toBe(true);
  await page.goto('/?renderer=canvas');
  await page.locator('#start-settings').click();
  await expect(page.getByLabel('Compatibility renderer')).toBeChecked();
  await page.getByLabel('Compatibility renderer').uncheck();
  expect(new URL(page.url()).searchParams.has('renderer')).toBe(false);
  expect(errors).toEqual([]);
});
