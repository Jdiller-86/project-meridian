import { expect, it } from 'vitest';
import { CIV_LIST } from '@meridian/content';
import { applyCommand, getTileIndex } from '../src/index.js';
import { nextCityName } from '../src/systems/cityNames.js';
import { established } from './established.js';

it.each(CIV_LIST)('$name founds its colonies in catalogue order before using numbered names', nation => {
  let state = established(17, 32, 32, 2, nation.id);
  const civ = state.civs.find(c => c.isHuman)!;
  const founder = Object.values(state.units).find(u => u.ownerCivId === civ.id)!;
  state.cities = {};
  state.units = {};
  for (let i = 0; i <= nation.cityNames.length; i++) {
    const pos = { x: 2 + 5 * (i % 6), y: 2 + 5 * Math.floor(i / 6) };
    const tile = state.map.tiles[getTileIndex(pos.x, pos.y, state.map.width)]!;
    Object.assign(tile, { terrain: 'plains', ownerCivId: undefined, ownerCityId: undefined });
    state.units[founder.id] = { ...founder, typeId: 'settler', pos };
    const result = applyCommand(state, { type: 'FOUND_CITY', settlerId: founder.id });
    expect(result.events).toContainEqual(expect.objectContaining({
      type: 'CITY_FOUNDED', name: nation.cityNames[i] ?? 'Colony ' + (i + 1),
    }));
    state = result.nextState;
  }
});

it('keeps captured names reserved and skips existing custom and fallback names', () => {
  const state = established(17, 32, 32, 2, 'rome');
  const cities = Object.values(state.cities);
  cities[0]!.name = 'Rome';
  cities[1]!.name = '  vEii  ';
  expect(nextCityName(state, ['Rome','Veii','Antium'], 'Colony', 2)).toBe('Antium');
  cities[1]!.name = 'Colony 2';
  expect(nextCityName(state, ['Rome','Veii','Antium'], 'Colony', 2)).toBe('Veii');
  expect(nextCityName(state, ['Rome'], 'Colony', 2)).toBe('Colony 3');
});
