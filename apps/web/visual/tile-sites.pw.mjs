import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';

for (const backend of ['webgl','canvas']) {
  test(`map sites stand out on their terrain, in combinations and across fog and wrap (${backend})`, async ({page}, info) => {
    await page.goto(backend === 'canvas' ? '/?renderer=canvas' : '/');
    const { renderer, contrast, failures, names, drawn, samples, image } = await page.evaluate(async () =>
      (await import('/visual/tile-sites.js')).inspectTileSites());
    const file = info.outputPath('painted-tile-sites.png');
    await writeFile(file, Buffer.from(image.split(',')[1], 'base64'));
    await info.attach('Tile sites in the production renderer', {path: file, contentType: 'image/png'});
    await writeFile(info.outputPath('contrast.json'), JSON.stringify(contrast));
    expect(renderer).toBe(backend);
    expect(drawn.sort()).toEqual(names.sort());
    expect(samples).toBe(40);
    expect(failures).toEqual([]);
  });
}
