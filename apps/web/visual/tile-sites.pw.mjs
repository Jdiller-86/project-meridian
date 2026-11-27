import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';

test('all map sites remain visible on their terrain, in combinations and across fog and wrap', async ({page}, info) => {
  await page.goto('/');
  const { failures, names, drawn, samples, image } = await page.evaluate(async () =>
    (await import('/visual/tile-sites.js')).inspectTileSites());
  const file = info.outputPath('painted-tile-sites.png');
  await writeFile(file, Buffer.from(image.split(',')[1], 'base64'));
  await info.attach('Tile sites in the production renderer', {path: file, contentType: 'image/png'});
  expect(drawn.sort()).toEqual(names.sort());
  expect(samples).toBe(35);
  expect(failures).toEqual([]);
});
