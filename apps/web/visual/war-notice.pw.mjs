import { expect, test } from '@playwright/test';

test('incoming declarations interrupt the AI replay before the next turn’s orders', async ({ page }) => {
  await page.setViewportSize({width: 390, height: 844});
  await page.goto('/');
  await page.evaluate(async () => (await import('/visual/scenes.js')).prepareScene('war-dispatch'));
  await page.reload();
  await page.locator('#start-continue').click();
  await page.locator('#btn-end-turn').click();
  const notice = page.getByRole('alertdialog');
  await expect(notice.getByRole('heading')).toHaveText('Pottery discovered');
  await page.getByRole('button', { name: 'Acknowledge' }).click();
  const opponents = [];
  for (let i = 0; i < 2; i++) {
    await expect(notice.getByRole('heading')).toHaveText(/^(Rome|Egypt) declared war on you$/);
    const enemy = (await notice.locator('h2').innerText()).split(' ')[0];
    opponents.push(enemy);
    await expect(notice.locator('img')).toHaveAttribute('src', '/assets/diplomacy/' + enemy.toLowerCase() + '.webp');
    await expect(notice.locator('h2')).toBeFocused();
    await expect(page.locator('#hud')).toHaveAttribute('aria-busy', 'true');
    await expect(page.locator('#turn-decisions')).toBeHidden();
    await notice.getByRole('button', { name: 'Acknowledge' }).click();
  }
  expect(opponents.sort()).toEqual(['Egypt', 'Rome']);
  await expect(page.locator('#turn-decisions')).toBeVisible();
  await page.locator('#decision-map').click();
  await page.getByRole('button', {name: 'At war with Rome', exact: true}).click();
  await expect(page.locator('#dip-nation')).toHaveText('Rome');
  await page.locator('#dip-treaty-action').click();
  await expect(notice.getByRole('heading')).toHaveText('Peace with Rome');
  await page.getByRole('button', { name: 'Acknowledge' }).click();
  await expect(page.locator('#dip-status')).toHaveText('At peace');
  await page.locator('#dip-close').click();
  await expect(page.getByRole('button', {name: 'At war with Rome', exact: true})).toHaveCount(0);
  await expect(notice).toBeHidden();
});

test('an existing wartime save opens with a war report, including on manual reload', async ({ page }) => {
  await page.setViewportSize({width: 1440, height: 900});
  await page.goto('/');
  await page.evaluate(async () => (await import('/visual/scenes.js')).prepareScene('foreign-standards'));
  await page.reload();
  await page.locator('#start-continue').click();
  const notice = page.getByRole('alertdialog');
  await expect(notice).toContainText('You are at war with Rome');
  await expect(notice).not.toContainText('declared war');
  await expect(notice).not.toContainText('Barbarians');
  await notice.getByRole('button', { name: 'Acknowledge' }).click();
  await page.locator('#btn-save').click();
  await page.locator('#new-save').getByRole('button', {name:'Create save'}).click();
  await expect(page.locator('#hud-toast')).toHaveText('Game saved');
  await page.locator('#btn-load').click();
  await page.locator('#save-list [data-kind=manual]').first().getByRole('button', {name:'Load', exact:true}).click();
  await expect(notice).toContainText('You are at war with Rome');
  await page.keyboard.press('Escape');
  await expect(notice).toBeHidden();
  await expect(page.getByRole('button', { name: 'At war with Rome', exact: true })).toBeVisible();
});
