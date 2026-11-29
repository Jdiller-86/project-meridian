import { expect, it } from 'vitest';
import { createInitialGameState, runAiTurn } from '../src/index.js';

// Deterministic benchmark campaigns cover all four victory paths under the independent economy.
it.each([
  { seed: 2437, civs: 3, path: 'domination', worldType: 'Frontier', startingForces: 'Established' },
  { seed: 2429, civs: 3, path: 'cultural', worldType: 'Frontier', startingForces: 'Established' },
  { seed: 2401, civs: 6, path: 'economic', worldType: 'Frontier', startingForces: 'Established' },
  { seed: 2296, civs: 6, path: 'tech', worldType: 'Frontier', startingForces: 'Established' },
  { seed: 2157, civs: 6, path: 'economic', worldType: 'Continents', startingForces: 'Escorted' },
  { seed: 2109, civs: 6, path: 'cultural', worldType: 'Continents', startingForces: 'Escorted' },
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
