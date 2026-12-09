import type { VictoryPath } from '@meridian/content';
import type {
  AiOperation,
  City,
  CityId,
  CivId,
  DiplomaticOffer,
  DiplomaticOfferKind,
  DiplomaticMotive,
  GameState,
  GridCoord,
  ResourceId,
  TechId,
  TerrainType,
  UnitId,
  WarAim,
} from '../state/types.js';

export interface DealSide {
  gold: number;
  charts?: boolean;
  liftEmbargo?: boolean;
  resources: ResourceId[];
}
export interface DealTerms {
  offer: DealSide;
  request: DealSide;
}

export const SPY_MISSIONS = ['payroll', 'research', 'sabotage'] as const;
export type SpyMission = typeof SPY_MISSIONS[number];

export type PlayerCommand =
  | { type: 'SPY_MISSION'; civId: CivId; rivalId: CivId; cityId: CityId; mission: SpyMission }
  | { type: 'CONTINUE_CONQUEST'; civId: CivId }
  | { type: 'TERRAFORM_TILE'; cityId: CityId; tile: GridCoord; from: TerrainType }
  | { type: 'EMBARK'; unitId: UnitId; shipId: UnitId }
  | { type: 'SEND_CARAVAN' | 'RECALL_CARAVAN' | 'COMMISSION_RAILWAY'; cityId: CityId; destinationId: CityId }
  | { type: 'DISEMBARK'; unitId: UnitId; target: GridCoord }
  | { type: 'LAUNCH_SPACESHIP'; civId: CivId }
  | { type: 'RALLY_UNITS'; unitIds: UnitId[]; target: GridCoord }
  | { type: 'MOVE_UNIT'; unitId: UnitId; path: GridCoord[]; moveStack?: boolean; queue?: boolean }
  | { type: 'SET_AUTO_EXPLORE'; unitId: UnitId; enabled: boolean }
  | { type: 'UPGRADE_UNIT'; unitId: UnitId; targetTypeId: string }
  | { type: 'CANCEL_MOVE'; unitId: UnitId }
  | { type: 'ATTACK_TILE'; attackerId: UnitId; target: GridCoord; surpriseWarOn?: CivId }
  | { type: 'FORM_ARMY'; tile: GridCoord; unitTypeId: string }
  | { type: 'REST_UNIT' | 'WAKE_UNIT' | 'SKIP_UNIT_TURN'; unitId: UnitId }
  | { type: 'FORTIFY_UNIT'; unitId: UnitId }
  | { type: 'FOUND_CITY'; settlerId: UnitId; name?: string }
  | { type: 'SET_PRODUCTION'; cityId: CityId; kind: City['productionQueue'][number]['kind']; id: string }
  | { type: 'QUEUE_PRODUCTION'; cityId: CityId; kind: City['productionQueue'][number]['kind']; id: string }
  | { type: 'EDIT_QUEUE'; cityId: CityId; index: number; action: 'earlier' | 'later' | 'remove' }
  | { type: 'TOGGLE_WORK_TILE'; cityId: CityId; tile: GridCoord }
  | { type: 'IMPROVE_TILE'; cityId: CityId; tile: GridCoord }
  | { type: 'BUY_UNIT'; cityId: CityId; unitTypeId: string }
  | { type: 'RUSH_BUY'; cityId: CityId }
  | { type: 'SET_CITY_FOCUS'; cityId: CityId; focus: City['focus'] }
  | { type: 'SELECT_TECH'; civId: CivId; techId: TechId }
  | { type: 'DEFER_GOVERNMENT'; civId: CivId; techId: TechId }
  | { type: 'ACKNOWLEDGE_ERA'; civId: CivId; techId: TechId }
  | { type: 'ADOPT_GOVERNMENT'; civId: CivId; governmentId: string }
  | { type: 'DECLARE_WAR'; civId: CivId; targetCivId: CivId; motive?: DiplomaticMotive; aim?: WarAim }
  | { type: 'OFFER_ALLIANCE' | 'SEND_DELEGATION' | 'DECLARE_FRIENDSHIP' | 'DENOUNCE' | 'CANCEL_ALLIANCE'; civId: CivId; targetCivId: CivId; motive?: DiplomaticMotive }
  | { type: 'EMBARGO' | 'VETO_UN' | 'OPEN_BRANCH' | 'CLOSE_BRANCH'; civId: CivId; targetCivId: CivId }
  /** Gold, when given, is paid to the other court as the price of peace (lump sum or goldPerTurn reparations). */
  | { type: 'OFFER_PEACE'; civId: CivId; targetCivId: CivId; gold?: number; goldPerTurn?: number; settleAim?: true }
  | { type: 'DEMAND_TRIBUTE'; civId: CivId; targetCivId: CivId; gold: number }
  | ({ type: 'TRADE_DEAL'; civId: CivId; targetCivId: CivId } & DealTerms)
  | {
      type: 'TRADE_DEAL';
      civId: CivId;
      targetCivId: CivId;
      resource: ResourceId;
      gold: number;
      buy: boolean;
    }
  | { type: 'PROPOSE_DIPLOMACY'; civId: CivId; recipientCivId: CivId; kind: DiplomaticOfferKind; terms?: DealTerms; motive?: DiplomaticMotive; settleAim?: true; aboutCivId?: CivId }
  | { type: 'RESPOND_DIPLOMACY_OFFER'; civId: CivId; offerId: string; accept: boolean }
  | { type: 'END_TURN'; civId: CivId };

