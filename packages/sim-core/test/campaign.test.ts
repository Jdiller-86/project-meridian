import { expect, it } from 'vitest';
import { createInitialGameState, runAiTurn } from '../src/index.js';

// These earlier benchmark empires used to receive automatic track around turn 105.
it.each([2429,2437])('builds a commissioned railway in an AI campaign on seed %i', seed => {
  let state = createInitialGameState(seed,44,28,3,'rome','Prince',{worldType:'Frontier',startingForces:'Established'});
  state.civs[0]!.activeTechId = 'pottery';
  state.cities.city_rome_1!.productionQueue.push({kind:'unit',id:'warrior'});
  for (const civ of state.civs) civ.isHuman = false;
  let commissioned = false;
  while (!state.winner && state.turn <= 160) {
    const result = runAiTurn(state);
    expect(result.events.some(e => e.type === 'COMMAND_REJECTED')).toBe(false);
    for (const event of result.events) {
      if (event.type !== 'RAILWAY_WORK') continue;
      if (event.status === 'commissioned') commissioned = true;
      if (event.status === 'complete') {
        expect(commissioned).toBe(true);
        expect(result.nextState.map.tiles.some(t => t.hasRailroad)).toBe(true);
        return;
      }
    }
    if (!commissioned) expect(result.nextState.map.tiles.some(t => t.hasRailroad)).toBe(false);
    state = result.nextState;
  }
  throw new Error('No AI completed a commissioned line.');
});

// Deterministic benchmark campaigns cover all four victory paths under the independent economy.
it.each([
  { seed: 2453, civs: 3, path: 'domination', worldType: 'Frontier', startingForces: 'Established' },
  { seed: 2392, civs: 3, path: 'cultural', worldType: 'Frontier', startingForces: 'Established' },
  { seed: 2208, civs: 6, path: 'economic', worldType: 'Frontier', startingForces: 'Established' },
  { seed: 2296, civs: 6, path: 'tech', worldType: 'Frontier', startingForces: 'Established' },
  { seed: 2035, civs: 6, path: 'economic', worldType: 'Continents', startingForces: 'Escorted' },
  { seed: 2115, civs: 6, path: 'cultural', worldType: 'Continents', startingForces: 'Escorted' },
  // The previous conquest benchmark now reaches a spacecraft arrival. Keep the fixed map in coverage.
  { seed: 2347, civs: 6, path: 'tech', worldType: 'Frontier', startingForces: 'Established' },
] as const)(
  'plays a fresh campaign through $path victory within 120–160 turns',
  ({ seed, civs, path, worldType, startingForces }) => {
    let state = createInitialGameState(seed, 44, 28, civs, 'rome', 'Prince', {worldType, startingForces});
    state.civs[0]!.activeTechId = 'pottery';
    state.cities.city_rome_1?.productionQueue.push({ kind: 'unit', id: 'warrior' });
    for (const civ of state.civs) civ.isHuman = false;
    while (!state.winner && state.turn <= 160) {
      const result = runAiTurn(state);
      expect(result.events.some((e) => e.type === 'COMMAND_REJECTED')).toBe(false);
      state = result.nextState;
    }
    expect(state.winner?.victoryType).toBe(path);
    if (path === 'domination') {
      expect(Object.values(state.cities).every(city => city.ownerCivId === state.winner?.civId)).toBe(true);
    }
    expect(state.victoryTurn).toBeGreaterThanOrEqual(120);
    expect(state.victoryTurn).toBeLessThanOrEqual(160);
  },
  60000,
);
