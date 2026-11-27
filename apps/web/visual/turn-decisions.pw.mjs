import { expect, test } from '@playwright/test';
import { chooseCivilization } from './enter-campaign.mjs';

for (const width of [390, 1280]) {
  test('players choose a civilization and inspect research advice at ' + width, async ({ page }) => {
    await page.setViewportSize({width, height: 844});
    await page.goto('/');
    await page.locator('#start-new').click();
    const start = page.getByRole('button', {name: 'Start campaign', exact: true});
    await expect(start).toBeDisabled();
    await chooseCivilization(page, 'Greece');
    await start.click();
    const orders = page.locator('#turn-decisions');
    await expect(orders).toContainText('Athens');
    await orders.getByRole('button', {name: /Choose research/}).click();
    const pottery = page.locator('[data-tech="pottery"]');
    const badge = pottery.getByRole('button', {name: /recommended by Science/});
    await badge.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#research-advice')).toContainText('Attitude advisor');
    await expect(page.locator('#research-advice')).toContainText('granary');
    await expect(page.locator('[data-tech="alphabet"]')).toHaveClass(/researched/);
    await expect(page.locator('.tech-card.researched .research-seals, .tech-card.locked .research-seals')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.locator('#tech-modal')).toBeVisible();
    await pottery.locator('.tech-choice').click();
    await expect(orders).not.toContainText('Choose research');
    await orders.getByRole('button', {name: 'Back to map'}).click();
    await page.locator('#btn-end-turn').click();
    await expect(orders).toContainText('Choose production');
    await expect(orders).toContainText('units await orders');
    await expect(page.locator('#hud-turn')).toHaveText('1');
  });
}

test('completed research and the last build prompt again on return from AI turns', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => (await import('/visual/scenes.js')).prepareScene('discovery'));
  await page.reload();
  await page.locator('#start-continue').click();
  const orders = page.locator('#turn-decisions');
  await page.locator('#btn-end-turn').click();
  await expect(orders).not.toContainText('Choose research');
  await expect(orders).not.toContainText('Choose production');
  await page.locator('#decision-end').click();
  const report = page.getByRole('alertdialog');
  await expect(report.getByRole('heading')).toHaveText('Pottery discovered');
  await expect(report).toContainText('Technology completed');
  await expect(report.getByRole('listitem')).toHaveText('Granary');
  await report.getByRole('listitem').locator('img').evaluate(img => img.decode());
  await expect(report).toContainText('1 of 2');
  await page.keyboard.press('F1');
  await expect(page.locator('#codex-modal')).toBeHidden();
  await expect(orders).toBeHidden();
  await report.getByRole('button', { name: 'Acknowledge' }).click();
  await expect(report.getByRole('heading')).toHaveText('A Great Person emerges');
  await expect(report.getByRole('heading')).toBeFocused();
  await expect(report).toContainText('2 of 2');
  await report.locator('img').evaluate(image => image.decode());
  await page.keyboard.press('Escape');
  await expect(orders).toContainText('Turn 2');
  await expect(orders).toContainText('Choose research');
  await expect(orders).toContainText('Choose production');
  await orders.getByRole('button', {name: /Choose research/}).click();
  await expect(page.locator('[data-tech="pottery"]')).toHaveClass(/researched/);
});

test('a civic completion names the new government and its era bonus before research orders', async ({ page }) => {
  await page.setViewportSize({width: 390, height: 844});
  await page.goto('/');
  await page.evaluate(async () => (await import('/visual/scenes.js')).prepareScene('civic-discovery'));
  await page.reload();
  await page.locator('#start-continue').click();
  await page.locator('#btn-end-turn').click();
  await page.locator('#decision-end').click();
  const report = page.getByRole('alertdialog');
  await expect(report).toHaveAccessibleName('Civic completed Monarchy established');
  await expect(report).toContainText('Rome enters the Medieval Era');
  await expect(report).toContainText('Legions');
  await expect(report.getByRole('list')).toContainText('Feudalism');
  await expect(report.getByRole('heading')).toBeFocused();
  await expect(page.locator('#turn-decisions')).toBeHidden();
  await report.getByRole('button', {name: 'Acknowledge'}).click();
  await expect(page.locator('#turn-decisions')).toContainText('Choose research');
});
