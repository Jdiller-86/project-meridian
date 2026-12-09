import { z } from 'zod';

export const TerrainIdSchema = z.enum([
  'grassland',
  'plains',
  'forest',
  'hills',
  'desert',
  'tundra',
  'mountain',
  'coast',
  'ocean',
]);
export type TerrainId = z.infer<typeof TerrainIdSchema>;

export const TerrainDefSchema = z.object({
  id: TerrainIdSchema,
  name: z.string().min(1),
  food: z.number().int().min(0),
  prod: z.number().int().min(0),
  trade: z.number().int().min(0),
  moveCost: z.number().int().min(1).nullable(),
  passable: z.boolean(),
  navalTech: z.string().min(1).optional(),
  embarkTech: z.string().min(1).optional(),
  domain: z.enum(['land', 'naval', 'impassable']),
  defenseBonus: z.number().min(0),
  mountedAttackBonus: z.number().nonnegative().optional(),
  notes: z.string(),
});
export type TerrainDef = z.infer<typeof TerrainDefSchema>;

export const UnitDefSchema = z.object({
  upgradesTo: z.string().min(1).optional(),
  id: z.string().min(1),
  name: z.string().min(1),
  era: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  unlockTech: z.string().min(1).nullable(),
  attack: z.number().int().min(0),
  rangedShot: z.object({range: z.number().int().positive(), damage: z.number().int().positive()}).optional(),
  defense: z.number().int().min(0),
  move: z.number().int().min(1),
  sightBonus: z.number().int().positive().optional(),
  cost: z.number().int().min(1),
  requiredResources: z.array(z.string().min(1)),
  domain: z.enum(['land', 'naval', 'air']),
  mounted: z.boolean().optional(),
  crossesMountains: z.boolean().optional(),
  ignoresWalls: z.boolean().optional(),
  againstWallsOnly: z.boolean().optional(),
  cityAttackBonus: z.number().positive().optional(),
  coastalSupport: z.number().positive().optional(),
  attacksPerTurn: z.number().int().positive().optional(),
  refitOf: z.string().min(1).optional(),
  canAutoExplore: z.boolean().optional(),
  canFoundCity: z.boolean().optional(),
  cargoCapacity: z.number().int().min(0).optional(),
  role: z.string().min(1),
  special: z.string().min(1),
});
export type UnitDef = z.infer<typeof UnitDefSchema>;

export const ResearchOfficeSchema = z.enum(['military', 'trade', 'foreign', 'attitude']);
const governmentYield = z.enum(['gold', 'production', 'science', 'culture']);
const perkPercent = z.number().int().min(1).max(100);
/** A government's lasting perk, aimed at one victory path. It applies only while the government is in power. */
export const GovernmentPerkSchema = z.object({
  path: z.enum(['domination', 'tech', 'economic', 'cultural']),
  goldPercent: perkPercent.optional(), sciencePercent: perkPercent.optional(),
  unitDiscountPercent: perkPercent.optional(),
  /** Extra yield of the government's kind in each city at or above BALANCE.governments.tallPopulation. */
  tallCityBonus: z.number().int().positive().optional(),
  buildingDiscountPercent: z.record(z.string(), perkPercent).optional(),
  programRestReduction: z.record(z.string(), z.number().int().positive()).optional(),
}).strict();
export type GovernmentPerk = z.infer<typeof GovernmentPerkSchema>;
export const TechDefSchema = z.object({
  purpose: z.string().min(1),
  insight: z.object({
    action: z.enum(['village', 'mine', 'fishery', 'temple', 'delegation', 'library', 'foreign_delivery']),
    hint: z.string().min(1), percent: z.number().int().min(1).max(100),
  }).optional(),
  earthworks: z.array(z.object({
    from: TerrainIdSchema, to: TerrainIdSchema, gold: z.number().int().positive(),
  })).nonempty().optional(),
  description: z.string().min(1),
  governments: z.array(z.object({
    id: z.string().min(1), name: z.string().min(1),
    yieldType: governmentYield, amount: z.number().int().positive(),
    penaltyType: governmentYield, penalty: z.number().int().positive(), art: z.string().min(1).optional(),
    perk: GovernmentPerkSchema.optional(),
  }).strict().refine(g => g.yieldType !== g.penaltyType)).min(3).max(4).optional(),
  kind: z.enum(['technology', 'civic']).default('technology'),
  id: z.string().min(1),
  name: z.string().min(1),
  era: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  cost: z.number().int().min(1),
  advice: z.partialRecord(ResearchOfficeSchema, z.string().min(1)).optional(),
  prerequisites: z.array(z.string().min(1)),
  unlocks: z.array(z.string().min(1)),
});
export type TechDef = z.infer<typeof TechDefSchema>;

