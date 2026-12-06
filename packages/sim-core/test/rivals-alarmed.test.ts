import { describe, expect, it } from 'vitest';
import { alarmTriggers, applyCommand, CULTURAL_TARGET, pairKey } from '../src/index.js';
import { established } from './established.js';

describe('rivals alarmed', () => {
  const setup = () => {
    const state = established(2026, 44, 28, 3, 'rome', 'Prince');
    const [rome, egypt, greece] = state.civs as [typeof state.civs[0], typeof state.civs[0], typeof state.civs[0]];
    state.activeCivIndex = 0;
    // Egypt's envoy in Rome can read Rome's milestones.
    state.diplomacy[pairKey(rome.id, egypt.id)] = { status: 'peace', met: true, contested: 0, deals: [], delegations: [egypt.id] };
    state.diplomacy[pairKey(rome.id, greece.id)] = { status: 'peace', met: false, contested: 0, deals: [] };
    return { state, rome, egypt, greece };
  };
  const endTurn = (state: ReturnType<typeof setup>['state']) => {
    state.activeCivIndex = 0;
    return applyCommand(state, { type: 'END_TURN', civId: state.civs[0]!.id });
  };

  it('tells a near-winner, once, which met rivals now treat it as a threat and why', () => {
    const { state, rome, egypt } = setup();
    expect(endTurn(state).events.some((e) => e.type === 'RIVALS_ALARMED')).toBe(false);
    rome.culturalMilestones = CULTURAL_TARGET - 3;
    expect(alarmTriggers(state, rome, egypt)).toEqual([CULTURAL_TARGET - 3 + ' cultural milestones']);
    const first = endTurn(state);
    expect(first.events.filter((e) => e.type === 'RIVALS_ALARMED')).toEqual([
      { type: 'RIVALS_ALARMED', civId: rome.id, rivalIds: [egypt.id], triggers: [CULTURAL_TARGET - 3 + ' cultural milestones'] },
    ]);
    // Unmet Greece is not alarmed; the warning is not repeated while the alarm lasts.
    expect(endTurn(first.nextState).events.some((e) => e.type === 'RIVALS_ALARMED')).toBe(false);
  });

  it('announces again after the alarm lapses and returns', () => {
    const { state, rome } = setup();
    rome.culturalMilestones = CULTURAL_TARGET - 3;
    let next = endTurn(state).nextState;
    next.civs[0]!.culturalMilestones = 0;
    next = endTurn(next).nextState;
    next.civs[0]!.culturalMilestones = CULTURAL_TARGET - 3;
    expect(endTurn(next).events.some((e) => e.type === 'RIVALS_ALARMED')).toBe(true);
  });
});
