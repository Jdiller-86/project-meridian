import { UNITS_BY_ID } from '@meridian/content';
import { established, stagesEarned } from './established.js';
import { describe, expect, it } from 'vitest';
import { applyCommand } from '../src/commands/applyCommand.js';
import {
  calculateRushBuyCost,
  computeCityYields,
  computeEmpireIncome,
  foodToGrow,
  getProductionItemCost,
} from '../src/systems/economy.js';
import { BUILDINGS_BY_ID } from '@meridian/content';
import { computeEffectiveStrength } from '../src/systems/combat.js';
import { restoreGameState } from '../src/systems/mapgen.js';
import { getTileVisibility } from '../src/systems/visibility.js';

describe('Economy, City Founding, Fog of War, and Save/Load', () => {
  it('computes foodToGrow and Rush-Buy surcharge per 02-SYSTEMS-MATH', () => {
    expect(foodToGrow(1)).toBe(22);
    expect(foodToGrow(2)).toBe(30);
    expect(foodToGrow(4)).toBe(48);
    expect(calculateRushBuyCost(40, 0)).toBe(175); // ceil(40*3.5)=140 * 1.25 = 175
    expect(calculateRushBuyCost(40, 10)).toBe(105); // ceil(30*3.5)=105
  });

  it('buys an extra Warrior at full price while preserving every order and accumulated production', () => {
    const state = established(2026);
    const city = state.cities.city_rome_1!;
    city.productionQueue = [{kind:'building',id:'granary'},{kind:'unit',id:'warrior'}];
    city.productionProgress = 9;
    city.lastCompletedProduction = {kind:'building',id:'temple',turn:1};
    const civ = state.civs[0]!;
    const price = calculateRushBuyCost(UNITS_BY_ID.warrior!.cost,0);
    civ.gold = price;
    const order = {type:'BUY_UNIT',cityId:city.id,unitTypeId:'warrior'} as const;
    const {nextState,events} = applyCommand(state,order);
    const receipt = events.find(e => e.type === 'UNIT_PURCHASED')!;
    expect(receipt.costGold).toBe(price);
    expect(nextState.units[receipt.unitId]).toMatchObject({typeId:'warrior',pos:city.pos,ownerCivId:civ.id});
    expect(nextState.cities[city.id]).toEqual(city);
    expect(nextState.civs[0]!.gold).toBe(0);
    expect(civ.gold).toBe(price);
    expect(applyCommand(nextState,order).nextState).toBe(nextState);
    expect(restoreGameState(JSON.parse(JSON.stringify(nextState))).units[receipt.unitId]).toEqual(nextState.units[receipt.unitId]);
    for (const invalid of [{...order,unitTypeId:'tank'},{...order,unitTypeId:'granary'},{...order,cityId:'missing'},
      {...order,cityId:Object.values(state.cities).find(c => c.ownerCivId !== civ.id)!.id}]) {
      expect(applyCommand(state,invalid).events[0]?.type).toBe('COMMAND_REJECTED');
    }
  });

  it('gives Modern Roman Armies +2 attack and no discount on victory projects', () => {
    const state = established(2026);
    const civ = state.civs[0]!;
    civ.era = 4;
    expect(getProductionItemCost('wonder','apollo_program',civ)).toBe(BUILDINGS_BY_ID.apollo_program!.cost);
    const unit = Object.values(state.units).find(u => u.ownerCivId === civ.id)!;
    unit.isArmy = true;
    const tile = state.map.tiles[unit.pos.y * state.map.width + unit.pos.x]!;
    const modern = computeEffectiveStrength(state, unit, true, tile).strength;
    civ.era = 3;
    const industrial = computeEffectiveStrength(state, unit, true, tile).strength;
    expect(modern / industrial).toBeCloseTo((UNITS_BY_ID[unit.typeId]!.attack + 3) / (UNITS_BY_ID[unit.typeId]!.attack + 1));
  });

  it('applies the Modern American discount to an extra unit and preserves a timed wonder', () => {
    const state = established(2026,32,32,2,'america');
    const city = state.cities.city_america_1!;
    city.productionQueue = [{kind:'wonder',id:'world_bank'}];
    city.productionProgress = 4;
    city.bankTurns = 4;
    const civ = state.civs[0]!;
    civ.era = 4;
    civ.gold = 100;
    const result = applyCommand(state,{type:'BUY_UNIT',cityId:city.id,unitTypeId:'warrior'});
    expect(result.events[0]).toMatchObject({type:'UNIT_PURCHASED',costGold:51});
    expect(result.nextState.cities[city.id]).toEqual(city);
    expect(result.nextState.civs[0]!.gold).toBe(49);
  });

  it('buys a Settler from an idle city, consumes one population and checks eligibility again', () => {
    const state = established(2026);
    const city = state.cities.city_rome_1!;
    city.population = 2;
    state.civs[0]!.gold = 1000;
    const order = {type:'BUY_UNIT',cityId:city.id,unitTypeId:'settler'} as const;
    const result = applyCommand(state,order);
    expect(result.nextState.cities[city.id]).toMatchObject({population:1,productionQueue:[]});
    expect(result.events[0]?.type).toBe('UNIT_PURCHASED');
    expect(applyCommand(result.nextState,order).events[0]?.type).toBe('COMMAND_REJECTED');
  });

  it('drops inherited production the new owner cannot build and keeps its stockpile', () => {
    const state = established(2026);
    const city = state.cities.city_rome_1!;
    city.productionQueue = [{ kind: 'building', id: 'university' }];
    city.productionProgress = 10;
    state.civs[0]!.gold = 1000;
    const rush = applyCommand(state, { type: 'RUSH_BUY', cityId: city.id });
    expect(rush.events[0]?.type).toBe('COMMAND_REJECTED');
    expect(rush.nextState.civs[0]!.gold).toBe(1000);
    const turn = applyCommand(state, { type: 'END_TURN', civId: city.ownerCivId });
    expect(turn.events).toContainEqual({ type: 'QUEUE_ITEM_DROPPED', cityId: city.id, kind: 'building', id: 'university' });
    expect(turn.nextState.cities[city.id]!.productionProgress).toBe(10);
    expect(turn.nextState.cities[city.id]!.productionQueue).toEqual([]);
  });

  it('founds a city with Settler, claims 3x3 ring, and updates Fog of War', () => {
    const state = established(2026);
    const settler = state.units['unit_rome_settler_1']!;
    // Starting settler is adjacent to Rome; spacing rule rejects founding within 2 tiles
    const tooClose = applyCommand(state, {
      type: 'FOUND_CITY',
      settlerId: settler.id,
      name: 'Veii',
    });
    expect(tooClose.events[0]?.type).toBe('COMMAND_REJECTED');

    // Move settler 3 tiles away on passable land
    settler.pos = {
      x: (state.cities['city_rome_1']!.pos.x + 3) % state.map.width,
      y: state.cities['city_rome_1']!.pos.y,
    };
    state.map.tiles[settler.pos.y * state.map.width + settler.pos.x]!.terrain = 'grassland';
    const res = applyCommand(state, { type: 'FOUND_CITY', settlerId: settler.id, name: 'Veii' });

    expect(res.events.some((e) => e.type === 'CITY_FOUNDED')).toBe(true);
    expect(res.nextState.units[settler.id]).toBeUndefined();
    const veii = Object.values(res.nextState.cities).find((c) => c.name === 'Veii');
    expect(veii?.productionQueue).toEqual([]);

    const rome = res.nextState.civs.find((c) => c.id === 'civ_rome')!;
    expect(getTileVisibility(rome, veii!.pos.x, veii!.pos.y, res.nextState.map.width)).toBe(
      'VISIBLE',
    );
  });

  it('immediately spawns unit on RUSH_BUY and rejects locked SET_PRODUCTION', () => {
    const state = established(2026);
    state.cities.city_rome_1!.productionQueue.push({kind: 'unit', id: 'warrior'});
    state.civs[0]!.gold = 200;
    const rush = applyCommand(state, { type: 'RUSH_BUY', cityId: 'city_rome_1' });
    expect(rush.events.some((e) => e.type === 'PRODUCTION_RUSHED')).toBe(true);
    expect(rush.events.some((e) => e.type === 'PRODUCTION_COMPLETED')).toBe(true);
    expect(Object.keys(rush.nextState.units).length).toBe(Object.keys(state.units).length + 1);

    const locked = applyCommand(state, {
      type: 'SET_PRODUCTION',
      cityId: 'city_rome_1',
      kind: 'unit',
      id: 'swordsman',
    });
    expect(locked.events[0]?.type).toBe('COMMAND_REJECTED');
  });

  it('advances production, tech, and preserves JSON round-trip equality', () => {
    let state = established(2026);
    for (let i = 0; i < 3; i++) {
      const activeCiv = state.civs[state.activeCivIndex]!;
      state = applyCommand(state, { type: 'END_TURN', civId: activeCiv.id }).nextState;
    }

    const serialized = JSON.stringify(state);
    const restored = JSON.parse(serialized);
    expect(restored).toEqual(state);
  });

  it('remembers the latest completed order per city across rushes, normal production and reloads', () => {
    const state = established(2026);
    const city = state.cities.city_rome_1!;
    const civ = state.civs[0]!;
    civ.gold = 1000;
    city.productionQueue = [{kind:'unit', id:'warrior'}, {kind:'building', id:'library'}];
    const rushed = applyCommand(state, {type:'RUSH_BUY', cityId:city.id}).nextState;
    expect(rushed.cities[city.id]!.lastCompletedProduction).toEqual({kind:'unit', id:'warrior', turn:state.turn});
    expect(rushed.cities[city.id]!.productionQueue).toEqual([{kind:'building', id:'library'}]);
    rushed.cities[city.id]!.productionProgress = 100;
    const finished = applyCommand(rushed, {type:'END_TURN', civId:civ.id}).nextState;
    const saved = restoreGameState(JSON.parse(JSON.stringify(finished)));
    expect(saved.cities[city.id]!.lastCompletedProduction).toEqual({kind:'building', id:'library', turn:state.turn});
    expect(Object.values(saved.cities).filter(c => c.lastCompletedProduction)).toHaveLength(1);
  });
});

