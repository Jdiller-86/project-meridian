import { z } from 'zod';
import scenarioData from '../data/scenarios.json' with { type: 'json' };
import intelligence from '../data/espionage.json' with { type: 'json' };
import caravanRules from '../data/caravans.json' with { type: 'json' };
import difficulties from '../data/difficulties.json' with { type: 'json' };
import positionDefense from '../data/positionDefense.json' with { type: 'json' };
import siteDefenses from '../data/siteDefenses.json' with { type: 'json' };
import healingJson from '../data/healing.json' with { type: 'json' };
import victoryStages from '../data/victoryStages.json' with { type: 'json' };
import discoveriesJson from '../data/discoveries.json' with { type: 'json' };
import terrainJson from '../data/terrain.json' with { type: 'json' };
import improvementsJson from '../data/improvements.json' with { type: 'json' };
import unitsJson from '../data/units.json' with { type: 'json' };
import techsJson from '../data/techs.json' with { type: 'json' };
import buildingsJson from '../data/buildings.json' with { type: 'json' };
import resourcesJson from '../data/resources.json' with { type: 'json' };
import civsJson from '../data/civs.json' with { type: 'json' };
import balanceJson from '../data/balance.json' with { type: 'json' };
import {
  BuildingDefSchema,
  CivDefSchema,
  ResourceDefSchema,
  ResourceIdSchema,
  TerrainIdSchema,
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

export const CAMPAIGN_MAP_SIZES = { Quick: 28, Standard: 36, Large: 44 } as const;
const scenarioPoint = z.object({x:z.number().int().min(0).max(23), y:z.number().int().min(0).max(23)});
export const SCENARIOS = z.array(z.object({
  id: z.enum(['granaries', 'soundings', 'standards', 'shrines', 'riders', 'compact', 'cipher', 'exchange', 'railway', 'flight']), name: z.string(), player: z.string(), rival: z.string(),
  seed: z.number().int(), world: z.enum(['Frontier', 'Archipelago', 'Pangaea']), theme: z.string(),
  brief: z.string(), hint: z.string(), ending: z.string(), image: z.string(), techs: z.array(z.string()),
  units: z.array(z.object({type:z.string(), x:z.number().int().nonnegative(), y:z.number().int().nonnegative(), army:z.boolean().optional()})),
  distinctionTurn:z.number().int().positive(), openingUnit:z.number().int().nonnegative().optional(),
  calendar:z.object({firstYear:z.number().int(), yearsPerTurn:z.number().int().positive()}),
  setup: z.object({
    population:z.number().int().positive().optional(), gold:z.number().int().nonnegative().optional(),
    buildings:z.array(z.string()).optional(), wonders:z.array(z.string()).optional(), rivalTechs:z.array(z.string()).optional(),
    caravans:z.number().int().positive().optional(), secondCity:scenarioPoint.optional(), camp:scenarioPoint.optional(),
    government:z.string().optional(), rivalGuard:z.string().optional(),
    survey:z.boolean().optional(), coal:z.boolean().optional(),
  }).optional(),
  goals: z.array(z.object({metric:z.enum(['granary','population','water','ocean','rome','athens','outpost','temples','culture','horseArmy','camp','foreignRoute','friendship','spy','courthouse','fair','reserve','domesticRoute','freight','apolloHome','modules']), label:z.string(), target:z.number().int().positive()})).nonempty(),
})).parse(scenarioData);
export type Scenario = typeof SCENARIOS[number];
export const scenarioById = (id: string) => SCENARIOS.find(s => s.id === id);
export const VICTORY_STAGES = z.record(z.enum(['domination', 'tech', 'economic', 'cultural']), z.array(z.object({
  id: z.string().min(1), label: z.string().min(1), hint: z.string().min(1), target: z.number().int().positive(),
  metric: z.enum(['cities','foreignCapital','cityShare','writing','university','rocketry','apollo','modules',
    'tradeRoute','standingPercent','industrialCity','worldBank','branch','cityCulture','milestones','democracy']),
  /** One-time grant when the stage is first earned. */
  reward: z.object({ gold: z.number().int().positive().optional(), science: z.number().int().positive().optional() }).strict().optional(),
})).min(1)).parse(victoryStages);
export type VictoryPath = keyof typeof VICTORY_STAGES;
export const VICTORY_STAGE_IDS = new Set(Object.values(VICTORY_STAGES).flat().map(stage => stage.id));
const points = z.number().int().positive();
const percent = points.max(100);
export const ESPIONAGE = z.object({
  unlockTech: z.string(), defenseBuilding: z.string(), fee: points, recoveryTurns: points, alertTurns: points,
  successPercent: percent, defendedPercent: percent, grievance: points, grievanceTurns: points,
  /** Turns of the target city's gold income a payroll interception takes (never the saved treasury). */
  payrollTurns: points, payrollCap: points, scienceCap: points, productionCap: points,
  launchDelayTurns: points, maxLaunchDelayTurns: points,
}).strict().parse(intelligence);
export const CARAVANS = z.object({
  railGoldPerTile: points, railTilesPerMove: points.multipleOf(6),
  freightSpeed: z.number().int().min(2),
  range: z.number().int().positive(), populationPerSlot: z.number().int().positive(),
  domesticFoodPerTile: z.number().int().positive(), foreignGoldPerTile: z.number().int().positive(),
  hostGoldPerTile: z.number().int().positive(),
}).strict().parse(caravanRules);

export const DISCOVERIES = z.record(z.enum(['camp', 'village', 'ruins']), z.array(z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('gold'), amount: z.number().int().positive() }),
  z.object({ kind: z.literal('science'), amount: z.number().int().positive() }),
  z.object({ kind: z.literal('insight'), percent: z.number().int().min(1).max(99) }),
])).min(1).refine(pool => pool.some(reward => reward.kind === 'gold')))
  .refine(pools => pools.camp.some(reward => reward.kind === 'science')).parse(discoveriesJson);

