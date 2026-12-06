import { IMPROVEMENTS, RESOURCE_LIST, RESOURCES_BY_ID, UNIT_LIST, type ResourceId } from '@meridian/content';
import { availableResource, TRADE_DURATION, type GameState } from '@meridian/sim-core';

// One plain vocabulary for resources, used by the map, the Codex, the deal table and the resource ledger.

const yieldName: Record<string, string> = { food: 'food', prod: 'production', trade: 'trade' };
const list = (names: string[]) => names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names.at(-1);
const unitsNeeding = (id: string) => UNIT_LIST.filter(u => u.requiredResources.includes(id)).map(u => u.name);

/** What a resource does for you, in a few words. */
export function resourceUse(id: string): string {
  const resource = RESOURCES_BY_ID[id]!;
  if (resource.category === 'luxury') return '+1 happiness cap in every city';
  if (resource.category === 'strategic') {
    const units = unitsNeeding(id);
    return units.length ? 'needed for ' + units.join(', ') : 'a strategic resource';
  }
  return Object.entries(resource.bonusYields).map(([k, v]) => '+' + v + ' ' + yieldName[k]).join(', ') + ' when worked';
}

/** How many copies the empire needs, and what more copies do. */
export function resourceNeed(id: string): string {
  const resource = RESOURCES_BY_ID[id]!;
  const improvement = IMPROVEMENTS.find(i => (i.resources as string[]).includes(id) && i.extraResourceCopies > 0);
  const extra = improvement ? ' A ' + improvement.name + ' on a connected deposit supplies ' + (1 + improvement.extraResourceCopies) + ' copies.' : '';
  if (resource.category === 'luxury')
    return 'You need one copy. Each different luxury raises the happiness cap of every city by 1, so one more citizen in each city can work a plot. ' +
      'A second copy of the same luxury adds nothing at home: trade it.' + extra;
  if (resource.category === 'strategic')
    return 'You need one copy. One connected copy lets every city train as many ' + list(unitsNeeding(id)) + ' as it likes; ' +
      'without one, those units cannot be trained and queued orders wait. Extra copies are spares to trade.' + extra;
  return 'It cannot be traded or supplied to other cities: only the city working this tile gains ' + resourceUse(id).replace(' when worked', '') + '.';
}

/** What trading a resource is worth. */
export function resourceTrade(id: string): string {
  const resource = RESOURCES_BY_ID[id]!;
  if (resource.category === 'bonus') return '';
  const keep = resource.category === 'strategic'
    ? 'Keep one copy: selling your last stops your own cities from training these units.'
    : 'Keep one copy for your own cities; sell or gift the rest.';
  return 'A supply agreement lasts ' + TRADE_DURATION + ' turns. Selling a spare copy earns gold or goods from a court that lacks it, ' +
    'and an active agreement improves relations with that court and lets you propose an alliance. Giving one as a gift earns goodwill for ' +
    TRADE_DURATION + ' turns. Buying a luxury you lack raises every city’s happiness cap at once. ' + keep;
}

export interface ResourceHolding {
  id: ResourceId;
  /** Copies your connected deposits supply. */
  own: number;
  imported: number;
  exported: number;
  /** Copies in use at home after trade. */
  have: number;
  /** Copies you could export and still keep one. */
  spare: number;
}

export function resourceHolding(state: GameState, civId: string, id: ResourceId): ResourceHolding {
  const own = state.civs.find(c => c.id === civId)?.resources?.[id] ?? 0;
  let imported = 0, exported = 0;
  for (const pair of Object.values(state.diplomacy))
    for (const deal of pair.deals) {
      if (deal.resource !== id || deal.expires <= state.turn) continue;
      if (deal.seller === civId) exported++;
      if (deal.buyer === civId) imported++;
    }
  const have = availableResource(state, civId, id);
  return { id, own, imported, exported, have, spare: Math.max(0, availableResource(state, civId, id, false) - 1) };
}

/** Where you stand on one resource, e.g. "you have 2: 1 spare to trade". */
export function holdingText(h: ResourceHolding): string {
  if (RESOURCES_BY_ID[h.id]!.category === 'bonus') return 'works only for the city on this tile';
  if (h.have < 1) return h.exported ? 'you export your only copy' : 'you have none yet';
  const parts = ['you have ' + h.have + (h.imported ? ' (' + h.imported + ' imported)' : '')];
  parts.push(h.spare ? h.spare + ' spare to trade' : 'one is all you need');
  return parts.join(': ');
}

/** One line for the map: what it is, what it does and where you stand. */
export function resourceSummary(state: GameState, civId: string, id: ResourceId): string {
  const resource = RESOURCES_BY_ID[id]!;
  return resource.name + ' (' + resource.category + ') · ' + resourceUse(id) + ' · ' + holdingText(resourceHolding(state, civId, id));
}

/** Whether a deposit of this resource would give the empire something it lacks. */
export const isNewResource = (state: GameState, civId: string, id: ResourceId) =>
  RESOURCES_BY_ID[id]!.category !== 'bonus' && availableResource(state, civId, id) < 1;

export interface ResourceLedger {
  held: (ResourceHolding & { name: string; category: string; effect: string })[];
  /** Luxuries the empire lacks: each one connected or imported is +1 happiness cap everywhere. */
  missingLuxuries: string[];
  /** Strategic resources the empire has revealed but lacks, with the unlocked units they block. */
  blocked: { name: string; units: string[] }[];
}

export function resourceLedger(state: GameState, civId: string): ResourceLedger {
  const civ = state.civs.find(c => c.id === civId)!;
  const held: ResourceLedger['held'] = [];
  const missingLuxuries: string[] = [];
  const blocked: ResourceLedger['blocked'] = [];
  for (const r of RESOURCE_LIST) {
    if (r.category === 'bonus') continue;
    const h = resourceHolding(state, civId, r.id);
    if (h.own || h.imported) held.push({ ...h, name: r.name, category: r.category, effect: resourceUse(r.id) });
    if (h.have >= 1) continue;
    if (r.category === 'luxury') missingLuxuries.push(r.name);
    else if (!r.revealTech || civ.unlockedTechs.includes(r.revealTech)) {
      const units = UNIT_LIST.filter(u => u.requiredResources.includes(r.id) && (!u.unlockTech || civ.unlockedTechs.includes(u.unlockTech))).map(u => u.name);
      if (units.length) blocked.push({ name: r.name, units });
    }
  }
  return { held, missingLuxuries, blocked };
}
