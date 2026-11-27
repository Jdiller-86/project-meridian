import { Texture } from 'pixi.js';
import { expect, it } from 'vitest';
import { TerrainWildlife } from '../src/renderer/TerrainWildlife.js';

it.each([
  ['fox', 1], ['butterfly', 2], ['minnow', 5],
] as const)('animates %s only while its tile is eligible', (species, count) => {
  const frames = ['fox_stride', 'fox_gather', 'butterfly', 'minnow'];
  const layer = new TerrainWildlife(Object.fromEntries(frames.map(f => [f + '.png', Texture.EMPTY])));
  const view = { left: 0, top: 0, width: 128, height: 64 };
  const site = { x: 64, y: 32, species };
  layer.sites.set(1, { ...site, x: 300 });
  for (let i = 0; i < 40; i++) layer.tick(.25, false, view);
  expect(layer.children).toHaveLength(0);
  layer.sites.set(1, site);
  for (let i = 0; i < 40 && !layer.children.length; i++) layer.tick(.25, false, view);
  expect(layer.children).toHaveLength(count);
  const first = layer.children[0]!;
  const start = first.x;
  layer.tick(.5, false, view);
  expect(first.x).not.toBe(start);
  layer.sites.clear();
  layer.tick(.01, false, view);
  expect(first.destroyed).toBe(true);
  expect(layer.children).toHaveLength(0);
});
