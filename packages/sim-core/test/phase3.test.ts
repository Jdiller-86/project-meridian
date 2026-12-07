import { established } from './established.js';
import { describe, expect, it } from 'vitest';
import { BALANCE, BUILDINGS_BY_ID, TECHS_BY_ID, TECH_LIST, UNITS_BY_ID } from '@meridian/content';
import {
  capitalsRequired,
  applyCommand,
  computeEffectiveStrength,
  ECONOMIC_TARGET,
  checkVictory,
  getTileIndex,
  pairKey,
  relation,
  researchCost,
  restoreGameState,
  getAvailableBuilds,
  rebuildBorders,
  getTileMoveCost,
  relationshipFactors,
  victoryProgress,
  MODULES,
  ARRIVAL_TURNS,
  type GameState,
  type PlayerCommand,
} from '../src/index.js';

const setup = () => established(2026, 44, 28, 6);
const rome = 'civ_rome',
  capital = 'city_rome_1';
function issue(s: GameState, cmd: PlayerCommand) {
  const result = applyCommand(s, cmd);
  expect(result.events.find((e) => e.type === 'COMMAND_REJECTED')).toBeUndefined();
  return result;
}
function endRound(s: GameState) {
  do {
    s = issue(s, { type: 'END_TURN', civId: s.civs[s.activeCivIndex]!.id }).nextState;
  } while (s.activeCivIndex && !s.winner);
  return s;
}

