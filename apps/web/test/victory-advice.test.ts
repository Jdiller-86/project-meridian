import { describe, expect, it } from 'vitest';
import { BALANCE, TECHS_BY_ID } from '@meridian/content';
import { computeCityYields, createInitialGameState, CULTURAL_TARGET, getAvailableBuilds, getTileIndex, pairKey, seatPerspective, setBit } from '@meridian/sim-core';
import { victoryAdvice } from '../src/ui/victoryAdvice.js';

const empire = () => createInitialGameState(8,36,28,3,'rome','Prince',{worldType:'Frontier',startingForces:'Established'});

describe('victory advice', () => {
  it('turns a ready Economic Standing plan into a legal World Bank order in the current capital, even if a rival also chartered one', () => {
    const state=empire(), player=state.civs[0]!, home=state.cities.city_rome_1!;
    player.unlockedTechs.push('economics');
    player.economicStanding=BALANCE.standing.target;
    const advice=victoryAdvice(state)!;
    expect(advice.primary).toMatchObject({path:'economic',action:{kind:'production',cityId:home.id,itemId:'world_bank'}});
    expect(getAvailableBuilds(state,home).buildings.map(b=>b.id)).toContain('world_bank');
    const rival=state.civs[1]!;
    state.cities['city_'+rival.templateId+'_1']!.wonders=['world_bank'];
    expect(victoryAdvice(state)?.primary.path).toBe('economic');
  });

  it('sends the final ship part to the earliest finish, accounting for work ahead and stalled orders', () => {
    const state=createInitialGameState(8,36,28,3,'greece','Prince',{worldType:'Frontier',startingForces:'Established'});
    const player=state.civs[0]!, athens=state.cities.city_greece_1!;
    const site=state.map.tiles.find(tile => !tile.ownerCityId && tile.terrain === 'grassland' && !tile.resource)!;
    const argos={...structuredClone(athens),id:'city_argos',name:'Argos',pos:{x:site.x,y:site.y},isCapital:false};
    state.cities[argos.id]=argos;
    site.ownerCityId=argos.id;
    site.ownerCivId=player.id;
    athens.population=4;
    athens.buildings=['temple'];
    for (const tile of state.map.tiles.filter(t=>t.ownerCityId===athens.id)) {
      tile.terrain='hills';
      tile.resource=null;
      tile.improvement=tile.x===athens.pos.x && tile.y===athens.pos.y ? null : 'mine';
    }
    expect([computeCityYields(state,athens).prod,computeCityYields(state,argos).prod]).toEqual([14,1]);
    player.unlockedTechs.push('rocketry','computers','space_flight','iron_working');
    player.spaceshipModules=['fuel','propulsion'];
    athens.wonders=['apollo_program'];
    athens.productionQueue=[{kind:'wonder',id:'habitat'}];
    athens.productionProgress=60;
    expect(victoryAdvice(state)?.primary.action).toEqual({kind:'production',cityId:athens.id,itemId:'life_support'});

    athens.productionQueue.push({kind:'unit',id:'warrior'});
    expect(victoryAdvice(state)?.primary.tradeoff).toBe('At current output, Life Support first finishes on turn 16 and Warrior on turn 17. Train Warrior first for turn 7, and Life Support finishes on turn 17.');
    athens.productionQueue.pop();

    // With iron cut off, the order ahead of the ship can no longer finish on current supplies.
    for (const tile of state.map.tiles) if (tile.resource==='iron') tile.resource=null;
    athens.productionQueue.push({kind:'unit',id:'swordsman'});
    expect(victoryAdvice(state)?.primary.action).toEqual({kind:'production',cityId:argos.id,itemId:'life_support'});
    argos.productionQueue.push({kind:'unit',id:'swordsman'});
    expect(victoryAdvice(state)?.primary.nextStep).toContain('Resolve the stalled production');

    player.spaceshipModules.push('habitat');
    athens.productionQueue = [];
    argos.productionQueue = [{kind:'wonder',id:'life_support'}];
    const reserved = victoryAdvice(state,'tech')!.primary;
    expect(reserved.action).toEqual({kind:'production',cityId:argos.id,itemId:'life_support'});
    expect(reserved.nextStep).toContain('If you remove it from Argos, Athens could finish it in');
    expect(argos.productionQueue).toEqual([{kind:'wonder',id:'life_support'}]);
  });

  it('uses an existing active research prerequisite and gives a competing route only when it has comparable groundwork', () => {
    const state=empire(), player=state.civs[0]!;
    state.cities.city_rome_1!.buildings=['library'];
    expect(victoryAdvice(state)?.alternative).toBeUndefined();
    player.unlockedTechs.push('alphabet','pottery','currency','university','banking');
    const choices=viableChoices(state);
    expect(choices.map(c=>c.path).sort()).toEqual(['economic','tech']);
    const science=choices.find(c=>c.path==='tech')!;
    expect(science.action?.kind).toBe('research');
    if (science.action?.kind !== 'research') throw new Error('Expected a research destination');
    const tech=TECHS_BY_ID[science.action.techId]!;
    expect(tech.prerequisites.every(p=>player.unlockedTechs.includes(p))).toBe(true);
    player.activeTechId=tech.id;
    expect(viableChoices(state).find(c=>c.path==='tech')?.nextStep).toContain('Continue researching');
  });

  it('protects a ship in flight, and never names an uncharted foreign UN or discloses another seat’s treasury', () => {
    const state=empire(), player=state.civs[0]!, rival=state.civs[1]!;
    const foreign=state.cities['city_'+rival.templateId+'_1']!;
    player.arrivalTurn=12;
    expect(victoryAdvice(state)).toMatchObject({primary:{path:'tech',reason:expect.stringContaining('12')}});
    expect(victoryAdvice(state)?.alternative).toBeUndefined();
    delete player.arrivalTurn;
    player.culturalMilestones=CULTURAL_TARGET;
    foreign.wonders=['united_nations'];
    foreign.seenBy=[rival.id];
    player.visibleBitset.fill(0);
    player.exploredBitset.fill(0);
    const culture=victoryAdvice(state)!.primary;
    expect(culture.path).toBe('cultural');
    expect(culture.nextStep).toContain('Locate');
    const report=JSON.stringify(culture);
    expect(report).not.toContain(foreign.name);
    expect(culture.action).toBeUndefined();
    player.visibleBitset.fill(-1);
    expect(victoryAdvice(state)?.primary.action).toEqual({kind:'map',cityId:foreign.id});
    const view=seatPerspective(state,1), before=victoryAdvice(view);
    view.civs[0]!.economicStanding = BALANCE.standing.target;
    expect(victoryAdvice(view)).toEqual(before);

    const home=state.cities.city_rome_1!;
    foreign.wonders=[];
    home.wonders=['united_nations'];
    player.culturalMilestones=11;
    player.visibleBitset.fill(0);
    const quiet=victoryAdvice(state)!.primary;
    const raider=Object.values(state.units).find(u=>u.ownerCivId===rival.id && u.typeId==='warrior')!;
    raider.pos={x:(home.pos.x+1)%state.map.width,y:home.pos.y};
    state.diplomacy[pairKey(player.id,rival.id)]={met:true,status:'war',contested:0,deals:[]};
    expect(victoryAdvice(state)?.primary).toEqual(quiet);
    setBit(player.visibleBitset,getTileIndex(raider.pos.x,raider.pos.y,state.map.width));
    expect(victoryAdvice(state)?.primary).toMatchObject({path:'cultural',nextStep:expect.stringContaining('Reinforce '+home.name),
      action:{kind:'map',cityId:home.id}});
  });

  it('calls for securing the last original capital and names it only after scouting', () => {
    const state=empire(), [player, defeated, remaining]=state.civs;
    const acquired=state.cities['city_'+defeated!.templateId+'_1']!;
    acquired.ownerCivId=player!.id;
    const target=state.cities['city_'+remaining!.templateId+'_1']!;
    target.seenBy=[remaining!.id];
    player!.visibleBitset.fill(0);
    state.diplomacy[[player!.id,remaining!.id].sort().join('/')]={met:true,status:'war',contested:0,deals:[]};
    expect(victoryAdvice(state)?.primary).toMatchObject({path:'domination',reason:expect.stringContaining('2 of the 3')});
    expect(victoryAdvice(state)?.primary.nextStep).not.toContain(target.name);
    expect(victoryAdvice(state)?.primary.action).toBeUndefined();
    player!.visibleBitset.fill(-1);
    expect(victoryAdvice(state)?.primary.action).toEqual({kind:'map',cityId:target.id});
  });

  it('starts with a founding order and respects scenario, conquest and endgame rules', () => {
    const inland=createInitialGameState(2,36,28,3,'england','Prince',{worldType:'Frontier',startingForces:'Established'});
    expect(victoryAdvice(inland)?.primary).toMatchObject({path:'tech',reason:expect.stringContaining('Libraries')});
    const fresh=createInitialGameState(8,36,28,3,'rome','Prince',{worldType:'Frontier',startingForces:'Escorted'});
    expect(victoryAdvice(fresh)?.primary.nextStep).toContain('Found your first city');
    const state=empire();
    state.conquestOnly=true;
    expect(victoryAdvice(state)?.primary.path).toBe('domination');
    expect(victoryAdvice(state)?.alternative).toBeUndefined();
    state.scenarioId='railway';
    expect(victoryAdvice(state)).toBeUndefined();
    delete state.scenarioId;
    state.winner={civId:state.civs[0]!.id,victoryType:'domination'};
    expect(victoryAdvice(state)).toBeUndefined();
  });
});

function viableChoices(state: ReturnType<typeof empire>) {
  const {primary,alternative}=victoryAdvice(state)!;
  return alternative ? [primary,alternative] : [primary];
}
