import { expect, it } from 'vitest';
import { BUILDINGS_BY_ID } from '@meridian/content';
import { advanceCaravans, applyCommand, createInitialGameState, createScenarioGame, getTileIndex, pairKey, relation, seatPerspective, setBit } from '@meridian/sim-core';
import { cityPlans, productionForecast } from '../src/ui/cityPlanning.js';
import { supplyChanges } from '../src/ui/productionSupply.js';

it('records the viewing seat’s interrupted order and names an occupier only while visible', () => {
  const state = createInitialGameState(2026,36,36,4,'rome','Prince',{worldType:'Frontier',startingForces:'Established'});
  const [player,rival] = state.civs;
  const home = Object.values(state.cities).find(c=>c.ownerCivId===player!.id)!;
  player!.unlockedTechs.push('iron_working');
  home.productionQueue = [{kind:'unit',id:'swordsman'}];
  player!.resources = {iron:1};
  const before = structuredClone(state);
  const army = Object.values(state.units).find(u=>u.ownerCivId===rival!.id && u.typeId==='warrior')!;
  const tileIndex = getTileIndex(home.pos.x,home.pos.y,state.map.width);
  army.pos = {...home.pos};
  Object.assign(state.map.tiles[tileIndex]!,{resource:'iron',connectedResource:false});
  state.diplomacy[pairKey(player!.id,rival!.id)] = {...relation(state,player!.id,rival!.id),status:'war',met:true};
  player!.resources.iron = 0;
  player!.visibleBitset.fill(0);
  setBit(player!.exploredBitset,tileIndex);
  const obscured = supplyChanges(before,state,player!);
  expect(obscured).toEqual([{cityId:home.id,title:home.name+' paused Legion / Swordsman',body:'Needs Iron. Review the order in the city workshop.'}]);
  expect(supplyChanges(before,state,rival!)).toEqual([]);
  const imported = structuredClone(state);
  imported.diplomacy[pairKey(player!.id,rival!.id)]!.deals.push({buyer:player!.id,seller:rival!.id,resource:'iron',expires:state.turn+1});
  expect(supplyChanges(imported,state,player!)[0]!.body).toContain('Your Iron import from ');
  setBit(player!.visibleBitset,tileIndex);
  const visible = supplyChanges(before,state,player!);
  expect(visible[0]!.body).toContain('An enemy warrior occupies your Iron deposit at ('+home.pos.x+', '+home.pos.y+').');
  expect(supplyChanges(state,before,before.civs[0]!)[0]!.title).toBe(home.name+' resumed Legion / Swordsman');
  expect(supplyChanges(state,state,player!)).toEqual([]);
});

it('orders interrupted and idle cities before payoffs and follows the current owner', () => {
  const state = createScenarioGame('railway');
  const [player, rival] = state.civs;
  const capital = state.cities.city_america_1!, second = state.cities.city_america_scenario!;
  capital.population = 1;
  capital.productionQueue = [{kind:'unit',id:'settler'}];
  second.productionQueue = [];
  let plans = cityPlans(state);
  expect(plans.map(p => p.city.id)).toEqual([capital.id,second.id]);
  expect(plans[0]!.project).toMatchObject({detail:'Paused. Needs population 2.',turns:null});
  expect(plans[1]!.project.detail).toBe('Idle queue');
  const opponentView = seatPerspective(state,1);
  expect(cityPlans(opponentView).every(row => row.city.ownerCivId === rival!.id)).toBe(true);
  second.ownerCivId = rival!.id;
  expect(cityPlans(state).map(row => row.city.id)).toEqual([capital.id]);
  expect(productionForecast(state,capital,player!,4).turns).toBeNull();
});

it('reports the simulated caravan payoff and fixed World Bank clock', () => {
  const state = createScenarioGame('railway');
  const home = state.cities.city_america_1!, dest = state.cities.city_america_scenario!;
  const sent = applyCommand(state,{type:'SEND_CARAVAN',cityId:home.id,destinationId:dest.id});
  expect(sent.events.some(e => e.type === 'COMMAND_REJECTED')).toBe(false);
  const report = cityPlans(sent.nextState).find(row => row.city.id === home.id)!;
  const trade = report.items.find(item => item.page === 'trade' && item.label.includes(dest.name))!;
  const origin = sent.nextState.cities[home.id]!;
  expect(trade.turns).toBeGreaterThan(1);
  for (let turn = 1; turn <= trade.turns!; turn++) {
    const events = advanceCaravans(sent.nextState,origin);
    expect(events.some(e => e.type === 'CARAVAN_ROUTE' && e.status === 'returned')).toBe(turn === trade.turns);
  }
  const civ = state.civs[0]!;
  civ.gold = 20000;
  civ.unlockedTechs.push('economics');
  home.productionQueue = [{kind:'wonder',id:'world_bank'}];
  home.bankTurns = BUILDINGS_BY_ID.world_bank!.cost - 3;
  expect(productionForecast(state,home,civ,99).turns).toBe(3);
  civ.gold = 0;
  expect(productionForecast(state,home,civ,99)).toMatchObject({needsOrder:false,turns:null,detail:expect.stringContaining('resume the final 3 turns')});
});
