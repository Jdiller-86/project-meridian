import { describe, expect, it } from 'vitest';
import { BUILDINGS_BY_ID, CIVS_BY_ID } from '@meridian/content';
import { createInitialGameState, ECONOMIC_TARGET, pairKey } from '@meridian/sim-core';
import { rivalDeadlines } from '../src/ui/rivalDeadlines.js';

function campaign() {
  return createInitialGameState(19, 36, 28, 3, 'rome', 'Prince', {worldType:'Frontier', startingForces:'Established'});
}

describe('rival victory deadlines', () => {
  it('announces a launch to distant courts and waits for scouting before revealing its target', () => {
    const state = campaign();
    const viewer = state.civs[0]!, rival = state.civs[1]!;
    const capital = state.cities['city_' + rival.templateId + '_1']!;
    const key = pairKey(viewer.id, rival.id);
    delete state.diplomacy[key];
    viewer.visibleBitset.fill(0);
    viewer.exploredBitset.fill(0);
    rival.arrivalTurn = state.turn + 5;
    const report = () => rivalDeadlines(state, viewer);
    expect(report()[0]).toMatchObject({path:'tech', title:'A distant civilization · Ship arrives on turn 6', location:undefined});
    state.diplomacy[key] = {met:true, status:'peace', contested:0, deals:[]};
    expect(report()[0]!.title).toContain(CIVS_BY_ID[rival.templateId]!.name);
    expect(report()[0]!.location).toBeUndefined();
    viewer.visibleBitset.fill(-1);
    expect(report()[0]!.location).toMatchObject({name:capital.name, pos:capital.pos});
    capital.ownerCivId = viewer.id;
    expect(report()).toEqual([]);
  });

  it('reports a chartered World Bank branch race once the rival needs 2 or fewer branches', () => {
    const state = campaign();
    const viewer = state.civs[0]!, rival = state.civs[1]!;
    const bank = state.cities['city_' + rival.templateId + '_1']!;
    state.turn = 70;
    bank.wonders = ['world_bank'];
    const pair = (state.diplomacy[[viewer.id, rival.id].sort().join('/')] ??= { status: 'peace', met: true, contested: 0, deals: [] });
    pair.branches = { [rival.id]: { status: 'opening', readyTurn: 75 } };
    const report = () => rivalDeadlines(state, viewer);
    expect(report()[0]).toMatchObject({ path: 'economic', title: expect.stringContaining('needs') });
    bank.wonders = [];
    expect(report()).toEqual([]);
  });
});