describe('later eras', () => {
  it('discounts only met rivals with the technology and caps the discount at 30 percent', () => {
    const s = setup(),
      c = s.civs[0]!,
      tech = TECHS_BY_ID.gunpowder!;
    for (const rival of s.civs.slice(1, 6)) rival.unlockedTechs = [tech.id];
    for (const [i, rival] of s.civs.slice(1, 6).entries()) {
      s.diplomacy[pairKey(c.id, rival.id)] = { ...relation(s, c.id, rival.id), met: true };
      expect(researchCost(c, tech, s)).toBe(Math.ceil(tech.cost * (10 - Math.min(3, i + 1)) / 10));
    }
  });
  it('enters Industrial and Modern on research completion and activates the new bonus', () => {
    let s = setup();
    for (const id of ['gunpowder', 'combustion']) {
      const tech = TECHS_BY_ID[id]!,
        c = s.civs[0]!;
      c.unlockedTechs.push(...tech.prerequisites);
      c.techProgress = tech.cost;
      s = issue(s, { type: 'SELECT_TECH', civId: rome, techId: id }).nextState;
      const result = issue(s, { type: 'END_TURN', civId: rome });
      expect(result.events).toContainEqual({ type: 'ERA_ADVANCED', civId: rome, era: tech.era });
      s = result.nextState;
      s.activeCivIndex = 0;
      expect(s.civs[0]!.era).toBe(tech.era);
      expect(s.civs[0]!.pendingEraTech).toBe(id);
      const acknowledgement = {type:'ACKNOWLEDGE_ERA' as const, civId:rome, techId:id};
      expect(applyCommand(s,{...acknowledgement,techId:'pottery'}).events[0]?.type).toBe('COMMAND_REJECTED');
      s = issue(s,acknowledgement).nextState;
      expect(s.civs[0]!.pendingEraTech).toBeUndefined();
      expect(applyCommand(s,acknowledgement).events[0]?.type).toBe('COMMAND_REJECTED');
    }
  });
  it('charges at most two tank attacks per turn and refreshes on the next turn', () => {
    let s = setup();
    const u = s.units.unit_rome_warrior_1!;
    u.typeId = 'tank';
    u.movesLeft = 3;
    u.pos = { x: 3, y: 3 };
    s.map.tiles[getTileIndex(3, 3, s.map.width)]!.terrain = 'plains';
    for (const [i, r] of s.civs.slice(1, 4).entries()) {
      const city = s.cities['city_' + r.templateId + '_1']!;
      city.pos = { x: 4 + i, y: 3 };
      s.map.tiles[getTileIndex(4 + i, 3, s.map.width)]!.terrain = 'plains';
      s.diplomacy[pairKey(rome, r.id)] = { ...relation(s, rome, r.id), status: 'war' };
    }
    for (const x of [4, 5])
      s = issue(s, { type: 'ATTACK_TILE', attackerId: u.id, target: { x, y: 3 } }).nextState;
    expect(s.units[u.id]!.movesLeft).toBe(0);
    expect(
      applyCommand(s, { type: 'ATTACK_TILE', attackerId: u.id, target: { x: 6, y: 3 } }).events[0]
        ?.type,
    ).toBe('COMMAND_REJECTED');
    s = endRound(s);
    expect(s.units[u.id]!.attacksUsed).toBe(0);
  });
  it('applies capped adjacent cruiser support and bypasses walls for gunpowder units', () => {
    const s = setup(),
      city = s.cities.city_egypt_1!,
      u = s.units.unit_rome_warrior_1!,
      guard = s.units.unit_egypt_warrior_1!;
    city.pos = { x: 0, y: 10 };
    city.buildings.push('city_walls');
    u.typeId = 'musketman';
    const tile = s.map.tiles[getTileIndex(0, 10, 44)]!;
    tile.terrain = 'plains';
    for (const [i, x] of [43, 0, 1].entries()) {
      s.units['ship' + i] = { ...u, id: 'ship' + i, typeId: 'cruiser', pos: { x, y: 9 } };
      s.map.tiles[getTileIndex(x, 9, 44)]!.terrain = 'coast';
      expect(computeEffectiveStrength(s, u, true, tile).strength).toBe(
        4 * (1 + Math.min(2, i + 1) * 0.25),
      );
    }
    expect(
      computeEffectiveStrength(s, guard, false, tile, u).modifiers.map((m) => m.label),
    ).not.toContain('City Walls');
  });
  it('lets an Ancient Galley carry and land passengers across Ocean after Celestial Navigation', () => {
    let s = setup();
    const u = s.units.unit_rome_warrior_1!,
      ship = s.units.unit_rome_warrior_2!;
    u.pos = { x: 0, y: 5 };
    ship.typeId = 'galley';
    ship.pos = { x: 43, y: 5 };
    ship.movesLeft = 3;
    for (const [x, y, terrain] of [
      [43, 5, 'coast'],
      [43, 6, 'ocean'],
      [0, 6, 'plains'],
    ] as const)
      s.map.tiles[getTileIndex(x, y, 44)]!.terrain = terrain;
    s = issue(s, { type: 'EMBARK', unitId: u.id, shipId: ship.id }).nextState;
    expect(ship.cargoUnitIds).toEqual([]);
    const crossing: PlayerCommand = { type: 'MOVE_UNIT', unitId: ship.id, path: [{ x: 43, y: 6 }] };
    s.civs[0]!.unlockedTechs = ['alphabet'];
    expect(applyCommand(s, crossing).events[0]?.type).toBe('COMMAND_REJECTED');
    s.civs[0]!.unlockedTechs.push('writing', 'celestial_navigation');
    s = issue(s, crossing).nextState;
    expect(s.units[u.id]!.pos).toEqual({ x: 43, y: 6 });
    s = issue(s, { type: 'DISEMBARK', unitId: u.id, target: { x: 0, y: 6 } }).nextState;
    expect(s.units[u.id]!.transportId).toBeUndefined();
    expect(s.units[ship.id]!.cargoUnitIds).toEqual([]);
  });
  it('leaves an ordinary road in place when Railroads is researched', () => {
    const s = setup(),
      c = s.civs[0]!,
      pos = s.cities[capital]!.pos,
      t = s.map.tiles[getTileIndex(pos.x, pos.y, 44)]!;
    t.resource = 'coal';
    t.hasRoad = true;
    c.unlockedTechs.push('steam_power');
    rebuildBorders(s);
    expect(t.hasRoad).toBe(true);
    expect(t.hasRailroad).toBe(false);
    c.unlockedTechs.push('railroads');
    rebuildBorders(s);
    expect(t.hasRailroad).toBe(false);
    expect(getTileMoveCost(t, UNITS_BY_ID.warrior!, [])).toBe(0.5);
  });
});

