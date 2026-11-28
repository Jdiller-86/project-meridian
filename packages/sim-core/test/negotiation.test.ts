import { describe, expect, it } from 'vitest';
import { applyCommand, assessDeal, availableResource, pairKey, relation, relationshipFactors, restoreGameState, TRADE_DURATION, type DealTerms } from '../src/index.js';
import { established } from './established.js';

function audience() {
  const state = established(2026);
  const [human, rival] = state.civs;
  const civId = human!.id, targetCivId = rival!.id;
  human!.resources = { iron: 2, gems: 1 };
  rival!.resources = { silk: 1 };
  state.diplomacy[pairKey(civId, targetCivId)] = { met: true, contested: 0, deals: [], status: 'peace' };
  const trade = (terms: DealTerms) => applyCommand(state, { type: 'TRADE_DEAL', civId, targetCivId, ...terms });
  return { state, civId, targetCivId, trade };
}
const barter: DealTerms = { offer: { gold: 2, resources: ['iron', 'gems'] }, request: { gold: 0, resources: ['silk'] } };

describe('negotiating with a court', () => {
  it('ratifies both sides together, pays once, and restores every supply from a saved game', () => {
    const { state, civId, targetCivId, trade } = audience();
    const signed = trade(barter);
    expect(signed.events[0]).toMatchObject({ type: 'DIPLOMACY_CHANGED', terms: barter });
    const next = restoreGameState(JSON.parse(JSON.stringify(signed.nextState)));
    expect(next.civs[0]!.gold).toBe(state.civs[0]!.gold - 2);
    expect(next.civs[1]!.gold).toBe(state.civs[1]!.gold + 2);
    expect(availableResource(next, civId, 'silk')).toBe(1);
    expect(availableResource(next, targetCivId, 'gems')).toBe(1);
    expect(availableResource(next, targetCivId, 'iron', false)).toBe(0);
    next.turn += TRADE_DURATION;
    expect(availableResource(next, civId, 'silk')).toBe(0);
    expect(relation(state, civId, targetCivId).deals).toHaveLength(0);
  });

  it('prices the last supply and applies border tension to the counteroffer', () => {
    const { state, civId, targetCivId, trade } = audience();
    const terms: DealTerms = { offer: { gold: 1, resources: [] }, request: { gold: 0, resources: ['silk'] } };
    const quote = () => assessDeal(state, civId, targetCivId, terms);
    const original = quote().shortfall;
    expect(original).toBeGreaterThan(0);
    state.civs[1]!.resources!.silk = 2;
    expect(quote().shortfall).toBeLessThan(original);
    relation(state, civId, targetCivId).contested = 40;
    expect(quote().reason).toContain('Distrust');
    terms.offer.gold += quote().shortfall;
    expect(trade(terms).events[0]?.type).toBe('DIPLOMACY_CHANGED');
  });

  it('rejects unaffordable, invalid, duplicate, unavailable, wartime and one-sided demands without charging either side', () => {
    const { state, civId, targetCivId, trade } = audience();
    for (const offer of [
      { gold: 0, resources: [] }, { gold: NaN, resources: [] }, { gold: 9999, resources: [] },
      { gold: 20, resources: ['wheat'] }, { gold: 20, resources: ['iron','iron'] },
      { gold: 20, resources: ['silk'] }, { gold: 20, resources: ['unknown'] },
    ]) {
      const result = trade({ ...barter, offer: offer as DealTerms['offer'] });
      expect(result.events[0]?.type).toBe('COMMAND_REJECTED');
      expect(result.nextState).toEqual(state);
    }
    relation(state, civId, targetCivId).status = 'war';
    expect(trade(barter).events[0]?.type).toBe('COMMAND_REJECTED');
  });

  it('remembers a meaningful gift only in the recipient’s opinion, without stacking, and then forgets', () => {
    const { state, civId, targetCivId, trade } = audience();
    const gift = { offer: { gold: 5, resources: [] }, request: { gold: 0, resources: [] } };
    const next = trade(gift).nextState;
    const again = applyCommand(next, { type:'TRADE_DEAL', civId, targetCivId, ...gift }).nextState;
    expect(relationshipFactors(again, targetCivId, civId)['Recent Gift']).toBe(2);
    expect(relationshipFactors(again, civId, targetCivId)['Recent Gift']).toBe(0);
    expect(relationshipFactors(state, targetCivId, civId)['Recent Gift']).toBe(0);
    again.turn += TRADE_DURATION;
    expect(relationshipFactors(again, targetCivId, civId)['Recent Gift']).toBe(0);
  });
});
