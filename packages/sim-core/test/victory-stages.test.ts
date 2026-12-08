import { expect, it } from 'vitest';
import { BALANCE, VICTORY_STAGES } from '@meridian/content';
import { applyCommand, createInitialGameState, restoreGameState, victoryStageReport } from '../src/index.js';

function campaign() {
  return createInitialGameState(123, 32, 32, 3, 'rome', 'Prince', {worldType:'Frontier', startingForces:'Established'});
}

it('records independent stages once at turn end and keeps them when holdings fall', () => {
  const state = campaign(), civ = state.civs[0]!;
  civ.economicStanding = Math.ceil(BALANCE.standing.target * 0.3);
  const cmd = {type:'END_TURN', civId:civ.id} as const;
  const result = applyCommand(state, cmd);
  expect(result).toEqual(applyCommand(state, cmd));
  expect(civ.victoryStages).toBeUndefined();
  expect(result.events).toContainEqual(expect.objectContaining({type:'VICTORY_STAGES_EARNED',
    civId:civ.id, stageIds:expect.arrayContaining(['standing_quarter','foothold'])}));
  expect(result.nextState.winner).toBeNull();
  const resumed = restoreGameState(JSON.parse(JSON.stringify(result.nextState)));
  const player = resumed.civs[0]!;
  player.economicStanding = 0;
  resumed.activeCivIndex = 0;
  const again = applyCommand(resumed,cmd);
  const stage = victoryStageReport(again.nextState,again.nextState.civs[0]!).economic.find(s => s.id === 'standing_quarter')!;
  expect(stage.earned).toBe(true);
  expect(stage.value).toBeLessThan(stage.target);
  expect(again.events.filter(e => e.type === 'VICTORY_STAGES_EARNED').flatMap(e => e.stageIds)).not.toContain('standing_quarter');
});

it('keeps continued conquest focused and rejects invalid saved milestones', () => {
  const state = campaign(), civ = state.civs[0]!;
  state.conquestOnly = true;
  civ.economicStanding = BALANCE.standing.target;
  const ended = applyCommand(state, {type:'END_TURN', civId:civ.id}).nextState;
  expect(ended.civs[0]!.victoryStages).toEqual(['foothold']);
  civ.victoryStages = ['bogus'];
  expect(() => restoreGameState(state)).toThrow();
});

it('pays each newly earned stage its data-defined reward once', () => {
  const state = campaign(), civ = state.civs[0]!;
  // Clear every stage this start already meets except the economic ones under test.
  civ.victoryStages = ['foothold', 'second_city', 'local_culture'];
  civ.economicStanding = Math.ceil(BALANCE.standing.target * 0.3);
  const result = applyCommand(state, {type:'END_TURN', civId:civ.id});
  const earned = result.events.find(e => e.type === 'VICTORY_STAGES_EARNED' && e.civId === civ.id);
  expect(earned).toMatchObject({stageIds: expect.arrayContaining(['standing_quarter'])});
  const stages = Object.values(VICTORY_STAGES).flat().filter(s => earned?.type === 'VICTORY_STAGES_EARNED' && earned.stageIds.includes(s.id));
  const due = {gold: stages.reduce((n, s) => n + (s.reward?.gold ?? 0), 0), science: stages.reduce((n, s) => n + (s.reward?.science ?? 0), 0)};
  expect(due.gold).toBeGreaterThanOrEqual(60);
  expect(earned).toMatchObject({reward: due});
  const again = applyCommand({...result.nextState, activeCivIndex: 0}, {type:'END_TURN', civId:civ.id});
  expect(again.events.some(e => e.type === 'VICTORY_STAGES_EARNED' && e.civId === civ.id && e.stageIds.includes('standing_quarter'))).toBe(false);
});