export type Difficulty = keyof typeof difficulties;
const handicap = z.object({
  beneficiary: z.enum(['player', 'rival', 'none']),
  startingGold: z.number().int().nonnegative(),
  yieldPercent: z.number().int().nonnegative().max(200),
  /** Flat opening help, allowed only for the player side of the easy levels. */
  cityYield: z.number().int().nonnegative().max(3),
  strengthPercent: z.number().int().nonnegative(),
});
export const DIFFICULTIES = z.record(z.enum(Object.keys(difficulties) as Difficulty[]),
  handicap.refine(level => level.beneficiary === 'player' || level.cityYield === 0, 'Rival handicaps are percentages only')).parse(difficulties);

export const POSITION_DEFENSE = z.object({
  maximumPercent: percent, fortifiedPercent: percent, garrisonArcherPercent: percent,
  /** A capital's palace guard, added on top of the cap like walls. */
  capitalPercent: percent,
}).strict().parse(positionDefense);

export const SITE_DEFENSES = z.record(z.enum(['camp', 'city']), z.object({
  strength: z.number().positive(), hp: z.number().int().positive(),
  /** Militia strength for eras 1-4; falls back to the flat strength. */
  strengthByEra: z.array(z.number().positive()).length(4).optional(),
})).parse(siteDefenses);

