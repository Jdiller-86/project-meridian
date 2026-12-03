import { expect, test } from '@playwright/test';
import { enterCampaign } from './enter-campaign.mjs';

test('hover help explains the current discovery and supports keyboard focus', async ({ page }, info) => {
  await page.goto('/');
  await enterCampaign(page);
  const research = page.locator('#btn-tech');
  const tip = page.getByRole('tooltip');
  const [, done, cost] = (await research.innerText()).match(/(\d+)\/(\d+)/);
  const science = Number((await page.locator('#hud-science').innerText()).match(/\d+/)[0]);
  await research.hover();
  await expect(tip).toContainText('Pottery needs ' + (cost - done) + ' more science.');
  await expect(tip).toContainText('About ' + Math.ceil((cost - done) / science) + ' turn');
  await page.screenshot({ path: info.outputPath('research-hover.png') });
  await research.focus();
  await page.keyboard.press('Shift+Tab');
  await expect(tip).toContainText('Your cities earn');
  await expect(page.locator('#hud-science').locator('..')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(tip).toBeHidden();
});

test('hover help previews the next queue position and preserves Codex navigation', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => (await import('/visual/scenes.js')).prepareScene('orders'));
  await page.reload();
  await enterCampaign(page);
  await page.getByRole('button', { name: /Rome · Loyalty/ }).click();
  await page.locator('#city-modal [data-section=production]').click();
  const scout = page.locator('[data-city-action=add-scout]');
  const tip = page.getByRole('tooltip');
  await scout.hover();
  await expect(tip).toContainText(/Scout after the current order.*About \d+ turns? to finish/);
  await scout.click();
  await page.mouse.move(0, 0);
  await scout.hover();
  await expect(tip).toContainText('after the 2 orders already in line');
  await page.keyboard.press('Escape');
  await expect(tip).toBeHidden();
  await page.locator('#btn-tech').click();
  await page.getByRole('button', {name:'View full tech tree'}).click();
  const details = page.locator('[data-tech=pottery] [data-codex="techs/pottery"]').first();
  await details.hover();
  await expect(tip).toBeVisible();
  await expect(page.locator('#codex-modal')).toBeHidden();
  await details.click();
  await expect(page.locator('#codex-modal article h3')).toHaveText('Pottery');
  await expect(tip).toBeHidden();
});

test.describe('touch hover help', () => {
  test.use({hasTouch: true});
  test('tapping research opens it directly', async ({ page }) => {
    await page.goto('/');
    await enterCampaign(page);
    await page.locator('#btn-tech').tap();
    await expect(page.getByRole('progressbar', {name:'Pottery research progress'})).toBeVisible();
    await expect(page.locator('#tech-modal')).toBeHidden();
    await expect(page.getByRole('tooltip')).toBeHidden();
  });
});
