import { RESOURCE_LIST, TECH_LIST, UNIT_LIST, UNITS_BY_ID } from '@meridian/content';
import { expect, it } from 'vitest';
import { applyCommand, DELEGATION_COST, pairKey, ECONOMIC_TARGET, getTileIndex, restoreGameState, runAiTurn, unitUpgrade } from '../src/index.js';
import { established } from './established.js';

function forge() {
  const state = established(2026);
  const civ = state.civs.find(c => c.isHuman)!;
  const unit = state.units.unit_rome_warrior_1!;
  const tile = state.map.tiles[getTileIndex(unit.pos.x, unit.pos.y, state.map.width)]!;
  tile.ownerCivId = civ.id;
  civ.unlockedTechs.push('iron_working');
  civ.resources = { iron: 1 };
  civ.gold = 120;
  const cmd = { type: 'UPGRADE_UNIT' as const, unitId: unit.id, targetTypeId: 'swordsman' };
  return { state, civ, unit, tile, cmd };
}

it('gives the AI legal refits before movement and reserves World Bank funding', () => {
  const {state, civ, unit} = forge();
  civ.isHuman = false;
  const refits = () => runAiTurn(state).events.filter(e => e.type === 'UNIT_UPGRADED');
  expect(refits()).toContainEqual(expect.objectContaining({unitId:unit.id, toTypeId:'swordsman', costGold:45}));
  civ.gold = 0;
  expect(refits()).toHaveLength(0);
  civ.unlockedTechs.push('economics');
  civ.gold = ECONOMIC_TARGET - 1;
  expect(refits()).toContainEqual(expect.objectContaining({unitId:unit.id, toTypeId:'swordsman'}));
  civ.gold = ECONOMIC_TARGET;
  expect(refits()).toHaveLength(0);
  civ.gold += 45;
  expect(refits()).toHaveLength(1);
  civ.gold += 100;
  civ.resources = {};
  expect(refits()).toHaveLength(0);
});

it('holds the World Bank reserve before sending a delegation', () => {
  const { state, civ } = forge();
  civ.isHuman = false;
  const rival = state.civs.find(c => c.id !== civ.id && c.templateId !== 'barbarians')!;
  state.diplomacy[pairKey(civ.id, rival.id)] = {met: true, status: 'peace', deals: [], contested: 0, treaty: true};
  civ.unlockedTechs.push('economics');
  const sent = () => runAiTurn(state).events.some(e =>
    e.type === 'DIPLOMACY_CHANGED' && e.action === 'SEND_DELEGATION' && e.civId === civ.id);
  civ.gold = ECONOMIC_TARGET - 1;
  expect(sent()).toBe(true);
  civ.gold = ECONOMIC_TARGET;
  expect(sent()).toBe(false);
  civ.gold = ECONOMIC_TARGET + DELEGATION_COST;
  expect(sent()).toBe(true);
});

it('arms the reserve when a mid-turn sale crosses the World Bank target', () => {
  const { state, civ } = forge();
  civ.isHuman = false;
  civ.gold = ECONOMIC_TARGET - 5;
  civ.resources = { iron: 3 };
  civ.unlockedTechs.push('economics');
  const rival = state.civs.find(c => c.id !== civ.id && c.templateId !== 'barbarians')!;
  rival.isHuman = false;
  rival.gold = 50;
  rival.resources = {};
  state.diplomacy[pairKey(civ.id, rival.id)] = {
    met: true, status: 'peace', deals: [], contested: 0, delegations: [civ.id], treaty: true,
  };
  const events = runAiTurn(state).events;
  expect(events).toContainEqual(expect.objectContaining({type:'DIPLOMACY_CHANGED', action:'TRADE_DEAL'}));
  expect(events.some(e => e.type === 'UNIT_UPGRADED')).toBe(false);
});

it('upgrades a wounded veteran in place, charges once, and persists through save/load', () => {
  const { state, civ, unit, cmd } = forge();
  Object.assign(unit, { hp: 3, veteranTier: 2, winsCount: 5, fortified: true });
  const result = applyCommand(state, cmd);
  expect(result.events).toEqual([{ type: 'UNIT_UPGRADED', unitId: unit.id, fromTypeId: 'warrior', toTypeId: 'swordsman', costGold: 45 }]);
  expect(result.nextState.units[unit.id]).toMatchObject({ ...unit, typeId: 'swordsman', fortified: false, movesLeft: 0 });
  expect(result.nextState.civs[0]!.gold).toBe(75);
  expect(civ.gold).toBe(120);
  expect(unit.typeId).toBe('warrior');
  expect(applyCommand(result.nextState, cmd).nextState.civs[0]!.gold).toBe(75);
  expect(restoreGameState(JSON.parse(JSON.stringify(result.nextState))).units[unit.id]).toEqual(result.nextState.units[unit.id]);
});

