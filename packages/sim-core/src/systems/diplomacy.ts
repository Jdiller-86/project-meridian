import { victoryProgress, isEliminated } from './victory.js';
import { ESPIONAGE, CIVS_BY_ID, RESOURCE_LIST, RESOURCES_BY_ID, UNITS_BY_ID } from '@meridian/content';
import type { DealSide, DealTerms, GameCommand, SimEvent } from '../commands/types.js';
import type { Civilization, GameState, Relation, ResourceId } from '../state/types.js';
import { getTileIndex } from '../grid/iso.js';
import { canFundAiExpense, isPlayerSeat } from './treasury.js';
import { hasBit, knowsCity, recomputeVisibility } from './visibility.js';

export const TRADE_DURATION = 15;
export const DELEGATION_COST = 10;

export const hasActiveTruce = (pair: Relation, turn: number) =>
  (pair.truceUntil ?? 0) > turn || pair.treaty === true;

export function sharesCityLocations(pair: Relation, turn: number) {
  return pair.met && pair.status !== 'war' && (hasActiveTruce(pair, turn) || pair.status === 'alliance' ||
    (pair.friendshipUntil ?? 0) > turn || pair.deals.some(d => d.expires > turn));
}

export function canOfferAlliance(pair: Relation, turn: number) {
  return pair.status === 'peace' && (pair.denouncedUntil ?? 0) <= turn &&
    ((pair.friendshipUntil ?? 0) > turn || pair.deals.some(d => d.expires > turn));
}

export function newChartTiles(state: GameState, from: Civilization, to: Civilization) {
  let count = 0;
  const tiles = state.map.tiles.length;
  for (let i = 0; i * 32 < tiles; i++) {
    const valid = 0xffffffff >>> Math.max(0, (i + 1) * 32 - tiles);
    let bits = (from.exploredBitset[i] ?? 0) & ~(to.exploredBitset[i] ?? 0) & valid;
    while (bits) { bits &= bits - 1; count++; }
  }
  return count;
}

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
export function surpriseWarReactions(state: GameState, aggressor: string, victim: string) {
  const pact = relation(state, aggressor, victim);
  const betrayal = pact.status === 'alliance' || (pact.friendshipUntil ?? 0) > state.turn;
  return state.civs.flatMap(c => {
    if (c.id === aggressor || c.id === victim || c.templateId === 'barbarians' || isEliminated(state, c) ||
        !relation(state, c.id, aggressor).met) return [];
    const ties = relation(state, c.id, victim);
    if (!ties.met) return [];
    const change = ties.status === 'war' ? 2 : ties.status === 'alliance' || (ties.friendshipUntil ?? 0) > state.turn ? -3 : -1;
    return [{observer:c.id, change:change - Number(betrayal)}];
  });
}

export function relationshipFactors(state: GameState, observer: string, other: string) {
  const leader = state.civs.find((c) => c.id === observer)!;
  const rival = state.civs.find((c) => c.id === other)!;
  const pair = relation(state, observer, other);
  const gift = pair.giftTurns?.[other];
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
    'Captured Spy': (pair.caughtSpiesUntil?.[other] ?? 0) > state.turn ? -ESPIONAGE.grievance : 0,
    'Recent Gift': gift !== undefined && state.turn - gift < TRADE_DURATION ? 2 : 0,
    'Surprise Wars': (pair.warReactions ?? []).reduce((sum, r) => sum + (r.aggressor === other && r.until > state.turn ? r.change : 0), 0),
    'Delegation': pair.delegations?.includes(other) ? 2 : 0,
    'Declared Friendship': (pair.friendshipUntil ?? 0) > state.turn ? 3 : 0,
    'Denunciation': (pair.denouncedUntil ?? 0) > state.turn ? -4 : 0,
    'Military Strength': military(other) < military(observer) * 0.5 ? -2 : 0,
    'Peace Treaty / Shared War': hasActiveTruce(pair, state.turn) || pair.status === 'alliance' || sharedWar ? 2 : 0,
    'Victory Threat': threat ? -3 : 0,
    'Past War':
      pair.pastWarTurn === undefined
        ? 0
        : Math.min(0, -4 + Math.floor((state.turn - pair.pastWarTurn) / 15)),
  };
}

