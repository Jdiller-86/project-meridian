import { describe, expect, it } from 'vitest';
import { BALANCE, ESPIONAGE } from '@meridian/content';
import {
  applyCommand,
  createInitialGameState,
  computeEmpireIncome,
  embargoBlock,
  loyaltyOutlook,
  pairKey,
  resolveLoyalty,
  spyPreview,
  vetoUnBlock,
  type GameState,
} from '../src/index.js';

function setupCivs(seed = 101): GameState {
  const state = createInitialGameState(seed, 24, 24, 4, 'rome', 'Prince', { worldType: 'Continents', startingForces: 'Established' });
  const [rome, egypt, greece] = state.civs;
  const pairs = [[rome!, egypt!], [rome!, greece!], [egypt!, greece!]] as const;
  for (const [a, b] of pairs) {
    state.diplomacy[pairKey(a.id, b.id)] = { status: 'peace', met: true, contested: 0, deals: [] };
  }
  // Reveal whole map for civs in unit tests
  const words = state.civs[0]!.exploredBitset.length;
  for (const civ of state.civs) {
    civ.exploredBitset = new Array(words).fill(0xffffffff);
    civ.visibleBitset = new Array(words).fill(0xffffffff);
    civ.gold = 500;
    if (!civ.unlockedTechs.includes('writing')) civ.unlockedTechs.push('writing');
  }
  return state;
}

describe('Phase 3 bounded counterplay', () => {
  it('sabotages a launched spaceship up to the maxLaunchDelayTurns cap', () => {
    const state = setupCivs(102);
    const [rome, egypt] = state.civs;
    const pad = Object.values(state.cities).find(c => c.ownerCivId === egypt!.id)!;
    pad.id = 'city_egypt_1';
    state.cities['city_egypt_1'] = pad;
    egypt!.arrivalTurn = state.turn + 8;
    egypt!.launchDelayTotal = 0;

    const preview = spyPreview(state, { type: 'SPY_MISSION', civId: rome!.id, rivalId: egypt!.id, cityId: pad.id, mission: 'sabotage' });
    expect(preview.reason).toBe('');
    expect(preview.amount).toBe(ESPIONAGE.launchDelayTurns);

    // Exhaust cap
    egypt!.launchDelayTotal = ESPIONAGE.maxLaunchDelayTurns;
    const capped = spyPreview(state, { type: 'SPY_MISSION', civId: rome!.id, rivalId: egypt!.id, cityId: pad.id, mission: 'sabotage' });
    expect(capped.reason).toMatch(/hardened/i);
  });

  it('embargo cuts target gold income and delays an opening World Bank branch up to the cap', () => {
    const state = setupCivs(103);
    const [rome, egypt] = state.civs;
    const cap = Object.values(state.cities).find(c => c.ownerCivId === egypt!.id)!;
    cap.isCapital = true;
    cap.wonders = ['world_bank'];
    const pair = state.diplomacy[pairKey(rome!.id, egypt!.id)]!;
    const readyTurn = state.turn + BALANCE.branch.openTurns;
    pair.branches = { [egypt!.id]: { status: 'opening', readyTurn } };

    const beforeGold = computeEmpireIncome(state, egypt!).gold;
    expect(embargoBlock(state, rome!.id, egypt!.id)).toBeUndefined();
    const res = applyCommand(state, { type: 'EMBARGO', civId: rome!.id, targetCivId: egypt!.id });
    expect(res.events.find(e => e.type === 'EMBARGO_DECLARED')).toBeTruthy();
    expect(res.events.find(e => e.type === 'BRANCH_DELAYED')).toBeTruthy();
    expect(res.nextState.diplomacy[pairKey(rome!.id, egypt!.id)]!.branches![egypt!.id]!.readyTurn).toBe(readyTurn + BALANCE.branch.embargoDelayTurns);
    const afterGold = computeEmpireIncome(res.nextState, res.nextState.civs[1]!).gold;
    expect(afterGold).toBeLessThanOrEqual(beforeGold);
  });

  it('UN Assembly ratification clock can be vetoed by an allied rival up to the cap', () => {
    const state = setupCivs(104);
    const [rome, egypt, greece] = state.civs;
    egypt!.unAssemblyTurn = state.turn + BALANCE.culture.assemblyTurns;
    egypt!.unVetoDelayTotal = 0;

    // Without an ally, veto is blocked
    expect(vetoUnBlock(state, rome!.id, egypt!.id)).toMatch(/allied/i);

    // With an ally (Greece), veto succeeds and delays the vote
    state.diplomacy[pairKey(rome!.id, greece!.id)]!.status = 'alliance';
    expect(vetoUnBlock(state, rome!.id, egypt!.id)).toBeUndefined();
    const res = applyCommand(state, { type: 'VETO_UN', civId: rome!.id, targetCivId: egypt!.id });
    const ev = res.events.find(e => e.type === 'UN_VETOED');
    expect(ev).toBeTruthy();
    expect(res.nextState.civs[1]!.unAssemblyTurn).toBe(state.turn + BALANCE.culture.assemblyTurns + BALANCE.culture.vetoDelayTurns);
  });

  it('captured original capital loses loyalty while founder survives and flips back when ungarrisoned', () => {
    const state = setupCivs(105);
    const [rome, egypt] = state.civs;
    // Give Egypt a second city so Egypt survives after losing its original capital
    const egyptCap = Object.values(state.cities).find(c => c.ownerCivId === egypt!.id)!;
    const refuge = { ...egyptCap, id: 'city_egypt_2', name: 'Memphis', isCapital: true, pos: { x: 2, y: 2 } };
    state.cities[refuge.id] = refuge;
    // Rome captures Egypt's original capital (city_egypt_1)
    egyptCap.ownerCivId = rome!.id;
    egyptCap.isCapital = false;
    egyptCap.loyalty = 4;
    egyptCap.buildings = [];
    // Clear any units on the tile
    for (const [id, u] of Object.entries(state.units)) {
      if (u.pos.x === egyptCap.pos.x && u.pos.y === egyptCap.pos.y) delete state.units[id];
    }

    const outlook = loyaltyOutlook(state, egyptCap);
    expect(outlook.loss).toBeGreaterThanOrEqual(BALANCE.loyalty.capturedCapitalDrain);

    const events = resolveLoyalty(state, rome!.id);
    expect(events.some(e => e.type === 'CITY_FLIPPED' && e.cityId === egyptCap.id && e.to === egypt!.id)).toBe(true);
    expect(state.cities[egyptCap.id]!.ownerCivId).toBe(egypt!.id);
  });
});
