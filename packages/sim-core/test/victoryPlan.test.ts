import { expect, it } from 'vitest';
import {
  applyCommand,
  chooseVictoryPath,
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
  england.gold = 15_000;
  england.unlockedTechs.push('economics');
  expect(chooseVictoryPath(state, england)).toBe('economic');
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

it('keeps a committed path while it is close to the leader, then switches when it falls behind', () => {
  const state = game();
  const rome = civ(state, 'rome');
  const scores = victoryPathScores(state, rome);
  const leader = (Object.entries(scores) as [keyof typeof scores, number][])
    .sort((a, b) => b[1] - a[1])[0]![0];
  rome.aiVictoryPath = leader;
  expect(chooseVictoryPath(state, rome)).toBe(leader);

  rome.aiVictoryPath = 'cultural';
  if (leader !== 'cultural') {
    // Make the committed path clearly non-competitive.
    rome.culturalMilestones = 0;
    expect(chooseVictoryPath(state, rome)).toBe(leader);
  }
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
  expect(victoryTechGoal('tech', fresh)).toBe('space_flight');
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
