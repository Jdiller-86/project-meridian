import {expect, test} from '@playwright/test';
import {enterCampaign} from './enter-campaign.mjs';

for (const width of [390,1280]) {
  test('buy a Warrior while building a Granary at ' + width, async ({page}, info) => {
    await page.setViewportSize({width,height:844});
    await page.goto('/');
    await page.evaluate(async () => {
      await (await import('/visual/scenes.js')).prepareScene('orders');
      const {loadGameState,saveGameState} = await import('/src/storage/saveStore.ts');
      const state = await loadGameState('autosave'), civ = state.civs[0];
      civ.gold = 100;
      if (!civ.unlockedTechs.includes('pottery')) civ.unlockedTechs.push('pottery');
      const city = state.cities.city_rome_1;
      city.productionQueue = [{kind:'building',id:'granary'}];
      city.productionProgress = 9;
      await saveGameState('autosave',state);
    });
    await page.reload();
    await enterCampaign(page);
    await page.getByRole('button',{name:/Rome · Loyalty/}).click();
    await page.locator('#city-modal [data-section=production]').click();
    const buy = page.getByRole('button',{name:'Buy Warrior for 67 gold',exact:true});
    const queue = page.getByRole('button',{name:'Queue Warrior',exact:true});
    await buy.scrollIntoViewIfNeeded();
    const a = await queue.boundingBox(), b = await buy.boundingBox();
    expect(Math.abs(a.y-b.y)).toBeLessThan(2);
    expect(b.x).toBeGreaterThanOrEqual(a.x + a.width);
    expect(b.x + b.width).toBeLessThanOrEqual(width);
    await page.screenshot({path:info.outputPath('buy-warrior.png')});
    await buy.click();
    // Purchases ask for confirmation before gold is spent.
    await page.getByRole('button',{name:'Confirm buying Warrior for 67 gold',exact:true}).click();
    await expect(page.locator('#city-purchase-receipt')).toHaveText('Warrior purchased for 67 gold.');
    await expect(page.locator('#city-purchase-balance')).toContainText('33 gold');
    await expect(buy).toBeDisabled();
    await expect(queue).toBeEnabled();
    await expect(page.locator('#city-queue li')).toHaveCount(1);
    await expect(page.locator('#city-queue')).toContainText('Granary');
    await expect(page.locator('#city-active-prod progress')).toHaveJSProperty('value',9);
  });
}
