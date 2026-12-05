import { established } from './established.js';
import { expect, it } from 'vitest';
import { applyCommand, pairKey, councilBriefing, productionRecommendations, getNeighbors8, getTileIndex, type GameState, type City } from '../src/index.js';

function contestCity(state: GameState, city: City) {
  city.isCapital = false;
  const rival = Object.values(state.cities).find(c => c.ownerCivId !== city.ownerCivId)!;
  // Loyalty pressure is local: the rival town must stand within reach.
  rival.pos = { x: (city.pos.x + 4) % state.map.width, y: city.pos.y };
  rival.wonders = Array(20).fill('Ancient Wonder');
  for (const p of getNeighbors8(city.pos, state.map.width, state.map.height).slice(0,4)) {
    state.map.tiles[getTileIndex(p.x,p.y,state.map.width)]!.ownerCivId = rival.ownerCivId;
  }
}

it('reads the human campaign without changing it or revealing hidden hostiles', () => {
  const s = established(2026, 44, 28, 6);
  const h = s.civs.find((c) => c.isHuman)!;
  const city = Object.values(s.cities).find((c) => c.ownerCivId === h.id)!;
  const hostile = Object.values(s.units).find((u) => u.ownerCivId === 'civ_barbarians')!;
  hostile.pos = { ...city.pos };
  h.visibleBitset.fill(0);
  h.exploredBitset.fill(-1);
  city.productionQueue = [];
  h.activeTechId = null;
  const copy = structuredClone(s);
  const brief = councilBriefing(s);
  expect(brief.military.heading).not.toBe('Watch the approaches');
  expect(brief.trade.action?.destination).toEqual({ cityId: city.id });
  expect(brief.science.action?.label).toBe('Choose research');
  expect(Object.keys(brief)).toEqual(['military', 'science', 'trade', 'foreign', 'attitude']);
  expect(s).toEqual(copy);
  h.visibleBitset.fill(-1);
  city.loyaltyLoss = 3;
  expect(councilBriefing(s).military.action?.destination).toEqual({ cityId: city.id });
  expect(councilBriefing(s).attitude.heading).not.toBe('A restless city');
  contestCity(s, city);
  expect(councilBriefing(s).attitude.heading).toBe('A restless city');
  expect(councilBriefing(s).attitude.action?.destination).toEqual({cityId:city.id,section:'loyalty'});
});

it('issues legal, campaign-specific orders and withdraws them when the conditions change', () => {
  const s = established(2026, 36, 36, 4);
  const human = s.civs.find((c) => c.isHuman)!;
  const city = Object.values(s.cities).find((c) => c.ownerCivId === human.id)!;
  const rival = s.civs.find((c) => c !== human && c.templateId !== 'barbarians')!;
  const soldier = Object.values(s.units).find(
    (u) => u.ownerCivId === human.id && u.typeId === 'warrior',
  )!;
  s.units = { [soldier.id]: soldier };
  soldier.pos = { x: city.pos.x + 1, y: city.pos.y };
  city.productionQueue = [];
  human.activeTechId = null;
  human.visibleBitset.fill(-1);
  s.turn = 6;
  s.diplomacy[pairKey(human.id, rival.id)] = { status: 'war', met: true, deals: [], contested: 0, pastWarTurn: 1 };
  const reports = councilBriefing(s);
  for (const [report, type] of [
    [reports.science, 'SELECT_TECH'],
    [reports.military, 'MOVE_UNIT'],
    [reports.trade, 'SET_PRODUCTION'],
    [reports.foreign, 'OFFER_PEACE'],
  ] as const) {
    const cmd = report.order!.command;
    expect(cmd.type).toBe(type);
    const { nextState, events } = applyCommand(s, cmd);
    expect(events.length).toBeGreaterThan(0);
    expect(events.some((e) => e.type === 'COMMAND_REJECTED')).toBe(false);
    expect(
      Object.values(councilBriefing(nextState)).some(
        (r) => JSON.stringify(r.order?.command) === JSON.stringify(cmd),
      ),
    ).toBe(false);
  }
  contestCity(s, city);
  expect(councilBriefing(s).attitude.order?.command.type).toBe('MOVE_UNIT');
  s.activeCivIndex = s.civs.indexOf(rival);
  expect(Object.values(councilBriefing(s)).every((r) => !r.order)).toBe(true);
});

