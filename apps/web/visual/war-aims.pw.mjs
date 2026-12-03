import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { enterCampaign } from './enter-campaign.mjs';

async function openCourt(page, rival) {
  await page.reload();
  await enterCampaign(page);
  if (!await page.locator('#btn-diplomacy').isVisible()) await page.locator('#btn-actions').click();
  await page.locator('#btn-diplomacy').click();
  await page.locator('[data-court="' + rival + '"]').click();
  return page.locator('#diplomacy');
}

test('a scouted Iron deposit can be named at declaration or left out', async ({page}) => {
  await page.goto('/');
  const rival = await page.evaluate(async () => {
    await (await import('/visual/scenes.js')).prepareScene('supply-interruption');
    const {loadGameState,saveGameState} = await import('/src/storage/saveStore.ts');
    const state = await loadGameState('autosave');
    const human = state.civs.find(c => c.isHuman);
    const deposit = state.map.tiles.find(t => t.resource === 'iron' && t.ownerCivId !== human.id);
    const i = deposit.y * state.map.width + deposit.x;
    human.visibleBitset[i >>> 5] |= 1 << (i % 32);
    human.exploredBitset[i >>> 5] |= 1 << (i % 32);
    await saveGameState('autosave',state);
    return deposit.ownerCivId;
  });
  const court = await openCourt(page,rival);
  await court.getByRole('button',{name:'Declare war',exact:true}).click();
  await expect(court.locator('#dip-aim-terms')).toContainText('one copy of Iron for 10 turns');
  await expect(court.getByRole('button',{name:'Confirm war',exact:true})).toBeVisible();
  await court.getByRole('button',{name:'Locate Iron on map'}).click();
  await expect(court).toBeHidden();
  await expect(page.locator('#app canvas')).toBeFocused();
  await page.locator('#btn-diplomacy').click();
  await court.getByRole('button',{name:'Declare war',exact:true}).click();
  await court.getByRole('button',{name:'Declare war for Iron',exact:true}).click();
  await expect(page.locator('#event-notice')).toContainText('Stated war aim');
  await page.getByRole('button',{name:'Acknowledge'}).click();
  await expect(court.locator('#dip-deals')).toContainText('Stated war aim · Iron');
  await expect(court.locator('#dip-latest')).toContainText('one copy of Iron for 10 turns');
});

test('a ten-turn Iron settlement accounts for the reopened mine and the workshop',async ({page},info) => {
  await page.setViewportSize({width:320,height:640});
  await page.goto('/');
  const saved = JSON.parse(readFileSync(new URL('../../../docs/verification/iron-blockade/rome-iron-blockade-turn-63.meridian.json',import.meta.url),'utf8'));
  await page.evaluate(async state => (await import('/src/storage/saveStore.ts')).saveGameState('autosave',state),saved.campaign);
  const court = await openCourt(page,'civ_mongolia');
  const terms = court.locator('#dip-settlement');
  await terms.locator('summary').click();
  await expect(terms).toContainText('Iron 0 → 1');
  await expect(terms).toContainText('Legion / Swordsman in Veii will resume.');
  const sign = terms.getByRole('button',{name:'Export Iron for peace'});
  await sign.scrollIntoViewIfNeeded();
  expect(await terms.evaluate(el=>el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({path:info.outputPath('iron-peace-phone.png')});
  await sign.click();
  await expect(page.locator('#event-notice')).toContainText('one copy of Iron for 10 turns');
  await page.getByRole('button',{name:'Acknowledge'}).click();
  await expect(court.locator('#dip-deals')).toContainText('Exporting Iron');
  await expect(court.locator('#dip-deals')).toContainText('10 turns left');
  await expect(court.locator('#dip-status')).toHaveText('At peace');
});

for (const incoming of [false,true]) {
  test((incoming ? 'an incoming human offer' : 'a direct peace offer') + ' requires naming the city before permanent cession',async ({page},info) => {
    const saved = JSON.parse(readFileSync(new URL('../../../docs/verification/strategic-council/rome-antium-frontier-turn-80.meridian.json',import.meta.url),'utf8'));
    await page.goto('/');
    await page.evaluate(async ({state,incoming}) => {
      const {saveGameState} = await import('/src/storage/saveStore.ts');
      const aim = {kind:'city',cityId:'city_rome_163'};
      const city = state.cities[aim.cityId];
      const raider = Object.values(state.units).find(u=>u.id==='army_swordsman_158');
      raider.pos = {x:city.pos.x + 1,y:city.pos.y};
      // A previous bombardment has suppressed the militia. The garrison still screens the city.
      state.map.tiles[city.pos.y * state.map.width + city.pos.x].siteDefenseHp = 0;
      const guard = Object.values(state.units).find(u=>u.ownerCivId === 'civ_rome' && u.typeId === 'warrior');
      if (guard) guard.pos = {...city.pos};
      const pair = state.diplomacy['civ_mongolia/civ_rome'];
      Object.assign(pair,{met:true,status:'war',warAim:aim,aggressor:'civ_mongolia',pastWarTurn:68});
      if (incoming) {
        state.sharedSeats = 3;
        state.pendingOffers = [{id:'treaty',fromCivId:'civ_mongolia',toCivId:'civ_rome',kind:'peace',settleAim:true,aim,expiresTurn:state.turn+1}];
      }
      await saveGameState('autosave',state);
    },{state:saved.campaign,incoming});
    const court = await openCourt(page,'civ_mongolia');
    const terms = court.locator(incoming ? '#dip-inbox-list .dip-peace-review' : '#dip-settlement .dip-peace-review');
    await terms.locator('summary').click();
    await expect(terms).toContainText('Mongolia gains permanent control of Antium.');
    await expect(terms).toContainText('canceling Warrior');
    await expect(terms).toContainText('Your territory:');
    await expect(terms.getByRole('button',{name:'Locate Antium on map'})).toBeVisible();
    const sign = terms.getByRole('button',{name:'Give Antium to Mongolia and make peace',exact:true});
    await sign.scrollIntoViewIfNeeded();
    await page.screenshot({path:info.outputPath('antium-peace.png')});
    await sign.click();
    await expect(page.locator('#event-notice')).toContainText('Mongolia gains permanent control of Antium.');
    await page.getByRole('button',{name:'Acknowledge'}).click();
    await expect(court.locator('#dip-latest')).toContainText('Mongolia gains permanent control of Antium.');
    await expect(court.locator('#dip-status')).toHaveText('At peace');
  });
}
