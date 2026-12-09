import { expect, it } from 'vitest';
import { BALANCE } from '@meridian/content';
import {
  applyCommand,
  chooseVictoryPath,
  legacyVictoryPath,
  losingRace,
  rivalFinish,
  projectedFinish,
  getProductionItemCost,
  pairKey,
  selectOperationTarget,
  restoreGameState,
  runAiTurn,
  victoryPathScores,
  victoryTechGoal,
  type GameState,
} from '../src/index.js';
import { established } from './established.js';

function game(): GameState {
  const state = established(2026, 44, 28, 6);
  for (const civ of state.civs) civ.isHuman = false;
  return state;
}

function civ(state: GameState, templateId: string) {
  const found = state.civs.find((c) => c.templateId === templateId)!;
  found.aiVictoryPath = undefined;
  return found;
}

function ownedCity(state: GameState, civId: string) {
  return Object.values(state.cities).find((city) => city.ownerCivId === civId)!;
}

it('selects the path the civ is closest to, not just its personality', () => {
  const state = game();
  const greece = civ(state, 'greece');
  greece.unlockedTechs.push('space_flight');
  greece.spaceshipModules = ['fuel', 'propulsion', 'habitat', 'life_support'];
  expect(chooseVictoryPath(state, greece)).toBe('tech');

  const egypt = civ(state, 'egypt');
  egypt.culturalMilestones = 15;
  const thebes = ownedCity(state, egypt.id);
  thebes.wonders = [...(thebes.wonders ?? []), 'united_nations'];
  expect(chooseVictoryPath(state, egypt)).toBe('cultural');

  const england = civ(state, 'england');
  england.economicStanding = BALANCE.standing.target;
  england.gold = 8_000;
  england.unlockedTechs.push('economics');
  ownedCity(state, england.id).wonders = ['world_bank'];
  expect(chooseVictoryPath(state, england)).toBe('economic');
});

it('switches between two real finishes when research or workshop time changes the race', () => {
  const state = game(), greek = civ(state,'greece'), home = ownedCity(state,greek.id);
  greek.unlockedTechs.push('banking','economics','rocketry','computers');
  greek.economicStanding = BALANCE.standing.target;
  greek.gold = 10_000;
  greek.spaceshipModules = ['fuel','propulsion','habitat'];
  greek.aiVictoryPath = 'tech';
  home.wonders = ['apollo_program', 'world_bank'];
  home.productionQueue = [];
  home.productionProgress = getProductionItemCost('wonder','life_support',greek) - 1;
  expect(chooseVictoryPath(state,greek)).toBe('economic');
  greek.unlockedTechs.push('space_flight');
  greek.gold = 0;
  expect(chooseVictoryPath(state,greek)).toBe('tech');
  home.productionQueue = [{kind:'wonder',id:'life_support'}];
  home.productionProgress = 0;
  greek.gold = 10_000;
  expect(chooseVictoryPath(state,greek)).toBe('economic');
});

it('targets domination from original capitals and ignores ordinary towns', () => {
  const state = game();
  const rome = civ(state, 'rome');
  for (const rival of state.civs) {
    if (rival.templateId === 'barbarians') continue;
    const capital = state.cities['city_' + rival.templateId + '_1'];
    if (capital) capital.ownerCivId = rome.id;
  }
  const ordinary = Object.values(state.cities).find((city) => city.id !== 'city_rome_1' && !city.isCapital);
  if (ordinary) ordinary.ownerCivId = 'civ_barbarians';
  expect(victoryPathScores(state, rome).domination).toBeGreaterThan(0.9);
  expect(chooseVictoryPath(state, rome)).toBe('domination');
});

