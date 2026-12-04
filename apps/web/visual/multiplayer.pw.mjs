import { endTurn } from './enter-campaign.mjs';
import {test,expect} from '@playwright/test';

async function pass(page) {
  if (await page.locator('#turn-decisions').isVisible()) await page.getByRole('button',{name:'Back to map'}).click();
  await endTurn(page);
  await expect(page.locator('#shared-table')).toBeVisible({timeout:30000});
  await expect(page.locator('#hud')).toBeHidden();
}
test('hot seat covers each map, keeps orders on reload and fills unused seats with AI',async({page},info)=>{
  test.slow(); // Includes five private map loads and the intervening AI turn.
  await page.setViewportSize({width:390,height:844});
  await page.goto('/');
  await page.locator('#start-shared').click();
  await page.getByRole('button',{name:'Hot seat',exact:true}).click();
  for (let i=2;i<6;i++) await page.getByRole('button',{name:'Add player'}).click();
  await expect(page.getByRole('combobox',{name:'Player 6'})).toBeVisible();
  for (let i=6;i>2;i--) await page.getByRole('button',{name:'Remove last player'}).click();
  await page.screenshot({path:info.outputPath('hot-seat.png')});
  await page.getByRole('button',{name:'Start hot seat'}).click();
  await expect(page.locator('#table-title')).toHaveText('Pass to Rome');
  await page.getByRole('button',{name:'Open my map'}).click();
  const next = page.locator('#btn-end-turn');
  await expect(next).toHaveAccessibleName('Settle capital, Settler, 2 actions remaining');
  await next.click();
  await page.locator('#btn-found-city').click();
  await page.locator('[data-map-order=catalogue]').click();
  await page.locator('#city-build-list [data-city-action^=add-]').first().click();
  await expect(page.locator('#city-active-prod')).toContainText('Producing');
  await page.reload();
  await page.locator('#start-shared').click();
  await page.getByRole('button',{name:'Rome & Egypt'}).click();
  await page.getByRole('button',{name:'Open my map'}).click();
  await expect(page.locator('#decision-list')).not.toContainText('Choose production');
  await pass(page);
  await expect(page.locator('#table-title')).toHaveText('Pass to Egypt');
  await page.getByRole('button',{name:'Open my map'}).click();
  await expect(page.locator('.shared-seat')).toContainText('Egypt');
  await pass(page);
  await expect(page.locator('#table-kicker')).toContainText('Turn 2');
  await expect(page.locator('#table-title')).toHaveText('Pass to Rome');
  await expect(page.getByRole('heading',{name:'Since your last turn'})).toHaveCount(0);
  await page.getByRole('button',{name:'Open my map'}).click();
  const recap = page.locator('#decision-recap');
  await expect(recap).toContainText('Victory path goals reached',{timeout:30000});
  await recap.getByText('Victory path goals reached',{exact:true}).first().click();
  await expect(recap).toContainText('Establish a city');
  await page.reload();
  await page.locator('#start-shared').click();
  await page.getByRole('button',{name:'Rome & Egypt'}).click();
  await page.getByRole('button',{name:'Open my map'}).click();
  await expect(page.locator('#btn-review-orders')).toBeVisible({timeout:30000});
  await expect(recap).toHaveCount(0);
});

test('hot-seat victory pins stay with the player who chose them', async ({page}) => {
  await page.setViewportSize({width:1440,height:900});
  await page.goto('/');
  await page.locator('#start-shared').click();
  await page.getByRole('button',{name:'Hot seat',exact:true}).click();
  await page.getByRole('button',{name:'Start hot seat'}).click();
  const open = page.getByRole('button',{name:'Open my map'});
  await open.click();
  if (await page.locator('#turn-decisions').isVisible()) await page.getByRole('button',{name:'Back to map'}).click();
  await page.locator('#btn-victory').click();
  await page.locator('#victory-paths [data-path=economic]').click();
  await page.locator('#victory-pin').click();
  await page.locator('#victory-close').click();
  await endTurn(page);
  await expect(page.locator('#table-title')).toHaveText('Pass to Egypt');
  await open.click();
  await expect(page.locator('.shared-seat')).toContainText('Egypt');
  await expect(page.locator('#pinned-victories')).toBeHidden();
  await pass(page);
  await expect(page.locator('#table-title')).toHaveText('Pass to Rome');
  await open.click();
  if (await page.locator('#turn-decisions').isVisible()) await page.getByRole('button',{name:'Back to map'}).click();
  await expect(page.locator('#pinned-victories [data-tracked-path=economic]')).toBeVisible();
});

