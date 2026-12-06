import { BALANCE, BUILDINGS_BY_ID, CIVS_BY_ID, TECHS_BY_ID, UNITS_BY_ID } from '@meridian/content';
import {
  achievementProgress, buildThreatMap, canLaunch, capitalsRequired, cityWorkforce, workshopTurns, CULTURAL_TARGET, ECONOMIC_TARGET, economicWorth, getAvailableBuilds, getTileIndex, hasBit,
  isEliminated, isProductionAvailable, knowsCity, MODULES, originalCapitalIds, ownsOriginalCapital, relation, victoryStageReport,
  type City, type Civilization, type GameState, type ProductionOrder,
} from '@meridian/sim-core';
import { orderName } from './cityPlanning.js';
import { nextVictoryResearch, pathStatus, type Path } from './victoryPaths.js';

type AdviceAction = {kind:'production'; cityId:string; itemId:string} | {kind:'research'; techId:string} | {kind:'map'; cityId:string};
type Step = {nextStep:string; action?:AdviceAction; tradeoff?:string};
export interface VictoryRecommendation extends Step { path:Path; reason:string }
export interface VictoryAdvice { primary:VictoryRecommendation; alternative?:VictoryRecommendation }

const number = (value:number) => value.toLocaleString('en-US');

export function victoryAdvice(state: GameState, selectedPath?: Path): VictoryAdvice | undefined {
  const civ = state.civs.find(c => c.isHuman);
  if (!civ || state.winner || state.scenarioId || isEliminated(state,civ)) return;
  const cities = Object.values(state.cities);
  const owned = cities.filter(c => c.ownerCivId === civ.id);
  const capital = owned.find(c => c.isCapital);
  const original = 'city_' + civ.templateId + '_1';
  const capitals = originalCapitalIds(state);
  const held = capitals.filter(id => state.cities[id]?.ownerCivId === civ.id).length;
  const captured = capitals.filter(id => id !== original && state.cities[id]?.ownerCivId === civ.id).length;
  const nextCapital = capitals.map(id => state.cities[id]).find(c => c && c.ownerCivId !== civ.id &&
    knowsCity(civ,c,state.map.width) && relation(state,civ.id,c.ownerCivId).status === 'war');
  const founding = 'Found your first city with the settler.';
  if (state.conquestOnly) return {primary:{path:'domination',reason:'Only conquest can finish this campaign.',
    nextStep:owned.length ? pathStatus(state,civ,'domination').action : founding}};

  const stages = victoryStageReport(state,civ);
  const effects = CIVS_BY_ID[civ.templateId]!.effects;
  const knows = (id:string) => civ.unlockedTechs.includes(id);
  const has = (id:string) => owned.some(c => c.buildings.includes(id));
  const queued = (id:string) => owned.find(c => c.productionQueue.some(p => p.id === id));
  const apollo = owned.some(c => c.wonders?.includes('apollo_program'));
  const bank = cities.find(c => c.wonders?.includes('world_bank'));
  const unitedNations = cities.find(c => c.wonders?.includes('united_nations'));
  const holdsUN = !!unitedNations && unitedNations.ownerCivId === civ.id;
  const modules = MODULES.filter(id => civ.spaceshipModules.includes(id)).length;
  const milestones = civ.culturalMilestones;
  const funded = economicWorth(civ) >= ECONOMIC_TARGET;
  const landArmy = Object.values(state.units).filter(u => u.ownerCivId === civ.id &&
    UNITS_BY_ID[u.typeId]?.domain === 'land' && UNITS_BY_ID[u.typeId]!.attack > 0).length;
  const venue = (program:string) => BUILDINGS_BY_ID[program]!.program!.venue;
  const projectName = (id:string) => BUILDINGS_BY_ID[id]!.name;
  const builds = new Map<string,ReturnType<typeof getAvailableBuilds>>();
  function workshop(id:string, cities:City[] = owned): Step | undefined {
    const kind = BUILDINGS_BY_ID[id]!.kind;
    const project: ProductionOrder = {kind:kind === 'module' ? 'wonder' : kind,id};
    function rankSites(world:GameState, cities:City[]) {
      return cities.flatMap(city => {
        const available = (world === state && builds.get(city.id)) || getAvailableBuilds(world,city);
        if (world === state) builds.set(city.id,available);
        if (!isProductionAvailable(available,project)) return [];
        const position = city.productionQueue.findIndex(item => item.id === id);
        const queue = position < 0 ? [...city.productionQueue,project] : city.productionQueue.slice(0,position+1);
        return [{city, position, turns:workshopTurns(world,city,civ!,queue,available)}];
      }).sort((a,b) => a.turns-b.turns || a.city.id.localeCompare(b.city.id));
    }
    const sites = rankSites(state,cities);
    const best = sites.find(site => site.position >= 0) ?? sites[0];
    if (!best) return;
    const host = best.city, active = best.position >= 0;
    if (!active && !Number.isFinite(best.turns))
      return {nextStep:'Resolve the stalled production in ' + host.name + ' before queueing ' + projectName(id) + '.'};
    // An existing project leads back to its queue even when a unique wonder is already reserved.
    const action = {kind:'production' as const,cityId:host.id,itemId:id};
    const verb = !active ? 'Queue ' : best.position === 0 ? 'Finish ' : 'Review the queued ';
    let nextStep = verb + projectName(id) + ' in ' + host.name + '.';
    if (kind === 'module' || id === 'apollo_program') {
      nextStep += Number.isFinite(best.turns) ? ' About ' + best.turns + (best.turns === 1 ? ' turn' : ' turns') + ' at current output.'
        : ' Production is paused.';
      // A queued ship project is reserved empire-wide. Compare other cities as if the player removed it.
      if (active && best.turns > 1) {
        const unreserved = {...state, cities:{...state.cities,[host.id]:{...host,
          productionQueue:host.productionQueue.filter(order => order.id !== id)}}};
        const faster = rankSites(unreserved,owned.filter(city => city.id !== host.id))[0];
        if (faster && Number.isFinite(faster.turns) && faster.turns + 1 < best.turns) nextStep += ' If you remove it from ' + host.name + ', ' +
          faster.city.name + ' could finish it in ' + faster.turns + (faster.turns === 1 ? ' turn' : ' turns') +
          ' with its current queue.';
      }
    }
    if (kind !== 'module' && kind !== 'wonder') return {nextStep,action};
    const available = builds.get(host.id)!;
    const queue = host.productionQueue;
    const queuedDefender = queue.find(order => order.kind === 'unit' && available.units.some(unit =>
      unit.id === order.id && unit.domain === 'land' && unit.attack > 0));
    const unit = queuedDefender ?? available.units.filter(u => u.domain === 'land' && u.attack > 0)
      .sort((a,b) => b.defense - a.defense || a.cost - b.cost).map(u => ({kind:'unit' as const,id:u.id}))[0];
    if (!unit) return {nextStep,action};
    // Keep all work ahead of the first competing order. Both choices use the same stockpile and output.
    const first = queue.findIndex(order => order.id === project.id || order === queuedDefender);
    const prefix = first < 0 ? queue : queue.slice(0,first);
    const finish = (...orders:ProductionOrder[]) =>
      state.turn - 1 + workshopTurns(state,host,civ!,[...prefix,...orders],available);
    const projectFirst = finish(project), defenderAfter = finish(project,unit);
    const defenderFirst = finish(unit), projectAfter = finish(unit,project);
    if (![projectFirst,defenderAfter,defenderFirst,projectAfter].every(Number.isFinite)) return {nextStep,action};
    const defender = orderName(unit), name = projectName(id);
    const tradeoff = 'At current output, ' + name + ' first finishes on turn ' + projectFirst + ' and ' +
      defender + ' on turn ' + defenderAfter + '. Train ' + defender + ' first for turn ' + defenderFirst +
      ', and ' + name + ' finishes on turn ' + projectAfter + '.';
    return {nextStep,action,tradeoff};
  }
  function research(target:string): Step {
    const id = nextVictoryResearch(civ!,target);
    if (!id) return {nextStep:'Review the ' + TECHS_BY_ID[target]!.name + ' requirements.'};
    const verb = civ!.activeTechId === id ? 'Continue researching ' : 'Research ';
    return {nextStep:verb + TECHS_BY_ID[id]!.name + (id === target ? '.' : ' toward ' + TECHS_BY_ID[target]!.name + '.'),
      action:{kind:'research',techId:id}};
  }

  // Levels 0–2 describe an opening, 3–6 an established route, and 7–9 a final
  // project or secured victory. Recorded milestones break ties without relying on a single turn’s income.
  type Candidate = {path:Path; level:number; evidence:number; reason:string; step:()=>Step};
  const candidates:Candidate[] = [];
  function consider(path:Path, level:number, reason:string, step:()=>Step) {
    if (selectedPath && path !== selectedPath) return;
    const evidence = stages[path].filter(stage => stage.earned || (stage.metric !== 'cityShare' && stage.value >= stage.target)).length;
    candidates.push({path,level,evidence,reason,step});
  }

  const flight = civ.arrivalTurn !== undefined && ownsOriginalCapital(state,civ);
  const techLevel = flight ? 8 : canLaunch(state,civ) ? 7 : modules >= 3 ? 6 : apollo || modules ? 5 :
    knows('rocketry') || queued('apollo_program') ? 4 : knows('university') || has('university') ? 3 :
    has('library') || effects.libraryDiscount ? 2 : knows('writing') ? 1 : 0;
  const techReason = flight ? 'Your ship is due on turn ' + civ.arrivalTurn + '.' :
    modules ? modules + ' of ' + MODULES.length + ' modules are assembled.' : apollo ? 'Your empire has completed the Apollo Program.' :
    knows('rocketry') ? 'Rocketry has unlocked the Apollo Program.' : has('university') || knows('university') ? 'University research has opened the way toward Rocketry.' :
    has('library') ? 'Your empire already operates a Library.' : knows('writing') ? 'You already know Writing, which unlocks Libraries.' :
    effects.libraryDiscount ? 'Your civilization can build Libraries at a discount.' : 'An early Library supports every later discovery on the route to Rocketry.';
  consider('tech',techLevel,techReason,() => {
    if (flight || canLaunch(state,civ)) return {nextStep:pathStatus(state,civ,'tech').action};
    if (modules === MODULES.length && !ownsOriginalCapital(state,civ))
      return {nextStep:'Recover your original capital so you can launch.'};
    if (!knows('writing') && !knows('rocketry')) return research('writing');
    if (!knows('rocketry')) return (!has('library') && workshop('library')) || research(knows('university') ? 'rocketry' : 'university');
    if (!apollo && modules < MODULES.length) return workshop('apollo_program') ?? {nextStep:pathStatus(state,civ,'tech').action};
    const missing = MODULES.filter(id => !civ.spaceshipModules.includes(id));
    for (const id of missing.filter(id => !queued(id))) {
      const order = workshop(id);
      if (order) return order;
    }
    const locked = missing.find(id => !knows(BUILDINGS_BY_ID[id]!.unlockTech!));
    if (locked) return research(BUILDINGS_BY_ID[locked]!.unlockTech!);
    return (missing[0] && workshop(missing[0])) || (!knows('space_flight') ? research('space_flight') : {nextStep:pathStatus(state,civ,'tech').action});
  });

  const banking = knows('banking'), economics = knows('economics');
  if ((!bank || bank.id === capital?.id) && (capital || !owned.length)) {
    const underway = capital?.productionQueue[0]?.id === 'world_bank';
    const reserveStage = stages.economic.find(s => s.id === 'large_reserve')!;
    const coast = effects.coastGold && (owned.length ? owned.some(city => cityWorkforce(state,city).plots.some(p => p.tile.terrain === 'coast')) :
      state.map.tiles.some((tile,index) => tile.terrain === 'coast' && hasBit(civ.visibleBitset,index)));
    const bankLevel = bank && funded ? 9 : underway ? 7 : funded && economics ? 6 : bank || economicWorth(civ) >= ECONOMIC_TARGET * .75 ? 5 :
      civ.gold >= reserveStage.target || (reserveStage.earned && civ.gold >= reserveStage.target / 2) ? 4 :
      banking || has('bank') ? 3 : has('market') || effects.interest ? 2 : coast ? 1 : 0;
    const treasury = number(economicWorth(civ)) + ' of ' + number(ECONOMIC_TARGET) + ' gold';
    const bankReason = underway ? (funded ? 'Your capital is building the World Bank with the treasury funded.' :
      'Your World Bank is paused. Its completed construction turns are saved.') :
      bank ? 'The World Bank already stands in your capital.' : bankLevel >= 4 ? 'Your treasury holds ' + treasury + '.' :
      banking ? 'Banking earns interest on your treasury of ' + number(civ.gold) + ' gold.' :
      has('market') ? 'Your Market can host Trade Fairs to grow the treasury.' :
      effects.interest ? 'Your treasury earns interest from the start of the campaign.' :
      coast ? 'Your civilization earns extra gold from worked coastal tiles.' : 'Your treasury holds ' + treasury + '.';
    consider('economic',bankLevel,bankReason,() => {
      if (bank || underway) return {nextStep:pathStatus(state,civ,'economic').action};
      if (funded && economics && capital) return workshop('world_bank',[capital]) ?? {nextStep:pathStatus(state,civ,'economic').action};
      if (!economics && (bankLevel >= 4 || !knows('currency'))) return research(bankLevel >= 4 ? 'economics' : 'currency');
      return workshop(has(venue('trade_fair')) ? 'trade_fair' : 'market') ??
        (!economics ? research('economics') : {nextStep:'Save another ' + number(ECONOMIC_TARGET - economicWorth(civ)) + ' gold for the World Bank.'});
    });
  }

  const foreignUN = unitedNations && !holdsUN;
  const cultureStrength = holdsUN && milestones >= CULTURAL_TARGET ? 9 : holdsUN || milestones >= CULTURAL_TARGET ? 6 :
    milestones >= CULTURAL_TARGET * .75 ? 5 : milestones >= 5 || queued('united_nations') ? 4 :
    knows('democracy') || milestones >= 3 ? 3 : has('temple') || effects.templeCulture ? 2 : milestones ? 1 : 0;
  // Once another court has built the wonder, earning milestones alone cannot finish the campaign.
  const cultureLevel = foreignUN ? Math.min(cultureStrength,knowsCity(civ,unitedNations,state.map.width) ? 5 : 4) : cultureStrength;
  const cultureReason = holdsUN ? 'You hold the United Nations and have ' + milestones + ' of ' + CULTURAL_TARGET + ' milestones.' :
    milestones ? 'Your empire has earned ' + milestones + ' of ' + CULTURAL_TARGET + ' cultural milestones.' :
    has('temple') ? 'Your Temple can host Festivals of Arts to attract Great People.' : effects.templeCulture ? 'Your civilization’s Temples produce extra culture.' :
    knows('democracy') ? 'Democracy has unlocked the United Nations.' : 'City culture attracts Great People who earn cultural milestones.';
  consider('cultural',cultureLevel,cultureReason,() => {
    if (holdsUN && buildThreatMap(state,civ.id)[getTileIndex(unitedNations.pos.x,unitedNations.pos.y,state.map.width)]! > 0)
      return {nextStep:'Reinforce ' + unitedNations.name + '. Enemy forces are within striking distance of the United Nations.',
        action:{kind:'map',cityId:unitedNations.id}};
    if (holdsUN && milestones >= CULTURAL_TARGET) return {nextStep:'Hold the United Nations through the end of your turn.'};
    if (!holdsUN && (knows('democracy') || milestones >= CULTURAL_TARGET)) {
      if (unitedNations) return knowsCity(civ,unitedNations,state.map.width)
        ? {nextStep:'Gain control of ' + unitedNations.name + ', which holds the United Nations.',action:{kind:'map',cityId:unitedNations.id}}
        : {nextStep:'Locate and gain control of the city that holds the United Nations.'};
      if (!knows('democracy')) return research('democracy');
      const order = workshop('united_nations');
      if (order) return order;
    }
    // An achievement one step from completion is the quickest milestone on offer.
    const close = achievementProgress(state,civ).find(a => !a.earned && a.achievement.kind !== 'wondersInCity' &&
      a.reached === a.achievement.count - 1);
    const finish = close && workshop(close.achievement.kind === 'festivals' ? 'arts_festival' : close.achievement.building!);
    if (close && finish) return {...finish, nextStep:'One more completes ' + close.achievement.name + ' (+' +
      BALANCE.culture.achievementMilestones + (BALANCE.culture.achievementMilestones === 1 ? ' milestone). ' : ' milestones). ') + finish.nextStep};
    return workshop(has(venue('arts_festival')) ? 'arts_festival' : 'temple') ??
      {nextStep:'Keep your cities producing culture to attract the next Great Person.'};
  });

  const capitalsNeeded = capitalsRequired(capitals.length);
  const dominationLevel = capitals.length && held >= capitalsNeeded ? 9 : captured && held === capitalsNeeded - 1 ? 6 :
    captured > 1 ? 5 : captured ? 4 : nextCapital && landArmy >= 3 ? 3 : effects.horseMove ? 2 : 0;
  const dominationReason = captured ? 'You control ' + held + ' of the ' + capitalsNeeded + ' original capitals domination needs.' :
    nextCapital && landArmy >= 3 ? 'You have ' + landArmy + ' land combat units and have charted an enemy capital.' :
    effects.horseMove ? 'Your mounted units gain movement, and your Knights gain attack.' : 'An original capital counts even after its owner moves the palace.';
  consider('domination',dominationLevel,dominationReason,() => {
    if (held >= capitalsNeeded) return {nextStep:'Hold the original capitals through the end of your turn.'};
    if (nextCapital) return {nextStep:'Rally land units to take the original capital at ' + nextCapital.name + '.',
      action:{kind:'map',cityId:nextCapital.id}};
    return {nextStep:'Scout the approaches to a rival’s original capital before committing troops.'};
  });

  candidates.sort((a,b) => b.level-a.level || b.evidence-a.evidence);
  const [first,second] = candidates;
  if (!first?.level) return;
  const advice = (c:Candidate): VictoryRecommendation => ({path:c.path,reason:c.reason,...(owned.length ? c.step() : {nextStep:founding})});
  return {primary:advice(first), ...(second && owned.length && first.level < 7 && second.level >= 3 && first.level-second.level <= 1 ? {alternative:advice(second)} : {})};
}
