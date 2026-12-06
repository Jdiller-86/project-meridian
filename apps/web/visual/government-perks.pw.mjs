import { expect, test } from '@playwright/test';
import { enterCampaign } from './enter-campaign.mjs';

test('the Victory screen names the government that speeds each path and adopts it in one step', async ({ page }, info) => {
  await page.setViewportSize({width:1280, height:800});
  await page.goto('/');
  await page.evaluate(async () => {
    await (await import('/visual/scenes.js')).prepareScene('plain');
    const { loadGameState, saveGameState } = await import('/src/storage/saveStore.ts');
    const state = await loadGameState('autosave');
    const human = state.civs.find(c => c.isHuman);
    human.era = 2;
    human.unlockedTechs.push('code_of_laws', 'monarchy');
    human.governmentId = 'republic';
    human.lastGovernmentOffer = 'monarchy';
    await saveGameState('autosave', state);
  });
  await page.reload();
  await enterCampaign(page);
  await page.locator('#btn-victory').click();
  const screen = page.locator('#victory-screen'), line = screen.locator('#victory-government');
  await screen.locator('[data-path=cultural]').click();
  await expect(line).toContainText('Court of Patrons would speed this path: +1 more culture in cities of 8+ population; The Festival of Arts rests 2 fewer turns');
  await page.screenshot({path:info.outputPath('victory-government.png')});
  await line.getByRole('button', {name:'Adopt Court of Patrons'}).click();
  await expect(line).toHaveText(/^Government · Court of Patrons speeds this path: /);
  await expect(line.getByRole('button')).toHaveCount(0);
  await screen.locator('[data-path=economic]').click();
  await expect(line).toContainText('Merchant League would speed this path: +15% gold from trade');
  // The new government is settling in: the screen names the reform period instead of offering another change.
  await expect(line).toContainText('Reforms are under way: change government again in 10 turns');
  await expect(line.getByRole('button')).toHaveCount(0);
  // The adoption is a normal government change: the Technology Tree shows it in power.
  await screen.locator('#victory-close').click();
  await page.locator('#btn-tech').click();
  await page.getByRole('button', {name:'View full tech tree'}).or(page.getByRole('link', {name:'View full tech tree'})).click();
  await page.locator('#tree-government summary').click();
  const tree = page.locator('#tree-government summary');
  await expect(tree).toContainText('Court of Patrons · +2 culture, −1 gold per city each turn · Tradition in 20 turns · reforms settle in 10 turns');
});
