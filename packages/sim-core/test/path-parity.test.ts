import { describe, expect, it } from 'vitest';
import { BALANCE, BUILDINGS_BY_ID, GOVERNMENTS, GOVERNMENTS_BY_ID, TECHS_BY_ID, UNITS_BY_ID } from '@meridian/content';
import {
  applyCommand, computeCityYields, cultureOutput, ECONOMIC_TARGET, economicWorth, getProductionItemCost, investmentCredit,
  governmentPerk, governmentYield, pairKey, reformTurnsLeft, researchCost, traditionTurnsLeft, restoreGameState, runAiTurn, victoryProgress,
} from '../src/index.js';
import { established, stagesEarned } from './established.js';

const setup = () => {
  const state = established(2026, 44, 28, 3, 'rome', 'Prince');
  const civ = state.civs[0]!;
  state.activeCivIndex = 0;
  stagesEarned(civ);
  const city = Object.values(state.cities).find(c => c.ownerCivId === civ.id)!;
  return { state, civ, city };
};

describe('government perks', () => {
  const perkOf = (id: string) => GOVERNMENTS_BY_ID[id]!.perk!;

  it('follow the government in power and change with it', () => {
    const { state, civ } = setup();
    expect(governmentPerk(civ)).toBeUndefined();
    civ.unlockedTechs.push('monarchy');
    const merchant = applyCommand(state, { type: 'ADOPT_GOVERNMENT', civId: civ.id, governmentId: 'merchant_league' });
    const ruled = merchant.nextState.civs[0]!;
    expect(governmentPerk(ruled)?.path).toBe('economic');
    expect(getProductionItemCost('building', 'market', ruled)).toBeLessThan(BUILDINGS_BY_ID.market!.cost);
    merchant.nextState.turn += BALANCE.governments.reformTurns;
    const crown = applyCommand(merchant.nextState, { type: 'ADOPT_GOVERNMENT', civId: civ.id, governmentId: 'monarchy' }).nextState.civs[0]!;
    expect(governmentPerk(crown)?.path).toBe('domination');
    expect(getProductionItemCost('building', 'market', crown)).toBe(BUILDINGS_BY_ID.market!.cost);
    expect(restoreGameState(JSON.parse(JSON.stringify(merchant.nextState))).civs[0]!.governmentId).toBe('merchant_league');
  });

  it('waits out a reform period before changing within a tier, but always opens a newer tier', () => {
    const { state, civ } = setup();
    civ.unlockedTechs.push('code_of_laws', 'monarchy', 'democracy');
    const adopt = (s: typeof state, governmentId: string) => applyCommand(s, { type: 'ADOPT_GOVERNMENT', civId: civ.id, governmentId });
    const merchant = adopt(state, 'merchant_league').nextState;
    expect(merchant.civs[0]!.governmentSince).toBe(state.turn);
    expect(reformTurnsLeft(merchant, merchant.civs[0]!)).toBe(BALANCE.governments.reformTurns);
    const blocked = adopt(merchant, 'court_of_patrons').events[0];
    expect(blocked).toMatchObject({ type: 'COMMAND_REJECTED' });
    expect(JSON.stringify(blocked)).toContain('Reforms are under way');
    expect(adopt(merchant, 'republic').events[0]?.type).toBe('COMMAND_REJECTED');
    expect(adopt(merchant, 'customs_union').nextState.civs[0]!.governmentId).toBe('customs_union');
    merchant.turn += BALANCE.governments.reformTurns;
    expect(adopt(merchant, 'court_of_patrons').nextState.civs[0]!.governmentId).toBe('court_of_patrons');
  });

  it('adds the tradition bonus after a government has stood long enough, and announces it once', () => {
    const { state, civ, city } = setup();
    civ.governmentId = 'merchant_league';
    civ.governmentSince = state.turn;
    const amount = GOVERNMENTS_BY_ID.merchant_league!.amount;
    expect(governmentYield(state, civ, city, 'gold')).toBe(amount);
    expect(traditionTurnsLeft(state, civ)).toBe(BALANCE.governments.traditionTurns);
    civ.governmentSince = state.turn - BALANCE.governments.traditionTurns;
    expect(governmentYield(state, civ, city, 'gold')).toBe(amount + BALANCE.governments.traditionBonus);
    const events = applyCommand(state, { type: 'END_TURN', civId: civ.id }).events;
    expect(events).toContainEqual({ type: 'GOVERNMENT_TRADITION', civId: civ.id, governmentId: 'merchant_league' });
    civ.governmentSince = state.turn - BALANCE.governments.traditionTurns - 1;
    expect(applyCommand(state, { type: 'END_TURN', civId: civ.id }).events.some(e => e.type === 'GOVERNMENT_TRADITION')).toBe(false);
  });

  it('gives science and cultural governments an extra yield in tall cities', () => {
    const { state, civ } = setup();
    const { tallPopulation } = BALANCE.governments;
    civ.governmentId = 'scholastic_council';
    const at = (population: number, kind: 'science' | 'culture' | 'gold') => governmentYield(state, civ, { population }, kind);
    expect(at(tallPopulation, 'science') - at(tallPopulation - 1, 'science')).toBe(perkOf('scholastic_council').tallCityBonus);
    civ.governmentId = 'court_of_patrons';
    expect(at(tallPopulation, 'culture') - at(tallPopulation - 1, 'culture')).toBe(perkOf('court_of_patrons').tallCityBonus);
    civ.governmentId = 'merchant_league';
    expect(at(tallPopulation, 'gold')).toBe(at(1, 'gold'));
  });

  it('offers one government suited to each victory path from the Medieval era on', () => {
    for (const tier of ['monarchy', 'democracy', 'radio'])
      expect(GOVERNMENTS.filter(g => g.civic === tier).map(g => g.perk?.path).sort()).toEqual(['cultural', 'domination', 'economic', 'tech']);
    expect(GOVERNMENTS.filter(g => g.era === 1).every(g => !g.perk)).toBe(true);
  });

  it('applies each perk from the data', () => {
    const { state, civ, city } = setup();
    civ.era = 2;
    const before = { yields: computeCityYields(state, city), culture: cultureOutput(state, city),
      market: getProductionItemCost('building', 'market', civ), warrior: getProductionItemCost('unit', 'warrior', civ) };
    civ.governmentId = 'merchant_league';
    expect(computeCityYields(state, city).gold).toBeGreaterThanOrEqual(before.yields.gold);
    expect(getProductionItemCost('building', 'market', civ)).toBe(Math.ceil(BUILDINGS_BY_ID.market!.cost * (100 - perkOf('merchant_league').buildingDiscountPercent!.market!) / 100));
    civ.governmentId = 'court_of_patrons';
    expect(cultureOutput(state, city)).toBe(before.culture + GOVERNMENTS_BY_ID.court_of_patrons!.amount);
    civ.governmentId = 'monarchy';
    expect(getProductionItemCost('unit', 'warrior', civ)).toBe(Math.ceil(UNITS_BY_ID.warrior!.cost * (100 - perkOf('monarchy').unitDiscountPercent!) / 100));
    expect(before.warrior).toBe(UNITS_BY_ID.warrior!.cost);
  });

  it('shortens the arts festival rest under a cultural government', () => {
    const { state, civ, city } = setup();
    civ.governmentId = 'court_of_patrons'; civ.era = 2;
    city.buildings = ['temple']; city.productionQueue = [{ kind: 'project', id: 'arts_festival' }];
    city.productionProgress = BUILDINGS_BY_ID.arts_festival!.cost;
    const next = applyCommand(state, { type: 'END_TURN', civId: civ.id }).nextState;
    const rest = BUILDINGS_BY_ID.arts_festival!.program!.cooldownTurns! - perkOf('court_of_patrons').programRestReduction!.arts_festival!;
    expect(next.cities[city.id]!.programReadyTurn!.arts_festival).toBe(state.turn + rest);
    expect(next.civs[0]!.festivalsHosted).toBe(1);
  });

  it.each([['economic', 'merchant_league'], ['cultural', 'court_of_patrons'], ['tech', 'scholastic_council']] as const)(
    'a computer court with a %s plan adopts the government that suits it', (plan, government) => {
      const { state, civ } = setup();
      civ.isHuman = false; civ.era = 2; civ.aiVictoryPath = plan;
      civ.unlockedTechs.push('code_of_laws', 'monarchy');
      const { nextState } = runAiTurn(state, undefined, { plan, peaceful: true });
      expect(nextState.civs[0]!.governmentId).toBe(government);
    });
});

