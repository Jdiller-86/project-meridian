import { endTurn, chooseCivilization, enterCampaign, openSetupOptions } from './enter-campaign.mjs';
import { expect, test } from '@playwright/test';

async function start(page, scene) {
  await page.goto('/');
  await page.locator('#campaign-choices:not([inert])').waitFor();
  await page.evaluate(
    async (name) => (await import('/visual/scenes.js')).prepareScene(name),
    scene,
  );
  await page.reload();
  await enterCampaign(page);
}

test('a saved Egyptian wonder is readable in the city holdings after a change of owner', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    await (await import('/visual/scenes.js')).prepareScene('orders');
    const { loadGameState, saveGameState } = await import('/src/storage/saveStore.ts');
    const state = await loadGameState('autosave');
    state.cities.city_rome_1.wonders = ['Hanging Gardens'];
    await saveGameState('autosave', state);
  });
  await page.reload();
  await enterCampaign(page);
  await page.getByRole('button', { name: /Rome · Loyalty/ }).click();
  await page.getByRole('button', { name: 'Holdings', exact: true }).click();
  const holding = page.locator('#city-buildings .city-entry').filter({ hasText: 'Hanging Gardens' });
  await expect(holding).toContainText('Ancient wonder');
  await expect(holding.locator('img')).toHaveJSProperty('naturalWidth', 192);
});

test('a galley saved in a city can be selected on its coastal tile after loading', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.evaluate(async () => {
    await (await import('/visual/scenes.js')).prepareScene('orders');
    const { loadGameState, saveGameState } = await import('/src/storage/saveStore.ts');
    const state = await loadGameState('autosave');
    const { x, y } = state.cities.city_rome_1.pos;
    for (const tile of state.map.tiles) {
      if (Math.abs(tile.x - x) <= 1 && Math.abs(tile.y - y) <= 1)
        tile.terrain = tile.x === x + 1 && tile.y === y ? 'coast' : 'grassland';
    }
    Object.values(state.units).find(u => u.typeId === 'galley').pos = { x, y };
    await saveGameState('autosave', state);
  });
  await page.reload();
  await enterCampaign(page);
  await page.mouse.click(720 + 64, 450 + 32);
  await expect(page.locator('#unit-name')).toHaveText('Galley');
  await expect(page.locator('#hud-terrain')).toHaveText('Coast');
  await expect(page.locator('#unit-field-note')).toContainText('Celestial Navigation');
});

