import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';
import { CIVS_BY_ID, UNITS_BY_ID, type VictoryPath } from '@meridian/content';
import {
  applyCommand,
  atWar,
  canFormAlliance,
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
import { evaluateOutcomeTargets } from './src/simulation/outcomeTargets.js';

const { values } = parseArgs({
  args: process.argv.slice(2),
  options: {
    games: { type: 'string', default: '50' },
    turns: { type: 'string', default: '200' },
    difficulty: { type: 'string', default: 'Prince' },
    civs: { type: 'string', default: '6' },
    size: { type: 'string', default: '' },
    world: { type: 'string', default: 'Continents' },
    player: { type: 'string', default: 'rome' },
    proxy: { type: 'string', default: 'none' },
    suite: { type: 'string', default: '' },
  },
});
type ProxyStyle = 'none' | 'rusher' | 'economist' | 'scholar' | 'balanced';
const games = Number(values.games),
  turns = Number(values.turns),
  civCount = Number(values.civs);
const width = values.size ? Number(values.size) : 44;
const height = values.size ? Number(values.size) : 28;
const difficulty = values.difficulty as Difficulty;
const worldType = values.world as WorldType;
const playerCiv = values.player;
const proxy = values.proxy as ProxyStyle;
const suite = values.suite;
assert(
  Number.isSafeInteger(games) && games > 0 && Number.isSafeInteger(turns) && turns > 0,
  'Expected positive integer games and turns',
);

// Exploit-seeking human proxy for civs[0]: plays opportunistically like a real player
// rather than symmetrically like the AI.
function runHumanProxyTurn(initial: GameState, style: Exclude<ProxyStyle, 'none'>) {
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
        ? ['bronze_working', 'iron_working', 'horseback_riding', 'mathematics', 'chivalry', 'gunpowder', 'metallurgy', 'combustion']
        : style === 'economist'
          ? ['pottery', 'currency', 'banking', 'economics', 'trade_guilds', 'industrialization']
          : style === 'scholar'
            ? ['writing', 'alphabet', 'philosophy', 'university', 'democracy', 'electricity', 'rocketry', 'space_flight']
            : ['pottery', 'writing', 'bronze_working', 'currency', 'iron_working', 'banking', 'university', 'economics', 'space_flight'];
    const avail = getAvailableTechs(state, civId);
    const pick = prefs.map((id) => avail.find((t) => t.id === id)).find(Boolean) ?? avail.sort((a, b) => a.cost - b.cost)[0];
    if (pick) issue({ type: 'SELECT_TECH', civId, techId: pick.id });
  }

  // 2. A human uses the diplomatic layer too. Delegations and alliances are
  // especially important because the AI never initiates a treaty with a human
  // seat until there is a consent UI.
  for (const rival of state.civs) {
    if (rival.id === civId || rival.templateId === 'barbarians' || isEliminated(state, rival)) continue;
    const pair = relation(state, civId, rival.id);
    if (!pair.met || pair.status !== 'peace') continue;
    if (!pair.delegations?.includes(civId) && civ().gold >= 10)
      issue({ type: 'SEND_DELEGATION', civId, targetCivId: rival.id });
    if (canFormAlliance(state, civId, rival.id))
      issue({ type: 'OFFER_ALLIANCE', civId, targetCivId: rival.id });
  }

  // 3. Rusher declares war on ONE met rival at a time once it has >= 5 combat units
  if (style === 'rusher') {
    const alreadyFighting = state.civs.some(
      (r) => r.id !== civId && r.templateId !== 'barbarians' && !isEliminated(state, r) && atWar(state, civId, r.id),
    );
    const combat = Object.values(state.units).filter((u) => u.ownerCivId === civId && UNITS_BY_ID[u.typeId]!.attack > 0);
    if (!alreadyFighting && combat.length >= 5) {
      const home = state.cities['city_' + civ().templateId + '_1']?.pos;
      const target = state.civs
        .filter((r) =>
          r.id !== civId &&
          r.templateId !== 'barbarians' &&
          !isEliminated(state, r) &&
          relation(state, civId, r.id).met &&
          relation(state, civId, r.id).status === 'peace',
        )
        .sort((a, b) => {
          const ca = state.cities['city_' + a.templateId + '_1']?.pos;
          const cb = state.cities['city_' + b.templateId + '_1']?.pos;
          const power = (r: typeof a) => Object.values(state.units).filter(
            (u) => u.ownerCivId === r.id && UNITS_BY_ID[u.typeId]!.attack > 0,
          ).length;
          return power(a) - power(b) ||
            (home && ca ? chebyshevDistance(home, ca) : 999) - (home && cb ? chebyshevDistance(home, cb) : 999);
        })[0];
      if (target) issue({ type: 'DECLARE_WAR', civId, targetCivId: target.id });
    }
  }

  // 3. City production + aggressive unit buying / victory focus by archetype
  const myCities = Object.values(state.cities).filter((c) => c.ownerCivId === civId);
  const myCombat = Object.values(state.units).filter((u) => u.ownerCivId === civId && UNITS_BY_ID[u.typeId]!.attack > 0);
  const myTransports = Object.values(state.units).filter((u) => u.ownerCivId === civId && (UNITS_BY_ID[u.typeId]?.cargoCapacity ?? 0) > 0);
  const mySettlers = Object.values(state.units).filter((u) => u.ownerCivId === civId && UNITS_BY_ID[u.typeId]?.canFoundCity);
  const fighting = state.civs.some(
    (r) => r.id !== civId && r.templateId !== 'barbarians' && !isEliminated(state, r) && atWar(state, civId, r.id),
  );
  for (const city of myCities) {
    const builds = getAvailableBuilds(state, city);
    if (style === 'rusher') {
      if (myCities.length + mySettlers.length < 3 && city.population >= 2 && builds.units.some((u) => u.id === 'settler')) {
        if (!city.productionQueue.length) {
          issue({ type: 'SET_PRODUCTION', cityId: city.id, kind: 'unit', id: 'settler' });
        }
        continue;
      }
      if (!city.productionQueue.length && myCombat.length >= 6 && myTransports.length < 2) {
        const ship = builds.units
          .filter((u) => (u.cargoCapacity ?? 0) > 0)
          .sort((a, b) => (b.cargoCapacity ?? 0) - (a.cargoCapacity ?? 0))[0];
        if (ship) {
          issue({ type: 'SET_PRODUCTION', cityId: city.id, kind: 'unit', id: ship.id });
          continue;
        }
      }
      const mySiege = Object.values(state.units).filter(
        (u) => u.ownerCivId === civId && (UNITS_BY_ID[u.typeId]?.cityAttackBonus ?? 0) > 0,
      ).length;
      if (fighting && mySiege < Math.min(2, myCities.length)) {
        const siege = builds.units
          .filter((u) => (u.cityAttackBonus ?? 0) > 0)
          .sort((a, b) => b.attack - a.attack)[0];
        if (siege) {
          if (!city.productionQueue.length) issue({ type: 'SET_PRODUCTION', cityId: city.id, kind: 'unit', id: siege.id });
          continue;
        }
      }
      if (!city.productionQueue.length) {
        const infra = (fighting ? ['city_walls', 'barracks', 'granary', 'library', 'workshop'] : ['granary', 'library', 'barracks', 'workshop', 'city_walls'])
          .map((id) => builds.buildings.find((b) => b.id === id)).find(Boolean);
        if (infra && myCombat.length >= myCities.length * 2) {
          issue({ type: 'SET_PRODUCTION', cityId: city.id, kind: 'building', id: infra.id });
          continue;
        }
      }
      const bestAttacker = builds.units
        .filter((u) => u.attack > 0 && u.domain === 'land' && !u.canFoundCity)
        .sort((a, b) => b.attack - a.attack || b.defense - a.defense)[0];
      if (bestAttacker) {
        if (!city.productionQueue.length) {
          issue({ type: 'SET_PRODUCTION', cityId: city.id, kind: 'unit', id: bestAttacker.id });
        }
        const price = productionGoldPrice(civ(), { kind: 'unit', id: bestAttacker.id }, 0);
        if (civ().gold >= price + 60 && myCombat.length < myCities.length * 4) {
          issue({ type: 'BUY_UNIT', cityId: city.id, unitTypeId: bestAttacker.id });
        }
      }
      continue;
    }
    if (city.productionQueue.length) continue;
    // Non-rusher archetypes: pick focused human-like build orders, then delegate unit micro to runAiTurn.
    const wantCities = style === 'scholar' ? 3 : 4;
    // A real human defends a science or bank plan; the old one-unit-per-city
    // scholar proxy was simply conquered before its modules or reserve matured.
    const minGarrisons = Math.ceil(myCities.length * (style === 'scholar' ? 2.5 : 1.5));
    if (myCities.length + mySettlers.length < wantCities && city.population >= 2 && builds.units.some((u) => u.id === 'settler')) {
      issue({ type: 'SET_PRODUCTION', cityId: city.id, kind: 'unit', id: 'settler' });
      continue;
    }
    if (myCombat.length < minGarrisons) {
      const def = builds.units
        .filter((u) => u.defense > 0 && u.domain === 'land' && !u.canFoundCity)
        .sort((a, b) => b.defense - a.defense || b.attack - a.attack)[0];
      if (def) {
        issue({ type: 'SET_PRODUCTION', cityId: city.id, kind: 'unit', id: def.id });
        continue;
      }
    }
    const worldBank = builds.buildings.find((w) => w.id === 'world_bank');
    if (worldBank && style !== 'scholar') {
      issue({ type: 'SET_PRODUCTION', cityId: city.id, kind: 'wonder', id: worldBank.id });
      continue;
    }
    const spacePart = builds.buildings.find((p) => p.kind === 'module') ??
      builds.buildings.find((p) => p.id === 'apollo_program');
    if (spacePart && style !== 'economist') {
      issue({
        type: 'SET_PRODUCTION', cityId: city.id,
        kind: spacePart.kind === 'module' ? 'wonder' : spacePart.kind, id: spacePart.id,
      });
      continue;
    }
    const unitedNations = builds.buildings.find((p) => p.id === 'united_nations');
    if (unitedNations && style !== 'economist') {
      issue({ type: 'SET_PRODUCTION', cityId: city.id, kind: 'wonder', id: unitedNations.id });
      continue;
    }
    const buildingPrefs =
      style === 'economist'
        ? ['granary', 'library', 'market', 'bank', 'university', 'workshop', 'harbor', 'city_walls']
        : style === 'scholar'
          ? ['granary', 'library', 'university', 'temple', 'cathedral', 'city_walls']
          : ['granary', 'library', 'market', 'workshop', 'university', 'bank', 'city_walls'];
    const bPick = buildingPrefs.map((id) => builds.buildings.find((b) => b.id === id)).find(Boolean);
    if (bPick) {
      issue({ type: 'SET_PRODUCTION', cityId: city.id, kind: 'building', id: bPick.id });
      continue;
    }
    if (style === 'economist' && builds.units.some((u) => u.id === 'caravan')) {
      issue({ type: 'SET_PRODUCTION', cityId: city.id, kind: 'unit', id: 'caravan' });
      continue;
    }
    const projId = style === 'economist' ? 'trade_fair' : style === 'scholar' ? 'symposium' : 'trade_fair';
    const proj = builds.buildings.find((p) => p.id === projId);
    if (proj) {
      issue({ type: 'SET_PRODUCTION', cityId: city.id, kind: 'project', id: proj.id });
    }
  }
  if (style !== 'rusher') {
    const aiRes = runAiTurn(state);
    return { nextState: aiRes.nextState, events: [...events, ...aiRes.events] };
  }

  // 4. Form Armies whenever 3 matching combat units share a tile, then delegate tactical movement & naval transport to runAiTurn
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
  const aiRes = runAiTurn(state);
  return { nextState: aiRes.nextState, events: [...events, ...aiRes.events] };
}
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
function runBatch(cfg: {
  games: number;
  turns: number;
  width: number;
  height: number;
  civCount: number;
  difficulty: Difficulty;
  worldType: WorldType;
  playerCiv: string;
  proxy: ProxyStyle;
  quiet?: boolean;
}) {
  let elapsed = 0,
    samples = 0,
    founded = 0,
    armies = 0,
    wars = 0,
    flips = 0,
    boatsBuilt = 0,
    warCitySamples = 0,
    warCitiesGuarded = 0,
    humanWins = 0,
    eraSum = 0;
  const eraMatches = [0, 0, 0, 0];
  const pathPlans: Record<string, number> = {};
  const victories: { seed: number; turn: number; path: VictoryPath; human: boolean; civId: string; civ: string; templateId: string }[] = [];
  const victoryTypes: Record<string, number> = {};
  const outcomes: Record<string, number> = {};
  for (let game = 0; game < cfg.games; game++) {
    let state = createInitialGameState(
      2026 + game,
      cfg.width,
      cfg.height,
      cfg.civCount,
      cfg.playerCiv,
      cfg.difficulty,
      cfg.proxy !== 'none' || values.size ? { worldType: cfg.worldType, startingForces: 'Escorted' } : undefined,
    );
    for (const c of state.civs) c.isHuman = cfg.proxy !== 'none' && c.templateId === cfg.playerCiv;
    const humanId = state.civs.find((c) => c.isHuman)?.id;
    const startTurn = state.turn;
    while (!state.winner && state.turn < startTurn + cfg.turns) {
      const active = state.civs[state.activeCivIndex]!,
        start = performance.now();
      const result =
        cfg.proxy !== 'none' && active.isHuman ? runHumanProxyTurn(state, cfg.proxy) : runAiTurn(state);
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
          (e.type === 'PRODUCTION_COMPLETED' && e.kind === 'unit' && UNITS_BY_ID[e.id]?.domain === 'naval') ||
          (e.type === 'UNIT_PURCHASED' && UNITS_BY_ID[e.unitTypeId]?.domain === 'naval')
        ) {
          boatsBuilt++;
        }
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
      const plan = state.civs.find((c) => c.id === active.id)?.aiVictoryPath;
      if (plan && active.templateId !== 'barbarians') pathPlans[plan] = (pathPlans[plan] ?? 0) + 1;
      if (state.activeCivIndex === 0 && state.turn % 10 === 0) {
        for (const city of Object.values(state.cities)) {
          const fighting = Object.entries(state.diplomacy).some(([k, v]) => v.status === 'war' && k.includes(city.ownerCivId));
          if (!fighting) continue;
          warCitySamples++;
          if (Object.values(state.units).some((u) => u.ownerCivId === city.ownerCivId && !u.transportId && u.pos.x === city.pos.x && u.pos.y === city.pos.y && UNITS_BY_ID[u.typeId]!.attack > 0)) {
            warCitiesGuarded++;
          }
        }
      }
      verify(state);
    }
    if (!cfg.quiet && (game + 1) % 5 === 0) console.log(`Completed ${game + 1}/${cfg.games} matches`);
    const maxEra = Math.max(...state.civs.map((c) => c.era));
    eraSum += maxEra;
    for (let era = 0; era < maxEra; era++) eraMatches[era]!++;
    if (state.winner) {
      const isHumanWin = state.winner.civId === humanId;
      if (isHumanWin) humanWins++;
      const winner = state.civs.find((civ) => civ.id === state.winner!.civId)!;
      victories.push({
        seed: state.seed, turn: state.victoryTurn!, path: state.winner.victoryType, human: isHumanWin,
        civId: winner.id, civ: CIVS_BY_ID[winner.templateId]?.name ?? winner.templateId, templateId: winner.templateId,
      });
      victoryTypes[state.winner.victoryType] = (victoryTypes[state.winner.victoryType] ?? 0) + 1;
    }
    const outcome = state.winner?.civId ?? 'unresolved';
    outcomes[outcome] = (outcomes[outcome] ?? 0) + 1;
  }
  const average = elapsed / Math.max(1, samples);
  const humanTurns = victories.filter((v) => v.human).map((v) => v.turn).sort((a, b) => a - b);
  const allTurns = victories.map((v) => v.turn).sort((a, b) => a - b);
  const median = (arr: number[]) => (arr.length ? arr[Math.floor(arr.length / 2)]! : null);
  return {
    games: cfg.games,
    turns: cfg.turns,
    civilizations: cfg.civCount,
    difficulty: cfg.difficulty,
    proxy: cfg.proxy,
    aiTurns: samples,
    averageAiTurnMs: +average.toFixed(3),
    citiesFounded: founded,
    armiesFormed: armies,
    wars,
    culturalFlips: flips,
    boatsBuilt,
    warGarrisonPct: warCitySamples ? Math.round((100 * warCitiesGuarded) / warCitySamples) : null,
    pathPlans,
    humanWinRate: +(humanWins / cfg.games).toFixed(2),
    earliestHumanWin: humanTurns[0] ?? null,
    medianHumanWin: median(humanTurns),
    medianAnyWin: median(allTurns),
    avgMaxEra: +(eraSum / cfg.games).toFixed(2),
    outcomes,
    eraMatches,
    victoryTypes,
    victories,
    invariantViolations: 0,
  };
}