test('two browsers join by code and pass a turn through the hosted service',async({browser},info)=>{
  test.skip(!process.env.ROOM_TEST_URL,'Run against the hosted game or the local room preview.');
  const host=await browser.newContext(),guest=await browser.newContext({viewport:{width:390,height:844}});
  try {
    const a=await host.newPage(),b=await guest.newPage();
    for (const p of [a,b]) {await p.goto(process.env.ROOM_TEST_URL);await p.locator('#start-shared').click();}
    await a.getByRole('button',{name:'Create a room'}).click();
    await a.getByRole('button',{name:'Create private room'}).click();
    await expect(a.locator('#table-title')).toHaveText(/^Room [A-Z2-9]{6}$/);
    const code=(await a.locator('#table-title').textContent()).slice(5);
    await b.getByRole('button',{name:'Join a room'}).click();
    await b.getByRole('textbox',{name:'Room code'}).fill(code);
    await b.getByRole('button',{name:'Find room'}).click();
    await b.getByRole('combobox',{name:'Your civilization'}).click();
    await b.getByRole('option',{name:'Greece'}).click();
    await b.getByRole('button',{name:'Claim my seat'}).click();
    const start=a.getByRole('button',{name:'Start campaign · 4 AI'});
    await expect(start).toBeVisible({timeout:15000});
    await a.screenshot({path:info.outputPath('private-room.png')});
    await start.click();
    await a.getByRole('button',{name:'Open my map'}).click();
    await expect(a.locator('#unit-name')).toHaveText('Settler');
    await a.locator('#btn-found-city').click();
    await expect(a.locator('#map-orders-title')).toHaveText('Rome orders');
    await pass(a);
    await a.reload();
    await a.locator('#start-shared').click();
    await a.getByRole('button',{name:'Room '+code,exact:true}).click();
    await expect(a.locator('#table-body')).toContainText('Greece is taking turn 1');
    await expect(a.locator('#hud')).toBeHidden();
    await b.getByRole('button',{name:'Open my map'}).click({timeout:20000});
    await expect(b.locator('.shared-seat')).toContainText('Greece');
    await expect(b.locator('#unit-name')).toHaveText('Settler');
    await pass(b);
    await expect(a.getByRole('button',{name:'Open my map'})).toBeVisible({timeout:15000});
    await a.getByRole('button',{name:'Open my map'}).click();
    await expect(a.locator('#hud-turn')).toHaveText('2');
  } finally {await host.close();await guest.close();}
});

test('all six private browser seats take a turn in roster order',async({browser})=>{
  test.skip(!process.env.ROOM_TEST_URL,'Requires a room service.');
  test.setTimeout(120000);
  const nations=['Rome','Egypt','Greece','Mongolia','England','America'];
  const contexts=[],pages=[];
  try {
    let code;
    for (const [i,nation] of nations.entries()) {
      const context=await browser.newContext();contexts.push(context);
      const page=await context.newPage();pages.push(page);
      await page.goto(process.env.ROOM_TEST_URL);
      await page.locator('#start-shared').click();
      if (i===0) {
        await page.getByRole('button',{name:'Create a room'}).click();
        await page.getByRole('button',{name:'Create private room'}).click();
        await expect(page.locator('#table-title')).toHaveText(/^Room [A-Z2-9]{6}$/);
        code=(await page.locator('#table-title').textContent()).slice(5);
      } else {
        await page.getByRole('button',{name:'Join a room'}).click();
        await page.getByRole('textbox',{name:'Room code'}).fill(code);
        await page.getByRole('button',{name:'Find room'}).click();
        await page.getByRole('combobox',{name:'Your civilization'}).click();
        await page.getByRole('option',{name:nation,exact:true}).click();
        await page.getByRole('button',{name:'Claim my seat'}).click();
        await expect(page.locator('.table-roster')).toContainText(nation);
      }
    }
    const host=pages[0];
    await host.getByRole('button',{name:'Start campaign · 0 AI'}).click({timeout:35000});
    for (const [i,page] of pages.entries()) {
      if (i>0) {
        await page.reload();await page.locator('#start-shared').click();
        await page.getByRole('button',{name:'Room '+code,exact:true}).click();
      }
      await page.getByRole('button',{name:'Open my map'}).click();
      await expect(page.locator('.shared-seat')).toContainText(nations[i]);
      await expect(page.locator('#hud-turn')).toHaveText('1');
      await pass(page);
    }
    await expect(host.getByRole('button',{name:'Open my map'})).toBeVisible({timeout:35000});
    await expect(host.locator('#table-body')).toContainText('turn 2');
  } finally {await Promise.all(contexts.map(c=>c.close()));}
});