// AI bookkeeping is not a player order: keep it out of the shared-table order sheet.
export type AiCommand =
  | { type: 'SET_AI_VICTORY_PATH'; civId: CivId; path: VictoryPath }
  | { type: 'SET_AI_OPERATION'; civId: CivId; operation: AiOperation | null };
export type GameCommand = PlayerCommand | AiCommand | { type: 'AI_CHOICE'; choices: PlayerCommand[] };

export interface CombatTerrain {
  id: TerrainType;
  attackBonus: number;
  defenseBonus: number;
  otherDefense?: { label: string; value: number }[];
}

export type SimEvent =
  | { type: 'RALLY_ORDERED'; target: GridCoord; moving: UnitId[]; arrived: UnitId[]; blocked: UnitId[] }
  | { type: 'SPY_RESOLVED'; civId: CivId; rivalId: CivId; cityId: CityId; mission: SpyMission; success: boolean; amount: number; launchDelayed?: number }
  | { type: 'CONQUEST_CONTINUED'; civId: CivId }
  | { type: 'FREIGHT_MOVED'; cityId: CityId; destinationId: CityId; tiles: number[] }
  | { type: 'RAILWAY_WORK'; cityId: CityId; destinationId: CityId; status: 'commissioned' | 'building' | 'complete' }
  | { type: 'CARAVAN_ROUTE'; cityId: CityId; destinationId: CityId; status: 'departed' | 'recalled' | 'interrupted' | 'returned'; freight?: boolean; food?: number; gold?: number; hostGold?: number }
  | { type: 'SITE_DEFENSE_RECOVERED'; target: GridCoord; hp: number }
  | { type: 'RANGED_ATTACK_RESOLVED'; attackerId: UnitId; defenderId: UnitId | null; siteOwnerId?: CivId; target: GridCoord;
      damage: number; defenderHpAfter: number; terrain: CombatTerrain | null }
  | { type: 'CIV_ELIMINATED'; civId: CivId }
  | { type: 'UNIT_MOVED'; unitId: UnitId; from: GridCoord; to: GridCoord; path: GridCoord[] }
  | { type: 'AUTO_EXPLORE_CHANGED'; unitId: UnitId; status: 'started' | 'cancelled' | 'danger' | 'complete' }
  | { type: 'MOVE_ORDER_CHANGED'; unitId: UnitId; status: 'queued' | 'cancelled' | 'blocked' | 'arrived' }
  | {
      type: 'COMBAT_RESOLVED';
      attackerId: UnitId;
      defenderId: UnitId | null;
      siteOwnerId?: CivId;
      target: GridCoord;
      attackerHpAfter: number;
      defenderHpAfter: number;
      attackerWon: boolean;
      terrain: CombatTerrain | null;
      withdrew?: boolean;
      capturedCityId?: CityId;
      goldLooted?: number;
    }
  | { type: 'ARMY_FORMED'; armyId: UnitId; consumedUnitIds: UnitId[]; tile: GridCoord }
  | { type: 'UNIT_SKIPPED'; unitId: UnitId }
  | { type: 'UNIT_REST_CHANGED'; unitId: UnitId; resting: boolean }
  | { type: 'UNIT_UPGRADED'; unitId: UnitId; fromTypeId: string; toTypeId: string; costGold: number }
  | { type: 'UNIT_FORTIFIED'; unitId: UnitId }
  | { type: 'CITY_FOUNDED'; cityId: CityId; pos: GridCoord; name: string }
  | { type: 'CITY_GREW'; cityId: CityId; population: number }
  | { type: 'TILE_IMPROVED'; cityId: CityId; tile: GridCoord; improvement: string }
  | { type: 'TILE_TERRAFORMED'; cityId: CityId; tile: GridCoord; from: TerrainType; to: TerrainType; gold: number }
  | { type: 'QUEUE_CHANGED'; cityId: CityId }
  | { type: 'WORK_TILE_CHANGED'; cityId: CityId; tile: GridCoord }
  | { type: 'PRODUCTION_SET'; cityId: CityId; itemId: string }
  | {
      type: 'PRODUCTION_COMPLETED';
      cityId: CityId;
      kind: City['productionQueue'][number]['kind'];
      id: string;
      spawnedUnitId?: UnitId;
    }
  | { type: 'UNIT_PURCHASED'; cityId: CityId; unitId: UnitId; costGold: number }
  | { type: 'PRODUCTION_RUSHED'; cityId: CityId; costGold: number }
  | { type: 'CITY_FOCUS_SET'; cityId: CityId; focus: City['focus'] }
  | { type: 'TECH_SELECTED'; civId: CivId; techId: TechId }
  | { type: 'AI_VICTORY_PATH_SET'; civId: CivId; path: VictoryPath }
  | { type: 'AI_OPERATION_SET'; civId: CivId; operation: AiOperation | null }
  | { type: 'GOVERNMENT_DEFERRED'; civId: CivId; techId: TechId }
  | { type: 'GOVERNMENT_ADOPTED'; civId: CivId; governmentId: string }
  | { type: 'GOVERNMENT_TRADITION'; civId: CivId; governmentId: string }
  | { type: 'CULTURAL_ACHIEVEMENT'; civId: CivId; achievementId: string; first: boolean; milestones: number }
  | { type: 'TECH_UNLOCKED'; civId: CivId; techId: TechId }
  | { type: 'SITE_DISCOVERED'; civId: CivId; pos: GridCoord; site: 'camp' | 'village' | 'ruins'; goldBounty?: number;
      reward: { kind: 'gold' | 'science'; amount: number } | { kind: 'insight'; techId: TechId; amount: number } |
        { kind: 'settlement'; cityId: CityId; name: string } }
  | { type: 'FOG_UPDATED'; civId: CivId }
  | { type: 'BORDERS_CHANGED' }
  | { type: 'LOYALTY_CHANGED'; cityId: CityId; loyalty: number; loss: number }
  | { type: 'CITY_FLIPPED'; cityId: CityId; from: CivId; to: CivId }
  | { type: 'DIPLOMACY_CHANGED'; action: Extract<PlayerCommand, { targetCivId: CivId }>['type']; civId: CivId; targetCivId: CivId; terms?: DealTerms; motive?: DiplomaticMotive; aim?: WarAim; settleAim?: true }
  | { type: 'DIPLOMACY_OFFER_RECEIVED'; offer: DiplomaticOffer }
  | { type: 'DIPLOMACY_OFFER_RESOLVED'; offerId: string; fromCivId: CivId; toCivId: CivId; kind: DiplomaticOfferKind; accepted: boolean }
  | { type: 'VICTORY'; civId: CivId; victoryType: NonNullable<GameState['winner']>['victoryType'] }
  | { type: 'RESEARCH_INSIGHT'; civId: CivId; techId: string; amount: number }
  | { type: 'VICTORY_STAGES_EARNED'; civId: CivId; stageIds: string[]; reward?: { gold: number; science: number } }
  /** Rival courts newly treat civId as about to win; their bar for war drops. */
  | { type: 'RIVALS_ALARMED'; civId: CivId; rivalIds: CivId[]; triggers: string[] }
  | { type: 'GLOBAL_ALERT'; civId: CivId; project: 'spaceship' | 'world_bank' | 'united_nations' | 'world_bank_branch'; turn: number; targetCivId?: CivId }
  | { type: 'EMBARGO_DECLARED'; civId: CivId; targetCivId: CivId; untilTurn: number }
  | { type: 'WORLD_BANK_CHARTERED'; civId: CivId; cityId: CityId }
  | { type: 'BRANCH_OPENING'; civId: CivId; targetCivId: CivId; costGold: number; readyTurn: number }
  | { type: 'BRANCH_OPENED'; civId: CivId; targetCivId: CivId }
  | { type: 'BRANCH_CLOSED'; civId: CivId; targetCivId: CivId; reason: 'war' | 'expelled' }
  | { type: 'BRANCH_DELAYED'; civId: CivId; targetCivId: CivId; newTurn: number }
  | { type: 'UN_VETOED'; civId: CivId; targetCivId: CivId; newTurn: number }
  | { type: 'ERA_ADVANCED'; civId: CivId; era: number }
  | { type: 'ERA_ACKNOWLEDGED'; civId: CivId; techId: TechId }
  | { type: 'GREAT_PERSON'; civId: CivId; count?: number }
  | { type: 'CARGO_CHANGED'; unitId: UnitId; shipId: UnitId; embarked: boolean }
  | { type: 'TURN_ENDED'; civId: CivId; nextCivId: CivId; turn: number }
  | { type: 'WONDER_LOST'; cityId: CityId; wonderId: string; progress: number }
  | { type: 'BUILDING_SOLD'; cityId: CityId; buildingId: string }
  | { type: 'CITY_STARVED'; cityId: CityId; population: number }
  | { type: 'QUEUE_ITEM_DROPPED'; cityId: CityId; kind: City['productionQueue'][number]['kind']; id: string }
  | { type: 'CAPITAL_MOVED'; civId: CivId; cityId: CityId }
  | { type: 'SPACESHIP_GROUNDED'; civId: CivId; byCivId: CivId }
  | { type: 'ALLY_JOINED_WAR'; civId: CivId; targetCivId: CivId; allyOfCivId: CivId }
  | { type: 'BARBARIANS_APPEARED'; pos: GridCoord }
  | { type: 'TRIBUTE_RESOLVED'; civId: CivId; targetCivId: CivId; gold: number; paid: boolean }
  | { type: 'COMMAND_REJECTED'; commandType: GameCommand['type']; reason: string };

export interface CommandResult {
  nextState: GameState;
  events: SimEvent[];
}
