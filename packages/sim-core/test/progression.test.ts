import { describe, expect, it } from 'vitest';
import { BUILDINGS_BY_ID, IMPROVEMENTS_BY_ID, UNIT_LIST, UNITS_BY_ID } from '@meridian/content';
import { established } from './established.js';
import {
  computeEffectiveStrength, defenseMatters, frontlineUnits, getAvailableBuilds, getTileIndex, improvementBonus,
  productionRecommendations, tileYields, upgradeLine,
} from '../src/index.js';

function fixture() {
  const s = established(2026);
  const civ = s.civs[0]!, rival = s.civs[1]!;
  const city = Object.values(s.cities).find(c => c.ownerCivId === civ.id)!;
  const tile = s.map.tiles[getTileIndex(city.pos.x, city.pos.y, s.map.width)]!;
  const unit = (id: string, typeId: string, owner = civ) => {
    s.units[id] = { ...Object.values(s.units).find(u => u.ownerCivId === civ.id)!, id, typeId, ownerCivId: owner.id, pos: { ...city.pos },
      cargoUnitIds: [], transportId: undefined, fortified: false, isArmy: false };
    return s.units[id]!;
  };
  return { s, civ, rival, city, tile, unit };
}

describe('every unit line reaches the Modern era', () => {
  it('ends each combat line in a Modern unit or a Modern refit', () => {
    for (const u of UNIT_LIST.filter(u => u.attack > 0)) {
      const last = upgradeLine(u.id).at(-1) ?? u;
      expect(last.era, u.id + ' ends at ' + last.id).toBe(4);
    }
  });

  it('leaves a court with no strategic resources a defender, a ranged unit, a warship and a transport in every era', () => {
    const { s, civ, city } = fixture();
    for (const t of s.map.tiles) if (Math.max(Math.abs(t.x - city.pos.x), Math.abs(t.y - city.pos.y)) === 1 && t.terrain !== 'ocean') t.terrain = 'coast';
    city.population = 4;
    civ.resources = {};
    const eraTechs = [['bronze_working', 'alphabet', 'masonry'], ['engineering', 'navigation', 'feudalism'],
      ['gunpowder', 'rifling', 'industrialization', 'steam_power'], ['combustion', 'flight', 'mass_production']];
    for (const techs of eraTechs) {
      civ.unlockedTechs.push(...techs);
      const units = getAvailableBuilds(s, city).units;
      const era = eraTechs.indexOf(techs) + 1;
      expect(units.some(u => u.domain === 'land' && u.attack > 0 && !u.rangedShot), 'melee ' + era).toBe(true);
      expect(units.some(u => !!u.rangedShot && !u.cityAttackBonus), 'ranged ' + era).toBe(true);
      expect(units.some(u => u.domain === 'naval' && (u.cargoCapacity ?? 0) > 0), 'transport ' + era).toBe(true);
      if (era > 1) expect(units.some(u => u.domain === 'naval' && u.attack >= 4), 'warship ' + era).toBe(true);
    }
  });

  it('retires a Pikeman from the build list once Riflemen can be trained, even without Saltpeter', () => {
    const { s, civ, city } = fixture();
    civ.unlockedTechs.push('feudalism', 'gunpowder');
    civ.resources = {};
    const ids = () => getAvailableBuilds(s, city).units.map(u => u.id);
    expect(ids()).toContain('pikeman'); // Musketmen wait on Saltpeter, so Pikemen stay.
    civ.unlockedTechs.push('rifling');
    expect(ids()).toContain('rifleman');
    expect(ids()).not.toContain('pikeman');
    expect(ids()).not.toContain('archer');
  });
});

