import { describe, expect, it } from 'vitest';
import { createInitialGameState, type GameState } from '@meridian/sim-core';
import { pathStatus } from '../src/ui/victoryPaths.js';

describe('victory path status', () => {
  it('counts the original capitals a living rival has not founded yet', () => {
    const state = createInitialGameState(2026, 44, 28, 6, 'rome', 'Prince',
      { worldType: 'Continents', startingForces: 'Escorted' }) as GameState;
    const human = state.civs.find((c) => c.isHuman)!;
    const status = pathStatus(state, human, 'domination');
    expect(status.metric).toBe('0 / 6 original capitals');
    expect(status.measure).toEqual({ label: 'Original capitals controlled', value: 0, target: 6 });
    expect(status.action).toContain('Found or capture');
  });
});