describe('economic investment', () => {
  it('counts half of rushed buildings toward the economic goal, up to the cap', () => {
    const { state, civ, city } = setup();
    civ.gold = 2000;
    city.productionQueue = [{ kind: 'building', id: 'temple' }]; city.buildings = [];
    city.productionProgress = 0;
    const { nextState, events } = applyCommand(state, { type: 'RUSH_BUY', cityId: city.id });
    expect(events[0]).toMatchObject({ type: 'PRODUCTION_RUSHED' });
    const paid = (events.find(e => e.type === 'PRODUCTION_RUSHED') as { costGold: number }).costGold;
    const rich = nextState.civs[0]!;
    expect(rich.investedGold).toBe(paid);
    expect(economicWorth(rich)).toBe(rich.gold + Math.floor(paid * BALANCE.economy.investmentPercent / 100));
    rich.investedGold = 10 * ECONOMIC_TARGET;
    expect(investmentCredit(rich)).toBe(Math.floor(ECONOMIC_TARGET * BALANCE.economy.investmentCapPercent / 100));
    rich.gold = ECONOMIC_TARGET - investmentCredit(rich);
    expect(victoryProgress(nextState, rich).economic).toBe(1);
  });

  it('does not count rushed units', () => {
    const { state, civ, city } = setup();
    civ.gold = 2000;
    city.productionQueue = [{ kind: 'unit', id: 'warrior' }];
    city.productionProgress = 0;
    expect(applyCommand(state, { type: 'RUSH_BUY', cityId: city.id }).nextState.civs[0]!.investedGold).toBeUndefined();
  });
});

