import { expect, test } from '@playwright/test';

for (const [title,civ] of [['Bread for Thebes','Egypt'],['Beyond the Soundings','England'],['Standards at Athens','Rome']]) {
  test('launch and resume scenario orders for ' + civ, async ({page},info) => {
    if (civ === 'England') await page.setViewportSize({width:390,height:700});
    await page.goto('/');
    await page.getByRole('button',{name:'Scenarios',exact:true}).click();
    await page.locator('#atlas-index').getByRole('button',{name:new RegExp(title)}).click();
    await expect(page.locator('#atlas-name')).toHaveText(title);
    await expect(page.locator('#atlas-art')).toHaveJSProperty('complete',true);
    await expect(page.locator('#atlas-goals li').first()).toBeVisible();
    await page.screenshot({path:info.outputPath('briefing.png')});
    await page.getByRole('button',{name:'Play as '+civ}).click();
    await page.locator('#hud:not([inert])').waitFor();
    await expect(page.locator('#scenario-tracker')).toContainText(title);
    if (civ !== 'Egypt') await expect(page.locator('#unit-name')).toContainText(civ === 'England' ? 'Galley' : 'Army');
    await page.reload();
    await expect(page.locator('#start-continue')).toContainText(title);
    await page.locator('#start-continue').click();
    await page.locator('#hud:not([inert])').waitFor();
    const notices = page.locator('#event-notice');
    if (await notices.isVisible()) await notices.getByRole('button',{name:'Acknowledge'}).click();
    const orders = page.locator('#turn-decisions');
    if (await orders.isVisible()) await orders.getByRole('button',{name:'Back to map'}).click();
    await page.locator('#scenario-tracker').click();
    await expect(page.locator('#atlas-name')).toHaveText(title);
    await expect(page.locator('#atlas-index')).toBeHidden();
    await page.getByRole('button',{name:'Return to map'}).click();
    await expect(page.locator('#scenario-atlas')).toBeHidden();
  });
}

test('a finished scenario shows its actual objectives and can lead into the next one', async ({page}) => {
  await page.goto('/');
  await page.evaluate(async () => (await import('/visual/scenes.js')).finishedHarvest());
  await page.reload();
  await page.locator('#start-continue').click();
  await expect(page.locator('#endgame-title')).toHaveText('Bread for Thebes complete');
  await expect(page.locator('#result-criteria li')).toHaveCount(2);
  await page.getByRole('button',{name:'Choose scenario'}).click();
  await expect(page.locator('#atlas-name')).toHaveText('Beyond the Soundings');
  await expect(page.locator('#atlas-index')).toContainText('Completed');
  await page.getByRole('button',{name:'Play as England'}).click();
  await expect(page.locator('#scenario-tracker')).toContainText('Beyond the Soundings');
  await expect(page.locator('#endgame')).toBeHidden();
});
