import { expect, it } from 'vitest';
import {
  applyCommand,
  createInitialGameState,
  finishSharedTurn,
  pairKey,
  relation,
  restoreGameState,
  sharedCampaign,
} from '../src/index.js';

it('keeps an era dispatch for the seat that earned it through handoff, reload and replay', () => {
  const start = sharedCampaign(42,['egypt','greece']);
  start.civs[0]!.activeTechId = 'chivalry';
  start.civs[0]!.techProgress = 1000;
  const away = finishSharedTurn(start,0,[{type:'FOUND_CITY',settlerId:'unit_egypt_settler_1'}]);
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
  expect(Object.keys(start.cities)).toHaveLength(0);
  for (const civ of start.civs.slice(0, 6)) {
    expect(Object.values(start.units).filter(u => u.ownerCivId === civ.id).map(u => u.typeId).sort()).toEqual(['settler', 'warrior']);
  }
  const cityId = 'city_egypt_1';
  expect(start.civs.slice(0,2).map(c => c.templateId)).toEqual(['egypt','greece']);
  expect(start.civs.length).toBe(7);
  expect(start.civs[1]?.activeTechId).toBeNull();
  const orders = [
    {type:'FOUND_CITY',settlerId:'unit_egypt_settler_1'},
    {type:'SET_CITY_FOCUS',cityId,focus:'food'},
  ] as const;
  const second = finishSharedTurn(start,0,[...orders]);
  expect(second.civs.find(c => c.isHuman)?.templateId).toBe('greece');
  expect(second.cities[cityId]?.focus).toBe('food');
  expect(start.cities[cityId]).toBeUndefined();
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

it('requires bilateral consent for human-to-human diplomacy and clears stale isHuman during AI turns', () => {
  const start = sharedCampaign(42, ['egypt', 'greece']);
  const p0 = start.civs[0]!.id;
  const p1 = start.civs[1]!.id;
  start.diplomacy[pairKey(p0, p1)] = { met: true, contested: 0, deals: [], status: 'peace' };

  // Unilateral friendship and war-peace forcing against another human seat are rejected.
  expect(
    applyCommand(start, { type: 'DECLARE_FRIENDSHIP', civId: p0, targetCivId: p1 }).events[0]?.type,
  ).toBe('COMMAND_REJECTED');

  // Bilateral friendship proposal from seat 0 -> seat 1 gets 2 full turns (turns 1 and 2) and can be accepted.
  const turnP1 = finishSharedTurn(start, 0, [
    { type: 'PROPOSE_DIPLOMACY', civId: p0, recipientCivId: p1, kind: 'friendship' },
  ]);
  const offer = turnP1.pendingOffers?.find((o) => o.fromCivId === p0 && o.toCivId === p1);
  expect(offer?.kind).toBe('friendship');
  expect(offer?.expiresTurn).toBe(start.turn + 1);

  // During the AI phase after seat 1 ends its turn, no civ should retain a stale isHuman = true.
  const aiHumanFlags: boolean[] = [];
  const nextTurn = finishSharedTurn(
    turnP1,
    1,
    [{ type: 'RESPOND_DIPLOMACY_OFFER', civId: p1, offerId: offer!.id, accept: true }],
    (_before, result) => {
      if (result.nextState.activeCivIndex >= (result.nextState.sharedSeats ?? 0)) {
        aiHumanFlags.push(result.nextState.civs.some((c) => c.isHuman));
      }
    },
  );
  expect(relation(nextTurn, p0, p1).friendshipUntil).toBeGreaterThan(nextTurn.turn);
  expect(aiHumanFlags.length).toBeGreaterThan(0);
  expect(aiHumanFlags.every((flag) => flag === false)).toBe(true);
  expect(nextTurn.civs[0]!.isHuman).toBe(true);
  expect(nextTurn.civs[1]!.isHuman).toBe(false);
});

it('gives all shared human seats human starting gold on non-Prince difficulties', () => {
  const deity = createInitialGameState(
    99,
    36,
    36,
    6,
    'egypt',
    'Deity',
    { worldType: 'Frontier', startingForces: 'Established' },
    ['greece'],
  );
  expect(deity.civs[1]!.gold).toBe(deity.civs[0]!.gold);
  expect(deity.civs[2]!.gold).toBeGreaterThan(deity.civs[0]!.gold);
});
