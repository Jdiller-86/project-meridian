import {
  applyCommand, runAiTurn, MODULES, CULTURAL_TARGET,
  createInitialGameState,
  getTileIndex,
  gridToIso,
  TILE_W,
  TILE_H,
  wrapX,
  foodToGrow,
  getTileVisibility,
  pairKey,
  rebuildBorders,
  recomputeVisibility,
  setBit,
  updateContacts,
} from '@meridian/sim-core';
import { CIVS_BY_ID, TECHS_BY_ID, VICTORY_STAGES } from '@meridian/content';
import { saveGameState } from '../src/storage/saveStore.ts';
export { TECHS_BY_ID } from '@meridian/content';
export { applyCommand } from '@meridian/sim-core';

/** Marks every victory stage earned, so a staged save is not paid stage rewards it was not built around. */
export function earnAllStages(civ) {
  civ.victoryStages = Object.values(VICTORY_STAGES).flat().map(s => s.id);
}

// Compare the rendered map with a second frame in which only the ground is hidden.
// Everything drawn on unexplored parchment must be identical in both frames.
export async function checkTerrainFootprint(seed = 2026) {
  const { IsoMapView } = await import('../src/renderer/IsoMapView.ts');
  const state = createInitialGameState(seed, 36, 36, 6, 'rome', 'Prince');
  const player = state.civs.find(c => c.isHuman);
  for (const tile of state.map.tiles) {
    if (tile.y > 11 || (tile.x > 8 && tile.x < 30)) continue;
    setBit(player.exploredBitset, tile.y * 36 + tile.x);
    setBit(player.visibleBitset, tile.y * 36 + tile.x);
  }
  const view = await IsoMapView.create(document.getElementById('app'), state);
  const { app, world } = view;
  app.ticker.stop();
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  ctx.canvas.width = app.canvas.width;
  ctx.canvas.height = app.canvas.height;
  const capture = () => {
    app.render();
    ctx.drawImage(app.canvas, 0, 0);
    return ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height).data;
  };
  const frames = [];
  for (const [column, zoom, effects] of [[1, .94, true], [-2, .8, false], [0, 1.2, false], [2, .94, true]]) {
    view.camera.zoom = zoom;
    const { sx, sy } = gridToIso(column + .5, 11.5);
    world.scale.set(zoom);
    world.position.set(app.screen.width / 2 - sx * zoom, app.screen.height / 2 - sy * zoom);
    view.setEffects(effects);
    view.renderVisibleWindow(true);
    view.updateAmbientAndTweens();
    app.render();
    world.x += 3;
    if (!frames.length) capture(); // Warm Chrome's canvas readback before comparing frames.
    const on = capture();
    view.groundLayer.visible = false;
    const off = capture();
    view.groundLayer.visible = true;
    let parchment = 0, leaks = 0, painted = 0;
    for (let py = 8; py < app.screen.height; py += 8) {
      for (let px = 8; px < app.screen.width; px += 8) {
        const wx = (px - world.x) / zoom, wy = (py - world.y) / zoom;
        const x = wx / TILE_W + wy / TILE_H, y = wy / TILE_H - wx / TILE_W;
        if (y < 0 || y >= 36 || Math.abs(x - Math.round(x)) < .05 || Math.abs(y - Math.round(y)) < .05) continue;
        const gx = wrapX(Math.floor(x), 36);
        const scale = app.renderer.resolution;
        const i = (Math.floor(py * scale) * app.canvas.width + Math.floor(px * scale)) * 4;
        const changed = [0, 1, 2].some(c => Math.abs(on[i+c] - off[i+c]) > 4);
        if (getTileVisibility(player, gx, Math.floor(y), 36) === 'UNEXPLORED') {
          parchment++;
          if (changed) leaks++;
        } else if (changed) painted++;
      }
    }
    frames.push({ parchment, leaks, painted, masksMatch: view.cloudMask.visible === view.atmosphere.cloudLayer.visible &&
      view.sea.clip.visible === view.sea.visible });
  }
  return { renderer: app.renderer.name, frames };
}

// Paint an opaque environmental foreground directly behind the Greek starting stack.
export async function unitMarkerScene() {
  const { Graphics } = await import('pixi.js');
  const { IsoMapView } = await import('../src/renderer/IsoMapView.ts');
  const state = createInitialGameState(2026, 36, 36, 2, 'greece', 'Prince', {worldType: 'Frontier', startingForces: 'Established'});
  const human = state.civs.find(c => c.isHuman);
  const unit = Object.values(state.units).find(u => u.ownerCivId === human.id && u.typeId === 'warrior');
  const host = document.getElementById('app');
  document.getElementById('start-menu').hidden = true;
  const view = await IsoMapView.create(host, state);
  view.app.ticker.stop();
  view.setSelectedUnit(unit.id);
  const foreground = new Graphics().rect(-6000, -6000, 12000, 12000).fill(0xff00ff);
  view.atmosphere.visible = true;
  view.atmosphere.addChild(foreground);
  return zoom => {
    view.camera.zoom = view.camera.targetZoom = zoom;
    view.panToTile(unit.pos.x, unit.pos.y);
    view.camera.tick(10, true);
    view.world.position.set(view.camera.x, view.camera.y);
    view.world.scale.set(zoom);
    view.renderVisibleWindow(true);
    view.app.render();
    const badge = view.visibleUnits.find(e => e.unit.id === unit.id).badge;
    const { x, y, width, height } = badge.getBounds();
    return { x: Math.ceil(x + 4), y: Math.ceil(y + 4), width: Math.floor(width - 8), height: Math.floor(height - 8) };
  };
}

