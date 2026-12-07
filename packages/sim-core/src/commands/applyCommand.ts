import { createUnit, isCoastEmbarked, unitUpgrade } from '../systems/units.js';
import { sampleCampaign, ARRIVAL_TURNS, canContinueConquest, spaceshipLaunchBlock, isEliminated, removeDefeatedForces } from '../systems/victory.js';
import { aimPeaceBlock } from '../systems/warAims.js';
import { depositCopies, foundingSiteBlock, rebuildBorders } from '../systems/borders.js';
import { isPlayerSeat } from '../systems/treasury.js';
import { caravanDestinations, caravanFleet, railwayQuote, closeHostileRoutes } from '../systems/caravans.js';
import {
  atWar,
  hasActiveTruce,
  offerBlock,
  settleTribute,
  canOfferAlliance,
  courtActionBlock,
  embargoBlock,
  relation,
  remember,
  resolveDiplomacy,
  resolveEmbargo,
  resolveVetoUn,
  updateContacts,
  validateDealTerms,
} from '../systems/diplomacy.js';
import { governmentBlock } from '../systems/perks.js';
import { BALANCE, BUILDINGS_BY_ID, CIVS_BY_ID, GOVERNMENTS_BY_ID, UNITS_BY_ID } from '@meridian/content';
import { recordInvestment } from '../systems/treasury.js';
import { chebyshevDistance, getTileIndex, wrapX } from '../grid/iso.js';
import { nextRandom } from '../rng/mulberry32.js';
import type { GameState } from '../state/types.js';
import { rallyUnits } from '../systems/rally.js';
import { exploreTurn } from '../systems/exploration.js';
import { moveAlongPath, resumeMarches, validMarchPath } from '../systems/march.js';
import { nextCityName } from '../systems/cityNames.js';
import { applyResearchInsights } from '../systems/researchInsights.js';
import { resolveSpyMission } from '../systems/espionage.js';
import { visitSite } from '../systems/discoveries.js';
import { canShootTarget, recoverSiteDefenses, siteDefense, resolveCombat, selectBestDefender } from '../systems/combat.js';
import {
  productionGoldPrice,
  trainCityUnit,
  completeCityProduction,
  getAvailableBuilds,
  cityWorkforce,
  growthPlots,
  terraformPlots,
  startWorldBank,
  isProductionAvailable,
  getProductionItemCost,
  resolveEndTurn,
  getAvailableTechs,
  pendingGovernmentTier,
  latestGovernmentTier,
} from '../systems/economy.js';
import { armyCandidates, canEmbark, canDisembark, getMoveGroup, getTileMoveCost, surpriseWarTarget } from '../systems/pathfinding.js';
import { recomputeVisibility } from '../systems/visibility.js';
import type { CommandResult, GameCommand, SimEvent } from './types.js';

const PURE_CITY_COMMANDS = new Set<GameCommand['type']>([
  'SET_PRODUCTION', 'QUEUE_PRODUCTION', 'EDIT_QUEUE', 'TOGGLE_WORK_TILE', 'SET_CITY_FOCUS',
]);
const PURE_CIV_COMMANDS = new Set<GameCommand['type']>([
  'SELECT_TECH', 'DEFER_GOVERNMENT', 'ACKNOWLEDGE_ERA', 'ADOPT_GOVERNMENT',
]);

// Keep snapshots replayable without copying collections a command never mutates.
function cloneState(state: GameState, cmd: GameCommand): GameState {
  if (PURE_CITY_COMMANDS.has(cmd.type)) {
    const cities: GameState['cities'] = {};
    for (const city of Object.values(state.cities))
      cities[city.id] = {
        ...city,
        wonders: [...(city.wonders ?? [])],
        buildings: [...city.buildings],
        productionQueue: [...city.productionQueue],
      };
    return { ...state, cities };
  }
  if (PURE_CIV_COMMANDS.has(cmd.type)) {
    const civs = state.civs.map((c) => ({
      ...c,
      spaceshipModules: [...c.spaceshipModules],
      exploredBitset: [...c.exploredBitset],
      visibleBitset: [...c.visibleBitset],
      unlockedTechs: [...c.unlockedTechs],
    }));
    return { ...state, civs };
  }
  const changesTerritory = ['END_TURN', 'FOUND_CITY', 'ATTACK_TILE', 'TERRAFORM_TILE'].includes(cmd.type) ||
    (cmd.type === 'OFFER_PEACE' && cmd.settleAim) ||
    (cmd.type === 'RESPOND_DIPLOMACY_OFFER' && cmd.accept && state.pendingOffers?.some(o => o.id === cmd.offerId && o.settleAim));
  const tiles = changesTerritory ? state.map.tiles.map((t) => ({ ...t })) : state.map.tiles.slice();
  const units: GameState['units'] = {};
  for (const unit of Object.values(state.units))
    units[unit.id] = { ...unit, cargoUnitIds: [...unit.cargoUnitIds] };
  const cities: GameState['cities'] = {};
  for (const city of Object.values(state.cities))
    cities[city.id] = {
      ...city,
      wonders: [...(city.wonders ?? [])],
      buildings: [...city.buildings],
      productionQueue: [...city.productionQueue],
    };
  const diplomacy: GameState['diplomacy'] = {};
  for (const [key, pair] of Object.entries(state.diplomacy))
    diplomacy[key] = { ...pair, deals: [...pair.deals] };
  const civs = state.civs.map((c) => ({
    ...c,
    spaceshipModules: [...c.spaceshipModules],
    exploredBitset: [...c.exploredBitset],
    visibleBitset: [...c.visibleBitset],
    unlockedTechs: [...c.unlockedTechs],
  }));
  const pendingOffers = state.pendingOffers?.map((o) => ({
    ...o,
    ...(o.terms && {
      terms: {
        offer: { ...o.terms.offer, resources: [...o.terms.offer.resources] },
        request: { ...o.terms.request, resources: [...o.terms.request.resources] },
      },
    }),
  }));
  return {
    ...state,
    units,
    cities,
    civs,
    diplomacy,
    ...(pendingOffers && { pendingOffers }),
    map: { ...state.map, tiles },
  };
}

function reject(
  nextState: GameState,
  commandType: GameCommand['type'],
  reason: string,
): CommandResult {
  return {
    nextState,
    events: [{ type: 'COMMAND_REJECTED', commandType, reason }],
  };
}

export function applyCommand(state: GameState, cmd: GameCommand): CommandResult {
  const result = resolveCommand(state, cmd);
  applyResearchInsights(result, state.civs[state.activeCivIndex]!.id);
  return result;
}