it('collects trade and researches from population and the palace independently', () => {
  const state = established(2026);
  const civ = state.civs[0]!,
    city = state.cities.city_rome_1!;
  stagesEarned(civ);
  city.population = 4;
  city.buildings = [];
  const base = computeCityYields(state, city);
  expect(base.science).toBe(6);
  city.buildings.push('market');
  const market = computeCityYields(state, city);
  expect(market.trade).toBeGreaterThan(base.trade);
  expect(market.science).toBe(6);
  city.buildings.push('library');
  expect(computeCityYields(state, city).science).toBe(12);
  city.isCapital = false;
  expect(computeCityYields(state, city).science).toBe(9);
  const income = computeEmpireIncome(state, civ);
  civ.activeTechId = 'pottery';
  const next = applyCommand(state, { type: 'END_TURN', civId: civ.id }).nextState.civs[0]!;
  expect(next.gold).toBe(Math.max(0, civ.gold + income.gold));
  expect(next.techProgress).toBe(civ.techProgress + income.science);
});

it('loads legacy allocations without changing the save or applying the retired rate', () => {
  const fresh = established(2026);
  const old = structuredClone(fresh);
  Object.assign(old.civs[0]!, { scienceRate: 0 });
  const loaded = restoreGameState(old);
  expect(loaded).toEqual(fresh);
  expect(old.civs[0]).toHaveProperty('scienceRate', 0);
});
