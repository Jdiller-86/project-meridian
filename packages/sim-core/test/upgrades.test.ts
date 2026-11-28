import { expect, it } from 'vitest';
import { applyCommand, getTileIndex, restoreGameState, unitUpgrade } from '../src/index.js';
import { established } from './established.js';

function forge() {
  const state = established(2026);
  const civ = state.civs.find(c => c.isHuman)!;
  const unit = state.units.unit_rome_warrior_1!;
  const tile = state.map.tiles[getTileIndex(unit.pos.x, unit.pos.y, state.map.width)]!;
  tile.ownerCivId = civ.id;
  civ.unlockedTechs.push('iron_working');
  civ.resources = { iron: 1 };
  civ.gold = 60;
  const cmd = { type: 'UPGRADE_UNIT' as const, unitId: unit.id, targetTypeId: 'swordsman' };
  return { state, civ, unit, tile, cmd };
}

it('upgrades a wounded veteran in place, charges once, and persists through save/load', () => {
  const { state, civ, unit, cmd } = forge();
  Object.assign(unit, { hp: 3, veteranTier: 2, winsCount: 5, fortified: true });
  const result = applyCommand(state, cmd);
  expect(result.events).toEqual([{ type: 'UNIT_UPGRADED', unitId: unit.id, fromTypeId: 'warrior', toTypeId: 'swordsman', costGold: 15 }]);
  expect(result.nextState.units[unit.id]).toMatchObject({ ...unit, typeId: 'swordsman', fortified: false, movesLeft: 0 });
  expect(result.nextState.civs[0]!.gold).toBe(45);
  expect(civ.gold).toBe(60);
  expect(unit.typeId).toBe('warrior');
  expect(applyCommand(result.nextState, cmd).nextState.civs[0]!.gold).toBe(45);
  expect(restoreGameState(JSON.parse(JSON.stringify(result.nextState))).units[unit.id]).toEqual(result.nextState.units[unit.id]);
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
  civ.gold = 14;
  expect(applyCommand(state, cmd).nextState).toBe(state);
  civ.gold = 15;
  unit.movesLeft = 0;
  expect(applyCommand(state, cmd).nextState).toBe(state);
  unit.movesLeft = 1;
  expect(applyCommand(state, cmd).nextState.civs[0]!.gold).toBe(0);
});

it('refits an army as three units and clears its old route', () => {
  const { state, unit, cmd } = forge();
  Object.assign(unit, { isArmy: true, hp: 9, maxHp: 12, march: { path: [{ x: unit.pos.x + 1, y: unit.pos.y }] } });
  const next = applyCommand(state, cmd).nextState;
  expect(next.units[unit.id]).toMatchObject({ isArmy: true, hp: 9, maxHp: 12, typeId: 'swordsman' });
  expect(next.units[unit.id]!.march).toBeUndefined();
  expect(next.civs[0]!.gold).toBe(15);
});

it('keeps passengers aboard a compatible refit and requires disembarkation for a cruiser', () => {
  const { state, civ, unit, tile, cmd } = forge();
  tile.terrain = 'coast';
  civ.unlockedTechs.push('navigation', 'steam_power');
  civ.resources!.coal = 1;
  unit.typeId = 'galley';
  const passenger = { ...unit, id: 'passenger', typeId: 'warrior', transportId: unit.id };
  state.units.passenger = passenger;
  unit.cargoUnitIds = ['passenger'];
  expect(applyCommand(state, { ...cmd, unitId: passenger.id }).nextState).toBe(state);
  const next = applyCommand(state, { ...cmd, targetTypeId: 'caravel' }).nextState;
  expect(next.units[unit.id]).toMatchObject({ typeId: 'caravel', cargoUnitIds: ['passenger'] });
  expect(next.units.passenger!.transportId).toBe(unit.id);
  next.units[unit.id]!.movesLeft = 1;
  expect(applyCommand(next, { ...cmd, targetTypeId: 'cruiser' }).events[0]).toMatchObject({ type: 'COMMAND_REJECTED', reason: 'Land excess cargo first' });
});
