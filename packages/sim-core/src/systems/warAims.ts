import { RESOURCES_BY_ID, UNITS_BY_ID } from '@meridian/content';
import { chebyshevDistance, getTileIndex } from '../grid/iso.js';
import type { City, Civilization, DiplomaticMotive, GameState, ResourceId, WarAim } from '../state/types.js';
import { blocksDeposit, connectedDeposits, depositCopies, rebuildBorders } from './borders.js';
import { closeHostileRoutes } from './caravans.js';
import { findShipLaunch } from './pathfinding.js';
import { previewCombat, siteDefense } from './combat.js';
import { assessPeace, availableResource, peaceBlock, relation, resolveDiplomacy, sharesCityLocations } from './diplomacy.js';
import { isCoastEmbarked } from './units.js';
import { isPlayerSeat } from './treasury.js';
import { isEliminated, originalCapitalIds } from './victory.js';
import { hasBit, recomputeVisibility } from './visibility.js';

export const PEACE_TRUCE_TURNS = 10;

export function sameWarAim(a?: WarAim, b?: WarAim): boolean {
  return a?.kind === 'city' ? b?.kind === 'city' && a.cityId === b.cityId :
    a?.kind === 'resource' && b?.kind === 'resource' && a.resource === b.resource;
}

export function warAimOptions(state: GameState, civId: string, targetId: string): WarAim[] {
  const observer = state.civs.find(c => c.id === civId);
  const target = state.civs.find(c => c.id === targetId);
  const pair = relation(state,civId,targetId);
  if (!observer || !target || !pair.met || isEliminated(state,target)) return [];
  const resources = new Set<ResourceId>();
  for (const tile of state.map.tiles) {
    if (!tile.resource || tile.ownerCivId !== targetId || !hasBit(observer.visibleBitset, getTileIndex(tile.x,tile.y,state.map.width))) continue;
    const def = RESOURCES_BY_ID[tile.resource];
    if (def?.category === 'strategic' && (!def.revealTech || observer.unlockedTechs.includes(def.revealTech))) resources.add(tile.resource);
  }
  const aims: WarAim[] = [...resources].sort().map(resource => ({kind:'resource',resource}));
  const capitals = new Set(originalCapitalIds(state));
  const cities = Object.values(state.cities).filter(c => c.ownerCivId === targetId);
  if (cities.length > 1) for (const city of cities) {
    // Remembering a city's site does not reveal who has taken it behind the fog.
    if (!city.isCapital && !capitals.has(city.id) && (sharesCityLocations(pair,state.turn) ||
        hasBit(observer.visibleBitset,getTileIndex(city.pos.x,city.pos.y,state.map.width)))) aims.push({kind:'city',cityId:city.id});
  }
  const rank = (aim: WarAim) => aimPriority(state,observer,aim);
  return aims.sort((a,b) => rank(b) - rank(a));
}

function aimPriority(state: GameState, court: Civilization, aim: WarAim) {
  if (aim.kind === 'city') return court.aiOperation?.targetCityId === aim.cityId ? 4 :
    aim.cityId.startsWith('city_' + court.templateId + '_') ? 3 : 0;
  const needed = availableResource(state,court.id,aim.resource) <= 0 && Object.values(UNITS_BY_ID)
    .some(u => court.unlockedTechs.includes(u.unlockTech ?? '') && u.requiredResources.includes(aim.resource));
  return needed ? 2 : 0;
}

/** The AI states a limited aim only for an operation, a lost town, or missing military supply. */
export function strategicWarAim(state: GameState, observerId: string, targetId: string, motive?: DiplomaticMotive) {
  // Yielding an unrelated city or shipment cannot avert a rival's victory. Launch capitals cannot be ceded.
  if (motive === 'intercept-launch' || motive === 'victory-threat') return;
  const aim = warAimOptions(state,observerId,targetId)[0];
  const court = state.civs.find(c => c.id === observerId)!;
  if (motive === 'united-nations') return aim?.kind === 'city' && aim.cityId === court.aiOperation?.targetCityId ? aim : undefined;
  return aim && aimPriority(state,court,aim) > 0 ? aim : undefined;
}

export function occupiesAimedSupply(state: GameState, claimant: string, defender: string, resource: ResourceId) {
  return Object.values(state.units).some(u => {
    if (u.ownerCivId !== claimant || !blocksDeposit(state,defender,u)) return false;
    const tile = state.map.tiles[getTileIndex(u.pos.x,u.pos.y,state.map.width)]!;
    return tile.ownerCivId === defender && tile.resource === resource;
  });
}

function credibleSiege(state: GameState, aggressor: string, city: City) {
  const units = Object.values(state.units);
  const defenders = units.filter(u => u.ownerCivId === city.ownerCivId && !u.transportId &&
    u.pos.x === city.pos.x && u.pos.y === city.pos.y && UNITS_BY_ID[u.typeId]!.attack > 0);
  const attackers = units.filter(u => {
    const def = UNITS_BY_ID[u.typeId]!;
    return u.ownerCivId === aggressor && !u.transportId && def.domain === 'land' && def.attack > 0 && !def.rangedShot &&
      !isCoastEmbarked(state,u) && chebyshevDistance(u.pos,city.pos,state.map.width) === 1;
  });
  // Defeating the last garrison exposes the militia. A credible assault needs
  // enough attacks to take the site before the defender can reinforce it.
  const tile = state.map.tiles[getTileIndex(city.pos.x,city.pos.y,state.map.width)]!;
  const militia = (siteDefense(state,tile)?.hp ?? 0) > 0 ? 1 : 0;
  const assaults = attackers.filter(u => (previewCombat(state,u.id,city.pos)?.winProbability ?? 0) >= 50)
    .reduce((sum,u) => sum + (UNITS_BY_ID[u.typeId]!.attacksPerTurn ?? 1),0);
  return assaults >= Math.max(1, defenders.length + militia);
}