test('city production, loyalty, diplomacy and trade controls', async ({ page }) => {
  await start(page, 'orders');
  await page.getByRole('button', { name: /Rome · Loyalty/ }).click();
  await expect(page.getByRole('dialog', { name: /Population 1.*Rome/ })).toBeVisible();
  await expect(page.locator('#city-modal')).toContainText('Loyalty 65/100');
  await expect(page.locator('#loyalty-page')).toBeVisible();
  await page.locator('#city-modal [data-section="production"]').click();
  await expect(page.getByRole('progressbar', { name: 'City production' })).toHaveJSProperty(
    'value',
    5,
  );
  await page.locator('#btn-rush-buy').click();
  await page.getByRole('button', { name: /Confirm rush/ }).click();
  await expect(page.locator('#city-active-prod')).toContainText('No active production');
  await page.locator('#city-build-list [data-city-action^=add-]').first().click();
  await expect(page.locator('#city-active-prod')).toContainText('Producing');
  await page.keyboard.press('Escape');
  await page.locator('#btn-diplomacy').click();
  await expect(page.locator('#dip-content')).toContainText('Relationship');
  await page.getByRole('checkbox', { name: 'Egypt offers Silk' }).check();
  await page.getByRole('button', { name: 'Use counteroffer' }).click();
  await page.getByRole('button', { name: 'Propose deal' }).click();
  await expect(page.locator('#dip-content')).toContainText('Importing Silk');
  await expect(page.locator('#dip-deals')).toContainText('12 gold paid · 15 turns left');
  await page.getByRole('button', { name: 'Offer alliance' }).click();
  await page.getByRole('button', { name: 'Acknowledge' }).click();
  await expect(page.locator('#dip-status')).toHaveText('Allied');
  await page.getByRole('button', { name: 'Declare war', exact: true }).click();
  await expect(page.locator('#dip-war-terms')).toContainText('betrays your alliance');
  await page.getByRole('button', { name: 'Stay at peace' }).click();
  await expect(page.locator('#dip-status')).toHaveText('Allied');
  await page.getByRole('button', { name: 'Declare war', exact: true }).click();
  await page.getByRole('button', { name: 'Confirm war' }).click();
  await page.getByRole('button', { name: 'Acknowledge' }).click();
  // War cancels the trade deal; the court record keeps only the war score in effect.
  await expect(page.locator('#dip-deals li')).toHaveCount(1);
  await expect(page.locator('#dip-deals')).toContainText('War score');
  await expect(page.getByRole('button', { name: 'Propose peace' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Propose deal' })).toBeHidden();
});

for (const width of [390, 1280]) {
  test('diplomacy keeps each court’s terms and agreements separate at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await start(page, 'embassies');
    if (!(await page.locator('#btn-diplomacy').isVisible())) await page.locator('#btn-actions').click();
    await page.locator('#btn-diplomacy').click();
    const screen = page.getByRole('dialog', { name: 'Diplomacy' });
    const roster = screen.getByRole('navigation', { name: 'Foreign courts' });
    await expect(roster.getByRole('button')).toHaveCount(4);
    await expect(roster).not.toContainText('America');
    await expect(screen.locator('#dip-deals')).toContainText('6 turns left');
    await roster.getByRole('button', { name: /Greece/ }).click();
    await expect(screen.locator('#dip-leader')).toHaveText('Pericles');
    await expect(screen.locator('#dip-portrait')).toHaveAttribute('src', /greece.webp$/);
    await expect(screen.locator('#dip-agreements')).toBeHidden();
    await screen.locator('#dip-relations summary').click();
    await expect(screen.locator('#dip-factors')).toContainText('Your borders compete for 8 tiles.');
    const iron = screen.getByRole('checkbox', { name: 'You offer Iron' });
    await expect(iron).toHaveCSS('background-image', /socket\.webp/);
    await iron.focus();
    await page.keyboard.press('Space');
    await expect(iron).toBeChecked();
    await expect(iron).toHaveCSS('background-image', /checked\.webp/);
    await expect(roster.getByRole('button', { name: /Greece/ })).toHaveCSS('border-image-source', /pine\.webp/);
    const price = screen.getByRole('spinbutton', { name: 'Greece offers in gold' });
    await price.fill('61');
    await expect(screen.getByRole('button', { name: 'Propose deal' })).toBeDisabled();
    await expect(screen.locator('#dip-offer')).toContainText('available gold');
    await price.fill('40');
    await screen.getByRole('button', { name: 'Use counteroffer' }).click();
    await expect(screen.locator('#dip-exchanges')).toBeHidden();
    const agreed = await price.inputValue();
    expect(Number(agreed)).toBeGreaterThan(0);
    expect(Number(agreed)).toBeLessThan(40);
    await screen.getByRole('button', { name: 'Propose deal' }).click();
    await expect(screen.locator('#dip-receipt')).toBeInViewport();
    await expect(screen.locator('#dip-receipt')).toContainText('Greece accepted the deal.');
    await screen.getByRole('button',{name:'View record'}).click();
    await expect(screen.locator('#dip-ledger-title')).toBeFocused();
    await expect(screen.locator('#dip-latest')).toContainText('Trade agreement signed');
    await expect(screen.locator('#dip-latest')).toContainText('You gave Greece Iron.');
    await expect(screen.locator('#dip-deals')).toContainText(agreed + ' gold received');
    await screen.getByRole('spinbutton', { name: 'You offer in gold' }).fill('5');
    await screen.getByRole('button', { name: 'Send gift' }).click();
    await expect(screen.locator('#dip-latest')).toContainText('You gave Greece 5 gold.');
    await screen.locator('#dip-earlier summary').click();
    await expect(screen.locator('#dip-earlier ol')).toContainText(agreed + ' gold.');
    await expect(screen.locator('#dip-factors')).toContainText('Your gift is remembered for 15 more turns.');
    await roster.getByRole('button', { name: /Mongolia/ }).click();
    await expect(screen.locator('#dip-response')).toBeHidden();
    await expect(screen.locator('#dip-exchanges')).toBeHidden();
    await expect(screen.locator('#dip-form')).toBeHidden();
    await screen.getByRole('button', { name: 'Propose peace' }).click();
    await page.getByRole('button', { name: 'Acknowledge' }).click();
    await expect(screen.locator('#dip-status')).toHaveText('At peace');
    await expect(screen.locator('#dip-form')).toBeVisible();
    expect(await screen.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(screen).toBeHidden();
    await expect(page.locator(width === 390 ? '#btn-actions' : '#btn-diplomacy')).toBeFocused();
  });
}

for (const width of [390, 1280]) {
  test('the map opens the active court’s incoming proposals and clears the last notice at ' + width, async ({page}, info) => {
    await page.setViewportSize({width, height:844});
    await page.goto('/');
    await page.evaluate(async () => {
      await (await import('/visual/scenes.js')).prepareScene('embassies');
      const {loadGameState,saveGameState} = await import('/src/storage/saveStore.ts');
      const state = await loadGameState('autosave');
      const proposal = (id, fromCivId, toCivId) => ({
        id, fromCivId, toCivId, kind:'friendship', expiresTurn:state.turn + 1,
      });
      state.pendingOffers = [
        proposal('from-egypt', 'civ_egypt', 'civ_rome'),
        proposal('from-greece', 'civ_greece', 'civ_rome'),
        proposal('for-egypt', 'civ_rome', 'civ_egypt'),
        {...proposal('expired', 'civ_england', 'civ_rome'), expiresTurn:state.turn - 1},
      ];
      await saveGameState('autosave', state);
    });
    await page.reload();
    await enterCampaign(page);

    const notice = page.locator('#btn-diplomacy-inbox');
    const inbox = page.locator('#dip-inbox');
    if (width === 390) await expect(page.locator('#btn-diplomacy')).toBeHidden();
    await expect(notice.locator('strong')).toBeVisible();
    await expect(notice.locator('strong')).toHaveText('2');
    await expect(notice).toHaveAccessibleName('Diplomacy inbox, 2 incoming proposals');
    await expect(notice).toBeInViewport({ratio:1});
    await page.screenshot({path:info.outputPath('diplomacy-inbox.png')});
    await notice.click();
    await expect(page.locator('#dip-inbox-title')).toBeFocused();
    await expect(inbox.locator('.dip-offer-card')).toHaveCount(2);
    await inbox.locator('.dip-offer-card').filter({hasText:'Egypt'}).getByRole('button', {name:'Decline'}).click();
    await page.locator('#dip-close').click();

    await expect(notice.locator('strong')).toHaveText('1');
    await expect(notice).toHaveAccessibleName('Diplomacy inbox, 1 incoming proposal');
    await page.locator('#btn-review-orders').click();
    await page.getByRole('button', {name:/Open diplomacy inbox.*1 proposal waiting/}).click();
    await expect(inbox.locator('.dip-offer-card')).toHaveCount(1);
    await expect(inbox).toContainText('Greece');
    await inbox.getByRole('button', {name:'Accept'}).click();
    await expect(page.getByText('Accepted Greece’s friendship proposal.')).toBeVisible();
    await expect(inbox).toBeHidden();
    await page.locator('#dip-close').click();
    await expect(notice).toBeHidden();
  });
}

test('reopening a saved court separates an old exchange from an expired agreement', async ({page}) => {
  await page.goto('/');
  await page.evaluate(async () => {
    await (await import('/visual/scenes.js')).prepareScene('embassies');
    const {loadGameState,saveGameState} = await import('/src/storage/saveStore.ts');
    const state = await loadGameState('autosave');
    state.turn = 17;
    const pair = state.diplomacy['civ_greece/civ_rome'];
    pair.friendshipUntil = 16;
    pair.delegations = ['civ_rome'];
    const history = [{turn:1,title:'Friendship with Greece',body:'Both courts pledged peace until turn 16.',
      civIds:['civ_rome','civ_greece']}];
    await saveGameState('autosave',state,history);
  });
  await page.reload();
  await enterCampaign(page);
  await page.locator('#btn-diplomacy').click();
  const court = page.locator('#diplomacy');
  await court.locator('[data-court=civ_greece]').click();
  await expect(court.locator('#dip-deals')).toContainText('Your delegation in Greece');
  await expect(court.locator('#dip-deals')).not.toContainText('Declared friendship');
  await expect(court.locator('#dip-latest')).toContainText('Friendship with Greece');
  await court.getByRole('spinbutton',{name:'You offer in gold'}).fill('5');
  await court.getByRole('button',{name:'Send gift'}).click();
  await court.locator('#dip-close').click();
  if (!(await page.locator('#btn-save').isVisible())) await page.locator('#btn-actions').click();
  await page.locator('#btn-save').click();
  await page.locator('#new-save').getByRole('button',{name:'Create save'}).click();
  await expect(page.locator('#save-library')).toBeHidden();
  await page.reload();
  await page.locator('#start-manual').click();
  await page.locator('#save-list [data-kind=manual]').first().getByRole('button',{name:'Load',exact:true}).click();
  await page.locator('#hud:not([inert])').waitFor();
  await enterCampaign(page);
  await page.locator('#btn-diplomacy').click();
  await court.locator('[data-court=civ_greece]').click();
  await expect(court.locator('#dip-latest')).toContainText('You gave Greece 5 gold.');
  await court.locator('#dip-earlier summary').click();
  await expect(court.locator('#dip-earlier ol')).toContainText('Friendship with Greece');
  await court.locator('[data-court=civ_mongolia]').click();
  await expect(court.locator('#dip-ledger')).not.toContainText('5 gold');
});

test('diplomacy shows exploration guidance before first contact', async ({ page }) => {
  await start(page, 'no-contacts');
  await page.locator('#btn-diplomacy').click();
  await expect(page.getByText('No foreign contacts yet')).toBeVisible();
  await expect(page.locator('#dip-content')).toBeHidden();
  await expect(page.locator('#dip-portrait')).not.toHaveAttribute('src', /./);
});

for (const width of [390,1280]) test('envoys, charts and treaty city maps at ' + width, async ({page}, info) => {
  test.setTimeout(120_000); // A long court session: about 36s on an idle machine.
  await page.setViewportSize({width,height:844});
  await start(page,'embassies');
  if (!(await page.locator('#btn-diplomacy').isVisible())) await page.locator('#btn-actions').click();
  await page.locator('#btn-diplomacy').click();
  const court = page.locator('#diplomacy');
  await court.getByRole('button',{name:/England/}).click();
  await court.getByRole('button',{name:'Denounce',exact:true}).click();
  await court.getByRole('button',{name:'Confirm denunciation'}).click();
  await page.getByRole('button',{name:'Acknowledge'}).click();
  await expect(court.locator('#dip-status')).toHaveText('Denounced');
  await court.getByRole('button',{name:/Greece/}).click();
  await expect(court.locator('#dip-atlas')).toBeHidden();
  const offer = court.getByRole('button',{name:/Review offer/});
  await offer.click();
  if (width === 1280) {
    await court.locator('#dip-envoys').scrollIntoViewIfNeeded();
    await page.screenshot({path:info.outputPath('negotiation.png')});
  }
  await expect(court.getByRole('checkbox',{name:'You offer Iron'})).toBeChecked();
  await expect(court.locator('#dip-agreements')).toBeHidden();
  await court.getByRole('button',{name:'Send delegation'}).click();
  await expect(court.locator('#dip-send_delegation-note')).toContainText('in residence');
  await expect(court.locator('#dip-deals')).toContainText('Your delegation in Greece');
  await expect(court.locator('#dip-latest')).toContainText('Delegation received');
  const charts = court.getByRole('checkbox',{name:'Greece offers survey charts'});
  await charts.check();
  await court.getByRole('spinbutton',{name:'You offer in gold'}).fill('20');
  await court.getByRole('button',{name:'Propose deal'}).click();
  await expect(charts).toBeDisabled();
  const denounce = court.getByRole('button',{name:'Denounce',exact:true});
  await denounce.click();
  await court.getByRole('button',{name:'Cancel',exact:true}).click();
  await court.getByRole('button',{name:'Declare friendship'}).click();
  await page.getByRole('button',{name:'Acknowledge'}).click();
  await expect(court.getByRole('button',{name:'Declare war',exact:true})).toBeDisabled();
  await expect(court.locator('#dip-receipt')).toBeInViewport();
  await court.getByRole('button',{name:'View record'}).click();
  await expect(court.locator('#dip-latest')).toContainText('Friendship with Greece');
  await expect(court.locator('#dip-deals')).toContainText('15 turns left');
  await court.locator('#dip-earlier summary').click();
  await expect(court.locator('#dip-earlier ol')).toContainText('survey charts');
  await expect(court.locator('#dip-earlier ol')).toContainText('Delegation received');
  await page.screenshot({path:info.outputPath('court-record-'+width+'.png')});
  await court.locator('#dip-atlas summary').click();
  const city = court.getByRole('button',{name:/Locate .* on the map/}).first();
  await expect(city).toBeVisible();
  await court.locator('#dip-atlas').scrollIntoViewIfNeeded();
  await page.screenshot({path:info.outputPath('treaty-'+width+'.png')});
  await city.click();
  await expect(court).toBeHidden();
  await expect(page.locator('#app canvas').first()).toBeVisible();
  const center = await page.evaluate(async () => {
    const state = await (await import('/src/storage/saveStore.ts')).loadGameState('autosave');
    return Object.values(state.cities).find(c => c.name === 'Athens').pos;
  });
  await expect.poll(async () => {
    await page.mouse.move(width / 2 + 2,422);
    await page.mouse.move(width / 2,422);
    return page.locator('#hud-coord').textContent();
  }).toBe('(' + center.x + ', ' + center.y + ')');
  await page.screenshot({path:info.outputPath('city-map-'+width+'.png')});
});

for (const [width, height] of [[390,844], [1280,720], [844,390]]) {
  test('city header stays in place while scrolling to the last project at ' + width, async ({page}) => {
    await page.setViewportSize({width,height});
    await start(page, 'orders');
    await page.getByRole('button',{name:/Rome · Loyalty/}).click();
    const city = page.locator('#city-modal');
    const pages = city.locator('#city-pages');
    await city.locator('[data-section=production]').click();
    const close = city.getByRole('button',{name:'Close city'});
    const header = city.locator('.city-mast');
    const before = await header.boundingBox(), button = await close.boundingBox();
    const body = await pages.boundingBox();
    await page.mouse.move(body.x + body.width / 2, body.y + Math.min(body.height / 2, 50));
    await page.mouse.wheel(0, 5000);
    await expect.poll(() => pages.evaluate(el => el.scrollTop > 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - 1)).toBe(true);
    expect(await header.boundingBox()).toEqual(before);
    expect(await close.boundingBox()).toEqual(button);
    expect(await city.evaluate(el => el.scrollTop)).toBe(0);
    await page.mouse.click(button.x + button.width / 2, button.y + button.height / 2);
    await expect(city).toBeHidden();
  });
}

for (const width of [390, 1280]) {
  test('city queue, territory assignments and holdings survive reopening at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await start(page, 'orders');
    const open = async () => {
      await page.getByRole('button', { name: /Rome · Loyalty/ }).click();
      await page.locator('#city-modal [data-section=production]').click();
    };
    await open();
    const city = page.locator('#city-modal');
    const warrior = city.locator('#city-build-list').getByRole('link', { name: 'Warrior', exact: true });
    await warrior.click();
    await expect(page.locator('#codex-modal article h3')).toHaveText('Warrior');
    await page.keyboard.press('Escape');
    await expect(warrior).toBeFocused();
    await expect(city.locator('#city-queue li')).toHaveCount(1);
    await city.getByRole('button', { name: 'Queue Warrior', exact: true }).click();
    await city.getByRole('button', { name: 'Queue Temple', exact: true }).click();
    const queue = city.locator('#city-queue li');
    await expect(queue).toHaveCount(3);
    for (const button of await queue.getByRole('button').all()) {
      const { width, height, offset } = await button.evaluate(el => {
        const frame = el.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(el);
        const symbol = range.getBoundingClientRect();
        return { width: frame.width, height: frame.height, offset: symbol.left + symbol.width / 2 - (frame.left + frame.width / 2) };
      });
      expect(width).toBe(height);
      expect(Math.abs(offset)).toBeLessThan(1);
    }
    await city.getByRole('button', { name: 'Move Temple earlier' }).click();
    await expect(queue.nth(1)).toContainText('Temple');
    await queue.last().getByRole('button', { name: 'Remove Warrior' }).click();
    await city.getByRole('button', { name: 'Citizens', exact: true }).click();
    const territory = city.locator('#city-territory');
    const workers = territory.locator('.plot-citizen');
    await expect(workers).toHaveCount(1);
    await expect.poll(() => workers.first().evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
    await expect(territory.locator('.plot-pin')).toHaveCount(0);
    const pin = city.locator('#city-plots button').last();
    const name = await pin.getAttribute('aria-label');
    await pin.click();
    await expect(city.getByRole('button', { name: name.replace('Pin', 'Unpin'), exact: true })).toBeVisible();
    await expect(city.locator('#city-workers')).toContainText('1 pinned');
    const pinnedTile = territory.getByRole('button', { pressed: true });
    await expect(pinnedTile).toHaveAccessibleDescription('Working · pinned');
    await expect(pinnedTile.locator('.plot-citizen')).toHaveCount(1);
    await expect(pinnedTile.locator('.plot-pin')).toHaveCount(1);
    await expect(workers).toHaveCount(1);
    await city.getByRole('button', { name: 'Holdings', exact: true }).click();
    await expect(city.locator('#city-survey')).toContainText('Connected resources');
    expect(await city.evaluate(e => e.scrollWidth <= e.clientWidth)).toBe(true);
    await page.keyboard.press('Escape');
    await open();
    await expect(queue).toHaveCount(2);
    await city.locator('#btn-rush-buy').click();
    await city.getByRole('button', { name: /Confirm rush/ }).click();
    await expect(city.locator('#city-active-prod')).toContainText('Temple');
    await expect(queue).toHaveCount(1);
  });
}

test('Move on a coastal tile launches a passage and Move on a transport boards it', async ({ page }, testInfo) => {
  await page.goto('/');
  await page.evaluate(async () => {
    await (await import('/visual/scenes.js')).prepareScene('orders');
    const {loadGameState, saveGameState} = await import('/src/storage/saveStore.ts');
    const state = await loadGameState('autosave');
    state.civs.find(c => c.isHuman).unlockedTechs.push('navigation');
    const {x,y} = state.cities.city_rome_1.pos;
    Object.assign(state.map.tiles[y * state.map.width + x - 1], {terrain:'coast', resource:null, hasBarbarianCamp:false});
    await saveGameState('autosave', state);
  });
  await page.reload();
  await enterCampaign(page);
  // Project the fixture's two tiles through the real camera, including the user's zoom.
  await page.evaluate(async () => {
    const module = performance.getEntriesByType('resource').find(r => /\/IsoMapView\.[jt]s(?:\?|$)/.test(r.name));
    const {IsoMapView} = await import(module.name);
    const select = IsoMapView.prototype.setSelectedUnit;
    IsoMapView.prototype.setSelectedUnit = function(id) {
      window.coastalPoint = dx => {
        const {x,y} = this.state.cities.city_rome_1.pos;
        const column = this.displayColumn(x + dx);
        const bounds = this.app.canvas.getBoundingClientRect();
        return {x:bounds.left + this.world.x + (column-y)*64*this.zoom,
          y:bounds.top + this.world.y + ((column+y)*32 + 32)*this.zoom};
      };
      return select.call(this,id);
    };
  });
  await page.getByRole('button', {name:/Army ready to merge/}).click();
  const order = async (dx, label) => {
    await page.locator('#btn-move').click();
    const {x,y} = await page.evaluate(dx => window.coastalPoint(dx), dx);
    await page.mouse.move(x,y);
    await expect(page.getByLabel('World map', {exact:true})).toHaveAttribute('aria-description', label);
    await page.mouse.click(x,y);
  };
  await order(-1, 'Embark · This turn');
  const coast = await page.evaluate(() => window.coastalPoint(-1));
  await page.mouse.click(coast.x,coast.y);
  await expect(page.locator('#unit-status')).toHaveText('Coastal passage · Out of moves');
  await expect(page.locator('#btn-attack')).toBeHidden();
  await page.screenshot({path:testInfo.outputPath('coastal-passage.png')});
  const home = await page.evaluate(() => window.coastalPoint(0));
  await page.mouse.click(home.x + 31,home.y - 5); // Select the soldier beside the city.
  await order(1, 'Board Galley');
  await expect(page.locator('#unit-name')).toHaveText('Galley');
  await expect(page.locator('#stack-trigger')).toHaveText('Cargo · 1/2');
});

test('stack orders, boarding, landing and army formation', async ({ page }) => {
  await start(page, 'orders');
  await page.getByRole('button', { name: /Army ready to merge/ }).click();
  await expect(page.locator('#stack-tabs button')).toHaveCount(3);
  await page.locator('#transport-orders button').first().click();
  await expect(page.locator('#unit-name')).toHaveText('Galley');
  await page.getByRole('button', { name: 'Cargo · 1/2' }).click();
  await page.getByRole('button', { name: /Load Warrior/ }).first().click();
  await page.getByRole('button', { name: 'Cargo · 2/2' }).click();
  await expect(page.getByRole('button', { name: /Load Warrior/ })).toHaveCount(0);
  await page.locator('#stack-tabs button').filter({ hasText: 'Warrior' }).first().click();
  await expect(page.locator('#unit-status')).toHaveText('Embarked');
  await expect(page.locator('#stack-tabs button[aria-pressed=true]')).toContainText('Embarked');
  await expect(page.locator('#transport-orders button').first()).toContainText('Land at');
  await page.locator('#transport-orders button').first().click();
  await expect(page.getByRole('button', { name: /Land at/ }).first()).toBeHidden();
  await start(page, 'orders');
  await page.getByRole('button', { name: /Army ready to merge/ }).click();
  await page.locator('#btn-form-army').click();
  await page.getByRole('button', { name: 'Acknowledge' }).click();
  await expect(page.locator('#unit-name')).toContainText('Warrior Army');
  await expect(page.locator('#unit-thumb')).toHaveAttribute('src', '/assets/armies/portraits/warrior.webp');
  await page.locator('#unit-thumb').evaluate(img => img.decode());
  await page.locator('#btn-fortify').click();
  await expect(page.locator('#unit-name')).toHaveText('Galley');
  await expect(page.locator('#unit-thumb')).toHaveAttribute('src', /\/units\/galley\//);
});

test('a wounded unit can rest, pass orders and wake without recovering spent movement', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await start(page, 'rest');
  await page.getByRole('button', { name: /Army ready to merge/ }).click();
  await expect(page.locator('#unit-stats')).toContainText('HP 1/6');
  await page.getByRole('button', { name: 'Rest (+4 HP)', exact: true }).click();
  await expect(page.locator('#unit-name')).toHaveText('Galley');
  await expect(page.locator('#btn-rest')).toBeHidden();
  // The camera follows the galley after the warrior rests.
  await page.mouse.move(720 - 64 + 31, 450 - 32 - 5);
  await expect(page.locator('#hud-feature')).toContainText('Select garrison');
  await page.mouse.click(720 - 64 + 31, 450 - 32 - 5);
  await page.getByRole('button', { name: '3 units here' }).click();
  await page.locator('#stack-tabs button').filter({ hasText: 'Resting' }).click();
  await expect(page.locator('#unit-status')).toHaveText('Resting · +4 HP/turn');
  await expect(page.locator('#btn-fortify')).toBeHidden();
  await page.getByRole('button', { name: 'Wake', exact: true }).click();
  await expect(page.locator('#unit-status')).toHaveText('Out of moves');
  await expect(page.locator('#unit-stats')).toContainText('HP 1/6');
  await expect(page.locator('#btn-rest')).toBeDisabled();
});

test('group orders are contextual, cancellable and move all ready units just once', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await start(page, 'orders');
  // One unit per tile: a group move takes one combat unit, so the warrior escorts two settlers.
  await page.evaluate(async () => {
    const { loadGameState, saveGameState } = await import('/src/storage/saveStore.ts');
    const state = await loadGameState('autosave');
    for (const id of ['test-unit-1', 'test-unit-2']) state.units[id].typeId = 'settler';
    await saveGameState('autosave', state);
  });
  await page.reload();
  await enterCampaign(page);
  const roster = page.locator('#stack-roster');
  const startGroup = async () => {
    await page.getByRole('button', { name: '3 units here' }).click();
    await page.getByRole('button', { name: 'Move 3 units together' }).click();
    await expect(roster).toBeHidden();
    await expect(page.locator('#unit-position')).toContainText('destination for 3 units');
  };
  await page.keyboard.press('n');
  await expect(page.locator('#unit-name')).toHaveText('Warrior');
  await expect(roster).toBeHidden();
  const origin = await page.locator('#unit-position').innerText();
  const [x, y] = origin.match(/\d+/g).map(Number);
  await startGroup();
  await page.keyboard.press('Escape');
  await expect(page.locator('#unit-position')).toHaveText(origin);
  await startGroup();
  await page.mouse.click(720 + 64, 450 + 32); // A galley on a water tile.
  await expect(page.locator('#btn-move')).toHaveText('Cancel group move');
  await page.mouse.click(720 - 64, 450 + 32); // The common land destination.
  await expect(page.locator('#unit-name')).toHaveText('Galley');
  await expect(page.locator('#stack-trigger')).toHaveText('Cargo · 0/2');
  await expect(page.locator('#btn-move')).toHaveAttribute('aria-pressed', 'false');
  await page.mouse.click(720 - 128, 450); // The camera now centres on the galley, one tile east.
  await expect(page.locator('#unit-position')).toHaveText(`Tile (${x}, ${y + 1})`);
  await page.getByRole('button', { name: '3 units here' }).click();
  await expect(roster.getByRole('button', { name: /Out of moves/ })).toHaveCount(3);
  await expect(page.locator('#btn-move-group')).toBeHidden();
});

test('a researched replacement can be bought on home ground and is explained abroad', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.evaluate(async () => {
    await (await import('/visual/scenes.js')).prepareScene('unit-cycle');
    const { loadGameState, saveGameState } = await import('/src/storage/saveStore.ts');
    const state = await loadGameState('autosave');
    const human = state.civs.find(c => c.isHuman);
    human.unlockedTechs.push('rifling');
    human.gold = 50;
    const away = { ...state.units.rider, typeId: 'musketman', movesLeft: 1 };
    const home = { ...away, id: 'home-guard', pos: state.cities.city_rome_1.pos };
    state.units = { [away.id]: away, [home.id]: home };
    state.map.tiles[away.pos.y * state.map.width + away.pos.x].ownerCivId = null;
    await saveGameState('autosave', state);
  });
  await page.reload();
  await enterCampaign(page);
  await page.keyboard.press('n');
  const upgrade = page.getByRole('button', { name: 'Upgrade to Rifleman · 45 gold' });
  await expect(upgrade).toBeDisabled();
  await expect(page.locator('#upgrade-note')).toHaveText('Return to your territory');
  await expect(page.locator('#upgrade-note')).toHaveCSS('color', await page.locator('#unit-stats').evaluate(el => getComputedStyle(el).color));
  await page.keyboard.press('n');
  await expect(upgrade).toBeEnabled();
  await expect(page.locator('#upgrade-note')).toHaveText('Attack 4 → 6 · Defense 5 → 7. Uses remaining movement.');
  await upgrade.click();
  await expect(page.locator('#hud-toast')).toHaveText('Musketman upgraded to Rifleman');
  await page.locator('#btn-history').click();
  await expect(page.locator('#event-history')).toContainText('Refitted as Rifleman for 45 gold.');
});

test('a scout can start and stop auto-exploration from its unit bar', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.evaluate(async () => {
    await (await import('/visual/scenes.js')).prepareScene('unit-cycle');
    const { loadGameState, saveGameState } = await import('/src/storage/saveStore.ts');
    const state = await loadGameState('autosave');
    const scout = { ...state.units.rider, typeId: 'scout', movesLeft: 1 };
    state.units = { [scout.id]: scout };
    const human = state.civs.find(c => c.isHuman);
    for (const tile of state.map.tiles) {
      tile.terrain = tile.y === 14 && tile.x >= 20 ? 'grassland' : 'ocean';
      tile.hasRoad = tile.hasRailroad = tile.hasVillage = tile.hasRuins = tile.hasBarbarianCamp = false;
      tile.ownerCivId = null;
    }
    human.exploredBitset.fill(0);
    human.visibleBitset.fill(0);
    for (const tile of state.map.tiles) {
      if (Math.abs(tile.x - scout.pos.x) > 3 || Math.abs(tile.y - scout.pos.y) > 3) continue;
      const index = tile.y * state.map.width + tile.x;
      human.visibleBitset[index >>> 5] |= 1 << (index & 31);
      human.exploredBitset[index >>> 5] |= 1 << (index & 31);
    }
    await saveGameState('autosave', state);
  });
  await page.reload();
  await enterCampaign(page);
  await page.keyboard.press('n');
  const toggle = page.getByRole('button', { name: 'Auto-explore', exact: true });
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await toggle.click();
  await expect(page.locator('#hud-toast')).toContainText('Scout is auto-exploring');
  await page.mouse.click(784, 482);
  await expect(page.locator('#unit-position')).toHaveText('Tile (21, 14)');
  await expect(page.locator('#unit-status')).toHaveText('Auto-exploring');
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await toggle.click();
  await expect(page.locator('#unit-status')).toHaveText('Out of moves');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
});

