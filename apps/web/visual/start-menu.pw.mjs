import { expect, test } from '@playwright/test';
import { enterCampaign } from './enter-campaign.mjs';
import { readFileSync } from 'node:fs';

const civilizations = JSON.parse(readFileSync(new URL('../../../packages/content/data/civs.json', import.meta.url), 'utf8'));

for (const width of [390, 1280]) {
  test('civilization picker shows the matching leader in the list and selection at ' + width, async ({page}) => {
    await page.setViewportSize({width, height: 844});
    await page.goto('/');
    await page.locator('#start-new').click();
    const picker = page.getByRole('combobox', {name: 'Civilization'});
    const preview = page.locator('.setup-preview');
    await expect(preview).toBeHidden();
    for (const civ of civilizations) {
      await picker.click();
      const row = page.getByRole('option', {name: civ.name, exact: true});
      const src = '/assets/diplomacy/' + civ.id + '.webp';
      await expect(row.locator('img')).toHaveAttribute('src', src);
      await row.locator('img').evaluate(img => img.decode());
      await row.click();
      await expect(picker.locator('img')).toHaveAttribute('src', src);
      await expect(preview.locator('.civ-portrait')).toHaveAttribute('src', src);
      await expect(preview.locator('.civ-leader')).toHaveText(civ.leader);
    }
    await picker.press('Home');
    await picker.press('Enter');
    await expect(picker.locator('img')).toHaveCount(0);
    await expect(preview).toBeHidden();
    await expect(page.getByRole('button', {name: 'Start campaign'})).toBeDisabled();
  });
}

