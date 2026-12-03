import { describe, expect, it } from 'vitest';
import { TECH_LIST, TECHS_BY_ID } from '@meridian/content';
import { applyCommand, getTileIndex, previewCombat, researchCost, restoreGameState } from '../src/index.js';
import { established } from './established.js';

function expedition(player = 'rome') {
  const state = established(2026, 28, 28, 2, player);
  const civ = state.civs.find(c => c.isHuman)!;
  const unit = Object.values(state.units).find(u => u.ownerCivId === civ.id && u.typeId === 'warrior')!;
  state.units = { [unit.id]: unit };
  state.cities = {};
  unit.pos = { x: 0, y: 1 };
  state.map.tiles[getTileIndex(0,1,state.map.width)]!.terrain = 'plains';
  unit.movesLeft = 4;
  const target = { x: 1, y: 1 };
  const tile = state.map.tiles[getTileIndex(1, 1, state.map.width)]!;
  Object.assign(tile, { terrain: 'plains', hasRuins: false, hasBarbarianCamp: false, hasVillage: false });
  const move = { type: 'MOVE_UNIT' as const, unitId: unit.id, path: [target] };
  return { state, civ, unit, target, tile, move };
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
    expect(result.events).toContainEqual({ type: 'SITE_DISCOVERED', site: 'camp', reward: { kind: 'gold', amount: 25 }, civId: civ.id, pos: target });
    expect(result.events.some(e => e.type === 'CITY_FOUNDED')).toBe(true);
    expect(tile.hasBarbarianCamp).toBe(true);
  });

  it.each([[2, false], [3, true]] as const)('holds a Mongolian camp with at least half health (%i HP)', (hp, settles) => {
    const { state, civ, unit, tile, target } = expedition('mongolia');
    state.difficulty = 'Prince';
    tile.hasBarbarianCamp = true;
    expect(previewCombat(state, unit.id, target)).toMatchObject({ winProbability: 93.75, healthyOccupationChance: 81.25 });
    // With the guards already defeated, the incoming unit occupies at its current health.
    tile.siteDefenseHp = 0;
    unit.hp = hp;
    expect(previewCombat(state, unit.id, target)?.healthyOccupationChance).toBe(settles ? 100 : 0);
    const { events, nextState } = applyCommand(state, { type: 'ATTACK_TILE', attackerId: unit.id, target });
    expect(events.some(e => e.type === 'CITY_FOUNDED')).toBe(settles);
    expect(nextState.civs.find(c => c.id === civ.id)!.gold).toBe(civ.gold + 25);
    expect(nextState.map.tiles[getTileIndex(target.x, target.y, state.map.width)]!.hasBarbarianCamp).toBe(false);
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
