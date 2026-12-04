import { expect, test } from '@playwright/test';

async function selectHomeGarrison(page) {
  const {width, height} = page.viewportSize();
  await page.mouse.click(width / 2 + 31, height / 2 - 5);
}

async function openCombatScene(page, tutorial, nearby = true, cavalry = false, alliance = false) {
  await page.goto('/');
  await page.evaluate(async ({tutorial, nearby, cavalry, alliance}) => {
    await (await import('/visual/scenes.js')).prepareScene('foreign-standards');
    const {loadGameState, saveGameState} = await import('/src/storage/saveStore.ts');
    const state = await loadGameState('autosave');
    const human = state.civs.find(c => c.isHuman);
    const pos = {x:20, y:14};
    const warrior = {...state.units['rome-test'], id:'player-guard', ownerCivId:human.id, pos, movesLeft:1};
    if (alliance) {
      Object.assign(state.diplomacy['civ_egypt/civ_greece'], {status:'alliance', friendshipUntil:state.turn + 10});
      state.diplomacy['civ_egypt/civ_rome'] = {met:true, status:'war', deals:[], contested:0};
    }
    state.units[warrior.id] = warrior;
    state.units['player-settler'] = {...warrior, id:'player-settler', typeId:'settler'};
    state.units['distant-guard'] = {...state.units['rome-test'], id:'distant-guard', pos:{x:20,y:17}};
    if (!nearby) delete state.units['rome-test'];
    for (const [x,y,terrain] of [[20,14,'grassland'], [19,15,'grassland'], [21,13,'hills'], [20,17,'forest']])
      state.map.tiles[y * state.map.width + x].terrain = terrain;
    if (cavalry) {
      warrior.typeId = 'horseman';
      state.map.tiles[15 * state.map.width + 19].terrain = 'plains';
      state.units['egypt-test'].typeId = 'settler';
    }
    await saveGameState('autosave', state, [], tutorial);
  }, {tutorial, nearby, cavalry, alliance});
  await page.reload();
  await page.locator('#start-continue').click();
  await page.getByRole('button', {name:'Acknowledge'}).click();
}

