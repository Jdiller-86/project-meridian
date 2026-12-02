import { expect, it } from 'vitest';
import { UNITS_BY_ID } from '@meridian/content';
import { affordableDefender, productionGoldPrice } from '../src/systems/economy.js';
import { canFundAiExpense, ECONOMIC_TARGET } from '../src/systems/treasury.js';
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


it('buys the strongest available defender within the civilization’s spending limit', () => {
  const state = established(7);
  const civ = state.civs[0]!;
  const candidates = [UNITS_BY_ID.archer!, UNITS_BY_ID.pikeman!, UNITS_BY_ID.infantry!];
  const pikePrice = productionGoldPrice(civ, { kind: 'unit', id: 'pikeman' }, 0);
  civ.gold = pikePrice;
  expect(affordableDefender(civ, candidates)?.id).toBe('pikeman');

  civ.isHuman = false;
  civ.unlockedTechs.push('economics');
  civ.gold = ECONOMIC_TARGET + pikePrice;
  const canPay = (price: number) => canFundAiExpense(state, civ, price);
  expect(affordableDefender(civ, candidates, canPay)?.id).toBe('pikeman');
  civ.gold = ECONOMIC_TARGET;
  expect(affordableDefender(civ, candidates, canPay)).toBeUndefined();
});
