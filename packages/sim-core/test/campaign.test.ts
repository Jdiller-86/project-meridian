import { expect, it } from 'vitest';
import {
  applyCommand,
  createInitialGameState,
  getAvailableBuilds,
  runAiTurn,
  settleSite,
} from '../src/index.js';

it.each([
  { seed: 2029, path: 'domination', players: 2 },
  { seed: 2026, path: 'tech', players: 6 },
  { seed: 2045, path: 'economic', players: 6 },
  { seed: 2044, path: 'cultural', players: 6 },
])(
  'plays a fresh campaign through $path victory within 120–160 turns',
  ({ seed, path, players }) => {
    let state =
      players === 2
        ? createInitialGameState(seed, 32, 22, 2)
        : createInitialGameState(seed, 44, 28, 6);
    while (!state.winner && state.turn <= 160) {
      const civ = state.civs[state.activeCivIndex]!;
      // In the duel Rome switches to territorial expansion after establishing its early cities.
      if (path === 'domination' && civ.isHuman && state.turn >= 90) {
        for (const city of Object.values(state.cities)) {
          if (city.ownerCivId !== civ.id || city.productionQueue[0]?.id === 'settler') continue;
          if (
            getAvailableBuilds(state, city).units.some((u) => u.canFoundCity) &&
            settleSite(state, city.pos, civ.id)
          ) {
            const order = applyCommand(state, {
              type: 'SET_PRODUCTION',
              cityId: city.id,
              kind: 'unit',
              id: 'settler',
            });
            expect(order.events[0]?.type).toBe('PRODUCTION_SET');
            state = order.nextState;
          }
        }
      }
      const result = runAiTurn(state);
      expect(result.events.some((e) => e.type === 'COMMAND_REJECTED')).toBe(false);
      state = result.nextState;
    }
    expect(state.winner?.victoryType).toBe(path);
    expect(state.victoryTurn).toBeGreaterThanOrEqual(120);
    expect(state.victoryTurn).toBeLessThanOrEqual(160);
  },
  60000,
);
