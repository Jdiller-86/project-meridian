// Start against build A, then publish build B to the same origin when the test reports ready.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { chooseCivilization } from '../visual/enter-campaign.mjs';

const [origin, target, screenshots] = process.argv.slice(2);
const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
async function checkpoint(page, name) {
  await page.locator('#btn-save').click();
  const dialog = page.locator('#save-library');
  await dialog.getByLabel('Save name').fill(name);
  await dialog.getByRole('button', {name:'Create save'}).click();
  await expect(dialog).toBeHidden();
  await page.locator('#btn-load').click();
  const row = dialog.getByRole('listitem').filter({has:page.getByText(name, {exact:true})});
  const download = page.waitForEvent('download');
  await row.getByRole('button', {name:'Export'}).click();
  const stream = await (await download).createReadStream();
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  await page.keyboard.press('Escape');
  return JSON.parse(Buffer.concat(chunks)).campaign;
}
async function updateReady(page) {
  await expect.poll(() => page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    if (!reg.waiting) await reg.update();
    return !!reg.waiting;
  }), {intervals:[3000], timeout:900000}).toBe(true);
}
async function capture(page, name) {
  if (!screenshots) return;
  await mkdir(screenshots, {recursive:true});
  await page.screenshot({path:join(screenshots, name + '.png')});
}
try {
  const campaign = await browser.newContext({viewport:{width:1440,height:900}});
  const menus = await browser.newContext({viewport:{width:390,height:844}});
  const page = await campaign.newPage(), menu = await menus.newPage();
  for (const p of [page, menu]) {
    await p.goto(origin);
    await p.waitForFunction(() => !!navigator.serviceWorker.controller, undefined, {timeout:120000});
    assert.notEqual(await p.locator('#start-version').textContent(), target);
  }
  await page.locator('#start-new').click();
  await chooseCivilization(page);
  await page.getByRole('combobox', {name:'Starting forces'}).click();
  await page.getByRole('option', {name:'Established capital'}).click();
  await page.locator('#campaign-seed').fill('2026');
  await page.getByRole('button', {name:'Start campaign', exact:true}).click();
  const orders = page.locator('#turn-decisions');
  const invitation = page.getByRole('button', {name:'Skip tutorial'});
  // The pre-update build may still invite every player to the tutorial.
  await orders.or(invitation).filter({visible:true}).first().waitFor();
  if (await invitation.isVisible()) await invitation.click();
  await orders.getByRole('button', {name:/Choose research/}).click();
  await page.locator('[data-tech="pottery"] .tech-choice').click();
  await orders.getByRole('button', {name:/Choose production/}).click();
  await page.locator('[data-city-action="add-warrior"]').click();
  await expect(page.locator('#city-modal')).toBeVisible();
  console.log('READY FOR DEPLOYMENT: campaign open in city production and separate phone at main menu.');
  await Promise.all([updateReady(page), updateReady(menu)]);
  await expect(menu.locator('#dispatch-title')).toContainText(target);
  await capture(menu, 'menu-dispatch');
  await menu.locator('#dispatch-apply').click();
  await expect(menu.locator('#start-version')).toHaveText(target, {timeout:30000});
  await expect(menu.locator('#start-menu')).toBeVisible();
  await expect(page.locator('#city-modal')).toBeVisible();
  await expect(page.locator('#update-dispatch')).toBeHidden();
  await page.locator('[data-city-action="add-scout"]').click();
  await page.keyboard.press('Escape');
  await page.locator('#btn-end-turn').click();
  await page.locator('#decision-end').click();
  await expect(page.locator('#hud-turn')).toHaveText('2');
  await expect(page.locator('#hud')).not.toHaveAttribute('aria-busy','true');
  if (await orders.isVisible()) await page.locator('#decision-map').click();
  await expect(page.locator('#dispatch-title')).toContainText(target);
  await capture(page, 'campaign-dispatch');
  await page.locator('#btn-tech').click();
  await page.getByRole('button',{name:'Switch research: Bronze Working'}).click();
  if (await page.locator('#tech-modal').isVisible()) await page.keyboard.press('Escape');
  const before = await checkpoint(page, 'Before applying update');
  const player = before.civs.find(c => c.isHuman);
  assert.equal(player.activeTechId, 'bronze_working');
  const city = Object.values(before.cities).find(c => c.ownerCivId === player.id);
  assert(JSON.stringify(city.productionQueue).includes('scout'));
  const extra = await campaign.newPage();
  await extra.goto(origin);
  await extra.setViewportSize({width:390,height:844});
  await extra.locator('#start-continue').click();
  await expect(extra.locator('#hud-turn')).toBeVisible();
  if (await extra.locator('#turn-decisions').isVisible()) await extra.locator('#decision-map').click();
  await extra.locator('#dispatch-later').click();
  await expect(extra.locator('#update-dispatch')).toBeHidden();
  await extra.reload();
  await extra.locator('#start-continue').click();
  await expect(extra.locator('#hud-turn')).toBeVisible();
  await expect(extra.locator('#update-dispatch')).toBeHidden();
  await page.locator('#dispatch-apply').click();
  await expect(page.locator('#dispatch-message')).toContainText('other Meridian tabs');
  await extra.close();
  // Fail one real IndexedDB write. Check the campaign stays open and the worker waits.
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function(...args) {
      if (this.name === 'saves') {
        IDBObjectStore.prototype.put = put;
        throw new DOMException('Test full storage', 'QuotaExceededError');
      }
      return put.apply(this, args);
    };
  });
  await page.locator('#dispatch-apply').click();
  await expect(page.locator('#dispatch-message')).toContainText('campaign is still open');
  await expect(page.locator('#hud-turn')).toHaveText('2');
  await page.locator('#dispatch-apply').click();
  await expect(page.locator('#start-version')).toHaveText(target, {timeout:30000});
  await expect(page.locator('#hud-turn')).toBeVisible({timeout:30000});
  await expect(page.locator('#hud-turn')).toHaveText('2');
  if (await orders.isVisible()) await page.locator('#decision-map').click();
  const after = await checkpoint(page, 'After applying update');
  assert.deepEqual(after, before);
  console.log('Verified menu update, deferred notification, multi-tab guard, failed save and direct campaign resume.',
    'Turn',after.turn,'research',player.activeTechId,'queue',JSON.stringify(city.productionQueue),
    'full campaign SHA-256', createHash('sha256').update(JSON.stringify(after)).digest('hex'));
} finally { await browser.close(); }