describe('campaign victories through commands', () => {
  it.each(['civ_egypt', 'civ_barbarians'])('ignores an ordinary town held by %s once every original capital is held', (owner) => {
    const s = setup();
    for (const city of Object.values(s.cities)) city.ownerCivId = rome;
    const town = {...s.cities[capital]!, id:'outpost', pos:{x:0,y:0}, ownerCivId:owner, isCapital:false};
    s.cities[town.id] = town;
    expect(victoryProgress(s,s.civs[0]!).capitalShare).toBe(1);
    expect(victoryProgress(s,s.civs[0]!).domination).toBe(6/7);
    const result = issue(s, {type:'END_TURN',civId:rome});
    expect(result.nextState.winner).toEqual({civId:rome,victoryType:'domination'});
    expect(result.events).toContainEqual({type:'VICTORY',civId:rome,victoryType:'domination'});
  });
  it('spares two original capitals in a six-court game but blocks domination while three remain', () => {
    const s = setup();
    for (const city of Object.values(s.cities)) city.ownerCivId = rome;
    s.cities.city_egypt_1!.ownerCivId = 'civ_egypt';
    s.cities.city_greece_1!.ownerCivId = 'civ_greece';
    s.cities.city_mongolia_1!.ownerCivId = 'civ_mongolia';
    expect(capitalsRequired(6)).toBe(6 - BALANCE.conquest.sparedCapitals);
    expect(victoryProgress(s, s.civs[0]!).capitalShare).toBe(3 / 6);
    const held = issue(s, { type: 'END_TURN', civId: rome }).nextState;
    expect(held.winner).toBeNull();
    held.cities.city_greece_1!.ownerCivId = rome;
    held.activeCivIndex = 0;
    expect(victoryProgress(held, held.civs[0]!).capitalGoal).toBe(1);
    expect(endRound(held).winner).toEqual({ civId: rome, victoryType: 'domination' });
  });

  it('still requires every original capital in a game of four courts', () => {
    const s = established(2026, 44, 28, 4);
    expect(capitalsRequired(4)).toBe(4);
    for (const city of Object.values(s.cities)) city.ownerCivId = rome;
    s.cities.city_egypt_1!.ownerCivId = 'civ_egypt';
    expect(issue(s, { type: 'END_TURN', civId: rome }).nextState.winner).toBeNull();
  });

  it('requires every city once continue-conquest is chosen after a capital win', () => {
    const s = setup();
    for (const city of Object.values(s.cities)) city.ownerCivId = rome;
    const town = { ...s.cities[capital]!, id: 'outpost', pos: { x: 0, y: 0 }, ownerCivId: 'civ_egypt', isCapital: false };
    s.cities[town.id] = town;
    s.winner = { civId: rome, victoryType: 'domination' };
    s.victoryTurn = s.turn;
    const resumed = issue(s, { type: 'CONTINUE_CONQUEST', civId: rome }).nextState;
    expect(resumed.winner).toBeNull();
    expect(resumed.conquestOnly).toBe(true);
    const held = issue(resumed, { type: 'END_TURN', civId: rome }).nextState;
    expect(held.winner).toBeNull();
    held.activeCivIndex = 0;
    held.cities[town.id]!.ownerCivId = rome;
    expect(issue(held, { type: 'END_TURN', civId: rome }).nextState.winner).toEqual({ civId: rome, victoryType: 'domination' });
  });

  it('reopens a legacy domination result on the pending AI turn and requires every original capital', () => {
    const s = setup();
    s.winner = {civId:rome, victoryType:'domination'};
    s.victoryTurn = s.turn;
    s.activeCivIndex = 1;
    const cmd = {type:'CONTINUE_CONQUEST', civId:rome} as const;
    expect(applyCommand({...s, sharedSeats:2}, cmd).events[0]?.type).toBe('COMMAND_REJECTED');
    const result = issue(s, cmd);
    expect(s.winner).toBeTruthy();
    expect(result.nextState.winner).toBeNull();
    expect(result.nextState.victoryTurn).toBeUndefined();
    expect(result.nextState.activeCivIndex).toBe(1);
    const resumed = result.nextState;
    expect(applyCommand(resumed, cmd).events[0]?.type).toBe('COMMAND_REJECTED');
    resumed.civs[1]!.arrivalTurn = resumed.turn;
    expect(issue(resumed, {type:'END_TURN', civId:resumed.civs[1]!.id}).nextState.winner).toBeNull();
    for (const city of Object.values(resumed.cities)) city.ownerCivId = rome;
    resumed.activeCivIndex = 0;
    const final = issue(resumed, {type:'END_TURN', civId:rome}).nextState;
    expect(final.winner).toEqual({civId:rome, victoryType:'domination'});
    expect(applyCommand(final, cmd).events[0]?.type).toBe('COMMAND_REJECTED');
  });
  it('requires the original capital to launch and lands a saved flight once that capital is held', () => {
    const state = setup(), player = state.civs[0]!, rival = state.civs[1]!;
    const home = state.cities[capital]!;
    state.cities.second = { ...home, id: 'second', pos: { x: home.pos.x, y: home.pos.y + 1 } };
    home.ownerCivId = rival.id;
    home.isCapital = false;
    player.unlockedTechs.push('space_flight');
    player.spaceshipModules = [...MODULES];
    const launch = { type: 'LAUNCH_SPACESHIP', civId: player.id } as const;
    expect(applyCommand(state, launch).events[0]).toMatchObject({
      type: 'COMMAND_REJECTED', reason: expect.stringContaining('original capital'),
    });
    player.arrivalTurn = state.turn;
    expect(checkVictory(state, player)).toEqual([]);
    // A saved flight stays in orbit while the capital is held by a rival, then lands once it is retaken.
    const restored = restoreGameState(state);
    expect(restored.civs[0]!.arrivalTurn).toBe(state.turn);
    expect(restored.civs[0]!.spaceshipModules).toEqual(MODULES);
    restored.cities[capital]!.ownerCivId = player.id;
    expect(checkVictory(restored, restored.civs[0]!)).toContainEqual({ type: 'VICTORY', civId: player.id, victoryType: 'tech' });
  });
  it('builds Apollo and four unique modules, alerts rivals on launch and wins when the ship lands', () => {
    let s = setup();
    s.civs[0]!.unlockedTechs = TECH_LIST.map((t) => t.id);
    expect(
      getAvailableBuilds(s, s.cities[capital]!).buildings.some((b) => b.kind === 'module'),
    ).toBe(false);
    for (const id of ['apollo_program', ...MODULES]) {
      s = issue(s, { type: 'SET_PRODUCTION', cityId: capital, kind: 'wonder', id }).nextState;
      s.cities[capital]!.productionProgress = 200;
      s = endRound(s);
    }
    expect(
      getAvailableBuilds(s, s.cities[capital]!).buildings.some((b) => b.kind === 'module'),
    ).toBe(false);
    const launch = issue(s, { type: 'LAUNCH_SPACESHIP', civId: rome });
    expect(launch.events[0]).toMatchObject({ type: 'GLOBAL_ALERT', turn: s.turn + ARRIVAL_TURNS });
    s = launch.nextState;
    for (let i = 0; i < ARRIVAL_TURNS; i++) {
      s = endRound(s);
      expect(s.winner).toBeNull();
    }
    expect(endRound(s).winner).toEqual({ civId: rome, victoryType: 'tech' });
  });
  it('requires the treasury and every funded capital construction turn for World Bank', () => {
    let s = setup();
    const order = {
      type: 'SET_PRODUCTION',
      cityId: capital,
      kind: 'wonder',
      id: 'world_bank',
    } as const;
    s.civs[0]!.unlockedTechs.push('economics');
    expect(applyCommand(s, order).events[0]?.type).toBe('COMMAND_REJECTED');
    s.civs[0]!.gold = 20000;
    const start = issue(s, order);
    expect(start.events.some((e) => e.type === 'GLOBAL_ALERT')).toBe(true);
    s = start.nextState;
    for (let i = 0; i < BUILDINGS_BY_ID.world_bank!.cost - 1; i++) {
      s = endRound(s);
      expect(s.winner).toBeNull();
    }
    expect(endRound(s).winner).toEqual({ civId: rome, victoryType: 'economic' });
  });
  it('pauses a commissioned World Bank after a purchase and resumes its funded turns after a reload', () => {
    let s = setup();
    s.civs[0]!.unlockedTechs.push('banking', 'economics');
    s.civs[0]!.gold = ECONOMIC_TARGET;
    s = issue(s, {type:'SET_PRODUCTION', cityId:capital, kind:'wonder', id:'world_bank'}).nextState;
    s = endRound(s);
    expect(s.cities[capital]!.bankTurns).toBe(1);
    // Recruiting for the defense leaves a shortfall larger than a turn's interest.
    while (s.civs[0]!.gold > ECONOMIC_TARGET - 250)
      s = issue(s, {type:'BUY_UNIT', cityId:capital, unitTypeId:'warrior'}).nextState;
    s = endRound(s);
    expect(s.civs[0]!.gold).toBeLessThan(ECONOMIC_TARGET);
    expect(s.cities[capital]).toMatchObject({bankTurns:1, productionProgress:1, productionQueue:[{id:'world_bank'}]});
    s = restoreGameState(s);
    let funded = 1;
    for (let i = 0; i < 20 && !s.winner; i++) {
      s = endRound(s);
      if (s.civs[0]!.gold >= ECONOMIC_TARGET) funded++;
      if (funded < BUILDINGS_BY_ID.world_bank!.cost) {
        expect(s.cities[capital]!.bankTurns).toBe(funded);
        expect(s.winner).toBeNull();
      }
    }
    expect(funded).toBe(BUILDINGS_BY_ID.world_bank!.cost);
    expect(s.winner).toEqual({civId:rome, victoryType:'economic'});
  });
  it('awards a wonder milestone and requires both the United Nations and the milestone target', () => {
    let s = setup();
    s.civs[0]!.unlockedTechs.push('democracy');
    s.civs[0]!.culturalMilestones = BALANCE.culture.milestoneTarget - 2;
    s = issue(s, {
      type: 'SET_PRODUCTION',
      cityId: capital,
      kind: 'wonder',
      id: 'united_nations',
    }).nextState;
    s.cities[capital]!.productionProgress = BUILDINGS_BY_ID.united_nations!.cost;
    s = endRound(s);
    expect(s.civs[0]!.culturalMilestones).toBe(BALANCE.culture.milestoneTarget - 1);
    expect(s.winner).toBeNull();
    expect(relationshipFactors(s, 'civ_egypt', rome)['Victory Threat']).toBe(-3);
    s.civs[0]!.greatPersonCulture = 240;
    s = endRound(s);
    expect(s.civs[0]!.unAssemblyTurn).toBeDefined();
    s.turn = s.civs[0]!.unAssemblyTurn!;
    expect(endRound(s).winner).toEqual({ civId: rome, victoryType: 'cultural' });
  });
});

it('rejects unreadable campaign results, bogus wonders and cargo saved on a different tile', () => {
  const state = setup();
  state.winner = { civId: 'missing', victoryType: 'tech' };
  expect(() => restoreGameState(state)).toThrow();
  state.winner = null;
  const city = state.cities[capital]!;
  city.productionQueue = [{ kind: 'wonder', id: 'missing' }];
  expect(() => restoreGameState(state)).toThrow();
  city.productionQueue = [];
  const ship = state.units.unit_rome_warrior_1!,
    passenger = state.units.unit_rome_warrior_2!;
  ship.typeId = 'galley';
  ship.cargoUnitIds = [passenger.id];
  passenger.transportId = ship.id;
  passenger.movesLeft = 0;
  passenger.pos = { ...ship.pos };
  expect(() => restoreGameState(state)).not.toThrow();
  passenger.pos.x = (ship.pos.x + 1) % state.map.width;
  expect(() => restoreGameState(state)).toThrow();
});
