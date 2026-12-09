import { describe, expect, it } from 'vitest';
import { BALANCE } from '@meridian/content';
import { alarmTriggers, CULTURAL_TARGET, hasCourtIntel, isVictoryThreat, pairKey } from '../src/index.js';
import { established } from './established.js';

describe('alarm intel', () => {
  const setup = () => {
    const state = established(2026, 44, 28, 3, 'rome', 'Prince');
    const [rome, egypt] = state.civs as [typeof state.civs[0], typeof state.civs[0]];
    state.diplomacy[pairKey(rome.id, egypt.id)] = { status: 'peace', met: true, contested: 0, deals: [] };
    rome.economicStanding = BALANCE.standing.target * 0.95;
    rome.culturalMilestones = CULTURAL_TARGET - 3;
    return { state, rome, egypt };
  };

  it('hides the treasury and milestones from a rival without an envoy', () => {
    const { state, rome, egypt } = setup();
    expect(hasCourtIntel(state, egypt, rome)).toBe(false);
    expect(alarmTriggers(state, rome, egypt)).toEqual([]);
    expect(isVictoryThreat(state, rome, egypt)).toBe(false);
  });

  it('opens the books to a rival whose delegation is in residence or an ally', () => {
    const { state, rome, egypt } = setup();
    const pair = state.diplomacy[pairKey(rome.id, egypt.id)]!;
    pair.delegations = [rome.id];
    // Rome's own envoy in Egypt shows Rome nothing about itself to Egypt.
    expect(alarmTriggers(state, rome, egypt)).toEqual([]);
    pair.delegations = [egypt.id];
    expect(alarmTriggers(state, rome, egypt)).toHaveLength(2);
    expect(isVictoryThreat(state, rome, egypt)).toBe(true);
    pair.delegations = undefined;
    pair.status = 'alliance';
    expect(hasCourtIntel(state, egypt, rome)).toBe(true);
  });

  it('keeps ships public', () => {
    const { state, rome, egypt } = setup();
    rome.spaceshipModules = ['fuel', 'propulsion', 'habitat'];
    expect(alarmTriggers(state, rome, egypt)).toEqual(['3 spaceship modules']);
  });
});
