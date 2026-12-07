import { describe, expect, it } from 'vitest';
import { VICTORY_STAGES } from '@meridian/content';
import { createInitialGameState, pairKey } from '@meridian/sim-core';
import { rivalDeadlines } from '../src/ui/rivalDeadlines.js';
import { rivalRace, rivalRaceText } from '../src/ui/rivalRace.js';
import { majorEvents } from '../src/ui/majorEvents.js';

describe('Push-and-pull UI helpers', () => {
  it('shows UN Assembly countdown, sabotage delay, and embargo delay in rivalDeadlines', () => {
    const state = createInitialGameState(301, 24, 24, 4, 'rome', 'Prince', { worldType: 'Continents', startingForces: 'Established' });
    const [rome, egypt] = state.civs;
    state.diplomacy[pairKey(rome!.id, egypt!.id)] = { status: 'peace', met: true, contested: 0, deals: [] };
    egypt!.arrivalTurn = state.turn + 10;
    egypt!.launchDelayTotal = 2;
    egypt!.unAssemblyTurn = state.turn + 6;
    egypt!.unVetoDelayTotal = 2;

    const rows = rivalDeadlines(state, rome!);
    expect(rows.some(r => r.path === 'tech' && r.title.includes('sabotaged +2t'))).toBe(true);
    expect(rows.some(r => r.path === 'cultural' && r.title.includes('UN Assembly votes') && r.title.includes('vetoed +2t'))).toBe(true);
  });

  it('includes fog-honest ETA in rivalRaceText when a public clock is active', () => {
    const state = createInitialGameState(302, 24, 24, 4, 'rome', 'Prince', { worldType: 'Continents', startingForces: 'Established' });
    const [rome, egypt] = state.civs;
    state.diplomacy[pairKey(rome!.id, egypt!.id)] = { status: 'peace', met: true, contested: 0, deals: [] };
    egypt!.victoryStages = [VICTORY_STAGES.tech[0]!.id];
    egypt!.arrivalTurn = state.turn + 7;

    const race = rivalRace(state, rome!, 'tech');
    expect(race?.turns).toBe(7);
    expect(rivalRaceText(race)).toContain('~7 turns');
  });

  it('produces turning-point notices for UN Assembly alert, UN veto, embargo, and launch sabotage', () => {
    const state = createInitialGameState(303, 24, 24, 4, 'rome', 'Prince', { worldType: 'Continents', startingForces: 'Established' });
    const [rome, egypt] = state.civs;
    state.diplomacy[pairKey(rome!.id, egypt!.id)] = { status: 'peace', met: true, contested: 0, deals: [] };

    const notices = majorEvents(state, state, [
      { type: 'GLOBAL_ALERT', civId: egypt!.id, project: 'united_nations', turn: 120 },
      { type: 'UN_VETOED', civId: rome!.id, targetCivId: egypt!.id, newTurn: 122 },
      { type: 'EMBARGO_DECLARED', civId: rome!.id, targetCivId: egypt!.id, untilTurn: 132, bankDelayed: true },
      { type: 'SPY_RESOLVED', civId: rome!.id, rivalId: egypt!.id, cityId: 'city_egypt_1', mission: 'sabotage', success: true, amount: 2, launchDelayed: 2 },
    ]);
    expect(notices.map(n => n.title)).toEqual([
      expect.stringContaining('convened the UN Assembly'),
      expect.stringContaining('vetoed'),
      expect.stringContaining('embargoed'),
      expect.stringContaining('sabotaged'),
    ]);
  });
});
