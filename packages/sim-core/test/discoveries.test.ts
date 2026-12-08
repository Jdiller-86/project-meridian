import { describe, expect, it } from 'vitest';
import { TECH_LIST, TECHS_BY_ID } from '@meridian/content';
import { applyCommand, campSettlementChance, getTileIndex, researchCost, restoreGameState } from '../src/index.js';
import { rebuildBorders } from '../src/systems/borders.js';
import { established } from './established.js';

function expedition(player = 'rome', target = { x: 1, y: 1 }) {
  const state = established(2026, 28, 28, 2, player);
  const civ = state.civs.find(c => c.isHuman)!;
  const capital = Object.values(state.cities).find(c => c.ownerCivId === civ.id)!;
  const unit = Object.values(state.units).find(u => u.ownerCivId === civ.id && u.typeId === 'warrior')!;
  state.units = { [unit.id]: unit };
  unit.pos = { x: target.x - 1, y: target.y };
  state.map.tiles[getTileIndex(unit.pos.x, unit.pos.y, state.map.width)]!.terrain = 'plains';
  unit.movesLeft = 4;
  const tile = state.map.tiles[getTileIndex(target.x, target.y, state.map.width)]!;
  Object.assign(tile, { terrain: 'plains', hasRuins: false, hasBarbarianCamp: false, hasVillage: false });
  const move = { type: 'MOVE_UNIT' as const, unitId: unit.id, path: [target] };
  const attack = { type: 'ATTACK_TILE' as const, attackerId: unit.id, target };
  return { state, civ, unit, capital, target, tile, move, attack };
}

