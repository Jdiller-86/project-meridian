import { BALANCE, CIVS_BY_ID, RESOURCES_BY_ID, UNITS_BY_ID, type VictoryPath } from '@meridian/content';
import { chebyshevDistance, getNeighbors8, getTileIndex } from '../grid/iso.js';
import type { Civilization, DiplomaticMotive, GameState } from '../state/types.js';
import {
  atWar,
  civPower,
  hasActiveTruce,
  heldFoundedCities,
  isVictoryThreat,
  relation,
  relationshipFactors,
} from '../systems/diplomacy.js';
import { hasBit, knowsCity } from '../systems/visibility.js';
import { isEliminated, victoryProgress } from '../systems/victory.js';

/**
 * A court attacked by another invader in the last few turns is not fair game for a second
 * declaration yet: the world sees the first war before others join it. Rivals may still
 * denounce and prepare, so the coming pile-on is telegraphed rather than instant.
 */
export function freshlyInvaded(state: GameState, civId: string, targetId: string) {
  return state.civs.some(c => {
    if (c.id === civId || c.id === targetId || c.templateId === 'barbarians') return false;
    const war = relation(state, targetId, c.id);
    return war.status === 'war' && war.aggressor === c.id && state.turn - (war.pastWarTurn ?? -Infinity) < BALANCE.peace.pileOnTurns;
  });
}
const best = (state: GameState, civ: Civilization) => Math.max(...Object.values(victoryProgress(state, civ)));

/**
 * A leader's temperament for this game. Like Civ IV's per-leader flavours with
 * a random component, it is fixed for a match (derived from the seed, so saves
 * and replays agree) but differs between matches, so Rome is not the same
 * opponent every time.
 */
export interface Temperament {
  /** Added to war desire: bold leaders start wars on thinner margins. */
  boldness: number;
  /** Per-path lean added to victory-path scores. */
  paths: Record<VictoryPath, number>;
}

