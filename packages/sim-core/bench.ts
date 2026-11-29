import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';
import { UNITS_BY_ID } from '@meridian/content';
import {
  applyCommand,
  atWar,
  chebyshevDistance,
  createInitialGameState,
  getAvailableBuilds,
  getAvailableTechs,
  getReachableTiles,
  isEliminated,
  productionGoldPrice,
  reachablePath,
  relation,
  runAiTurn,
  settleSite,
  type Difficulty,
  type GameState,
  type PlayerCommand,
  type SimEvent,
  type WorldType,
} from './src/index.js';

const { values } = parseArgs({
  args: process.argv.slice(2),
  options: {
    games: { type: 'string', default: '50' },
    turns: { type: 'string', default: '150' },
    difficulty: { type: 'string', default: 'Prince' },
    civs: { type: 'string', default: '6' },
    size: { type: 'string', default: '' },
    world: { type: 'string', default: 'Continents' },
    player: { type: 'string', default: 'rome' },
    proxy: { type: 'string', default: 'none' },
  },
});
const games = Number(values.games),
  turns = Number(values.turns),
  civCount = Number(values.civs);
const width = values.size ? Number(values.size) : 44;
const height = values.size ? Number(values.size) : 28;
const difficulty = values.difficulty as Difficulty;
const worldType = values.world as WorldType;
const playerCiv = values.player;
const proxy = values.proxy as 'none' | 'rusher' | 'economist' | 'scholar';
assert(
  Number.isSafeInteger(games) && games > 0 && Number.isSafeInteger(turns) && turns > 0,
  'Expected positive integer games and turns',
);

