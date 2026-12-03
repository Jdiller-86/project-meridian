import {expect, test} from '@playwright/test';
import {enterCampaign} from './enter-campaign.mjs';

test('the workshop previews a research saving and the tree credits the completed Temple', async ({page}) => {
  await page.goto('/');
  const {cost, saved} = await page.evaluate(async () => {
    const {prepareScene, TECHS_BY_ID} = await import('/visual/scenes.js');
    await prepareScene('orders');
    const store = await import('/src/storage/saveStore.ts');
    const state = await store.loadGameState('autosave');
    state.civs[0].gold = 1000;
    state.cities.city_rome_1.buildings = [];
    state.cities.city_rome_1.productionQueue = [];
    await store.saveGameState('autosave', state);
    const tech = TECHS_BY_ID.code_of_laws;
    return {cost:tech.cost,saved:Math.floor(tech.cost * tech.insight.percent / 100)};
  });
  await page.reload();
  await enterCampaign(page);
  const study = page.locator('[data-tech=code_of_laws]');
  for (const width of [1440,390]) {
    await page.setViewportSize({width,height:844});
    await page.locator('#btn-tech').click();
    await page.getByRole('button',{name:'View full tech tree'}).click();
    await expect(study).toContainText('Build a Temple for 25% off.');
    expect(await study.evaluate(card => card.scrollHeight - card.clientHeight)).toBeLessThanOrEqual(1);
    await page.keyboard.press('Escape');
    await page.locator('[data-map-order=close]').click();
  }
  await page.getByRole('button',{name:/Rome · Loyalty/}).click();
  await page.locator('#city-modal [data-section=production]').click();
  const queue = page.locator('[data-city-action=add-temple]');
  await expect(queue.locator('../..')).toContainText(`Saves ${saved} science on Code of Laws`);
  await queue.click();
  await page.locator('#btn-rush-buy').click();
  await page.getByRole('button', {name:/Confirm rush/}).click();
  await page.locator('#btn-close-city').click();
  await page.addLocatorHandler(page.locator('#turn-decisions[open]'), () => page.locator('#decision-map').click(), {noWaitAfter:true});
  await page.locator('#btn-tech').click();
  await page.getByRole('button',{name:'View full tech tree'}).click();
  await expect(study).toContainText(`${cost - saved} science · ${saved} saved by insight`);
  await expect(study).not.toContainText('Build a Temple for 25% off.');
});
