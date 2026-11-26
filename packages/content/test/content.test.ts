import { describe, expect, it } from 'vitest';
import {
  BUILDING_LIST,
  CIV_LIST,
  RESOURCE_LIST,
  RESOURCES_BY_ID,
  TECH_LIST,
  TECHS_BY_ID,
  TERRAIN_LIST,
  UNIT_LIST,
} from '../src/index.js';

describe('@meridian/content datasets', () => {
  it('loads expected counts for Ancient and Medieval datasets', () => {
    expect(TERRAIN_LIST).toHaveLength(9);
    expect(UNIT_LIST).toHaveLength(10);
    expect(TECH_LIST).toHaveLength(18);
    expect(BUILDING_LIST).toHaveLength(6);
    expect(RESOURCE_LIST).toHaveLength(16);
    expect(CIV_LIST).toHaveLength(6);
  });

  it('maintains referential integrity across units, techs, buildings, and resources', () => {
    for (const unit of UNIT_LIST) {
      if (unit.unlockTech !== null) {
        expect(TECHS_BY_ID[unit.unlockTech]).toBeDefined();
      }
      for (const res of unit.requiredResources) {
        expect(RESOURCES_BY_ID[res]).toBeDefined();
      }
    }

    for (const building of BUILDING_LIST) {
      if (building.unlockTech !== null) {
        expect(TECHS_BY_ID[building.unlockTech]).toBeDefined();
      }
    }

    for (const tech of TECH_LIST) {
      for (const prereq of tech.prerequisites) {
        expect(TECHS_BY_ID[prereq]).toBeDefined();
      }
    }
  });
});
