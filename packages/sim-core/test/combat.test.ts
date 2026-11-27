import { established } from './established.js';
import { describe, expect, it } from 'vitest';
import { applyCommand } from '../src/commands/applyCommand.js';
import { getTileIndex } from '../src/grid/iso.js';
import { computeExactWinProbability, previewCombat } from '../src/systems/combat.js';

describe('Civ Rev 2 stacking, FORM_ARMY, and combat', () => {
  it('merges 3 identical Warriors into a 10-HP Army', () => {
    const state = established(2026);
    const w1 = state.units['unit_rome_warrior_1']!;
    const res = applyCommand(state, {
      type: 'FORM_ARMY',
      tile: w1.pos,
      unitTypeId: 'warrior',
    });

    expect(res.events[0]?.type).toBe('ARMY_FORMED');
    const remainingWarriors = Object.values(res.nextState.units).filter(
      (u) => u.ownerCivId === 'civ_rome' && u.typeId === 'warrior',
    );
    expect(remainingWarriors).toHaveLength(1);
    expect(remainingWarriors[0]!.isArmy).toBe(true);
    expect(remainingWarriors[0]!.hp).toBe(10);
    expect(remainingWarriors[0]!.maxHp).toBe(10);
  });

  it('computes exact analytical win probability and resolves deterministic combat', () => {
    expect(computeExactWinProbability(6, 6, 0.5)).toBeCloseTo(0.5, 5);
    expect(computeExactWinProbability(6, 6, 0.75)).toBeGreaterThan(0.85);

    const state = established(2026);
    const w1 = state.units['unit_rome_warrior_1']!;
    const target = { x: (w1.pos.x + 1) % state.map.width, y: w1.pos.y };
    state.map.tiles[getTileIndex(target.x, target.y, state.map.width)]!.terrain = 'grassland';
    state.units['enemy_1'] = {
      id: 'enemy_1',
      typeId: 'warrior',
      ownerCivId: 'civ_barbarians',
      pos: target,
      hp: 6,
      maxHp: 6,
      movesLeft: 1,
      isArmy: false,
      veteranTier: 0,
      winsCount: 0,
      fortified: false,
      cargoUnitIds: [],
    };

    const preview = previewCombat(state, w1.id, target);
    expect(preview).not.toBeNull();
    expect(preview!.winProbability).toBe(50);

    const nonAdj = applyCommand(state, {
      type: 'ATTACK_TILE',
      attackerId: w1.id,
      target: { x: (w1.pos.x + 3) % state.map.width, y: w1.pos.y },
    });
    expect(nonAdj.events[0]?.type).toBe('COMMAND_REJECTED');

    const resA = applyCommand(state, { type: 'ATTACK_TILE', attackerId: w1.id, target });
    const resB = applyCommand(state, { type: 'ATTACK_TILE', attackerId: w1.id, target });
    expect(resA.events).toEqual(resB.events);
    expect(resA.nextState).toEqual(resB.nextState);
  });

  it('awards a stacked camp only after the last defender falls, including a captured settler', () => {
    const state = established(2026);
    const attacker = state.units.unit_rome_warrior_1!;
    const second = state.units.unit_rome_warrior_2!;
    const target = { x: 1, y: 1 };
    attacker.pos = second.pos = { x: 0, y: 1 };
    attacker.typeId = 'tank';
    const tile = state.map.tiles[getTileIndex(1, 1, state.map.width)]!;
    tile.terrain = 'plains';
    tile.hasBarbarianCamp = true;
    state.units.guard = { ...attacker, id: 'guard', pos: target, typeId: 'warrior', hp: 1, ownerCivId: 'civ_barbarians' };
    state.units.captive = { ...state.units.guard, id: 'captive', typeId: 'settler' };
    const attack = (id: string) => ({ type: 'ATTACK_TILE' as const, attackerId: id, target });
    const firstAttack = applyCommand(state, attack(attacker.id));
    const first = firstAttack.nextState;
    expect(firstAttack.events.some(e => e.type === 'SITE_DISCOVERED')).toBe(false);
    expect(first.units.guard).toBeUndefined();
    expect(first.map.tiles[getTileIndex(1, 1, state.map.width)]!.hasBarbarianCamp).toBe(true);
    expect(first.civs[0]!.gold).toBe(state.civs[0]!.gold);
    const lastAttack = applyCommand(first, attack(second.id));
    const final = lastAttack.nextState;
    expect(lastAttack.events.filter(e => e.type === 'SITE_DISCOVERED')).toEqual([{
      type: 'SITE_DISCOVERED', site: 'camp', civId: attacker.ownerCivId, pos: target, reward: { kind: 'gold', amount: 25 },
    }]);
    expect(final.units[second.id]!.pos).toEqual(target);
    expect(final.map.tiles[getTileIndex(1, 1, state.map.width)]!.hasBarbarianCamp).toBe(false);
    expect(final.civs[0]!.gold).toBe(state.civs[0]!.gold + 55);
  });

  it('supports cavalry withdrawal when Horseman drops to 1 HP', () => {
    const state = established(2026);
    const start = { x: 10, y: 10 };
    const target = { x: 11, y: 10 };
    state.map.tiles[getTileIndex(target.x, target.y, state.map.width)]!.terrain = 'hills';

    state.units['horse_1'] = {
      id: 'horse_1',
      typeId: 'horseman',
      ownerCivId: 'civ_rome',
      pos: start,
      hp: 2,
      maxHp: 6,
      movesLeft: 2,
      isArmy: false,
      veteranTier: 0,
      winsCount: 0,
      fortified: false,
      cargoUnitIds: [],
    };
    state.units['def_1'] = {
      id: 'def_1',
      typeId: 'archer',
      ownerCivId: 'civ_barbarians',
      pos: target,
      hp: 6,
      maxHp: 6,
      movesLeft: 1,
      isArmy: false,
      veteranTier: 0,
      winsCount: 0,
      fortified: true,
      cargoUnitIds: [],
    };

    // Find a seed where defender hits first
    for (let s = 1; s < 50; s++) {
      state.rngState = s;
      const res = applyCommand(state, { type: 'ATTACK_TILE', attackerId: 'horse_1', target });
      const ev = res.events.find((e) => e.type === 'COMBAT_RESOLVED');
      if (ev && ev.type === 'COMBAT_RESOLVED' && ev.withdrew) {
        expect(res.nextState.units['horse_1']?.hp).toBe(1);
        expect(res.nextState.units['horse_1']?.pos).toEqual(start);
        return;
      }
    }
    throw new Error('Expected cavalry withdrawal to trigger');
  });
});
