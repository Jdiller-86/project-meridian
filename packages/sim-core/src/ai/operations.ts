import { BALANCE, BUILDINGS_BY_ID, RESOURCES_BY_ID, TERRAIN_BY_ID, UNITS_BY_ID, type VictoryPath } from '@meridian/content';
import { chebyshevDistance, getNeighbors8 } from '../grid/iso.js';
import type { AiOperation, City, Civilization, GameState, GridCoord, Tile, Unit } from '../state/types.js';
import { atWar, civPower, hasActiveTruce, relation } from '../systems/diplomacy.js';
import { knownPower, warDesire } from './warPlanning.js';
import { computeEffectiveStrength, siteDefense } from '../systems/combat.js';
import { findPath, routeTurns } from '../systems/pathfinding.js';
import { CULTURAL_TARGET, isEliminated, originalCapitalIds } from '../systems/victory.js';
import { economicClock } from '../systems/standing.js';
import { hasBit, knowsCity } from '../systems/visibility.js';

const dist = (s: GameState, a: GridCoord, b: GridCoord) => chebyshevDistance(a, b, s.map.width);

export function visibleStrategicDeposit(state: GameState, observer: Civilization, tile: Tile) {
  if (!tile.resource || !hasBit(observer.visibleBitset, tile.y * state.map.width + tile.x)) return false;
  const resource = RESOURCES_BY_ID[tile.resource];
  return resource?.category === 'strategic' && (!resource.revealTech || observer.unlockedTechs.includes(resource.revealTech));
}

/** A lone field detachment can cut a known supply without assembling a siege.
 * Assign at most one regiment, and reassess the position from sight every turn. */
export function selectResourceBlockade(state: GameState, civ: Civilization, troops: Unit[], threat: Int16Array, campaignRival?: string) {
  if (!troops.length) return;
  const enemies = new Set(state.civs.filter(other => {
    const pair = relation(state, civ.id, other.id);
    return (!campaignRival || campaignRival === other.id) && other.templateId !== 'barbarians' && pair.met && pair.status === 'war';
  }).map(other => other.id));
  if (!enemies.size) return;
  const deposits = state.map.tiles.filter(tile => tile.ownerCivId && enemies.has(tile.ownerCivId) &&
    visibleStrategicDeposit(state, civ, tile));
  let best: { unitId: string; target: GridCoord; path: GridCoord[]; cost: number } | undefined;
  for (const tile of deposits) {
    // A visible second supply makes this blockade ineffective. Never consult the rival's private inventory.
    if (deposits.some(other => other !== tile && other.connectedResource &&
        other.ownerCivId === tile.ownerCivId && other.resource === tile.resource)) continue;
    if (TERRAIN_BY_ID[tile.terrain]?.domain !== 'land' || Object.values(state.cities).some(c => dist(state, c.pos, tile) === 0)) continue;
    const holder = troops.find(u => u.pos.x === tile.x && u.pos.y === tile.y);
    // Our own occupation disconnects the resource until we leave it.
    if (!tile.connectedResource && !holder) continue;
    if (!holder && Object.values(state.units).some(u => !u.transportId && u.pos.x === tile.x && u.pos.y === tile.y)) continue;
    for (const unit of holder ? [holder] : troops) {
      const def = UNITS_BY_ID[unit.typeId]!;
      if (unit.hp * 2 <= unit.maxHp || threat[tile.y * state.map.width + tile.x]! > def.defense * (unit.isArmy ? 2.5 : 1)) continue;
      if (holder) return { unitId: holder.id, target: tile, path: [], cost: 0 };
      if (dist(state, unit.pos, tile) > def.move * 2) continue;
      const route = findPath(state, unit.id, tile, civ);
      if (!route?.path.length || route.totalCost > def.move * 2 || (best && route.totalCost >= best.cost)) continue;
      if (!route.path.every(p => hasBit(civ.visibleBitset, p.y * state.map.width + p.x))) continue;
      best = { unitId: unit.id, target: tile, path: route.path, cost: route.totalCost };
    }
  }
  return best;
}

/** Holding the foreign UN is the unfinished part of this victory. Its owner is
 * public in a met court's standings; its location still has to be scouted. */
