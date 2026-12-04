import { describe, it, expect } from 'vitest';
import { CIV_LIST, DIFFICULTIES, type Difficulty } from '@meridian/content';
import { createInitialGameState, createSoloCampaign, restoreGameState, applyCommand, computeCityYields, computeEffectiveStrength, runAiTurn, isEliminated,
  victoryProgress, getNeighbors8, getTileIndex, getTileVisibility, recomputeVisibility, pairKey, relation, type WorldType } from '../src/index.js';

describe('campaign settings', () => {
  it.each(CIV_LIST.map((c) => c.id))('starts and restores a playable %s campaign', (player) => {
    const state = createInitialGameState(0, 32, 22, 4, player, 'Emperor');
    expect(state.civs.filter((c) => c.isHuman)).toEqual([state.civs[0]]);
    expect(state.civs[0]?.templateId).toBe(player);
    expect(state.civs).toHaveLength(5);
    expect(state.civs[0]?.gold).toBe(25);
    expect(state.civs[1]?.gold).toBe(75);
    expect(Object.keys(state.cities)).toHaveLength(0);
    for (const civ of state.civs.filter(c => c.templateId !== 'barbarians')) {
      const units = Object.values(state.units).filter(u => u.ownerCivId === civ.id);
      expect(units.map(u => u.typeId).sort()).toEqual(['settler', 'warrior']);
      const settler = units.find(u => u.typeId === 'settler')!;
      const warrior = units.find(u => u.typeId === 'warrior')!;
      const neighbors = getNeighbors8(settler.pos, state.map.width, state.map.height);
      const terrainAt = (p: typeof warrior.pos) => state.map.tiles[getTileIndex(p.x, p.y, state.map.width)]!.terrain;
      expect(neighbors).toContainEqual(warrior.pos);
      expect(['mountain', 'coast', 'ocean']).not.toContain(terrainAt(warrior.pos));
      if (neighbors.some(p => terrainAt(p) === 'hills')) expect(terrainAt(warrior.pos)).toBe('hills');
      expect(warrior.movesLeft).toBeGreaterThan(0);
    }
    const restored = restoreGameState(JSON.parse(JSON.stringify(state)));
    expect(restored).toEqual(createInitialGameState(0, 32, 22, 4, player, 'Emperor'));
    const result = applyCommand(restored, { type: 'END_TURN', civId: state.civs[0]!.id });
    expect(result.nextState.activeCivIndex).toBe(1);
  });
  it('retains a lone Settler when resuming a campaign started without an escort', () => {
    const legacy = createInitialGameState(7, 32, 22, 2, 'rome', 'Prince',
      {worldType: 'Continents', startingForces: 'Settler'});
    const restored = restoreGameState(JSON.parse(JSON.stringify(legacy)));
    expect(Object.values(restored.units).filter(u => u.ownerCivId === 'civ_rome').map(u => u.typeId))
      .toEqual(['settler']);
  });
  it('keeps Prince as the default and grants the Chieftain treasury to the player', () => {
    expect(createInitialGameState(4).civs[0]!.gold).toBe(25);
    expect(createInitialGameState(4, 56, 36, 6, 'egypt', 'Chieftain').civs[0]!.gold).toBe(75);
  });
  it('draws reproducible solo opponents without changing who controls the campaign', () => {
    const roster = (seed: number, count: number) => {
      const state = createSoloCampaign(seed, 32, 22, count, 'egypt', 'Prince', {worldType:'Continents', startingForces:'Settler'});
      expect(state.civs.filter(c => c.isHuman).map(c => c.templateId)).toEqual(['egypt']);
      const seats = state.civs.filter(c => c.templateId !== 'barbarians').map(c => c.templateId);
      expect(new Set(seats).size).toBe(count);
      return seats;
    };
    expect(roster(42, 6)).toEqual(roster(42, 6));
    expect(new Set([0, 1, 2, 3, 4, 5].map(seed => roster(seed, 2)[1])).size).toBeGreaterThan(1);
  });
  it('permutes seats without turning AI rivals into hotseat humans', () => {
    const roster = ['america', 'greece', 'england', 'rome', 'mongolia', 'egypt'];
    const state = createInitialGameState(
      7, 44, 28, 6, 'greece', 'Prince',
      { worldType: 'Continents', startingForces: 'Established' },
      [], roster.filter((id) => id !== 'greece'), 3,
    );
    expect(state.civs[3]?.templateId).toBe('greece');
    expect(state.civs[3]?.isHuman).toBe(true);
    expect(state.civs.filter((c) => c.templateId !== 'barbarians').map((c) => c.templateId).sort()).toEqual([...roster].sort());
    for (const civ of state.civs.filter((c) => c.templateId !== 'barbarians' && !c.isHuman)) {
      expect(civ.activeTechId).toBe('pottery');
      const capital = Object.values(state.cities).find((c) => c.ownerCivId === civ.id)!;
      expect(capital.productionQueue).toEqual([{ kind: 'unit', id: 'warrior' }]);
    }
  });
});


