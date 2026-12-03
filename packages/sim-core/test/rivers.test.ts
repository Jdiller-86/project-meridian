import { describe, expect, it } from 'vitest';
import { established } from './established.js';
import { computeCityYields, getTileIndex, RIVER_EDGES } from '../src/index.js';

const water = (terrain: string) => terrain === 'ocean' || terrain === 'coast';

describe('rivers', () => {
  it('runs every river through connected land to the sea', () => {
    let total = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const { tiles, width, height } = established(seed).map;
      const at = (x: number, y: number) => y < 0 || y >= height ? undefined : tiles[getTileIndex(x, y, width)];
      const rivers = tiles.filter(t => t.hasRiver);
      expect(rivers.length, `seed ${seed}`).toBeGreaterThan(0);
      total += rivers.length;
      let mouths = 0;
      for (const tile of rivers) {
        expect(tile.terrain).not.toBe('ocean');
        expect(tile.terrain).not.toBe('coast');
        expect(tile.riverEdges, `${tile.x},${tile.y}`).not.toBe(0);
        for (const [dx, dy, bit] of RIVER_EDGES) {
          if (!(tile.riverEdges & bit)) continue;
          const n = at(tile.x + dx, tile.y + dy)!;
          if (water(n.terrain)) mouths++;
          else expect(n.hasRiver, `${tile.x},${tile.y} links to a dry tile`).toBe(true);
        }
      }
      expect(mouths, `seed ${seed}`).toBeGreaterThan(0);
      expect(tiles.filter(t => !t.hasRiver).every(t => t.riverEdges === 0)).toBe(true);
    }
    expect(total / 20).toBeGreaterThan(8);
  });

  it("gives Egypt its river food on generated rivers", () => {
    const state = established(5, undefined, undefined, 2, 'egypt');
    const city = Object.values(state.cities).find(c => c.ownerCivId === 'civ_egypt')!;
    const center = state.map.tiles[getTileIndex(city.pos.x, city.pos.y, state.map.width)]!;
    Object.assign(center, { terrain: 'grassland', hasRiver: false, resource: null });
    const before = computeCityYields(state, city).food;
    center.hasRiver = true;
    expect(computeCityYields(state, city).food).toBe(before + 1);
  });
});

describe('England', () => {
  it('earns +2 trade per worked Coast tile from the Medieval era, not before', () => {
    const state = established(9, undefined, undefined, 2, 'england');
    const civ = state.civs.find(c => c.templateId === 'england')!;
    const city = Object.values(state.cities).find(c => c.ownerCivId === civ.id)!;
    const coast = state.map.tiles.find(t => t.terrain !== 'coast' &&
      Math.abs(t.x - city.pos.x) <= 1 && Math.abs(t.y - city.pos.y) <= 1 && (t.x !== city.pos.x || t.y !== city.pos.y))!;
    Object.assign(coast, { terrain: 'coast', resource: null, improvement: undefined });
    city.lockedTiles = [{ x: coast.x, y: coast.y }];
    civ.era = 1;
    const ancient = computeCityYields(state, city).trade;
    civ.era = 2;
    expect(computeCityYields(state, city).trade).toBe(ancient + 2);
  });
});
