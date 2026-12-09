import { expect, it } from 'vitest';
import { applyCommand, capitalsRequired, createInitialGameState, runAiTurn } from '../src/index.js';
import { applyStartPolicy } from '../bench/startPolicy.js';

// These earlier benchmark empires used to receive automatic track around turn 105.
it.each([2431,2438])('builds a commissioned railway in an AI campaign on seed %i', seed => {
  let state = createInitialGameState(seed,44,28,3,'rome','Prince',{worldType:'Frontier',startingForces:'Established'});
  state.civs[0]!.activeTechId = 'pottery';
  state.cities.city_rome_1!.productionQueue.push({kind:'unit',id:'warrior'});
  for (const civ of state.civs) civ.isHuman = false;
  let commissioned = false;
  while (state.turn <= 160) {
    // This fixture tests the railway project, not the victory race. Keep the
    // campaign alive if a victory is reached before the commissioned line.
    if (state.winner) {
      state = {...state, winner: null};
      delete state.victoryTurn;
    }
    const result = runAiTurn(state);
    expect(result.events.some(e => e.type === 'COMMAND_REJECTED')).toBe(false);
    for (const event of result.events) {
      if (event.type !== 'RAILWAY_WORK') continue;
      if (event.status === 'commissioned') commissioned = true;
      if (event.status === 'complete') {
        expect(commissioned).toBe(true);
        expect(result.nextState.map.tiles.some(t => t.hasRailroad)).toBe(true);
        return;
      }
    }
    if (!commissioned) expect(result.nextState.map.tiles.some(t => t.hasRailroad)).toBe(false);
    state = result.nextState;
  }
  throw new Error('No AI completed a commissioned line.');
}, 60000);

// Reference-map campaigns using the default Settler and Warrior opening.
it.each([
  { seed: 5018, civs: 6, playerCiv: 'rome', path: 'cultural' },
  { seed: 5090, civs: 6, playerCiv: 'rome', path: 'tech' },
  { seed: 5048, civs: 6, playerCiv: 'rome', path: 'domination' },
  { seed: 5012, civs: 6, playerCiv: 'rome', path: 'economic' },
] as const)(
  'plays a fresh campaign through $path victory within 120–200 turns',
  ({ seed, civs, playerCiv, path }) => {
    // This must match the benchmark setup exactly; changing the player seat
    // changes the map, turn order, and therefore the deterministic winner.
    let state = createInitialGameState(seed, 44, 28, civs, playerCiv, 'Prince');
    applyStartPolicy(state, playerCiv, 'ai');
    const player = state.civs[0]!.id;
    const discoveries = new Map<string,number>();
    const eraTurns = new Map<number,number>([[1,state.turn]]);
    while (!state.winner && state.turn <= 200) {
      const result = runAiTurn(state);
      expect(result.events.some((e) => e.type === 'COMMAND_REJECTED')).toBe(false);
      for (const event of result.events) {
        if (event.type === 'TECH_UNLOCKED' && event.civId === player) discoveries.set(event.techId, state.turn);
        if (event.type === 'ERA_ADVANCED' && event.civId === player) eraTurns.set(event.era, state.turn);
      }
      state = result.nextState;
    }
    expect(state.winner?.victoryType).toBe(path);
    if (state.winner?.victoryType === 'domination') {
      const capitals = state.civs.filter(civ => civ.templateId !== 'barbarians')
        .map(civ => state.cities['city_' + civ.templateId + '_1']).filter(Boolean);
      expect(capitals.filter(city => city!.ownerCivId === state.winner?.civId).length).toBeGreaterThanOrEqual(capitalsRequired(capitals.length));
    }
    expect(state.victoryTurn).toBeGreaterThanOrEqual(120);
    expect(state.victoryTurn).toBeLessThanOrEqual(200);
  },
  60000,
);

// The 50-game default benchmark used to abort here on a rejected OFFER_ALLIANCE:
// the AI checked its own opinion, while the command validates the target's.
function playBenchmarkCampaign(humanTemplate?: string) {
  let state = createInitialGameState(2055, 44, 28, 6, 'rome', 'Prince');
  const human = humanTemplate ? state.civs.find((civ) => civ.templateId === humanTemplate) : undefined;
  for (const civ of state.civs) civ.isHuman = civ.id === human?.id;
  while (!state.winner && state.turn <= 150) {
    const active = state.civs[state.activeCivIndex]!;
    const result = human && active.isHuman
      ? applyCommand(state, { type: 'END_TURN', civId: active.id })
      : runAiTurn(state);
    if (!human || !active.isHuman) {
      const rejected = result.events.filter((e) => e.type === 'COMMAND_REJECTED');
      expect(rejected, `${human ? 'mixed seat' : 'seed 2055'} turn ${state.turn}`).toEqual([]);
    }
    state = result.nextState;
  }
}

it('keeps the 50-game benchmark seed 2055 free of rejected AI orders', () => {
  playBenchmarkCampaign();
}, 60000);

// Scope: the zero-rejection contract must also hold when one seat is a real
// person passing turns. AI-initiated treaties toward a human remain gated by
// !isPlayerSeat until proposals have a pending-consent UI; this checks the AI's
// orders toward the other courts around that seat.
it('keeps AI orders valid beside a passive human seat', () => {
  playBenchmarkCampaign('rome');
}, 60000);

it('never rush-buys a building whose production is already paid in full', () => {
  const state = createInitialGameState(2038, 44, 28, 6, 'rome', 'Prince', {worldType: 'Continents', startingForces: 'Established'});
  for (const civ of state.civs) civ.isHuman = false;
  const civ = state.civs[0]!;
  const city = Object.values(state.cities).find((c) => c.ownerCivId === civ.id)!;
  civ.unlockedTechs.push('bronze_working', 'currency');
  civ.gold = 3000;
  city.productionQueue = [{kind: 'building', id: 'market'}];
  city.productionProgress = 400;
  const result = runAiTurn(state);
  expect(result.events.filter((e) => e.type === 'COMMAND_REJECTED')).toEqual([]);
});

it('spends spare gold to finish a Settler already under way', () => {
  const state = createInitialGameState(2038, 44, 28, 6, 'rome', 'Prince', {worldType: 'Continents', startingForces: 'Established'});
  for (const civ of state.civs) civ.isHuman = false;
  const civ = state.civs[0]!;
  const city = Object.values(state.cities).find((c) => c.ownerCivId === civ.id)!;
  civ.gold = 500;
  city.population = 3;
  city.productionQueue = [{kind: 'unit', id: 'settler'}];
  city.productionProgress = 10;
  const result = runAiTurn(state);
  expect(result.events.filter((e) => e.type === 'COMMAND_REJECTED')).toEqual([]);
  expect(result.events).toContainEqual(expect.objectContaining({type: 'PRODUCTION_RUSHED', cityId: city.id}));
});
