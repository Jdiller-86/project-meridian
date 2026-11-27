import { expect, test } from '@playwright/test';

test('roadbeds meet at shared edges, show through forest and end at water', async ({ page }) => {
  await page.goto('/');
  const [junction, woods, hill, sea] = await page.evaluate(async () => {
    const draw = await (await import('/visual/scenes.js')).roadSurfaceScene();
    return [draw('grassland', 255), draw('forest', 255), draw('hills', 255), draw('ocean', 255)];
  });
  expect(junction.edges).toEqual(Array(8).fill(true));
  expect(junction.paired).toBe(true);
  expect(junction.center).toBe(true);
  expect(woods.ink).toBeGreaterThan(junction.ink * .35);
  expect(woods.ink).toBeLessThan(junction.ink * .98);
  expect(hill.ink).toBeGreaterThan(100);
  expect(sea.center).toBe(false);
  expect(sea.ink).toBeLessThan(junction.ink * .5);
});
