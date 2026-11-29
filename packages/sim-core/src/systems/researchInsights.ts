import { TECH_LIST, type TechDef } from '@meridian/content';
import type { CommandResult, SimEvent } from '../commands/types.js';
import type { Civilization, GameState } from '../state/types.js';
import { researchCost } from './economy.js';

const studies = new Map<string, TechDef>();
for (const tech of TECH_LIST) if (tech.insight) studies.set(tech.insight.action, tech);

export function availableInsight(state: GameState, civ: Civilization, action: string) {
  const tech = studies.get(action);
  if (!tech?.insight || civ.unlockedTechs.includes(tech.id) || civ.researchBoosts?.[tech.id]) return;
  const amount = Math.max(1, Math.floor(researchCost(civ, tech, state) * tech.insight.percent / 100));
  return { tech, amount };
}

function practicalAction(event: SimEvent) {
  switch (event.type) {
    case 'SITE_DISCOVERED': return event.site;
    case 'TILE_IMPROVED': return event.improvement;
    case 'PRODUCTION_COMPLETED': return event.kind === 'building' ? event.id : undefined;
    case 'DIPLOMACY_CHANGED': return event.action === 'SEND_DELEGATION' ? 'delegation' : undefined;
    case 'CARAVAN_ROUTE': return event.status === 'returned' && event.hostGold ? 'foreign_delivery' : undefined;
  }
}

// Use completed actions from the acting civilization. This also covers rush buys and queued orders.
export function applyResearchInsights({nextState, events}: CommandResult, civId: string) {
  for (const event of events) {
    const action = practicalAction(event);
    if (!action) continue;
    // Scouts may resume on the incoming seat during another ruler's end-turn command.
    const recipient = event.type === 'SITE_DISCOVERED' || event.type === 'DIPLOMACY_CHANGED' ? event.civId : civId;
    const civ = nextState.civs.find(c => c.id === recipient)!;
    const insight = availableInsight(nextState, civ, action);
    if (!insight) continue;
    const {tech, amount} = insight;
    civ.researchBoosts = {...civ.researchBoosts, [tech.id]: amount};
    events.push({type:'RESEARCH_INSIGHT', civId:recipient, techId:tech.id, amount});
  }
}
