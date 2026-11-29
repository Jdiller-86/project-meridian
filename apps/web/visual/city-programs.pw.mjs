import { expect, test } from '@playwright/test';
import { enterCampaign } from './enter-campaign.mjs';

for (const [width, path, venue, project, reward] of [
  [390,'cultural','temple','arts_festival','+60 culture'],
  [1280,'economic','market','trade_fair','+100 gold'],
  [1280,'tech','library','symposium','+36 science'],
]) {
  test('review and queue the ' + project + ' from Victory at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/');
    await page.evaluate(async venue => {
      await (await import('/visual/scenes.js')).prepareScene('orders');
      const { loadGameState, saveGameState } = await import('/src/storage/saveStore.ts');
      const state = await loadGameState('autosave'), player = state.civs[0];
      const city = Object.values(state.cities).find(c => c.ownerCivId === player.id);
      city.buildings = [venue]; city.productionQueue = [];
      player.unlockedTechs = ['alphabet','writing','currency'];
      await saveGameState('autosave',state);
    }, venue);
    await page.reload();
    await enterCampaign(page);
    if (!(await page.locator('#btn-victory').isVisible())) await page.locator('#btn-actions').click();
    await page.locator('#btn-victory').click();
    await expect(page.locator('#victory-paths [aria-pressed=true]')).toHaveAttribute('data-path', path);
    const offer = page.locator('#victory-program');
    await expect(offer).toContainText(reward);
    await offer.getByRole('button').click();
    const queue = page.locator('[data-city-action="add-' + project + '"]');
    await expect(queue).toBeFocused(); await expect(queue).toBeInViewport();
    const row = queue.locator('xpath=ancestor::div[contains(@class,"city-entry")]');
    await expect(row).toContainText(reward);
    await expect(row.locator('img').first()).toHaveJSProperty('complete',true);
    expect(await row.locator('img').first().evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
    await queue.click();
    await expect(queue).toBeDisabled();
    await expect(page.locator('#btn-rush-buy')).toBeHidden();
    await expect(page.locator('#city-queue li')).toHaveCount(1);
  });
}
