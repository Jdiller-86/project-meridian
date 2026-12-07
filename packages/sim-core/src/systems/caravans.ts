import { BUILDINGS_BY_ID, CARAVANS, TERRAIN_BY_ID } from '@meridian/content';
import type { SimEvent } from '../commands/types.js';
import { getNeighbors8, getTileIndex, wrapX } from '../grid/iso.js';
import type { CaravanRoute, City, GameState } from '../state/types.js';
import { roadConnected, ROAD_DIRECTIONS } from './borders.js';
import { atWar, availableResource, isEmbargoed, relation } from './diplomacy.js';
import { canFundAiExpense, recordInvestment } from './treasury.js';
import { hasBit, knowsCity } from './visibility.js';

export function caravanFleet(state: GameState, civId: string) {
  const cities = Object.values(state.cities).filter(c => c.ownerCivId === civId);
  const population = cities.reduce((sum,c) => sum + c.population, 0);
  const built = cities.reduce((sum,c) => sum + (c.caravans ?? 0), 0);
  const queued = cities.reduce((sum,c) => sum + c.productionQueue.filter(p => p.id === 'caravan').length, 0);
  const unlocked = state.civs.find(c => c.id === civId)!.unlockedTechs.includes(BUILDINGS_BY_ID.caravan!.unlockTech!);
  return {built, queued, capacity: unlocked && population ? 1 + Math.floor(population / CARAVANS.populationPerSlot) : 0};
}

export function caravanReturns(distance: number, foreign: boolean) {
  return {food: foreign ? 0 : 2 + distance * CARAVANS.domesticFoodPerTile,
    gold: foreign ? 6 + distance * CARAVANS.foreignGoldPerTile : 0,
    hostGold: foreign ? 2 + distance * CARAVANS.hostGoldPerTile : 0};
}

function findDestinations(state: GameState, home: City, railOnly: boolean) {
  const civ = state.civs.find(c => c.id === home.ownerCivId)!;
  const {tiles, width, height} = state.map;
  const start = getTileIndex(home.pos.x, home.pos.y, width);
  const targets = new Map(Object.values(state.cities).filter(c => c.id !== home.id && knowsCity(civ,c,width) &&
    !home.tradeRoutes?.some(r => r.destinationId === c.id) &&
    (c.ownerCivId === civ.id || (relation(state,civ.id,c.ownerCivId).met && !atWar(state,civ.id,c.ownerCivId) && !isEmbargoed(state,civ.id,c.ownerCivId))))
    .map(c => [getTileIndex(c.pos.x,c.pos.y,width), c]));
  const options: {city: City; path: number[]}[] = [];
  const parent = new Map([[start,start]]);
  let frontier = [start];
  for (let depth = 1; depth <= CARAVANS.range && frontier.length && targets.size; depth++) {
    const next: number[] = [];
    for (const index of frontier) for (const p of getNeighbors8(tiles[index]!,width,height)) {
      const n = getTileIndex(p.x,p.y,width);
      if (parent.has(n) || !hasBit(civ.exploredBitset,n)) continue;
      const t = tiles[n]!;
      if (TERRAIN_BY_ID[t.terrain]!.domain !== 'land' || t.hasBarbarianCamp ||
          (t.ownerCivId && atWar(state,civ.id,t.ownerCivId))) continue;
      if (railOnly && !railLink(state,index,n)) continue;
      parent.set(n,index);
      next.push(n);
      const city = targets.get(n);
      if (city) {
        const path = [n];
        while (path[0] !== start) path.unshift(parent.get(path[0]!)!);
        options.push({city,path});
        targets.delete(n);
      }
    }
    frontier = next;
  }
  return options;
}

export function freightPowered(state: GameState, civId: string) {
  return !!state.civs.find(c => c.id === civId)?.unlockedTechs.includes('railroads') && availableResource(state,civId,'coal') > 0;
}

export function roadDirection(state: GameState, from: number, to: number) {
  const {tiles,width} = state.map, a = tiles[from]!, b = tiles[to]!;
  return ROAD_DIRECTIONS.findIndex(([dx,dy]) => wrapX(a.x + dx,width) === b.x && a.y + dy === b.y);
}

export function railLink(state: GameState, from: number, to: number) {
  const a = state.map.tiles[from]!, b = state.map.tiles[to]!;
  if (!a.hasRailroad || !b.hasRailroad) return false;
  const d = roadDirection(state,from,to);
  return d >= 0 && roadConnected(a,b,d);
}

// A commission follows the existing road, including its junctions and peaceful border crossings.
export function railwayQuote(state: GameState, home: City, route: CaravanRoute) {
  const path = route.path;
  const remaining = path.filter(i => !state.map.tiles[i]!.hasRailroad);
  const civ = state.civs.find(c => c.id === home.ownerCivId)!;
  const paved = path.every((to,i) => !i || roadConnected(state.map.tiles[path[i-1]!]!, state.map.tiles[to]!,
    roadDirection(state,path[i-1]!,to)));
  let reason: string | undefined;
  if (!civ.unlockedTechs.includes('railroads')) reason = 'Research Railroads.';
  else if (!paved) reason = 'Let the caravan finish laying the road to its destination.';
  else if (!remaining.length) reason = 'Track complete.';
  else if (!freightPowered(state,civ.id)) reason = 'Connect or import Coal.';
  else if (civ.gold < CARAVANS.railGoldPerTile) reason = 'Needs ' + CARAVANS.railGoldPerTile + ' gold for the next tile.';
  else if (!canFundAiExpense(state, civ, CARAVANS.railGoldPerTile))
    reason = 'Holding gold for the World Bank.';
  return {paved, remaining:remaining.length, nextTile:remaining[0], gold:remaining.length * CARAVANS.railGoldPerTile, reason};
}

