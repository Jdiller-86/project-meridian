import { CAMPAIGN_MAP_SIZES } from '@meridian/content';
import { describe, expect, it } from 'vitest';
import { createInitialGameState, originalCapitalIds, runAiTurn, victoryProgress } from '../src/index.js';
import { applyStartPolicy } from '../bench/startPolicy.js';

describe('dedicated conquest regression', () => {
  it('finishes a six-civ campaign by taking all original capitals', () => {
    // This playable Standard campaign reaches domination both before and after the camp defense change.
    const size = CAMPAIGN_MAP_SIZES.Standard;
    let state = createInitialGameState(2040, size, size, 6, 'rome', 'Prince');
    applyStartPolicy(state, 'rome', 'ai');
    const start = state.turn;
    while (!state.winner && state.turn < start + 200) {
      state = runAiTurn(state).nextState;
    }
    expect(state.winner).toBeDefined();
    expect(state.winner!.victoryType).toBe('domination');
    const winner = state.civs.find((c) => c.id === state.winner!.civId)!;
    expect(victoryProgress(state, winner).capitalShare).toBe(1);
    const capitals = originalCapitalIds(state);
    expect(capitals).toHaveLength(6);
    expect(capitals.every((id) => state.cities[id]?.ownerCivId === winner.id)).toBe(true);
  }, 60000);
});