test('a Rifleman can select and climb a peak using the map movement order', async ({page}, info) => {
  await page.setViewportSize({width:1440,height:900});
  await page.goto('/');
  await page.evaluate(async () => {
    await (await import('/visual/scenes.js')).prepareScene('unit-cycle');
    const {loadGameState, saveGameState} = await import('/src/storage/saveStore.ts');
    const state = await loadGameState('autosave');
    const rifle = state.units.rider;
    Object.assign(rifle,{typeId:'rifleman',movesLeft:1});
    state.units = {[rifle.id]:rifle};
    Object.assign(state.map.tiles[14 * state.map.width + 21],{
      terrain:'mountain',hasRoad:true,hasRailroad:true,hasBarbarianCamp:false,
    });
    await saveGameState('autosave',state);
  });
  await page.reload();
  await enterCampaign(page);
  await page.keyboard.press('n');
  await page.locator('#btn-move').click();
  await page.mouse.move(784,482);
  await expect(page.locator('#app canvas')).toHaveAttribute('aria-description','This turn');
  await expect(page.getByRole('region',{name:'Tile information'})).toContainText('Climbing ends movement');
  await page.mouse.click(784,482);
  await expect(page.locator('#hud-forces')).toContainText('Rome · Rifleman');
  await page.mouse.click(784,482);
  await expect(page.locator('#unit-position')).toHaveText('Tile (21, 14)');
  await expect(page.locator('#unit-status')).toHaveText('Out of moves');
  await page.screenshot({path:info.outputPath('ridge-crossing.png')});
});

