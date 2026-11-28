import { established } from './established.js';
import { applyCommand } from '../src/commands/applyCommand.js';
import { describe, expect, it } from 'vitest';
import { findPath, getReachableTiles, getTileMoveCost } from '../src/systems/pathfinding.js';
import { getTileIndex } from '../src/grid/iso.js';
import { UNIT_LIST } from '@meridian/content';
import { runAiTurn } from '../src/ai/utilityAI.js';

describe('8-directional A* pathfinding', () => {
  it('finds shortest path across cylindrical x wrap seam', () => {
    const state = established(2026);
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
    const state = established(2026);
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

it('restricts entry, landings and melee on peaks by unit type while preserving bow fire and flight', () => {
  const s = established(2026), unit = s.units.unit_rome_warrior_1!;
  const target = {x:6,y:5}, tile = s.map.tiles[getTileIndex(6,5,s.map.width)]!;
  Object.assign(tile,{terrain:'mountain',hasRoad:true,hasRailroad:true,hasBarbarianCamp:false});
  expect(UNIT_LIST.filter(type => getTileMoveCost(tile,type,[]) !== null).map(type => type.id))
    .toEqual(['rifleman','infantry','aircraft']);
  unit.pos = {x:5,y:5};
  s.units = {[unit.id]:unit};
  const ship = s.units.ship = {...unit,id:'ship',typeId:'galley',cargoUnitIds:[unit.id]};
  unit.transportId = ship.id;
  const land = {type:'DISEMBARK' as const,unitId:unit.id,target};
  expect(applyCommand(s,land).events[0]?.type).toBe('COMMAND_REJECTED');
  unit.typeId = 'rifleman';
  expect(applyCommand(s,land).nextState.units[unit.id]).toMatchObject({pos:target,movesLeft:0});
  delete unit.transportId;
  delete s.units.ship;
  s.units.enemy = {...unit,id:'enemy',typeId:'infantry',ownerCivId:'civ_barbarians',pos:target};
  s.civs[0]!.visibleBitset.fill(-1);
  const assault = {type:'ATTACK_TILE' as const,attackerId:unit.id,target};
  for (const typeId of ['warrior','horseman','tank']) {
    unit.typeId = typeId;
    expect(getReachableTiles(s,unit.id).has('6,5')).toBe(false);
    expect(applyCommand(s,assault).events[0]?.type).toBe('COMMAND_REJECTED');
  }
  unit.typeId = 'rifleman';
  expect(getReachableTiles(s,unit.id).get('6,5')?.isAttackTarget).toBe(true);
  expect(applyCommand(s,assault).events[0]?.type).toBe('COMBAT_RESOLVED');
  s.units.enemy.hp = 1;
  expect(runAiTurn(s).events).toContainEqual(expect.objectContaining({type:'COMBAT_RESOLVED',attackerId:unit.id,target}));
  unit.typeId = 'archer';
  expect(applyCommand(s,assault).events[0]?.type).toBe('RANGED_ATTACK_RESOLVED');
});
it('keeps a group together at the shortest movement allowance and leaves other units in place', () => {
  const s = established(2026);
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
    ['guard', 'warrior', 1],
    ['spent', 'warrior', 0],
    ['cargo', 'warrior', 1],
  ] as const)
    s.units[id] = { ...lead, id, typeId, movesLeft, pos: start };
  s.units.guard!.fortified = true;
  s.units.cargo!.transportId = 'ship';
  s.units.ship!.cargoUnitIds = ['cargo'];
  for (const c of path) {
    const t = s.map.tiles[getTileIndex(c.x, c.y, s.map.width)]!;
    t.terrain = 'plains';
    t.hasRoad = false;
  }
  const result = applyCommand(s, { type: 'MOVE_UNIT', unitId: 'lead', moveStack: true, path });
  expect(
    result.events.filter((e) => e.type === 'UNIT_MOVED').map((e) => [e.unitId, e.path]),
  ).toEqual([
    ['lead', path.slice(0, 1)],
    ['foot', path.slice(0, 1)],
  ]);
  for (const id of ['ship','guard','spent','cargo']) expect(result.nextState.units[id]!.pos).toEqual(start);
  expect(result.nextState.units.lead!.movesLeft).toBe(1);
  expect(result.nextState.units.foot!.movesLeft).toBe(0);
  expect(s.units.lead!.pos).toEqual(start);
});

it('keeps neutral occupants out of attack highlights and charges the same terrain cost as the preview', () => {
  const s = established(2026),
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

it('discovers the same terrain and rivals on a route as on individual steps', () => {
  const state = established(2026);
  const unit = state.units.unit_rome_warrior_1!,
    rival = state.units.unit_egypt_warrior_1!;
  state.units = { [unit.id]: unit, [rival.id]: rival };
  state.cities = {};
  state.diplomacy = {};
  for (const t of state.map.tiles) {
    t.terrain = 'plains';
    t.ownerCivId = null;
    t.ownerCityId = null;
    t.hasRuins = false;
  }
  for (const c of state.civs) {
    c.visibleBitset.fill(0);
    c.exploredBitset.fill(0);
  }
  unit.pos = { x: 3, y: 3 };
  unit.movesLeft = 6;
  rival.pos = { x: 4, y: 5 };
  const route = Array.from({ length: 6 }, (_, i) => ({ x: 4 + i, y: 3 }));
  const move = (s: typeof state, path: typeof route) =>
    applyCommand(s, { type: 'MOVE_UNIT', unitId: unit.id, path }).nextState;
  const singleSteps = route.reduce((s, t) => move(s, [t]), state);
  const journey = move(state, route);
  expect(journey.civs[0]!.exploredBitset).toEqual(singleSteps.civs[0]!.exploredBitset);
  expect(journey.civs[0]!.visibleBitset).toEqual(singleSteps.civs[0]!.visibleBitset);
  expect(journey.diplomacy).toEqual(singleSteps.diplomacy);
});
