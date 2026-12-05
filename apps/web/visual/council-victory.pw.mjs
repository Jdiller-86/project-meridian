import { expect, test } from '@playwright/test';
import { enterCampaign } from './enter-campaign.mjs';

test.use({ hasTouch: true });

test('midgame victory counsel keeps military orders first and opens the advised step by keyboard and touch', async ({page}, info) => {
  await page.setViewportSize({width:1280, height:800});
  await page.goto('/');
  expect(await page.evaluate(async () => (await import('/visual/scenes.js')).prepareCouncilCampaign())).toBe(40);
  await page.reload();
  await enterCampaign(page);
  // Stage rewards can bring the Medieval Era by turn 40; its dispatch opens first.
  const era = page.locator('#era-dispatch');
  if (await era.waitFor({timeout:3000}).then(() => true, () => false))
    await era.getByRole('button',{name:'Continue',exact:true}).click();
  await expect(era).toBeHidden();
  const council = page.locator('#advisor-council');
  const counsel = council.locator('#council-victory');
  const summary = counsel.locator('> summary');
  await page.locator('#btn-advisors').focus();
  await page.keyboard.press('Enter');
  await expect(council.locator('[data-office=military]')).toBeFocused();
  await expect(counsel).not.toHaveAttribute('open', '');
  await summary.focus();
  await page.keyboard.press('Enter');
  const path = await counsel.locator('#counsel-favored').innerText();
  expect(path).toMatch(/Spaceflight|Economic|Cultural|Domination/);
  expect((await counsel.locator('#counsel-reason').innerText()).length).toBeGreaterThan(15);
  expect((await counsel.locator('#counsel-next').innerText()).length).toBeGreaterThan(15);
  await page.screenshot({path:info.outputPath('midgame-council-desktop.png')});

  const review = counsel.locator('#counsel-review');
  await expect(review).toBeVisible();
  await review.focus();
  await page.keyboard.press('Enter');
  const panel = page.locator('#' + await review.getAttribute('aria-controls'));
  await expect(panel).toBeVisible();
  await expect(panel.locator('[data-city-action^=add-]:focus, [data-queued-project]:focus, [data-map-order^=pick-]:focus, .current-discovery h3:focus')).toBeVisible();
  await page.keyboard.press('Escape');
  if (await council.isVisible()) await expect(review).toBeFocused();
  else {
    await expect(page.locator('#btn-tech')).toBeFocused();
    await page.locator('#btn-advisors').click();
    await summary.click();
  }
  const plan = counsel.locator('#counsel-plan');
  await plan.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#victory-path-name')).toHaveText(path);
  await expect(page.locator('#victory-path-name')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(plan).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(council).toBeHidden();

  await page.setViewportSize({width:390,height:844});
  await page.locator('#btn-actions').tap();
  await page.locator('#btn-victory').tap();
  await page.locator('#victory-counsel').tap();
  await expect(summary).toBeFocused();
  await expect(counsel).toHaveAttribute('open','');
  expect(await council.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await plan.scrollIntoViewIfNeeded();
  await page.screenshot({path:info.outputPath('midgame-council-phone.png')});
  await plan.tap();
  await expect(page.locator('#victory-path-name')).toHaveText(path);
});
