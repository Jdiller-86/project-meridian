import { runAiTurn } from '../ai/utilityAI.js';
import { applyCommand } from '../commands/applyCommand.js';
import type { CommandResult, PlayerCommand } from '../commands/types.js';
import { DEFAULT_STARTING_FORCES, type GameState } from '../state/types.js';
import { createInitialGameState } from './mapgen.js';
import { isEliminated, restoreSavedFlights } from './victory.js';

export function sharedCampaign(seed: number, nations: string[]) {
  if (nations.length < 2 || nations.length > 6) throw new Error('Choose two to six players.');
  const state = createInitialGameState(seed, 36, 36, 6, nations[0], 'Prince',
    {worldType:'Frontier', startingForces:DEFAULT_STARTING_FORCES}, nations.slice(1));
  return {...state, sharedSeats:nations.length};
}

// A handoff is atomic. The same command batch is replayed by the room host and hot seat.
export function finishSharedTurn(start: GameState, seat: number, orders: PlayerCommand[],
  observe?: (before:GameState, result:CommandResult) => void): GameState {
  const seats=start.sharedSeats ?? 0;
  if (start.winner || seat !== start.activeCivIndex || seat < 0 || seat >= seats) throw new Error('This turn has already passed.');
  let state = restoreSavedFlights(start);
  const accept = (result: CommandResult) => {
    observe?.(state,result);
    state = result.nextState;
  };
  for (const order of orders) {
    if (order.type === 'END_TURN' || String(order.type) === 'AI_CHOICE') throw new Error('Invalid field order.');
    const result = applyCommand(state, order);
    const rejected = result?.events.find(e => e.type === 'COMMAND_REJECTED');
    if (!result || rejected) throw new Error(rejected?.reason ?? 'Unknown field order.');
    accept(result);
  }
  if (!state.winner) accept(applyCommand(state, {type:'END_TURN', civId:state.civs[seat]!.id}));
  while (!state.winner && state.activeCivIndex >= seats && state.civs.slice(0,seats).some(c => !isEliminated(state,c)))
    runAiTurn(state,accept);
  return state;
}

export function seatPerspective(state: GameState, seat: number): GameState {
  const restored = restoreSavedFlights(state);
  return {...restored, civs:restored.civs.map((c,i) => ({...c, isHuman:i === seat}))};
}