// Exploit-seeking human proxy for civs[0]: plays opportunistically like a real player
// rather than symmetrically like the AI.
function runHumanProxyTurn(initial: GameState, style: 'rusher' | 'economist' | 'scholar') {
  let state = initial;
  const events: SimEvent[] = [];
  const civId = state.civs[state.activeCivIndex]!.id;
  const issue = (cmd: PlayerCommand) => {
    const res = applyCommand(state, cmd);
    if (!res.events.some((e) => e.type === 'COMMAND_REJECTED')) {
      state = res.nextState;
      events.push(...res.events);
    }
  };
  const civ = () => state.civs[state.activeCivIndex]!;

  // 1. Tech beeline by archetype
  if (!civ().activeTechId) {
    const prefs =
      style === 'rusher'
        ? ['bronze_working', 'iron_working', 'horseback_riding', 'chivalry', 'gunpowder', 'combustion']
        : style === 'economist'
          ? ['pottery', 'currency', 'banking', 'economics']
          : ['writing', 'alphabet', 'university', 'democracy', 'rocketry', 'space_flight'];
    const avail = getAvailableTechs(state, civId);
    const pick = prefs.map((id) => avail.find((t) => t.id === id)).find(Boolean) ?? avail.sort((a, b) => a.cost - b.cost)[0];
    if (pick) issue({ type: 'SELECT_TECH', civId, techId: pick.id });
  }

  // 2. Rusher declares war on nearest met rival once it has >= 4 combat units
  if (style === 'rusher') {
    const combat = Object.values(state.units).filter((u) => u.ownerCivId === civId && UNITS_BY_ID[u.typeId]!.attack > 0);
    if (combat.length >= 4) {
      const target = state.civs.find(
        (r) =>
          r.id !== civId &&
          r.templateId !== 'barbarians' &&
          !isEliminated(state, r) &&
          relation(state, civId, r.id).met &&
          relation(state, civId, r.id).status === 'peace',
      );
      if (target) issue({ type: 'DECLARE_WAR', civId, targetCivId: target.id });
    }
  }

  // 3. City production + aggressive unit buying for rusher
  for (const city of Object.values(state.cities)) {
    if (city.ownerCivId !== civId) continue;
    const builds = getAvailableBuilds(state, city);
    if (style === 'rusher') {
      const bestAttacker = builds.units
        .filter((u) => u.attack > 0 && u.domain === 'land' && !u.canFoundCity)
        .sort((a, b) => b.attack - a.attack || b.defense - a.defense)[0];
      if (bestAttacker) {
        if (!city.productionQueue.length) {
          issue({ type: 'SET_PRODUCTION', cityId: city.id, kind: 'unit', id: bestAttacker.id });
        }
        const price = productionGoldPrice(civ(), { kind: 'unit', id: bestAttacker.id }, 0);
        if (civ().gold >= price) {
          issue({ type: 'BUY_UNIT', cityId: city.id, unitTypeId: bestAttacker.id });
        }
      }
    } else {
      // Delegate non-rusher city/unit micro to standard AI logic after tech/diplomacy overrides.
      return runAiTurn(state);
    }
  }

  // 4. Form Armies whenever 3 matching combat units share a tile
  const byTile = new Map<string, string[]>();
  for (const u of Object.values(state.units)) {
    if (u.ownerCivId !== civId || u.isArmy || u.transportId || UNITS_BY_ID[u.typeId]!.attack <= 0) continue;
    const k = `${u.pos.x},${u.pos.y}:${u.typeId}`;
    const list = byTile.get(k) ?? [];
    list.push(u.id);
    byTile.set(k, list);
  }
  for (const [k, ids] of byTile) {
    if (ids.length >= 3) {
      const [coords, unitTypeId] = k.split(':') as [string, string];
      const [x, y] = coords.split(',').map(Number) as [number, number];
      issue({ type: 'FORM_ARMY', tile: { x, y }, unitTypeId });
    }
  }

  // 5. Move & attack with all units (found capital on T1, march straight at enemy cities)
  for (const u of Object.values(state.units)) {
    const cur = state.units[u.id];
    if (!cur || cur.ownerCivId !== civId || cur.movesLeft <= 0 || cur.transportId) continue;
    if (UNITS_BY_ID[cur.typeId]?.canFoundCity) {
      const site = settleSite(state, cur.pos, civId);
      if (site && site.x === cur.pos.x && site.y === cur.pos.y) {
        issue({ type: 'FOUND_CITY', settlerId: cur.id });
        continue;
      }
    }
    const reach = getReachableTiles(state, cur.id);
    const atk = [...reach.values()].find((t) => t.isAttackTarget);
    if (atk) {
      const approach = reachablePath(reach, atk.coord).slice(0, -1);
      if (!atk.shot && approach.length) issue({ type: 'MOVE_UNIT', unitId: cur.id, path: approach });
      if (state.units[cur.id]?.movesLeft) issue({ type: 'ATTACK_TILE', attackerId: cur.id, target: atk.coord });
      continue;
    }
    const enemyCities = Object.values(state.cities).filter(
      (c) => c.ownerCivId !== civId && atWar(state, civId, c.ownerCivId),
    );
    const goal = enemyCities.sort(
      (a, b) =>
        chebyshevDistance(cur.pos, a.pos, state.map.width) -
        chebyshevDistance(cur.pos, b.pos, state.map.width),
    )[0];
    const moves = [...reach.values()].filter((t) => !t.isAttackTarget);
    if (moves.length) {
      const best = goal
        ? moves.sort(
            (a, b) =>
              chebyshevDistance(a.coord, goal.pos, state.map.width) -
              chebyshevDistance(b.coord, goal.pos, state.map.width),
          )[0]!
        : moves[moves.length - 1]!;
      const path = reachablePath(reach, best.coord);
      if (path.length) issue({ type: 'MOVE_UNIT', unitId: cur.id, path });
    }
  }

  issue({ type: 'END_TURN', civId });
  return { nextState: state, events };
}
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
    if (t.connectedResource) assert(t.resource && t.ownerCivId);
  }
}
for (let game = 0; game < games; game++) {
  let state = createInitialGameState(
    2026 + game,
    width,
    height,
    civCount,
    playerCiv,
    difficulty,
    proxy !== 'none' || values.size ? { worldType, startingForces: 'Escorted' } : undefined,
  );
  for (const c of state.civs) c.isHuman = proxy !== 'none' && c.templateId === playerCiv;
  const startTurn = state.turn;
  while (!state.winner && state.turn < startTurn + turns) {
    const active = state.civs[state.activeCivIndex]!,
      start = performance.now();
    const result =
      proxy !== 'none' && active.isHuman ? runHumanProxyTurn(state, proxy) : runAiTurn(state);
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
      civilizations: civCount,
      difficulty,
      proxy,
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