describe('cultural achievements', () => {
  it('awards milestones once, with a bonus for the first civilization to earn each', () => {
    const { state, civ, city } = setup();
    const rival = state.civs[1]!;
    const quarter = BALANCE.culture.achievements.find(a => a.id === 'wonder_quarter')!.count;
    city.wonders = ['pyramids', 'great_library', 'colosseum', 'hanging_gardens', 'great_wall'].slice(0, quarter);
    const before = civ.culturalMilestones;
    const first = applyCommand(state, { type: 'END_TURN', civId: civ.id });
    const award = BALANCE.culture.achievementMilestones + BALANCE.culture.firstAchievementBonus;
    expect(quarter).toBeLessThanOrEqual(5);
    expect(first.events).toContainEqual({ type: 'CULTURAL_ACHIEVEMENT', civId: civ.id, achievementId: 'wonder_quarter', first: true, milestones: award });
    expect(first.nextState.civs[0]!.culturalMilestones).toBeGreaterThanOrEqual(before + award);
    const next = first.nextState;
    next.activeCivIndex = 0;
    expect(applyCommand(next, { type: 'END_TURN', civId: civ.id }).events.some(e => e.type === 'CULTURAL_ACHIEVEMENT')).toBe(false);
    // A later civilization earns the plain award.
    const rivalCity = Object.values(next.cities).find(c => c.ownerCivId === rival.id)!;
    rivalCity.wonders = Array.from({ length: quarter }, (_, i) => 'w' + i);
    next.activeCivIndex = 1;
    const second = applyCommand(next, { type: 'END_TURN', civId: rival.id });
    expect(second.events).toContainEqual(expect.objectContaining({ type: 'CULTURAL_ACHIEVEMENT', civId: rival.id, first: false,
      milestones: BALANCE.culture.achievementMilestones }));
  });
});

describe('tech diffusion', () => {
  it('cuts research cost per met rival that knows the discovery, from the data', () => {
    const { state, civ } = setup();
    const tech = TECHS_BY_ID.bronze_working!;
    const base = researchCost(civ, tech, state);
    const [, egypt, greece] = state.civs;
    for (const rival of [egypt!, greece!]) {
      rival.unlockedTechs.push(tech.id);
      state.diplomacy[pairKey(civ.id, rival.id)] = { status: 'peace', met: true, contested: 0, deals: [] };
    }
    const { diffusionPercent } = BALANCE.research;
    expect(researchCost(civ, tech, state)).toBe(Math.max(1, Math.ceil(tech.cost * (100 - 2 * diffusionPercent) / 100) - (civ.researchBoosts?.[tech.id] ?? 0)));
    expect(researchCost(civ, tech, state)).toBeLessThan(base);
  });
});
