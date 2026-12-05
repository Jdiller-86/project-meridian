import { describe, expect, it } from 'vitest';
import { CIVS_BY_ID, VICTORY_STAGES } from '@meridian/content';
import { createInitialGameState, pairKey } from '@meridian/sim-core';
import { rivalRace, rivalRaceText } from '../src/ui/rivalRace.js';

describe('rival race', () => {
  const setup = () => {
    const state = createInitialGameState(19, 36, 28, 3, 'rome', 'Prince', {worldType:'Frontier', startingForces:'Established'});
    const [viewer, first, second] = state.civs as [typeof state.civs[0], typeof state.civs[0], typeof state.civs[0]];
    for (const rival of [first, second]) delete state.diplomacy[pairKey(viewer.id, rival.id)];
    const stages = VICTORY_STAGES.cultural.map(s => s.id);
    return { state, viewer, first, second, stages };
  };

  it('names only met rivals and the one furthest along the path', () => {
    const { state, viewer, first, second, stages } = setup();
    first.victoryStages = stages.slice(0, 1);
    second.victoryStages = stages.slice(0, 3);
    expect(rivalRace(state, viewer, 'cultural')).toBeUndefined();
    state.diplomacy[pairKey(viewer.id, first.id)] = {met:true, status:'peace', contested:0, deals:[]};
    expect(rivalRace(state, viewer, 'cultural')).toMatchObject({name: CIVS_BY_ID[first.templateId]!.name, earned: 1});
    state.diplomacy[pairKey(viewer.id, second.id)] = {met:true, status:'peace', contested:0, deals:[]};
    viewer.victoryStages = stages.slice(0, 2);
    const race = rivalRace(state, viewer, 'cultural')!;
    expect(race).toMatchObject({name: CIVS_BY_ID[second.templateId]!.name, earned: 3, total: stages.length, yours: 2});
    expect(rivalRaceText(race)).toContain('ahead of you');
    // Stages on another path do not count toward this one.
    expect(rivalRace(state, viewer, 'tech')).toBeUndefined();
    expect(rivalRaceText(undefined)).toContain('No rival');
  });
});
