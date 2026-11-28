import { expect, test } from '@playwright/test';

test('ships meet the water on coast and ocean without hovering above a land marker', async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/');
  const { ring, ships, waterlines, badgeGap } = await page.evaluate(async () => (await import('/visual/scenes.js')).shipWaterlineScene());
  expect(ring).toBe(false);
  expect(ships.map(s => s.type).sort()).toEqual(['caravel', 'cruiser', 'galley']);
  for (const ship of ships) {
    expect(ship.onSurface).toBe(true);
    expect(ship.groundMarker).toBe(false);
  }
  for (const { frame, lostInk, water } of waterlines) {
    expect(lostInk, frame).toBe(0);
    expect(water, frame).toBeGreaterThan(0);
  }
  expect(badgeGap).toBeGreaterThanOrEqual(2);
  expect(badgeGap).toBeLessThanOrEqual(5);
  await page.screenshot({ path: info.outputPath('waterlines.png'), clip: { x: 290, y: 188, width: 700, height: 320 } });
});
