import { expect, test } from '@playwright/test';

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
  await page.mouse.move(848, 450);
  await expect(forces).toHaveText('Egypt · Warrior · At peace');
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
