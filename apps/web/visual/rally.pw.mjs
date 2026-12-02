import {expect, test} from '@playwright/test';
import {enterCampaign} from './enter-campaign.mjs';

test('rallies dispersed military units from the roster and the map', async ({page},info) => {
  await page.setViewportSize({width:1440,height:900});
  await page.goto('/');
  await page.evaluate(async () => (await import('/visual/scenes.js')).prepareScene('unit-cycle'));
  await page.reload();
  await enterCampaign(page);
  await page.locator('#btn-next-unit').click();
  await expect(page.locator('#unit-name')).toHaveText('Horseman');
  await page.locator('#btn-rally').click();
  await expect(page.locator('#rally-count')).toHaveText('1 selected');
  await page.locator('#rally-clear').click();
  await expect(page.locator('#rally-pick')).toBeDisabled();
  await page.locator('[data-unit="settler"]').click();
  await page.locator('#rally-military').click();
  await expect(page.locator('#rally-count')).toHaveText('2 selected');
  await expect(page.locator('[data-unit="settler"]')).toHaveAttribute('aria-pressed','false');
  await page.locator('#rally-roster').screenshot({path:info.outputPath('roster.png')});
  await page.locator('#rally-pick').click();
  await expect(page.locator('#rally-heading')).toHaveText('Rally · 2 selected');
  await expect(page.locator('#unit-bar')).toBeHidden();
  await page.mouse.move(720+64,450+32);
  await page.screenshot({path:info.outputPath('field.png')});
  await page.mouse.click(720+64,450+32);
  await expect(page.locator('#rally-heading')).toHaveText('Rally · Tile (21, 14)');
  // With one combat unit per tile, the second warrior stages beside the target and arrives this turn.
  await expect(page.locator('#rally-message')).toHaveText('2 in position');
  await page.locator('#rally-dismiss').click();
  await expect(page.locator('#rally-order')).toBeHidden();
  await page.keyboard.down('Shift');
  await page.mouse.click(720+64,450+32);
  await page.keyboard.up('Shift');
  await expect(page.locator('#rally-heading')).toContainText('selected');
  await page.mouse.click(850,680); // London's banner extends below the city tile.
  await expect(page.locator('#rally-heading')).toHaveText('Rally · London');
  await expect(page.locator('#rally-message')).toContainText(/marching|in position/);
  await page.keyboard.press('Escape');
  await expect(page.locator('#rally-order')).toBeHidden();
});

test('the roster and destination controls fit a small touch screen', async ({page}) => {
  await page.setViewportSize({width:390,height:760});
  await page.goto('/?renderer=canvas');
  await page.evaluate(async () => (await import('/visual/scenes.js')).prepareScene('unit-cycle'));
  await page.reload();
  await enterCampaign(page);
  await page.locator('#btn-actions').click();
  await page.locator('#btn-next-unit').click();
  await page.locator('#btn-rally').click();
  await page.locator('#rally-military').click();
  await expect(page.locator('#rally-pick')).toBeInViewport();
  await page.locator('#rally-pick').click();
  await expect(page.locator('#rally-dismiss')).toBeInViewport();
  await page.locator('#rally-edit').click();
  await expect(page.locator('#rally-count')).toHaveText('2 selected');
  await page.getByRole('button',{name:'Close rally roster'}).click();
  await expect(page.locator('#rally-order')).toBeHidden();
});
