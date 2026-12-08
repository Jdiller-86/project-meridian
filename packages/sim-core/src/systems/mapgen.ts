import { sampleCampaign } from './victory.js';
import { createUnit } from './units.js';
import { findShipLaunch } from './pathfinding.js';
import { validMarchPath } from './march.js';
import {
  BALANCE,
  scenarioById, type Scenario,
  BUILDINGS_BY_ID,
  CARAVANS,
  CIVS_BY_ID,
  TERRAIN_BY_ID,
  CIV_LIST,
  DIFFICULTIES,
  SITE_DEFENSES,
  GOVERNMENTS_BY_ID,
  IMPROVEMENTS_BY_ID,
  RESOURCE_LIST,
  RESOURCES_BY_ID,
  TECHS_BY_ID,
  UNITS_BY_ID,
  VICTORY_STAGE_IDS,
} from '@meridian/content';
import { campaignHandicap } from './handicap.js';
import { isEliminated, removeDefeatedForces } from './victory.js';
import { depositCopies, rebuildBorders } from './borders.js';
import { pairKey, sharesCityLocations, updateContacts } from './diplomacy.js';
import { chebyshevDistance, getNeighbors8, getTileIndex } from '../grid/iso.js';
import { nextRandom } from '../rng/mulberry32.js';
import { carveRivers } from './rivers.js';
import type {
  CampaignOptions,
  City,
  Civilization,
  Difficulty,
  GameState,
  GridCoord,
  TerrainType,
  Tile,
  Unit,
} from '../state/types.js';
import { DEFAULT_STARTING_FORCES, WORLD_TYPES, STARTING_FORCES } from '../state/types.js';
import { hasBit, recomputeVisibility, setBit } from './visibility.js';

const DEFAULT_WIDTH = 32;
const DEFAULT_HEIGHT = 22;

function createEmptyBitset(tileCount: number): number[] {
  return new Array(Math.ceil(tileCount / 32)).fill(0);
}

function isPassableLand(terrain: TerrainType): boolean {
  return terrain !== 'ocean' && terrain !== 'coast' && terrain !== 'mountain';
}

// Interpolate a coarse grid of seeded samples. The last column blends into the first.
function regionalField(width: number, height: number, spacing: number, rng: { rngState: number }) {
  const cols = Math.max(2, Math.round(width / spacing));
  const rows = Math.max(1, Math.round(height / spacing));
  const samples = Array.from({ length: cols * (rows + 1) }, () => nextRandom(rng));
  const smooth = (t: number) => t * t * (3 - 2 * t);
  const blend = (a: number, b: number, t: number) => a + (b - a) * t;
  const offset = nextRandom(rng) * cols;
  return (x: number, y: number) => {
    const gx = (x * cols / width + offset) % cols;
    const gy = y * rows / height;
    const col = Math.floor(gx), row = Math.floor(gy);
    const right = (col + 1) % cols;
    const tx = smooth(gx - col);
    const top = blend(samples[row * cols + col]!, samples[row * cols + right]!, tx);
    const bottom = blend(samples[(row + 1) * cols + col]!, samples[(row + 1) * cols + right]!, tx);
    return blend(top, bottom, smooth(gy - row));
  };
}

/** Ordinary solo games draw their unnamed courts separately from the terrain RNG. */
export function createSoloCampaign(
  seed: number, width: number, height: number, civCount: number,
  player: string, difficulty: Difficulty, options: CampaignOptions,
): GameState {
  const rivals = CIV_LIST.map(civ => civ.id).filter(id => id !== player);
  const rng = { rngState: seed | 0 };
  for (let i = rivals.length - 1; i > 0; i--) {
    const j = Math.floor(nextRandom(rng) * (i + 1));
    [rivals[i], rivals[j]] = [rivals[j]!, rivals[i]!];
  }
  return createInitialGameState(seed, width, height, civCount, player, difficulty, options, [], rivals.slice(0, civCount - 1));
}

