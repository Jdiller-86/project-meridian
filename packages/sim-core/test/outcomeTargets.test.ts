import { describe, expect, it } from 'vitest';
import { AI_OUTCOME_TARGETS, evaluateOutcomeTargets, type OutcomeReport } from '../src/simulation/outcomeTargets.js';

function report(overrides: Partial<OutcomeReport> = {}): OutcomeReport {
  return {
    games: 50,
    turns: 200,
    averageAiTurnMs: 4,
    victories: [
      ...Array.from({ length: 18 }, (_, i) => ({ turn: 150 + i, path: 'economic' as const, human: false })),
      ...Array.from({ length: 15 }, (_, i) => ({ turn: 160 + i, path: 'cultural' as const, human: false })),
      ...Array.from({ length: 8 }, (_, i) => ({ turn: 165 + i, path: 'tech' as const, human: false })),
      { turn: 194, path: 'domination' as const, human: false },
    ],
    ...overrides,
  };
}

describe('simulation outcome targets', () => {
  it('accepts the balanced standard suite', () => {
    expect(evaluateOutcomeTargets(report())).toEqual([]);
  });

  it('rejects a suite that mostly never resolves', () => {
    const failures = evaluateOutcomeTargets(report({ victories: report().victories.slice(0, 10) }));
    expect(failures).toContainEqual(expect.stringContaining('resolved 10/50'));
  });

  it('rejects a one-path metagame', () => {
    const victories = Array.from({ length: 45 }, (_, i) => ({ turn: 160 + (i % 10), path: 'economic' as const, human: false }));
    const failures = evaluateOutcomeTargets(report({ victories }));
    expect(failures).toContainEqual(expect.stringContaining('only 1 victory paths'));
    expect(failures).toContainEqual(expect.stringContaining('economic has 45 wins'));
  });

  it('rejects a suite that ends too early or too late', () => {
    const victories = report().victories.map((victory) => ({ ...victory, turn: 120 }));
    expect(evaluateOutcomeTargets(report({ victories }))).toContainEqual(expect.stringContaining('median victory turn 120'));
  });

  it('uses the configured target values', () => {
    expect(AI_OUTCOME_TARGETS.minDistinctPaths).toBe(3);
    expect(AI_OUTCOME_TARGETS.maxPathShare).toBeLessThan(1);
  });
});