export function culturalObjective(state: GameState, civ: Civilization) {
  const cities = Object.values(state.cities);
  const host = cities.find(c => c.ownerCivId !== civ.id && c.wonders?.includes('united_nations'));
  if (!host) return;
  const pair = relation(state, civ.id, host.ownerCivId);
  if (!pair.met && !civ.unlockedTechs.includes('democracy')) return;
  const blocked = { host, recoverable: false };
  if (!pair.met || !knowsCity(civ, host, state.map.width) ||
      (!hasBit(civ.visibleBitset, host.pos.y * state.map.width + host.pos.x) && civ.aiOperation?.targetCityId !== host.id) ||
      pair.status === 'alliance' || hasActiveTruce(pair, state.turn) || (pair.friendshipUntil ?? 0) > state.turn ||
      civ.culturalMilestones < CULTURAL_TARGET * 2 / 3) return blocked;
  const army = Object.values(state.units).filter(u => u.ownerCivId === civ.id && !u.transportId && !u.resting &&
    UNITS_BY_ID[u.typeId]?.domain === 'land' && UNITS_BY_ID[u.typeId]!.attack > 0);
  const home = cities.filter(c => c.ownerCivId === civ.id);
  const guards = home.filter(c => army.some(u => u.pos.x === c.pos.x && u.pos.y === c.pos.y)).length;
  if (army.length - guards < 3) return blocked;
  const ground = army.filter(u => !UNITS_BY_ID[u.typeId]!.rangedShot).sort((a, b) =>
    dist(state, a.pos, host.pos) - dist(state, b.pos, host.pos));
  const nearest = ground[0];
  if (!nearest) return blocked;
  const route = findPath(state, nearest.id, host.pos, civ);
  // The operation already gives a mustering force 25 turns to reach its objective.
  const nearby = route && route.totalCost <= 25 * UNITS_BY_ID[nearest.typeId]!.move;
  const coast = (c: City) => getNeighbors8(c.pos, state.map.width, state.map.height).some(n =>
    hasBit(civ.exploredBitset, n.y * state.map.width + n.x) &&
    TERRAIN_BY_ID[state.map.tiles[n.y * state.map.width + n.x]!.terrain]?.domain === 'naval');
  const transport = !nearby && coast(host) && home.some(coast) && Object.values(state.units).some(u =>
    u.ownerCivId === civ.id && (UNITS_BY_ID[u.typeId]?.cargoCapacity ?? 0) > 0);
  return { host, recoverable: !!(nearby || transport) };
}

/** A launched ship has a public arrival date. A bank's actual construction can be inspected in sight. */
function interventionWindow(state: GameState, observer: Civilization, city: City, owner: Civilization) {
  if (state.conquestOnly) return;
  if (owner.arrivalTurn !== undefined && city.id === 'city_' + owner.templateId + '_1') {
    return owner.arrivalTurn - state.turn + Number(state.civs.findIndex(c => c.id === observer.id) < state.civs.findIndex(c => c.id === owner.id));
  }
  const clock = economicClock(state, owner.id);
  if (clock && clock.remaining <= 1 && city.isCapital && city.wonders?.includes('world_bank')) {
    return clock.nextReadyTurn !== undefined ? Math.max(1, clock.nextReadyTurn - state.turn) : BALANCE.branch.openTurns;
  }
}