it('recovers a reachable United Nations and redirects a blocked cultural campaign into ship production', () => {
  const state = game();
  state.turn = 150;
  const egypt = civ(state, 'egypt'), rome = civ(state, 'rome');
  state.activeCivIndex = state.civs.indexOf(egypt);
  const home = ownedCity(state, egypt.id), host = ownedCity(state, rome.id);
  host.pos = {x:(home.pos.x + 5) % state.map.width, y:home.pos.y};
  host.wonders = ['united_nations'];
  state.diplomacy[pairKey(egypt.id, rome.id)] = {met:true, status:'war', contested:0, deals:[]};
  for (let dx = 0; dx <= 5; dx++)
    state.map.tiles[home.pos.y * state.map.width + (home.pos.x + dx) % state.map.width]!.terrain = 'plains';
  egypt.exploredBitset.fill(-1);
  egypt.visibleBitset.fill(-1);
  egypt.aiVictoryPath = 'cultural';
  egypt.culturalMilestones = 15;
  const unit = state.units.unit_egypt_warrior_1!;
  const troops = [1, 2, 3, 4].map(i => ({...unit, id:'escort_' + i, typeId:'swordsman',
    ownerCivId:egypt.id, pos:{...home.pos}}));
  for (const u of troops) state.units[u.id] = u;
  expect(chooseVictoryPath(state, egypt)).toBe('cultural');
  const operation = selectOperationTarget(state, egypt, 'cultural', troops);
  expect(operation?.targetCityId).toBe(host.id);

  const staged = structuredClone(state);
  staged.diplomacy[pairKey(egypt.id, rome.id)] = {met:true, status:'peace', contested:0, deals:[], denouncedUntil:staged.turn + 1};
  staged.civs[staged.activeCivIndex]!.aiOperation = {...operation!, phase:'attacking'};
  staged.units.escort_1!.pos = {x:(host.pos.x - 2 + staged.map.width) % staged.map.width, y:host.pos.y};
  expect(runAiTurn(staged).events).toContainEqual(expect.objectContaining({
    type:'DIPLOMACY_CHANGED', action:'DECLARE_WAR', targetCivId:rome.id, motive:'united-nations',
  }));

  state.diplomacy[pairKey(egypt.id, rome.id)]!.status = 'alliance';
  egypt.unlockedTechs.push('rocketry', 'computers', 'space_flight');
  home.wonders = ['apollo_program'];
  egypt.spaceshipModules = ['fuel', 'propulsion', 'habitat'];
  home.population = 8; // a working capital, so one module is a short build
  expect(chooseVictoryPath(state, egypt)).toBe('tech');
  const result = runAiTurn(state);
  expect(result.events).toContainEqual({type:'AI_VICTORY_PATH_SET', civId:egypt.id, path:'tech'});
  expect(result.nextState.cities[home.id]!.productionQueue.some(item => item.id === 'life_support') ||
    result.nextState.civs[state.activeCivIndex]!.spaceshipModules.includes('life_support')).toBe(true);
});

it('keeps a committed path while it is close to the fastest, then switches when it falls behind', () => {
  const state = game();
  const rome = civ(state, 'rome');
  const turns = projectedFinish(state, rome);
  const finite = (Object.entries(turns) as [keyof typeof turns, number][]).filter(([, t]) => Number.isFinite(t));
  const [fastest] = finite.sort((a, b) => a[1] - b[1])[0]!;
  rome.aiVictoryPath = fastest;
  expect(chooseVictoryPath(state, rome)).toBe(fastest);

  // A path with no finish in sight is abandoned for one that can be completed.
  rome.aiVictoryPath = 'cultural';
  rome.culturalMilestones = 0;
  if (!Number.isFinite(projectedFinish(state, rome).cultural) || fastest !== 'cultural')
    expect(chooseVictoryPath(state, rome)).not.toBe('cultural');
});

it("projects each path from the civilization’s own rates, so a richer treasury reaches the bank sooner", () => {
  const state = game();
  const england = civ(state, 'england');
  england.unlockedTechs.push('currency', 'banking', 'economics');
  const poor = projectedFinish(state, england).economic;
  england.economicStanding = BALANCE.standing.target;
  england.gold = 6000;
  const rich = projectedFinish(state, england).economic;
  expect(rich).toBeLessThan(poor);
});

it('plays the legacy path choice only for an A/B legacy seat', () => {
  const state = game();
  const egypt = civ(state, 'egypt');
  egypt.aiPolicy = 'legacy';
  expect(chooseVictoryPath(state, egypt)).toBe(legacyVictoryPath(state, egypt));
});

it('persists a path command and emits the typed event', () => {
  const state = game();
  const active = state.civs[state.activeCivIndex]!;
  active.aiVictoryPath = undefined;
  const result = applyCommand(state, { type: 'SET_AI_VICTORY_PATH', civId: active.id, path: 'tech' });
  expect(result.events).toEqual([{ type: 'AI_VICTORY_PATH_SET', civId: active.id, path: 'tech' }]);
  expect(result.nextState.civs[state.activeCivIndex]!.aiVictoryPath).toBe('tech');
  expect(state.civs[state.activeCivIndex]!.aiVictoryPath).toBeUndefined();
  expect(restoreGameState(JSON.parse(JSON.stringify(result.nextState))).civs[state.activeCivIndex]!.aiVictoryPath).toBe('tech');
  expect(applyCommand(result.nextState, { type: 'SET_AI_VICTORY_PATH', civId: active.id, path: 'bogus' as never }).events[0]?.type)
    .toBe('COMMAND_REJECTED');
  const corrupted = JSON.parse(JSON.stringify(result.nextState));
  corrupted.civs[state.activeCivIndex].aiVictoryPath = 'bogus';
  expect(() => restoreGameState(corrupted)).toThrow();
});

