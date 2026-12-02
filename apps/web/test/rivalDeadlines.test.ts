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

  it('keeps a funded bank’s deadline stable across the builder’s turn and removes a cancelled order', () => {
    const state = campaign();
    const viewer = state.civs[0]!, rival = state.civs[1]!;
    const bank = state.cities['city_' + rival.templateId + '_1']!;
    state.turn = 70;
    rival.gold = ECONOMIC_TARGET;
    bank.productionQueue = [{kind:'wonder', id:'world_bank'}];
    bank.bankTurns = 2;
    const report = () => rivalDeadlines(state, viewer);
    const due = state.turn + BUILDINGS_BY_ID.world_bank!.cost - bank.bankTurns - 1;
    expect(report()[0]?.turn).toBe(due);
    state.activeCivIndex = 2;
    bank.bankTurns++;
    expect(report()[0]?.turn).toBe(due);
    rival.gold--;
    expect(report()[0]).toMatchObject({path:'economic', turn:undefined, title:expect.stringContaining('funding interrupted')});
    bank.productionQueue = [];
    expect(report()).toEqual([]);
  });
});