test('Move previews arrival by turn and carries a distant order into the next turn', async ({page}) => {
  await page.setViewportSize({width:1440,height:900});
  await page.goto('/');
  await page.evaluate(async () => {
    await (await import('/visual/scenes.js')).prepareScene('unit-cycle');
    const {loadGameState, saveGameState} = await import('/src/storage/saveStore.ts');
    const state = await loadGameState('autosave');
    state.units = {rider:state.units.rider};
    for (const tile of state.map.tiles) {
      tile.hasRoad = tile.hasRailroad = false;
      if (tile.x >= 20 && tile.x <= 23 && tile.y !== 14) tile.terrain = 'mountain';
    }
    await saveGameState('autosave',state);
  });
  await page.reload();
  await enterCampaign(page);
  await page.keyboard.press('n');
  await page.locator('#btn-move').click();
  const map = page.locator('#app canvas');
  await page.mouse.move(784,482);
  await expect(map).toHaveAttribute('aria-description','This turn');
  await page.mouse.move(912,546);
  await expect(map).toHaveAttribute('aria-description','Next turn');
  await page.mouse.click(912,546);
  await expect(page.locator('#hud-toast')).toContainText('Route queued');
  await page.mouse.click(848,514);
  await expect(page.locator('#unit-status')).toHaveText('Marching to (23, 14)');
  await expect(page.locator('#btn-cancel-route')).toBeVisible();
  await endTurn(page);
  await expect(async () => {
    const acknowledge = page.getByRole('button', {name:'Acknowledge'});
    if (await acknowledge.isVisible()) await acknowledge.click();
    expect(await page.locator('#hud-turn').textContent()).toBe('2');
  }).toPass({timeout:20000});
  await expect(page.locator('#unit-position')).toHaveText('Tile (23, 14)');
  await expect(page.locator('#btn-cancel-route')).toBeHidden();
});