export function createInitialGameState(
  seed: number,
  width = DEFAULT_WIDTH,
  height = DEFAULT_HEIGHT,
  civCount = width >= 44 ? 6 : 2,
  player = 'rome',
  difficulty: Difficulty = 'Prince',
  options: CampaignOptions = { worldType: 'Continents', startingForces: DEFAULT_STARTING_FORCES },
  otherPlayers: string[] = [],
  aiRivals: string[] = [],
  playerSeat = 0,
): GameState {
  if (civCount < 2 || civCount > 6 || !Number.isInteger(civCount))
    throw new Error('Expected 2–6 civilizations');
  const playerDef = CIV_LIST.find((c) => c.id === player);
  if (!playerDef || !Object.hasOwn(DIFFICULTIES, difficulty))
    throw new Error('Invalid campaign settings');
  const { worldType, startingForces } = options;
  if (!WORLD_TYPES.includes(worldType) ||
      !STARTING_FORCES.includes(startingForces)) throw new Error('Invalid world or start');
  const rivalDef = (id: string) => {
    const def = CIV_LIST.find(c => c.id === id);
    if (!def) throw new Error('Unknown civilization');
    return def;
  };
  const players = [playerDef, ...otherPlayers.map(rivalDef), ...aiRivals.map(rivalDef)];
  if (new Set(players).size !== players.length || players.length > civCount) throw new Error('Choose different civilizations');
  if (!Number.isInteger(playerSeat) || playerSeat < 0 || playerSeat >= civCount) throw new Error('Invalid player seat');
  const roster = [...players, ...CIV_LIST.filter(c => !players.includes(c))].slice(0, civCount);
  // `aiRivals` only seeds the roster; unlike `otherPlayers`, those civs keep
  // normal AI starts. Move the player to the requested seat after filling out
  // the roster so a benchmark can permute seats without changing the rules.
  if (playerSeat !== 0) {
    const at = roster.indexOf(playerDef);
    roster.splice(at, 1);
    roster.splice(playerSeat, 0, playerDef);
  }
  const rng = { rngState: seed | 0 };
  const tileCount = width * height;

  const continents = [
    {
      cx: width * 0.35 + (nextRandom(rng) - 0.5) * 4,
      cy: height * 0.45 + (nextRandom(rng) - 0.5) * 3,
      rx: width * 0.19,
      ry: height * 0.24,
    },
    {
      cx: width * 0.78 + (nextRandom(rng) - 0.5) * 4,
      cy: height * 0.52 + (nextRandom(rng) - 0.5) * 3,
      rx: width * 0.16,
      ry: height * 0.22,
    },
    {
      cx: width * 0.12 + (nextRandom(rng) - 0.5) * 3,
      cy: height * 0.55 + (nextRandom(rng) - 0.5) * 3,
      rx: width * 0.11,
      ry: height * 0.16,
    },
  ];

  const starts = roster.map((_, i) => {
    const cols = Math.ceil(civCount / 2);
    return {
      x: Math.round(width * (((i % cols) + 0.5) / cols)),
      y: Math.round(height * (i < cols ? 0.34 : 0.67)),
    };
  });
  if (civCount > 2) {
    continents.splice(
      0,
      continents.length,
      ...starts.map((pos) => ({
        cx: pos.x + nextRandom(rng) * 3 - 1.5,
        cy: pos.y + nextRandom(rng) * 3 - 1.5,
        rx: (width / Math.ceil(civCount / 2)) * 0.68,
        ry: height * 0.31,
      })),
    );
  }

  if (worldType !== 'Frontier') {
    continents.length = 0;
    const phase = nextRandom(rng);
    const addLand = (x: number, y: number, rx: number, ry: number) => continents.push({
      cx: ((x + phase) % 1) * width, cy: y * height, rx: rx * width, ry: ry * height,
    });
    if (worldType === 'Pangaea') {
      for (let i = 0; i < 4; i++)
        addLand(i * 0.175, 0.44 + nextRandom(rng) * 0.12, 0.23, 0.32 + nextRandom(rng) * 0.08);
    } else if (worldType === 'Continents') {
      for (const x of [0, 0.5]) {
        addLand(x, 0.36, 0.205, 0.28);
        addLand(x + nextRandom(rng) * 0.07, 0.62, 0.205, 0.28);
      }
    } else {
      for (let row = 0; row < 2; row++)
        for (let col = 0; col < 3; col++)
          addLand(col / 3 + row * 0.12, 0.29 + row * 0.42 + nextRandom(rng) * 0.04,
            0.13 + nextRandom(rng) * 0.02, 0.17 + nextRandom(rng) * 0.03);
    }
  }

  const moisture = regionalField(width, height, 7, rng);
  const relief = regionalField(width, height, 5, rng);
  const detail = regionalField(width, height, 3, rng);
  const tiles: Tile[] = new Array(tileCount);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let maxBlob = 0;
      for (const c of continents) {
        const rawDx = Math.abs(x - c.cx);
        const dx = Math.min(rawDx, width - rawDx) / c.rx;
        const dy = (y - c.cy) / c.ry;
        const distSq = dx * dx + dy * dy;
        const blob = Math.exp(-distSq * 1.1);
        if (blob > maxBlob) maxBlob = blob;
      }
      const local = detail(x, y) - 0.5;
      const polarFade = y <= 1 || y >= height - 2 ? -0.35 : 0;
      const coastHeight = maxBlob + local * 0.27 + polarFade;
      const upland = 0.68 * relief(x, y) + 0.32 * maxBlob + 0.08 * local;
      const latitude = Math.abs(2 * (y + 0.5) / height - 1) + 0.16 * local;
      const wet = moisture(x, y) + 0.18 * local;

      let terrain: TerrainType;
      if (coastHeight < 0.34) terrain = 'ocean';
      else if (coastHeight < 0.44) terrain = 'coast';
      else if (upland > 0.75) terrain = 'mountain';
      else if (upland > 0.62) terrain = 'hills';
      else if (latitude > 0.68) terrain = 'tundra';
      else if (wet > 0.64) terrain = 'forest';
      else if (wet < 0.32 && latitude < 0.56) terrain = 'desert';
      else if (wet < 0.47) terrain = 'plains';
      else terrain = 'grassland';

      const idx = getTileIndex(x, y, width);
      tiles[idx] = {
        x,
        y,
        terrain,
        hasRiver: false,
        riverEdges: 0,
        resource: null,
        ownerCivId: null,
        ownerCityId: null,
        hasRoad: false,
        hasRailroad: false,
        hasRuins: false,
        hasBarbarianCamp: false,
      };
    }
  }

  // Pick a nearby playable site before adding starting resources. A fertile pocket
  // enclosed by a mountain range is a poor capital even if the city tile is good.
  const anchors = worldType !== 'Frontier' || civCount > 2 ? starts : continents.slice(0, 2).map(c => ({
    x: Math.round(c.cx), y: Math.round(c.cy),
  }));
  const capitals: GridCoord[] = [];
  const minSpacing = Math.min(8, Math.floor(width / Math.ceil(civCount / 2)) - 1, Math.floor(height / 3));
  const hasRoom = (site: Tile) => {
    const visited = new Set<Tile>([site]);
    for (const tile of visited) {
      for (const n of getNeighbors8(tile, width, height)) {
        const neighbor = tiles[getTileIndex(n.x, n.y, width)]!;
        if (isPassableLand(neighbor.terrain)) visited.add(neighbor);
      }
      if (visited.size >= 24) return true;
    }
    return false;
  };
  for (const anchor of anchors) {
    const spacing = (tile: Tile) => capitals.reduce((d, capital) =>
      Math.min(d, chebyshevDistance(capital, tile, width)), Infinity);
    const land = tiles.filter(t => t.y >= 2 && t.y < height - 2 && isPassableLand(t.terrain));
    const sites = land.filter(t => spacing(t) >= minSpacing);
    sites.sort((a, b) => chebyshevDistance(anchor, a, width) - chebyshevDistance(anchor, b, width));
    const site = sites.find(t => (t.terrain === 'grassland' || t.terrain === 'plains') && hasRoom(t))
      ?? sites.find(hasRoom)
      ?? land.filter(t => spacing(t) > 2).sort((a, b) => spacing(b) - spacing(a)).find(hasRoom)
      ?? sites[0] ?? anchor;
    capitals.push({ x: site.x, y: site.y });
  }
  const romePos = capitals[0]!;
  const cities: Record<string, City> = {};
  const units: Record<string, Unit> = {};
  function spawn(id: string, civ: Civilization, typeId: string, pos: GridCoord): void {
    units[id] = createUnit(id, civ, typeId, pos);
  }
  function civilization(id: string): Civilization {
    return {
      id: 'civ_' + id,
      templateId: id,
      isHuman: id === player,
      era: 1,
      gold: 25 + campaignHandicap({difficulty, campaignOptions: options}, {isHuman: id === player || otherPlayers.includes(id), templateId: id}).startingGold,
      activeTechId: id === player || otherPlayers.includes(id) ? null : 'pottery',
      techProgress: 0,
      unlockedTechs: [],
      culturalMilestones: 0,
      spaceshipModules: [],
      exploredBitset: createEmptyBitset(tileCount),
      visibleBitset: createEmptyBitset(tileCount),
    };
  }
  const givenLuxuries = new Set<string>();
  const fertileTerrain = (t: string) => t === 'grassland' || t === 'plains';
  const civs = roster.map((def, i) => {
    const civ = civilization(def.id),
      pos = capitals[i]!;
    civ.unlockedTechs = [...def.startingTechs];
    civ.greatPeople = def.effects.startingGreatPeople ?? 0;
    civ.culturalMilestones = civ.greatPeople;
    const neighbors = getNeighbors8(pos, width, height);
    const tileAt = (p: GridCoord) => tiles[getTileIndex(p.x, p.y, width)]!;
    const ring = neighbors.map(tileAt);
    const fertile = (tile: Tile) => tile.terrain === 'grassland' || tile.terrain === 'plains';
    if (!fertile(tileAt(pos))) tileAt(pos).terrain = 'plains';
    // Keep the starting units mobile and guarantee food without repainting the entire city radius.
    for (const tile of ring.slice(0, 2)) {
      if (!isPassableLand(tile.terrain)) tile.terrain = tile.terrain === 'mountain' ? 'hills' : 'plains';
    }
    if (startingForces === 'Established') {
      const cityId = 'city_' + def.id + '_1';
      const wonders = def.effects.startingWonders;
      cities[cityId] = {
        id: cityId,
        name: def.cityNames[0]!,
        ownerCivId: civ.id,
        isCapital: true,
        pos,
        population: 1,
        foodProgress: 0,
        productionQueue: civ.isHuman || otherPlayers.includes(def.id) ? [] : [{ kind: 'unit', id: 'warrior' }],
        productionProgress: 0,
        buildings: [],
        wonders: wonders ? [wonders[Math.floor(nextRandom(rng) * wonders.length)]!] : [],
        cultureTotal: 0,
        borderLevel: 1,
        loyalty: 100,
        focus: 'balanced',
        lockedTiles: [],
      };
      for (let j = 1; j <= 3; j++)
        spawn('unit_' + def.id + '_warrior_' + j, civ, 'warrior', neighbors[0]!);
      spawn('unit_' + def.id + '_settler_1', civ, 'settler', neighbors[1]!);
    } else {
      spawn('unit_' + def.id + '_settler_1', civ, 'settler', pos);
    }
    // Each capital gets a luxury that suits its own land, on a tile that still feeds the city.
    // (Assigning luxuries by seat once forced gems onto foodless hills beside every third capital.)
    const luxuries = RESOURCE_LIST.filter((r) => r.category === 'luxury');
    const feeds = (t: Tile) => isPassableLand(t.terrain) && (TERRAIN_BY_ID[t.terrain]?.food ?? 0) > 0 && !t.resource;
    const fits = luxuries.map((lux, k) => ({
      lux, order: (k - i + luxuries.length) % luxuries.length, taken: givenLuxuries.has(lux.id),
      tile: ring.find(t => feeds(t) && lux.validTerrains.includes(t.terrain)),
    })).sort((p, q) => Number(!p.tile) - Number(!q.tile) || Number(p.taken) - Number(q.taken) || p.order - q.order);
    let luxury = fits[0]!.lux, luxuryTile = fits[0]!.tile;
    if (!luxuryTile) {
      luxury = luxuries.find(l => !givenLuxuries.has(l.id) && l.validTerrains.some(fertileTerrain)) ?? luxuries.find(l => l.validTerrains.some(fertileTerrain))!;
      luxuryTile = ring.find(t => isPassableLand(t.terrain) && !t.resource) ?? ring[2]!;
      luxuryTile.terrain = luxury.validTerrains.find(fertileTerrain)!;
    }
    givenLuxuries.add(luxury.id);
    luxuryTile.resource = luxury.id;
    let foodPlots = ring.filter(fertile).length;
    for (const tile of ring) {
      if (foodPlots >= 2) break;
      if (fertile(tile) || tile.resource) continue;
      tile.terrain = 'grassland';
      foodPlots++;
    }
    const exits = ring.filter(t => isPassableLand(t.terrain));
    const outerRing = tiles.filter(t => chebyshevDistance(pos, t, width) === 2 &&
      exits.some(exit => chebyshevDistance(exit, t, width) === 1));
    for (const id of ['horses', 'iron'] as const) {
      const valid = RESOURCES_BY_ID[id]!.validTerrains;
      const tile = outerRing.find(t => !t.resource && isPassableLand(t.terrain) && valid.includes(t.terrain))
        ?? outerRing.find(t => !t.resource && isPassableLand(t.terrain))
        ?? outerRing.find(t => !t.resource)!;
      if (!valid.includes(tile.terrain) || !isPassableLand(tile.terrain)) tile.terrain = valid[0]!;
      tile.resource = id;
    }
    if (startingForces === 'Escorted') {
      const lookout = neighbors.find(p => tileAt(p).terrain === 'hills') ?? neighbors[0]!;
      spawn('unit_' + def.id + '_warrior_1', civ, 'warrior', lookout);
    }
    // Reserve the founding site and its approaches while placing ruins and camps.
    for (const n of [pos, ...neighbors]) tileAt(n).ownerCivId = civ.id;
    return civ;
  });
  // Starting resources and spawn tiles can extend a shoreline.
  for (const tile of tiles) {
    if (tile.terrain !== 'ocean') continue;
    const touchesLand = getNeighbors8(tile, width, height).some(n => {
      const terrain = tiles[getTileIndex(n.x, n.y, width)]!.terrain;
      return terrain !== 'ocean' && terrain !== 'coast';
    });
    if (touchesLand) tile.terrain = 'coast';
  }
  // Carve rivers once the terrain is final so every mouth still meets the sea.
  carveRivers(tiles, width, height, seed);
  const barbarians = civilization('barbarians');
  barbarians.gold = 0;
  barbarians.activeTechId = null;
  civs.push(barbarians);
  for (const tile of tiles) {
    if (tile.resource || nextRandom(rng) >= 0.075) continue;
    const valid = RESOURCE_LIST.filter(
      (r) =>
        r.validTerrains.includes(tile.terrain) &&
        (r.category === 'bonus' || isPassableLand(tile.terrain)),
    );
    if (valid.length) tile.resource = valid[Math.floor(nextRandom(rng) * valid.length)]!.id;
  }

  // Place 4 Ancient Ruins (at least 1 within 2-3 tiles of Rome)
  let ruinsPlaced = 0;
  for (const tile of tiles) {
    const dist = chebyshevDistance(romePos, tile, width);
    if (dist >= 2 && dist <= 3 && isPassableLand(tile.terrain) && !tile.ownerCivId) {
      tile.hasRuins = true;
      ruinsPlaced++;
      break;
    }
  }
  for (let attempts = 0; attempts < 100 && ruinsPlaced < 4; attempts++) {
    const idx = Math.floor(nextRandom(rng) * tileCount);
    const tile = tiles[idx]!;
    if (isPassableLand(tile.terrain) && !tile.ownerCivId && !tile.hasRuins) {
      tile.hasRuins = true;
      ruinsPlaced++;
    }
  }

  // Place 2 Barbarian Camps with garrisoned Warriors
  let campsPlaced = 0;
  const tryPlaceCamp = (tile: Tile): boolean => {
    if (
      !isPassableLand(tile.terrain) ||
      tile.ownerCivId ||
      tile.hasRuins ||
      tile.hasBarbarianCamp
    ) {
      return false;
    }
    tile.hasBarbarianCamp = true;
    campsPlaced++;
    const barbId = `unit_barb_${campsPlaced}`;
    spawn(barbId, barbarians, 'warrior', tile);
    return true;
  };

  for (const tile of tiles) {
    const dist = chebyshevDistance(romePos, tile, width);
    if (dist >= 3 && dist <= 5 && tryPlaceCamp(tile)) break;
  }
  for (let attempts = 0; attempts < 100 && campsPlaced < 2; attempts++) {
    const tile = tiles[Math.floor(nextRandom(rng) * tileCount)]!;
    if (chebyshevDistance(romePos, tile, width) >= 4) {
      tryPlaceCamp(tile);
    }
  }

  const villageSites = tiles.filter(t => isPassableLand(t.terrain) && !t.ownerCivId &&
    !t.hasRuins && !t.hasBarbarianCamp && !t.resource);
  const villageCount = Math.max(2, Math.round(tileCount / 300));
  for (let i = 0; i < villageCount && villageSites.length; i++) {
    const index = Math.floor(nextRandom(rng) * villageSites.length);
    villageSites.splice(index, 1)[0]!.hasVillage = true;
  }

  const state: GameState = {
    version: 2,
    difficulty,
    campaignOptions: { ...options },
    seed,
    rngState: rng.rngState,
    nextEntitySeq: 100,
    turn: 1,
    activeCivIndex: 0,
    map: { width, height, tiles },
    civs,
    cities,
    units,
    diplomacy: {},
    winner: null,
  };

  state.campaignRecord = [sampleCampaign(state)];
  rebuildBorders(state);
  for (const civ of state.civs) {
    recomputeVisibility(state, civ.id);
  }

  updateContacts(state);
  return state;
}

