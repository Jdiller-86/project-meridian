import { applyCommand } from '../src/commands/applyCommand.js';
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

it('moves only eligible stack members and reports the exact distance each traveled', () => {
  const s = createInitialGameState(2026);
  const lead = s.units.unit_rome_warrior_1!;
  const start = { x: 5, y: 5 },
    path = [
      { x: 6, y: 5 },
      { x: 7, y: 5 },
    ];
  s.units = {};
  for (const [id, typeId, movesLeft] of [
    ['lead', 'horseman', 2],
    ['foot', 'warrior', 1],
    ['ship', 'galley', 3],
  ] as const)
    s.units[id] = { ...lead, id, typeId, movesLeft, pos: start };
  for (const c of path) {
    const t = s.map.tiles[getTileIndex(c.x, c.y, s.map.width)]!;
    t.terrain = 'plains';
    t.hasRoad = false;
  }
  const result = applyCommand(s, { type: 'MOVE_UNIT', unitId: 'lead', moveStack: true, path });
  expect(
    result.events.filter((e) => e.type === 'UNIT_MOVED').map((e) => [e.unitId, e.path]),
  ).toEqual([
    ['lead', path],
    ['foot', path.slice(0, 1)],
  ]);
  expect(result.nextState.units.ship!.pos).toEqual(start);
  expect(s.units.lead!.pos).toEqual(start);
});

it('keeps neutral occupants out of attack highlights and charges the same terrain cost as the preview', () => {
  const s = createInitialGameState(2026),
    unit = s.units.unit_rome_warrior_1!;
  s.units = { [unit.id]: unit };
  unit.pos = { x: 5, y: 5 };
  unit.movesLeft = 2;
  const road = { x: 6, y: 5 },
    forest = { x: 7, y: 5 };
  for (const [pos, terrain, hasRoad] of [
    [road, 'plains', true],
    [forest, 'forest', false],
  ] as const)
    Object.assign(s.map.tiles[getTileIndex(pos.x, pos.y, s.map.width)]!, { terrain, hasRoad });
  const result = applyCommand(s, { type: 'MOVE_UNIT', unitId: unit.id, path: [road, forest] });
  expect(result.nextState.units[unit.id]!.pos).toEqual(road);
  const owner = s.civs.find((c) => !c.isHuman && c.templateId !== 'barbarians')!;
  s.units.neighbor = { ...unit, id: 'neighbor', ownerCivId: owner.id, pos: road };
  expect(getReachableTiles(s, unit.id).has('6,5')).toBe(false);
});
