import { established } from './established.js';
import { applyCommand } from '../src/commands/applyCommand.js';
import { describe, expect, it } from 'vitest';
import { findPath, getReachableTiles, getTileMoveCost, routeTurns } from '../src/systems/pathfinding.js';
import { previewCombat } from '../src/systems/combat.js';
import { resumeMarches } from '../src/systems/march.js';
import { restoreGameState } from '../src/systems/mapgen.js';
import { getTileIndex } from '../src/grid/iso.js';
import { UNIT_LIST } from '@meridian/content';
import { runAiTurn } from '../src/ai/utilityAI.js';

describe('8-directional A* pathfinding', () => {
  it('unlocks independent coastal passages, with the same shoreline stops in orders and forecasts', () => {
    const s = established(2026), unit = s.units.unit_rome_warrior_1!, civ = s.civs[0]!;
    const home = s.cities.city_rome_1!;
    home.pos = {x:5,y:5};
    s.cities = {[home.id]:home};
    s.units = { [unit.id]: unit };
    unit.typeId = 'horseman';
    unit.movesLeft = 3;
    unit.pos = {x:5, y:5};
    const path = [6,7,8,9].map(x => ({x,y:5}));
    for (const t of s.map.tiles) Object.assign(t, {terrain:'ocean', hasBarbarianCamp:false});
    for (const x of [5,6,7,8,9]) s.map.tiles[getTileIndex(x,5,s.map.width)]!.terrain = [6,7].includes(x) ? 'coast' : 'plains';
    civ.visibleBitset.fill(-1);
    civ.exploredBitset.fill(-1);
    const move = {type:'MOVE_UNIT' as const, unitId:unit.id, path, queue:true};
    expect(applyCommand(s, move).events[0]?.type).toBe('COMMAND_REJECTED');
    expect(findPath(s,unit.id,path[3]!)).toBeNull();
    civ.unlockedTechs.push('navigation');
    expect(findPath(s,unit.id,path[3]!)?.path).toEqual(path);
    expect(findPath(s,unit.id,{x:5,y:4})).toBeNull();
    expect(routeTurns(s,[unit],path)).toEqual([1,2,2,3]);
    const reach = getReachableTiles(s,unit.id);
    expect(reach.has('6,5')).toBe(true);
    expect(reach.has('7,5')).toBe(false);
    const underway = applyCommand(s,move).nextState, passenger = underway.units[unit.id]!;
    expect(passenger).toMatchObject({pos:path[0],movesLeft:0});
    expect(passenger.transportId).toBeUndefined();
    expect(restoreGameState(JSON.parse(JSON.stringify(underway))).units[unit.id]).toEqual(passenger);
    passenger.movesLeft = 3;
    resumeMarches(underway);
    expect(passenger).toMatchObject({pos:path[2],movesLeft:0});
    passenger.movesLeft = 3;
    resumeMarches(underway);
    expect(passenger.pos).toEqual(path[3]);
    expect(passenger.march).toBeUndefined();
    s.units.enemy = {...unit, id:'enemy',ownerCivId:'civ_barbarians',pos:path[0]!};
    const attack = {type:'ATTACK_TILE' as const,attackerId:unit.id,target:path[0]!};
    expect(applyCommand(s,attack).events[0]?.type).toBe('COMMAND_REJECTED');
    unit.pos = path[1]!;
    for (const typeId of ['archer','horseman']) {
      unit.typeId = typeId;
      expect(previewCombat(s,unit.id,path[0]!)).toBeNull();
      expect(getReachableTiles(s,unit.id).has('6,5')).toBe(false);
      expect(applyCommand(s,attack).events[0]?.type).toBe('COMMAND_REJECTED');
    }
    unit.typeId = 'settler';
    expect(applyCommand(s,{type:'FOUND_CITY',settlerId:unit.id}).events[0]?.type).toBe('COMMAND_REJECTED');
  });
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

  it('blocks impassable mountains and gates Galley travel into deep water', () => {
    const state = established(2026);
    const { width, tiles } = state.map;

    tiles[getTileIndex(5, 5, width)]!.terrain = 'grassland';
    tiles[getTileIndex(6, 5, width)]!.terrain = 'mountain';
    tiles[getTileIndex(7, 5, width)]!.terrain = 'grassland';

    const warrior = state.units['unit_rome_warrior_1']!;
    warrior.pos = { x: 5, y: 5 };
    const reachable = getReachableTiles(state, warrior.id);
    expect(reachable.has('6,5')).toBe(false);

    state.civs[0]!.unlockedTechs = ['alphabet'];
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
    expect(getReachableTiles(state, 'galley_test').has('11,10')).toBe(false);
    state.civs[0]!.unlockedTechs.push('writing', 'celestial_navigation');
    const galleyReachable = getReachableTiles(state, 'galley_test');
    expect(galleyReachable.has('11,10')).toBe(true);
  });
});

