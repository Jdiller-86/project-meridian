import { finishSharedTurn, seatPerspective, sharedCampaign, type GameState, type PlayerCommand } from '@meridian/sim-core';
import { campaignEvents, openingHistory, type HistoryEntry } from './ui/eventHistory.js';

const journalLimit = 250;

export interface Match { state: GameState; journals: HistoryEntry[][]; recapCounts?: number[] }
export function startMatch(seed:number, nations:string[]): Match {
  const state = sharedCampaign(seed,nations);
  return {state,journals:nations.map((_,i) => openingHistory(seatPerspective(state,i)))};
}
export function submitTurn(match: Match, seat:number, orders:PlayerCommand[]): Match {
  const journals = match.journals.map(j => [...j]);
  const recapCounts = journals.map((_, i) => i === seat ? 0 : match.recapCounts?.[i] ?? 0);
  const state = finishSharedTurn(match.state,seat,orders,(before,result) => {
    // The submitting player already saw their own orders. Resolution and rival turns happen after handoff.
    const resolvingTurn = before.activeCivIndex !== seat || result.events.some(e => e.type === 'TURN_ENDED');
    for (const [i,journal] of journals.entries()) {
      const report = campaignEvents(seatPerspective(before,i),seatPerspective(result.nextState,i),result.events);
      journal.push(...report.records);
      if (i !== seat || resolvingTurn) recapCounts[i] = Math.min(journalLimit, recapCounts[i]! + report.records.length);
    }
  });
  return {state,journals:journals.map(j => j.slice(-journalLimit)),recapCounts};
}