for (const width of [390, 1280]) {
  test('Codex guides support search and round trips to the catalog at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/');
    const version = page.locator('#start-version');
    await expect(version).toHaveText(/^v\d+\.\d+\.\d+(?:\+\d+\.[a-f0-9]+)?$/);
    const label = await version.boundingBox();
    expect(label.x).toBeLessThan(50);
    expect(label.y).toBeGreaterThan(844 - 65);
    const codexButton = page.locator('#start-codex'), mute = page.locator('#start-sound');
    const c = await codexButton.boundingBox(), m = await mute.boundingBox();
    expect(c.x - m.x - m.width).toBeGreaterThanOrEqual(0);
    expect(c.x - m.x - m.width).toBeLessThan(16);
    expect(Math.abs(m.y + m.height / 2 - c.y - c.height / 2)).toBeLessThan(2);
    await page.locator('#start-settings').focus();
    await page.keyboard.press('Tab');
    await expect(mute).toBeFocused();
    await page.keyboard.press('Space');
    await expect(mute).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Tab');
    await expect(codexButton).toBeFocused();
    await page.locator('#start-codex').click();
    const codex = page.getByRole('dialog', { name: 'Meridian Codex' });
    const article = codex.locator('article');
    await expect(article.getByRole('heading', { name: 'Playing a turn' })).toBeVisible();
    await codex.getByRole('searchbox').fill('happiness cap');
    await codex.locator('.codex-index').getByRole('button', { name: /Founding and growing cities/ }).click();
    await expect(article.getByRole('heading', { name: 'Check happiness' })).toBeVisible();
    await article.locator('.index-link[data-codex="units/settler"]').click();
    await expect(article.getByRole('heading', { name: 'Settler', exact: true })).toBeVisible();
    await article.getByRole('link', { name: 'Founding and growing cities' }).click();
    await expect(article.getByRole('heading', { name: 'Found a city' })).toBeVisible();
    expect(await article.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    if (width === 390) {
      await expect(article).toBeFocused();
      await codex.getByRole('button', {name:'Browse index'}).click();
      await expect(codex.locator('.codex-index')).toBeInViewport();
    }
    await expect(codex.getByRole('button', { name: 'Game mechanics', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
    await expect(codex).toBeHidden();
  });
}

test('old government links and Codex search lead to one complete civic article', async ({ page }) => {
  for (const name of ['Monarchy', 'Democracy']) {
    const id = name.toLowerCase();
    await page.goto('/#codex/unlocks/' + id);
    const codex = page.locator('#codex-modal');
    await expect(codex.locator('article')).toHaveAttribute('data-entry', 'techs/' + id);
    await expect(codex.locator('article')).toContainText('Prerequisites');
    await expect(codex.locator('article')).toContainText('How to adopt it');
    await codex.getByRole('searchbox').fill(name);
    await expect(codex.locator('.codex-index button').filter({hasText: new RegExp('^' + name)})).toHaveCount(1);
    await expect(codex.locator('article h3')).toHaveText(name);
  }
});

test('Settings sits directly below Scenarios and keeps sound and map preferences', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const settings = page.locator('#start-scenarios + #start-settings');
  const a = await page.locator('#start-scenarios').boundingBox();
  const b = await settings.boundingBox();
  expect([b.x, b.width]).toEqual([a.x, a.width]);
  expect(b.y).toBeGreaterThanOrEqual(a.y + a.height);
  await expect(page.locator('#start-sound')).toHaveText('');
  await settings.click();
  const volume = page.locator('#music-volume');
  await volume.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await expect(volume).toHaveAttribute('aria-valuetext', '1%');
  await expect(page.locator('#settings-grid')).toBeChecked();
  await page.locator('#settings-grid').uncheck();
  await page.locator('#settings-effects').uncheck();
  await page.reload();
  await enterCampaign(page);
  await expect(page.locator('#btn-grid')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#btn-effects')).toHaveAttribute('aria-pressed', 'false');
  await page.locator('#btn-settings').click();
  await expect(volume).toHaveValue('1');
  await page.getByRole('button', { name: 'Close settings' }).click();
  await expect(page.locator('#settings')).toBeHidden();
});

test('title opens the Codex, cancels setup, and distinguishes manual saves from the current turn', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(page.locator('#campaign-choices')).not.toHaveAttribute('inert', '');
  await expect(page.locator('#app canvas')).toHaveCount(0);
  await expect(page.locator('#start-continue')).toBeHidden();
  await expect(page.locator('#start-manual')).toBeVisible();
  await page.locator('#start-codex').click();
  await expect(page.locator('#codex-modal')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.locator('#start-new').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#start-new')).toBeFocused();
  await enterCampaign(page);
  await page.locator('#btn-save').click();
  await page.locator('#new-save').getByRole('button', {name:'Create save'}).click();
  await expect(page.locator('#hud-toast')).toHaveText('Game saved');
  await page.locator('#btn-end-turn').click();
  await page.locator('#decision-end').click();
  await expect(page.locator('#hud-turn')).toHaveText('2');
  await expect(page.locator('#hud')).not.toHaveAttribute('aria-busy', 'true');
  await page.locator('#btn-main-menu').click();
  await expect(page.locator('#start-continue')).toContainText('Turn 2');
  const load = page.locator('#start-manual');
  for (const width of [1440, 390]) {
    await page.setViewportSize({width, height: 844});
    const resume = await page.locator('#start-continue').boundingBox();
    const tile = await load.boundingBox();
    const fresh = await page.locator('#start-new').boundingBox();
    expect([tile.x, tile.width, tile.height]).toEqual([fresh.x, fresh.width, fresh.height]);
    // New campaign sits directly below Continue, then Load game.
    expect(fresh.y).toBeGreaterThanOrEqual(resume.y + resume.height);
    expect(tile.y).toBeGreaterThanOrEqual(fresh.y + fresh.height);
  }
  await page.locator('#start-continue').focus();
  await page.keyboard.press('Tab');
  await expect(page.locator('#start-new')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(load).toBeFocused();
  await page.keyboard.press('Enter');
  await page.locator('#save-list [data-kind=manual]').first().getByRole('button', {name:'Load', exact:true}).click();
  await page.locator('#hud:not([inert])').waitFor();
  await expect(page.locator('#hud-turn')).toBeVisible();
  await expect(page.locator('#hud-turn')).toHaveText('1');
  await page.reload();
  await page.locator('#start-continue').waitFor();
  await enterCampaign(page);
  await expect(page.locator('#hud-turn')).toHaveText('1');
});

test('a new campaign retries autosave after an interrupted first write', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      IDBObjectStore.prototype.put = put;
      this.transaction.abort();
      return put.apply(this, args);
    };
  });
  await enterCampaign(page);
  await page.locator('#btn-end-turn').click();
  await page.locator('#decision-end').click();
  await expect(page.locator('#hud-turn')).toHaveText('2');
  await expect(page.locator('#hud')).not.toHaveAttribute('aria-busy', 'true');
  await page.reload();
  await expect(page.locator('#start-continue')).toContainText('Turn 2');
});
