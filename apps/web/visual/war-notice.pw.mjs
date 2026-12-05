import { endTurn } from './enter-campaign.mjs';
import { expect, test } from '@playwright/test';

test('only incoming war and the rivals alarm interrupt the replay; denunciations are available in the turn report', async ({ page }) => {
  await page.setViewportSize({width: 390, height: 844});
  await page.goto('/');
  await page.evaluate(async () => (await import('/visual/scenes.js')).prepareScene('war-dispatch'));
  await page.reload();
  await page.locator('#start-continue').click();
  await page.locator('#hud:not([hidden])').waitFor();
  await endTurn(page);
  const notice = page.getByRole('alertdialog');
  await expect(notice.getByRole('heading')).toHaveText('Pottery discovered');
  await page.getByRole('button', { name: 'Acknowledge' }).click();
  // Greece is three milestones from a cultural victory: every court it has met says so first.
  await expect(notice.getByRole('heading')).toHaveText(/see you nearing victory$/);
  await expect(notice.getByRole('heading')).toContainText('Rome');
  await expect(notice).toContainText('cultural milestones alarmed rival courts');
  await expect(notice).toContainText('Garrison your capital');
  await notice.getByRole('button', { name: 'Acknowledge' }).click();
  await expect(notice.getByRole('heading')).toHaveText('Rome declared war on you');
  await expect(notice.locator('img')).toHaveAttribute('src', '/assets/diplomacy/rome.webp');
  await expect(notice.locator('h2')).toBeFocused();
  await expect(page.locator('#hud')).toHaveAttribute('aria-busy', 'true');
  await expect(page.locator('#turn-decisions')).toBeHidden();
  await notice.getByRole('button', { name: 'Acknowledge' }).click();
  await expect(page.locator('#hud')).not.toHaveAttribute('aria-busy', 'true');
  await expect(notice).toBeHidden();
  await page.locator('#btn-review-orders').click();
  const report = page.locator('#decision-report');
  await report.locator('summary').click();
  await expect(report.getByRole('heading', {name: 'Foreign affairs'})).toBeVisible();
  await expect(report.getByText('Egypt denounced you', {exact:true})).toBeVisible();
  await expect(report).toContainText('New pacts are blocked until turn');
  await page.locator('#decision-map').click();
  await page.getByRole('button', {name: 'At war with Rome', exact: true}).click();
  await expect(page.locator('#dip-nation')).toHaveText('Rome');
  // A court that has just declared war will not discuss peace yet; the screen says why.
  await expect(page.locator('#dip-treaty-action')).toBeDisabled();
  await expect(page.locator('#dip-treaty-note')).toContainText('will not discuss peace');
  await page.locator('#dip-close').click();
  await expect(page.getByRole('button', {name: 'At war with Rome', exact: true})).toHaveCount(1);
  await expect(notice).toBeHidden();
});

test('an existing wartime save opens with a war report, including on manual reload', async ({ page }) => {
  await page.setViewportSize({width: 1440, height: 900});
  await page.goto('/');
  await page.evaluate(async () => (await import('/visual/scenes.js')).prepareScene('foreign-standards'));
  await page.reload();
  await page.locator('#start-continue').click();
  await page.locator('#hud:not([hidden])').waitFor();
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
  const alert = page.getByRole('button', { name: 'At war with Rome', exact: true });
  // The border image paints parchment over the CSS background color.
  const plate = await alert.screenshot({style: '.war-status { -webkit-text-fill-color: transparent; }'});
  const contrast = await alert.evaluate(async (button, png) => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + png;
    await image.decode();
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.drawImage(image, 0, 0);
    const x = Math.floor(image.width / 2), y = Math.floor(image.height / 2);
    const paper = ctx.getImageData(x, y, 1, 1).data;
    ctx.fillStyle = getComputedStyle(button).color;
    ctx.fillRect(x, y, 1, 1);
    const ink = ctx.getImageData(x, y, 1, 1).data;
    const luminance = rgb => [0.2126, 0.7152, 0.0722].reduce((sum, weight, i) => {
      const c = rgb[i] / 255;
      return sum + weight * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    }, 0);
    const [dark, light] = [luminance(ink), luminance(paper)].sort((a,b) => a - b);
    return (light + 0.05) / (dark + 0.05);
  }, plate.toString('base64'));
  expect(contrast).toBeGreaterThanOrEqual(4.5);
});
