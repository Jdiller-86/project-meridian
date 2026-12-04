import { expect, test } from '@playwright/test';
import { chooseCivilization, openSetupOptions } from './enter-campaign.mjs';

test('a founder learns on the map and can choose production before research on a phone', async ({page}, info) => {
  await page.setViewportSize({width:390,height:844});
  await page.goto('/');
  await page.locator('#start-new').click();
  await chooseCivilization(page, 'Rome');
  await page.getByRole('checkbox',{name:'Include guided tutorial'}).check();
  await openSetupOptions(page);
  await page.locator('#campaign-seed').fill('42');
  await page.getByRole('button', {name:'Start campaign', exact:true}).click();
  const welcome = page.getByRole('dialog', {name:'Welcome to Meridian'});
  await expect(welcome.locator('details[open]')).toHaveCount(0);
  await expect(page.locator('#campaign-setup')).toBeHidden();
  await expect(page.locator('#start-menu')).toBeHidden();
  await expect(page.locator('#app canvas')).toBeVisible();
  await expect(page.locator('#unit-name')).toHaveText('Settler');
  await page.screenshot({path:info.outputPath('welcome-phone.png')});
  await welcome.getByText('What should I do on my first turn?').click();
  await expect(welcome.locator('#guide-first-turn')).toContainText('Found City');
  const win = welcome.getByText('How do I win?');
  await win.focus();
  await page.keyboard.press('Enter');
  await expect(welcome.locator('details[open]')).toHaveCount(1);
  await expect(welcome.locator('dt')).toHaveText(['Domination','Spaceflight','Economic','Cultural']);
  await welcome.getByText('Cultural', {exact:true}).scrollIntoViewIfNeeded();
  await expect(welcome.getByRole('button',{name:'Play tutorial'})).toBeInViewport();
  await page.getByRole('button', {name:'Play tutorial', exact:true}).click();
  const tour = page.locator('#interface-tour');
  const titles = ['Your empire at a glance', 'The world map', 'The selected unit', 'Minimap and map layers', 'Advice and reference', 'Event history', 'Your next action'];
  for (const [i, title] of titles.entries()) {
    await expect(tour.getByRole('heading')).toHaveText(title);
    await expect(tour.locator('#tour-position')).toContainText((i + 1) + ' of 7');
    await expect(page.locator('#turn-decisions, #campaign-guide').filter({visible:true})).toHaveCount(0);
    const card = await tour.locator('.tour-card').boundingBox(), target = await tour.locator('.tour-outline').boundingBox();
    expect(card.x >= target.x + target.width || target.x >= card.x + card.width ||
      card.y >= target.y + target.height || target.y >= card.y + card.height).toBe(true);
    if (i === 1) {
      await tour.getByRole('button', {name:'Back', exact:true}).click();
      await expect(tour.getByRole('heading')).toHaveText(titles[0]);
      await tour.getByRole('button', {name:'Next',exact:true}).click();
    }
    if (i === 2) {
      await page.screenshot({path:info.outputPath('interface-tour-phone.png')});
      await expect.poll(() => page.evaluate(async () => {
        const {listSaves,loadCampaign} = await import('/src/storage/saveStore.ts');
        return (await loadCampaign((await listSaves())[0].id)).tutorial;
      })).toBe('tour:unit');
      await page.reload();
      await page.locator('#start-continue').click();
      await expect(tour.getByRole('heading')).toHaveText(title);
    }
    await tour.getByRole('button',{name:i === titles.length-1 ? 'Start playing' : 'Next',exact:true}).click();
  }
  const heading = page.locator('#guide-heading'), panel = page.locator('#campaign-guide');
  await expect(heading).toHaveText('Found your capital');
  const found = page.locator('#btn-found-city[data-guide-target]');
  await expect(found).toHaveAccessibleDescription(/Found City settles/);
  const locate = panel.getByRole('button',{name:'Show me'});
  await expect(locate).toBeInViewport();
  const intro = await panel.boundingBox();
  expect(Math.abs(intro.x + intro.width / 2 - 195)).toBeLessThan(2);
  await page.screenshot({path:info.outputPath('founding-briefing.png')});
  await locate.focus();
  await page.keyboard.press('Enter');
  await expect(found).toBeFocused();
  const a = await found.boundingBox(), b = await panel.boundingBox();
  expect(b.y + b.height).toBeLessThan(a.y);
  await page.screenshot({path:info.outputPath('founding-hint.png')});
  await found.click();
  await expect(panel).toBeHidden();
  const orders = page.locator('#turn-decisions');
  const mapOrders = page.locator('#map-orders');
  await expect(orders).toBeHidden();
  await expect(mapOrders).toContainText('Rome orders');
  await expect(mapOrders.locator('.map-order-choice').first()).toBeVisible();
  await mapOrders.getByRole('button',{name:'Full production catalogue'}).click();
  await expect(heading).toHaveText('Give the workshop an order');
  const city = page.locator('#city-modal');
  await expect(city.locator('#campaign-guide + #city-build-list')).toBeVisible();
  await expect(locate).toBeHidden();
  const scout = city.getByRole('button',{name:'Queue Scout',exact:true});
  await expect(scout).toHaveAttribute('data-guide-target','');
  await scout.scrollIntoViewIfNeeded();
  await city.getByRole('button',{name:/Warrior recommended by Military/}).click();
  await expect(panel).toBeHidden();
  await page.keyboard.press('Escape');
  await scout.click();
  await expect(panel).toBeHidden();
  await city.getByRole('button',{name:'Citizens',exact:true}).click();
  await expect(heading).toHaveText('Work a plot');
  await city.getByRole('button',{name:'Holdings',exact:true}).click();
  await expect(heading).toHaveText('Read your city survey');
  await page.keyboard.press('Escape');
  await expect(mapOrders).toBeVisible();
  await page.locator('#btn-review-orders').click();
  await expect(orders.locator('#guide-heading')).toHaveText('Choose your next order');
  await orders.getByRole('button',{name:/Choose research/}).click();
  await mapOrders.getByRole('button',{name:'View full tech tree'}).click();
  await expect(heading).toHaveText('Choose a discovery');
  await expect(panel.locator('#guide-text')).toContainText('Choose Start research');
  // Codex terms are cross-linked everywhere since v1.74.0; the guide adds no other links.
  await expect(panel.locator('#guide-text a:not([data-codex])')).toHaveCount(0);
  await expect(page.locator('#tech-modal #campaign-guide + .tree-scroll')).toBeVisible();
  await expect(locate).toBeHidden();
  await page.screenshot({path:info.outputPath('research-inline.png')});
  const pottery = page.locator('[data-tech=pottery] .tech-choice');
  await expect(pottery).toHaveAttribute('data-guide-target','');
  await pottery.click();
  await expect(orders).toBeHidden();
  await mapOrders.getByRole('button',{name:'Close',exact:true}).click();
  await page.locator('#btn-review-orders').click();
  await page.locator('#decision-end').click();
  await expect(page.locator('#hud-turn')).toHaveText('2');
  await expect(heading).not.toHaveText('Check the odds');
  await expect(page.locator('#diplomacy')).toBeHidden();
  await page.reload();
  await page.locator('#start-continue').click();
  await expect(welcome).toBeHidden();
  await expect(page.locator('#hud-turn')).toHaveText('2');
  await page.locator('#btn-tech').click();
  await expect(panel).toBeHidden();
  await expect(page.locator('[data-guide-target]')).toHaveCount(0);
});