it('brings an eligible mounted unit back over the border before paying for its refit', () => {
  const { state, civ, unit } = forge();
  civ.isHuman = false;
  civ.unlockedTechs.push('chivalry');
  civ.resources!.horses = 1;
  const capital = state.cities.city_rome_1!.pos;
  const outside = {x:(capital.x + 1) % state.map.width, y:capital.y};
  for (const tile of state.map.tiles) tile.ownerCivId = null;
  Object.assign(state.map.tiles[getTileIndex(capital.x,capital.y,state.map.width)]!, {ownerCivId:civ.id,terrain:'grassland'});
  state.map.tiles[getTileIndex(outside.x,outside.y,state.map.width)]!.terrain = 'grassland';
  Object.assign(unit,{typeId:'horseman',movesLeft:2,pos:outside});
  state.units = {[unit.id]:unit};
  const events = runAiTurn(state).events;
  const moved = events.findIndex(e => e.type === 'UNIT_MOVED' && e.unitId === unit.id && e.to.x === capital.x && e.to.y === capital.y);
  expect(moved).toBeGreaterThanOrEqual(0);
  expect(events.slice(moved+1)).toContainEqual(expect.objectContaining({type:'UNIT_UPGRADED',unitId:unit.id,toTypeId:'knight'}));
});

it('requires currently owned territory, including when an ally controls the tile', () => {
  const { state, civ, tile, cmd } = forge();
  const rival = state.civs[1]!;
  const key = [civ.id, rival.id].sort().join('/');
  for (const status of ['peace', 'war', 'alliance'] as const) {
    state.diplomacy[key] = { status, met: true, contested: 0, deals: [] };
    for (const owner of [null, rival.id]) {
      tile.ownerCivId = owner;
      const blocked = applyCommand(state, cmd);
      expect(blocked.events[0]).toMatchObject({ type: 'COMMAND_REJECTED', reason: 'Return to your territory' });
      expect(blocked.nextState).toBe(state);
    }
  }
});

it('enforces research, resources, treasury, movement and the immediate replacement', () => {
  const { state, civ, unit, cmd } = forge();
  for (const command of [{ ...cmd, targetTypeId: 'tank' }, { ...cmd, unitId: 'missing' }])
    expect(applyCommand(state, command).events[0]?.type).toBe('COMMAND_REJECTED');
  civ.unlockedTechs = ['combustion'];
  expect(applyCommand(state, cmd).nextState).toBe(state);
  civ.unlockedTechs.push('iron_working');
  civ.resources = {};
  expect(unitUpgrade(state, unit)?.reason).toBe('Requires Iron');
  expect(applyCommand(state, cmd).nextState).toBe(state);
  civ.resources.iron = 1;
  civ.gold = 44;
  expect(applyCommand(state, cmd).nextState).toBe(state);
  civ.gold = 45;
  unit.movesLeft = 0;
  expect(applyCommand(state, cmd).nextState).toBe(state);
  unit.movesLeft = 1;
  expect(applyCommand(state, cmd).nextState.civs[0]!.gold).toBe(0);
});

it('refits an army at 2.5x upgrade cost and clears its old route', () => {
  const { state, unit, cmd } = forge();
  Object.assign(unit, { isArmy: true, hp: 9, maxHp: 12, march: { path: [{ x: unit.pos.x + 1, y: unit.pos.y }] } });
  const next = applyCommand(state, cmd).nextState;
  expect(next.units[unit.id]).toMatchObject({ isArmy: true, hp: 9, maxHp: 12, typeId: 'swordsman' });
  expect(next.units[unit.id]!.march).toBeUndefined();
  expect(next.civs[0]!.gold).toBe(7);
});

it('keeps passengers aboard each transport refit, Galley to Assault Transport', () => {
  const { state, civ, unit, tile, cmd } = forge();
  tile.terrain = 'coast';
  civ.unlockedTechs.push('navigation');
  unit.typeId = 'galley';
  const passenger = { ...unit, id: 'passenger', typeId: 'warrior', transportId: unit.id };
  state.units.passenger = passenger;
  unit.cargoUnitIds = ['passenger'];
  expect(applyCommand(state, { ...cmd, unitId: passenger.id }).nextState).toBe(state);
  const next = applyCommand(state, { ...cmd, targetTypeId: 'caravel' }).nextState;
  expect(next.units[unit.id]).toMatchObject({ typeId: 'caravel', cargoUnitIds: ['passenger'] });
  expect(next.units.passenger!.transportId).toBe(unit.id);
  next.units[unit.id]!.movesLeft = 1;
  next.civs.find(c => c.id === civ.id)!.unlockedTechs.push('steam_power');
  const troopship = applyCommand(next, { ...cmd, targetTypeId: 'troopship' }).nextState;
  expect(troopship.units[unit.id]).toMatchObject({ typeId: 'troopship', cargoUnitIds: ['passenger'] });
  troopship.units[unit.id]!.movesLeft = 1;
  troopship.civs.find(c => c.id === civ.id)!.gold = 1000;
  troopship.civs.find(c => c.id === civ.id)!.unlockedTechs.push('combustion');
  const modern = applyCommand(troopship, { ...cmd, targetTypeId: 'assault_transport' }).nextState;
  expect(modern.units[unit.id]).toMatchObject({ typeId: 'assault_transport', cargoUnitIds: ['passenger'] });
  expect(UNITS_BY_ID.assault_transport!.cargoCapacity).toBe(4);
  expect(modern.units.passenger!.transportId).toBe(unit.id);
});

