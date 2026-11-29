import { describe, expect, it } from 'vitest';
import { applyCommand, assessDeal, availableResource, pairKey, relation, relationshipFactors, restoreGameState, TRADE_DURATION, type DealTerms } from '../src/index.js';
import { established } from './established.js';
import { DELEGATION_COST, ECONOMIC_TARGET, getTileVisibility, merchantOffer, newChartTiles, recomputeVisibility, setBit } from '../src/index.js';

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
  it('protects the receiving AI court’s World Bank reserve and lets a shared player spend it', () => {
    const {state, civId, targetCivId, trade} = audience();
    const target = state.civs[1]!;
    target.unlockedTechs.push('economics');
    target.gold = ECONOMIC_TARGET;
    const sale: DealTerms = {offer:{gold:0, resources:['iron']}, request:{gold:5, resources:[]}};
    expect(assessDeal(state, civId, targetCivId, sale).reason).toContain('World Bank');
    expect(trade(sale).events[0]?.type).toBe('COMMAND_REJECTED');
    target.gold += 5;
    expect(trade(sale).nextState.civs[1]!.gold).toBe(ECONOMIC_TARGET);
    target.gold = ECONOMIC_TARGET;
    state.sharedSeats = 2;
    expect(trade(sale).nextState.civs[1]!.gold).toBe(ECONOMIC_TARGET - 5);
  });

  it('exchanges a delegation, friendship and city locations, and prevents war until the pact expires', () => {
    const {state, civId, targetCivId} = audience();
    const parties = {civId, targetCivId};
    const remote = Object.values(state.cities).find(c => c.ownerCivId === targetCivId)!;
    const sight = (s: typeof state) => getTileVisibility(s.civs[0]!, remote.pos.x, remote.pos.y, s.map.width);
    expect(sight(state)).not.toBe('VISIBLE');
    const visit = applyCommand(state, {type:'SEND_DELEGATION', ...parties}).nextState;
    expect(visit.civs[0]!.gold).toBe(state.civs[0]!.gold - DELEGATION_COST);
    expect(relationshipFactors(visit, targetCivId, civId).Delegation).toBe(2);
    expect(applyCommand(visit, {type:'SEND_DELEGATION', ...parties}).events[0]?.type).toBe('COMMAND_REJECTED');
    const friends = applyCommand(visit, {type:'DECLARE_FRIENDSHIP', ...parties}).nextState;
    expect(sight(friends)).toBe('VISIBLE');
    expect(sight(visit)).not.toBe('VISIBLE');
    expect(applyCommand(friends, {type:'DECLARE_WAR', ...parties}).events[0]?.type).toBe('COMMAND_REJECTED');
    expect(applyCommand(friends, {type:'DENOUNCE', ...parties}).events[0]?.type).toBe('COMMAND_REJECTED');
    friends.turn += TRADE_DURATION;
    recomputeVisibility(friends, civId);
    expect(sight(friends)).toBe('EXPLORED');
    const denounced = applyCommand(friends, {type:'DENOUNCE', ...parties}).nextState;
    expect(relationshipFactors(denounced, targetCivId, civId).Denunciation).toBe(-4);
    expect(applyCommand(denounced, {type:'DECLARE_FRIENDSHIP', ...parties}).events[0]?.type).toBe('COMMAND_REJECTED');
    const war = applyCommand(denounced, {type:'DECLARE_WAR', ...parties}).nextState;
    expect(applyCommand(war, {type:'OFFER_PEACE', ...parties}).events[0]?.type).toBe('COMMAND_REJECTED');
    war.turn += 5;
    const peace = applyCommand(war, {type:'OFFER_PEACE', ...parties}).nextState;
    expect(sight(peace)).toBe('VISIBLE');
    const annex = { ...remote, id:'annex', pos:{x:remote.pos.x,y:(remote.pos.y+2)%state.map.height} };
    peace.cities.annex = annex;
    const restored = restoreGameState(JSON.parse(JSON.stringify(peace)));
    expect(getTileVisibility(restored.civs[0]!, annex.pos.x, annex.pos.y, state.map.width)).toBe('VISIBLE');
    expect(getTileVisibility(restored.civs[0]!, annex.pos.x + 1, annex.pos.y, state.map.width)).not.toBe('VISIBLE');
    expect(sight(applyCommand(peace, {type:'DECLARE_WAR', ...parties}).nextState)).toBe('EXPLORED');
  });

  it('shares charts as permanent exploration, values only new land and prevents reselling known charts', () => {
    const {state, civId, targetCivId} = audience();
    const [source, target] = state.civs;
    const index = state.map.tiles.findIndex((t,i) => [source!,target!].every(c =>
      getTileVisibility(c,t.x,t.y,state.map.width) === 'UNEXPLORED') && i > 32);
    expect(index).toBeGreaterThan(32);
    setBit(target!.exploredBitset,index);
    const cmd = {type:'TRADE_DEAL' as const, civId, targetCivId, offer:{gold:15,resources:[]},request:{gold:0,resources:[],charts:true}};
    const deal = applyCommand(state,cmd);
    expect(deal.events[0]?.type).toBe('DIPLOMACY_CHANGED');
    const tile = state.map.tiles[index]!;
    expect(getTileVisibility(deal.nextState.civs[0]!, tile.x,tile.y,state.map.width)).toBe('EXPLORED');
    expect(newChartTiles(deal.nextState,deal.nextState.civs[1]!,deal.nextState.civs[0]!)).toBe(0);
    expect(applyCommand(deal.nextState,cmd).events[0]?.type).toBe('COMMAND_REJECTED');
  });

  it('drafts affordable offers for spare goods, preserving the last domestic copy', () => {
    const {state,civId,targetCivId} = audience();
    const [source,target] = state.civs;
    const terms = merchantOffer(state,source!,target!)!;
    expect(terms.offer.resources).toEqual(['iron']);
    expect(terms.request.gold).toBeGreaterThan(0);
    expect(assessDeal(state,civId,targetCivId,terms).accepted).toBe(true);
    target!.resources!.silk = 2;
    expect(merchantOffer(state,source!,target!)?.request.resources).toEqual(['silk']);
  });

  it('reveals both partners’ city centers for a supply agreement and restores fog when it expires', () => {
    const {state,civId,targetCivId,trade} = audience();
    const partner = Object.values(state.cities).find(c => c.ownerCivId === targetCivId)!;
    const capital = Object.values(state.cities).find(c => c.ownerCivId === civId)!;
    const signed = trade(barter).nextState;
    const sight = (s:typeof state, whom:number, city:typeof capital) => getTileVisibility(s.civs[whom]!,city.pos.x,city.pos.y,s.map.width);
    expect(sight(signed,0,partner)).toBe('VISIBLE');
    expect(sight(signed,1,capital)).toBe('VISIBLE');
    const pair = relation(signed,civId,targetCivId);
    for (const deal of pair.deals) deal.expires = signed.turn + 1;
    signed.activeCivIndex = signed.civs.length - 1;
    const expired = applyCommand(signed,{type:'END_TURN',civId:signed.civs[signed.activeCivIndex]!.id}).nextState;
    expect(expired.turn).toBe(signed.turn + 1);
    expect(sight(expired,0,partner)).toBe('EXPLORED');
    expect(sight(expired,1,capital)).toBe('EXPLORED');
  });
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