describe('one-time expedition rewards', () => {
  it('generates friendly villages on open land without overwriting another site', () => {
    const state = established(2026);
    const villages = state.map.tiles.filter(t => t.hasVillage);
    expect(villages.length).toBeGreaterThan(0);
    for (const t of villages) {
      expect(['mountain', 'coast', 'ocean']).not.toContain(t.terrain);
      expect(t.hasRuins || t.hasBarbarianCamp || t.resource).toBeFalsy();
    }
  });

  it('completes a boosted research project at its discounted cost', () => {
    const { state, civ, tile, move } = expedition();
    civ.unlockedTechs = TECH_LIST.filter(t => t.id !== 'pottery').map(t => t.id);
    civ.activeTechId = 'pottery';
    tile.hasRuins = true;
    state.rngState = 2;
    const tech = TECHS_BY_ID.pottery!;
    const original = researchCost(civ, tech, state);
    civ.techProgress = original - Math.floor(original * .4);
    const { nextState } = applyCommand(state, move);
    expect(researchCost(nextState.civs[0]!, tech, nextState)).toBe(civ.techProgress);
    const turn = applyCommand(nextState, { type: 'END_TURN', civId: civ.id });
    expect(turn.events).toContainEqual({ type: 'TECH_UNLOCKED', civId: civ.id, techId: 'pottery' });
  });

  it.each(['hasVillage', 'hasRuins'] as const)('awards each %s reward from the seed, even before research is selected', flag => {
    for (const [seed, kind] of ['gold', 'science', 'insight'].entries()) {
      const { state, civ, tile, move } = expedition();
      tile[flag] = true;
      state.rngState = seed;
      const result = applyCommand(state, move);
      expect(applyCommand(state, move)).toEqual(result);
      const event = result.events.find(e => e.type === 'SITE_DISCOVERED')!;
      expect(event.reward.kind).toBe(kind);
      const after = result.nextState.civs.find(c => c.id === civ.id)!;
      const reward = event.reward;
      if (reward.kind === 'gold') expect(after.gold - civ.gold).toBe(reward.amount);
      if (reward.kind === 'science') expect(after.techProgress - civ.techProgress).toBe(reward.amount);
      if (reward.kind === 'insight') {
        const restored = restoreGameState(JSON.parse(JSON.stringify(result.nextState)));
        const tech = TECHS_BY_ID[reward.techId]!;
        expect(researchCost(civ, tech, state) - researchCost(restored.civs[0]!, tech, restored)).toBe(reward.amount);
        expect(civ.researchBoosts).toBeUndefined();
        expect(after.activeTechId).toBeNull();
      }
      expect(tile[flag]).toBe(true);
      const revisit = applyCommand(result.nextState, { ...move, path: [{ x: 0, y: 1 }, tile] });
      expect(revisit.events.some(e => e.type === 'SITE_DISCOVERED')).toBe(false);
    }
  });

  it('gives gold when every discovery is already known', () => {
    const { state, civ, tile, move } = expedition();
    state.rngState = 2;
    civ.unlockedTechs = TECH_LIST.map(t => t.id);
    tile.hasVillage = true;
    expect(applyCommand(state, move).events).toContainEqual(expect.objectContaining({
      type: 'SITE_DISCOVERED', reward: { kind: 'gold', amount: 25 },
    }));
  });

  it('blocks landing in a camp and preserves the prior map when Mongolia conquers it', () => {
    const { state, civ, unit, tile, target } = expedition('mongolia');
    tile.hasBarbarianCamp = true;
    unit.transportId = 'ship';
    state.units.ship = { ...unit, id: 'ship', typeId: 'galley', transportId: undefined, cargoUnitIds: [unit.id] };
    const before = structuredClone(state);
    expect(applyCommand(state, {type:'DISEMBARK', unitId:unit.id, target}).events[0]?.type).toBe('COMMAND_REJECTED');
    expect(state).toEqual(before);
    delete unit.transportId;
    state.units.ship!.cargoUnitIds = [];
    unit.typeId = 'tank';
    const result = applyCommand(state, {type:'ATTACK_TILE', attackerId:unit.id, target});
    const city = Object.values(result.nextState.cities).find(c => c.pos.x === target.x && c.pos.y === target.y)!;
    expect(city).toMatchObject({ ownerCivId: civ.id, pos: target });
    expect(result.events.filter(e => e.type === 'SITE_DISCOVERED')).toEqual([{ type: 'SITE_DISCOVERED', site: 'camp',
      reward: { kind: 'settlement', cityId: city.id, name: city.name }, goldBounty: 25, civId: civ.id, pos: target }]);
    expect(result.events).toContainEqual({ type: 'CITY_FOUNDED', cityId: city.id, name: city.name, pos: target });
    expect(result.events.find(e => e.type === 'COMBAT_RESOLVED')?.goldLooted).toBe(25);
    expect(result.nextState.civs[0]).toMatchObject({ gold: civ.gold + 25, techProgress: civ.techProgress });
    expect(tile.hasBarbarianCamp).toBe(true);
  });

  it('keeps the camp reward across a reload, a wounded occupier and unrelated random draws', () => {
    const { state, tile, unit, attack } = expedition('mongolia');
    Object.assign(tile, { hasBarbarianCamp: true, siteDefenseHp: 0 });
    const original = applyCommand(state, attack).events.find(e => e.type === 'SITE_DISCOVERED');
    expect(original?.reward.kind).toBe('settlement');
    const resumed = restoreGameState(JSON.parse(JSON.stringify(state)));
    resumed.turn++;
    resumed.rngState = 1;
    resumed.units[unit.id]!.hp = 1;
    expect(applyCommand(resumed, attack).events).toContainEqual(original);
  });

  it.each([[30, false, 'science'], [30, true, 'gold'], [40, false, 'gold']] as const)(
    'resumes a turn-%i camp with the correct spoils when research is exhausted: %s', (birthTurn, exhausted, kind) => {
      const { state, civ, tile, attack } = expedition();
      state.turn = 50;
      Object.assign(tile, { hasBarbarianCamp: true, siteDefenseHp: 0, campSpawnTurn: birthTurn });
      if (exhausted) civ.unlockedTechs = TECH_LIST.map(t => t.id);
      const result = applyCommand(restoreGameState(JSON.parse(JSON.stringify(state))), attack);
      const discoveries = result.events.filter(e => e.type === 'SITE_DISCOVERED');
      expect(discoveries.map(e => e.reward))
        .toEqual([{ kind, amount: kind === 'science' ? 12 : 25 }]);
      expect(discoveries[0]?.goldBounty).toBe(kind === 'science' ? 25 : undefined);
      expect(result.events.find(e => e.type === 'COMBAT_RESOLVED')?.goldLooted).toBe(25);
      expect(result.nextState.civs[0]).toMatchObject({
        gold: civ.gold + 25, techProgress: civ.techProgress + (kind === 'science' ? 12 : 0),
      });
      expect(Object.keys(result.nextState.cities)).toEqual(Object.keys(state.cities));
      expect(result.nextState.map.tiles[getTileIndex(tile.x, tile.y, state.map.width)]!.campSpawnTurn).toBeUndefined();
    });

  it.each([[2, 'gold'], [3, 'settlement']] as const)('respects town spacing at distance %i across the map seam', (distance, kind) => {
    const { state, civ, tile, capital, attack } = expedition('mongolia');
    Object.assign(tile, { hasBarbarianCamp: true, siteDefenseHp: 0 });
    capital.pos = { x: state.map.width + tile.x - distance, y: tile.y };
    const result = applyCommand(state, attack);
    const reward = result.events.find(e => e.type === 'SITE_DISCOVERED')?.reward;
    expect(reward?.kind).toBe(kind);
    expect(result.nextState.civs[0]!.gold).toBe(civ.gold + 25);
    if (kind === 'gold') expect(reward).toEqual({ kind: 'gold', amount: 25 });
  });

  it.each([['rome', 0.01, 'gold'], ['mongolia', 0.21, 'settlement']] as const)(
    'remembers %s camp-town eligibility across a lost town and a reload', (player, chance, nextKind) => {
      // Both sites roll in the one-percent town band on this campaign map.
      const { state, civ, unit, tile, attack } = expedition(player, { x: 11, y: 4 });
      expect(campSettlementChance(civ)).toBe(chance);
      Object.assign(tile, { hasBarbarianCamp: true, siteDefenseHp: 0 });
      const first = applyCommand(state, attack);
      const town = Object.values(first.nextState.cities).find(c => c.pos.x === tile.x && c.pos.y === tile.y)!;
      expect(first.events).toContainEqual(expect.objectContaining({ type: 'CITY_FOUNDED', cityId: town.id }));
      delete first.nextState.cities[town.id];
      rebuildBorders(first.nextState);
      const resumed = restoreGameState(JSON.parse(JSON.stringify(first.nextState)));
      const target = { x: 6, y: 20 };
      resumed.units[unit.id]!.pos = { x: 5, y: 20 };
      resumed.units[unit.id]!.movesLeft = 1;
      resumed.map.tiles[getTileIndex(5, 20, resumed.map.width)]!.terrain = 'plains';
      Object.assign(resumed.map.tiles[getTileIndex(target.x, target.y, resumed.map.width)]!,
        { terrain: 'plains', hasBarbarianCamp: true, siteDefenseHp: 0 });
      const second = applyCommand(resumed, { ...attack, target });
      expect(second.events.find(e => e.type === 'SITE_DISCOVERED')?.reward.kind).toBe(nextKind);
      expect(second.nextState.civs[0]!.gold).toBe(resumed.civs[0]!.gold + 25);
      const newTowns = second.events.filter(e => e.type === 'CITY_FOUNDED');
      expect(newTowns).toHaveLength(nextKind === 'gold' ? 0 : 1);
    });

  it('collects a village once and stops the stack before a hostile camp', () => {
    const { state, unit, tile, move } = expedition();
    state.units.second = { ...unit, id: 'second', typeId: 'settler' };
    tile.hasVillage = true;
    const camp = state.map.tiles[getTileIndex(2, 1, state.map.width)]!;
    Object.assign(camp, { terrain: 'plains', hasRuins: false, hasVillage: false, hasBarbarianCamp: true });
    const { events } = applyCommand(state, { ...move, moveStack: true, path: [tile, camp] });
    expect(events.filter(e => e.type === 'SITE_DISCOVERED').map(e => e.site)).toEqual(['village']);
    expect(events.filter(e => e.type === 'UNIT_MOVED').every(e => e.to.x === tile.x)).toBe(true);
  });
});
