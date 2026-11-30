import { canLaunch, CULTURAL_TARGET, ECONOMIC_TARGET, isEliminated } from '../systems/victory.js';
import { canFundAiExpense } from '../systems/treasury.js';
import { unitUpgrade, unitUpgradeRoster } from '../systems/units.js';
import {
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
import { chebyshevDistance, getNeighbors8, getTileIndex } from '../grid/iso.js';
import type { City, GameState, GridCoord, Unit } from '../state/types.js';
import { previewCombat } from '../systems/combat.js';
import { spyPreview } from '../systems/espionage.js';
import { caravanDestinations, railwayQuote } from '../systems/caravans.js';
import { atWar, courtActionBlock, DELEGATION_COST, hasActiveTruce, merchantOffer, relation, relationshipFactors, TRADE_DURATION } from '../systems/diplomacy.js';
import {
  calculateRushBuyCost,
  getProductionItemCost,
  getAvailableBuilds,
  growthPlots,
  productionGoldPrice,
  terraformPlots,
  isProductionAvailable,
  getAvailableTechs,
} from '../systems/economy.js';
import { canDisembark, canEmbark, findPath, getReachableTiles, reachablePath } from '../systems/pathfinding.js';
import { hasBit } from '../systems/visibility.js';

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

// Search access from the actual settler (or its producing city). A promising
// tile across an ocean is not an expansion opportunity.
export function settleSite(s: GameState, origin: GridCoord, civId: string): GridCoord | undefined {
  const civ = s.civs.find(c => c.id === civId)!;
  const techs = civ.unlockedTechs;
  const maritime = CIVS_BY_ID[civ.templateId]?.personality.style === 'Maritime';
  const cities = Object.values(s.cities);
  const blocked = new Set(
    Object.values(s.units)
      .filter((u) => u.ownerCivId !== civId)
      .map((u) => getTileIndex(u.pos.x, u.pos.y, s.map.width)),
  );
  const hasCity = cities.some((c) => c.ownerCivId === civId);
  const originTile = tileAt(s, origin);
  if (
    !hasCity &&
    (!originTile.ownerCivId || originTile.ownerCivId === civId) &&
    !originTile.hasBarbarianCamp &&
    cities.every((c) => distance(s, c.pos, origin) > 2) &&
    TERRAIN_BY_ID[originTile.terrain]?.domain === 'land'
  ) {
    return origin;
  }
  const seen = new Set<number>(),
    queue = [origin];
  let bestSite: GridCoord | undefined;
  let bestScore = -Infinity;
  let found = 0;
  for (let head = 0; head < queue.length && found < 16; head++) {
    const p = queue[head]!,
      tile = tileAt(s, p);
    if (
      (!tile.ownerCivId || tile.ownerCivId === civId) &&
      !tile.hasBarbarianCamp &&
      cities.every((c) => distance(s, c.pos, p) > 2) &&
      TERRAIN_BY_ID[tile.terrain]?.domain === 'land'
    ) {
      let score = -distance(s, origin, p) * 0.5;
      for (const ring of [p, ...getNeighbors8(p, s.map.width, s.map.height)]) {
        const rt = tileAt(s, ring);
        const def = TERRAIN_BY_ID[rt.terrain];
        if (def) score += def.food + def.prod + def.trade;
        if (rt.resource) score += 4;
        if (maritime && rt.terrain === 'coast') score += 2;
      }
      if (score > bestScore) {
        bestScore = score;
        bestSite = p;
      }
      found++;
    }
    for (const n of getNeighbors8(p, s.map.width, s.map.height)) {
      const k = getTileIndex(n.x, n.y, s.map.width);
      if (seen.has(k) || blocked.has(k) || distance(s, origin, n) > 8) continue;
      seen.add(k);
      const t = tileAt(s, n);
      const terrain = TERRAIN_BY_ID[t.terrain]!;
      if ((terrain.domain === 'land' || (terrain.embarkTech && techs.includes(terrain.embarkTech))) &&
          (!t.ownerCivId || t.ownerCivId === civId))
        queue.push(n);
    }
  }
  return bestSite;
}
export function productionOrder(s: GameState, city: City): GameCommand | undefined {
  const civ = s.civs[s.activeCivIndex]!,
    personality = CIVS_BY_ID[civ.templateId]!.personality;
  const builds = getAvailableBuilds(s, city),
    units = Object.values(s.units),
    own = units.filter((u) => u.ownerCivId === civ.id);
  const cities = Object.values(s.cities).filter((c) => c.ownerCivId === civ.id);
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
  const needSettler =
    cities.length + own.filter((u) => UNITS_BY_ID[u.typeId]?.canFoundCity).length < 2 + civ.era &&
    city.population >= 2 &&
    settleSite(s, city.pos, civ.id);
  const wantsCulture = s.map.tiles.some(
    (t) =>
      t.resource &&
      !t.ownerCivId &&
      RESOURCES_BY_ID[t.resource]!.category !== 'bonus' &&
      (!RESOURCES_BY_ID[t.resource]!.revealTech ||
        civ.unlockedTechs.includes(RESOURCES_BY_ID[t.resource]!.revealTech!)) &&
      distance(s, city.pos, t) <= city.borderLevel + 1,
  );
  const ownCombat = own.filter((u) => UNITS_BY_ID[u.typeId]!.attack > 0);
  const ownNaval = own.filter((u) => UNITS_BY_ID[u.typeId]!.domain === 'naval');
  const coastalCities = cities.filter((c) =>
    getNeighbors8(c.pos, s.map.width, s.map.height).some(
      (n) => TERRAIN_BY_ID[tileAt(s, n).terrain]?.domain === 'naval',
    ),
  ).length;
  const desiredFleet =
    coastalCities === 0
      ? 0
      : Math.min(4, Math.max(1, Math.ceil(coastalCities / 2)) + (personality.style === 'Maritime' ? 1 : 0));
  const atWarNow = s.civs.some(
    (c) => c.id !== civ.id && c.templateId !== 'barbarians' && !isEliminated(s, c) && atWar(s, civ.id, c.id),
  );
  const candidates: { cmd: PlayerCommand; score: number }[] = [];
  for (const unit of builds.units) {
    const settler = unit.canFoundCity;
    if (unit.canAutoExplore) {
      if (civ.era !== 1 || !city.isCapital || threat > 0 || own.some(u => UNITS_BY_ID[u.typeId]?.canAutoExplore)) continue;
      const hasEscort = own.some(u => UNITS_BY_ID[u.typeId]!.attack > 0);
      const seekingContact = s.civs.some(c => c.id !== civ.id && c.templateId !== 'barbarians' &&
        !isEliminated(s, c) && !relation(s, civ.id, c.id).met);
      if (hasEscort && seekingContact) candidates.push({
        score: 2.5 * personality.expansion,
        cmd: { type: 'SET_PRODUCTION', cityId: city.id, kind: 'unit', id: unit.id },
      });
      continue;
    }
    if (settler && !needSettler) continue;
    const needShip = unit.domain === 'naval' && ownNaval.length < desiredFleet && threat === 0;
    if (!settler && !needShip && own.length >= cities.length * 3 + 4 && threat <= garrison) continue;
    const base = settler ? 2.2 : 1 + unit.defense * 0.33 + unit.attack * 0.25 + (needShip && (unit.cargoCapacity ?? 0) > 0 ? 0.6 : 0);
    const eraNeed = settler ? 1 : (1 + unit.era * 0.15) * (unit.domain === 'naval' ? (needShip ? 1.15 : 0.4) : 1);
    const urgency = settler
      ? 3
      : unit === defender && threat > garrison
        ? 5
        : needShip && ownNaval.length === 0 && !needSettler && ownCombat.length >= cities.length
          ? 6.5
          : needShip
            ? 3.8
            : unit.domain === 'land' && ownCombat.length < cities.length * 2 && !needSettler
              ? 2.2
              : unit.domain === 'land' && atWarNow
                ? 1.8
                : 1;
    const score =
      base * eraNeed * (settler ? personality.expansion : personality.military) * urgency;
    candidates.push({
      score,
      cmd: { type: 'SET_PRODUCTION', cityId: city.id, kind: 'unit', id: unit.id },
    });
  }
  for (const b of builds.buildings) {
    if (b.program) {
      if (threat > garrison || s.conquestOnly || cities.some(c => c.id !== city.id && c.productionQueue.some(p => p.id === b.id))) continue;
      const finish = b.program.yield === 'culture' ? civ.culturalMilestones >= CULTURAL_TARGET - 2 && civ.culturalMilestones < CULTURAL_TARGET && cities.some(c => c.wonders?.includes('united_nations')) :
        b.program.yield === 'gold' ? civ.unlockedTechs.includes('economics') && civ.gold < ECONOMIC_TARGET && civ.gold + b.program.amount * 2 >= ECONOMIC_TARGET :
        personality.style === 'Scholar' && civ.activeTechId === 'space_flight' && cities.some(c => c.wonders?.includes('apollo_program'));
      if (finish) candidates.push({ score: 20, cmd: {type:'SET_PRODUCTION',cityId:city.id,kind:'project',id:b.id} });
      continue;
    }
    if (b.kind === 'project') {
      if (threat <= garrison && caravanDestinations(s,city).length)
        candidates.push({score: 5 * personality.infrastructure, cmd:{type:'SET_PRODUCTION',cityId:city.id,kind:'project',id:b.id}});
      continue;
    }
    if (b.kind !== 'building') {
      const score =
        b.id === 'world_bank' || b.kind === 'module'
          ? 50
          : b.id === 'united_nations' && civ.culturalMilestones >= 12
            ? 40
            : b.id === 'apollo_program'
              ? 27
              : 7;
      candidates.push({
        score,
        cmd: { type: 'SET_PRODUCTION', cityId: city.id, kind: 'wonder', id: b.id },
      });
      continue;
    }
    const culture = b.id === 'temple' || b.id === 'library';
    const base =
      b.effects.science && personality.style !== 'Expansionist'
        ? 12
        : b.id === 'market' || b.id === 'bank'
          ? 11
          : b.id === 'broadcast_tower' && personality.style === 'Builder'
            ? 16
            : b.effects.tradeMultiplier ||
                b.effects.scienceMultiplier ||
                b.effects.productionMultiplier
              ? 6
              : culture
                ? 2.4
                : b.id === 'granary'
                  ? 2.3
                  : 1;
    const urgency = culture && wantsCulture ? 2.2 : 1;
    const eraNeed = city.population >= 2 ? 1.15 : 1;
    candidates.push({
      score: base * eraNeed * personality.infrastructure * urgency,
      cmd: { type: 'SET_PRODUCTION', cityId: city.id, kind: 'building', id: b.id },
    });
  }
  return choose(candidates);
}
function moveToward(s: GameState, u: Unit, target: GridCoord): PlayerCommand | undefined {
  if (!s.units[u.id]?.movesLeft || u.transportId) return;
  const reachable = getReachableTiles(s, u.id);
  const full = findPath(s, u.id, target)?.path;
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
export function runAiTurn(
  initial: GameState,
  onCommand?: (result: CommandResult) => void,
): CommandResult {
  if (initial.winner) return { nextState: initial, events: [] };
  let state = initial;
  const civ = initial.civs[initial.activeCivIndex]!,
    civId = civ.id;
  const events: SimEvent[] = [];
  const issue = (cmd: GameCommand | undefined) => {
    if (!cmd) return;
    const result = applyCommand(state, cmd);
    state = result.nextState;
    events.push(...result.events);
    onCommand?.(result);
  };
  const own = () => Object.values(state.units).filter((u) => u.ownerCivId === civId && !u.resting);
  const leader = CIVS_BY_ID[civ.templateId];
  if (civ.templateId === 'barbarians') {
    const camps = state.map.tiles.filter(t => t.hasBarbarianCamp);
    for (const raider of own()) {
      if (!raider.movesLeft || raider.transportId) continue;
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
      canFundAiExpense(state, state.civs[state.activeCivIndex]!, cost, minimumGold);
    const style = leader.personality.style;
    const priority = style === 'Expansionist' || style === 'Maritime' ? 'gold' : style === 'Aggressive' || style === 'Builder' ? 'production' : 'science';
    const government = GOVERNMENTS.filter(g => g.yieldType === priority && civ.unlockedTechs.includes(g.civic))
      .sort((a, b) => b.era - a.era)[0];
    if (government && government.id !== civ.governmentId)
      issue({ type: 'ADOPT_GOVERNMENT', civId, governmentId: government.id });
    if (canLaunch(civ)) issue({ type: 'LAUNCH_SPACESHIP', civId });
    for (const other of state.civs) {
      const pair = relation(state, civId, other.id);
      if (!pair.met || other.id === civId || other.templateId === 'barbarians' || isEliminated(state, other)) continue;
      const treasuryThreat = pair.status === 'war' && other.gold >= ECONOMIC_TARGET * 0.75;
      const agent = state.civs[state.activeCivIndex]!;
      if ((agent.spyReadyTurn ?? 0) <= state.turn && canFund(ESPIONAGE.fee, ESPIONAGE.fee * 3)) {
        const rivalCities = Object.values(state.cities).filter(city => city.ownerCivId === other.id);
        if (treasuryThreat || (pair.caughtSpiesUntil?.[other.id] ?? 0) > state.turn) {
          const options = rivalCities
            .map(city => ({ type: 'SPY_MISSION' as const, civId, rivalId: other.id, cityId: city.id, mission: 'payroll' as const }))
            .map(order => ({ order, preview: spyPreview(state, order) }))
            .filter(({ preview }) => !preview.reason && preview.amount * preview.odds / 100 > ESPIONAGE.fee)
            .sort((a, b) => b.preview.odds - a.preview.odds);
          if (options[0]) issue(options[0].order);
        } else if (pair.status === 'war') {
          const options = rivalCities
            .map(city => ({ type: 'SPY_MISSION' as const, civId, rivalId: other.id, cityId: city.id, mission: 'sabotage' as const }))
            .map(order => ({ order, preview: spyPreview(state, order) }))
            .filter(({ preview }) => !preview.reason && preview.amount >= 10)
            .sort((a, b) => b.preview.odds - a.preview.odds);
          if (options[0]) issue(options[0].order);
        } else if (
          agent.activeTechId &&
          other.unlockedTechs.includes(agent.activeTechId) &&
          pair.status !== 'alliance' &&
          (pair.friendshipUntil ?? 0) <= state.turn
        ) {
          const options = rivalCities
            .map(city => ({ type: 'SPY_MISSION' as const, civId, rivalId: other.id, cityId: city.id, mission: 'research' as const }))
            .map(order => ({ order, preview: spyPreview(state, order) }))
            .filter(({ preview }) => !preview.reason && preview.amount >= 10)
            .sort((a, b) => b.preview.odds - a.preview.odds);
          if (options[0]) issue(options[0].order);
        }
      }
      const factors = relationshipFactors(state, civId, other.id);
      const score = Object.values(factors).reduce((a, b) => a + b, 0);
      // A warning changes prices and treaties. It cannot be its own cause for war.
      const warScore = score - factors.Denunciation;
      const victoryThreat =
        other.arrivalTurn !== undefined ||
        other.culturalMilestones >= 17 ||
        Object.values(state.cities).some(c => c.ownerCivId === other.id && c.productionQueue[0]?.id === 'world_bank');
      const combatReady = own().filter((u) => UNITS_BY_ID[u.typeId]!.attack > 0).length;
      const earlyPeaceWindow = state.turn < 18 && warScore > -4;
      const aggressiveTrigger = style === 'Aggressive' && (warScore <= -1 || (state.turn >= 30 && warScore <= 0));
      if (
        !earlyPeaceWindow &&
        combatReady >= 3 &&
        pair.status === 'peace' &&
        (pair.friendshipUntil ?? 0) <= state.turn &&
        !hasActiveTruce(pair, state.turn) &&
        (warScore <= -2 || aggressiveTrigger || (victoryThreat && warScore <= 2))
      ) {
        if (style === 'Aggressive') issue({ type: 'DECLARE_WAR', civId, targetCivId: other.id });
        else if ((pair.denouncedUntil ?? 0) <= state.turn) issue({ type: 'DENOUNCE', civId, targetCivId: other.id });
        else if (state.turn >= pair.denouncedUntil! - TRADE_DURATION + 3)
          issue({ type: 'DECLARE_WAR', civId, targetCivId: other.id });
      }
      else if (
        pair.status === 'war' &&
        score >= 0 &&
        state.turn - (pair.pastWarTurn ?? state.turn) >= 8
      )
        issue({ type: 'OFFER_PEACE', civId, targetCivId: other.id });
      else if (pair.status === 'peace' && !pair.delegations?.includes(civId) && canFund(DELEGATION_COST, 35) && score > 0 &&
        !courtActionBlock(state, civId, other.id, 'SEND_DELEGATION'))
        issue({ type: 'SEND_DELEGATION', civId, targetCivId: other.id });
      else if (!other.isHuman && pair.status === 'peace' && score >= 4 && pair.delegations?.length === 2 &&
        !courtActionBlock(state, civId, other.id, 'DECLARE_FRIENDSHIP'))
        issue({ type: 'DECLARE_FRIENDSHIP', civId, targetCivId: other.id });
      else if (!other.isHuman && pair.status !== 'war' && !pair.deals.length && state.turn % TRADE_DURATION === 1) {
        const terms = merchantOffer(state, state.civs[state.activeCivIndex]!, other);
        if (terms && canFund(terms.offer.gold)) issue({ type: 'TRADE_DEAL', civId, targetCivId: other.id, ...terms });
      }
    }
    if (!civ.activeTechId) {
      const goal =
        (leader.personality.style === 'Expansionist' || leader.personality.style === 'Maritime') &&
        !civ.unlockedTechs.includes('economics')
          ? 'economics'
          : leader.personality.style === 'Builder' && !civ.unlockedTechs.includes('democracy')
            ? 'democracy'
            : 'space_flight';
      const path = new Set<string>();
      const visit = (id: string) => {
        if (path.has(id) || civ.unlockedTechs.includes(id)) return;
        path.add(id);
        TECHS_BY_ID[id]!.prerequisites.forEach(visit);
      };
      visit(goal);
      const tech = getAvailableTechs(state, civId).sort(
        (a, b) => a.cost * (path.has(a.id) ? 0.65 : 1) - b.cost * (path.has(b.id) ? 0.65 : 1),
      )[0];
      if (tech) issue({ type: 'SELECT_TECH', civId, techId: tech.id });
    }
    for (const city of Object.values(state.cities)) {
      if (city.ownerCivId !== civId) continue;
      if (civ.unlockedTechs.includes(EARTHWORKS_TECH.id)) {
        const neighbors = (p: GridCoord) => getNeighbors8(p, state.map.width, state.map.height);
        const openLand = (p: GridCoord) => TERRAIN_BY_ID[tileAt(state, p).terrain]!.domain === 'land';
        // An isolated city can open a pass to surveyed land beyond its ring of peaks.
        if (!neighbors(city.pos).some(openLand)) {
          const pass = terraformPlots(state, city).find(({tile, work}) => work.from === 'mountain' &&
            distance(state, tile, city.pos) === 1 && canFund(work.gold, 2 * work.gold) &&
            neighbors(tile).some(p => !same(p, city.pos) && isVisible(state, p) && openLand(p)));
          if (pass) issue({type:'TERRAFORM_TILE', cityId:city.id, tile:{x:pass.tile.x, y:pass.tile.y}, from:pass.work.from});
        }
      }
      if ((city.caravans ?? 0) > (city.tradeRoutes?.length ?? 0)) {
        const routes = caravanDestinations(state,city);
        const destination = routes.find(r => r.city.ownerCivId !== civId) ?? routes[0];
        if (destination && civ.unlockedTechs.includes(BUILDINGS_BY_ID.caravan!.unlockTech!))
          issue({type:'SEND_CARAVAN',cityId:city.id,destinationId:destination.city.id});
      }
      if (civ.unlockedTechs.includes('railroads')) {
        for (const route of city.tradeRoutes ?? []) {
          if (route.buildingRail) continue;
          const quote = railwayQuote(state,city,route);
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
      // Emergency-buy a land defender if a wartime enemy threatens this city and treasury allows.
      const cityThreat = Object.values(state.units)
        .filter(
          (u) =>
            !u.transportId &&
            UNITS_BY_ID[u.typeId]!.attack > 0 &&
            atWar(state, civId, u.ownerCivId) &&
            isVisible(state, u.pos) &&
            distance(state, city.pos, u.pos) <= 4,
        )
        .reduce((n, u) => n + (UNITS_BY_ID[u.typeId]!.attack ?? 0) * (u.isArmy ? 2.25 : 1), 0);
      const cityGarrison = own()
        .filter((u) => same(u.pos, city.pos) && UNITS_BY_ID[u.typeId]!.attack > 0)
        .reduce((n, u) => n + (UNITS_BY_ID[u.typeId]!.defense ?? 0) * (u.isArmy ? 2.25 : 1), 0);
      if (cityThreat > cityGarrison) {
        const emergency = available.units
          .filter((u) => u.attack > 0 && u.domain === 'land' && !u.canFoundCity)
          .sort((a, b) => b.defense - a.defense || b.attack - a.attack)[0];
        if (emergency) {
          const buyPrice = productionGoldPrice(currentCiv, { kind: 'unit', id: emergency.id }, 0);
          if (canFund(buyPrice)) {
            issue({ type: 'BUY_UNIT', cityId: city.id, unitTypeId: emergency.id });
          }
        }
      }
      const focus =
        project?.kind === 'wonder'
          ? 'production'
          : currentCiv.era >= 2 &&
              city.population >= 3 &&
              (leader.personality.style === 'Expansionist' || leader.personality.style === 'Maritime' || currentCiv.gold < 50)
            ? 'trade'
            : 'balanced';
      if (focus !== city.focus) issue({ type: 'SET_CITY_FOCUS', cityId: city.id, focus });
      while (state.cities[city.id]!.pendingImprovements) {
        const plot = growthPlots(state, state.cities[city.id]!)[0];
        if (!plot) break;
        issue({ type: 'IMPROVE_TILE', cityId: city.id, tile: { x: plot.tile.x, y: plot.tile.y } });
      }
      if (
        eligible && project.kind === 'building' &&
        ['market', 'bank', 'library', 'factory', 'university'].includes(project.id)
      ) {
        const price = calculateRushBuyCost(
          getProductionItemCost('building', project.id, civ),
          city.productionProgress,
        );
        if (
          canFund(price, price + 50) &&
          city.productionProgress > 0
        )
          issue({ type: 'RUSH_BUY', cityId: city.id });
      }
      const freshCity = state.cities[city.id]!;
      const freshAvailable = getAvailableBuilds(state, freshCity);
      const freshProject = freshCity.productionQueue[0];
      const priority = freshAvailable.buildings.find(
        (b) =>
          b.id === 'world_bank' ||
          b.kind === 'module' ||
          (b.id === 'apollo_program' && civ.unlockedTechs.includes('space_flight')),
      );
      if (priority && freshProject?.kind !== 'wonder')
        issue({ type: 'SET_PRODUCTION', cityId: city.id, kind: 'wonder', id: priority.id });
      else if (!eligible) issue(productionOrder(state, freshCity));
    }
    for (const order of unitUpgradeRoster(state, civId)) {
      if (!order.reason && canFund(order.costGold))
        issue({type:'UPGRADE_UNIT', unitId:order.unit.id, targetTypeId:order.target.id});
    }
    const threatenedCities = Object.values(state.cities).filter(
      (c) =>
        c.ownerCivId === civId &&
        Object.values(state.units).some(
          (e) => atWar(state, civId, e.ownerCivId) && distance(state, c.pos, e.pos) <= 2,
        ),
    );
    const siege = (u: Unit) => threatenedCities.some((c) => same(c.pos, u.pos));
    const reserved = new Set<string>();
    // Reserve the strongest combat defender in every owned city so offensives never leave cities empty.
    const cityGuards = new Set<string>();
    const ownCities = Object.values(state.cities).filter((c) => c.ownerCivId === civId);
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
      if (defenders[0]) cityGuards.add(defenders[0].id);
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
      if (group.every((u) => distance(state, state.units[u.id]!.pos, anchor.pos) <= 1))
        issue({ type: 'FORM_ARMY', tile: anchor.pos, unitTypeId: anchor.typeId });
    }
    if (atWarNow) {
      for (const city of ownCities) {
        if (own().some((u) => !u.transportId && same(u.pos, city.pos) && UNITS_BY_ID[u.typeId]!.attack > 0)) continue;
        // At war: recall the nearest healthy available land defender within 4 tiles to garrison an undefended city.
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
    }
    // Naval transport embark/disembark: load spare land attackers onto adjacent transports and land near enemy cities.
    const enemyCityList = Object.values(state.cities).filter(
      (c) =>
        atWar(state, civId, c.ownerCivId) &&
        hasBit(state.civs[state.activeCivIndex]!.exploredBitset, getTileIndex(c.pos.x, c.pos.y, state.map.width)),
    );
    for (const ship of own()) {
      if (ship.transportId || (UNITS_BY_ID[ship.typeId]?.cargoCapacity ?? 0) <= 0) continue;
      // Disembark passengers onto open land adjacent to the ship when near an enemy city or far from home.
      for (const pid of [...ship.cargoUnitIds]) {
        const passenger = state.units[pid];
        if (!passenger) continue;
        const shores = getNeighbors8(ship.pos, state.map.width, state.map.height).filter((p) =>
          canDisembark(state, passenger, p),
        );
        const nearEnemy = enemyCityList.some((c) => distance(state, ship.pos, c.pos) <= 6);
        const awayFromHome = !ownCities.some((c) => distance(state, ship.pos, c.pos) <= 4);
        if (shores.length && (nearEnemy || awayFromHome)) {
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
      // Embark adjacent spare land combat units when at war with an overseas target.
      if (enemyCityList.length && ship.cargoUnitIds.length < (UNITS_BY_ID[ship.typeId]?.cargoCapacity ?? 0)) {
        for (const soldier of own()) {
          if (
            soldier.movesLeft <= 0 ||
            soldier.transportId ||
            cityGuards.has(soldier.id) ||
            reserved.has(soldier.id) ||
            UNITS_BY_ID[soldier.typeId]!.attack <= 0
          )
            continue;
          if (canEmbark(state, soldier, ship)) {
            issue({ type: 'EMBARK', unitId: soldier.id, shipId: ship.id });
            reserved.add(soldier.id);
            if (ship.cargoUnitIds.length >= (UNITS_BY_ID[ship.typeId]?.cargoCapacity ?? 0)) break;
          }
        }
      }
    }
    for (const u of own()) {
      if (!u.movesLeft || u.transportId || reserved.has(u.id)) continue;
      if (UNITS_BY_ID[u.typeId]?.canFoundCity) {
        const site = settleSite(state, u.pos, civId);
        if (site && !same(site, u.pos)) issue(moveToward(state, u, site));
        if (site && same(state.units[u.id]!.pos, site))
          issue({ type: 'FOUND_CITY', settlerId: u.id });
        continue;
      }
      if (
        UNITS_BY_ID[u.typeId]!.attack > 0 &&
        u.hp <= Math.floor(u.maxHp / 2) &&
        !cityGuards.has(u.id) &&
        !Object.values(state.units).some(
          (e) =>
            !e.transportId &&
            atWar(state, civId, e.ownerCivId) &&
            isVisible(state, e.pos) &&
            distance(state, u.pos, e.pos) <= 2,
        )
      ) {
        issue({ type: 'REST_UNIT', unitId: u.id });
        continue;
      }
      const reachableMap = getReachableTiles(state, u.id);
      const reachable = [...reachableMap.values()];
      const isSoleGuard =
        cityGuards.has(u.id) &&
        own().filter((other) => !other.transportId && same(other.pos, u.pos) && UNITS_BY_ID[other.typeId]!.attack > 0)
          .length <= 1;
      const attacks = reachable
        .filter((t) => t.isAttackTarget && isVisible(state, t.coord) && (!isSoleGuard || t.shot))
        .map((t) => {
          const preview = previewCombat(state, u.id, t.coord);
          const defender = preview?.defenderId ? state.units[preview.defenderId] : undefined;
          const owner =
            defender?.ownerCivId ??
            preview?.siteOwnerId;
          const priority = !defender
            ? 5
            : (UNITS_BY_ID[defender.typeId]?.canFoundCity || defender.typeId === 'catapult')
              ? 4
              : defender.isArmy && defender.hp < defender.maxHp
                ? 3
                : 2;
          return {
            t,
            prob: preview?.shot?.hitProbability ?? preview?.winProbability ?? 0,
            priority,
            hostile: owner && atWar(state, civId, owner),
          };
        })
        .filter((a) => a.hostile && (a.t.shot || a.prob >= (leader.personality.style === 'Aggressive' ? 50 : 62)))
        .sort((a, b) => b.priority - a.priority || b.prob - a.prob);
      let attacked = false;
      for (const { t } of attacks) {
        if (!state.units[u.id]?.movesLeft) break;
        if (!t.shot && distance(state, u.pos, t.coord) > 1) {
          const approach = reachablePath(reachableMap, t.coord).slice(0, -1);
          if (approach?.length) issue({ type: 'MOVE_UNIT', unitId: u.id, path: approach });
        }
        const now = state.units[u.id]!;
        if (now.movesLeft && (t.shot || distance(state, now.pos, t.coord) === 1)) {
          issue({ type: 'ATTACK_TILE', attackerId: u.id, target: t.coord });
          attacked = true;
          break;
        }
      }
      if (attacked || !state.units[u.id]?.movesLeft) continue;
      const refit = unitUpgrade(state, u);
      if (refit && tileAt(state, u.pos).ownerCivId !== civId && canFund(refit.costGold)) {
        const home = reachable.filter(t => !t.isAttackTarget && !t.isSwap && tileAt(state,t.coord).ownerCivId === civId)
          .sort((a,b) => a.cost - b.cost).find(t => !unitUpgrade(state,{...u, pos:t.coord})?.reason);
        if (home) {
          issue(moveToward(state,u,home.coord));
          const ready = unitUpgrade(state,state.units[u.id]!);
          if (ready && !ready.reason) issue({type:'UPGRADE_UNIT',unitId:u.id,targetTypeId:ready.target.id});
          continue;
        }
      }
      const targets = UNITS_BY_ID[u.typeId]!.attack === 0 ? [] : Object.values(state.cities).filter(
        (c) =>
          atWar(state, civId, c.ownerCivId) &&
          hasBit(
            state.civs[state.activeCivIndex]!.exploredBitset,
            getTileIndex(c.pos.x, c.pos.y, state.map.width),
          ),
      );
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
            tile.resource &&
            RESOURCES_BY_ID[tile.resource]!.category === 'strategic' &&
            tile.connectedResource &&
            tile.ownerCivId &&
            atWar(state, civId, tile.ownerCivId);
          const advance = targets.some(
            (c) => distance(state, t.coord, c.pos) < distance(state, u.pos, c.pos),
          );
          const score =
            (strategic ? 12 : 0) + (tile.hasRuins || tile.hasVillage ? 10 : 0) + (advance ? 5 : 0) + unseen;
          return { score, t };
        });
      const best = Math.max(...candidates.map((c) => c.score));
      // Keep the reserved city guard fortified in its city rather than abandoning it.
      if (cityGuards.has(u.id)) {
        if (!u.fortified && u.movesLeft > 0) issue({ type: 'FORTIFY_UNIT', unitId: u.id });
        continue;
      }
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
  return { nextState: state, events };
}