test('the last movement point passes orders and the camera to the next ready unit', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await start(page, 'unit-cycle');
  await page.keyboard.press('n');
  await expect(page.locator('#unit-name')).toHaveText('Horseman');
  await expect(page.locator('#unit-status')).toHaveText('Ready for orders');
  await page.mouse.move(720, 450);
  await expect(page.locator('#hud-coord')).toHaveText('(20, 14)');
  // Move one square east, then a second. The camera stays put until the handoff.
  await page.mouse.click(720 + 64, 450 + 32);
  await expect(page.locator('#unit-name')).toHaveText('Horseman');
  await expect(page.locator('#unit-stats')).toContainText('Moves 1');
  await page.mouse.click(720 + 128, 450 + 64);
  await expect(page.locator('#unit-name')).toHaveText('Settler');
  await page.mouse.move(720, 450);
  await expect(page.locator('#hud-coord')).toHaveText('(25, 15)');
  await page.locator('#btn-fortify').click();
  await expect(page.locator('#unit-bar')).toBeHidden();
  await expect(page.locator('#btn-end-turn')).toHaveClass(/hud-btn-ready/);
  await expect(page.locator('#hud-turn')).toHaveText('1');
  await page.mouse.click(720, 450);
  await expect(page.locator('#unit-status')).toHaveText('Fortified');
  await page.mouse.click(720 - 128, 450 - 128);
  await expect(page.locator('#unit-status')).toHaveText('Out of moves');
  await page.locator('#btn-end-turn').click();
  await expect(page.locator('#unit-name')).toHaveText('Horseman');
  await expect(page.locator('#unit-status')).toHaveText('Ready for orders');
  await expect(page.locator('#unit-bar')).toBeVisible();
});