export function caravanService(state: GameState, owner: string, path: number[], step = 0) {
  const distance = path.length - 1;
  const powered = freightPowered(state,owner);
  const train = powered && path.every((to,i) => i === 0 || railLink(state,path[i-1]!,to));
  const speed = train ? CARAVANS.freightSpeed : 1;
  const turns = Math.ceil(Math.max(0,distance-step)/speed) + Math.ceil(Math.min(distance,2*distance-step)/speed);
  return {powered,train,speed,turns};
}

export function caravanDestinations(state: GameState, home: City) {
  const roads = findDestinations(state,home,false);
  if (!roads.length || !freightPowered(state,home.ownerCivId)) return roads;
  // A continuous railway can beat the shortest road, even if it bends around a hill.
  const rails = new Map(findDestinations(state,home,true).map(r => [r.city.id,r]));
  return roads.map(road => {
    const rail = rails.get(road.city.id);
    return rail && Math.ceil((rail.path.length-1)/CARAVANS.freightSpeed) <= road.path.length-1 ? rail : road;
  });
}

export function caravanTile(route: CaravanRoute, step = route.step) {
  const last = route.path.length - 1;
  return route.path[step <= last ? step : 2 * last - step]!;
}

export function closeHostileRoutes(state: GameState): SimEvent[] {
  const events: SimEvent[] = [];
  for (const city of Object.values(state.cities)) {
    if (!city.tradeRoutes?.length) continue;
    city.tradeRoutes = city.tradeRoutes.filter(route => {
      if (city.ownerCivId === route.originOwner && state.cities[route.destinationId]?.ownerCivId === route.partnerId &&
        !atWar(state,city.ownerCivId,route.partnerId) && !isEmbargoed(state,city.ownerCivId,route.partnerId) && !route.path.some(i => {
          const owner = state.map.tiles[i]!.ownerCivId;
          return owner && atWar(state,city.ownerCivId,owner);
        })) return true;
      events.push({type:'CARAVAN_ROUTE',cityId:city.id,destinationId:route.destinationId,status:'interrupted'});
      return false;
    });
  }
  return events;
}

export function advanceCaravans(state: GameState, home: City): SimEvent[] {
  const events: SimEvent[] = [];
  if (!home.tradeRoutes?.length) return events;
  const {tiles,width} = state.map;
  home.tradeRoutes = home.tradeRoutes.flatMap(route => {
    const distance = route.path.length - 1;
    const {train,speed} = caravanService(state,home.ownerCivId,route.path,route.step);
    const stop = route.step < distance ? distance : 2 * distance;
    const end = Math.min(route.step + speed,stop);
    for (let leg = route.step; leg < end; leg++) {
      const fromIndex = caravanTile(route,leg), toIndex = caravanTile(route,leg+1);
      const from = tiles[fromIndex]!, to = tiles[toIndex]!;
      if (to.hasBarbarianCamp || (to.ownerCivId && atWar(state,home.ownerCivId,to.ownerCivId)) ||
          Object.values(state.units).some(u => u.pos.x === to.x && u.pos.y === to.y && atWar(state,home.ownerCivId,u.ownerCivId))) {
        events.push({type:'CARAVAN_ROUTE',cityId:home.id,destinationId:route.destinationId,status:'interrupted'});
        return [];
      }
      if (train) continue;
      const dir = roadDirection(state,fromIndex,toIndex);
      // Older saves can represent intersections as adjoining cardinal road tiles.
      for (const tile of [from,to]) if (tile.hasRoad && tile.roadLinks === undefined) {
        tile.roadLinks = ROAD_DIRECTIONS.reduce((bits,[dx,dy],i) => {
          const neighbor = tiles[getTileIndex(tile.x+dx,tile.y+dy,width)];
          return neighbor && roadConnected(tile,neighbor,i) ? bits | (1 << i) : bits;
        },0);
      }
      from.hasRoad = to.hasRoad = true;
      from.roadLinks = (from.roadLinks ?? 0) | (1 << dir);
      to.roadLinks = (to.roadLinks ?? 0) | (1 << ((dir+4)%8));
    }
    let buildingRail = route.buildingRail;
    if (buildingRail) {
      const quote = railwayQuote(state,home,route);
      if (!quote.reason && quote.nextTile !== undefined) {
        const builder = state.civs.find(c => c.id === home.ownerCivId)!;
        builder.gold -= CARAVANS.railGoldPerTile;
        recordInvestment(builder, CARAVANS.railGoldPerTile);
        tiles[quote.nextTile]!.hasRailroad = true;
      }
      if (!quote.remaining || (!quote.reason && quote.remaining === 1)) buildingRail = false;
      if (!quote.reason || !buildingRail) events.push({type:'RAILWAY_WORK',cityId:home.id,destinationId:route.destinationId,
        status:buildingRail ? 'building' : 'complete'});
    }
    const step = end % (2 * distance);
    if (train) events.push({type:'FREIGHT_MOVED',cityId:home.id,destinationId:route.destinationId,
      tiles:Array.from({length:end-route.step+1},(_,i) => caravanTile(route,route.step+i))});
    if (!step) {
      const reward = caravanReturns(distance,home.ownerCivId !== route.partnerId);
      home.foodProgress += reward.food;
      state.civs.find(c => c.id === home.ownerCivId)!.gold += reward.gold;
      state.civs.find(c => c.id === route.partnerId)!.gold += reward.hostGold;
      events.push({type:'CARAVAN_ROUTE',cityId:home.id,destinationId:route.destinationId,status:'returned',...(train && {freight:true}),...reward});
    }
    return [{...route,buildingRail,step}];
  });
  return events;
}
