import { describe, expect, it } from 'vitest';
import { createInitialGameState, originalCapitalIds, runAiTurn, victoryProgress } from '../src/index.js';

describe('dedicated conquest regression', () => {
  it('finishes a two-civ Frontier campaign by taking the last original capital', () => {
    let state = createInitialGameState(2026, 24, 24, 2, 'rome', 'Prince',
      { worldType: 'Frontier', startingForces: 'Escorted' });
    const start = state.turn;
    while (!state.winner && state.turn < start + 200) {
      state = runAiTurn(state).nextState;
    }
    expect(state.winner).toBeDefined();
    expect(state.winner!.victoryType).toBe('domination');
    const winner = state.civs.find((c) => c.id === state.winner!.civId)!;
    expect(victoryProgress(state, winner).capitalShare).toBe(1);
    expect(originalCapitalIds(state).every((id) => state.cities[id]?.ownerCivId === winner.id)).toBe(true);
  });
});