it('assigns a path on an AI turn and uses path-specific research goals', () => {
  const state = game();
  const result = runAiTurn(state);
  expect(result.events).toContainEqual(expect.objectContaining({ type: 'AI_VICTORY_PATH_SET' }));
  const event = result.events.find((e) => e.type === 'AI_VICTORY_PATH_SET')!;
  const active = result.nextState.civs.find((c) => c.id === event.civId)!;
  expect(active.aiVictoryPath).toBe(event.path);
  const fresh = civ(state, 'greece');
  expect(victoryTechGoal('tech', fresh)).toBe('university');
  const scholar = { ...fresh, unlockedTechs: [...fresh.unlockedTechs, 'university'] };
  expect(victoryTechGoal('tech', scholar)).toBe('rocketry');
  scholar.unlockedTechs.push('rocketry');
  expect(victoryTechGoal('tech', scholar)).toBe('space_flight');
  expect(victoryTechGoal('cultural', fresh)).toBe('democracy');
  expect(victoryTechGoal('economic', fresh)).toBe('currency');
  expect(victoryTechGoal('domination', fresh)).toBe('bronze_working');
});

it('locks AI victory path to domination in conquestOnly and isolates queuedElsewhere to own cities', () => {
  const state = game();
  const greece = civ(state, 'greece');
  greece.unlockedTechs.push('rocketry', 'space_flight');
  greece.spaceshipModules = ['fuel', 'propulsion', 'habitat'];
  state.conquestOnly = true;
  expect(chooseVictoryPath(state, greece)).toBe('domination');

  // Rival queuing a spaceship module must not block an AI from prioritizing that same module.
  const s2 = game();
  for (const id of Object.keys(s2.units)) {
    if (s2.units[id]!.ownerCivId === 'civ_barbarians') delete s2.units[id];
  }
  const active = s2.civs[s2.activeCivIndex]!;
  active.aiVictoryPath = 'tech';
  active.unlockedTechs.push('rocketry', 'computers', 'space_flight');
  active.spaceshipModules = ['fuel', 'propulsion', 'life_support'];
  const ownCap = ownedCity(s2, active.id);
  ownCap.wonders = [...(ownCap.wonders ?? []), 'apollo_program'];
  ownCap.productionQueue = [{ kind: 'unit', id: 'warrior' }];
  const rival = s2.civs.find((c) => c.id !== active.id && c.templateId !== 'barbarians')!;
  const rivalCap = ownedCity(s2, rival.id);
  rivalCap.productionQueue = [{ kind: 'wonder', id: 'habitat' }];
  const res = runAiTurn(s2);
  expect(
    Object.values(res.nextState.cities).some(
      (c) => c.ownerCivId === active.id && c.productionQueue[0]?.id === 'habitat',
    ),
  ).toBe(true);
});

it.each(['life_support', 'propulsion'])('queues %s behind a nearly finished module in the faster workshop', part => {
  const state = game();
  const active = state.civs[state.activeCivIndex]!;
  active.aiVictoryPath = 'tech';
  active.unlockedTechs.push('rocketry', 'computers', 'space_flight');
  active.spaceshipModules = ['propulsion', 'habitat', 'life_support'].filter(id => id !== part);
  const capital = ownedCity(state, active.id);
  capital.wonders = ['apollo_program'];
  capital.buildings.push('factory', 'power_plant');
  capital.population = 8;
  capital.productionQueue = [{kind:'wonder', id:'fuel'}];
  capital.productionProgress = getProductionItemCost('wonder', 'fuel', active) - 1;
  const town = Object.values(state.cities).find(city => city.ownerCivId !== active.id)!;
  town.ownerCivId = active.id;
  town.isCapital = false;
  town.population = 1;
  town.productionQueue = [];
  for (const unit of Object.values(state.units)) if (unit.ownerCivId === 'civ_barbarians') delete state.units[unit.id];

  const result = runAiTurn(state);
  expect(result.events.some(event => event.type === 'COMMAND_REJECTED')).toBe(false);
  expect(result.nextState.cities[capital.id]!.productionQueue[0]?.id).toBe(part);
  expect(result.nextState.cities[town.id]!.productionQueue.some(order => order.id === part)).toBe(false);
});

it('sees a launched rival ship as a lost race and judges hidden progress only through court intel', () => {
  const state = game();
  const rome = civ(state, 'rome'), greece = civ(state, 'greece');
  expect(rivalFinish(state, rome, greece)).toBeUndefined();
  greece.arrivalTurn = state.turn + 3;
  expect(rivalFinish(state, rome, greece)).toBe(3);
  expect(losingRace(state, rome, greece)).toBe(true);
  // A legacy seat keeps the old planner everywhere, including this check's war weight.
  rome.aiPolicy = 'legacy';
  expect(legacyVictoryPath(state, rome)).toBe(chooseVictoryPath(state, rome));
});