if (suite === 'human') {
  const perCell = values.games === '50' ? 10 : games;
  const maxTurns = turns;
  const profiles: {
    label: string;
    difficulty: Difficulty;
    civCount: number;
    worldType: WorldType;
    archetypes: Exclude<ProxyStyle, 'none'>[];
    minWin: number;
    maxWin: number;
    minTurn: number;
    minEra: number;
  }[] = [
    { label: 'Settler 36x36 4c Continents', difficulty: 'Settler', civCount: 4, worldType: 'Continents', archetypes: ['economist', 'scholar', 'balanced'], minWin: 0.5, maxWin: 1.0, minTurn: 90, minEra: 3.0 },
    { label: 'Settler 36x36 4c Frontier  ', difficulty: 'Settler', civCount: 4, worldType: 'Frontier', archetypes: ['rusher'], minWin: 0.33, maxWin: 1.0, minTurn: 90, minEra: 2.5 },
    // On Prince the floor is one win in a ten-game cell. A six-game cell made
    // the old 0.17 floor a single lucky seed; ten games is the smallest stable
    // sample for an aggressive proxy that can also lose its capital.
    { label: 'Prince  36x36 6c Continents', difficulty: 'Prince', civCount: 6, worldType: 'Continents', archetypes: ['economist', 'scholar', 'balanced'], minWin: 0.1, maxWin: 0.85, minTurn: 95, minEra: 3.5 },
    { label: 'Prince  36x36 4c Frontier  ', difficulty: 'Prince', civCount: 4, worldType: 'Frontier', archetypes: ['rusher'], minWin: 0.1, maxWin: 0.85, minTurn: 95, minEra: 3.0 },
  ];
  let failed = 0;
  const rows: Record<string, unknown>[] = [];
  for (const prof of profiles) {
    for (const arch of prof.archetypes) {
      const r = runBatch({
        games: perCell,
        turns: maxTurns,
        width: 36,
        height: 36,
        civCount: prof.civCount,
        difficulty: prof.difficulty,
        worldType: prof.worldType,
        playerCiv: 'rome',
        proxy: arch,
        quiet: true,
      });
      const issues: string[] = [];
      if (r.humanWinRate < prof.minWin || r.humanWinRate > prof.maxWin) {
        issues.push(`winRate=${r.humanWinRate} outside [${prof.minWin},${prof.maxWin}]`);
      }
      if (r.earliestHumanWin !== null && r.earliestHumanWin < prof.minTurn) {
        issues.push(`earliestWin=T${r.earliestHumanWin} < T${prof.minTurn}`);
      }
      if (r.avgMaxEra < prof.minEra) {
        issues.push(`avgEra=${r.avgMaxEra} < ${prof.minEra}`);
      }
      if (r.averageAiTurnMs >= 15) {
        issues.push(`turnMs=${r.averageAiTurnMs}`);
      }
      if (issues.length) failed++;
      rows.push({
        profile: prof.label,
        archetype: arch,
        winRate: r.humanWinRate,
        earliestWin: r.earliestHumanWin,
        medianWin: r.medianHumanWin,
        medianAny: r.medianAnyWin,
        avgEra: r.avgMaxEra,
        wars: r.wars,
        turnMs: r.averageAiTurnMs,
        paths: r.victoryTypes,
        status: issues.length ? 'FAIL: ' + issues.join('; ') : 'PASS',
      });
    }
  }
  console.log(JSON.stringify({ suite: 'human', gamesPerCell: perCell, maxTurns, failedCells: failed, rows }, null, 2));
  assert.equal(failed, 0, `${failed} human profile cells missed their targets`);
} else {
  const result = runBatch({ games, turns, width, height, civCount, difficulty, worldType, playerCiv, proxy });
  const targetFailures = games >= 50 ? evaluateOutcomeTargets(result) : [];
  console.log(JSON.stringify({
    ...result,
    targets: games >= 50
      ? { passed: targetFailures.length === 0, failures: targetFailures }
      : { skipped: 'Run at least 50 games for the outcome gate' },
  }, null, 2));
  assert(result.averageAiTurnMs < 50, 'Average AI turn exceeded 50 ms');
  assert.equal(targetFailures.length, 0, `Outcome targets failed: ${targetFailures.join('; ')}`);
}
