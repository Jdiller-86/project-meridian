import { describe, expect, it } from 'vitest';
import {
  applyCommand,
  getTileIndex,
  pairKey,
  recomputeVisibility,
  restoreGameState,
  runAiTurn,
  selectOperationTarget,
  updateOperation,
} from '../src/index.js';
import { established } from './established.js';

describe('Operational planning layer (Phase 3)', () => {
  it('prioritizes an original capital over an equidistant ordinary town on domination plan', () => {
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
    const cap = state.cities.city_rome_1!;
    const wx = (x: number) => (x + state.map.width) % state.map.width;
    for (let dx = -2; dx <= 8; dx++) {
      for (let dy = -3; dy <= 3; dy++) {
        const y = Math.max(0, Math.min(state.map.height - 1, cap.pos.y + dy));
        state.map.tiles[getTileIndex(wx(cap.pos.x + dx), y, state.map.width)]!.terrain = 'plains';
      }
    }
    const egyptCap = state.cities.city_egypt_1!;
    egyptCap.pos = { x: wx(cap.pos.x + 5), y: cap.pos.y };
    egyptCap.seenBy = [rome.id, egypt.id];
    const townId = 'city_egypt_town';
    state.cities[townId] = {
      ...egyptCap,
      id: townId,
      name: 'Memphis',
      isCapital: false,
      pos: { x: wx(cap.pos.x + 5), y: Math.min(state.map.height - 1, cap.pos.y + 1) },
      seenBy: [rome.id, egypt.id],
    };
    const base = state.units.unit_rome_warrior_1!;
    const attackers = [1, 2, 3].map((i) => ({
      ...base,
      id: `atk_${i}`,
      typeId: 'swordsman',
      pos: { x: wx(cap.pos.x + 1), y: Math.min(state.map.height - 1, cap.pos.y + i - 1) },
      hp: 6,
      maxHp: 6,
      movesLeft: 2,
    }));
    state.units = Object.fromEntries(attackers.map((u) => [u.id, u]));
    recomputeVisibility(state, rome.id);
    // Mark the corridor explored so A* can plot the overland assault route.
    for (let dx = -2; dx <= 8; dx++) {
      for (let dy = -3; dy <= 3; dy++) {
        const y = Math.max(0, Math.min(state.map.height - 1, cap.pos.y + dy));
        const idx = getTileIndex(wx(cap.pos.x + dx), y, state.map.width);
        rome.exploredBitset[idx >>> 5] = (rome.exploredBitset[idx >>> 5] ?? 0) | (1 << (idx & 31));
      }
    }
    const op = selectOperationTarget(state, rome, 'domination', attackers);
    expect(op).not.toBeNull();
    expect(op!.targetCityId).toBe('city_egypt_1');
  });

  it('persists aiOperation via SET_AI_OPERATION, survives restoreGameState, and aborts when target falls', () => {
    const state = established(2026);
    const rome = state.civs[0]!;
    const egypt = state.civs[1]!;
    const op = {
      kind: 'assault' as const,
      targetCivId: egypt.id,
      targetCityId: 'city_egypt_1',
      stagingPos: { ...state.cities.city_rome_1!.pos },
      phase: 'staging' as const,
      startedTurn: state.turn,
    };
    const res = applyCommand(state, { type: 'SET_AI_OPERATION', civId: rome.id, operation: op });
    expect(res.events).toEqual([{ type: 'AI_OPERATION_SET', civId: rome.id, operation: op }]);
    const restored = restoreGameState(JSON.parse(JSON.stringify(res.nextState)));
    expect(restored.civs[0]!.aiOperation).toEqual(op);

    // Capturing the target city aborts the operation cleanly.
    restored.cities.city_egypt_1!.ownerCivId = rome.id;
    expect(updateOperation(restored, restored.civs[0]!, 'domination', [], 0)).toBeNull();
  });

  it('moves a spare escort toward a settler when hostiles are nearby', () => {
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
    const cap = state.cities.city_rome_1!;
    for (const c of Object.values(state.cities)) {
      if (c.ownerCivId === rome.id && c.id !== cap.id) delete state.cities[c.id];
    }
    const wx = (x: number) => (x + state.map.width) % state.map.width;
    for (let dx = -2; dx <= 8; dx++) {
      for (let dy = -2; dy <= 2; dy++) {
        const y = Math.max(0, Math.min(state.map.height - 1, cap.pos.y + dy));
        state.map.tiles[getTileIndex(wx(cap.pos.x + dx), y, state.map.width)]!.terrain = 'plains';
      }
    }
    const base = state.units.unit_rome_warrior_1!;
    const settlerPos = { x: wx(cap.pos.x + 3), y: cap.pos.y };
    state.units = {
      guard: { ...base, id: 'guard', pos: { ...cap.pos }, hp: 6, maxHp: 6, movesLeft: 1, fortified: true },
      escort: { ...base, id: 'escort', typeId: 'swordsman', pos: { x: wx(cap.pos.x + 1), y: cap.pos.y }, hp: 6, maxHp: 6, movesLeft: 2 },
      settler: { ...base, id: 'settler', typeId: 'settler', pos: settlerPos, hp: 3, maxHp: 3, movesLeft: 0 },
      raider: { ...base, id: 'raider', ownerCivId: egypt.id, typeId: 'warrior', pos: { x: wx(cap.pos.x + 5), y: cap.pos.y }, hp: 6, maxHp: 6, movesLeft: 1 },
    };
    recomputeVisibility(state, rome.id);
    const res = runAiTurn(state);
    const movedEscort = res.nextState.units.escort!;
    expect(Math.abs(movedEscort.pos.x - settlerPos.x)).toBeLessThanOrEqual(1);
  });

  it('selects a naval_invasion operation when the rival capital is separated by water', () => {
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
    const cap = state.cities.city_rome_1!;
    const wx = (x: number) => (x + state.map.width) % state.map.width;
    // Surround Rome's small island with ocean so Egypt's capital is unreachable overland.
    for (let y = 0; y < state.map.height; y++) {
      for (let x = 0; x < state.map.width; x++) {
        state.map.tiles[getTileIndex(x, y, state.map.width)]!.terrain = 'ocean';
      }
    }
    state.map.tiles[getTileIndex(cap.pos.x, cap.pos.y, state.map.width)]!.terrain = 'plains';
    state.map.tiles[getTileIndex(wx(cap.pos.x + 1), cap.pos.y, state.map.width)]!.terrain = 'plains';
    const egyptCap = state.cities.city_egypt_1!;
    egyptCap.pos = { x: wx(cap.pos.x + 6), y: cap.pos.y };
    state.map.tiles[getTileIndex(egyptCap.pos.x, egyptCap.pos.y, state.map.width)]!.terrain = 'plains';
    egyptCap.seenBy = [rome.id, egypt.id];
    const eIdx = getTileIndex(egyptCap.pos.x, egyptCap.pos.y, state.map.width);
    rome.exploredBitset[eIdx >>> 5] = (rome.exploredBitset[eIdx >>> 5] ?? 0) | (1 << (eIdx & 31));
    const base = state.units.unit_rome_warrior_1!;
    const attackers = [1, 2, 3].map((i) => ({
      ...base,
      id: `marine_${i}`,
      typeId: 'swordsman',
      pos: { x: cap.pos.x, y: cap.pos.y },
      hp: 6,
      maxHp: 6,
      movesLeft: 2,
    }));
    state.units = Object.fromEntries(attackers.map((u) => [u.id, u]));
    const op = selectOperationTarget(state, rome, 'domination', attackers);
    expect(op).not.toBeNull();
    expect(op!.kind).toBe('naval_invasion');
    expect(op!.targetCityId).toBe('city_egypt_1');
  });
});
