import { describe, expect, it } from 'vitest';
import { BALANCE, BUILDINGS_BY_ID } from '@meridian/content';
import {
  applyCommand,
  branchBlock,
  branchPrice,
  branchState,
  closeBranchBlock,
  economicStandingRate,
  getAvailableBuilds,
  hasWorldBank,
  pairKey,
  resolveEndTurn,
  restoreGameState,
  runAiTurn,
  standingTarget,
  standingBreakdown,
} from '../src/index.js';
import { established } from './established.js';
import { ROAD_DIRECTIONS } from '../src/systems/borders.js';

function linkRail(state: ReturnType<typeof established>, a: number, b: number) {
  const { tiles, width } = state.map;
  const ta = tiles[a]!;
  const tb = tiles[b]!;
  const dir = ROAD_DIRECTIONS.findIndex(([dx, dy]) => (ta.x + dx + width) % width === tb.x && ta.y + dy === tb.y);
  expect(dir).toBeGreaterThanOrEqual(0);
  const opp = (dir + 4) % 8;
  ta.hasRoad = true;
  tb.hasRoad = true;
  ta.hasRailroad = true;
  tb.hasRailroad = true;
  ta.roadLinks = (ta.roadLinks ?? 0) | (1 << dir);
  tb.roadLinks = (tb.roadLinks ?? 0) | (1 << opp);
}