// Alliances are accepted by the receiving court, so both the AI and the command
// handler must evaluate the target's opinion, not the initiator's.
export function canFormAlliance(state: GameState, from: string, to: string) {
  const pair = relation(state, from, to);
  const targetOpinion = Object.values(relationshipFactors(state, to, from)).reduce((a, b) => a + b, 0);
  return canOfferAlliance(pair, state.turn) &&
    (targetOpinion >= 1 || (pair.friendshipUntil ?? 0) > state.turn);
}

function earnsGoodwill({ offer, request }: DealTerms, chartTiles: number) {
  return !request.gold && !request.charts && !request.resources.length &&
    (offer.resources.length > 0 || offer.gold >= 5 || chartTiles >= 24);
}

// Shared hard legality validator for direct deals, bilateral proposals, and bilateral acceptances.
export function validateDealTerms(state: GameState, from: string, to: string, terms?: DealTerms): string | undefined {
  if (!terms || !terms.offer || !terms.request) return 'Choose gold, charts or a resource to begin.';
  const { offer, request } = terms;
  const source = state.civs.find(c => c.id === from), target = state.civs.find(c => c.id === to);
  const pair = relation(state, from, to);
  if (!source || !target || from === to || !pair.met || isEliminated(state, source) || isEliminated(state, target))
    return 'Establish contact with a living civilization.';
  if (pair.status === 'war') return 'Make peace before opening trade.';
  const valid = (side: DealSide, owner: string, treasury: number) =>
    side && (side.charts === undefined || typeof side.charts === 'boolean') &&
    Number.isSafeInteger(side.gold) && side.gold >= 0 && side.gold <= treasury &&
    Array.isArray(side.resources) && new Set(side.resources).size === side.resources.length &&
    side.resources.every(id => Object.hasOwn(RESOURCES_BY_ID, id) && RESOURCES_BY_ID[id]!.category !== 'bonus' &&
      availableResource(state, owner, id, false) >= 1);
  if (!valid(offer, from, source.gold) || !valid(request, to, target.gold))
    return 'Each court can offer only its available gold and connected resources.';
  if ((offer.gold && request.gold) || offer.resources.some(id => request.resources.includes(id)))
    return 'Place each item on only one side of the table.';
  if (!offer.gold && !request.gold && !offer.resources.length && !request.resources.length && !offer.charts && !request.charts)
    return 'Choose gold, charts or a resource to begin.';
  const givingTiles = offer.charts ? newChartTiles(state, source, target) : 0;
  const askingTiles = request.charts ? newChartTiles(state, target, source) : 0;
  if ((offer.charts && !givingTiles) || (request.charts && !askingTiles))
    return 'These charts contain no new territory for their recipient.';
}

