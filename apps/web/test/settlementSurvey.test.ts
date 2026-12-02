import { expect, it } from 'vitest';
import { TERRAIN_BY_ID } from '@meridian/content';
import { applyCommand, cityWorkforce, createInitialGameState, getTileIndex, setBit } from '@meridian/sim-core';
import { settlementSurvey } from '../src/ui/settlementSurvey.js';

function start() {
  const state = createInitialGameState(37, 20, 20);
  const civ = state.civs[0]!;
  const settler = Object.values(state.units).find(unit => unit.typeId === 'settler' && unit.ownerCivId === civ.id)!;
  return { state, civ, settler };
}

it('previews the same first citizen plot the founded city actually works', () => {
  const { state, settler } = start();
  const forecast = settlementSurvey(state, settler);
  expect(forecast.blocked).toBe(false);
  const result = applyCommand(state, { type: 'FOUND_CITY', settlerId: settler.id });
  const city = Object.values(result.nextState.cities).find(city => city.ownerCivId === settler.ownerCivId)!;
  const first = cityWorkforce(result.nextState, city).plots[0]!;
  expect(forecast.description).toContain(
    `${TERRAIN_BY_ID[first.tile.terrain]!.name.toLowerCase()} for ${first.yields.food} food and ${first.yields.prod} production`);
});

it('only uses visible plots, revealed resource yields, and known cities', () => {
  const { state, civ, settler } = start();
  const { width, tiles } = state.map;
  const at = (dx: number) => getTileIndex(settler.pos.x + dx, settler.pos.y, width);
  civ.visibleBitset.fill(0);
  civ.exploredBitset.fill(0);
  setBit(civ.visibleBitset, at(0));
  setBit(civ.visibleBitset, at(1));
  Object.assign(tiles[at(1)]!, { terrain: 'grassland', resource: 'horses', ownerCivId: null, improvement: undefined });
  Object.assign(tiles[at(-1)]!, { terrain: 'grassland', resource: 'cattle' });
  expect(settlementSurvey(state, settler).description).toContain('grassland for 2 food and 0 production');

  const founded = applyCommand(state, { type: 'FOUND_CITY', settlerId: settler.id }).nextState;
  const town = Object.values(founded.cities).find(city => city.ownerCivId === civ.id)!;
  state.cities[town.id] = { ...town, ownerCivId: state.civs[1]!.id, seenBy: [], pos: tiles[at(-2)]! };
  expect(settlementSurvey(state, settler).blocked).toBe(false);
  setBit(civ.visibleBitset, at(-2));
  expect(settlementSurvey(state, settler)).toMatchObject({ blocked: true, description: expect.stringContaining('three tiles') });
});
