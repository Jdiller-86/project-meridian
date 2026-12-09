// Node-only benchmark harness. Typechecked by tsconfig.bench.json (not the browser package config).
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CAMPAIGN_MAP_SIZES, CIV_LIST, CIVS_BY_ID, GOVERNMENTS, TECHS_BY_ID, UNITS_BY_ID, type VictoryPath } from '@meridian/content';
import {
  affordableDefender,
  applyCommand,
  atWar,
  buildThreatMap,
  canFormAlliance,
  canLaunch,
  capitalsRequired,
  caravanDestinations,
  chebyshevDistance,
  courtActionBlock,
  createInitialGameState,
  foundingSiteBlock,
  getAvailableBuilds,
  getAvailableTechs,
  getTileIndex,
  getReachableTiles,
  growthPlots,
  hasBit,
  hasWorldBank,
  isEliminated,
  standingBreakdown,
  knowsCity,
  peaceBlock,
  offerBlock,
  hasActiveTruce,
  originalCapitalIds,
  assessDeal,
  assessPeace,
  branchBlock,
  branchPrice,
  branchState,
  civPower,
  economicClock,
  embargoBlock,
  livingRivals,
  productionGoldPrice,
  projectedFinish,
  reachablePath,
  relation,
  restoreGameState,
  victoryPathScores,
  runAiTurn,
  settleSite,
  victoryProjectOrder,
  unitUpgradeRoster,
  validateDealTerms,
  DEFAULT_STARTING_FORCES,
  MODULES,
  type Difficulty,
  type GameState,
  type PlayerCommand,
  type SimEvent,
  type WorldType,
  governmentBlock,
} from './src/index.js';
import { ARCHIPELAGO_OUTCOME_TARGETS, evaluateBehaviorTargets, evaluateHumanRelations, evaluateOutcomeTargets, HUMAN_RELATION_TARGETS, MAP_OUTCOME_TARGETS } from './src/simulation/outcomeTargets.js';
import { rotatedRoster } from './bench/rotation.js';
import { applyStartPolicy, startPolicyFor } from './bench/startPolicy.js';
import { garrisonStrength } from './bench/cityDefense.js';
import { meanStanding, STANDING_METRICS, STANDING_TURNS, standingAt, type Standing } from './bench/standing.js';

const { values } = parseArgs({
  args: process.argv.slice(2),
  options: {
    games: { type: 'string', default: '50' },
    turns: { type: 'string', default: '200' },
    difficulty: { type: 'string', default: 'Prince' },
    civs: { type: 'string', default: '6' },
    size: { type: 'string', default: '' },
    world: { type: 'string', default: 'Continents' },
    player: { type: 'string', default: 'rome' },
    proxy: { type: 'string', default: 'none' },
    suite: { type: 'string', default: '' },
    rotate: { type: 'boolean', default: false },
    // A/B: alternate AI seats play the legacy victory-path choice; wins are reported per policy.
    ab: { type: 'boolean', default: false },
    // Every computer seat plays the legacy victory-path choice (the baseline for A/B comparisons).
    legacy: { type: 'boolean', default: false },
    jobs: { type: 'string', default: '' },
    worker: { type: 'string', default: '' },
    /** Folder of exported .meridian.json saves for --suite calibrate. */
    saves: { type: 'string', default: '' },
    /** First seed. Gates use 2026; tuning should be confirmed on a second range so it is not fitted to one set of maps. */
    seed: { type: 'string', default: '2026' },
    /** Output economic victory funnel instrumentation (Standing rates, milestones, charter, branches, loss reasons). */
    funnel: { type: 'boolean', default: false },
  },
});
type ProxyStyle = 'none' | 'rusher' | 'economist' | 'scholar' | 'balanced' | 'exploiter' | 'adaptive';
const games = Number(values.games),
  turns = Number(values.turns),
  civCount = Number(values.civs);
if (values.rotate && civCount !== 6)
  throw new Error('--rotate permutes all six civilizations; pass --civs 6 or drop --rotate');
const size = values.size === 'Standard' ? CAMPAIGN_MAP_SIZES.Standard : Number(values.size);
const width = values.size ? size : 44;
const height = values.size ? size : 28;
const difficulty = values.difficulty as Difficulty;
const worldType = values.world as WorldType;
const playerCiv = values.player;
const proxy = values.proxy as ProxyStyle;
const suite = values.suite;
const rotate = values.rotate;
assert(
  Number.isSafeInteger(games) && games > 0 && Number.isSafeInteger(turns) && turns > 0,
  'Expected positive integer games and turns',
);

// Exploit-seeking human proxy for civs[0]: plays opportunistically like a real player
// rather than symmetrically like the AI.
// How the AI treats the human seat, for decisions about play against real players.
const humanRelations = { warsOnHuman: 0, humanWars: 0, tributeDemands: 0, tributePaid: 0, peaceRefusedTurns: 0,
  peaceSigned: 0, peaceBought: 0, pactWars: 0, citiesLost: 0, citiesTaken: 0 };
const FOCUSED_PATHS: Partial<Record<ProxyStyle, VictoryPath>> = { economist: 'economic', scholar: 'tech', balanced: 'cultural', rusher: 'domination' };
const PEACEFUL_PATHS = ['tech', 'cultural', 'economic'] as const;
/**
 * A real player reads their civilization and the map before choosing how to win, and changes course
 * when a path closes. The adaptive proxy does the same with the computer's own path scores, limited
 * to the peaceful paths, and keeps its path unless another is clearly better (the AI's 0.12 margin).
 */
