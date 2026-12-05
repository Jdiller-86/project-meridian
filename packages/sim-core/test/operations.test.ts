import { describe, expect, it } from 'vitest';
import {
  applyCommand,
  getTileIndex,
  pairKey,
  productionOrder,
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

    // A public launch makes the capital urgent only while a force can arrive and overcome its known guard.
    egypt.arrivalTurn = state.turn;
    expect(selectOperationTarget(state,rome,'domination',attackers)?.targetCityId).not.toBe(egyptCap.id);
    egypt.arrivalTurn = state.turn + 8;
    expect(selectOperationTarget(state,rome,'domination',attackers)?.targetCityId).toBe(egyptCap.id);
    const guard = {...base,id:'guard',typeId:'infantry',ownerCivId:egypt.id,pos:egyptCap.pos,isArmy:true};
    state.units.guard = guard;
    state.units.reserve = {...guard,id:'reserve'};
    const index = getTileIndex(egyptCap.pos.x,egyptCap.pos.y,state.map.width);
    rome.visibleBitset[index >>> 5]! |= 1 << (index % 32);
    expect(selectOperationTarget(state,rome,'domination',attackers)?.targetCityId).not.toBe(egyptCap.id);
    rome.visibleBitset[index >>> 5]! &= ~(1 << (index % 32));
    expect(selectOperationTarget(state,rome,'domination',attackers)?.targetCityId).toBe(egyptCap.id);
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

  it('executes an overseas invasion from embark through capture', () => {
    const state = established(2026, 44, 28, 2, 'rome', 'Prince');
    const rome = state.civs[0]!;
    const egypt = state.civs[1]!;
    state.activeCivIndex = 0;
    state.diplomacy[pairKey(rome.id, egypt.id)] = {
      status: 'war',
      met: true,
      contested: 0,
      deals: [],
      pastWarTurn: 1,
    };

    // Two small islands with a coastal corridor between them. Every water tile
    // is coast so the galley/caravel route does not depend on an ocean tech.
    for (const tile of state.map.tiles) tile.terrain = 'coast';
    const at = (x: number, y: number) => state.map.tiles[getTileIndex(x, y, state.map.width)]!;
    const romePos = { x: 10, y: 14 };
    const landing = { x: 19, y: 14 };
    const egyptPos = { x: 20, y: 14 };
    for (const pos of [romePos, landing, egyptPos]) at(pos.x, pos.y).terrain = 'plains';
    const romeCity = state.cities.city_rome_1!;
    romeCity.pos = romePos;
    const egyptCity = state.cities.city_egypt_1!;
    egyptCity.pos = egyptPos;
    egyptCity.population = 1;
    egyptCity.buildings = [];
    at(egyptPos.x, egyptPos.y).siteDefenseHp = 1;

    // One transport beside the capital carrying three swordsmen.
    const template = state.units.unit_rome_warrior_1!;
    const transport = {
      ...template,
      id: 'transport',
      typeId: 'caravel',
      pos: { x: 11, y: 14 },
      hp: 6,
      maxHp: 6,
      movesLeft: 4,
      cargoUnitIds: [],
    };
    state.units = { transport };
    for (let i = 1; i <= 3; i++) {
      state.units[`marine_${i}`] = {
        ...template,
        id: `marine_${i}`,
        typeId: 'swordsman',
        pos: { ...romePos },
        hp: 100,
        maxHp: 100,
        movesLeft: 2,
        cargoUnitIds: [],
      };
    }

    let current = state;
    for (let i = 1; i <= 3; i++) {
      const embarked = applyCommand(current, {
        type: 'EMBARK',
        unitId: `marine_${i}`,
        shipId: 'transport',
      });
      expect(embarked.events[0]?.type).toBe('CARGO_CHANGED');
      current = embarked.nextState;
    }
    expect(current.units.transport!.cargoUnitIds).toHaveLength(3);

    // Sail to the beach in two turns, then land the first swordsman.
    const firstLeg = applyCommand(current, {
      type: 'MOVE_UNIT',
      unitId: 'transport',
      path: [
        { x: 12, y: 14 },
        { x: 13, y: 14 },
        { x: 14, y: 14 },
        { x: 15, y: 14 },
      ],
    });
    expect(firstLeg.events.length).toBeGreaterThan(0);
    current = firstLeg.nextState;
    current.turn += 1;
    current.units.transport!.movesLeft = 4;
    const secondLeg = applyCommand(current, {
      type: 'MOVE_UNIT',
      unitId: 'transport',
      path: [
        { x: 16, y: 14 },
        { x: 17, y: 14 },
        { x: 18, y: 14 },
      ],
    });
    expect(secondLeg.events.length).toBeGreaterThan(0);
    current = secondLeg.nextState;
    const landed = applyCommand(current, {
      type: 'DISEMBARK',
      unitId: 'marine_1',
      target: landing,
    });
    expect(landed.events[0]).toMatchObject({ type: 'CARGO_CHANGED', unitId: 'marine_1', embarked: false });
    current = landed.nextState;
    expect(current.units.marine_1!.pos).toEqual(landing);

    let captured = false;
    for (let attempt = 0; attempt < 20 && !captured; attempt++) {
      const marine = current.units.marine_1!;
      if (!marine) break;
      marine.movesLeft = 1;
      const attacked = applyCommand(current, {
        type: 'ATTACK_TILE',
        attackerId: marine.id,
        target: egyptPos,
      });
      captured = attacked.events.some(
        (event) => event.type === 'COMBAT_RESOLVED' && event.capturedCityId === 'city_egypt_1',
      );
      current = attacked.nextState;
      if (captured && current.cities.city_egypt_1!.ownerCivId === rome.id) break;
    }
    expect(captured).toBe(true);
    expect(current.cities.city_egypt_1!.ownerCivId).toBe(rome.id);
  });

  it('runs an AI naval_invasion operation from embark to capture', () => {
    const state = established(2026, 44, 28, 2, 'rome', 'Prince');
    const rome = state.civs[0]!;
    const egypt = state.civs[1]!;
    rome.isHuman = false;
    egypt.isHuman = false;
    state.activeCivIndex = 0;
    state.diplomacy[pairKey(rome.id, egypt.id)] = {
      status: 'war', met: true, contested: 0, deals: [], pastWarTurn: 1,
    };
    for (const tile of state.map.tiles) tile.terrain = 'coast';
    const at = (x: number, y: number) => state.map.tiles[getTileIndex(x, y, state.map.width)]!;
    const romePos = { x: 10, y: 14 };
    const egyptPos = { x: 20, y: 14 };
    for (const pos of [romePos, { x: 19, y: 14 }, egyptPos]) at(pos.x, pos.y).terrain = 'plains';
    state.cities.city_rome_1!.pos = romePos;
    const egyptCity = state.cities.city_egypt_1!;
    egyptCity.pos = egyptPos;
    egyptCity.population = 1;
    egyptCity.buildings = [];
    egyptCity.seenBy = [rome.id, egypt.id];
    at(egyptPos.x, egyptPos.y).siteDefenseHp = 1;
    const eIdx = getTileIndex(egyptPos.x, egyptPos.y, state.map.width);
    rome.exploredBitset[eIdx >>> 5] = (rome.exploredBitset[eIdx >>> 5] ?? 0) | (1 << (eIdx & 31));

    const template = state.units.unit_rome_warrior_1!;
    state.units = {
      transport: {
        ...template, id: 'transport', typeId: 'caravel', pos: { x: 11, y: 14 },
        hp: 6, maxHp: 6, movesLeft: 4, cargoUnitIds: [],
      },
    };
    const landingTypes = ['swordsman', 'knight', 'pikeman'];
    for (const [i, typeId] of landingTypes.entries()) {
      state.units[`marine_${i + 1}`] = {
        ...template, id: `marine_${i + 1}`, typeId, pos: { ...romePos },
        hp: 100, maxHp: 100, movesLeft: 2, cargoUnitIds: [],
      };
    }
    rome.aiVictoryPath = 'domination';
    rome.aiOperation = {
      kind: 'naval_invasion',
      targetCivId: egypt.id,
      targetCityId: 'city_egypt_1',
      stagingPos: { ...romePos },
      phase: 'attacking',
      startedTurn: state.turn,
    };
    let current = state;
    let captured = false;
    for (let round = 0; round < 12 && !captured; round++) {
      current.activeCivIndex = 0;
      current.turn += 1;
      const result = runAiTurn(current);
      expect(result.events.filter((event) => event.type === 'COMMAND_REJECTED')).toEqual([]);
      captured = result.events.some(
        (event) => event.type === 'COMBAT_RESOLVED' && event.capturedCityId === 'city_egypt_1',
      );
      current = result.nextState;
    }
    expect(captured).toBe(true);
    expect(current.cities.city_egypt_1!.ownerCivId).toBe(rome.id);
  });
});

