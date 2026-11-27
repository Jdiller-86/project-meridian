import { established } from './established.js';
import { expect, it } from 'vitest';
import { applyCommand, cityWorkforce, computeCityYields, restoreGameState, type GameCommand } from '../src/index.js';

function campaign() {
  let state = established(2026);
  const id = 'city_rome_1';
  state = applyCommand(state, { type: 'QUEUE_PRODUCTION', cityId: id, kind: 'unit', id: 'warrior' }).nextState;
  return {
    get state() { return state; },
    get city() { return state.cities[id]!; },
    order(cmd: GameCommand) {
      const result = applyCommand(state, cmd);
      state = result.nextState;
      return result.events;
    },
    add(idToBuild: string, kind: 'unit' | 'building' = 'unit') {
      return this.order({ type: 'QUEUE_PRODUCTION', cityId: id, kind, id: idToBuild });
    },
  };
}

it('appends repeat units, reserves a building once, reorders and cancels on a saved queue', () => {
  const game = campaign(), cityId = game.city.id;
  game.state.civs[0]!.unlockedTechs.push('pottery');
  game.city.productionProgress = 3;
  game.add('warrior');
  game.add('granary', 'building');
  expect(game.add('granary', 'building')[0]?.type).toBe('COMMAND_REJECTED');
  game.order({ type: 'EDIT_QUEUE', cityId, index: 2, action: 'earlier' });
  game.order({ type: 'EDIT_QUEUE', cityId, index: 0, action: 'remove' });
  expect(game.city.productionQueue.map(p => p.id)).toEqual(['granary', 'warrior']);
  expect(game.city.productionProgress).toBe(3);
  expect(restoreGameState(JSON.parse(JSON.stringify(game.state))).cities[cityId]).toEqual(game.city);
  expect(game.order({ type: 'EDIT_QUEUE', cityId, index: -1, action: 'remove' })[0]?.type).toBe('COMMAND_REJECTED');
  game.state.civs[0]!.gold = 1000;
  game.order({ type: 'RUSH_BUY', cityId });
  expect(game.city.buildings).toContain('granary');
  expect(game.city.productionQueue.map(p => p.id)).toEqual(['warrior']);
});

it('advances a queue on ordinary completion and preserves its tail for an immediate order', () => {
  const game = campaign(), cityId = game.city.id;
  game.state.civs[0]!.unlockedTechs.push('pottery');
  game.add('warrior');
  game.add('granary', 'building');
  game.order({ type: 'SET_PRODUCTION', cityId, kind: 'building', id: 'granary' });
  expect(game.city.productionQueue.map(p => p.id)).toEqual(['granary', 'warrior']);
  game.city.productionProgress = 1000;
  game.order({ type: 'END_TURN', civId: game.city.ownerCivId });
  expect(game.city.buildings).toContain('granary');
  expect(game.city.productionQueue.map(p => p.id)).toEqual(['warrior']);
});

it('pins a citizen to owned land, observes capacity, and releases the plot to city focus', () => {
  const game = campaign(), cityId = game.city.id;
  const { plots, workers } = cityWorkforce(game.state, game.city);
  expect(workers).toBe(1);
  const automatic = plots[0]!, manual = plots[plots.length - 1]!;
  const pin = (tile: {x: number; y: number}) => game.order({ type: 'TOGGLE_WORK_TILE', cityId, tile });
  const before = computeCityYields(game.state, game.city);
  const oldCity = game.city;
  expect(pin(manual.tile)[0]?.type).toBe('WORK_TILE_CHANGED');
  expect(oldCity.lockedTiles).toEqual([]);
  expect(cityWorkforce(game.state, game.city).plots[0]!.tile).toEqual(manual.tile);
  expect(computeCityYields(game.state, game.city).food).toBe(before.food - automatic.yields.food + manual.yields.food);
  expect(pin(automatic.tile)[0]?.type).toBe('COMMAND_REJECTED');
  expect(pin(game.city.pos)[0]?.type).toBe('COMMAND_REJECTED');
  expect(restoreGameState(JSON.parse(JSON.stringify(game.state))).cities[cityId]!.lockedTiles).toEqual(game.city.lockedTiles);
  pin(manual.tile);
  expect(computeCityYields(game.state, game.city)).toEqual(before);
});

it('announces World Bank construction on reaching the head and resets its clock on interruption', () => {
  const game = campaign(), cityId = game.city.id;
  game.state.civs[0]!.gold = 25000;
  game.state.civs[0]!.unlockedTechs.push('economics');
  const waiting = game.order({ type: 'QUEUE_PRODUCTION', cityId, kind: 'wonder', id: 'world_bank' });
  expect(waiting.map(e => e.type)).toEqual(['QUEUE_CHANGED']);
  game.add('warrior');
  const started = game.order({ type: 'RUSH_BUY', cityId });
  expect(started.some(e => e.type === 'GLOBAL_ALERT')).toBe(true);
  expect(game.city.productionProgress).toBe(0);
  game.city.bankTurns = game.city.productionProgress = 2;
  game.order({ type: 'EDIT_QUEUE', cityId, index: 0, action: 'later' });
  expect(game.city.bankTurns).toBeUndefined();
  expect(game.city.productionProgress).toBe(0);
  game.city.productionProgress = 100;
  const endTurn = game.order({ type: 'END_TURN', civId: game.city.ownerCivId });
  expect(endTurn.some(e => e.type === 'GLOBAL_ALERT')).toBe(true);
  expect(game.city.productionQueue[0]?.id).toBe('world_bank');
  expect(game.city.productionProgress).toBe(0);
});
