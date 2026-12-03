import { established } from './established.js';
import { expect, it } from 'vitest';
import { HEALING } from '@meridian/content';
import { applyCommand, getMoveGroup, getReachableTiles, healingPerTurn, restoreGameState } from '../src/index.js';

function campaign() {
  const state = established(2026);
  const unit = state.units.unit_rome_warrior_1!;
  unit.pos = { ...Object.values(state.cities).find(c => c.ownerCivId === unit.ownerCivId)!.pos };
  unit.hp = 1;
  return { state, unit };
}

it('trades fortification and the remaining movement for extra healing on each owner turn', () => {
  const { state, unit } = campaign();
  unit.fortified = true;
  const order = applyCommand(state, { type: 'REST_UNIT', unitId: unit.id });
  expect(order.events).toEqual([{ type: 'UNIT_REST_CHANGED', unitId: unit.id, resting: true }]);
  expect(order.nextState.units[unit.id]).toMatchObject({ hp: 1, fortified: false, resting: true, movesLeft: 0 });
  const end = (s: typeof state) => applyCommand(s, { type: 'END_TURN', civId: s.civs[s.activeCivIndex]!.id });
  const normal = end(state).nextState.units[unit.id]!;
  const next = end(restoreGameState(JSON.parse(JSON.stringify(order.nextState)))).nextState;
  expect(next.units[unit.id]!.hp).toBe(normal.hp + HEALING.restBonusHp);
  expect(unit.resting).toBeUndefined();
  expect(getMoveGroup(next, next.units[unit.id]!)).toEqual([]);
  expect(getReachableTiles(next, unit.id).size).toBe(0);
  let round = next;
  while (round.civs[round.activeCivIndex]!.id !== unit.ownerCivId) {
    round = end(round).nextState;
    expect(round.units[unit.id]!.hp).toBe(next.units[unit.id]!.hp);
  }
  const healed = end(round);
  expect(healed.nextState.units[unit.id]).toMatchObject({ hp: unit.maxHp, movesLeft: unit.movesLeft });
  expect(healed.nextState.units[unit.id]!.resting).toBeUndefined();
  expect(healed.events).toContainEqual({ type: 'UNIT_REST_CHANGED', unitId: unit.id, resting: false });
});

it('allows an early wake without refunding movement or awarding instant healing', () => {
  const { state, unit } = campaign();
  const resting = applyCommand(state, { type: 'REST_UNIT', unitId: unit.id }).nextState;
  const awake = applyCommand(resting, { type: 'WAKE_UNIT', unitId: unit.id });
  expect(awake.events).toContainEqual({ type: 'UNIT_REST_CHANGED', unitId: unit.id, resting: false });
  expect(awake.nextState.units[unit.id]).toMatchObject({ hp: 1, movesLeft: 0, fortified: false });
  expect(awake.nextState.units[unit.id]!.resting).toBeUndefined();
  const end = applyCommand(awake.nextState, { type: 'END_TURN', civId: unit.ownerCivId });
  expect(end.nextState.units[unit.id]!.hp).toBe(1);
});

it('rejects resting at full health, after exhausting movement, and aboard a transport', () => {
  const { state, unit } = campaign();
  for (const changes of [{ hp: unit.maxHp }, { hp: 1, movesLeft: 0 }, { hp: 1, movesLeft: 1, transportId: 'ship' }]) {
    Object.assign(unit, changes);
    const order = applyCommand(state, { type: 'REST_UNIT', unitId: unit.id });
    expect(order.events[0]?.type).toBe('COMMAND_REJECTED');
    expect(order.nextState.units[unit.id]!.resting).toBeUndefined();
  }
});

it('adds the same small bonus in the field, in friendly territory, and in a friendly city', () => {
  const { state, unit } = campaign();
  const city = { ...unit.pos };
  unit.pos = { x: 0, y: 0 };
  const tile = state.map.tiles[0]!;
  for (const site of ['field', 'territory', 'city'] as const) {
    tile.ownerCivId = site === 'field' ? null : unit.ownerCivId;
    if (site === 'city') unit.pos = city;
    const base = Math.max(1, Math.round(unit.maxHp * HEALING[site]));
    expect(healingPerTurn(state, unit, false)).toBe(base);
    expect(healingPerTurn(state, unit, true)).toBe(base + HEALING.restBonusHp);
  }
});

it('skips only the selected unit until its next turn and preserves normal idle healing', () => {
  const {state, unit} = campaign();
  const order = {type:'SKIP_UNIT_TURN', unitId:unit.id} as const;
  const skipped = applyCommand(state,order);
  expect(skipped.events).toEqual([{type:'UNIT_SKIPPED',unitId:unit.id}]);
  expect(skipped.nextState.units[unit.id]).toMatchObject({movesLeft:0, fortified:false, pos:unit.pos});
  expect(applyCommand(skipped.nextState,order).events[0]?.type).toBe('COMMAND_REJECTED');
  expect(applyCommand(skipped.nextState,{type:'FORTIFY_UNIT',unitId:unit.id}).events[0]?.type).toBe('COMMAND_REJECTED');
  const saved = restoreGameState(JSON.parse(JSON.stringify(skipped.nextState)));
  const end = {type:'END_TURN', civId:unit.ownerCivId} as const;
  expect(applyCommand(saved,end).nextState.units[unit.id]).toEqual(applyCommand(state,end).nextState.units[unit.id]);
});