export async function shipWaterlineScene() {
  const { IsoMapView } = await import('../src/renderer/IsoMapView.ts');
  const state = createInitialGameState(2026, 28, 28, 2, 'rome', 'Prince', {worldType:'Frontier', startingForces:'Established'});
  const player = state.civs.find(c => c.isHuman);
  const sample = Object.values(state.units).find(u => u.ownerCivId === player.id);
  state.cities = {};
  state.units = {};
  player.visibleBitset.fill(-1);
  player.exploredBitset.fill(-1);
  for (const tile of state.map.tiles) {
    Object.assign(tile, {terrain: tile.x < 14 ? 'coast' : 'ocean', resource: null, ownerCivId: null, ownerCityId: null,
      improvement: undefined, hasRoad: false, hasRuins: false, hasVillage: false, hasBarbarianCamp: false});
  }
  for (const [i, typeId] of ['galley', 'caravel', 'cruiser'].entries()) {
    state.units[typeId] = { ...sample, id: typeId, typeId, pos: {x:13+i, y:15-i}, movesLeft:0 };
  }
  const view = await IsoMapView.create(document.getElementById('app'), state);
  document.getElementById('start-menu').hidden = true;
  view.app.ticker.stop();
  view.camera.zoom = view.camera.targetZoom = 1.8;
  view.panToTile(14,14);
  view.camera.tick(10,true);
  view.world.position.set(view.camera.x,view.camera.y);
  view.world.scale.set(view.camera.zoom);
  view.unitFacing.set('galley','ne');
  view.setSelectedUnit('galley');
  view.renderVisibleWindow(true);
  view.updateAmbientAndTweens();
  view.app.render();
  function pixels(texture) {
    const {frame, trim, orig} = texture;
    const canvas = document.createElement('canvas');
    canvas.width = orig.width;
    canvas.height = orig.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(texture.source.resource, frame.x, frame.y, frame.width, frame.height,
      trim?.x ?? 0, trim?.y ?? 0, frame.width, frame.height);
    return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  }
  const waterlines = [];
  for (const ship of Object.values(state.units)) for (const isArmy of [false, true]) {
    const poses = ship.typeId === 'galley' ? ['idle', 'move', 'attack'] : ['idle'];
    const directions = ship.typeId === 'galley' ? ['ne', 'nw', 'se', 'sw'] : ['ne'];
    for (const pose of poses) for (const dir of directions) {
      const key = pose + '_' + dir + '.png';
      const original = isArmy ? view.armySheet.textures[ship.typeId + '_' + key] : view.unitSheets[ship.typeId].textures[key];
      const before = pixels(original);
      const after = pixels(view.unitFrame({...ship, isArmy}, pose, dir));
      let lostInk = 0, water = 0;
      for (let i = 3; i < before.length; i += 4) {
        if (before[i] > 220 && after[i] < before[i] - 1) lostInk++;
        if (before[i] === 0 && after[i] > 48) water++;
      }
      waterlines.push({ frame: [ship.typeId, isArmy, pose, dir].join('/'), lostInk, water });
    }
  }
  const galley = view.visibleUnits.find(({unit}) => unit.id === 'galley');
  const painting = view.unitSheets.galley.textures['idle_ne.png'];
  const firstInk = pixels(painting).findIndex((value, i) => i % 4 === 3 && value > 32);
  const mastY = Math.floor(firstInk / (4 * painting.orig.width));
  const mast = galley.sprite.toGlobal({x: 0, y: mastY - painting.orig.height * galley.sprite.anchor.y});
  return {
    ring: view.selectionRing.visible,
    waterlines,
    badgeGap: mast.y - galley.badge.getBounds().bottom,
    ships: view.visibleUnits.map(({unit, footing, sprite, footY}) => ({
      type: unit.typeId, onSurface: sprite.y === footY, groundMarker: footing.children.some(child => child.visible),
    })),
  };
}

