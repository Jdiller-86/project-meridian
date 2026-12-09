import { expect, test } from '@playwright/test';
import { endTurn, enterCampaign } from './enter-campaign.mjs';

async function resume(page, conquestOnly = false) {
  const dispatch = page.locator('#event-notice[open]');
  await page.addLocatorHandler(dispatch, async () => {
    while (await dispatch.isVisible()) await page.keyboard.press('Escape');
  });
  await page.goto('/');
  await page.evaluate(async conquestOnly => {
    await (await import('/visual/scenes.js')).prepareScene('foreign-standards');
    const { loadGameState, saveGameState } = await import('/src/storage/saveStore.ts');
    const state = await loadGameState('autosave');
    const player = state.civs.find(c => c.isHuman);
    player.unlockedTechs.push('rocketry', 'space_flight', 'economics');
    player.spaceshipModules = ['fuel','propulsion','habitat','life_support'];
    player.gold = 15000;
    player.culturalMilestones = 16;
    if (conquestOnly) state.conquestOnly = true;
    await saveGameState('autosave', state);
  }, conquestOnly);
  await page.reload();
  await enterCampaign(page);
  await page.locator('#btn-victory').click();
}

test('victory requirements and launch respond to the campaign state', async ({ page }) => {
  await page.setViewportSize({width:1440, height:900});
  await resume(page);
  const screen = page.getByRole('dialog', {name:'Victory', exact:true});
  await expect(screen).toBeVisible();
  const size = await screen.boundingBox();
  expect([size.width, size.height]).toEqual([1440,900]);
  await expect(screen.locator('#victory-paths button > span')).toHaveText([
    /Control all but 2 of the original capitals/, /4-module ship.*8-turn flight/, /15,000 gold.*World Bank in your capital/, /16 milestones.*United Nations/,
  ]);
  await expect(screen.locator('#victory-path-name')).toHaveText('Spaceflight');
  await expect(screen.locator('#launch-ship')).toBeVisible();
  await screen.locator('[data-path=economic]').click();
  await expect(screen.locator('#victory-requirements li')).toHaveText([/15,000 gold/, /World Bank.*Unbuilt/]);
  await expect(screen.locator('#victory-next')).toContainText('Queue the World Bank');
  await screen.locator('[data-path=cultural]').click();
  await expect(screen.locator('#victory-requirements li')).toHaveText([/16 \/ 16 milestones/, /Wonder Quarter/, /Festival of Arts/, /Temple/, /Broadcast Tower/, /United Nations.*Not held/]);
  await expect(screen.locator('#victory-next')).toContainText('United Nations');
  await screen.locator('[data-path=domination]').click();
  await expect(screen.locator('#victory-standings li')).toHaveCount(3);
  await screen.locator('[data-path=tech]').click();
  await screen.locator('#launch-ship').click();
  await expect(screen.locator('#launch-ship')).toBeHidden();
  await expect(screen.locator('#victory-requirements')).toContainText('Arrival on turn 9');
});

