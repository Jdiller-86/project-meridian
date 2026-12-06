import { describe, expect, it } from 'vitest';
import { BALANCE } from '@meridian/content';
import { established } from './established.js';
import { getTileIndex, rebuildBorders, surveySettleSites } from '../src/index.js';

// Plains everywhere, every tile explored. A settler stands at O, well clear of Rome and Egypt's borders.
const O = { x: 24, y: 18 };
function fixture() {
  const s = established(2026);
  for (const t of s.map.tiles) Object.assign(t, { terrain: 'plains', resource: null, hasRuins: false, hasBarbarianCamp: false, hasRiver: false, riverEdges: 0 });
  const rome = s.cities.city_rome_1!, egypt = s.cities.city_egypt_1!;
  rome.pos = { x: 0, y: 10 };
  egypt.pos = { x: 12, y: 10 };
  rebuildBorders(s);
  const civ = s.civs.find(c => c.id === rome.ownerCivId)!;
  civ.exploredBitset.fill(-1);
  civ.resources = {};
  const tile = (x: number, y: number) => s.map.tiles[getTileIndex(x, y, s.map.width)]!;
  const surveyAt = (x: number, y: number) => surveySettleSites(s, O, civ.id).sites.find(site => site.pos.x === x && site.pos.y === y)!;
  return { s, rome, civ, tile, surveyAt };
}

describe('city site survey', () => {
  it('names what makes a site good: food plots, river, resources new to the court', () => {
    const { tile, surveyAt } = fixture();
    tile(26, 18).hasRiver = true;
    tile(26, 19).resource = 'silk';
    tile(26, 19).terrain = 'forest';
    tile(27, 18).resource = 'wheat';
    tile(27, 17).terrain = 'grassland';
    const site = surveyAt(26, 18);
    expect(site.river).toBe(true);
    expect(site.luxuries).toEqual(['silk']);
    expect(site.newResources).toEqual(['silk']);
    expect(site.bonuses).toEqual(['wheat']);
    expect(site.feeding).toBeGreaterThanOrEqual(2);
    expect(site.unexplored).toBe(0);
    expect(site.danger).toBe(false);
  });

  it('stops calling a luxury new once the court has it connected', () => {
    const { civ, tile, surveyAt } = fixture();
    tile(26, 19).resource = 'silk';
    tile(26, 19).terrain = 'forest';
    civ.resources = { silk: 1 };
    expect(surveyAt(26, 18).luxuries).toEqual(['silk']);
    expect(surveyAt(26, 18).newResources).toEqual([]);
  });

  it('reads only what the court has explored', () => {
    const { s, civ, tile, surveyAt } = fixture();
    const hidden = tile(27, 18);
    hidden.resource = 'gems';
    hidden.terrain = 'hills';
    const i = getTileIndex(hidden.x, hidden.y, s.map.width);
    civ.exploredBitset[i >>> 5]! &= ~(1 << (i % 32));
    const site = surveyAt(26, 18);
    expect(site.luxuries).toEqual([]);
    expect(site.unexplored).toBe(1);
  });

  it('adds the river and new-resource bonuses to otherwise equal sites', () => {
    const { civ, tile, surveyAt } = fixture();
    // Mirror-image sites two tiles west and east of the settler, each with one luxury in reach.
    Object.assign(tile(20, 18), { resource: 'spices', terrain: 'forest' });
    Object.assign(tile(28, 18), { resource: 'silk', terrain: 'forest' });
    civ.resources = { silk: 1 };
    const { riverBonus, newResourceBonus } = BALANCE.settlement;
    expect(surveyAt(22, 18).score - surveyAt(26, 18).score).toBe(newResourceBonus);
    tile(26, 18).hasRiver = true;
    expect(surveyAt(22, 18).score - surveyAt(26, 18).score).toBe(newResourceBonus - riverBonus);
  });

  it('ranks sites best first and keeps each score in its own report', () => {
    const { s, civ } = fixture();
    const { sites } = surveySettleSites(s, O, civ.id);
    expect(sites.length).toBeGreaterThan(3);
    expect(sites.length).toBeLessThanOrEqual(BALANCE.settlement.searchSites);
    for (let i = 1; i < sites.length; i++) expect(sites[i - 1]!.score).toBeGreaterThanOrEqual(sites[i]!.score);
  });
});
