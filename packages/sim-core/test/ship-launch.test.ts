import { expect, it } from 'vitest';
import { CIV_LIST } from '@meridian/content';
import { applyCommand, createInitialGameState, getAvailableTechs, getAvailableBuilds, getTileIndex, restoreGameState, type GameCommand } from '../src/index.js';
import { established } from './established.js';

it.each(CIV_LIST.map(c => c.id))('gates ocean research behind both Galley construction and Writing for %s', id => {
  const state = createInitialGameState(2026, 32, 32, 2, id);
  const civ = state.civs.find(c => c.isHuman)!;
  const order = {type:'SELECT_TECH', civId:civ.id, techId:'celestial_navigation'} as const;
  expect(getAvailableTechs(state, civ.id).map(t => t.id)).not.toContain(order.techId);
  expect(applyCommand(state, order).events[0]?.type).toBe('COMMAND_REJECTED');
  civ.unlockedTechs = [...new Set([...civ.unlockedTechs, 'alphabet', 'writing'])];
  expect(applyCommand(state, order).events[0]?.type).toBe('TECH_SELECTED');
});

function port() {
  const state = established(2026);
  const city = state.cities.city_rome_1!;
  const civ = state.civs.find(c => c.id === city.ownerCivId)!;
  const y = city.pos.y;
  city.pos = { x: 0, y };
  state.units = {};
  for (const tile of state.map.tiles) tile.terrain = 'plains';
  const berth = { x: state.map.width - 1, y };
  const water = state.map.tiles[getTileIndex(berth.x, y, state.map.width)]!;
  water.terrain = 'coast';
  civ.gold = 1000;
  civ.unlockedTechs.push('alphabet');
  city.productionQueue = [{ kind: 'unit', id: 'galley' }];
  city.productionProgress = 29;
  return { state, city, civ, berth, water };
}

it('purchases a ship into its berth and refuses a second purchase when the coast is blockaded', () => {
  const {state, city, berth} = port();
  const buy = {type:'BUY_UNIT',cityId:city.id,unitTypeId:'galley'} as const;
  const {nextState,events} = applyCommand(state,buy);
  const receipt = events.find(e => e.type === 'UNIT_PURCHASED')!;
  expect(nextState.units[receipt.unitId]?.pos).toEqual(berth);
  expect(nextState.cities[city.id]!.productionQueue).toEqual(city.productionQueue);
  nextState.units[receipt.unitId]!.ownerCivId = nextState.civs[1]!.id;
  const blocked = applyCommand(nextState,buy);
  expect(blocked.events[0]?.type).toBe('COMMAND_REJECTED');
  expect(blocked.nextState).toBe(nextState);
});

it.each(['RUSH_BUY', 'END_TURN'] as const)('launches a galley across the wrap on %s', type => {
  const { state, city, civ, berth } = port();
  const cmd: GameCommand = type === 'RUSH_BUY' ? { type, cityId: city.id } : { type, civId: civ.id };
  const { nextState, events } = applyCommand(state, cmd);
  const completed = events.find(e => e.type === 'PRODUCTION_COMPLETED');
  expect(completed?.spawnedUnitId).toBeTruthy();
  expect(nextState.units[completed!.spawnedUnitId!]).toMatchObject({ typeId: 'galley', pos: berth });
  expect(nextState.cities[city.id]!.productionQueue).toHaveLength(0);
});