test('an established empire gets its own opening advice and can skip the tutorial', async ({page}, info) => {
  await page.setViewportSize({width:1440,height:900});
  await page.goto('/');
  await page.locator('#start-new').click();
  await chooseCivilization(page);
  await openSetupOptions(page);
  await page.getByRole('combobox', {name:'Starting forces'}).click();
  await page.getByRole('option', {name:'Established capital'}).click();
  const start = page.getByRole('button',{name:'Start campaign',exact:true});
  await page.getByRole('checkbox',{name:'Include guided tutorial'}).check();
  await start.click();
  const welcome = page.getByRole('dialog',{name:'Welcome to Meridian'});
  await expect(page.locator('#app canvas')).toBeVisible();
  await expect(page.locator('#turn-decisions')).toBeHidden();
  await expect(page.locator('#campaign-setup')).toBeHidden();
  await expect(welcome).toBeVisible();
  await page.screenshot({path:info.outputPath('welcome-map.png')});
  await welcome.getByText('What should I do on my first turn?').click();
  await expect(welcome.locator('#guide-first-turn')).toContainText('already settled');
  await welcome.getByText('Where can I get advice?').click();
  await expect(welcome.getByText(/Visit the High Council/)).toBeVisible();
  await welcome.getByText('How do I win?').click();
  await page.screenshot({path:info.outputPath('welcome-victories.png')});
  await welcome.getByRole('button',{name:'Skip tutorial'}).click();
  await expect(page.locator('#hud:not([inert])')).toBeVisible();
  await expect(page.locator('#turn-decisions')).toBeHidden();
  await page.locator('#btn-review-orders').click();
  await expect(page.locator('#turn-decisions')).toBeVisible();
  await expect(page.locator('#campaign-guide')).toBeHidden();
});

