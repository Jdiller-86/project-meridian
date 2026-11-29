import { expect, test } from '@playwright/test';

for (const [site, title, reward] of [
  ['camp', 'Barbarian camp cleared', '+25 gold'],
  ['ruins', 'Ancient ruins explored', '+15 science'],
  ['village', 'Village visited', /.+ insight · \d+ science saved/],
]) {
  test('occupying a ' + site + ' opens its expedition report and records the reward', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await page.evaluate(async site => (await import('/visual/scenes.js')).prepareScene('expedition-' + site), site);
    await page.reload();
    await page.locator('#start-continue').click();
    await page.getByRole('button', { name: /Army ready to merge/ }).click();
    await page.mouse.move(720 - 64, 450 + 32);
    const hint = {camp:'Capture to claim gold', ruins:'Move a unit here to investigate', village:'Move a unit here to receive a gift'}[site];
    await expect(page.locator('#tile-readout')).toContainText(hint);
    await page.mouse.click(720 - 64, 450 + 32, { button: 'right' });
    const report = page.getByRole('alertdialog');
    await expect(report.getByRole('heading')).toHaveText(title);
    const item = report.getByRole('listitem');
    await expect(item).toHaveText(reward);
    if (site === 'village') {
      const link = item.getByRole('link');
      await link.click();
      await expect(page.locator('#codex-modal article h3')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(link).toBeFocused();
    }
    await report.getByRole('button', { name: 'Acknowledge' }).click();
    await expect(report).toBeHidden();
    await page.locator('#btn-history').click();
    await expect(page.locator('#event-history li').filter({ hasText: title })).toContainText(reward);
  });
}