export function createScenarioGame(id: Scenario['id']): GameState {
  const scenario = scenarioById(id);
  if (!scenario) throw new Error('Unknown scenario');
  const state = createInitialGameState(scenario.seed, 24, 24, 2, scenario.player, 'Chieftain',
    {worldType: scenario.world, startingForces: 'Established'}, [scenario.rival]);
  state.scenarioId = id;
  const player = state.civs[0]!;
  const rival = state.civs[1]!;
  const capital = state.cities['city_' + player.templateId + '_1']!;
  const setup = scenario.setup;
  function grantTechs(civ: Civilization, techs: string[]) {
    const known = new Set(civ.unlockedTechs);
    function learn(id: string) {
      if (known.has(id)) return;
      const tech = TECHS_BY_ID[id]!;
      tech.prerequisites.forEach(learn);
      known.add(id);
    }
    techs.forEach(learn);
    civ.unlockedTechs = [...known];
    civ.era = Math.max(...civ.unlockedTechs.map(id => TECHS_BY_ID[id]!.era), 1) as Civilization['era'];
  }
  grantTechs(player,scenario.techs);
  if (setup) {
    grantTechs(rival,setup.rivalTechs ?? scenario.techs);
    if (rival.activeTechId && rival.unlockedTechs.includes(rival.activeTechId)) rival.activeTechId = null;
    if (setup.government) {
      const government = GOVERNMENTS_BY_ID[setup.government]!;
      grantTechs(player, [government.civic]);
      player.governmentId = government.id;
      player.governmentSince = state.turn;
    }
    if (setup.rivalGuard) {
      for (const u of Object.values(state.units)) {
        if (u.ownerCivId === rival.id && u.typeId === 'warrior')
          state.units[u.id] = createUnit(u.id,rival,setup.rivalGuard,u.pos);
      }
      state.cities['city_' + rival.templateId + '_1']!.productionQueue = [{kind:'unit',id:setup.rivalGuard}];
    }
    capital.population = setup.population ?? capital.population;
    capital.buildings.push(...setup.buildings ?? []);
    if (setup.secondCity) {
      const id = 'city_' + player.templateId + '_scenario';
      state.cities[id] = {...structuredClone(capital), id, isCapital:false, pos:{...setup.secondCity},
        name:CIVS_BY_ID[player.templateId]!.cityNames[1]!, wonders:[]};
    }
    if (setup.wonders) capital.wonders = [...capital.wonders ?? [], ...setup.wonders];
    if (setup.coal) state.map.tiles[getTileIndex(capital.pos.x,capital.pos.y,state.map.width)]!.resource = 'coal';
    if (setup.caravans) capital.caravans = setup.caravans;
    if (setup.gold !== undefined) player.gold = setup.gold;
    rebuildBorders(state);
  }
  for (const unit of Object.values(state.units)) if (unit.ownerCivId === player.id) delete state.units[unit.id];
  for (const [index, unit] of scenario.units.entries()) {
    const key = 'expedition_' + index;
    state.units[key] = createUnit(key, player, unit.type, {x:unit.x,y:unit.y}, unit.army);
  }
  player.exploredBitset.fill(0);
  if (setup?.survey) {
    const destination = setup.secondCity ?? state.cities['city_' + rival.templateId + '_1']!.pos;
    // Mark the surveyed corridor as explored. Troops still need line of sight to see activity.
    for (const [i,tile] of state.map.tiles.entries()) {
      if (tile.x >= Math.min(capital.pos.x,destination.x)-2 && tile.x <= Math.max(capital.pos.x,destination.x)+2 &&
          tile.y >= Math.min(capital.pos.y,destination.y)-2 && tile.y <= Math.max(capital.pos.y,destination.y)+2) setBit(player.exploredBitset,i);
    }
    if (!setup.secondCity) {
      const target = state.cities['city_' + rival.templateId + '_1']!;
      target.seenBy = [...new Set([...(target.seenBy ?? []),player.id,rival.id])];
      state.diplomacy[pairKey(player.id,rival.id)] = {status:'peace',met:true,contested:0,deals:[]};
    }
  }
  recomputeVisibility(state, player.id);
  updateContacts(state);
  if (id === 'standards') state.diplomacy[pairKey(player.id,state.civs[1]!.id)] =
    {status:'war', met:true, contested:0, deals:[]};
  state.campaignRecord = [sampleCampaign(state)];
  return state;
}

