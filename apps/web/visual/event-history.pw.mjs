import { expect, test } from '@playwright/test';

async function toolbar(page, id) {
  const button = page.locator('#' + id);
  if (!await button.isVisible()) await page.locator('#btn-actions').click();
  await button.click();
}

test('the mobile chronicle retains discoveries and routine reports in their own save slot', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.evaluate(async () => (await import('/visual/scenes.js')).prepareScene('discovery'));
  await page.reload();
  await page.locator('#start-continue').click();
  await page.locator('#btn-history').click();
  const journal = page.getByRole('dialog', { name: 'Event history' });
  await expect(journal).toContainText('Future discoveries');
  await journal.getByRole('button', { name: 'Close event history' }).click();
  await toolbar(page, 'btn-save');
  await page.locator('#new-save').getByRole('button', {name:'Create save'}).click();
  await expect(page.locator('#hud-toast')).toHaveText('Game saved');
  await page.locator('#btn-end-turn').click();
  await page.locator('#decision-end').click();
  const report = page.getByRole('alertdialog');
  await report.getByRole('button', { name: 'Acknowledge' }).click();
  await report.getByRole('button', { name: 'Acknowledge' }).click();
  await page.locator('#decision-map').click();
  await page.reload();
  await page.locator('#start-continue').click();
  await page.locator('#decision-map').click();
  await page.locator('#btn-history').click();
  await expect(journal.getByRole('heading', {name: 'Turn 1'})).toBeVisible();
  await expect(journal.getByText('Pottery discovered', {exact: true})).toHaveCount(1);
  await expect(journal).toContainText('A Great Person emerges');
  await expect(journal).toContainText('Warrior trained');
  const trained = journal.getByRole('link', {name: 'Warrior', exact: true});
  await trained.click();
  await expect(page.locator('#codex-modal article h3')).toHaveText('Warrior');
  await page.keyboard.press('Escape');
  await expect(trained).toBeFocused();
  await journal.locator('header > img').evaluate(img => img.decode());
  await page.keyboard.press('Escape');
  await toolbar(page, 'btn-load');
  await page.locator('#save-list [data-kind=manual]').first().getByRole('button', {name:'Load', exact:true}).click();
  await page.locator('#btn-history').click();
  await expect(journal).toContainText('Future discoveries');
  await expect(journal).not.toContainText('Pottery');
});

test('a completed campaign can open and return from its history', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => (await import('/visual/scenes.js')).prepareScene('victory'));
  await page.reload();
  await page.locator('#start-continue').click();
  await page.locator('#endgame-history').click();
  await expect(page.getByRole('dialog', { name: 'Event history' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#endgame')).toBeVisible();
  await expect(page.locator('#endgame-history')).toBeFocused();
});