describe('Economic Standing (Phase 1)', () => {
  it('counts each standing source accurately: routes, distinct partners, resources, industrial rail cities, markets, banks', () => {
    const state = established(42, 24, 16, 3);
    const rome = state.civs[0]!;
    const egypt = state.civs[1]!;
    const greece = state.civs[2]!;
    const cities = Object.values(state.cities);
    const cap = cities.find((c) => c.ownerCivId === rome.id && c.isCapital)!;
    const egyptCap = cities.find((c) => c.ownerCivId === egypt.id && c.isCapital)!;
    const greeceCap = cities.find((c) => c.ownerCivId === greece.id && c.isCapital)!;

    // Give Rome a second city right next to its capital on passable land.
    const secondPos = { x: (cap.pos.x + 1) % state.map.width, y: cap.pos.y };
    const capIdx = cap.pos.y * state.map.width + cap.pos.x;
    const secIdx = secondPos.y * state.map.width + secondPos.x;
    state.map.tiles[secIdx]!.terrain = 'grassland';
    state.map.tiles[secIdx]!.ownerCivId = rome.id;
    state.cities['city_rome_2'] = {
      id: 'city_rome_2',
      name: 'Antium',
      ownerCivId: rome.id,
      isCapital: false,
      pos: secondPos,
      population: 4,
      foodProgress: 0,
      productionQueue: [],
      productionProgress: 0,
      buildings: ['factory', 'market'],
      cultureTotal: 0,
      borderLevel: 1,
      loyalty: 100,
      focus: 'balanced',
      lockedTiles: [],
    };
    const secondCity = state.cities['city_rome_2']!;

    // Capital gets factory + bank, and 2 foreign routes (2 distinct partners) + 1 domestic route.
    cap.buildings.push('factory', 'bank');
    cap.tradeRoutes = [
      { destinationId: egyptCap.id, partnerId: egypt.id, originOwner: rome.id, path: [capIdx], step: 0 },
      { destinationId: greeceCap.id, partnerId: greece.id, originOwner: rome.id, path: [capIdx], step: 0 },
      { destinationId: secondCity.id, partnerId: rome.id, originOwner: rome.id, path: [capIdx, secIdx], step: 0 },
    ];

    // Resources: 1 owned luxury (spices), 1 traded luxury (silk), 1 owned strategic (coal), 1 owned bonus (wheat - should not count).
    rome.resources = { spices: 2, coal: 1, wheat: 3 };
    const pairKey = [rome.id, egypt.id].sort().join(':');
    state.diplomacy[pairKey] = {
      status: 'peace',
      met: true,
      contested: 0,
      deals: [{ seller: egypt.id, buyer: rome.id, resource: 'silk', gold: 10, expires: state.turn + 10 }],
    };

    // Without Railroads tech, neither factory city counts as industrial.
    let bd = standingBreakdown(state, rome.id);
    expect(bd.foreignRouteCount).toBe(2);
    expect(bd.partnerCount).toBe(2);
    expect(bd.domesticRouteCount).toBe(1);
    expect(bd.luxuryCount).toBe(2); // spices + traded silk (spices x2 counted once)
    expect(bd.strategicCount).toBe(1); // coal (wheat ignored)
    expect(bd.industrialCityCount).toBe(0);
    expect(bd.bankCount).toBe(1);
    expect(bd.marketCount).toBe(1);

    // Unlock Railroads: capital counts (0-hop) while Antium needs a railLink.
    rome.unlockedTechs.push('railroads');
    bd = standingBreakdown(state, rome.id);
    expect(bd.industrialCityCount).toBe(1);

    // Link capital and Antium by railroad: now both count.
    linkRail(state, capIdx, secIdx);
    bd = standingBreakdown(state, rome.id);
    expect(bd.industrialCityCount).toBe(2);

    const cfg = BALANCE.standing;
    expect(bd.total).toBe(
      2 * cfg.foreignRoute +
      2 * cfg.partnerBonus +
      1 * cfg.domesticRoute +
      2 * cfg.luxury +
      1 * cfg.strategic +
      2 * cfg.industrialCity +
      1 * cfg.bank +
      1 * cfg.market,
    );
    expect(economicStandingRate(state, rome.id)).toBe(bd.total);
  });

  it('accrues Standing at end of turn and never decreases when gold is spent', () => {
    const state = established(7, 24, 16, 2);
    const rome = state.civs[0]!;
    const cap = Object.values(state.cities).find((c) => c.ownerCivId === rome.id && c.isCapital)!;
    rome.resources = {};
    cap.buildings.push('market', 'bank');
    rome.gold = 500;

    const rate = economicStandingRate(state, rome.id);
    expect(rate).toBe(BALANCE.standing.market + BALANCE.standing.bank);

    resolveEndTurn(state, rome.id);
    expect(rome.standingRate).toBe(rate);
    expect(rome.economicStanding).toBe(rate);

    // Spend gold rushing a building; Standing must not drop.
    state.activeCivIndex = 0;
    rome.gold = 2000;
    const standingBefore = rome.economicStanding!;
    const building = getAvailableBuilds(state, cap).buildings.find((b) => b.kind === 'building')!;
    const afterSet = applyCommand(state, { type: 'SET_PRODUCTION', cityId: cap.id, kind: 'building', id: building.id });
    const res = applyCommand(afterSet.nextState, { type: 'RUSH_BUY', cityId: cap.id });
    expect(res.events).toContainEqual(expect.objectContaining({ type: 'PRODUCTION_RUSHED' }));
    const romeAfter = res.nextState.civs.find((c) => c.id === rome.id)!;
    expect(romeAfter.gold).toBeLessThan(2000);
    expect(romeAfter.economicStanding).toBe(standingBefore);
  });
});

