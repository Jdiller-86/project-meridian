import { expect, it } from 'vitest';
import { VICTORY_STAGES } from '@meridian/content';
import { applyCommand, createInitialGameState, restoreGameState, victoryStageReport } from '../src/index.js';

function campaign() {
  return createInitialGameState(123, 32, 32, 3, 'rome', 'Prince', {worldType:'Frontier', startingForces:'Established'});
}

it('records independent stages once at turn end and keeps them when holdings fall', () => {
  const state = campaign(), civ = state.civs[0]!;
  civ.gold = 5100;
  const cmd = {type:'END_TURN', civId:civ.id} as const;
  const result = applyCommand(state, cmd);
  expect(result).toEqual(applyCommand(state, cmd));
  expect(civ.victoryStages).toBeUndefined();
  expect(result.events).toContainEqual(expect.objectContaining({type:'VICTORY_STAGES_EARNED',
    civId:civ.id, stageIds:expect.arrayContaining(['first_reserve','large_reserve','foothold'])}));
  expect(result.nextState.winner).toBeNull();
  const resumed = restoreGameState(JSON.parse(JSON.stringify(result.nextState)));
  const player = resumed.civs[0]!;
  player.gold = 0;
  resumed.activeCivIndex = 0;
  const again = applyCommand(resumed,cmd);
  const reserve = victoryStageReport(again.nextState,again.nextState.civs[0]!).economic.find(s => s.id === 'large_reserve')!;
  expect(reserve.earned).toBe(true);
  expect(reserve.value).toBeLessThan(reserve.target);
  expect(again.events.filter(e => e.type === 'VICTORY_STAGES_EARNED').flatMap(e => e.stageIds)).not.toContain('first_reserve');
});

it('keeps continued conquest focused and rejects invalid saved milestones', () => {
  const state = campaign(), civ = state.civs[0]!;
  state.conquestOnly = true;
  civ.gold = 50000;
  const ended = applyCommand(state, {type:'END_TURN', civId:civ.id}).nextState;
  expect(ended.civs[0]!.victoryStages).toEqual(['foothold']);
  civ.victoryStages = ['bogus'];
  expect(() => restoreGameState(state)).toThrow();
});

it('pays each newly earned stage its data-defined reward once', () => {
  const state = campaign(), civ = state.civs[0]!;
  // Clear every stage this start already meets except the treasury ones under test.
  civ.victoryStages = ['foothold', 'second_city', 'local_culture'];
  civ.gold = 5100;
  const result = applyCommand(state, {type:'END_TURN', civId:civ.id});
  const earned = result.events.find(e => e.type === 'VICTORY_STAGES_EARNED' && e.civId === civ.id);
  expect(earned).toMatchObject({stageIds: expect.arrayContaining(['first_reserve','large_reserve'])});
  const stages = Object.values(VICTORY_STAGES).flat().filter(s => earned?.type === 'VICTORY_STAGES_EARNED' && earned.stageIds.includes(s.id));
  const due = {gold: stages.reduce((n, s) => n + (s.reward?.gold ?? 0), 0), science: stages.reduce((n, s) => n + (s.reward?.science ?? 0), 0)};
  expect(due.gold).toBeGreaterThanOrEqual(15);
  expect(due.science).toBeGreaterThanOrEqual(100);
  expect(earned).toMatchObject({reward: due});
  const after = result.nextState.civs[0]!;
  expect(after.techProgress - civ.techProgress).toBeGreaterThanOrEqual(due.science);
  const again = applyCommand({...result.nextState, activeCivIndex: 0}, {type:'END_TURN', civId:civ.id});
  expect(again.events.some(e => e.type === 'VICTORY_STAGES_EARNED' && e.civId === civ.id && e.stageIds.includes('first_reserve'))).toBe(false);
});
