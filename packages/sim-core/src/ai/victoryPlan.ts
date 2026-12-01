import { CIVS_BY_ID, TECH_LIST, UNITS_BY_ID, type VictoryPath } from '@meridian/content';
import type { Civilization, GameState } from '../state/types.js';
import { atWar } from '../systems/diplomacy.js';
import { CULTURAL_TARGET, ECONOMIC_TARGET, isEliminated, victoryProgress } from '../systems/victory.js';

const PATH_ORDER: VictoryPath[] = ['domination', 'tech', 'cultural', 'economic'];

/**
 * Pick the victory the AI is best placed to finish right now.
 *
 * Style is an affinity, not the decision. The score combines how close the civ
 * already is, what it has already invested, and whether the current board
 * supports that path: military superiority for conquest, science and culture
 * buildings for the slow paths, gold and trade for the bank, and active wars
 * as a penalty for the paths that need peace and construction.
 */
export function victoryPathScores(state: GameState, civ: Civilization): Record<VictoryPath, number> {
  const owned = Object.values(state.cities).filter((city) => city.ownerCivId === civ.id);
  const progress = victoryProgress(state, civ);
  const style = CIVS_BY_ID[civ.templateId]?.personality.style;
  const rivals = state.civs.filter(
    (rival) => rival.id !== civ.id && rival.templateId !== 'barbarians' && !isEliminated(state, rival),
  );

  const countBuildings = (ids: string[]) =>
    owned.reduce((count, city) => count + ids.filter((id) => city.buildings.includes(id)).length, 0);
  const scienceBuildings = countBuildings(['library', 'university', 'research_lab']);
  const cultureBuildings = countBuildings(['temple', 'library', 'broadcast_tower']);
  const economyBuildings = countBuildings(['market', 'bank', 'harbor']);

  const powerByCiv = new Map<string, number>();
  for (const unit of Object.values(state.units)) {
    if (unit.transportId) continue;
    const attack = (UNITS_BY_ID[unit.typeId]?.attack ?? 0) * (unit.isArmy ? 3 : 1);
    if (attack > 0) powerByCiv.set(unit.ownerCivId, (powerByCiv.get(unit.ownerCivId) ?? 0) + attack);
  }
  const ownMilitary = powerByCiv.get(civ.id) ?? 0;
  const rivalMilitary = Math.max(1, ...rivals.map((rival) => powerByCiv.get(rival.id) ?? 0));
  const militaryRatio = ownMilitary / rivalMilitary;
  const wars = rivals.filter((rival) => atWar(state, civ.id, rival.id)).length;
  const rivalBest = Math.max(
    0,
    ...rivals.map((rival) => Math.max(...Object.values(victoryProgress(state, rival)))),
  );

  const hasSpaceFlight = civ.unlockedTechs.includes('space_flight');
  const hasApollo = owned.some((city) => city.wonders?.includes('apollo_program'));
  const hasUnitedNations = owned.some((city) => city.wonders?.includes('united_nations'));
  const hasEconomics = civ.unlockedTechs.includes('economics');
  const modules = civ.spaceshipModules.length;

  const techCloseness = Math.min(
    1,
    (modules / 4) * 0.8 +
      (hasSpaceFlight ? 0.35 : 0) +
      (hasApollo ? 0.15 : 0) +
      Math.min(0.2, (civ.unlockedTechs.length / TECH_LIST.length) * 0.2),
  );
  const cultureCloseness = Math.min(
    1,
    civ.culturalMilestones / CULTURAL_TARGET +
      (hasUnitedNations ? 0.15 : 0) +
      Math.min(0.05, cultureBuildings * 0.01),
  );
  const economicCloseness = Math.min(
    1,
    (civ.gold / ECONOMIC_TARGET) * 0.85 +
      (hasEconomics ? 0.1 : 0) +
      Math.min(0.05, economyBuildings * 0.01),
  );
  const dominationCloseness = Math.min(
    1,
    progress.capitalShare +
      (militaryRatio > 1 ? Math.min(0.12, (militaryRatio - 1) * 0.08) : 0) +
      (wars > 0 && militaryRatio >= 1 ? 0.03 : 0),
  );

  const styleBonus = {
    domination: style === 'Aggressive' ? 0.16 : 0,
    tech: style === 'Scholar' ? 0.16 : 0,
    cultural: style === 'Builder' ? 0.16 : 0,
    economic: style === 'Maritime' || style === 'Expansionist' ? 0.16 : 0,
  };
  const infrastructureBonus = {
    domination: 0,
    tech: Math.min(0.12, scienceBuildings * 0.02),
    cultural: Math.min(0.12, cultureBuildings * 0.02),
    economic: Math.min(0.12, economyBuildings * 0.02),
  };

  const score: Record<VictoryPath, number> = {
    domination: dominationCloseness + styleBonus.domination + infrastructureBonus.domination,
    tech: techCloseness + styleBonus.tech + infrastructureBonus.tech,
    cultural: cultureCloseness + styleBonus.cultural + infrastructureBonus.cultural,
    economic: economicCloseness + styleBonus.economic + infrastructureBonus.economic,
  };

  // Current conditions: war favors a civ that is already stronger, while the
  // builder paths lose ground when production and trade are under attack.
  if (wars > 0) {
    score.domination += militaryRatio >= 1 ? 0.04 : -0.06;
    score.tech -= 0.02;
    score.cultural -= 0.03;
    score.economic -= 0.04;
  }
  // One city is still a viable conquest start in the early eras, but a late
  // single-city empire should not keep pouring production into an army.
  if (owned.length === 1 && civ.era >= 3) score.domination -= 0.12;
  if (militaryRatio < 0.8) score.domination -= 0.08;

  // A rival near a win changes the race: a strong military can still deny it,
  // while the other paths must be close enough to finish first.
  if (rivalBest >= 0.7) {
    if (militaryRatio >= 1.1) score.domination += 0.04;
    const bestBuilder = Math.max(score.tech, score.cultural, score.economic);
    if (bestBuilder >= 0.7) {
      score.tech += score.tech === bestBuilder ? 0.03 : 0;
      score.cultural += score.cultural === bestBuilder ? 0.03 : 0;
      score.economic += score.economic === bestBuilder ? 0.03 : 0;
    }
  }

  // Do not abandon a nearly finished engine. These are not hard locks; they
  // are enough lift that only a genuinely closer alternative wins.
  if (modules >= 2) score.tech += modules >= 3 ? 0.2 : 0.1;
  if (hasUnitedNations && civ.culturalMilestones >= CULTURAL_TARGET - 4) score.cultural += 0.15;
  if (hasEconomics && civ.gold >= ECONOMIC_TARGET * 0.9) score.economic += 0.15;
  if (progress.capitalShare >= 0.75) score.domination += 0.1;
  if (civ.arrivalTurn !== undefined) score.tech += 0.5;
  if (hasSpaceFlight && hasApollo && modules === 0) score.tech += 0.15;

  return score;
}

