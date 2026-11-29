import { expect, it } from 'vitest';
import { TECHS_BY_ID } from '@meridian/content';
import { applyCommand, availableInsight, pairKey, researchCost, restoreGameState, type SimEvent } from '../src/index.js';
import { applyResearchInsights } from '../src/systems/researchInsights.js';
import { established } from './established.js';

it('a temple earns a saved discount on Code of Laws, including when its prerequisite is still locked', () => {
  const state = established(17, 32, 32, 2, 'england');
  const civ = state.civs[0]!, home = Object.values(state.cities).find(c => c.ownerCivId === civ.id)!;
  civ.gold = 1000;
  home.productionQueue = [{kind:'building',id:'temple'}];
  const tech = TECHS_BY_ID.code_of_laws!;
  const before = researchCost(civ,tech,state);
  const order = {type:'RUSH_BUY',cityId:home.id} as const;
  const result = applyCommand(state,order);
  const amount = Math.floor(before / 4);
  expect(result.events).toContainEqual({type:'RESEARCH_INSIGHT', civId:civ.id, techId:tech.id, amount});
  expect(applyCommand(state,order)).toEqual(result);
  expect(civ.researchBoosts).toBeUndefined();
  const saved = restoreGameState(JSON.parse(JSON.stringify(result.nextState)));
  expect(researchCost(saved.civs[0]!,tech,saved)).toBe(before - amount);
  expect(applyCommand(saved,{type:'SELECT_TECH',civId:civ.id,techId:tech.id}).events[0]?.type).toBe('COMMAND_REJECTED');
});

it('rejected diplomacy, known studies and a prior expedition discount award nothing', () => {
  const state = established(1), [civ,rival] = state.civs;
  const order = {type:'SEND_DELEGATION',civId:civ!.id,targetCivId:rival!.id} as const;
  state.diplomacy[pairKey(civ!.id,rival!.id)] = {met:false,status:'peace',contested:0,deals:[]};
  expect(applyCommand(state,order).events.map(e=>e.type)).toEqual(['COMMAND_REJECTED']);
  state.diplomacy[pairKey(civ!.id,rival!.id)]!.met = true;
  civ!.gold = 500;
  expect(applyCommand(state,order).events.map(e=>e.type)).toContain('RESEARCH_INSIGHT');
  civ!.researchBoosts = {currency:18};
  expect(applyCommand(state,order).nextState.civs[0]!.researchBoosts).toEqual({currency:18});
  civ!.researchBoosts = {};
  civ!.unlockedTechs.push('currency');
  expect(applyCommand(state,order).events.map(e=>e.type)).not.toContain('RESEARCH_INSIGHT');
});

it('credits scouting to the scout, distinguishes foreign deliveries, and shares the same rules with AI', () => {
  const state = established(1), [human,rival] = state.civs;
  rival!.unlockedTechs = [];
  const event = {type:'SITE_DISCOVERED', site:'village', pos:{x:1,y:1}, civId:rival!.id, reward:{kind:'gold',amount:25}} as const;
  const events: SimEvent[] = [event,event];
  applyResearchInsights({nextState:state,events},human!.id);
  expect(events.filter(e=>e.type==='RESEARCH_INSIGHT')).toHaveLength(1);
  expect(rival!.researchBoosts?.alphabet).toBeGreaterThan(0);
  expect(human!.researchBoosts).toBeUndefined();
  const delivery = {type:'CARAVAN_ROUTE',status:'returned',cityId:'home',destinationId:'port'} as const;
  applyResearchInsights({nextState:state,events:[{...delivery,food:8}]},human!.id);
  expect(human!.researchBoosts).toBeUndefined();
  applyResearchInsights({nextState:state,events:[{...delivery,gold:12,hostGold:4}]},human!.id);
  expect(human!.researchBoosts?.banking).toBeGreaterThan(0);
});

it.each([['mine','iron_working'], ['fishery','celestial_navigation'], ['library','university']])(
  'credits %s to its advertised study at the quoted price', (action,id) => {
    const state = established(4), civ = state.civs[0]!;
    const offer = availableInsight(state,civ,action)!;
    const cityId = Object.values(state.cities).find(city => city.ownerCivId === civ.id)!.id;
    const events: SimEvent[] = [action === 'library'
      ? {type:'PRODUCTION_COMPLETED',cityId,kind:'building',id:action}
      : {type:'TILE_IMPROVED',cityId,tile:{x:3,y:3},improvement:action}];
    applyResearchInsights({nextState:state,events},civ.id);
    expect(events[1]).toEqual({type:'RESEARCH_INSIGHT',civId:civ.id,techId:id,amount:offer.amount});
    expect(availableInsight(state,civ,action)).toBeUndefined();
  },
);

it('lets Ancient England research its first Medieval discovery at half cost', () => {
  const state = established(17, 32, 24, 2, 'england');
  const civ = state.civs[0]!;
  civ.unlockedTechs = ['alphabet','writing','mathematics','celestial_navigation'];
  expect(civ.era).toBe(1);
  expect(researchCost(civ,TECHS_BY_ID.navigation!,state)).toBe(50);
  const choice = applyCommand(state,{type:'SELECT_TECH',civId:civ.id,techId:'navigation'});
  expect(choice.events[0]?.type).toBe('TECH_SELECTED');
  choice.nextState.civs[0]!.techProgress = 49;
  const end = applyCommand(choice.nextState,{type:'END_TURN',civId:civ.id});
  expect(end.events).toContainEqual({type:'ERA_ADVANCED',civId:civ.id,era:2});
});
