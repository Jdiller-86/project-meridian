import { describe, expect, it } from 'vitest';
import {
  buildThreatMap,
  getTileIndex,
  pairKey,
  recomputeVisibility,
  runAiTurn,
  tacticalActionOrder,
} from '../src/index.js';
import { established } from './established.js';

describe('Tactical combat layer (Phase 2)', () => {
  it('orders air and siege/ranged actions before melee and civilians', () => {
    const state = established(2026);
    const base = state.units.unit_rome_warrior_1!;
    expect(tacticalActionOrder({ ...base, typeId: 'aircraft' })).toBeLessThan(
      tacticalActionOrder({ ...base, typeId: 'artillery' }),
    );
    expect(tacticalActionOrder({ ...base, typeId: 'artillery' })).toBeLessThan(
      tacticalActionOrder({ ...base, typeId: 'tank' }),
    );
    expect(tacticalActionOrder({ ...base, typeId: 'tank' })).toBeLessThan(
      tacticalActionOrder({ ...base, typeId: 'settler' }),
    );
  });

  it('fires artillery before melee attacks the same target', () => {
    const state = established(2026);
    const rome = state.civs[0]!;
    const egypt = state.civs[1]!;
    rome.isHuman = false;
    egypt.isHuman = false;
    state.diplomacy[pairKey(rome.id, egypt.id)] = {
      status: 'war',
      met: true,
      contested: 0,
      deals: [],
      pastWarTurn: 1,
    };
    const base = state.units.unit_rome_warrior_1!;
    const cap = state.cities.city_rome_1!;
    for (const c of Object.values(state.cities)) {
      if (c.ownerCivId === rome.id && c.id !== cap.id) delete state.cities[c.id];
    }
    const wx = (x: number) => (x + state.map.width) % state.map.width;
    const wy = (y: number) => Math.max(0, Math.min(state.map.height - 1, y));
    // Give the melee unit an alphabetically earlier ID ('aaa_tank') to prove tactical ordering beats ID order.
    state.units = {
      guard: { ...base, id: 'guard', pos: { ...cap.pos }, hp: 6, maxHp: 6, movesLeft: 1, fortified: true },
      aaa_tank: {
        ...base,
        id: 'aaa_tank',
        typeId: 'tank',
        pos: { x: wx(cap.pos.x + 1), y: cap.pos.y },
        hp: 10,
        maxHp: 10,
        movesLeft: 3,
      },
      zzz_artillery: {
        ...base,
        id: 'zzz_artillery',
        typeId: 'archer',
        pos: { x: cap.pos.x, y: wy(cap.pos.y + 1) },
        hp: 6,
        maxHp: 6,
        movesLeft: 1,
      },
      target: {
        ...base,
        id: 'target',
        ownerCivId: egypt.id,
        typeId: 'infantry',
        pos: { x: wx(cap.pos.x + 2), y: cap.pos.y },
        hp: 8,
        maxHp: 8,
        movesLeft: 1,
      },
    };
    for (let dx = -1; dx <= 3; dx++) {
      for (let dy = -1; dy <= 2; dy++) {
        const t = state.map.tiles[getTileIndex((cap.pos.x + dx + state.map.width) % state.map.width, Math.max(0, Math.min(state.map.height - 1, cap.pos.y + dy)), state.map.width)]!;
        t.terrain = 'plains';
      }
    }
    recomputeVisibility(state, rome.id);
    const res = runAiTurn(state);
    const combats = res.events.filter(
      (e) => e.type === 'RANGED_ATTACK_RESOLVED' || e.type === 'COMBAT_RESOLVED',
    );
    expect(combats.map((e) => e.attackerId)).toEqual(['zzz_artillery', 'aaa_tank']);
  });

  it('builds a threat map and retreats heavily wounded veterans out of enemy danger', () => {
    const state = established(2026);
    const rome = state.civs[0]!;
    const egypt = state.civs[1]!;
    rome.isHuman = false;
    egypt.isHuman = false;
    state.diplomacy[pairKey(rome.id, egypt.id)] = {
      status: 'war',
      met: true,
      contested: 0,
      deals: [],
      pastWarTurn: 1,
    };
    const base = state.units.unit_rome_warrior_1!;
    const cap = state.cities.city_rome_1!;
    for (const c of Object.values(state.cities)) {
      if (c.ownerCivId === rome.id && c.id !== cap.id) delete state.cities[c.id];
    }
    for (let dx = -2; dx <= 4; dx++) {
      for (let dy = -2; dy <= 2; dy++) {
        const t = state.map.tiles[getTileIndex((cap.pos.x + dx + state.map.width) % state.map.width, Math.max(0, Math.min(state.map.height - 1, cap.pos.y + dy)), state.map.width)]!;
        t.terrain = 'plains';
      }
    }
    const vetPos = { x: (cap.pos.x + 2) % state.map.width, y: cap.pos.y };
    const enemyPos = { x: (cap.pos.x + 3) % state.map.width, y: cap.pos.y };
    state.units = {
      guard: { ...base, id: 'guard', pos: { ...cap.pos }, hp: 6, maxHp: 6, movesLeft: 1, fortified: true },
      vet: { ...base, id: 'vet', typeId: 'knight', pos: vetPos, hp: 2, maxHp: 6, movesLeft: 3, veteranTier: 1 },
      enemy: { ...base, id: 'enemy', ownerCivId: egypt.id, typeId: 'warrior', pos: enemyPos, hp: 6, maxHp: 6, movesLeft: 1 },
    };
    recomputeVisibility(state, rome.id);
    const threat = buildThreatMap(state, rome.id);
    expect(threat[getTileIndex(vetPos.x, vetPos.y, state.map.width)]).toBeGreaterThan(0);

    const res = runAiTurn(state);
    const retreated = res.nextState.units.vet!;
    expect(threat[getTileIndex(retreated.pos.x, retreated.pos.y, state.map.width)]).toBe(0);
  });
});
