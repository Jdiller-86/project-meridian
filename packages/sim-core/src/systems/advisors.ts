import { CIVS_BY_ID, TECHS_BY_ID, UNITS_BY_ID } from '@meridian/content';
import { chebyshevDistance } from '../grid/iso.js';
import type { GameState } from '../state/types.js';
import { atWar, relation } from './diplomacy.js';
import {
  computeCityYields,
  computeEmpireIncome,
  getAvailableTechs,
  researchCost,
} from './economy.js';
import { getTileVisibility } from './visibility.js';

export type AdvisorOffice = 'military' | 'science' | 'trade' | 'foreign' | 'attitude';
export type AdvisorDestination = { cityId: string } | { unitId: string } | 'research' | 'diplomacy';
export interface Advice {
  heading: string;
  message: string;
  reply?: { office: AdvisorOffice; message: string };
  action?: { label: string; destination: AdvisorDestination };
}

/** A briefing uses the player's own records, established contacts, and visible units. */
export function councilBriefing(state: GameState): Record<AdvisorOffice, Advice> {
  const human = state.civs.find((c) => c.isHuman)!;
  const cities = Object.values(state.cities).filter((c) => c.ownerCivId === human.id);
  const units = Object.values(state.units);
  const home = cities.find((c) => c.isCapital) ?? cities[0];
  const unsteady = cities
    .filter((c) => (c.loyaltyLoss ?? 0) > 0)
    .sort((a, b) => a.loyalty - b.loyalty)[0];
  const idle = cities.find((c) => !c.productionQueue.length);
  const city = idle ?? home;
  const yields = cities.map((c) => computeCityYields(state, c));
  const income = computeEmpireIncome(state, human, yields);
  const trade: Advice = city
    ? {
        heading: idle
          ? 'An idle workshop'
          : income.gold < 0
            ? 'A leak in the treasury'
            : 'The accounts balance',
        message: idle
          ? `I can balance a ledger, but I cannot sell an empty workbench. Give ${city.name} its next commission.`
          : income.gold < 0
            ? `I count ${human.gold} gold in the vault and a loss of ${-income.gold} each turn. Let us inspect our trade income before we commission anything else.`
            : `I have counted it twice: ${human.gold} gold in reserve and ${income.gold} coming in each turn. Shall we invest some of it in ${city.name}?`,
        action: { label: 'Review ' + city.name, destination: { cityId: city.id } },
      }
    : {
        heading: 'Start with a market',
        message:
          'Find me a place to put my counting table. Our first settlement will give us something to trade.',
      };

  const crowded = cities.find((c, i) => c.population > yields[i]!.happyCap);
  const hungry = cities.find((_, i) => yields[i]!.netFood < 0);
  const town = unsteady ?? hungry ?? crowded ?? home;
  const attitude: Advice = town
    ? {
        heading: unsteady
          ? 'A restless city'
          : hungry
            ? 'Empty plates'
            : crowded
              ? 'A crowded square'
              : 'Word from the square',
        message: unsteady
          ? `The latest petitions from ${town.name} bear fewer signatures of allegiance. Loyalty stands at ${town.loyalty}, falling ${town.loyaltyLoss} a turn.`
          : hungry
            ? `The granary in ${town.name} is issuing more than it takes in. I ask that you give food production priority.`
            : crowded
              ? `The petitions from ${town.name} all mention overcrowding. A new luxury or a happiness building would lift the mood.`
              : `The wards of ${town.name} report loyalty at ${town.loyalty} out of 100. No city reports a food shortage or overcrowding.`,
        action: { label: 'Visit ' + town.name, destination: { cityId: town.id } },
      }
    : {
        heading: 'Awaiting the first petition',
        message: 'Once the first town is chartered, its residents may petition this council.',
      };
  if (crowded && !unsteady && !hungry)
    attitude.reply = {
      office: 'trade',
      message: 'I will look for a luxury our traders can bring home.',
    };

  const tech = human.activeTechId ? TECHS_BY_ID[human.activeTechId] : undefined;
  const available = getAvailableTechs(state, human.id);
  const cost = tech ? researchCost(human, tech, state) : 0;
  const turns =
    income.science > 0 ? Math.ceil(Math.max(0, cost - human.techProgress) / income.science) : 0;
  const science: Advice = {
    heading: tech
      ? tech.name
      : available.length
        ? 'Choose our next inquiry'
        : 'The archive is complete',
    message: tech
      ? `Our scholars have recorded ${human.techProgress} of the ${cost} research points required. ${income.science > 0 ? `At this pace, we expect a discovery in ${turns} ${turns === 1 ? 'turn' : 'turns'}.` : 'We need a source of science to make further progress.'}`
      : available.length
        ? `Research is idle. ${available[0]!.name} is available to study.`
        : 'Every available line of research has been completed. The tree records our discoveries.',
    action: {
      label: tech || !available.length ? 'Review research' : 'Choose research',
      destination: 'research',
    },
  };

  const visibleHostiles = units.filter(
    (u) =>
      !u.transportId &&
      atWar(state, human.id, u.ownerCivId) &&
      getTileVisibility(human, u.pos.x, u.pos.y, state.map.width) === 'VISIBLE',
  );
  const threatened = cities.find((c) =>
    visibleHostiles.some((u) => chebyshevDistance(c.pos, u.pos, state.map.width) <= 2),
  );
  const ready = units.find(
    (u) => u.ownerCivId === human.id && !u.transportId && !u.fortified && u.movesLeft > 0,
  );
  const military: Advice = threatened
    ? {
        heading: 'Watch the approaches',
        message: `My scouts place hostile troops within two squares of ${threatened.name}. Review the garrison before the turn ends.`,
        action: { label: 'Inspect ' + threatened.name, destination: { cityId: threatened.id } },
      }
    : ready
      ? {
          heading: 'Orders awaited',
          message: `Your ${UNITS_BY_ID[ready.typeId]!.name} awaits orders at (${ready.pos.x}, ${ready.pos.y}). I have marked its remaining moves on the field map.`,
          action: {
            label: 'Select ' + UNITS_BY_ID[ready.typeId]!.name,
            destination: { unitId: ready.id },
          },
        }
      : {
          heading: 'No orders outstanding',
          message: 'We have no mobile, unfortified units awaiting orders this turn.',
        };

  const contacts = state.civs.filter(
    (c) =>
      c.id !== human.id && c.templateId !== 'barbarians' && relation(state, human.id, c.id).met,
  );
  const rival = contacts.find((c) => atWar(state, human.id, c.id)) ?? contacts[0];
  let foreign: Advice = {
    heading: 'First contact',
    message:
      'Our envoys have yet to meet another civilization. A scouting party beyond the frontier could open our first embassy.',
  };
  if (rival) {
    const name = CIVS_BY_ID[rival.templateId]!.name;
    const terms = relation(state, human.id, rival.id);
    const deal = terms.deals
      .filter((d) => d.expires > state.turn)
      .sort((a, b) => a.expires - b.expires)[0];
    foreign = {
      heading:
        terms.status === 'war' ? 'A state of war' : deal ? 'Trade dispatch' : 'Foreign relations',
      message:
        terms.status === 'war'
          ? `The court of ${name} remains at war with us. Give me leave and I shall lay terms of peace before them.`
          : deal
            ? `Our agreement with ${name} covers ${deal.resource} through turn ${deal.expires - 1}. I would settle our next terms before it expires.`
            : terms.status === 'alliance'
              ? `Our alliance with ${name} stands. Their embassy would be a fitting place to open trade talks.`
              : `We are at peace with ${name}. I recommend sounding out their envoy about trade.`,
      action: { label: 'Open diplomacy', destination: 'diplomacy' },
    };
  }
  if (threatened)
    military.reply = {
      office: 'trade',
      message: 'Defend the approaches. Every workshop behind those walls depends on them.',
    };
  if (rival && atWar(state, human.id, rival.id))
    foreign.reply = {
      office: 'military',
      message: 'I will keep the watch while your messengers ride.',
    };
  return { military, science, trade, foreign, attitude };
}
