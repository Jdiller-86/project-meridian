import { describe, expect, it } from 'vitest';
import { applyCommand } from '../src/commands/applyCommand.js';
import { chebyshevDistance, getNeighbors8, getTileIndex } from '../src/grid/iso.js';
import { createInitialGameState } from '../src/systems/mapgen.js';

describe('Ancient Era mapgen & applyCommand', () => {
  it('generates deterministic 32x22 worlds for the same seed', () => {
    const stateA = createInitialGameState(2026);
    const stateB = createInitialGameState(2026);

    expect(stateA.map.width).toBe(32);
    expect(stateA.map.height).toBe(22);
    expect(stateA.map.tiles).toHaveLength(32 * 22);
    expect(stateA).toEqual(stateB);
  });

  it('groups lowland biomes across the map and its wrapping seam', () => {
    const lowlands = new Set(['desert', 'plains', 'grassland', 'forest', 'tundra']);
    let pairs = 0, matches = 0, seamPairs = 0, seamMatches = 0;
    const totals = new Map<string, number>();
    for (const width of [28, 36, 44]) {
      for (let seed = 1; seed <= 12; seed++) {
        const { tiles } = createInitialGameState(seed, width, width, 2 + seed % 5).map;
        for (const tile of tiles) {
          if (!lowlands.has(tile.terrain)) continue;
          totals.set(tile.terrain, (totals.get(tile.terrain) ?? 0) + 1);
          for (const [dx, dy] of [[1, 0], [0, 1]] as const) {
            const other = tiles[getTileIndex((tile.x + dx) % width, tile.y + dy, width)];
            if (!other || !lowlands.has(other.terrain)) continue;
            const match = Number(tile.terrain === other.terrain);
            pairs++;
            matches += match;
            if (tile.x + dx === width) { seamPairs++; seamMatches += match; }
          }
        }
      }
    }
    expect(matches / pairs).toBeGreaterThan(0.65);
    expect(seamMatches / seamPairs).toBeGreaterThan(0.60);
    for (const terrain of lowlands) expect(totals.get(terrain) ?? 0).toBeGreaterThan(100);
  });

  it('puts capitals on traversable land with reachable strategic resources', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const { map, cities } = createInitialGameState(seed, 28, 28, 6);
      for (const city of Object.values(cities)) {
        const reachable = new Set([map.tiles[getTileIndex(city.pos.x, city.pos.y, map.width)]!]);
        for (const tile of reachable) {
          for (const n of getNeighbors8(tile, map.width, map.height)) {
            const next = map.tiles[getTileIndex(n.x, n.y, map.width)]!;
            if (!['mountain', 'coast', 'ocean'].includes(next.terrain)) reachable.add(next);
          }
        }
        expect(reachable.size).toBeGreaterThanOrEqual(24);
        for (const resource of ['horses', 'iron']) {
          expect([...reachable].some(t => t.resource === resource && chebyshevDistance(t, city.pos, map.width) <= 2)).toBe(true);
        }
      }
    }
  });

  it('places Rome capital and Warrior on valid passable land tiles', () => {
    const state = createInitialGameState(2026);
    const city = state.cities['city_rome_1']!;
    const warrior = state.units['unit_rome_warrior_1']!;

    expect(city).toBeDefined();
    expect(warrior).toBeDefined();

    const cityTile = state.map.tiles[getTileIndex(city.pos.x, city.pos.y, state.map.width)]!;
    const warriorTile =
      state.map.tiles[getTileIndex(warrior.pos.x, warrior.pos.y, state.map.width)]!;

    expect(['ocean', 'coast', 'mountain']).not.toContain(cityTile.terrain);
    expect(['ocean', 'coast', 'mountain']).not.toContain(warriorTile.terrain);
  });

  it('applies commands without mutating input state', () => {
    const initial = createInitialGameState(2026);
    const res1 = applyCommand(initial, {
      type: 'SET_CITY_FOCUS',
      cityId: 'city_rome_1',
      focus: 'food',
    });
    expect(initial.cities.city_rome_1!.focus).toBe('balanced');
    expect(res1.nextState.cities.city_rome_1!.focus).toBe('food');
    expect(res1.events[0]?.type).toBe('CITY_FOCUS_SET');

    const res2 = applyCommand(res1.nextState, { type: 'END_TURN', civId: 'civ_rome' });
    expect(res2.nextState.activeCivIndex).toBe(1);
    expect(res2.nextState.turn).toBe(1);

    const res3 = applyCommand(res2.nextState, { type: 'END_TURN', civId: 'civ_egypt' });
    expect(res3.nextState.activeCivIndex).toBe(2);
    expect(res3.nextState.turn).toBe(1);

    const res4 = applyCommand(res3.nextState, { type: 'END_TURN', civId: 'civ_barbarians' });
    expect(res4.nextState.activeCivIndex).toBe(0);
    expect(res4.nextState.turn).toBe(2);
  });
});