const share = z.number().min(0).max(1);
const turns = z.number().int().nonnegative();
/** Cross-system tuning values. Logic files read every balance number from here. */
export const BALANCE = z.object({
  combat: z.object({
    armyMultiplier: z.number().min(1), veteranWins: points, eliteWins: points,
    veteranBonus: share, eliteBonus: share,
  }).strict(),
  economy: z.object({
    bankruptcySalesPerTurn: points, interestBalanceCap: points, starvation: z.boolean(), starvationGraceTurns: turns,
  }).strict(),
  /** Economic Standing accrual per turn and target for chartering the World Bank. */
  standing: z.object({
    target: points,
    foreignRoute: points,
    partnerBonus: points,
    domesticRoute: points,
    luxury: points,
    strategic: points,
    industrialCity: points,
    bank: points,
    market: points,
  }).strict(),
  /** World Bank branch opening costs, modifiers, timers, and victory slack. */
  branch: z.object({
    baseGold: points,
    goldPerTargetCity: points,
    opinionDiscountPercent: percent,
    allyDiscountPercent: percent,
    hostileSurchargePercent: percent,
    embargoSurchargePercent: percent,
    openTurns: points,
    embargoDelayTurns: points,
    maxDelayTurns: points,
    expelCooldownTurns: points,
    slack: z.object({ small: turns, large: turns }).strict(),
  }).strict(),
  /** Each met, surviving rival that knows a discovery cuts its cost by diffusionPercent, for up to diffusionRivals rivals. */
  /** spaceshipFlightTurns: turns a launched ship flies before a technology victory. */
  research: z.object({ diffusionPercent: percent, diffusionRivals: points, spaceshipFlightTurns: turns }).strict(),
  /** Changing government (except to a newer tier) waits reformTurns after the last change. A government in power for
   * traditionTurns adds traditionBonus to its yield in every city. A perk's tallCityBonus applies in cities of tallPopulation or more. */
  governments: z.object({ reformTurns: points, traditionTurns: points, traditionBonus: points, tallPopulation: points }).strict(),
  warWeariness: z.object({ maxPenalty: turns, defenderGraceTurns: turns }).strict(),
  /** How a city site is scored, for computer courts and the player's site pins: food counts foodWeight times, the second ring
   * outerRingPercent as much as the first, and a site with fewer than feedingPlots tiles of 2+ food within two tiles loses
   * shortfallPenalty per missing plot. A river through the centre adds riverBonus; each luxury or strategic resource the court
   * has not yet connected adds newResourceBonus. The search compares up to searchSites candidate sites. */
  settlement: z.object({ foodWeight: points, outerRingPercent: percent, feedingPlots: points, shortfallPenalty: points,
    riverBonus: points, newResourceBonus: points, searchSites: points }).strict(),
  culture: z.object({
    greatPersonStep: points, milestoneTarget: points,
    assemblyTurns: turns, vetoDelayTurns: points, maxVetoDelayTurns: points,
    /** Milestones each cultural achievement grants, plus a bonus for the first civilization to earn it. */
    achievementMilestones: points, firstAchievementBonus: turns,
    achievements: z.array(z.object({
      id: z.string().min(1), name: z.string().min(1),
      kind: z.enum(['wondersInCity', 'festivals', 'buildingCities']),
      building: z.string().min(1).optional(), count: points,
    }).strict().refine(a => (a.kind === 'buildingCities') === !!a.building)),
  }).strict(),
  /** Domination: in a game of `spareFromCourts` or more civilizations, `sparedCapitals` original capitals may stay in other hands. */
  conquest: z.object({ sparedCapitals: turns, spareFromCourts: points }).strict(),
  /** AI victory planning: when a court's style path has stalled, its style stops holding it there. */
  plans: z.object({
    stalledConquestEra: z.number().int().min(1).max(4), stalledConquestCapitalShare: percent,
    /** Turns an even army needs to take one more original capital; scaled by the military ratio. */
    capitalTurns: z.number().positive(),
    /** A committed path is kept until another projects this much faster. */
    switchMarginPercent: percent,
    /** The leader's natural path is treated as this much faster: a tie-breaker, not the decision. */
    styleEdgePercent: percent,
    /** Measured per-turn growth of an AI economy's yields in each era (ancient to modern), for projecting a finish. */
    yieldGrowthPercent: z.array(z.number().min(0).max(10)).length(4),
  }).strict(),
  loyalty: z.object({ pressureRadius: points, pressureFactor: z.number().positive(), capturedCapitalDrain: turns }).strict(),
  embargo: z.object({ durationTurns: points, tradeIncomePenaltyPercent: percent }).strict(),
  coalition: z.object({ rivalOpinionBonus: turns, leaderOpinionPenalty: turns, reparationsTurns: points }).strict(),
  peace: z.object({ minimumWarTurns: turns, pileOnTurns: turns, conquerorHoldoutShare: percent, goldPerPoint: points, capitulateGrace: turns }).strict(),
  warScore: z.object({ unitKill: points, armyKill: points, cityCapture: points, capitalCapture: points }).strict(),
  memory: z.object({
    declaredWarTurns: points, declaredWarPenalty: points, capturedCityPenalty: points, capturedCityCap: points,
    tributeRefusedPenalty: points, tributeTurns: points, tributePaidBonus: points, pactHonoredBonus: points,
    betrayalPenalty: points,
  }).strict(),
  tribute: z.object({
    minimumTurn: points, powerRatio: z.number().min(1), goldPercent: percent, maximumGold: points, cooldownTurns: points,
  }).strict(),
  barbarians: z.object({
    campResearchChance: share, campSettlementChance: share, mongolSettlementChance: share,
    spawnFromTurn: points, spawnInterval: points, lastSpawnEra: z.number().int().min(1).max(4), campsPerCivs: points,
    raiderInterval: points, raidersPerCamp: points, minimumCityDistance: points,
  }).strict().refine(rules => rules.campResearchChance + Math.max(rules.campSettlementChance, rules.mongolSettlementChance) <= 1),
}).strict().parse(balanceJson);

