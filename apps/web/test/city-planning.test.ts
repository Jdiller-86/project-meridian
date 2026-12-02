import { expect, it } from 'vitest';
import { advanceCaravans, applyCommand, createScenarioGame, seatPerspective } from '@meridian/sim-core';
import { cityPlans, productionForecast } from '../src/ui/cityPlanning.js';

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
  home.bankTurns = 2;
  expect(productionForecast(state,home,civ,99).turns).toBe(3);
  civ.gold = 0;
  expect(productionForecast(state,home,civ,99)).toMatchObject({needsOrder:true,detail:expect.stringContaining('below the World Bank requirement')});
});
