import {expect, test} from '@playwright/test';
import {enterCampaign} from './enter-campaign.mjs';

test('the workshop previews a research saving and the tree credits the completed Temple', async ({page}) => {
  await page.goto('/');
  await page.evaluate(async () => {
    await (await import('/visual/scenes.js')).prepareScene('orders');
    const store = await import('/src/storage/saveStore.ts');
    const state = await store.loadGameState('autosave');
    state.civs[0].gold = 1000;
    state.cities.city_rome_1.buildings = [];
    state.cities.city_rome_1.productionQueue = [];
    await store.saveGameState('autosave', state);
  });
  await page.reload();
  await enterCampaign(page);
  const study = page.locator('[data-tech=code_of_laws]');
  for (const width of [1440,390]) {
    await page.setViewportSize({width,height:844});
    await page.locator('#btn-tech').click();
    await expect(study).toContainText('Build a Temple for 25% off.');
    expect(await study.evaluate(card => card.scrollHeight - card.clientHeight)).toBeLessThanOrEqual(1);
    await page.keyboard.press('Escape');
  }
  await page.getByRole('button',{name:/Rome · Loyalty/}).click();
  await page.locator('#city-modal [data-section=production]').click();
  const queue = page.locator('[data-city-action=add-temple]');
  await expect(queue.locator('../..')).toContainText('Saves 16 science on Code of Laws');
  await queue.click();
  await page.locator('#btn-rush-buy').click();
  await page.locator('#btn-close-city').click();
  await page.addLocatorHandler(page.locator('#turn-decisions[open]'), () => page.locator('#decision-map').click(), {noWaitAfter:true});
  await page.locator('#btn-tech').click();
  await expect(study).toContainText('49 science · 16 saved by insight');
  await expect(study).not.toContainText('Build a Temple for 25% off.');
});
