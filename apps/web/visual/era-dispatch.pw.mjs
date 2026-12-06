import { endTurn } from './enter-campaign.mjs';
import {expect, test} from '@playwright/test';

async function openCampaign(page, era) {
  await page.goto('/');
  await page.evaluate(async era => {
    await (await import('/visual/scenes.js')).prepareScene('unit-cycle');
    const {loadGameState, saveGameState} = await import('/src/storage/saveStore.ts');
    const state = await loadGameState('autosave'), civ = state.civs[0], capital = state.cities.city_rome_1;
    state.turn = era === 2 ? 45 : era === 3 ? 80 : 110;
    // Enough for one refit at current prices: Pathfinder 43, Crossbowman 45, Infantry 55.
    civ.gold = era === 3 ? 120 : era === 4 ? 85 : 50;
    if (era === 3) {
      civ.era = 2;
      civ.unlockedTechs.push('bronze_working','engineering','feudalism');
      civ.activeTechId = 'gunpowder';
      civ.techProgress = (await import('/visual/scenes.js')).TECHS_BY_ID.gunpowder.cost - 1;
      state.map.tiles[capital.pos.y * state.map.width + capital.pos.x].resource = 'saltpeter';
      const away = {...state.units.rider,typeId:'archer'};
      state.units = {rider:away, home:{...away,id:'home',pos:capital.pos,veteranTier:1}};
    } else {
      civ.era = era;
      civ.pendingEraTech = era === 2 ? 'feudalism' : 'mass_production';
      civ.unlockedTechs.push(civ.pendingEraTech);
      if (era === 2) civ.unlockedTechs.push('mathematics');
      state.units = {guard:{...state.units.guard,typeId:era === 2 ? 'scout' : 'rifleman',pos:capital.pos}};
    }
    await saveGameState('autosave',state,[],era === 3 ? 'field:' : undefined);
  },era);
  await page.reload();
  await page.locator('#start-continue').click();
  await page.addLocatorHandler(page.locator('#event-notice[open]'), () =>
    page.getByRole('button',{name:'Acknowledge',exact:true}).click(), {noWaitAfter:true});
}

async function capture(dialog, info, name) {
  await expect(dialog.getByRole('button',{name:'Continue',exact:true})).toHaveCount(1);
  await expect(dialog.locator('#era-units').getByRole('button',{name:'Continue',exact:true})).toHaveCount(0);
  await dialog.evaluate(async el => {
    await document.fonts.ready;
    await Promise.all([...el.querySelectorAll('img')].map(i => i.decode()));
  });
  expect(await dialog.evaluate(el => el.querySelector('#era-painting').getBoundingClientRect().top >=
    el.querySelector(':scope > header').getBoundingClientRect().bottom - 1)).toBe(true);
  await dialog.screenshot({path:info.outputPath(name+'.png')});
}

