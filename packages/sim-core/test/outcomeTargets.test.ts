import { describe, expect, it } from 'vitest';
import { AI_OUTCOME_TARGETS, evaluateBehaviorTargets, evaluateHumanRelations, evaluateOutcomeTargets, MAP_OUTCOME_TARGETS, type OutcomeReport } from '../src/simulation/outcomeTargets.js';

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
    expect(failures).toContainEqual(expect.stringContaining('economic has 45 of 45 wins'));
  });

  it('rejects a suite that ends too early or too late', () => {
    const victories = report().victories.map((victory) => ({ ...victory, turn: 120 }));
    expect(evaluateOutcomeTargets(report({ victories }))).toContainEqual(expect.stringContaining('median victory turn 120'));
  });

  it('uses the configured target values', () => {
    expect(AI_OUTCOME_TARGETS.minDistinctPaths).toBe(3);
    expect(AI_OUTCOME_TARGETS.maxPathShare).toBeLessThan(1);
  });

  it('applies a looser but still multi-path gate to map-sized probes', () => {
    const mapReport = report({
      games: 10,
      victories: [
        ...Array.from({ length: 5 }, (_, i) => ({ turn: 165 + i, path: 'economic' as const, human: false })),
        ...Array.from({ length: 3 }, (_, i) => ({ turn: 170 + i, path: 'cultural' as const, human: false })),
      ],
    });
    expect(evaluateOutcomeTargets(mapReport, MAP_OUTCOME_TARGETS)).toEqual([]);
    // Unresolved games must not dilute a one-path metagame: seven of eight
    // resolved wins is 87.5%, above the map cap.
    expect(
      evaluateOutcomeTargets(
        {
          ...mapReport,
          victories: [
            ...Array.from({ length: 7 }, (_, i) => ({ turn: 165 + i, path: 'economic' as const, human: false })),
            { turn: 180, path: 'cultural' as const, human: false },
          ],
        },
        MAP_OUTCOME_TARGETS,
      ),
    ).toContainEqual(expect.stringContaining('of 8 wins'));
    expect(
      evaluateOutcomeTargets(
        { ...mapReport, victories: mapReport.victories.filter((victory) => victory.path === 'economic') },
        MAP_OUTCOME_TARGETS,
      ),
    ).toContainEqual(expect.stringContaining('only 1 victory paths'));
    expect(
      evaluateOutcomeTargets(
        { ...mapReport, victories: mapReport.victories.map((victory) => ({ ...victory, turn: 120 })) },
        MAP_OUTCOME_TARGETS,
      ),
    ).toContainEqual(expect.stringContaining('median victory turn 120'));
  });
});

describe('AI behaviour targets', () => {
  const civs = ['Rome', 'Egypt', 'Greece', 'Mongolia', 'England', 'America'];
  const healthy = {
    games: 50, eliminatedPerGame: 1.2, warsPerGame: 8,
    victories: Array.from({ length: 40 }, (_, i) => ({ civ: civs[i % 6]!, path: (['economic', 'cultural', 'tech', 'domination'] as const)[i % 4]! })),
  };
  it('accepts a varied, contested world', () => {
    expect(evaluateBehaviorTargets(healthy)).toEqual([]);
  });
  it('flags a runaway civilization, scripted paths, extinction and passivity', () => {
    const failures = evaluateBehaviorTargets({
      games: 50, eliminatedPerGame: 3, warsPerGame: 1, seatRotation: true,
      victories: Array.from({ length: 40 }, (_, i) => ({ civ: i < 30 ? 'Egypt' : 'Rome', path: i < 30 ? 'cultural' as const : 'domination' as const })),
    });
    expect(failures).toContainEqual(expect.stringContaining('Egypt wins 30/40'));
    expect(failures).toContainEqual(expect.stringContaining('only 2 civilizations win;'));
    expect(failures).toContainEqual(expect.stringContaining('more than one path'));
    expect(failures).toContainEqual(expect.stringContaining('eliminated per game'));
    expect(failures).toContainEqual(expect.stringContaining('AI wars per game'));
  });
  it('wants rivals that challenge a player and also make peace', () => {
    expect(evaluateHumanRelations({ warsOnHuman: 2, peaceSigned: 1.5 })).toEqual([]);
    expect(evaluateHumanRelations({ warsOnHuman: 0, peaceSigned: 0 })).toHaveLength(1);
    expect(evaluateHumanRelations({ warsOnHuman: 8, peaceSigned: 1 })).toHaveLength(2);
  });
});
