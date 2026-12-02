import { campaignHandicap } from '../src/systems/handicap.js';
import type { GameState } from '../src/index.js';

/**
 * Which opening the player slot gets in a benchmark run.
 *
 * - 'human': the normal player start (no research chosen, no starting warrior
 *   queue). Used when a human proxy plays the slot.
 * - 'ai': the same start every AI rival gets (Pottery research). Used for the
 *   no-proxy baseline so the standard gate is a true AI mirror.
 */
export type StartPolicy = 'human' | 'ai';

export function startPolicyFor(proxy: string): StartPolicy {
  return proxy === 'none' ? 'ai' : 'human';
}

/** Apply the policy to the player slot of a freshly created benchmark game. */
export function applyStartPolicy(state: GameState, playerTemplate: string, policy: StartPolicy) {
  const player = state.civs.find(c => c.templateId === playerTemplate)!;
  const previousBonus = campaignHandicap(state, player).startingGold;
  for (const civ of state.civs) civ.isHuman = policy === 'human' && civ.templateId === playerTemplate;
  if (policy !== 'ai') return;
  player.gold += campaignHandicap(state, player).startingGold - previousBonus;
  if (player.activeTechId === null && !player.unlockedTechs.includes('pottery')) player.activeTechId = 'pottery';
  for (const city of Object.values(state.cities))
    if (city.ownerCivId === player.id && !city.productionQueue.length) city.productionQueue = [{ kind: 'unit', id: 'warrior' }];
}
