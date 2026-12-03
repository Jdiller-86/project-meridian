import { expect, it } from 'vitest';
import { aimPeaceBlock, applyCommand, availableResource, getTileIndex, pairKey, previewAimPeace, rebuildBorders,
  recomputeVisibility, relation, restoreGameState, runAiTurn, warAimOptions, type GameState, type WarAim } from '../src/index.js';
import { strategicWarAim } from '../src/systems/warAims.js';
import { createUnit } from '../src/systems/units.js';
import { established } from './established.js';

function frontier() {
  const state = established(2026,36,36,2,'rome','Prince');
  const [rome, egypt] = state.civs;
  const town = structuredClone(state.cities.city_egypt_1!);
  Object.assign(town,{id:'city_egypt_2',name:'Memphis',isCapital:false,pos:{x:12,y:10},cultureTotal:20});
  state.cities[town.id] = town;
  state.cities.city_rome_1!.pos = {x:5,y:10};
  state.cities.city_egypt_1!.pos = {x:20,y:10};
  state.diplomacy[pairKey(rome!.id,egypt!.id)] = {status:'peace',met:true,contested:0,deals:[]};
  for (const tile of state.map.tiles) { tile.terrain = 'plains'; tile.resource = null; delete tile.hasBarbarianCamp; }
  const iron = state.map.tiles[getTileIndex(11,10,state.map.width)]!;
  iron.resource = 'iron';
  state.units = { siege:createUnit('siege',rome!,'tank',{x:10,y:10}), guard:createUnit('guard',egypt!,'warrior',town.pos) };
  for (const civ of [rome!,egypt!]) { civ.unlockedTechs.push('iron_working'); recomputeVisibility(state,civ.id); }
  rebuildBorders(state);
  return {state, town, iron, from:rome!.id, to:egypt!.id};
}
function declare(state:GameState,from:string,to:string,aim:WarAim) {
  const change = applyCommand(state,{type:'DECLARE_WAR',civId:from,targetCivId:to,aim});
  expect(change.events[0]).toMatchObject({type:'DIPLOMACY_CHANGED',aim});
  return change.nextState;
}

it('offers observed strategic supply and ordinary towns, keeps the declared aim through saves, and rejects hidden or protected targets', () => {
  const {state,from,to,town} = frontier();
  const aims = warAimOptions(state,from,to);
  expect(aims).toContainEqual({kind:'city',cityId:town.id});
  expect(aims).toContainEqual({kind:'resource',resource:'iron'});
  expect(strategicWarAim(state,from,to)).toEqual({kind:'resource',resource:'iron'});
  expect(strategicWarAim(state,from,to,'intercept-launch')).toBeUndefined();
  expect(aims).not.toContainEqual({kind:'city',cityId:'city_egypt_1'});
  const aim = {kind:'city' as const,cityId:town.id};
  const war = declare(state,from,to,aim);
  expect(relation(restoreGameState(war),from,to).warAim).toEqual(aim);
  delete relation(war,from,to).warAim;
  expect(relation(restoreGameState(war),from,to).warAim).toBeUndefined();
  state.civs[0]!.visibleBitset.fill(0);
  expect(warAimOptions(state,from,to)).not.toContainEqual(aim);
  relation(state,from,to).friendshipUntil = state.turn + 3;
  expect(warAimOptions(state,from,to)).toContainEqual(aim);
  delete relation(state,from,to).friendshipUntil;
  const illegal = applyCommand(state,{type:'DECLARE_WAR',civId:from,targetCivId:to,aim:{kind:'resource',resource:'iron'}});
  expect(illegal.events[0]?.type).toBe('COMMAND_REJECTED');
  expect(illegal.nextState).toBe(state);
});

