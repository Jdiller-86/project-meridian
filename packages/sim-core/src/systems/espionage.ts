import { BUILDINGS_BY_ID, ESPIONAGE as rules, TECHS_BY_ID } from '@meridian/content';
import type { PlayerCommand, SimEvent } from '../commands/types.js';
import { nextRandom } from '../rng/mulberry32.js';
import type { GameState } from '../state/types.js';
import { relation } from './diplomacy.js';
import { computeCityYields, researchCost } from './economy.js';
import { knowsCity } from './visibility.js';
import { isEliminated } from './victory.js';

type Order = Extract<PlayerCommand, { type: 'SPY_MISSION' }>;

export function spyPreview(state: GameState, order: Order) {
  const actor = state.civs.find(c => c.id === order.civId);
  const rival = state.civs.find(c => c.id === order.rivalId);
  const city = state.cities[order.cityId];
  const pair = relation(state, order.civId, order.rivalId);
  const blocked = (reason: string) => ({ reason, odds: 0, amount: 0 });
  if (!actor || !rival || actor === rival || actor.templateId === 'barbarians' || rival.templateId === 'barbarians' ||
      !pair.met || isEliminated(state, actor) || isEliminated(state, rival) || !city ||
      city.ownerCivId !== rival.id || !knowsCity(actor, city, state.map.width))
    return blocked('Choose a known city belonging to this rival.');
  if (!actor.unlockedTechs.includes(rules.unlockTech)) return blocked('Research Writing to recruit a spy.');
  if (pair.status === 'alliance' || (pair.friendshipUntil ?? 0) > state.turn)
    return blocked('Your pact protects this court from espionage.');
  if ((actor.spyReadyTurn ?? 0) > state.turn) return blocked('Your next spy is ready on turn ' + actor.spyReadyTurn + '.');
  if ((city.spyAlertUntil ?? 0) > state.turn) return blocked('This city is on alert until turn ' + city.spyAlertUntil + '.');
  if (actor.gold < rules.fee) return blocked('An operation costs ' + rules.fee + ' gold.');
  const odds = city.buildings.includes(rules.defenseBuilding) ? rules.defendedPercent : rules.successPercent;
  const eraScale = Math.max(1, actor.era);
  let amount: number;
  switch (order.mission) {
    case 'payroll':
      // Like Civ VI's Siphon Funds, a spy diverts the city's own takings, not the
      // savings in the treasury: hoarding gold for the World Bank is not a liability.
      amount = Math.min(rules.payrollCap * eraScale, rival.gold,
        Math.max(0, computeCityYields(state, city).gold) * rules.payrollTurns);
      if (!amount) return blocked('There is no payroll to intercept.');
      break;
    case 'research': {
      const tech = actor.activeTechId && TECHS_BY_ID[actor.activeTechId];
      if (!tech) return blocked('Choose a discovery to research first.');
      if (!rival.unlockedTechs.includes(tech.id)) return blocked('Their archives lack your current discovery.');
      amount = Math.min(rules.scienceCap * eraScale, researchCost(actor, tech, state) - actor.techProgress);
      if (amount <= 0) return blocked('Your discovery is already funded.');
      break;
    }
    case 'sabotage': {
      const isLaunchSite = rival.arrivalTurn !== undefined && city.id === 'city_' + rival.templateId + '_1';
      if (isLaunchSite) {
        const remaining = rules.maxLaunchDelayTurns - (rival.launchDelayTotal ?? 0);
        if (remaining <= 0) return blocked('Their launch site is already hardened against further sabotage.');
        amount = Math.min(rules.launchDelayTurns, remaining);
        break;
      }
      const work = city.productionQueue[0];
      const kind = work?.kind === 'building' || work?.kind === 'wonder' ? BUILDINGS_BY_ID[work.id]?.kind : undefined;
      if (!work || (work.kind !== 'unit' && kind !== 'building' && kind !== 'module') ||
          city.bankTurns !== undefined || city.productionProgress <= 0)
        return blocked('No building, unit, or spaceship module is under construction.');
      amount = Math.min(rules.productionCap * eraScale, city.productionProgress);
      break;
    }
    default: return blocked('Unknown operation.');
  }
  return { reason: '', odds, amount };
}

export function resolveSpyMission(state: GameState, order: Order): SimEvent {
  const { reason, odds, amount } = spyPreview(state, order);
  if (reason) return { type: 'COMMAND_REJECTED', commandType: order.type, reason };
  const actor = state.civs[state.activeCivIndex]!;
  const rival = state.civs.find(c => c.id === order.rivalId)!;
  const city = state.cities[order.cityId]!;
  if (state.scenarioId === 'cipher' && actor.isHuman && city.id === 'city_greece_1') state.scenarioDispatch = true;
  const success = nextRandom(state) * 100 < odds;
  actor.gold -= rules.fee;
  actor.spyReadyTurn = state.turn + rules.recoveryTurns;
  city.spyAlertUntil = state.turn + rules.alertTurns;
  let launchDelayed: number | undefined;
  if (!success) {
    const pair = relation(state, actor.id, rival.id);
    pair.caughtSpiesUntil = { ...pair.caughtSpiesUntil, [actor.id]: state.turn + rules.grievanceTurns };
  } else if (order.mission === 'payroll') {
    rival.gold -= amount;
    actor.gold += amount;
  } else if (order.mission === 'research') actor.techProgress += amount;
  else if (rival.arrivalTurn !== undefined && city.id === 'city_' + rival.templateId + '_1') {
    rival.arrivalTurn += amount;
    rival.launchDelayTotal = (rival.launchDelayTotal ?? 0) + amount;
    launchDelayed = amount;
  } else city.productionProgress -= amount;
  return { type: 'SPY_RESOLVED', civId: actor.id, rivalId: rival.id, cityId: city.id,
    mission: order.mission, success, amount: success ? amount : 0, ...(launchDelayed ? { launchDelayed } : {}) };
}