describe('World Bank Charter & Branches (Phase 2)', () => {
  it('allows multiple civs to charter per-civ World Banks once Standing reaches target', () => {
    const state = established(11, 24, 16, 3);
    const [rome, egypt] = [state.civs[0]!, state.civs[1]!];
    const romeCap = Object.values(state.cities).find((c) => c.ownerCivId === rome.id && c.isCapital)!;
    const egyptCap = Object.values(state.cities).find((c) => c.ownerCivId === egypt.id && c.isCapital)!;

    rome.unlockedTechs.push('economics');
    egypt.unlockedTechs.push('economics');
    expect(getAvailableBuilds(state, romeCap).buildings.some((b) => b.id === 'world_bank')).toBe(false);

    rome.economicStanding = BALANCE.standing.target;
    egypt.economicStanding = BALANCE.standing.target;
    expect(getAvailableBuilds(state, romeCap).buildings.some((b) => b.id === 'world_bank')).toBe(true);

    // Even after Rome completes its World Bank, Egypt can still build its own charter.
    romeCap.wonders = ['world_bank'];
    expect(hasWorldBank(state, rome.id)).toBe(true);
    expect(getAvailableBuilds(state, egyptCap).buildings.some((b) => b.id === 'world_bank')).toBe(true);
  });

  it('enforces branchBlock, pricing discounts/surcharges, war cancellation of openings, permanence of open branches, expel cooldown, and liftEmbargo', () => {
    let state = established(19, 24, 16, 3);
    const [rome, egypt, greece] = [state.civs[0]!, state.civs[1]!, state.civs[2]!];
    const romeCap = Object.values(state.cities).find((c) => c.ownerCivId === rome.id && c.isCapital)!;
    rome.unlockedTechs.push('economics');
    rome.economicStanding = BALANCE.standing.target;

    // Blocked without World Bank
    expect(branchBlock(state, rome.id, egypt.id)).toMatch(/Charter/i);
    romeCap.wonders = ['world_bank'];

    // Blocked when unmet
    expect(branchBlock(state, rome.id, egypt.id)).toMatch(/not met/i);

    // Meet Egypt and Greece
    state.diplomacy[pairKey(rome.id, egypt.id)] = { status: 'peace', met: true, contested: 0, deals: [] };
    state.diplomacy[pairKey(rome.id, greece.id)] = { status: 'alliance', met: true, contested: 0, deals: [] };
    state.diplomacy[pairKey(egypt.id, greece.id)] = { status: 'peace', met: true, contested: 0, deals: [] };

    // Ally price < peace price < embargoed price
    const peacePrice = branchPrice(state, rome.id, egypt.id);
    const allyPrice = branchPrice(state, rome.id, greece.id);
    expect(allyPrice).toBeLessThan(peacePrice);

    // Blocked if insufficient gold
    rome.gold = peacePrice - 1;
    expect(branchBlock(state, rome.id, egypt.id)).toMatch(/Need/i);

    // Open branch in Egypt
    rome.gold = 20000;
    const opened = applyCommand(state, { type: 'OPEN_BRANCH', civId: rome.id, targetCivId: egypt.id });
    expect(opened.events).toContainEqual(expect.objectContaining({ type: 'BRANCH_OPENING', civId: rome.id, targetCivId: egypt.id }));
    expect(opened.events).toContainEqual(expect.objectContaining({ type: 'GLOBAL_ALERT', project: 'world_bank_branch', civId: rome.id, targetCivId: egypt.id }));
    state = opened.nextState;

    // Egypt expels the in-progress opening branch
    state.activeCivIndex = 1;
    const expelled = applyCommand(state, { type: 'CLOSE_BRANCH', civId: egypt.id, targetCivId: rome.id });
    expect(expelled.events).toContainEqual(expect.objectContaining({ type: 'BRANCH_CLOSED', civId: rome.id, targetCivId: egypt.id, reason: 'expelled' }));
    state = expelled.nextState;
    expect(branchState(state, rome.id, egypt.id)).toBeUndefined();
    expect(branchBlock(state, rome.id, egypt.id)).toMatch(/Expelled/i);

    // Cooldown expires; open branch in Egypt and let it mature to 'open'
    state.turn += BALANCE.branch.expelCooldownTurns;
    state.activeCivIndex = 0;
    state = applyCommand(state, { type: 'OPEN_BRANCH', civId: rome.id, targetCivId: egypt.id }).nextState;
    state.turn += BALANCE.branch.openTurns;
    const matured = resolveEndTurn(state, rome.id);
    expect(matured).toContainEqual(expect.objectContaining({ type: 'BRANCH_OPENED', civId: rome.id, targetCivId: egypt.id }));
    expect(branchState(state, rome.id, egypt.id)?.status).toBe('open');

    // Established branch CANNOT be expelled and survives war
    expect(closeBranchBlock(state, egypt.id, rome.id)).toMatch(/cannot be expelled/i);
    state.activeCivIndex = 1;
    state = applyCommand(state, { type: 'DECLARE_WAR', civId: egypt.id, targetCivId: rome.id }).nextState;
    expect(branchState(state, rome.id, egypt.id)?.status).toBe('open');

    // Embargo raises price and can be lifted via TRADE_DEAL liftEmbargo
    state.diplomacy[pairKey(rome.id, greece.id)] = {
      status: 'peace',
      met: true,
      contested: 0,
      deals: [],
      embargoes: { [greece.id]: state.turn + 12 },
    };
    const embargoPrice = branchPrice(state, rome.id, greece.id);
    expect(embargoPrice).toBeGreaterThan(allyPrice);
    state.activeCivIndex = 0;
    const lifted = applyCommand(state, {
      type: 'TRADE_DEAL',
      civId: rome.id,
      targetCivId: greece.id,
      offer: { gold: 250, resources: [] },
      request: { gold: 0, resources: [], liftEmbargo: true },
    });
    expect(lifted.events[0]?.type).toBe('DIPLOMACY_CHANGED');
    expect(lifted.nextState.diplomacy[pairKey(rome.id, greece.id)]?.embargoes).toBeUndefined();
  });

  it('migrates old saves by seeding economicStanding and stripping bankTurns/investedGold', () => {
    const state = established(31, 24, 16, 2);
    const rome = state.civs[0]!;
    const cap = Object.values(state.cities).find((c) => c.ownerCivId === rome.id && c.isCapital)!;
    rome.gold = 7500;
    delete rome.economicStanding;
    (rome as unknown as Record<string, unknown>).investedGold = 3000;
    (cap as unknown as Record<string, unknown>).bankTurns = 3;
    (cap as unknown as Record<string, unknown>).bankDelayTotal = 1;

    const restored = restoreGameState(state);
    expect(restored.civs[0]!.economicStanding).toBeGreaterThan(0);
    expect('investedGold' in restored.civs[0]!).toBe(false);
    expect('bankTurns' in restored.cities[cap.id]!).toBe(false);
    expect('bankDelayTotal' in restored.cities[cap.id]!).toBe(false);
  });

  it('AI on economic plan opens a branch when chartered and affordable', () => {
    const state = established(55, 24, 16, 2);
    const [rome, egypt] = [state.civs[0]!, state.civs[1]!];
    rome.isHuman = false;
    rome.aiVictoryPath = 'economic';
    rome.unlockedTechs.push('economics');
    rome.economicStanding = BALANCE.standing.target;
    rome.gold = 10000;
    const romeCap = Object.values(state.cities).find((c) => c.ownerCivId === rome.id && c.isCapital)!;
    romeCap.wonders = ['world_bank'];
    state.diplomacy[pairKey(rome.id, egypt.id)] = { status: 'peace', met: true, contested: 0, deals: [] };

    const res = runAiTurn(state);
    expect(res.events).toContainEqual(expect.objectContaining({ type: 'BRANCH_OPENING', civId: rome.id, targetCivId: egypt.id }));
    expect(BUILDINGS_BY_ID.world_bank!.cost).toBeGreaterThan(100);
  });

  it('scales standingTarget on smaller maps and bounds branch expulsion to once per non-ally host', () => {
    const small = established(56, 24, 16, 4);
    const full = established(56, 24, 16, 6);
    expect(standingTarget(full)).toBe(BALANCE.standing.target);
    expect(standingTarget(small)).toBeLessThan(BALANCE.standing.target);
    const [rome, egypt] = [small.civs[0]!, small.civs[1]!];
    const key = pairKey(rome.id, egypt.id);
    small.diplomacy[key] = {
      status: 'alliance', met: true, contested: 0, deals: [],
      branches: { [rome.id]: { status: 'opening', readyTurn: small.turn + 5 } },
    };
    expect(closeBranchBlock(small, egypt.id, rome.id)).toMatch(/ally/i);
    small.diplomacy[key]!.status = 'peace';
    small.diplomacy[key]!.branchExpelledUntil = { [rome.id]: small.turn - 1 };
    expect(closeBranchBlock(small, egypt.id, rome.id)).toMatch(/already expelled/i);
  });
});
