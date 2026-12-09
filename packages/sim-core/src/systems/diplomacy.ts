import { aimPeaceBlock, PEACE_TRUCE_TURNS, sameWarAim, settleWarAim, warAimOptions } from './warAims.js';
import { victoryProgress, isEliminated, CULTURAL_TARGET } from './victory.js';
import { BALANCE, ESPIONAGE, CIVS_BY_ID, RESOURCE_LIST, RESOURCES_BY_ID, UNITS_BY_ID } from '@meridian/content';
import type { DealSide, DealTerms, GameCommand, SimEvent } from '../commands/types.js';
import type { Civilization, DiplomaticMemory, GameState, GridCoord, Relation, ResourceId, WarAim } from '../state/types.js';
import { getNeighbors8, getTileIndex } from '../grid/iso.js';
import { canFundAiExpense, isPlayerSeat } from './treasury.js';
import { branchPrice, branchState, economicClock, hasWorldBank, standingTarget } from './standing.js';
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
export function isEmbargoed(state: GameState, a: string, b: string): boolean {
  if (a === b) return false;
  const pair = relation(state, a, b);
  return (pair.embargoes?.[a] ?? 0) > state.turn || (pair.embargoes?.[b] ?? 0) > state.turn;
}
export function activeEmbargoesAgainst(state: GameState, civId: string): number {
  let count = 0;
  for (const other of state.civs) {
    if (other.id === civId || other.templateId === 'barbarians' || isEliminated(state, other)) continue;
    const pair = relation(state, civId, other.id);
    if ((pair.embargoes?.[other.id] ?? 0) > state.turn) count++;
  }
  return count;
}
export function embargoBlock(state: GameState, civId: string, targetCivId: string): string | undefined {
  if (civId === targetCivId) return 'Cannot embargo yourself.';
  const actor = state.civs.find(c => c.id === civId);
  const target = state.civs.find(c => c.id === targetCivId);
  if (!actor || !target || actor.templateId === 'barbarians' || target.templateId === 'barbarians' ||
      isEliminated(state, actor) || isEliminated(state, target)) return 'Invalid embargo target.';
  const pair = relation(state, civId, targetCivId);
  if (!pair.met) return 'You have not met this civilization.';
  if (pair.status === 'war') return 'Trade is already severed by war.';
  if (pair.status === 'alliance') return 'Break your alliance before imposing an embargo.';
  if ((pair.embargoes?.[civId] ?? 0) > state.turn) return 'An embargo is already in effect.';
}
export function resolveEmbargo(state: GameState, civId: string, targetCivId: string): SimEvent[] {
  const reason = embargoBlock(state, civId, targetCivId);
  if (reason) return [{ type: 'COMMAND_REJECTED', commandType: 'EMBARGO', reason }];
  const key = pairKey(civId, targetCivId);
  const pair = (state.diplomacy[key] ??= relation(state, civId, targetCivId));
  const untilTurn = state.turn + BALANCE.embargo.durationTurns;
  pair.embargoes = { ...pair.embargoes, [civId]: untilTurn };
  pair.deals = [];
  remember(state, targetCivId, civId, 'embargoed', -3, BALANCE.embargo.durationTurns);
  const events: SimEvent[] = [{ type: 'EMBARGO_DECLARED', civId, targetCivId, untilTurn }];
  const opening = pair.branches?.[targetCivId];
  if (opening?.status === 'opening' && opening.readyTurn !== undefined) {
    const cap = BALANCE.branch.maxDelayTurns;
    const delay = Math.min(BALANCE.branch.embargoDelayTurns, cap - (opening.delayTotal ?? 0));
    if (delay > 0) {
      opening.readyTurn += delay;
      opening.delayTotal = (opening.delayTotal ?? 0) + delay;
      events.push({ type: 'BRANCH_DELAYED', civId: targetCivId, targetCivId: civId, newTurn: opening.readyTurn });
    }
  }
  return events;
}

export function branchBlock(state: GameState, civId: string, targetCivId: string): string | undefined {
  if (civId === targetCivId) return 'Cannot open a branch in your own capital.';
  const actor = state.civs.find((c) => c.id === civId);
  const target = state.civs.find((c) => c.id === targetCivId);
  if (!actor || !target || actor.templateId === 'barbarians' || target.templateId === 'barbarians' ||
      isEliminated(state, actor) || isEliminated(state, target)) return 'Invalid branch target.';
  if (!hasWorldBank(state, civId)) return 'Charter the World Bank in your capital first.';
  const pair = relation(state, civId, targetCivId);
  if (!pair.met) return 'You have not met this civilization.';
  if (pair.status === 'war') return 'Make peace before opening a branch.';
  const existing = pair.branches?.[civId];
  if (existing?.status === 'open') return 'A World Bank branch is already open here.';
  if (existing?.status === 'opening') return 'A World Bank branch is already opening here.';
  if ((pair.branchExpelledUntil?.[civId] ?? 0) > state.turn) {
    return 'Expelled recently; may reopen on turn ' + pair.branchExpelledUntil![civId] + '.';
  }
  const cost = branchPrice(state, civId, targetCivId);
  if (actor.gold < cost) return `Need ${cost} gold to open a branch (have ${Math.floor(actor.gold)}).`;
}

export function resolveOpenBranch(state: GameState, civId: string, targetCivId: string): SimEvent[] {
  const reason = branchBlock(state, civId, targetCivId);
  if (reason) return [{ type: 'COMMAND_REJECTED', commandType: 'OPEN_BRANCH', reason }];
  const actor = state.civs.find((c) => c.id === civId)!;
  const cost = branchPrice(state, civId, targetCivId);
  actor.gold -= cost;
  const key = pairKey(civId, targetCivId);
  const pair = (state.diplomacy[key] ??= relation(state, civId, targetCivId));
  const readyTurn = state.turn + BALANCE.branch.openTurns;
  pair.branches = { ...pair.branches, [civId]: { status: 'opening', readyTurn } };
  return [
    { type: 'BRANCH_OPENING', civId, targetCivId, costGold: cost, readyTurn },
    { type: 'GLOBAL_ALERT', civId, project: 'world_bank_branch', turn: readyTurn, targetCivId },
  ];
}

