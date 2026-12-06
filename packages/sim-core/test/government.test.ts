import { expect, it } from 'vitest';
import { BALANCE, CIV_LIST, GOVERNMENTS, TECHS_BY_ID } from '@meridian/content';
import { applyCommand, computeCityYields, createInitialGameState, pendingGovernmentTier, getAvailableTechs, restoreGameState, tileYields } from '../src/index.js';
import { established } from './established.js';

it.each(CIV_LIST.map(c => c.id))('starts %s under local rule and rejects every government on turn one', template => {
  const state = createInitialGameState(2026, 32, 24, 2, template);
  const civ = state.civs.find(c => c.isHuman)!;
  expect(civ.governmentId).toBeUndefined();
  for (const g of GOVERNMENTS) {
    expect(civ.unlockedTechs).not.toContain(g.civic);
    expect(applyCommand(state, {type:'ADOPT_GOVERNMENT', civId:civ.id, governmentId:g.id}).events[0]?.type).toBe('COMMAND_REJECTED');
  }
});

it('lets cities build and trade under their first government before Monarchy is available', () => {
  const state = established(2026);
  const civ = state.civs[0]!;
  civ.unlockedTechs.push('code_of_laws', 'currency', 'masonry', 'iron_working');
  const choose = () => applyCommand(state, {type:'SELECT_TECH', civId:civ.id, techId:'monarchy'}).events[0]?.type;
  expect(choose()).toBe('COMMAND_REJECTED');
  civ.unlockedTechs.push('construction');
  expect(getAvailableTechs(state,civ.id).map(t => t.id)).toContain('feudalism');
  expect(choose()).toBe('COMMAND_REJECTED');
  civ.unlockedTechs.push('university');
  expect(choose()).toBe('TECH_SELECTED');
});

it('offers civilian and military routes to Modern while the last government requires Modern industry', () => {
  const state = established(2026);
  const civ = state.civs[0]!;
  const available = () => getAvailableTechs(state, civ.id).map(t => t.id);
  civ.unlockedTechs.push('steam_power', 'rifling');
  expect(available()).toContain('combustion');
  expect(available()).not.toContain('electricity');
  civ.unlockedTechs = ['economics', 'engineering', 'democracy'];
  expect(available()).toContain('electricity');
  expect(available()).not.toContain('combustion');
  civ.unlockedTechs.push('electricity', 'industrialization');
  expect(available()).toContain('mass_production');
  expect(available()).not.toContain('radio');
  civ.unlockedTechs.push('mass_production');
  expect(available()).toContain('radio');
});

it('finishes Monarchy already in progress in a pre-retune save', () => {
  const state = established(2026);
  const civ = state.civs[0]!;
  civ.unlockedTechs.push('code_of_laws', 'currency', 'masonry');
  civ.governmentId = 'republic';
  civ.era = 2;
  civ.activeTechId = 'monarchy';
  civ.techProgress = 119;
  const resumed = restoreGameState(JSON.parse(JSON.stringify(state)));
  expect(resumed.civs[0]).toMatchObject({governmentId:'republic', activeTechId:'monarchy', techProgress:119});
  const end = () => applyCommand(resumed,{type:'END_TURN',civId:civ.id});
  expect(end().nextState.civs[0]!.techProgress).toBeGreaterThan(119);
  resumed.civs[0]!.techProgress = TECHS_BY_ID.monarchy!.cost - 1;
  expect(end().events).toContainEqual({type:'TECH_UNLOCKED',civId:civ.id,techId:'monarchy'});
});