export async function birdYieldScene() {
  const { IsoMapView } = await import('../src/renderer/IsoMapView.ts');
  const { Rectangle } = await import('pixi.js');
  const state = createInitialGameState(2026, 28, 28, 2, 'rome', 'Prince');
  const player = state.civs.find(c => c.isHuman);
  player.visibleBitset.fill(-1);
  player.exploredBitset.fill(-1);
  const tile = state.map.tiles[14 * state.map.width + 14];
  Object.assign(tile, {terrain:'ocean', resource:null, improvement:undefined});
  const view = await IsoMapView.create(document.getElementById('app'), state);
  view.app.ticker.stop();
  view.panToTile(14,14);
  view.camera.tick(10,true);
  view.world.position.set(view.camera.x, view.camera.y);
  view.setYields(true);
  view.renderVisibleWindow(true);
  view.setEffects(true);
  view.updateAmbientAndTweens();
  const {sx, sy} = gridToIso(14,14);
  const ambient = view.atmosphere;
  const viewport = {left:sx-200, top:sy-100, width:400, height:200};
  ambient.nextFlock = 0;
  ambient.land.push({x:sx,y:sy});
  const advance = seconds => ambient.tick(seconds, false, viewport, state, view.roadArt);
  advance(0);
  const bird = ambient.flock[0].bird;
  advance((sx - bird.x) / ambient.vx);
  ambient.flockOrigin.y += sy + TILE_H * .69 - bird.y;
  advance(0);
  const center = view.world.toGlobal(bird.position);
  const frame = new Rectangle(Math.floor(center.x)-10, Math.floor(center.y)-10, 20, 20);
  const read = () => view.app.renderer.extract.pixels({target:view.app.stage,frame,resolution:1}).pixels;
  const actual = read();
  // Render both possible orders with the same pose, texture, and coin.
  bird.parent.zIndex = view.yields.zIndex + 1;
  const above = read();
  bird.parent.zIndex = view.yields.zIndex - 1;
  const below = read();
  return {matchesAbove:actual.every((value,i) => value === above[i]),
    overlap:above.filter((value,i) => Math.abs(value - below[i]) > 8).length};
}

// Capture one tile and its shared edges in the production renderer, with and
// without its road. Keep the terrain and canopy identical between captures.
export async function roadSurfaceScene() {
  const { IsoMapView } = await import('../src/renderer/IsoMapView.ts');
  const { Rectangle } = await import('pixi.js');
  const state = createInitialGameState(2026, 28, 28, 2, 'rome', 'Prince', {worldType: 'Frontier', startingForces: 'Established'});
  state.cities = {};
  state.units = {};
  const player = state.civs.find(c => c.isHuman);
  player.visibleBitset.fill(-1);
  player.exploredBitset.fill(-1);
  for (const t of state.map.tiles) {
    t.terrain = 'grassland';
    for (const key of ['hasRoad', 'roadLinks', 'hasRuins', 'hasBarbarianCamp', 'ownerCivId', 'resource']) delete t[key];
  }
  const at = (x, y) => state.map.tiles[y * state.map.width + x];
  for (let y = 11; y <= 15; y++) for (let x = 11; x <= 15; x++) {
    at(x, y).hasRoad = true;
    at(x, y).roadLinks = 255;
  }
  const view = await IsoMapView.create(document.getElementById('app'), state);
  view.app.ticker.stop();
  view.setEffects(false);
  view.panToTile(13, 13);
  view.camera.tick(10, true);
  view.world.position.set(view.camera.x, view.camera.y);
  const frame = new Rectangle(view.app.screen.width / 2 - 72, view.app.screen.height / 2 - 40, 144, 80);
  const read = () => view.app.renderer.extract.pixels({ target: view.app.stage, frame, resolution: 1 }).pixels;
  return (terrain, links) => {
    const tile = at(13, 13);
    tile.terrain = terrain;
    tile.roadLinks = links;
    tile.resource = terrain === 'forest' ? 'spices' : undefined;
    view.renderVisibleWindow(true);
    view.app.render();
    const on = read();
    view.roadArt.visible = false;
    const off = read();
    view.roadArt.visible = true;
    const changed = (x, y) => {
      const i = 4 * ((40 + y) * 144 + 72 + x);
      return [0, 1, 2].some(k => Math.abs(on[i+k] - off[i+k]) > 8);
    };
    let ink = 0;
    for (let y = -30; y <= 30; y++) for (let x = -60; x <= 60; x++) {
      if (Math.abs(x) + 2*Math.abs(y) < 60 && changed(x, y)) ink++;
    }
    const center = 13 * state.map.width + 13;
    const paired = [[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1],[0,-1],[1,-1]].every(([dx, dy], dir) => {
      const from = view.roadArt.pointOnArm(center, dir, 0);
      const to = view.roadArt.pointOnArm(center + dy * state.map.width + dx, (dir + 4) % 8, 0);
      return from && to && from.x === to.x && from.y === to.y;
    });
    return { ink, paired, center: changed(0, 0), edges: [[32,16],[0,32],[-32,16],[-64,0],
      [-32,-16],[0,-32],[32,-16],[64,0]].map(([x,y]) =>
        [-1,0,1].every(d => changed(x + d * Math.sign(x), y + d * Math.sign(y)))) };
  };
}

