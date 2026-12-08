export type CivId = string;
export type UnitId = string;
export type CityId = string;
export type TechId = string;

export interface GridCoord {
  x: number; // wraps modulo map.width (cylindrical East-West)
  y: number; // clamped [0, map.height - 1]
}

export type TerrainType =
  | 'grassland'
  | 'plains'
  | 'forest'
  | 'hills'
  | 'desert'
  | 'tundra'
  | 'mountain'
  | 'coast'
  | 'ocean';

export type ResourceId =
  | 'horses'
  | 'iron'
  | 'saltpeter'
  | 'coal'
  | 'oil'
  | 'spices'
  | 'silk'
  | 'gems'
  | 'wine'
  | 'dye'
  | 'ivory'
  | 'wheat'
  | 'cattle'
  | 'fish'
  | 'gold_ore'
  | 'stone';

export interface Tile {
  x: number;
  y: number;
  terrain: TerrainType;
  improvement?: string;
  hasRiver: boolean;
  riverEdges: number; // 4-bit mask (N=1, E=2, S=4, W=8)
  resource: ResourceId | null;
  ownerCivId: CivId | null;
  ownerCityId: CityId | null;
  hasRoad: boolean;
  roadLinks?: number; // E, SE, S, SW, W, NW, N, NE
  connectedResource?: boolean;
  hasRailroad: boolean;
  hasRuins: boolean;
  hasVillage?: boolean;
  hasBarbarianCamp?: boolean;
  /** Wilderness camps incorporate their birth turn in their fixed reward roll. */
  campSpawnTurn?: number;
  siteDefenseHp?: number; // Full strength until first damaged, including older saves.
}

export interface Unit {
  id: UnitId;
  typeId: string;
  ownerCivId: CivId;
  pos: GridCoord;
  hp: number;
  maxHp: number;
  movesLeft: number;
  skippedMoves?: number;
  isArmy: boolean;
  veteranTier: 0 | 1 | 2;
  winsCount: number;
  fortified: boolean;
  resting?: boolean;
  autoExplore?: true;
  march?: { path: GridCoord[]; group?: string };
  transportId?: UnitId;
  attacksUsed?: number;
  cargoUnitIds: UnitId[];
}

export interface ProductionOrder {
  kind: 'unit' | 'building' | 'wonder' | 'project';
  id: string;
}

export interface City {
  /** Newly founded cities record who has seen them, even if the land was surveyed earlier. */
  seenBy?: CivId[];
  spyAlertUntil?: number;
  caravans?: number;
  tradeRoutes?: CaravanRoute[];
  id: CityId;
  name: string;
  ownerCivId: CivId;
  isCapital: boolean;
  pos: GridCoord;
  population: number;
  foodProgress: number;
  pendingImprovements?: number;
  productionQueue: ProductionOrder[];
  lastCompletedProduction?: ProductionOrder & { turn: number };
  productionProgress: number;
  buildings: string[];
  cultureTotal: number;
  borderLevel: number;
  loyalty: number;
  loyaltyLoss?: number;
  wonders?: string[];
  focus: 'balanced' | 'food' | 'production' | 'trade';
  lockedTiles: GridCoord[];
  /** Turn each city program (festival, fair, symposium) can run again. */
  programReadyTurn?: Record<string, number>;
  /** Consecutive turns with an empty food store and a deficit. */
  starvingTurns?: number;
}

export interface CaravanRoute {
  buildingRail?: boolean;
  destinationId: CityId;
  partnerId: CivId;
  originOwner: CivId;
  path: number[]; // Tile indices from home to destination, inclusive.
  step: number; // Progress around the round trip.
}

export interface AiOperation {
  kind: 'assault' | 'naval_invasion';
  targetCivId: CivId;
  targetCityId: CityId;
  stagingPos: GridCoord;
  phase: 'staging' | 'attacking';
  startedTurn: number;
}

export interface Civilization {
  /** A non-Mongol court keeps its one camp settlement even if the city is later lost. */
  campSettlementUsed?: boolean;
  spyReadyTurn?: number;
  pendingEraTech?: TechId;
  victoryStages?: string[];
  /** Rivals already told that this civ is near victory (see RIVALS_ALARMED). */
  alarmedRivals?: CivId[];
  governmentId?: string;
  /** Turn the government in power was adopted: it sets the reform wait and the tradition bonus. */
  governmentSince?: number;
  lastGovernmentOffer?: TechId;
  /** Cumulative Economic Standing earned from trade, resources, industry, and commerce (never lost on spending). */
  economicStanding?: number;
  /** Cached Economic Standing earned per turn for UI and AI. */
  standingRate?: number;
  /** Arts festivals this civilization has completed. */
  festivalsHosted?: number;
  /** Cultural achievements earned (BALANCE.culture.achievements ids). */
  achievements?: string[];
  /** Last turn this AI court demanded tribute (any target). */
  lastTributeDemand?: number;
  id: CivId;
  templateId: string;
  isHuman: boolean;
  /** Benchmark A/B only: this court plays with the previous AI's victory-path choice. */
  aiPolicy?: 'legacy';
  /** Persisted AI commitment; re-evaluated each turn with hysteresis. */
  aiVictoryPath?: import('@meridian/content').VictoryPath;
  /** Persisted multi-unit offensive operation (staging -> attacking). */
  aiOperation?: AiOperation;
  era: 1 | 2 | 3 | 4;
  gold: number;
  activeTechId: TechId | null;
  techProgress: number;
  researchBoosts?: Record<string, number>;
  unlockedTechs: TechId[];
  culturalMilestones: number;
  greatPeople?: number;
  resources?: Partial<Record<ResourceId, number>>;
  greatPersonCulture?: number;
  arrivalTurn?: number;
  /** Cumulative sabotage turns delayed on the current spaceship flight (capped by ESPIONAGE.maxLaunchDelayTurns). */
  launchDelayTotal?: number;
  /** Turn when the UN Cultural Assembly ratifies victory (after hitting milestoneTarget with UN). */
  unAssemblyTurn?: number;
  /** Cumulative veto turns delayed on the UN Assembly (capped by BALANCE.culture.maxVetoDelayTurns). */
  unVetoDelayTotal?: number;
  spaceshipModules: string[];
  exploredBitset: number[];
  visibleBitset: number[];
}

