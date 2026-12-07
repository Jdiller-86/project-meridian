import { CIVS_BY_ID, VICTORY_STAGES, type VictoryPath } from '@meridian/content';
import { isEliminated, relation, rivalFinish, type Civilization, type GameState } from '@meridian/sim-core';

export interface RivalRace {
  name: string;
  earned: number;
  total: number;
  /** Your own recorded stages on the same path, for the comparison. */
  yours: number;
  /** Fog-honest estimated turns to finish when intel or a public clock reveals it. */
  turns?: number;
}

/**
 * The met rival furthest along one victory path, counted in recorded victory stages.
 * Courts report their stages to those who know them; unmet rivals stay out of the race view.
 */
export function rivalRace(state: GameState, viewer: Civilization, path: VictoryPath): RivalRace | undefined {
  if (state.scenarioId || state.conquestOnly) return;
  const ids = new Set(VICTORY_STAGES[path].map((stage) => stage.id));
  const earned = (civ: Civilization) => (civ.victoryStages ?? []).filter((id) => ids.has(id)).length;
  const leader = state.civs
    .filter((c) => c.id !== viewer.id && c.templateId !== 'barbarians' && !isEliminated(state, c) && relation(state, viewer.id, c.id).met)
    .sort((a, b) => earned(b) - earned(a))[0];
  if (!leader || !earned(leader)) return;
  const rawTurns = rivalFinish(state, viewer, leader);
  const turns = rawTurns !== undefined && Number.isFinite(rawTurns) ? Math.ceil(rawTurns) : undefined;
  return { name: CIVS_BY_ID[leader.templateId]!.name, earned: earned(leader), total: ids.size, yours: earned(viewer), ...(turns !== undefined ? { turns } : {}) };
}

export function rivalRaceText(race: RivalRace | undefined) {
  if (!race) return 'No rival you have met has recorded a stage on this path yet.';
  const lead = race.earned > race.yours ? 'ahead of you' : race.earned === race.yours ? 'level with you' : 'behind you';
  const eta = race.turns !== undefined ? ` · ~${race.turns} ${race.turns === 1 ? 'turn' : 'turns'}` : '';
  return 'Leading rival: ' + race.name + ' · ' + race.earned + ' of ' + race.total + ' stages, ' + lead + eta + '.';
}
