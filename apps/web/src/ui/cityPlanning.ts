import { BUILDINGS_BY_ID, CIVS_BY_ID, UNITS_BY_ID } from '@meridian/content';
import {
  ECONOMIC_TARGET, caravanDestinations, caravanReturns, caravanService, computeCityYields, foodToGrow, getAvailableBuilds,
  getProductionItemCost, growthPlots, isProductionAvailable, productionBlock, railwayQuote,
  type City, type Civilization, type GameState,
} from '@meridian/sim-core';
import { cityOutlook } from './loyaltySurvey.js';
import { missingSupply, supplyDetails } from './productionSupply.js';

type Order = City['productionQueue'][number];
export type CityPage = 'production' | 'citizens' | 'improvements' | 'loyalty' | 'trade';

export function orderName(order: Order) {
  return (order.kind === 'unit' ? UNITS_BY_ID[order.id] : BUILDINGS_BY_ID[order.id])!.name;
}

export function productionRate(civ: Civilization, id: string, output: number) {
  if (id === 'world_bank') return 1;
  return output * (id === 'settler' ? 1 + (CIVS_BY_ID[civ.templateId]?.effects.settlerProduction ?? 0) : 1);
}

export function turnsToFinish(cost: number, progress: number, rate: number) {
  if (progress + rate >= cost) return 1;
  return rate > 0 ? Math.ceil((cost - progress) / rate) : null;
}

export function inTurns(turns: number) {
  return 'In ' + turns + (turns === 1 ? ' turn' : ' turns');
}

export function productionForecast(state: GameState, city: City, civ: Civilization, output: number,
  available = getAvailableBuilds(state,city)) {
  const item = city.productionQueue[0];
  if (!item) return { label:'Choose production', detail:'Idle queue', turns:null, needsOrder:true };
  const name = orderName(item);
  if (!isProductionAvailable(available,item)) {
    const unit = item.kind === 'unit' ? UNITS_BY_ID[item.id] : undefined;
    if (unit?.upgradesTo && available.units.some(u => u.id === unit.upgradesTo))
      return {label:name, detail:'Changes to ' + UNITS_BY_ID[unit.upgradesTo]!.name + ' next turn.', turns:null, needsOrder:false};
    const blocked = productionBlock(state,city,item);
    if (blocked === 'unavailable') {
      const reason = item.id === 'world_bank' && civ.gold < ECONOMIC_TARGET
        ? 'Treasury is ' + (ECONOMIC_TARGET - civ.gold) + ' gold below the World Bank requirement.' : 'Unavailable.';
      return {label:name, detail:reason + ' This order leaves the queue next turn.', turns:null, needsOrder:true};
    }
    const missing = missingSupply(state,civ.id,item).map(id => supplyDetails(state,civ,id));
    if (missing.length) {
      const reason = ['Paused. Needs ' + missing.map(d=>d.name).join(', ') + '.', ...missing.map(d=>d.cause)].filter(Boolean).join(' ');
      return {label:name, detail:reason, turns:null, needsOrder:true, missing};
    }
    const reason = unit?.canFoundCity && city.population < 2 ? 'Needs population 2.' :
      unit?.domain === 'naval' ? 'Needs a clear launch tile.' : 'Requirements are no longer met.';
    return {label:name, detail:'Paused. ' + reason, turns:null, needsOrder:true};
  }
  const rate = productionRate(civ,item.id,output);
  const progress = item.id === 'world_bank' ? city.bankTurns ?? 0 : city.productionProgress;
  const cost = getProductionItemCost(item.kind,item.id,civ);
  const turns = turnsToFinish(cost,progress,rate);
  return {label:name, detail:turns === null ? 'Paused. This city has no production.' : '',
    turns, needsOrder:turns === null};
}

interface CityPlanItem { page:CityPage; label:string; turns?:number; urgent?:boolean }
export function cityPlans(state: GameState) {
  const player = state.civs.find(c => c.isHuman);
  if (!player) return [];
  return Object.values(state.cities).filter(city => city.ownerCivId === player.id).map(city => {
    const yields = computeCityYields(state,city);
    const project = productionForecast(state,city,player,yields.prod);
    const items:CityPlanItem[] = [];
    if (city.pendingImprovements && growthPlots(state,city).length)
      items.push({page:'improvements',label:city.pendingImprovements === 1 ? 'Choose a tile improvement' :
        'Choose ' + city.pendingImprovements + ' tile improvements',urgent:true});
    const loyalty = cityOutlook(state,city);
    if (loyalty.projected < city.loyalty)
      items.push({page:'loyalty',label:'Loyalty ' + city.loyalty + '/100 · falling ' + (city.loyalty-loyalty.projected) + ' next turn',urgent:true});
    const growth = turnsToFinish(foodToGrow(city.population),city.foodProgress,yields.netFood);
    if (growth !== null) items.push({page:'citizens',label:'Next citizen',turns:growth});
    else if (yields.netFood < 0) items.push({page:'citizens',label:'Food deficit · ' + Math.abs(yields.netFood) + ' per turn',urgent:true});
    else items.push({page:'citizens',label:'Growth stalled'});
    const routes = city.tradeRoutes ?? [];
    const readyCaravans = (city.caravans ?? 0) - routes.length;
    const assignable = readyCaravans > 0 ? Math.min(readyCaravans,caravanDestinations(state,city).length) : 0;
    if (assignable) items.push({page:'trade',label:assignable === 1 ? 'Assign a caravan' : 'Assign ' + assignable + ' caravans',urgent:true});
    for (const route of routes) {
      const destination = state.cities[route.destinationId];
      if (!destination) continue;
      const service = caravanService(state,player.id,route.path,route.step);
      const reward = caravanReturns(route.path.length-1,route.partnerId !== player.id);
      items.push({page:'trade',label:(service.train ? 'Freight' : 'Caravan') + ' to ' + destination.name + ' · ' + (reward.gold ? reward.gold + ' gold' : reward.food + ' food'),turns:service.turns});
      if (route.buildingRail) {
        const quote = railwayQuote(state,city,route);
        if (quote.remaining > 0) items.push({page:'trade',label:'Rail to ' + destination.name +
          (quote.reason ? ' paused. ' + quote.reason : ''),turns:quote.reason ? undefined : quote.remaining,urgent:!!quote.reason});
      }
    }
    items.sort((a,b) => Number(!!b.urgent) - Number(!!a.urgent) || (a.turns ?? Infinity) - (b.turns ?? Infinity));
    const blocked = project.needsOrder && city.productionQueue.length > 0;
    const priority = blocked ? 0 : project.needsOrder ? 1 : items.some(item => item.urgent) ? 2 : 3;
    const nextPayoff = Math.min(project.turns ?? Infinity,...items.map(item => item.turns ?? Infinity));
    return {city, project, items, output:yields.prod, priority, nextPayoff};
  }).sort((a,b) => a.priority-b.priority || a.nextPayoff-b.nextPayoff || a.city.name.localeCompare(b.city.name) || a.city.id.localeCompare(b.city.id));
}
