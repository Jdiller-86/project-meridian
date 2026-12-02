import { BUILDINGS_BY_ID, CIVS_BY_ID, TECHS_BY_ID, UNITS_BY_ID } from '@meridian/content';
import {
  canLaunch, cityWorkforce, computeCityYields, CULTURAL_TARGET, ECONOMIC_TARGET, getAvailableBuilds, hasBit, isEliminated, knowsCity,
  MODULES, originalCapitalIds, ownsOriginalCapital, relation, victoryStageReport,
  type City, type GameState,
} from '@meridian/sim-core';
import { nextVictoryResearch, pathStatus, type Path } from './victoryPaths.js';

type AdviceAction = {kind:'production'; cityId:string; itemId:string} | {kind:'research'; techId:string};
type Step = {nextStep:string; action?:AdviceAction};
export interface VictoryRecommendation extends Step { path:Path; reason:string }
export interface VictoryAdvice { primary:VictoryRecommendation; alternative?:VictoryRecommendation }

const number = (value:number) => value.toLocaleString('en-US');

export function victoryAdvice(state: GameState): VictoryAdvice | undefined {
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
  const funded = civ.gold >= ECONOMIC_TARGET;
  const landArmy = Object.values(state.units).filter(u => u.ownerCivId === civ.id &&
    UNITS_BY_ID[u.typeId]?.domain === 'land' && UNITS_BY_ID[u.typeId]!.attack > 0).length;
  const venue = (program:string) => BUILDINGS_BY_ID[program]!.program!.venue;
  const projectName = (id:string) => BUILDINGS_BY_ID[id]!.name;
  const builds = new Map<string,ReturnType<typeof getAvailableBuilds>>();
  const output = new Map<string,number>();
  function production(city:City) {
    if (!output.has(city.id)) output.set(city.id,computeCityYields(state,city).prod);
    return output.get(city.id)!;
  }
  function workshop(id:string, cities:City[] = owned): Step | undefined {
    const available = (c:City) => {
      if (!builds.has(c.id)) builds.set(c.id,getAvailableBuilds(state,c));
      return builds.get(c.id)!.buildings.some(b => b.id === id);
    };
    const active = cities.find(c => c.productionQueue.some(p => p.id === id) && available(c));
    const host = active ?? [...cities].sort((a,b) => a.productionQueue.length - b.productionQueue.length ||
      production(b)-production(a) || a.id.localeCompare(b.id)).find(available);
    if (!host) return;
    // An existing project leads back to its queue even when a unique wonder is already reserved.
    const action = {kind:'production' as const,cityId:host.id,itemId:id};
    const verb = !active ? 'Queue ' : active.productionQueue[0]?.id === id ? 'Finish ' : 'Review the queued ';
    return {nextStep:verb + projectName(id) + ' in ' + host.name + '.',action};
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
    const underway = capital?.productionQueue[0]?.id === 'world_bank' && funded;
    const reserveStage = stages.economic.find(s => s.id === 'large_reserve')!;
    const coast = effects.coastGold && (owned.length ? owned.some(city => cityWorkforce(state,city).plots.some(p => p.tile.terrain === 'coast')) :
      state.map.tiles.some((tile,index) => tile.terrain === 'coast' && hasBit(civ.visibleBitset,index)));
    const bankLevel = bank && funded ? 9 : underway ? 7 : funded && economics ? 6 : bank || civ.gold >= ECONOMIC_TARGET * .75 ? 5 :
      civ.gold >= reserveStage.target || (reserveStage.earned && civ.gold >= reserveStage.target / 2) ? 4 :
      banking || has('bank') ? 3 : has('market') || effects.interest ? 2 : coast ? 1 : 0;
    const treasury = number(civ.gold) + ' of ' + number(ECONOMIC_TARGET) + ' gold';
    const bankReason = underway ? 'Your capital is building the World Bank with the treasury funded.' :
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
        (!economics ? research('economics') : {nextStep:'Save another ' + number(ECONOMIC_TARGET - civ.gold) + ' gold for the World Bank.'});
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
    if (holdsUN && milestones >= CULTURAL_TARGET) return {nextStep:'Hold the United Nations through the end of your turn.'};
    if (!holdsUN && (knows('democracy') || milestones >= CULTURAL_TARGET)) {
      if (unitedNations) return {nextStep:knowsCity(civ,unitedNations,state.map.width) ?
        'Gain control of ' + unitedNations.name + ', which holds the United Nations.' : 'Locate and gain control of the city that holds the United Nations.'};
      if (!knows('democracy')) return research('democracy');
      const order = workshop('united_nations');
      if (order) return order;
    }
    return workshop(has(venue('arts_festival')) ? 'arts_festival' : 'temple') ??
      {nextStep:'Keep your cities producing culture to attract the next Great Person.'};
  });

  const dominationLevel = capitals.length && held === capitals.length ? 9 : captured && held === capitals.length - 1 ? 6 :
    captured > 1 ? 5 : captured ? 4 : nextCapital && landArmy >= 3 ? 3 : effects.horseMove ? 2 : 0;
  const dominationReason = captured ? 'You control ' + held + ' of ' + capitals.length + ' original capitals.' :
    nextCapital && landArmy >= 3 ? 'You have ' + landArmy + ' land combat units and have charted an enemy capital.' :
    effects.horseMove ? 'Your mounted units gain movement, and your Knights gain attack.' : 'An original capital counts even after its owner moves the palace.';
  consider('domination',dominationLevel,dominationReason,() => ({nextStep:held === capitals.length ?
    'Hold the original capitals through the end of your turn.' : nextCapital ? 'Rally land units to take the original capital at ' + nextCapital.name + '.' :
    'Scout the approaches to a rival’s original capital before committing troops.'}));

  candidates.sort((a,b) => b.level-a.level || b.evidence-a.evidence);
  const [first,second] = candidates;
  if (!first?.level) return;
  const advice = (c:Candidate): VictoryRecommendation => ({path:c.path,reason:c.reason,...(owned.length ? c.step() : {nextStep:founding})});
  return {primary:advice(first), ...(second && owned.length && first.level < 7 && second.level >= 3 && first.level-second.level <= 1 ? {alternative:advice(second)} : {})};
}
