// Drive the same title screen as a player. A fixed seed keeps the map captures comparable.
export async function enterCampaign(page) {
  if (await page.locator('#start-menu').isVisible()) {
    await page.locator('#campaign-choices:not([inert])').waitFor();
    const resume = page.locator('#start-continue');
    if (await resume.isVisible()) {
      await resume.click();
    } else {
      await page.locator('#start-new').click();
      await page.locator('#campaign-seed').fill('2026');
      await page.getByRole('button', { name: 'Start campaign', exact: true }).click();
    }
  }
  await page.locator('#hud:not([inert])').waitFor();
}