export const HEALING = z.object({
  unitHp: z.number().int().positive(),
  armyHp: z.number().int().positive(),
  field: z.number().min(0).max(1),
  territory: z.number().min(0).max(1),
  city: z.number().min(0).max(1),
  restBonusHp: z.number().int().positive(),
}).parse(healingJson);

export const TERRAIN_LIST: TerrainDef[] = z.array(TerrainDefSchema).parse(terrainJson);
// Cities train the base roster. Field refits inherit the same unit's orders, supplies and artwork.
const fieldRefitSchema = UnitDefSchema.pick({
  id: true, name: true, era: true, cost: true, role: true, attack: true, defense: true, move: true, sightBonus: true, special: true,
}).partial({ attack: true, defense: true, move: true, special: true }).extend({ unlockTech: z.string().min(1) }).strict();
const roster = z.array(UnitDefSchema.extend({ fieldRefit: fieldRefitSchema.optional() })).parse(unitsJson);
export const UNIT_LIST: UnitDef[] = roster.map(({fieldRefit, ...unit}) =>
  fieldRefit ? {...unit, upgradesTo: fieldRefit.id} : unit);
const fieldUnits: UnitDef[] = roster.flatMap(({fieldRefit, ...unit}) =>
  fieldRefit ? [{...unit, ...fieldRefit, refitOf: unit.id}] : []);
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
export const IMPROVEMENTS = z.array(z.object({
  id: z.string().min(1), name: z.string().min(1),
  terrains: z.array(TerrainIdSchema), resources: z.array(ResourceIdSchema),
  extraResourceCopies: z.number().int().nonnegative().default(0),
  yield: z.enum(['food', 'prod', 'trade']), bonus: z.number().int().positive(),
  /** Later technologies that add to the improvement's yield, so developed land keeps pace with the eras. */
  techBonus: z.array(z.object({ tech: z.string().min(1), bonus: z.number().int().positive() }).strict()).default([]),
})).parse(improvementsJson);
export const IMPROVEMENTS_BY_ID = indexById(IMPROVEMENTS);
export const UNITS_BY_ID: Record<string, UnitDef> = indexById([...UNIT_LIST, ...fieldUnits]);
export const TECHS_BY_ID: Record<string, TechDef> = indexById(TECH_LIST);
export const EARTHWORKS_TECH = TECH_LIST.find(tech => tech.earthworks)!;
export const GOVERNMENTS = TECH_LIST.flatMap(t => (t.governments ?? []).map(g => ({ ...g, civic: t.id, era: t.era })));
export const GOVERNMENTS_BY_ID = indexById(GOVERNMENTS);
export const BUILDINGS_BY_ID: Record<string, BuildingDef> = indexById(BUILDING_LIST);
export const RESOURCES_BY_ID: Record<string, ResourceDef> = indexById(RESOURCE_LIST);
export const CIVS_BY_ID: Record<string, CivDef> = indexById(CIV_LIST);

export function buildingBonus(
  buildings: readonly string[],
  effect: Exclude<keyof BuildingDef['effects'], 'tileBonus' | 'defenseAgainst' | 'breachedByGunpowder'>,
): number {
  return buildings.reduce((total, id) => total + (BUILDINGS_BY_ID[id]?.effects[effect] ?? 0), 0);
}