for (const viewport of [{width:1440, height:900}, {width:390, height:844}]) {
  test(`hover lessons stay dismissible and leave Event history accessible at ${viewport.width}px`, async ({page}, info) => {
    await page.setViewportSize(viewport);
    await openCombatScene(page, 'field:units,orders');
    const centerX = viewport.width / 2, centerY = viewport.height / 2;
    const hint = page.getByRole('complementary', {name:'Guided tutorial'});
    const dismiss = hint.getByRole('button', {name:'Dismiss this hint'});
    const history = page.getByRole('button', {name:'Event history', exact:true});
    const odds = page.locator('#combat-preview');
    await page.mouse.move(centerX - 128, centerY);
    await expect(hint).toContainText('Read a map tile');
    const tileClose = await dismiss.boundingBox();
    await history.hover();
    await expect(page.locator('#tile-readout')).toHaveAttribute('data-empty', '');
    await expect(dismiss).toBeVisible();
    await page.mouse.click(tileClose.x + tileClose.width / 2, tileClose.y + tileClose.height / 2);
    await expect(hint).toBeHidden();

    const historyPosition = await history.boundingBox();
    await selectHomeGarrison(page);
    await expect(page.locator('#unit-name')).toContainText('Warrior');
    await expect(odds).toContainText('In range · Rome (19, 15)');
    await page.mouse.move(centerX - 128, centerY);
    await expect(odds).toBeVisible();
    await expect(hint).toContainText('Check the odds');
    const moved = await history.boundingBox();
    if (viewport.width > 650) expect(moved).toEqual(historyPosition);
    else {
      // On phones an open hint takes the left column and Event history moves beside it.
      const lesson = await hint.boundingBox();
      expect(moved.x >= lesson.x + lesson.width || moved.y >= lesson.y + lesson.height).toBe(true);
      expect(moved.x + moved.width).toBeLessThanOrEqual(viewport.width);
    }
    await page.screenshot({path:info.outputPath('combat-tutorial.png')});
    await history.click();
    const chronicle = page.getByRole('dialog', {name:'Event history'});
    const inline = chronicle.locator('#campaign-guide');
    await expect(inline).toContainText('Revisit an event');
    await expect(inline).toHaveCSS('background-color', 'rgb(57, 45, 30)');
    await expect(inline).not.toHaveClass(/briefing|on-map/);
    await expect(chronicle.locator('#guide-locate')).toHaveCount(0);
    await chronicle.getByRole('tab', {name:'Rome', exact:true}).click();
    await expect(inline).toBeVisible();
    await page.screenshot({path:info.outputPath('history-inline.png')});
    await inline.getByRole('button', {name:'Dismiss this hint'}).click();
    await expect(inline).toBeHidden();
    await expect(chronicle.getByRole('tabpanel')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(hint).toContainText('Check the odds');
    await page.mouse.move(centerX - 128, centerY);
    await expect(odds).toBeVisible();
    const close = await dismiss.boundingBox();
    await page.mouse.move(close.x + close.width / 2, close.y + close.height / 2, {steps:24});
    await expect(odds).toContainText('In range · Rome (19, 15)');
    await expect.poll(() => dismiss.evaluate(button => button.matches(':hover'))).toBe(true);
    await page.mouse.down();
    await page.mouse.up();
    await expect(hint).toBeHidden();
    await page.mouse.move(centerX - 128, centerY);
    await expect(odds).toBeVisible();
    await expect(hint).toBeHidden();
    await expect(page.locator('#app canvas')).toBeFocused();
  });
}

test('outside attack range, planning odds clear while the tutorial remains dismissible', async ({page}) => {
  await page.setViewportSize({width:1440, height:900});
  await openCombatScene(page, 'field:map,units', false);
  await selectHomeGarrison(page);
  const odds = page.locator('#combat-preview');
  await expect(odds).toBeHidden();
  await page.mouse.move(528, 546);
  await expect(odds).toContainText('Attack unavailable this turn');
  const dismiss = page.getByRole('button', {name:'Dismiss this hint'});
  await dismiss.hover();
  await expect(odds).toBeHidden();
  await dismiss.focus();
  await page.keyboard.press('Enter');
  await page.mouse.move(528, 546);
  await expect(odds).toBeVisible();
  await expect(dismiss).toBeHidden();
});

test('inspecting a defender and dismissing the combat lesson resumes the same field order', async ({page}) => {
  await page.setViewportSize({width:1440, height:900});
  await openCombatScene(page, 'field:map');
  await selectHomeGarrison(page);
  const guide = page.getByRole('complementary', {name:'Guided tutorial'});
  const odds = page.locator('#combat-preview');
  await expect(odds).toContainText('In range · Rome (19, 15)');
  await expect(guide).toContainText('Give a field order');
  await guide.getByRole('button', {name:'Show me'}).click();
  await expect(page.locator('#btn-move')).toBeFocused();
  await page.mouse.move(592, 450);
  await expect(guide).toContainText('Check the odds');
  await guide.getByRole('button', {name:'Dismiss this hint'}).click();
  await expect(odds).toContainText('In range · Rome (19, 15)');
  await expect(guide).toContainText('Give a field order');
  await page.locator('#btn-move[data-guide-target]').click();
  await expect(guide).toContainText('Choose a destination');
  await expect(odds).toBeVisible();
  await page.reload();
  await page.locator('#start-continue').click();
  await page.getByRole('button', {name:'Acknowledge'}).click();
  await selectHomeGarrison(page);
  await page.mouse.move(592, 450);
  await expect(odds).toContainText('In range · Rome (19, 15)');
  await expect(guide).toContainText('Give a field order');
});

test('a map attack can be canceled or confirmed without opening Diplomacy', async ({page}, info) => {
  await page.setViewportSize({width:1440,height:900});
  await openCombatScene(page, undefined, true, false, true);
  await selectHomeGarrison(page);
  await page.mouse.click(848,450);
  const review = page.getByRole('dialog', {name:'Attack Egypt?'});
  await expect(review).toBeVisible();
  await expect(review).toContainText('start a war with Egypt');
  await expect(review).toContainText('ends your alliance and friendship');
  await expect(review).toContainText('Rome +1');
  await expect(review.getByRole('button',{name:'Stay at peace'})).toBeFocused();
  await review.getByRole('button',{name:'Stay at peace'}).click();
  await page.mouse.move(848,450);
  await expect(page.locator('#combat-context')).toContainText('Egypt');
  await expect(page.locator('#turn-alerts')).not.toContainText('At war with Egypt');
  await page.locator('#btn-attack').click();
  await page.mouse.click(848,450);
  await expect(review).toBeVisible();
  await page.screenshot({path:info.outputPath('surprise-war.png')});
  await review.getByRole('button',{name:'Attack now'}).click();
  await expect(page.locator('#event-notice')).toContainText('You declared war on Egypt');
  await page.getByRole('button',{name:'Acknowledge'}).click();
  await expect(page.locator('#diplomacy')).toBeHidden();
});

test('ordinary map hover compares the selected combat unit to visible foreign defenders', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openCombatScene(page);
  const panel = page.locator('#combat-preview');
  await page.mouse.move(592, 450);
  await expect(panel).toBeHidden();
  await selectHomeGarrison(page);
  await expect(page.locator('#unit-name')).toContainText('Warrior');
  await page.mouse.move(592, 450);
  await expect(panel).toBeVisible();
  await expect(panel.locator('#combat-win')).toHaveText('50%');
  await expect(panel.locator('#combat-ground-effect')).toHaveText('No terrain bonus');
  await expect(panel.locator('#combat-context')).toHaveText('In range · Rome (19, 15)');
  // Nameplate above the Roman warrior, geometrically over another diamond.
  await page.mouse.move(592, 380);
  await expect(page.locator('#hud-forces')).toHaveText('Rome · Warrior · At war');
  await expect(panel).toBeVisible();
  await page.mouse.move(848, 450);
  await expect(panel.locator('#combat-context')).toHaveText('Egypt · At peace');
  await expect(panel.locator('#combat-ground-name')).toHaveText('Hills');
  await expect(panel.locator('#combat-ground-effect')).toHaveText('Defender +25% strength');
  await expect(panel.locator('#combat-def-str')).toHaveText('1.25');
  await page.mouse.move(528, 546);
  await expect(panel.locator('#combat-context')).toHaveText('Attack unavailable this turn');
  await expect(panel.locator('#combat-ground-effect')).toHaveText('Defender +20% strength'); // Forest
  await page.mouse.move(848, 514);
  await expect(panel).toContainText('In range · Rome (19, 15)');
  await page.mouse.move(720, 450);
  await expect(panel).toContainText('In range · Rome (19, 15)');
  await page.locator('#btn-diplomacy').click();
  await page.locator('[data-court="civ_egypt"]').click();
  await page.locator('#dip-war').click();
  await page.locator('#dip-confirm').click();
  await page.getByRole('button', {name:'Acknowledge'}).click();
  await page.locator('#dip-close').click();
  // Hover Egypt's own nameplate: a barbarian warrior's plate can sit lower on this tile.
  await page.mouse.move(848, 350);
  await expect(panel).toContainText('In range · Egypt (21, 13)');
  await page.mouse.move(720, 450);
  await expect(panel).toContainText('In range · Egypt (21, 13)');
  await expect(panel.locator('#combat-ground-effect')).toHaveText('Defender +25% strength');
  await selectHomeGarrison(page);
  await page.mouse.move(592, 450);
  await expect(page.locator('#unit-name')).toContainText('Settler');
  await expect(panel).toBeHidden();
  await selectHomeGarrison(page);
  await page.mouse.click(592, 380);
  await page.locator('#btn-history').click();
  await expect(page.locator('#chronicle-pages')).toContainText(/Battle (won|lost)/);
  await expect(page.locator('#chronicle-pages')).toContainText('Battle at (19, 15)');
  await expect(page.locator('#chronicle-pages')).toContainText('Grassland · No terrain bonus');
});

