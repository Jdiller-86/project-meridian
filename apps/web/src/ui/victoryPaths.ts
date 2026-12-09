import { BALANCE, BUILDINGS_BY_ID, CIVS_BY_ID, TECH_LIST, TECHS_BY_ID } from '@meridian/content';
import { achievementText } from './perks.js';
import {
  achievementProgress, ARRIVAL_TURNS, branchPrice, branchesRequired, branchState, capitalsRequired, CULTURAL_TARGET, economicStandingRate, hasWorldBank, isEmbargoed, livingRivals, MODULES, knowsCity, openBranchCount, originalCapitalIds, ownsOriginalCapital, relation, standingBreakdown, standingTarget, victoryProgress,
  type Civilization, type GameState,
} from '@meridian/sim-core';

export const paths = {
  domination: { name: 'Domination', image: '/assets/cities/frames/city_era_2.png',
    objective: 'Control all but ' + BALANCE.conquest.sparedCapitals + ' of the original capitals (every capital with ' + (BALANCE.conquest.spareFromCourts - 1) + ' or fewer civilizations). Ordinary towns do not block victory.',
    rule: 'Original capitals count even after capture. In a game of five or more civilizations, one capital may stay in other hands; hold the rest at the end of your turn.' },
  tech: { name: 'Spaceflight', image: '/assets/city-ledger/projects/apollo_program.webp',
    objective: 'Launch a ' + MODULES.length + '-module ship and survive its ' + ARRIVAL_TURNS + '-turn flight.',
    rule: 'Build the Apollo Program, then the four ship modules as their technologies arrive (Rocketry, Computers, Space Flight), and launch from your original capital. Defend it until arrival.' },
  economic: { name: 'Economic', image: '/assets/city-ledger/projects/world_bank.webp',
    objective: 'Build ' + BALANCE.standing.target.toLocaleString('en-US') + ' Economic Standing, charter the World Bank, and open branches in rival capitals.',
    rule: 'Earn Economic Standing each turn from foreign and domestic trade routes, distinct luxury and strategic resources, rail-connected Factory cities (with Coal), Markets, and Banks — spending gold never sets Standing back. Once you reach ' + BALANCE.standing.target.toLocaleString('en-US') + ' Standing and Economics, build the World Bank in your capital to charter your bank, then open permanent branches in rival capitals through Diplomacy.' },
  cultural: { name: 'Cultural', image: '/assets/city-ledger/projects/united_nations.webp',
    objective: 'Earn ' + CULTURAL_TARGET + ' milestones and hold the United Nations.',
    rule: 'Your cities’ culture fills an empire-wide pool that automatically attracts Great People (+1 milestone each — not a unit on the map). Wonders, cultural achievements (the first civilization to complete each earns a bonus) and cities gained through loyalty also earn milestones. Build or capture the United Nations to secure the wonder.' },
};
export type Path = keyof typeof paths;

// Return a research choice the player can make now, preserving work already on this route.
export function nextVictoryResearch(civ: Civilization, target: string) {
  const options = new Set<string>();
  const visited = new Set(civ.unlockedTechs);
  function visit(id: string) {
    if (visited.has(id)) return;
    visited.add(id);
    const missing = TECHS_BY_ID[id]!.prerequisites.filter(p => !civ.unlockedTechs.includes(p));
    if (missing.length) missing.forEach(visit);
    else options.add(id);
  }
  visit(target);
  return civ.activeTechId && options.has(civ.activeTechId) ? civ.activeTechId : options.values().next().value;
}

const totalConquest = { ...paths.domination,
  objective: 'Control every city, including ordinary towns.',
  rule: 'Take or gain every city and leave no rival with a founding settler. Hold them through the end of your turn.',
};

export function campaignPath(state: GameState, path: Path) {
  return state.conquestOnly && path === 'domination' ? totalConquest : paths[path];
}
const requirement = (label: string, done: boolean, status: string) => ({label, done, status});
const measure = (label: string, value: number, target: number) => ({label, value, target});

