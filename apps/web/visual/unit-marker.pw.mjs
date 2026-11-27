import { expect, test } from '@playwright/test';

test('unit lettering stays bright and above an opaque foreground at all map scales', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    window.markerAtZoom = await (await import('/visual/scenes.js')).unitMarkerScene();
  });
  let size;
  for (const zoom of [.45, 1, 2]) {
    const clip = await page.evaluate(z => window.markerAtZoom(z), zoom);
    size ??= [clip.width, clip.height];
    expect([clip.width, clip.height]).toEqual(size);
    const image = await page.screenshot({ clip });
    const counts = await page.evaluate(async png => {
      const image = new Image();
      image.src = 'data:image/png;base64,' + png;
      await image.decode();
      const ctx = document.createElement('canvas').getContext('2d');
      ctx.canvas.width = image.width;
      ctx.canvas.height = image.height;
      ctx.drawImage(image, 0, 0);
      const { data } = ctx.getImageData(0, 0, image.width, image.height);
      let lettering = 0, foreground = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] > 205 && data[i + 1] > 165 && data[i + 2] < 160) lettering++;
        if (data[i] > 200 && data[i + 1] < 50 && data[i + 2] > 200) foreground++;
      }
      return { lettering, foreground };
    }, image.toString('base64'));
    expect(counts.lettering).toBeGreaterThan(100);
    expect(counts.foreground).toBe(0);
  }
});