it('can buy an immediate defender without replacing orders and ignores a lone enemy settler', () => {
  const state = established(42);
  const human = state.civs.find(c => c.isHuman)!;
  const rival = state.civs.find(c => !c.isHuman && c.templateId !== 'barbarians')!;
  const home = Object.values(state.cities).find(c => c.ownerCivId === human.id)!;
  const enemy = Object.values(state.units).find(u => u.ownerCivId === rival.id && u.typeId === 'warrior')!;
  const neighbor = getNeighbors8(home.pos, state.map.width, state.map.height)[0]!;
  enemy.pos = neighbor;
  state.units = { [enemy.id]: enemy };
  state.diplomacy[pairKey(human.id, rival.id)] = { status: 'war', met: true, deals: [], contested: 0 };
  home.productionQueue = [{kind:'building', id:'granary'}];
  home.productionProgress = 3;
  human.gold = 200;
  human.visibleBitset.fill(-1);
  const purchase = councilBriefing(state).military.order!.command;
  expect(purchase).toMatchObject({ type:'BUY_UNIT', cityId:home.id });
  const {nextState,events} = applyCommand(state, purchase);
  expect(events[0]?.type).toBe('UNIT_PURCHASED');
  expect(nextState.cities[home.id]!.productionQueue).toEqual(home.productionQueue);
  expect(nextState.cities[home.id]!.productionProgress).toBe(3);
  expect(councilBriefing(nextState).military.order?.command.type).not.toBe('BUY_UNIT');
  human.gold = 0;
  expect(councilBriefing(state).military.order).toBeUndefined();
  enemy.typeId = 'settler';
  expect(councilBriefing(state).military.heading).not.toBe('Watch the approaches');
});

it('recommends eligible city projects by office and leaves orders to the player', () => {
  const state = established(42);
  const city = state.cities.city_rome_1!;
  state.civs[0]!.unlockedTechs.push('pottery', 'writing');
  const before = structuredClone(state);
  const picks = productionRecommendations(state, city);
  expect(picks).toContainEqual(expect.objectContaining({ office: 'military', itemId: 'warrior' }));
  expect(picks).toContainEqual(expect.objectContaining({ office: 'science', itemId: 'library' }));
  expect(picks).toContainEqual(expect.objectContaining({ office: 'attitude', itemId: 'granary' }));
  expect(state).toEqual(before);
  city.productionQueue.push({ kind: 'building', id: 'library' });
  city.buildings.push('granary');
  const later = productionRecommendations(state, city);
  expect(later.some(p => p.itemId === 'library' || p.itemId === 'granary')).toBe(false);
  expect(new Set(later.map(p => p.office)).size).toBe(later.length);
});

it('never recommends rushing a City Program or scouting onto an unguarded barbarian camp', () => {
  const s = established(2026, 36, 36, 4);
  const human = s.civs.find((c) => c.isHuman)!;
  const city = Object.values(s.cities).find((c) => c.ownerCivId === human.id)!;
  human.gold = 500;
  human.unlockedTechs.push('currency');
  city.buildings.push('market');
  city.productionQueue = [{ kind: 'project', id: 'trade_fair' }];
  expect(councilBriefing(s).trade.order?.command.type).not.toBe('RUSH_BUY');

  // Foreign advisor must skip adjacent unguarded barbarian camps when suggesting a scout move.
  const soldier = Object.values(s.units).find((u) => u.ownerCivId === human.id && u.typeId === 'warrior')!;
  s.units = { [soldier.id]: soldier };
  human.visibleBitset.fill(0);
  const { width, height, tiles } = s.map;
  for (const step of getNeighbors8(soldier.pos, width, height)) {
    const tile = tiles[getTileIndex(step.x, step.y, width)]!;
    tile.hasBarbarianCamp = true;
    const idx = getTileIndex(step.x, step.y, width);
    human.visibleBitset[idx >> 5] = (human.visibleBitset[idx >> 5] ?? 0) | (1 << (idx & 31));
  }
  expect(councilBriefing(s).foreign.order).toBeUndefined();
});

it('asks for a second capital defender once rivals count the player close to victory', () => {
  const s = established(2026, 44, 28, 3);
  const h = s.civs.find((c) => c.isHuman)!;
  const rival = s.civs.find((c) => c.id !== h.id && c.templateId !== 'barbarians')!;
  const capital = Object.values(s.cities).find((c) => c.ownerCivId === h.id && c.isCapital)!;
  const template = Object.values(s.units).find((u) => u.ownerCivId === h.id && u.typeId === 'warrior')!;
  for (const u of Object.values(s.units)) if (u.ownerCivId === h.id) delete s.units[u.id];
  s.units.guard_1 = { ...template, id: 'guard_1', pos: { ...capital.pos }, fortified: true };
  expect(councilBriefing(s).military.heading).not.toBe('Rivals are watching');
  h.alarmedRivals = [rival.id];
  const brief = councilBriefing(s).military;
  expect(brief.heading).toBe('Rivals are watching');
  expect(brief.message).toContain('it has 1');
  expect(brief.action?.destination).toEqual({ cityId: capital.id });
  s.units.guard_2 = { ...template, id: 'guard_2', pos: { ...capital.pos }, fortified: true };
  expect(councilBriefing(s).military.heading).not.toBe('Rivals are watching');
});
