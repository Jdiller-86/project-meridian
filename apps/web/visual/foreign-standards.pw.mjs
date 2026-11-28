import { expect, test } from '@playwright/test';

test('ordinary map hover compares the selected combat unit to visible foreign defenders', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.evaluate(async () => {
    await (await import('/visual/scenes.js')).prepareScene('foreign-standards');
    const {loadGameState, saveGameState} = await import('/src/storage/saveStore.ts');
    const state = await loadGameState('autosave');
    const human = state.civs.find(c => c.isHuman);
    const pos = {x:20, y:14};
    const warrior = {...state.units['rome-test'], id:'player-guard', ownerCivId:human.id, pos, movesLeft:1};
    state.units[warrior.id] = warrior;
    state.units['player-settler'] = {...warrior, id:'player-settler', typeId:'settler'};
    state.units['distant-guard'] = {...state.units['rome-test'], id:'distant-guard', pos:{x:20,y:17}};
    for (const p of [pos, {x:19,y:15}, {x:20,y:17}]) state.map.tiles[p.y * state.map.width + p.x].terrain = 'grassland';
    await saveGameState('autosave', state);
  });
  await page.reload();
  await page.locator('#start-continue').click();
  await page.getByRole('button', {name:'Acknowledge'}).click();
  const panel = page.locator('#combat-preview');
  await page.mouse.move(592, 450);
  await expect(panel).toBeHidden();
  await page.mouse.click(720, 450);
  await expect(page.locator('#unit-name')).toContainText('Warrior');
  await page.mouse.move(592, 450);
  await expect(panel).toBeVisible();
  await expect(panel.locator('#combat-win')).toHaveText('50%');
  await expect(panel.locator('#combat-context')).toBeHidden();
  // Nameplate above the Roman warrior, geometrically over another diamond.
  await page.mouse.move(592, 380);
  await expect(page.locator('#hud-forces')).toHaveText('Rome · Warrior · At war');
  await expect(panel).toBeVisible();
  await page.mouse.move(848, 450);
  await expect(panel.locator('#combat-context')).toHaveText('Egypt · At peace');
  await page.mouse.move(528, 546);
  await expect(panel.locator('#combat-context')).toHaveText('Attack unavailable this turn');
  await page.mouse.move(848, 514);
  await expect(panel).toBeHidden();
  await page.mouse.move(720, 450);
  await expect(panel).toBeHidden();
  await page.mouse.click(720, 450);
  await page.mouse.move(592, 450);
  await expect(page.locator('#unit-name')).toContainText('Settler');
  await expect(panel).toBeHidden();
  await page.mouse.click(720, 450);
  await page.mouse.click(592, 380);
  await page.locator('#btn-history').click();
  await expect(page.locator('#chronicle-pages')).toContainText(/Battle (won|lost)/);
  await expect(page.locator('#chronicle-pages')).toContainText('Battle at (19, 15)');
});

test('identical troops show their civilization and current treaty, including after diplomacy', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.evaluate(async () => (await import('/visual/scenes.js')).prepareScene('foreign-standards'));
  await page.reload();
  await page.locator('#start-continue').click();
  await page.locator('#hud:not([inert])').waitFor();
  await expect(page.getByRole('alertdialog')).toContainText('You are at war with Rome');
  await page.getByRole('button', {name: 'Acknowledge'}).click();
  const forces = page.locator('#hud-forces');
  await page.mouse.move(592, 450);
  await expect(forces).toHaveText('Rome · Warrior · At war');
  const tileInfo = page.getByRole('region', {name:'Tile information'});
  await expect(tileInfo.getByRole('link')).toHaveCount(0);
  await page.mouse.move(848, 450);
  await expect(forces).toHaveText('Egypt · Warrior · At peace');
  await expect(tileInfo.getByRole('link')).toHaveCount(0);
  await page.mouse.move(848, 514);
  await expect(page.locator('#hud-forces-row')).toBeHidden();

  await page.locator('#btn-diplomacy').click();
  await page.locator('[data-court="civ_egypt"]').click();
  await page.locator('#dip-war').click();
  await page.locator('#dip-confirm').click();
  await expect(page.getByRole('alertdialog')).toContainText('You declared war on Egypt');
  await page.getByRole('button', {name: 'Acknowledge'}).click();
  await page.locator('#dip-close').click();
  await page.mouse.move(848, 450);
  await expect(forces).toHaveText('Egypt · Warrior · At war');
});

test('the painted unit badges distinguish owners and stay legible across zoom levels', async ({ page }) => {
  await page.goto('/');
  const read = await page.evaluate(async () => {
    const { prepareScene } = await import('/visual/scenes.js');
    const { loadGameState } = await import('/src/storage/saveStore.ts');
    const { IsoMapView } = await import('/src/renderer/IsoMapView.ts');
    await prepareScene('foreign-standards');
    const state = await loadGameState('autosave');
    const view = await IsoMapView.create(document.querySelector('#app'), state);
    view.app.ticker.stop();
    const collect = zoom => {
      view.camera.zoom = view.camera.targetZoom = zoom;
      view.centerOnHome();
      view.camera.tick(10, true);
      view.world.position.set(view.camera.x, view.camera.y);
      view.world.scale.set(zoom);
      view.renderVisibleWindow(true);
      view.app.render();
      return Object.fromEntries(view.visibleUnits.map(({ unit, badge }) => {
        const title = badge.children.find(child => child.text?.includes(' · At ') || child.text?.includes(' · Allied'));
        return [unit.ownerCivId, { title: title?.text, height: title?.getBounds().height }];
      }));
    };
    const near = collect(2), far = collect(.45);
    const pair = state.diplomacy['civ_egypt/civ_greece'];
    const next = { ...state, diplomacy: { ...state.diplomacy, 'civ_egypt/civ_greece': { ...pair, status: 'alliance' } } };
    view.setState(next, [], null);
    const allied = collect(1);
    const barbarian = next.units['barbarians-test'];
    const rome = next.units['rome-test'];
    view.setState({ ...next, units: { ...next.units,
      [barbarian.id]: { ...barbarian, pos: rome.pos },
      cargo: { ...rome, id: 'cargo', ownerCivId: 'civ_england', transportId: rome.id },
    } }, [], null);
    return { near, far, allied, shared: collect(1) };
  });
  for (const zoom of [read.near, read.far]) {
    expect(zoom.civ_rome.title).toBe('Rome · At war');
    expect(zoom.civ_egypt.title).toBe('Egypt · At peace');
    expect(zoom.civ_barbarians).toBeUndefined();
    expect(zoom.civ_rome.height).toBeGreaterThanOrEqual(14);
  }
  expect(read.near.civ_rome.height).toBeCloseTo(read.far.civ_rome.height, 1);
  expect(read.allied.civ_egypt.title).toBe('Egypt · Allied');
  expect(read.shared.civ_rome.title).toBe('Rome · At war');
  expect(read.shared.civ_barbarians.title).toBe('Barbarians · At war');
  expect(read.shared.civ_england).toBeUndefined();
});
