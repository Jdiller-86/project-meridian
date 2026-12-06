import { buildThreatMap } from '../ai/tacticalMap.js';
import { availableInsight } from './researchInsights.js';
import { ECONOMIC_TARGET, economicWorth, isPlayerSeat } from './treasury.js';
import { isEliminated } from './victory.js';
import {
  BUILDINGS_BY_ID,
  CIVS_BY_ID,
  RESOURCE_LIST,
  TECHS_BY_ID,
  UNITS_BY_ID,
} from '@meridian/content';
import type { PlayerCommand } from '../commands/types.js';
import { getTileMoveCost } from './pathfinding.js';
import { chebyshevDistance, getNeighbors8, getTileIndex } from '../grid/iso.js';
import type { City, GameState } from '../state/types.js';
import { assessDeal, assessPeace, atWar, availableResource, canOfferAlliance, courtActionBlock, DELEGATION_COST, peaceBlock, relation } from './diplomacy.js';
import {
  affordableDefender,
  cityWorkforce,
  growthPlots,
  tileYields,
  getProductionItemCost,
  getAvailableBuilds,
  isProductionAvailable,
  productionGoldPrice,
  computeCityYields,
  computeEmpireIncome,
  getAvailableTechs,
  researchCost,
} from './economy.js';
import { getTileVisibility } from './visibility.js';
import { loyaltyOutlook } from './borders.js';
import { defenseMatters } from './combat.js';

export type AdvisorOffice = 'military' | 'science' | 'trade' | 'foreign' | 'attitude';
export type AdvisorDestination = { cityId: string; section?: 'loyalty' } | { unitId: string } | 'research' | 'diplomacy';
export interface Advice {
  heading: string;
  message: string;
  reply?: { office: AdvisorOffice; message: string };
  order?: { label: string; command: PlayerCommand };
  action?: { label: string; destination: AdvisorDestination };
}

function rankedResearch(state: GameState, civ: GameState['civs'][number]) {
  return getAvailableTechs(state, civ.id).sort(
    (a, b) => researchCost(civ, a, state) - researchCost(civ, b, state),
  );
}

export function researchRecommendations(state: GameState, civId: string) {
  const civ = state.civs.find(c => c.id === civId);
  const available = civ ? rankedResearch(state, civ) : [];
  const picks: { office: AdvisorOffice; techId: string; reason: string }[] = [];
  if (available[0]) picks.push({ office: 'science', techId: available[0].id,
    reason: 'This is one of the quickest discoveries our scholars can make now.' });
  for (const office of ['military', 'trade', 'foreign', 'attitude'] as const) {
    const tech = available.find(t => t.advice?.[office]);
    if (tech) picks.push({ office, techId: tech.id, reason: tech.advice![office]! });
  }
  return picks;
}

