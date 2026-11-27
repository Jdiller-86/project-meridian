import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';
import { createInitialGameState, runAiTurn, isEliminated, relation, type GameState } from './src/index.js';

const { values } = parseArgs({
  args: process.argv.slice(2),
  options: {
    games: { type: 'string', default: '50' },
    turns: { type: 'string', default: '150' },
  },
});
const games = Number(values.games),
  turns = Number(values.turns);
assert(
  Number.isSafeInteger(games) && games > 0 && Number.isSafeInteger(turns) && turns > 0,
  'Expected positive integer games and turns',
);
let elapsed = 0,
  samples = 0,
  founded = 0,
  armies = 0,
  wars = 0,
  flips = 0;
const eraMatches = [0, 0, 0, 0];
const victories: { seed: number; turn: number; path: string }[] = [];
const victoryTypes: Record<string, number> = {};
const outcomes: Record<string, number> = {};
function verify(state: GameState) {
  const ids = new Set(state.civs.map((c) => c.id));
  for (const c of state.civs) assert(Number.isFinite(c.gold) && c.gold >= 0);
  for (const city of Object.values(state.cities)) {
    assert(
      ids.has(city.ownerCivId) && city.loyalty >= 0 && city.loyalty <= 100 && city.population >= 1,
    );
  }
  const occupants = new Map<number, string>();
  for (const u of Object.values(state.units)) {
    assert(ids.has(u.ownerCivId) && u.hp > 0 && u.hp <= u.maxHp && u.movesLeft >= 0);
    assert(u.pos.x >= 0 && u.pos.x < state.map.width && u.pos.y >= 0 && u.pos.y < state.map.height);
    const i = u.pos.y * state.map.width + u.pos.x;
    assert(!occupants.has(i) || occupants.get(i) === u.ownerCivId, 'Mixed unit stack');
    occupants.set(i, u.ownerCivId);
  }
  for (const city of Object.values(state.cities)) {
    const occupant = occupants.get(city.pos.y * state.map.width + city.pos.x);
    assert(!occupant || occupant === city.ownerCivId, 'Hostile garrison in a city');
  }
  for (const t of state.map.tiles) {
    assert((t.ownerCityId ? state.cities[t.ownerCityId]?.ownerCivId : null) === t.ownerCivId);
    if (t.connectedResource) assert(t.resource && t.ownerCivId && t.hasRoad);
  }
}
for (let game = 0; game < games; game++) {
  let state = createInitialGameState(2026 + game, 44, 28, 6);
  for (const c of state.civs) c.isHuman = false;
  const startTurn = state.turn;
  while (!state.winner && state.turn < startTurn + turns) {
    const active = state.civs[state.activeCivIndex]!,
      start = performance.now();
    const result = runAiTurn(state);
    if (active.templateId !== 'barbarians') {
      elapsed += performance.now() - start;
      samples++;
    }
    for (const e of result.events) {
      assert(
        e.type !== 'COMMAND_REJECTED',
        JSON.stringify({ seed: state.seed, turn: state.turn, e }),
      );
      if (e.type === 'CITY_FOUNDED') founded++;
      if (e.type === 'ARMY_FORMED') armies++;
      if (e.type === 'CITY_FLIPPED') flips++;
      if (
        e.type === 'DIPLOMACY_CHANGED' &&
        relation(result.nextState, e.civId, e.targetCivId).status === 'war'
      )
        wars++;
    }
    let next = (state.activeCivIndex + 1) % state.civs.length;
    while (isEliminated(result.nextState, result.nextState.civs[next]!)) next = (next + 1) % state.civs.length;
    assert.equal(result.nextState.activeCivIndex, next);
    assert.equal(result.nextState.turn, state.turn + Number(next <= state.activeCivIndex));
    state = result.nextState;
    verify(state);
  }
  if ((game + 1) % 5 === 0) console.log(`Completed ${game + 1}/${games} matches`);
  const maxEra = Math.max(...state.civs.map((c) => c.era));
  for (let era = 0; era < maxEra; era++) eraMatches[era]!++;
  if (state.winner) {
    victories.push({ seed: state.seed, turn: state.victoryTurn!, path: state.winner.victoryType });
    victoryTypes[state.winner.victoryType] = (victoryTypes[state.winner.victoryType] ?? 0) + 1;
  }
  const outcome = state.winner?.civId ?? 'unresolved';
  outcomes[outcome] = (outcomes[outcome] ?? 0) + 1;
}
const average = elapsed / samples;
console.log(
  JSON.stringify(
    {
      games,
      turns,
      civilizations: 6,
      aiTurns: samples,
      averageAiTurnMs: +average.toFixed(3),
      citiesFounded: founded,
      armiesFormed: armies,
      wars,
      culturalFlips: flips,
      outcomes,
      eraMatches,
      victoryTypes,
      victories,
      invariantViolations: 0,
    },
    null,
    2,
  ),
);
assert(average < 50, 'Average AI turn exceeded 50 ms');
