import { expect, test } from '@playwright/test';
import { enterCampaign } from './enter-campaign.mjs';

test('research choices list what each discovery unlocks and leave victory counsel to the advisors', async ({ page }, info) => {
  await page.setViewportSize({width:1280, height:800});
  await page.goto('/');
  await page.evaluate(async () => (await import('/visual/scenes.js')).prepareScene('plain'));
  await page.reload();
  await enterCampaign(page);
  await page.locator('#btn-tech').click();
  const side = page.locator('#map-orders');
  await expect(side.locator('#map-order-choices')).toContainText(/Choose a discovery|Switch research/);
  const choices = side.locator('.map-order-choice');
  await expect(choices.first()).toBeVisible();
  // Each discovery says at a glance what it opens, and no card starts with a bare victory label.
  const count = await choices.count();
  for (let i = 0; i < count; i++) {
    await expect(choices.nth(i).locator('.map-order-unlocks')).toHaveText(/^Unlocks \S/);
    await expect(choices.nth(i).locator('span')).not.toHaveText(/victory\./);
  }
  await expect(side.locator('[data-map-order=pick-alphabet] .map-order-unlocks')).toContainText('Galley');
  // The victory route, when it points at a discovery, is explained in that advisor's note.
  const seals = side.locator('.map-order-row .research-seals');
  for (let i = 0; i < await seals.count(); i++) {
    await seals.nth(i).click();
    const notes = await page.locator('#map-order-advice dd').allInnerTexts();
    if (notes.some(n => n.startsWith('Advances your '))) {
      expect(notes.find(n => n.startsWith('Advances your '))).toMatch(/^Advances your (Economic|Cultural|Spaceflight|Domination) victory\. \S/);
      break;
    }
  }
  await page.screenshot({path:info.outputPath('research-choices.png')});
});
