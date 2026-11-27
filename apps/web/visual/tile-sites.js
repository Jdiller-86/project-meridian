import { IMPROVEMENTS, RESOURCE_LIST } from '@meridian/content';
import { createInitialGameState, gridToIso } from '@meridian/sim-core';
import { IsoMapView } from '../src/renderer/IsoMapView.ts';
import { tileArtHash, terrainVariants } from '../src/renderer/cartography.ts';

export async function inspectTileSites() {
  const state = createInitialGameState(2026, 28, 28, 2, 'rome', 'Prince', {worldType:'Frontier', startingForces:'Established'});
  const warrior = Object.values(state.units).find(u => u.typeId === 'warrior');
  const capital = Object.values(state.cities)[0];
  state.units = {};
  state.cities = {};
  const human = state.civs.find(c => c.isHuman);
  const techs = RESOURCE_LIST.map(r => r.revealTech).filter(Boolean);
  human.unlockedTechs = techs;
  human.exploredBitset.fill(-1);
  human.visibleBitset.fill(-1);
  for (const t of state.map.tiles) {
    Object.assign(t, { terrain: 'grassland', resource: null, hasRoad: false, hasRuins: false,
      hasBarbarianCamp: false, hasVillage: false, ownerCityId: null, ownerCivId: null });
  }

  const host = document.body.appendChild(document.createElement('div'));
  host.style.cssText = 'width:224px;height:106px;position:fixed;top:0;left:0';
  const view = await IsoMapView.create(host, state);
  view.app.ticker.stop();
  view.setEffects(false);
  const scenes = [];
  const failures = [];
  const drawn = new Set();
  const ruinNames = ['ancient_ruins', 'ruined_arch', 'fallen_columns'];
  const names = Object.keys(view.siteTextures);
  const crops = document.createElement('canvas');
  crops.width = 5 * 224;
  crops.height = 8 * 132;
  const ctx = crops.getContext('2d');
  ctx.fillStyle = '#f5ead2';
  ctx.fillRect(0, 0, crops.width, crops.height);
  function draw(label, terrain, attributes, expected, options = {}) {
    const { record = false, hover = false, road = false, zoom = 1.72, lap = 0 } = options;
    let x = 13;
    const y = 13;
    if (attributes.hasRuins) {
      while (ruinNames[tileArtHash(x, y, state.seed) % 3] !== expected[0]) x++;
    }
    const tile = state.map.tiles[y * state.map.width + x];
    for (const t of state.map.tiles) {
      const nearby = Math.abs(t.x - x) <= 2 && Math.abs(t.y - y) <= 2;
      const neighbor = terrain === 'coast' && t.y < y - 1 ? 'grassland' : terrain;
      Object.assign(t, { terrain: nearby ? neighbor : 'grassland', resource: null, improvement: undefined,
        hasRuins: false, hasVillage: false, hasBarbarianCamp: false, hasRoad: road && t.x === x && nearby,
        roadLinks: undefined, hasRailroad: road === 'rail' });
    }
    Object.assign(tile, attributes);
    view.variants.set(terrainVariants(state));
    const displayX = x + lap * state.map.width;
    const { sx, sy } = gridToIso(displayX, y);
    view.camera.zoom = view.camera.targetZoom = zoom;
    view.world.scale.set(zoom);
    view.world.position.set(view.app.screen.width / 2 - sx * zoom, view.app.screen.height / 2 - (sy + 32) * zoom);
    view.clearHover();
    view.renderVisibleWindow(true);
    if (hover) view.updateHover(view.app.screen.width / 2, view.app.screen.height / 2);
    view.app.render();
    const sprites = Array.from(view.landmarkSprites.values());
    if (sprites.length !== expected.length) failures.push(label + ' lost or leaked a site');
    const rendered = view.app.canvas;
    if (record) {
      const i = scenes.length, left = i % 5 * 224, top = Math.floor(i / 5) * 132;
      ctx.drawImage(rendered, left, top, 224, 106);
      ctx.fillStyle = '#403728';
      ctx.font = '15px Georgia';
      ctx.fillText(label, left + 7, top + 124);
      scenes.push(label);
    }
    // Measure pixels from the real scene with each individual subject lifted away.
    // This catches missing frames as well as a sprite completely hidden by its neighbors.
    const read = () => view.app.renderer.extract.pixels({target: view.app.stage,
      frame: view.app.screen, resolution: 1}).pixels;
    const on = read();
    sprites.forEach((sprite, i) => {
      if (sprite.texture !== view.siteTextures[expected[i]]) failures.push(label + ' wrong frame');
      sprite.visible = false;
      const off = read();
      sprite.visible = true;
      let ink = 0;
      for (let j = 0; j < on.length; j += 4) {
        if (Math.abs(on[j]-off[j]) > 7 || Math.abs(on[j+1]-off[j+1]) > 7 || Math.abs(on[j+2]-off[j+2]) > 7) ink++;
      }
      if (ink >= 12) drawn.add(expected[i]);
      if (ink < 12) failures.push(label + ' occluded ' + expected[i] + ' (' + ink + ' pixels)');
    });
    return on;
  }
  for (const resource of RESOURCE_LIST) {
    for (const [i, terrain] of resource.validTerrains.entries()) {
      const name = resource.id === 'oil' && terrain === 'coast' ? 'offshore_oil' : resource.id;
      draw(resource.name + ' · ' + terrain, terrain, {resource: resource.id}, [name],
        {record: i === 0 || name === 'offshore_oil', hover: resource.id === 'spices'});
    }
  }
  for (const improvement of IMPROVEMENTS) {
    for (const [i, terrain] of improvement.terrains.entries()) {
      const frame = terrain === 'tundra' && improvement.id === 'pasture' ? 'tundra_pasture' : improvement.id;
      draw(improvement.name, terrain, {improvement: improvement.id}, [frame], {record: i === 0});
    }
  }
  for (const [i, name] of ruinNames.entries()) {
    draw(['Broken walls', 'Ruined arch', 'Fallen columns'][i], ['forest','grassland','hills'][i],
      {hasRuins: true}, [name], {record: true, hover: i === 1});
  }
  draw('Barbarian camp', 'plains', {hasBarbarianCamp: true}, ['barbarian_camp'], {record: true});
  draw('Village', 'forest', {hasVillage: true}, ['village'], {record: true});
  for (const [r, imp, terrain, road] of [
    ['wheat','farm','plains',true], ['spices','woodcutters','forest',true], ['fish','fishery','coast',false],
    ['iron','mine','hills','rail'], ['cattle','pasture','grassland',true], ['ivory','trading_post','desert',true],
  ]) {
    const label = RESOURCE_LIST.find(item => item.id === r).name + ' + ' + IMPROVEMENTS.find(item => item.id === imp).name;
    draw(label, terrain, {resource:r, improvement:imp}, [imp, r],
      {record:true, road});
  }
  for (const resource of RESOURCE_LIST) {
    const improvement = IMPROVEMENTS.find(item => item.resources.includes(resource.id));
    if (!improvement) continue;
    for (const terrain of resource.validTerrains.filter(t => t !== 'mountain' && t !== 'ocean')) {
      const offshore = terrain === 'coast' && resource.id === 'oil';
      draw(offshore ? 'Coastal oil trading post' : resource.name + ' worked on ' + terrain, terrain,
        {resource:resource.id, improvement:improvement.id},
        offshore ? ['trading_barge', 'offshore_oil'] : [improvement.id, resource.id], {record:offshore});
    }
  }
  // A unit can stand over a site. Cities own their whole center tile.
  warrior.pos = {x:13, y:13};
  state.units[warrior.id] = warrior;
  draw('Occupied silk', 'forest', {resource:'silk'}, ['silk'], {zoom:1});
  state.units = {};
  capital.pos = warrior.pos;
  state.cities[capital.id] = capital;
  draw('City center', 'hills', {resource:'iron'}, []);
  state.cities = {};
  const forest = {resource:'coal'};
  human.unlockedTechs = [];
  const hidden = draw('Undiscovered coal', 'forest', forest, []);
  const empty = draw('Unmarked forest', 'forest', {}, []);
  if (!hidden.every((pixel, i) => pixel === empty[i])) failures.push('Unrevealed resource disclosed by clearing');
  human.unlockedTechs = techs;
  human.visibleBitset.fill(0);
  draw('Surveyed coal', 'forest', forest, ['coal'], {record:true, zoom:1});
  const copy = draw('Wrapped coal', 'forest', forest, ['coal'], {lap:1});
  const original = draw('Original coal', 'forest', forest, ['coal']);
  if (!original.every((pixel, i) => Math.abs(pixel - copy[i]) <= 2)) failures.push('Site changed across world seam');
  human.exploredBitset.fill(0);
  draw('Unexplored coal', 'forest', forest, []);
  return { failures, names, drawn: [...drawn], samples: scenes.length, image: crops.toDataURL('image/png') };
}
