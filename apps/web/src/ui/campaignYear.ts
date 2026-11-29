import { scenarioById, type Scenario } from '@meridian/content';

export function campaignDate(state: {turn:number; scenarioId?:Scenario['id']}, turn = state.turn): string {
  const scenario = state.scenarioId && scenarioById(state.scenarioId);
  if (!scenario) return campaignYear(turn);
  const {firstYear,yearsPerTurn} = scenario.calendar;
  const year = firstYear + (turn-1)*yearsPerTurn;
  return year < 0 ? -year + ' BCE' : (firstYear < 0 ? year + 1 : year) + ' CE';
}

// Years advance in smaller steps as Meridian's short campaign approaches the present.
const calendar = [
  { fromTurn: 141, year: 2000, step: 1 },
  { fromTurn: 101, year: 1800, step: 5 },
  { fromTurn: 81, year: 1500, step: 15 },
  { fromTurn: 61, year: 1000, step: 25 },
  { fromTurn: 41, year: 0, step: 50 },
];

export function campaignYear(turn: number): string {
  const phase = calendar.find(p => turn >= p.fromTurn) ?? { fromTurn: 1, year: -4000, step: 100 };
  const year = phase.year + (turn - phase.fromTurn) * phase.step;
  // The calendar passes from BCE to CE without displaying a year zero.
  return year < 0 ? -year + ' BCE' : Math.max(1, year) + ' CE';
}