export function improvementRecommendations(state: GameState, city: City, workforce = cityWorkforce(state, city),
  choices = growthPlots(state, city, workforce.plots), netFood = computeCityYields(state, city, workforce).netFood) {
  const picks = [];
  const civ = state.civs.find(c => c.id === city.ownerCivId)!;
  const candidates = workforce.plots.flatMap(({tile}, i) => {
    const choice = choices.find(p => p.tile === tile);
    if (!choice) return [];
    const {improvement} = choice;
    return [{tile, improvement, extraCopies: tile.connectedResource ? choice.extraCopies : 0,
      worked: i < workforce.workers, after: tileYields({...tile, improvement: improvement.id}, civ, city)[improvement.yield]}];
  });
  for (const [yieldType, office, output] of [
    ['food', 'attitude', 'food'], ['prod', 'military', 'production'], ['trade', 'trade', 'trade'],
  ] as const) {
    const best = candidates.filter(p => p.improvement.yield === yieldType)
      .sort((a,b) => b.extraCopies - a.extraCopies || Number(b.worked) - Number(a.worked) || b.after - a.after)[0];
    if (!best) continue;
    const project = city.productionQueue[0];
    const projectName = project && (project.kind === 'unit' ? UNITS_BY_ID[project.id] : BUILDINGS_BY_ID[project.id])?.name;
    const purpose = yieldType === 'food' ? (netFood < 0 ? city.name + ' has a food deficit.' : 'Extra food helps the city grow.') :
      yieldType === 'prod' ? (projectName ? 'Put more production toward ' + projectName + '.' : 'Increase production for future projects.') :
      'More trade supports the treasury and research.';
    const reason = purpose + ' ' + (best.worked ? 'A citizen already works this plot.' : 'Assign a citizen here') +
      (best.worked ? ' It would yield ' : ' to collect ') + best.after + ' ' + output + ' per turn.';
    picks.push({office, tile: best.tile, reason});
  }
  const priority = netFood <= 0 || city.focus === 'food' ? 'attitude' : city.focus === 'trade' ? 'trade' :
    city.focus === 'production' || city.productionQueue.length ? 'military' : undefined;
  picks.sort((a,b) => Number(b.office === priority) - Number(a.office === priority));
  return picks;
}

export function productionRecommendations(state: GameState, city: City, builds = getAvailableBuilds(state, city)) {
  const picks: { office: AdvisorOffice; itemId: string; reason: string }[] = [];
  const queued = new Set(city.productionQueue.map(item => item.id));
  const buildings = builds.buildings.filter(b => !queued.has(b.id)).sort((a, b) => a.cost - b.cost);
  const units = builds.units.filter(u => !queued.has(u.id));
  const pick = (office: AdvisorOffice, item: { id: string } | undefined, reason: string) => {
    if (item) picks.push({ office, itemId: item.id, reason });
  };
  const defender = units.filter(u => u.attack > 0 && u.domain === 'land')
    .sort((a, b) => b.defense - a.defense || a.cost - b.cost)[0];
  const civId = city.ownerCivId;
  const walls = buildings.find(b => b.effects.cityDefenseBonus && defenseMatters(state, civId, b, city));
  const guard = Object.values(state.units).some(u => u.ownerCivId === city.ownerCivId && !u.transportId &&
    u.pos.x === city.pos.x && u.pos.y === city.pos.y && UNITS_BY_ID[u.typeId]!.attack > 0);
  if (guard && walls) pick('military', walls, 'Walls strengthen the garrison already stationed here.');
  else pick('military', defender, 'Train a defender to protect the city and its approaches.');

  const space = buildings.find(b => b.kind === 'module' || b.id === 'apollo_program');
  if (space) pick('science', space, 'This project advances our space program.');
  else {
    const civ = state.civs.find(c => c.id === city.ownerCivId)!;
    const project = buildings.find(b => b.effects.science || b.effects.scienceMultiplier) ??
      buildings.find(b => availableInsight(state, civ, b.id));
    if (project) {
      const insight = availableInsight(state, civ, project.id);
      pick('science', project, insight
        ? 'Completing the ' + project.name + ' saves ' + insight.amount + ' science on ' + insight.tech.name + '.'
        : 'Researchers here would bring the next discovery closer.');
    }
  }

  const workedTerrain = new Set(state.map.tiles.filter(t => t.ownerCityId === city.id).map(t => t.terrain));
  const localTileBonus = (b: typeof buildings[number]) => b.effects.tileBonus?.terrains.some(t => workedTerrain.has(t));
  const commerce = buildings.find(b => b.id === 'world_bank') ??
    buildings.find(b => b.effects.tradeMultiplier || (b.effects.tileBonus?.trade && localTileBonus(b)));
  const investment = commerce ?? buildings.find(b => b.effects.productionMultiplier) ??
    buildings.find(b => b.effects.happiness || b.effects.foodRetention);
  if (investment) pick('trade', investment, investment === commerce ? investment.description :
    investment.effects.productionMultiplier ? 'Increase the output of future projects here.' :
      'Help this city support more citizens to work its trade-producing land.');

  const embassy = buildings.find(b => b.id === 'united_nations');
  if (embassy) pick('foreign', embassy, embassy.description);
  else {
    const ship = units.filter(u => u.domain === 'naval').sort((a, b) => b.move - a.move || a.cost - b.cost)[0];
    if (ship) pick('foreign', ship, 'Explore the coast to reach other civilizations.');
    else if (state.civs.some(c => c.id !== city.ownerCivId && c.templateId !== 'barbarians' && !relation(state, city.ownerCivId, c.id).met)) {
      const scout = units.filter(u => u.domain === 'land' && !u.canFoundCity)
        .sort((a, b) => b.move - a.move || a.cost - b.cost)[0];
      pick('foreign', scout, 'Send a scout beyond the border to make first contact.');
    }
  }

  const loyalty = buildings.find(b => b.effects.loyaltyPerTurn);
  const growth = buildings.find(b => b.effects.foodRetention || (b.effects.tileBonus?.food && localTileBonus(b)));
  const happy = buildings.find(b => b.effects.happiness);
  const civic = (loyalty && loyaltyOutlook(state, city).loss > 0 ? loyalty : undefined) ??
    (city.population >= computeCityYields(state, city).happyCap ? happy : undefined) ??
    growth ?? happy ?? buildings.find(b => b.effects.culturePerTurn);
  if (civic) pick('attitude', civic, civic.description);
  return picks;
}