// Compare the same surveyed landscape with and without its generated watercourses.
export async function riverScene(seed = 2026) {
  const { IsoMapView } = await import('../src/renderer/IsoMapView.ts');
  const state = createInitialGameState(seed, 32, 22, 2, 'rome', 'Prince', {worldType: 'Frontier', startingForces: 'Established'});
  const player = state.civs.find(c => c.isHuman);
  player.visibleBitset.fill(-1);
  player.exploredBitset.fill(-1);
  const rivers = state.map.tiles.filter(t => t.hasRiver);
  const middle = rivers[Math.floor(rivers.length / 2)];
  const view = await IsoMapView.create(document.getElementById('app'), state);
  view.app.ticker.stop();
  view.setEffects(false);
  view.panToTile(middle.x, middle.y);
  view.camera.tick(10, true);
  view.world.position.set(view.camera.x, view.camera.y);
  view.renderVisibleWindow(true);
  view.app.render();
  const read = () => view.app.renderer.extract.pixels({ target: view.app.stage, resolution: 1 }).pixels;
  const on = read();
  for (const tile of rivers) tile.hasRiver = false;
  view.renderVisibleWindow(true);
  view.app.render();
  const off = read();
  let ink = 0;
  for (let i = 0; i < on.length; i += 4)
    if ([0, 1, 2].some(k => Math.abs(on[i + k] - off[i + k]) > 8)) ink++;
  return { rivers: rivers.length, ink };
}

// Play every seat through the simulation so counsel reflects an actual midgame economy and wars.
export async function prepareCouncilCampaign() {
  let state = createInitialGameState(2026, 24, 20, 3, 'rome', 'Prince', {worldType:'Frontier', startingForces:'Established'});
  const humanId = state.civs.find(c => c.isHuman).id;
  while (!state.winner && (state.turn < 40 || state.civs[state.activeCivIndex].id !== humanId)) {
    state = runAiTurn(state).nextState;
  }
  await saveGameState('autosave', state);
  return state.turn;
}

