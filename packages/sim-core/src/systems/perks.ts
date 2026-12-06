import { BALANCE, GOVERNMENTS_BY_ID, type GovernmentPerk } from '@meridian/content';
import type { SimEvent } from '../commands/types.js';
import type { City, Civilization, GameState } from '../state/types.js';
import { isEliminated } from './victory.js';

const RULES = BALANCE.governments;
type Yield = 'gold' | 'science' | 'production' | 'culture';

/** Turns until the government in power has stood long enough to earn its tradition bonus; 0 once earned. */
export function traditionTurnsLeft(state: Pick<GameState, 'turn'>, civ: Pick<Civilization, 'governmentId' | 'governmentSince'>): number | undefined {
  if (!civ.governmentId || civ.governmentSince === undefined) return undefined;
  return Math.max(0, civ.governmentSince + RULES.traditionTurns - state.turn);
}

/** Turns before the civilization may change government again within the same tier; 0 when free to change. */
export function reformTurnsLeft(state: Pick<GameState, 'turn'>, civ: Pick<Civilization, 'governmentId' | 'governmentSince'>): number {
  if (!civ.governmentId || civ.governmentSince === undefined) return 0;
  return Math.max(0, civ.governmentSince + RULES.reformTurns - state.turn);
}

/** Why the civilization cannot adopt this government now, or undefined if it can. A newer tier is always open. */
export function governmentBlock(state: Pick<GameState, 'turn'>, civ: Civilization, governmentId: string): string | undefined {
  const target = GOVERNMENTS_BY_ID[governmentId];
  if (!target || !civ.unlockedTechs.includes(target.civic)) return 'Complete the required research first.';
  if (civ.governmentId === target.id) return 'Already adopted.';
  const current = civ.governmentId ? GOVERNMENTS_BY_ID[civ.governmentId] : undefined;
  const wait = reformTurnsLeft(state, civ);
  if (current && wait > 0 && target.era <= current.era)
    return 'Reforms are under way: change government again in ' + wait + ' turn' + (wait === 1 ? '' : 's') + ', or adopt a newer government.';
  return undefined;
}

/** The government's per-city effect on one yield: its bonus (with tradition and the tall-city perk) or its cost. */
export function governmentYield(state: Pick<GameState, 'turn'>, civ: Civilization, city: Pick<City, 'population'>, kind: Yield): number {
  const government = civ.governmentId ? GOVERNMENTS_BY_ID[civ.governmentId] : undefined;
  if (!government) return 0;
  if (government.penaltyType === kind) return -government.penalty;
  if (government.yieldType !== kind) return 0;
  const tradition = traditionTurnsLeft(state, civ) === 0 ? RULES.traditionBonus : 0;
  const tall = city.population >= RULES.tallPopulation ? government.perk?.tallCityBonus ?? 0 : 0;
  return government.amount + tradition + tall;
}

/** The victory-path perk of the civilization's government, if it has one. Perks last only while that government is in power. */
export function governmentPerk(civ: Pick<Civilization, 'governmentId'> | undefined): GovernmentPerk | undefined {
  return civ?.governmentId ? GOVERNMENTS_BY_ID[civ.governmentId]?.perk : undefined;
}

/** Percent cut the government perk gives a building or unit's production cost. */
export function perkDiscount(civ: Civilization | undefined, kind: string, id: string): number {
  const perk = governmentPerk(civ);
  if (!perk) return 0;
  if (kind === 'unit') return (perk.unitDiscountPercent ?? 0) / 100;
  return (perk.buildingDiscountPercent?.[id] ?? 0) / 100;
}

/** Turns the government perk takes off a city program's rest. */
export function perkRestReduction(civ: Civilization | undefined, programId: string): number {
  return governmentPerk(civ)?.programRestReduction?.[programId] ?? 0;
}

const ACHIEVEMENTS = BALANCE.culture.achievements;

/** How far a civilization is toward each cultural achievement (count reached, count required). */
export function achievementProgress(state: GameState, civ: Civilization) {
  const cities = Object.values(state.cities).filter(c => c.ownerCivId === civ.id);
  return ACHIEVEMENTS.map(a => {
    const reached = a.kind === 'wondersInCity'
      ? Math.max(0, ...cities.map(c => c.wonders?.length ?? 0))
      : a.kind === 'festivals'
        ? civ.festivalsHosted ?? 0
        : cities.filter(c => c.buildings.includes(a.building!)).length;
    return { achievement: a, reached: Math.min(reached, a.count), earned: !!civ.achievements?.includes(a.id) };
  });
}

/**
 * Award each cultural achievement the civilization has newly completed: milestones toward a
 * cultural victory, with a bonus for being the first civilization in the world to earn it.
 */
export function awardCulturalAchievements(state: GameState, civ: Civilization): SimEvent[] {
  if (civ.templateId === 'barbarians' || isEliminated(state, civ)) return [];
  const events: SimEvent[] = [];
  for (const { achievement, reached, earned } of achievementProgress(state, civ)) {
    if (earned || reached < achievement.count) continue;
    const first = !state.civs.some(c => c.achievements?.includes(achievement.id));
    const milestones = BALANCE.culture.achievementMilestones + (first ? BALANCE.culture.firstAchievementBonus : 0);
    civ.achievements = [...(civ.achievements ?? []), achievement.id];
    civ.culturalMilestones += milestones;
    events.push({ type: 'CULTURAL_ACHIEVEMENT', civId: civ.id, achievementId: achievement.id, first, milestones });
  }
  return events;
}
