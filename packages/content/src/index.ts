import { z } from 'zod';
import healingJson from '../data/healing.json' with { type: 'json' };
import terrainJson from '../data/terrain.json' with { type: 'json' };
import unitsJson from '../data/units.json' with { type: 'json' };
import techsJson from '../data/techs.json' with { type: 'json' };
import buildingsJson from '../data/buildings.json' with { type: 'json' };
import resourcesJson from '../data/resources.json' with { type: 'json' };
import civsJson from '../data/civs.json' with { type: 'json' };
import {
  BuildingDefSchema,
  CivDefSchema,
  ResourceDefSchema,
  TechDefSchema,
  TerrainDefSchema,
  UnitDefSchema,
  type BuildingDef,
  type CivDef,
  type ResourceDef,
  type TechDef,
  type TerrainDef,
  type UnitDef,
} from './schemas.js';

export * from './schemas.js';

export const HEALING = z.object({
  field: z.number().min(0).max(1),
  territory: z.number().min(0).max(1),
  city: z.number().min(0).max(1),
  restBonusHp: z.number().int().positive(),
}).parse(healingJson);

export const TERRAIN_LIST: TerrainDef[] = z.array(TerrainDefSchema).parse(terrainJson);
export const UNIT_LIST: UnitDef[] = z.array(UnitDefSchema).parse(unitsJson);
export const TECH_LIST: TechDef[] = z.array(TechDefSchema).parse(techsJson);
export const BUILDING_LIST: BuildingDef[] = z.array(BuildingDefSchema).parse(buildingsJson);
export const RESOURCE_LIST: ResourceDef[] = z.array(ResourceDefSchema).parse(resourcesJson);
export const CIV_LIST: CivDef[] = z.array(CivDefSchema).parse(civsJson);

function indexById<T extends { id: string }>(items: readonly T[]): Record<string, T> {
  const map: Record<string, T> = Object.create(null);
  for (const item of items) {
    map[item.id] = item;
  }
  return map;
}

export const TERRAIN_BY_ID: Record<string, TerrainDef> = indexById(TERRAIN_LIST);
export const UNITS_BY_ID: Record<string, UnitDef> = indexById(UNIT_LIST);
export const TECHS_BY_ID: Record<string, TechDef> = indexById(TECH_LIST);
export const BUILDINGS_BY_ID: Record<string, BuildingDef> = indexById(BUILDING_LIST);
export const RESOURCES_BY_ID: Record<string, ResourceDef> = indexById(RESOURCE_LIST);
export const CIVS_BY_ID: Record<string, CivDef> = indexById(CIV_LIST);

export function buildingBonus(
  buildings: readonly string[],
  effect: Exclude<keyof BuildingDef['effects'], 'tileBonus'>,
): number {
  return buildings.reduce((total, id) => total + (BUILDINGS_BY_ID[id]?.effects[effect] ?? 0), 0);
}
