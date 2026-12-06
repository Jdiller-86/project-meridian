import { describe, expect, it } from 'vitest';
import {
  BALANCE,
  BUILDING_LIST,
  BUILDINGS_BY_ID,
  CIV_LIST,
  ESPIONAGE,
  GOVERNMENTS,
  GOVERNMENTS_BY_ID,
  RESOURCE_LIST,
  RESOURCES_BY_ID,
  TECH_LIST,
  TECHS_BY_ID,
  TERRAIN_LIST,
  UNIT_LIST,
  UNITS_BY_ID,
} from '../src/index.js';

describe('@meridian/content datasets', () => {
  it('loads expected counts across all four eras', () => {
    expect(TERRAIN_LIST).toHaveLength(9);
    expect(UNIT_LIST).toHaveLength(20);
    expect(TECH_LIST).toHaveLength(37);
    expect(BUILDING_LIST).toHaveLength(28);
    expect(BUILDING_LIST.find(b => b.id === 'caravan')).toMatchObject({kind:'project', unlockTech:'currency'});
    expect(RESOURCE_LIST).toHaveLength(16);
    expect(CIV_LIST).toHaveLength(6);
  });

  it('provides reachable technologies in every era with the prescribed late-game cost ranges', () => {
    const reached = new Set<string>();
    for (let era = 1; era <= 4; era++) {
      const techs = TECH_LIST.filter((t) => t.era === era);
      expect(techs).toHaveLength(era === 1 ? 10 : 9);
      for (const tech of techs) {
        expect(tech.prerequisites.every((id) => reached.has(id))).toBe(true);
        expect(reached.has(tech.id)).toBe(false);
        reached.add(tech.id);
      }
      if (era >= 3)
        expect([
          Math.min(...techs.map((t) => t.cost)),
          Math.max(...techs.map((t) => t.cost)),
        ]).toEqual(era === 3 ? [250, 490] : [395, 2500]);
    }
  });

  it('maintains referential integrity across units, techs, buildings, and resources', () => {
    for (const list of [BUILDING_LIST, CIV_LIST, RESOURCE_LIST, TECH_LIST, TERRAIN_LIST, UNIT_LIST]) {
      expect(new Set(list.map(item => item.id)).size).toBe(list.length);
    }
    const terrainIds = new Set(TERRAIN_LIST.map(terrain => terrain.id));
    for (const resource of RESOURCE_LIST) {
      if (resource.revealTech) expect(TECHS_BY_ID[resource.revealTech]).toBeDefined();
      for (const terrain of resource.validTerrains) expect(terrainIds.has(terrain)).toBe(true);
    }
    for (const civ of CIV_LIST) {
      for (const tech of civ.startingTechs) expect(TECHS_BY_ID[tech]).toBeDefined();
    }
    for (const unit of Object.values(UNITS_BY_ID)) {
      if (unit.upgradesTo) {
        const target = UNITS_BY_ID[unit.upgradesTo];
        expect(target?.domain).toBe(unit.domain);
        expect(target?.cost).toBeGreaterThan(unit.cost);
        expect(target!.era).toBeGreaterThanOrEqual(unit.era);
      }
      if (unit.unlockTech !== null) {
        expect(TECHS_BY_ID[unit.unlockTech]).toBeDefined();
      }
      for (const res of unit.requiredResources) {
        expect(RESOURCES_BY_ID[res]).toBeDefined();
      }
    }

    for (const building of BUILDING_LIST) {
      if (building.program) {
        expect(building.kind).toBe('project');
        expect(BUILDING_LIST.find(b => b.id === building.program!.venue)).toMatchObject({kind:'building', unlockTech:building.unlockTech});
      }
      if (building.unlockTech !== null) {
        expect(TECHS_BY_ID[building.unlockTech]).toBeDefined();
      }
    }

    const mechanicUnlocks = new Set(['ocean_voyages', 'engineering', 'coastal_embarkation', 'earthworks', 'rail_network']);
    for (const tech of TECH_LIST) {
      for (const prereq of tech.prerequisites) {
        expect(TECHS_BY_ID[prereq]).toBeDefined();
      }
      for (const unlock of tech.unlocks) {
        expect(
          UNITS_BY_ID[unlock] ??
            BUILDINGS_BY_ID[unlock] ??
            GOVERNMENTS_BY_ID[unlock] ??
            RESOURCES_BY_ID[unlock] ??
            (mechanicUnlocks.has(unlock) ? unlock : undefined),
        ).toBeDefined();
      }
    }

    expect(TECHS_BY_ID[ESPIONAGE.unlockTech]).toBeDefined();
    expect(BUILDINGS_BY_ID[ESPIONAGE.defenseBuilding]).toBeDefined();
    for (const terrain of TERRAIN_LIST) {
      if (terrain.navalTech) expect(TECHS_BY_ID[terrain.navalTech]).toBeDefined();
      if (terrain.embarkTech) expect(TECHS_BY_ID[terrain.embarkTech]).toBeDefined();
    }
    for (const civ of CIV_LIST) {
      for (const wonder of civ.effects.startingWonders ?? []) {
        expect(wonder.trim().length).toBeGreaterThan(0);
      }
    }
  });

  it('points government perks and cultural achievements at real buildings and programs', () => {
    const perks = GOVERNMENTS.flatMap(g => g.perk ? [g.perk] : []);
    const ids = perks.flatMap(p => [...Object.keys(p.buildingDiscountPercent ?? {}), ...Object.keys(p.programRestReduction ?? {})]);
    for (const id of [...ids, ...BALANCE.culture.achievements.flatMap(a => a.building ? [a.building] : [])])
      expect(BUILDINGS_BY_ID[id], id).toBeDefined();
    for (const perk of perks)
      for (const id of Object.keys(perk.programRestReduction ?? {})) expect(BUILDINGS_BY_ID[id]!.program, id).toBeDefined();
    // From the Medieval era on, every tier offers one government suited to each victory path.
    for (const tier of TECH_LIST.filter(t => t.governments && t.era >= 2))
      expect(tier.governments!.map(g => g.perk?.path).sort(), tier.id).toEqual(['cultural', 'domination', 'economic', 'tech']);
  });
});
