import { expect, it } from 'vitest';
import { createInitialGameState } from '../src/index.js';
import { applyStartPolicy, startPolicyFor } from '../bench/startPolicy.js';

it('gives the no-proxy benchmark player slot the AI start and a proxy the player start', () => {
  expect(startPolicyFor('none')).toBe('ai');
  expect(startPolicyFor('balanced')).toBe('human');
  for (const policy of ['ai', 'human'] as const) {
    const state = createInitialGameState(7, 36, 36, 4, 'greece', 'Prince', { worldType: 'Frontier', startingForces: 'Established' });
    applyStartPolicy(state, 'greece', policy);
    const greece = state.civs.find(c => c.templateId === 'greece')!;
    const capital = state.cities.city_greece_1!;
    expect(greece.isHuman).toBe(policy === 'human');
    expect(state.civs.filter(c => c.isHuman)).toHaveLength(policy === 'human' ? 1 : 0);
    if (policy === 'ai') {
      // Same opening every AI rival receives.
      const rival = state.civs.find(c => c.templateId === 'rome')!;
      expect(greece.activeTechId).toBe(rival.activeTechId);
      expect(capital.productionQueue).toEqual(state.cities.city_rome_1!.productionQueue);
    } else {
      expect(greece.activeTechId).toBeNull();
      expect(capital.productionQueue).toEqual([]);
    }
  }
});

it.each(['Settler', 'Deity'] as const)('gives the AI player slot the rival treasury on %s', difficulty => {
  const state = createInitialGameState(7, 36, 36, 4, 'greece', difficulty);
  const [player, rival] = state.civs;
  expect(player!.gold).not.toBe(rival!.gold);
  applyStartPolicy(state, 'greece', 'ai');
  expect(player!.gold).toBe(rival!.gold);
});