// Both the negotiating table and the command handler use the receiving court's valuation.
export function assessDeal(state: GameState, from: string, to: string, { offer, request }: DealTerms) {
  const refuse = (reason: string, shortfall = 0) => ({ accepted: false, reason, shortfall });
  const invalid = validateDealTerms(state, from, to, { offer, request });
  if (invalid) return refuse(invalid);
  const source = state.civs.find(c => c.id === from)!, target = state.civs.find(c => c.id === to)!;
  if (!canFundAiExpense(state, target, request.gold))
    return refuse('The court is holding that gold for the World Bank.');
  const givingTiles = offer.charts ? newChartTiles(state, source, target) : 0;
  const askingTiles = request.charts ? newChartTiles(state, target, source) : 0;
  const chartPrice = (tiles: number) => Math.min(12, Math.ceil(tiles / 8));

  if (request.resources.some(id => RESOURCES_BY_ID[id]?.category === 'strategic' && availableResource(state, to, id, false) <= 1)) {
    return refuse('The court will not part with its last strategic supply.');
  }
  const valueFor = (id: ResourceId, needed: boolean) => {
    const strategic = RESOURCES_BY_ID[id]?.category === 'strategic';
    if (!needed) return 3;
    return strategic ? 14 : 10;
  };
  const askPrice = (id: ResourceId) => {
    const strategic = RESOURCES_BY_ID[id]?.category === 'strategic';
    const spare = availableResource(state, to, id, false) > 1;
    return strategic ? 18 : spare ? 12 : 24;
  };
  const giving = offer.resources.reduce((sum, id) =>
    sum + valueFor(id, availableResource(state, to, id) === 0), offer.gold + chartPrice(givingTiles));
  const asking = request.resources.reduce((sum, id) =>
    sum + askPrice(id), request.gold + chartPrice(askingTiles));
  const opinion = Object.values(relationshipFactors(state, to, from)).reduce((a, b) => a + b, 0);
  const premium = asking ? Math.min(4, Math.max(0, -opinion)) : 0;
  const shortfall = asking + premium - giving;
  if (shortfall > 0) {
    const reason = premium ? 'Distrust raises this court’s price.' :
      request.resources.some(id => availableResource(state, to, id) === 1) ? 'This would cost the court its last supply.' :
      offer.resources.some(id => availableResource(state, to, id) > 0) ? 'The court already has some of the goods you offer.' :
      'The court wants more in return.';
    return refuse(reason, shortfall);
  }
  const reason = asking ? 'The court will accept these terms.' : 'The court will accept your gift.';
  const goodwill = earnsGoodwill({ offer, request }, givingTiles) ? ' Goodwill lasts ' + TRADE_DURATION + ' turns.' : '';
  return { accepted: true, reason: reason + goodwill, shortfall: 0 };
}

// A merchant first offers spare goods the other court lacks. Quote against the
// same price used to ratify the deal so the draft is immediately actionable.
export function merchantOffer(state: GameState, source: Civilization, target: Civilization): DealTerms | undefined {
  const spare = (a: Civilization, b: Civilization) => RESOURCE_LIST.find(r => r.category !== 'bonus' &&
    availableResource(state, a.id, r.id, false) > 1 && availableResource(state, b.id, r.id) === 0)?.id;
  const sale = spare(source, target), purchase = spare(target, source);
  if (!sale && !purchase) return;
  const terms = { offer: { gold: 0, resources: sale ? [sale] : [] }, request: { gold: sale && !purchase ? Math.min(8, Math.floor(target.gold)) : 0, resources: purchase ? [purchase] : [] } };
  const quote = assessDeal(state, source.id, target.id, terms);
  if (quote.shortfall) {
    if (purchase) terms.offer.gold = quote.shortfall;
    else terms.request.gold = Math.max(0, terms.request.gold - quote.shortfall);
  }
  if ((purchase || terms.request.gold) && assessDeal(state, source.id, target.id, terms).accepted) return terms;
}

export type CourtAction = 'SEND_DELEGATION' | 'DECLARE_FRIENDSHIP' | 'DENOUNCE';
export function courtActionBlock(state: GameState, from: string, to: string, action: CourtAction): string | undefined {
  const pair = relation(state, from, to);
  if (!pair.met || pair.status === 'war') return 'Requires peaceful contact.';
  const friends = (pair.friendshipUntil ?? 0) > state.turn;
  const denounced = (pair.denouncedUntil ?? 0) > state.turn;
  if (action === 'DENOUNCE') {
    if (friends || pair.status === 'alliance') return 'Your pact prevents denunciation.';
    if (denounced) return 'Denunciation ends on turn ' + pair.denouncedUntil + '.';
  } else if (denounced) return 'Denunciation ends on turn ' + pair.denouncedUntil + '.';
  else if (action === 'SEND_DELEGATION') {
    if (pair.delegations?.includes(from)) return 'Your delegation is in residence.';
    if (state.civs.find(c => c.id === from)!.gold < DELEGATION_COST) return 'Requires ' + DELEGATION_COST + ' gold.';
  } else {
    if (pair.status === 'alliance') return 'You are already allies.';
    if (friends) return 'Friendship ends on turn ' + pair.friendshipUntil + '.';
    if (Object.values(relationshipFactors(state, to, from)).reduce((a,b) => a+b, 0) < 1) return 'Requires a favorable relationship (+1).';
  }
}