function resolveCommand(state: GameState, cmd: GameCommand): CommandResult {
  if (cmd.type === 'CONTINUE_CONQUEST') {
    if (!canContinueConquest(state) || !state.civs.some(c => c.isHuman && c.id === cmd.civId))
      return reject(state, cmd.type, 'This campaign cannot continue');
    const nextState: GameState = { ...state, winner: null, conquestOnly: true };
    delete nextState.victoryTurn;
    return { nextState, events: [{ type: 'CONQUEST_CONTINUED', civId: cmd.civId }] };
  }
  if (state.winner) return reject(state, cmd.type, 'The campaign has ended');
  const active = state.civs[state.activeCivIndex]!;
  if (cmd.type === 'AI_CHOICE') {
    if (!cmd.choices.length) return reject(state, cmd.type, 'No choices');
    const rng = { rngState: state.rngState };
    const choice = cmd.choices[Math.floor(nextRandom(rng) * cmd.choices.length)]!;
    return resolveCommand({ ...state, rngState: rng.rngState }, choice);
  }
  const actor =
    'civId' in cmd
      ? cmd.civId
      : 'cityId' in cmd
        ? state.cities[cmd.cityId]?.ownerCivId
        : 'settlerId' in cmd
          ? state.units[cmd.settlerId]?.ownerCivId
          : 'attackerId' in cmd
            ? state.units[cmd.attackerId]?.ownerCivId
            : 'unitId' in cmd
              ? state.units[cmd.unitId]?.ownerCivId
              : active.id;
  if (actor !== active.id) return reject(state, cmd.type, 'Not active civilization');
  const unitId =
    'unitId' in cmd
      ? cmd.unitId
      : 'settlerId' in cmd
        ? cmd.settlerId
        : 'attackerId' in cmd
          ? cmd.attackerId
          : undefined;
  if (unitId && state.units[unitId]?.skippedMoves)
    return reject(state, cmd.type, 'This unit skipped its turn');
  if (unitId && state.units[unitId]?.transportId && cmd.type !== 'DISEMBARK')
    return reject(state, cmd.type, 'Disembark first');
  if (unitId && (cmd.type === 'ATTACK_TILE' || cmd.type === 'FORTIFY_UNIT') &&
      state.units[unitId] && isCoastEmbarked(state, state.units[unitId]!))
    return reject(state, cmd.type, 'Land on shore first');
  if (unitId && state.units[unitId]?.resting && cmd.type !== 'WAKE_UNIT')
    return reject(state, cmd.type, 'Wake this unit first');
  const nextState = cloneState(state, cmd);
  const { width, height, tiles } = nextState.map;

  switch (cmd.type) {
    case 'SPY_MISSION':
      return { nextState, events: [resolveSpyMission(nextState, cmd)] };
    case 'EMBARGO': {
      const event = resolveEmbargo(nextState, cmd.civId, cmd.targetCivId);
      if (event.type === 'COMMAND_REJECTED') return reject(state, cmd.type, event.reason);
      return { nextState, events: [event, ...closeHostileRoutes(nextState)] };
    }
    case 'VETO_UN': {
      const event = resolveVetoUn(nextState, cmd.civId, cmd.targetCivId);
      if (event.type === 'COMMAND_REJECTED') return reject(state, cmd.type, event.reason);
      return { nextState, events: [event] };
    }
    case 'DECLARE_WAR':
    case 'SEND_DELEGATION':
    case 'DECLARE_FRIENDSHIP':
    case 'DENOUNCE':
    case 'OFFER_PEACE':
    case 'OFFER_ALLIANCE':
    case 'CANCEL_ALLIANCE':
    case 'DEMAND_TRIBUTE':
    case 'TRADE_DEAL': {
      const followUps: SimEvent[] = [];
      const event = resolveDiplomacy(nextState, cmd, false, false, followUps);
      if (event.type === 'DIPLOMACY_CHANGED' && (cmd.type === 'DECLARE_WAR' || cmd.type === 'DENOUNCE' || cmd.type === 'CANCEL_ALLIANCE') &&
          cmd.motive && !isPlayerSeat(nextState, active)) event.motive = cmd.motive;
      if (event.type === 'DIPLOMACY_CHANGED' && cmd.type === 'DECLARE_WAR' && nextState.pendingOffers?.length) {
        nextState.pendingOffers = nextState.pendingOffers.filter(
          (o) =>
            !((o.fromCivId === cmd.civId && o.toCivId === cmd.targetCivId) ||
              (o.fromCivId === cmd.targetCivId && o.toCivId === cmd.civId)),
        );
      }
      if (event.type === 'COMMAND_REJECTED') return reject(state, cmd.type, event.reason);
      const war = cmd.type === 'DECLARE_WAR';
      if (war) {
        const fighting = new Set(followUps.flatMap(e => e.type === 'ALLY_JOINED_WAR' ? [e.civId] : []));
        if (fighting.size && nextState.pendingOffers?.length)
          nextState.pendingOffers = nextState.pendingOffers.filter(o =>
            !(fighting.has(o.fromCivId) && o.toCivId === cmd.civId) && !(fighting.has(o.toCivId) && o.fromCivId === cmd.civId));
        for (const civ of nextState.civs) recomputeVisibility(nextState, civ.id);
      }
      const closures = war ? closeHostileRoutes(nextState) : [];
      return { nextState, events: [event, ...followUps, ...closures] };
    }
    case 'PROPOSE_DIPLOMACY': {
      const rival = nextState.civs.find((c) => c.id === cmd.recipientCivId);
      if (!rival || rival.templateId === 'barbarians' || isEliminated(nextState, rival) || !isPlayerSeat(nextState, rival))
        return reject(state, cmd.type, 'Civilization unavailable');
      if (cmd.civId === cmd.recipientCivId) return reject(state, cmd.type, 'Cannot propose to yourself');
      const pair = relation(nextState, cmd.civId, cmd.recipientCivId);
      if (!pair.met) return reject(state, cmd.type, 'Contact required');
      if ((pair.offerCooldownUntil?.[cmd.civId] ?? 0) > state.turn)
        return reject(state, cmd.type, 'Proposal cooldown active');
      if (
        nextState.pendingOffers?.some(
          (o) => o.fromCivId === cmd.civId && o.toCivId === cmd.recipientCivId && o.kind === cmd.kind,
        )
      )
        return reject(state, cmd.type, 'A matching proposal is already pending');
      if (cmd.kind === 'peace' && pair.status !== 'war')
        return reject(state, cmd.type, 'Already at peace');
      if (cmd.settleAim) {
        if (cmd.kind !== 'peace' || cmd.terms) return reject(state,cmd.type,'Choose a single peace settlement.');
        const blocked = aimPeaceBlock(nextState,cmd.civId,cmd.recipientCivId);
        if (blocked) return reject(state,cmd.type,blocked);
      }
      if (cmd.kind === 'friendship') {
        const proposer = nextState.civs.find((c) => c.id === cmd.civId);
        if (proposer && isPlayerSeat(nextState, proposer)) {
          if (pair.status !== 'peace') return reject(state, cmd.type, pair.status === 'alliance' ? 'You are already allies.' : 'Make peace before declaring friendship.');
          if ((pair.denouncedUntil ?? 0) > state.turn) return reject(state, cmd.type, 'Denunciation ends on turn ' + pair.denouncedUntil + '.');
          if ((pair.friendshipUntil ?? 0) > state.turn) return reject(state, cmd.type, 'Friendship ends on turn ' + pair.friendshipUntil + '.');
        } else {
          const blocked = courtActionBlock(nextState, cmd.civId, cmd.recipientCivId, 'DECLARE_FRIENDSHIP');
          if (blocked) return reject(state, cmd.type, blocked);
        }
      }
      if (cmd.kind === 'alliance' && !canOfferAlliance(pair, state.turn))
        return reject(state, cmd.type, 'Requires friendship or an active supply agreement');
      if (cmd.kind === 'join_war' || cmd.kind === 'join_embargo') {
        if (pair.status !== 'alliance') return reject(state, cmd.type, 'Only allies can request joint action.');
        if (!cmd.aboutCivId || cmd.aboutCivId === cmd.civId || cmd.aboutCivId === cmd.recipientCivId)
          return reject(state, cmd.type, 'Choose a third civilization.');
        const about = nextState.civs.find(c => c.id === cmd.aboutCivId);
        if (!about || about.templateId === 'barbarians' || isEliminated(nextState, about) || !relation(nextState, cmd.recipientCivId, cmd.aboutCivId).met)
          return reject(state, cmd.type, 'Target civilization unavailable.');
        if (cmd.kind === 'join_war' && atWar(nextState, cmd.recipientCivId, cmd.aboutCivId))
          return reject(state, cmd.type, 'Already at war with that civilization.');
        if (cmd.kind === 'join_embargo' && embargoBlock(nextState, cmd.recipientCivId, cmd.aboutCivId))
          return reject(state, cmd.type, embargoBlock(nextState, cmd.recipientCivId, cmd.aboutCivId)!);
      }
      if (cmd.kind === 'tribute') {
        const gold = cmd.terms?.request.gold ?? 0;
        const proposer = nextState.civs.find(c => c.id === cmd.civId)!;
        if (pair.status !== 'peace' || (pair.friendshipUntil ?? 0) > state.turn || hasActiveTruce(pair, state.turn))
          return reject(state, cmd.type, 'Tribute can only be demanded from a court at peace.');
        if (!Number.isSafeInteger(gold) || gold < 1 || gold > rival.gold)
          return reject(state, cmd.type, 'They do not have that much gold.');
        if ((proposer.lastTributeDemand ?? -Infinity) + BALANCE.tribute.cooldownTurns > state.turn)
          return reject(state, cmd.type, 'Tribute was demanded too recently.');
        proposer.lastTributeDemand = state.turn;
      }
      let clonedTerms: typeof cmd.terms;
      if (cmd.kind === 'tribute')
        clonedTerms = { offer: { gold: 0, resources: [] }, request: { gold: cmd.terms!.request.gold, resources: [] } };
      else if (cmd.kind === 'trade') {
        const invalid = validateDealTerms(nextState, cmd.civId, cmd.recipientCivId, cmd.terms);
        if (invalid) return reject(state, cmd.type, invalid);
        clonedTerms = {
          offer: {
            gold: cmd.terms!.offer.gold,
            resources: [...cmd.terms!.offer.resources],
            ...(cmd.terms!.offer.charts ? { charts: true } : {}),
          },
          request: {
            gold: cmd.terms!.request.gold,
            resources: [...cmd.terms!.request.resources],
            ...(cmd.terms!.request.charts ? { charts: true } : {}),
          },
        };
      }
      nextState.nextEntitySeq += 1;
      const proposerIdx = nextState.civs.findIndex((c) => c.id === cmd.civId);
      const recipientIdx = nextState.civs.findIndex((c) => c.id === cmd.recipientCivId);
      const offer = {
        id: `offer_${nextState.nextEntitySeq}`,
        fromCivId: cmd.civId,
        toCivId: cmd.recipientCivId,
        kind: cmd.kind,
        ...(cmd.settleAim && {settleAim:true as const,aim:{...pair.warAim!}}),
        ...(cmd.aboutCivId && { aboutCivId: cmd.aboutCivId }),
        ...(cmd.kind === 'tribute' && cmd.motive === 'tribute-leverage' && !isPlayerSeat(nextState, active) && {motive:cmd.motive}),
        ...(clonedTerms && { terms: clonedTerms }),
        expiresTurn: state.turn + (recipientIdx > proposerIdx ? 1 : 2),
      };
      nextState.pendingOffers = [...(nextState.pendingOffers ?? []), offer];
      return { nextState, events: [{ type: 'DIPLOMACY_OFFER_RECEIVED', offer }] };
    }
    case 'RESPOND_DIPLOMACY_OFFER': {
      const offers = nextState.pendingOffers ?? [];
      const offer = offers.find((o) => o.id === cmd.offerId && o.toCivId === cmd.civId);
      if (!offer) return reject(state, cmd.type, 'Proposal no longer available');
      nextState.pendingOffers = offers.filter((o) => o.id !== offer.id);
      if (offer.kind === 'tribute') {
        const gold = offer.terms?.request.gold ?? 0;
        if (!Number.isSafeInteger(gold) || gold < 1) return reject(state, cmd.type, 'Invalid tribute amount.');
        const payer = nextState.civs.find(c => c.id === offer.toCivId)!;
        const pays = cmd.accept && gold <= payer.gold && relation(nextState, offer.fromCivId, offer.toCivId).status === 'peace';
        if (cmd.accept && !pays) return reject(state, cmd.type, 'You cannot pay this tribute now.');
        const settled = settleTribute(nextState, offer.fromCivId, offer.toCivId, gold, pays);
        return { nextState, events: [settled, { type: 'DIPLOMACY_OFFER_RESOLVED', offerId: offer.id,
          fromCivId: offer.fromCivId, toCivId: offer.toCivId, kind: offer.kind, accepted: pays }] };
      }
      if (!cmd.accept) {
        const pair = relation(nextState, offer.fromCivId, offer.toCivId);
        pair.offerCooldownUntil = { ...(pair.offerCooldownUntil ?? {}), [offer.fromCivId]: state.turn + 6 };
        if (offer.kind === 'join_war' || offer.kind === 'join_embargo') {
          remember(nextState, offer.fromCivId, offer.toCivId, 'refused_ally', -2, 15);
        }
        return {
          nextState,
          events: [
            {
              type: 'DIPLOMACY_OFFER_RESOLVED',
              offerId: offer.id,
              fromCivId: offer.fromCivId,
              toCivId: offer.toCivId,
              kind: offer.kind,
              accepted: false,
            },
          ],
        };
      }
      if (offer.kind === 'join_war' || offer.kind === 'join_embargo') {
        if (!offer.aboutCivId) return reject(state, cmd.type, 'Target civilization missing');
        const followUps: SimEvent[] = [];
        const actEv = offer.kind === 'join_war'
          ? resolveDiplomacy(nextState, { type: 'DECLARE_WAR', civId: offer.toCivId, targetCivId: offer.aboutCivId, motive: 'coalition' }, false, false, followUps)
          : resolveEmbargo(nextState, offer.toCivId, offer.aboutCivId);
        if (actEv.type === 'COMMAND_REJECTED') return reject(state, cmd.type, actEv.reason);
        remember(nextState, offer.fromCivId, offer.toCivId, 'honored_pact', BALANCE.memory.pactHonoredBonus, 20);
        const closures = closeHostileRoutes(nextState);
        return {
          nextState,
          events: [
            actEv, ...followUps, ...closures,
            { type: 'DIPLOMACY_OFFER_RESOLVED', offerId: offer.id, fromCivId: offer.fromCivId, toCivId: offer.toCivId, kind: offer.kind, accepted: true },
          ],
        };
      }
      if (offer.settleAim) {
        if (offer.expiresTurn < state.turn) return reject(state,cmd.type,'This peace proposal expired.');
        const blocked = offerBlock(nextState,offer);
        if (blocked) return reject(state,cmd.type,blocked);
      }
      if (offer.kind === 'trade' && !offer.terms) {
        return reject(state, cmd.type, 'Trade proposal terms missing');
      }
      const action =
        offer.kind === 'peace'
          ? ({ type: 'OFFER_PEACE', civId: offer.fromCivId, targetCivId: offer.toCivId, ...(offer.settleAim && {settleAim:true as const}) } as const)
          : offer.kind === 'friendship'
            ? ({ type: 'DECLARE_FRIENDSHIP', civId: offer.fromCivId, targetCivId: offer.toCivId } as const)
            : offer.kind === 'alliance'
              ? ({ type: 'OFFER_ALLIANCE', civId: offer.fromCivId, targetCivId: offer.toCivId } as const)
              : ({
                  type: 'TRADE_DEAL',
                  civId: offer.fromCivId,
                  targetCivId: offer.toCivId,
                  offer: offer.terms!.offer,
                  request: offer.terms!.request,
                } as const);
      const followUps: SimEvent[] = [];
      const dipEvent = resolveDiplomacy(nextState, action, false, true, followUps);
      if (dipEvent.type === 'COMMAND_REJECTED') {
        return reject(state, cmd.type, dipEvent.reason);
      }
      return {
        nextState,
        events: [
          dipEvent, ...followUps,
          {
            type: 'DIPLOMACY_OFFER_RESOLVED',
            offerId: offer.id,
            fromCivId: offer.fromCivId,
            toCivId: offer.toCivId,
            kind: offer.kind,
            accepted: true,
          },
        ],
      };
    }
    case 'COMMISSION_RAILWAY': {
      const city = nextState.cities[cmd.cityId]!;
      const route = city.tradeRoutes?.find(r => r.destinationId === cmd.destinationId);
      if (!route || route.buildingRail) return reject(state,cmd.type,'Choose an active route without a rail commission.');
      const quote = railwayQuote(nextState,city,route);
      if (quote.reason) return reject(state,cmd.type,quote.reason);
      city.tradeRoutes = city.tradeRoutes!.map(r => r === route ? {...r,buildingRail:true} : r);
      return {nextState,events:[{type:'RAILWAY_WORK',cityId:city.id,destinationId:cmd.destinationId,status:'commissioned'}]};
    }
    case 'SEND_CARAVAN':
    case 'RECALL_CARAVAN': {
      const home = nextState.cities[cmd.cityId]!;
      const routes = home.tradeRoutes ?? [];
      if (cmd.type === 'RECALL_CARAVAN') {
        if (!routes.some(r => r.destinationId === cmd.destinationId)) return reject(state,cmd.type,'No caravan on this route');
        home.tradeRoutes = routes.filter(r => r.destinationId !== cmd.destinationId);
      } else {
        if (!caravanFleet(nextState,active.id).capacity || (home.caravans ?? 0) <= routes.length)
          return reject(state,cmd.type,'Outfit a caravan in this city first');
        const option = caravanDestinations(nextState,home).find(o => o.city.id === cmd.destinationId);
        if (!option) return reject(state,cmd.type,'Choose a known city within overland trading range');
        home.tradeRoutes = [...routes,{destinationId:option.city.id,partnerId:option.city.ownerCivId,originOwner:active.id,path:option.path,step:0}];
      }
      return {nextState,events:[{type:'CARAVAN_ROUTE',cityId:home.id,destinationId:cmd.destinationId,status:cmd.type === 'SEND_CARAVAN' ? 'departed' : 'recalled'}]};
    }
    case 'LAUNCH_SPACESHIP': {
      const civ = nextState.civs[nextState.activeCivIndex]!;
      const blocked = spaceshipLaunchBlock(nextState, civ);
      if (blocked) return reject(state, cmd.type, blocked);
      civ.arrivalTurn = state.turn + ARRIVAL_TURNS;
      civ.launchDelayTotal = 0;
      return {
        nextState,
        events: [
          { type: 'GLOBAL_ALERT', civId: civ.id, project: 'spaceship', turn: civ.arrivalTurn },
        ],
      };
    }
    case 'EMBARK': {
      const unit = nextState.units[cmd.unitId],
        ship = nextState.units[cmd.shipId];
      if (!unit || !ship || !canEmbark(nextState, unit, ship))
        return reject(state, cmd.type, 'No available transport in reach');
      delete unit.autoExplore;
      delete unit.march;
      unit.transportId = ship.id;
      ship.cargoUnitIds.push(unit.id);
      unit.pos = { ...ship.pos };
      unit.movesLeft = 0;
      unit.fortified = false;
      recomputeVisibility(nextState, active.id);
      updateContacts(nextState);
      return {
        nextState,
        events: [{ type: 'CARGO_CHANGED', shipId: ship.id, unitId: unit.id, embarked: true }],
      };
    }
    case 'DISEMBARK': {
      const unit = nextState.units[cmd.unitId],
        ship = unit?.transportId && nextState.units[unit.transportId];
      const target = { x: wrapX(cmd.target.x, width), y: cmd.target.y };
      if (!unit || !ship || !canDisembark(nextState, unit, target))
        return reject(state, cmd.type, 'Choose an unoccupied or friendly shore');
      ship.cargoUnitIds = ship.cargoUnitIds.filter((id) => id !== unit.id);
      delete unit.transportId;
      unit.pos = target;
      unit.movesLeft = 0;
      recomputeVisibility(nextState, active.id);
      updateContacts(nextState);
      return {
        nextState,
        events: [{ type: 'CARGO_CHANGED', shipId: ship.id, unitId: unit.id, embarked: false },
          ...visitSite(nextState, unit.ownerCivId, tiles[getTileIndex(target.x, target.y, width)]!)],
      };
    }
    case 'RALLY_UNITS': {
      const {unitIds, target} = cmd;
      if (!Number.isInteger(target.x) || target.x < 0 || target.x >= width ||
          !Number.isInteger(target.y) || target.y < 0 || target.y >= height)
        return reject(state, cmd.type, 'Choose a tile on the map');
      if (!unitIds.length || unitIds.length > 256 || new Set(unitIds).size !== unitIds.length ||
          unitIds.some(id => state.units[id]?.ownerCivId !== active.id))
        return reject(state, cmd.type, 'Choose units belonging to the active civilization');
      return {nextState, events:rallyUnits(nextState, unitIds, target)};
    }
    case 'MOVE_UNIT': {
      const unit = nextState.units[cmd.unitId];
      if (!unit) return reject(nextState, cmd.type, 'Unit not found');
      if (cmd.path.length === 0) return reject(nextState, cmd.type, 'Empty path');
      if (!cmd.queue && unit.movesLeft <= 0) return reject(state, cmd.type, 'No moves left');
      if (cmd.queue && !validMarchPath(state, unit.pos, cmd.path)) return reject(state, cmd.type, 'Invalid route');
      const movers = cmd.moveStack ? getMoveGroup(nextState, unit) : [unit];
      if (cmd.moveStack && movers.length < 2) return reject(state, cmd.type, 'Choose two ready units on one tile');
      const events = moveAlongPath(nextState, movers, cmd.path, !!cmd.queue);
      if (events.length) delete unit.autoExplore;
      return events.length ? {nextState, events} : reject(state, cmd.type, 'Could not move along path');
    }
    case 'SET_AUTO_EXPLORE': {
      const scout = nextState.units[cmd.unitId];
      if (!scout || !UNITS_BY_ID[scout.typeId]?.canAutoExplore) return reject(state, cmd.type, 'Choose a scout');
      if (cmd.enabled === !!scout.autoExplore) return { nextState: state, events: [] };
      if (!cmd.enabled) {
        delete scout.autoExplore;
        return { nextState, events: [{ type: 'AUTO_EXPLORE_CHANGED', unitId: scout.id, status: 'cancelled' }] };
      }
      delete scout.march;
      scout.fortified = false;
      scout.autoExplore = true;
      return { nextState, events: [{ type: 'AUTO_EXPLORE_CHANGED', unitId: scout.id, status: 'started' },
        ...exploreTurn(nextState, scout)] };
    }
    case 'CANCEL_MOVE': {
      const unit = nextState.units[cmd.unitId];
      if (!unit?.march) return reject(state, cmd.type, 'No movement order');
      const group = unit.march.group;
      for (const member of Object.values(nextState.units))
        if (member === unit || (group && member.ownerCivId === unit.ownerCivId && member.march?.group === group)) delete member.march;
      return {nextState, events:[{type:'MOVE_ORDER_CHANGED', unitId:unit.id, status:'cancelled'}]};
    }

    case 'ATTACK_TILE': {
      const unit = nextState.units[cmd.attackerId];
      if (!unit) return reject(nextState, cmd.type, 'Attacker not found');
      if (unit.movesLeft <= 0) return reject(nextState, cmd.type, 'No moves left');
      const atkDef = UNITS_BY_ID[unit.typeId];
      if (!atkDef || atkDef.attack <= 0) return reject(nextState, cmd.type, 'Unit cannot attack');
      const target = { x: wrapX(cmd.target.x, width), y: cmd.target.y };
      const tile = tiles[getTileIndex(target.x, target.y, width)];
      if (!Number.isInteger(target.x) || !Number.isInteger(target.y) || !tile)
        return reject(state, cmd.type, 'Invalid combat target');
      const defender = selectBestDefender(nextState, target, active.id, unit);
      const site = siteDefense(nextState, tile);
      const owner = defender?.ownerCivId ?? site?.owner;
      const warEvents: SimEvent[] = [];
      if (cmd.surpriseWarOn !== undefined) {
        if (!owner || cmd.surpriseWarOn !== owner || surpriseWarTarget(state, unit, target) !== owner)
          return reject(state, cmd.type, 'The confirmed surprise attack is no longer available');
        const pacts: SimEvent[] = [];
        const war = resolveDiplomacy(nextState, {type:'DECLARE_WAR', civId:active.id, targetCivId:owner}, true, false, pacts);
        if (war.type === 'COMMAND_REJECTED') return reject(state, cmd.type, war.reason);
        warEvents.push(war, ...pacts, ...closeHostileRoutes(nextState));
      }
      if (!owner || !atWar(nextState, active.id, owner)) return reject(state, cmd.type, 'Declare war first');
      if (atkDef.rangedShot) {
        if (!canShootTarget(nextState, unit, target, owner) || (!defender && !site?.hp))
          return reject(state, cmd.type, 'Choose a visible enemy in bow range');
      } else {
        if (chebyshevDistance(unit.pos, target, width) !== 1) return reject(state, cmd.type, 'Target must be adjacent');
        if (getTileMoveCost(tile, atkDef, active.unlockedTechs) === null) return reject(state, cmd.type, 'Impassable target');
      }
      const defendingCiv = state.civs.find(c => c.id === owner)!;
      const events = resolveCombat(nextState, cmd.attackerId, cmd.target);
      if (events.length === 0) {
        return reject(state, cmd.type, 'No valid combat target on tile');
      }
      delete unit.autoExplore;
      delete unit.march;
      for (const contender of [active, defendingCiv]) {
        if (!isEliminated(state, contender) && isEliminated(nextState, contender)) {
          removeDefeatedForces(nextState, contender);
          events.push({ type: 'CIV_ELIMINATED', civId: contender.id });
        }
      }
      if (events.some(e => e.type === 'COMBAT_RESOLVED' && e.capturedCityId)) {
        rebuildBorders(nextState);
        events.push(...closeHostileRoutes(nextState));
        events.push({ type: 'BORDERS_CHANGED' });
      }
      for (const c of nextState.civs) recomputeVisibility(nextState, c.id);
      updateContacts(nextState);
      return { nextState, events: [...warEvents, ...events] };
    }

    case 'FORM_ARMY': {
      if (!Number.isInteger(cmd.tile.x) || !Number.isInteger(cmd.tile.y) || cmd.tile.y < 0 || cmd.tile.y >= height) {
        return reject(nextState, cmd.type, 'Choose a valid tile on the map');
      }
      const wx = wrapX(cmd.tile.x, width);
      const def = UNITS_BY_ID[cmd.unitTypeId];
      if (!def || def.attack <= 0) {
        return reject(nextState, cmd.type, 'Only combat units can form an Army');
      }
      const targetTile = tiles[getTileIndex(wx, cmd.tile.y, width)]!;
      if (getTileMoveCost(targetTile, def, active.unlockedTechs) === null || targetTile.hasBarbarianCamp) {
        return reject(nextState, cmd.type, 'Army cannot form on impassable or hostile terrain');
      }
      if (
        Object.values(nextState.units).some((u) => u.ownerCivId !== active.id && u.pos.x === wx && u.pos.y === cmd.tile.y) ||
        Object.values(nextState.cities).some((c) => c.ownerCivId !== active.id && c.pos.x === wx && c.pos.y === cmd.tile.y)
      ) {
        return reject(nextState, cmd.type, 'Army cannot form on an enemy tile');
      }
      const matching = armyCandidates(nextState, active.id, { x: wx, y: cmd.tile.y }, cmd.unitTypeId);
      if (matching.length < 3) {
        return reject(nextState, cmd.type, 'Requires 3 identical non-army units on the same tile or adjacent');
      }

      const toMerge = matching.slice(0, 3);
      const mergeIds = new Set(toMerge.map((u) => u.id));
      const friendlyCityHere = Object.values(nextState.cities).some(
        (c) => c.ownerCivId === active.id && c.pos.x === wx && c.pos.y === cmd.tile.y,
      );
      if (
        !friendlyCityHere &&
        Object.values(nextState.units).some(
          (u) =>
            !mergeIds.has(u.id) &&
            u.ownerCivId === active.id &&
            !u.transportId &&
            u.pos.x === wx &&
            u.pos.y === cmd.tile.y &&
            (UNITS_BY_ID[u.typeId]?.attack ?? 0) > 0,
        )
      ) {
        return reject(nextState, cmd.type, 'Tile is already occupied by another friendly combat unit');
      }

      const mergedVet = Math.floor(toMerge.reduce((sum, u) => sum + u.veteranTier, 0) / 3) as 0 | 1 | 2;
      const totalHp = toMerge.reduce((sum, u) => sum + u.hp, 0);
      const totalMaxHp = toMerge.reduce((sum, u) => sum + u.maxHp, 0);
      const minMoves = Math.min(...toMerge.map((u) => u.movesLeft));
      const maxAttacksUsed = Math.max(...toMerge.map((u) => u.attacksUsed ?? 0));
      for (const u of toMerge) {
        delete nextState.units[u.id];
      }

      nextState.nextEntitySeq += 1;
      const armyId = `army_${cmd.unitTypeId}_${nextState.nextEntitySeq}`;
      const army = createUnit(armyId, active, def.id, { x: wx, y: cmd.tile.y }, true);
      army.veteranTier = mergedVet;
      army.hp = Math.max(1, Math.min(army.maxHp, Math.round((totalHp / Math.max(1, totalMaxHp)) * army.maxHp)));
      army.movesLeft = Math.min(army.movesLeft, minMoves);
      if (maxAttacksUsed > 0) army.attacksUsed = maxAttacksUsed;
      nextState.units[armyId] = army;
      recomputeVisibility(nextState, active.id);
      updateContacts(nextState);

      return {
        nextState,
        events: [
          {
            type: 'ARMY_FORMED',
            armyId,
            consumedUnitIds: toMerge.map((u) => u.id),
            tile: { x: wx, y: cmd.tile.y },
          },
        ],
      };
    }

    case 'SKIP_UNIT_TURN': {
      const unit = nextState.units[cmd.unitId];
      if (!unit || unit.movesLeft <= 0 || unit.fortified || unit.autoExplore || unit.march)
        return reject(state, cmd.type, 'Only units awaiting orders can skip this turn.');
      unit.skippedMoves = unit.movesLeft;
      unit.movesLeft = 0;
      return {nextState, events:[{type:'UNIT_SKIPPED', unitId:unit.id}]};
    }
    case 'REST_UNIT':
    case 'WAKE_UNIT': {
      const unit = nextState.units[cmd.unitId];
      if (!unit) return reject(state, cmd.type, 'Unit not found');
      const resting = cmd.type === 'REST_UNIT';
      if (resting) {
        if (unit.hp >= unit.maxHp) return reject(state, cmd.type, 'Unit is at full health');
        if (unit.movesLeft <= 0) return reject(state, cmd.type, 'No moves left');
        unit.fortified = false;
        delete unit.autoExplore;
        delete unit.march;
        unit.resting = true;
        unit.movesLeft = 0;
      } else {
        if (!unit.resting) return reject(state, cmd.type, 'Unit is already awake');
        delete unit.resting;
      }
      return { nextState, events: [{ type: 'UNIT_REST_CHANGED', unitId: unit.id, resting }] };
    }
    case 'UPGRADE_UNIT': {
      const unit = nextState.units[cmd.unitId];
      const upgrade = unit && unitUpgrade(nextState, unit);
      if (!upgrade || upgrade.target.id !== cmd.targetTypeId)
        return reject(state, cmd.type, 'No researched replacement available');
      if (upgrade.reason) return reject(state, cmd.type, upgrade.reason);
      const fromTypeId = unit.typeId;
      nextState.civs[nextState.activeCivIndex]!.gold -= upgrade.costGold;
      unit.typeId = upgrade.target.id;
      unit.movesLeft = 0;
      unit.fortified = false;
      delete unit.march;
      delete unit.autoExplore;
      recomputeVisibility(nextState, unit.ownerCivId);
      return { nextState, events: [{ type: 'UNIT_UPGRADED', unitId: unit.id, fromTypeId,
        toTypeId: unit.typeId, costGold: upgrade.costGold }] };
    }
    case 'FORTIFY_UNIT': {
      const unit = nextState.units[cmd.unitId];
      if (!unit) return reject(nextState, cmd.type, 'Unit not found');
      delete unit.autoExplore;
      delete unit.march;
      unit.fortified = true;
      unit.movesLeft = 0;
      return {
        nextState,
        events: [{ type: 'UNIT_FORTIFIED', unitId: unit.id }],
      };
    }

    case 'FOUND_CITY': {
      const settler = nextState.units[cmd.settlerId];
      if (!settler) return reject(nextState, cmd.type, 'Settler not found');
      if (!UNITS_BY_ID[settler.typeId]?.canFoundCity) return reject(nextState, cmd.type, 'Unit is not a Settler');

      const wx = wrapX(settler.pos.x, width);
      const tile = tiles[getTileIndex(wx, settler.pos.y, width)]!;
      const blocked = foundingSiteBlock(tile, active.id, Object.values(nextState.cities), width);
      if (blocked) return reject(state, cmd.type, blocked);

      const civ = nextState.civs.find((c) => c.id === settler.ownerCivId);
      if (!civ) return reject(nextState, cmd.type, 'Civilization not found');

      const civDef = CIVS_BY_ID[civ.templateId];
      const existingCount = Object.values(nextState.cities).filter(
        (c) => c.ownerCivId === civ.id,
      ).length;
      const cityName =
        cmd.name ?? nextCityName(nextState, civDef?.cityNames ?? [], 'Colony', existingCount + 1);

      nextState.nextEntitySeq += 1;
      const originalCapital = 'city_' + civ.templateId + '_1';
      const firstCapital = !nextState.cities[originalCapital];
      const cityId = firstCapital ? originalCapital : `city_${civ.templateId}_${nextState.nextEntitySeq}`;
      const wonders = firstCapital && civDef?.effects.startingWonders;
      nextState.cities[cityId] = {
        id: cityId,
        name: cityName,
        ownerCivId: civ.id,
        isCapital: firstCapital || existingCount === 0,
        seenBy: [civ.id],
        pos: { x: wx, y: settler.pos.y },
        population: 1,
        foodProgress: 0,
        productionQueue: isPlayerSeat(nextState, civ) ? [] : [{ kind: 'unit', id: 'warrior' }],
        productionProgress: 0,
        buildings: [],
        wonders: wonders ? [wonders[Math.floor(nextRandom(nextState) * wonders.length)]!] : [],
        cultureTotal: 0,
        borderLevel: 1,
        loyalty: 100,
        focus: 'balanced',
        lockedTiles: [],
      };

      delete tile.improvement;
      rebuildBorders(nextState);
      delete nextState.units[settler.id];
      for (const player of nextState.civs) recomputeVisibility(nextState, player.id);
      updateContacts(nextState);

      return {
        nextState,
        events: [
          { type: 'CITY_FOUNDED', cityId, pos: { x: wx, y: settler.pos.y }, name: cityName },
          ...closeHostileRoutes(nextState),
          { type: 'BORDERS_CHANGED' },
          { type: 'FOG_UPDATED', civId: civ.id },
        ],
      };
    }

    case 'TERRAFORM_TILE': {
      const city = nextState.cities[cmd.cityId]!;
      const plot = terraformPlots(nextState, city).find(({tile, work}) =>
        tile.x === cmd.tile.x && tile.y === cmd.tile.y && work.from === cmd.from);
      if (!plot) return reject(state, cmd.type, 'Earthworks unavailable on this plot');
      const {tile, work} = plot;
      const civ = nextState.civs[nextState.activeCivIndex]!;
      if (civ.gold < work.gold) return reject(state, cmd.type, 'Insufficient gold for earthworks');
      civ.gold -= work.gold;
      recordInvestment(civ, work.gold);
      tile.terrain = work.to;
      delete tile.improvement;
      rebuildBorders(nextState);
      for (const player of nextState.civs) recomputeVisibility(nextState, player.id);
      updateContacts(nextState);
      return {nextState, events:[{type:'TILE_TERRAFORMED', cityId:city.id, tile:{x:tile.x, y:tile.y},
        from:work.from, to:work.to, gold:work.gold}]};
    }
    case 'IMPROVE_TILE': {
      const city = nextState.cities[cmd.cityId]!;
      const plot = growthPlots(nextState, city).find(p => p.tile.x === cmd.tile.x && p.tile.y === cmd.tile.y);
      if (!plot) return reject(state, cmd.type, 'No growth improvement is available on that tile');
      const improved = { ...plot.tile, improvement: plot.improvement.id };
      tiles[getTileIndex(plot.tile.x, plot.tile.y, width)] = improved;
      if (improved.connectedResource && improved.resource) {
        const civ = nextState.civs[nextState.activeCivIndex]!;
        const gain = depositCopies(improved) - depositCopies(plot.tile);
        civ.resources = {...civ.resources, [improved.resource]: (civ.resources?.[improved.resource] ?? 0) + gain};
      }
      city.pendingImprovements = city.pendingImprovements! - 1;
      return { nextState, events: [{ type: 'TILE_IMPROVED', cityId: city.id, tile: {x: plot.tile.x, y: plot.tile.y}, improvement: plot.improvement.id }] };
    }
    case 'TOGGLE_WORK_TILE': {
      const city = nextState.cities[cmd.cityId]!;
      const { plots, workers } = cityWorkforce(nextState, city);
      const plot = plots.find(p => p.tile.x === cmd.tile.x && p.tile.y === cmd.tile.y);
      if (!plot) return reject(state, cmd.type, 'Choose a plot in this city’s territory');
      if (plot.locked) {
        city.lockedTiles = city.lockedTiles.filter(p => p.x !== cmd.tile.x || p.y !== cmd.tile.y);
      } else {
        if (plots.filter(p => p.locked).length >= workers)
          return reject(state, cmd.type, 'Release a pinned citizen first');
        city.lockedTiles = [...city.lockedTiles, { x: cmd.tile.x, y: cmd.tile.y }];
      }
      return { nextState, events: [{ type: 'WORK_TILE_CHANGED', cityId: city.id, tile: { ...cmd.tile } }] };
    }
    case 'EDIT_QUEUE':
    case 'QUEUE_PRODUCTION':
    case 'SET_PRODUCTION': {
      const city = nextState.cities[cmd.cityId]!;
      const queue = city.productionQueue;
      const oldHead = queue[0]?.id;
      let event: SimEvent = { type: 'QUEUE_CHANGED', cityId: city.id };
      if (cmd.type === 'EDIT_QUEUE') {
        const { index, action } = cmd;
        if (!Number.isInteger(index) || !queue[index]) return reject(state, cmd.type, 'Order is missing');
        if (action === 'remove') queue.splice(index, 1);
        else {
          const other = index + (action === 'earlier' ? -1 : 1);
          if (!queue[other]) return reject(state, cmd.type, 'Order is already at the end of the list');
          [queue[index], queue[other]] = [queue[other]!, queue[index]!];
        }
      } else {
        if (!isProductionAvailable(getAvailableBuilds(nextState, city), cmd))
          return reject(state, cmd.type, 'Production item not available');
        const item = { kind: cmd.kind, id: cmd.id };
        if (cmd.type === 'QUEUE_PRODUCTION') {
          if (item.kind !== 'unit' && queue.some(order => order.id === item.id))
            return reject(state, cmd.type, 'Already in the queue');
          queue.push(item);
        } else {
          if (oldHead === item.id) return { nextState: state, events: [] };
          // An immediate order replaces the current project, retaining later orders.
          city.productionQueue = [item, ...queue.slice(1).filter(order => item.kind === 'unit' || order.id !== item.id)];
          event = { type: 'PRODUCTION_SET', cityId: city.id, itemId: item.id };
        }
      }
      const newHead = city.productionQueue[0]?.id;
      const events: SimEvent[] = [event];
      if (oldHead !== newHead) {
        if (newHead === 'world_bank') events.push(startWorldBank(city, state.turn));
        else if (oldHead === 'world_bank') {
          city.productionProgress = 0;
          delete city.bankTurns;
        }
      }
      return { nextState, events };
    }

    case 'BUY_UNIT': {
      const city = nextState.cities[cmd.cityId]!;
      const civ = nextState.civs[nextState.activeCivIndex]!;
      const def = getAvailableBuilds(nextState, city).units.find(u => u.id === cmd.unitTypeId);
      if (!def) return reject(state, cmd.type, 'This city cannot train that unit.');
      const price = productionGoldPrice(civ, {kind:'unit', id:def.id}, 0);
      if (civ.gold < price) return reject(state, cmd.type, `Need ${price} gold (have ${civ.gold})`);
      const unit = trainCityUnit(nextState, city, civ, def);
      if (!unit) return reject(state, cmd.type, 'No launch tile available.');
      civ.gold -= price;
      recomputeVisibility(nextState, civ.id);
      updateContacts(nextState);
      return {nextState, events:[{type:'UNIT_PURCHASED', cityId:city.id, unitId:unit.id, costGold:price}]};
    }
    case 'RUSH_BUY': {
      const city = nextState.cities[cmd.cityId];
      if (!city) return reject(nextState, cmd.type, 'City not found');
      const activeItem = city.productionQueue[0];
      if (!activeItem) return reject(nextState, cmd.type, 'No active production item');
      if (activeItem.kind === 'wonder')
        return reject(nextState, cmd.type, 'Cannot rush-buy Wonders');
      if (activeItem.kind === 'project' && BUILDINGS_BY_ID[activeItem.id]?.program)
        return reject(state, cmd.type, 'City programs must be completed with production.');

      const civ = nextState.civs.find((c) => c.id === city.ownerCivId);
      if (!civ) return reject(nextState, cmd.type, 'Civilization not found');

      const itemCost = getProductionItemCost(activeItem.kind, activeItem.id, civ);
      if (!isProductionAvailable(getAvailableBuilds(nextState, city), activeItem))
        return reject(state, cmd.type, 'Production requirements are no longer met');
      if (city.productionProgress >= itemCost)
        return reject(state, cmd.type, 'Production is already complete');
      const rushGold = productionGoldPrice(civ, activeItem, city.productionProgress);
      if (civ.gold < rushGold) {
        return reject(nextState, cmd.type, `Need ${rushGold} Gold (have ${civ.gold})`);
      }

      civ.gold -= rushGold;
      if (activeItem.kind !== 'unit') recordInvestment(civ, rushGold);
      city.productionProgress = itemCost;
      const events: SimEvent[] = [
        { type: 'PRODUCTION_RUSHED', cityId: city.id, costGold: rushGold },
      ];
      const completedEv = completeCityProduction(nextState, city, civ);
      if (completedEv) events.push(completedEv);
      if (activeItem.kind === 'unit') {
        recomputeVisibility(nextState, civ.id);
        updateContacts(nextState);
      }
      if (city.productionQueue[0]?.id === 'world_bank') events.push(startWorldBank(city, state.turn));
      return { nextState, events };
    }

    case 'SET_CITY_FOCUS': {
      const city = nextState.cities[cmd.cityId];
      if (!city) return reject(nextState, cmd.type, 'City not found');
      city.focus = cmd.focus;
      return {
        nextState,
        events: [{ type: 'CITY_FOCUS_SET', cityId: city.id, focus: cmd.focus }],
      };
    }

    case 'ACKNOWLEDGE_ERA': {
      const civ = nextState.civs[nextState.activeCivIndex]!;
      if (civ.pendingEraTech !== cmd.techId) return reject(state, cmd.type, 'This era dispatch is no longer pending');
      delete civ.pendingEraTech;
      return {nextState, events: [{type:'ERA_ACKNOWLEDGED', civId:civ.id, techId:cmd.techId}]};
    }
    case 'DEFER_GOVERNMENT': {
      const civ = nextState.civs[nextState.activeCivIndex]!;
      if (pendingGovernmentTier(civ)?.id !== cmd.techId) return reject(state, cmd.type, 'Government choice unavailable');
      civ.lastGovernmentOffer = cmd.techId;
      return { nextState, events:[{type:'GOVERNMENT_DEFERRED', civId:civ.id, techId:cmd.techId}] };
    }
    case 'ADOPT_GOVERNMENT': {
      const government = GOVERNMENTS_BY_ID[cmd.governmentId];
      const civ = nextState.civs[nextState.activeCivIndex]!;
      const blocked = governmentBlock(nextState, civ, cmd.governmentId);
      if (!government || blocked) return reject(state, cmd.type, blocked ?? 'Unknown government');
      civ.lastGovernmentOffer = latestGovernmentTier(civ)!.id;
      civ.governmentId = government.id;
      civ.governmentSince = nextState.turn;
      return { nextState, events: [{ type: 'GOVERNMENT_ADOPTED', civId: civ.id, governmentId: government.id }] };
    }
    case 'SELECT_TECH': {
      const civ = nextState.civs.find((c) => c.id === cmd.civId);
      if (!civ) return reject(nextState, cmd.type, 'Civilization not found');
      if (!getAvailableTechs(nextState, civ.id).some((t) => t.id === cmd.techId))
        return reject(state, cmd.type, 'Technology unavailable');
      civ.activeTechId = cmd.techId;
      return {
        nextState,
        events: [{ type: 'TECH_SELECTED', civId: civ.id, techId: cmd.techId }],
      };
    }

    case 'SET_AI_VICTORY_PATH': {
      const civ = nextState.civs.find((c) => c.id === cmd.civId);
      if (!civ) return reject(nextState, cmd.type, 'Civilization not found');
      if (!['domination', 'tech', 'cultural', 'economic'].includes(cmd.path))
        return reject(state, cmd.type, 'Unknown victory path');
      if (civ.aiVictoryPath === cmd.path) return { nextState, events: [] };
      civ.aiVictoryPath = cmd.path;
      return { nextState, events: [{ type: 'AI_VICTORY_PATH_SET', civId: civ.id, path: cmd.path }] };
    }

    case 'SET_AI_OPERATION': {
      const civ = nextState.civs.find((c) => c.id === cmd.civId);
      if (!civ) return reject(nextState, cmd.type, 'Civilization not found');
      const op = cmd.operation;
      if (op !== null) {
        if (
          !op.stagingPos ||
          typeof op.targetCivId !== 'string' ||
          typeof op.targetCityId !== 'string' ||
          !['assault', 'naval_invasion'].includes(op.kind) ||
          !['staging', 'attacking'].includes(op.phase) ||
          !Number.isInteger(op.stagingPos.x) ||
          !Number.isInteger(op.stagingPos.y) ||
          op.stagingPos.y < 0 ||
          op.stagingPos.y >= height ||
          !Number.isInteger(op.startedTurn)
        )
          return reject(state, cmd.type, 'Invalid AI operation');
        civ.aiOperation = { ...op, stagingPos: { x: wrapX(op.stagingPos.x, width), y: op.stagingPos.y } };
      } else {
        delete civ.aiOperation;
      }
      return { nextState, events: [{ type: 'AI_OPERATION_SET', civId: civ.id, operation: civ.aiOperation ?? null }] };
    }

    case 'END_TURN': {
      const activeCiv = nextState.civs[nextState.activeCivIndex];
      if (!activeCiv || activeCiv.id !== cmd.civId) {
        return reject(nextState, cmd.type, 'Not active civilization');
      }
      const events = recoverSiteDefenses(nextState, cmd.civId);
      events.push(...resolveEndTurn(nextState, cmd.civId));
      if ((nextState.sharedSeats ?? 0) > 0) {
        const activeIsHuman = nextState.activeCivIndex < nextState.sharedSeats!;
        for (const [index, player] of nextState.civs.entries()) {
          player.isHuman = activeIsHuman && index === nextState.activeCivIndex;
        }
      }
      if (!nextState.winner) {
        if (nextState.pendingOffers?.length) {
          const kept = [];
          for (const o of nextState.pendingOffers) {
            if (o.expiresTurn >= nextState.turn && !offerBlock(nextState, o)) {
              kept.push(o);
            } else if (o.kind === 'tribute' && o.expiresTurn < nextState.turn && !offerBlock(nextState, o)) {
              const gold = o.terms?.request.gold ?? 0;
              if (Number.isSafeInteger(gold) && gold >= 1) {
                events.push(settleTribute(nextState, o.fromCivId, o.toCivId, gold, false));
              }
            }
          }
          nextState.pendingOffers = kept;
        }
        events.push(...resumeMarches(nextState));
        for (const unit of Object.values(nextState.units)) {
          if (unit.autoExplore && unit.ownerCivId === nextState.civs[nextState.activeCivIndex]!.id)
            events.push(...exploreTurn(nextState, unit));
        }
      }
      if (!nextState.campaignRecord?.length) nextState.campaignRecord = [sampleCampaign(state)];
      if (nextState.turn !== state.turn && nextState.turn % 10 === 0 && !nextState.winner)
        nextState.campaignRecord = [...nextState.campaignRecord, sampleCampaign(nextState)];
      return { nextState, events };
    }
  }
}
