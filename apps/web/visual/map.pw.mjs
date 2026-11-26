import { test, expect } from '@playwright/test';

for (const scene of ['capital', 'unoccupied', 'frontier']) {
  test('painted ownership boundary follows the save: ' + scene, async ({ page }, info) => {
    await page.goto('/');
    await page.locator('#hud:not([inert])').waitFor();
    const samples = await page.evaluate(
      async (name) => (await import('/visual/scenes.js')).prepareScene(name),
      scene,
    );
    expect(samples.length).toBeGreaterThan(100);
    await page.reload();
    await page.locator('#hud:not([inert])').waitFor();
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    const shot = await page
      .locator('#app canvas')
      .screenshot({ path: info.outputPath(scene + '.png'), style: '#hud { visibility: hidden }' });
    await info.attach(scene, { body: shot, contentType: 'image/png' });
    // Compare two actor-only control scenes to locate actual opaque troop pixels.
    // Unoccupied and mountain-frontier saves independently require the entire perimeter.
    const masks = [];
    if (scene === 'capital')
      for (const kind of ['actors', 'plain']) {
        await page.evaluate(
          async (kind) => (await import('/visual/scenes.js')).prepareScene(kind),
          kind,
        );
        await page.reload();
        await page.locator('#hud:not([inert])').waitFor();
        await page.evaluate(
          () =>
            new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
        );
        masks.push(
          (
            await page.locator('#app canvas').screenshot({ style: '#hud { visibility: hidden }' })
          ).toString('base64'),
        );
      }
    const missing = await page.evaluate(
      async ({ samples, png, masks }) => {
        async function pixels(encoded) {
          const image = new Image();
          image.src = 'data:image/png;base64,' + encoded;
          await image.decode();
          const ctx = document.createElement('canvas').getContext('2d');
          ctx.canvas.width = image.width;
          ctx.canvas.height = image.height;
          ctx.drawImage(image, 0, 0);
          return ctx.getImageData(0, 0, image.width, image.height);
        }
        const map = await pixels(png);
        const [troops, empty] = await Promise.all(masks.map(pixels));
        const data = map.data;
        const interior = new Map();
        const missing = new Set();
        for (const { x, y, edge, color, sameCity } of samples) {
          const rgb = color.match(/\w\w/g).map((n) => parseInt(n, 16));
          let found = false;
          let obscured = false;
          for (let dy = -1; dy <= 1; dy++)
            for (let dx = -1; dx <= 1; dx++) {
              const p = 4 * ((Math.floor(y) + dy) * map.width + Math.floor(x) + dx);
              if (
                troops &&
                [0, 1, 2].some((c) => Math.abs(troops.data[p + c] - empty.data[p + c]) > 8)
              )
                obscured = true;
              if (rgb.every((value, i) => Math.abs(data[p + i] - value) <= 20)) found = true;
            }
          if (sameCity) {
            if (found) interior.set(edge, (interior.get(edge) ?? 0) + 1);
          } else if (!found && !obscured) missing.add(edge);
        }
        for (const [edge, count] of interior)
          if (count >= 14) missing.add('Unexpected interior line ' + edge);
        return [...missing];
      },
      { samples, png: shot.toString('base64'), masks },
    );
    expect(missing, 'Tile sides with missing border pixels').toEqual([]);
  });
}