test('entering the Industrial Era opens an actionable roster, remembers purchases and leaves a map reminder', async ({page},info) => {
  await openCampaign(page,3);
  await endTurn(page);
  const dialog = page.getByRole('dialog',{name:'The Industrial Era'});
  await expect(dialog).toBeVisible({timeout:20000});
  await expect(dialog.locator('#campaign-guide[data-lesson=upgrades]')).toBeVisible();
  await expect(dialog).toContainText('Gunpowder');
  await expect(dialog).toContainText('Archer → Crossbowman');
  const rows = dialog.locator('li');
  await expect(rows).toHaveCount(2);
  await expect(rows.last()).toContainText('Return to your territory');
  await expect(rows.last().getByRole('button')).toBeDisabled();
  await capture(dialog,info,'industrial');
  const blocked = rows.last().getByRole('button');
  // Obsolete UI choices must still be validated by the simulation.
  await blocked.evaluate(button => { button.disabled = false; button.click(); });
  await expect(dialog.getByRole('status')).toHaveText('Upgrade unavailable. Review the current requirements.');
  const before = parseInt(await dialog.locator('#era-gold').innerText());
  await rows.first().getByRole('button').click();
  await expect(dialog.getByRole('status')).toHaveText('Crossbowman refitted for 45 gold.');
  await expect(dialog.locator('#era-gold')).toHaveText((before-45)+' gold');
  await expect(rows).toHaveCount(1);
  const persisted = await page.evaluate(async () => (await import('/src/storage/saveStore.ts')).loadGameState('autosave'));
  expect(persisted.units.home.typeId).toBe('crossbowman');
  expect(persisted.civs[0].gold).toBe(before - 45);
  await dialog.getByRole('button',{name:'Continue',exact:true}).click();
  await expect(page.locator('#turn-decisions')).toBeHidden();
  await page.getByRole('button',{name:'Review unit upgrades'}).click();
  const review = page.getByRole('dialog',{name:'Review your forces'});
  await expect(review.getByRole('button',{name:'Continue',exact:true})).toHaveCount(0);
  await expect(review.locator('#era-arrival')).toBeHidden();
  await expect(review.locator('li')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await page.reload();
  await page.locator('#start-continue').click();
  await page.locator('#hud:not([hidden])').waitFor();
  await expect(page.locator('#btn-review-orders')).toBeVisible();
  await expect(page.locator('#era-dispatch')).toBeHidden();
  const saved = await page.evaluate(async () => (await import('/src/storage/saveStore.ts')).loadGameState('autosave'));
  expect(saved.units.home.typeId).toBe('crossbowman');
  expect(saved.units.home.veteranTier).toBe(1);
  expect(saved.civs[0].pendingEraTech).toBeUndefined();
});

for (const [era,name] of [[2,'Medieval'],[4,'Modern']]) {
  test(name+' dispatch fits a narrow viewport and resumes a pending review',async ({page},info) => {
    await page.setViewportSize({width:390,height:760});
    await openCampaign(page,era);
    const dialog = page.getByRole('dialog',{name:'The '+name+' Era'});
    await expect(dialog).toBeVisible({timeout:20000});
    if (era === 2) {
      await expect(dialog).toContainText('Scout → Pathfinder');
      await expect(dialog).toContainText('Movement 3 → 4');
      await expect(dialog).toContainText('Extra sight 1 → 2');
      await dialog.getByRole('button', {name: /Scout → Pathfinder.*43 gold/}).click();
      await expect(dialog.getByRole('status')).toHaveText('Pathfinder refitted for 43 gold.');
      await expect(dialog).toContainText('Your current forces have no further unit upgrades.');
    }
    else await expect(dialog.locator('li button')).toBeEnabled();
    await capture(dialog,info,name.toLowerCase());
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await expect(dialog.getByRole('button',{name:'Continue',exact:true})).toBeInViewport();
    await dialog.getByRole('button',{name:'Continue',exact:true}).click();
    await expect(dialog).toBeHidden();
    if (era === 4) {
      await page.getByRole('button',{name:'Unit upgrades · 1 ready'}).click();
      await page.locator('#era-units button').click();
      await page.getByRole('button',{name:'Return to map',exact:true}).click();
      await page.locator('#hud:not([inert])').waitFor();
      const saved = await page.evaluate(async () => (await import('/src/storage/saveStore.ts')).loadGameState('autosave'));
      expect(saved.units.guard.typeId).toBe('infantry');
      expect(saved.civs[0].gold).toBe(30);
      await expect(page.locator('#btn-review-upgrades:focus, #btn-end-turn:focus')).toHaveCount(1);
    }
  });
}

test('a failed solo save keeps the applied refit visible and explains how to save it', async ({page}) => {
  await openCampaign(page,2);
  const dialog = page.locator('#era-dispatch');
  await expect(dialog).toBeVisible();
  await page.evaluate(() => {
    const original = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function(...args) {
      if (args[1] === 'readwrite') throw new DOMException('Storage full','QuotaExceededError');
      return original.apply(this,args);
    };
  });
  await dialog.getByRole('button',{name:/Scout → Pathfinder/}).click();
  await expect(dialog.getByRole('status')).toHaveText('The refit was applied but could not be saved. Use Save to try again.');
  await expect(dialog.locator('#era-gold')).toHaveText('7 gold');
  const saved = await page.evaluate(async () => (await import('/src/storage/saveStore.ts')).loadGameState('autosave'));
  expect(saved.units.guard.typeId).toBe('scout');
});

test('a full shared order sheet leaves the unit unchanged and explains the remedy', async ({page}) => {
  await page.goto('/');
  await page.locator('#start-shared').click();
  await page.getByRole('button',{name:'Hot seat',exact:true}).click();
  await page.getByRole('button',{name:'Start hot seat'}).click();
  await expect(page.getByRole('button',{name:'Open my map'})).toBeVisible();
  await page.evaluate(async () => {
    // Hot-seat matches are kept compressed in IndexedDB; their order drafts stay in localStorage.
    const {loadCompressedJson, saveCompressedJson} = await import('/src/storage/saveStore.ts');
    const {applyCommand} = await import('/visual/scenes.js');
    const [{id}] = JSON.parse(localStorage.getItem('meridian.table.seats'));
    const key = 'meridian.table.' + id, game = await loadCompressedJson(id);
    const settler = Object.values(game.state.units).find(u => u.ownerCivId === game.state.civs[0].id);
    game.state = applyCommand(game.state,{type:'FOUND_CITY',settlerId:settler.id}).nextState;
    const civ = game.state.civs[0], city = Object.values(game.state.cities).find(c => c.ownerCivId === civ.id);
    game.state.units.scout = {...settler,id:'scout',typeId:'scout',pos:city.pos,movesLeft:2};
    Object.assign(civ,{gold:50,era:2,pendingEraTech:'feudalism'});
    civ.unlockedTechs.push('feudalism','mathematics');
    await saveCompressedJson(id, game);
    const orders = Array.from({length:256},()=>({type:'SET_CITY_FOCUS',cityId:city.id,focus:'balanced'}));
    localStorage.setItem(key+'.draft.0',JSON.stringify({revision:game.revision,orders}));
  });
  await page.getByRole('button',{name:'Open my map'}).click();
  const dialog = page.locator('#era-dispatch'), upgrade = dialog.getByRole('button',{name:/Scout → Pathfinder/});
  await upgrade.click();
  await expect(dialog.getByRole('status')).toHaveText('Order not recorded. Your unit was not upgraded. The order sheet is full. End the turn to send it.');
  await expect(upgrade).toBeEnabled();
  await expect(dialog.locator('#era-gold')).toHaveText('50 gold');
});
