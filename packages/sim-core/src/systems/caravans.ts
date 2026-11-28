import { BUILDINGS_BY_ID, CARAVANS, TERRAIN_BY_ID } from '@meridian/content';
import type { SimEvent } from '../commands/types.js';
import { getNeighbors8, getTileIndex, wrapX } from '../grid/iso.js';
import type { CaravanRoute, City, GameState } from '../state/types.js';
import { ROAD_DIRECTIONS } from './borders.js';
import { atWar, relation } from './diplomacy.js';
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
  return {food: foreign ? 0 : distance * CARAVANS.domesticFoodPerTile,
    gold: foreign ? distance * CARAVANS.foreignGoldPerTile : 0,
    hostGold: foreign ? distance * CARAVANS.hostGoldPerTile : 0};
}

export function caravanDestinations(state: GameState, home: City) {
  const civ = state.civs.find(c => c.id === home.ownerCivId)!;
  const {tiles, width, height} = state.map;
  const start = getTileIndex(home.pos.x, home.pos.y, width);
  const targets = new Map(Object.values(state.cities).filter(c => c.id !== home.id && knowsCity(civ,c,width) &&
    !home.tradeRoutes?.some(r => r.destinationId === c.id) &&
    (c.ownerCivId === civ.id || (relation(state,civ.id,c.ownerCivId).met && !atWar(state,civ.id,c.ownerCivId))))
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
        !atWar(state,city.ownerCivId,route.partnerId) && !route.path.some(i => {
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
    const from = tiles[caravanTile(route)]!, to = tiles[caravanTile(route,route.step + 1)]!;
    if (to.hasBarbarianCamp || Object.values(state.units).some(u => u.pos.x === to.x && u.pos.y === to.y && atWar(state,home.ownerCivId,u.ownerCivId))) {
      events.push({type:'CARAVAN_ROUTE',cityId:home.id,destinationId:route.destinationId,status:'interrupted'});
      return [];
    }
    const dir = ROAD_DIRECTIONS.findIndex(([x,y]) => wrapX(from.x+x,width) === to.x && from.y+y === to.y);
    // Older saves can represent intersections as adjoining cardinal road tiles.
    for (const tile of [from,to]) if (tile.hasRoad && tile.roadLinks === undefined) {
      tile.roadLinks = ROAD_DIRECTIONS.reduce((bits,[dx,dy],i) => {
        const neighbor = tiles[getTileIndex(tile.x+dx,tile.y+dy,width)];
        return neighbor?.hasRoad && (neighbor.roadLinks === undefined ? i % 2 === 0 : neighbor.roadLinks & (1 << ((i+4)%8)))
          ? bits | (1 << i) : bits;
      },0);
    }
    from.hasRoad = to.hasRoad = true;
    from.roadLinks = (from.roadLinks ?? 0) | (1 << dir);
    to.roadLinks = (to.roadLinks ?? 0) | (1 << ((dir+4)%8));
    const step = (route.step + 1) % (2 * distance);
    if (!step) {
      const reward = caravanReturns(distance,home.ownerCivId !== route.partnerId);
      home.foodProgress += reward.food;
      state.civs.find(c => c.id === home.ownerCivId)!.gold += reward.gold;
      state.civs.find(c => c.id === route.partnerId)!.gold += reward.hostGold;
      events.push({type:'CARAVAN_ROUTE',cityId:home.id,destinationId:route.destinationId,status:'returned',...reward});
    }
    return [{...route,step}];
  });
  return events;
}
