import { describe, expect, it } from 'vitest';
import { createInitialGameState, pairKey, relation } from '@meridian/sim-core';
import { holdingText, resourceHolding, resourceLedger, resourceNeed, resourceSummary, resourceTrade, isNewResource } from '../src/ui/resourceGuide.js';

function game() {
  const state = createInitialGameState(2026, 36, 36, 4, 'rome', 'Prince', { worldType: 'Frontier', startingForces: 'Established' });
  const [player, rival] = state.civs;
  state.diplomacy[pairKey(player!.id, rival!.id)] = { ...relation(state, player!.id, rival!.id), met: true };
  return { state, player: player!, rival: rival!, deals: state.diplomacy[pairKey(player!.id, rival!.id)]!.deals };
}

describe('resource guide', () => {
  it('says how many copies each kind needs', () => {
    expect(resourceNeed('silk')).toMatch(/^You need one copy\. Each different luxury raises the happiness cap of every city by 1/);
    expect(resourceNeed('silk')).toContain('A second copy of the same luxury adds nothing at home');
    expect(resourceNeed('iron')).toMatch(/^You need one copy\. One connected copy lets every city train as many .*Swordsman/);
    expect(resourceNeed('wheat')).toContain('cannot be traded');
  });

  it('says what trading is worth, and to keep one strategic copy', () => {
    expect(resourceTrade('silk')).toContain('lasts 15 turns');
    expect(resourceTrade('silk')).toContain('lets you propose an alliance');
    expect(resourceTrade('silk')).toContain('goodwill');
    expect(resourceTrade('iron')).toContain('selling your last stops your own cities from training');
    expect(resourceTrade('wheat')).toBe('');
  });

  it('counts copies, imports, exports and spares', () => {
    const { state, player, rival, deals } = game();
    player.resources = { silk: 3 };
    deals.push({ buyer: rival.id, seller: player.id, resource: 'silk', expires: state.turn + 5 });
    const silk = resourceHolding(state, player.id, 'silk');
    expect(silk).toMatchObject({ own: 3, exported: 1, have: 2, spare: 1 });
    expect(holdingText(silk)).toBe('you have 2: 1 spare to trade');
    deals.push({ buyer: player.id, seller: rival.id, resource: 'gems', expires: state.turn + 5 });
    expect(holdingText(resourceHolding(state, player.id, 'gems'))).toBe('you have 1 (1 imported): one is all you need');
    expect(holdingText(resourceHolding(state, player.id, 'wine'))).toBe('you have none yet');
    expect(resourceSummary(state, player.id, 'wine')).toBe('Wine (luxury) · +1 happiness cap in every city · you have none yet');
    expect(isNewResource(state, player.id, 'wine')).toBe(true);
    expect(isNewResource(state, player.id, 'silk')).toBe(false);
    expect(isNewResource(state, player.id, 'wheat')).toBe(false);
  });

  it('lists what the empire holds, the luxuries it lacks and units a missing resource blocks', () => {
    const { state, player } = game();
    player.resources = { silk: 1, horses: 2 };
    if (!player.unlockedTechs.includes('bronze_working')) player.unlockedTechs.push('bronze_working');
    if (!player.unlockedTechs.includes('iron_working')) player.unlockedTechs.push('iron_working');
    const ledger = resourceLedger(state, player.id);
    expect(ledger.held.map(h => [h.id, h.spare])).toEqual(expect.arrayContaining([['silk', 0], ['horses', 1]]));
    expect(ledger.missingLuxuries).not.toContain('Silk');
    expect(ledger.missingLuxuries).toContain('Wine');
    expect(ledger.blocked.find(b => b.name === 'Iron')?.units.join(' ')).toMatch(/Swordsman/);
    expect(ledger.blocked.some(b => b.name === 'Horses')).toBe(false);
  });
});
