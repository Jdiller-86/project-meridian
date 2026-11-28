import { expect, it } from 'vitest';
import { sharedCampaign, finishSharedTurn, restoreGameState } from '../src/index.js';

it('keeps an era dispatch for the seat that earned it through handoff, reload and replay', () => {
  const start = sharedCampaign(42,['egypt','greece']);
  start.civs[0]!.activeTechId = 'chivalry';
  start.civs[0]!.techProgress = 1000;
  const away = finishSharedTurn(start,0,[]);
  const order = {type:'ACKNOWLEDGE_ERA' as const,civId:start.civs[0]!.id,techId:'chivalry'};
  expect(away.civs[0]!.pendingEraTech).toBe('chivalry');
  expect(() => finishSharedTurn(away,1,[order])).toThrow();
  const home = finishSharedTurn(away,1,[]);
  const resumed = restoreGameState(JSON.parse(JSON.stringify(home)));
  expect(resumed.civs[0]!.pendingEraTech).toBe('chivalry');
  expect(finishSharedTurn(resumed,0,[order]).civs[0]!.pendingEraTech).toBeUndefined();
});

it('passes orders and private perspectives between two chosen nations and runs barbarians once per round', () => {
  const start = sharedCampaign(42,['egypt','greece']);
  const city = Object.values(start.cities).find(c => c.ownerCivId === start.civs[0]!.id)!;
  expect(start.civs.slice(0,2).map(c => c.templateId)).toEqual(['egypt','greece']);
  expect(start.civs.length).toBe(7);
  expect(start.civs[1]?.activeTechId).toBeNull();
  const orders = [{type:'SET_CITY_FOCUS',cityId:city.id,focus:'food'}] as const;
  const second = finishSharedTurn(start,0,[...orders]);
  expect(second.civs.find(c => c.isHuman)?.templateId).toBe('greece');
  expect(second.cities[city.id]?.focus).toBe('food');
  expect(start.cities[city.id]?.focus).toBe('balanced');
  expect(() => finishSharedTurn(second,0,[])).toThrow();
  expect(() => finishSharedTurn(second,1,[...orders])).toThrow();
  const next = finishSharedTurn(second,1,[]);
  expect(next.turn).toBe(start.turn + 1);
  expect(next.activeCivIndex).toBe(0);
  expect(next.civs.find(c => c.isHuman)?.templateId).toBe('egypt');
  expect(finishSharedTurn(second,1,[])).toEqual(next);
});

it('gives all six human seats their own turn before barbarians play', () => {
  const roster=sharedCampaign(3,['egypt','greece']).civs.slice(0,6).map(c=>c.templateId);
  let state: ReturnType<typeof finishSharedTurn> = sharedCampaign(3,roster);
  for (let seat=0;seat<6;seat++) {
    expect(state.activeCivIndex).toBe(seat);
    expect(state.turn).toBe(1);
    state=finishSharedTurn(state,seat,[]);
  }
  expect(state.activeCivIndex).toBe(0);
  expect(state.turn).toBe(2);
});
