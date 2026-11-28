import { test, expect } from '@playwright/test';

for (const naval of [false,true]) test('legible movement range and hidden attacks for a ' + (naval ? 'galley' : 'warrior'), async ({page}, info) => {
  await page.setViewportSize({width:960,height:560});
  await page.goto('/');
  const {contrastPixels, ...result} = await page.evaluate(async ship => (await import('/visual/scenes.js')).movementWashScene(ship), naval);
  expect(result).toEqual({move:'move',attack:'attack',blocked:false,hidden:false,cleared:0});
  expect(contrastPixels).toBeGreaterThan(20);
  await page.locator('#app canvas').screenshot({path:info.outputPath('movement-wash.png')});
});