export function closeBranchBlock(state: GameState, civId: string, targetCivId: string): string | undefined {
  if (civId === targetCivId) return 'Invalid branch owner.';
  const host = state.civs.find((c) => c.id === civId);
  const owner = state.civs.find((c) => c.id === targetCivId);
  if (!host || !owner || host.templateId === 'barbarians' || owner.templateId === 'barbarians' ||
      isEliminated(state, host) || isEliminated(state, owner)) return 'Invalid branch target.';
  const pair = relation(state, civId, targetCivId);
  if (pair.status === 'alliance') return 'Cannot expel an ally’s World Bank branch.';
  const existing = pair.branches?.[targetCivId];
  if (!existing) return 'No World Bank branch from this court is present.';
  if (existing.status === 'open') return 'Established World Bank branches cannot be expelled.';
  if (pair.branchExpelledUntil?.[targetCivId] !== undefined) return 'This court has already expelled one of this civilization’s branches.';
}

export function resolveCloseBranch(state: GameState, civId: string, targetCivId: string): SimEvent {
  const reason = closeBranchBlock(state, civId, targetCivId);
  if (reason) return { type: 'COMMAND_REJECTED', commandType: 'CLOSE_BRANCH', reason };
  const key = pairKey(civId, targetCivId);
  const pair = (state.diplomacy[key] ??= relation(state, civId, targetCivId));
  delete pair.branches![targetCivId];
  if (Object.keys(pair.branches!).length === 0) delete pair.branches;
  pair.branchExpelledUntil = { ...pair.branchExpelledUntil, [targetCivId]: state.turn + BALANCE.branch.expelCooldownTurns };
  const opinion = Object.values(relationshipFactors(state, targetCivId, civId)).reduce((a, b) => a + b, 0);
  const penalty = -Math.min(5, 3 + Math.max(0, Math.floor(opinion / 3)));
  remember(state, targetCivId, civId, 'expelled_branch', penalty, BALANCE.branch.expelCooldownTurns + 10);
  for (const third of state.civs) {
    if (third.id === civId || third.id === targetCivId || third.templateId === 'barbarians' || isEliminated(state, third)) continue;
    if (branchState(state, third.id, civId)) {
      remember(state, third.id, civId, 'expelled_branch', -2, BALANCE.branch.expelCooldownTurns + 5);
    }
  }
  return { type: 'BRANCH_CLOSED', civId: targetCivId, targetCivId: civId, reason: 'expelled' };
}
export function vetoUnBlock(state: GameState, civId: string, targetCivId: string): string | undefined {
  if (civId === targetCivId) return 'Cannot veto your own assembly.';
  const actor = state.civs.find(c => c.id === civId);
  const target = state.civs.find(c => c.id === targetCivId);
  if (!actor || !target || actor.templateId === 'barbarians' || target.templateId === 'barbarians' ||
      isEliminated(state, actor) || isEliminated(state, target)) return 'Invalid UN veto target.';
  const pair = relation(state, civId, targetCivId);
  if (!pair.met) return 'You have not met this civilization.';
  if (pair.status === 'alliance') return 'Cannot veto an allied court.';
  if (target.unAssemblyTurn === undefined) return 'No UN Assembly vote is in session.';
  if ((target.unVetoDelayTotal ?? 0) >= BALANCE.culture.maxVetoDelayTurns) return 'The UN Assembly cannot be delayed any further.';
  if ((pair.vetoedUntil?.[civId] ?? 0) > state.turn) return 'Your court already vetoed this session.';
  const hasPartner = state.civs.some(c => c.id !== civId && c.id !== targetCivId && c.templateId !== 'barbarians' &&
    !isEliminated(state, c) && relation(state, civId, c.id).status === 'alliance');
  if (!hasPartner) return 'A UN veto requires an allied court to second the motion.';
}
export function resolveVetoUn(state: GameState, civId: string, targetCivId: string): SimEvent {
  const reason = vetoUnBlock(state, civId, targetCivId);
  if (reason) return { type: 'COMMAND_REJECTED', commandType: 'VETO_UN', reason };
  const target = state.civs.find(c => c.id === targetCivId)!;
  const key = pairKey(civId, targetCivId);
  const pair = (state.diplomacy[key] ??= relation(state, civId, targetCivId));
  const delay = Math.min(BALANCE.culture.vetoDelayTurns, BALANCE.culture.maxVetoDelayTurns - (target.unVetoDelayTotal ?? 0));
  target.unAssemblyTurn = (target.unAssemblyTurn ?? state.turn) + delay;
  target.unVetoDelayTotal = (target.unVetoDelayTotal ?? 0) + delay;
  pair.vetoedUntil = { ...pair.vetoedUntil, [civId]: state.turn + Math.max(1, BALANCE.culture.assemblyTurns) };
  remember(state, targetCivId, civId, 'vetoed_un', -3, 15);
  return { type: 'UN_VETOED', civId, targetCivId, newTurn: target.unAssemblyTurn };
}
export function updateContacts(state: GameState): void {
  const courts = state.civs.filter(c => c.templateId !== 'barbarians');
  let actors: {ownerCivId: string; pos: GridCoord}[] | undefined;
  for (const civ of courts) {
    const unknown = new Set(courts.filter(other => other !== civ &&
      !state.diplomacy[pairKey(civ.id, other.id)]?.met).map(other => other.id));
    if (!unknown.size) continue;
    function meet(owner: string, index: number) {
      if (!unknown.has(owner) || !hasBit(civ.visibleBitset, index)) return;
      const key = pairKey(civ.id, owner);
      const pair = (state.diplomacy[key] ??= relation(state, civ.id, owner));
      pair.met = true;
      unknown.delete(owner);
    }
    actors ??= [...Object.values(state.cities), ...Object.values(state.units)];
    for (const actor of actors)
      meet(actor.ownerCivId, getTileIndex(actor.pos.x, actor.pos.y, state.map.width));
    // Empty visibility words cover 32 tiles where this court cannot make contact.
    for (let word = 0; word < civ.visibleBitset.length && unknown.size; word++) {
      if (!civ.visibleBitset[word]) continue;
      const end = Math.min((word + 1) * 32, state.map.tiles.length);
      for (let i = word * 32; i < end; i++) {
        const owner = state.map.tiles[i]!.ownerCivId;
        if (owner) meet(owner, i);
      }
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

/** Fog-honest check: is `candidate` visibly running away with the game from `observer`'s perspective? */
export function isRunawayLeader(state: GameState, observer: Civilization, candidate: Civilization): boolean {
  if (observer.id === candidate.id || candidate.templateId === 'barbarians' || isEliminated(state, candidate)) return false;
  if (!relation(state, observer.id, candidate.id).met) return false;
  const clock = economicClock(state, candidate.id);
  const publicClock = candidate.arrivalTurn !== undefined || candidate.unAssemblyTurn !== undefined ||
    (clock !== undefined && clock.remaining <= 2);
  const threat = publicClock || (hasCourtIntel(state, observer, candidate) && isVictoryThreat(state, candidate, observer));
  if (!threat) return false;
  // Don't treat a rival as a runaway if observer itself is already on a public clock or ahead.
  const obsClock = observer.arrivalTurn !== undefined || observer.unAssemblyTurn !== undefined;
  return !obsClock || publicClock;
}

function agendaFactor(state: GameState, observer: Civilization, other: Civilization): number {
  const agenda = CIVS_BY_ID[observer.templateId]?.agenda;
  if (!agenda) return 0;
  const pair = relation(state, observer.id, other.id);
  const ourPower = civPower(state, observer.id);
  const theirPower = knownPower(state, observer, other);
  const intel = hasCourtIntel(state, observer, other);
  const isWarmonger = (pair.warReactions ?? []).some(r => r.aggressor === other.id && r.until > state.turn && r.change < 0) ||
    Object.values(state.diplomacy).some(p => p.status === 'war' && p.aggressor === other.id);
  let delta = 0;
  if (agenda.like === 'strength' && state.turn >= 20 && theirPower >= ourPower * 0.9 && ourPower > 0) delta += 2;
  else if (agenda.like === 'peace' && state.turn >= 20 && !isWarmonger && pair.status !== 'war') delta += 1;
  else if (agenda.like === 'science' && intel && other.unlockedTechs.length >= observer.unlockedTechs.length) delta += 1;
  else if (agenda.like === 'trade' && pair.deals.some(d => d.expires > state.turn)) delta += 2;

  if (agenda.dislike === 'weakness' && state.turn >= 20 && theirPower < ourPower * 0.6 && ourPower > 0) delta -= 2;
  else if (agenda.dislike === 'culture_rival' && intel && other.culturalMilestones >= observer.culturalMilestones && other.culturalMilestones >= 4) delta -= 2;
  else if (agenda.dislike === 'warmonger' && isWarmonger) delta -= 2;
  else if (agenda.dislike === 'embargo' && isEmbargoed(state, observer.id, other.id)) delta -= 2;
  return delta;
}

export function relationshipFactors(state: GameState, observer: string, other: string) {
  const leader = state.civs.find((c) => c.id === observer)!;
  const rival = state.civs.find((c) => c.id === other)!;
  const pair = relation(state, observer, other);
  const gift = pair.giftTurns?.[other];
  const threat = isVictoryThreat(state, rival, leader);
  const runaway = isRunawayLeader(state, leader, rival);
  const sharedThreat = !runaway && pair.status !== 'war' && state.civs.some(
    (c) => c.id !== observer && c.id !== other && isRunawayLeader(state, leader, c) && relation(state, other, c.id).met,
  );
  const sharedWar = state.civs.some(
    (c) =>
      c.templateId !== 'barbarians' && atWar(state, observer, c.id) && atWar(state, other, c.id) && !isEliminated(state, c),
  );
  return {
    'Base Personality': CIVS_BY_ID[leader.templateId]?.personality.base ?? 0,
    'Leader Agenda': agendaFactor(state, leader, rival),
    'Close Borders Tension': -Math.floor(pair.contested / 4),
    'Active Trade': pair.deals.some((d) => d.expires > state.turn) ? 2 : 0,
    'Captured Spy': (pair.caughtSpiesUntil?.[other] ?? 0) > state.turn ? -ESPIONAGE.grievance : 0,
    'Recent Gift': gift !== undefined && state.turn - gift < TRADE_DURATION ? 2 : 0,
    'Surprise Wars': (pair.warReactions ?? []).reduce((sum, r) => sum + (r.aggressor === other && r.until > state.turn ? r.change : 0), 0),
    'Delegation': pair.delegations?.includes(other) ? 2 : 0,
    'Declared Friendship': (pair.friendshipUntil ?? 0) > state.turn ? 3 : 0,
    'Denunciation': (pair.denouncedUntil ?? 0) > state.turn ? -4 : 0,
    // Judged from the troops the court has seen and the garrisons its charted towns imply.
    'Military Strength': knownPower(state, leader, rival) < civPower(state, observer) * 0.5 ? -2 : 0,
    'Peace Treaty / Shared War': hasActiveTruce(pair, state.turn) || pair.status === 'alliance' || sharedWar ? 2 : 0,
    'Shared Threat': sharedThreat ? BALANCE.coalition.rivalOpinionBonus : 0,
    'Runaway Leader': runaway ? -BALANCE.coalition.leaderOpinionPenalty : 0,
    'Victory Threat': threat ? -3 : 0,
    'Past War':
      pair.pastWarTurn === undefined
        ? 0
        : Math.min(0, -4 + Math.floor((state.turn - pair.pastWarTurn) / 15)),
    'Declared War on Us': declaredWarGrievance(state, pair, observer, other),
    'Holds Our Cities': -Math.min(BALANCE.memory.capturedCityCap,
      BALANCE.memory.capturedCityPenalty * heldFoundedCities(state, observer, other)),
    'Past Dealings': (pair.memories?.[observer] ?? []).reduce((sum, m) => sum + (m.until > state.turn ? m.change : 0), 0),
  };
}

/** Cities founded by `founder` that `holder` now controls: the root of revanchism. */
export function heldFoundedCities(state: GameState, founder: string, holder: string): number {
  const template = state.civs.find(c => c.id === founder)?.templateId;
  if (!template) return 0;
  const prefix = 'city_' + template + '_';
  return Object.values(state.cities).filter(c => c.ownerCivId === holder && c.id.startsWith(prefix)).length;
}

function declaredWarGrievance(state: GameState, pair: Relation, observer: string, other: string): number {
  if (pair.aggressor !== other || pair.pastWarTurn === undefined) return 0;
  const age = state.turn - pair.pastWarTurn;
  const {declaredWarTurns, declaredWarPenalty} = BALANCE.memory;
  if (age >= declaredWarTurns) return 0;
  return -Math.ceil(declaredWarPenalty * (1 - age / declaredWarTurns));
}

/** Record a timed grievance or favour that `holder` keeps about `about`. */
export function remember(state: GameState, holder: string, about: string, kind: DiplomaticMemory['kind'], change: number, turns: number) {
  const key = pairKey(holder, about);
  const pair = (state.diplomacy[key] ??= relation(state, holder, about));
  const kept = (pair.memories?.[holder] ?? []).filter(m => m.until > state.turn && m.kind !== kind);
  pair.memories = { ...pair.memories, [holder]: [...kept, { kind, change, until: state.turn + turns }] };
}

/** Military strength weighted by unit health; the measure both AI war planning and peace talks use. */
export function civPower(state: GameState, civId: string, observer?: Civilization): number {
  let sum = 0;
  for (const u of Object.values(state.units)) {
    if (u.ownerCivId !== civId || u.transportId) continue;
    if (observer && observer.id !== civId && !hasBit(observer.visibleBitset, getTileIndex(u.pos.x, u.pos.y, state.map.width))) continue;
    const def = UNITS_BY_ID[u.typeId];
    if (!def || def.attack <= 0) continue;
    const health = 0.5 + 0.5 * (u.hp / u.maxHp);
    sum += (def.attack + def.defense) * (u.isArmy ? BALANCE.combat.armyMultiplier * 1.2 : 1) * health;
  }
  return sum;
}

/** A charted town can field at least a plausible garrison. Estimate the strength
 * of one conventional land unit from the observer's forces. Recruiting more of
 * the same unit tells the observer nothing new about a foreign army. */
export function knownPower(state: GameState, observer: Civilization, subject: Civilization) {
  if (observer.id === subject.id) return civPower(state, observer.id);
  const visiblePower = civPower(state, subject.id, observer);
  const charted = Object.values(state.cities).filter(c => c.ownerCivId === subject.id && knowsCity(observer, c, state.map.width));
  if (!charted.length) return Math.max(visiblePower, civPower(state, observer.id));
  let strength = 0, count = 0;
  for (const unit of Object.values(state.units)) {
    if (unit.ownerCivId !== observer.id) continue;
    const def = UNITS_BY_ID[unit.typeId];
    if (!def || def.domain !== 'land' || def.attack <= 0) continue;
    strength += def.attack + def.defense;
    count++;
  }
  const garrison = count ? strength / count : UNITS_BY_ID.warrior!.attack + UNITS_BY_ID.warrior!.defense;
  const { width, height } = state.map;
  const visible = (pos: { x: number; y: number }) => hasBit(observer.visibleBitset, getTileIndex(pos.x, pos.y, width));
  let reserve = 0;
  for (const city of charted) {
    if (!visible(city.pos)) reserve += garrison;
    // A treaty shows the city center. Its approaches can still hide a field unit.
    const approaches = getNeighbors8(city.pos, width, height);
    reserve += garrison * approaches.filter(p => !visible(p)).length / approaches.length;
  }
  return visiblePower + reserve;
}

/** Power of a civ plus every ally that would be drawn into a war on its behalf, as `observer` can judge it. */
export function coalitionPower(state: GameState, civId: string, excluding?: string, observer?: Civilization): number {
  const power = (id: string) => observer ? knownPower(state, observer, state.civs.find(c => c.id === id)!) : civPower(state, id);
  let total = power(civId);
  for (const other of state.civs) {
    if (other.id === civId || other.id === excluding || other.templateId === 'barbarians' || isEliminated(state, other)) continue;
    if (relation(state, civId, other.id).status === 'alliance') total += 0.6 * power(other.id);
  }
  return total;
}

export function recordWarScore(state: GameState, winner: string, loser: string, points: number) {
  if (winner === loser || winner === 'civ_barbarians' || loser === 'civ_barbarians') return;
  const key = pairKey(winner, loser);
  const pair = state.diplomacy[key];
  if (!pair || pair.status !== 'war') return;
  pair.warScore = { ...pair.warScore, [winner]: (pair.warScore?.[winner] ?? 0) + points };
}

/**
 * Whether the observer can read a court's treasury and milestone count: only an envoy in
 * residence (a delegation) or an alliance opens the books. With no observer, everything is known.
 */
export function hasCourtIntel(state: GameState, observer: Civilization | undefined, civ: Civilization): boolean {
  if (!observer || observer.id === civ.id) return true;
  const pair = relation(state, observer.id, civ.id);
  return pair.status === 'alliance' || !!pair.delegations?.includes(observer.id);
}

/**
 * What makes rival courts treat a civilization as about to win: each reason lowers their bar for war.
 * The treasury and milestones count only for a rival with a delegation or alliance in this court;
 * the Apollo Program only once the observer has seen it. Ships and the World Bank are public.
 */
export function alarmTriggers(state: GameState, civ: Civilization, observer?: Civilization): string[] {
  const triggers: string[] = [];
  const intel = hasCourtIntel(state, observer, civ);
  if (civ.arrivalTurn !== undefined) triggers.push('a launched spaceship');
  else if (civ.spaceshipModules.length >= 3) triggers.push(civ.spaceshipModules.length + ' spaceship modules');
  if (civ.unAssemblyTurn !== undefined) triggers.push('a UN Assembly vote');
  if (intel && civ.culturalMilestones >= CULTURAL_TARGET - 3) triggers.push(civ.culturalMilestones + ' cultural milestones');
  if (intel && (civ.economicStanding ?? 0) >= standingTarget(state) * 0.9) {
    triggers.push('Economic Standing of ' + Math.floor(civ.economicStanding ?? 0).toLocaleString('en-US'));
  }
  const clock = economicClock(state, civ.id);
  if (clock && clock.remaining <= 2) {
    triggers.push(`a World Bank needing ${clock.remaining} more ${clock.remaining === 1 ? 'branch' : 'branches'}`);
  }
  const own = Object.values(state.cities).filter(c => c.ownerCivId === civ.id);
  if (own.some(c => c.wonders?.includes('apollo_program') &&
    (!observer || hasBit(observer.visibleBitset, getTileIndex(c.pos.x, c.pos.y, state.map.width))))) triggers.push('the Apollo Program');
  return triggers;
}

/**
 * Announce, once per alarm, which rivals now treat this civ as about to win. A rival that
 * calms down (the trigger lapses) is announced again if it is alarmed later.
 */
export function recordRivalAlarm(state: GameState, civ: Civilization): SimEvent[] {
  if (state.scenarioId || civ.templateId === 'barbarians' || isEliminated(state, civ)) return [];
  const alarmed = state.civs.filter(other => other.id !== civ.id && other.templateId !== 'barbarians' &&
    !isEliminated(state, other) && relation(state, civ.id, other.id).met && alarmTriggers(state, civ, other).length > 0);
  const fresh = alarmed.filter(other => !civ.alarmedRivals?.includes(other.id));
  if (alarmed.length || civ.alarmedRivals) civ.alarmedRivals = alarmed.map(other => other.id);
  if (!fresh.length) return [];
  return [{ type: 'RIVALS_ALARMED', civId: civ.id, rivalIds: fresh.map(other => other.id), triggers: alarmTriggers(state, civ, fresh[0]) }];
}

/**
 * Is this civ close enough to winning that rivals should band together?
 * Culture is noticed at half the target: its milestones compound through
 * Great People and festivals, so waiting for 75% lets a builder run away.
 */
export function isVictoryThreat(state: GameState, civ: Civilization, observer?: Civilization): boolean {
  const progress = victoryProgress(state, civ);
  const clock = economicClock(state, civ.id);
  return civ.arrivalTurn !== undefined || civ.unAssemblyTurn !== undefined || civ.spaceshipModules.length >= 3 ||
    (clock !== undefined && clock.remaining <= 2) ||
    (hasCourtIntel(state, observer, civ) && (progress.cultural >= 0.5 || progress.economic >= 0.75)) || progress.capitalGoal >= 0.75 || progress.domination >= 0.75 ||
    progress.tech >= 0.75 ||
    Object.values(state.cities).some(c => c.ownerCivId === civ.id &&
      // The standings identify the UN's owner and chartered World Banks.
      (c.wonders?.includes('united_nations') ||
       (c.wonders?.includes('apollo_program') && (!observer || hasBit(observer.visibleBitset, getTileIndex(c.pos.x, c.pos.y, state.map.width))))));
}

export interface PeaceAssessment {
  /** Positive: the court wants peace. Negative: points it must be paid to stop. */
  desire: number;
  accept: boolean;
  /** Gold the other side must pay for peace now (0 when peace is free). */
  price: number;
  reason: string;
}

/**
 * How a court weighs ending a war, modelled on the Civ IV war-success and
 * war-weariness tests: who is winning, how the armies compare, how long the war
 * has dragged on, whether its own cities are under the gun, its temperament and
 * victory plan, and whether stopping would hand a rival the game.
 */
export function assessPeace(state: GameState, decider: string, other: string): PeaceAssessment {
  const pair = relation(state, decider, other);
  const civ = state.civs.find(c => c.id === decider);
  const rival = state.civs.find(c => c.id === other);
  if (!civ || !rival || pair.status !== 'war') return { desire: 0, accept: false, price: 0, reason: 'Already at peace' };
  const age = state.turn - (pair.pastWarTurn ?? state.turn);
  const mine = pair.warScore?.[decider] ?? 0, theirs = pair.warScore?.[other] ?? 0;
  const net = mine - theirs;
  // Each court judges the other side's army by what it can see (and what its charted towns imply).
  const ratio = (coalitionPower(state, decider, other, civ) + 1) / (coalitionPower(state, other, decider, civ) + 1);
  const threatened = Object.values(state.cities).filter(c => c.ownerCivId === decider &&
    Object.values(state.units).some(u => u.ownerCivId === other && !u.transportId &&
      (UNITS_BY_ID[u.typeId]?.attack ?? 0) > 0 && chebyshev(state, u.pos, c.pos) <= 2)).length;
  const otherWars = state.civs.filter(c => c.id !== decider && c.id !== other && c.templateId !== 'barbarians' &&
    !isEliminated(state, c) && atWar(state, decider, c.id)).length;
  const style = CIVS_BY_ID[civ.templateId]?.personality.style;
  const opinion = Object.values(relationshipFactors(state, decider, other)).reduce((a, b) => a + b, 0);
  const ownCities = Object.values(state.cities).filter(c => c.ownerCivId === decider).length;
  const capture = BALANCE.warScore.cityCapture;
  // A builder plan needs peace to win, so it wants out (the -(-3) above);
  // a conqueror does not. Civ IV's AI fights for gains, then banks them: a court that has already
  // taken real ground grows content, while long wars wear on everyone.
  // A conqueror is not content while the prize (the enemy's original capital) still stands.
  const prizeStands = civ.aiVictoryPath === 'domination' &&
    state.cities['city_' + rival.templateId + '_1']?.ownerCivId === rival.id;
  const consolidation = mine >= 2 * capture && !prizeStands ? 3 + Math.min(3, (mine - 2 * capture) / capture) : 0;
  let desire =
    -Math.max(-8, Math.min(8, net)) * 0.8 +
    consolidation +
    (ratio < 1 ? Math.min(10, (1 / ratio - 1) * 6) : -Math.min(6, (ratio - 1) * 3)) +
    age / 5 +
    threatened * 2 +
    otherWars * 2 +
    Math.max(-3, Math.min(3, opinion * 0.3)) -
    (civ.aiVictoryPath === 'domination' ? 3 : civ.aiVictoryPath ? -3 : 0) -
    (style === 'Aggressive' ? 1.5 : 0) -
    (isVictoryThreat(state, rival, civ) ? 4 : 0) +
    (ownCities <= 1 ? 4 : 0);
  // A court that has just declared, or just been struck, will not talk at once
  // unless the war is already going badly for it.
  const losingBadly = net <= -capture || ratio < 0.5;
  if (age < BALANCE.peace.minimumWarTurns && !losingBadly)
    return { desire, accept: false, price: 0, reason: 'The court will not discuss peace so soon after hostilities began.' };
  desire = Math.round(desire * 10) / 10;
  if (desire >= 0) return { desire, accept: true, price: 0, reason: 'The court is ready to make peace.' };
  // A court holding most of the world's capitals will not sell a war against another capital for gold.
  if (!losingBadly && Object.values(state.cities).some(c => c.ownerCivId === rival.id && state.civs.some(o => c.id === 'city_' + o.templateId + '_1')) &&
    victoryProgress(state, civ).capitalShare * 100 >= BALANCE.peace.conquerorHoldoutShare)
    return { desire, accept: false, price: 0, reason: 'The court will not trade its conquest for gold.' };
  let price = Math.ceil(-desire) * BALANCE.peace.goldPerPoint * Math.max(1, civ.era);
  // A beaten court that cannot pay the full price can still sue for peace by
  // emptying its treasury, provided the victor is not set on annihilation.
  const beaten = mine >= 2 * capture && net >= 2 * capture;
  if (beaten && desire > -10 && rival.gold < price) {
    if (rival.gold < 1) return { desire, accept: true, price: 0, reason: 'The court accepts the surrender of a ruined enemy.' };
    price = rival.gold;
  }
  const reason = net > 0 ? 'The court believes it is winning this war.' :
    ratio > 1.2 ? 'The court trusts its larger army.' : 'The court is not yet ready to end the war.';
  return { desire, accept: false, price, reason };
}

/** Would `target` pay `gold` to make `demander` go away? */
export function assessTribute(state: GameState, demander: string, target: string, gold: number) {
  const pair = relation(state, demander, target);
  const source = state.civs.find(c => c.id === demander), victim = state.civs.find(c => c.id === target);
  if (!source || !victim || !pair.met || pair.status !== 'peace' || demander === target)
    return { accept: false, reason: 'Tribute can only be demanded from a court at peace.' };
  if ((pair.friendshipUntil ?? 0) > state.turn || hasActiveTruce(pair, state.turn))
    return { accept: false, reason: 'A pact or treaty forbids demands.' };
  if (!Number.isSafeInteger(gold) || gold < 1 || gold > victim.gold) return { accept: false, reason: 'They do not have that much gold.' };
  if ((source.lastTributeDemand ?? -Infinity) + BALANCE.tribute.cooldownTurns > state.turn)
    return { accept: false, reason: 'You demanded tribute too recently.' };
  const ratio = (coalitionPower(state, demander, target, victim) + 1) / (coalitionPower(state, target, demander, victim) + 1);
  const affordable = gold <= Math.max(10, victim.gold * BALANCE.tribute.goldPercent / 100);
  const style = CIVS_BY_ID[victim.templateId]?.personality.style;
  const pride = style === 'Aggressive' ? 0.5 : 0;
  if (ratio >= BALANCE.tribute.powerRatio + pride && affordable)
    return { accept: true, reason: 'The court pays rather than risk war.' };
  return { accept: false, reason: ratio < BALANCE.tribute.powerRatio ? 'The court does not fear the army it has seen.' : 'The demand is too large.' };
}

export function tributeAmount(state: GameState, target: Civilization) {
  return Math.min(BALANCE.tribute.maximumGold, Math.floor(target.gold * BALANCE.tribute.goldPercent / 100));
}

/** Apply a paid or refused tribute demand, with the memories both courts keep. */
export function settleTribute(state: GameState, demander: string, target: string, gold: number, paid: boolean): SimEvent {
  const source = state.civs.find(c => c.id === demander)!, victim = state.civs.find(c => c.id === target)!;
  source.lastTributeDemand = state.turn;
  const m = BALANCE.memory;
  if (paid) {
    victim.gold -= gold;
    source.gold += gold;
    remember(state, demander, target, 'paid_tribute', m.tributePaidBonus, m.tributeTurns);
    remember(state, target, demander, 'extorted', -1, m.tributeTurns);
  } else {
    remember(state, demander, target, 'refused_tribute', -m.tributeRefusedPenalty, m.tributeTurns);
  }
  return { type: 'TRIBUTE_RESOLVED', civId: demander, targetCivId: target, gold: paid ? gold : 0, paid };
}

const chebyshev = (state: GameState, a: {x:number;y:number}, b: {x:number;y:number}) => {
  const w = state.map.width;
  const dx = Math.abs(a.x - b.x);
  return Math.max(Math.min(dx, w - dx), Math.abs(a.y - b.y));
};

/** Why a pending proposal can no longer be accepted, or undefined while it stands. */
export function offerBlock(state: GameState, offer: import('../state/types.js').DiplomaticOffer): string | undefined {
  const from = state.civs.find(c => c.id === offer.fromCivId), to = state.civs.find(c => c.id === offer.toCivId);
  if (!from || !to || isEliminated(state, from) || isEliminated(state, to)) return 'That court is gone.';
  const pair = relation(state, offer.fromCivId, offer.toCivId);
  switch (offer.kind) {
    case 'peace':
      if (pair.status !== 'war') return 'You are no longer at war.';
      if (offer.settleAim) {
        if (!sameWarAim(offer.aim,pair.warAim)) return 'The stated aim behind this proposal has changed.';
        return aimPeaceBlock(state,offer.fromCivId,offer.toCivId);
      }
      return;
    case 'friendship':
      return pair.status !== 'peace' ? 'Friendship needs peace without an alliance.' :
        (pair.denouncedUntil ?? 0) > state.turn ? 'A denunciation is in force.' :
        (pair.friendshipUntil ?? 0) > state.turn ? 'You are already friends.' : undefined;
    case 'alliance': return canOfferAlliance(pair, state.turn) ? undefined : 'The friendship or supply agreement behind this offer has lapsed.';
    case 'trade': return validateDealTerms(state, offer.fromCivId, offer.toCivId, offer.terms);
    case 'tribute': return pair.status !== 'peace' ? 'You are no longer at peace.' : undefined;
    // Coalition requests go stale when the recipient joins the war or embargo on its own first.
    case 'join_war':
      if (!offer.aboutCivId) return 'Target civilization missing';
      return relation(state, offer.toCivId, offer.aboutCivId).status === 'war' ? 'Already at war' : undefined;
    case 'join_embargo':
      if (!offer.aboutCivId) return 'Target civilization missing';
      return embargoBlock(state, offer.toCivId, offer.aboutCivId);
  }
}

/**
 * Alliances are defensive pacts: when `aggressor` declares on `victim`, every
 * ally of the victim that is not also allied to the aggressor joins the war.
 */
function honorDefensivePacts(state: GameState, aggressor: string, victim: string): SimEvent[] {
  const events: SimEvent[] = [];
  for (const ally of state.civs) {
    if (ally.id === aggressor || ally.id === victim || ally.templateId === 'barbarians' || isEliminated(state, ally)) continue;
    if (relation(state, ally.id, victim).status !== 'alliance') continue;
    const pair = (state.diplomacy[pairKey(ally.id, aggressor)] ??= relation(state, ally.id, aggressor));
    if (pair.status === 'war' || pair.status === 'alliance') continue;
    pair.met = true;
    pair.status = 'war';
    pair.treaty = false;
    pair.pastWarTurn = state.turn;
    pair.aggressor = aggressor;
    delete pair.warAim;
    pair.warScore = {};
    pair.deals = [];
    delete pair.truceUntil;
    delete pair.friendshipUntil;
    delete pair.delegations;
    if (state.pendingOffers?.length) {
      state.pendingOffers = state.pendingOffers.filter(
        (o) => !((o.fromCivId === ally.id && o.toCivId === aggressor) || (o.fromCivId === aggressor && o.toCivId === ally.id)),
      );
    }
    remember(state, victim, ally.id, 'honored_pact', BALANCE.memory.pactHonoredBonus, BALANCE.memory.declaredWarTurns);
    events.push({ type: 'ALLY_JOINED_WAR', civId: ally.id, targetCivId: aggressor, allyOfCivId: victim });
  }
  return events;
}

// Alliances are accepted by the receiving court, so both the AI and the command
// handler must evaluate the target's opinion, not the initiator's.
export function canFormAlliance(state: GameState, from: string, to: string) {
  const pair = relation(state, from, to);
  const factors = relationshipFactors(state, to, from);
  const targetOpinion = Object.values(factors).reduce((a, b) => a + b, 0);
  // Nobody signs a defensive pact that shields a civ about to win the game.
  const proposer = state.civs.find(c => c.id === from);
  const target = state.civs.find(c => c.id === to);
  if (!proposer || !target) return false;
  if (isVictoryThreat(state, proposer, target)) return false;
  // Shared runaway threat or common enemy lets courts ally even without prior friendship.
  const coalitionAlly = factors['Shared Threat'] > 0 && pair.status === 'peace' && (pair.denouncedUntil ?? 0) <= state.turn && targetOpinion >= 0;
  return coalitionAlly || (canOfferAlliance(pair, state.turn) && (targetOpinion >= 1 || (pair.friendshipUntil ?? 0) > state.turn));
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
    (side.liftEmbargo === undefined || typeof side.liftEmbargo === 'boolean') &&
    Number.isSafeInteger(side.gold) && side.gold >= 0 && side.gold <= treasury &&
    Array.isArray(side.resources) && new Set(side.resources).size === side.resources.length &&
    side.resources.every(id => Object.hasOwn(RESOURCES_BY_ID, id) && RESOURCES_BY_ID[id]!.category !== 'bonus' &&
      availableResource(state, owner, id, false) >= 1);
  if (!valid(offer, from, source.gold) || !valid(request, to, target.gold))
    return 'Each court can offer only its available gold and connected resources.';
  if ((offer.gold && request.gold) || offer.resources.some(id => request.resources.includes(id)))
    return 'Place each item on only one side of the table.';
  if (offer.liftEmbargo && !((pair.embargoes?.[from] ?? 0) > state.turn))
    return 'You do not have an active embargo against this court.';
  if (request.liftEmbargo && !((pair.embargoes?.[to] ?? 0) > state.turn))
    return 'This court does not have an active embargo against you.';
  if (!offer.gold && !request.gold && !offer.resources.length && !request.resources.length && !offer.charts && !request.charts && !offer.liftEmbargo && !request.liftEmbargo)
    return 'Choose gold, charts, lifting an embargo, or a resource to begin.';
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
  const liftEmbargoAsk = request.liftEmbargo
    ? (economicClock(state, from)?.remaining ?? 99) <= 2 ? 180 : 40
    : 0;
  const liftEmbargoOffer = offer.liftEmbargo ? 25 : 0;
  const giving = offer.resources.reduce((sum, id) =>
    sum + valueFor(id, availableResource(state, to, id) === 0), offer.gold + chartPrice(givingTiles) + liftEmbargoOffer);
  const asking = request.resources.reduce((sum, id) =>
    sum + askPrice(id), request.gold + chartPrice(askingTiles) + liftEmbargoAsk);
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

/**
 * Why `civId` cannot end its war with `targetCivId` on these terms, or
 * undefined when peace would be signed. A computer court weighs the war
 * (assessPeace); another player seat must accept a proposal instead.
 */
export function peaceBlock(state: GameState, civId: string, targetCivId: string, gold = 0, goldPerTurn = 0): string | undefined {
  const pair = relation(state, civId, targetCivId);
  if (pair.status !== 'war') return 'Already at peace';
  const source = state.civs.find(c => c.id === civId);
  const rival = state.civs.find(c => c.id === targetCivId);
  if (!source || !rival || isPlayerSeat(state, rival)) return;
  if (!Number.isSafeInteger(gold) || gold < 0) return 'Enter a whole amount of gold.';
  if (!Number.isSafeInteger(goldPerTurn) || goldPerTurn < 0) return 'Enter a whole amount of gold per turn.';
  if (gold > 0 && gold > source.gold) return 'Your treasury cannot pay ' + gold + ' gold.';
  const verdict = assessPeace(state, targetCivId, civId);
  if (verdict.accept) return;
  const totalOffered = gold + goldPerTurn * BALANCE.coalition.reparationsTurns;
  if (verdict.price > 0 && totalOffered >= verdict.price) return;
  return verdict.price > 0 ? verdict.reason + ' Peace would cost ' + verdict.price + ' gold.' : verdict.reason;
}

export function resolveDiplomacy(
  state: GameState,
  cmd: Extract<GameCommand, { targetCivId: string }>,
  surpriseAttack = false,
  acceptedBilateral = false,
  followUps: SimEvent[] = [],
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
  let reportedAim: WarAim | undefined;
  if (cmd.type === 'CANCEL_ALLIANCE') {
    if (pair.status !== 'alliance') return reject('You are not allied.');
    pair.status = 'peace';
  } else if (cmd.type === 'DEMAND_TRIBUTE') {
    if (isPlayerSeat(state, rival)) return reject('Requires a response from the other player.');
    const verdict = assessTribute(state, civId, targetCivId, cmd.gold);
    if (!verdict.accept && (pair.status !== 'peace' || !pair.met ||
        (source.lastTributeDemand ?? -Infinity) + BALANCE.tribute.cooldownTurns > state.turn ||
        !Number.isSafeInteger(cmd.gold) || cmd.gold < 1 || cmd.gold > rival.gold ||
        (pair.friendshipUntil ?? 0) > state.turn || hasActiveTruce(pair, state.turn)))
      return reject(verdict.reason);
    followUps.push(settleTribute(state, civId, targetCivId, cmd.gold, verdict.accept));
  } else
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
    if (cmd.aim && !warAimOptions(state,civId,targetCivId).some(aim => sameWarAim(aim,cmd.aim)))
      return reject('Choose a known strategic resource or an ordinary city of the other court.');
    const brokeTruce = hasActiveTruce(pair, state.turn) || pair.status === 'alliance';
    if (pair.status === 'alliance' || (pair.friendshipUntil ?? 0) > state.turn)
      remember(state, targetCivId, civId, 'betrayed', -BALANCE.memory.betrayalPenalty, BALANCE.memory.declaredWarTurns);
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
    pair.aggressor = civId;
    if (cmd.aim) pair.warAim = reportedAim = {...cmd.aim};
    else delete pair.warAim;
    pair.warScore = {};
    pair.deals = [];
    delete pair.delegations;
    // War cancels any in-progress branch openings in either direction (established branches remain open).
    if (pair.branches) {
      for (const [ownerId, b] of Object.entries(pair.branches)) {
        if (b.status === 'opening') {
          delete pair.branches[ownerId];
          const hostId = ownerId === civId ? targetCivId : civId;
          followUps.push({ type: 'BRANCH_CLOSED', civId: ownerId, targetCivId: hostId, reason: 'war' });
        }
      }
      if (Object.keys(pair.branches).length === 0) delete pair.branches;
    }
    followUps.push(...honorDefensivePacts(state, civId, targetCivId));
    if (state.pendingOffers?.length) {
      state.pendingOffers = state.pendingOffers.filter(
        (o) =>
          !((o.fromCivId === civId && o.toCivId === targetCivId) ||
            (o.fromCivId === targetCivId && o.toCivId === civId)),
      );
    }
  } else if (cmd.type === 'OFFER_PEACE') {
    const gold = cmd.gold ?? 0;
    const goldPerTurn = cmd.goldPerTurn ?? 0;
    if (cmd.settleAim) {
      if (gold !== 0 || goldPerTurn !== 0) return reject('Choose either gold or the stated aim.');
      const blocked = aimPeaceBlock(state,civId,targetCivId);
      if (blocked) return reject(blocked);
      reportedAim = pair.warAim;
    } else if (!acceptedBilateral) {
      const blocked = peaceBlock(state, civId, targetCivId, gold, goldPerTurn);
      if (blocked) return reject(blocked);
      if (gold > 0) {
        source.gold -= gold;
        rival.gold += gold;
      }
      if (goldPerTurn > 0) {
        pair.reparations = { payer: civId, payee: targetCivId, goldPerTurn, until: state.turn + BALANCE.coalition.reparationsTurns };
      }
    } else if (pair.status !== 'war') {
      return reject('Already at peace');
    }
    pair.status = 'peace';
    delete pair.warScore;
    pair.truceUntil = state.turn + PEACE_TRUCE_TURNS;
    delete pair.treaty;
    delete pair.warAim;
    if (reportedAim) {
      const claimant = pair.aggressor!;
      followUps.push(...settleWarAim(state,claimant,claimant === civId ? targetCivId : civId,reportedAim));
    }
    if (state.pendingOffers?.length) state.pendingOffers = state.pendingOffers.filter(o => o.kind !== 'peace' ||
      !((o.fromCivId === civId && o.toCivId === targetCivId) || (o.fromCivId === targetCivId && o.toCivId === civId)));
  } else if (cmd.type === 'OFFER_ALLIANCE') {
    if (!acceptedBilateral && !canFormAlliance(state, civId, targetCivId))
      return reject('Requires a favorable relationship (+1) to form an alliance.');
    if (acceptedBilateral && !canOfferAlliance(pair, state.turn))
      return reject('Requires friendship or an active supply agreement, and no current denunciation.');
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
    if (offer.liftEmbargo && pair.embargoes) {
      delete pair.embargoes[civId];
      if (Object.keys(pair.embargoes).length === 0) delete pair.embargoes;
    }
    if (request.liftEmbargo && pair.embargoes) {
      delete pair.embargoes[targetCivId];
      if (Object.keys(pair.embargoes).length === 0) delete pair.embargoes;
    }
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
  return { type: 'DIPLOMACY_CHANGED', action: cmd.type, civId, targetCivId, ...(signedTerms && {terms:signedTerms}),
    ...(reportedAim && {aim:reportedAim}), ...(cmd.type === 'OFFER_PEACE' && cmd.settleAim && {settleAim:true}) };
}
