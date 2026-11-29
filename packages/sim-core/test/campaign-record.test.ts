import {expect, it} from 'vitest';
import {applyCommand, restoreGameState, sampleCampaign, type GameState} from '../src/index.js';
import {established} from './established.js';

function end(state: GameState) {
  return applyCommand(state,{type:'END_TURN',civId:state.civs[state.activeCivIndex]!.id}).nextState;
}
it('records every nation once per decade of turns and preserves earlier readings', () => {
  const start = established(2090);
  expect(start.campaignRecord).toEqual([sampleCampaign(start)]);
  start.turn = 9;
  let state = start;
  while (state.turn === 9) state = end(state);
  expect(state.campaignRecord?.map(s => s.turn)).toEqual([1,10]);
  expect(start.campaignRecord).toHaveLength(1);
  expect(state.campaignRecord![1]).toEqual(sampleCampaign(state));
  expect(restoreGameState(JSON.parse(JSON.stringify(state))).campaignRecord).toEqual(state.campaignRecord);
});
it('starts an older campaign record at the turn resumed', () => {
  const state = established(2080);
  state.turn = 53;
  delete state.campaignRecord;
  const loaded = restoreGameState(JSON.parse(JSON.stringify(state)));
  const next = end(loaded);
  expect(next.campaignRecord).toEqual([sampleCampaign(loaded)]);
  expect(Object.keys(next.campaignRecord![0]!.nations)).not.toContain('civ_barbarians');
});
