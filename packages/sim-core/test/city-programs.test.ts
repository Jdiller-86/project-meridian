import { expect, it } from 'vitest';
import { BALANCE, BUILDINGS_BY_ID } from '@meridian/content';
import { applyCommand, productionOrder, restoreGameState } from '../src/index.js';
import { established, stagesEarned } from './established.js';

it.each(['symposium', 'trade_fair', 'arts_festival'])('%s needs its venue and pays once when production finishes', id => {
  const state = established(2026), civ = state.civs[0]!;
  const city = Object.values(state.cities).find(c => c.ownerCivId === civ.id)!;
  const def = BUILDINGS_BY_ID[id]!, program = def.program!;
  civ.gold = 500; civ.activeTechId = null;
  stagesEarned(civ);
  if (def.unlockTech && !civ.unlockedTechs.includes(def.unlockTech)) civ.unlockedTechs.push(def.unlockTech);
  city.productionQueue = []; city.buildings = [];
  const queue = {type:'QUEUE_PRODUCTION', cityId:city.id, kind:'project', id} as const;
  expect(applyCommand(state,queue).events[0]?.type).toBe('COMMAND_REJECTED');
  city.buildings.push(program.venue);
  city.productionProgress = def.cost - 1;
  const queued = applyCommand(state,queue);
  expect(queued.events[0]?.type).toBe('QUEUE_CHANGED');
  const saved = restoreGameState(JSON.parse(JSON.stringify(queued.nextState)));
  expect(applyCommand(saved,{type:'RUSH_BUY',cityId:city.id}).events[0]?.type).toBe('COMMAND_REJECTED');
  const end = {type:'END_TURN',civId:civ.id} as const;
  const without = applyCommand(state,end).nextState;
  const {nextState,events} = applyCommand(saved,end);
  expect(events).toContainEqual(expect.objectContaining({type:'PRODUCTION_COMPLETED',id,kind:'project'}));
  expect(nextState.cities[city.id]!.productionQueue).toHaveLength(0);
  expect(nextState.cities[city.id]!.caravans ?? 0).toBe(0);
  expect(nextState.civs[0]!.gold - without.civs[0]!.gold).toBe(program.yield === 'gold' ? 72 : 0);
  expect(nextState.civs[0]!.techProgress - without.civs[0]!.techProgress).toBe(program.yield === 'science' ? 36 : 0);
  expect(nextState.cities[city.id]!.cultureTotal - without.cities[city.id]!.cultureTotal).toBe(program.yield === 'culture' ? 45 : 0);
  expect(nextState.civs[0]!.greatPersonCulture! - without.civs[0]!.greatPersonCulture!).toBe(program.yield === 'culture' ? 45 : 0);
  nextState.activeCivIndex = 0;
  // Programs rest between performances so they cannot be chained every turn.
  expect(applyCommand(nextState,queue).events[0]?.type).toBe('COMMAND_REJECTED');
  nextState.turn = nextState.cities[city.id]!.programReadyTurn![id]!;
  expect(applyCommand(nextState,queue).events[0]?.type).toBe('QUEUE_CHANGED');
});

it('lets a safe city host a festival to finish the cultural path and earn a Great Person', () => {
  const state = established(123), civ = state.civs[0]!;
  const city = Object.values(state.cities).find(c => c.ownerCivId === civ.id)!;
  city.buildings = ['temple']; city.wonders = ['united_nations']; city.productionQueue = [];
  civ.greatPersonCulture = 200; civ.culturalMilestones = BALANCE.culture.milestoneTarget - 1; city.productionProgress = 25;
  const order = productionOrder(state,city)!;
  expect(order).toMatchObject({type:'SET_PRODUCTION',id:'arts_festival'});
  const ready = applyCommand(state,order).nextState;
  const after = applyCommand(ready,{type:'END_TURN',civId:civ.id}).nextState;
  expect(after.civs[0]!.culturalMilestones).toBeGreaterThanOrEqual(BALANCE.culture.milestoneTarget);
  expect(after.civs[0]!.unAssemblyTurn).toBe(ready.turn + BALANCE.culture.assemblyTurns);
  after.turn = after.civs[0]!.unAssemblyTurn!;
  after.activeCivIndex = 0;
  expect(applyCommand(after,{type:'END_TURN',civId:civ.id}).nextState.winner).toEqual({civId:civ.id,victoryType:'cultural'});
});

it('lets every city with a Market hold its own trade fair under an economic plan', () => {
  const state = established(123), civ = state.civs[0]!;
  const city = Object.values(state.cities).find(c => c.ownerCivId === civ.id)!;
  civ.aiVictoryPath = 'economic';
  civ.isHuman = false;
  civ.unlockedTechs.push('currency');
  city.buildings = ['market']; city.productionQueue = [];
  // Another of its cities already hosts a fair: each Market keeps its own program.
  const other = structuredClone(city);
  other.id = 'city_second'; other.isCapital = false; other.pos = {x: city.pos.x + 4, y: city.pos.y};
  other.productionQueue = [{kind: 'project', id: 'trade_fair'}];
  state.cities[other.id] = other;
  expect(productionOrder(state, city, 'economic')).toMatchObject({type: 'SET_PRODUCTION', id: 'trade_fair'});
});
