import { describe, expect, it } from 'vitest';
import { createInitialGameState } from '../src/systems/mapgen.js';
import { findPath, getReachableTiles } from '../src/systems/pathfinding.js';
import { getTileIndex } from '../src/grid/iso.js';

describe('8-directional A* pathfinding', () => {
  it('finds shortest path across cylindrical x wrap seam', () => {
    const state = createInitialGameState(2026);
    const { width, tiles } = state.map;

    // Clear a land bridge at y = 10 across x = 30, 31, 0, 1
    for (const x of [30, 31, 0, 1]) {
      tiles[getTileIndex(x, 10, width)]!.terrain = 'grassland';
    }
    const warrior = state.units['unit_rome_warrior_1']!;
    warrior.pos = { x: 1, y: 10 };

    const res = findPath(state, warrior.id, { x: 30, y: 10 });
    expect(res).not.toBeNull();
    expect(res!.path.map((p) => p.x)).toEqual([0, 31, 30]);
    expect(res!.totalCost).toBe(3);
  });

  it('blocks impassable mountains and restricts Galleys to coast until Navigation', () => {
    const state = createInitialGameState(2026);
    const { width, tiles } = state.map;

    tiles[getTileIndex(5, 5, width)]!.terrain = 'grassland';
    tiles[getTileIndex(6, 5, width)]!.terrain = 'mountain';
    tiles[getTileIndex(7, 5, width)]!.terrain = 'grassland';

    const warrior = state.units['unit_rome_warrior_1']!;
    warrior.pos = { x: 5, y: 5 };
    const reachable = getReachableTiles(state, warrior.id);
    expect(reachable.has('6,5')).toBe(false);

    // Galley on coast cannot enter ocean
    tiles[getTileIndex(10, 10, width)]!.terrain = 'coast';
    tiles[getTileIndex(11, 10, width)]!.terrain = 'ocean';
    state.units['galley_test'] = {
      id: 'galley_test',
      typeId: 'galley',
      ownerCivId: 'civ_rome',
      pos: { x: 10, y: 10 },
      hp: 6,
      maxHp: 6,
      movesLeft: 3,
      isArmy: false,
      veteranTier: 0,
      winsCount: 0,
      fortified: false,
      cargoUnitIds: [],
    };
    const galleyReachable = getReachableTiles(state, 'galley_test');
    expect(galleyReachable.has('11,10')).toBe(false);
  });
});
