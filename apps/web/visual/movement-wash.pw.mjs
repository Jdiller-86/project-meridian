import { test, expect } from '@playwright/test';

test('movement washes follow eligible tiles across the seam and conceal unseen attacks', async ({page}, info) => {
  await page.setViewportSize({width:960,height:560});
  await page.goto('/');
  const result = await page.evaluate(async () => (await import('/visual/scenes.js')).movementWashScene());
  expect(result).toEqual({move:'move',attack:'attack',water:false,hidden:false,cleared:0});
  await page.locator('#app canvas').screenshot({path:info.outputPath('movement-wash.png')});
});
