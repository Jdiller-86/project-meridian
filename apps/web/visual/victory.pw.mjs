import { expect, test } from '@playwright/test';
import { enterCampaign } from './enter-campaign.mjs';

async function resume(page, conquestOnly = false) {
  const dispatch = page.locator('#event-notice[open]');
  await page.addLocatorHandler(dispatch, async () => {
    while (await dispatch.isVisible()) await page.keyboard.press('Escape');
  });
  await page.goto('/');
  await page.evaluate(async conquestOnly => {
    await (await import('/visual/scenes.js')).prepareScene('foreign-standards');
    const { loadGameState, saveGameState } = await import('/src/storage/saveStore.ts');
    const state = await loadGameState('autosave');
    const player = state.civs.find(c => c.isHuman);
    player.unlockedTechs.push('rocketry', 'space_flight', 'economics');
    player.spaceshipModules = ['fuel','propulsion','habitat','life_support'];
    player.gold = 15000;
    player.culturalMilestones = 15;
    if (conquestOnly) state.conquestOnly = true;
    await saveGameState('autosave', state);
  }, conquestOnly);
  await page.reload();
  await enterCampaign(page);
  await page.locator('#btn-victory').click();
}

test('victory requirements and launch respond to the campaign state', async ({ page }) => {
  await page.setViewportSize({width:1440, height:900});
  await resume(page);
  const screen = page.getByRole('dialog', {name:'Victory', exact:true});
  await expect(screen).toBeVisible();
  const size = await screen.boundingBox();
  expect([size.width, size.height]).toEqual([1440,900]);
  await expect(screen.locator('#victory-paths button > span')).toHaveText([
    /Control every original capital/, /4-module ship.*5-turn flight/, /12,500 gold.*World Bank in your capital/, /15 milestones.*United Nations/,
  ]);
  await expect(screen.locator('#victory-path-name')).toHaveText('Spaceflight');
  await expect(screen.locator('#launch-ship')).toBeVisible();
  await screen.locator('[data-path=economic]').click();
  await expect(screen.locator('#victory-requirements li')).toHaveText([/15,000 gold/, /World Bank.*Unbuilt/]);
  await expect(screen.locator('#victory-next')).toContainText('Queue the World Bank');
  await screen.locator('[data-path=cultural]').click();
  await expect(screen.locator('#victory-requirements li')).toHaveText([/15 \/ 15 milestones/, /United Nations.*Not held/]);
  await expect(screen.locator('#victory-next')).toContainText('United Nations');
  await screen.locator('[data-path=domination]').click();
  await expect(screen.locator('#victory-standings li')).toHaveCount(3);
  await screen.locator('[data-path=tech]').click();
  await screen.locator('#launch-ship').click();
  await expect(screen.locator('#launch-ship')).toBeHidden();
  await expect(screen.locator('#victory-requirements')).toContainText('Arrival on turn 6');
});

test('continued conquest has one path and a fixed close control on a small screen', async ({ page }) => {
  await page.setViewportSize({width:1440,height:900});
  await resume(page, true);
  await page.setViewportSize({width:320,height:480});
  const screen = page.locator('#victory-screen');
  await expect(screen.locator('#victory-paths button:visible')).toHaveCount(1);
  await expect(screen.locator('#victory-path-name')).toHaveText('Domination');
  for (const selector of ['#victory-objective', '#victory-goal', '[data-path=domination] > span']) {
    await expect(screen.locator(selector)).toContainText('every city, including ordinary towns');
  }
  await expect(screen.locator('#victory-rule')).toContainText('founding settler');
  const scroll = screen.locator('.victory-scroll');
  expect(await scroll.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await scroll.evaluate(el => { el.scrollTop = el.scrollHeight; });
  await expect(screen.locator('#victory-standings li').last()).toBeInViewport();
  await expect(screen.locator('#victory-close')).toBeInViewport();
  await screen.locator('#victory-close').click();
  await expect(screen).toBeHidden();
});

test('two pinned paths follow the campaign through reload, turn end and removal', async ({page}) => {
  await page.setViewportSize({width:1440,height:900});
  await page.goto('/');
  await enterCampaign(page);
  await page.locator('#btn-victory').click();
  const screen = page.locator('#victory-screen'), tracker = page.locator('#pinned-victories');
  await screen.locator('[data-path=economic]').click();
  await expect(screen.locator('#victory-goal')).toContainText('Save 100 gold');
  await screen.locator('#victory-stages summary').click();
  await expect(screen.locator('#victory-stages li')).toHaveCount(4);
  await screen.getByRole('button',{name:'Pin Economic to map'}).click();
  await screen.locator('[data-path=cultural]').click();
  await screen.getByRole('button',{name:'Pin Cultural to map'}).click();
  await page.keyboard.press('Escape');
  await expect(tracker.locator('button:visible')).toHaveCount(2);
  await page.reload();
  await enterCampaign(page);
  const economic = tracker.locator('[data-tracked-path=economic]');
  await expect(economic).toContainText('25 / 100');
  await page.locator('#btn-end-turn').click();
  const orders = page.locator('#turn-decisions[open]');
  if (await orders.isVisible()) await page.locator('#decision-end').click();
  await expect(economic).not.toContainText('25 / 100');
  // The new turn's order sheet covers the map; return to it before using the tracker.
  await expect(page.locator('#btn-end-turn')).toBeEnabled({ timeout: 60000 });
  if (await orders.isVisible()) await page.locator('#decision-map').click();
  await page.setViewportSize({width:390,height:844});
  await economic.click();
  await expect(screen.locator('#victory-path-name')).toHaveText('Economic');
  await expect(screen.locator('#victory-pin')).toHaveAttribute('aria-pressed','true');
  await screen.getByRole('button',{name:'Unpin Economic from map'}).click();
  await screen.locator('#victory-close').click();
  await expect(tracker.locator('button:visible')).toHaveCount(1);
  await expect(tracker.locator('button:visible')).toContainText('Cultural');
});