const fresh = (worldType: WorldType = 'Continents', difficulty: Difficulty = 'Prince') =>
  createInitialGameState(42, 36, 36, 4, 'egypt', difficulty, { worldType, startingForces: 'Settler' });

it('begins unclaimed with one settler each, then founds real capitals with their national bonuses', () => {
  let state = fresh();
  expect(Object.values(state.cities)).toHaveLength(0);
  expect(state.map.tiles.every(t => t.ownerCivId === null)).toBe(true);
  for (const civ of state.civs.slice(0, -1)) {
    expect(isEliminated(state, civ)).toBe(false);
    expect(Object.values(state.units).filter(u => u.ownerCivId === civ.id).map(u => u.typeId)).toEqual(['settler']);
  }
  expect(restoreGameState(JSON.parse(JSON.stringify(state)))).toEqual(state);
  state = applyCommand(state, {type: 'FOUND_CITY', settlerId: 'unit_egypt_settler_1'}).nextState;
  expect(state.cities.city_egypt_1).toMatchObject({isCapital: true, name: 'Thebes'});
  expect(state.cities.city_egypt_1!.wonders).toHaveLength(1);
  expect(victoryProgress(state, state.civs[0]!).domination).toBeLessThan(1);
  state = applyCommand(state, {type: 'END_TURN', civId: 'civ_egypt'}).nextState;
  for (let i = 0; i < 3; i++) state = runAiTurn(state).nextState;
  expect(Object.values(state.cities).filter(c => c.isCapital)).toHaveLength(4);
  expect(state.winner).toBeNull();
});

it('trains a Scout in a fresh capital and reveals its extra ring immediately, including on hills', () => {
  const opening = fresh();
  const founded = applyCommand(opening, { type: 'FOUND_CITY', settlerId: 'unit_egypt_settler_1' }).nextState;
  const city = founded.cities.city_egypt_1!;
  const queued = applyCommand(founded, { type: 'QUEUE_PRODUCTION', cityId: city.id, kind: 'unit', id: 'scout' }).nextState;
  queued.civs[0]!.gold = 100;
  const trained = applyCommand(queued, { type: 'RUSH_BUY', cityId: city.id });
  const scout = Object.values(trained.nextState.units).find(u => u.typeId === 'scout')!;
  expect(scout).toMatchObject({ pos: city.pos, ownerCivId: city.ownerCivId, movesLeft: 3 });
  expect(trained.events).toContainEqual(expect.objectContaining({ type: 'PRODUCTION_COMPLETED', spawnedUnitId: scout.id }));
  const state = trained.nextState, human = state.civs[0]!, width = state.map.width;
  const east = (n: number) => getTileVisibility(human, (city.pos.x + n) % width, city.pos.y, width);
  expect(east(3)).toBe('VISIBLE');
  expect(east(4)).not.toBe('VISIBLE');
  state.map.tiles[getTileIndex(city.pos.x, city.pos.y, width)]!.terrain = 'hills';
  recomputeVisibility(state, human.id);
  expect(east(4)).toBe('VISIBLE');
  expect(restoreGameState(structuredClone(state)).units[scout.id]).toEqual(scout);
});

it('generates distinct, repeatable landmasses across world scripts', () => {
  for (const world of ['Pangaea', 'Continents', 'Archipelago'] as const) {
    for (const seed of [0, 3, 42, 2026]) {
      const generate = () => createInitialGameState(seed, 36, 36, 6, 'rome', 'Prince',
        { worldType: world, startingForces: 'Settler' });
      const {map} = generate();
      expect(generate().map).toEqual(map);
      const land = new Set(map.tiles.filter(t => t.terrain !== 'ocean' && t.terrain !== 'coast'));
      const sizes: number[] = [];
      for (const start of land) {
        const region = new Set([start]);
        land.delete(start);
        for (const tile of region) {
          for (const n of getNeighbors8(tile, map.width, map.height)) {
            const neighbor = map.tiles[getTileIndex(n.x, n.y, map.width)]!;
            if (land.delete(neighbor)) region.add(neighbor);
          }
        }
        if (region.size >= 20) sizes.push(region.size);
      }
      expect(sizes.length, world + ' seed ' + seed).toBe(world === 'Pangaea' ? 1 : world === 'Continents' ? 2 : 6);
    }
  }
});