describe('invasion lift', () => {
  it('builds troop ships in proportion to the army while an overseas invasion is planned', () => {
    const state = established(2026, 44, 28, 2, 'rome', 'Prince');
    const rome = state.civs[0]!;
    const egypt = state.civs[1]!;
    state.activeCivIndex = 0;
    state.diplomacy[pairKey(rome.id, egypt.id)] = { status: 'peace', met: true, contested: 0, deals: [] };
    for (const tile of state.map.tiles) tile.terrain = 'coast';
    const city = state.cities.city_rome_1!;
    state.map.tiles[getTileIndex(city.pos.x, city.pos.y, state.map.width)]!.terrain = 'plains';
    rome.unlockedTechs.push('alphabet', 'navigation', 'bronze_working', 'iron_working');
    city.population = 6;
    city.buildings.push('library');
    const template = state.units.unit_rome_warrior_1!;
    state.units = { ship: { ...template, id: 'ship', typeId: 'caravel', pos: { x: (city.pos.x + 1) % state.map.width, y: city.pos.y }, cargoUnitIds: [] } };
    for (let i = 0; i < 12; i++)
      state.units['soldier_' + i] = { ...template, id: 'soldier_' + i, typeId: 'swordsman', pos: { ...city.pos }, cargoUnitIds: [] };
    const order = () => productionOrder(state, city, 'domination');
    expect(order()).not.toMatchObject({ id: 'caravel' });
    state.diplomacy[pairKey(rome.id, egypt.id)]!.status = 'war';
    rome.aiOperation = { kind: 'naval_invasion', targetCivId: egypt.id, targetCityId: 'city_egypt_1', stagingPos: { ...city.pos }, phase: 'attacking', startedTurn: state.turn };
    expect(order()).toMatchObject({ type: 'SET_PRODUCTION', kind: 'unit', id: 'caravel' });
  });
});