function validProductionOrder(item: City['productionQueue'][number]) {
  return item && ((item.kind === 'unit' && Object.hasOwn(UNITS_BY_ID, item.id)) ||
    (item.kind === 'project' && BUILDINGS_BY_ID[item.id]?.kind === 'project') ||
    (item.kind === 'building' && BUILDINGS_BY_ID[item.id]?.kind === 'building') ||
    (item.kind === 'wonder' && ['wonder', 'module'].includes(BUILDINGS_BY_ID[item.id]?.kind ?? '')));
}

// Phase 1 saves keep their original map and roster.
export function restoreGameState(saved: GameState): GameState {
  if (
    !saved ||
    ![1, 2].includes(saved.version) ||
    (saved.difficulty !== undefined && !Object.hasOwn(DIFFICULTIES, saved.difficulty)) ||
    (saved.campaignOptions !== undefined && (!saved.campaignOptions ||
      !WORLD_TYPES.includes(saved.campaignOptions.worldType) ||
      !STARTING_FORCES.includes(saved.campaignOptions.startingForces))) ||
    !Number.isSafeInteger(saved.map?.width) ||
    saved.map.width < 1 ||
    !Number.isSafeInteger(saved.map.height) ||
    saved.map.height < 1 ||
    !Array.isArray(saved.map.tiles) ||
    saved.map.tiles.length !== saved.map.width * saved.map.height ||
    !Array.isArray(saved.civs) ||
    !Number.isInteger(saved.activeCivIndex) ||
    !saved.civs[saved.activeCivIndex] ||
    !saved.units ||
    !saved.cities
  )
    throw new Error('Unsupported or incomplete game save');
  const validWarAim = (aim: import('../state/types.js').WarAim) => aim && (
    aim.kind === 'city' ? typeof aim.cityId === 'string' && Object.hasOwn(saved.cities,aim.cityId) :
    aim.kind === 'resource' && Object.hasOwn(RESOURCES_BY_ID,aim.resource) && RESOURCES_BY_ID[aim.resource]?.category === 'strategic');
  const mission = saved.scenarioId && scenarioById(saved.scenarioId);
  const owners = new Set(saved.civs.map((c) => c.id));
  const validActor = (actor: Unit | City) =>
    actor &&
    owners.has(actor.ownerCivId) &&
    Number.isInteger(actor.pos?.x) &&
    actor.pos.x >= 0 &&
    actor.pos.x < saved.map.width &&
    Number.isInteger(actor.pos.y) &&
    actor.pos.y >= 0 &&
    actor.pos.y < saved.map.height;
  if (
    owners.size !== saved.civs.length ||
    (saved.scenarioFair !== undefined && (saved.scenarioFair !== true || saved.scenarioId !== 'exchange')) ||
    (saved.scenarioDispatch !== undefined && (saved.scenarioDispatch !== true || saved.scenarioId !== 'cipher')) ||
    (saved.scenarioId !== undefined && (!mission || !!saved.sharedSeats || !!saved.conquestOnly ||
      !saved.civs.some(c => c.isHuman && c.templateId === mission.player))) ||
    (saved.campaignRecord !== undefined && (!Array.isArray(saved.campaignRecord) ||
      !saved.campaignRecord.every((sample, i, list) => sample && Number.isSafeInteger(sample.turn) &&
        sample.turn > (i ? list[i-1]!.turn : 0) && sample.turn <= saved.turn &&
        sample.nations && typeof sample.nations === 'object' && !Array.isArray(sample.nations) &&
        Object.entries(sample.nations).every(([id,n]) => owners.has(id) && n &&
          [n.cities,n.population,n.gold,n.discoveries].every(v => Number.isSafeInteger(v) && v >= 0))))) ||
    (saved.conquestOnly !== undefined && (saved.conquestOnly !== true || !!saved.sharedSeats)) ||
    (saved.winner != null &&
      (!saved.civs.some((c) => c.id === saved.winner!.civId && CIVS_BY_ID[c.templateId]) ||
        (saved.scenarioId ? saved.winner.victoryType !== 'scenario' || !saved.civs.some(c => c.isHuman && c.id === saved.winner!.civId) :
          !['domination', 'tech', 'economic', 'cultural'].includes(saved.winner.victoryType)))) ||
    !Number.isSafeInteger(saved.turn) ||
    !Number.isSafeInteger(saved.rngState) ||
    !Number.isSafeInteger(saved.nextEntitySeq) ||
    !saved.civs.every(
      (c) =>
        (CIVS_BY_ID[c.templateId] || c.templateId === 'barbarians') &&
        [1, 2, 3, 4].includes(c.era) &&
        typeof c.isHuman === 'boolean' &&
        (c.campSettlementUsed === undefined || typeof c.campSettlementUsed === 'boolean') &&
        (c.victoryStages === undefined || (Array.isArray(c.victoryStages) &&
          c.victoryStages.every(id => VICTORY_STAGE_IDS.has(id)) && new Set(c.victoryStages).size === c.victoryStages.length)) &&
        (c.aiVictoryPath === undefined || ['domination', 'tech', 'cultural', 'economic'].includes(c.aiVictoryPath)) &&
        (c.aiOperation === undefined ||
          (!!c.aiOperation &&
            typeof c.aiOperation === 'object' &&
            ['assault', 'naval_invasion'].includes(c.aiOperation.kind) &&
            ['staging', 'attacking'].includes(c.aiOperation.phase) &&
            typeof c.aiOperation.targetCivId === 'string' &&
            typeof c.aiOperation.targetCityId === 'string' &&
            Number.isSafeInteger(c.aiOperation.startedTurn) &&
            Number.isSafeInteger(c.aiOperation.stagingPos?.x) &&
            c.aiOperation.stagingPos.x >= 0 &&
            c.aiOperation.stagingPos.x < saved.map.width &&
            Number.isSafeInteger(c.aiOperation.stagingPos?.y) &&
            c.aiOperation.stagingPos.y >= 0 &&
            c.aiOperation.stagingPos.y < saved.map.height)) &&
        Number.isSafeInteger(c.culturalMilestones) && c.culturalMilestones >= 0 &&
        (c.greatPersonCulture === undefined || (Number.isSafeInteger(c.greatPersonCulture) && c.greatPersonCulture >= 0)) &&
        Array.isArray(c.unlockedTechs) &&
        c.unlockedTechs.every((id) => TECHS_BY_ID[id]) &&
        (c.pendingEraTech === undefined || (c.era > 1 && c.unlockedTechs.includes(c.pendingEraTech) &&
          TECHS_BY_ID[c.pendingEraTech]?.era === c.era)) &&
        (c.lastGovernmentOffer === undefined || (typeof c.lastGovernmentOffer === 'string' &&
          c.unlockedTechs.includes(c.lastGovernmentOffer) && TECHS_BY_ID[c.lastGovernmentOffer]?.governments)) &&
        (c.governmentId === undefined || (typeof c.governmentId === 'string' && GOVERNMENTS_BY_ID[c.governmentId] &&
          c.unlockedTechs.includes(GOVERNMENTS_BY_ID[c.governmentId]!.civic))) &&
        (c.governmentSince === undefined || Number.isSafeInteger(c.governmentSince)) &&
        (!c.activeTechId || TECHS_BY_ID[c.activeTechId]) &&
        (c.economicStanding === undefined || (Number.isFinite(c.economicStanding) && c.economicStanding >= 0)) &&
        (c.standingRate === undefined || (Number.isFinite(c.standingRate) && c.standingRate >= 0)) &&
        (c.festivalsHosted === undefined || (Number.isSafeInteger(c.festivalsHosted) && c.festivalsHosted >= 0)) &&
        (c.achievements === undefined || (Array.isArray(c.achievements) &&
          c.achievements.every(id => BALANCE.culture.achievements.some(a => a.id === id)))) &&
        (c.spyReadyTurn === undefined || (Number.isSafeInteger(c.spyReadyTurn) && c.spyReadyTurn >= 0)) &&
        Number.isFinite(c.techProgress) &&
        (c.researchBoosts === undefined || (c.researchBoosts !== null && typeof c.researchBoosts === 'object' &&
          !Array.isArray(c.researchBoosts) && Object.entries(c.researchBoosts).every(([id, points]) =>
            Object.hasOwn(TECHS_BY_ID, id) && Number.isSafeInteger(points) && points > 0))) &&
        Array.isArray(c.spaceshipModules) && c.spaceshipModules.every(id => BUILDINGS_BY_ID[id]?.kind === 'module') &&
        (c.arrivalTurn === undefined || Number.isSafeInteger(c.arrivalTurn)) &&
        Array.isArray(c.visibleBitset) &&
        Array.isArray(c.exploredBitset) &&
        Number.isFinite(c.gold),
    ) ||
    !saved.map.tiles.every(
      (t, i) =>
        t &&
        t.x === i % saved.map.width &&
        t.y === Math.floor(i / saved.map.width) &&
        TERRAIN_BY_ID[t.terrain] &&
        (t.campSpawnTurn === undefined || (t.hasBarbarianCamp && Number.isSafeInteger(t.campSpawnTurn) &&
          t.campSpawnTurn >= 0 && t.campSpawnTurn <= saved.turn)) &&
        (t.siteDefenseHp === undefined || (Number.isSafeInteger(t.siteDefenseHp) && t.siteDefenseHp >= 0 &&
          t.siteDefenseHp <= SITE_DEFENSES[t.hasBarbarianCamp ? 'camp' : 'city'].hp)) &&
        (t.hasVillage === undefined || typeof t.hasVillage === 'boolean') &&
        (t.improvement === undefined || Object.hasOwn(IMPROVEMENTS_BY_ID, t.improvement)) &&
        (!t.resource || RESOURCES_BY_ID[t.resource]) &&
        (!t.ownerCivId || owners.has(t.ownerCivId)),
    ) ||
    !Object.entries(saved.units).every(
      ([id, u]) =>
        validActor(u) &&
        id === u.id &&
        UNITS_BY_ID[u.typeId] &&
        Number.isFinite(u.movesLeft) &&
        (u.skippedMoves === undefined || (Number.isFinite(u.skippedMoves) && u.skippedMoves > 0 && u.movesLeft === 0)) &&
        (u.autoExplore === undefined || (u.autoExplore === true && UNITS_BY_ID[u.typeId]!.canAutoExplore &&
          !u.fortified && !u.resting && !u.transportId && !u.march)) &&
        (u.march === undefined || (u.march && !u.transportId && !u.resting && !u.fortified &&
          (u.march.group === undefined || (typeof u.march.group === 'string' && u.march.group.length > 0)) &&
          validMarchPath(saved, u.pos, u.march.path))) &&
        (u.resting === undefined || typeof u.resting === 'boolean') &&
        (!u.resting || (!u.transportId && !u.fortified && u.hp < u.maxHp)) &&
        Number.isFinite(u.hp) &&
        u.hp > 0 &&
        Number.isFinite(u.maxHp) &&
        u.hp <= u.maxHp &&
        Array.isArray(u.cargoUnitIds) &&
        new Set(u.cargoUnitIds).size === u.cargoUnitIds.length &&
        u.cargoUnitIds.length <= (UNITS_BY_ID[u.typeId]!.cargoCapacity ?? 0) &&
        u.cargoUnitIds.every((id) => saved.units[id]?.transportId === u.id) &&
        (!u.transportId ||
          (saved.units[u.transportId]?.cargoUnitIds.includes(u.id) &&
            saved.units[u.transportId]?.ownerCivId === u.ownerCivId &&
            saved.units[u.transportId]?.pos.x === u.pos.x &&
            saved.units[u.transportId]?.pos.y === u.pos.y &&
            UNITS_BY_ID[u.typeId]!.domain === 'land' &&
            u.movesLeft === 0)),
    ) ||
    !Object.entries(saved.cities).every(
      ([id, c]) =>
        validActor(c) &&
        id === c.id &&
        typeof c.name === 'string' && typeof c.isCapital === 'boolean' &&
        ['balanced', 'food', 'production', 'trade'].includes(c.focus) &&
        Number.isFinite(c.cultureTotal) && Number.isFinite(c.loyalty) && c.loyalty >= 0 && c.loyalty <= 100 &&
        (c.wonders === undefined || (Array.isArray(c.wonders) && c.wonders.every(w => typeof w === 'string'))) &&
        (c.spyAlertUntil === undefined || (Number.isSafeInteger(c.spyAlertUntil) && c.spyAlertUntil >= 0)) &&
        Number.isFinite(c.productionProgress) &&
        Number.isFinite(c.foodProgress) &&
        Number.isSafeInteger(c.population) &&
        c.population > 0 &&
        (c.seenBy === undefined || (Array.isArray(c.seenBy) && c.seenBy.every(id => owners.has(id)))) &&
        (c.caravans === undefined || (Number.isSafeInteger(c.caravans) && c.caravans >= 0)) &&
        (c.tradeRoutes === undefined || (Array.isArray(c.tradeRoutes) && c.tradeRoutes.length <= (c.caravans ?? 0) &&
          new Set(c.tradeRoutes.map(r => r?.destinationId)).size === c.tradeRoutes.length &&
          c.tradeRoutes.every(r => {
            const dest = r && saved.cities[r.destinationId];
            if (!dest || (r.buildingRail !== undefined && typeof r.buildingRail !== 'boolean') || dest.id === id || r.originOwner !== c.ownerCivId || r.partnerId !== dest.ownerCivId ||
              !Array.isArray(r.path) || r.path.length < 2 || r.path.length > CARAVANS.range + 1 ||
              !Number.isInteger(r.step) || r.step < 0 || r.step >= (r.path.length-1)*2 ||
              r.path[0] !== getTileIndex(c.pos.x,c.pos.y,saved.map.width) ||
              r.path.at(-1) !== getTileIndex(dest.pos.x,dest.pos.y,saved.map.width)) return false;
            return new Set(r.path).size === r.path.length && r.path.every((n,i) =>
              Number.isInteger(n) && n >= 0 && n < saved.map.tiles.length &&
              TERRAIN_BY_ID[saved.map.tiles[n]!.terrain]?.domain === 'land' &&
              (!i || chebyshevDistance(saved.map.tiles[n]!,saved.map.tiles[r.path[i-1]!]!,saved.map.width) === 1));
          }))) &&
        Array.isArray(c.lockedTiles) &&
        (c.pendingImprovements === undefined || (Number.isSafeInteger(c.pendingImprovements) && c.pendingImprovements >= 0)) &&
        c.lockedTiles.every(p => p && Number.isInteger(p.x) && p.x >= 0 && p.x < saved.map.width &&
          Number.isInteger(p.y) && p.y >= 0 && p.y < saved.map.height) &&
        Array.isArray(c.buildings) &&
        c.buildings.every((id) => Object.hasOwn(BUILDINGS_BY_ID, id)) &&
        Array.isArray(c.productionQueue) &&
        c.productionQueue.every(validProductionOrder) &&
        (c.lastCompletedProduction === undefined || (validProductionOrder(c.lastCompletedProduction) &&
          Number.isSafeInteger(c.lastCompletedProduction.turn) && c.lastCompletedProduction.turn >= 1 &&
          c.lastCompletedProduction.turn <= saved.turn)),
    )
  )
    throw new Error('Invalid game data');
  const marches = new Map<string, string>();
  for (const unit of Object.values(saved.units)) {
    if (!unit.march?.group) continue;
    const formation = JSON.stringify([unit.ownerCivId, UNITS_BY_ID[unit.typeId]!.domain, unit.pos.x, unit.pos.y,
      unit.march.path.map(p => [p.x, p.y])]);
    const previous = marches.get(unit.march.group);
    if (previous && previous !== formation) throw new Error('Invalid group movement order');
    marches.set(unit.march.group, formation);
  }
  if (saved.version === 2) {
    if (
      !saved.diplomacy ||
      !Object.entries(saved.diplomacy).every(
        ([key,pair]) =>
          pair &&
          ['peace', 'war', 'alliance'].includes(pair.status) &&
          (pair.warAim === undefined || (pair.status === 'war' && !!pair.aggressor && owners.has(pair.aggressor) &&
            key.split('/').includes(pair.aggressor) && validWarAim(pair.warAim))) &&
          [pair.friendshipUntil, pair.denouncedUntil].every(t => t === undefined || (Number.isSafeInteger(t) && t >= 0)) &&
          (pair.warReactions === undefined || (Array.isArray(pair.warReactions) && pair.warReactions.every(r =>
            r && owners.has(r.aggressor) && owners.has(r.victim) && Number.isInteger(r.change) && r.change >= -4 && r.change <= 2 &&
            Number.isSafeInteger(r.until) && r.until >= 0))) &&
          (pair.delegations === undefined || (Array.isArray(pair.delegations) && pair.delegations.every(id => owners.has(id)))) &&
          (pair.caughtSpiesUntil === undefined || (pair.caughtSpiesUntil !== null && typeof pair.caughtSpiesUntil === 'object' &&
            !Array.isArray(pair.caughtSpiesUntil) && Object.entries(pair.caughtSpiesUntil).every(([id, until]) =>
              owners.has(id) && Number.isSafeInteger(until) && until >= 0))) &&
          (pair.giftTurns === undefined || (pair.giftTurns !== null && typeof pair.giftTurns === 'object' &&
            !Array.isArray(pair.giftTurns) && Object.entries(pair.giftTurns).every(([id, turn]) =>
              owners.has(id) && Number.isSafeInteger(turn) && turn >= 0 && turn <= saved.turn))) &&
          (pair.branches === undefined || (pair.branches !== null && typeof pair.branches === 'object' &&
            !Array.isArray(pair.branches) && Object.entries(pair.branches).every(([id, b]) =>
              owners.has(id) && b && (b.status === 'open' || b.status === 'opening') &&
              (b.readyTurn === undefined || (Number.isSafeInteger(b.readyTurn) && b.readyTurn >= 0)) &&
              (b.delayTotal === undefined || (Number.isSafeInteger(b.delayTotal) && b.delayTotal >= 0))))) &&
          (pair.branchExpelledUntil === undefined || (pair.branchExpelledUntil !== null && typeof pair.branchExpelledUntil === 'object' &&
            !Array.isArray(pair.branchExpelledUntil) && Object.entries(pair.branchExpelledUntil).every(([id, until]) =>
              owners.has(id) && Number.isSafeInteger(until) && until >= 0))) &&
          Array.isArray(pair.deals) &&
          pair.deals.every(
            (d) =>
              d &&
              owners.has(d.seller) &&
              owners.has(d.buyer) &&
              d.seller !== d.buyer &&
              RESOURCES_BY_ID[d.resource] &&
              Number.isSafeInteger(d.expires),
          ),
      )
    )
      throw new Error('Invalid diplomacy data');
  }
  const beached = Object.values(saved.units).filter(u => UNITS_BY_ID[u.typeId]!.domain === 'naval' &&
    TERRAIN_BY_ID[saved.map.tiles[getTileIndex(u.pos.x, u.pos.y, saved.map.width)]!.terrain]!.domain !== 'naval');
  // Older saves have valid local sight but lack the city charts for treaties already signed.
  const missingCharts: { civIndex: number; tile: number }[] = [];
  if (saved.version === 2) for (const city of Object.values(saved.cities)) {
    const tile = getTileIndex(city.pos.x, city.pos.y, saved.map.width);
    for (const [civIndex, civ] of saved.civs.entries()) {
      const pair = saved.diplomacy[pairKey(civ.id, city.ownerCivId)];
      if (pair && sharesCityLocations(pair, saved.turn) && !hasBit(civ.visibleBitset, tile))
        missingCharts.push({ civIndex, tile });
    }
  }
  // Keep existing voyages and Medieval Navigation research playable across the ocean rules change.
  const oceanCrews = new Set(Object.values(saved.units).filter(u => UNITS_BY_ID[u.typeId]!.domain === 'naval' &&
    saved.map.tiles[getTileIndex(u.pos.x, u.pos.y, saved.map.width)]!.terrain === 'ocean').map(u => u.ownerCivId));
  const legacyNavigators = saved.civs.filter(c => !c.unlockedTechs.includes('celestial_navigation') &&
    (oceanCrews.has(c.id) || c.unlockedTechs.includes('navigation') || c.activeTechId === 'navigation'));
  // Older saves counted one copy even when a connected deposit had the matching improvement.
  const supplyUpdates = saved.civs.flatMap((civ, index) => {
    const deposits = saved.map.tiles.filter(t => t.ownerCivId === civ.id && t.connectedResource && t.resource);
    const improved = new Set(deposits.filter(t => depositCopies(t) > 1).map(t => t.resource!));
    return [...improved].flatMap(resource => {
      const total = deposits.reduce((sum, t) => sum + (t.resource === resource ? depositCopies(t) : 0), 0);
      return total === civ.resources?.[resource] ? [] : [{index, resource, total}];
    });
  });
  if (saved.sharedSeats !== undefined && (!Number.isInteger(saved.sharedSeats) || saved.sharedSeats < 2 || saved.sharedSeats > saved.civs.length)) {
    throw new Error('Cannot restore game: invalid sharedSeats');
  }
  if (
    saved.pendingOffers !== undefined &&
    (!Array.isArray(saved.pendingOffers) ||
      new Set(saved.pendingOffers.map((o) => o?.id)).size !== saved.pendingOffers.length ||
      saved.pendingOffers.some(
        (o) =>
          !o ||
          typeof o.id !== 'string' ||
          !owners.has(o.fromCivId) ||
          !owners.has(o.toCivId) ||
          o.fromCivId === o.toCivId ||
          ((o.settleAim !== undefined || o.aim !== undefined) &&
            (o.kind !== 'peace' || o.settleAim !== true || !o.aim || !validWarAim(o.aim) || o.terms !== undefined)) ||
          (o.motive !== undefined && (o.kind !== 'tribute' || o.motive !== 'tribute-leverage')) ||
          !['peace', 'friendship', 'alliance', 'trade', 'tribute'].includes(o.kind) ||
          !Number.isSafeInteger(o.expiresTurn) ||
          (o.kind === 'trade' &&
            (!o.terms ||
              !o.terms.offer ||
              !o.terms.request ||
              !Array.isArray(o.terms.offer.resources) ||
              !Array.isArray(o.terms.request.resources) ||
              new Set(o.terms.offer.resources).size !== o.terms.offer.resources.length ||
              new Set(o.terms.request.resources).size !== o.terms.request.resources.length ||
              o.terms.offer.resources.some((r) => !Object.hasOwn(RESOURCES_BY_ID, r) || RESOURCES_BY_ID[r]!.category === 'bonus') ||
              o.terms.request.resources.some((r) => !Object.hasOwn(RESOURCES_BY_ID, r) || RESOURCES_BY_ID[r]!.category === 'bonus') ||
              !Number.isSafeInteger(o.terms.offer.gold) ||
              o.terms.offer.gold < 0 ||
              !Number.isSafeInteger(o.terms.request.gold) ||
              o.terms.request.gold < 0 ||
              (o.terms.offer.gold > 0 && o.terms.request.gold > 0))) ||
          (o.kind === 'tribute' &&
            (!o.terms ||
              !o.terms.offer ||
              !o.terms.request ||
              o.terms.offer.gold !== 0 ||
              !Array.isArray(o.terms.offer.resources) ||
              o.terms.offer.resources.length > 0 ||
              !Array.isArray(o.terms.request.resources) ||
              o.terms.request.resources.length > 0 ||
              !Number.isSafeInteger(o.terms.request.gold) ||
              o.terms.request.gold < 1)),
      ))
  ) {
    throw new Error('Cannot restore game: invalid pendingOffers');
  }
  const state = structuredClone(saved);
  const needsLegacyEconomicMigration = saved.civs.some(c =>
    'investedGold' in c || (saved.turn > 1 && c.templateId !== 'barbarians' && c.economicStanding === undefined)) ||
    Object.values(saved.cities).some(c => 'bankTurns' in c || 'bankDelayTotal' in c);
  if (saved.version === 2 && !needsLegacyEconomicMigration && !supplyUpdates.length && !legacyNavigators.length && !missingCharts.length && !beached.length && !saved.civs.some(c => 'scienceRate' in c || isEliminated(saved, c))) return state;
  if (needsLegacyEconomicMigration) {
    for (const civ of state.civs) {
      if (civ.templateId !== 'barbarians' && civ.economicStanding === undefined) {
        const legacyInvested = Number((civ as unknown as { investedGold?: number }).investedGold ?? 0);
        civ.economicStanding = Math.min(
          BALANCE.standing.target,
          Math.floor(((civ.gold + legacyInvested) / 15000) * BALANCE.standing.target),
        );
      }
      Reflect.deleteProperty(civ, 'investedGold');
    }
    for (const city of Object.values(state.cities)) {
      Reflect.deleteProperty(city, 'bankTurns');
      Reflect.deleteProperty(city, 'bankDelayTotal');
    }
  }
  for (const {index, resource, total} of supplyUpdates) (state.civs[index]!.resources ??= {})[resource] = total;
  for (const civ of legacyNavigators) state.civs.find(c => c.id === civ.id)!.unlockedTechs.push('celestial_navigation');
  for (const {civIndex, tile} of missingCharts) {
    setBit(state.civs[civIndex]!.visibleBitset, tile);
    setBit(state.civs[civIndex]!.exploredBitset, tile);
  }
  for (const civ of state.civs) Reflect.deleteProperty(civ, 'scienceRate');
  if (state.version === 1) {
    state.version = 2;
    state.diplomacy ??= {};
    rebuildBorders(state);
    for (const civ of state.civs) recomputeVisibility(state, civ.id);
    updateContacts(state);
  }
  for (const civ of state.civs) {
    if (isEliminated(state, civ)) {
      removeDefeatedForces(state, civ);
      recomputeVisibility(state, civ.id);
    }
  }
  const relocated = new Set<string>();
  for (const { id } of beached) {
    const ship = state.units[id];
    if (!ship) continue; // Its owner was eliminated.
    const civ = state.civs.find(c => c.id === ship.ownerCivId)!;
    const water = findShipLaunch(state, ship.pos, UNITS_BY_ID[ship.typeId]!, civ, true);
    if (!water) throw new Error('Cannot restore ship: no navigable water is available');
    ship.pos = water;
    delete ship.march;
    for (const passenger of ship.cargoUnitIds) state.units[passenger]!.pos = { ...water };
    relocated.add(civ.id);
  }
  for (const id of relocated) recomputeVisibility(state, id);
  if (relocated.size) updateContacts(state);
  return state;
}
