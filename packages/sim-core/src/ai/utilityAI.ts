import { governmentBlock } from '../systems/perks.js';
import { knownSettlementLand, settleSite } from '../systems/settlement.js';
import { canLaunch, CULTURAL_TARGET, MODULES, isEliminated, victoryProgress } from '../systems/victory.js';
import { branchPrice, branchesRequired, branchState, economicClock, hasWorldBank, livingRivals, openBranchCount, standingTarget } from '../systems/standing.js';
import { chooseVictoryPath, losingRace, victoryTechGoal } from './victoryPlan.js';
import type { VictoryPath } from '@meridian/content';
import { buildThreatMap, tacticalActionOrder } from './tacticalMap.js';
import { canIntervene, culturalObjective, selectResourceBlockade, updateOperation, visibleStrategicDeposit } from './operations.js';
import { canFundAiExpense, isPlayerSeat } from '../systems/treasury.js';
import { unitUpgrade, unitUpgradeRoster } from '../systems/units.js';
import {
  BALANCE,
  TECHS_BY_ID,
  BUILDINGS_BY_ID,
  CIVS_BY_ID,
  GOVERNMENTS,
  EARTHWORKS_TECH,
  ESPIONAGE,
  RESOURCES_BY_ID,
  TERRAIN_BY_ID,
  UNITS_BY_ID,
} from '@meridian/content';
import { applyCommand } from '../commands/applyCommand.js';
import type { GameCommand, PlayerCommand, CommandResult, SimEvent } from '../commands/types.js';
import { chebyshevDistance, getNeighbors8, getTileIndex, wrapX } from '../grid/iso.js';
import type { City, Civilization, GameState, GridCoord, Unit } from '../state/types.js';
import { defenseMatters, previewCombat } from '../systems/combat.js';
import { spyPreview } from '../systems/espionage.js';
import { caravanDestinations, railwayQuote } from '../systems/caravans.js';
import { alarmTriggers, assessDeal, assessPeace, branchBlock, closeBranchBlock, embargoBlock, hasCourtIntel, isRunawayLeader, isVictoryThreat, atWar, canFormAlliance, canOfferAlliance, courtActionBlock, DELEGATION_COST, hasActiveTruce, merchantOffer, relation, relationshipFactors, TRADE_DURATION, tributeAmount, vetoUnBlock } from '../systems/diplomacy.js';
import { aimPeaceBlock, occupiesAimedSupply, strategicWarAim } from '../systems/warAims.js';
import { declarationMotive, freshlyInvaded, warDesire } from './warPlanning.js';
import {
  calculateRushBuyCost,
  productionGoldPrice,
  cityWorkforce,
  computeCityYields,
  getProductionItemCost,
  getAvailableBuilds,
  productionBlock,
  growthPlots,
  affordableDefender,
  terraformPlots,
  isProductionAvailable,
  getAvailableTechs,
  computeEmpireIncome,
  tileYields,
  workshopTurns,
} from '../systems/economy.js';
import { armyCandidates, canDisembark, canEmbark, canSwapUnits, findPath, getReachableTiles, getTileMoveCost, isCombatUnit, reachablePath } from '../systems/pathfinding.js';
import { hasBit, knowsCity } from '../systems/visibility.js';

const same = (a: GridCoord, b: GridCoord) => a.x === b.x && a.y === b.y;
const distance = (s: GameState, a: GridCoord, b: GridCoord) => chebyshevDistance(a, b, s.map.width);
const tileAt = (s: GameState, p: GridCoord) => s.map.tiles[getTileIndex(p.x, p.y, s.map.width)]!;
function isVisible(s: GameState, p: GridCoord) {
  return hasBit(s.civs[s.activeCivIndex]!.visibleBitset, getTileIndex(p.x, p.y, s.map.width));
}
function choose(candidates: { score: number; cmd: PlayerCommand }[]): GameCommand | undefined {
  const max = Math.max(...candidates.map((c) => c.score));
  const choices = candidates.filter((c) => c.score === max).map((c) => c.cmd);
  return choices.length > 1 ? { type: 'AI_CHOICE', choices } : choices[0];
}

export function productionOrder(
  s: GameState,
  city: City,
  plan = chooseVictoryPath(s, s.civs[s.activeCivIndex]!),
): GameCommand | undefined {
  const civ = s.civs[s.activeCivIndex]!,
    personality = CIVS_BY_ID[civ.templateId]!.personality;
  const builds = getAvailableBuilds(s, city),
    units = Object.values(s.units),
    own = units.filter((u) => u.ownerCivId === civ.id);
  const cities = Object.values(s.cities).filter((c) => c.ownerCivId === civ.id);
  const queuedElsewhere = (id: string) =>
    cities.some((c) => c.id !== city.id && c.productionQueue.some((p) => p.id === id));
  const strength = (u: Unit) => (UNITS_BY_ID[u.typeId]?.defense ?? 0) * (u.isArmy ? 3 : 1);
  const threat = units
    .filter(
      (u) =>
        atWar(s, civ.id, u.ownerCivId) && isVisible(s, u.pos) && distance(s, city.pos, u.pos) <= 3,
    )
    .reduce((n, u) => n + strength(u), 0);
  const garrison = own.filter((u) => same(u.pos, city.pos)).reduce((n, u) => n + strength(u), 0);
  const defender = builds.units
    .filter((u) => u.attack > 0 && u.domain === 'land')
    .sort((a, b) => b.defense - a.defense || b.attack - a.attack)[0];
  const cityCap = (personality.style === 'Expansionist' ? 3 : 2) + civ.era;
  const needSettler =
    cities.length + own.filter((u) => UNITS_BY_ID[u.typeId]?.canFoundCity).length < cityCap &&
    city.population >= 2 &&
    settleSite(s, city.pos, civ.id);
  const wantsCulture = s.map.tiles.some(
    (t) =>
      t.resource &&
      !t.ownerCivId &&
      hasBit(civ.exploredBitset, getTileIndex(t.x, t.y, s.map.width)) &&
      RESOURCES_BY_ID[t.resource]!.category !== 'bonus' &&
      (!RESOURCES_BY_ID[t.resource]!.revealTech ||
        civ.unlockedTechs.includes(RESOURCES_BY_ID[t.resource]!.revealTech!)) &&
      distance(s, city.pos, t) <= city.borderLevel + 1,
  );
  const ownCombat = own.filter((u) => UNITS_BY_ID[u.typeId]!.attack > 0);
  const ownNaval = own.filter((u) => UNITS_BY_ID[u.typeId]!.domain === 'naval');
  const ownTransports = ownNaval.filter((u) => (UNITS_BY_ID[u.typeId]?.cargoCapacity ?? 0) > 0).length;
  const ownSiege = own.filter((u) => (UNITS_BY_ID[u.typeId]?.cityAttackBonus ?? 0) > 0).length;
  const ownAir = own.filter((u) => UNITS_BY_ID[u.typeId]!.domain === 'air').length;
  const coastalCities = cities.filter((c) =>
    getNeighbors8(c.pos, s.map.width, s.map.height).some(
      (n) => TERRAIN_BY_ID[tileAt(s, n).terrain]?.domain === 'naval',
    ),
  ).length;
  const desiredFleet =
    coastalCities === 0
      ? 0
      : Math.min(4, Math.max(1, Math.ceil(coastalCities / 2)) + (personality.style === 'Maritime' ? 1 : 0));
  const rivals = s.civs.filter(c => c.id !== civ.id && c.templateId !== 'barbarians');
  const atWarNow = rivals.some(c => !isEliminated(s, c) && atWar(s, civ.id, c.id));
  const wantTransports = civ.aiOperation?.kind === 'naval_invasion' || (plan === 'domination' && atWarNow)
    ? Math.min(4, 1 + Math.floor(own.filter((u) => UNITS_BY_ID[u.typeId]!.domain === 'land' && UNITS_BY_ID[u.typeId]!.attack > 0).length / 6))
    : 0;
  const candidates: { cmd: PlayerCommand; score: number }[] = [];
  for (const unit of builds.units) {
    const settler = unit.canFoundCity;
    if (unit.canAutoExplore) {
      if (civ.era !== 1 || !city.isCapital || threat > 0 || own.some(u => UNITS_BY_ID[u.typeId]?.canAutoExplore)) continue;
      if (!ownCombat.length || !rivals.some(c => !isEliminated(s, c) && !relation(s, civ.id, c.id).met)) continue;
      const cmd: PlayerCommand = { type: 'SET_PRODUCTION', cityId: city.id, kind: 'unit', id: unit.id };
      // A lone capital keeps its first defender at home. Send a Scout to find its first neighbor.
      if (cities.length === 1 && own.length === 1 && !atWarNow && rivals.every(c => !relation(s, civ.id, c.id).met)) return cmd;
      candidates.push({cmd, score: 2.5 * personality.expansion});
      continue;
    }
    if (settler && !needSettler) continue;
    // An overseas invasion needs lift for the army, not just a fleet: about one transport per six soldiers.
    const liftShort = (unit.cargoCapacity ?? 0) > 0 && ownTransports < wantTransports;
    const needShip = unit.domain === 'naval' && threat === 0 && (ownNaval.length < desiredFleet || liftShort);
    const isSiege = (unit.cityAttackBonus ?? 0) > 0;
    const needSiege =
      isSiege &&
      (atWarNow || personality.style === 'Aggressive' || plan === 'domination') &&
      ownSiege < Math.min(2, Math.max(1, Math.floor(cities.length / 2))) &&
      ownCombat.length >= cities.length &&
      threat <= garrison;
    const needAir =
      unit.domain === 'air' &&
      ownAir < Math.min(2, cities.length) &&
      threat <= garrison;
    if (!settler && !needShip && !needSiege && !needAir && own.length >= cities.length * 3 + 4 && threat <= garrison) continue;
    const base = settler ? 2.2 : 1 + unit.defense * 0.33 + unit.attack * 0.25 + (needShip && (unit.cargoCapacity ?? 0) > 0 ? 0.6 : 0);
    const eraNeed = settler ? 1 : (1 + unit.era * 0.15) * (unit.domain === 'naval' ? (needShip ? 1.15 : 0.4) : 1);
    const urgency = settler
      ? 3
      : unit === defender && threat > garrison
        ? 5
        : needShip && (ownNaval.length === 0 || liftShort) && !needSettler && ownCombat.length >= cities.length
          ? 6.5
          : needShip
            ? 3.8
            : needAir
              ? 3.6
              : needSiege
                ? 3.2
                : unit.domain === 'land' && ownCombat.length < cities.length * 2 && !needSettler
                  ? 2.2
                  : unit.domain === 'land' && atWarNow
                    ? 1.8
                    : 1;
    const victoryBoost =
      plan === 'domination' && !settler && unit.domain === 'land' && unit.attack > 0 ? 1.25 : 1;
    const growthBoost = settler && (plan === 'cultural' || plan === 'domination') ? 1.15 : 1;
    const score =
      base * eraNeed * (settler ? personality.expansion : personality.military) * urgency * victoryBoost * growthBoost;
    candidates.push({
      score,
      cmd: { type: 'SET_PRODUCTION', cityId: city.id, kind: 'unit', id: unit.id },
    });
  }
  const workforce = cityWorkforce(s, city);
  const unhappy = city.population > workforce.happyCap;
  // Upkeep is real now: a court weighs each building's maintenance against its
  // income instead of stacking buildings until the treasury sells them off.
  const income = computeEmpireIncome(s, civ).gold;
  const reserveTurns = civ.gold / Math.max(1, -income);
  const queuedUpkeep = cities.reduce((sum, c) => sum + c.productionQueue.reduce((n, p) =>
    n + (p.kind === 'building' ? BUILDINGS_BY_ID[p.id]?.maintenance ?? 0 : 0), 0), 0);
  const loyaltyRisk = (city.loyaltyLoss ?? 0) > 0 || city.loyalty < 80;
  const frontier = Object.values(s.cities).some(
    (c) => c.ownerCivId !== civ.id && distance(s, city.pos, c.pos) <= 6,
  );
  for (const b of builds.buildings) {
    if (b.program) {
      // Each venue (Market, Temple, Library) hosts its own program on its own cooldown, so every
      // eligible city may run one at once: limiting the empire to one city starved the economic and
      // cultural plans, whose finish depends on these programs, while science did not need them.
      if (threat > garrison || s.conquestOnly) continue;
      const finish =
        b.program.yield === 'culture'
          ? plan === 'cultural' && civ.culturalMilestones < CULTURAL_TARGET
          : b.program.yield === 'gold'
            ? plan === 'economic'
            // Symposia are the final push only: earlier, the production is
            // worth more as science buildings and as the army that keeps a
            // scholar civ alive (measured: earlier symposia cost tech wins).
            : plan === 'tech' && civ.activeTechId === 'space_flight' &&
              cities.some((c) => c.wonders?.includes('apollo_program'));
      if (finish) candidates.push({
        score: b.program.yield === 'culture' ? 24 : 20,
        cmd: {type:'SET_PRODUCTION',cityId:city.id,kind:'project',id:b.id},
      });
      continue;
    }
    if (b.kind === 'project') {
      if (threat <= garrison && caravanDestinations(s,city).length)
        candidates.push({score: (plan === 'economic' ? 14 : 5) * personality.infrastructure, cmd:{type:'SET_PRODUCTION',cityId:city.id,kind:'project',id:b.id}});
      continue;
    }
    if (b.kind !== 'building') {
      // Wonders and spaceship modules are empire-wide: never queue the same
      // one in two cities, or the later completion is wasted.
      if (queuedElsewhere(b.id)) continue;
      const score =
        b.id === 'world_bank'
          ? plan === 'economic' ? 55 : 0
          : b.kind === 'module'
            ? plan === 'tech' ? 60 : 0
            : b.id === 'apollo_program'
              ? plan === 'tech' ? 50 : 0
              : b.id === 'united_nations'
                ? plan === 'cultural' && civ.culturalMilestones >= 7 ? 55 : 0
                : plan === 'cultural' ? 24 : 5;
      if (score > 0) candidates.push({
        score,
        cmd: { type: 'SET_PRODUCTION', cityId: city.id, kind: 'wonder', id: b.id },
      });
      continue;
    }
    const culture = b.id === 'temple' || b.id === 'library' || b.id === 'broadcast_tower';
    // A defensive building counts only while some rival's current attackers would still be held by it.
    const defends = !!b.effects.cityDefenseBonus && defenseMatters(s, civ.id, b, city);
    // Buildings that drive the civ's own victory are investments, not luxuries.
    const earns = !!b.effects.tradeMultiplier || b.id === 'harbor' ||
      (plan === 'tech' && !!(b.effects.science || b.effects.scienceMultiplier)) ||
      (plan === 'cultural' && !!b.effects.culturePerTurn);
    const essential = (defends && threat > 0) || (b.id === 'courthouse' && loyaltyRisk);
    const afterUpkeep = income - queuedUpkeep - b.maintenance;
    if (b.maintenance > 0 && !earns && !essential && afterUpkeep < 0 && reserveTurns < 30) continue;
    const thrift = b.maintenance > 0 && !earns && afterUpkeep < 2 ? 0.6 : 1;
    const base =
      b.id === 'courthouse' && loyaltyRisk
        ? 18
        : (b.id === 'aqueduct' || b.id === 'hospital') && unhappy
          ? 15
          : defends && (threat > 0 || (frontier && atWarNow))
            ? 12
            : b.id === 'broadcast_tower'
              ? personality.style === 'Builder'
                ? 16
                : 6
              : b.effects.science
                ? personality.style === 'Scholar'
                  ? 15
                  : 11
                : b.id === 'market' || b.id === 'bank'
                  ? 11
                  : b.id === 'harbor' && personality.style === 'Maritime'
                    ? 11
                    : b.id === 'temple' && personality.style === 'Builder'
                      ? 9
                      : b.effects.tradeMultiplier ||
                          b.effects.scienceMultiplier ||
                          b.effects.productionMultiplier
                        ? 6
                        : defends && frontier
                          ? 5
                          : culture
                            ? 2.4
                            : b.id === 'granary' || b.id === 'aqueduct'
                              ? 2.3
                              : 1;
    const urgency = culture && wantsCulture ? 2.2 : 1;
    const eraNeed = city.population >= 2 ? 1.15 : 1;
    const victoryBoost =
      plan === 'cultural' && culture ? 1.55
        : plan === 'cultural' && b.effects.science ? 1.35
          : plan === 'economic' && (b.id === 'market' || b.id === 'bank' || b.id === 'harbor') ? 1.45
            : plan === 'tech' && b.effects.science ? 1.4
              : plan === 'domination' && defends ? 1.25
                : 1;
    candidates.push({
      score: base * eraNeed * personality.infrastructure * urgency * victoryBoost * thrift,
      cmd: { type: 'SET_PRODUCTION', cityId: city.id, kind: 'building', id: b.id },
    });
  }
  return choose(candidates);
}
export function victoryProjectOrder(state: GameState, civ: Civilization, id: string): PlayerCommand | undefined {
  const projectDef = BUILDINGS_BY_ID[id]!;
  if (projectDef.unlockTech && !civ.unlockedTechs.includes(projectDef.unlockTech)) return;
  const allCities = Object.values(state.cities);
  const cities = allCities.filter(city => city.ownerCivId === civ.id);
  if (projectDef.kind === 'module') {
    if (civ.spaceshipModules.includes(id) || !cities.some(city => city.wonders?.includes('apollo_program'))) return;
  } else if ((id === 'apollo_program' ? cities : allCities).some(city => city.wonders?.includes(id))) return;
  if (cities.some(city => city.productionQueue.some(order => order.id === id))) return;

  const danger = buildThreatMap(state, civ.id);
  const project = {kind:'wonder' as const, id};
  let best: PlayerCommand | undefined;
  let bestTurns = Infinity;
  for (const city of cities) {
    if (danger[getTileIndex(city.pos.x, city.pos.y, state.map.width)]) continue;
    const builds = getAvailableBuilds(state,city);
    if (!isProductionAvailable(builds,project)) continue;
    // A busy workshop can finish its committed wonder and a part before a slow city finishes the part alone.
    const append = city.productionQueue[0]?.kind === 'wonder';
    const queue = append ? [...city.productionQueue,project] : [project];
    const turns = workshopTurns(state, city, civ, queue, builds);
    if (turns < bestTurns) {
      bestTurns = turns;
      best = {type:append ? 'QUEUE_PRODUCTION' : 'SET_PRODUCTION', cityId:city.id, ...project};
    }
  }
  return best;
}

