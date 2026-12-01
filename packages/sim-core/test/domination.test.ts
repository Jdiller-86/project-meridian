import { describe, expect, it } from 'vitest';
import { createInitialGameState, originalCapitalIds, runAiTurn, victoryProgress } from '../src/index.js';
import { applyStartPolicy } from '../bench/startPolicy.js';

describe('dedicated conquest regression', () => {
  it('finishes a six-civ campaign by taking all original capitals', () => {
    // Seed and start policy match the standard benchmark (seed 2048: Mongolia, turn 174).
    let state = createInitialGameState(2048, 44, 28, 6, 'rome', 'Prince');
    applyStartPolicy(state, 'rome', 'ai');
    const start = state.turn;
    while (!state.winner && state.turn < start + 200) {
      state = runAiTurn(state).nextState;
    }
    expect(state.winner).toBeDefined();
    expect(state.winner!.victoryType).toBe('domination');
    const winner = state.civs.find((c) => c.id === state.winner!.civId)!;
    expect(victoryProgress(state, winner).capitalShare).toBe(1);
    expect(originalCapitalIds(state).every((id) => state.cities[id]?.ownerCivId === winner.id)).toBe(true);
  }, 60000);
});