/** Compare the troops that can actually arrive with the defenders currently in sight. */
export function canIntervene(state: GameState, civ: Civilization, city: City, owner: Civilization, troops: Unit[]) {
  const window = interventionWindow(state,civ,city,owner);
  if (window === undefined) return true;
  if (window <= 0 || !knowsCity(civ,city,state.map.width)) return false;
  const tile = state.map.tiles[city.pos.y * state.map.width + city.pos.x]!;
  const visible = hasBit(civ.visibleBitset,tile.y * state.map.width + tile.x);
  let resistance = 0, defenders = 1;
  if (visible) {
    const militia = siteDefense(state,tile);
    if (militia) resistance += militia.base.strength * militia.hp / militia.base.hp;
    for (const guard of Object.values(state.units)) {
      if (guard.ownerCivId !== owner.id || guard.transportId || dist(state,guard.pos,city.pos)) continue;
      defenders++;
      resistance += computeEffectiveStrength(state,guard,false,tile).strength * guard.hp / guard.maxHp;
    }
  }
  let strength = 0, assaults = 0;
  for (const unit of troops) {
    const def = UNITS_BY_ID[unit.typeId]!;
    if (unit.ownerCivId !== civ.id || unit.transportId || unit.resting || !def.attack || def.domain !== 'land') continue;
    const path = findPath(state,unit.id,city.pos,civ);
    if (!path?.path.length) continue;
    const arrival = routeTurns(state,[unit],path.path).at(-1) ?? Infinity;
    if (arrival > window) continue;
    strength += def.attack * (unit.isArmy ? BALANCE.combat.armyMultiplier : 1) * unit.hp / unit.maxHp;
    if (!def.rangedShot) assaults += (window - arrival + 1) * (def.attacksPerTurn ?? 1);
    if (assaults >= defenders && strength >= resistance) return true;
  }
  return false;
}

export function selectOperationTarget(
  state: GameState,
  civ: Civilization,
  plan: VictoryPath,
  spareAttackers: Unit[],
): AiOperation | null {
  const ownCities = Object.values(state.cities).filter((c) => c.ownerCivId === civ.id);
  if (!ownCities.length || spareAttackers.length < 3) return null;

  const capitals = new Set(originalCapitalIds(state));
  const ownPower = civPower(state, civ.id);
  const recovery = plan === 'cultural' ? culturalObjective(state, civ) : undefined;
  const sampleLand = spareAttackers.find((u) => UNITS_BY_ID[u.typeId]?.domain === 'land');
  const coastalOwn = ownCities.filter((c) =>
    getNeighbors8(c.pos, state.map.width, state.map.height).some(
      (n) => TERRAIN_BY_ID[state.map.tiles[n.y * state.map.width + n.x]!.terrain]?.domain === 'naval',
    ),
  );

  let best: { score: number; city: City; kind: 'assault' | 'naval_invasion'; stagingPos: GridCoord } | null = null;
  const desireByOwner = new Map<string, ReturnType<typeof warDesire>>();

  for (const city of Object.values(state.cities)) {
    if (city.ownerCivId === civ.id) continue;
    const owner = state.civs.find((c) => c.id === city.ownerCivId);
    if (!owner || owner.templateId === 'barbarians' || isEliminated(state, owner)) continue;
    if (!knowsCity(civ, city, state.map.width)) continue;

    const pair = relation(state, civ.id, owner.id);
    if (!pair.met) continue;
    if (!canIntervene(state,civ,city,owner,spareAttackers)) continue;
    const fighting = pair.status === 'war';
    if (recovery?.recoverable && city.id !== recovery.host.id) continue;
    const recovering = recovery?.recoverable === true;
    const visible = hasBit(civ.visibleBitset, city.pos.y * state.map.width + city.pos.x);
    if (!fighting) {
      if (state.turn < 14 || pair.status !== 'peace' || (pair.friendshipUntil ?? 0) > state.turn || hasActiveTruce(pair, state.turn))
        continue;
      const isVictoryThreat =
        (city.id === 'city_' + owner.templateId + '_1' && (owner.arrivalTurn !== undefined || owner.spaceshipModules.length >= 3)) ||
        (visible && (!!city.wonders?.includes('apollo_program') || !!city.wonders?.includes('united_nations') ||
          city.productionQueue[0]?.id === 'world_bank'));
      // Prepare a war only against a rival the war planner is close to choosing;
      // a victory threat lowers the bar, as every Civ AI dogpiles a runaway leader.
      let desire = desireByOwner.get(owner.id);
      if (!desire) desireByOwner.set(owner.id, desire = warDesire(state, civ, owner, plan));
      if (!recovering && desire.score < desire.threshold - (isVictoryThreat ? 4 : 2)) continue;
      const rivalPower = knownPower(state, civ, owner);
      if (!isVictoryThreat && ownPower < rivalPower * 0.9) continue;
    }

    const nearestOwn = [...ownCities].sort((a, b) => dist(state, a.pos, city.pos) - dist(state, b.pos, city.pos))[0]!;
    const overland = sampleLand ? !!findPath(state, sampleLand.id, city.pos, civ)?.path.length : false;
    const kind: 'assault' | 'naval_invasion' = overland ? 'assault' : 'naval_invasion';
    if (kind === 'naval_invasion' && !coastalOwn.length) continue;

    const garrisonPower = !visible ? 0 : Object.values(state.units)
      .filter((u) => !u.transportId && u.ownerCivId === owner.id && u.pos.x === city.pos.x && u.pos.y === city.pos.y)
      .reduce((sum, u) => sum + (UNITS_BY_ID[u.typeId]?.defense ?? 0) * (u.isArmy ? 2.5 : 1), 0);

    const isCap = capitals.has(city.id);
    const isThreatCity = visible && (city.wonders?.includes('apollo_program') ||
      city.wonders?.includes('united_nations') || city.productionQueue[0]?.id === 'world_bank');

    // A ship in flight dies with its capital: the one target worth everything.
    const launchPad = owner.arrivalTurn !== undefined && city.id === 'city_' + owner.templateId + '_1';
    const score =
      (launchPad ? 80 : 0) +
      (isCap ? (plan === 'domination' ? 35 : 15) : 0) +
      (isThreatCity ? 35 : 0) +
      (fighting ? 12 : 0) -
      dist(state, nearestOwn.pos, city.pos) * 1.5 -
      garrisonPower * 2 -
      (kind === 'naval_invasion' ? 8 : 0);

    if (!best || score > best.score) {
      const stagingCity =
        kind === 'naval_invasion'
          ? [...coastalOwn].sort((a, b) => dist(state, a.pos, city.pos) - dist(state, b.pos, city.pos))[0]!
          : nearestOwn;
      best = { score, city, kind, stagingPos: { ...stagingCity.pos } };
    }
  }

  if (!best) return null;
  const fighting = atWar(state, civ.id, best.city.ownerCivId);
  return {
    kind: best.kind,
    targetCivId: best.city.ownerCivId,
    targetCityId: best.city.id,
    stagingPos: best.stagingPos,
    phase: fighting ? 'attacking' : 'staging',
    startedTurn: state.turn,
  };
}