function moveToward(
  s: GameState, u: Unit, target: GridCoord,
  knownReachable?: ReturnType<typeof getReachableTiles>, knownPath?: GridCoord[],
): PlayerCommand | undefined {
  if (!s.units[u.id]?.movesLeft || u.transportId) return;
  const settling = UNITS_BY_ID[u.typeId]?.canFoundCity || u.cargoUnitIds.some(id => UNITS_BY_ID[s.units[id]?.typeId ?? '']?.canFoundCity);
  const observer = settling ? s.civs.find(c => c.id === u.ownerCivId) : undefined;
  // A Pioneer or transport can outrun its vision on a road or open water.
  // Plan distant steps through the fog, but choose this turn's leg within sight.
  const reachable = observer ? getReachableTiles(s, u.id, undefined, observer) :
    knownReachable ?? getReachableTiles(s, u.id);
  const full = knownPath ?? findPath(s, u.id, target, observer)?.path;
  if (full?.length) {
    // Follow the farthest reachable non-swap tile along the A* path so AI respects Field 1UPT.
    for (let i = full.length - 1; i >= 0; i--) {
      const tile = reachable.get(`${full[i]!.x},${full[i]!.y}`);
      if (tile && !tile.isAttackTarget && !tile.isSwap) {
        const path = reachablePath(reachable, tile.coord);
        if (path.length) return { type: 'MOVE_UNIT', unitId: u.id, path };
      }
    }
  }
  const curDist = distance(s, u.pos, target);
  const fallback = [...reachable.values()]
    .filter((t) => !t.isAttackTarget && !t.isSwap && distance(s, t.coord, target) < curDist)
    .sort((a, b) => distance(s, a.coord, target) - distance(s, b.coord, target))[0];
  if (fallback) {
    const path = reachablePath(reachable, fallback.coord);
    if (path.length) return { type: 'MOVE_UNIT', unitId: u.id, path };
  }
}
const isProposal = (cmd: GameCommand) =>
  cmd.type === 'OFFER_PEACE' || cmd.type === 'OFFER_ALLIANCE' || cmd.type === 'DEMAND_TRIBUTE' ||
  cmd.type === 'TRADE_DEAL' || cmd.type === 'DECLARE_FRIENDSHIP' || cmd.type === 'PROPOSE_DIPLOMACY';

/**
 * The world as a court can see it: other nations' units stand only where its own sight reaches.
 * The AI decides from this view, so it never plans around troops a player in its seat could not see;
 * its orders still resolve against the real world, where hidden troops can block them.
 */
export function aiView(state: GameState, civId: string): GameState {
  const civ = state.civs.find((c) => c.id === civId);
  if (!civ) return state;
  const W = state.map.width;
  const units: GameState['units'] = {};
  for (const [id, unit] of Object.entries(state.units))
    if (unit.ownerCivId === civId || hasBit(civ.visibleBitset, getTileIndex(unit.pos.x, unit.pos.y, W))) units[id] = unit;
  return { ...state, units };
}

