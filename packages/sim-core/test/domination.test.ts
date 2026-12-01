import { describe, expect, it } from 'vitest';
import { createInitialGameState, originalCapitalIds, runAiTurn, victoryProgress } from '../src/index.js';

describe('dedicated conquest regression', () => {
  it('finishes a six-civ campaign by taking all original capitals', () => {
    let state = createInitialGameState(2054, 44, 28, 6, 'rome', 'Prince');
    for (const civ of state.civs) civ.isHuman = false;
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
