import { expect, it } from 'vitest';
import { garrisonStrength } from '../bench/cityDefense.js';
import { createUnit } from '../src/systems/units.js';
import { established } from './established.js';

it('bases a proxy garrison on combat troops and their remaining health', () => {
  const state = established(7, 36, 36, 4);
  const city = state.cities.city_rome_1!;
  const rome = state.civs.find(c => c.id === city.ownerCivId)!;
  const settler = createUnit('settler', rome, 'settler', city.pos);
  state.units = { settler };
  expect(garrisonStrength(state, city)).toBe(0);
  const guard = createUnit('guard', rome, 'warrior', city.pos);
  state.units.guard = guard;
  const healthy = garrisonStrength(state, city);
  expect(healthy).toBeGreaterThan(0);
  guard.hp = 1;
  expect(garrisonStrength(state, city)).toBeLessThan(healthy);
});