// These saves live only in the audit browser's isolated IndexedDB.
export async function prepareScene(scene) {
  let state = createInitialGameState(2026, 44, 28, 6, ['foreign-standards', 'war-dispatch'].includes(scene) ? 'greece' : 'rome', 'Prince', {worldType: 'Frontier', startingForces: 'Established'});
  const human = state.civs.find((c) => c.isHuman);
  const home = Object.values(state.cities).find((c) => c.ownerCivId === human.id);
  human.activeTechId = 'pottery';
  home.productionQueue = [{ kind: 'unit', id: 'warrior' }];
  const rival = state.civs.find((c) => !c.isHuman && c.templateId !== 'barbarians');
  if (scene === 'supply-interruption') {
    state.turn = 65;
    const merchant = state.civs.find(c => c !== human && c !== rival && c.templateId !== 'barbarians');
    for (const civ of [human,merchant]) civ.unlockedTechs.push('iron_working');
    human.gold = 300;
    human.unlockedTechs.push('pottery');
    home.productionQueue = [{kind:'unit',id:'swordsman'}, {kind:'building',id:'granary'}];
    home.productionProgress = 12;
    for (const tile of state.map.tiles) if (tile.resource === 'iron') tile.resource = null;
    const deposit = state.map.tiles.find(t => t.ownerCityId === home.id &&
      (t.x !== home.pos.x || t.y !== home.pos.y) && ['grassland','hills','plains'].includes(t.terrain));
    Object.assign(deposit,{resource:'iron',terrain:'hills'});
    const soldier = Object.values(state.units).find(u => u.ownerCivId === rival.id && u.typeId === 'warrior');
    soldier.pos = {x:deposit.x,y:deposit.y};
    const sellerHome = Object.values(state.cities).find(c => c.ownerCivId === merchant.id);
    const source = state.map.tiles[getTileIndex(sellerHome.pos.x,sellerHome.pos.y,state.map.width)];
    Object.assign(source,{resource:'iron',terrain:'hills',improvement:'mine'});
    for (const other of [rival,merchant]) state.diplomacy[pairKey(human.id,other.id)] = {
      met:true, status:other === rival ? 'war' : 'peace', deals:[], contested:0,
    };
    rebuildBorders(state);
    for (const civ of state.civs) recomputeVisibility(state,civ.id);
    setBit(human.visibleBitset,getTileIndex(deposit.x,deposit.y,state.map.width));
    setBit(human.exploredBitset,getTileIndex(deposit.x,deposit.y,state.map.width));
  }
  if (scene === 'city-growth') home.foodProgress = foodToGrow(home.population);
  if (scene === 'seam-orders') {
    home.pos = { x: 0, y: 14 };
    const scout = Object.values(state.units).find(u => u.ownerCivId === human.id && u.typeId === 'warrior');
    scout.pos = { x: state.map.width - 1, y: 14 };
    state.units = { [scout.id]: scout };
    state.cities = { [home.id]: home };
    for (const [x, y] of [[43, 14], [0, 14], [0, 15]]) {
      state.map.tiles[getTileIndex(x, y, state.map.width)].terrain = 'grassland';
    }
    human.visibleBitset.fill(-1);
    human.exploredBitset.fill(-1);
    rebuildBorders(state);
  }
  if (scene === 'foreign-standards') {
    home.pos = { x: 20, y: 14 };
    const warriors = Object.values(state.units).filter(u => u.typeId === 'warrior');
    state.units = {};
    for (const [owner, x, y] of [['rome', 19, 15], ['egypt', 21, 13], ['barbarians', 22, 14]]) {
      const sample = warriors.find(u => u.ownerCivId === 'civ_' + owner) ?? warriors[0];
      const unit = { ...sample, id: owner + '-test', ownerCivId: 'civ_' + owner, pos: { x, y } };
      state.units[unit.id] = unit;
      state.map.tiles[getTileIndex(x, y, state.map.width)].terrain = 'grassland';
      if (owner !== 'barbarians') state.diplomacy[pairKey(human.id, unit.ownerCivId)] = {
        met: true, status: owner === 'rome' ? 'war' : 'peace', deals: [], contested: 0,
      };
    }
    human.exploredBitset.fill(-1);
    human.visibleBitset.fill(-1);
    // The barbarian is on a surveyed tile outside current sight.
    const fog = getTileIndex(22, 14, state.map.width);
    human.visibleBitset[fog >>> 5] &= ~(1 << (fog & 31));
    rebuildBorders(state);
  }
  if (scene === 'war-dispatch') {
    // Rome and Egypt can see the undefended Greek capital. Greece is approaching
    // a cultural victory, and both courts keep envoys at its court, so they know it.
    const warriors = Object.values(state.units).filter(u => u.typeId === 'warrior');
    state.units = {};
    state.turn = 90;
    human.techProgress = 24;
    human.culturalMilestones = CULTURAL_TARGET - 3;
    for (const other of state.civs.filter(c => c !== human && c.templateId !== 'barbarians')) {
      const hostile = ['rome', 'egypt'].includes(other.templateId);
      state.diplomacy[pairKey(human.id, other.id)] = {
        met: true, status: 'peace', treaty: !hostile, pastWarTurn: hostile ? state.turn - 10 : undefined,
        contested: 0, deals: [], ...(hostile && { delegations: [other.id] }),
        // Rome's grievance provokes war. Egypt remembers an honored pact and issues a warning first.
        ...(hostile && { memories: { [other.id]: [other.templateId === 'rome'
          ? { kind: 'refused_tribute', change: -2, until: state.turn + 20 }
          : { kind: 'honored_pact', change: 3, until: state.turn + 20 }] } }),
      };
      if (!hostile) continue;
      const capital = Object.values(state.cities).find(c => c.ownerCivId === other.id);
      const sample = warriors.find(u => u.ownerCivId === other.id) ?? warriors[0];
      for (let i = 0; i < 8; i++) {
        const id = other.templateId + '-legion-' + i;
        state.units[id] = { ...sample, id, typeId: 'swordsman', ownerCivId: other.id, pos: { ...capital.pos }, cargoUnitIds: [] };
      }
      const patrol = state.units[other.templateId + '-legion-0'];
      patrol.pos = {x:wrapX(home.pos.x + (other.templateId === 'rome' ? -2 : 2), state.map.width), y:home.pos.y};
      state.map.tiles[getTileIndex(patrol.pos.x, patrol.pos.y, state.map.width)].terrain = 'grassland';
    }
    for (const c of state.civs) recomputeVisibility(state, c.id);
  }
  if (scene === 'civic-discovery') {
    human.era = 2;
    human.unlockedTechs = [...new Set([...human.unlockedTechs, 'alphabet', 'writing', 'code_of_laws', 'currency', 'masonry', 'construction', 'university'])];
    human.lastGovernmentOffer = 'code_of_laws';
    human.activeTechId = 'monarchy';
    human.techProgress = TECHS_BY_ID.monarchy.cost - 1;
  }
  if (scene === 'discovery') {
    human.greatPersonCulture = 240;
    human.techProgress = 24;
    home.productionProgress = 100;
  }
  if (scene === 'unoccupied' || scene === 'plain') state.units = {};
  if (scene === 'actors' || scene === 'plain') {
    for (const tile of state.map.tiles) {
      delete tile.ownerCivId;
      delete tile.ownerCityId;
    }
  }
  if (scene === 'pass' || scene === 'open-pass') {
    home.pos = { x: 20, y: 15 };
    state.units = {};
    state.cities = { [home.id]: home };
    human.visibleBitset.fill(-1);
    human.exploredBitset.fill(-1);
    for (const tile of state.map.tiles) {
      const dx = tile.x - home.pos.x - 2,
        dy = tile.y - home.pos.y;
      tile.terrain =
        scene === 'pass' &&
        (tile.x !== home.pos.x || tile.y !== home.pos.y) &&
        Math.abs(dx) <= 3 &&
        Math.abs(dy) <= 3 &&
        dx !== 0
          ? 'mountain'
          : 'plains';
      for (const feature of [
        'hasRoad',
        'hasRuins',
        'hasBarbarianCamp',
        'hasRiver',
        'riverEdges',
        'roadLinks',
        'resource',
        'ownerCityId',
        'ownerCivId',
      ])
        delete tile[feature];
    }
  }
  if (scene === 'clouds') {
    home.pos = { x: 2, y: 8 };
    state.cities = { [home.id]: home };
    state.units = {};
    human.visibleBitset.fill(0);
    human.exploredBitset.fill(0);
    for (const [i, tile] of state.map.tiles.entries()) {
      // Sample the survey grid over plain ground, clear of resource art and old borders.
      tile.terrain = 'plains';
      tile.resource = null;
      tile.ownerCivId = tile.ownerCityId = null;
      tile.hasRuins = tile.hasBarbarianCamp = tile.hasRoad = tile.hasRailroad = false;
      if (tile.x >= 3) setBit(human.visibleBitset, i);
      if (tile.x >= 2) setBit(human.exploredBitset, i);
    }
  }
  if (scene === 'embassies' || scene === 'no-contacts') {
    state.diplomacy = {};
    if (scene === 'embassies') {
      human.gold = 90;
      human.resources = { iron: 2 };
      for (const [i, other] of state.civs.filter(c => c !== human && c.templateId !== 'barbarians').slice(0, 4).entries()) {
        other.gold = 60;
        other.resources = i === 0 ? {silk: 2} : {};
        state.diplomacy[pairKey(human.id, other.id)] = {
          met: true, contested: i === 1 ? 8 : 0, status: i === 2 ? 'war' : 'peace',
          // Courts refuse peace talks for the first turns of a war; this one has run long enough.
          ...(i === 2 ? {pastWarTurn: state.turn - 10} : {}),
          deals: i === 0 ? [{seller: other.id, buyer: human.id, resource: 'silk', gold: 8, expires: state.turn + 6}] : [],
        };
      }
    }
  }
  if (scene === 'orders' || scene === 'rest' || scene === 'council' || scene.startsWith('expedition-')) {
    if (scene === 'council') human.activeTechId = null;
    human.gold = 500;
    rival.gold = 500;
    rival.resources = { silk: 2 };
    state.diplomacy[pairKey(human.id, rival.id)] = {
      met: true,
      contested: 0,
      status: 'peace',
      deals: [],
    };
    home.loyalty = 65;
    home.loyaltyLoss = 5;
    home.productionProgress = 5;
    const base = Object.values(state.units).find(
      (u) => u.ownerCivId === human.id && u.typeId === 'warrior',
    );
    const units = ['warrior', 'warrior', 'warrior', 'galley', 'settler'].map((typeId, i) => {
      const pos = { x: home.pos.x + (i === 3 ? 1 : i === 4 ? 4 : 0), y: home.pos.y };
      state.map.tiles[getTileIndex(pos.x, pos.y, state.map.width)].terrain =
        i === 3 ? 'coast' : 'grassland';
      return { ...base, id: 'test-unit-' + i, typeId, pos, cargoUnitIds: [] };
    });
    if (scene === 'rest') units[2].hp = 1;
    const landing = state.map.tiles[getTileIndex(home.pos.x, home.pos.y + 1, state.map.width)];
    landing.terrain = 'grassland';
    landing.hasRoad = landing.hasRailroad = false;
    state.units = Object.fromEntries(units.map((u) => [u.id, u]));
    if (scene.startsWith('expedition-')) {
      const site = scene.slice('expedition-'.length);
      Object.assign(landing, { hasVillage: site === 'village', hasRuins: site === 'ruins', hasBarbarianCamp: site === 'camp' });
      state.rngState = site === 'village' ? 2 : 1;
      // The report is issued when the camp itself falls. A field guard screens it.
      if (site === 'camp') landing.siteDefenseHp = 1;
    }
    human.visibleBitset.fill(-1);
    human.exploredBitset.fill(-1);
  }
  if (['domination-ending','spaceflight-ending','cultural-ending'].includes(scene)) {
    if (scene === 'domination-ending') {
      for (const city of Object.values(state.cities)) city.ownerCivId = human.id;
    } else if (scene === 'spaceflight-ending') {
      human.spaceshipModules = [...MODULES];
      human.unlockedTechs.push('space_flight');
      human.arrivalTurn = state.turn;
    } else {
      home.wonders = ['united_nations'];
      human.culturalMilestones = CULTURAL_TARGET;
    }
    state = applyCommand(state,{type:'END_TURN',civId:human.id}).nextState;
  }
  if (scene === 'defeat' || scene === 'victory') {
    const winner = scene === 'defeat' ? rival : human;
    const bank = Object.values(state.cities).find(c => c.ownerCivId === winner.id && c.isCapital);
    bank.wonders = [...(bank.wonders ?? []),'world_bank'];
    winner.gold = 22140;
    if (scene === 'defeat') delete state.campaignRecord; // A finished campaign saved before history was recorded.
    state.turn = state.victoryTurn = 124;
    state.winner = {civId:winner.id,victoryType:'economic'};
  }
  if (scene === 'unit-cycle') {
    const warrior = Object.values(state.units).find(u => u.ownerCivId === human.id && u.typeId === 'warrior');
    state.units = Object.fromEntries([
      { ...warrior, id: 'rider', typeId: 'horseman', movesLeft: 2, pos: { x: 20, y: 14 } },
      { ...warrior, id: 'guard', fortified: true, pos: { x: 23, y: 14 } },
      { ...warrior, id: 'settler', typeId: 'settler', pos: { x: 25, y: 15 } },
    ].map(u => [u.id, u]));
    for (const tile of state.map.tiles) {
      if (tile.y === 14 && tile.x >= 20 && tile.x <= 23) {
        tile.terrain = 'grassland';
        tile.hasRuins = tile.hasBarbarianCamp = false;
        delete tile.hasRoad;
        delete tile.hasRailroad;
      }
    }
    human.visibleBitset.fill(-1);
    human.exploredBitset.fill(-1);
    updateContacts(state);
  }
  if (scene === 'frontier' || scene === 'coastal-frontier' || scene === 'uncharted-frontier') {
    const coastal = scene === 'coastal-frontier';
    home.pos = coastal ? { x: 20, y: 14 } : { x: 0, y: 1 };
    const second = {
      ...home,
      id: 'audit-second',
      name: 'Veii',
      isCapital: false,
      pos: coastal ? { x: 20, y: 17 } : { x: 3, y: 1 },
    };
    const other = Object.values(state.cities).find((c) => c.ownerCivId === rival.id);
    other.pos = coastal ? { x: 23, y: 14 } : { x: state.map.width - 3, y: 1 };
    state.cities = { [home.id]: home, [second.id]: second, [other.id]: other };
    state.units = {};
    for (const tile of state.map.tiles) {
      tile.terrain = ['forest', 'mountain', 'hills'][(tile.x + tile.y) % 3];
      if (coastal) {
        tile.terrain = tile.x > home.pos.x && tile.y > home.pos.y ? 'coast' : 'grassland';
        delete tile.resource;
        delete tile.hasRuins;
        delete tile.hasBarbarianCamp;
      }
    }
    human.exploredBitset.fill(-1);
    human.visibleBitset.fill(-1);
    rebuildBorders(state);
    if (scene === 'uncharted-frontier') {
      // The unknown tiles include the capital's own claim across the seam and unclaimed land.
      for (const [x, y] of [[-1, 1], [0, 2], [1, 3]]) {
        const i = getTileIndex(x, y, state.map.width);
        human.exploredBitset[i >>> 5] &= ~(1 << (i & 31));
        human.visibleBitset[i >>> 5] &= ~(1 << (i & 31));
      }
      // A surveyed tile outside current sight still has a known ownership boundary.
      const surveyed = getTileIndex(2, 3, state.map.width);
      human.visibleBitset[surveyed >>> 5] &= ~(1 << (surveyed & 31));
    }
  }
  await saveGameState('autosave', state);
  if (!['capital', 'frontier', 'coastal-frontier', 'uncharted-frontier', 'unoccupied'].includes(scene)) return;
  const boundary = [];
  // Walk geographic neighbors; derive the shared side from the two tile centers.
  for (const tile of state.map.tiles) {
    if (
      !tile.ownerCivId ||
      getTileVisibility(human, tile.x, tile.y, state.map.width) === 'UNEXPLORED'
    )
      continue;
    const w = state.map.width;
    const x = tile.x - home.pos.x;
    const y = tile.y - home.pos.y;
    const cx = innerWidth / 2 + (x - y) * 64;
    const cy = innerHeight / 2 + (x + y) * 32;
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const nx = tile.x + dx;
      const neighbor =
        tile.y + dy >= 0 && tile.y + dy < state.map.height ? state.map.tiles[getTileIndex(nx, tile.y + dy, w)] : undefined;
      const sameCity = neighbor?.ownerCityId === tile.ownerCityId;
      const unknown = neighbor && getTileVisibility(human, nx, neighbor.y, w) === 'UNEXPLORED';
      const civ = state.civs.find((c) => c.id === tile.ownerCivId);
      const internal = neighbor?.ownerCivId === tile.ownerCivId;
      const shared = neighbor?.ownerCivId && !internal;
      const signX = dx - dy,
        signY = dx + dy;
      for (let step = -9; step <= 9; step++) {
        // Sample the middle of an unknown-facing side, away from any joining border.
        if (unknown && step !== 0) continue;
        const t = step / 10;
        const inset = shared ? 1.25 : 0;
        const px = cx + signX * 32 * (1 + t) - (signX * inset) / Math.sqrt(5);
        const py = cy + signY * 16 * (1 - t) - (signY * inset * 2) / Math.sqrt(5);
        if (px < 4 || py < 4 || px >= innerWidth - 4 || py >= innerHeight - 4) continue;
        boundary.push({
          x: px,
          y: py,
          color: internal && !unknown ? '#efd3a3' : CIVS_BY_ID[civ.templateId].color,
          edge: [tile.x, tile.y, dx, dy].join(','),
          sameCity,
          unknown,
          ornament: step === 0 && !sameCity ? {
            x: px - signX * (internal ? 2.5 : 3.75) / Math.sqrt(5),
            y: py - signY * 2 * (internal ? 2.5 : 3.75) / Math.sqrt(5),
          } : null,
        });
      }
    }
  }
  return boundary;
}

