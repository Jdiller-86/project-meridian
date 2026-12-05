import { describe, expect, it } from 'vitest';
import { CIVS_BY_ID } from '@meridian/content';
import { established } from './established.js';
import { computeCityYields } from '../src/index.js';

describe('England', () => {
  it('earns its coast trade per worked Coast tile from the Medieval era, not before', () => {
    const state = established(9, undefined, undefined, 2, 'england');
    const civ = state.civs.find(c => c.templateId === 'england')!;
    const city = Object.values(state.cities).find(c => c.ownerCivId === civ.id)!;
    const coast = state.map.tiles.find(t => t.terrain !== 'coast' &&
      Math.abs(t.x - city.pos.x) <= 1 && Math.abs(t.y - city.pos.y) <= 1 && (t.x !== city.pos.x || t.y !== city.pos.y))!;
    Object.assign(coast, { terrain: 'coast', resource: null, improvement: undefined });
    city.lockedTiles = [{ x: coast.x, y: coast.y }];
    civ.era = 1;
    const ancient = computeCityYields(state, city).trade;
    civ.era = 2;
    expect(computeCityYields(state, city).trade).toBe(ancient + CIVS_BY_ID.england!.effects.coastGold!);
    expect(CIVS_BY_ID.england!.effects.coastGold).toBe(3);
  });
});