/** A briefing uses the player's own records, established contacts, and visible units. */
export function councilBriefing(state: GameState): Record<AdvisorOffice, Advice> {
  const human = state.civs.find((c) => c.isHuman)!;
  const cities = Object.values(state.cities).filter((c) => c.ownerCivId === human.id);
  const units = Object.values(state.units);
  const home = cities.find((c) => c.isCapital) ?? cities[0];
  const threatenedLoyalty = cities.filter(c => !c.isCapital)
    .map(city => ({city, loss: loyaltyOutlook(state, city).loss}))
    .filter(report => report.loss > 0)
    .sort((a,b) => a.city.loyalty - b.city.loyalty)[0];
  const unsteady = threatenedLoyalty?.city;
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
            ? `I count ${human.gold} gold in the vault and a loss of ${-income.gold} each turn.` +
              (human.gold + income.gold < 0 ? ' Next turn the vault runs dry and our costliest building will be sold to pay the upkeep.' : '') +
              ' Let us inspect our trade income before we commission anything else.'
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
          ? `The latest petitions from ${town.name} bear fewer signatures of allegiance. Loyalty stands at ${town.loyalty}, falling ${threatenedLoyalty.loss} a turn.`
          : hungry
            ? `The granary in ${town.name} is issuing more than it takes in. I ask that you give food production priority.`
            : crowded
              ? `The petitions from ${town.name} all mention overcrowding. A new luxury or a happiness building would lift the mood.`
              : `The wards of ${town.name} report loyalty at ${town.loyalty} out of 100. No city reports a food shortage or overcrowding.`,
        action: unsteady ? { label: 'Inspect border claims', destination: { cityId: town.id, section: 'loyalty' } } :
          { label: 'Visit ' + town.name, destination: { cityId: town.id } },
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
  const available = rankedResearch(state, human);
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
      !u.transportId && UNITS_BY_ID[u.typeId]!.attack > 0 &&
      atWar(state, human.id, u.ownerCivId) &&
      getTileVisibility(human, u.pos.x, u.pos.y, state.map.width) === 'VISIBLE',
  );
  const danger = buildThreatMap(state, human.id);
  const soldiers = units.filter(u => u.ownerCivId === human.id && !u.transportId &&
    UNITS_BY_ID[u.typeId]!.domain === 'land' && UNITS_BY_ID[u.typeId]!.attack > 0);
  const exposed = cities.find(city => danger[getTileIndex(city.pos.x, city.pos.y, state.map.width)]! > 0 &&
    !soldiers.some(u => u.pos.x === city.pos.x && u.pos.y === city.pos.y));
  const threatened = exposed ?? cities.find((c) =>
    visibleHostiles.some((u) => chebyshevDistance(c.pos, u.pos, state.map.width) <= 2),
  );
  const ready = units.find(
    (u) => u.ownerCivId === human.id && !u.transportId && !u.resting && !u.fortified && u.movesLeft > 0,
  );
  // Rivals who think we are about to win lower their bar for war: the capital needs two defenders.
  const watchers = (human.alarmedRivals ?? []).map(id => state.civs.find(c => c.id === id)).filter(c => c && !isEliminated(state, c));
  const capitalGuards = home ? soldiers.filter(u => u.pos.x === home.pos.x && u.pos.y === home.pos.y).length : 0;
  const military: Advice = threatened
    ? {
        heading: 'Watch the approaches',
        message: `Our scouts report a threat to ${threatened.name}. Review its garrison before the turn ends.`,
        action: { label: 'Inspect ' + threatened.name, destination: { cityId: threatened.id } },
      }
    : home && watchers.length && capitalGuards < 2
      ? {
          heading: 'Rivals are watching',
          message: `${watchers.map(c => CIVS_BY_ID[c!.templateId]!.name).join(' and ')} now count${watchers.length === 1 ? 's' : ''} us close to victory and will go to war more readily. ` +
            `Keep at least two defenders in ${home.name}; it has ${capitalGuards}.`,
          action: { label: 'Inspect ' + home.name, destination: { cityId: home.id } },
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
      c.id !== human.id && c.templateId !== 'barbarians' && !isEliminated(state, c) && relation(state, human.id, c.id).met,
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
            ? `Our ${terms.status === 'alliance' ? 'alliance and trade agreement' : 'trade agreement'} with ${name} covers ${deal.resource} through turn ${deal.expires - 1}. I would settle our next terms before it expires.`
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
  const reports = { military, science, trade, foreign, attitude };
  if (state.winner || state.civs[state.activeCivIndex]?.id !== human.id) return reports;

  function propose(report: Advice, reason: string, label: string, command: PlayerCommand) {
    report.message += ' ' + reason;
    report.order = { label, command };
  }
  if (tech && tech.unlocks.length) {
    const first = tech.unlocks[0]!;
    const benefit = BUILDINGS_BY_ID[first] ?? UNITS_BY_ID[first];
    if (benefit)
      science.message += ` Keep the scholars on ${tech.name} to unlock the ${benefit.name}.`;
  }
  if (!tech && available.length) {
    const next = available[0]!;
    const unlock = next.unlocks
      .map((id) => BUILDINGS_BY_ID[id]?.name ?? UNITS_BY_ID[id]?.name)
      .filter(Boolean);
    science.message =
      `At ${researchCost(human, next, state)} research points, ${next.name} is our shortest available inquiry.` +
      (unlock.length ? ` It opens the way to ${unlock.join(', ')}.` : '');
    science.order = {
      label: 'Research ' + next.name,
      command: { type: 'SELECT_TECH', civId: human.id, techId: next.id },
    };
  }

  const distance = (a: { x: number; y: number }, b: { x: number; y: number }) =>
    chebyshevDistance(a, b, state.map.width);
  const post =
    threatened ??
    unsteady ??
    cities.find((c) => !soldiers.some((u) => distance(c.pos, u.pos) === 0));
  if (post) {
    const guard = soldiers.find(
      (u) => distance(u.pos, post.pos) === 0 && !u.resting && !u.fortified && u.movesLeft > 0,
    );
    const reinforcement = soldiers.find(
      (u) =>
        !u.resting && !u.fortified &&
        u.movesLeft > 0 &&
        distance(u.pos, post.pos) === 1 &&
        !cities.some((c) => distance(c.pos, u.pos) === 0),
    );
    const report = post === unsteady ? attitude : military;
    if (post === threatened && guard) {
      propose(
        military,
        `Fortify the ${UNITS_BY_ID[guard.typeId]!.name} already in ${post.name}. This uses its remaining movement.`,
        'Fortify garrison',
        { type: 'FORTIFY_UNIT', unitId: guard.id },
      );
    } else if (
      reinforcement &&
      getTileVisibility(human, post.pos.x, post.pos.y, state.map.width) === 'VISIBLE' &&
      !units.some((u) => u.ownerCivId !== human.id && distance(u.pos, post.pos) === 0) &&
      getTileMoveCost(
        state.map.tiles[getTileIndex(post.pos.x, post.pos.y, state.map.width)]!,
        UNITS_BY_ID[reinforcement.typeId]!,
        human.unlockedTechs,
      ) !== null
    ) {
      const unit = UNITS_BY_ID[reinforcement.typeId]!.name;
      propose(
        report,
        `Bring the ${unit} at (${reinforcement.pos.x}, ${reinforcement.pos.y}) into ${post.name} this turn to strengthen its garrison.`,
        'Garrison ' + post.name,
        { type: 'MOVE_UNIT', unitId: reinforcement.id, path: [{ ...post.pos }] },
      );
    } else if (threatened) {
      const {units} = getAvailableBuilds(state, post);
      const purchase = post === exposed ? affordableDefender(human, units) : undefined;
      if (purchase) {
        const gold = productionGoldPrice(human, { kind: 'unit', id: purchase.id }, 0);
        const fundingAtRisk = economicWorth(human) >= ECONOMIC_TARGET && economicWorth(human) - gold < ECONOMIC_TARGET &&
          cities.some(c => c.productionQueue[0]?.id === 'world_bank');
        const consequence = fundingAtRisk ? 'That would pause the World Bank until the treasury recovers.' :
          post.productionQueue.length ? 'The workshop keeps its current order.' : 'The unit can defend the city this turn.';
        propose(military,
          `Recruit a ${purchase.name} in ${post.name} immediately for ${gold} gold. ${consequence}`,
          `Recruit ${purchase.name} · ${gold} gold`,
          { type: 'BUY_UNIT', cityId: post.id, unitTypeId: purchase.id });
      } else if (!post.productionQueue.length) {
        const defender = units.filter(unit => unit.domain === 'land' && unit.attack > 0)
          .sort((a,b) => b.defense - a.defense || a.cost - b.cost)[0];
        if (defender) propose(
          military,
          `The workshops stand idle. Commission a ${defender.name} for the defense of ${post.name}.`,
          'Train ' + defender.name,
          { type: 'SET_PRODUCTION', cityId: post.id, kind: 'unit', id: defender.id },
        );
      }
    }
  }

  // In quiet turns a ready garrison can prepare in place.
  if (!threatened && !military.order && ready && UNITS_BY_ID[ready.typeId]!.attack > 0) {
    const garrison = cities.find((c) => distance(ready.pos, c.pos) === 0);
    if (garrison)
      propose(
        military,
        `Keep the ${UNITS_BY_ID[ready.typeId]!.name} in ${garrison.name} and fortify it for defense. This uses its remaining movement.`,
        'Fortify in ' + garrison.name,
        { type: 'FORTIFY_UNIT', unitId: ready.id },
      );
  }
  if (!rival && !threatened) {
    const { width, height, tiles } = state.map;
    const scout = soldiers.find(
      (u) => !u.resting && !u.fortified && u.movesLeft > 0 && !cities.some((c) => distance(c.pos, u.pos) === 0),
    );
    if (scout) {
      let best = 0;
      for (const step of getNeighbors8(scout.pos, width, height)) {
        const stepTile = tiles[getTileIndex(step.x, step.y, width)]!;
        if (
          stepTile.hasBarbarianCamp ||
          getTileVisibility(human, step.x, step.y, width) !== 'VISIBLE' ||
          visibleHostiles.some((u) => distance(step, u.pos) <= 1) ||
          units.some((u) => u.ownerCivId !== human.id && distance(step, u.pos) === 0) ||
          Object.values(state.cities).some(
            (c) => c.ownerCivId !== human.id && distance(step, c.pos) === 0,
          ) ||
          getTileMoveCost(
            stepTile,
            UNITS_BY_ID[scout.typeId]!,
            human.unlockedTechs,
          ) === null
        )
          continue;
        let unmapped = 0;
        for (let y = Math.max(0, step.y - 2); y <= Math.min(height - 1, step.y + 2); y++)
          for (let x = step.x - 2; x <= step.x + 2; x++)
            if (getTileVisibility(human, x, y, width) === 'UNEXPLORED') unmapped++;
        if (unmapped <= best) continue;
        best = unmapped;
        foreign.message = `Our envoys have yet to make contact. Send the ${UNITS_BY_ID[scout.typeId]!.name} to (${step.x}, ${step.y}). From there our scouts can chart new ground.`;
        foreign.order = {
          label: `Scout (${step.x}, ${step.y})`,
          command: { type: 'MOVE_UNIT', unitId: scout.id, path: [step] },
        };
      }
    }
  }

  if (town && !attitude.order) {
    const before = computeCityYields(state, town);
    const food = computeCityYields(state, { ...town, focus: 'food' });
    if (
      food.netFood > before.netFood &&
      (before.netFood < 0 ||
        (food.prod >= before.prod && food.gold >= before.gold && town.population < before.happyCap))
    ) {
      propose(
        attitude,
        `Food focus would bring the city's food balance from ${before.netFood} to ${food.netFood} per turn.`,
        'Prioritize food in ' + town.name,
        { type: 'SET_CITY_FOCUS', cityId: town.id, focus: 'food' },
      );
    } else if ((town === crowded || town === unsteady) && !town.productionQueue.length) {
      const effect = town === unsteady ? 'loyaltyPerTurn' : 'happiness';
      const build = getAvailableBuilds(state, town).buildings.find(
        (b) => b.kind === 'building' && b.effects[effect],
      );
      if (build)
        propose(
          attitude,
          `Commission the ${build.name} in ${town.name}. ${build.description}`,
          'Build ' + build.name,
          { type: 'SET_PRODUCTION', cityId: town.id, kind: 'building', id: build.id },
        );
    }
  }

  if (city) {
    const before = computeCityYields(state, city);
    const commerce = computeCityYields(state, { ...city, focus: 'trade' });
    const active = city.productionQueue[0];
    if (
      commerce.gold > before.gold &&
      commerce.netFood >= Math.max(0, before.netFood) &&
      commerce.prod >= before.prod
    ) {
      propose(
        trade,
        `Trade focus in ${city.name} would earn ${commerce.gold - before.gold} more gold each turn at the current food and production levels.`,
        'Prioritize trade in ' + city.name,
        { type: 'SET_CITY_FOCUS', cityId: city.id, focus: 'trade' },
      );
    } else if (!active) {
      const recommendation = productionRecommendations(state, city).find(p => p.office === 'trade');
      const build = recommendation && BUILDINGS_BY_ID[recommendation.itemId];
      if (build && recommendation)
        propose(
          trade,
          `I recommend the ${build.name}. ${recommendation.reason} Its upkeep is ${build.maintenance} gold per turn.`,
          'Build ' + build.name + ' in ' + city.name,
          { type: 'SET_PRODUCTION', cityId: city.id, kind: build.kind === 'module' ? 'wonder' : build.kind, id: build.id },
        );
    } else if (
      active.kind !== 'wonder' &&
      !(active.kind === 'project' && BUILDINGS_BY_ID[active.id]?.program) &&
      income.gold >= 0
    ) {
      const cost = getProductionItemCost(active.kind, active.id, human);
      const price = productionGoldPrice(human, active, city.productionProgress);
      if (price > human.gold)
        trade.message += ` Let ${city.name} finish its current commission through production. Rushing it would cost ${price} gold, ${price - human.gold} more than the treasury holds.`;
      const valid = isProductionAvailable(getAvailableBuilds(state, city), active);
      if (
        valid &&
        price > 0 &&
        price <= human.gold &&
        cost - city.productionProgress > before.prod
      ) {
        const item = (
          active.kind === 'unit' ? UNITS_BY_ID[active.id] : BUILDINGS_BY_ID[active.id]
        )!;
        propose(
          trade,
          `Finish the ${item.name} in ${city.name} now for ${price} gold. The treasury would retain ${human.gold - price}.`,
          `Rush ${item.name} · ${price} gold`,
          { type: 'RUSH_BUY', cityId: city.id },
        );
      }
    }
  }

  if (rival) {
    const pair = relation(state, human.id, rival.id);
    const parties = { civId: human.id, targetCivId: rival.id };
    const name = CIVS_BY_ID[rival.templateId]!.name;
    const rivalIsHuman = isPlayerSeat(state, rival);
    const terms = pair.status === 'war' && !rivalIsHuman ? assessPeace(state, rival.id, human.id) : undefined;
    const price = terms && !terms.accept && terms.price > 0 && terms.price <= human.gold ? terms.price : 0;
    if (pair.status === 'war' && !peaceBlock(state, human.id, rival.id, price))
      foreign.order = rivalIsHuman
        ? {
            label: 'Propose peace to ' + name,
            command: { type: 'PROPOSE_DIPLOMACY', civId: human.id, recipientCivId: rival.id, kind: 'peace' },
          }
        : {
            label: price ? 'Offer peace to ' + name + ' for ' + price + ' gold' : 'Offer peace to ' + name,
            command: { type: 'OFFER_PEACE', ...parties, ...(price && { gold: price }) },
          };
    else if (canOfferAlliance(pair, state.turn)) {
      propose(
        foreign,
        'An alliance would keep our city maps open even after our current agreement expires.',
        'Offer alliance to ' + name,
        { type: 'OFFER_ALLIANCE', ...parties },
      );
    } else {
      const luxury = RESOURCE_LIST.find(
        (r) =>
          r.category === 'luxury' &&
          availableResource(state, human.id, r.id) === 0 &&
          availableResource(state, rival.id, r.id, false) > 0,
      );
      const price = luxury && assessDeal(state, human.id, rival.id, {
        offer: { gold: 0, resources: [] }, request: { gold: 0, resources: [luxury.id] },
      }).shortfall;
      if (luxury && price && human.gold >= price)
        propose(
          foreign,
          `Buy ${luxury.name} from ${name} for ${price} gold. Its arrival would raise the happiness cap in each of our cities.`,
          'Buy ' + luxury.name + ' · ' + price + ' gold',
          { type: 'TRADE_DEAL', ...parties, buy: true, resource: luxury.id, gold: price },
        );
      else if (!courtActionBlock(state, human.id, rival.id, 'DECLARE_FRIENDSHIP'))
        propose(foreign, 'A declaration of friendship would secure peace and reveal their cities for 15 turns.',
          'Declare friendship with ' + name, {type:'DECLARE_FRIENDSHIP', ...parties});
      else if (pair.status === 'peace' && !courtActionBlock(state, human.id, rival.id, 'SEND_DELEGATION'))
        propose(foreign, 'Our envoys could improve their opinion of us by two.',
          'Send delegation · ' + DELEGATION_COST + ' gold', {type:'SEND_DELEGATION', ...parties});
    }
  }
  return reports;
}
