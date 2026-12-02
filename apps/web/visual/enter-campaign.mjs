// Drive the same title screen as a player. A fixed seed keeps the map captures comparable.
export async function chooseCivilization(page, name = 'Rome') {
  await page.locator('#setup-player [role=combobox]').click();
  await page.locator('#setup-player').getByRole('option', { name, exact: true }).click();
}

export async function enterCampaign(page) {
  let fresh = false;
  if (await page.locator('#start-menu').isVisible()) {
    await page.locator('#campaign-choices:not([inert])').waitFor();
    const resume = page.locator('#start-continue');
    if (await resume.isVisible()) {
      await resume.click();
    } else {
      await page.locator('#start-new').click();
      fresh = true;
      await chooseCivilization(page);
      // Forces, world type and seed sit in a collapsed "Map & starting options" section.
      const advanced = page.locator('#campaign-setup details.setup-advanced');
      if (!(await advanced.evaluate(el => el.open))) await advanced.locator('summary').click();
      await page.getByRole('combobox', {name: 'Starting forces'}).click();
      await page.getByRole('option', {name: 'Established empire'}).click();
      await page.getByRole('combobox', {name: 'World type'}).click();
      await page.getByRole('option', {name: 'Frontier'}).click();
      await page.locator('#campaign-seed').fill('2026');
      // The guided tutorial is on by default and would open a welcome dialog before the turn orders.
      await page.locator('#setup-tutorial').uncheck();
      await page.getByRole('button', { name: 'Start campaign', exact: true }).click();
    }
  }
  await page.locator('#hud:not([inert])').waitFor();
  const report = page.locator('#event-notice');
  if (await report.isVisible()) await report.getByRole('button', {name: 'Acknowledge'}).click();
  const orders = page.locator('#turn-decisions');
  if (fresh) {
    await orders.getByRole('button', { name: /Choose research/ }).click();
    await page.locator('[data-tech="pottery"] .tech-choice').click();
    await orders.getByRole('button', { name: /Choose production/ }).click();
    await page.locator('[data-city-action="add-warrior"]').click();
    await page.keyboard.press('Escape');
    await orders.waitFor({ state: 'hidden' });
  } else if (await orders.isVisible()) {
    await orders.getByRole('button', { name: 'Back to map' }).click();
  }
}
