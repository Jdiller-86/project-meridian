import { describe, expect, it } from 'vitest';
import { BALANCE } from '@meridian/content';
import { established } from './established.js';
import { computeEmpireIncome } from '../src/index.js';

describe('treasury interest', () => {
  it('pays on the first part of the treasury only', () => {
    const state = established(9, undefined, undefined, 2, 'america');
    const civ = state.civs.find(c => c.templateId === 'america')!;
    const cap = BALANCE.economy.interestBalanceCap;
    civ.gold = 0;
    const base = computeEmpireIncome(state, civ).gold;
    civ.gold = cap / 2;
    expect(computeEmpireIncome(state, civ).gold - base).toBe(Math.floor(cap / 2 * 0.015));
    civ.gold = cap;
    const atCap = computeEmpireIncome(state, civ).gold;
    expect(atCap - base).toBe(Math.floor(cap * 0.015));
    civ.gold = cap * 3;
    expect(computeEmpireIncome(state, civ).gold).toBe(atCap);
    civ.unlockedTechs.push('banking');
    civ.gold = cap;
    expect(computeEmpireIncome(state, civ).gold - base).toBe(Math.floor(cap * 0.025));
  });
});
