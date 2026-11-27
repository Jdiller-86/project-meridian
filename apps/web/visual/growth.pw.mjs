import { expect, test } from '@playwright/test';

for (const width of [390, 1440]) {
  test('growth lets the player preview and build a persistent improvement at ' + width, async ({page}, info) => {
    await page.setViewportSize({width, height: 844});
    await page.goto('/');
    await page.evaluate(async () => (await import('/visual/scenes.js')).prepareScene('city-growth'));
    await page.reload();
    await page.locator('#start-continue').click();
    await page.locator('#btn-end-turn').click();
    await page.locator('#decision-end').click();
    const choose = page.getByRole('button', {name: /Choose a tile improvement.*Rome/});
    await expect(choose).toBeVisible({timeout: 30000});
    await page.reload();
    await page.locator('#start-continue').click();
    await choose.click();
    const city = page.locator('#city-modal');
    await expect(city.locator('#growth-title')).toHaveText('One growth improvement available');
    await expect(city.locator('#growth-preview')).toBeHidden();
    const previews = city.locator(width === 390 ? '#city-plots' : '#city-territory').getByRole('button', {name: /^Preview /});
    await previews.first().click();
    const panel = city.locator('#growth-preview');
    await expect(panel).toContainText('per turn when worked');
    await panel.locator('img').evaluate(img => img.decode());
    await page.screenshot({path: info.outputPath('growth-preview.png')});
    const build = panel.getByRole('button');
    const name = (await build.innerText()).slice('Build '.length);
    await build.click();
    await expect(city.locator('#growth-result')).toContainText(name + ' built at');
    await expect(city.locator('#growth-plan')).toBeHidden();
    await expect(city.locator('#city-plots')).toContainText(name + ' · Working');
    await page.keyboard.press('Escape');
    await expect(choose).toBeHidden();
    const save = page.locator('#btn-save');
    if (!await save.isVisible()) await page.locator('#btn-actions').click();
    await save.click();
    await page.locator('#new-save').getByRole('button', {name:'Create save'}).click();
    await expect(page.locator('#hud-toast')).toHaveText('Game saved');
    await page.reload();
    await page.locator('#start-manual').click();
    await page.locator('#save-list [data-kind=manual]').first().getByRole('button', {name:'Load', exact:true}).click();
    await page.locator('#btn-history').click();
    await expect(page.locator('#event-history')).toContainText(name + ' built');
  });
}
