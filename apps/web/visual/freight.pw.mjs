import {expect,test} from '@playwright/test';
import {enterCampaign} from './enter-campaign.mjs';

test('commissioning a paved route explains its price, resumes construction and opens express freight',async ({page},info) => {
  // Ends four turns and reloads after each; allow headroom under parallel load.
  test.setTimeout(120000);
  await page.setViewportSize({width:1440,height:900});
  const locomotiveRequests = [];
  page.on('request', request => { if (request.url().includes('/trade/locomotive/')) locomotiveRequests.push(request.url()); });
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
    const path = Array.from({length:5},(_,i) => y*w+(x+i)%w);
    // Three tiles of this road already carry track from an older campaign.
    for (const i of path.slice(3)) state.map.tiles[i].hasRailroad = false;
    home.tradeRoutes = [{destinationId:second.id,originOwner:civ.id,partnerId:civ.id,path,step:0}];
    civ.gold = 200;
    state.units = {};
    await saveGameState('autosave',state,[],'field:trade,orders,turn,map');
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
  const ledger = city.locator('#city-caravans');
  const commission = city.getByRole('button',{name:'Commission railway to Ostia'});
  await expect(ledger).toContainText('2 tiles · 16 gold remaining · 2 working turns');
  const guide = city.locator('#campaign-guide[data-lesson=rail]');
  await expect(guide).toContainText('six connected rail tiles');
  await guide.locator('#guide-reading a').click();
  await expect(page.locator('#codex-modal article')).toContainText('Pay for construction');
  await page.keyboard.press('Escape');
  await page.setViewportSize({width:390,height:844});
  await commission.scrollIntoViewIfNeeded();
  await expect(commission).toBeInViewport();
  await city.screenshot({path:info.outputPath('rail-commission-mobile.png')});
  await commission.click();
  await expect(ledger).toContainText('Railway under construction');
  await expect(commission).toHaveCount(0);
  await page.setViewportSize({width:1440,height:900});
  await page.addLocatorHandler(page.locator('#event-notice[open]'),()=>page.getByRole('button',{name:'Acknowledge',exact:true}).click(),{noWaitAfter:true});
  async function finishTurn(expectedStep) {
    await city.locator('#btn-close-city').click();
    await page.locator('#btn-end-turn').click();
    if (await page.locator('#decision-end').isVisible()) await page.locator('#decision-end').click();
    await expect.poll(() => page.evaluate(async () =>
      (await (await import('/src/storage/saveStore.ts')).loadGameState('autosave')).cities.city_rome_1.tradeRoutes?.[0]?.step),
      {timeout:30000}).toBe(expectedStep);
    await page.reload();
    await enterCampaign(page);
    await openTrade();
  }
  await finishTurn(1);
  await expect(ledger).toContainText('1 tile · 8 gold remaining · 1 working turn');
  await finishTurn(2);
  await expect(ledger).toContainText('Track complete.');
  await expect(ledger).toContainText('Rail freight · Outbound · 2 turns until payment');
  await city.screenshot({path:info.outputPath('freight-ledger.png')});
  await city.locator('#btn-close-city').click();
  const coord = '('+((pos.x+2)%pos.w)+', '+pos.y+')';
  const canvas = page.locator('#app canvas');
  for (let dx=50;dx<=180;dx+=8) {
    await canvas.hover({position:{x:720+dx,y:450+dx/2}});
    if (await page.locator('#hud-coord').textContent() === coord) break;
  }
  await expect(page.locator('#tile-readout')).toContainText(/rail freight/i);
  await page.screenshot({path:info.outputPath('freight-map.png')});
  await openTrade();
  await finishTurn(4);
  await expect(ledger).toContainText('Rail freight · Homeward · 1 turn until payment');
  await city.getByRole('button',{name:/Recall rail freight from Ostia/}).click();
  await city.getByRole('button',{name:/Confirm recalling/}).click();
  await expect(city.getByRole('button',{name:'Send rail freight to Ostia',exact:true})).toBeEnabled();
  await expect(city.locator('#city-trade-destinations')).toContainText('4 tiles · 2 turns round trip');
  expect(locomotiveRequests).toEqual([]);
});

