import { test, expect } from '@playwright/test';
import { chooseCivilization, enterCampaign } from './enter-campaign.mjs';

const library = page => page.getByRole('dialog', {name: /^(Save|Load) game$/});
const row = (page, name) => library(page).getByRole('listitem').filter({has:page.getByText(name, {exact:true})});
async function toolbar(page, id) {
  await page.locator('#hud:not([inert])').waitFor();
  if (!await page.locator('#' + id).isVisible()) await page.locator('#btn-actions').click();
  await page.locator('#' + id).click();
}
async function saveAs(page, name) {
  await toolbar(page, 'btn-save');
  await library(page).getByLabel('Save name').fill(name);
  await library(page).getByRole('button', {name:'Create save'}).click();
  await expect(library(page)).toBeHidden();
}
test('two campaigns keep independent autosaves and named checkpoints', async ({page}, info) => {
  await page.setViewportSize({width:1440,height:900});
  await page.goto('/');
  await enterCampaign(page);
  await saveAs(page, 'Before the crossing');
  await page.locator('#btn-end-turn').click();
  await page.locator('#decision-end').click();
  await expect(page.locator('#hud-turn')).toHaveText('2');
  await expect(page.locator('#hud')).not.toHaveAttribute('aria-busy','true');
  await saveAs(page, 'After the crossing');
  await toolbar(page,'btn-save');
  await row(page,'Before the crossing').getByRole('button',{name:'Replace'}).click();
  await row(page,'Before the crossing').getByRole('button',{name:'Cancel'}).click();
  await expect(row(page,'Before the crossing')).toContainText('Turn 1');
  await row(page,'Before the crossing').getByRole('button',{name:'Replace'}).click();
  await row(page,'Before the crossing').getByRole('button',{name:'Confirm replace'}).click();
  await expect(library(page)).toBeHidden();
  await toolbar(page,'btn-main-menu');
  await page.locator('#start-new').click();
  await chooseCivilization(page,'Greece');
  await page.getByRole('button',{name:'Start campaign',exact:true}).click();
  await page.getByRole('button',{name:'Skip tutorial'}).click();
  await saveAs(page,'Greek expedition');
  await toolbar(page,'btn-load');
  const autos = library(page).locator('[data-kind=auto]');
  await expect(autos).toHaveCount(2);
  await expect(autos.filter({hasText:'Rome'})).toContainText('Turn 2');
  await expect(autos.filter({hasText:'Greece'})).toContainText('Turn 1');
  await expect(row(page,'Before the crossing')).toContainText('Turn 2');
  await expect(row(page,'After the crossing')).toContainText('Turn 2');
  await library(page).screenshot({path:info.outputPath('saved-games.png')});
  await row(page,'After the crossing').getByRole('button',{name:'Load',exact:true}).click();
  await expect(page.locator('#hud-turn')).toHaveText('2');
  await expect(page.locator('#hud-year')).toHaveText('3900 BCE');
  await page.reload();
  await expect(page.locator('#start-continue')).toContainText('Rome · Turn 2');
});

test('old unindexed saves remain playable and files round trip through the mobile library', async ({page},info) => {
  await page.setViewportSize({width:390,height:844});
  await page.goto('/');
  await page.evaluate(async () => {
    await (await import('/visual/scenes.js')).prepareScene('orders');
    const {loadGameState} = await import('/src/storage/saveStore.ts');
    const state = await loadGameState('autosave');
    const db = await new Promise(resolve => {
      const req=indexedDB.open('project-meridian-db'); req.onsuccess=()=>resolve(req.result);
    });
    await new Promise((resolve,reject)=>{
      const tx=db.transaction('saves','readwrite'), store=tx.objectStore('saves');
      store.delete('info/autosave');
      store.put(JSON.stringify({...state,eventHistory:[{turn:1,title:'Old chart',body:'Landfall.'}],tutorial:'map'}),'manual');
      tx.oncomplete=resolve; tx.onabort=reject;
    });
    db.close();
  });
  await page.reload();
  await expect(page.locator('#start-continue')).toContainText('Rome');
  await page.locator('#start-manual').click();
  const manual = row(page,'Manual save');
  const download = page.waitForEvent('download');
  await manual.getByRole('button',{name:'Export'}).click();
  const file=await download;
  const path=info.outputPath(file.suggestedFilename());
  await file.saveAs(path);
  await manual.getByRole('button',{name:'Delete'}).click();
  await manual.getByRole('button',{name:'Confirm delete'}).click();
  await expect(manual).toHaveCount(0);
  await page.locator('#save-file').setInputFiles({name:'bad.json',mimeType:'application/json',buffer:Buffer.from('{}')});
  await expect(library(page)).toContainText('Could not import');
  await expect(library(page).locator('[data-kind=auto]')).toHaveCount(1);
  await page.locator('#save-file').setInputFiles(path);
  await expect(library(page)).toContainText('Save imported');
  await expect(manual).toHaveCount(1);
  const state = await page.evaluate(async () => {
    const {listSaves,loadCampaign}=await import('/src/storage/saveStore.ts');
    const checkpoint=(await listSaves()).find(slot=>slot.id!==slot.campaignId);
    return loadCampaign(checkpoint.id);
  });
  expect(state.history[0].title).toBe('Old chart');
  expect(state.tutorial).toBe('map');
  await manual.getByRole('button',{name:'Load',exact:true}).click();
  await expect(page.locator('#hud-turn')).toBeVisible();
});
