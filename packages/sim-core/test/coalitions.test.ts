import { describe, expect, it } from 'vitest';
import { BALANCE } from '@meridian/content';
import {
  applyCommand,
  canFormAlliance,
  offerBlock,
  createInitialGameState,
  pairKey,
  relationshipFactors,
  warDesire,
  type GameState,
} from '../src/index.js';

function setupDiplomacy(seed = 201): GameState {
  const state = createInitialGameState(seed, 24, 24, 4, 'rome', 'Prince', { worldType: 'Continents', startingForces: 'Established' });
  const [rome, egypt, greece] = state.civs;
  const pairs = [[rome!, egypt!], [rome!, greece!], [egypt!, greece!]] as const;
  for (const [a, b] of pairs) {
    state.diplomacy[pairKey(a.id, b.id)] = { status: 'peace', met: true, contested: 0, deals: [] };
  }
  const words = state.civs[0]!.exploredBitset.length;
  for (const civ of state.civs) {
    civ.exploredBitset = new Array(words).fill(0xffffffff);
    civ.visibleBitset = new Array(words).fill(0xffffffff);
    civ.gold = 300;
  }
  return state;
}

describe('Phase 4-5 coalitions, agendas, reparations, and ally requests', () => {
  it('shared runaway leader raises rival opinion, lowers leader opinion, and enables coalition alliances', () => {
    const state = setupDiplomacy(202);
    const [rome, egypt, greece] = state.civs;
    egypt!.arrivalTurn = state.turn + 8;

    const greeceToRome = relationshipFactors(state, greece!.id, rome!.id);
    const greeceToEgypt = relationshipFactors(state, greece!.id, egypt!.id);
    expect(greeceToRome['Shared Threat']).toBe(BALANCE.coalition.rivalOpinionBonus);
    expect(greeceToEgypt['Runaway Leader']).toBe(-BALANCE.coalition.leaderOpinionPenalty);
    expect(canFormAlliance(state, rome!.id, greece!.id)).toBe(true);
  });

  it('exempts runaway-leader coalition wars from freshlyInvaded pile-on penalty', () => {
    const state = setupDiplomacy(203);
    const [rome, egypt, greece] = state.civs;
    state.turn = 90;
    egypt!.arrivalTurn = state.turn + 8;
    // Rome just declared war on Egypt this turn
    state.diplomacy[pairKey(rome!.id, egypt!.id)] = { status: 'war', met: true, contested: 0, deals: [], aggressor: rome!.id, pastWarTurn: state.turn };

    const assessment = warDesire(state, greece!, egypt!);
    expect(assessment.factors['Target distracted']).not.toBe(-6);
  });

  it('supports gold-per-turn peace reparations paid each turn', () => {
    const state = setupDiplomacy(204);
    const [rome, egypt] = state.civs;
    state.turn = 40;
    const key = pairKey(rome!.id, egypt!.id);
    state.diplomacy[key] = { status: 'war', met: true, contested: 0, deals: [], aggressor: egypt!.id, pastWarTurn: 30, warScore: { [egypt!.id]: 15 } };
    rome!.gold = 20;

    const res = applyCommand(state, { type: 'OFFER_PEACE', civId: rome!.id, targetCivId: egypt!.id, goldPerTurn: 20 });
    expect(res.nextState.diplomacy[key]!.status).toBe('peace');
    expect(res.nextState.diplomacy[key]!.reparations?.goldPerTurn).toBe(20);
  });

  it('ally join_war request declares war on accept and records refused_ally penalty on decline', () => {
    const state = setupDiplomacy(205);
    const [rome, egypt, greece] = state.civs;
    state.diplomacy[pairKey(rome!.id, greece!.id)]!.status = 'alliance';
    state.activeCivIndex = 2; // Greece proposes to human Rome

    const prop = applyCommand(state, { type: 'PROPOSE_DIPLOMACY', civId: greece!.id, recipientCivId: rome!.id, kind: 'join_war', aboutCivId: egypt!.id });
    const offer = prop.nextState.pendingOffers![0]!;
    expect(offer.kind).toBe('join_war');

    // Decline path: records refused_ally
    const declinedState = { ...prop.nextState, activeCivIndex: 0 };
    const declined = applyCommand(declinedState, { type: 'RESPOND_DIPLOMACY_OFFER', civId: rome!.id, offerId: offer.id, accept: false });
    const mems = declined.nextState.diplomacy[pairKey(rome!.id, greece!.id)]!.memories?.[greece!.id] ?? [];
    expect(mems.some(m => m.kind === 'refused_ally')).toBe(true);

    // Accept path: declares war on Egypt
    const acceptedState = { ...prop.nextState, activeCivIndex: 0 };
    const accepted = applyCommand(acceptedState, { type: 'RESPOND_DIPLOMACY_OFFER', civId: rome!.id, offerId: offer.id, accept: true });
    expect(accepted.nextState.diplomacy[pairKey(rome!.id, egypt!.id)]!.status).toBe('war');
  });

  it('coalition requests go stale once the recipient is already at war or embargoing', () => {
    const state = setupDiplomacy(205);
    const [rome, egypt, greece] = state.civs;
    state.diplomacy[pairKey(rome!.id, greece!.id)]!.status = 'alliance';
    const base = { id: 'o1', fromCivId: greece!.id, toCivId: rome!.id, aboutCivId: egypt!.id, expiresTurn: state.turn + 2 };
    const joinWar = { ...base, kind: 'join_war' as const };
    const joinEmbargo = { ...base, kind: 'join_embargo' as const };
    expect(offerBlock(state, joinWar)).toBeUndefined();
    expect(offerBlock(state, joinEmbargo)).toBeUndefined();

    const romeEgypt = state.diplomacy[pairKey(rome!.id, egypt!.id)]!;
    romeEgypt.embargoes = { [rome!.id]: state.turn + 5 };
    expect(offerBlock(state, joinEmbargo)).toBe('An embargo is already in effect.');

    romeEgypt.status = 'war';
    expect(offerBlock(state, joinWar)).toBe('Already at war');
  });
});
