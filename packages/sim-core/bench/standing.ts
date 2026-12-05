import type { CampaignSample } from '../src/index.js';

/** Turns at which the bench compares the player seat with the computer courts. */
export const STANDING_TURNS = [50, 100, 150];

export const STANDING_METRICS = ['cities', 'population', 'gold', 'discoveries'] as const;
export type Standing = Record<(typeof STANDING_METRICS)[number], number>;

/**
 * Where a civilization stood against the surviving courts at a sampled turn, per measure:
 * the share of rivals it beat (ties count half). 0.5 is an average court, 1 leads every rival.
 *
 * It reads the campaign record every game keeps (one sample per ten turns), so an exported
 * save from a real player and a simulated game are measured by exactly the same code.
 */
export function standingAt(record: CampaignSample[] | undefined, civId: string, turn: number): Standing | undefined {
  const sample = record?.find((s) => s.turn === turn);
  const mine = sample?.nations[civId];
  if (!sample || !mine || !mine.cities) return undefined;
  const rivals = Object.entries(sample.nations).filter(([id, n]) => id !== civId && n.cities > 0).map(([, n]) => n);
  const result = {} as Standing;
  for (const key of STANDING_METRICS) {
    const beaten = rivals.reduce((n, r) => n + (mine[key] > r[key] ? 1 : mine[key] === r[key] ? 0.5 : 0), 0);
    result[key] = rivals.length ? +(beaten / rivals.length).toFixed(3) : 1;
  }
  return result;
}

/** Mean of each measure across the games that reached the turn. */
export function meanStanding(rows: Standing[]): (Standing & { games: number }) | undefined {
  if (!rows.length) return undefined;
  const out = { games: rows.length } as Standing & { games: number };
  for (const key of STANDING_METRICS) out[key] = +(rows.reduce((n, r) => n + r[key], 0) / rows.length).toFixed(3);
  return out;
}
