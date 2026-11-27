import { established } from './established.js';
import { expect, it } from 'vitest';
import { TECH_LIST } from '@meridian/content';
import { applyCommand, getAvailableTechs, researchRecommendations } from '../src/index.js';

it('leaves research and capital production to the human player', () => {
  const state = established(2026);
  const human = state.civs.find(c => c.isHuman)!;
  expect(human.activeTechId).toBeNull();
  expect(state.cities.city_rome_1!.productionQueue).toEqual([]);
  const picks = researchRecommendations(state, human.id);
  expect(new Set(picks.map(p => p.office)).size).toBe(5);
  expect(picks.filter(p => p.techId === 'pottery').length).toBeGreaterThan(1);
  const choice = picks.find(p => p.office === 'foreign')!;
  expect(applyCommand(state, {type: 'SELECT_TECH', civId: human.id, techId: choice.techId}).events[0]?.type).toBe('TECH_SELECTED');
  expect(human.activeTechId).toBeNull();
});

it('updates advice as discoveries change and retires it when the archive is complete', () => {
  const state = established(2026);
  const human = state.civs[0]!;
  human.unlockedTechs.push('pottery', 'bronze_working');
  const legal = getAvailableTechs(state, human.id).map(t => t.id);
  const picks = researchRecommendations(state, human.id);
  expect(picks.length).toBeGreaterThan(0);
  expect(picks.every(p => legal.includes(p.techId) && p.reason.length)).toBe(true);
  human.unlockedTechs = TECH_LIST.map(t => t.id);
  expect(researchRecommendations(state, human.id)).toEqual([]);
});
