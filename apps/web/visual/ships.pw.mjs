import { expect, test } from '@playwright/test';

test('ships meet the water on coast and ocean without hovering above a land marker', async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/');
  const { ring, ships, immersed } = await page.evaluate(async () => (await import('/visual/scenes.js')).shipWaterlineScene());
  expect(ring).toBe(false);
  expect(ships.map(s => s.type).sort()).toEqual(['caravel', 'cruiser', 'galley']);
  for (const ship of ships) {
    expect(ship.onSurface).toBe(true);
    expect(ship.groundMarker).toBe(false);
  }
  for (const pixels of immersed) expect(pixels).toBeGreaterThan(150);
  await page.screenshot({ path: info.outputPath('waterlines.png'), clip: { x: 290, y: 188, width: 700, height: 320 } });
});