it('requires an unlocked government, replaces its benefit, and preserves adoption on reload', () => {
  let state = established(2026);
  const civId = state.civs[0]!.id;
  const home = state.cities.city_rome_1!;
  const adopt = (governmentId: string) => applyCommand(state, {type:'ADOPT_GOVERNMENT', civId, governmentId});
  expect(restoreGameState(JSON.parse(JSON.stringify(state))).civs[0]!.governmentId).toBeUndefined();
  expect(adopt('monarchy').events[0]?.type).toBe('COMMAND_REJECTED');
  const base = computeCityYields(state, home);
  expect(new Set(GOVERNMENTS.map(g => g.id)).size).toBe(15);
  for (const era of [1,2,3,4]) {
    const tier = GOVERNMENTS.filter(g => g.era === era);
    // Ancient offers three governments; later tiers add a cultural one.
    expect(tier).toHaveLength(era === 1 ? 3 : 4);
    expect(new Set(tier.map(g => g.civic)).size).toBe(1);
    expect(new Set(tier.map(g => g.yieldType)).size).toBe(tier.length);
    for (const g of tier) expect(adopt(g.id).events[0]?.type).toBe('COMMAND_REJECTED');
    state.civs[0]!.unlockedTechs.push(tier[0]!.civic);
    for (const g of tier) {
      // Each change waits out the reform period of the last one.
      state.turn += BALANCE.governments.reformTurns;
      const result = adopt(g.id);
      expect(result.events).toEqual([{type:'GOVERNMENT_ADOPTED', civId, governmentId:g.id}]);
      state = restoreGameState(JSON.parse(JSON.stringify(result.nextState)));
      const gain = g.yieldType === 'production' ? 'prod' : g.yieldType;
      const loss = g.penaltyType === 'production' ? 'prod' : g.penaltyType;
      const yields = computeCityYields(state, home);
      // A perk can add a percentage on top of the flat gain; the cost is always exact.
      if (!g.perk) expect(yields).toEqual({...base, [gain]:base[gain]+g.amount, [loss]:base[loss]-g.penalty});
      else {
        if (gain in base) expect(yields[gain as keyof typeof yields]).toBeGreaterThanOrEqual(base[gain as keyof typeof base] + g.amount);
        expect(yields[loss as keyof typeof yields]).toBe(base[loss as keyof typeof base] - g.penalty);
      }
    }
  }
  state.turn += BALANCE.governments.reformTurns;
  expect(adopt('republic').nextState.civs[0]!.governmentId).toBe('republic');
  state.civs[0]!.governmentId = 'missing';
  expect(() => restoreGameState(state)).toThrow();
});

it('remembers a deferred offer on reload and offers the next tier, including to an existing republic', () => {
  let state = established(42);
  const civ = state.civs[0]!;
  civ.unlockedTechs.push('code_of_laws');
  expect(pendingGovernmentTier(civ)?.id).toBe('code_of_laws');
  state = applyCommand(state, {type:'DEFER_GOVERNMENT', civId:civ.id, techId:'code_of_laws'}).nextState;
  expect(pendingGovernmentTier(restoreGameState(state).civs[0]!)).toBeUndefined();
  expect(state.civs[0]!.governmentId).toBeUndefined();
  state = applyCommand(state, {type:'ADOPT_GOVERNMENT', civId:civ.id, governmentId:'republic'}).nextState;
  delete state.civs[0]!.lastGovernmentOffer;
  expect(pendingGovernmentTier(state.civs[0]!)).toBeUndefined();
  state.civs[0]!.unlockedTechs.push('monarchy');
  expect(pendingGovernmentTier(state.civs[0]!)?.id).toBe('monarchy');
  state = applyCommand(state, {type:'ADOPT_GOVERNMENT', civId:civ.id, governmentId:'monarchy'}).nextState;
  expect(pendingGovernmentTier(restoreGameState(state).civs[0]!)).toBeUndefined();
});

it('pays the Engineering trade bonus only on roaded river tiles', () => {
  const state = established(2026), civ = state.civs[0]!;
  const tile = { ...state.map.tiles[0]!, hasRoad:true, hasRiver:true };
  const base = tileYields(tile, civ).trade;
  civ.unlockedTechs.push('engineering');
  expect(tileYields(tile, civ).trade).toBe(base + 1);
  expect(tileYields({...tile, hasRoad:false}, civ).trade).toBe(base);
  expect(tileYields({...tile, hasRiver:false}, civ).trade).toBe(base);
});
