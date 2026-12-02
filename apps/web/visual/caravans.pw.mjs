import { expect, test } from '@playwright/test';
import { enterCampaign } from './enter-campaign.mjs';

for (const width of [390, 1280]) {
  test('outfit, dispatch and recall a caravan at ' + width, async ({page}, testInfo) => {
    await page.setViewportSize({width, height:844});
    await page.goto('/');
    const destination = await page.evaluate(async () => {
      await (await import('/visual/scenes.js')).prepareScene('orders');
      const {loadGameState, saveGameState} = await import('/src/storage/saveStore.ts');
      const state = await loadGameState('autosave');
      const human = state.civs.find(c => c.isHuman);
      const rival = state.civs.find(c => !c.isHuman && c.templateId !== 'barbarians');
      const cities = Object.values(state.cities);
      const home = cities.find(c => c.ownerCivId === human.id);
      const host = cities.find(c => c.ownerCivId === rival.id);
      human.unlockedTechs.push('currency');
      human.exploredBitset.fill(-1);
      host.pos = {x:(home.pos.x + 3) % state.map.width, y:home.pos.y};
      home.productionQueue = [];
      for (let i = 0; i <= 3; i++) {
        const tile = state.map.tiles[home.pos.y * state.map.width + (home.pos.x + i) % state.map.width];
        Object.assign(tile, {terrain:'plains', hasBarbarianCamp:false});
      }
      await saveGameState('autosave', state);
      return host.name;
    });
    await page.reload();
    await enterCampaign(page);
    await page.getByRole('button', {name:/Rome · Loyalty/}).click();
    const city = page.locator('#city-modal');
    const trade = city.locator('[data-section=trade]');
    await trade.click();
    const send = city.getByRole('button', {name:'Send caravan to ' + destination});
    await expect(send).toBeDisabled();
    await expect(send.locator('..')).toContainText('+15 gold home');
    await city.locator('[data-city-action=trade-build]').click();
    await city.locator('[data-section=production]').click();
    await expect(city.locator('#city-active-prod')).toContainText('Caravan');
    await city.locator('#btn-rush-buy').click();
    await city.getByRole('button', {name:/Confirm rush/}).click();
    await trade.click();
    await expect(send).toBeEnabled();
    await send.click();
    await expect(city.locator('#city-caravans')).toContainText('Outbound · 6 turns until payment');
    await expect(city.locator('[data-city-action=trade-build]')).toBeDisabled();
    await city.screenshot({path:testInfo.outputPath('trade-ledger.png')});
    await city.getByRole('button', {name:/Recall caravan/}).click();
    await city.getByRole('button', {name:/Confirm recalling caravan/}).click();
    await expect(send).toBeEnabled();
    if (width === 1280) {
      await send.click();
      await city.locator('[data-section=production]').click();
      await city.locator('[data-city-action=add-warrior]').click();
      await city.locator('#btn-close-city').click();
      await page.locator('#btn-end-turn').click();
      await page.getByRole('button', {name:'End turn anyway'}).click();
      await expect.poll(async () => {
        const report = page.getByRole('button', {name:'Acknowledge'});
        if (await report.isVisible()) await report.click();
        return page.evaluate(async () => {
        const {loadGameState} = await import('/src/storage/saveStore.ts');
        const state = await loadGameState('autosave');
        const route = state.cities.city_rome_1.tradeRoutes?.[0];
        return [route?.step, route && state.map.tiles[route.path[1]].hasRoad];
        });
      }, {timeout:30000}).toEqual([1, true]);
      await page.reload();
      await enterCampaign(page);
      await page.screenshot({path:testInfo.outputPath('caravan-on-road.png')});
    }
  });
}