for (const backend of ['webgl', 'canvas']) {
  test(`a troop follows a rail junction between working fields (${backend})`, async ({page}, info) => {
    await page.emulateMedia({reducedMotion:'no-preference'});
    await page.goto(backend === 'canvas' ? '/?renderer=canvas' : '/');
    const {samples, fields, projection} = await page.evaluate(async () => {
      const {prepareScene,applyCommand} = await import('/visual/scenes.js');
      const {IsoMapView} = await import('/src/renderer/IsoMapView.ts');
      await prepareScene('orders');
      const state = await (await import('/src/storage/saveStore.ts')).loadGameState('autosave');
      const civ = state.civs[0], width = state.map.width;
      const unit = Object.values(state.units).find(u => u.ownerCivId === civ.id && u.typeId === 'warrior');
      state.units = {[unit.id]:unit};
      state.cities = {};
      civ.visibleBitset.fill(-1);
      civ.exploredBitset.fill(-1);
      unit.pos = {x:20,y:14};
      unit.movesLeft = 6;
      for (const tile of state.map.tiles) {
        if (Math.abs(tile.x - 20) < 6 && Math.abs(tile.y - 14) < 6)
          Object.assign(tile,{terrain:'grassland',hasRiver:false,resource:null,hasRoad:false,hasRailroad:false,hasRuins:false,hasVillage:false,hasBarbarianCamp:false,ownerCityId:null,ownerCivId:null,improvement:null});
      }
      for (const [x,y,links] of [[19,14,1],[20,14,17],[21,14,81],[22,14,16],[21,13,68],[21,12,4]]) {
        Object.assign(state.map.tiles[y*width+x],{hasRoad:true,hasRailroad:true,roadLinks:links});
      }
      for (const [x,y,terrain,resource] of [[20,14,'grassland',null],[21,14,'plains','wheat'],[21,13,'plains',null]]) {
        Object.assign(state.map.tiles[y*width+x],{terrain,improvement:'farm',resource});
      }
      state.map.tiles[13*width+22].terrain = 'forest';
      state.map.tiles[15*width+20].terrain = 'hills';
      document.querySelector('#start-menu').hidden = true;
      document.querySelector('#hud').style.display = 'none';
      const view = await IsoMapView.create(document.querySelector('#app'),state);
      view.app.ticker.stop();
      view.camera.zoom = view.camera.targetZoom = 1.3;
      view.panToTile(21,14);
      view.camera.tick(10,true);
      view.world.position.set(view.camera.x,view.camera.y);
      view.world.scale.set(1.3);
      view.setSelectedUnit(unit.id);
      view.renderVisibleWindow(true);
      const result = applyCommand(state,{type:'MOVE_UNIT',unitId:unit.id,path:[{x:21,y:14},{x:21,y:13}]});
      view.setState(result.nextState,result.events);
      view.renderVisibleWindow(true);
      const tween = view.activeTweens.get(unit.id);
      const marker = view.visibleUnits.find(e => e.unit.id === unit.id);
      const samples = [];
      for (const [fraction, tile, arm, t] of [[.25,14*width+20,0,0],[.5,14*width+21,6,1],[.75,13*width+21,2,0],[1,13*width+21,2,1]]) {
        tween.startTime = performance.now() - fraction * tween.duration;
        view.updateAmbientAndTweens();
        view.app.render();
        const point = view.roadArt.pointOnArm(tile,arm,t);
        samples.push({
          distance:Math.hypot(point.x-marker.sprite.x,point.y-marker.sprite.y),
          footing:Math.hypot(marker.footing.x-marker.sprite.x,marker.footing.y-marker.sprite.y),
          badge:Math.abs(marker.badge.x-marker.sprite.x),
        });
      }
      // Check the visible paintings, including the wheat beside the three-arm turnout.
      view.setSelectedUnit(null);
      view.setGrid(false);
      view.camera.zoom = view.camera.targetZoom = 1;
      view.panToTile(21,14);
      view.camera.tick(10,true);
      view.world.position.set(view.camera.x,view.camera.y);
      view.world.scale.set(1);
      view.renderVisibleWindow(true);
      view.app.render();
      const fields = [];
      for (const [x,y] of [[20,14],[21,14],[21,13]]) {
        const tile = y*width+x;
        for (const name of state.map.tiles[tile].resource ? ['farm','wheat'] : ['farm']) {
          const sprite = view.landmarkSprites.get(x+','+y+'/'+(name === 'wheat' ? 1 : 0));
          let clearance = Infinity;
          for (let dir=0;dir<8;dir++) {
            for (let step=0;step<=16;step++) {
              const p = view.roadArt.pointOnArm(tile,dir,step/16);
              if (p) clearance = Math.min(clearance,Math.hypot(sprite.x-p.x,(sprite.y-4-p.y)*1.73));
            }
          }
          fields.push({name,clearance,width:sprite.width,shown:sprite.visible && sprite.texture === view.siteTextures[name]});
        }
      }
      return {samples, fields, projection:view.app.renderer.name};
    });
    expect(projection).toBe(backend);
    expect(fields).toHaveLength(4);
    for (const field of fields) {
      expect(field.shown).toBe(true);
      expect(field.clearance).toBeGreaterThan(16);
      expect(field.width).toBeGreaterThan(23);
    }
    for (const sample of samples) {
      expect(sample.distance).toBeLessThan(1);
      expect(sample.footing).toBeLessThan(.01);
      expect(sample.badge).toBeLessThan(.01);
    }
    await page.screenshot({path:info.outputPath('field-crossing.png'),clip:{x:455,y:180,width:400,height:294}});
  });
}