export function runAiTurn(
  initial: GameState,
  onCommand?: (result: CommandResult) => void,
  options?: {
    tacticalOnly?: boolean;
    /** Hold one victory path, as a player committed to it would. */
    plan?: VictoryPath;
    /** Never start a war; fight only those declared on this court. */
    peaceful?: boolean;
    /** Observes each order as issued, with its result (audits such as the fog-honesty probe). */
    onIssue?: (cmd: GameCommand, result: CommandResult) => void;
  },
): CommandResult {
  if (initial.winner) return { nextState: initial, events: [] };
  const civ = initial.civs[initial.activeCivIndex]!,
    civId = civ.id;
  let real = initial;
  let state = aiView(real, civId);
  const events: SimEvent[] = [];
  // Units that bumped into troops hidden in the fog: they stop for the turn, as a player's would.
  const blocked = new Set<string>();
  const issue = (cmd: GameCommand | undefined) => {
    if (!cmd) return;
    if (cmd.type === 'MOVE_UNIT' && blocked.has(cmd.unitId)) return;
    if (cmd.type === 'MOVE_UNIT' && !cmd.queue) {
      // A route planned earlier in the turn can start where the unit used to stand,
      // or end on a field tile another friendly combat unit just stepped onto.
      const mover = state.units[cmd.unitId];
      const step0 = cmd.path[0];
      const dest = cmd.path[cmd.path.length - 1];
      const stepBlocked = !!(mover && cmd.path.some((p) => (
        (civId !== 'civ_barbarians' && tileAt(state, p)?.hasBarbarianCamp) ||
        Object.values(state.units).some((u) => u.ownerCivId !== civId && u.pos.x === p.x && u.pos.y === p.y) ||
        Object.values(state.cities).some((c) => c.ownerCivId !== civId && c.pos.x === p.x && c.pos.y === p.y)
      )));
      const destOccupied = !!(mover && dest && isCombatUnit(mover.typeId) &&
        !Object.values(state.cities).some((c) => c.pos.x === dest.x && c.pos.y === dest.y) &&
        Object.values(state.units).some((u) => u.id !== mover.id && u.ownerCivId === civId && isCombatUnit(u.typeId) && u.pos.x === dest.x && u.pos.y === dest.y) &&
        !(cmd.path.length === 1 && canSwapUnits(state, mover, dest)));
      if (mover && step0 && (distance(state, mover.pos, step0) !== 1 || stepBlocked || destOccupied)) {
        const route = reachablePath(getReachableTiles(state, mover.id), dest!);
        if (!route.length) return;
        cmd = { ...cmd, path: route };
      }
    }
    if (cmd.type === 'DECLARE_WAR' && options?.peaceful) return;
    if (cmd.type === 'DECLARE_WAR') {
      const aim = strategicWarAim(state,cmd.civId,cmd.targetCivId,cmd.motive);
      if (aim) cmd = {...cmd,aim};
    }
    const result = applyCommand(real, cmd);
    options?.onIssue?.(cmd, result);
    real = result.nextState;
    state = aiView(real, civId);
    // The court predicts another court's answer from what it can see; that court weighs its
    // whole army. A refused proposal is the other court saying no, not an invalid order.
    if (cmd.type === 'MOVE_UNIT' && result.events.some((e) => e.type === 'COMMAND_REJECTED') &&
        cmd.path.some((p) => {
          const idx = getTileIndex(p.x, p.y, result.nextState.map.width);
          const realTile = result.nextState.map.tiles[idx];
          const viewTile = state.map.tiles[idx];
          return (
            (civId !== 'civ_barbarians' && realTile?.hasBarbarianCamp && !viewTile?.hasBarbarianCamp) ||
            Object.values(result.nextState.units).some((u) =>
              u.ownerCivId !== civId && u.pos.x === p.x && u.pos.y === p.y && !state.units[u.id]) ||
            Object.values(result.nextState.cities).some((c) =>
              c.ownerCivId !== civId && c.pos.x === p.x && c.pos.y === p.y && !state.cities[c.id])
          );
        })) {
      blocked.add(cmd.unitId);
      onCommand?.({ ...result, events: [] });
      return;
    }
    if (isProposal(cmd) && result.events.some((e) => e.type === 'COMMAND_REJECTED')) {
      onCommand?.({ ...result, events: [] });
      return;
    }
    events.push(...result.events);
    onCommand?.(result);
  };
  const own = () => Object.values(state.units).filter((u) => u.ownerCivId === civId && !u.resting);
  const leader = CIVS_BY_ID[civ.templateId];
  if (civ.templateId === 'barbarians') {
    const camps = state.map.tiles.filter(t => t.hasBarbarianCamp);
    for (const snapshot of own()) {
      // Read the live unit: earlier orders this turn can change the world it sees.
      const raider = state.units[snapshot.id];
      if (!raider || !raider.movesLeft || raider.transportId) continue;
      const enemies = Object.values(state.units).filter(u => !u.transportId && u.ownerCivId !== civId &&
        isVisible(state, u.pos) && distance(state, raider.pos, u.pos) <= 3);
      const reachable = getReachableTiles(state, raider.id);
      const target = enemies.filter(u => distance(state, raider.pos, u.pos) === 1 &&
        reachable.get(u.pos.x + ',' + u.pos.y)?.isAttackTarget)
        .sort((a, b) => a.hp - b.hp)[0];
      if (target) {
        issue({type:'ATTACK_TILE', attackerId:raider.id, target:target.pos});
        continue;
      }
      const home = camps.reduce<typeof camps[number] | undefined>((best, t) =>
        !best || distance(state, raider.pos, t) < distance(state, raider.pos, best) ? t : best, undefined);
      const steps = getNeighbors8(raider.pos, state.map.width, state.map.height).filter(p =>
        reachable.get(p.x + ',' + p.y)?.isAttackTarget === false &&
        (!home || distance(state, p, home) <= Math.max(3, distance(state, raider.pos, home))));
      issue(choose(steps.map(p => ({
        score: enemies.length ? -Math.min(...enemies.map(e => distance(state, p, e.pos))) : 0,
        cmd:{type:'MOVE_UNIT', unitId:raider.id, path:[p]},
      }))));
    }
  }
  if (leader && !isEliminated(state, civ)) {
    // A sale or another order can change the available treasury during this turn.
    const canFund = (cost: number, minimumGold = cost) =>
      !options?.tacticalOnly &&
      canFundAiExpense(state, state.civs[state.activeCivIndex]!, cost, minimumGold);
    const style = leader.personality.style;
    const plan = options?.plan ?? chooseVictoryPath(state, state.civs[state.activeCivIndex]!);
    // Troop ships are the army's lift: never trade one for a warship that carries no one.
    const isTransportDowngrade = (unit: Unit, targetId: string) =>
      (UNITS_BY_ID[unit.typeId]?.cargoCapacity ?? 0) > 0 && !(UNITS_BY_ID[targetId]?.cargoCapacity ?? 0);
    if (!options?.tacticalOnly) {
    if (state.civs[state.activeCivIndex]!.aiVictoryPath !== plan)
      issue({ type: 'SET_AI_VICTORY_PATH', civId, path: plan });
    const activeCiv = state.civs[state.activeCivIndex]!;
    // An economic plan saves gold for World Bank branches once chartered.
    const savingForBank =
      plan === 'economic' &&
      hasWorldBank(state, civId) &&
      openBranchCount(state, civId) < branchesRequired(state, civId);
    const priority = style === 'Expansionist' || style === 'Maritime' ? 'gold' : style === 'Aggressive' || style === 'Builder' ? 'production' : 'science';
    // A court takes the newest government whose perk suits its victory plan; before those open, its style's yield.
    const newest = (fits: (g: typeof GOVERNMENTS[number]) => boolean) =>
      GOVERNMENTS.filter(g => fits(g) && civ.unlockedTechs.includes(g.civic)).sort((a, b) => b.era - a.era)[0];
    const government = newest(g => g.perk?.path === plan) ?? newest(g => g.yieldType === priority);
    if (government && !governmentBlock(state, civ, government.id))
      issue({ type: 'ADOPT_GOVERNMENT', civId, governmentId: government.id });
    if (canLaunch(state, civ)) issue({ type: 'LAUNCH_SPACESHIP', civId });
    if (!state.civs[state.activeCivIndex]!.activeTechId) {
      const techCiv = state.civs[state.activeCivIndex]!;
      const goal = victoryTechGoal(plan, techCiv);
      const path = new Set<string>();
      const visit = (id: string) => {
        if (path.has(id) || techCiv.unlockedTechs.includes(id)) return;
        path.add(id);
        TECHS_BY_ID[id]!.prerequisites.forEach(visit);
      };
      visit(goal);
      const available = getAvailableTechs(state, civId);
      const onPath = available.filter((tech) => path.has(tech.id)).sort((a, b) => a.cost - b.cost);
      const tech = onPath[0] ?? available.sort((a, b) => a.cost - b.cost)[0];
      if (tech) issue({ type: 'SELECT_TECH', civId, techId: tech.id });
    }
    // Pick the single highest-value espionage mission across all met rivals (including peaceful economic leaders).
    const spyAgent = state.civs[state.activeCivIndex]!;
    if (!savingForBank && (spyAgent.spyReadyTurn ?? 0) <= state.turn && canFund(ESPIONAGE.fee, ESPIONAGE.fee * 3)) {
      const spyOptions: { score: number; order: PlayerCommand }[] = [];
      for (const other of state.civs) {
        const pair = relation(state, civId, other.id);
        if (!pair.met || other.id === civId || other.templateId === 'barbarians' || isEliminated(state, other)) continue;
        const rivalCities = Object.values(state.cities).filter((city) => city.ownerCivId === other.id);
        const rivalClock = economicClock(state, other.id);
        const econThreat = (rivalClock !== undefined && rivalClock.remaining <= 2) ||
          (hasCourtIntel(state, state.civs[state.activeCivIndex], other) && (other.economicStanding ?? 0) >= standingTarget(state) * 0.7 && pair.status !== 'alliance');
        if (econThreat || (pair.caughtSpiesUntil?.[other.id] ?? 0) > state.turn) {
          for (const city of rivalCities) {
            const order = { type: 'SPY_MISSION' as const, civId, rivalId: other.id, cityId: city.id, mission: 'payroll' as const };
            const preview = spyPreview(state, order);
            const ev = (preview.amount * preview.odds) / 100;
            if (!preview.reason && ev > ESPIONAGE.fee) spyOptions.push({ score: ev + (econThreat ? 100 : 0), order });
          }
        }
        if (other.arrivalTurn !== undefined && pair.status !== 'alliance') {
          const pad = state.cities['city_' + other.templateId + '_1'];
          if (pad && pad.ownerCivId === other.id) {
            const order = { type: 'SPY_MISSION' as const, civId, rivalId: other.id, cityId: pad.id, mission: 'sabotage' as const };
            const preview = spyPreview(state, order);
            if (!preview.reason && preview.amount > 0) spyOptions.push({ score: 250 + preview.odds, order });
          }
        }
        if (pair.status !== 'alliance') {
          for (const city of rivalCities) {
            const item = city.productionQueue[0];
            if (item && BUILDINGS_BY_ID[item.id]?.kind === 'module') {
              const order = { type: 'SPY_MISSION' as const, civId, rivalId: other.id, cityId: city.id, mission: 'sabotage' as const };
              const preview = spyPreview(state, order);
              if (!preview.reason && preview.amount > 0) spyOptions.push({ score: 150 + (preview.amount * preview.odds) / 100, order });
            }
          }
        }
        if (pair.status === 'war') {
          for (const city of rivalCities) {
            const order = { type: 'SPY_MISSION' as const, civId, rivalId: other.id, cityId: city.id, mission: 'sabotage' as const };
            const preview = spyPreview(state, order);
            if (!preview.reason && preview.amount >= 10)
              spyOptions.push({ score: (preview.amount * preview.odds) / 100 + 25, order });
          }
        } else if (
          spyAgent.activeTechId &&
          other.unlockedTechs.includes(spyAgent.activeTechId) &&
          pair.status !== 'alliance' &&
          (pair.friendshipUntil ?? 0) <= state.turn
        ) {
          for (const city of rivalCities) {
            const order = { type: 'SPY_MISSION' as const, civId, rivalId: other.id, cityId: city.id, mission: 'research' as const };
            const preview = spyPreview(state, order);
            if (!preview.reason && preview.amount >= 10)
              spyOptions.push({ score: (preview.amount * preview.odds) / 100 + 15, order });
          }
        }
      }
      spyOptions.sort((a, b) => b.score - a.score);
      if (spyOptions[0]) issue(spyOptions[0].order);
    }
    for (const other of state.civs) {
      const pair = relation(state, civId, other.id);
      if (!pair.met || other.id === civId || other.templateId === 'barbarians' || isEliminated(state, other)) continue;
      const activeCiv = state.civs[state.activeCivIndex]!;
      const rivalClock = economicClock(state, other.id);
      const rivalBranchRace = rivalClock !== undefined && rivalClock.remaining <= 2;
      const rivalEconThreat = hasCourtIntel(state, activeCiv, other) && (other.economicStanding ?? 0) >= standingTarget(state) * 0.75 && losingRace(state, activeCiv, other);
      if (other.unAssemblyTurn !== undefined && !vetoUnBlock(state, civId, other.id)) {
        issue({ type: 'VETO_UN', civId, targetCivId: other.id });
      }
      if (rivalBranchRace && !closeBranchBlock(state, civId, other.id) && losingRace(state, activeCiv, other) &&
          (rivalClock.remaining <= 1 || pair.status === 'war' ||
            Object.values(relationshipFactors(state, civId, other.id)).reduce((a, b) => a + b, 0) < 0)) {
        issue({ type: 'CLOSE_BRANCH', civId, targetCivId: other.id });
      }
      if ((rivalBranchRace || rivalEconThreat) && !embargoBlock(state, civId, other.id)) {
        issue({ type: 'EMBARGO', civId, targetCivId: other.id });
      }
      // If we are allied with a player and fighting/embargoing a runaway leader, ask our ally to join.
      if (pair.status === 'alliance' && isPlayerSeat(state, other) && (pair.offerCooldownUntil?.[civId] ?? 0) <= state.turn) {
        const runaway = state.civs.find(r => r.id !== civId && r.id !== other.id && isRunawayLeader(state, activeCiv, r) && relation(state, other.id, r.id).met);
        if (runaway) {
          const alreadyPending = (state.pendingOffers ?? []).some(o => o.fromCivId === civId && o.toCivId === other.id && (o.kind === 'join_war' || o.kind === 'join_embargo'));
          if (!alreadyPending) {
            if (atWar(state, civId, runaway.id) && !atWar(state, other.id, runaway.id)) {
              issue({ type: 'PROPOSE_DIPLOMACY', civId, recipientCivId: other.id, kind: 'join_war', aboutCivId: runaway.id, motive: 'coalition' });
            } else if (!embargoBlock(state, other.id, runaway.id) && (economicClock(state, runaway.id)?.remaining ?? 99) <= 2) {
              issue({ type: 'PROPOSE_DIPLOMACY', civId, recipientCivId: other.id, kind: 'join_embargo', aboutCivId: runaway.id, motive: 'coalition' });
            }
          }
        }
      }
      const factors = relationshipFactors(state, civId, other.id);
      const score = Object.values(factors).reduce((a, b) => a + b, 0);
      const victoryThreat = alarmTriggers(state, other, state.civs[state.activeCivIndex]!).length > 0;
      const combatReady = own().filter((u) => UNITS_BY_ID[u.typeId]!.attack > 0).length;
      const war = warDesire(state, state.civs[state.activeCivIndex]!, other, plan);
      const leadsUs = isVictoryThreat(state, other, state.civs[state.activeCivIndex]) &&
        Math.max(...Object.values(victoryProgress(state, other))) > Math.max(...Object.values(victoryProgress(state, state.civs[state.activeCivIndex]!)));
      if (pair.status === 'alliance' && (score < 0 || leadsUs)) {
        // An alliance only holds while both courts value it, and no court
        // shields an ally that is about to win the game out from under it.
        issue({ type: 'CANCEL_ALLIANCE', civId, targetCivId: other.id, motive: leadsUs ? 'victory-threat' : 'hostile-relations' });
      } else if (combatReady >= 3 && war.score >= war.threshold - (victoryThreat ? 1 : 0)) {
        const motive = declarationMotive(war);
        if (motive === 'victory-threat') {
          const original = state.cities['city_' + other.templateId + '_1'];
          const site = other.arrivalTurn !== undefined ? original : Object.values(state.cities).find(city =>
            city.ownerCivId === other.id && city.isCapital && city.wonders?.includes('world_bank'));
          if (site && !canIntervene(state,civ,site,other,own())) continue;
        }
        // Aggressive leaders strike; others first denounce so the world sees it coming.
        if (style === 'Aggressive' || war.score >= war.threshold + 4) issue({ type: 'DECLARE_WAR', civId, targetCivId: other.id, motive });
        else if ((pair.denouncedUntil ?? 0) <= state.turn) issue({ type: 'DENOUNCE', civId, targetCivId: other.id, motive });
        else if (state.turn >= pair.denouncedUntil! - TRADE_DURATION + 3)
          issue({ type: 'DECLARE_WAR', civId, targetCivId: other.id, motive });
      }
      // A court that would march on a near-winner but for a fresh invasion by someone else warns first:
      // the pile-on is telegraphed to the target instead of arriving the same turn.
      else if (victoryThreat && combatReady >= 3 && freshlyInvaded(state, civId, other.id) && (pair.denouncedUntil ?? 0) <= state.turn &&
        war.score - war.factors['Target distracted']! >= war.threshold - (victoryThreat ? 1 : 0))
        issue({ type: 'DENOUNCE', civId, targetCivId: other.id, motive: declarationMotive(war) });
      else if (pair.status === 'war') {
        const mine = assessPeace(state, civId, other.id);
        const aim = pair.warAim;
        const claimant = pair.aggressor;
        // An achieved aim gives a winning court a reason to stop. A losing defender can offer it to save its remaining position.
        const enforceable = aim && claimant && (aim.kind === 'city'
          ? state.cities[aim.cityId]?.ownerCivId !== claimant || mine.accept
          : occupiesAimedSupply(state,claimant,claimant === civId ? other.id : civId,aim.resource));
        const settleAim = enforceable && (claimant === civId || mine.accept) && !aimPeaceBlock(state,civId,other.id);
        if (mine.accept || settleAim) {
          if (!isPlayerSeat(state, other)) {
            if (settleAim && claimant === civId) {
              issue({type:'OFFER_PEACE',civId,targetCivId:other.id,settleAim:true});
              continue;
            }
            const theirs = assessPeace(state, other.id, civId);
            const me = state.civs[state.activeCivIndex]!;
            // Buy peace when the war is going badly enough to be worth the price.
            const gold = theirs.accept ? 0 : theirs.price > 0 && mine.desire >= 3 && canFund(theirs.price) ? theirs.price : -1;
            if (gold === 0 || (gold > 0 && gold <= me.gold)) issue({ type: 'OFFER_PEACE', civId, targetCivId: other.id, ...(gold > 0 && { gold }) });
            else if (settleAim) issue({type:'OFFER_PEACE',civId,targetCivId:other.id,settleAim:true});
          } else if (
            (pair.offerCooldownUntil?.[civId] ?? 0) <= state.turn &&
            !state.pendingOffers?.some((o) => o.fromCivId === civId && o.toCivId === other.id && o.kind === 'peace')
          ) {
            issue({ type: 'PROPOSE_DIPLOMACY', civId, recipientCivId: other.id, kind: 'peace', ...(settleAim && {settleAim:true}) });
          }
        }
      }
      else if (pair.status === 'peace' && (style === 'Aggressive' || plan === 'domination') &&
        state.turn >= BALANCE.tribute.minimumTurn && score <= 1 && war.score > war.threshold - 4 &&
        ((state.civs[state.activeCivIndex]!.lastTributeDemand ?? -Infinity) + BALANCE.tribute.cooldownTurns <= state.turn) &&
        (war.powerRatio ?? 0) >= BALANCE.tribute.powerRatio &&
        tributeAmount(state, other) >= 20) {
        // Strong, hostile neighbours extort the weak before they invade them.
        const gold = tributeAmount(state, other);
        if (!isPlayerSeat(state, other)) issue({ type: 'DEMAND_TRIBUTE', civId, targetCivId: other.id, gold });
        else if ((pair.offerCooldownUntil?.[civId] ?? 0) <= state.turn &&
          !state.pendingOffers?.some(o => o.fromCivId === civId && o.toCivId === other.id))
          issue({ type: 'PROPOSE_DIPLOMACY', civId, recipientCivId: other.id, kind: 'tribute', motive: 'tribute-leverage',
            terms: { offer: { gold: 0, resources: [] }, request: { gold, resources: [] } } });
      }
      // A court also sends envoys to watch a rival that leads it in public victory stages: a delegation
      // is the only way to read that rival's treasury and milestones.
      else if (pair.status === 'peace' && !pair.delegations?.includes(civId) && canFund(DELEGATION_COST, 35) &&
        (score > 0 || (other.victoryStages?.length ?? 0) > (state.civs[state.activeCivIndex]!.victoryStages?.length ?? 0)) &&
        !courtActionBlock(state, civId, other.id, 'SEND_DELEGATION'))
        issue({ type: 'SEND_DELEGATION', civId, targetCivId: other.id });
      else if (pair.status === 'peace' && score >= 3 && canOfferAlliance(pair, state.turn)) {
        if (!isPlayerSeat(state, other)) {
          if (canFormAlliance(state, civId, other.id)) issue({ type: 'OFFER_ALLIANCE', civId, targetCivId: other.id });
        } else if (
          (pair.offerCooldownUntil?.[civId] ?? 0) <= state.turn &&
          !state.pendingOffers?.some((o) => o.fromCivId === civId && o.toCivId === other.id && o.kind === 'alliance')
        ) {
          issue({ type: 'PROPOSE_DIPLOMACY', civId, recipientCivId: other.id, kind: 'alliance' });
        }
      }
      else if (pair.status === 'peace' && score >= 4 && pair.delegations?.length === 2 &&
        !courtActionBlock(state, civId, other.id, 'DECLARE_FRIENDSHIP')) {
        if (!isPlayerSeat(state, other)) {
          issue({ type: 'DECLARE_FRIENDSHIP', civId, targetCivId: other.id });
        } else if (
          (pair.offerCooldownUntil?.[civId] ?? 0) <= state.turn &&
          !state.pendingOffers?.some((o) => o.fromCivId === civId && o.toCivId === other.id && o.kind === 'friendship')
        ) {
          issue({ type: 'PROPOSE_DIPLOMACY', civId, recipientCivId: other.id, kind: 'friendship' });
        }
      }
      else if (!pair.deals.length && state.turn % TRADE_DURATION === 1) {
        const terms = merchantOffer(state, state.civs[state.activeCivIndex]!, other);
        if (terms && (terms.offer.gold === 0 || !savingForBank) && canFund(terms.offer.gold)) {
          if (!isPlayerSeat(state, other)) {
            issue({ type: 'TRADE_DEAL', civId, targetCivId: other.id, ...terms });
          } else if (
            (pair.offerCooldownUntil?.[civId] ?? 0) <= state.turn &&
            !state.pendingOffers?.some((o) => o.fromCivId === civId && o.toCivId === other.id && o.kind === 'trade')
          ) {
            issue({ type: 'PROPOSE_DIPLOMACY', civId, recipientCivId: other.id, kind: 'trade', terms });
          }
        }
      }
    }
    if (plan === 'tech' && civ.unlockedTechs.includes('rocketry')) {
      for (const id of ['apollo_program', ...MODULES]) issue(victoryProjectOrder(state, state.civs[state.activeCivIndex]!, id));
    }
    for (const city of Object.values(state.cities)) {
      if (city.ownerCivId !== civId) continue;
      if (!savingForBank && civ.unlockedTechs.includes(EARTHWORKS_TECH.id)) {
        const neighbors = (p: GridCoord) => getNeighbors8(p, state.map.width, state.map.height);
        const openLand = (p: GridCoord) => TERRAIN_BY_ID[tileAt(state, p).terrain]!.domain === 'land';
        // Open a pass or clear cramped terrain when the city has <= 2 adjacent land tiles.
        if (neighbors(city.pos).filter(openLand).length <= 2) {
          const pass = terraformPlots(state, city).find(({tile, work}) =>
            distance(state, tile, city.pos) === 1 && canFund(work.gold, 2 * work.gold) &&
            (work.from !== 'mountain' || neighbors(tile).some(p => !same(p, city.pos) && isVisible(state, p) && openLand(p))));
          if (pass) issue({type:'TERRAFORM_TILE', cityId:city.id, tile:{x:pass.tile.x, y:pass.tile.y}, from:pass.work.from});
        }
      }
      if ((city.caravans ?? 0) > (city.tradeRoutes?.length ?? 0)) {
        const routes = caravanDestinations(state,city);
        const destination = routes.find(r => r.city.ownerCivId !== civId) ?? routes[0];
        if (destination && civ.unlockedTechs.includes(BUILDINGS_BY_ID.caravan!.unlockTech!))
          issue({type:'SEND_CARAVAN',cityId:city.id,destinationId:destination.city.id});
      }
      if (!savingForBank && civ.unlockedTechs.includes('railroads')) {
        const liveCity = state.cities[city.id]!;
        for (const route of liveCity.tradeRoutes ?? []) {
          if (route.buildingRail) continue;
          const quote = railwayQuote(state, liveCity, route);
          if (!quote.reason && canFund(quote.gold, quote.gold * 2)) {
            issue({type:'COMMISSION_RAILWAY',cityId:city.id,destinationId:route.destinationId});
            break;
          }
        }
      }
      const project = city.productionQueue[0];
      const available = getAvailableBuilds(state, city);
      const eligible = project && isProductionAvailable(available, project);
      const currentCiv = state.civs[state.activeCivIndex]!;
      const isCoastalCity = getNeighbors8(city.pos, state.map.width, state.map.height).some(
        (n) => TERRAIN_BY_ID[tileAt(state, n).terrain]?.domain === 'naval',
      );
      // Emergency-buy a land defender if a wartime enemy can genuinely threaten this city (ignore offshore ships).
      const threats = Object.values(state.units)
        .filter((u) => {
          if (u.transportId || !atWar(state, civId, u.ownerCivId) || !isVisible(state, u.pos)) return false;
          const uDef = UNITS_BY_ID[u.typeId]!;
          if (uDef.attack <= 0) return false;
          const d = distance(state, city.pos, u.pos);
          if (uDef.domain === 'naval') return isCoastalCity && d <= 2;
          return d <= 4;
        });
      const cityThreat = threats.reduce((n, u) => n + UNITS_BY_ID[u.typeId]!.attack * (u.isArmy ? 2.25 : 1), 0);
      const cityGarrison = Object.values(state.units)
        .filter(u => u.ownerCivId === civId && !u.transportId && same(u.pos, city.pos) && UNITS_BY_ID[u.typeId]!.attack > 0)
        .reduce((n, u) => n + (UNITS_BY_ID[u.typeId]!.defense ?? 0) * (u.isArmy ? 2.25 : 1), 0);
      const emergency = cityThreat > cityGarrison && (!savingForBank || cityGarrison === 0)
        ? affordableDefender(currentCiv, available.units, canFund) : undefined;
      if (emergency) issue({ type: 'BUY_UNIT', cityId: city.id, unitTypeId: emergency.id });
      const focus =
        // A town keeps growing while it builds a wonder; a threatened city still mans the workshops.
        cityThreat > 0 || ((project?.kind === 'wonder' || project?.kind === 'project') && city.population >= 4)
          ? 'production'
          : city.population === 1
            ? 'food'
            : currentCiv.era >= 2 &&
                city.population >= 3 &&
                (leader.personality.style === 'Expansionist' || leader.personality.style === 'Maritime' || currentCiv.gold < 50)
              ? 'trade'
              : 'balanced';
      if (focus !== city.focus) issue({ type: 'SET_CITY_FOCUS', cityId: city.id, focus });
      while (state.cities[city.id]!.pendingImprovements) {
        const plot = growthPlots(state, state.cities[city.id]!).sort(
          (a, b) =>
            b.extraCopies - a.extraCopies ||
            (b.tile.resource ? 1 : 0) - (a.tile.resource ? 1 : 0),
        )[0];
        if (!plot) break;
        issue({ type: 'IMPROVE_TILE', cityId: city.id, tile: { x: plot.tile.x, y: plot.tile.y } });
      }
      if (!emergency && city.isCapital && cityGarrison === 0 && project?.kind === 'building' && !BUILDINGS_BY_ID[project.id]?.effects.cityDefenseBonus &&
        threats.some(u => UNITS_BY_ID[u.typeId]!.domain === 'land' && distance(state, city.pos, u.pos) === 1)) {
        // Ordinary construction carries over. Field a guard before the next assault if the workshop can finish one.
        const ready = city.productionProgress + computeCityYields(state, state.cities[city.id]!).prod;
        const guard = available.units.filter(u => u.domain === 'land' && u.attack > 0 && u.cost <= ready)
          .sort((a, b) => b.defense - a.defense || a.cost - b.cost)[0];
        if (guard) {
          issue({ type: 'SET_PRODUCTION', cityId: city.id, kind: 'unit', id: guard.id });
          continue;
        }
      }
      if (
        !savingForBank &&
        eligible && project.kind === 'building' &&
        (plan !== 'economic' || ['market', 'bank', 'harbor'].includes(project.id)) &&
        [
          'market',
          'bank',
          'library',
          'factory',
          'university',
          'research_lab',
          'power_plant',
          'nuclear_plant',
          'broadcast_tower',
          'courthouse',
          'aqueduct',
          'hospital',
        ].includes(project.id)
      ) {
        // Earlier orders this turn may have changed the city; price the live queue head.
        const live = state.cities[city.id]!;
        const cost = getProductionItemCost('building', project.id, state.civs[state.activeCivIndex]!);
        const price = calculateRushBuyCost(cost, live.productionProgress);
        // A building already paid for in full completes at turn end; buying it again is rejected.
        if (
          canFund(price, price + 50) &&
          live.productionQueue[0]?.id === project.id &&
          live.productionProgress > 0 &&
          live.productionProgress < cost
        )
          issue({ type: 'RUSH_BUY', cityId: city.id });
      }
      // A new city is the best early return on gold: finish a Settler already under way.
      if (!savingForBank && eligible && project.kind === 'unit' && UNITS_BY_ID[project.id]?.canFoundCity) {
        const live = state.cities[city.id]!;
        const head = live.productionQueue[0];
        const cost = getProductionItemCost('unit', project.id, state.civs[state.activeCivIndex]!);
        const price = head && productionGoldPrice(state.civs[state.activeCivIndex]!, head, live.productionProgress);
        if (head?.id === project.id && price && live.productionProgress > 0 && live.productionProgress < cost &&
            canFund(price, price + 50))
          issue({ type: 'RUSH_BUY', cityId: city.id });
      }
      const freshCity = state.cities[city.id]!;
      const freshAvailable = getAvailableBuilds(state, freshCity);
      const freshProject = freshCity.productionQueue[0];
      const freshEligible = freshProject && isProductionAvailable(freshAvailable, freshProject);
      const currentCulture = state.civs[state.activeCivIndex]!.culturalMilestones;
      const queuedElsewhere = (id: string) =>
        Object.values(state.cities).some(
          (c) => c.ownerCivId === civId && c.id !== city.id && c.productionQueue.some((p) => p.id === id),
        );
      const priority =
        plan === 'economic'
          ? freshAvailable.buildings.find((b) => b.id === 'world_bank' && !queuedElsewhere(b.id))
          : plan === 'tech' && cityThreat <= cityGarrison
            ? freshAvailable.buildings.find((b) => b.kind === 'module' && !queuedElsewhere(b.id)) ??
              freshAvailable.buildings.find((b) => b.id === 'apollo_program' && !queuedElsewhere(b.id))
            : plan === 'cultural' && cityThreat <= cityGarrison && currentCulture >= 7
              ? freshAvailable.buildings.find((b) => b.id === 'united_nations' && !queuedElsewhere(b.id))
              : undefined;
      if (
        priority &&
        (freshProject?.kind !== 'wonder' || (priority.id === 'world_bank' && freshProject.id !== 'world_bank'))
      )
        issue({ type: 'SET_PRODUCTION', cityId: city.id, kind: 'wonder', id: priority.id });
      else if (!freshEligible)
        issue(productionOrder(state, freshCity, plan));
    }
    // After chartering the World Bank, open branches cheapest-first and negotiate embargoes away.
    if (hasWorldBank(state, civId)) {
      const targets = livingRivals(state, civId)
        .filter((r) => relation(state, civId, r.id).met && !branchState(state, civId, r.id))
        .map((r) => ({ rival: r, price: branchPrice(state, civId, r.id) }))
        .sort((a, b) => a.price - b.price);
      for (const { rival } of targets) {
        const pair = relation(state, civId, rival.id);
        if ((pair.embargoes?.[rival.id] ?? 0) > state.turn && pair.status !== 'war') {
          const liftTerms = {
            offer: { gold: Math.min(state.civs[state.activeCivIndex]!.gold, 200), resources: [] as import('../state/types.js').ResourceId[] },
            request: { gold: 0, resources: [] as import('../state/types.js').ResourceId[], liftEmbargo: true },
          };
          if (liftTerms.offer.gold > 0 && assessDeal(state, civId, rival.id, liftTerms).accepted) {
            issue({ type: 'TRADE_DEAL', civId, targetCivId: rival.id, ...liftTerms });
          }
        }
        if (!branchBlock(state, civId, rival.id)) {
          issue({ type: 'OPEN_BRANCH', civId, targetCivId: rival.id });
        }
      }
    }
    }
    for (const order of unitUpgradeRoster(state, civId)) {
      if (order.reason || !canFund(order.costGold)) continue;
      if (isTransportDowngrade(order.unit, order.target.id)) continue;
      issue({ type: 'UPGRADE_UNIT', unitId: order.unit.id, targetTypeId: order.target.id });
    }
    const threatenedCities = Object.values(state.cities).filter(
      (c) =>
        c.ownerCivId === civId &&
        Object.values(state.units).some(
          (e) =>
            !e.transportId &&
            UNITS_BY_ID[e.typeId]!.attack > 0 &&
            atWar(state, civId, e.ownerCivId) &&
            isVisible(state, e.pos) &&
            distance(state, c.pos, e.pos) <= 2,
        ),
    );
    // Wake resting units if a hostile unit approaches or their city is threatened.
    for (const sleeper of Object.values(state.units)) {
      if (sleeper.ownerCivId !== civId || !sleeper.resting || sleeper.transportId) continue;
      const underThreat =
        threatenedCities.some((c) => same(c.pos, sleeper.pos)) ||
        Object.values(state.units).some(
          (e) =>
            !e.transportId &&
            atWar(state, civId, e.ownerCivId) &&
            isVisible(state, e.pos) &&
            distance(state, sleeper.pos, e.pos) <= 2,
        );
      if (underThreat) issue({ type: 'WAKE_UNIT', unitId: sleeper.id });
    }
    const threatenedUN = threatenedCities.find(city => city.wonders?.includes('united_nations'));
    const siege = (u: Unit) => threatenedCities.some((c) => same(c.pos, u.pos));
    const reserved = new Set<string>();
    // Reserve the strongest combat defender in every owned city so offensives never leave cities empty.
    const cityGuards = new Set<string>();
    const ownCities = Object.values(state.cities).filter((c) => c.ownerCivId === civId);
    const launchPadId = state.civs[state.activeCivIndex]!.arrivalTurn !== undefined ? 'city_' + civ.templateId + '_1' : undefined;
    const victorySites = ownCities.filter(city => city.id === launchPadId || city.id === threatenedUN?.id);
    const atWarNow = state.civs.some(
      (c) => c.id !== civId && c.templateId !== 'barbarians' && !isEliminated(state, c) && atWar(state, civId, c.id),
    );
    for (const city of ownCities) {
      const defenders = own()
        .filter((u) => !u.transportId && same(u.pos, city.pos) && UNITS_BY_ID[u.typeId]!.attack > 0)
        .sort(
          (a, b) =>
            UNITS_BY_ID[b.typeId]!.defense * (b.isArmy ? 3 : 1) -
              UNITS_BY_ID[a.typeId]!.defense * (a.isArmy ? 3 : 1) || a.id.localeCompare(b.id),
        );
      const keep = victorySites.includes(city) ? 3 : (city.loyaltyLoss ?? 0) > 0 ? 2 : 1;
      for (const defender of defenders.slice(0, keep)) cityGuards.add(defender.id);
    }
    for (const anchor of own()) {
      if (
        anchor.isArmy ||
        anchor.transportId ||
        anchor.cargoUnitIds.length ||
        UNITS_BY_ID[anchor.typeId]!.attack === 0 ||
        reserved.has(anchor.id) ||
        !state.units[anchor.id]
      )
        continue;
      if (siege(anchor)) continue;
      const group = own()
        .filter(
          (u) =>
            !u.transportId &&
            !u.cargoUnitIds.length &&
            !u.isArmy &&
            !reserved.has(u.id) &&
            (!cityGuards.has(u.id) || same(u.pos, anchor.pos)) &&
            u.typeId === anchor.typeId &&
            distance(state, u.pos, anchor.pos) <= 2 &&
            !siege(u),
        )
        .sort((a, b) => distance(state, a.pos, anchor.pos) - distance(state, b.pos, anchor.pos))
        .slice(0, 3);
      if (group.length < 3) continue;
      for (const u of group) {
        reserved.add(u.id);
        if (u.movesLeft && distance(state, u.pos, anchor.pos) > 1) issue(moveToward(state, u, anchor.pos));
      }
      if (group.every((u) => distance(state, state.units[u.id]!.pos, anchor.pos) <= 1)) {
        // Avoid FORM_ARMY outside a city if an adjacent cityGuard of the same type could be consumed by armyCandidates.
        const pullsExternalGuard =
          !ownCities.some((c) => same(c.pos, anchor.pos)) &&
          own().some(
            (g) =>
              cityGuards.has(g.id) &&
              g.typeId === anchor.typeId &&
              !g.isArmy &&
              !g.transportId &&
              distance(state, g.pos, anchor.pos) <= 1,
          );
        if (pullsExternalGuard) continue;
        // Outside a city the army needs the tile to itself (the command rejects any other combat unit there).
        const groupIds = new Set(armyCandidates(state, civId, anchor.pos, anchor.typeId).slice(0, 3).map((u) => u.id));
        const crowded = !ownCities.some((c) => same(c.pos, anchor.pos)) && own().some((u) => !groupIds.has(u.id) &&
          !u.transportId && same(u.pos, anchor.pos) && UNITS_BY_ID[u.typeId]!.attack > 0);
        if (crowded) continue;
        const hadGuard = group.some((u) => cityGuards.has(u.id)) || ownCities.some((c) => same(c.pos, anchor.pos));
        issue({ type: 'FORM_ARMY', tile: anchor.pos, unitTypeId: anchor.typeId });
        if (hadGuard) {
          const formed = own().find((u) => u.isArmy && same(u.pos, anchor.pos) && u.typeId === anchor.typeId);
          if (formed) cityGuards.add(formed.id);
        }
      }
    }
    for (const city of ownCities) {
      const neededGuards = victorySites.includes(city) ? 3 : (city.loyaltyLoss ?? 0) > 0 ? 2 : atWarNow ? 1 : 0;
      if (neededGuards === 0) continue;
      const currentGuards = own().filter(
        (u) => !u.transportId && same(u.pos, city.pos) && UNITS_BY_ID[u.typeId]!.attack > 0,
      ).length;
      if (currentGuards >= neededGuards) continue;
      // Recall the nearest healthy available land defender within 4 tiles to garrison an undefended or disloyal city.
      const recall = own()
        .filter(
          (u) =>
            u.movesLeft > 0 &&
            !u.transportId &&
            u.hp > Math.floor(u.maxHp / 2) &&
            !cityGuards.has(u.id) &&
            !reserved.has(u.id) &&
            UNITS_BY_ID[u.typeId]!.domain === 'land' &&
            UNITS_BY_ID[u.typeId]!.attack > 0 &&
            distance(state, u.pos, city.pos) <= 4 &&
            !Object.values(state.cities).some(
              (ec) => atWar(state, civId, ec.ownerCivId) && distance(state, u.pos, ec.pos) <= 1,
            ),
        )
        .sort((a, b) => distance(state, a.pos, city.pos) - distance(state, b.pos, city.pos))[0];
      if (recall) {
        reserved.add(recall.id);
        issue(moveToward(state, recall, city.pos));
        if (same(state.units[recall.id]!.pos, city.pos)) cityGuards.add(recall.id);
      }
    }
    // Naval transport embark/disembark: load spare land attackers onto adjacent transports and land near enemy cities.
    const enemyCityList = Object.values(state.cities).filter(
      (c) =>
        atWar(state, civId, c.ownerCivId) &&
        knowsCity(state.civs[state.activeCivIndex]!, c, state.map.width),
    );
    const nearestNavalAnchor = (
      target: GridCoord,
      shipDef: (typeof UNITS_BY_ID)[string],
      maxRadius = 6,
      requireLandNeighbor = false,
      selfId?: string,
    ): GridCoord | undefined => {
      const unlocked = state.civs[state.activeCivIndex]!.unlockedTechs;
      const { width, height } = state.map;
      let best: GridCoord | undefined;
      let bestScore = Infinity;
      const minY = Math.max(0, target.y - maxRadius);
      const maxY = Math.min(height - 1, target.y + maxRadius);
      for (let dy = minY; dy <= maxY; dy++) {
        for (let dx = -maxRadius; dx <= maxRadius; dx++) {
          const tx = wrapX(target.x + dx, width);
          const t = tileAt(state, { x: tx, y: dy });
          if (TERRAIN_BY_ID[t.terrain]?.domain !== 'naval') continue;
          if (getTileMoveCost(t, shipDef, unlocked) === null) continue;
          if (
            requireLandNeighbor &&
            !getNeighbors8(t, width, height).some(
              (n) => TERRAIN_BY_ID[tileAt(state, n).terrain]?.domain === 'land',
            )
          )
            continue;
          const d = distance(state, t, target);
          if (d > maxRadius) continue;
          const occupied = Object.values(state.units).some(
            (u) => u.id !== selfId && !u.transportId && u.pos.x === tx && u.pos.y === dy,
          );
          const score = d + (occupied ? 100 : 0);
          if (score < bestScore) {
            bestScore = score;
            best = { x: tx, y: dy };
          }
        }
      }
      return best;
    };
    // An overseas invasion sails for, and lands at, its own target even when a lesser enemy city is within marching distance.
    const invasionCity = () => {
      const op = state.civs[state.activeCivIndex]!.aiOperation;
      if (op?.kind !== 'naval_invasion' || op.phase !== 'attacking') return undefined;
      return enemyCityList.find((c) => c.id === op.targetCityId);
    };
    const overlandCache = new Map<string, boolean>();
    const isOverlandUnreachable = (unit: Unit): boolean => {
      if (!enemyCityList.length) return false;
      const cached = overlandCache.get(unit.id);
      if (cached !== undefined) return cached;
      const nearest = invasionCity() ?? [...enemyCityList].sort(
        (a, b) => distance(state, unit.pos, a.pos) - distance(state, unit.pos, b.pos),
      )[0]!;
      const unreachable = !findPath(state, unit.id, nearest.pos)?.path.length;
      overlandCache.set(unit.id, unreachable);
      return unreachable;
    };
    const canSettleHere = (p: GridCoord) => {
      const observer = state.civs[state.activeCivIndex]!;
      return knownSettlementLand(state, observer, p, Object.values(state.cities).filter(c => knowsCity(observer, c, state.map.width)));
    };
    for (const ship of own()) {
      const liveShip = state.units[ship.id];
      if (!liveShip || liveShip.transportId || (UNITS_BY_ID[liveShip.typeId]?.cargoCapacity ?? 0) <= 0) continue;
      // Disembark passengers onto open land adjacent to the ship when near an enemy city (or home when at peace).
      let settlerDisembarked = false;
      for (const pid of [...liveShip.cargoUnitIds]) {
        const passenger = state.units[pid];
        if (!passenger) continue;
        const curShip = state.units[liveShip.id];
        if (!curShip) break;
        const shores = getNeighbors8(curShip.pos, state.map.width, state.map.height).filter((p) =>
          canDisembark(state, passenger, p),
        );
        const isSettler = !!UNITS_BY_ID[passenger.typeId]?.canFoundCity;
        const settlerLanding = isSettler ? shores.find(canSettleHere) : undefined;
        const goal = invasionCity();
        const nearEnemy = !isSettler && (goal ? [goal] : enemyCityList).some((c) => distance(state, curShip.pos, c.pos) <= 6);
        const returnHome = !isSettler && !enemyCityList.length && ownCities.some((c) => distance(state, curShip.pos, c.pos) <= 2);
        if (settlerLanding) {
          issue({ type: 'DISEMBARK', unitId: passenger.id, target: settlerLanding });
          settlerDisembarked = true;
        } else if (shores.length && (nearEnemy || returnHome || settlerDisembarked)) {
          const landing = enemyCityList.length
            ? shores.sort(
                (a, b) =>
                  Math.min(...enemyCityList.map((c) => distance(state, a, c.pos))) -
                  Math.min(...enemyCityList.map((c) => distance(state, b, c.pos))),
              )[0]!
            : shores[0]!;
          issue({ type: 'DISEMBARK', unitId: passenger.id, target: landing });
        }
      }
      // Embark adjacent spare land attackers (only away from enemy beachheads & when overland-unreachable), or stranded Settlers.
      const cap = UNITS_BY_ID[liveShip.typeId]?.cargoCapacity ?? 0;
      const shipNearEnemy = enemyCityList.some((c) => distance(state, liveShip.pos, c.pos) <= 6);
      if ((state.units[liveShip.id]?.cargoUnitIds.length ?? cap) < cap) {
        for (const soldier of own()) {
          const curShip = state.units[liveShip.id];
          if (!curShip || curShip.cargoUnitIds.length >= cap) break;
          const isSettler = !!UNITS_BY_ID[soldier.typeId]?.canFoundCity;
          if (
            soldier.movesLeft <= 0 ||
            soldier.transportId ||
            cityGuards.has(soldier.id) ||
            reserved.has(soldier.id)
          )
            continue;
          if (isSettler) {
            if (settleSite(state, soldier.pos, civId)) continue;
          } else {
            if (
              shipNearEnemy ||
              !enemyCityList.length ||
              UNITS_BY_ID[soldier.typeId]!.attack <= 0 ||
              !isOverlandUnreachable(soldier)
            )
              continue;
          }
          if (canEmbark(state, soldier, curShip)) {
            issue({ type: 'EMBARK', unitId: soldier.id, shipId: curShip.id });
            reserved.add(soldier.id);
          }
        }
      }
    }
    let threatMap = buildThreatMap(state, civId);
    const tileThreat = (p: GridCoord) => threatMap[getTileIndex(p.x, p.y, state.map.width)]!;
    // Operational planning: coordinate multi-unit staging and capital-focused offensives.
    const spareAttackers = own().filter(
      (u) =>
        !u.transportId &&
        !cityGuards.has(u.id) &&
        !reserved.has(u.id) &&
        UNITS_BY_ID[u.typeId]!.attack > 0 &&
        UNITS_BY_ID[u.typeId]!.domain === 'land',
    );
    const prevOp = state.civs[state.activeCivIndex]!.aiOperation ?? null;
    if (!options?.tacticalOnly) {
    const nextOp = updateOperation(
      state,
      state.civs[state.activeCivIndex]!,
      plan,
      spareAttackers,
      threatenedCities.length,
    );
    if (JSON.stringify(prevOp) !== JSON.stringify(nextOp)) {
      issue({ type: 'SET_AI_OPERATION', civId, operation: nextOp });
    }
    }
    const activeOp = options?.tacticalOnly ? undefined : state.civs[state.activeCivIndex]!.aiOperation;
    if (activeOp?.phase === 'attacking' && !atWar(state, civId, activeOp.targetCivId)) {
      const opPair = relation(state, civId, activeOp.targetCivId);
      if (
        opPair.met &&
        opPair.status === 'peace' &&
        (opPair.friendshipUntil ?? 0) <= state.turn &&
        !hasActiveTruce(opPair, state.turn) &&
        state.turn >= 18
      ) {
        const objective = state.cities[activeOp.targetCityId];
        const opponent = state.civs.find(c => c.id === activeOp.targetCivId)!;
        // Use the position the court assessed before this turn's forces merged or moved.
        const recovery = plan === 'cultural' && objective && isVisible(initial, objective.pos)
          ? culturalObjective(aiView(initial, civId), initial.civs[initial.activeCivIndex]!) : undefined;
        const motive = recovery?.recoverable && recovery.host.id === objective?.id ? 'united-nations' :
          opponent.arrivalTurn !== undefined && objective?.id === 'city_' + opponent.templateId + '_1' ? 'intercept-launch' : 'territorial-prize';
        if (style === 'Aggressive' || plan === 'domination') {
          issue({ type: 'DECLARE_WAR', civId, targetCivId: activeOp.targetCivId, motive });
        } else if ((opPair.denouncedUntil ?? 0) <= state.turn) {
          issue({ type: 'DENOUNCE', civId, targetCivId: activeOp.targetCivId, motive });
        } else if (state.turn >= opPair.denouncedUntil! - TRADE_DURATION + 3) {
          issue({ type: 'DECLARE_WAR', civId, targetCivId: activeOp.targetCivId, motive });
        }
        if (atWar(state, civId, activeOp.targetCivId)) {
          threatMap = buildThreatMap(state, civId);
          for (const c of Object.values(state.cities)) {
            if (
              c.ownerCivId === activeOp.targetCivId &&
              knowsCity(state.civs[state.activeCivIndex]!, c, state.map.width) &&
              !enemyCityList.some((e) => e.id === c.id)
            ) {
              enemyCityList.push(c);
            }
          }
        }
      }
    }
    // Settler escort pairing: pair 1 spare combat unit with any Settler near hostiles.
    const escortTargetByUnit = new Map<string, GridCoord>();
    for (const settler of own()) {
      if (settler.transportId || !UNITS_BY_ID[settler.typeId]?.canFoundCity) continue;
      const dangerNear = Object.values(state.units).some(
        (e) =>
          !e.transportId &&
          e.ownerCivId !== civId &&
          (atWar(state, civId, e.ownerCivId) || e.ownerCivId === 'civ_barbarians') &&
          isVisible(state, e.pos) &&
          distance(state, settler.pos, e.pos) <= 6,
      );
      if (!dangerNear) continue;
      const escort = spareAttackers
        .filter((e) => !escortTargetByUnit.has(e.id) && distance(state, e.pos, settler.pos) <= 4)
        .sort((a, b) => distance(state, a.pos, settler.pos) - distance(state, b.pos, settler.pos))[0];
      if (escort) escortTargetByUnit.set(escort.id, settler.pos);
    }
    const fieldTroops = spareAttackers.filter(u => !escortTargetByUnit.has(u.id) &&
      !threatenedCities.some(city => distance(state, u.pos, city.pos) <= 4));
    // Keep three troops for a land assault. Troops staging for war or invading by sea stay together.
    const canDetach = !activeOp || (activeOp.kind === 'assault' && activeOp.phase === 'attacking' && fieldTroops.length > 3);
    const blockade = !options?.tacticalOnly && canDetach
      ? selectResourceBlockade(state, state.civs[state.activeCivIndex]!, fieldTroops, threatMap, activeOp?.targetCivId)
      : undefined;
    const hasOtherDefender = (guard: Unit) => own().some(other =>
      other.id !== guard.id && !other.transportId && same(other.pos, guard.pos) && UNITS_BY_ID[other.typeId]!.attack > 0);
    const orderedUnits = own().sort(
      (a, b) => tacticalActionOrder(a) - tacticalActionOrder(b) || a.id.localeCompare(b.id),
    );
    for (const u of orderedUnits) {
      const liveU = state.units[u.id];
      if (!liveU || !liveU.movesLeft || liveU.transportId || reserved.has(liveU.id)) continue;
      if (UNITS_BY_ID[liveU.typeId]?.canFoundCity) {
        const site = settleSite(state, liveU.pos, civId);
        if (site) {
          if (!same(site, liveU.pos)) {
            const march = moveToward(state, liveU, site);
            if (march && (march.type !== 'MOVE_UNIT' || tileThreat(march.path[march.path.length - 1]!) === 0)) {
              issue(march);
            }
          }
          if (same(state.units[u.id]!.pos, site) && canSettleHere(site))
            issue({ type: 'FOUND_CITY', settlerId: u.id });
        } else {
          // Home landmass full: walk toward an open transport to colonize overseas.
          const openTransport = own()
            .filter(
              (ship) =>
                !ship.transportId &&
                ship.cargoUnitIds.length < (UNITS_BY_ID[ship.typeId]?.cargoCapacity ?? 0),
            )
            .sort((a, b) => distance(state, liveU.pos, a.pos) - distance(state, liveU.pos, b.pos))[0];
          if (openTransport) {
            const dock = getNeighbors8(openTransport.pos, state.map.width, state.map.height)
              .filter((p) => TERRAIN_BY_ID[tileAt(state, p).terrain]?.domain === 'land')
              .sort((a, b) => distance(state, liveU.pos, a) - distance(state, liveU.pos, b))[0];
            if (dock) {
              const march = moveToward(state, liveU, dock);
              if (march) issue(march);
              const moved = state.units[u.id];
              const liveShip = state.units[openTransport.id];
              if (moved && liveShip && canEmbark(state, moved, liveShip)) {
                issue({ type: 'EMBARK', unitId: moved.id, shipId: liveShip.id });
              }
            }
          }
        }
        continue;
      }
      if (UNITS_BY_ID[liveU.typeId]?.canAutoExplore) {
        if (!liveU.autoExplore) issue({ type: 'SET_AUTO_EXPLORE', unitId: liveU.id, enabled: true });
        continue;
      }
      const unitDef = UNITS_BY_ID[liveU.typeId]!;
      // The original guard can sortie with cover. Its last replacement must then hold the city.
      if (unitDef.attack > 0 && !cityGuards.has(liveU.id) &&
          ownCities.some(city => same(city.pos, liveU.pos)) && !hasOtherDefender(liveU)) {
        cityGuards.add(liveU.id);
      }
      // Tactical retreat: pull heavily wounded land units out of enemy threat range toward friendly territory.
      const retreatThreshold = Math.floor(liveU.maxHp * (liveU.veteranTier > 0 ? 0.55 : 0.4));
      if (
        unitDef.domain === 'land' &&
        unitDef.attack > 0 &&
        liveU.hp <= retreatThreshold &&
        !cityGuards.has(liveU.id) &&
        !liveU.cargoUnitIds.length &&
        tileThreat(liveU.pos) > 0 &&
        !enemyCityList.some((c) => distance(state, liveU.pos, c.pos) <= 1)
      ) {
        const retMap = getReachableTiles(state, liveU.id);
        const nearestHome = [...ownCities].sort(
          (a, b) => distance(state, liveU.pos, a.pos) - distance(state, liveU.pos, b.pos),
        )[0];
        const safeTile = [...retMap.values()]
          .filter(
            (t) =>
              !t.isAttackTarget &&
              !t.isSwap &&
              TERRAIN_BY_ID[tileAt(state, t.coord).terrain]?.domain === 'land' &&
              tileThreat(t.coord) < tileThreat(liveU.pos),
          )
          .sort(
            (a, b) =>
              tileThreat(a.coord) - tileThreat(b.coord) ||
              (nearestHome
                ? distance(state, a.coord, nearestHome.pos) - distance(state, b.coord, nearestHome.pos)
                : 0),
          )[0];
        if (safeTile) {
          const p = reachablePath(retMap, safeTile.coord);
          if (p.length) {
            issue({ type: 'MOVE_UNIT', unitId: liveU.id, path: p });
            const retreated = state.units[liveU.id];
            if (retreated && retreated.movesLeft > 0 && tileThreat(retreated.pos) === 0) {
              issue({ type: 'REST_UNIT', unitId: retreated.id });
            }
            continue;
          }
        }
      }
      if (
        unitDef.attack > 0 &&
        liveU.hp <= Math.floor(liveU.maxHp / 2) &&
        !cityGuards.has(liveU.id) &&
        !liveU.cargoUnitIds.length &&
        !enemyCityList.some((c) => distance(state, liveU.pos, c.pos) <= 1) &&
        !Object.values(state.units).some(
          (e) =>
            !e.transportId &&
            atWar(state, civId, e.ownerCivId) &&
            isVisible(state, e.pos) &&
            distance(state, liveU.pos, e.pos) <= 2,
        )
      ) {
        issue({ type: 'REST_UNIT', unitId: liveU.id });
        continue;
      }
      const beforeAttacks = state;
      const initialReach = getReachableTiles(state, liveU.id);
      const currentReach = () => state === beforeAttacks ? initialReach : getReachableTiles(state, liveU.id);
      const maxAttacks = unitDef.attacksPerTurn ?? 1;
      const runAttacks = (shotsOnly = false) => {
        let didAttack = false;
        for (let strike = 0; strike < maxAttacks; strike++) {
          const cur = state.units[u.id];
          if (!cur || !cur.movesLeft || (cur.attacksUsed ?? 0) >= maxAttacks) break;
          const atkMap = currentReach();
          const mustHold = cityGuards.has(cur.id) &&
            (victorySites.some(city => same(cur.pos, city.pos)) || !hasOtherDefender(cur));
          const attacks = [...atkMap.values()]
            .filter((t) => t.isAttackTarget && isVisible(state, t.coord) && (!mustHold || t.shot) && (!shotsOnly || t.shot))
            .map((t) => {
              const preview = previewCombat(state, cur.id, t.coord);
              const defender = preview?.defenderId ? state.units[preview.defenderId] : undefined;
              const owner =
                defender?.ownerCivId ??
                preview?.siteOwnerId;
              const priority = !defender
                ? 5
                : (UNITS_BY_ID[defender.typeId]?.canFoundCity ||
                    (UNITS_BY_ID[defender.typeId]?.cityAttackBonus ?? 0) > 0)
                  ? 4
                  : defender.isArmy && defender.hp < defender.maxHp
                    ? 3
                    : 2;
              const hasSiegeSupport =
                enemyCityList.some((c) => same(c.pos, t.coord)) ||
                own().filter((f) => !f.transportId && UNITS_BY_ID[f.typeId]!.attack > 0 && distance(state, f.pos, t.coord) <= 2).length >= 2;
              const threshold = (leader.personality.style === 'Aggressive' ? 50 : 62) - (hasSiegeSupport ? 10 : 0);
              // Focus-fire bonus: prefer finishing off already-wounded enemies.
              const woundedBonus = defender
                ? defender.hp <= 2
                  ? 25
                  : Math.round((1 - defender.hp / Math.max(1, defender.maxHp)) * 18)
                : 0;
              return {
                t,
                prob: preview?.shot?.hitProbability ?? preview?.winProbability ?? 0,
                woundedBonus,
                priority,
                threshold,
                hostile: owner && atWar(state, civId, owner),
              };
            })
            .filter((a) => a.hostile && (a.t.shot || a.prob >= a.threshold))
            .sort((a, b) => b.priority - a.priority || (b.prob + b.woundedBonus) - (a.prob + a.woundedBonus));
          let struck = false;
          for (const { t } of attacks) {
            const live = state.units[u.id];
            if (!live?.movesLeft || (live.attacksUsed ?? 0) >= maxAttacks) break;
            if (!t.shot && distance(state, live.pos, t.coord) > 1) {
              const approach = reachablePath(atkMap, t.coord).slice(0, -1);
              if (approach?.length) issue({ type: 'MOVE_UNIT', unitId: u.id, path: approach });
            }
            const now = state.units[u.id];
            if (now && now.movesLeft && (now.attacksUsed ?? 0) < maxAttacks && (t.shot || distance(state, now.pos, t.coord) === 1)) {
              issue({ type: 'ATTACK_TILE', attackerId: u.id, target: t.coord });
              didAttack = true;
              struck = true;
              break;
            }
          }
          if (!struck) break;
        }
        return didAttack;
      };
      const attacked = runAttacks(false);
      if (attacked || !state.units[u.id]?.movesLeft) continue;
      const curUnit = state.units[u.id]!;
      const reachableMap = currentReach();
      const reachable = [...reachableMap.values()];
      const refit = unitUpgrade(state, curUnit);
      if (
        refit &&
        !isTransportDowngrade(curUnit, refit.target.id) &&
        tileAt(state, curUnit.pos).ownerCivId !== civId &&
        canFund(refit.costGold)
      ) {
        const home = reachable.filter(t => !t.isAttackTarget && !t.isSwap && tileAt(state,t.coord).ownerCivId === civId)
          .sort((a,b) => a.cost - b.cost).find(t => !unitUpgrade(state,{...curUnit, pos:t.coord})?.reason);
        if (home) {
          issue(moveToward(state, curUnit, home.coord, reachableMap));
          const ready = unitUpgrade(state,state.units[u.id]!);
          if (ready && !ready.reason) issue({type:'UPGRADE_UNIT',unitId:u.id,targetTypeId:ready.target.id});
          continue;
        }
      }
      // Keep the reserved city guard fortified in its city rather than abandoning it.
      if (cityGuards.has(u.id)) {
        if (!curUnit.fortified && curUnit.movesLeft > 0) issue({ type: 'FORTIFY_UNIT', unitId: u.id });
        continue;
      }
      const targets = unitDef.attack === 0 ? [] : Object.values(state.cities).filter(
        (c) =>
          atWar(state, civId, c.ownerCivId) &&
          knowsCity(state.civs[state.activeCivIndex]!, c, state.map.width),
      );
      // Loaded transports sail directly toward enemy coastal anchors (or explored unsettled coast for Settlers).
      if ((unitDef.cargoCapacity ?? 0) > 0 && curUnit.cargoUnitIds.length > 0) {
        const carriesSettler = curUnit.cargoUnitIds.some((pid) => UNITS_BY_ID[state.units[pid]?.typeId ?? '']?.canFoundCity);
        let anchor: GridCoord | undefined;
        if (carriesSettler) {
          const activeCiv = state.civs[state.activeCivIndex]!;
          const unlocked = activeCiv.unlockedTechs;
          const knownCities = Object.values(state.cities).filter(c => knowsCity(activeCiv, c, state.map.width));
          let bestDist = Infinity;
          for (const t of state.map.tiles) {
            if (
              TERRAIN_BY_ID[t.terrain]?.domain !== 'naval' ||
              !hasBit(activeCiv.exploredBitset, getTileIndex(t.x, t.y, state.map.width)) ||
              getTileMoveCost(t, unitDef, unlocked) === null
            )
              continue;
            const hasUnsettledShore = getNeighbors8(t, state.map.width, state.map.height)
              .some(n => knownSettlementLand(state, activeCiv, n, knownCities));
            if (!hasUnsettledShore) continue;
            const d = distance(state, curUnit.pos, t);
            if (d < bestDist) {
              bestDist = d;
              anchor = { x: t.x, y: t.y };
            }
          }
        } else {
          const destCity = invasionCity() ??
            [...targets].sort((a, b) => distance(state, curUnit.pos, a.pos) - distance(state, curUnit.pos, b.pos))[0] ??
            [...ownCities].sort((a, b) => distance(state, curUnit.pos, a.pos) - distance(state, curUnit.pos, b.pos))[0];
          anchor = destCity ? nearestNavalAnchor(destCity.pos, unitDef, 6, true, curUnit.id) : undefined;
        }
        if (anchor) {
          if (same(curUnit.pos, anchor)) continue;
          const sail = moveToward(state, curUnit, anchor, reachableMap);
          if (sail) {
            issue(sail);
            const arrived = state.units[curUnit.id];
            const goal = invasionCity();
            const landAt = goal ? [goal] : targets;
            if (arrived) {
              let settlerLanded = false;
              for (const pid of [...arrived.cargoUnitIds]) {
                const passenger = state.units[pid];
                if (!passenger) continue;
                const shores = getNeighbors8(arrived.pos, state.map.width, state.map.height).filter((p) =>
                  canDisembark(state, passenger, p),
                );
                if (!shores.length) continue;
                if (UNITS_BY_ID[passenger.typeId]?.canFoundCity) {
                  const settlerLand = shores.find(canSettleHere);
                  if (settlerLand) {
                    issue({ type: 'DISEMBARK', unitId: passenger.id, target: settlerLand });
                    settlerLanded = true;
                  }
                } else if (settlerLanded || landAt.some((c) => distance(state, arrived.pos, c.pos) <= 6)) {
                  const landing = landAt.length
                    ? shores.sort(
                        (a, b) =>
                          Math.min(...landAt.map((c) => distance(state, a, c.pos))) -
                          Math.min(...landAt.map((c) => distance(state, b, c.pos))),
                      )[0]!
                    : shores[0]!;
                  issue({ type: 'DISEMBARK', unitId: passenger.id, target: landing });
                }
              }
            }
            continue;
          }
          if (distance(state, curUnit.pos, anchor) <= 1) continue;
        }
      }
      // Empty transports sail toward coastal tiles near stranded overseas attackers or stranded Settlers.
      if ((unitDef.cargoCapacity ?? 0) > 0 && curUnit.cargoUnitIds.length === 0) {
        const stranded = own()
          .filter((sUnit) => {
            if (sUnit.transportId || cityGuards.has(sUnit.id) || reserved.has(sUnit.id)) return false;
            if (UNITS_BY_ID[sUnit.typeId]?.canFoundCity) return !settleSite(state, sUnit.pos, civId);
            return (
              targets.length > 0 &&
              UNITS_BY_ID[sUnit.typeId]!.domain === 'land' &&
              UNITS_BY_ID[sUnit.typeId]!.attack > 0 &&
              isOverlandUnreachable(sUnit)
            );
          })
          .sort((a, b) => distance(state, curUnit.pos, a.pos) - distance(state, curUnit.pos, b.pos))[0];
        const pickup = stranded ? nearestNavalAnchor(stranded.pos, unitDef, 6, true, curUnit.id) : undefined;
        if (pickup) {
          if (same(curUnit.pos, pickup)) continue;
          const sail = moveToward(state, curUnit, pickup, reachableMap);
          if (sail) {
            issue(sail);
            continue;
          }
          if (distance(state, curUnit.pos, pickup) <= 1) continue;
        }
      }
      // Cruisers with coastal support hold station adjacent to wartime coastal enemy cities.
      if (unitDef.coastalSupport && targets.length > 0) {
        const coastalEnemy = targets
          .filter((c) =>
            getNeighbors8(c.pos, state.map.width, state.map.height).some(
              (n) => TERRAIN_BY_ID[tileAt(state, n).terrain]?.domain === 'naval',
            ),
          )
          .sort((a, b) => distance(state, curUnit.pos, a.pos) - distance(state, curUnit.pos, b.pos))[0];
        const supportTile = coastalEnemy ? nearestNavalAnchor(coastalEnemy.pos, unitDef, 1, false, curUnit.id) : undefined;
        if (supportTile) {
          if (same(curUnit.pos, supportTile)) continue;
          const sail = moveToward(state, curUnit, supportTile, reachableMap);
          if (sail) {
            issue(sail);
            continue;
          }
          if (distance(state, curUnit.pos, supportTile) <= 1) continue;
        }
      }
      // Ranged units step back from adjacent hostile melee threats when a safe range-2 tile exists.
      const rangedRange = unitDef.rangedShot?.range ?? 0;
      if (rangedRange >= 2 && unitDef.domain === 'land') {
        const adjMelee = Object.values(state.units).find(
          (e) =>
            !e.transportId &&
            atWar(state, civId, e.ownerCivId) &&
            isVisible(state, e.pos) &&
            UNITS_BY_ID[e.typeId]!.attack > 0 &&
            !UNITS_BY_ID[e.typeId]!.rangedShot &&
            distance(state, curUnit.pos, e.pos) === 1,
        );
        if (adjMelee) {
          const kite = reachable
            .filter(
              (t) =>
                !t.isAttackTarget &&
                !t.isSwap &&
                TERRAIN_BY_ID[tileAt(state, t.coord).terrain]?.domain === 'land' &&
                distance(state, t.coord, adjMelee.pos) === rangedRange,
            )
            .sort((a, b) => tileThreat(a.coord) - tileThreat(b.coord) || a.cost - b.cost)[0];
          if (kite) {
            const p = reachablePath(reachableMap, kite.coord);
            if (p.length) {
              issue({ type: 'MOVE_UNIT', unitId: curUnit.id, path: p });
              runAttacks(true);
              continue;
            }
          }
        }
      }
      // Settler escort: shadow our Settler when hostiles are nearby (hold station once adjacent).
      const escortPos = escortTargetByUnit.get(curUnit.id);
      if (escortPos) {
        if (distance(state, curUnit.pos, escortPos) > 1) {
          const escortMove = moveToward(state, curUnit, escortPos, reachableMap);
          if (escortMove) {
            issue(escortMove);
            continue;
          }
        } else {
          if (
            !curUnit.fortified &&
            curUnit.movesLeft > 0 &&
            TERRAIN_BY_ID[tileAt(state, curUnit.pos).terrain]?.domain === 'land'
          ) {
            issue({ type: 'FORTIFY_UNIT', unitId: curUnit.id });
          }
          continue;
        }
      }
      // A spare regiment can hold an exposed supply while the other troops keep their roles.
      if (blockade?.unitId === curUnit.id) {
        if (same(curUnit.pos, blockade.target)) {
          if (!curUnit.fortified) issue({ type: 'FORTIFY_UNIT', unitId: curUnit.id });
          continue;
        }
        const observer = state.civs[state.activeCivIndex]!;
        const march = moveToward(state, curUnit, blockade.target, getReachableTiles(state, curUnit.id, undefined, observer), blockade.path);
        if (march) {
          issue(march);
          continue;
        }
      }
      // Staging phase: rally spare land attackers near the operation staging point before declaring war.
      if (
        activeOp?.phase === 'staging' &&
        unitDef.domain === 'land' &&
        unitDef.attack > 0 &&
        targets.length === 0
      ) {
        if (distance(state, curUnit.pos, activeOp.stagingPos) > 2) {
          const rally = moveToward(state, curUnit, activeOp.stagingPos, reachableMap);
          if (rally) {
            issue(rally);
            continue;
          }
        } else {
          if (
            !curUnit.fortified &&
            curUnit.movesLeft > 0 &&
            TERRAIN_BY_ID[tileAt(state, curUnit.pos).terrain]?.domain === 'land'
          ) {
            issue({ type: 'FORTIFY_UNIT', unitId: curUnit.id });
          }
          continue;
        }
      }
      // Offensive land and air units use A* pathfinding toward the operation target, enemy cities, or barbarian camps.
      const campTarget =
        unitDef.domain === 'land' &&
        unitDef.attack > 0 &&
        (targets.length === 0 || leader.effects.convertCamps)
          ? state.map.tiles
              .filter(
                (t) =>
                  t.hasBarbarianCamp &&
                  hasBit(
                    state.civs[state.activeCivIndex]!.exploredBitset,
                    getTileIndex(t.x, t.y, state.map.width),
                  ) &&
                  (leader.effects.convertCamps || ownCities.some((c) => distance(state, c.pos, t) <= 6)),
              )
              .sort((a, b) => distance(state, curUnit.pos, a) - distance(state, curUnit.pos, b))[0]
          : undefined;
      if ((unitDef.domain === 'land' || unitDef.domain === 'air') && (targets.length > 0 || campTarget)) {
        const opCity =
          activeOp?.phase === 'attacking'
            ? targets.find((c) => c.id === activeOp.targetCityId)
            : undefined;
        const primaryPos =
          opCity?.pos ??
          (targets.length > 0
            ? [...targets].sort((a, b) => distance(state, curUnit.pos, a.pos) - distance(state, curUnit.pos, b.pos))[0]!.pos
            : { x: campTarget!.x, y: campTarget!.y });
        if (rangedRange >= 2 && distance(state, curUnit.pos, primaryPos) === rangedRange) {
          continue;
        }
        const directPath = findPath(state, curUnit.id, primaryPos);
        if (directPath?.path.length) {
          const move = moveToward(state, curUnit, primaryPos, reachableMap, directPath.path);
          if (move) {
            // Keep ranged units from stepping to distance 1 of a target city when they can hold at range 2.
            if (rangedRange >= 2 && move.type === 'MOVE_UNIT') {
              const dest = move.path[move.path.length - 1]!;
              if (distance(state, dest, primaryPos) < rangedRange) {
                const hold = reachable
                  .filter(
                    (t) =>
                      !t.isAttackTarget &&
                      !t.isSwap &&
                      distance(state, t.coord, primaryPos) === rangedRange,
                  )
                  .sort((a, b) => tileThreat(a.coord) - tileThreat(b.coord) || a.cost - b.cost)[0];
                if (hold) {
                  const p = reachablePath(reachableMap, hold.coord);
                  if (p.length) {
                    issue({ type: 'MOVE_UNIT', unitId: curUnit.id, path: p });
                    runAttacks(true);
                  }
                }
                continue;
              }
            }
            issue(move);
            if (rangedRange >= 2) runAttacks(true);
            continue;
          }
          // Already adjacent to the siege target or blocked at a 1UPT choke: hold position instead of wandering away.
          if (distance(state, curUnit.pos, primaryPos) <= 2) {
            if (
              !curUnit.fortified &&
              curUnit.movesLeft > 0 &&
              unitDef.domain === 'land' &&
              TERRAIN_BY_ID[tileAt(state, curUnit.pos).terrain]?.domain === 'land'
            ) {
              issue({ type: 'FORTIFY_UNIT', unitId: curUnit.id });
            }
            continue;
          }
        } else if (unitDef.domain === 'land' && targets.length > 0) {
          // Overseas target: move toward a friendly transport with available cargo space.
          const openTransport = own()
            .filter(
              (ship) =>
                !ship.transportId &&
                ship.cargoUnitIds.length < (UNITS_BY_ID[ship.typeId]?.cargoCapacity ?? 0),
            )
            .sort((a, b) => distance(state, curUnit.pos, a.pos) - distance(state, curUnit.pos, b.pos))[0];
          if (openTransport) {
            const dock =
              getNeighbors8(openTransport.pos, state.map.width, state.map.height)
                .filter((p) => TERRAIN_BY_ID[tileAt(state, p).terrain]?.domain === 'land')
                .sort((a, b) => distance(state, curUnit.pos, a) - distance(state, curUnit.pos, b))[0] ??
              ownCities
                .filter((c) =>
                  getNeighbors8(c.pos, state.map.width, state.map.height).some(
                    (n) => TERRAIN_BY_ID[tileAt(state, n).terrain]?.domain === 'naval',
                  ),
                )
                .sort((a, b) => distance(state, curUnit.pos, a.pos) - distance(state, curUnit.pos, b.pos))[0]?.pos;
            if (dock) {
              const march = moveToward(state, curUnit, dock, reachableMap);
              if (march) {
                issue(march);
                const moved = state.units[curUnit.id];
                const liveShip = state.units[openTransport.id];
                if (moved && liveShip && canEmbark(state, moved, liveShip)) {
                  issue({ type: 'EMBARK', unitId: moved.id, shipId: liveShip.id });
                }
                continue;
              }
            }
          }
        }
      }
      const candidates = reachable
        .filter((t) => !t.isAttackTarget && !t.isSwap)
        .map((t) => {
          const tile = tileAt(state, t.coord);
          const unseen = getNeighbors8(t.coord, state.map.width, state.map.height).filter(
            (n) =>
              !hasBit(
                state.civs[state.activeCivIndex]!.exploredBitset,
                getTileIndex(n.x, n.y, state.map.width),
              ),
          ).length;
          const strategic =
            visibleStrategicDeposit(state, state.civs[state.activeCivIndex]!, tile) &&
            tile.connectedResource &&
            tile.ownerCivId &&
            atWar(state, civId, tile.ownerCivId);
          const advance = targets.some(
            (c) => distance(state, t.coord, c.pos) < distance(state, curUnit.pos, c.pos),
          );
          const waterPenalty =
            unitDef.domain === 'land' && TERRAIN_BY_ID[tile.terrain]?.domain === 'naval' ? -8 : 0;
          const score =
            (strategic ? 12 : 0) +
            (tile.hasRuins || tile.hasVillage ? 10 : 0) +
            (advance ? 5 : 0) +
            unseen +
            waterPenalty;
          return { score, t };
        });
      const best = Math.max(...candidates.map((c) => c.score));
      const orders = candidates
        .filter((c) => c.score === best)
        .map(({ t, score }) => ({
          score,
          cmd: { type: 'MOVE_UNIT' as const, unitId: u.id, path: reachablePath(reachableMap, t.coord) },
        }))
        .filter((c) => c.cmd.path.length);
      issue(choose(orders));
    }
  }
  issue({ type: 'END_TURN', civId });
  return { nextState: real, events };
}