/**
 * Choose a path from the current scores, but keep the committed path while it
 * remains within 0.12 of the leader. This is the difference between a dynamic
 * plan and a plan that changes its mind every turn: a real alternative has to
 * be clearly better before the AI abandons work it has already done.
 */
export function chooseVictoryPath(state: GameState, civ: Civilization): VictoryPath {
  if (state.conquestOnly) return 'domination';
  const scores = victoryPathScores(state, civ);
  const leader = PATH_ORDER.reduce(
    (best, path) => (scores[path] > scores[best] ? path : best),
    PATH_ORDER[0]!,
  );
  const committed = civ.aiVictoryPath;
  if (committed && scores[committed] >= scores[leader] - 0.12) return committed;
  return leader;
}

/** The next research target on the chosen path, not a generic tech list. */
export function victoryTechGoal(path: VictoryPath, civ: Civilization): string {
  const has = (id: string) => civ.unlockedTechs.includes(id);
  switch (path) {
    case 'tech':
      return 'space_flight';
    case 'cultural':
      if (!has('democracy')) return 'democracy';
      if (!has('radio')) return 'radio';
      return 'democracy';
    case 'economic':
      if (!has('currency')) return 'currency';
      if (!has('banking')) return 'banking';
      if (!has('economics')) return 'economics';
      if (!has('industrialization')) return 'industrialization';
      if (!has('railroads')) return 'railroads';
      return 'economics';
    case 'domination':
      if (!has('bronze_working')) return 'bronze_working';
      if (!has('iron_working')) return 'iron_working';
      if (!has('mathematics')) return 'mathematics';
      if (!has('horseback_riding')) return 'horseback_riding';
      if (!has('chivalry')) return 'chivalry';
      if (!has('gunpowder')) return 'gunpowder';
      if (!has('rifling')) return 'rifling';
      if (!has('combustion')) return 'combustion';
      if (!has('mass_production')) return 'mass_production';
      return 'combustion';
  }
}
