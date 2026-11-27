import { victoryProgress, isEliminated } from './victory.js';
import { CIVS_BY_ID, RESOURCES_BY_ID, UNITS_BY_ID } from '@meridian/content';
import type { GameCommand, SimEvent } from '../commands/types.js';
import type { GameState, Relation, ResourceId } from '../state/types.js';
import { getTileIndex } from '../grid/iso.js';
import { hasBit } from './visibility.js';

export const TRADE_DURATION = 15;

export const pairKey = (a: string, b: string) => (a < b ? a + '/' + b : b + '/' + a);
export function relation(state: GameState, a: string, b: string): Relation {
  return state.diplomacy[pairKey(a, b)] ?? { status: 'peace', met: false, contested: 0, deals: [] };
}
export function atWar(state: GameState, a: string, b: string): boolean {
  return (
    a !== b &&
    (a === 'civ_barbarians' || b === 'civ_barbarians' || relation(state, a, b).status === 'war')
  );
}
export function updateContacts(state: GameState): void {
  const actors = [...Object.values(state.cities), ...Object.values(state.units)];
  for (const civ of state.civs) {
    if (civ.templateId === 'barbarians') continue;
    const unknown = new Set(
      state.civs
        .filter(
          (other) =>
            other !== civ &&
            other.templateId !== 'barbarians' &&
            !relation(state, civ.id, other.id).met,
        )
        .map((c) => c.id),
    );
    if (!unknown.size) continue;
    function meet(owner: string, index: number) {
      if (!unknown.has(owner) || !hasBit(civ.visibleBitset, index)) return;
      const key = pairKey(civ.id, owner);
      const pair = (state.diplomacy[key] ??= relation(state, civ.id, owner));
      pair.met = true;
      unknown.delete(owner);
    }
    for (const actor of actors)
      meet(actor.ownerCivId, getTileIndex(actor.pos.x, actor.pos.y, state.map.width));
    for (let i = 0; i < state.map.tiles.length && unknown.size; i++) {
      const owner = state.map.tiles[i]!.ownerCivId;
      if (owner) meet(owner, i);
    }
  }
}
export function availableResource(
  state: GameState,
  civId: string,
  id: ResourceId,
  imports = true,
): number {
  let count = state.civs.find((c) => c.id === civId)?.resources?.[id] ?? 0;
  for (const pair of Object.values(state.diplomacy))
    for (const deal of pair.deals) {
      if (deal.resource !== id || deal.expires <= state.turn) continue;
      if (deal.seller === civId) count--;
      if (imports && deal.buyer === civId) count++;
    }
  return count;
}
export function relationshipFactors(state: GameState, observer: string, other: string) {
  const leader = state.civs.find((c) => c.id === observer)!;
  const rival = state.civs.find((c) => c.id === other)!;
  const pair = relation(state, observer, other);
  const military = (id: string) =>
    Object.values(state.units).reduce(
      (sum, u) =>
        sum + (u.ownerCivId === id ? (UNITS_BY_ID[u.typeId]?.attack ?? 0) * (u.isArmy ? 3 : 1) : 0),
      0,
    );
  const threat = Object.values(victoryProgress(state, rival)).some((fraction) => fraction >= 0.75);
  const sharedWar = state.civs.some(
    (c) =>
      c.templateId !== 'barbarians' && atWar(state, observer, c.id) && atWar(state, other, c.id) && !isEliminated(state, c),
  );
  return {
    'Base Personality': CIVS_BY_ID[leader.templateId]?.personality.base ?? 0,
    'Close Borders Tension': -Math.floor(pair.contested / 4),
    'Active Trade': pair.deals.some((d) => d.expires > state.turn) ? 2 : 0,
    'Military Strength': military(other) < military(observer) * 0.5 ? -2 : 0,
    'Peace Treaty / Shared War': pair.treaty || pair.status === 'alliance' || sharedWar ? 2 : 0,
    'Victory Threat': threat ? -3 : 0,
    'Past War':
      pair.pastWarTurn === undefined
        ? 0
        : Math.min(0, -4 + Math.floor((state.turn - pair.pastWarTurn) / 15)),
  };
}
export function resolveDiplomacy(
  state: GameState,
  cmd: Extract<GameCommand, { targetCivId: string }>,
): SimEvent {
  const { civId, targetCivId } = cmd;
  const pair = relation(state, civId, targetCivId);
  const reject = (reason: string): SimEvent => ({
    type: 'COMMAND_REJECTED',
    commandType: cmd.type,
    reason,
  });
  const rival = state.civs.find(c => c.id === targetCivId);
  if (!rival || isEliminated(state, rival)) return reject('Civilization unavailable');
  if (!pair.met || civId === targetCivId) return reject('Contact required');
  if (cmd.type === 'DECLARE_WAR') {
    if (pair.status === 'war') return reject('Already at war');
    pair.status = 'war';
    pair.treaty = false;
    pair.pastWarTurn = state.turn;
    pair.deals = [];
  } else if (cmd.type === 'OFFER_PEACE') {
    if (pair.status !== 'war') return reject('Already at peace');
    pair.status = 'peace';
    pair.treaty = true;
  } else if (cmd.type === 'OFFER_ALLIANCE') {
    if (pair.status !== 'peace' || !pair.deals.some((d) => d.expires > state.turn))
      return reject('An active trade agreement and peace are required');
    pair.status = 'alliance';
  } else if (cmd.type === 'TRADE_DEAL') {
    const seller = state.civs.find((c) => c.id === (cmd.buy ? targetCivId : civId))!;
    const buyer = state.civs.find((c) => c.id === (cmd.buy ? civId : targetCivId))!;
    if (
      pair.status === 'war' ||
      !RESOURCES_BY_ID[cmd.resource] ||
      RESOURCES_BY_ID[cmd.resource]!.category === 'bonus' ||
      !Number.isSafeInteger(cmd.gold) ||
      cmd.gold < 1 ||
      buyer.gold < cmd.gold ||
      availableResource(state, seller.id, cmd.resource, false) < 1
    )
      return reject('Trade unavailable');
    buyer.gold -= cmd.gold;
    seller.gold += cmd.gold;
    pair.deals.push({
      resource: cmd.resource,
      gold: cmd.gold,
      seller: seller.id,
      buyer: buyer.id,
      expires: state.turn + TRADE_DURATION,
    });
  }
  return { type: 'DIPLOMACY_CHANGED', action: cmd.type, civId, targetCivId };
}