export interface TradeDeal {
  seller: CivId;
  buyer: CivId;
  resource: ResourceId;
  gold: number;
  expires: number;
}
export type WarAim = {kind: 'resource'; resource: ResourceId} | {kind: 'city'; cityId: CityId};
export interface Relation {
  status: 'war' | 'peace' | 'alliance';
  met: boolean;
  contested: number;
  pastWarTurn?: number;
  /** Who declared the current or most recent war. */
  aggressor?: CivId;
  warAim?: WarAim;
  /** Points each side has earned in the current war (kills, captures). */
  warScore?: Record<CivId, number>;
  /** Timed grievances and favours one court holds against the other, keyed by the court that remembers. */
  memories?: Record<CivId, DiplomaticMemory[]>;
  caughtSpiesUntil?: Record<CivId, number>;
  giftTurns?: Record<CivId, number>;
  warReactions?: {aggressor: CivId; victim: CivId; change: number; until: number}[];
  delegations?: CivId[];
  friendshipUntil?: number;
  denouncedUntil?: number;
  truceUntil?: number;
  treaty?: boolean;
  deals: TradeDeal[];
  /** Active unilateral trade embargoes: keyed by the embargoing civId -> expiry turn. */
  embargoes?: Record<CivId, number>;
  /** Cooldown per civId before it can veto this rival's UN assembly again. */
  vetoedUntil?: Record<CivId, number>;
  /** Ongoing gold-per-turn war reparations agreed in a peace settlement. */
  reparations?: { payer: CivId; payee: CivId; goldPerTurn: number; until: number };
  offerCooldownUntil?: Record<CivId, number>;
  /** World Bank branches hosted by the other court in this pair, keyed by branch owner civId. */
  branches?: Record<CivId, BranchState>;
  /** Cooldown per owner civId before it may reopen a branch in the other court's capital after expulsion. */
  branchExpelledUntil?: Record<CivId, number>;
}
export interface BranchState {
  status: 'opening' | 'open';
  readyTurn?: number;
  delayTotal?: number;
}
export interface DiplomaticMemory {
  kind: 'refused_tribute' | 'paid_tribute' | 'extorted' | 'honored_pact' | 'betrayed' | 'embargoed' | 'vetoed_un' | 'refused_ally' | 'expelled_branch';
  change: number;
  until: number;
}
export type DiplomaticOfferKind = 'peace' | 'friendship' | 'alliance' | 'trade' | 'tribute' | 'join_war' | 'join_embargo';
export type DiplomaticMotive = 'lost-cities' | 'victory-threat' | 'military-balance' | 'nearby-frontier' |
  'hostile-relations' | 'other-war' | 'territorial-prize' | 'tribute-leverage' | 'united-nations' | 'intercept-launch' | 'coalition';
export interface DiplomaticOffer {
  settleAim?: true;
  aim?: WarAim;
  motive?: DiplomaticMotive;
  /** Target civ for ally requests (join_war / join_embargo). */
  aboutCivId?: CivId;
  id: string;
  fromCivId: CivId;
  toCivId: CivId;
  kind: DiplomaticOfferKind;
  terms?: {
    offer: { gold: number; resources: ResourceId[]; charts?: boolean };
    request: { gold: number; resources: ResourceId[]; charts?: boolean };
  };
  expiresTurn: number;
}
export type { Difficulty, VictoryPath } from '@meridian/content';
export const WORLD_TYPES = ['Continents', 'Pangaea', 'Archipelago', 'Frontier'] as const;
export type WorldType = typeof WORLD_TYPES[number];
export const DEFAULT_STARTING_FORCES = 'Escorted';
export const STARTING_FORCES = [DEFAULT_STARTING_FORCES, 'Settler', 'Established'] as const;
export type StartingForces = typeof STARTING_FORCES[number];
export interface CampaignOptions {
  worldType: WorldType;
  startingForces: StartingForces;
}

export interface CampaignSample {
  turn: number;
  nations: Record<CivId, { cities: number; population: number; gold: number; discoveries: number }>;
}

export interface GameState {
  scenarioDispatch?: true;
  scenarioFair?: true;
  scenarioId?: import('@meridian/content').Scenario['id'];
  campaignRecord?: CampaignSample[];
  sharedSeats?: number;
  difficulty?: import('@meridian/content').Difficulty;
  campaignOptions?: CampaignOptions;
  version: number;
  seed: number;
  rngState: number;
  nextEntitySeq: number;
  turn: number;
  activeCivIndex: number;
  map: { width: number; height: number; tiles: Tile[] };
  civs: Civilization[];
  cities: Record<CityId, City>;
  units: Record<UnitId, Unit>;
  diplomacy: Record<string, Relation>;
  pendingOffers?: DiplomaticOffer[];
  conquestOnly?: true;
  victoryTurn?: number;
  winner: { civId: CivId; victoryType: 'domination' | 'tech' | 'economic' | 'cultural' | 'scenario' } | null;
}