test('continued conquest has one path and a fixed close control on a small screen', async ({ page }) => {
  await page.setViewportSize({width:1440,height:900});
  await resume(page, true);
  await page.setViewportSize({width:320,height:480});
  const screen = page.locator('#victory-screen');
  await expect(screen.locator('#victory-paths button:visible')).toHaveCount(1);
  await expect(screen.locator('#victory-path-name')).toHaveText('Domination');
  for (const selector of ['#victory-objective', '#victory-goal', '[data-path=domination] > span']) {
    await expect(screen.locator(selector)).toContainText('every city, including ordinary towns');
  }
  await expect(screen.locator('#victory-rule')).toContainText('founding settler');
  const scroll = screen.locator('.victory-scroll');
  expect(await scroll.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await scroll.evaluate(el => { el.scrollTop = el.scrollHeight; });
  await expect(screen.locator('#victory-standings li').last()).toBeInViewport();
  await expect(screen.locator('#victory-close')).toBeInViewport();
  await screen.locator('#victory-close').click();
  await expect(screen).toBeHidden();
});

test('two pinned paths follow the campaign through reload, turn end and removal', async ({page}) => {
  await page.setViewportSize({width:1440,height:900});
  await page.goto('/');
  await enterCampaign(page);
  await page.locator('#btn-victory').click();
  const screen = page.locator('#victory-screen'), tracker = page.locator('#pinned-victories');
  await screen.locator('[data-path=economic]').click();
  await expect(screen.locator('#victory-goal')).toContainText('Save 100 gold');
  await screen.locator('#victory-stages summary').click();
  await expect(screen.locator('#victory-stages li')).toHaveCount(4);
  await screen.getByRole('button',{name:'Pin Economic to map'}).click();
  await screen.locator('[data-path=cultural]').click();
  await screen.getByRole('button',{name:'Pin Cultural to map'}).click();
  await page.keyboard.press('Escape');
  await expect(tracker.locator('button:visible')).toHaveCount(2);
  await page.reload();
  await enterCampaign(page);
  const economic = tracker.locator('[data-tracked-path=economic]');
  await expect(economic).toContainText('25 / 100');
  await endTurn(page);
  const orders = page.locator('#turn-decisions[open]');
  await expect(economic).not.toContainText('25 / 100');
  // The new turn's order sheet covers the map; return to it before using the tracker.
  await expect(page.locator('#btn-end-turn')).toBeEnabled({ timeout: 60000 });
  if (await orders.isVisible()) await page.locator('#decision-map').click();
  await page.setViewportSize({width:390,height:844});
  await economic.click();
  await expect(screen.locator('#victory-path-name')).toHaveText('Economic');
  await expect(screen.locator('#victory-pin')).toHaveAttribute('aria-pressed','true');
  await screen.getByRole('button',{name:'Unpin Economic from map'}).click();
  await screen.locator('#victory-close').click();
  await expect(tracker.locator('button:visible')).toHaveCount(1);
  await expect(tracker.locator('button:visible')).toContainText('Cultural');
});

test('rival deadlines survive resume and locate only the charted capital on the phone map', async ({page}, info) => {
  await page.setViewportSize({width:390, height:844});
  await page.goto('/');
  const target = await page.evaluate(async () => {
    await (await import('/visual/scenes.js')).prepareScene('plain');
    const {loadGameState, saveGameState} = await import('/src/storage/saveStore.ts');
    const state = await loadGameState('autosave');
    const [human, builder, launcher] = state.civs;
    const bank = Object.values(state.cities).find(c => c.ownerCivId === builder.id);
    state.turn = 99;
    state.diplomacy = {[[human.id, builder.id].sort().join('/')]:{met:true, status:'peace', contested:0, deals:[]}};
    human.visibleBitset.fill(0);
    human.exploredBitset.fill(0);
    const index = bank.pos.y * state.map.width + bank.pos.x;
    human.exploredBitset[index >>> 5] |= 1 << (index % 32);
    bank.seenBy = [human.id, builder.id];
    builder.economicStanding = 3400;
    builder.victoryStages = ['first_route', 'standing_quarter'];
    launcher.victoryStages = ['letters', 'scholars', 'rockets'];
    builder.unlockedTechs.push('economics');
    bank.wonders = [...(bank.wonders ?? []), 'world_bank'];
    state.diplomacy[[human.id, builder.id].sort().join('/')].branches = {
      [builder.id]: { status: 'opening', readyTurn: 100 },
    };
    launcher.arrivalTurn = 103;
    await saveGameState('autosave', state);
    return {name:bank.name, pos:bank.pos};
  });
  await page.reload();
  await page.locator('#start-continue').waitFor();
  await enterCampaign(page);
  await page.getByRole('button', {name:'Turn report', exact:true}).click();
  const report = page.getByRole('tabpanel', {name:'Turn report'});
  await expect(report.getByRole('heading', {name:'Coming up at current output'})).toBeVisible();
  await expect(report).toContainText('Research · Pottery');
  await expect(report).toContainText('Rome · Warrior');
  await page.getByRole('button', {name:'Close event history'}).click();
  const ship = page.getByRole('button', {name:'A distant civilization · Ship arrives on turn 103'});
  await ship.click();
  const screen = page.locator('#victory-screen'), races = screen.locator('#rival-races');
  await expect(screen.locator('#victory-path-name')).toHaveText('Spaceflight');
  await expect(races.getByRole('heading')).toBeFocused();
  const distant = races.getByRole('listitem').filter({hasText:'Ship arrives'});
  await expect(distant).toContainText('original capital');
  await expect(distant.getByRole('button')).toHaveCount(0);
  await expect(races.getByRole('button', {name:'Locate ' + target.name})).toBeVisible();
  expect(await screen.locator('.victory-scroll').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({path:info.outputPath('rival-deadlines-phone.png')});
  await screen.getByRole('button', {name:'Close victory', exact:false}).click();
  await expect(ship).toBeFocused();
  await page.getByRole('button', {name:/World Bank due on turn 100/}).click();
  await expect(screen.locator('#victory-path-name')).toHaveText('Economic');
  // The race names the met builder; the unmet launcher's lead on spaceflight stays hidden.
  await expect(screen.locator('#victory-race')).toHaveText(/^Leading rival: .+ · 2 of 4 stages, (ahead of|level with|behind) you\.$/);
  await screen.locator('[data-path=tech]').click();
  await expect(screen.locator('#victory-race')).toHaveText('No rival you have met has recorded a stage on this path yet.');
  await screen.locator('[data-path=economic]').click();
  await races.getByRole('button', {name:'Locate ' + target.name}).click();
  await expect(screen).toBeHidden();
  const map = page.locator('#app canvas');
  await expect(map).toBeFocused();
  const box = await map.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.locator('#hud-coord')).toHaveText('(' + target.pos.x + ', ' + target.pos.y + ')');
});