export function pathStatus(state: GameState, civ: Civilization, path: Path, viewer = civ) {
  const cities = Object.values(state.cities);
  const owned = cities.filter(c => c.ownerCivId === civ.id);
  const holds = (id: string) => owned.some(c => c.wonders?.includes(id));
  const knows = (id: string) => civ.unlockedTechs.includes(id);
  const end = 'Keep these conditions through the end of your turn.';
  if (path === 'domination') {
    if (state.conquestOnly) {
      const total = cities.length, remaining = total - owned.length;
      const complete = victoryProgress(state, civ).domination === 1;
      const metric = owned.length + ' / ' + total + ' cities';
      const action = !owned.length ? 'Found or capture your first city.' :
        remaining ? 'Bring the remaining ' + remaining + (remaining === 1 ? ' city' : ' cities') + ' under your control through conquest or loyalty.' :
        complete ? end : 'A rival can still found a city. Seek out its founding settler.';
      return { metric, action, standing: owned.length + (owned.length === 1 ? ' city held' : ' cities held'),
        measure: measure('Cities controlled', owned.length, total),
        steps: [requirement('Control all cities, including ordinary towns', total > 0 && !remaining, metric),
          requirement('Leave no rival with a city or founding settler', complete, complete ? 'Secured' : 'Rivals remain')] };
    }
    const capitals = originalCapitalIds(state);
    const ownedCapitals = capitals.filter(id => state.cities[id]?.ownerCivId === civ.id);
    const total = capitals.length, needed = capitalsRequired(total), remaining = Math.max(0, needed - ownedCapitals.length);
    const complete = victoryProgress(state, civ).capitalGoal === 1;
    const metric = ownedCapitals.length + ' / ' + needed + ' original capitals' + (needed < total ? ' (of ' + total + ')' : '');
    const action = !ownedCapitals.length ? 'Found or capture your first original capital.' :
      remaining ? 'Bring the remaining ' + remaining + (remaining === 1 ? ' original capital' : ' original capitals') + ' under your control through conquest or loyalty.' :
      end;
    return { metric, action, standing: ownedCapitals.length + (ownedCapitals.length === 1 ? ' original capital held' : ' original capitals held'),
      measure: measure('Original capitals controlled', ownedCapitals.length, needed),
      steps: [requirement(needed < total ? 'Control ' + needed + ' of the ' + total + ' original capitals' : 'Control every original capital', total > 0 && !remaining, metric),
        requirement('Keep them through the end of your turn', complete, complete ? 'Secured' : 'Capitals remain')] };
  }
  if (path === 'tech') {
    const count = MODULES.filter(id => civ.spaceshipModules.includes(id)).length;
    const flight = civ.arrivalTurn !== undefined;
    const hasCapital = ownsOriginalCapital(state, civ);
    const missing = MODULES.filter(id => !civ.spaceshipModules.includes(id)).map(id => BUILDINGS_BY_ID[id]!.name);
    // Modules unlock with different technologies; only name the ones this civ can build now.
    const buildable = MODULES.filter(id => !civ.spaceshipModules.includes(id) && knows(BUILDINGS_BY_ID[id]!.unlockTech!))
      .map(id => BUILDINGS_BY_ID[id]!.name);
    const modules = count + ' / ' + MODULES.length + ' modules';
    const eta = flight ? 'Arrival on turn ' + civ.arrivalTurn : 'Awaiting launch';
    const discoveries = civ.unlockedTechs.length;
    const assembly = count > 0 || knows('space_flight');
    const action = flight ? 'Hold your original capital until turn ' + civ.arrivalTurn + ': while an enemy holds it, the ship cannot land.' :
      !holds('apollo_program') && count < MODULES.length ? (knows('rocketry') ? 'Build the Apollo Program in one of your cities.' : 'Research Rocketry to unlock the Apollo Program.') :
      buildable.length ? 'Build ' + buildable.join(', ') + ' in your cities.' :
      missing.length ? 'Research ' + (knows('computers') ? 'Space Flight' : knows('rocketry') ? 'Computers and Space Flight' : 'Rocketry') + ' to unlock the remaining modules.' :
      !knows('space_flight') ? 'Research Space Flight to launch.' :
      !hasCapital ? 'Recover your original capital to launch the spaceship.' :
      'Launch your ship to start the journey.';
    return { metric: flight ? eta : modules, action, standing: flight ? eta : assembly ? modules :
      discoveries + (discoveries === 1 ? ' technology researched' : ' technologies researched'),
      measure: assembly || flight ? measure('Ship modules', count, MODULES.length) :
        measure('Technologies researched', discoveries, TECH_LIST.length),
      steps: [requirement('Build the Apollo Program', holds('apollo_program') || count === MODULES.length, holds('apollo_program') ? 'Built' : count === MODULES.length ? 'Ship assembled' : 'Requires Rocketry'),
        requirement('Research Space Flight (Life Support, launch)', knows('space_flight'), knows('space_flight') ? 'Researched' : 'Research needed'),
        requirement('Assemble the spaceship', count === MODULES.length, modules),
        requirement('Control your original capital for launch and flight', hasCapital, hasCapital ? 'Held' : 'Capital needed'),
        requirement('Reach the destination', flight && state.turn >= civ.arrivalTurn!, flight ? eta : 'Awaiting launch')] };
  }
  if (path === 'economic') {
    const capitals = owned.filter(c => c.isCapital);
    const capital = capitals.find(c => c.wonders?.includes('world_bank')) ??
      capitals.find(c => c.productionQueue[0]?.id === 'world_bank') ?? capitals[0];
    const chartered = hasWorldBank(state, civ.id);
    const building = capital?.productionQueue[0]?.id === 'world_bank';
    const standing = Math.floor(civ.economicStanding ?? 0);
    const target = standingTarget(state);
    const rate = economicStandingRate(state, civ.id);
    const bd = standingBreakdown(state, civ.id);
    const standingReady = standing >= target;
    const standingText = standing.toLocaleString('en-US') + ' / ' + target.toLocaleString('en-US') + ' (+' + rate + '/turn)';
    const needed = branchesRequired(state, civ.id);
    const opened = openBranchCount(state, civ.id);
    const rivals = livingRivals(state, civ.id);
    const knownCapital = capital && knowsCity(viewer, capital, state.map.width);
    const bankStatus = chartered ? (knownCapital ? 'Chartered in ' + capital.name : 'Chartered') : building ? 'Under construction' : 'Unchartered';
    const branchLabel = opened + ' / ' + needed + ' branches';
    const action = !capital ? (state.cities['city_' + civ.templateId + '_1'] ? 'Recover your original capital to house the World Bank.' :
      'Found your capital to begin building an economy.') :
      !chartered && !standingReady ? 'Grow Economic Standing (+' + rate + '/turn) via foreign trade routes, distinct resources, rail-connected Factories, Markets, and Banks.' :
      !chartered && !knows('economics') ? 'Research Economics to unlock the World Bank.' :
      !chartered && building ? 'Finish building the World Bank in ' + capital.name + ' to charter your bank.' :
      !chartered ? 'Build the World Bank in ' + capital.name + ' to charter your bank.' :
      opened >= needed ? end :
      'Open ' + (needed - opened) + ' more World Bank ' + (needed - opened === 1 ? 'branch' : 'branches') + ' in rival capitals via Diplomacy.';

    const breakdownParts = [
      bd.foreignRoutes + bd.partnerBonus ? `Routes +${bd.foreignRoutes + bd.partnerBonus + bd.domesticRoutes}` : bd.domesticRoutes ? `Routes +${bd.domesticRoutes}` : '',
      bd.luxuries + bd.strategics ? `Resources +${bd.luxuries + bd.strategics}` : '',
      bd.industrialCities ? `Industry +${bd.industrialCities}` : '',
      bd.banks + bd.markets ? `Commerce +${bd.banks + bd.markets}` : '',
    ].filter(Boolean);

    const branchSteps = chartered
      ? rivals.map((rival) => {
          const pair = relation(state, civ.id, rival.id);
          const name = pair.met ? CIVS_BY_ID[rival.templateId]!.name : 'Unmet civilization';
          const b = branchState(state, civ.id, rival.id);
          if (b?.status === 'open') return requirement('Branch · ' + name, true, 'Open');
          if (b?.status === 'opening') {
            const delayed = b.delayTotal ? ` (delayed +${b.delayTotal}t)` : '';
            return requirement('Branch · ' + name, false, 'Opening · turn ' + b.readyTurn + delayed);
          }
          if (!pair.met) return requirement('Branch · ' + name, false, 'Unmet');
          if (pair.status === 'war') return requirement('Branch · ' + name, false, 'Blocked (war)');
          if ((pair.branchExpelledUntil?.[civ.id] ?? 0) > state.turn) {
            return requirement('Branch · ' + name, false, 'Cooldown until turn ' + pair.branchExpelledUntil![civ.id]);
          }
          const price = branchPrice(state, civ.id, rival.id).toLocaleString('en-US') + 'g';
          const embargoed = isEmbargoed(state, civ.id, rival.id) ? ' (embargo surcharge)' : '';
          return requirement('Branch · ' + name, false, 'Available · ' + price + embargoed);
        })
      : [];

    return {
      metric: chartered ? branchLabel : standingText,
      action,
      standing: chartered ? branchLabel + ' · ' + bankStatus : standingText + (breakdownParts.length ? ' · ' + breakdownParts.join(', ') : ''),
      measure: chartered ? measure('World Bank branches', opened, needed) : measure('Economic Standing', standing, target),
      steps: [
        requirement('Reach ' + target.toLocaleString('en-US') + ' Economic Standing', standingReady || chartered, standingText),
        requirement('Charter the World Bank in your capital', chartered, bankStatus),
        ...(chartered
          ? [requirement('Open ' + needed + ' World Bank branches in rival capitals', opened >= needed, branchLabel), ...branchSteps]
          : []),
      ],
    };
  }
  const milestones = civ.culturalMilestones + ' / ' + CULTURAL_TARGET + ' milestones';
  const achieved = civ.culturalMilestones >= CULTURAL_TARGET, un = holds('united_nations');
  return { metric: milestones, standing: milestones + (un ? ' · United Nations held' : ''),
    measure: measure('Cultural milestones', civ.culturalMilestones, CULTURAL_TARGET), action: !achieved ?
    'Complete wonders and cultural achievements, earn Great People, or gain cities through loyalty to earn cultural milestones.' :
    un ? end : knows('democracy') ? 'Build the United Nations or capture the city that holds it.' :
    'Research Democracy to build the United Nations, or capture the city that holds it.',
    steps: [requirement('Earn cultural milestones', achieved, milestones),
      ...achievementProgress(state, civ).map(({achievement, reached, earned}) => requirement(
        'Achievement · ' + achievement.name + ': ' + achievementText(achievement), earned,
        earned ? 'Earned' : reached + ' / ' + achievement.count)),
      requirement('Control the United Nations', un, un ? 'Held' : 'Not held')] };
}
