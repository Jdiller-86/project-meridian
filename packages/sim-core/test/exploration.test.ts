import { expect, it } from 'vitest';
import { applyCommand, getTileIndex, hasBit, recomputeVisibility, restoreGameState, type GameState } from '../src/index.js';
import { established } from './established.js';

function coast() {
  const state = established(402);
  const scout = state.units.unit_rome_warrior_1!;
  Object.assign(scout, { typeId: 'scout', pos: { x: 0, y: 6 }, movesLeft: 3 });
  const civ = state.civs[0]!;
  state.units = { [scout.id]: scout };
  state.cities = {};
  for (const c of state.civs.filter(c => c.templateId !== 'barbarians')) {
    const id = c.id + '_settler';
    state.units[id] = { ...scout, id, typeId: 'settler', ownerCivId: c.id, pos: { x: 12, y: 16 } };
  }
  for (const tile of state.map.tiles) Object.assign(tile, {
    terrain: tile.y === 6 && (tile.x === 0 || tile.x > state.map.width / 2) ? 'grassland' : 'ocean',
    ownerCivId: null, hasRoad: false, hasRailroad: false, hasVillage: false, hasRuins: false, hasBarbarianCamp: false,
  });
  civ.exploredBitset.fill(0);
  recomputeVisibility(state, civ.id);
  const enable = { type: 'SET_AUTO_EXPLORE' as const, unitId: scout.id, enabled: true };
  return { state, scout, civ, enable };
}

function nextTurn(start: GameState) {
  let state = start;
  do {
    state = applyCommand(state, { type: 'END_TURN', civId: state.civs[state.activeCivIndex]!.id }).nextState;
  } while (state.activeCivIndex !== start.activeCivIndex);
  return state;
}

it('charts new ground across the seam, visits sites and resumes after a save on the next friendly turn', () => {
  const { state, scout, civ, enable } = coast();
  const w = state.map.width;
  state.map.tiles[getTileIndex(w - 1, 6, w)]!.hasVillage = true;
  const result = applyCommand(state, enable);
  expect(result.nextState.units[scout.id]).toMatchObject({ pos: { x: w - 3, y: 6 }, movesLeft: 0, autoExplore: true });
  expect(result.nextState.map.tiles[getTileIndex(w - 1, 6, w)]!.hasVillage).toBe(false);
  expect(hasBit(result.nextState.civs[0]!.exploredBitset, getTileIndex(w - 6, 6, w))).toBe(true);
  expect(hasBit(civ.exploredBitset, getTileIndex(w - 6, 6, w))).toBe(false);
  const restored = restoreGameState(JSON.parse(JSON.stringify(result.nextState)));
  expect(nextTurn(restored).units[scout.id]!.pos).toEqual({ x: w - 6, y: 6 });
  expect(applyCommand(state, enable)).toEqual(result);
});

it('crosses already surveyed land to reach a distant frontier', () => {
  const { state, scout, civ, enable } = coast();
  const w = state.map.width;
  const unknown = getTileIndex(w - 9, 6, w);
  civ.exploredBitset.fill(-1);
  civ.exploredBitset[unknown >>> 5]! &= ~(1 << (unknown & 31));
  const first = applyCommand(state, enable).nextState;
  expect(first.units[scout.id]!.pos).toEqual({ x: w - 3, y: 6 });
  expect(hasBit(first.civs[0]!.exploredBitset, unknown)).toBe(false);
  const second = nextTurn(first);
  expect(hasBit(second.civs[0]!.exploredBitset, unknown)).toBe(true);
  expect(nextTurn(second).units[scout.id]!.autoExplore).toBeUndefined();
});

it('can start spent, cancel before moving, or issue a replacement manual route', () => {
  const { state, scout, enable } = coast();
  scout.movesLeft = 0;
  const waiting = applyCommand(state, enable).nextState;
  expect(waiting.units[scout.id]!.pos).toEqual(scout.pos);
  const stopped = applyCommand(waiting, { ...enable, enabled: false }).nextState;
  expect(nextTurn(stopped).units[scout.id]!.pos).toEqual(scout.pos);
  const path = [{ x: state.map.width - 1, y: 6 }];
  const redirected = applyCommand(waiting, { type: 'MOVE_UNIT', unitId: scout.id, path, queue: true }).nextState;
  expect(redirected.units[scout.id]!.autoExplore).toBeUndefined();
  expect(nextTurn(redirected).units[scout.id]!.pos).toEqual(path[0]);
});

it('returns control when surrounded by sea, the map is surveyed, or adjacent hostiles appear', () => {
  const { state, scout, civ, enable } = coast();
  const surveyed = structuredClone(state);
  surveyed.civs[0]!.exploredBitset.fill(-1);
  for (const tile of state.map.tiles) if (tile.x !== 0) tile.terrain = 'ocean';
  for (const finished of [surveyed, state]) {
    const result = applyCommand(finished, enable);
    expect(result.events.at(-1)).toMatchObject({ type: 'AUTO_EXPLORE_CHANGED', status: 'complete' });
    expect(result.nextState.units[scout.id]!.movesLeft).toBe(3);
    expect(result.nextState.units[scout.id]!.autoExplore).toBeUndefined();
  }
  state.units.enemy = { ...scout, id: 'enemy', typeId: 'warrior', ownerCivId: 'civ_barbarians', pos: { x: 1, y: 6 } };
  recomputeVisibility(state, civ.id);
  const result = applyCommand(state, enable);
  expect(result.events.at(-1)).toMatchObject({ type: 'AUTO_EXPLORE_CHANGED', status: 'danger' });
  expect(result.nextState.units[scout.id]!.pos).toEqual(scout.pos);
  expect(result.nextState.units[scout.id]!.autoExplore).toBeUndefined();
});

it('respects scout eligibility and the cost of rough ground after a first step', () => {
  const { state, scout, civ, enable } = coast();
  expect(applyCommand(state, { ...enable, unitId: civ.id + '_settler' }).events[0]?.type).toBe('COMMAND_REJECTED');
  scout.movesLeft = 2;
  state.map.tiles[getTileIndex(state.map.width - 2, 6, state.map.width)]!.terrain = 'forest';
  const result = applyCommand(state, enable).nextState;
  expect(result.units[scout.id]).toMatchObject({ movesLeft: 1, pos: { x: state.map.width - 1, y: 6 }, autoExplore: true });
});