test('a resumed legacy guide follows unit selection, move mode, and an optional visit to the council', async ({page}, info) => {
  await page.setViewportSize({width:1440,height:900});
  await page.goto('/');
  await page.evaluate(async () => {
    await (await import('/visual/scenes.js')).prepareScene('orders');
    const {loadGameState,saveGameState} = await import('/src/storage/saveStore.ts');
    const state = await loadGameState('autosave');
    // This older campaign has a road north of Rome. The warrior keeps half
    // a move there, so the field order and its result stay on the same unit.
    const {x, y} = state.cities.city_rome_1.pos;
    Object.assign(state.map.tiles[y * state.map.width + x], {hasRoad:true, roadLinks:1 << 6});
    Object.assign(state.map.tiles[(y-1) * state.map.width + x], {hasRoad:true, roadLinks:1 << 2});
    await saveGameState('autosave',state,[],'units');
  });
  await page.reload();
  await page.locator('#start-continue').click();
  await page.getByRole('button',{name:/Army ready to merge/}).click();
  await expect(page.locator('#guide-heading')).toHaveText('Give a field order');
  const locate = page.getByRole('button',{name:'Show me'});
  await expect(locate).toBeVisible();
  await page.screenshot({path:info.outputPath('field-order-briefing.png')});
  await locate.click();
  await expect(page.locator('#btn-move')).toBeFocused();
  await expect(page.locator('#btn-move')).toHaveAttribute('aria-pressed','false');
  await page.locator('#btn-move[data-guide-target]').click();
  await expect(page.locator('#guide-heading')).toHaveText('Choose a destination');
  await locate.click();
  await expect(page.locator('#app canvas')).toBeFocused();
  await page.screenshot({path:info.outputPath('movement-hint.png')});
  const hint = page.locator('#campaign-guide');
  const initial = await hint.boundingBox();
  await page.keyboard.down('ArrowRight');
  try {
    await expect.poll(async () => (await hint.boundingBox()).x).toBeLessThan(initial.x - 12);
    await expect(hint.getByRole('button',{name:'Locate tile'})).toBeVisible();
  } finally {
    await page.keyboard.up('ArrowRight');
  }
  await hint.getByRole('button',{name:'Locate tile'}).click();
  await expect.poll(() => hint.evaluate(el =>
    Math.abs(el.getBoundingClientRect().left + parseFloat(el.style.getPropertyValue('--guide-pointer')) - innerWidth/2)
  )).toBeLessThan(3);
  // Follow the callout to the center of its actual 128 × 64 map diamond.
  const center = await hint.evaluate(el => {
    const box = el.getBoundingClientRect();
    return {x:box.left + parseFloat(el.style.getPropertyValue('--guide-pointer')), y:box.bottom + 10 + 32};
  });
  await page.mouse.click(center.x, center.y);
  await expect(page.locator('#unit-position')).toHaveText('Tile (4, 7)');
  await expect(page.locator('#campaign-guide')).toBeHidden();
  await page.locator('#btn-rally').click();
  await expect(page.locator('#rally-roster #campaign-guide')).toHaveAttribute('data-lesson','rally');
  await page.keyboard.press('Escape');
  await page.locator('#btn-diplomacy').click();
  await page.locator('#dip-espionage summary').click();
  await expect(page.locator('#diplomacy #campaign-guide')).toHaveAttribute('data-lesson','espionage');
  await page.keyboard.press('Escape');
  await page.locator('#btn-advisors').click();
  await expect(page.locator('#advisor-council #guide-heading')).toHaveText('Consult an advisor');
  await expect(locate).toBeHidden();
  await page.getByRole('button',{name:'Science',exact:true}).click();
  await expect(page.locator('#campaign-guide')).toBeHidden();
  await page.keyboard.press('Escape');
  await page.locator('#btn-victory').click();
  await expect(page.locator('#victory-screen #campaign-guide + #victory-tracks')).toBeVisible();
  await expect(locate).toBeHidden();
  await page.locator('#victory-close').click();
  await page.locator('#btn-settings').click();
  await page.getByRole('button',{name:'Turn off tutorial hints'}).click();
  await expect(page.locator('#hud:not([inert])')).toBeVisible();
  await page.reload();
  await page.locator('#start-continue').click();
  await page.locator('#btn-settings').click();
  await page.getByRole('button',{name:'Turn on tutorial hints'}).click();
  await expect(page.locator('#interface-tour')).toBeHidden();
  await page.locator('#btn-settings').click();
  await page.getByRole('button',{name:'Replay map tour'}).click();
  const tour = page.locator('#interface-tour');
  await expect(tour.getByRole('heading')).toHaveText('Your empire at a glance');
  await tour.getByRole('button',{name:'Skip tour'}).click();
  await expect(tour).toBeHidden();
});