it('upgrades straight to the most advanced unit of the line the court can supply, skipping a step that lacks its resource', () => {
  const { state, civ, unit, cmd } = forge();
  civ.unlockedTechs.push('feudalism', 'gunpowder', 'rifling', 'mass_production');
  civ.gold = 1000;
  civ.resources = {};
  unit.typeId = 'pikeman';
  // Musketmen need Saltpeter; Riflemen and Infantry need nothing.
  expect(unitUpgrade(state, unit)).toMatchObject({ target: { id: 'infantry' }, reason: '' });
  const next = applyCommand(state, { ...cmd, targetTypeId: 'infantry' }).nextState;
  expect(next.units[unit.id]!.typeId).toBe('infantry');
  // With only a resource-bound step researched, the upgrade names what is missing.
  const blocked = forge();
  blocked.civ.unlockedTechs.push('feudalism', 'gunpowder');
  blocked.civ.resources = {};
  blocked.unit.typeId = 'pikeman';
  expect(unitUpgrade(blocked.state, blocked.unit)).toMatchObject({ target: { id: 'musketman' }, reason: 'Requires Saltpeter' });
});

it.each(UNIT_LIST.map(unit => unit.id))('takes a trained %s through legal refits to a defined endpoint', start => {
  const setup = forge();
  let state = setup.state;
  const id = setup.unit.id;
  setup.unit.typeId = start;
  setup.tile.terrain = UNITS_BY_ID[start]!.domain === 'naval' ? 'coast' : 'grassland';
  setup.civ.resources = Object.fromEntries(RESOURCE_LIST.map(r => [r.id, 1]));
  setup.civ.unlockedTechs = TECH_LIST.map(t => t.id);
  setup.civ.gold = 1000;
  const visited = new Set([start]);
  for (;;) {
    const unit = state.units[id]!;
    const upgrade = unitUpgrade(state, unit);
    if (!upgrade) break;
    expect(upgrade.reason).toBe('');
    expect(visited.has(upgrade.target.id)).toBe(false);
    visited.add(upgrade.target.id);
    const cmd = {type:'UPGRADE_UNIT' as const, unitId:id, targetTypeId:upgrade.target.id};
    const gold = state.civs[0]!.gold;
    const result = applyCommand(state,cmd);
    expect(result.events[0]).toMatchObject({type:'UNIT_UPGRADED',fromTypeId:unit.typeId,toTypeId:upgrade.target.id});
    state = result.nextState;
    expect(state.civs[0]!.gold).toBe(gold - upgrade.costGold);
    expect(state.units[id]).toMatchObject({typeId:upgrade.target.id, movesLeft:0});
    expect(applyCommand(state,cmd).nextState).toBe(state);
    state.units[id]!.movesLeft = 1;
  }
  const final = state.units[id]!;
  expect(visited.size).toBeGreaterThan(1);
  const base = UNITS_BY_ID[final.typeId]!.refitOf!;
  expect(UNITS_BY_ID[base]?.upgradesTo).toBe(final.typeId);
  const order = {type:'QUEUE_PRODUCTION' as const, cityId:'city_rome_1', kind:'unit' as const, id:final.typeId};
  expect(applyCommand(state,order).events[0]?.type).toBe('COMMAND_REJECTED');
  expect(restoreGameState(JSON.parse(JSON.stringify(state))).units[id]?.typeId).toBe(final.typeId);
});

it('retains founding and automatic exploration after civilian refits', () => {
  const {state, civ, unit, tile} = forge();
  civ.unlockedTechs.push('mathematics','construction');
  tile.terrain = 'plains';
  for (const [from,to] of [['scout','pathfinder'],['settler','pioneer']] as const) {
    unit.typeId = from;
    const next = applyCommand(state,{type:'UPGRADE_UNIT',unitId:unit.id,targetTypeId:to}).nextState;
    expect(next.units[unit.id]!.typeId).toBe(to);
    if (from === 'scout') {
      expect(applyCommand(next,{type:'SET_AUTO_EXPLORE',unitId:unit.id,enabled:true}).events[0]?.type).toBe('AUTO_EXPLORE_CHANGED');
    } else {
      next.cities = {};
      expect(applyCommand(next,{type:'FOUND_CITY',settlerId:unit.id}).events.some(e => e.type === 'CITY_FOUNDED')).toBe(true);
    }
  }
});
