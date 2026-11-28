import { expect, test } from '@playwright/test';
import { enterCampaign } from './enter-campaign.mjs';

for (const width of [1280, 390]) {
  test('trace incoming and outgoing city claims at width ' + width, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    await page.evaluate(async () => {
      await (await import('/visual/scenes.js')).prepareScene('orders');
      const { loadGameState, saveGameState } = await import('/src/storage/saveStore.ts');
      const state = await loadGameState('autosave');
      const home = state.cities.city_rome_1;
      home.loyalty = 100;
      const border = {
        ...home,
        name: 'Veii',
        id: 'border',
        isCapital: false,
        pos: { x: 12, y: 12 },
        loyalty: 65,
      };
      const neighbor = state.cities.city_egypt_1;
      neighbor.pos = { x: 15, y: 12 };
      neighbor.buildings = ['temple', 'library'];
      const unknown = {
        ...neighbor,
        id: 'unknown',
        name: 'Secret Delta',
        isCapital: false,
        pos: { x: 30, y: 15 },
      };
      Object.assign(state.cities, { border, unknown });
      const viewer = state.civs.find((c) => c.isHuman);
      viewer.visibleBitset.fill(-1);
      viewer.exploredBitset.fill(-1);
      const i = unknown.pos.y * state.map.width + unknown.pos.x;
      for (const bits of [viewer.visibleBitset, viewer.exploredBitset]) bits[i >>> 5] &= ~(1 << (i & 31));
      for (const tile of state.map.tiles) {
        if (tile.x < 11 || tile.x > 16 || tile.y < 11 || tile.y > 13) continue;
        tile.terrain = 'grassland';
        const source =
          tile.x === 12 && tile.y === 11 ? unknown : tile.x === 13 || tile.x >= 15 ? neighbor : border;
        tile.ownerCityId = source.id;
        tile.ownerCivId = source.ownerCivId;
      }
      await saveGameState('autosave', state);
    });
    await page.reload();
    await enterCampaign(page);
    await page.getByRole('button', { name: /Veii · Loyalty falling/ }).click();
    const report = page.locator('#loyalty-page');
    await expect(report).toBeVisible();
    await page.locator('#city-modal [data-section=production]').click();
    await expect(report).toBeHidden();
    await page.getByRole('button', { name: /Loyalty 65\/100/ }).click();
    await expect(report.locator('#loyalty-factors')).toContainText('Egypt controls 4 adjoining plots');
    await expect(report.locator('#loyalty-outlook')).toContainText('65 →');
    await expect(report.locator('.loyalty-plot')).toHaveCount(9);
    await expect(report.locator('#loyalty-claims li').filter({ hasText: 'Thebes' })).toContainText(
      '3 plots',
    );
    await expect(
      report.locator('#loyalty-claims li').filter({ hasText: 'Unidentified settlement' }),
    ).toContainText('1 plot');
    await expect(report).not.toContainText('Secret Delta');
    await page.screenshot({ path: info.outputPath('report.png') });
    await page.getByRole('button', { name: 'Show claims on map' }).click();
    const key = page.locator('#loyalty-key');
    await expect(key).toBeVisible();
    await expect(key).toContainText('Claims around Veii');
    await expect(key).not.toContainText('Secret Delta');
    if (width === 390) {
      const box = await key.boundingBox();
      expect(box.y + box.height).toBeLessThan(300);
    }
    await page.screenshot({ path: info.outputPath('map.png') });
    await key.getByRole('button', { name: 'City report' }).click();
    await expect(report.locator('#loyalty-reach')).toContainText('This capital is protected');
    await report.getByRole('button', { name: 'Locate Thebes' }).click();
    await expect(key).toContainText('Claims around Thebes');
    await key.getByRole('button', { name: 'Close survey' }).click();
    await expect(key).toBeHidden();
  });
}