it('applies each handicap to city production and research on the appropriate side', () => {
  const make = (difficulty: Difficulty) => createInitialGameState(42, 36, 36, 2, 'rome', difficulty,
    {worldType: 'Continents', startingForces: 'Established'});
  const even = make('Prince');
  for (const difficulty of Object.keys(DIFFICULTIES) as Difficulty[]) {
    const state = make(difficulty), level = DIFFICULTIES[difficulty];
    for (const civ of state.civs.slice(0, -1)) {
      const city = state.cities['city_' + civ.templateId + '_1']!;
      const expected = computeCityYields(even, even.cities[city.id]!);
      const actual = computeCityYields(state, city);
      const eligible = level.beneficiary === (civ.isHuman ? 'player' : 'rival');
      const scale = 1 + (eligible ? level.yieldPercent / 100 : 0);
      const bonus = eligible ? level.cityYield : 0;
      expect(civ.gold).toBe(25 + (eligible ? level.startingGold : 0));
      const warrior = state.units['unit_' + civ.templateId + '_warrior_1']!;
      const strength = computeEffectiveStrength(state, warrior, true, state.map.tiles[0]!).strength;
      const base = computeEffectiveStrength(even, warrior, true, even.map.tiles[0]!).strength;
      expect(strength / base).toBeCloseTo(1 + (eligible ? level.strengthPercent / 100 : 0));
      // Difficulty scales output by a percentage instead of a flat per-city grant,
      // so it neither dwarfs a new city nor fades away in a mature empire.
      expect(actual.prod).toBe(Math.max(1, Math.floor((expected.prod + bonus) * scale)));
      expect(actual.science).toBeGreaterThanOrEqual(expected.science + bonus);
      expect(actual.science).toBeLessThanOrEqual(Math.floor((expected.science + bonus) * scale));
      if (level.beneficiary === 'rival') expect(level.cityYield).toBe(0);
    }
  }
});

it('retires Rome when its final city falls, even with a settler elsewhere, and skips its turn', () => {
  const state = createInitialGameState(42, 36, 36, 4, 'egypt', 'Prince',
    {worldType: 'Frontier', startingForces: 'Established'});
  const rome = state.civs[1]!;
  const target = state.cities.city_rome_1!.pos;
  const army = state.units.unit_egypt_warrior_1!;
  army.pos = getNeighbors8(target, 36, 36)[0]!;
  state.diplomacy[pairKey(army.ownerCivId, rome.id)] = {
    ...relation(state, army.ownerCivId, rome.id), met: true, status: 'war',
  };
  const result = applyCommand(state, {type: 'ATTACK_TILE', attackerId: army.id, target});
  expect(result.events).toContainEqual({type: 'CIV_ELIMINATED', civId: rome.id});
  expect(isEliminated(result.nextState, rome)).toBe(true);
  expect(Object.values(result.nextState.units).some(u => u.ownerCivId === rome.id)).toBe(false);
  const advanced = applyCommand(result.nextState, {type: 'END_TURN', civId: army.ownerCivId});
  expect(advanced.nextState.activeCivIndex).toBe(2);
  // A save written by an earlier release can still contain the defeated army.
  state.cities.city_rome_1!.ownerCivId = army.ownerCivId;
  expect(Object.values(restoreGameState(state).units).some(u => u.ownerCivId === rome.id)).toBe(false);
});

it('eliminates a civilization if its founding settler is lost before it can settle', () => {
  const state = fresh();
  const rome = state.civs[1]!;
  const settler = state.units.unit_rome_settler_1!;
  const attacker = state.units.unit_egypt_settler_1!;
  attacker.typeId = 'warrior';
  attacker.pos = getNeighbors8(settler.pos, 36, 36)[0]!;
  settler.hp = 1;
  state.diplomacy[pairKey(attacker.ownerCivId, rome.id)] = {
    ...relation(state, attacker.ownerCivId, rome.id), met: true, status: 'war',
  };
  const result = applyCommand(state, {type: 'ATTACK_TILE', attackerId: attacker.id, target: settler.pos});
  expect(result.events).toContainEqual({type: 'CIV_ELIMINATED', civId: rome.id});
  expect(isEliminated(result.nextState, rome)).toBe(true);
});

it('leaves every settler room to found even on a crowded small continent', () => {
  const state = createInitialGameState(1, 28, 28, 5);
  const settlers = Object.values(state.units).filter(u => u.typeId === 'settler');
  for (const settler of settlers) {
    state.activeCivIndex = state.civs.findIndex(c => c.id === settler.ownerCivId);
    const result = applyCommand(state, {type: 'FOUND_CITY', settlerId: settler.id});
    expect(result.events.some(event => event.type === 'CITY_FOUNDED')).toBe(true);
    Object.assign(state, result.nextState);
  }
});
