import { readFileSync } from 'node:fs';
import { createInitialGameState } from '@meridian/sim-core';
import { expect, it } from 'vitest';
import { terrainVariants } from '../src/renderer/cartography.js';

it('uses all six map drawings without repeating across a shared edge in a continuous ridge', () => {
  const state = createInitialGameState(2026, 36, 36, 2);
  const { frames } = JSON.parse(readFileSync(
    new URL('../public/assets/terrain_connected/relief/atlas.json', import.meta.url), 'utf8',
  ));
  for (const terrain of ['forest', 'hills', 'mountain'] as const) {
    for (const tile of state.map.tiles) tile.terrain = terrain;
    const variants = terrainVariants(state);
    expect(terrainVariants(state)).toEqual(variants);
    const paintings = [...new Set(variants)];
    expect(paintings).toHaveLength(6);
    for (const n of paintings) expect(frames[`${terrain}_${n}.png`]).toBeDefined();
    for (const [i, tile] of state.map.tiles.entries()) {
      const next = tile.y * state.map.width + (tile.x + 1) % state.map.width;
      expect(variants[i]).not.toBe(variants[next]);
      if (tile.y) expect(variants[i]).not.toBe(variants[i - state.map.width]);
    }
  }
});