for (const ending of ['defeat', 'victory']) {
  test('campaign ending: ' + ending, async ({ page }, info) => {
    await start(page, ending);
    await expect(page.locator('#endgame-title')).toHaveText(new RegExp(ending, 'i'));
    const seal = page.locator('#endgame .victory-seal');
    await expect(seal).toHaveAttribute('src', ending === 'defeat' ? '/assets/events/defeat.webp' : '/assets/ui/icons/frames/victory.png');
    await seal.evaluate(img => img.decode());
    await expect(page.locator('#empire-stats p')).toHaveCount(6);
    if (ending === 'defeat') await page.setViewportSize({width:320, height:568});
    const actions = page.locator('.endgame-actions');
    await expect(actions.getByRole('button')).toHaveCount(5);
    await actions.locator('img').evaluateAll(images => Promise.all(images.map(img => img.decode())));
    await page.locator('#endgame').screenshot({path:info.outputPath(ending + '.png')});
    await expect(page.locator('#result-criteria img[alt="Met"]')).toHaveCount(2);
    await expect(page.locator('#result-nations li')).toHaveCount(6);
    await expect(page.locator('#result-nations li').first()).toContainText('Victor');
    const nav = page.getByRole('navigation',{name:'Campaign report'});
    await nav.getByRole('button',{name:'Compare civilizations'}).click();
    await expect(page.locator('#nation-table thead th')).toHaveCount(7);
    for (const [category,stat] of [['Economy','22,140'],['Armed forces','Battles won'],['Knowledge & culture','Great People'],['Victory paths','World Bank']]) {
      await page.getByRole('button',{name:category,exact:true}).click();
      await expect(page.locator('#nation-table')).toContainText(stat);
    }
    await page.getByRole('button',{name:'Economy',exact:true}).click();
    await page.locator('#endgame').screenshot({path:info.outputPath(ending+'-comparison.png')});
    await nav.getByRole('button',{name:'Campaign record'}).focus();
    await page.keyboard.press('Enter');
    await page.getByRole('button',{name:'Treasury',exact:true}).click();
    await expect(page.locator('#record-table tbody tr').first()).toContainText('22,140');
    await expect(page.locator('#record-chart svg')).toHaveCount(ending === 'defeat' ? 0 : 1);
    await expect(page.locator('#record-coverage')).toContainText(ending === 'defeat' ? 'Only the final figures' : 'turn 1 through turn 124');
    await page.locator('#endgame').screenshot({path:info.outputPath(ending+'-record.png')});
    await actions.getByRole('button', {name:'Main menu'}).click();
    await expect(page.locator('#start-menu')).toBeVisible();
    await page.locator('#start-continue').click();
    await expect(page.locator('#endgame-title')).toHaveText(new RegExp(ending, 'i'));
    await page.locator('#new-campaign').click();
    await expect(page.locator('#campaign-setup')).toBeVisible();
    await chooseCivilization(page);
    await page.getByRole('button', {name:'Start campaign', exact:true}).click();
    const welcome = page.getByRole('dialog', {name:'Welcome to Meridian'});
    await expect(welcome).toBeHidden();
    await expect(page.locator('#endgame')).toBeHidden();
    await expect(page.locator('#unit-name')).toHaveText('Settler');
    await expect(page.locator('#unit-field-note')).toContainText('Found City');
    await expect(page.locator('#hud:not([inert])')).toBeVisible();
  });
}