test('a plains charge shows its attack bonus through the battle report and excludes unopposed captures', async ({page}, info) => {
  await page.setViewportSize({width:1440, height:900});
  await openCombatScene(page, undefined, true, true);
  await selectHomeGarrison(page);
  const panel = page.locator('#combat-preview');
  await expect(panel.locator('#combat-ground-effect')).toHaveText('Attacker +25% strength');
  await expect(panel.locator('#combat-atk-str')).toHaveText('2.5');
  await panel.screenshot({path:info.outputPath('plains-charge.png')});
  await page.mouse.move(848, 450);
  await expect(panel.locator('#combat-ground-name')).toHaveText('Unopposed capture');
  await expect(panel.locator('#combat-win')).toHaveText('100%');
  await page.mouse.move(592, 450);
  await expect(panel.locator('#combat-ground-name')).toHaveText('Plains');
  await page.mouse.click(592, 450);
  await expect(page.locator('#hud-toast')).toContainText('Plains · Attacker +25% strength');
  await page.locator('#btn-history').click();
  await expect(page.locator('#chronicle-pages')).toContainText('Plains · Attacker +25% strength');
});

for (const width of [390, 1440]) {
  test('an archer can fire two tiles across blocked ground at ' + width, async ({page}, info) => {
    const height = width === 390 ? 844 : 900;
    await page.setViewportSize({width, height});
    await page.goto('/');
    await page.evaluate(async () => {
      await (await import('/visual/scenes.js')).prepareScene('foreign-standards');
      const {loadGameState, saveGameState} = await import('/src/storage/saveStore.ts');
      const state = await loadGameState('autosave');
      const rival = state.units['rome-test'];
      const pos = {x:20,y:14};
      Object.assign(rival,{pos:{x:20,y:16},hp:6});
      state.units = {archer:{...rival, id:'archer', typeId:'archer', pos, ownerCivId:state.civs.find(c=>c.isHuman).id}, [rival.id]:rival};
      for (const [y,terrain] of [[14,'grassland'],[15,'mountain'],[16,'grassland']]) state.map.tiles[y*state.map.width+20].terrain = terrain;
      state.rngState = 149;
      await saveGameState('autosave',state);
    });
    await page.reload();
    await page.locator('#start-continue').click();
    await page.getByRole('button',{name:'Acknowledge'}).click();
    const x = width/2, y = height/2;
    await selectHomeGarrison(page);
    const shoot = page.getByRole('button',{name:'Shoot · 2 tiles'});
    await shoot.click();
    await expect(shoot).toHaveAttribute('aria-pressed','true');
    await expect(page.locator('#unit-position')).toContainText('red enemy target');
    await page.mouse.click(x-64,y-32);
    await expect(shoot).toHaveAttribute('aria-pressed','true');
    const panel = page.locator('#combat-preview');
    await expect(panel).toContainText('Chance to hit');
    await expect(panel).toContainText('−2 HP');
    await page.screenshot({path:info.outputPath('archer-targeting.png')});
    if (width === 390) await panel.getByRole('button',{name:'Fire shot'}).click();
    else {
      await page.mouse.move(x-128,y+64);
      await expect(page.locator('#app canvas')).toHaveAttribute('aria-description','Shoot from here');
      await page.mouse.click(x-128,y+64);
    }
    await expect(page.locator('#hud-toast')).toContainText(/Archer hit .+ for −2 HP/);
    await page.locator('#btn-history').click();
    await expect(page.locator('#chronicle-pages')).toContainText('2 damage · 4 HP left');
  });
}

