import {expect, test} from '@playwright/test';

async function openCampaign(page, era) {
  await page.goto('/');
  await page.evaluate(async era => {
    await (await import('/visual/scenes.js')).prepareScene('unit-cycle');
    const {loadGameState, saveGameState} = await import('/src/storage/saveStore.ts');
    const state = await loadGameState('autosave'), civ = state.civs[0], capital = state.cities.city_rome_1;
    state.turn = era === 2 ? 45 : era === 3 ? 80 : 110;
    civ.gold = 50;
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
  await page.locator('#btn-end-turn').click();
  await page.locator('#decision-end').click();
  const dialog = page.getByRole('dialog',{name:'The Industrial Era'});
  await expect(dialog).toBeVisible({timeout:20000});
  await expect(dialog.locator('#campaign-guide[data-lesson=upgrades]')).toBeVisible();
  await expect(dialog).toContainText('Gunpowder');
  await expect(dialog).toContainText('Loses bow shot');
  const rows = dialog.locator('li');
  await expect(rows).toHaveCount(2);
  await expect(rows.last()).toContainText('Return to your territory');
  await expect(rows.last().getByRole('button')).toBeDisabled();
  await capture(dialog,info,'industrial');
  const before = parseInt(await dialog.locator('#era-gold').innerText());
  await rows.first().getByRole('button').click();
  await expect(dialog.getByRole('status')).toHaveText('Musketman refitted for 35 gold.');
  await expect(dialog.locator('#era-gold')).toHaveText((before-35)+' gold');
  await expect(rows).toHaveCount(1);
  await dialog.getByRole('button',{name:'Continue',exact:true}).click();
  await page.locator('#turn-decisions').getByRole('button',{name:'Back to map'}).click();
  await page.getByRole('button',{name:'Review unit upgrades'}).click();
  const review = page.getByRole('dialog',{name:'Review your forces'});
  await expect(review.getByRole('button',{name:'Continue',exact:true})).toHaveCount(0);
  await expect(review.locator('#era-arrival')).toBeHidden();
  await expect(review.locator('li')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await page.reload();
  await page.locator('#start-continue').click();
  await expect(page.locator('#turn-decisions')).toBeVisible();
  await expect(page.locator('#era-dispatch')).toBeHidden();
  const saved = await page.evaluate(async () => (await import('/src/storage/saveStore.ts')).loadGameState('autosave'));
  expect(saved.units.home.typeId).toBe('musketman');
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
      await dialog.getByRole('button', {name: /Scout → Pathfinder.*14 gold/}).click();
      await expect(dialog.getByRole('status')).toHaveText('Pathfinder refitted for 14 gold.');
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
    }
  });
}