it('restricts entry, landings and melee on peaks by unit type while preserving bow fire and flight', () => {
  const s = established(2026), unit = s.units.unit_rome_warrior_1!;
  const target = {x:6,y:5}, tile = s.map.tiles[getTileIndex(6,5,s.map.width)]!;
  Object.assign(tile,{terrain:'mountain',hasRoad:true,hasRailroad:true,hasBarbarianCamp:false});
  expect(UNIT_LIST.filter(type => getTileMoveCost(tile,type,[]) !== null).map(type => type.id))
    .toEqual(['rifleman','infantry','aircraft']);
  unit.pos = {x:5,y:5};
  s.map.tiles[getTileIndex(5,5,s.map.width)]!.terrain = 'plains';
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
  s.map.tiles[getTileIndex(start.x,start.y,s.map.width)]!.terrain = 'plains';
  s.units = {};
  for (const [id, typeId, movesLeft] of [
    ['lead', 'horseman', 2],
    ['foot', 'settler', 1],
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

it('enforces Field 1UPT with pass-through, 1-click swap, city garrison stacking, and adjacent Army formation', () => {
  const s = established(2026);
  for (const t of s.map.tiles) {
    t.terrain = 'plains';
    t.hasRoad = false;
    t.hasBarbarianCamp = false;
  }
  const base = s.units.unit_rome_warrior_1!;
  const city = s.cities.city_rome_1!;
  city.pos = { x: 2, y: 5 };
  s.units = {
    a: { ...base, id: 'a', typeId: 'horseman', movesLeft: 2, pos: { x: 4, y: 5 } },
    b: { ...base, id: 'b', typeId: 'warrior', movesLeft: 1, pos: { x: 5, y: 5 } },
    c: { ...base, id: 'c', typeId: 'warrior', movesLeft: 0, pos: { x: 5, y: 6 } },
    escort: { ...base, id: 'escort', typeId: 'settler', movesLeft: 1, pos: { x: 4, y: 5 } },
  };
  // Horseman can pass through friendly Warrior at (5,5) to land on open (6,5).
  const reach = getReachableTiles(s, 'a');
  expect(reach.get('5,5')?.isSwap).toBe(true);
  expect(reach.has('6,5')).toBe(true);
  expect(reach.has('5,6')).toBe(false); // Warrior c has 0 movesLeft so cannot swap or stack.
  const pass = applyCommand(s, { type: 'MOVE_UNIT', unitId: 'a', path: [{ x: 5, y: 5 }, { x: 6, y: 5 }] });
  expect(pass.nextState.units.a!.pos).toEqual({ x: 6, y: 5 });
  expect(pass.nextState.units.b!.pos).toEqual({ x: 5, y: 5 });
  // 1-click swap between adjacent ready combat units a (4,5) and b (5,5).
  const swapped = applyCommand(s, { type: 'MOVE_UNIT', unitId: 'a', path: [{ x: 5, y: 5 }] });
  expect(swapped.nextState.units.a!.pos).toEqual({ x: 5, y: 5 });
  expect(swapped.nextState.units.b!.pos).toEqual({ x: 4, y: 5 });
  // Cannot stack onto spent friendly combat unit c (5,6).
  expect(applyCommand(s, { type: 'MOVE_UNIT', unitId: 'a', path: [{ x: 5, y: 6 }] }).events[0]?.type).toBe('COMMAND_REJECTED');
  // City garrison stacking still allows multiple combat units in a city.
  s.units.g1 = { ...base, id: 'g1', typeId: 'warrior', movesLeft: 1, pos: { x: 2, y: 5 } };
  s.units.g2 = { ...base, id: 'g2', typeId: 'warrior', movesLeft: 1, pos: { x: 3, y: 5 } };
  const garrisoned = applyCommand(s, { type: 'MOVE_UNIT', unitId: 'g2', path: [{ x: 2, y: 5 }] });
  expect(garrisoned.nextState.units.g2!.pos).toEqual({ x: 2, y: 5 });
  // Adjacent FORM_ARMY merges 3 matching units within 1 tile of (5,5).
  s.units.d = { ...base, id: 'd', typeId: 'warrior', movesLeft: 1, pos: { x: 6, y: 5 } };
  const armyRes = applyCommand(s, { type: 'FORM_ARMY', tile: { x: 5, y: 5 }, unitTypeId: 'warrior' });
  expect(armyRes.events[0]?.type).toBe('ARMY_FORMED');
  expect(Object.values(armyRes.nextState.units).some((u) => u.isArmy && u.pos.x === 5 && u.pos.y === 5)).toBe(true);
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
