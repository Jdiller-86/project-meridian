import { expect, test } from '@playwright/test';

async function start(page, scene) {
  await page.goto('/');
  await page.locator('#hud:not([inert])').waitFor();
  await page.evaluate(
    async (name) => (await import('/visual/scenes.js')).prepareScene(name),
    scene,
  );
  await page.reload();
  await page.locator('#hud:not([inert])').waitFor();
}

test('city production, loyalty, diplomacy and trade controls', async ({ page }) => {
  await start(page, 'orders');
  await page.getByRole('button', { name: /Loyalty falling/ }).click();
  await expect(page.locator('#city-modal')).toContainText('Loyalty 65/100');
  await expect(page.getByRole('progressbar', { name: 'City production' })).toHaveJSProperty(
    'value',
    5,
  );
  await page.locator('#btn-rush-buy').click();
  await expect(page.locator('#city-active-prod')).toContainText('No active production');
  await page.locator('#city-build-list button').first().click();
  await expect(page.locator('#city-active-prod')).toContainText('Producing');
  await page.keyboard.press('Escape');
  await page.locator('#btn-diplomacy').click();
  await expect(page.locator('#dip-content')).toContainText('Relationship');
  await page.getByRole('combobox', { name: 'Trade resource' }).click();
  await page.getByRole('option', { name: 'Buy Silk' }).click();
  await page.getByRole('button', { name: 'Trade', exact: true }).click();
  await expect(page.locator('#dip-content')).toContainText('Importing silk until turn');
  await page.getByRole('button', { name: 'Declare War' }).click();
  await expect(page.getByRole('button', { name: 'Propose Peace' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Trade', exact: true })).toBeHidden();
});

test('stack orders, boarding, landing and army formation', async ({ page }) => {
  await start(page, 'orders');
  await page.getByRole('button', { name: /Army ready to merge/ }).click();
  await expect(page.locator('#stack-tabs button')).toHaveCount(3);
  await page.locator('#transport-orders button').first().click();
  await expect(page.locator('#transport-orders button').first()).toContainText('Land at');
  await page.locator('#transport-orders button').first().click();
  await expect(page.getByRole('button', { name: /Land at/ }).first()).toBeHidden();
  await start(page, 'orders');
  await page.getByRole('button', { name: /Army ready to merge/ }).click();
  await page.locator('#btn-form-army').click();
  await expect(page.locator('#unit-name')).toContainText('Warrior Army');
  await page.locator('#btn-fortify').click();
  await expect(page.locator('#unit-stats')).toContainText('Moves 0');
});

for (const ending of ['defeat', 'victory']) {
  test('campaign ending: ' + ending, async ({ page }) => {
    await start(page, ending);
    await expect(page.locator('#endgame-title')).toHaveText(new RegExp(ending, 'i'));
    await expect(page.locator('#empire-stats p')).toHaveCount(6);
    await page.locator('#new-campaign').click();
    await expect(page.locator('#campaign-setup')).toBeVisible();
  });
}

test('newly founded city opens from its map tile', async ({ page }) => {
  await start(page, 'orders');
  for (let i = 0; i < 5; i++) {
    if (!(await page.locator('#btn-next-unit').isVisible()))
      await page.locator('#btn-actions').click();
    await page.locator('#btn-next-unit').click();
    if (await page.locator('#btn-found-city').isVisible()) break;
  }
  await page.locator('#btn-found-city').click();
  await page.locator('#app canvas').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#city-modal')).toContainText('Veii');
});

test('every illustrated Codex entry opens with decodable artwork', async ({ page }) => {
  await page.goto('/');
  await page.locator('#hud:not([inert])').waitFor();
  await page.locator('#btn-codex').click();
  let entries = 0;
  for (const category of await page.locator('.codex-tabs button').all()) {
    await category.click();
    const items = page.locator('.codex-index button');
    await items.first().click();
    const count = await items.count();
    for (let i = 0; i < count; i++) {
      const opened = await items.nth(i).evaluate(async button => {
        button.click();
        const article = document.querySelector('.codex-layout article');
        const images = [...article.querySelectorAll('img')];
        await Promise.all(images.map(image => image.decode()));
        const heading = article.querySelector('h3');
        return heading?.getClientRects().length > 0 && button.textContent.includes(heading.textContent)
          && images.length > 0 && images.every(image => image.naturalWidth > 0);
      });
      expect(opened).toBe(true);
      entries++;
    }
  }
  expect(entries).toBeGreaterThan(90);
});

for (const width of [390, 1280]) {
  test('High Council hears five reports and acts on them at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await start(page, 'orders');
    const open = async () => {
      if (!(await page.locator('#btn-advisors').isVisible()))
        await page.locator('#btn-actions').click();
      await page.locator('#btn-advisors').click();
    };
    await open();
    const seats = page.locator('#council-offices button');
    expect(await seats.allTextContents()).toEqual([
      'Military',
      'Science',
      'Trade',
      'Foreign',
      'Attitude',
    ]);
    expect(
      await seats.locator('img').evaluateAll(async (imgs) => {
        await Promise.all(imgs.map((i) => i.decode()));
        return imgs.every((i) => i.naturalWidth >= 400 && i.naturalHeight === i.naturalWidth);
      }),
    ).toBe(true);
    for (let i = 0; i < 5; i++) {
      await expect(seats.nth(i)).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('#advice-message')).not.toBeEmpty();
      if (i === 4) await expect(page.locator('#advice-message')).toContainText('falling 5');
      await page.locator('#advice-next').click();
    }
    await expect(page.locator('#advisor-council')).toBeHidden();
    for (const [seat, selector] of [
      ['Science', '#tech-modal'],
      ['Foreign', '#diplomacy'],
      ['Attitude', '#city-modal'],
      ['Military', '#unit-name'],
    ]) {
      await open();
      await seats.filter({ hasText: seat }).click();
      await page.locator('#advice-action').click();
      await expect(page.locator(selector)).toBeVisible();
      if (seat === 'Foreign') await page.locator('#dip-close').click();
      else if (seat !== 'Military') await page.keyboard.press('Escape');
    }
  });
}