describe('invasion loading', () => {
  // Rome and Egypt's capital are on different islands; an Egyptian outpost shares Rome's island, eight tiles north.
  const invasionSetup = () => {
    const state = established(2026, 44, 28, 2, 'rome', 'Prince');
    const rome = state.civs[0]!;
    const egypt = state.civs[1]!;
    rome.isHuman = false;
    egypt.isHuman = false;
    state.activeCivIndex = 0;
    state.diplomacy[pairKey(rome.id, egypt.id)] = { status: 'war', met: true, contested: 0, deals: [], pastWarTurn: 1 };
    for (const tile of state.map.tiles) tile.terrain = 'coast';
    const at = (x: number, y: number) => state.map.tiles[getTileIndex(x, y, state.map.width)]!;
    const romePos = { x: 10, y: 14 };
    const egyptPos = { x: 20, y: 14 };
    const outpostPos = { x: 10, y: 6 };
    for (const pos of [{ x: 19, y: 14 }, egyptPos]) at(pos.x, pos.y).terrain = 'plains';
    for (let y = outpostPos.y; y <= romePos.y; y++) at(romePos.x, y).terrain = 'plains';
    state.cities.city_rome_1!.pos = romePos;
    const egyptCity = state.cities.city_egypt_1!;
    egyptCity.pos = egyptPos;
    egyptCity.seenBy = [rome.id, egypt.id];
    state.cities.city_egypt_2 = { ...egyptCity, id: 'city_egypt_2', name: 'Outpost', isCapital: false, pos: outpostPos };
    for (const pos of [romePos, egyptPos, outpostPos]) {
      const i = getTileIndex(pos.x, pos.y, state.map.width);
      rome.exploredBitset[i >>> 5] = (rome.exploredBitset[i >>> 5] ?? 0) | (1 << (i & 31));
    }
    const template = state.units.unit_rome_warrior_1!;
    state.units = {};
    for (const [i, typeId] of ['swordsman', 'knight', 'pikeman', 'swordsman'].entries())
      state.units['marine_' + (i + 1)] = { ...template, id: 'marine_' + (i + 1), typeId, pos: { ...romePos }, hp: 100, maxHp: 100, movesLeft: 2, cargoUnitIds: [] };
    rome.aiVictoryPath = 'domination';
    rome.aiOperation = { kind: 'naval_invasion', targetCivId: egypt.id, targetCityId: 'city_egypt_1', stagingPos: { ...romePos }, phase: 'attacking', startedTurn: state.turn };
    const ship = (pos: { x: number; y: number }) => {
      state.units.transport = { ...template, id: 'transport', typeId: 'caravel', pos, hp: 6, maxHp: 6, movesLeft: 4, cargoUnitIds: [] };
    };
    return { state, ship };
  };

  it('boards for the invasion target even when a lesser enemy town is within marching distance', () => {
    const { state, ship } = invasionSetup();
    ship({ x: 11, y: 14 });
    const next = runAiTurn(state).nextState;
    expect(Object.values(next.units).filter((u) => u.transportId === 'transport').length).toBeGreaterThan(0);
  });
});