export function peaceBlock(state: GameState, civId: string, targetCivId: string): string | undefined {
  const pair = relation(state, civId, targetCivId);
  if (pair.status !== 'war') return 'Already at peace';
  const source = state.civs.find(c => c.id === civId);
  const rival = state.civs.find(c => c.id === targetCivId);
  if (source && rival && isPlayerSeat(state, source) && !isPlayerSeat(state, rival)) {
    const duration = state.turn - (pair.pastWarTurn ?? 0);
    const sourceCities = Object.values(state.cities).filter(c => c.ownerCivId === civId).length;
    const rivalCities = Object.values(state.cities).filter(c => c.ownerCivId === targetCivId).length;
    if (duration < 5 && (rivalCities > 1 || rivalCities >= sourceCities)) {
      return 'The rival court refuses peace so soon after hostilities began.';
    }
  }
}

export function resolveDiplomacy(
  state: GameState,
  cmd: Extract<GameCommand, { targetCivId: string }>,
  surpriseAttack = false,
  acceptedBilateral = false,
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
  const source = state.civs.find(c => c.id === civId)!;
  if (
    !acceptedBilateral &&
    isPlayerSeat(state, rival) &&
    (cmd.type === 'DECLARE_FRIENDSHIP' || cmd.type === 'OFFER_PEACE' || cmd.type === 'OFFER_ALLIANCE' || cmd.type === 'TRADE_DEAL')
  ) {
    return reject('Requires acceptance from the other player.');
  }
  const wasSharing = sharesCityLocations(pair, state.turn);
  let signedTerms: DealTerms | undefined;
  if (cmd.type === 'SEND_DELEGATION' || cmd.type === 'DECLARE_FRIENDSHIP' || cmd.type === 'DENOUNCE') {
    if (acceptedBilateral && cmd.type === 'DECLARE_FRIENDSHIP') {
      if (pair.status !== 'peace' || (pair.denouncedUntil ?? 0) > state.turn || (pair.friendshipUntil ?? 0) > state.turn)
        return reject('Friendship cannot be signed right now.');
    } else {
      const blocked = courtActionBlock(state, civId, targetCivId, cmd.type);
      if (blocked) return reject(blocked);
    }
    if (cmd.type === 'SEND_DELEGATION') {
      source.gold -= DELEGATION_COST;
      pair.delegations = [...(pair.delegations ?? []), civId];
    } else if (cmd.type === 'DENOUNCE') pair.denouncedUntil = state.turn + TRADE_DURATION;
    else pair.friendshipUntil = state.turn + TRADE_DURATION;
  } else if (cmd.type === 'DECLARE_WAR') {
    if (pair.status === 'war') return reject('Already at war');
    if (!surpriseAttack && (pair.friendshipUntil ?? 0) > state.turn) return reject('Your friendship prevents war until turn ' + pair.friendshipUntil + '.');
    const brokeTruce = hasActiveTruce(pair, state.turn);
    if (surpriseAttack) {
      for (const {observer, change} of surpriseWarReactions(state, civId, targetCivId)) {
        const witness = relation(state, observer, civId);
        witness.warReactions = [...(witness.warReactions ?? []).filter(r => r.until > state.turn &&
          (r.aggressor !== civId || r.victim !== targetCivId)), {aggressor:civId, victim:targetCivId, change, until:state.turn + TRADE_DURATION}];
      }
    } else {
      // Formal wars draw diplomatic concern from met third parties (-4 if breaking an active truce, else -2).
      const penalty = brokeTruce ? -4 : -2;
      for (const other of state.civs) {
        if (other.id === civId || other.id === targetCivId || other.templateId === 'barbarians' || isEliminated(state, other)) continue;
        if (!relation(state, other.id, civId).met || atWar(state, other.id, targetCivId)) continue;
        const witness = relation(state, other.id, civId);
        witness.warReactions = [...(witness.warReactions ?? []).filter(r => r.until > state.turn &&
          (r.aggressor !== civId || r.victim !== targetCivId)), {aggressor:civId, victim:targetCivId, change:penalty, until:state.turn + TRADE_DURATION}];
      }
    }
    delete pair.friendshipUntil;
    delete pair.truceUntil;
    pair.status = 'war';
    pair.treaty = false;
    pair.pastWarTurn = state.turn;
    pair.deals = [];
    delete pair.delegations;
    if (state.pendingOffers?.length) {
      state.pendingOffers = state.pendingOffers.filter(
        (o) =>
          !((o.fromCivId === civId && o.toCivId === targetCivId) ||
            (o.fromCivId === targetCivId && o.toCivId === civId)),
      );
    }
  } else if (cmd.type === 'OFFER_PEACE') {
    if (!acceptedBilateral) {
      const blocked = peaceBlock(state, civId, targetCivId);
      if (blocked) return reject(blocked);
    } else if (pair.status !== 'war') {
      return reject('Already at peace');
    }
    pair.status = 'peace';
    pair.truceUntil = state.turn + 10;
    delete pair.treaty;
  } else if (cmd.type === 'OFFER_ALLIANCE') {
    if (!canOfferAlliance(pair, state.turn))
      return reject('Requires friendship or an active supply agreement, and no current denunciation.');
    if (!acceptedBilateral && !canFormAlliance(state, civId, targetCivId))
      return reject('Requires a favorable relationship (+1) to form an alliance.');
    pair.status = 'alliance';
  } else if (cmd.type === 'TRADE_DEAL') {
    let terms: DealTerms;
    if ('buy' in cmd) {
      if (!(cmd.gold >= 1)) return reject('Enter a positive gold price.');
      const payment = { gold: cmd.gold, resources: [] };
      const goods = { gold: 0, resources: [cmd.resource] };
      terms = cmd.buy ? { offer: payment, request: goods } : { offer: goods, request: payment };
    } else terms = { offer: cmd.offer, request: cmd.request };
    if (acceptedBilateral) {
      const invalid = validateDealTerms(state, civId, targetCivId, terms);
      if (invalid) return reject(invalid);
    } else {
      const assessment = assessDeal(state, civId, targetCivId, terms);
      if (!assessment.accepted) return reject(assessment.reason);
    }
    const { offer, request } = terms;
    source.gold += request.gold - offer.gold;
    rival.gold += offer.gold - request.gold;
    const singleResource = offer.resources.length + request.resources.length === 1;
    function supply(side: DealSide, seller: string, buyer: string, payment: number) {
      for (const resource of side.resources) pair.deals.push({
        resource, seller, buyer, gold: singleResource ? payment : 0, expires: state.turn + TRADE_DURATION,
      });
    }
    supply(offer, civId, targetCivId, request.gold);
    supply(request, targetCivId, civId, offer.gold);
    if (earnsGoodwill(terms, offer.charts ? newChartTiles(state, source, rival) : 0))
      pair.giftTurns = { ...pair.giftTurns, [civId]: state.turn };
    if (offer.charts || request.charts) {
      for (const city of Object.values(state.cities)) {
        if (!city.seenBy) continue;
        if (offer.charts && knowsCity(source, city, state.map.width) && !city.seenBy.includes(rival.id))
          city.seenBy = [...city.seenBy, rival.id];
        if (request.charts && knowsCity(rival, city, state.map.width) && !city.seenBy.includes(source.id))
          city.seenBy = [...city.seenBy, source.id];
      }
      for (let i = 0; i * 32 < state.map.tiles.length; i++) {
        const combined = (source.exploredBitset[i] ?? 0) | (rival.exploredBitset[i] ?? 0);
        if (offer.charts) rival.exploredBitset[i] = combined;
        if (request.charts) source.exploredBitset[i] = combined;
      }
    }
    signedTerms = terms;
  }
  if (wasSharing !== sharesCityLocations(pair, state.turn)) {
    recomputeVisibility(state, civId);
    recomputeVisibility(state, targetCivId);
  }
  return { type: 'DIPLOMACY_CHANGED', action: cmd.type, civId, targetCivId, ...(signedTerms && {terms:signedTerms}) };
}