describe('city defenses keep pace with the eras', () => {
  const garrison = (typeId: string, attacker: string, buildings: string[]) => {
    const { s, rival, city, tile, unit } = fixture();
    city.buildings = buildings;
    const defender = unit('def', 'pikeman');
    const raider = unit('atk', attacker, rival);
    const labels = computeEffectiveStrength(s, defender, false, tile, raider).modifiers.map(m => m.label);
    void typeId;
    return labels;
  };

  it('lets gunpowder breach City Walls but not a Bastion, and counts only the strongest defense', () => {
    expect(garrison('', 'knight', ['city_walls'])).toContain('City Walls');
    expect(garrison('', 'musketman', ['city_walls'])).not.toContain('City Walls');
    expect(garrison('', 'musketman', ['bastion'])).toContain('Bastion');
    const both = garrison('', 'knight', ['city_walls', 'bastion']);
    expect(both).toContain('Bastion');
    expect(both).not.toContain('City Walls');
  });

  it('holds Air Defense against Aircraft only', () => {
    expect(garrison('', 'aircraft', ['air_defense', 'bastion'])).toEqual(expect.arrayContaining(['Air Defense']));
    expect(garrison('', 'aircraft', ['bastion'])).not.toContain('Bastion');
    expect(garrison('', 'tank', ['air_defense'])).not.toContain('Air Defense');
  });

  it('gives every ranged garrison the archer’s city cover', () => {
    const { s, rival, tile, unit } = fixture();
    const raider = unit('atk', 'knight', rival);
    for (const id of ['archer', 'crossbowman', 'gatling_gun'])
      expect(computeEffectiveStrength(s, unit('g' + id, id), false, tile, raider).modifiers.map(m => m.label))
        .toContain('Garrison ' + UNITS_BY_ID[id]!.name);
  });

  it('replaces City Walls with the Bastion in the build list', () => {
    const { s, civ, city } = fixture();
    civ.unlockedTechs.push('masonry');
    city.buildings = city.buildings.filter(b => b !== 'city_walls');
    const has = (id: string) => getAvailableBuilds(s, city).buildings.some(b => b.id === id);
    expect(has('city_walls')).toBe(true);
    civ.unlockedTechs.push('metallurgy');
    expect(has('city_walls')).toBe(false);
    expect(has('bastion')).toBe(true);
  });

  it('stops recommending City Walls once no rival fields an attacker they would hold', () => {
    const { s, civ, city } = fixture();
    civ.unlockedTechs.push('masonry');
    city.buildings = city.buildings.filter(b => b !== 'city_walls');
    s.units = Object.fromEntries(Object.entries(s.units).filter(([, u]) => u.ownerCivId === civ.id &&
      u.pos.x === city.pos.x && u.pos.y === city.pos.y).slice(0, 1));
    const walls = BUILDINGS_BY_ID.city_walls!;
    const rivals = s.civs.filter(c => c.id !== civ.id);
    expect(defenseMatters(s, civ.id, walls)).toBe(true);
    // Rifling retires the Knight for Cavalry; every frontline land unit then ignores walls.
    for (const r of rivals) r.unlockedTechs.push('chivalry', 'gunpowder', 'rifling', 'metallurgy', 'industrialization', 'navigation', 'steam_power');
    for (const r of rivals) expect(frontlineUnits(r).filter(u => u.domain === 'land').every(u => u.ignoresWalls), r.id).toBe(true);
    // Warships still meet the walls of a city on the water; this one is moved inland.
    for (const t of s.map.tiles) if (Math.max(Math.abs(t.x - city.pos.x), Math.abs(t.y - city.pos.y)) === 1 &&
      (t.terrain === 'coast' || t.terrain === 'ocean')) t.terrain = 'plains';
    expect(defenseMatters(s, civ.id, walls, city)).toBe(false);
    expect(productionRecommendations(s, city).some(p => p.itemId === 'city_walls')).toBe(false);
  });
});

describe('developed land keeps pace with the eras', () => {
  it('adds each later technology’s bonus to an improvement', () => {
    const farm = IMPROVEMENTS_BY_ID.farm!, mine = IMPROVEMENTS_BY_ID.mine!;
    expect(improvementBonus(farm, { unlockedTechs: [] })).toBe(1);
    expect(improvementBonus(farm, { unlockedTechs: ['industrialization'] })).toBe(2);
    expect(improvementBonus(farm, { unlockedTechs: ['industrialization', 'electricity'] })).toBe(3);
    expect(improvementBonus(mine, { unlockedTechs: ['railroads'] })).toBe(2);
  });

  it('shows the bonus in the tile yield', () => {
    const { civ, s, city } = fixture();
    const plot = s.map.tiles.find(t => t.ownerCityId === city.id && (t.terrain !== 'coast' && t.terrain !== 'ocean'))!;
    Object.assign(plot, { terrain: 'grassland', resource: null, improvement: 'farm' });
    const before = tileYields(plot, civ, city).food;
    civ.unlockedTechs.push('industrialization');
    expect(tileYields(plot, civ, city).food).toBe(before + 1);
  });
});
