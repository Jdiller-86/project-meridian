import { expect, it } from 'vitest';
import { createInitialGameState, runAiTurn } from '../src/index.js';

// Deterministic benchmark campaigns cover all four victory paths under the independent economy.
it.each([
  { seed: 2115, path: 'domination' },
  { seed: 2027, path: 'tech' },
  { seed: 2028, path: 'economic' },
  { seed: 2038, path: 'cultural' },
])(
  'plays a fresh campaign through $path victory within 120–160 turns',
  ({ seed, path }) => {
    let state = createInitialGameState(seed, 44, 28, 6);
    // Keep benchmark opening orders identical across all four seeded campaigns.
    state.civs[0]!.activeTechId = 'pottery';
    state.cities.city_rome_1!.productionQueue.push({ kind: 'unit', id: 'warrior' });
    for (const civ of state.civs) civ.isHuman = false;
    while (!state.winner && state.turn <= 160) {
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
