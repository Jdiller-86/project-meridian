import {expect,test} from '@playwright/test';
import {enterCampaign} from './enter-campaign.mjs';

test('Railroads turn a connected four-tile trade route into a visible working freight train',async ({page},info) => {
  await page.setViewportSize({width:1440,height:900});
  await page.goto('/');
  const pos = await page.evaluate(async () => {
    await (await import('/visual/scenes.js')).prepareScene('orders');
    const {loadGameState,saveGameState} = await import('/src/storage/saveStore.ts');
    const state = await loadGameState('autosave'), civ = state.civs[0], home = state.cities.city_rome_1;
    civ.unlockedTechs.push('currency','steam_power','railroads');
    state.turn = 82;
    civ.era = 3;
    civ.resources = {coal:1};
    civ.exploredBitset.fill(-1);
    civ.visibleBitset.fill(-1);
    home.caravans = 1;
    home.cultureTotal = 140;
    const {x,y} = home.pos, w = state.map.width;
    const second = {...home,id:'freight-market',name:'Ostia',pos:{x:(x+4)%w,y},
      isCapital:false,caravans:0,loyalty:100,loyaltyLoss:0,growthChoices:0};
    state.cities[second.id] = second;
    for(let k=0;k<=4;k++) {
      const tile = state.map.tiles[y*w+(x+k)%w];
      Object.assign(tile,{terrain:k===2?'grassland':'plains',resource:k===0?'coal':null,ownerCivId:civ.id,
        ownerCityId:k<3?home.id:second.id,hasRoad:true,hasRailroad:true,roadLinks:(k>0?16:0)|(k<4?1:0),hasBarbarianCamp:false,hasVillage:false,hasRuins:false});
    }
    state.units = {};
    await saveGameState('autosave',state);
    return {x,y,w};
  });
  await page.reload();
  await enterCampaign(page);
  const city = page.locator('#city-modal');
  const openTrade = async () => {
    await page.getByRole('button',{name:/Rome · Loyalty/}).click();
    await city.locator('[data-section=trade]').click();
  };
  await openTrade();
  const send = city.getByRole('button',{name:'Send freight train to Ostia',exact:true});
  await expect(send.locator('..')).toContainText('4 tiles · 4 turns round trip');
  await send.click();
  await expect(city.locator('#city-caravans')).toContainText('Freight train · Outbound · 4 turns until payment');
  await city.screenshot({path:info.outputPath('freight-ledger.png')});
  await page.setViewportSize({width:390,height:844});
  await expect(city.getByRole('button',{name:/Recall freight train from Ostia/})).toBeVisible();
  await city.screenshot({path:info.outputPath('freight-ledger-mobile.png')});
  await page.setViewportSize({width:1440,height:900});
  await city.locator('#btn-close-city').click();
  await page.locator('#btn-end-turn').click();
  if (await page.locator('#decision-end').isVisible()) await page.locator('#decision-end').click();
  await page.addLocatorHandler(page.locator('#event-notice[open]'),()=>page.getByRole('button',{name:'Acknowledge',exact:true}).click(),{noWaitAfter:true});
  await expect(async () => {
    const step = await page.evaluate(async () =>
      (await (await import('/src/storage/saveStore.ts')).loadGameState('autosave')).cities.city_rome_1.tradeRoutes?.[0]?.step);
    expect(step).toBe(2);
  }).toPass({timeout:30000,intervals:[300,500,1000]});
  await page.reload();
  await enterCampaign(page);
  // The view centers on the origin. Inspect the train at its actual second rail tile.
  const coord = '('+((pos.x+2)%pos.w)+', '+pos.y+')';
  const canvas = page.locator('#app canvas');
  for(let dx=50;dx<=180;dx+=8) {
    await canvas.hover({position:{x:720+dx,y:450+dx/2}});
    if ((await page.locator('#hud-coord').textContent())===coord) break;
  }
  await expect(page.locator('#tile-readout')).toContainText(/freight train/i);
  await page.screenshot({path:info.outputPath('freight-map.png')});
  await openTrade();
  await expect(city.locator('#city-caravans')).toContainText('3 turns until payment');
  await city.getByRole('button',{name:/Recall freight train from Ostia/}).click();
  await expect(send).toBeEnabled();
});
