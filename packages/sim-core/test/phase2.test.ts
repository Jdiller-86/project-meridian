import { established } from './established.js';
import { describe, expect, it } from 'vitest';
import { CIV_LIST, UNITS_BY_ID } from '@meridian/content';
import {
  greatPersonThreshold,
  applyCommand,
  availableResource,
  chebyshevDistance,
  computeCityYields,
  getAvailableBuilds,
  hasBit,
  getNeighbors8,
  getReachableTiles,
  getTileIndex,
  getTileMoveCost,
  pairKey,
  previewCombat,
  productionOrder,
  rebuildBorders,
  recomputeVisibility,
  relation,
  relationshipFactors,
  resolveLoyalty,
  loyaltyOutlook,
  runAiTurn,
  restoreGameState,
  settleSite,
  setBit,
} from '../src/index.js';

function fixture() {
  const s = established(2026);
  for (const t of s.map.tiles) {
    t.terrain = 'plains';
    t.resource = null;
    t.hasRuins = false;
    t.hasBarbarianCamp = false;
  }
  const rome = s.cities.city_rome_1!,
    egypt = s.cities.city_egypt_1!;
  rome.pos = { x: 0, y: 10 };
  egypt.pos = { x: 12, y: 10 };
  rebuildBorders(s);
  const tile = (x: number, y: number) => s.map.tiles[getTileIndex(x, y, s.map.width)]!;
  return { s, rome, egypt, tile };
}
describe('Culture, supply and frontier loyalty', () => {
  it('reaches each exact rounded footprint and resolves wraparound pressure and ties', () => {
    const { s, rome, egypt, tile } = fixture();
    for (const [culture, count, level] of [
      [0, 9, 1],
      [20, 21, 2],
      [100, 37, 3],
      [300, 57, 4],
      [800, 81, 5],
    ] as const) {
      rome.cultureTotal = culture;
      rebuildBorders(s);
      expect(s.map.tiles.filter((t) => t.ownerCityId === rome.id)).toHaveLength(count);
      expect(rome.borderLevel).toBe(level);
    }
    egypt.pos = { x: 28, y: 10 };
    rome.cultureTotal = egypt.cultureTotal = 100;
    rebuildBorders(s);
    expect(tile(30, 10).ownerCityId).toBe(egypt.id);
    rome.cultureTotal++;
    rebuildBorders(s);
    expect(tile(30, 10).ownerCityId).toBe(rome.id);
    expect(relation(s, rome.ownerCivId, egypt.ownerCivId).contested).toBeGreaterThan(0);
  });
  it('routes to the nearest accessible friendly city, uses roads at half cost, and gates resource units', () => {
    const { s, rome, tile } = fixture();
    rome.cultureTotal = 100;
    tile(30, 10).resource = 'iron';
    tile(31, 10).terrain = 'mountain';
    rebuildBorders(s);
    expect(tile(30, 10).hasRoad).toBe(false);
    s.civs[0]!.unlockedTechs.push('iron_working');
    rebuildBorders(s);
    expect(s.map.tiles.filter((t) => t.hasRoad)).toHaveLength(0);
    expect(tile(31, 10).hasRoad).toBe(false);
    expect(getTileMoveCost(tile(30, 10), UNITS_BY_ID.warrior!, [])).toBe(1);
    expect(getAvailableBuilds(s, rome).units.map((u) => u.id)).toContain('swordsman');
    for (const n of getNeighbors8(tile(30, 10), s.map.width, s.map.height))
      tile(n.x, n.y).terrain = 'mountain';
    rebuildBorders(s);
    expect(availableResource(s, rome.ownerCivId, 'iron')).toBe(0);
    expect(getAvailableBuilds(s, rome).units.map((u) => u.id)).not.toContain('swordsman');
  });
  it('keeps the oldest export across trading partners when supply drops', () => {
    const s = established(2026, 36, 36, 3);
    const [seller, newer, older] = s.civs;
    const capital = s.cities['city_' + seller!.templateId + '_1']!;
    for (const tile of s.map.tiles) tile.resource = null;
    s.map.tiles[getTileIndex(capital.pos.x, capital.pos.y, s.map.width)]!.resource = 'wine';
    const trade = (buyer: string, expires: number) => ({
      met: true, status: 'peace' as const, contested: 0,
      deals: [{ seller: seller!.id, buyer, resource: 'wine' as const, gold: 1, expires }],
    });
    const first = trade(newer!.id, s.turn + 15);
    const second = trade(older!.id, s.turn + 10);
    s.diplomacy = { [pairKey(seller!.id, newer!.id)]: first, [pairKey(seller!.id, older!.id)]: second };
    rebuildBorders(s);
    expect(first.deals).toHaveLength(0);
    expect(second.deals).toHaveLength(1);
  });
  it('settles a pressured frontier peacefully on END_TURN and transfers supply in that command', () => {
    const { s, rome, egypt, tile } = fixture();
    s.units = {};
    const frontier = (s.cities.frontier = {
      ...rome,
      id: 'frontier',
      isCapital: false,
      loyalty: 1,
      pos: { x: 9, y: 10 },
    });
    egypt.cultureTotal = 800;
    egypt.buildings = ['temple', 'library'];
    tile(9, 10).resource = 'wine';
    const result = applyCommand(s, { type: 'END_TURN', civId: rome.ownerCivId });
    expect(result.events).toContainEqual({
      type: 'CITY_FLIPPED',
      cityId: frontier.id,
      from: rome.ownerCivId,
      to: egypt.ownerCivId,
    });
    expect(result.nextState.cities.frontier!.ownerCivId).toBe(egypt.ownerCivId);
    expect(result.nextState.civs[1]!.culturalMilestones).toBe(1);
    expect(availableResource(result.nextState, egypt.ownerCivId, 'wine')).toBe(1);
    expect(s.cities.frontier!.ownerCivId).toBe(rome.ownerCivId);
  });
  it('chooses the nearest city even when a farther city wins cultural pressure', () => {
    const { s, rome, tile } = fixture();
    rome.cultureTotal = 800;
    s.cities.outpost = {
      ...rome,
      id: 'outpost',
      pos: { x: 4, y: 10 },
      isCapital: false,
      cultureTotal: 0,
    };
    tile(3, 10).resource = 'wine';
    rebuildBorders(s);
    expect(tile(3, 10).ownerCityId).toBe(rome.id);
    expect(tile(3, 10).connectedResource).toBe(true);
    expect(s.map.tiles.some(t => t.hasRoad)).toBe(false);
  });
  it('rebuilds Phase 1 ownership, supply and visibility while preserving saved progress', () => {
    const { s, rome, tile } = fixture();
    s.version = 1;
    Reflect.deleteProperty(s, 'diplomacy');
    rome.cultureTotal = 20;
    tile(1, 10).resource = 'wine';
    const restored = restoreGameState(s);
    expect(restored.version).toBe(2);
    expect(restored.cities[rome.id]?.borderLevel).toBe(2);
    expect(availableResource(restored, rome.ownerCivId, 'wine')).toBe(1);
    expect(s.version).toBe(1);
  });
  it('restores the capital when citizens rejoin its founder', () => {
    const { s, rome, egypt, tile } = fixture();
    s.units = {};
    const founder = rome.ownerCivId;
    s.cities.outpost = { ...rome, id: 'outpost', isCapital: false, wonders: Array(40).fill('Ancient Wonder') };
    rome.ownerCivId = egypt.ownerCivId;
    rome.isCapital = false;
    rome.loyalty = 1;
    for (const n of getNeighbors8(rome.pos, s.map.width, s.map.height)) tile(n.x, n.y).ownerCivId = founder;
    expect(resolveLoyalty(s, egypt.ownerCivId)).toContainEqual({ type: 'CITY_FLIPPED', cityId: rome.id, from: egypt.ownerCivId, to: founder });
    expect(rome.isCapital).toBe(true);
  });
  it('resumes stored inspiration and reports all earned Great People in one event', () => {
    const { s } = fixture();
    const civ = s.civs[s.activeCivIndex]!;
    // Progressive thresholds: each Great Person costs the step more than the last.
    civ.greatPersonCulture = [0, 1, 2].reduce((sum, n) => sum + greatPersonThreshold(civ, n), 0);
    const result = applyCommand(restoreGameState(s), { type: 'END_TURN', civId: civ.id });
    expect(result.events.filter(e => e.type === 'GREAT_PERSON')).toEqual([{ type: 'GREAT_PERSON', civId: civ.id, count: 3 }]);
    expect(result.nextState.civs[0]!.greatPeople).toBe((civ.greatPeople ?? 0) + 3);
  });
  it('rejects unreadable era and city inventory values before resuming a campaign', () => {
    const { s, rome } = fixture();
    Reflect.set(s.civs[0]!, 'era', 5);
    expect(() => restoreGameState(s)).toThrow('Invalid game data');
    s.civs[0]!.era = 1;
    Reflect.set(rome, 'wonders', 'Ancient Wonder');
    expect(() => restoreGameState(s)).toThrow('Invalid game data');
  });
  it('requires three tiles from one nearby rival, caps garrison protection, clamps loss and flips once', () => {
    const { s, rome, egypt, tile } = fixture();
    s.units = {};
    rome.isCapital = false;
    rome.loyalty = 80;
    egypt.buildings = ['library', 'temple'];
    const ring = getNeighbors8(rome.pos, s.map.width, s.map.height);
    for (const n of ring.slice(0, 2)) tile(n.x, n.y).ownerCivId = egypt.ownerCivId;
    resolveLoyalty(s, rome.ownerCivId);
    expect(rome.loyalty).toBe(84);
    tile(ring[2]!.x, ring[2]!.y).ownerCivId = egypt.ownerCivId;
    // Egypt's heartland is twelve tiles away: too far to pull at Rome.
    expect(loyaltyOutlook(s,rome)).toMatchObject({rival:egypt.ownerCivId, rivalCulture:0, loss:0});
    egypt.pos = { x: 4, y: 10 };
    const near = loyaltyOutlook(s,rome);
    expect(near.rivalCulture).toBeGreaterThan(near.homeCulture);
    expect(near.loss).toBe(Math.min(15, Math.ceil((near.rivalCulture - near.homeCulture) * 0.5)));
    expect(loyaltyOutlook(s,{...rome,isCapital:true})).toMatchObject({rival:null, rate:0, projected:84});
    // Allies and declared friends exert no pressure on each other's towns.
    s.diplomacy[pairKey(rome.ownerCivId, egypt.ownerCivId)] = { met: true, contested: 0, deals: [], status: 'alliance' };
    expect(loyaltyOutlook(s,rome)).toMatchObject({rival:null, loss:0});
    delete s.diplomacy[pairKey(rome.ownerCivId, egypt.ownerCivId)];
    const guard = established(2).units.unit_rome_warrior_1!;
    s.units[guard.id] = { ...guard, pos: rome.pos };
    expect(loyaltyOutlook(s, rome)).toMatchObject({ garrisonProtection: 3 });
    egypt.wonders = Array(100).fill('Ancient Wonder');
    rome.loyalty = 16;
    expect(loyaltyOutlook(s, { ...rome, buildings: ['courthouse'] })).toMatchObject({
      buildingProtection: 3, loss: 12, projected: 4,
    });
    resolveLoyalty(s, rome.ownerCivId);
    expect(rome.loyalty).toBe(1);
    expect(resolveLoyalty(s, rome.ownerCivId)).toContainEqual({
      type: 'CITY_FLIPPED',
      cityId: rome.id,
      from: 'civ_rome',
      to: 'civ_egypt',
    });
    expect(rome.loyalty).toBe(100);
    expect(s.civs[1]!.culturalMilestones).toBe(1);
    // The old garrison marches out instead of defecting with the townsfolk.
    expect(s.units[guard.id]!.ownerCivId).toBe('civ_rome');
    expect(s.units[guard.id]!.pos).not.toEqual(rome.pos);
  });
});
describe('Six-civ utility turns and diplomacy', () => {
  it('seeds balanced, spaced starts, revealed luxuries, hidden strategics, camps and ruins', () => {
    for (const n of [4, 5, 6]) {
      const s = established(7, 44, 28, n),
        cities = Object.values(s.cities);
      expect(cities).toHaveLength(n);
      expect(new Set(CIV_LIST.map((c) => c.color)).size).toBe(6);
      for (const city of cities) {
        expect(cities.every((c) => c === city || chebyshevDistance(city.pos, c.pos, 44) >= 8)).toBe(
          true,
        );
        expect(
          s.map.tiles.some((t) => t.connectedResource && t.ownerCivId === city.ownerCivId),
        ).toBe(true);
        for (const id of ['horses', 'iron'])
          expect(
            s.map.tiles.some((t) => t.resource === id && chebyshevDistance(t, city.pos, 44) <= 3),
          ).toBe(true);
      }
      expect(s.map.tiles.some((t) => t.hasRuins)).toBe(true);
      expect(s.map.tiles.some((t) => t.hasBarbarianCamp)).toBe(true);
    }
  });
  it('gathers three nearby warriors, forms an army, and captures a visible unguarded rival city', () => {
    const { s, rome, egypt } = fixture();
    const warriors = Object.values(s.units).filter(
      (u) => u.ownerCivId === rome.ownerCivId && u.typeId === 'warrior',
    );
    s.units = Object.fromEntries(
      warriors.map((u, i) => {
        u.pos = { x: 3 + i, y: 10 };
        u.movesLeft = 2;
        return [u.id, u];
      }),
    );
    egypt.pos = { x: 2, y: 10 };
    s.diplomacy[pairKey(rome.ownerCivId, egypt.ownerCivId)] = {
      status: 'war',
      met: true,
      contested: 0,
      deals: [],
    };
    recomputeVisibility(s, rome.ownerCivId);
    const one = runAiTurn(s),
      two = runAiTurn(s);
    expect(one.events).toEqual(two.events);
    expect(one.nextState).toEqual(two.nextState);
    expect(one.events.some((e) => e.type === 'ARMY_FORMED')).toBe(true);
    // The assault itself is the AI's decision; the outcome is a dice roll.
    const assault = one.events.find((e) => e.type === 'COMBAT_RESOLVED' && e.target.x === egypt.pos.x && e.target.y === egypt.pos.y);
    expect(assault).toBeTruthy();
    if (assault?.type === 'COMBAT_RESOLVED' && assault.attackerWon) expect(assault.capturedCityId).toBe(egypt.id);
    expect(s.cities[egypt.id]!.ownerCivId).toBe('civ_egypt');
  });
  it('uses the exact aggressive and standard thresholds for an even fight', () => {
    for (const index of [0, 1]) {
      const { s, tile } = fixture();
      s.activeCivIndex = index;
      const owner = s.civs[index]!.id,
        own = s.units.unit_rome_warrior_1!,
        enemy = s.units.unit_barb_1!;
      own.ownerCivId = owner;
      own.pos = { x: 7, y: 5 };
      enemy.pos = { x: 8, y: 5 };
      s.units = { [own.id]: own, [enemy.id]: enemy };
      tile(8, 5).terrain = 'plains';
      recomputeVisibility(s, owner);
      expect(previewCombat(s, own.id, enemy.pos)?.winProbability).toBe(50);
      expect(runAiTurn(s).events.some((e) => e.type === 'COMBAT_RESOLVED')).toBe(index === 0);
    }
  });
  it('boosts a feasible settler and switches to defense under local threat', () => {
    const { s, rome } = fixture();
    s.units = {};
    rome.population = 3;
    rome.buildings.push('library');
    s.civs[0]!.unlockedTechs.push('bronze_working');
    expect(productionOrder(s, rome)).toMatchObject({ id: 'settler' });
    const enemy = established(2).units.unit_barb_1!;
    enemy.pos = { x: 1, y: 10 };
    s.units[enemy.id] = enemy;
    recomputeVisibility(s, rome.ownerCivId);
    expect(productionOrder(s, rome)).toMatchObject({ id: 'archer' });
  });
  it('keeps one garrison and lets spare armies patrol explored ground', () => {
    const { s, rome } = fixture();
    const u = s.units.unit_rome_warrior_1!;
    s.units = {
      first: { ...u, id: 'first', pos: rome.pos, isArmy: true },
      second: { ...u, id: 'second', pos: rome.pos, isArmy: true },
    };
    for (const t of s.map.tiles) t.hasRuins = false;
    s.civs[0]!.exploredBitset.fill(-1);
    const res = runAiTurn(s);
    expect(res.nextState.units.first!.pos).toEqual(rome.pos);
    expect(res.nextState.units.first!.fortified).toBe(true);
    expect(res.events.some((e) => e.type === 'UNIT_MOVED' && e.unitId === 'second')).toBe(true);
  });
  it('rests wounded AI units when safe and scores settleSite by tile yields', () => {
    const { s, rome, tile } = fixture();
    const u = s.units.unit_rome_warrior_1!;
    s.units = { wounded: { ...u, id: 'wounded', pos: { x: 4, y: 10 }, hp: 2, maxHp: 6 } };
    const res = runAiTurn(s);
    expect(res.events).toContainEqual({ type: 'UNIT_REST_CHANGED', unitId: 'wounded', resting: true });
    for (const t of s.map.tiles) Object.assign(t, { terrain: 'tundra', resource: null });
    tile(3, 10).terrain = 'grassland';
    tile(3, 10).resource = 'wheat';
    s.civs[0]!.exploredBitset.fill(-1);
    const picked = settleSite(s, rome.pos, rome.ownerCivId)!;
    expect(Math.max(Math.abs(picked.x - 3), Math.abs(picked.y - 10))).toBeLessThanOrEqual(1);
  });
  it('settles where a city can grow: food land over equally rich production land', () => {
    const { s, rome, tile } = fixture();
    const w = s.map.width;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      tile((w - 5 + dx) % w, 10 + dy).terrain = (dx + dy) % 2 ? 'hills' : 'forest';
      tile(5 + dx, 10 + dy).terrain = 'grassland';
    }
    s.civs[0]!.exploredBitset.fill(-1);
    const picked = settleSite(s, rome.pos, rome.ownerCivId)!;
    expect(chebyshevDistance(picked, { x: 5, y: 10 }, w)).toBeLessThanOrEqual(1);
  });
  it('does not count land another city already holds toward a site', () => {
    const { s, rome, egypt, tile } = fixture();
    const w = s.map.width;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      Object.assign(tile(6 + dx, 10 + dy), { terrain: 'grassland', ownerCityId: egypt.id });
      tile((w - 6 + dx) % w, 10 + dy).terrain = 'grassland';
    }
    s.civs[0]!.exploredBitset.fill(-1);
    const picked = settleSite(s, rome.pos, rome.ownerCivId)!;
    // The free grassland to the west wins over the land Egypt already works to the east.
    expect(chebyshevDistance(picked, { x: w - 6, y: 10 }, w)).toBeLessThan(chebyshevDistance(picked, { x: 6, y: 10 }, w));
  });
  it("keeps a computer court's balanced city growing when its land allows, and leaves the player's choice alone", () => {
    const { s, rome } = fixture();
    const civ = s.civs.find(c => c.id === rome.ownerCivId)!;
    rome.population = 2;
    rome.focus = 'balanced';
    rome.lockedTiles = [];
    const owned = s.map.tiles.filter(t => t.ownerCityId === rome.id && (t.x !== rome.pos.x || t.y !== rome.pos.y));
    owned.forEach((t, i) => Object.assign(t, { terrain: i < 2 ? 'grassland' : 'forest', improvement: null, hasRiver: false }));
    civ.isHuman = true;
    const player = computeCityYields(s, rome).netFood;
    civ.isHuman = false;
    expect(player).toBeLessThanOrEqual(0);
    expect(computeCityYields(s, rome).netFood).toBeGreaterThanOrEqual(1);
    rome.focus = 'production';
    expect(computeCityYields(s, rome).netFood).toBe(player);
  });
  it('values a strategic deposit only after scouting it and learning its reveal technology', () => {
    const { s, rome, tile } = fixture();
    const civ = s.civs[0]!;
    const site = () => settleSite(s, rome.pos, civ.id);
    const deposit = tile(3, 10);
    const i = getTileIndex(deposit.x, deposit.y, s.map.width);
    civ.visibleBitset.fill(0);
    civ.exploredBitset.fill(-1);
    civ.exploredBitset[i >>> 5]! &= ~(1 << (i % 32));
    const baseline = site();
    deposit.resource = 'oil';
    civ.unlockedTechs.push('combustion');
    expect(site()).toEqual(baseline);
    civ.unlockedTechs.pop();
    setBit(civ.exploredBitset, i);
    const scouted = site();
    deposit.resource = null;
    expect(site()).toEqual(scouted);
    deposit.resource = 'oil';
    civ.unlockedTechs.push('combustion');
    expect(site()).not.toEqual(scouted);
    expect(chebyshevDistance(site()!, deposit, s.map.width)).toBeLessThanOrEqual(1);
  });
  it('scouts the frontier without reading hidden terrain, camps, cities or units', () => {
    const { s, rome, egypt, tile } = fixture();
    const civ = s.civs[0]!;
    s.units = {};
    civ.exploredBitset.fill(0);
    civ.visibleBitset.fill(0);
    recomputeVisibility(s, civ.id);
    const site = () => settleSite(s, rome.pos, civ.id);
    const frontier = site()!;
    const i = getTileIndex(frontier.x, frontier.y, s.map.width);
    expect(hasBit(civ.exploredBitset, i)).toBe(false);
    const hidden = tile(frontier.x, frontier.y);
    hidden.terrain = 'mountain';
    hidden.hasBarbarianCamp = true;
    hidden.ownerCivId = egypt.ownerCivId;
    s.cities.secret = { ...egypt, id: 'secret', pos: frontier, seenBy: [] };
    s.units.secret = { ...established(2).units.unit_egypt_warrior_1!, id: 'secret', pos: frontier };
    expect(site()).toEqual(frontier);
    setBit(civ.exploredBitset, i);
    expect(site()).not.toEqual(frontier); // The mountain is now charted.
    hidden.terrain = 'plains';
    expect(site()).toEqual(frontier); // The foreign unit, camp and border are still out of sight.
    s.cities.secret.seenBy = [civ.id];
    expect(site()).not.toEqual(frontier); // A remembered city still blocks the site.
    s.cities.secret.seenBy = [];
    setBit(civ.visibleBitset, i);
    expect(site()).not.toEqual(frontier);
  });
  it('keeps a fast settler’s immediate route inside its current sight', () => {
    const { s, rome } = fixture();
    const civ = s.civs[0]!;
    const settler = s.units.unit_rome_settler_1!;
    s.units = { [settler.id]: settler };
    settler.pos = rome.pos;
    settler.movesLeft = 3;
    recomputeVisibility(s, civ.id);
    const target = getTileIndex(3, 10, s.map.width);
    expect(hasBit(civ.visibleBitset, target)).toBe(false);
    expect(getReachableTiles(s, settler.id).has('3,10')).toBe(true);
    expect(getReachableTiles(s, settler.id, undefined, civ).has('3,10')).toBe(false);
  });
  it('buys a defender under threat and uses accumulated production when an empty capital is besieged and broke', () => {
    const { s, rome, egypt } = fixture();
    s.civs[0]!.gold = 200;
    s.units = {};
    s.diplomacy[pairKey(rome.ownerCivId, egypt.ownerCivId)] = { status: 'war', met: true, contested: 0, deals: [] };
    const raider = established(2).units.unit_egypt_warrior_1!;
    raider.pos = { x: 2, y: 10 };
    s.units[raider.id] = raider;
    recomputeVisibility(s, rome.ownerCivId);
    const res = runAiTurn(s);
    expect(res.events.some((e) => e.type === 'UNIT_PURCHASED' && e.cityId === rome.id)).toBe(true);

    s.civs[0]!.gold = 0;
    s.civs[0]!.unlockedTechs.push('pottery');
    rome.productionQueue = [{ kind: 'building', id: 'granary' }];
    rome.productionProgress = UNITS_BY_ID.warrior!.cost;
    raider.pos = { x: 1, y: 10 };
    recomputeVisibility(s, rome.ownerCivId);
    expect(runAiTurn(s).events).toContainEqual({ type: 'PRODUCTION_SET', cityId: rome.id, itemId: 'warrior' });
    const guard = established(2).units.unit_rome_warrior_1!;
    s.units[guard.id] = { ...guard, pos: rome.pos, resting: true };
    expect(runAiTurn(s).events).not.toContainEqual({ type: 'PRODUCTION_SET', cityId: rome.id, itemId: 'warrior' });
  });
  it('phases out obsolete units when their trainable upgrade is available and applies war weariness', () => {
    const { s, rome, egypt, tile } = fixture();
    const civ = s.civs[0]!;
    civ.unlockedTechs.push('iron_working');
    tile(1, 10).resource = 'iron';
    rebuildBorders(s);
    const withIron = getAvailableBuilds(s, rome).units.map((u) => u.id);
    expect(withIron).toContain('swordsman');
    expect(withIron).not.toContain('warrior');
    // Losing Iron restores Warrior so the city is never unable to train troops.
    tile(1, 10).resource = null;
    rebuildBorders(s);
    expect(getAvailableBuilds(s, rome).units.map((u) => u.id)).toContain('warrior');
    // Active war reduces happyCap via war weariness.
    const peaceCap = computeCityYields(s, rome).happyCap;
    s.diplomacy[pairKey(rome.ownerCivId, egypt.ownerCivId)] = { status: 'war', met: true, contested: 0, deals: [] };
    expect(computeCityYields(s, rome).happyCap).toBe(peaceCap - 1);
  });
  it('applies third-party warmonger penalties on formal war and restrains early AI wars', () => {
    const s = established(2026, 20, 20, 3);
    const [rome, egypt, greece] = s.civs;
    for (const [a, b] of [
      [rome!.id, egypt!.id],
      [rome!.id, greece!.id],
      [egypt!.id, greece!.id],
    ] as const) {
      s.diplomacy[pairKey(a, b)] = { status: 'peace', met: true, contested: 0, deals: [] };
    }
    // Early turn (< 18): Aggressive Rome with only starting units should not immediately declare war.
    s.turn = 6;
    const afterAi = runAiTurn(s).nextState;
    expect(afterAi.diplomacy[pairKey(rome!.id, egypt!.id)]?.status).toBe('peace');
    // Formal war declaration imposes a warmonger penalty on third-party Greece.
    const declared = applyCommand(s, { type: 'DECLARE_WAR', civId: rome!.id, targetCivId: egypt!.id }).nextState;
    const greeceRel = declared.diplomacy[pairKey(rome!.id, greece!.id)]!;
    expect((greeceRel.warReactions ?? []).some((r) => r.change < 0)).toBe(true);
  });
  it('keeps at least one garrison in every city at war, recalls guards to empty cities, and builds boats on coastal cities', () => {
    const { s, rome, egypt, tile } = fixture();
    const civ = s.civs[0]!;
    civ.isHuman = false;
    civ.unlockedTechs.push('alphabet');
    // Place Rome on coast with 2 warriors and basic library so it builds a coastal Galley.
    tile(1, 10).terrain = 'coast';
    rome.population = 1;
    rome.buildings.push('library');
    const w = s.units.unit_rome_warrior_1!;
    s.units = {
      guard: { ...w, id: 'guard', pos: { ...rome.pos }, movesLeft: 1, fortified: false },
      spare: { ...w, id: 'spare', pos: { x: 0, y: 11 }, movesLeft: 1, fortified: false },
    };
    // Coastal city with 0 ships and alphabet unlocked should choose to build a Galley.
    const order = productionOrder(s, rome);
    expect(order).toEqual({ type: 'SET_PRODUCTION', cityId: rome.id, kind: 'unit', id: 'galley' });
    // At war with an adjacent weak enemy: sole city guard must NOT abandon Rome to melee-attack.
    s.diplomacy[pairKey(rome.ownerCivId, egypt.ownerCivId)] = { status: 'war', met: true, contested: 0, deals: [] };
    s.units = {
      guard: { ...w, id: 'guard', pos: { ...rome.pos }, movesLeft: 1, fortified: false },
      raider: { ...w, id: 'raider', ownerCivId: egypt.ownerCivId, pos: { x: 0, y: 11 }, hp: 1, movesLeft: 1 },
    };
    recomputeVisibility(s, rome.ownerCivId);
    const afterWarTurn = runAiTurn(s).nextState;
    expect(afterWarTurn.units.guard?.pos).toEqual(rome.pos);
    // If a city is empty and a friendly land defender is nearby, AI recalls it into the city.
    s.units = {
      nearby: { ...w, id: 'nearby', pos: { x: 0, y: 11 }, movesLeft: 1, fortified: false },
    };
    const afterRecall = runAiTurn(s).nextState;
    expect(afterRecall.units.nearby?.pos).toEqual(rome.pos);
  });
  it('hands city defense to the remaining troop after a stacked defender attacks', () => {
    const { s, rome, egypt } = fixture();
    s.diplomacy[pairKey(rome.ownerCivId, egypt.ownerCivId)] = { status: 'war', met: true, contested: 0, deals: [] };
    const warrior = s.units.unit_rome_warrior_1!;
    const infantry = { ...warrior, typeId: 'infantry', pos: rome.pos, movesLeft: 1, fortified: false };
    const raider = { ...warrior, ownerCivId: egypt.ownerCivId, hp: 1 };
    s.units = {
      first: { ...infantry, id: 'first' },
      second: { ...infantry, id: 'second' },
      east: { ...raider, id: 'east', pos: { x: 1, y: 10 } },
      south: { ...raider, id: 'south', pos: { x: 0, y: 11 } },
    };
    recomputeVisibility(s, rome.ownerCivId);
    const result = runAiTurn(s, undefined, { tacticalOnly: true });
    const attacks = result.events.filter(e => e.type === 'COMBAT_RESOLVED');
    expect(attacks.map(e => e.attackerId)).toEqual(['first']);
    expect(result.nextState.units.second).toMatchObject({ pos: rome.pos, fortified: true });

    rome.wonders = ['united_nations'];
    s.units.reinforcement = { ...infantry, id: 'reinforcement', pos: { x: 0, y: 9 } };
    const council = runAiTurn(s, undefined, { tacticalOnly: true });
    for (const id of ['first', 'second', 'reinforcement']) {
      expect(council.nextState.units[id]?.pos).toEqual(rome.pos);
    }

    s.units = {
      bow: { ...infantry, id: 'bow', typeId: 'archer' },
      east: { ...raider, id: 'east', pos: { x: 2, y: 10 } },
    };
    recomputeVisibility(s, rome.ownerCivId);
    const volley = runAiTurn(s, undefined, { tacticalOnly: true });
    expect(volley.events).toContainEqual(expect.objectContaining({ type: 'RANGED_ATTACK_RESOLVED', attackerId: 'bow' }));
    expect(volley.nextState.units.bow?.pos).toEqual(rome.pos);
  });
  it('wakes resting units under threat, re-queues after rush-buy, offers peace when losing, and preserves last transport', () => {
    // 1. Resting unit wakes up when a wartime enemy approaches within 2 tiles.
    const { s, rome, egypt } = fixture();
    const w = s.units.unit_rome_warrior_1!;
    s.diplomacy[pairKey(rome.ownerCivId, egypt.ownerCivId)] = {
      status: 'war',
      met: true,
      contested: 0,
      deals: [],
      pastWarTurn: 1,
    };
    s.units = {
      sleeper: { ...w, id: 'sleeper', pos: { ...rome.pos }, hp: 4, maxHp: 6, movesLeft: 1, resting: true },
      enemy: { ...w, id: 'enemy', ownerCivId: egypt.ownerCivId, pos: { x: 0, y: 12 }, hp: 6, maxHp: 6, movesLeft: 1 },
    };
    recomputeVisibility(s, rome.ownerCivId);
    const wakeRes = runAiTurn(s);
    expect(wakeRes.events.some((e) => e.type === 'UNIT_REST_CHANGED' && e.unitId === 'sleeper' && !e.resting)).toBe(true);

    // 2. Rush-buy immediately queues the next item on the same turn (no idle turn).
    const f2 = fixture();
    f2.s.civs[0]!.gold = 500;
    f2.rome.productionQueue = [{ kind: 'building', id: 'library' }];
    f2.rome.productionProgress = 5;
    const rushRes = runAiTurn(f2.s);
    expect(rushRes.nextState.cities[f2.rome.id]!.buildings).toContain('library');
    expect(rushRes.nextState.cities[f2.rome.id]!.productionQueue.length).toBeGreaterThan(0);

    // 3. Losing AI (1 city) offers peace to AI rivals after >= 8 turns of war, but never forces unilateral peace on humans.
    const f3 = fixture();
    f3.s.turn = 12;
    f3.s.civs[1]!.isHuman = false;
    f3.s.diplomacy[pairKey(f3.rome.ownerCivId, f3.egypt.ownerCivId)] = {
      status: 'war',
      met: true,
      contested: 0,
      deals: [],
      pastWarTurn: 1,
    };
    // Both courts can see each other's whole army: this case is about losing, not about fog.
    for (const c of f3.s.civs) c.visibleBitset.fill(-1);
    const peaceRes = runAiTurn(f3.s);
    expect(relation(peaceRes.nextState, f3.rome.ownerCivId, f3.egypt.ownerCivId).status).toBe('peace');
    const f3Human = fixture();
    f3Human.s.turn = 12;
    f3Human.s.civs[1]!.isHuman = true;
    f3Human.s.diplomacy[pairKey(f3Human.rome.ownerCivId, f3Human.egypt.ownerCivId)] = {
      status: 'war',
      met: true,
      contested: 0,
      deals: [],
      pastWarTurn: 1,
    };
    const noForcePeace = runAiTurn(f3Human.s);
    expect(relation(noForcePeace.nextState, f3Human.rome.ownerCivId, f3Human.egypt.ownerCivId).status).toBe('war');

    // 4. Era 3 upgrades caravels along the transport line (Troopship), never into cargo-less cruisers.
    const f4 = fixture();
    const w4 = f4.s.units.unit_rome_warrior_1!;
    f4.s.civs[0]!.gold = 500;
    f4.s.civs[0]!.era = 3;
    f4.s.civs[0]!.unlockedTechs.push('navigation', 'steel', 'steam_power', 'combustion');
    f4.s.civs[0]!.resources = { ...f4.s.civs[0]!.resources, coal: 2 };
    f4.tile(1, 10).terrain = 'coast';
    f4.s.units.caravel1 = {
      ...w4,
      id: 'caravel1',
      typeId: 'caravel',
      pos: { x: 1, y: 10 },
      hp: 6,
      maxHp: 6,
      movesLeft: 4,
    };
    f4.tile(1, 11).terrain = 'coast';
    f4.s.units.caravel2 = { ...f4.s.units.caravel1!, id: 'caravel2', pos: { x: 1, y: 11 } };
    const keepTransport = runAiTurn(f4.s).nextState;
    for (const id of ['caravel1', 'caravel2'])
      expect(UNITS_BY_ID[keepTransport.units[id]!.typeId]!.cargoCapacity ?? 0).toBeGreaterThanOrEqual(3);
    expect(Object.values(keepTransport.units).some(u => u.typeId === 'assault_transport')).toBe(true);
  });
  it('prioritizes courthouse/aqueduct, offers alliances, uses tank double-attack, and builds siege/air units', () => {
    // 1. Disloyal city prioritizes courthouse; unhappy city prioritizes aqueduct.
    const { s, rome } = fixture();
    s.civs[0]!.unlockedTechs.push('code_of_laws', 'masonry', 'construction');
    rome.loyalty = 60;
    rome.loyaltyLoss = 5;
    rome.buildings.push('library');
    const courtOrder = productionOrder(s, rome);
    expect(courtOrder).toEqual({ type: 'SET_PRODUCTION', cityId: rome.id, kind: 'building', id: 'courthouse' });

    rome.loyalty = 100;
    rome.loyaltyLoss = 0;
    rome.buildings.push('courthouse');
    rome.population = 9;
    const happyOrder = productionOrder(s, rome);
    expect(happyOrder).toEqual({ type: 'SET_PRODUCTION', cityId: rome.id, kind: 'building', id: 'aqueduct' });

    // 2. AI offers alliance when score >= 3 and friendship is active.
    const f2 = fixture();
    f2.s.civs[1]!.isHuman = false;
    f2.s.diplomacy[pairKey(f2.rome.ownerCivId, f2.egypt.ownerCivId)] = {
      status: 'peace',
      met: true,
      contested: 0,
      deals: [],
      delegations: [f2.rome.ownerCivId, f2.egypt.ownerCivId],
      friendshipUntil: f2.s.turn + 10,
    };
    const allyState = runAiTurn(f2.s).nextState;
    expect(relation(allyState, f2.rome.ownerCivId, f2.egypt.ownerCivId).status).toBe('alliance');

    // 3. Tank (attacksPerTurn: 2) executes two attacks in one AI turn when targets remain.
    const f3 = fixture();
    const w3 = f3.s.units.unit_rome_warrior_1!;
    f3.s.diplomacy[pairKey(f3.rome.ownerCivId, f3.egypt.ownerCivId)] = {
      status: 'war',
      met: true,
      contested: 0,
      deals: [],
      pastWarTurn: 1,
    };
    f3.s.units = {
      guard: { ...w3, id: 'guard', pos: { ...f3.rome.pos }, hp: 6, maxHp: 6, movesLeft: 1, fortified: true },
      tank1: { ...w3, id: 'tank1', typeId: 'tank', pos: { x: 1, y: 10 }, hp: 10, maxHp: 10, movesLeft: 3, attacksUsed: 0 },
      target1: { ...w3, id: 'target1', ownerCivId: f3.egypt.ownerCivId, pos: { x: 2, y: 10 }, hp: 1, maxHp: 6, movesLeft: 1 },
      target2: { ...w3, id: 'target2', ownerCivId: f3.egypt.ownerCivId, pos: { x: 1, y: 11 }, hp: 1, maxHp: 6, movesLeft: 1 },
    };
    recomputeVisibility(f3.s, f3.rome.ownerCivId);
    const tankRes = runAiTurn(f3.s);
    const tankAttacks = tankRes.events.filter((e) => e.type === 'COMBAT_RESOLVED' && e.attackerId === 'tank1');
    expect(tankAttacks.length).toBe(2);
  });
  it('enforces FORM_ARMY integrity, hotseat human seat protection, alliance opinion check, and conquestOnly launch block', () => {
    // 1. FORM_ARMY inherits HP & moves (no full-heal/refresh exploit) and rejects impassable mountain tiles.
    const { s, tile } = fixture();
    const w = s.units.unit_rome_warrior_1!;
    tile(1, 10).terrain = 'mountain';
    s.units = {
      u1: { ...w, id: 'u1', pos: { x: 0, y: 10 }, hp: 2, maxHp: 6, movesLeft: 0 },
      u2: { ...w, id: 'u2', pos: { x: 0, y: 11 }, hp: 2, maxHp: 6, movesLeft: 0 },
      u3: { ...w, id: 'u3', pos: { x: 1, y: 11 }, hp: 2, maxHp: 6, movesLeft: 0 },
    };
    const badArmy = applyCommand(s, { type: 'FORM_ARMY', tile: { x: 1, y: 10 }, unitTypeId: 'warrior' });
    expect(badArmy.events[0]?.type).toBe('COMMAND_REJECTED');
    const goodArmy = applyCommand(s, { type: 'FORM_ARMY', tile: { x: 0, y: 10 }, unitTypeId: 'warrior' });
    const formed = Object.values(goodArmy.nextState.units).find((u) => u.isArmy);
    expect(formed).toBeDefined();
    expect(formed!.hp).toBeLessThan(formed!.maxHp);
    expect(formed!.movesLeft).toBe(0);

    // 2. Hotseat (sharedSeats: 2): AI does not unilaterally force peace on inactive human seat.
    const f2 = fixture();
    f2.s.sharedSeats = 2;
    f2.s.turn = 12;
    f2.s.civs[0]!.isHuman = false;
    f2.s.civs[1]!.isHuman = false;
    f2.s.diplomacy[pairKey(f2.rome.ownerCivId, f2.egypt.ownerCivId)] = {
      status: 'war',
      met: true,
      contested: 0,
      deals: [],
      pastWarTurn: 1,
    };
    const hotseatRes = runAiTurn(f2.s);
    expect(relation(hotseatRes.nextState, f2.rome.ownerCivId, f2.egypt.ownerCivId).status).toBe('war');

    // 3. LAUNCH_SPACESHIP is rejected in conquestOnly mode.
    const f3 = fixture();
    f3.s.conquestOnly = true;
    f3.s.civs[0]!.spaceshipModules = ['life_support', 'hab_module', 'fuel_cell', 'thruster'];
    const launchRes = applyCommand(f3.s, { type: 'LAUNCH_SPACESHIP', civId: f3.rome.ownerCivId });
    expect(launchRes.events[0]?.type).toBe('COMMAND_REJECTED');

    // 4. OFFER_ALLIANCE rejects hostile civs even with an active deal.
    const f4 = fixture();
    f4.s.diplomacy[pairKey(f4.rome.ownerCivId, f4.egypt.ownerCivId)] = {
      status: 'peace',
      met: true,
      contested: 0,
      deals: [{ seller: f4.rome.ownerCivId, buyer: f4.egypt.ownerCivId, resource: 'wine', gold: 0, expires: f4.s.turn + 10 }],
      pastWarTurn: f4.s.turn,
    };
    const badAlly = applyCommand(f4.s, { type: 'OFFER_ALLIANCE', civId: f4.rome.ownerCivId, targetCivId: f4.egypt.ownerCivId });
    expect(badAlly.events[0]?.type).toBe('COMMAND_REJECTED');
  });
  it('records domination when both cities belong to one civilization', () => {
    const { s, rome, egypt } = fixture();
    egypt.ownerCivId = rome.ownerCivId;
    const result = applyCommand(s, { type: 'END_TURN', civId: rome.ownerCivId });
    expect(result.nextState.winner).toEqual({ civId: rome.ownerCivId, victoryType: 'domination' });
    expect(result.events.some((e) => e.type === 'VICTORY')).toBe(true);
  });
  it('requires contact, transfers real trade goods and gold, cancels deals at war and decays grievances', () => {
    const { s, rome, egypt, tile } = fixture();
    const civId = rome.ownerCivId,
      targetCivId = egypt.ownerCivId;
    const war = { type: 'DECLARE_WAR', civId, targetCivId } as const;
    expect(applyCommand(s, war).events[0]?.type).toBe('COMMAND_REJECTED');
    s.diplomacy[pairKey(civId, targetCivId)] = {
      status: 'peace',
      met: true,
      contested: 0,
      deals: [],
    };
    tile(1, 10).resource = 'wine';
    rebuildBorders(s);
    const trade = {
      type: 'TRADE_DEAL',
      civId,
      targetCivId,
      resource: 'wine',
      gold: 5,
      buy: false,
    } as const;
    const traded = applyCommand(s, trade).nextState;
    expect(availableResource(traded, civId, 'wine')).toBe(0);
    expect(availableResource(traded, targetCivId, 'wine')).toBe(1);
    expect(traded.civs.map((c) => c.gold)).toEqual([30, 20, 0]);
    expect(relationshipFactors(traded, targetCivId, civId)['Active Trade']).toBe(2);
    expect(applyCommand(traded, trade).events[0]?.type).toBe('COMMAND_REJECTED');
    const allied = applyCommand(traded, { ...war, type: 'OFFER_ALLIANCE' }).nextState;
    expect(relation(allied, civId, targetCivId).status).toBe('alliance');
    const declaration = applyCommand(allied, war);
    expect(declaration.events).toContainEqual({ type: 'DIPLOMACY_CHANGED', action: 'DECLARE_WAR', civId, targetCivId });
    const hostile = declaration.nextState;
    expect(applyCommand(hostile, war).events[0]?.type).toBe('COMMAND_REJECTED');
    expect(relation(hostile, targetCivId, civId).status).toBe('war');
    expect(availableResource(hostile, civId, 'wine')).toBe(1);
    hostile.turn += 5;
    for (const c of hostile.civs) c.visibleBitset.fill(-1);
    const peace = applyCommand(hostile, { ...war, type: 'OFFER_PEACE' }).nextState;
    expect(relation(peace, civId, targetCivId).status).toBe('peace');
    expect(relationshipFactors(peace, targetCivId, civId)['Past War']).toBe(-4);
    peace.turn += 15;
    expect(relationshipFactors(peace, targetCivId, civId)['Past War']).toBe(-3);
  });
});

it('resumes the same AI turn after a save round trip', () => {
  const { nextState } = runAiTurn(established(2026));
  const restored = restoreGameState(JSON.parse(JSON.stringify(nextState)));
  expect(runAiTurn(restored)).toEqual(runAiTurn(nextState));
});

it('rejects newer and incomplete save formats before playing a turn', () => {
  const s = established(2026);
  expect(() => restoreGameState({ ...s, version: 3 })).toThrow();
  expect(() => restoreGameState({ ...s, map: { ...s.map, tiles: [] } })).toThrow();
  const city = s.cities.city_rome_1!;
  city.productionQueue.unshift({ kind: 'building', id: 'missing' });
  expect(() => restoreGameState(s)).toThrow();
  city.productionQueue.shift();
  s.units.unit_rome_warrior_1!.typeId = 'missing';
  expect(() => restoreGameState(s)).toThrow();
});