test('growth teaches the actual plot and build controls when a city can improve land', async ({page}) => {
  await page.goto('/');
  await page.evaluate(async () => {
    await (await import('/visual/scenes.js')).prepareScene('city-growth');
    const {loadGameState,saveGameState} = await import('/src/storage/saveStore.ts');
    const state = await loadGameState('autosave');
    state.cities.city_rome_1.pendingImprovements = 1;
    state.civs[0].unlockedTechs.push('industrialization');
    const city = state.cities.city_rome_1;
    Object.assign(state.map.tiles[city.pos.y * state.map.width + city.pos.x + 1],
      {terrain:'hills', ownerCivId:city.ownerCivId, ownerCityId:city.id, hasVillage:false, hasRuins:false, hasBarbarianCamp:false});
    await saveGameState('autosave',state,[],'field:orders');
  });
  await page.reload();
  await page.locator('#start-continue').click();
  await page.locator('#btn-review-orders').click();
  await page.getByRole('button',{name:/Choose a tile improvement/}).click();
  const panel = page.locator('#campaign-guide');
  await expect(panel).toContainText('Improve a tile');
  await page.locator('#city-earthworks').click();
  await expect(panel).toContainText('gold price');
  await expect(panel).not.toContainText('growth opportunity');
  await page.locator('#city-territory [data-guide-target]').first().click();
  await expect(panel).toContainText('Spend gold');
  await expect(page.locator('[data-city-action=fund-earthworks]')).toHaveAttribute('data-guide-target','');
  await page.locator('#city-earthworks').click();
  await page.locator('button[data-section=trade]').click();
  await expect(panel).toHaveAttribute('data-lesson','trade');
  await panel.getByRole('link',{name:'Resources, roads and railroads',exact:true}).click();
  await expect(page.locator('#codex-modal article')).toContainText('Send a caravan');
  await page.keyboard.press('Escape');
  await expect(panel).toHaveAttribute('data-lesson','trade');
  await expect(panel.getByRole('link',{name:'Resources, roads and railroads'})).toBeFocused();
  await page.locator('#city-loyalty').click();
  await expect(panel).toHaveAttribute('data-lesson','loyalty');
  await page.locator('button[data-section=improvements]').click();
  await expect(panel).toContainText('Improve a tile');
  await expect(panel.getByRole('button',{name:'Show me'})).toBeHidden();
  await page.locator('#city-territory [data-guide-target]').first().click();
  await expect(panel).toContainText('Compare the yield change');
  await page.locator('#growth-preview [data-guide-target]').click();
  await expect(page.locator('#growth-result')).toContainText('built');
  await expect(panel).toBeHidden();
});

