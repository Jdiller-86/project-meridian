import { expect, test } from '@playwright/test';

test('generated rivers are inked on the map', async ({ page }) => {
  await page.goto('/');
  const scene = await page.evaluate(async () => {
    document.getElementById('start-menu').hidden = true;
    return (await import('/visual/scenes.js')).riverScene();
  });
  expect(scene.rivers).toBeGreaterThan(3);
  expect(scene.ink).toBeGreaterThan(800);
});