for (const [scene,title,steps] of [
  ['domination-ending','Domination',2], ['spaceflight-ending','Spaceflight',5], ['cultural-ending','Cultural',2],
]) test('campaign ending: '+title+' requirements at the winning turn', async ({page}) => {
  await start(page,scene);
  await expect(page.locator('#endgame-title')).toHaveText(title+' victory');
  await expect(page.locator('#result-criteria img[alt="Met"]')).toHaveCount(steps);
  await expect(page.locator('#result-nations li')).toHaveCount(6);
  if (title === 'Domination') {
    await expect(page.locator('#result-nations li').filter({hasText:'Eliminated'})).toHaveCount(5);
    await expect(page.locator('#continue-conquest')).toBeHidden();
  }
});

for (const touch of [false, true]) test.describe(touch ? 'touch city selection' : 'mouse city selection', () => {
  const width = touch ? 390 : 1280, height = 844;
  test.use({hasTouch:touch, viewport:{width,height}});
  test('opens a garrisoned city directly and selects its troops separately', async ({page},info) => {
    await start(page, 'orders');
    const point = (dx,dy) => touch ? page.touchscreen.tap(width/2+dx,height/2+dy) :
      page.mouse.click(width/2+dx,height/2+dy);
    // Selecting a city opens its compact orders beside the map.
    const city = page.locator('#map-orders');
    const close = () => page.locator('[data-map-order=close]').click();
    for (const dy of [0,40]) { // Buildings, then the name ribbon below the diamond.
      await point(0,dy);
      await expect(city).toBeVisible();
      await expect(page.locator('#map-orders-title')).toHaveText('Rome orders');
      await close();
    }
    await point(31,-5);
    await expect(page.locator('#stack-trigger')).toHaveText('3 units here');
    const roster = page.locator('#stack-tabs button');
    const selected = () => roster.evaluateAll(buttons => buttons.findIndex(b => b.getAttribute('aria-pressed') === 'true'));
    const first = await selected();
    expect(first).toBeGreaterThanOrEqual(0);
    // The Garrison plaque sits above the soldier; its left end stays clear of the turn alerts on phones.
    await point(-30,-55);
    await expect(city).toBeHidden();
    await expect(page.locator('#hud-feature')).toContainText('Select garrison');
    expect(await selected()).toBe((first + 1) % 3);
    await page.screenshot({path:info.outputPath('garrison.png')});
    await page.locator('.unit-location').getByRole('button', {name:'Open Rome'}).click();
    await expect(city).toBeVisible();
    await close();
    await page.getByLabel('World map', {exact:true}).focus();
    await page.keyboard.press('Enter');
    await expect(city).toBeVisible();
  });
});

for (const mode of ['select', 'Move']) test(mode + ' sends a unit to the clicked friendly city ribbon', async ({page}) => {
  await page.setViewportSize({width:1440,height:900});
  await start(page, 'seam-orders');
  if (mode === 'select') {
    await page.evaluate(async () => {
      const {loadGameState,saveGameState} = await import('/src/storage/saveStore.ts');
      const state = await loadGameState('autosave');
      const warrior = Object.values(state.units)[0];
      state.units.guard = {...warrior, id:'guard', fortified:true, pos:{x:0,y:14}};
      await saveGameState('autosave',state);
    });
    await page.reload();
    await enterCampaign(page);
  }
  await page.mouse.click(656,418);
  if (mode === 'Move') await page.locator('#btn-move').click();
  await page.mouse.move(720,490);
  if (mode === 'select') await expect(page.locator('#hud-feature')).toContainText('Move to Rome');
  await page.mouse.click(720,490);
  await expect(page.locator('#map-orders')).toBeHidden();
  // Once the order is complete, the city's ribbon opens its orders and the new garrison is selectable.
  await page.mouse.click(720,490);
  await expect(page.locator('#map-orders-title')).toHaveText('Rome orders');
  await page.locator('[data-map-order=close]').click();
  await page.mouse.click(751,445);
  await expect(page.locator('#unit-position')).toHaveText('Tile (0, 14)');
  if (mode === 'select') await expect(page.locator('#stack-trigger')).toHaveText('2 units here');
});

test('newly founded city opens from its map tile', async ({ page }) => {
  await start(page, 'orders');
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press('n');
    if (await page.locator('#btn-found-city').isVisible()) break;
  }
  await page.locator('#btn-found-city').click();
  await expect(page.locator('#map-orders-title')).toContainText('Veii');
  await page.locator('[data-map-order=close]').click();
  await page.locator('#app canvas').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#map-orders-title')).toContainText('Veii');
});

test('every illustrated Codex entry opens with decodable artwork', async ({ page }) => {
  test.setTimeout(240_000); // Decodes the artwork of every entry, more than 160 of them.
  await page.goto('/');
  await enterCampaign(page);
  await page.locator('#btn-codex').click();
  let entries = 0;
  for (const category of await page.locator('.codex-tabs button').all()) {
    await category.click();
    const items = page.locator('.codex-index button');
    await items.first().click();
    const count = await items.count();
    for (let i = 0; i < count; i++) {
      const opened = await items.nth(i).evaluate(async (button) => {
        button.click();
        const article = document.querySelector('.codex-layout article');
        const images = [...article.querySelectorAll('img')];
        await Promise.all(images.map((image) => image.decode()));
        const heading = article.querySelector('h3');
        return (
          heading?.getClientRects().length > 0 &&
          button.textContent.includes(heading.textContent) &&
          images.length > 0 &&
          images.every((image) => image.naturalWidth > 0)
        );
      });
      expect(opened).toBe(true);
      entries++;
    }
  }
  expect(entries).toBeGreaterThan(90);
});

