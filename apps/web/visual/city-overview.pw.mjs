import { test, expect } from '@playwright/test';
import { enterCampaign } from './enter-campaign.mjs';

test('city overview orders the player’s cities, opens the right control, and reflects a new queue',async ({page}, info) => {
  await page.setViewportSize({width:390,height:844});
  await page.goto('/');
  await page.evaluate(async () => {
    await (await import('/visual/scenes.js')).prepareScene('orders');
    const {loadGameState,saveGameState} = await import('/src/storage/saveStore.ts');
    const state = await loadGameState('autosave');
    const player = state.civs[0], home = state.cities.city_rome_1;
    player.unlockedTechs.push('pottery');
    home.population = 1;
    home.productionQueue = [{kind:'unit',id:'settler'}];
    const [idle, working] = Object.values(state.cities).filter(c => c.ownerCivId !== player.id);
    for (const city of [idle,working]) {
      city.ownerCivId = player.id;
      city.isCapital = false;
      city.loyalty = 100;
      city.productionQueue = [];
      city.pendingImprovements = 0;
    }
    idle.name = 'Antium';
    working.name = 'Cumae';
    working.productionQueue = [{kind:'building',id:'granary'}];
    working.productionProgress = 100;
    await saveGameState('autosave',state,[]);
    localStorage.setItem('meridian-canvas-renderer','true');
  });
  await page.reload();
  await enterCampaign(page);
  const overview = page.getByRole('dialog',{name:'City overview'});
  await page.getByRole('button',{name:'Cities (3)',exact:true}).click();
  const cities = overview.locator('#overview-cities > li');
  await expect(cities).toHaveCount(3);
  await expect(cities.nth(0)).toContainText('Paused. Needs population 2.');
  const workingCity = cities.filter({has:page.getByRole('heading',{name:'Cumae'})});
  await expect(workingCity).toContainText('In 1 turn');
  await expect(workingCity).toContainText('production per turn');
  await expect(overview).not.toContainText('London');
  expect(await overview.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await overview.screenshot({path:info.outputPath('city-overview-phone.png')});
  await overview.getByRole('button',{name:'Choose production in Antium'}).click();
  const ledger = page.locator('#city-modal');
  await expect(ledger.locator('#city-name')).toHaveText('Antium');
  await expect(ledger.locator('[data-section=production]')).toBeFocused();
  await ledger.locator('[data-city-action=add-warrior]').click();
  await ledger.getByRole('button',{name:'All cities'}).click();
  await expect(overview.getByRole('button',{name:'Warrior in Antium'})).toBeVisible();
  await expect(overview.getByText('Idle queue')).toHaveCount(0);
  await page.setViewportSize({width:1280,height:850});
  await overview.screenshot({path:info.outputPath('city-overview-desktop.png')});
  await overview.getByRole('button',{name:/Next citizen.*in Cumae|Growth stalled in Cumae|Food deficit.*in Cumae/}).click();
  await expect(ledger.locator('#city-name')).toHaveText('Cumae');
  await expect(ledger.locator('[data-section=citizens]')).toBeFocused();
});
