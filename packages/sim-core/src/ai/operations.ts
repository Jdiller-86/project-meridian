import { TERRAIN_BY_ID, UNITS_BY_ID, type VictoryPath } from '@meridian/content';
import { chebyshevDistance, getNeighbors8 } from '../grid/iso.js';
import type { AiOperation, City, Civilization, GameState, GridCoord, Unit } from '../state/types.js';
import { atWar, civPower, hasActiveTruce, relation } from '../systems/diplomacy.js';
import { knownPower, warDesire } from './warPlanning.js';
import { findPath } from '../systems/pathfinding.js';
import { CULTURAL_TARGET, isEliminated, originalCapitalIds } from '../systems/victory.js';
import { hasBit, knowsCity } from '../systems/visibility.js';

const dist = (s: GameState, a: GridCoord, b: GridCoord) => chebyshevDistance(a, b, s.map.width);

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
    const fighting = pair.status === 'war';
    if (recovery?.recoverable && city.id !== recovery.host.id) continue;
    const recovering = recovery?.recoverable === true;
    const visible = hasBit(civ.visibleBitset, city.pos.y * state.map.width + city.pos.x);
    if (!fighting) {
      if (state.turn < 14 || pair.status !== 'peace' || (pair.friendshipUntil ?? 0) > state.turn || hasActiveTruce(pair, state.turn))
        continue;
      const isVictoryThreat =
        owner.arrivalTurn !== undefined ||
        owner.spaceshipModules.length >= 3 ||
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