export const BuildingDefSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  era: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  unlockTech: z.string().min(1).nullable(),
  cost: z.number().int().min(1),
  kind: z.enum(['building', 'wonder', 'module', 'project']).default('building'),
  program: z.object({ venue: z.string().min(1), yield: z.enum(['science','gold','culture']), amount: z.number().int().positive(),
    /** Turns the venue rests after each performance. */
    cooldownTurns: z.number().int().nonnegative() }).strict().optional(),
  requiresOwnedTerrain: TerrainIdSchema.optional(),
  /** Requires the civilization to have reached BALANCE.standing.target Economic Standing. */
  requiresStanding: z.boolean().optional(),
  /** A later building that does this one's job: once the later one can be built, this one leaves the build list. */
  replaces: z.string().min(1).optional(),
  maintenance: z.number().int().min(0),
  effects: z
    .object({
      productionMultiplier: z.number().nonnegative().optional(),
      tradeMultiplier: z.number().nonnegative().optional(),
      foodRetention: z.number().min(0).max(1).optional(),
      cityDefenseBonus: z.number().nonnegative().optional(),
      /** Attacker domains the defense bonus applies to. Default: land and naval. */
      defenseAgainst: z.array(z.enum(['land', 'naval', 'air'])).optional(),
      /** Gunpowder-era units (`ignoresWalls`) attack as if this building were not there. */
      breachedByGunpowder: z.boolean().optional(),
      science: z.number().int().nonnegative().optional(),
      scienceMultiplier: z.number().nonnegative().optional(),
      culturePerTurn: z.number().nonnegative().optional(),
      loyaltyPerTurn: z.number().nonnegative().optional(),
      happiness: z.number().nonnegative().optional(),
      tileBonus: z
        .object({
          terrains: z.array(TerrainIdSchema),
          food: z.number().optional(),
          prod: z.number().optional(),
          trade: z.number().optional(),
        })
        .optional(),
    })
    .strict(),
  description: z.string().min(1),
});
export type BuildingDef = z.infer<typeof BuildingDefSchema>;

export const ResourceIdSchema = z.enum([
  'horses',
  'iron',
  'saltpeter',
  'coal',
  'oil',
  'spices',
  'silk',
  'gems',
  'wine',
  'dye',
  'ivory',
  'wheat',
  'cattle',
  'fish',
  'gold_ore',
  'stone',
]);
export type ResourceId = z.infer<typeof ResourceIdSchema>;

export const ResourceDefSchema = z.object({
  id: ResourceIdSchema,
  name: z.string().min(1),
  category: z.enum(['strategic', 'luxury', 'bonus']),
  revealTech: z.string().min(1).nullable(),
  bonusYields: z.object({
    food: z.number().int().min(0).optional(),
    prod: z.number().int().min(0).optional(),
    trade: z.number().int().min(0).optional(),
  }),
  happiness: z.number().int().min(0).optional(),
  validTerrains: z.array(TerrainIdSchema).min(1),
});
export type ResourceDef = z.infer<typeof ResourceDefSchema>;

export const CivDefSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  leader: z.string().min(1),
  personality: z.object({
    style: z.enum(['Aggressive', 'Builder', 'Scholar', 'Maritime', 'Expansionist']),
    base: z.number().int().min(-1).max(2),
    military: z.number().positive(),
    expansion: z.number().positive(),
    infrastructure: z.number().positive(),
  }),
  agenda: z.object({
    like: z.enum(['strength', 'peace', 'science', 'trade']),
    dislike: z.enum(['weakness', 'culture_rival', 'warmonger', 'embargo']),
    likeLabel: z.string().min(1),
    dislikeLabel: z.string().min(1),
  }),
  effects: z.object({
    factoryProduction: z.number().nonnegative().optional(),
    templeCulture: z.number().nonnegative().optional(),
    modernCulture: z.number().nonnegative().optional(),
    libraryDiscount: z.number().nonnegative().optional(),
    libraryCulture: z.number().nonnegative().optional(),
    modernScience: z.number().nonnegative().optional(),
    conquestGoldMultiplier: z.number().nonnegative().optional(),
    tankMove: z.number().nonnegative().optional(),
    navalSupport: z.number().nonnegative().optional(),
    coastGold: z.number().nonnegative().optional(),
    factoryOutput: z.number().nonnegative().optional(),
    unitRushDiscount: z.number().nonnegative().optional(),
    greatPersonThreshold: z.number().positive().optional(),
    startingWonders: z.array(z.string()).optional(),
    convertCamps: z.boolean().optional(),
    archerDefense: z.number().nonnegative().optional(),
    capitalCulture: z.number().nonnegative().optional(),
    coastScience: z.number().nonnegative().optional(),
    horseMove: z.number().nonnegative().optional(),
    interest: z.number().nonnegative().optional(),
    knightAttack: z.number().nonnegative().optional(),
    medievalArmyAttack: z.number().nonnegative().optional(),
    /** Extra attack for Armies once the civ reaches the Modern era (stacks with medievalArmyAttack). */
    modernArmyAttack: z.number().nonnegative().optional(),
    medievalPlainsFood: z.number().nonnegative().optional(),
    medievalPlainsTrade: z.number().nonnegative().optional(),
    navalMove: z.number().nonnegative().optional(),
    navigationDiscount: z.number().nonnegative().optional(),
    pikemanDefense: z.number().nonnegative().optional(),
    riverDesertFood: z.number().nonnegative().optional(),
    settlerProduction: z.number().nonnegative().optional(),
    standingPercent: z.number().nonnegative().optional(),
    startingGreatPeople: z.number().nonnegative().optional(),
  }),
  alwaysOnTrait: z.object({
    name: z.string().min(1),
    description: z.string().min(1),
  }),
  eraBonuses: z.object({
    ancient: z.string().min(1),
    medieval: z.string().min(1),
    industrial: z.string().min(1),
    modern: z.string().min(1),
  }),
  startingTechs: z.array(z.string().min(1)),
  cityNames: z.array(z.string().trim().min(1)).min(16)
    .refine(names => new Set(names.map(name => name.toLowerCase())).size === names.length,
      'Capital and colony names must be distinct'),
});
export type CivDef = z.infer<typeof CivDefSchema>;
