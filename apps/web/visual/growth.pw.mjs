import { endTurn, enterCampaign } from './enter-campaign.mjs';
import { expect, test } from '@playwright/test';

test('a spice farm previews its supply and the spare can be traded from the court', async ({page}, info) => {
  await page.goto('/');
  const coord = await page.evaluate(async () => {
    await (await import('/visual/scenes.js')).prepareScene('city-growth');
    const {loadGameState, saveGameState} = await import('/src/storage/saveStore.ts');
    const state = await loadGameState('autosave');
    const city = state.cities.city_rome_1;
    city.pendingImprovements = 1;
    city.productionQueue = [];
    const [owner, rival] = state.civs;
    state.diplomacy[[owner.id,rival.id].sort().join('/')] = {met:true, status:'peace', deals:[], contested:0};
    for (const tile of state.map.tiles) if (tile.resource === 'spices') tile.resource = null;
    const plot = state.map.tiles.find(t => t.ownerCityId === city.id && (t.x !== city.pos.x || t.y !== city.pos.y));
    Object.assign(plot, {terrain:'forest', resource:'spices', connectedResource:true, hasRuins:false, hasVillage:false, hasBarbarianCamp:false});
    owner.resources.spices = 1;
    await saveGameState('autosave', state);
    return plot.x + ', ' + plot.y;
  });
  await page.reload();
  await page.locator('#start-continue').click();
  await page.getByRole('button', {name:'Rome · Choose improvement',exact:true}).click();
  const row = page.locator('[data-city-action="preview-' + coord + '"]');
  await expect(row).toContainText('+1 Spices');
  await row.click();
  const preview = page.locator('#growth-preview');
  await expect(preview).toContainText('Spices supply · 1 → 2 copies');
  await preview.scrollIntoViewIfNeeded();
  await page.screenshot({path:info.outputPath('spices-preview.png')});
  await preview.getByRole('button', {name:'Build Farm'}).click();
  await expect(page.locator('#growth-result')).toContainText('Spices supply · 1 → 2 copies');
  await page.locator('#btn-close-city').click();
  if (!await page.locator('#btn-diplomacy').isVisible()) await page.locator('#btn-actions').click();
  await page.locator('#btn-diplomacy').click();
  const spices = page.locator('#dip-give .dip-good').filter({hasText:'Spices'});
  await expect(spices).toContainText('×2');
  await spices.click();
  await page.getByRole('button', {name:'Send gift'}).click();
  await expect(spices).toContainText('×1');
  await expect(page.locator('#dip-receipt')).toContainText('Spices');
});

test('the map redraws a surveyed mountain as hills, then removes its relief on plains', async ({page}) => {
  await page.goto('/');
  const stages = await page.evaluate(async () => {
    const {applyCommand, prepareScene} = await import('/visual/scenes.js');
    const {loadGameState} = await import('/src/storage/saveStore.ts');
    const {IsoMapView} = await import('/src/renderer/IsoMapView.ts');
    await prepareScene('city-growth');
    let state = await loadGameState('autosave');
    const city = state.cities.city_rome_1;
    const civ = state.civs.find(c => c.id === city.ownerCivId);
    civ.gold = 600;
    civ.unlockedTechs.push('industrialization');
    const tile = state.map.tiles.find(t => t.ownerCityId === city.id &&
      (t.x !== city.pos.x || t.y !== city.pos.y) && !t.hasRuins && !t.hasVillage && !t.hasBarbarianCamp);
    tile.terrain = 'mountain';
    const view = await IsoMapView.create(document.querySelector('#app'), state);
    view.app.ticker.stop();
    view.centerOnHome();
    view.camera.tick(10, true);
    view.world.position.set(view.camera.x, view.camera.y);
    const key = tile.x + ',' + tile.y;
    function relief() {
      view.renderVisibleWindow(true);
      view.app.render();
      if (!view.tileSprites.has(key)) return 'offscreen';
      const sprite = view.reliefSprites.get(key);
      return sprite ? Object.keys(view.features.textures).find(name => view.features.textures[name] === sprite.texture) : 'flat';
    }
    const stages = [relief()];
    for (const from of ['mountain','hills']) {
      const result = applyCommand(state, {type:'TERRAFORM_TILE', cityId:city.id, tile:{x:tile.x,y:tile.y}, from});
      state = result.nextState;
      view.setState(state, result.events);
      stages.push(relief());
    }
    return stages;
  });
  expect(stages).toEqual([expect.stringMatching(/^mountain_/), expect.stringMatching(/^hills_/), 'flat']);
});

