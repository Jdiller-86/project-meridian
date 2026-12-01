import type { VictoryPath } from '@meridian/content';

/** The minimum report shape shared by the benchmark and focused target tests. */
export interface OutcomeReport {
  games: number;
  turns: number;
  victories: { turn: number; path: VictoryPath; human: boolean }[];
  averageAiTurnMs: number;
}

export interface OutcomeTargets {
  /** At least this share of games must finish inside the turn window. */
  minResolutionRate: number;
  /** At least this many paths should be represented in the standard suite. */
  minDistinctPaths: number;
  /** A path needs at least this share of all games to count as a real option. */
  minPathShare: number;
  /** No single path should swallow the suite. */
  maxPathShare: number;
  /** The middle game should finish neither instantly nor after the window. */
  medianTurnMin: number;
  medianTurnMax: number;
  maxAverageAiTurnMs: number;
}

/**
 * The standard 50-game, six-civ, 44x28 Prince suite at 200 turns.
 *
 * Three paths is the standard floor because a six-civ map makes original-capital
 * conquest rare rather than average. Domination gets a deterministic 1v1 integration
 * test; putting its one-in-fifty standard result in an all-four gate would make the
 * whole gate hostage to a single seed.
 */
export const AI_OUTCOME_TARGETS: OutcomeTargets = {
  minResolutionRate: 0.8,
  minDistinctPaths: 3,
  minPathShare: 0.02,
  maxPathShare: 0.5,
  medianTurnMin: 150,
  medianTurnMax: 195,
  maxAverageAiTurnMs: 10,
};

/**
 * A map-sized probe: twenty games per world. It is a floor for map health
 * (the map resolves, and at least two paths are live), not the full
 * fifty-game balance gate. The GDD's 200-turn window and the standard
 * 10 ms turn budget still apply.
 */
export const MAP_OUTCOME_TARGETS: OutcomeTargets = {
  minResolutionRate: 0.7,
  minDistinctPaths: 2,
  minPathShare: 0.02,
  maxPathShare: 0.7,
  medianTurnMin: 140,
  medianTurnMax: 200,
  maxAverageAiTurnMs: 10,
};

/** Archipelago's trade-heavy economy is allowed a larger single-path share. */
export const ARCHIPELAGO_OUTCOME_TARGETS: OutcomeTargets = {
  ...MAP_OUTCOME_TARGETS,
  maxPathShare: 0.8,
};


function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

/**
 * Return human-readable failures, or an empty array when the suite is healthy.
 * Callers decide whether a failure is a benchmark failure or a diagnostic.
 */
export function evaluateOutcomeTargets(
  report: OutcomeReport,
  targets: OutcomeTargets = AI_OUTCOME_TARGETS,
): string[] {
  const failures: string[] = [];
  const total = Math.max(0, report.games);
  const resolved = report.victories.length;
  const resolutionRate = total ? resolved / total : 0;
  if (resolutionRate < targets.minResolutionRate) {
    failures.push(
      `resolved ${report.victories.length}/${total} (${(resolutionRate * 100).toFixed(0)}%); ` +
      `target ${(targets.minResolutionRate * 100).toFixed(0)}%`,
    );
  }

  const paths = new Map<VictoryPath, number>();
  for (const victory of report.victories) paths.set(victory.path, (paths.get(victory.path) ?? 0) + 1);
  if (paths.size < targets.minDistinctPaths) {
    failures.push(`only ${paths.size} victory paths; target ${targets.minDistinctPaths}`);
  }
  for (const [path, wins] of paths) {
    const share = total ? wins / total : 0;
    // Representation is measured against every game; dominance is measured
    // against games that actually resolved, so unresolved games cannot hide a
    // one-path metagame.
    const winShare = resolved ? wins / resolved : 0;
    if (share < targets.minPathShare) failures.push(`${path} has ${wins} wins (${(share * 100).toFixed(0)}%); target at least ${(targets.minPathShare * 100).toFixed(0)}%`);
    if (winShare > targets.maxPathShare) failures.push(`${path} has ${wins} of ${resolved} wins (${(winShare * 100).toFixed(0)}%); target at most ${(targets.maxPathShare * 100).toFixed(0)}%`);
  }

  const middle = median(report.victories.map((victory) => victory.turn));
  if (middle !== null && (middle < targets.medianTurnMin || middle > targets.medianTurnMax)) {
    failures.push(`median victory turn ${middle}; target ${targets.medianTurnMin}–${targets.medianTurnMax}`);
  }
  if (report.averageAiTurnMs > targets.maxAverageAiTurnMs) {
    failures.push(`AI turn ${report.averageAiTurnMs.toFixed(1)} ms; target at most ${targets.maxAverageAiTurnMs} ms`);
  }
  return failures;
}