it('launches an Ancient Galley directly into ocean and retains a blockaded ship and its production', () => {
  const { state, city, civ, berth, water } = port();
  water.terrain = 'ocean';
  const offered = () => getAvailableBuilds(state, city).units.map(u => u.id);
  expect(offered()).not.toContain('galley');
  civ.unlockedTechs.push('celestial_navigation');
  expect(offered()).toContain('galley');
  expect(offered()).not.toContain('caravel');
  const ship = applyCommand(state, { type: 'RUSH_BUY', cityId: city.id }).nextState;
  const blocker = Object.values(ship.units)[0]!;
  state.units[blocker.id] = { ...blocker, ownerCivId: state.civs[1]!.id };
  expect(blocker.pos).toEqual(berth);
  const rush = applyCommand(state, { type: 'RUSH_BUY', cityId: city.id });
  expect(rush.events[0]?.type).toBe('COMMAND_REJECTED');
  expect(rush.nextState.civs[0]!.gold).toBe(civ.gold);
  // The blockaded order keeps its place and keeps stockpiling, up to the ship's cost.
  const waiting = applyCommand(state, { type: 'END_TURN', civId: civ.id }).nextState.cities[city.id]!;
  expect(waiting.productionQueue).toEqual(city.productionQueue);
  expect(waiting.productionProgress).toBeGreaterThanOrEqual(city.productionProgress);
  expect(waiting.productionProgress).toBeLessThanOrEqual(30);
});

it('preserves an existing ocean voyage on load without opening ocean for a coastal-only navy', () => {
  const {state, city, civ, water} = port();
  const saved = applyCommand(state, { type: 'RUSH_BUY', cityId: city.id }).nextState;
  expect(restoreGameState(saved).civs[0]!.unlockedTechs).not.toContain('celestial_navigation');
  saved.map.tiles[getTileIndex(water.x, water.y, state.map.width)]!.terrain = 'ocean';
  const restored = restoreGameState(saved);
  expect(civ.unlockedTechs).not.toContain('celestial_navigation');
  expect(restored.civs[0]!.unlockedTechs).toContain('celestial_navigation');
  expect(restoreGameState(restored)).toEqual(restored);
});

it('repairs a legacy stranded transport and its passenger once without modifying the save', () => {
  const { state, city, berth } = port();
  const saved = applyCommand(state, { type: 'RUSH_BUY', cityId: city.id }).nextState;
  const ship = Object.values(saved.units)[0]!;
  ship.pos = { ...city.pos };
  ship.hp = 3;
  ship.cargoUnitIds = ['passenger'];
  saved.units.passenger = { ...ship, typeId: 'warrior', id: 'passenger', movesLeft: 0, transportId: ship.id, cargoUnitIds: [] };
  const loaded = restoreGameState(saved);
  expect(loaded.units[ship.id]).toEqual({ ...ship, pos: berth });
  expect(loaded.units.passenger).toEqual({ ...saved.units.passenger, pos: berth });
  expect(ship.pos).toEqual(city.pos);
  expect(restoreGameState(loaded)).toEqual(loaded);
});

it('recovers a stranded ship in the nearest available water when its original coast is blocked', () => {
  const { state, city, water } = port();
  const saved = applyCommand(state, { type: 'RUSH_BUY', cityId: city.id }).nextState;
  const ship = Object.values(saved.units)[0]!;
  const nextBerth = { x: water.x - 1, y: water.y };
  saved.map.tiles[getTileIndex(nextBerth.x, nextBerth.y, saved.map.width)] = { ...water, ...nextBerth };
  saved.units.blocker = { ...ship, id: 'blocker', ownerCivId: saved.civs[1]!.id };
  ship.pos = { ...city.pos };
  const loaded = restoreGameState(saved);
  expect(loaded.units[ship.id]!.pos).toEqual(nextBerth);
  expect(loaded.units.blocker!.pos).toEqual({ x: water.x, y: water.y });
});

it('retires each transport for the next one, while warships are a separate line', () => {
  const { state, city, civ } = port();
  const offered = () => getAvailableBuilds(state, city).units.map(u => u.id);
  civ.unlockedTechs.push('navigation');
  expect(offered()).toContain('caravel');
  expect(offered()).not.toContain('galley');
  civ.unlockedTechs.push('steam_power');
  civ.resources = { ...civ.resources, coal: 1 };
  expect(offered()).toContain('cruiser');
  expect(offered()).toContain('troopship');
  expect(offered()).not.toContain('caravel');
  // Without Coal the Cruiser waits, but the Troopship needs no resource.
  civ.resources = { ...civ.resources, coal: 0 };
  expect(offered()).toContain('troopship');
});