function hashString(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

function unitInterval(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function temperament(state: Pick<GameState, 'seed'>, civ: Pick<Civilization, 'id'>): Temperament {
  const next = unitInterval(hashString(state.seed + ':' + civ.id));
  const lean = () => (next() - 0.5) * 0.24;
  return {
    boldness: (next() - 0.5) * 3,
    paths: { domination: lean(), tech: lean(), cultural: lean(), economic: lean() },
  };
}

/** A charted town can field at least a plausible garrison. Estimate the strength
 * of one conventional land unit from the observer's forces. Recruiting more of
 * the same unit tells the observer nothing new about a foreign army. */
export function knownPower(state: GameState, observer: Civilization, subject: Civilization) {
  if (observer.id === subject.id) return civPower(state, observer.id);
  const visiblePower = civPower(state, subject.id, observer);
  const charted = Object.values(state.cities).filter(c => c.ownerCivId === subject.id && knowsCity(observer, c, state.map.width));
  if (!charted.length) return Math.max(visiblePower, civPower(state, observer.id));
  let strength = 0, count = 0;
  for (const unit of Object.values(state.units)) {
    if (unit.ownerCivId !== observer.id) continue;
    const def = UNITS_BY_ID[unit.typeId];
    if (!def || def.domain !== 'land' || def.attack <= 0) continue;
    strength += def.attack + def.defense;
    count++;
  }
  const garrison = count ? strength / count : UNITS_BY_ID.warrior!.attack + UNITS_BY_ID.warrior!.defense;
  const { width, height } = state.map;
  const visible = (pos: { x: number; y: number }) => hasBit(observer.visibleBitset, getTileIndex(pos.x, pos.y, width));
  let reserve = 0;
  for (const city of charted) {
    if (!visible(city.pos)) reserve += garrison;
    // A treaty shows the city center. Its approaches can still hide a field unit.
    const approaches = getNeighbors8(city.pos, width, height);
    reserve += garrison * approaches.filter(p => !visible(p)).length / approaches.length;
  }
  return visiblePower + reserve;
}

export interface WarAssessment {
  score: number;
  powerRatio?: number;
  /** Desire needed before this leader declares. */
  threshold: number;
  factors: Record<string, number>;
}

/**
 * Should `civ` go to war with `target`? Patterned on the Civ IV war planner:
 * compare the coalitions that would actually fight (defensive pacts included),
 * weigh how close and how valuable the target is, remember grievances and lost
 * cities, punish opening a second front, reward striking a distracted rival or
 * one about to win, and colour the result with the leader's temperament.
 */
export function warDesire(state: GameState, civ: Civilization, target: Civilization, plan?: VictoryPath): WarAssessment {
  const blocked = { score: -Infinity, threshold: Infinity, factors: {} };
  if (civ.id === target.id || target.templateId === 'barbarians' || isEliminated(state, target)) return blocked;
  const pair = relation(state, civ.id, target.id);
  if (!pair.met || pair.status !== 'peace' || (pair.friendshipUntil ?? 0) > state.turn || hasActiveTruce(pair, state.turn))
    return blocked;
  const leader = CIVS_BY_ID[civ.templateId]?.personality;
  const mood = temperament(state, civ);
  const own = Object.values(state.cities).filter(c => c.ownerCivId === civ.id);
  const theirs = Object.values(state.cities).filter(c => c.ownerCivId === target.id && knowsCity(civ, c, state.map.width));
  if (!own.length) return blocked;
  const ours = civPower(state, civ.id);
  const expected = knownPower(state, civ, target);
  let attackers = ours, defenders = expected;
  for (const ally of state.civs) {
    if (ally === civ || ally === target || ally.templateId === 'barbarians' || !relation(state, civ.id, ally.id).met || isEliminated(state, ally)) continue;
    if (relation(state, civ.id, ally.id).status === 'alliance') attackers += 0.6 * knownPower(state, civ, ally);
    if (relation(state, target.id, ally.id).status === 'alliance') defenders += 0.6 * knownPower(state, civ, ally);
  }
  const ratio = (attackers + 1) / (defenders + 1);
  let nearest = Infinity;
  for (const a of own) for (const b of theirs) nearest = Math.min(nearest, chebyshevDistance(a.pos, b.pos, state.map.width));
  // A denunciation changes prices and treaties; it cannot be its own cause for war.
  const feelings = relationshipFactors(state, civ.id, target.id);
  const threat = isVictoryThreat(state, target, civ);
  const opinion = Object.values(feelings).reduce((a, b) => a + b, 0) - feelings.Denunciation -
    feelings['Military Strength'] - feelings['Victory Threat'] - (expected < ours * 0.5 ? 2 : 0) - (threat ? 3 : 0);
  const otherWars = state.civs.filter(c => c.id !== civ.id && c.id !== target.id && c.templateId !== 'barbarians' &&
    !isEliminated(state, c) && atWar(state, civ.id, c.id)).length;
  const targetDistracted = state.civs.some(c => c.id !== civ.id && c.id !== target.id && c.templateId !== 'barbarians' &&
    !isEliminated(state, c) && relation(state, civ.id, c.id).met && atWar(state, target.id, c.id));
  const freshly = freshlyInvaded(state, civ.id, target.id);
  const inspected = theirs.filter(c => hasBit(civ.visibleBitset, getTileIndex(c.pos.x, c.pos.y, state.map.width)));
  const unwalled = inspected.filter(c => !c.buildings.includes('city_walls') &&
    chebyshevDistance(c.pos, own[0]!.pos, state.map.width) <= 10).length;
  const prizes = inspected.reduce((sum, c) => sum + (c.wonders?.length ?? 0), 0);
  const prizeResources = state.map.tiles.filter(t => t.ownerCivId === target.id && t.resource &&
    hasBit(civ.visibleBitset, getTileIndex(t.x, t.y, state.map.width)) &&
    RESOURCES_BY_ID[t.resource]?.category === 'strategic' && (!RESOURCES_BY_ID[t.resource]!.revealTech ||
      civ.unlockedTechs.includes(RESOURCES_BY_ID[t.resource]!.revealTech!)) && !civ.resources?.[t.resource]).length;

  const factors: Record<string, number> = {
    'Military balance': Math.max(-8, Math.min(6, (ratio - 1.25) * 4)),
    'Distance': nearest <= 6 ? 2 : nearest <= 10 ? 0.5 : nearest <= 16 ? -1.5 : -4,
    'Opinion': Math.max(-6, Math.min(6, -opinion * 0.6)),
    'Lost cities': heldFoundedCities(state, civ.id, target.id) * 3,
    // Deny a runaway, unless this court is the one closer to winning: then it races instead.
    'Victory threat': threat && best(state, target) > best(state, civ) ? 3 : 0,
    'Target distracted': freshly ? 0 : targetDistracted ? 1.5 : 0,
    'Other fronts': -4 * otherWars,
    'Spoils': Math.min(3, unwalled * 0.5 + prizes * 0.5 + prizeResources * 0.75),
    'Temperament': ((leader?.military ?? 1) - 1) * 5 + (leader?.style === 'Aggressive' ? 1.5 : 0) + mood.boldness,
    // A victory-seeking court only starts wars that serve its plan.
    'War plan': plan === 'domination' ? 2 : plan ? -3 : 0,
    // Early empires are still settling; wars of conquest come later.
    'Early peace': state.turn < 30 ? -10 : state.turn < 70 ? -(70 - state.turn) / 6 : 0,
  };
  const score = Object.values(factors).reduce((a, b) => a + b, 0);
  return { score, threshold: 10, factors, powerRatio:ratio };
}

// Report a positive consideration used in this decision. Keep troop counts, locations
// and the leader's internal plan out of communications to another court.
export function declarationMotive(assessment: WarAssessment): DiplomaticMotive | undefined {
  const reasons: [string, DiplomaticMotive][] = [
    ['Lost cities', 'lost-cities'], ['Victory threat', 'victory-threat'], ['Military balance', 'military-balance'],
    ['Opinion', 'hostile-relations'], ['Spoils', 'territorial-prize'], ['Distance', 'nearby-frontier'],
    ['Target distracted', 'other-war'],
  ];
  let strongest = 0, motive: DiplomaticMotive | undefined;
  for (const [key, reason] of reasons) {
    const weight = assessment.factors[key] ?? 0;
    if (weight > strongest) {
      strongest = weight;
      motive = reason;
    }
  }
  return motive;
}

/** The best target for a war this leader wants, if any clears its threshold. */
export function preferredWarTarget(state: GameState, civ: Civilization, plan?: VictoryPath, margin = 0) {
  let best: { target: Civilization; assessment: WarAssessment } | undefined;
  for (const other of state.civs) {
    const assessment = warDesire(state, civ, other, plan);
    if (assessment.score < assessment.threshold + margin) continue;
    if (!best || assessment.score - assessment.threshold > best.assessment.score - best.assessment.threshold)
      best = { target: other, assessment };
  }
  return best;
}