for (const width of [390, 1280]) {
  test('an industrial city surveys and funds earthworks at ' + width, async ({page}, info) => {
    await page.setViewportSize({width, height:844});
    await page.goto('/');
    const plot = await page.evaluate(async () => {
      await (await import('/visual/scenes.js')).prepareScene('city-growth');
      const {loadGameState, saveGameState} = await import('/src/storage/saveStore.ts');
      const state = await loadGameState('autosave');
      const city = state.cities.city_rome_1;
      city.productionQueue = [];
      const owner = state.civs.find(c => c.id === city.ownerCivId);
      owner.unlockedTechs.push('industrialization');
      owner.era = 3;
      owner.gold = 600;
      const tile = state.map.tiles.find(t => t.ownerCityId === city.id &&
        (t.x !== city.pos.x || t.y !== city.pos.y) &&
        !Object.values(state.units).some(u => u.pos.x === t.x && u.pos.y === t.y));
      Object.assign(tile, {terrain:'mountain', improvement:undefined, hasRuins:false, hasVillage:false, hasBarbarianCamp:false});
      await saveGameState('autosave', state);
      return {x:tile.x, y:tile.y};
    });
    await page.reload();
    await enterCampaign(page);
    await page.locator('#btn-review-orders').click();
    await page.locator('#turn-decisions').getByRole('button', {name:/Choose production.*Rome/}).click();
    await page.locator('[data-map-order=catalogue]').click();
    const city = page.locator('#city-modal');
    await city.getByRole('button', {name:/^Improvements/}).click();
    await city.getByRole('button', {name:'Survey earthworks'}).click();
    const marker = city.locator('[data-city-action="map-' + plot.x + '-' + plot.y + '"]');
    await marker.click();
    const preview = city.locator('#growth-preview');
    await expect(preview).toContainText('Opens the pass');
    await expect(preview).toContainText('After grading');
    await preview.locator('img').evaluate(img => img.decode());
    await page.screenshot({path:info.outputPath('earthworks-preview.png')});
    await preview.getByRole('button', {name:/Spend 400 gold/}).click();
    await expect(city.locator('#growth-result')).toContainText('400 gold spent');
    await expect(marker).toHaveCSS('background-image', /hills\.png/);
    await expect(city.locator('#city-workers')).toContainText('200 gold');
    await city.locator('[data-city-action="earthwork-' + plot.x + ', ' + plot.y + '"]').click();
    await preview.getByRole('button', {name:/Spend 200 gold/}).click();
    await expect(marker).toHaveCSS('background-image', /plains\.png/);
    await expect(marker).toBeDisabled();
    await expect(city.locator('#growth-result')).toContainText('200 gold spent');
    await city.locator('#city-plots').getByRole('button', {name:/^Preview Hills/}).first().click();
    await expect(preview.getByRole('button', {name:/Spend 200 gold/})).toBeDisabled();
    await expect(preview).toContainText('Needs 200 more gold');
    await page.keyboard.press('Escape');
    // Closing the city returns to the map, or to the Orders list if it is still open.
    if (await page.locator('#turn-decisions').isVisible()) await page.locator('#decision-map').click();
    await page.locator('#btn-history').click();
    await expect(page.locator('#event-history')).toContainText('Earthworks completed');
  });
}

test('a city keeps its remaining improvement when it runs out of eligible land', async ({page}) => {
  await page.goto('/');
  await page.evaluate(async () => {
    await (await import('/visual/scenes.js')).prepareScene('city-growth');
    const {loadGameState, saveGameState} = await import('/src/storage/saveStore.ts');
    const state = await loadGameState('autosave');
    const city = state.cities.city_rome_1;
    city.pendingImprovements = 2;
    city.productionQueue = [];
    for (const tile of state.map.tiles) {
      if (tile.ownerCityId === city.id) tile.hasRuins = true;
    }
    const site = state.map.tiles[city.pos.y * state.map.width + city.pos.x + 1];
    Object.assign(site, {ownerCityId:city.id, terrain:'grassland', resource:null, hasRuins:false, hasVillage:false, hasBarbarianCamp:false});
    await saveGameState('autosave', state);
  });
  await page.reload();
  await page.locator('#start-continue').click();
  await page.locator('#btn-review-orders').click();
    await page.locator('#turn-decisions').getByRole('button', {name:/Choose production.*Rome/}).click();
    await page.locator('[data-map-order=catalogue]').click();
  const city = page.locator('#city-modal');
  await city.getByRole('button', {name:/^Improvements/}).click();
  await expect(city.getByRole('button', {name:'Earthworks · requires Industrialization'})).toBeDisabled();
  await city.locator('#growth-advice button').click();
  await expect(city.locator('#city-improvement-count')).toHaveText('2');
  await city.getByRole('button', {name:'Build Farm'}).click();
  await expect(city.locator('#growth-result')).toHaveText(/Farm built at/);
  await expect(city.locator('#city-improvement-count')).toHaveText('1');
  await expect(city.locator('#growth-help')).toContainText('Your improvement is saved');
  await expect(city.locator('#growth-advice')).toBeHidden();
  await expect(city.locator('#growth-preview')).toBeHidden();
  await expect(city.locator('#city-plots')).toContainText('Farm');
});