// Exercise the production range overlay on both sides of the map seam.
export async function movementWashScene(naval = false) {
  const { IsoMapView } = await import('../src/renderer/IsoMapView.ts');
  const { Rectangle } = await import('pixi.js');
  const state = createInitialGameState(2026, 28, 28, 2, 'rome', 'Prince', {worldType:'Frontier', startingForces:'Established'});
  const player = state.civs.find(c => c.isHuman);
  const rival = state.civs.find(c => !c.isHuman && c.templateId !== 'barbarians');
  const soldier = Object.values(state.units).find(u => u.ownerCivId === player.id && u.typeId === 'warrior');
  const enemy = Object.values(state.units).find(u => u.ownerCivId === rival.id && u.typeId === 'warrior');
  const {width, tiles} = state.map;
  const y = 14;
  soldier.pos = {x:0, y};
  enemy.pos = {x:1, y};
  if (naval) soldier.typeId = enemy.typeId = 'galley';
  soldier.movesLeft = 1;
  state.units = {[soldier.id]:soldier, [enemy.id]:enemy};
  state.cities = {};
  state.diplomacy[pairKey(player.id,rival.id)] = {met:true, status:'war', deals:[], contested:0};
  player.visibleBitset.fill(-1);
  player.exploredBitset.fill(-1);
  for (let dy=-3; dy<=3; dy++) for (let dx=-3; dx<=3; dx++) {
    const tile = tiles[getTileIndex(dx, y+dy, width)];
    Object.assign(tile, {terrain:naval ? 'coast' : 'grassland', ownerCivId:null, resource:null, improvement:undefined,
      hasRoad:!naval && dy === -1, roadLinks:undefined, hasRuins:false, hasBarbarianCamp:false});
  }
  if (!naval) {
    tiles[getTileIndex(0,y-1,width)].terrain='forest';
    tiles[getTileIndex(-1,y+1,width)].resource='wheat';
  }
  tiles[getTileIndex(1,y+1,width)].terrain=naval ? 'mountain' : 'ocean';
  tiles[getTileIndex(0,y+2,width)].terrain='coast';
  const host=document.getElementById('app');
  document.getElementById('start-menu').hidden=true;
  const view=await IsoMapView.create(host,state);
  view.app.ticker.stop();
  view.setEffects(false);
  view.setYields(true);
  const zoom=1;
  view.camera.zoom=view.camera.targetZoom=zoom;
  const {sx,sy}=gridToIso(0,y);
  view.world.position.set(view.app.screen.width/2-sx*zoom,view.app.screen.height/2-(sy+32)*zoom);
  view.world.scale.set(zoom);
  function draw() {
    view.renderVisibleWindow(true);
    view.app.render();
    const stamps={};
    for (const marks of view.groundMarks.values()) for (const {action,data} of marks.context.instructions) {
      if (action !== 'texture') continue;
      const name = ['move','attack'].find(kind=>view.tactical.textures['range-'+kind+'.png']===data.image);
      if (name) stamps[data.transform.tx+','+data.transform.ty]=name;
    }
    return stamps;
  }
  view.setSelectedUnit(soldier.id);
  const shown=draw();
  // Sample the left inset corner of the reachable tile immediately west of the unit.
  const frame = new Rectangle(view.app.screen.width/2-64-58, view.app.screen.height/2-32-8, 18, 16);
  const corner = () => view.app.renderer.extract.pixels({target:view.app.stage,frame,resolution:1}).pixels;
  const marked = corner();
  const coord=(x,dy)=>{const p=gridToIso(x,y+dy); return p.sx+','+p.sy;};
  const fog=getTileIndex(1,y,width);
  player.visibleBitset[fog>>>5] &= ~(1<<(fog&31));
  const hidden=draw();
  view.setSelectedUnit(null);
  const cleared=draw();
  const plain = corner();
  let contrastPixels = 0;
  for (let i=0; i<marked.length; i+=4) {
    if (Math.max(...[0,1,2].map(c => Math.abs(marked[i+c]-plain[i+c]))) >= 60) contrastPixels++;
  }
  setBit(player.visibleBitset,fog);
  view.setSelectedUnit(soldier.id);
  draw();
  return {move:shown[coord(-1,0)], attack:shown[coord(1,0)], blocked:!!shown[coord(1,1)], contrastPixels,
    hidden:!!hidden[coord(1,0)], cleared:Object.keys(cleared).length};
}

export async function finishedHarvest() {
  const {createScenarioGame,applyCommand,runAiTurn} = await import('@meridian/sim-core');
  let state = createScenarioGame('granaries');
  const player = state.civs[0];
  state = applyCommand(state,{type:'SET_CITY_FOCUS',cityId:'city_egypt_1',focus:'food'}).nextState;
  state = applyCommand(state,{type:'QUEUE_PRODUCTION',cityId:'city_egypt_1',kind:'building',id:'granary'}).nextState;
  while (!state.winner && state.turn < 60) {
    state = state.civs[state.activeCivIndex].isHuman ? applyCommand(state,{type:'END_TURN',civId:player.id}).nextState : runAiTurn(state).nextState;
  }
  if (!state.winner) throw new Error('Harvest scenario failed');
  await saveGameState('autosave',state);
}
