import { describe, expect, it } from 'vitest';
import { canLaunch, createInitialGameState, MODULES, type GameState } from '@meridian/sim-core';
import { pathStatus } from '../src/ui/victoryPaths.js';

describe('victory path status', () => {
  it('directs a launch-ready player back to their lost capital', () => {
    const state = createInitialGameState(2026, 36, 36, 3, 'rome', 'Prince', { worldType: 'Continents', startingForces: 'Established' });
    const player = state.civs[0]!;
    player.spaceshipModules = [...MODULES];
    player.unlockedTechs.push('space_flight');
    state.cities.city_rome_1!.ownerCivId = state.civs[1]!.id;
    expect(canLaunch(state, player)).toBe(false);
    expect(pathStatus(state, player, 'tech').action).toContain('Recover your original capital');
  });

  it('counts the original capitals a living rival has not founded yet', () => {
    const state = createInitialGameState(2026, 44, 28, 6, 'rome', 'Prince',
      { worldType: 'Continents', startingForces: 'Escorted' }) as GameState;
    const human = state.civs.find((c) => c.isHuman)!;
    const status = pathStatus(state, human, 'domination');
    // Six courts: domination spares two original capitals.
    expect(status.metric).toBe('0 / 4 original capitals (of 6)');
    expect(status.measure).toEqual({ label: 'Original capitals controlled', value: 0, target: 4 });
    expect(status.action).toContain('Found or capture');
  });
});