for (const width of [390, 1440]) {
  test('growth lets the player preview and build a persistent improvement at ' + width, async ({page}, info) => {
    await page.setViewportSize({width, height: 844});
    await page.goto('/');
    await page.evaluate(async () => {
      await (await import('/visual/scenes.js')).prepareScene('city-growth');
      const {loadGameState, saveGameState} = await import('/src/storage/saveStore.ts');
      const state = await loadGameState('autosave');
      state.cities.city_rome_1.cultureTotal = 300;
      await saveGameState('autosave', state);
    });
    await page.reload();
    await page.locator('#start-continue').click();
    await endTurn(page);
    const choose = page.getByRole('button', {name:'Rome · Choose improvement',exact:true});
    await expect(choose).toBeVisible({timeout: 30000});
    await expect(page.locator('#hud')).not.toHaveAttribute('aria-busy', 'true');
    await page.reload();
    await page.locator('#start-continue').click();
    await choose.click();
    const city = page.locator('#city-modal');
    const improvements = city.getByRole('button', {name:/^Improvements/});
    await expect(improvements).toHaveAttribute('aria-pressed','true');
    await expect(city.locator('#growth-title')).toHaveText('1 improvement ready');
    await city.getByRole('button', {name:'Citizens',exact:true}).click();
    await expect(city.locator('#city-focus')).toBeVisible();
    await expect(city.locator('#growth-advice')).toBeHidden();
    await improvements.click();
    await expect(city.locator('#growth-preview')).toBeHidden();
    const previews = city.locator(width === 390 ? '#city-plots' : '#city-territory').getByRole('button', {name: /^Preview /});
    const map = city.locator('#city-territory');
    const mapChoices = map.getByRole('button', {name: /^Preview /});
    const listChoices = city.locator('#city-plots').getByRole('button', {name: /^Preview /});
    const advice = city.locator('#growth-advice');
    await expect(advice).toContainText('advisor recommends');
    await advice.locator('img').evaluate(img => img.decode());
    await page.screenshot({path:info.outputPath('improvement-advice.png')});
    await advice.getByRole('button').click();
    const recommended = listChoices.and(city.locator('[aria-pressed=true]'));
    await expect(recommended).toContainText('advisor’s pick');
    await expect(city.locator('#growth-preview')).toContainText('per turn');
    expect(await map.locator('.city-land:disabled:not(.city-center)').count()).toBeGreaterThan(8);
    expect(await mapChoices.locator('span').allTextContents()).toEqual(await listChoices.locator('.plot-number').allTextContents());
    for (const marker of await mapChoices.locator('span').all()) {
      // An inscribed circle fits the clipped 2:1 diamond only inside its sloping edges.
      const fits = await marker.evaluate(el => {
        const tile = el.parentElement.getBoundingClientRect(), mark = el.getBoundingClientRect();
        const radius = mark.width / 2;
        return radius + Math.abs(mark.y + mark.height / 2 - tile.y - tile.height / 2)
          <= tile.width * tile.height / (2 * Math.hypot(tile.width, tile.height)) + 1;
      });
      expect(fits).toBe(true);
    }
    await previews.nth(1).click();
    await expect(listChoices.nth(1)).toHaveAttribute('aria-pressed', 'true');
    await previews.first().click();
    await expect(mapChoices.first()).toHaveAttribute('aria-pressed', 'true');
    await expect(listChoices.first()).toHaveAttribute('aria-pressed', 'true');
    await expect(listChoices.nth(1)).toHaveAttribute('aria-pressed', 'false');
    const panel = city.locator('#growth-preview');
    await expect(panel).toContainText('per turn when worked');
    await panel.locator('img').evaluateAll(images => Promise.all(images.map(img => img.decode())));
    await page.screenshot({path: info.outputPath('growth-preview.png')});
    const build = panel.getByRole('button');
    const name = (await build.innerText()).slice('Build '.length);
    await build.click();
    await expect(city.locator('#growth-result')).toContainText(name + ' built at');
    await expect(city.locator('#growth-advice')).toBeHidden();
    await expect(city.locator('#city-improvement-count')).toBeHidden();
    await expect(city.locator('#city-plots-title')).toHaveText('Built improvements');
    await expect(city.locator('#city-plots')).toContainText(name + ' · Working');
    await page.keyboard.press('Escape');
    await expect(choose).toBeHidden();
    const save = page.locator('#btn-save');
    if (!await save.isVisible()) await page.locator('#btn-actions').click();
    await save.click();
    await page.locator('#new-save').getByRole('button', {name:'Create save'}).click();
    await expect(page.locator('#hud-toast')).toHaveText('Game saved');
    await page.reload();
    await page.locator('#start-manual').click();
    await page.locator('#save-list [data-kind=manual]').first().getByRole('button', {name:'Load', exact:true}).click();
    await page.locator('#btn-history').click();
    await expect(page.locator('#event-history')).toContainText(name + ' built');
  });
}
