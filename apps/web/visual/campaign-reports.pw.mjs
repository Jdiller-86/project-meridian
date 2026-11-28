import {test, expect} from '@playwright/test';

test('an older finished solo save reports its outcome after reconnecting and respects the sharing setting', async ({page}) => {
  test.skip(!process.env.REPORT_TEST_URL,'Requires a local hosted-mode preview (VITE_ROOM_TEST=1).');
  const url=process.env.REPORT_TEST_URL;
  const received=[];
  let available=false;
  await page.route('**/rooms/v1/campaign-report',async route=>{
    received.push(route.request().postDataJSON());
    if (!available) return route.fulfill({status:503,body:'unavailable'});
    await route.fulfill({status:200,contentType:'application/json',body:'{"accepted":true}'});
  });
  await page.goto(url);
  await page.evaluate(async()=>{
    await (await import('/visual/scenes.js')).prepareScene('victory');
    const {loadGameState,saveGameState}=await import('/src/storage/saveStore.ts');
    const state=await loadGameState('autosave');
    await saveGameState('autosave',state,[{turn:7,title:'Pottery discovered',body:'private chronicle text'}]);
  });
  await page.reload();
  await page.locator('#start-continue').click();
  await expect(page.locator('#endgame-title')).toContainText('Victory');
  await expect.poll(()=>received.length).toBe(1);
  const report=received[0];
  expect(report.outcome).toBe('economic');
  expect(report.winner).toBe(report.player);
  expect(report.discoveries).toEqual([{tech:'pottery',turn:7}]);
  expect(JSON.stringify(report)).not.toContain('private chronicle text');
  available=true;
  await page.reload();
  await expect.poll(()=>received.length).toBe(2);
  expect(received[1]).toEqual(report);
  await page.locator('#start-settings').click();
  await page.locator('#settings-reports').uncheck();
  await page.keyboard.press('Escape');
  await page.locator('#start-continue').click();
  await expect(page.locator('#endgame-title')).toContainText('Victory');
  expect(received).toHaveLength(2);
});