for (const width of [390, 1280]) {
  test('High Council hears five reports and acts on them at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await start(page, 'orders');
    const open = async () => {
      if (!(await page.locator('#btn-advisors').isVisible()))
        await page.locator('#btn-actions').click();
      await page.locator('#btn-advisors').click();
    };
    await open();
    const seats = page.locator('#council-offices button');
    expect(await seats.allTextContents()).toEqual([
      'Military',
      'Science',
      'Trade',
      'Foreign',
      'Attitude',
    ]);
    expect(
      await seats.locator('img').evaluateAll(async (imgs) => {
        await Promise.all(imgs.map((i) => i.decode()));
        return imgs.every((i) => i.naturalWidth >= 400 && i.naturalHeight === i.naturalWidth);
      }),
    ).toBe(true);
    for (let i = 0; i < 5; i++) {
      await expect(seats.nth(i)).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('#advice-message')).not.toBeEmpty();
      if (i === 4) await expect(page.locator('#advice-message')).toContainText('65 out of 100');
      await page.locator('#advice-next').click();
    }
    await expect(page.locator('#advisor-council')).toBeHidden();
    for (const [seat, selector] of [
      ['Science', '#map-orders'],
      ['Foreign', '#diplomacy'],
      ['Attitude', '#city-modal'],
      ['Military', '#unit-name'],
    ]) {
      await open();
      await seats.filter({ hasText: seat }).click();
      await page.locator('#advice-action').click();
      await expect(page.locator(selector)).toBeVisible();
      if (seat === 'Foreign') await page.locator('#dip-close').click();
      else if (seat !== 'Military') await page.keyboard.press('Escape');
    }
  });
}

test('council orders change the campaign once and show their outcome', async ({ page }) => {
  await start(page, 'council');
  await page.locator('#btn-advisors').click();
  const dialog = page.locator('#advisor-council');
  await expect(dialog.getByRole('button', { name: 'Listen' })).toHaveCount(0);
  const order = dialog.locator('#advice-order');
  await dialog.getByRole('button', { name: 'Science', exact: true }).click();
  await expect(order).toHaveText('Research Pottery');
  await order.click();
  await expect(dialog.locator('#advice-receipt')).toContainText('Order issued');
  await expect(order).toBeHidden();
  await expect(page.locator('#btn-tech')).toContainText('Pottery');
  await dialog.getByRole('button', { name: 'Trade', exact: true }).click();
  await expect(order).toContainText('35 gold');
  await order.click();
  await expect(page.locator('#hud-gold')).toContainText('465');
  await expect(order).toHaveText('Build Temple in Rome');
  await dialog.getByRole('button', { name: 'Foreign', exact: true }).click();
  await expect(order).toContainText('Buy Silk');
  const speaker = dialog.getByRole('button', {name:'Foreign',exact:true});
  const selectedStyle = () => speaker.evaluate(b => [getComputedStyle(b).backgroundColor,getComputedStyle(b).color]);
  await page.mouse.move(0,0);
  const selected = await selectedStyle();
  await speaker.hover();
  expect(await selectedStyle()).toEqual(selected);

  await order.click();
  await expect(page.locator('#hud-gold')).toContainText('453');
  await expect(order).toContainText('Offer alliance');
  await order.click();
  await expect(dialog.locator('#advice-message')).toContainText('alliance');
  await expect(order).toBeHidden();
});

test('invalid seed, populated search and tooltips use game controls', async ({ page }) => {
  await page.goto('/');
  await enterCampaign(page);
  await page.locator('#btn-actions').click();
  await page.locator('#btn-main-menu').click();
  await page.locator('#start-new').click();
  const seed = page.locator('#campaign-seed');
  await chooseCivilization(page);
  await openSetupOptions(page);
  await seed.fill('-1');
  await page.getByRole('button', { name: 'Start campaign' }).click();
  await expect(page.locator('#campaign-seed-error')).toBeVisible();
  await expect(seed).toBeFocused();
  await page.getByRole('button', { name: 'Roll seed' }).click();
  await expect(page.locator('#campaign-seed-error')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await enterCampaign(page);
  await page.locator('#btn-codex').hover();
  await expect(page.getByRole('tooltip')).toContainText('F1');
  await page.locator('#btn-codex').click();
  const search = page.getByRole('searchbox');
  await search.fill('warrior');
  await page.getByRole('button', { name: 'Clear search' }).click();
  await expect(search).toHaveValue('');
  await expect(search).toBeFocused();
  await expect(page.getByRole('button', { name: 'Clear search' })).toBeHidden();
});

test('a conquered civilization disappears from victory and diplomacy in a resumed campaign', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.evaluate(async () => {
    await (await import('/visual/scenes.js')).prepareScene('foreign-standards');
    const {loadGameState, saveGameState} = await import('/src/storage/saveStore.ts');
    const state = await loadGameState('autosave');
    state.cities.city_rome_1.ownerCivId = 'civ_greece';
    await saveGameState('autosave', state);
  });
  await page.reload();
  await page.locator('#start-continue').click();
  await page.locator('#btn-victory').click();
  await expect(page.locator('#victory-standings strong')).toHaveText(['Greece · You', 'Egypt']);
  await page.locator('#victory-close').click();
  await page.locator('#btn-diplomacy').click();
  await expect(page.locator('#dip-content')).toContainText('Egypt');
  await expect(page.locator('[data-court="civ_rome"]')).toHaveCount(0);
});

test('the turn button counts outstanding units and Skip turn releases them next turn', async ({ page }) => {
  await page.setViewportSize({width:390, height:844});
  await start(page, 'unit-cycle');
  const turn = page.locator('#btn-end-turn');
  await expect(turn).toHaveAccessibleName(/Give orders, (Horseman|Settler), 2 actions remaining/);
  const target = await turn.locator('small').innerText();
  await turn.click();
  await expect(page.locator('#unit-name')).toHaveText(target);
  await page.getByRole('button', {name:'Skip turn', exact:true}).click();
  await expect(turn).toHaveAccessibleName(/Give orders, (Horseman|Settler), 1 action remaining/);
  await page.getByRole('button', {name:'Skip turn', exact:true}).click();
  await expect(turn).toHaveAccessibleName('End Turn');
  await turn.click();
  await expect(page.locator('#hud-turn')).toHaveText('2', {timeout:30000});
  await expect(turn).toHaveAccessibleName(/Give orders, .+, [2-9] actions remaining/);
});
