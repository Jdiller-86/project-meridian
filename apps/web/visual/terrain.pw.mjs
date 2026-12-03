import { expect, test } from '@playwright/test';

test('material, shoreline and elevation agree at cell, page and world seams', async ({ page }) => {
  await page.goto('/');
  const failures = await page.evaluate(async () => {
    const { TerrainGround, GROUND_SAMPLES: size } = await import('/src/renderer/TerrainGround.ts');
    const ground = await TerrainGround.load();
    const terrains = [
      'coast',
      'forest',
      'mountain',
      'grassland',
      'ocean',
      'hills',
      'tundra',
      'plains',
      'desert',
    ];
    const width = 44;
    const terrain = (x, y) => terrains[(((x + width) % width) * 2 + y * 3) % terrains.length];
    function raster(x, y) {
      const neighbors = [];
      let rivers = 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const biome = terrain(x + dx, y + dy);
          neighbors.push(biome);
          const edges = y + dy === 7 && biome !== 'coast' && biome !== 'ocean' ? 10 : 0;
          rivers = rivers * 16 + edges;
        }
      const texture = ground.tile(x, y, width, neighbors, 0, rivers);
      return texture.source.resource
        .getContext('2d')
        .getImageData(texture.frame.x - 1, texture.frame.y - 1, size + 2, size + 2).data;
    }
    const errors = [];
    for (const x of [5, 7, width - 1]) {
      const y = 7,
        a = raster(x, y),
        east = raster((x + 1) % width, y),
        south = raster(x, y + 1);
      for (let i = 1; i <= size; i++)
        for (const gutter of [0, 1]) {
          const stride = size + 2;
          for (let channel = 0; channel < 3; channel++) {
            const at = (pixels, col, row) => pixels[4 * (row * stride + col) + channel];
            if (
              Math.abs(at(a, size + gutter, i) - at(east, gutter, i)) > 1 ||
              Math.abs(at(a, i, size + gutter) - at(south, i, gutter)) > 1
            )
              errors.push([x, i]);
          }
        }
    }
    ground.reset();
    return errors.slice(0, 10);
  });
  expect(failures).toEqual([]);
});
