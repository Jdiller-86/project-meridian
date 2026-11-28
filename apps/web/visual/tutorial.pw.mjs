import { expect, test } from '@playwright/test';
import { chooseCivilization } from './enter-campaign.mjs';

test('a founder learns on the map and can choose production before research on a phone', async ({page}, info) => {
  await page.setViewportSize({width:390,height:844});
  await page.goto('/');
  await page.locator('#start-new').click();
  await chooseCivilization(page, 'Rome');
  await page.locator('#campaign-seed').fill('42');
  await page.getByRole('button', {name:'Start campaign', exact:true}).click();
  await page.getByRole('button', {name:'Play tutorial', exact:true}).click();
  const heading = page.locator('#guide-heading'), panel = page.locator('#campaign-guide');
  await expect(heading).toHaveText('Found your capital');
  const found = page.locator('#btn-found-city[data-guide-target]');
  await expect(found).toHaveAccessibleDescription(/Found City settles/);
  const a = await found.boundingBox(), b = await panel.boundingBox();
  expect(b.y + b.height).toBeLessThan(a.y);
  await page.screenshot({path:info.outputPath('founding-hint.png')});
  await found.click();
  await expect(panel).toBeHidden();
  await page.getByRole('button',{name:'Acknowledge'}).click();
  const orders = page.locator('#turn-decisions');
  await expect(orders.locator('#guide-heading')).toHaveText('Choose your next order');
  await orders.getByRole('button',{name:/Choose production/}).click();
  await expect(heading).toHaveText('Give the workshop an order');
  const city = page.locator('#city-modal');
  const scout = city.getByRole('button',{name:'Queue Scout',exact:true});
  await expect(scout).toHaveAttribute('data-guide-target','');
  await scout.scrollIntoViewIfNeeded();
  await city.getByRole('button',{name:/Warrior recommended by Military/}).click();
  await expect(panel).toBeHidden();
  await page.keyboard.press('Escape');
  await scout.click();
  await expect(panel).toBeHidden();
  await city.getByRole('button',{name:'Citizens',exact:true}).click();
  await expect(heading).toHaveText('Work a plot');
  await city.getByRole('button',{name:'Holdings',exact:true}).click();
  await expect(heading).toHaveText('Read your city survey');
  await page.keyboard.press('Escape');
  await orders.getByRole('button',{name:/Choose research/}).click();
  await expect(heading).toHaveText('Choose a discovery');
  const pottery = page.locator('[data-tech=pottery] .tech-choice');
  await expect(pottery).toHaveAttribute('data-guide-target','');
  await pottery.click();
  await expect(orders).toBeHidden();
  await page.locator('#btn-end-turn').click();
  if (await orders.isVisible()) await page.locator('#decision-end').click();
  await expect(page.locator('#hud-turn')).toHaveText('2');
  await expect(heading).not.toHaveText('Check the odds');
  await expect(page.locator('#diplomacy')).toBeHidden();
  await page.reload();
  await page.locator('#start-continue').click();
  await expect(page.locator('#hud-turn')).toHaveText('2');
  await page.locator('#btn-tech').click();
  await expect(panel).toBeHidden();
  await expect(page.locator('[data-guide-target]')).toHaveCount(0);
});

test('a resumed legacy guide follows unit selection, move mode, and an optional visit to the council', async ({page}, info) => {
  await page.setViewportSize({width:1440,height:900});
  await page.goto('/');
  await page.evaluate(async () => {
    await (await import('/visual/scenes.js')).prepareScene('orders');
    const {loadGameState,saveGameState} = await import('/src/storage/saveStore.ts');
    await saveGameState('autosave',await loadGameState('autosave'),[],'units');
  });
  await page.reload();
  await page.locator('#start-continue').click();
  await page.getByRole('button',{name:/Army ready to merge/}).click();
  await expect(page.locator('#guide-heading')).toHaveText('Give a field order');
  await page.locator('#btn-move[data-guide-target]').click();
  await expect(page.locator('#guide-heading')).toHaveText('Choose a destination');
  await page.screenshot({path:info.outputPath('movement-hint.png')});
  const hint = page.locator('#campaign-guide');
  const initial = await hint.boundingBox();
  await page.keyboard.down('ArrowRight');
  try {
    await expect.poll(async () => (await hint.boundingBox()).x).toBeLessThan(initial.x - 12);
  } finally {
    await page.keyboard.up('ArrowRight');
  }
  // Follow the callout to the center of its actual 128 × 64 map diamond.
  const center = await hint.evaluate(el => {
    const box = el.getBoundingClientRect();
    return {x:box.left + parseFloat(el.style.getPropertyValue('--guide-pointer')), y:box.bottom + 10 + 32};
  });
  await page.mouse.click(center.x, center.y);
  await expect(page.locator('#unit-position')).toHaveText('Tile (4, 7)');
  await expect(page.locator('#campaign-guide')).toBeHidden();
  await page.locator('#btn-advisors').click();
  await expect(page.locator('#advisor-council #guide-heading')).toHaveText('Consult an advisor');
  await page.getByRole('button',{name:'Science',exact:true}).click();
  await expect(page.locator('#campaign-guide')).toBeHidden();
  await page.keyboard.press('Escape');
  await page.locator('#btn-settings').click();
  await page.getByRole('button',{name:'Turn off tutorial hints'}).click();
  await expect(page.locator('#hud:not([inert])')).toBeVisible();
  await page.reload();
  await page.locator('#start-continue').click();
  await page.locator('#btn-settings').click();
  await expect(page.getByRole('button',{name:'Turn on tutorial hints'})).toBeVisible();
});

test('growth teaches the actual plot and build controls when a city can improve land', async ({page}) => {
  await page.goto('/');
  await page.evaluate(async () => {
    await (await import('/visual/scenes.js')).prepareScene('city-growth');
    const {loadGameState,saveGameState} = await import('/src/storage/saveStore.ts');
    const state = await loadGameState('autosave');
    state.cities.city_rome_1.pendingImprovements = 1;
    await saveGameState('autosave',state,[],'field:orders');
  });
  await page.reload();
  await page.locator('#start-continue').click();
  await page.getByRole('button',{name:/Choose a tile improvement/}).click();
  const panel = page.locator('#campaign-guide');
  await expect(panel).toContainText('Improve a tile');
  await page.locator('#city-territory [data-guide-target]').first().click();
  await expect(panel).toContainText('Compare the yield change');
  await page.locator('#growth-preview [data-guide-target]').click();
  await expect(page.locator('#growth-result')).toContainText('built');
  await expect(panel).toBeHidden();
});
