// Drive the same title screen as a player. A fixed seed keeps the map captures comparable.
export async function chooseCivilization(page, name = 'Rome') {
  await page.locator('#setup-player [role=combobox]').click();
  await page.locator('#setup-player').getByRole('option', { name, exact: true }).click();
}

// Map and starting options live in a collapsed section of the setup dialog; open it as a player would.
export async function openSetupOptions(page) {
  const options = page.locator('#campaign-setup .setup-advanced');
  if (!await options.evaluate(details => details.open)) await options.locator('summary').click();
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
      await openSetupOptions(page);
      await page.getByRole('combobox', {name: 'Starting forces'}).click();
      await page.getByRole('option', {name: 'Established capital'}).click();
      await page.getByRole('combobox', {name: 'World type'}).click();
      await page.getByRole('option', {name: 'Frontier'}).click();
      await page.locator('#campaign-seed').fill('2026');
      await page.getByRole('button', { name: 'Start campaign', exact: true }).click();
    }
  }
  await page.locator('#hud:not([inert])').waitFor();
  // A fresh campaign first offers the guided tutorial; these captures play without it.
  const skip = page.getByRole('button', { name: 'Skip tutorial', exact: true });
  if (fresh) await skip.waitFor({ timeout: 5000 }).then(() => skip.click(), () => {});
  const report = page.locator('#event-notice');
  if (await report.isVisible()) await report.getByRole('button', {name: 'Acknowledge'}).click();
  const orders = page.locator('#turn-decisions');
  if (fresh) {
    await page.locator('#btn-review-orders').click();
    await orders.getByRole('button', { name: /Choose research/ }).click();
    await page.locator('[data-map-order="tree"]').click();
    await page.locator('[data-tech="pottery"] .tech-choice').click();
    if (await page.locator('#tech-modal').isVisible()) await page.keyboard.press('Escape');
    await page.locator('#btn-review-orders').click();
    await orders.getByRole('button', { name: /Choose production/ }).click();
    await page.locator('[data-map-order="catalogue"]').click();
    await page.locator('[data-city-action="add-warrior"]').click();
    await page.keyboard.press('Escape');
    await page.locator('[data-map-order="close"]').click();
    await orders.waitFor({ state: 'hidden' });
  } else if (await orders.isVisible()) {
    await orders.getByRole('button', { name: 'Back to map' }).click();
  }
}

export async function endTurn(page) {
  await page.locator('#hud:not([inert]):visible').waitFor();
  await page.locator('#btn-end-turn:enabled').waitFor();
  const review = page.locator('#btn-review-orders');
  if (await review.isVisible()) {
    await review.click();
    await page.locator('#decision-end').click();
  } else {
    await page.locator('#btn-end-turn').click();
  }
}