/** Both direct peace and a pending signature use current ownership, field forces and deliverable domestic supply. */
export function aimPeaceBlock(state: GameState, proposer: string, recipient: string): string | undefined {
  const pair = relation(state,proposer,recipient);
  const aim = pair.warAim, claimant = pair.aggressor;
  if (pair.status !== 'war' || !aim || !claimant) return 'There is no stated aim in this war.';
  const defender = claimant === proposer ? recipient : proposer;
  const defenderCourt = state.civs.find(c => c.id === defender)!;
  if (isEliminated(state,defenderCourt)) return 'The other court is gone.';
  if (aim.kind === 'city') {
    const city = state.cities[aim.cityId];
    if (!city || originalCapitalIds(state).includes(city.id)) return 'An original capital cannot be ceded.';
    // Confirming an existing occupation offers the other court no new concession.
    if (city.ownerCivId === claimant) return peaceBlock(state,proposer,recipient);
    if (city.ownerCivId !== defender) return 'Neither signatory holds the named city.';
    if (city.isCapital || !Object.values(state.cities).some(c => c.ownerCivId === defender && c.id !== city.id))
      return 'The court cannot cede its capital or its last city.';
    if (!credibleSiege(state,claimant,city)) return 'The named city must be occupied or under a credible siege.';
  } else {
    const units = Object.values(state.units);
    const deposits = [...connectedDeposits(state,defender,Object.values(state.cities),units,claimant)].filter(t => t.resource === aim.resource);
    const pledged = Object.values(state.diplomacy).flatMap(p => p.deals)
      .filter(d => d.seller === defender && d.resource === aim.resource && d.expires > state.turn).length;
    if (deposits.reduce((total,t) => total + depositCopies(t),0) <= pledged) return 'The court cannot deliver a domestic copy after peace.';
    if (recipient === defender && !isPlayerSeat(state,defenderCourt)) {
      const occupied = deposits.some(t => units.some(u => u.ownerCivId === claimant && u.pos.x === t.x && u.pos.y === t.y && blocksDeposit(state,defender,u)));
      if (!occupied && !assessPeace(state,defender,claimant).accept) return 'The court will keep its supply while it can continue the war.';
    }
  }
}

function cedeCity(state: GameState, city: City, claimant: string) {
  const previous = city.ownerCivId;
  const refuge = Object.values(state.cities).filter(c => c.ownerCivId === previous && c.id !== city.id)
    .sort((a,b) => chebyshevDistance(city.pos,a.pos,state.map.width) - chebyshevDistance(city.pos,b.pos,state.map.width) || a.id.localeCompare(b.id))[0]!;
  for (const u of Object.values(state.units)) {
    if (u.ownerCivId !== previous || u.transportId || u.pos.x !== city.pos.x || u.pos.y !== city.pos.y) continue;
    // Fleets use coastal waters. Land and air garrisons can stack in their own remaining city.
    const def = UNITS_BY_ID[u.typeId]!;
    const pos = def.domain === 'naval'
      ? findShipLaunch(state,city.pos,def,state.civs.find(c => c.id === previous)!,true) ?? refuge.pos
      : refuge.pos;
    u.pos = {x:pos.x,y:pos.y};
    for (const id of u.cargoUnitIds) state.units[id]!.pos = {...u.pos};
    u.fortified = false;
    delete u.march;
    delete u.autoExplore;
  }
  city.ownerCivId = claimant;
  city.loyalty = 100;
  city.loyaltyLoss = 0;
  city.productionQueue = [];
  city.productionProgress = 0;
  city.lockedTiles = [];
  delete city.pendingImprovements;
  delete city.bankTurns;
  delete city.caravans;
  delete city.lastCompletedProduction;
}

/** Called after both courts sign and become peaceful. */
export function settleWarAim(state: GameState, claimant: string, defender: string, aim: WarAim) {
  if (aim.kind === 'city') {
    const city = state.cities[aim.cityId]!;
    if (city.ownerCivId !== claimant) {
      cedeCity(state,city,claimant);
      rebuildBorders(state);
      for (const c of state.civs) recomputeVisibility(state,c.id);
      return closeHostileRoutes(state);
    }
  } else {
    relation(state,claimant,defender).deals.push({seller:defender,buyer:claimant,resource:aim.resource,gold:0,expires:state.turn + PEACE_TRUCE_TURNS});
  }
  rebuildBorders(state);
  return [];
}

export function previewAimPeace(state: GameState, proposer: string, recipient: string): GameState | undefined {
  if (aimPeaceBlock(state,proposer,recipient)) return;
  const projected = structuredClone(state);
  const result = resolveDiplomacy(projected,{type:'OFFER_PEACE',civId:proposer,targetCivId:recipient,settleAim:true},false,true);
  return result.type === 'DIPLOMACY_CHANGED' ? projected : undefined;
}