for (const [width, kind] of [[390, 'camp'], [1440, 'city']]) {
  test('an archer can inspect and fire on the ' + kind + ' defense at ' + width, async ({page}, info) => {
    const height = width === 390 ? 844 : 900;
    await page.setViewportSize({width,height});
    await page.goto('/');
    await page.evaluate(async kind => {
      await (await import('/visual/scenes.js')).prepareScene('foreign-standards');
      const {loadGameState,saveGameState} = await import('/src/storage/saveStore.ts');
      const s = await loadGameState('autosave');
      const human = s.civs.find(c => c.isHuman), rival = s.units['rome-test'];
      const target = {x:20,y:16}, tile = s.map.tiles[16*s.map.width+20];
      tile.terrain = 'grassland';
      tile.hasBarbarianCamp = kind === 'camp';
      if (kind === 'city') {
        const city = Object.values(s.cities).find(c => c.ownerCivId === rival.ownerCivId);
        tile.terrain = 'forest';
        city.pos = target;
        city.buildings = ['city_walls'];
      }
      s.units = {archer:{...rival,id:'archer',typeId:'archer',ownerCivId:human.id,pos:{x:20,y:14}}};
      s.rngState = 7;
      await saveGameState('autosave',s);
    },kind);
    await page.reload();
    await page.locator('#start-continue').click();
    await page.getByRole('button',{name:'Acknowledge'}).click();
    await selectHomeGarrison(page);
    await page.getByRole('button',{name:'Shoot · 2 tiles'}).click();
    const panel = page.locator('#combat-preview');
    await expect(panel.locator('#combat-def-name')).toContainText(kind === 'camp' ? 'Camp guards · 2 HP' : 'militia · 4 HP');
    await expect(panel.locator('#combat-def-str')).toHaveText(kind === 'camp' ? '1' : '3.7');
    if (kind === 'city') await expect(panel.locator('#combat-ground-effect')).toHaveText('Defense +85% · Forest +20% · Palace +15% · City Walls +50%');
    await panel.screenshot({path:info.outputPath(kind + '-defense.png')});
    await panel.getByRole('button',{name:'Fire shot'}).click();
    await expect(page.locator('#hud-toast')).toContainText(kind === 'camp' ? 'Ready for occupation' : /Archer hit .+ for −2 HP/);
  });
}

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

test('the painted unit badges distinguish owners up close and give way to stack labels in the strategic view', async ({ page }) => {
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
        return [unit.ownerCivId, { title: title?.text, height: title?.getBounds().height, visible: badge.visible }];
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
  expect(read.near.civ_rome.title).toBe('Rome · At war');
  expect(read.near.civ_egypt.title).toBe('Egypt · At peace');
  expect(read.near.civ_barbarians).toBeUndefined();
  expect(read.near.civ_rome.height).toBeGreaterThanOrEqual(14);
  // Zoomed out, lone soldiers drop their badges; only stacks and Armies stay labelled.
  expect(read.far.civ_rome.visible).toBe(false);
  expect(read.far.civ_egypt.visible).toBe(false);
  expect(read.allied.civ_egypt.title).toBe('Egypt · Allied');
  expect(read.shared.civ_rome.title).toBe('Rome · At war');
  expect(read.shared.civ_barbarians.title).toBe('Barbarians · At war');
  expect(read.shared.civ_england).toBeUndefined();
});
