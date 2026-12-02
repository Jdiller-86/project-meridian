import { describe, expect, it } from 'vitest';
import { TECHS_BY_ID } from '@meridian/content';
import { createInitialGameState, CULTURAL_TARGET, ECONOMIC_TARGET, getAvailableBuilds, seatPerspective } from '@meridian/sim-core';
import { victoryAdvice } from '../src/ui/victoryAdvice.js';

const empire = () => createInitialGameState(8,36,28,3,'rome','Prince',{worldType:'Frontier',startingForces:'Established'});

describe('victory advice', () => {
  it('turns a funded World Bank plan into a legal order in the current capital, and drops that path if another empire holds the Bank', () => {
    const state=empire(), player=state.civs[0]!, home=state.cities.city_rome_1!;
    player.unlockedTechs.push('economics');
    player.gold=ECONOMIC_TARGET;
    const advice=victoryAdvice(state)!;
    expect(advice.primary).toMatchObject({path:'economic',action:{kind:'production',cityId:home.id,itemId:'world_bank'}});
    expect(getAvailableBuilds(state,home).buildings.map(b=>b.id)).toContain('world_bank');
    const rival=state.civs[1]!;
    state.cities['city_'+rival.templateId+'_1']!.wonders=['world_bank'];
    expect(victoryAdvice(state)?.primary.path).not.toBe('economic');
    expect(victoryAdvice(state)?.alternative?.path).not.toBe('economic');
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
    const view=seatPerspective(state,1), before=victoryAdvice(view);
    view.civs[0]!.gold=ECONOMIC_TARGET;
    expect(victoryAdvice(view)).toEqual(before);
  });

  it('calls for securing the last original capital and names it only after scouting', () => {
    const state=empire(), [player, defeated, remaining]=state.civs;
    const acquired=state.cities['city_'+defeated!.templateId+'_1']!;
    acquired.ownerCivId=player!.id;
    const target=state.cities['city_'+remaining!.templateId+'_1']!;
    target.seenBy=[remaining!.id];
    player!.visibleBitset.fill(0);
    state.diplomacy[[player!.id,remaining!.id].sort().join('/')]={met:true,status:'war',contested:0,deals:[]};
    expect(victoryAdvice(state)?.primary).toMatchObject({path:'domination',reason:expect.stringContaining('2 of 3')});
    expect(victoryAdvice(state)?.primary.nextStep).not.toContain(target.name);
    player!.visibleBitset.fill(-1);
    expect(victoryAdvice(state)?.primary.nextStep).toContain(target.name);
  });

  it('starts with a founding order and respects scenario, conquest and endgame rules', () => {
    const inland=createInitialGameState(2,36,28,3,'england','Prince',{worldType:'Frontier',startingForces:'Established'});
    expect(victoryAdvice(inland)).toBeUndefined();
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
