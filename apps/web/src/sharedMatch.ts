import { finishSharedTurn, seatPerspective, sharedCampaign, type GameState, type PlayerCommand } from '@meridian/sim-core';
import { campaignEvents, openingHistory, type HistoryEntry } from './ui/eventHistory.js';

export interface Match { state: GameState; journals: HistoryEntry[][] }
export function startMatch(seed:number, nations:string[]): Match {
  const state = sharedCampaign(seed,nations);
  return {state,journals:nations.map((_,i) => openingHistory(seatPerspective(state,i)))};
}
export function submitTurn(match: Match, seat:number, orders:PlayerCommand[]): Match {
  const journals = match.journals.map(j => [...j]);
  const state = finishSharedTurn(match.state,seat,orders,(before,result) => {
    for (const [i,journal] of journals.entries()) {
      const report = campaignEvents(seatPerspective(before,i),seatPerspective(result.nextState,i),result.events);
      journal.push(...report.records);
    }
  });
  return {state,journals:journals.map(j => j.slice(-250))};
}