for (const phone of [false,true]) {
  test.describe(phone ? 'Touch map' : 'Keyboard map', () => {
    test.use({ viewport: {width:phone ? 390 : 1280, height:844}, hasTouch:phone });
    test('first campaign carries real orders through turn three', async ({page}, info) => {
      await page.goto('/');
      const act = async button => {
        await expect(button).toBeVisible({timeout:30000});
        if (phone) await button.tap();
        else { await button.focus(); await page.keyboard.press('Enter'); }
      };
      const enter = page.locator('#start-guided');
      await expect(enter).toBeVisible();
      await page.evaluate(() => {
        const original = crypto.getRandomValues.bind(crypto);
        crypto.getRandomValues = array => {
          if (!(array instanceof Uint32Array) || array.length !== 1) return original(array);
          crypto.getRandomValues = original;
          array[0] = 42;
          return array;
        };
      });
      await act(enter);
      const guide = page.locator('#campaign-guide'), tour = page.locator('#interface-tour');
      const found = page.locator('#btn-found-city'), orders = page.locator('#turn-decisions');
      await expect(guide).toHaveAttribute('data-lesson','capital',{timeout:30000});
      await expect(page.locator('dialog[open]')).toHaveCount(0);
      await expect(found).toHaveAccessibleDescription(/first citizen can work.*food.*production/);
      await expect(found).toBeInViewport();
      await page.screenshot({path:info.outputPath('first-site.png')});
      if (phone) {
        for (const width of [320,390]) {
          await page.setViewportSize({width,height:width === 320 ? 640 : 844});
          await expect.poll(() => found.evaluate(el => {
            const button = el.getBoundingClientRect(), bar = el.closest('#unit-bar').getBoundingClientRect();
            return button.top >= bar.top && button.bottom <= bar.bottom &&
              el.contains(document.elementFromPoint(button.x + button.width/2,button.y + button.height/2));
          })).toBe(true);
          if (width === 320) await page.screenshot({path:info.outputPath('first-site-small-phone.png')});
        }
        await act(page.locator('#guide-tour'));
        await expect(tour).toBeVisible();
        await act(page.locator('#tour-skip'));
        await expect(guide).toBeVisible();
      }
      await act(found);
      const sheet = page.locator('#map-orders');
      await expect(orders).toBeHidden();
      const project = sheet.locator('.map-order-choice').first();
      const projectName = await project.locator('strong').innerText();
      await expect(project).toHaveAccessibleName(/Start .+ About \d+ turns?\. /);
      await act(project);
      await expect(sheet.locator('[role=status]')).toContainText('Started ' + projectName);
      await act(sheet.locator('[data-map-order=close]'));
      await act(page.locator('#btn-tech'));
      const discovery = sheet.locator('.map-order-choice').first();
      const techName = await discovery.locator('strong').innerText();
      const techId = (await discovery.getAttribute('data-map-order')).slice('pick-'.length);
      await expect(discovery).toHaveAccessibleName(/Research .+ About \d+ turns?\. /);
      await act(discovery);
      await expect(sheet.locator('[role=status]')).toContainText('Started researching ' + techName);
      await act(sheet.locator('[data-map-order=close]'));
      await expect(guide).toContainText('Give orders');
      const next = page.locator('#btn-end-turn');
      await expect(next).toContainText(/Give orders/i);
      await act(next);
      await expect(guide).toHaveAttribute('data-lesson','units');
      await expect(page.locator('#unit-name')).toHaveText('Warrior');
      if (!phone) {
        // Continue must retain both orders before the first turn has ended.
        await expect.poll(() => page.evaluate(async () => {
          const {listSaves,loadCampaign} = await import('/src/storage/saveStore.ts');
          const campaign = await loadCampaign((await listSaves())[0].id);
          return campaign?.state.civs.find(c => c.isHuman)?.activeTechId;
        })).toBe(techId);
        await page.reload();
        await act(page.locator('#start-continue'));
        await expect(guide).toHaveAttribute('data-lesson','units');
        await expect(page.locator('#unit-name')).toHaveText('Warrior');
      }
      await act(page.locator('#btn-move'));
      await act(page.locator('#guide-locate'));
      const map = page.locator('#app canvas');
      await expect(map).toBeFocused();
      if (phone) {
        const box = await map.boundingBox();
        await page.touchscreen.tap(box.x + box.width/2,box.y + box.height/2);
      } else await page.keyboard.press('Enter');
      await expect(guide).toHaveAttribute('data-lesson','turn');
      await act(page.locator('#btn-end-turn'));
      await expect(page.locator('#hud-turn')).toHaveText('2');
      await expect(guide).toContainText('production toward ' + projectName);
      await expect(guide).toContainText(techName + ' has ');
      await page.screenshot({path:info.outputPath('first-results.png')});
      await act(page.locator('#btn-review-orders'));
      await act(page.locator('#decision-end'));
      await expect(page.locator('#hud-turn')).toHaveText('3');
      await expect(guide).toHaveAttribute('data-lesson','next');
    });
  });
}