function adaptivePath(state: GameState): VictoryPath {
  const civ = state.civs[state.activeCivIndex]!;
  const scores = victoryPathScores(state, civ);
  const leader = PEACEFUL_PATHS.reduce((best, path) => (scores[path] > scores[best] ? path : best), PEACEFUL_PATHS[0]);
  const committed = civ.aiVictoryPath;
  return committed && committed !== 'domination' && scores[committed] >= scores[leader] - 0.12 ? committed : leader;
}
function runHumanProxyTurn(initial: GameState, requested: Exclude<ProxyStyle, 'none'>) {
  // The exploiter plays the balanced game but leans on every known abuse:
  // war-then-peace cycling, ignoring upkeep and festival spam.
  const exploit = requested === 'exploiter';
  const style = exploit || requested === 'adaptive' ? 'balanced' : requested;
  let state = initial;
  const events: SimEvent[] = [];
  const rejectedOrders: { commandType: string; reason: string }[] = [];
  const civId = state.civs[state.activeCivIndex]!.id;
  const issue = (cmd: PlayerCommand) => {
    const res = applyCommand(state, cmd);
    const rejected = res.events.find((e) => e.type === 'COMMAND_REJECTED');
    if (rejected) {
      rejectedOrders.push({ commandType: rejected.commandType, reason: rejected.reason });
      return;
    }
    state = res.nextState;
    events.push(...res.events);
  };
  const civ = () => state.civs[state.activeCivIndex]!;

  // Founding opens the player's production panel before they end the turn.
  if (state.turn === 1 && !Object.values(state.cities).some(city => city.ownerCivId === civId)) {
    const founder = Object.values(state.units).find(unit => unit.ownerCivId === civId && UNITS_BY_ID[unit.typeId]?.canFoundCity);
    if (founder) {
      const tile = state.map.tiles[getTileIndex(founder.pos.x, founder.pos.y, state.map.width)]!;
      if (!foundingSiteBlock(tile, civId, Object.values(state.cities), state.map.width)) {
        issue({ type: 'FOUND_CITY', settlerId: founder.id });
      }
    }
  }

  // A focused player commits to one victory path and otherwise runs its empire as
  // competently as a computer court. Only the exploiter follows a legacy script.
  const focus = requested === 'adaptive' ? adaptivePath(state) : !exploit ? FOCUSED_PATHS[style] : undefined;
  // 1. Government, spaceship launch, and tech beeline by archetype
  if (!focus) {
  const govPriority = style === 'economist' ? 'gold' : style === 'scholar' ? 'science' : 'production';
  const govPath = style === 'economist' ? 'economic' : style === 'scholar' ? 'tech' : 'domination';
  const newestGov = (fits: (g: (typeof GOVERNMENTS)[number]) => boolean) =>
    GOVERNMENTS.filter((g) => fits(g) && civ().unlockedTechs.includes(g.civic)).sort((a, b) => b.era - a.era)[0];
  const bestGov = newestGov((g) => g.perk?.path === govPath) ?? newestGov((g) => g.yieldType === govPriority);
  if (bestGov && !governmentBlock(state, civ(), bestGov.id)) {
    issue({ type: 'ADOPT_GOVERNMENT', civId, governmentId: bestGov.id });
  }
  if (style === 'scholar' && canLaunch(state, civ())) {
    issue({ type: 'LAUNCH_SPACESHIP', civId });
  }
  if (!civ().activeTechId) {
    const unlocked = civ().unlockedTechs;
    const goal =
      style === 'rusher'
        ? ['bronze_working', 'iron_working', 'mathematics', 'chivalry', 'gunpowder', 'rifling', 'combustion', 'mass_production'].find(
            (id) => !unlocked.includes(id),
          ) ?? 'space_flight'
        : style === 'economist'
          ? ['currency', 'banking', 'economics', 'industrialization', 'railroads'].find(
              (id) => !unlocked.includes(id),
            ) ?? 'space_flight'
          : style === 'scholar'
            ? ['writing', 'university', 'rocketry', 'computers', 'space_flight'].find(
                (id) => !unlocked.includes(id),
              ) ?? 'space_flight'
            : ['democracy', 'radio', 'space_flight'].find((id) => !unlocked.includes(id)) ?? 'space_flight';
    const onPath = new Set<string>();
    const visit = (id: string) => {
      if (onPath.has(id) || unlocked.includes(id)) return;
      onPath.add(id);
      TECHS_BY_ID[id]?.prerequisites.forEach(visit);
    };
    visit(goal);
    const avail = getAvailableTechs(state, civId);
    const pick =
      avail.filter((t) => onPath.has(t.id)).sort((a, b) => a.cost - b.cost)[0] ??
      avail.sort((a, b) => a.cost - b.cost)[0];
    if (pick) issue({ type: 'SELECT_TECH', civId, techId: pick.id });
  }
  }

  // 2. Answer incoming AI proposals using an explicit human policy (no AI takeover).
  const myCityCount = Object.values(state.cities).filter((c) => c.ownerCivId === civId).length;
  for (const offer of [...(state.pendingOffers ?? [])].filter((o) => o.toCivId === civId)) {
    const sender = state.civs.find((c) => c.id === offer.fromCivId);
    if (!state.pendingOffers?.some((o) => o.id === offer.id) || !sender || isEliminated(state, sender)) continue;
    // A trade can go stale between proposal and response when either court
    // spends gold or loses a resource. Decline rather than submitting an
    // acceptance the rules must reject.
    const staleTrade = offerBlock(state, offer);
    const tribute = offer.kind === 'tribute' ? offer.terms?.request.gold ?? 0 : 0;
    const feared = civPower(state, offer.fromCivId) > civPower(state, civId) * 1.5;
    const accept =
      !staleTrade &&
      (offer.kind === 'tribute' ? tribute <= civ().gold && feared && style !== 'rusher' : offer.kind === 'peace'
        ? style !== 'rusher' || myCityCount <= 1
        : offer.kind === 'join_war'
          ? !!offer.aboutCivId && !atWar(state, civId, offer.aboutCivId) && style !== 'rusher' && style !== 'economist'
          : offer.kind === 'join_embargo'
            ? !!offer.aboutCivId && !embargoBlock(state, civId, offer.aboutCivId) && style !== 'rusher'
            : offer.kind === 'trade'
              ? (offer.terms?.offer.gold ?? 0) >= (offer.terms?.request.gold ?? 0) ||
                (offer.terms?.offer.resources.length ?? 0) > 0
              : style !== 'rusher');
    issue({ type: 'RESPOND_DIPLOMACY_OFFER', civId, offerId: offer.id, accept });
  }

  // 2. A human uses the diplomatic layer too. Delegations, alliances, and peace
  // offers keep peaceful archetypes focused on their victory condition.
  if (style !== 'rusher') {
    const hasPartner = () => state.civs.some(other => {
      if (other.id === civId || other.templateId === 'barbarians') return false;
      const pair = relation(state, civId, other.id);
      return pair.status === 'alliance' || (pair.friendshipUntil ?? 0) > state.turn;
    });
    for (const rival of state.civs) {
      if (rival.id === civId || rival.templateId === 'barbarians' || isEliminated(state, rival)) continue;
      const pair = relation(state, civId, rival.id);
      if (!pair.met) continue;
      if (pair.status === 'war') {
        // A court that is winning names a price; a human pays it when it is affordable.
        const terms = assessPeace(state, rival.id, civId);
        // An economic player with a chartered World Bank wants peace to open branches.
        const peaceBudget = style === 'scholar' ? civ().gold : civ().gold / 2;
        const gold = !terms.accept && terms.price <= peaceBudget ? terms.price : 0;
        const holdWar = exploit && state.turn - (pair.pastWarTurn ?? state.turn) < 5;
        if (!holdWar && !peaceBlock(state, civId, rival.id, gold)) {
          issue({ type: 'OFFER_PEACE', civId, targetCivId: rival.id, ...(gold > 0 && { gold }) });
          if (gold > 0) humanRelations.peaceBought++;
        } else if (!holdWar) humanRelations.peaceRefusedTurns++;
        continue;
      }
      if (pair.status !== 'peace') continue;
      if (exploit && (pair.friendshipUntil ?? 0) <= state.turn && (pair.truceUntil ?? 0) <= state.turn && !pair.treaty &&
          state.turn >= 30 && !state.civs.some(r => r.id !== civId && r.templateId !== 'barbarians' && atWar(state, civId, r.id)) &&
          Object.values(state.units).filter(u => u.ownerCivId === civId && UNITS_BY_ID[u.typeId]!.attack > 0).length >= 4) {
        issue({ type: 'DECLARE_WAR', civId, targetCivId: rival.id });
        continue;
      }
      if (!pair.delegations?.includes(civId) && civ().gold >= 10 &&
          !courtActionBlock(state, civId, rival.id, 'SEND_DELEGATION'))
        issue({ type: 'SEND_DELEGATION', civId, targetCivId: rival.id });
      if (canFormAlliance(state, civId, rival.id))
        issue({ type: 'OFFER_ALLIANCE', civId, targetCivId: rival.id });
      else if (!exploit && !courtActionBlock(state, civId, rival.id, 'DECLARE_FRIENDSHIP') && !hasPartner())
        issue({ type: 'DECLARE_FRIENDSHIP', civId, targetCivId: rival.id });
    }
  }

  if (focus) {
    const aiRes = runAiTurn(state, undefined, { plan: focus, peaceful: focus !== 'domination' });
    return { nextState: aiRes.nextState, events: [...events, ...aiRes.events], rejectedOrders };
  }

  // 3. Rusher declares war on ONE met rival at a time once it has >= 5 combat units
  if (style === 'rusher') {
    const capitals = originalCapitalIds(state).map(id => state.cities[id]).filter(c => c !== undefined);
    const rivals = state.civs.filter(r => r.id !== civId && r.templateId !== 'barbarians' && !isEliminated(state, r));
    const myPower = civPower(state, civId);
    for (const rival of rivals) {
      if (!atWar(state, civId, rival.id)) continue;
      const rivalHasCapital = capitals.some(c => c.ownerCivId === rival.id);
      const outmatched = myPower < civPower(state, rival.id) * 0.65;
      if ((!rivalHasCapital || outmatched) && !peaceBlock(state, civId, rival.id))
        issue({ type: 'OFFER_PEACE', civId, targetCivId: rival.id });
    }
    const alreadyFighting = rivals.some(r => atWar(state, civId, r.id));
    if (!alreadyFighting) {
      const bases = Object.values(state.cities).filter(c => c.ownerCivId === civId);
      const ready = Object.values(state.units).filter(u => {
        const type = UNITS_BY_ID[u.typeId]!;
        return u.ownerCivId === civId && type.domain === 'land' && type.attack > 0 &&
          !u.transportId && !u.resting && u.hp * 2 >= u.maxHp;
      });
      // The tactical mover reserves a city's strongest defender. Count only troops it can send.
      const guards = new Set<string>();
      const defense = (u: typeof ready[number]) => UNITS_BY_ID[u.typeId]!.defense * (u.isArmy ? 3 : 1);
      for (const base of bases) {
        const guard = ready.filter(u => u.pos.x === base.pos.x && u.pos.y === base.pos.y)
          .sort((a, b) => defense(b) - defense(a) || a.id.localeCompare(b.id))[0];
        if (guard) guards.add(guard.id);
      }
      const field = ready.filter(u => !guards.has(u.id));
      const distance = (city: typeof capitals[number]) => Math.min(...bases.map(base =>
        chebyshevDistance(base.pos, city.pos, state.map.width)));
      const objective = capitals.filter(city => {
        if (city.ownerCivId === civId || !knowsCity(civ(), city, state.map.width)) return false;
        const pair = relation(state, civId, city.ownerCivId);
        return pair.met && pair.status === 'peace' &&
          !hasActiveTruce(pair, state.turn) && (pair.friendshipUntil ?? 0) <= state.turn;
      }).sort((a, b) => distance(a) - distance(b))[0];
      if (objective && bases.length && field.length >= 5) {
        const front = bases.sort((a, b) => chebyshevDistance(a.pos, objective.pos, state.map.width) -
          chebyshevDistance(b.pos, objective.pos, state.map.width))[0]!;
        const distanceToFront = (u: typeof ready[number]) => Math.min(
          chebyshevDistance(u.pos, front.pos, state.map.width),
          chebyshevDistance(u.pos, objective.pos, state.map.width),
        );
        // Muster matching units onto the front city so they merge into Armies before invading.
        const countsByType = new Map<string, typeof field>();
        for (const u of field) {
          if (u.isArmy) continue;
          const list = countsByType.get(u.typeId) ?? [];
          list.push(u);
          countsByType.set(u.typeId, list);
        }
        const mergeGroup = [...countsByType.values()].find(g => g.length >= 3 && g.some(u => u.pos.x !== front.pos.x || u.pos.y !== front.pos.y));
        const staged = field.filter(u => distanceToFront(u) <= 3);
        const strongEnough = myPower >= civPower(state, objective.ownerCivId) * 0.9 || staged.some(u => u.isArmy);
        if (staged.length >= 4 && staged.some(u => !UNITS_BY_ID[u.typeId]!.rangedShot) && strongEnough) {
          issue({ type: 'DECLARE_WAR', civId, targetCivId: objective.ownerCivId });
        } else if (mergeGroup) {
          const toRally = mergeGroup.filter(u => !u.march && (u.pos.x !== front.pos.x || u.pos.y !== front.pos.y)).slice(0, 3);
          if (toRally.length) issue({ type: 'RALLY_UNITS', unitIds: toRally.map(u => u.id), target: front.pos });
        } else {
          const reserves = field.filter(u => distanceToFront(u) > 3 && !u.march)
            .sort((a, b) => distanceToFront(a) - distanceToFront(b)).slice(0, 5);
          if (reserves.length) issue({ type: 'RALLY_UNITS', unitIds: reserves.map(u => u.id), target: front.pos });
        }
      }
    }
  }

  // 3. City production + aggressive unit buying / victory focus by archetype
  const myCities = Object.values(state.cities).filter((c) => c.ownerCivId === civId);
  const myCombat = Object.values(state.units).filter((u) => u.ownerCivId === civId && UNITS_BY_ID[u.typeId]!.attack > 0);
  const myTransports = Object.values(state.units).filter((u) => u.ownerCivId === civId && (UNITS_BY_ID[u.typeId]?.cargoCapacity ?? 0) > 0);
  const mySettlers = Object.values(state.units).filter((u) => u.ownerCivId === civId && UNITS_BY_ID[u.typeId]?.canFoundCity);
  const fighting = state.civs.some(
    (r) => r.id !== civId && r.templateId !== 'barbarians' && !isEliminated(state, r) && atWar(state, civId, r.id),
  );
  const danger = buildThreatMap(state, civId);
  const visibleHostiles = Object.values(state.units).filter(u =>
    !u.transportId && UNITS_BY_ID[u.typeId]!.attack > 0 && atWar(state, civId, u.ownerCivId) &&
    hasBit(civ().visibleBitset, getTileIndex(u.pos.x, u.pos.y, state.map.width)));
  const victoryProjects = style === 'scholar' ? ['apollo_program', ...MODULES] : style === 'balanced' ? ['united_nations'] : style === 'economist' ? ['world_bank'] : [];
  for (const id of victoryProjects) {
    const order = victoryProjectOrder(state, civ(), id);
    if (order) issue(order);
  }
  const savingForBank = () => style === 'economist' && hasWorldBank(state, civId);
  if (style === 'economist' && hasWorldBank(state, civId)) {
    const targets = livingRivals(state, civId)
      .filter((r) => relation(state, civId, r.id).met && !branchState(state, civId, r.id))
      .map((r) => ({ rival: r, price: branchPrice(state, civId, r.id) }))
      .sort((a, b) => a.price - b.price);
    for (const { rival } of targets) {
      const pair = relation(state, civId, rival.id);
      if ((pair.embargoes?.[rival.id] ?? 0) > state.turn && pair.status !== 'war') {
        const liftTerms = {
          offer: { gold: Math.min(civ().gold, 200), resources: [] as import('./src/state/types.js').ResourceId[] },
          request: { gold: 0, resources: [] as import('./src/state/types.js').ResourceId[], liftEmbargo: true },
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
  for (const city of myCities) {
    while (state.cities[city.id]?.pendingImprovements) {
      const plot = growthPlots(state, state.cities[city.id]!).sort(
        (a, b) => b.extraCopies - a.extraCopies || (b.tile.resource ? 1 : 0) - (a.tile.resource ? 1 : 0),
      )[0];
      if (!plot) break;
      issue({ type: 'IMPROVE_TILE', cityId: city.id, tile: { x: plot.tile.x, y: plot.tile.y } });
    }
    const liveCity = state.cities[city.id]!;
    const curProj = liveCity.productionQueue[0];
    const tileIndex = getTileIndex(liveCity.pos.x, liveCity.pos.y, state.map.width);
    // Nearby troops are an advance warning for production and garrison planning.
    const cityThreat = visibleHostiles.some(u => chebyshevDistance(u.pos, liveCity.pos, state.map.width) <= 4);
    // Human city focus: food at pop 1, production for wonders/projects/local threat/rusher, trade for economist/scholar.
    const wantFocus =
      curProj?.kind === 'wonder' || curProj?.kind === 'project' || cityThreat || style === 'rusher'
        ? 'production'
        : liveCity.population === 1
          ? 'food'
          : (style === 'economist' || style === 'scholar') && liveCity.population >= 3
            ? 'trade'
            : 'balanced';
    if (wantFocus !== liveCity.focus) issue({ type: 'SET_CITY_FOCUS', cityId: city.id, focus: wantFocus });
    // Human rush-buy for core infrastructure (economist banks gold for the World Bank once reserve >= 4,000g).
    const savingBank = savingForBank();
    const immediateThreat = danger[tileIndex]!;
    if (immediateThreat) {
      const defense = garrisonStrength(state, liveCity);
      if (immediateThreat > defense) {
        const defender = affordableDefender(civ(), getAvailableBuilds(state, liveCity).units);
        if (defender) issue({ type: 'BUY_UNIT', cityId: city.id, unitTypeId: defender.id });
      }
    }
    const rushList =
      style === 'economist'
        ? ['granary', 'library', 'market', 'bank', 'factory']
        : ['library', 'market', 'bank', 'university', 'factory', 'research_lab', 'aqueduct', 'courthouse'];
    if (
      !savingBank &&
      curProj?.kind === 'building' &&
      liveCity.productionProgress > 0 &&
      rushList.includes(curProj.id)
    ) {
      const rushPrice = productionGoldPrice(civ(), curProj, liveCity.productionProgress);
      if (civ().gold >= rushPrice + 60) issue({ type: 'RUSH_BUY', cityId: city.id });
    }
    if ((liveCity.caravans ?? 0) > (liveCity.tradeRoutes?.length ?? 0)) {
      const routes = caravanDestinations(state, liveCity);
      const dest = routes.find((r) => r.city.ownerCivId !== civId) ?? routes[0];
      if (dest) issue({ type: 'SEND_CARAVAN', cityId: city.id, destinationId: dest.city.id });
    }
    const freshCity = state.cities[city.id]!;
    const builds = getAvailableBuilds(state, freshCity);
    if (style === 'rusher') {
      const wantRusherCities = Math.min(5, 2 + civ().era);
      if (myCities.length + mySettlers.length < wantRusherCities && freshCity.population >= 2 && !cityThreat &&
          builds.units.some((u) => u.id === 'settler') && settleSite(state, freshCity.pos, civId)) {
        if (!freshCity.productionQueue.length) {
          issue({ type: 'SET_PRODUCTION', cityId: city.id, kind: 'unit', id: 'settler' });
        }
        continue;
      }
      if (!freshCity.productionQueue.length && myCombat.length >= 6 && myTransports.length < 2) {
        const ship = builds.units
          .filter((u) => (u.cargoCapacity ?? 0) > 0)
          .sort((a, b) => (b.cargoCapacity ?? 0) - (a.cargoCapacity ?? 0))[0];
        if (ship) {
          issue({ type: 'SET_PRODUCTION', cityId: city.id, kind: 'unit', id: ship.id });
          continue;
        }
      }
      const mySiege = Object.values(state.units).filter(
        (u) => u.ownerCivId === civId && (UNITS_BY_ID[u.typeId]?.cityAttackBonus ?? 0) > 0,
      ).length;
      if ((fighting || myCombat.length >= 4) && mySiege < Math.min(2, myCities.length)) {
        const siege = builds.units
          .filter((u) => (u.cityAttackBonus ?? 0) > 0)
          .sort((a, b) => b.attack - a.attack)[0];
        if (siege) {
          if (!freshCity.productionQueue.length) issue({ type: 'SET_PRODUCTION', cityId: city.id, kind: 'unit', id: siege.id });
          continue;
        }
      }
      if (!freshCity.productionQueue.length) {
        const infra = (fighting
          ? ['city_walls', 'barracks', 'granary', 'library', 'workshop', 'factory', 'courthouse']
          : ['granary', 'library', 'barracks', 'workshop', 'market', 'university', 'factory', 'city_walls', 'courthouse'])
          .map((id) => builds.buildings.find((b) => b.id === id)).find(Boolean);
        if (infra && myCombat.length >= myCities.length * 2) {
          issue({ type: 'SET_PRODUCTION', cityId: city.id, kind: 'building', id: infra.id });
          continue;
        }
      }
      const bestAttacker = builds.units
        .filter((u) => u.attack > 0 && u.domain === 'land' && !u.canFoundCity)
        .sort((a, b) => b.attack - a.attack || b.defense - a.defense)[0];
      if (bestAttacker) {
        if (!freshCity.productionQueue.length) {
          issue({ type: 'SET_PRODUCTION', cityId: city.id, kind: 'unit', id: bestAttacker.id });
        }
        const price = productionGoldPrice(civ(), { kind: 'unit', id: bestAttacker.id }, 0);
        if (civ().gold >= price + 60 && myCombat.length < myCities.length * 4) {
          issue({ type: 'BUY_UNIT', cityId: city.id, unitTypeId: bestAttacker.id });
        }
      }
      continue;
    }
    const curItem = freshCity.productionQueue[0];
    if (style === 'economist') {
      const econWonder =
        builds.buildings.find(w => w.id === 'world_bank') ?? builds.buildings.find(w => w.id === 'trading_company');
      if (econWonder && curItem?.id !== 'world_bank') {
        if (curItem?.id !== econWonder.id) issue({ type: 'SET_PRODUCTION', cityId: city.id, kind: 'wonder', id: econWonder.id });
        continue;
      }
    }
    const festival = exploit && builds.buildings.find((p) => p.id === 'arts_festival');
    if (festival && curItem?.kind !== 'project' && curItem?.kind !== 'wonder') {
      issue({ type: 'SET_PRODUCTION', cityId: city.id, kind: 'project', id: festival.id });
      continue;
    }
    if (freshCity.productionQueue.length && curItem?.kind !== 'project') continue;
    // Non-rusher archetypes: pick focused human-like build orders, then delegate unit micro to runAiTurn.
    // A competent player expands as far as a computer court does: two cities plus one per era,
    // one more for an Expansionist civilization, while open sites remain.
    const wantCities = (CIVS_BY_ID[civ().templateId]!.personality.style === 'Expansionist' ? 3 : 2) + civ().era;
    // and keeps two defenders per city, more while an enemy is near or a war is on.
    const minGarrisons = cityThreat || fighting ? myCities.length * 2 + 2 : myCities.length * 2;
    const queuedSettlers = Object.values(state.cities).filter(
      (c) => c.ownerCivId === civId && c.productionQueue[0]?.id === 'settler',
    ).length;
    if (
      myCities.length + mySettlers.length + queuedSettlers < wantCities &&
      freshCity.population >= 2 &&
      !cityThreat &&
      builds.units.some((u) => u.id === 'settler') &&
      settleSite(state, freshCity.pos, civId)
    ) {
      issue({ type: 'SET_PRODUCTION', cityId: city.id, kind: 'unit', id: 'settler' });
      continue;
    }
    if (myCombat.length < minGarrisons) {
      const def = builds.units
        .filter((u) => u.defense > 0 && u.domain === 'land' && !u.canFoundCity)
        .sort((a, b) => b.defense - a.defense || b.attack - a.attack)[0];
      if (def) {
        issue({ type: 'SET_PRODUCTION', cityId: city.id, kind: 'unit', id: def.id });
        continue;
      }
    }
    const buildingPrefs = exploit ? builds.buildings.filter(b => b.kind === 'building').map(b => b.id) :
      style === 'economist'
        ? (savingBank ? ['market', 'bank', 'granary'] : ['granary', 'library', 'market', 'bank'])
        : style === 'scholar'
          ? ['granary', 'library', 'university', 'research_lab', 'factory', 'aqueduct', 'courthouse']
          : ['granary', 'temple', 'library', 'aqueduct', 'courthouse', 'broadcast_tower', 'university', 'market', 'city_walls'];
    const bPick = buildingPrefs.map((id) => builds.buildings.find((b) => b.id === id)).find(Boolean);
    if (bPick) {
      issue({ type: 'SET_PRODUCTION', cityId: city.id, kind: 'building', id: bPick.id });
      continue;
    }
    if (style === 'economist' && builds.buildings.some((b) => b.id === 'caravan')) {
      if (curItem?.id !== 'caravan') issue({ type: 'SET_PRODUCTION', cityId: city.id, kind: 'project', id: 'caravan' });
      continue;
    }
    if (curItem?.kind === 'project') continue;
    const projId = style === 'economist' ? 'trade_fair' : style === 'scholar' ? 'symposium' : 'arts_festival';
    const proj = builds.buildings.find((p) => p.id === projId);
    if (proj) {
      issue({ type: 'SET_PRODUCTION', cityId: city.id, kind: 'project', id: proj.id });
    }
  }
  // Upgrade units under human treasury policy (tacticalOnly never spends caller gold).
  if (!savingForBank()) {
    for (const order of unitUpgradeRoster(state, civId)) {
      if (style === 'economist' && !fighting && UNITS_BY_ID[order.unit.typeId]!.attack > 0 &&
          !danger[getTileIndex(order.unit.pos.x, order.unit.pos.y, state.map.width)]) continue;
      if (!order.reason && civ().gold >= order.costGold + 60) {
        issue({ type: 'UPGRADE_UNIT', unitId: order.unit.id, targetTypeId: order.target.id });
      }
    }
  }
  if (style !== 'rusher') {
    const aiRes = runAiTurn(state, undefined, { tacticalOnly: true });
    return { nextState: aiRes.nextState, events: [...events, ...aiRes.events], rejectedOrders };
  }

  // 4. Form Armies whenever 3 matching combat units share a tile, then delegate tactical movement & naval transport to runAiTurn
  const byTile = new Map<string, string[]>();
  for (const u of Object.values(state.units)) {
    if (u.ownerCivId !== civId || u.isArmy || u.transportId || UNITS_BY_ID[u.typeId]!.attack <= 0) continue;
    const k = `${u.pos.x},${u.pos.y}:${u.typeId}`;
    const list = byTile.get(k) ?? [];
    list.push(u.id);
    byTile.set(k, list);
  }
  for (const [k, ids] of byTile) {
    if (ids.length >= 3) {
      const [coords, unitTypeId] = k.split(':') as [string, string];
      const [x, y] = coords.split(',').map(Number) as [number, number];
      // Outside a friendly city an army needs the tile to itself; a human would
      // move the extra units off first rather than issue an order that fails.
      const inCity = Object.values(state.cities).some(c => c.ownerCivId === civId && c.pos.x === x && c.pos.y === y);
      const crowd = Object.values(state.units).filter(u => u.ownerCivId === civId && !u.transportId &&
        u.pos.x === x && u.pos.y === y && UNITS_BY_ID[u.typeId]!.attack > 0).length;
      if (!inCity && crowd > 3) continue;
      issue({ type: 'FORM_ARMY', tile: { x, y }, unitTypeId });
    }
  }
  const aiRes = runAiTurn(state, undefined, { tacticalOnly: true });
  return { nextState: aiRes.nextState, events: [...events, ...aiRes.events], rejectedOrders };
}
/** 95% Wilson interval for a win rate, so a cell's sampling noise is visible beside its result. */
function wilson(rate: number, n: number): [number, number] {
  const z = 1.96, d = 1 + (z * z) / n;
  const mid = (rate + (z * z) / (2 * n)) / d;
  const half = (z * Math.sqrt((rate * (1 - rate)) / n + (z * z) / (4 * n * n))) / d;
  return [+Math.max(0, mid - half).toFixed(2), +Math.min(1, mid + half).toFixed(2)];
}
function verify(state: GameState) {
  const ids = new Set(state.civs.map((c) => c.id));
  for (const c of state.civs) assert(Number.isFinite(c.gold) && c.gold >= 0);
  for (const city of Object.values(state.cities)) {
    assert(
      ids.has(city.ownerCivId) && city.loyalty >= 0 && city.loyalty <= 100 && city.population >= 1,
    );
  }
  const occupants = new Map<number, string>();
  for (const u of Object.values(state.units)) {
    assert(ids.has(u.ownerCivId) && u.hp > 0 && u.hp <= u.maxHp && u.movesLeft >= 0);
    assert(u.pos.x >= 0 && u.pos.x < state.map.width && u.pos.y >= 0 && u.pos.y < state.map.height);
    const i = u.pos.y * state.map.width + u.pos.x;
    assert(!occupants.has(i) || occupants.get(i) === u.ownerCivId, 'Mixed unit stack');
    occupants.set(i, u.ownerCivId);
  }
  for (const city of Object.values(state.cities)) {
    const occupant = occupants.get(city.pos.y * state.map.width + city.pos.x);
    assert(!occupant || occupant === city.ownerCivId, 'Hostile garrison in a city');
  }
  for (const t of state.map.tiles) {
    assert((t.ownerCityId ? state.cities[t.ownerCityId]?.ownerCivId : null) === t.ownerCivId);
    if (t.connectedResource) assert(t.resource && t.ownerCivId);
  }
}
type BatchConfig = {
  games: number;
  turns: number;
  width: number;
  height: number;
  civCount: number;
  difficulty: Difficulty;
  worldType: WorldType;
  playerCiv: string;
  proxy: ProxyStyle;
  rotate?: boolean;
  ab?: boolean;
  legacy?: boolean;
  quiet?: boolean;
  seedBase?: number;
  funnel?: boolean;
};
type Victory = { seed: number; turn: number; path: VictoryPath; human: boolean; seat: number; civId: string; civ: string; templateId: string; policy?: 'legacy' | 'adaptive' };
type RejectedSample = { seed: number; turn: number; commandType: string; reason: string };

function civScore(state: GameState, civId: string): number {
  const civ = state.civs.find((c) => c.id === civId);
  if (!civ) return 0;
  let cities = 0, pop = 0, wonders = 0;
  for (const c of Object.values(state.cities)) {
    if (c.ownerCivId !== civId) continue;
    cities++;
    pop += c.population;
    wonders += c.wonders?.length ?? 0;
  }
  return cities * 10 + pop * 2 + civ.unlockedTechs.length * 4 + civ.culturalMilestones * 5 +
    Math.floor(civ.gold / 200) + wonders * 15;
}

function projectedStandings(state: GameState): { civId: string; turns: number }[] {
  return state.civs
    .filter((c) => c.templateId !== 'barbarians' && !isEliminated(state, c))
    .map((c) => ({ civId: c.id, turns: Math.min(...Object.values(projectedFinish(state, c))) }))
    .sort((a, b) => a.turns - b.turns || a.civId.localeCompare(b.civId));
}

/** Everything one match contributes to a batch. Games are independent, so these can be played in any process. */
function playGame(cfg: BatchConfig, game: number) {
  for (const key of Object.keys(humanRelations) as (keyof typeof humanRelations)[]) humanRelations[key] = 0;
  const rec = {
    game, elapsed: 0, samples: 0, founded: 0, armies: 0, wars: 0, flips: 0, boatsBuilt: 0,
    warCitySamples: 0, warCitiesGuarded: 0, rejectedOrders: 0,
    rejectedSamples: [] as RejectedSample[],
    pathPlans: {} as Record<string, number>,
    pathSwitches: 0, planCivs: 0,
    civSamples: 0, idleTreasuries: 0, citySamples: 0, idleCities: 0,
    leadChanges: 0, stoppedVictories: 0, coalitionWars: 0,
    photoFinish: 0, turn100LeaderWon: 0, turn100RaceLeaderWon: 0, comeback: 0, comebackRace: 0,
    reachedTurn100: 0,
    relations: { ...humanRelations },
    humanEnd: undefined as Record<string, unknown> | undefined,
    maxEra: 0, eliminated: 0,
    victory: undefined as Victory | undefined,
    outcome: 'unresolved',
    standings: {} as Record<number, Standing>,
    funnel: cfg.funnel
      ? {
          standingAt100: null as number | null,
          standingAt120: null as number | null,
          standingAt150: null as number | null,
          rateAt100: null as ReturnType<typeof standingBreakdown> | null,
          rateAt120: null as ReturnType<typeof standingBreakdown> | null,
          charterTurn: null as number | null,
          branchesOpened: 0,
          branchesClosed: 0,
          branchesDelayed: 0,
          reason: 'timeout',
        }
      : undefined,
  };
  const seats = CIV_LIST.map((civ) => civ.id);
  const rotation = cfg.rotate ? rotatedRoster(seats, game, cfg.civCount) : null;
  // 'each' gives the player seat to every civilization in turn, as players choose their own.
  const gamePlayer = rotation?.player ?? (cfg.playerCiv === 'each' ? seats[game % seats.length]! : cfg.playerCiv);
  const aiRivals = rotation?.aiRivals ?? [];
  const otherPlayers: string[] = [];
  const startPolicy = startPolicyFor(cfg.proxy);
  let state = createInitialGameState(
    (cfg.seedBase ?? 2026) + game,
    cfg.width,
    cfg.height,
    cfg.civCount,
    gamePlayer,
    cfg.difficulty,
    { worldType: cfg.worldType, startingForces: DEFAULT_STARTING_FORCES },
    otherPlayers,
    aiRivals,
    rotation?.playerSeat ?? 0,
  );
  if (rotation) {
    assert.equal(state.civs[rotation.playerSeat]?.templateId, gamePlayer, 'Rotated player seat');
    assert.equal(aiRivals.length, cfg.civCount - 1, 'Rotated rival count');
  }
  assert.equal(
    state.civs.filter((c) => c.templateId !== 'barbarians' && c.activeTechId === null).length,
    1,
    'Exactly one civilization gets the player start',
  );
  applyStartPolicy(state, gamePlayer, startPolicy);
  assert.equal(
    state.civs.filter((c) => c.templateId !== 'barbarians' && c.activeTechId === null).length,
    startPolicy === 'human' ? 1 : 0,
    'Player-slot start policy ' + startPolicy,
  );
  if (cfg.ab) {
    // Half the computer seats keep the legacy planner; which half alternates by game so seats and civs balance out.
    state.civs.forEach((civ, seat) => {
      if (!civ.isHuman && civ.templateId !== 'barbarians' && (seat + game) % 2 === 0) civ.aiPolicy = 'legacy';
    });
  }
  if (cfg.legacy) for (const civ of state.civs) if (!civ.isHuman) civ.aiPolicy = 'legacy';
  const lastPlan = new Map<string, VictoryPath>();
  const humanId = state.civs.find((c) => c.isHuman)?.id;
  const startTurn = state.turn;
  let armyAt100: { player: number; rivals: number } | undefined;
  let lastRaceLeader: string | undefined;
  let turn100ScoreTop2: string[] | undefined;
  let turn100RaceTop2: string[] | undefined;
  const hadLaunch = new Set<string>();
  const hadBank = new Set<string>();
  const hadCapGoal = new Set<string>();
  const warsOnTarget = new Map<string, { turn: number; attacker: string }[]>();
  const lastCoalitionTurn = new Map<string, number>();
  const reject = (sample: RejectedSample) => {
    rec.rejectedOrders++;
    if (rec.rejectedSamples.length < 5) rec.rejectedSamples.push(sample);
  };
  while (!state.winner && state.turn < startTurn + cfg.turns) {
    const active = state.civs[state.activeCivIndex]!,
      start = performance.now();
    const result =
      cfg.proxy !== 'none' && active.isHuman ? runHumanProxyTurn(state, cfg.proxy) : runAiTurn(state);
    if (active.templateId !== 'barbarians' && !active.isHuman) {
      rec.elapsed += performance.now() - start;
      rec.samples++;
    }
    const proxyRejects: { commandType: string; reason: string }[] =
      'rejectedOrders' in result
        ? (result.rejectedOrders as { commandType: string; reason: string }[])
        : [];
    for (const rejected of proxyRejects) reject({ seed: state.seed, turn: state.turn, ...rejected });
    for (const e of result.events) {
      if (e.type === 'COMMAND_REJECTED') {
        reject({ seed: state.seed, turn: state.turn, commandType: e.commandType, reason: e.reason });
        continue;
      }
      if (e.type === 'CITY_FOUNDED') rec.founded++;
      if (e.type === 'ARMY_FORMED') rec.armies++;
      if (e.type === 'BRANCH_OPENED' && rec.funnel && e.civId === (humanId ?? state.civs.find((c) => c.templateId === gamePlayer)?.id)) {
        rec.funnel.branchesOpened++;
      }
      if (e.type === 'BRANCH_CLOSED') {
        if (rec.funnel && e.civId === (humanId ?? state.civs.find((c) => c.templateId === gamePlayer)?.id)) rec.funnel.branchesClosed++;
        const clk = economicClock(state, e.civId);
        if (clk && clk.remaining <= 2) rec.stoppedVictories++;
      }
      if (e.type === 'BRANCH_DELAYED') {
        if (rec.funnel && e.civId === (humanId ?? state.civs.find((c) => c.templateId === gamePlayer)?.id)) rec.funnel.branchesDelayed++;
        const clk = economicClock(state, e.civId);
        if (clk && clk.remaining <= 2) rec.stoppedVictories++;
      }
      if (e.type === 'CITY_FLIPPED') rec.flips++;
      if ((e.type === 'SPY_RESOLVED' && e.success && e.launchDelayed) ||
          e.type === 'UN_VETOED') rec.stoppedVictories++;
      if (humanId) {
        if (e.type === 'DIPLOMACY_CHANGED' && e.action === 'DECLARE_WAR')
          if (e.targetCivId === humanId) humanRelations.warsOnHuman++; else if (e.civId === humanId) humanRelations.humanWars++;
        if (e.type === 'DIPLOMACY_CHANGED' && e.action === 'OFFER_PEACE' && (e.civId === humanId || e.targetCivId === humanId)) humanRelations.peaceSigned++;
        if (e.type === 'ALLY_JOINED_WAR' && e.targetCivId === humanId) humanRelations.pactWars++;
        if (e.type === 'DIPLOMACY_OFFER_RECEIVED' && e.offer.toCivId === humanId && e.offer.kind === 'tribute') humanRelations.tributeDemands++;
        if (e.type === 'TRIBUTE_RESOLVED' && e.targetCivId === humanId && e.paid) humanRelations.tributePaid++;
        if (e.type === 'COMBAT_RESOLVED' && e.capturedCityId) {
          if (state.cities[e.capturedCityId]?.ownerCivId === humanId) humanRelations.citiesLost++;
          else if (result.nextState.cities[e.capturedCityId]?.ownerCivId === humanId) humanRelations.citiesTaken++;
        }
        if (e.type === 'CITY_FLIPPED') { if (e.from === humanId) humanRelations.citiesLost++; if (e.to === humanId) humanRelations.citiesTaken++; }
      }
      if (
        (e.type === 'PRODUCTION_COMPLETED' && e.kind === 'unit' && UNITS_BY_ID[e.id]?.domain === 'naval') ||
        (e.type === 'UNIT_PURCHASED' &&
          UNITS_BY_ID[result.nextState.units[e.unitId]?.typeId ?? '']?.domain === 'naval')
      ) {
        rec.boatsBuilt++;
      }
      if (
        e.type === 'DIPLOMACY_CHANGED' &&
        relation(result.nextState, e.civId, e.targetCivId).status === 'war'
      ) {
        rec.wars++;
        if (state.turn >= 40) {
          const leader = projectedStandings(state)[0];
          if (leader && leader.turns < Infinity && e.targetCivId === leader.civId) {
            const list = (warsOnTarget.get(e.targetCivId) ?? []).filter((w) => state.turn - w.turn <= 10 && w.attacker !== e.civId);
            const prevCoalition = lastCoalitionTurn.get(e.targetCivId) ?? -Infinity;
            if (list.length >= 1 && state.turn - prevCoalition > 10) {
              rec.coalitionWars++;
              lastCoalitionTurn.set(e.targetCivId, state.turn);
            }
            list.push({ turn: state.turn, attacker: e.civId });
            warsOnTarget.set(e.targetCivId, list);
          }
        }
      }
      if (e.type === 'ALLY_JOINED_WAR' && state.turn >= 40) {
        const leader = projectedStandings(state)[0];
        if (leader && leader.turns < Infinity && e.targetCivId === leader.civId) {
          const list = (warsOnTarget.get(e.targetCivId) ?? []).filter((w) => state.turn - w.turn <= 10 && w.attacker !== e.civId);
          const prevCoalition = lastCoalitionTurn.get(e.targetCivId) ?? -Infinity;
          if (list.length >= 1 && state.turn - prevCoalition > 10) {
            rec.coalitionWars++;
            lastCoalitionTurn.set(e.targetCivId, state.turn);
          }
          list.push({ turn: state.turn, attacker: e.civId });
          warsOnTarget.set(e.targetCivId, list);
        }
      }
    }
    if (!active.isHuman && active.templateId !== 'barbarians') {
      // A city that ends its court's turn with nothing queued, without having just finished something, is idle.
      const finished = new Set(result.events.flatMap(e => e.type === 'PRODUCTION_COMPLETED' ? [e.cityId] : []));
      for (const city of Object.values(result.nextState.cities)) {
        if (city.ownerCivId !== active.id) continue;
        rec.citySamples++;
        if (!city.productionQueue.length && !finished.has(city.id)) rec.idleCities++;
      }
    }
    let next = (state.activeCivIndex + 1) % state.civs.length;
    while (isEliminated(result.nextState, result.nextState.civs[next]!)) next = (next + 1) % state.civs.length;
    assert.equal(result.nextState.activeCivIndex, next);
    assert.equal(result.nextState.turn, state.turn + Number(next <= state.activeCivIndex));
    state = result.nextState;
    const plan = state.civs.find((c) => c.id === active.id)?.aiVictoryPath;
    if (plan && active.templateId !== 'barbarians') {
      rec.pathPlans[plan] = (rec.pathPlans[plan] ?? 0) + 1;
      const before = lastPlan.get(active.id);
      if (!before) rec.planCivs++;
      else if (before !== plan) rec.pathSwitches++;
      lastPlan.set(active.id, plan);
    }
    if (state.activeCivIndex === 0 && state.turn % 10 === 0) {
      // Resource use: a treasury sitting idle outside a bank plan, and cities building nothing.
      for (const civ of state.civs) {
        if (civ.isHuman || civ.templateId === 'barbarians' || isEliminated(state, civ)) continue;
        rec.civSamples++;
        if (civ.gold > 1000 && civ.aiVictoryPath !== 'economic') rec.idleTreasuries++;
      }
      for (const city of Object.values(state.cities)) {
        const fighting = Object.entries(state.diplomacy).some(([k, v]) => v.status === 'war' && k.includes(city.ownerCivId));
        if (!fighting) continue;
        rec.warCitySamples++;
        if (Object.values(state.units).some((u) => u.ownerCivId === city.ownerCivId && !u.transportId && u.pos.x === city.pos.x && u.pos.y === city.pos.y && UNITS_BY_ID[u.typeId]!.attack > 0)) {
          rec.warCitiesGuarded++;
        }
      }
    }
    if (state.activeCivIndex === 0 && state.turn >= 80) {
      const race = projectedStandings(state);
      const top = race[0];
      if (top && top.turns < Infinity) {
        if (lastRaceLeader && lastRaceLeader !== top.civId) rec.leadChanges++;
        lastRaceLeader = top.civId;
      }
      const origCaps = originalCapitalIds(state);
      const capReq = capitalsRequired(origCaps.length);
      for (const civ of state.civs) {
        if (civ.templateId === 'barbarians') continue;
        const ownCap = state.cities['city_' + civ.templateId + '_1']?.ownerCivId === civ.id;
        if (civ.arrivalTurn !== undefined && ownCap) hadLaunch.add(civ.id);
        else if (hadLaunch.has(civ.id)) { rec.stoppedVictories++; hadLaunch.delete(civ.id); }
        const hasBank = hasWorldBank(state, civ.id);
        if (hasBank) hadBank.add(civ.id);
        else if (hadBank.has(civ.id)) {
          rec.stoppedVictories++;
          hadBank.delete(civ.id);
        }
        const heldCaps = origCaps.filter((id) => state.cities[id]?.ownerCivId === civ.id).length;
        if (capReq >= 3 && heldCaps >= capReq - 1) hadCapGoal.add(civ.id);
        else if (hadCapGoal.has(civ.id) && heldCaps < capReq - 1) { rec.stoppedVictories++; hadCapGoal.delete(civ.id); }
      }
    }
    if (!turn100ScoreTop2 && state.turn >= 100) {
      rec.reachedTurn100 = 1;
      const living = state.civs.filter((c) => c.templateId !== 'barbarians' && !isEliminated(state, c));
      turn100ScoreTop2 = living
        .map((c) => ({ id: c.id, score: civScore(state, c.id) }))
        .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
        .slice(0, 2)
        .map((x) => x.id);
      turn100RaceTop2 = projectedStandings(state).slice(0, 2).map((x) => x.civId);
    }
    if (rec.funnel) {
      const fSeat = state.civs.find((c) => c.id === humanId) ?? state.civs.find((c) => c.templateId === gamePlayer);
      if (fSeat) {
        if (rec.funnel.standingAt100 === null && state.turn >= 100) {
          rec.funnel.standingAt100 = fSeat.economicStanding ?? 0;
          rec.funnel.rateAt100 = standingBreakdown(state, fSeat.id);
        }
        if (rec.funnel.standingAt120 === null && state.turn >= 120) {
          rec.funnel.standingAt120 = fSeat.economicStanding ?? 0;
          rec.funnel.rateAt120 = standingBreakdown(state, fSeat.id);
        }
        if (rec.funnel.standingAt150 === null && state.turn >= 150) {
          rec.funnel.standingAt150 = fSeat.economicStanding ?? 0;
        }
        if (rec.funnel.charterTurn === null && hasWorldBank(state, fSeat.id)) {
          rec.funnel.charterTurn = state.turn;
        }
      }
    }
    if (!armyAt100 && state.turn >= 100) {
      const combat = (id: string) => Object.values(state.units).filter((u) => u.ownerCivId === id && UNITS_BY_ID[u.typeId]!.attack > 0).length;
      const seat = state.civs.find((c) => c.templateId === gamePlayer)!;
      const rivals = state.civs.filter((c) => c !== seat && c.templateId !== 'barbarians' && !isEliminated(state, c));
      armyAt100 = { player: combat(seat.id), rivals: +(rivals.reduce((n, c) => n + combat(c.id), 0) / Math.max(1, rivals.length)).toFixed(1) };
    }
    verify(state);
  }
  const human = state.civs.find((c) => c.id === humanId) ?? state.civs.find((c) => c.templateId === gamePlayer);
  if (human) {
    const cities = Object.values(state.cities).filter((c) => c.ownerCivId === human.id);
    const rivals = state.civs.filter((c) => c.id !== human.id && c.templateId !== 'barbarians' && !isEliminated(state, c));
    rec.humanEnd = {
      seed: state.seed, civ: human.templateId, turn: state.turn, winner: state.winner ? `${state.winner.victoryType}:${state.civs.find((c) => c.id === state.winner!.civId)?.templateId}` : null,
      cities: cities.length, bestRivalCities: Math.max(0, ...rivals.map((r) => Object.values(state.cities).filter((c) => c.ownerCivId === r.id).length)),
      era: human.era, techs: human.unlockedTechs.length, bestRivalTechs: Math.max(0, ...rivals.map((r) => r.unlockedTechs.length)),
      modules: human.spaceshipModules.length, launched: human.arrivalTurn !== undefined, milestones: human.culturalMilestones,
      unitedNations: (() => { const host = Object.values(state.cities).find((c) => c.wonders?.includes('united_nations')); return host ? state.civs.find((c) => c.id === host.ownerCivId)?.templateId : null; })(),
      armyAt100, gold: Math.round(human.gold), capital: state.cities['city_' + human.templateId + '_1']?.ownerCivId === human.id,
    };
  }
  const seat = state.civs.find((c) => c.templateId === gamePlayer);
  for (const turn of STANDING_TURNS) {
    const row = seat && standingAt(state.campaignRecord, seat.id, turn);
    if (row) rec.standings[turn] = row;
  }
  rec.maxEra = Math.max(...state.civs.map((c) => c.era));
  rec.eliminated = state.civs.filter((c) => c.templateId !== 'barbarians' && isEliminated(state, c)).length;
  if (state.winner) {
    const winner = state.civs.find((civ) => civ.id === state.winner!.civId)!;
    const runnerUp = projectedStandings(state).find((s) => s.civId !== winner.id);
    if (runnerUp && runnerUp.turns <= 10) rec.photoFinish = 1;
    if (turn100ScoreTop2?.length) {
      if (turn100ScoreTop2[0] === winner.id) rec.turn100LeaderWon = 1;
      if (turn100ScoreTop2.length >= 2 && !turn100ScoreTop2.includes(winner.id)) rec.comeback = 1;
    }
    if (turn100RaceTop2?.length) {
      if (turn100RaceTop2[0] === winner.id) rec.turn100RaceLeaderWon = 1;
      if (turn100RaceTop2.length >= 2 && !turn100RaceTop2.includes(winner.id)) rec.comebackRace = 1;
    }
    rec.victory = {
      seed: state.seed, turn: state.victoryTurn!, path: state.winner.victoryType as VictoryPath, human: state.winner.civId === humanId,
      seat: state.civs.findIndex((civ) => civ.id === state.winner!.civId),
      civId: winner.id, civ: CIVS_BY_ID[winner.templateId]?.name ?? winner.templateId, templateId: winner.templateId,
      policy: cfg.ab && !winner.isHuman ? (winner.aiPolicy ?? 'adaptive') : undefined,
    };
  }
  rec.outcome = state.winner?.civId ?? 'unresolved';
  if (rec.funnel) {
    const fSeat = state.civs.find((c) => c.id === humanId) ?? state.civs.find((c) => c.templateId === gamePlayer);
    if (state.winner && fSeat && state.winner.civId === fSeat.id) rec.funnel.reason = 'won:' + state.winner.victoryType;
    else if (fSeat && isEliminated(state, fSeat)) rec.funnel.reason = 'eliminated';
    else if (state.winner) rec.funnel.reason = 'rival:' + state.winner.victoryType;
    else rec.funnel.reason = 'timeout';
  }
  rec.relations = { ...humanRelations };
  return rec;
}
type GameRecord = ReturnType<typeof playGame>;

/**
 * Plays a batch on every core. Each worker is this script in `--worker` mode playing an
 * interleaved share of the seeds; records are merged back in seed order, so the result is
 * the same as a serial run (only the timing figures vary).
 */
async function playGames(cfg: BatchConfig): Promise<GameRecord[]> {
  // One worker per physical core by default: hyperthread siblings inflate the measured AI turn time.
  const jobs = Math.max(1, Math.min(cfg.games, Number(values.jobs) || Math.floor(availableParallelism() / 2)));
  if (jobs === 1) {
    const records: GameRecord[] = [];
    for (let game = 0; game < cfg.games; game++) {
      records.push(playGame(cfg, game));
      if (!cfg.quiet && (game + 1) % 5 === 0) console.error(`Completed ${game + 1}/${cfg.games} matches`);
    }
    return records;
  }
  const entry = process.argv[1]!.endsWith('bench.ts') ? [] : [fileURLToPath(import.meta.url)];
  let done = 0;
  const shards = await Promise.all(Array.from({ length: jobs }, (_, shard) => new Promise<GameRecord[]>((resolve, reject) => {
    const child = spawn(process.execPath, [...process.execArgv, ...process.argv.slice(1, 2), ...entry,
      '--worker', JSON.stringify({ cfg, shard, jobs })], { stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk;
      let nl: number;
      while ((nl = out.indexOf('\n')) >= 0) {
        const line = out.slice(0, nl); out = out.slice(nl + 1);
        if (line.startsWith('@@done')) {
          done++;
          if (!cfg.quiet && done % 5 === 0) console.error(`Completed ${done}/${cfg.games} matches`);
        } else if (line.startsWith('@@records ')) resolve(JSON.parse(line.slice(10)) as GameRecord[]);
      }
    });
    child.on('exit', (code) => code ? reject(new Error(`bench worker ${shard} exited with ${code}`)) : undefined);
  })));
  return shards.flat().sort((a, b) => a.game - b.game);
}

async function runBatch(cfg: BatchConfig) {
  const records = await playGames(cfg);
  for (const key of Object.keys(humanRelations) as (keyof typeof humanRelations)[])
    humanRelations[key] = records.reduce((n, r) => n + r.relations[key], 0);
  const sum = (key: 'elapsed' | 'samples' | 'founded' | 'armies' | 'wars' | 'flips' | 'boatsBuilt' | 'warCitySamples' | 'warCitiesGuarded' | 'rejectedOrders' | 'maxEra' | 'eliminated') =>
    records.reduce((n, r) => n + r[key], 0);
  const elapsed = sum('elapsed'), samples = sum('samples'), wars = sum('wars');
  const warCitySamples = sum('warCitySamples'), warCitiesGuarded = sum('warCitiesGuarded');
  const rejectedOrders = sum('rejectedOrders');
  const rejectedSamples = records.flatMap((r) => r.rejectedSamples).slice(0, 5);
  const eraMatches = [0, 0, 0, 0];
  const pathPlans: Record<string, number> = {};
  const victories: Victory[] = [];
  const victoryTypes: Record<string, number> = {};
  const outcomes: Record<string, number> = {};
  // Where the human seat stood when each game ended, to see how far it got.
  const humanEnd: Record<string, unknown>[] = [];
  for (const r of records) {
    for (let era = 0; era < r.maxEra; era++) eraMatches[era]!++;
    for (const [plan, n] of Object.entries(r.pathPlans)) pathPlans[plan] = (pathPlans[plan] ?? 0) + n;
    if (r.humanEnd) humanEnd.push(r.humanEnd);
    if (r.victory) {
      victories.push(r.victory);
      victoryTypes[r.victory.path] = (victoryTypes[r.victory.path] ?? 0) + 1;
    }
    outcomes[r.outcome] = (outcomes[r.outcome] ?? 0) + 1;
  }
  const humanWins = victories.filter((v) => v.human).length;
  const average = elapsed / Math.max(1, samples);
  const humanTurns = victories.filter((v) => v.human).map((v) => v.turn).sort((a, b) => a - b);
  const allTurns = victories.map((v) => v.turn).sort((a, b) => a - b);
  const median = (arr: number[]) => (arr.length ? arr[Math.floor(arr.length / 2)]! : null);
  const civPaths: Record<string, Record<string, number>> = {};
  const civSeatWins: Record<string, Record<number, number>> = {};
  const humanPaths: Record<string, number> = {};
  const seatWins: Record<number, number> = {};
  for (const v of victories) {
    civPaths[v.civ] ??= {};
    civPaths[v.civ]![v.path] = (civPaths[v.civ]![v.path] ?? 0) + 1;
    civSeatWins[v.civ] ??= {};
    civSeatWins[v.civ]![v.seat] = (civSeatWins[v.civ]![v.seat] ?? 0) + 1;
    seatWins[v.seat] = (seatWins[v.seat] ?? 0) + 1;
    if (v.human) humanPaths[v.path] = (humanPaths[v.path] ?? 0) + 1;
  }
  return {
    games: cfg.games,
    turns: cfg.turns,
    worldType: cfg.worldType,
    width: cfg.width,
    height: cfg.height,
    civilizations: cfg.civCount,
    difficulty: cfg.difficulty,
    proxy: cfg.proxy,
    startPolicy: startPolicyFor(cfg.proxy),
    seatRotation: !!cfg.rotate,
    aiTurns: samples,
    averageAiTurnMs: +average.toFixed(3),
    citiesFounded: sum('founded'),
    armiesFormed: sum('armies'),
    wars,
    warsPerGame: +(wars / cfg.games).toFixed(2),
    eliminatedPerGame: +(sum('eliminated') / cfg.games).toFixed(2),
    culturalFlips: sum('flips'),
    // Per-game averages of how computer rivals treated the human seat.
    humanRelations: cfg.proxy === 'none' ? undefined : Object.fromEntries(Object.entries(humanRelations)
      .map(([k, v]) => [k, +(v / cfg.games).toFixed(2)])),
    boatsBuilt: sum('boatsBuilt'),
    warGarrisonPct: warCitySamples ? Math.round((100 * warCitiesGuarded) / warCitySamples) : null,
    pathPlans,
    idleTreasuryPct: +(100 * records.reduce((n, r) => n + r.idleTreasuries, 0) / Math.max(1, records.reduce((n, r) => n + r.civSamples, 0))).toFixed(1),
    idleCityPct: +(100 * records.reduce((n, r) => n + r.idleCities, 0) / Math.max(1, records.reduce((n, r) => n + r.citySamples, 0))).toFixed(1),
    pathSwitchesPerCiv: +(records.reduce((n, r) => n + r.pathSwitches, 0) / Math.max(1, records.reduce((n, r) => n + r.planCivs, 0))).toFixed(2),
    tension: {
      leadChangesPerGame: +(records.reduce((n, r) => n + r.leadChanges, 0) / cfg.games).toFixed(2),
      turn100LeaderWinPct: +(100 * records.reduce((n, r) => n + r.turn100LeaderWon, 0) / Math.max(1, records.reduce((n, r) => n + (r.victory && r.reachedTurn100 ? 1 : 0), 0))).toFixed(1),
      turn100RaceLeaderWinPct: +(100 * records.reduce((n, r) => n + r.turn100RaceLeaderWon, 0) / Math.max(1, records.reduce((n, r) => n + (r.victory && r.reachedTurn100 ? 1 : 0), 0))).toFixed(1),
      photoFinishPct: +(100 * records.reduce((n, r) => n + r.photoFinish, 0) / Math.max(1, victories.length)).toFixed(1),
      stoppedVictoriesPerGame: +(records.reduce((n, r) => n + r.stoppedVictories, 0) / cfg.games).toFixed(2),
      comebackPct: +(100 * records.reduce((n, r) => n + r.comeback, 0) / Math.max(1, records.reduce((n, r) => n + (r.victory && r.reachedTurn100 ? 1 : 0), 0))).toFixed(1),
      comebackRacePct: +(100 * records.reduce((n, r) => n + r.comebackRace, 0) / Math.max(1, records.reduce((n, r) => n + (r.victory && r.reachedTurn100 ? 1 : 0), 0))).toFixed(1),
      coalitionWarsPerGame: +(records.reduce((n, r) => n + r.coalitionWars, 0) / cfg.games).toFixed(2),
    },
    abWins: cfg.ab ? Object.fromEntries(['legacy', 'adaptive'].map(p => [p, victories.filter(v => v.policy === p).length])) : undefined,
    abPaths: cfg.ab ? Object.fromEntries(['legacy', 'adaptive'].map(p => [p, victories.filter(v => v.policy === p).reduce((m, v) => ({...m, [v.path]: ((m as Record<string, number>)[v.path] ?? 0) + 1}), {})])) : undefined,
    civPaths,
    civSeatWins,
    humanPaths,
    seatWins,
    rejectedOrders,
    rejectedSamples,
    humanWinRate: +(humanWins / cfg.games).toFixed(2),
    earliestHumanWin: humanTurns[0] ?? null,
    medianHumanWin: median(humanTurns),
    medianAnyWin: median(allTurns),
    avgMaxEra: +(sum('maxEra') / cfg.games).toFixed(2),
    outcomes,
    eraMatches,
    victoryTypes,
    victories,
    humanEnd,
    // The player seat's mean percentile against the computer courts (see bench/standing.ts).
    humanStanding: cfg.proxy === 'none' ? undefined : Object.fromEntries(STANDING_TURNS.map((turn) =>
      [turn, meanStanding(records.flatMap((r) => r.standings[turn] ? [r.standings[turn]!] : []))])),
    economicFunnel: cfg.funnel
      ? (() => {
          const rows = records.flatMap((r) => (r.funnel ? [r.funnel] : []));
          const med = (xs: number[]) => (xs.length ? median([...xs].sort((a, b) => a - b)) : null);
          const avgField = (key: keyof ReturnType<typeof standingBreakdown>, list: (ReturnType<typeof standingBreakdown> | null)[]) => {
            const valid = list.filter((x): x is ReturnType<typeof standingBreakdown> => !!x);
            return valid.length ? +(valid.reduce((s, x) => s + x[key], 0) / valid.length).toFixed(1) : null;
          };
          const rates120 = rows.map((r) => r.rateAt120);
          const reasons: Record<string, number> = {};
          for (const r of rows) reasons[r.reason] = (reasons[r.reason] ?? 0) + 1;
          const charters = rows.flatMap((r) => (r.charterTurn !== null ? [r.charterTurn] : []));
          return {
            games: rows.length,
            medianStandingAt100: med(rows.flatMap((r) => (r.standingAt100 !== null ? [r.standingAt100] : []))),
            medianStandingAt120: med(rows.flatMap((r) => (r.standingAt120 !== null ? [r.standingAt120] : []))),
            medianStandingAt150: med(rows.flatMap((r) => (r.standingAt150 !== null ? [r.standingAt150] : []))),
            meanRateAt120: {
              total: avgField('total', rates120),
              foreignRoutes: avgField('foreignRoutes', rates120),
              partnerBonus: avgField('partnerBonus', rates120),
              domesticRoutes: avgField('domesticRoutes', rates120),
              luxuries: avgField('luxuries', rates120),
              strategics: avgField('strategics', rates120),
              industrialCities: avgField('industrialCities', rates120),
              banks: avgField('banks', rates120),
              markets: avgField('markets', rates120),
            },
            charterReached: charters.length,
            charterPct: +(100 * charters.length / Math.max(1, rows.length)).toFixed(1),
            medianCharterTurn: med(charters),
            branchesOpened: rows.reduce((s, r) => s + r.branchesOpened, 0),
            branchesClosed: rows.reduce((s, r) => s + r.branchesClosed, 0),
            branchesDelayed: rows.reduce((s, r) => s + r.branchesDelayed, 0),
            reasons,
          };
        })()
      : undefined,
    invariantViolations: 0,
  };
}

if (values.worker) {
  const { cfg, shard, jobs } = JSON.parse(values.worker) as { cfg: BatchConfig; shard: number; jobs: number };
  const records: GameRecord[] = [];
  for (let game = shard; game < cfg.games; game += jobs) {
    records.push(playGame(cfg, game));
    process.stdout.write('@@done\n');
  }
  process.stdout.write('@@records ' + JSON.stringify(records) + '\n');
} else if (suite === 'maps') {

  const perWorld = values.games === '50' ? 20 : games;
  const worlds: WorldType[] = ['Pangaea', 'Archipelago', 'Frontier'];
  let failed = 0;
  const rows: Record<string, unknown>[] = [];
  for (const worldType of worlds) {
    const r = await runBatch({
      games: perWorld, turns, width: 44, height: 28, civCount: 6, difficulty,
      worldType, playerCiv, proxy: 'none', rotate: true, quiet: true,
    });
    const failures = evaluateOutcomeTargets({
      games: perWorld, turns, victories: r.victories, averageAiTurnMs: r.averageAiTurnMs,
    }, worldType === 'Archipelago' ? ARCHIPELAGO_OUTCOME_TARGETS : MAP_OUTCOME_TARGETS);
    if (r.rejectedOrders) failures.push(`rejected orders: ${r.rejectedOrders} ${JSON.stringify(r.rejectedSamples)}`);
    if (failures.length) failed++;
    rows.push({
      world: worldType, games: perWorld, resolved: r.victories.length,
      medianWin: r.medianAnyWin, paths: r.victoryTypes,
      civPaths: r.civPaths, civSeatWins: r.civSeatWins, turnMs: r.averageAiTurnMs,
      rejectedOrders: r.rejectedOrders,
      status: failures.length ? 'FAIL: ' + failures.join('; ') : 'PASS',
    });
  }
  console.log(JSON.stringify({ suite: 'maps', gamesPerWorld: perWorld, maxTurns: turns, failedWorlds: failed, rows }, null, 2));
  assert.equal(failed, 0, `${failed} map profiles missed their targets`);
} else if (suite === 'human') {
  const perCell = values.games === '50' ? 10 : games;
  const maxTurns = turns;
  const profiles: {
    label: string;
    difficulty: Difficulty;
    civCount: number;
    worldType: WorldType;
    archetypes: Exclude<ProxyStyle, 'none'>[];
    minWin: number;
    maxWin: number;
    minTurn: number;
    minEra: number;
    /** Games for this cell when a 10-game sample cannot resolve its floor. */
    games?: number;
    /** The player's civilization, or 'each' to rotate through all six. Defaults to Rome. */
    playerCiv?: string;
  }[] = [
    { label: 'Settler 36x36 4c Continents', difficulty: 'Settler', civCount: 4, worldType: 'Continents', archetypes: ['economist', 'scholar', 'balanced'], minWin: 0.5, maxWin: 1.0, minTurn: 90, minEra: 3.0 },
    { label: 'Settler 36x36 4c Frontier  ', difficulty: 'Settler', civCount: 4, worldType: 'Frontier', archetypes: ['rusher'], minWin: 0.33, maxWin: 1.0, minTurn: 90, minEra: 2.5 },
    // Prince is an even match: a player at computer-court strength wins about one game in six.
    // The floors are set so a fair cell passes 95% of the time. With 24 games a fair path
    // averages four wins and reads three or fewer 42% of the time, so a 15% floor would fail
    // a balanced game almost half the time. Two wins in 24 flags a path that is close to
    // closed (a fair path reads under two 7% of the time). Twenty-four games give each of the
    // six civilizations four. Path-locked cells measure how hard a path is for an average
    // court, not what a player who chooses their path experiences (the adaptive cell).
    { label: 'Prince  36x36 6c Continents', difficulty: 'Prince', civCount: 6, worldType: 'Continents', archetypes: ['economist', 'scholar', 'balanced'], minWin: 0.08, maxWin: 0.85, minTurn: 95, minEra: 3.5, games: 48, playerCiv: 'each' },
    // 40 games resolves the rusher's 25-45% band cleanly without single-game flips.
    { label: 'Prince  36x36 4c Frontier  ', difficulty: 'Prince', civCount: 4, worldType: 'Frontier', archetypes: ['rusher'], minWin: 0.15, maxWin: 0.85, minTurn: 95, minEra: 3.0, games: 40 },
    // Exploit ceiling: war/peace cycling, ignored upkeep and festival spam must
    // not be a dominant strategy. No floor and no intended path.
    // The adaptive player chooses its peaceful path from its civilization and map, as real
    // players do. At 48 games a fair seat (one in six) reads under four wins 3% of the time.
    { label: 'Prince  36x36 6c Continents', difficulty: 'Prince', civCount: 6, worldType: 'Continents', archetypes: ['adaptive'], minWin: 0.08, maxWin: 0.85, minTurn: 95, minEra: 3.5, games: 48, playerCiv: 'each' },
    // King gives the computer courts a head start, so the same adaptive player must win less often
    // than at Prince. The cap is the gate: a King cell at Prince's rate means the handicap does nothing.
    { label: 'King    36x36 6c Continents', difficulty: 'King', civCount: 6, worldType: 'Continents', archetypes: ['adaptive'], minWin: 0, maxWin: 0.3, minTurn: 95, minEra: 3.5, games: 24, playerCiv: 'each' },
    { label: 'Prince  36x36 6c Continents', difficulty: 'Prince', civCount: 6, worldType: 'Continents', archetypes: ['exploiter'], minWin: 0, maxWin: 0.7, minTurn: 95, minEra: 3.5, games: 24, playerCiv: 'each' },
  ];
  let failed = 0;
  const rows: Record<string, unknown>[] = [];
  const expectedPaths: Partial<Record<Exclude<ProxyStyle, 'none'>, VictoryPath>> = {
    economist: 'economic', scholar: 'tech', balanced: 'cultural', rusher: 'domination',
  };
  for (const prof of profiles) {
    for (const arch of prof.archetypes) {
      const r = await runBatch({
        games: prof.games ?? perCell,
        turns: maxTurns,
        width: 36,
        height: 36,
        civCount: prof.civCount,
        difficulty: prof.difficulty,
        worldType: prof.worldType,
        playerCiv: prof.playerCiv ?? 'rome',
        proxy: arch,
        quiet: true,
      });
      const issues: string[] = [];
      if (r.humanWinRate < prof.minWin || r.humanWinRate > prof.maxWin) {
        issues.push(`winRate=${r.humanWinRate} outside [${prof.minWin},${prof.maxWin}]`);
      }
      if (r.earliestHumanWin !== null && r.earliestHumanWin < prof.minTurn) {
        issues.push(`earliestWin=T${r.earliestHumanWin} < T${prof.minTurn}`);
      }
      if (r.avgMaxEra < prof.minEra) {
        issues.push(`avgEra=${r.avgMaxEra} < ${prof.minEra}`);
      }
      if (r.averageAiTurnMs >= 15) {
        issues.push(`turnMs=${r.averageAiTurnMs}`);
      }
      const expected = expectedPaths[arch];
      const expectedWins = expected ? r.humanPaths[expected] ?? 0 : 0;
      const humanPathWins = Object.values(r.humanPaths).reduce((sum, wins) => sum + wins, 0);
      if (expected && humanPathWins > 0 && expectedWins !== humanPathWins)
        issues.push(`human wins split across paths (${JSON.stringify(r.humanPaths)})`);
      if (r.rejectedOrders) {
        const sample = r.rejectedSamples[0];
        issues.push(`rejectedOrders=${r.rejectedOrders}` +
          (sample ? ` (seed ${sample.seed} T${sample.turn} ${sample.commandType}: ${sample.reason})` : ''));
      }
      // Peaceful archetypes at Prince measure how the AI treats a real player.
      if (prof.difficulty === 'Prince' && ['economist', 'scholar', 'balanced'].includes(arch) && r.humanRelations)
        issues.push(...evaluateHumanRelations(r.humanRelations as { warsOnHuman: number; peaceSigned: number }));
      if (arch === 'exploiter') {
        const honest = rows.find(row => row.profile === prof.label && row.archetype === 'balanced');
        if (honest && r.humanWinRate - (honest.winRate as number) > HUMAN_RELATION_TARGETS.maxExploitEdge)
          issues.push(`exploit edge ${(r.humanWinRate - (honest.winRate as number)).toFixed(2)} over balanced; target at most ${HUMAN_RELATION_TARGETS.maxExploitEdge}`);
      }
      if (issues.length) failed++;
      rows.push({
        profile: prof.label,
        archetype: arch,
        winRate: r.humanWinRate,
        winInterval: wilson(r.humanWinRate, prof.games ?? perCell),
        civWins: r.humanEnd.filter((h) => (h.winner as string | null)?.endsWith(':' + h.civ)).map((h) => h.civ),
        earliestWin: r.earliestHumanWin,
        medianWin: r.medianHumanWin,
        medianAny: r.medianAnyWin,
        avgEra: r.avgMaxEra,
        wars: r.wars,
        turnMs: r.averageAiTurnMs,
        paths: r.humanPaths,
        allPaths: r.victoryTypes,
        rejectedOrders: r.rejectedOrders,
        humanRelations: r.humanRelations,
        standing: r.humanStanding,
        status: issues.length ? 'FAIL: ' + issues.join('; ') : 'PASS',
      });
    }
  }
  console.log(JSON.stringify({ suite: 'human', gamesPerCell: perCell, maxTurns, failedCells: failed, rows }, null, 2));
  assert.equal(failed, 0, `${failed} human profile cells missed their targets`);
} else if (suite === 'calibrate') {
  // Real players against the simulated player: read exported saves (Save library, Export) and, for
  // each, play the same settings with the proxy, then compare where each stood against the AIs.
  if (!values.saves) throw new Error('--suite calibrate needs --saves <folder of .meridian.json exports>');
  const proxyStyle = (proxy === 'none' ? 'adaptive' : proxy) as Exclude<ProxyStyle, 'none'>;
  const rows: Record<string, unknown>[] = [];
  const gaps: Record<string, number[]> = {};
  for (const file of readdirSync(values.saves).filter((f) => f.endsWith('.json'))) {
    const data = JSON.parse(readFileSync(join(values.saves, file), 'utf8'));
    if (data?.format !== 'project-meridian' || !data.campaign) continue;
    const { eventHistory: _history, tutorial: _tutorial, ...raw } = data.campaign;
    const save = restoreGameState(raw);
    const human = save.civs.find((c) => c.isHuman && c.templateId !== 'barbarians');
    if (!human || save.scenarioId) continue;
    const turnsHere = STANDING_TURNS.filter((t) => standingAt(save.campaignRecord, human.id, t));
    if (!turnsHere.length) { rows.push({ file, turn: save.turn, skipped: 'no sampled turn reached (50, 100 or 150)' }); continue; }
    const sim = await runBatch({
      games: values.games === '50' ? 12 : games, turns: Math.max(...turnsHere) + 1,
      width: save.map.width, height: save.map.height,
      civCount: save.civs.filter((c) => c.templateId !== 'barbarians').length,
      difficulty: save.difficulty ?? 'Prince', worldType: save.campaignOptions?.worldType ?? 'Continents',
      playerCiv: human.templateId, proxy: proxyStyle, quiet: true,
    });
    for (const turn of turnsHere) {
      const player = standingAt(save.campaignRecord, human.id, turn)!;
      const simulated = (sim.humanStanding as Record<number, (Standing & { games: number }) | undefined>)[turn];
      const gap = simulated ? Object.fromEntries(STANDING_METRICS.map((k) => [k, +(player[k] - simulated[k]).toFixed(2)])) : undefined;
      if (gap) for (const [k, v] of Object.entries(gap)) (gaps[k] ??= []).push(v);
      rows.push({ file, civ: human.templateId, difficulty: save.difficulty, turn, player, simulated, gap });
    }
  }
  const meanGap = Object.fromEntries(Object.entries(gaps).map(([k, v]) => [k, +(v.reduce((a, b) => a + b, 0) / v.length).toFixed(2)]));
  console.log(JSON.stringify({ suite: 'calibrate', proxy: proxyStyle, rows, meanGap,
    reading: 'gap = real player minus simulated player, in share of AI rivals beaten. Above +0.15: real players outpace the proxy, so true win rates are likely higher than the bench reports; below -0.15: lower.' }, null, 2));
} else {
  const result = await runBatch({ games, turns, width, height, civCount, difficulty, worldType, playerCiv, proxy, rotate, ab: values.ab, legacy: values.legacy, seedBase: Number(values.seed), funnel: values.funnel });
  const outcomeFailures = games >= 50 ? evaluateOutcomeTargets(result) : [];
  // Behaviour targets judge the AI itself, so they apply to AI-only runs.
  const behaviourFailures = games >= 50 && proxy === 'none' ? evaluateBehaviorTargets(result) : [];
  const targetFailures = [...outcomeFailures, ...behaviourFailures];
  console.log(JSON.stringify({
    ...result,
    targets: games >= 50
      ? { passed: targetFailures.length === 0, outcome: outcomeFailures, behaviour: behaviourFailures }
      : { skipped: 'Run at least 50 games for the outcome gate' },
  }, null, 2));
  assert(result.averageAiTurnMs < 50, 'Average AI turn exceeded 50 ms');
  assert.equal(result.rejectedOrders, 0, `Rejected commands: ${JSON.stringify(result.rejectedSamples)}`);
  assert.equal(targetFailures.length, 0, `Outcome targets failed: ${targetFailures.join('; ')}`);
}