export function updateOperation(
  state: GameState,
  civ: Civilization,
  plan: VictoryPath,
  spareAttackers: Unit[],
  threatenedCitiesCount: number,
): AiOperation | null {
  const existing = civ.aiOperation;
  if (existing) {
    const city = state.cities[existing.targetCityId];
    const targetCiv = state.civs.find((c) => c.id === existing.targetCivId);
    const pair = targetCiv ? relation(state, civ.id, targetCiv.id) : undefined;
    const blockedPeace =
      !!pair &&
      pair.status !== 'war' &&
      (!pair.met || pair.status !== 'peace' || (pair.friendshipUntil ?? 0) > state.turn || hasActiveTruce(pair, state.turn));
    const recovery = plan === 'cultural' ? culturalObjective(state, civ) : undefined;
    const invalid =
      (recovery?.recoverable && existing.targetCityId !== recovery.host.id) ||
      !city ||
      city.ownerCivId !== existing.targetCivId ||
      !targetCiv ||
      isEliminated(state, targetCiv) ||
      !canIntervene(state,civ,city,targetCiv,spareAttackers) ||
      blockedPeace ||
      (existing.phase === 'staging' && (threatenedCitiesCount > 0 || spareAttackers.length < 2)) ||
      state.turn - existing.startedTurn > 25;
    if (!invalid) {
      if (existing.phase === 'staging') {
        const staged = spareAttackers.filter((u) => dist(state, u.pos, existing.stagingPos) <= 3).length;
        if (
          staged >= 3 ||
          atWar(state, civ.id, existing.targetCivId) ||
          (state.turn - existing.startedTurn >= 6 && spareAttackers.length >= 2)
        ) {
          return { ...existing, phase: 'attacking' };
        }
      }
      return existing;
    }
  }
  if (threatenedCitiesCount > 0) return null;
  return selectOperationTarget(state, civ, plan, spareAttackers);
}