it('converts a lifted blockade into one domestic copy for ten turns and honours existing exports', () => {
  const {state,from,to,iron} = frontier();
  const war = declare(state,from,to,{kind:'resource',resource:'iron'});
  war.units.siege!.pos = {x:iron.x,y:iron.y};
  rebuildBorders(war);
  expect(availableResource(war,to,'iron')).toBe(0);
  const projected = previewAimPeace(war,from,to)!;
  const peace = applyCommand(war,{type:'OFFER_PEACE',civId:from,targetCivId:to,settleAim:true});
  expect(peace.events[0]).toMatchObject({type:'DIPLOMACY_CHANGED',settleAim:true,aim:{kind:'resource',resource:'iron'}});
  expect(peace.nextState).toEqual(projected);
  expect(availableResource(war,from,'iron')).toBe(0);
  expect(availableResource(peace.nextState,from,'iron')).toBe(1);
  expect(peace.nextState.civs[1]!.resources?.iron).toBe(1);
  expect(relation(peace.nextState,from,to).deals[0]).toMatchObject({seller:to,buyer:from,expires:war.turn+10});
  peace.nextState.turn += 10;
  expect(availableResource(peace.nextState,from,'iron')).toBe(0);
  war.diplomacy[pairKey(to,'civ_greece')] = {status:'peace',met:true,contested:0,deals:[
    {seller:to,buyer:'civ_greece',resource:'iron',expires:war.turn+12,gold:0}]};
  expect(aimPeaceBlock(war,from,to)).toMatch(/cannot deliver/);
});

it('requires credible ground pressure for cession, repatriates the garrison without conquest rewards, and keeps a stale signature atomic', () => {
  const {state,from,to,town} = frontier();
  state.sharedSeats = 2;
  const war = declare(state,from,to,{kind:'city',cityId:town.id});
  expect(aimPeaceBlock(war,from,to)).toMatch(/siege/);
  war.units.siege!.pos = {x:11,y:10};
  war.units.siege!.typeId = 'rifleman';
  expect(aimPeaceBlock(war,from,to)).toMatch(/siege/);
  war.units.siege!.typeId = 'tank';
  expect(aimPeaceBlock(war,from,to)).toBeUndefined();
  const offer = applyCommand(war,{type:'PROPOSE_DIPLOMACY',civId:from,recipientCivId:to,kind:'peace',settleAim:true});
  const pending = offer.nextState.pendingOffers![0]!;
  expect(pending.aim).toEqual({kind:'city',cityId:town.id});
  const shared = restoreGameState(offer.nextState);
  shared.activeCivIndex = 1;
  const accept = {type:'RESPOND_DIPLOMACY_OFFER' as const,civId:to,offerId:pending.id,accept:true};
  shared.units.siege!.pos = {x:9,y:10};
  const stale = applyCommand(shared,accept);
  expect(stale.events[0]?.type).toBe('COMMAND_REJECTED');
  expect(stale.nextState).toBe(shared);
  expect(shared.pendingOffers).toHaveLength(1);
  shared.units.siege!.pos = {x:11,y:10};
  const settled = applyCommand(shared,accept).nextState;
  expect(settled.cities[town.id]!.ownerCivId).toBe(from);
  expect(settled.units.guard!.pos).toEqual(settled.cities.city_egypt_1!.pos);
  expect(settled.civs.map(c => c.gold)).toEqual(shared.civs.map(c => c.gold));
  expect(settled.cities[town.id]!.population).toBe(town.population);
  expect(settled.map.tiles[getTileIndex(town.pos.x,town.pos.y,state.map.width)]!.ownerCivId).toBe(from);
  expect(shared.cities[town.id]!.ownerCivId).toBe(to);
  shared.cities[town.id]!.ownerCivId = from;
  shared.cities[town.id]!.productionProgress = 9;
  expect(applyCommand(shared,accept).nextState.cities[town.id]!.productionProgress).toBe(9);
});

it('requires the other court to agree when peace only confirms who holds a city', () => {
  const {state,from,to,town} = frontier();
  const war = declare(state,from,to,{kind:'city',cityId:town.id});
  war.cities[town.id]!.ownerCivId = from;
  war.units.guard!.typeId = 'tank';
  const terms = {type:'OFFER_PEACE' as const,civId:from,targetCivId:to,settleAim:true};
  expect(applyCommand(war,terms).events[0]?.type).toBe('COMMAND_REJECTED');
  expect(relation(war,from,to).status).toBe('war');
});

it('offers the declared resource settlement to a player when its own field regiment holds the source', () => {
  const {state,from,to,iron} = frontier();
  state.civs[0]!.isHuman = false;
  state.civs[1]!.isHuman = true;
  const war = declare(state,from,to,{kind:'resource',resource:'iron'});
  war.units.siege!.pos = {x:iron.x,y:iron.y};
  rebuildBorders(war);
  const result = runAiTurn(war);
  expect(result.events).toContainEqual(expect.objectContaining({type:'DIPLOMACY_OFFER_RECEIVED',offer:
    expect.objectContaining({kind:'peace',settleAim:true,aim:{kind:'resource',resource:'iron'}})}));
});
