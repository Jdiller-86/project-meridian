import { expect, test } from '@playwright/test';
import { endTurn, chooseCivilization, openSetupOptions } from './enter-campaign.mjs';

for (const width of [390, 1280]) {
  test('players choose a civilization and inspect research advice at ' + width, async ({ page },info) => {
    await page.setViewportSize({width, height: 844});
    await page.goto('/');
    await page.locator('#start-new').click();
    const start = page.getByRole('button', {name: 'Start campaign', exact: true});
    await expect(start).toBeDisabled();
    await chooseCivilization(page, 'Greece');
    await openSetupOptions(page);
    await expect(page.getByRole('combobox', {name: 'Starting forces'})).toHaveText('Settler and warrior');
    await page.getByRole('combobox', {name: 'World type'}).click();
    await page.getByRole('option', {name: 'Archipelago'}).click();
    await page.getByRole('combobox', {name: 'Difficulty'}).click();
    await page.getByRole('option', {name: 'Deity'}).click();
    await expect(page.locator('#difficulty-help')).toContainText('+60% city production, science and gold');
    // New campaigns include the guided tutorial by default; this one plays without it.
    const tutorial = page.getByRole('checkbox',{name:'Include guided tutorial'});
    await expect(tutorial).toBeChecked();
    await tutorial.uncheck();
    await start.click();
    await page.locator('#hud:not([inert])').waitFor();
    await expect(page.locator('#guide-invitation')).toBeHidden();
    await expect(page.locator('#unit-field-note')).toContainText('Found City');
    await expect(page.locator('#unit-name')).toHaveText('Settler');
    await page.screenshot({path:info.outputPath('opening-orders.png')});
    await expect(page.locator('#turn-decisions')).toBeHidden();
    const next = page.locator('#btn-end-turn');
    await expect(next).toHaveAccessibleName('Settle capital, Settler, 2 actions remaining');
    await next.click();
    await expect(page.locator('#btn-found-city')).toBeFocused();
    await page.locator('#btn-found-city').click();
    await expect(page.locator('#map-orders-title')).toContainText('Athens');
    await page.locator('#btn-review-orders').click();
    const orders = page.locator('#turn-decisions');
    await expect(orders).toContainText('Athens');
    await orders.getByRole('button', {name: 'Back to map'}).click();
    await expect(next).toHaveAccessibleName('Choose research, 3 actions remaining');
    await next.click();
    const side = page.locator('#map-orders');
    await expect(side.getByRole('heading', {name:'Research',exact:true})).toBeVisible();
    await expect(page.locator('#tech-modal')).toBeHidden();
    await page.screenshot({path:info.outputPath('research-panel.png')});
    await side.getByRole('button', {name:'View full tech tree'}).click();
    const pottery = page.locator('[data-tech="pottery"]');
    const views = page.locator('#tech-modal .era-nav');
    const lockedDiscovery = page.locator('[data-tech="monarchy"]');
    await expect(lockedDiscovery).toBeVisible();
    const medieval = views.getByRole('button', {name:/Medieval/});
    await medieval.focus();
    await page.keyboard.press('Enter');
    await expect(lockedDiscovery).toBeVisible();
    await expect(medieval).toHaveAttribute('aria-pressed', 'true');
    await views.getByRole('button', {name:/Available/}).click();
    await expect(lockedDiscovery).toBeHidden();
    expect(await page.locator('.tree-scroll').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await expect(page.locator('.tech-purpose')).toHaveCount(37);
    expect(await page.locator('.tech-card').evaluateAll(cards =>
      cards.filter(c => c.scrollHeight > c.clientHeight + 1).map(c => c.dataset.tech))).toEqual([]);
    const badge = pottery.getByRole('button', {name: /recommended by Science/});
    await badge.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#research-advice')).toContainText('Attitude advisor');
    await expect(page.locator('#research-advice')).toContainText('granary');
    const adviceLink = page.locator('#research-advice').getByRole('link', {name: 'granary', exact: true});
    await adviceLink.click();
    await expect(page.locator('#codex-modal article h3')).toHaveText('Granary');
    await page.keyboard.press('Escape');
    await expect(adviceLink).toBeFocused();
    await expect(page.locator('[data-tech="celestial_navigation"] .tech-status')).toHaveText('Locked · Requires Writing');
    await expect(page.locator('[data-tech="celestial_navigation"] .tech-choice')).toHaveCount(0);
    await expect(page.locator('[data-tech="monarchy"] .tech-status')).toHaveText('Locked · Requires Construction and University');
    await expect(page.locator('[data-tech="alphabet"]')).toHaveClass(/researched/);
    await expect(page.locator('.tech-card.researched .research-seals, .tech-card.locked .research-seals')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.locator('#tech-modal')).toBeVisible();
    const details = pottery.getByRole('link', {name: 'Pottery View details', exact: true});
    const research = pottery.getByRole('button', {name: 'Start research: Pottery', exact: true});
    await expect(research).toHaveText('Research');
    await expect(research).toHaveAccessibleDescription(/Grow a small town faster.*science · About \d+ turns?/);
    await details.click();
    await expect(page.locator('#codex-modal article h3')).toHaveText('Pottery');
    await page.keyboard.press('Escape');
    await expect(pottery).toHaveClass(/available/);
    await expect(details).toBeFocused();
    const cost = pottery.locator('.tech-cost');
    const box = await cost.boundingBox();
    for (const fraction of [.25, .5, .75]) {
      const x = box.x + box.width * fraction, y = box.y + box.height / 2;
      await page.mouse.move(x, y, {steps: 4});
      expect(await cost.evaluate((el, [x, y]) => document.elementFromPoint(x, y) === el, [x, y])).toBe(true);
      await expect(page.locator('#map-tooltip')).toBeHidden();
    }
    await cost.click();
    await expect(pottery).toHaveClass(/available/);
    await research.hover();
    await expect(page.locator('#map-tooltip')).toBeHidden();
    await research.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#btn-tech')).toContainText('Pottery');
    await page.locator('#btn-review-orders').click();
    await expect(orders).not.toContainText('Choose research');
    await expect(orders).toContainText('Choose production');
    await expect(orders).toContainText('1 unit awaits orders');
    await expect(page.locator('#hud-turn')).toHaveText('1');
    await orders.getByRole('button', {name: 'Back to map'}).click();
    await expect(next).toHaveAccessibleName('Choose production, Athens, 2 actions remaining');
    await next.click();
    await page.locator('[data-map-order=catalogue]').click();
    const scout = page.getByRole('button', {name: 'Queue Scout', exact: true});
    await expect(scout).toHaveAccessibleDescription(/Find city sites.*12 production · About \d+ turns? to finish/);
    await expect(page.locator('#production-cost-scout')).toBeVisible();
  });
}

for (const width of [390, 1280]) {
  test('compact advisor picks match the full views and issue their orders at ' + width, async ({page}) => {
    await page.setViewportSize({width, height: 844});
    await page.goto('/');
    await page.evaluate(async () => {
      await (await import('/visual/scenes.js')).prepareScene('council');
      const {loadGameState, saveGameState} = await import('/src/storage/saveStore.ts');
      const state = await loadGameState('autosave');
      state.cities.city_rome_1.productionQueue = [];
      await saveGameState('autosave', state);
    });
    await page.reload();
    await page.locator('#start-continue').click();
    const side = page.locator('#map-orders');
    await page.locator('#btn-end-turn').click();
    for (const [fullView, advice, confirmation] of [
      ['View full tech tree', '#research-advice', 'Started researching '],
      ['Full production catalogue', '#production-advice', 'Started '],
    ]) {
      const recommendations = await side.locator('.research-seals').evaluateAll(seals => seals.map(s => s.getAttribute('aria-label')).sort());
      const row = side.locator('.map-order-row').first();
      const pick = row.locator('.map-order-choice');
      const name = await pick.locator('strong').innerText();
      const seal = row.locator('.research-seals');
      const recommendation = await seal.getAttribute('aria-label');
      await expect(seal).toContainText('Recommended');
      await seal.click();
      const compactAdvice = page.locator('#map-order-advice');
      await expect(compactAdvice).toBeVisible();
      const reasons = await compactAdvice.locator('dl').innerText();
      expect(reasons).toContain('advisor');
      await page.keyboard.press('Escape');
      await expect(compactAdvice).toBeHidden();
      await expect(side).toBeVisible();
      await side.getByRole('button', {name:fullView}).click();
      const full = page.locator('dialog[open]');
      expect(await full.locator('.research-seals').evaluateAll(seals => seals.map(s => s.getAttribute('aria-label')).sort())).toEqual(recommendations);
      await full.getByRole('button', {name:recommendation, exact:true}).click();
      await expect(page.locator(advice + ' dl')).toHaveText(reasons, {useInnerText:true});
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      await pick.click();
      await expect(side.getByRole('status')).toContainText(confirmation + name);
      if (advice === '#research-advice') {
        await expect(page.locator('#map-orders-title')).toHaveText('Rome orders');
        await expect(page.locator('#map-orders-title')).toBeFocused();
      }
    }
  });
}

test("Rome's starting Writing leaves ocean research locked until Alphabet", async ({page}, info) => {
  await page.goto('/');
  await page.evaluate(async () => (await import('/visual/scenes.js')).prepareScene('discovery'));
  await page.reload();
  await page.locator('#start-continue').click();
  await page.locator('#btn-tech').click();
  await page.getByRole('button', {name:'View full tech tree'}).click();
  const card = page.locator('[data-tech="celestial_navigation"]');
  await expect(card.locator('.tech-status')).toHaveText('Locked · Requires Alphabet');
  await expect(card.locator('.tech-choice')).toHaveCount(0);
  await card.screenshot({path:info.outputPath('rome-ocean-research.png')});
  await page.locator('[data-tech="alphabet"] .tech-choice').click();
  await expect(page.locator('#btn-tech')).toContainText('Alphabet');
});

test('a resumed Ancient empire can research Navigation after Mathematics and Celestial Navigation', async ({page}) => {
  await page.goto('/');
  await page.evaluate(async () => {
    await (await import('/visual/scenes.js')).prepareScene('discovery');
    const { loadGameState, saveGameState } = await import('/src/storage/saveStore.ts');
    const state = await loadGameState('autosave');
    state.civs[0].unlockedTechs = ['alphabet', 'writing', 'celestial_navigation', 'masonry', 'mathematics'];
    await saveGameState('autosave', state);
  });
  await page.reload();
  await page.locator('#start-continue').click();
  await page.locator('#btn-tech').click();
  await page.getByRole('button', {name:'View full tech tree'}).click();
  await page.locator('[data-tech="celestial_navigation"]').getByRole('link',{name:'Deep ocean travel',exact:true}).click();
  await expect(page.locator('#codex-modal article')).toContainText('load them before sailing');
  await page.keyboard.press('Escape');
  const navigation = page.locator('[data-tech="navigation"]');
  await expect(navigation.locator('.tech-cost')).toContainText('100 science');
  await navigation.locator('.tech-face').click();
  const article = page.locator('#codex-modal article');
  await expect(article).toContainText('Build faster Caravels');
  await expect(article.getByRole('link', { name: 'Mathematics', exact:true })).toBeVisible();
  await page.keyboard.press('Escape');
  await navigation.locator('.tech-choice').click();
  await expect(page.locator('#btn-tech')).toContainText('Navigation');
});

test.describe('touch research controls', () => {
  test.use({hasTouch: true, viewport: {width: 390, height: 844}});
  test('reading a discovery preserves the current project until Switch research is tapped', async ({page}) => {
    await page.goto('/');
    await page.evaluate(async () => (await import('/visual/scenes.js')).prepareScene('discovery'));
    await page.reload();
    await page.locator('#start-continue').tap();
    const current = page.locator('#btn-tech');
    await current.tap();
    await expect(page.getByRole('progressbar', {name:'Pottery research progress'})).toBeVisible();
    await page.getByRole('button', {name:'View full tech tree'}).tap();
    const card = page.locator('[data-tech="bronze_working"]');
    await card.getByRole('link', {name: 'Bronze Working View details'}).tap();
    await expect(page.locator('#codex-modal article h3')).toHaveText('Bronze Working');
    await page.keyboard.press('Escape');
    await expect(current).toContainText('Pottery');
    await card.getByRole('button', {name: 'Switch research: Bronze Working'}).tap();
    await expect(card.locator('.tech-status')).toHaveText('Researching');
    await expect(current).toContainText('Bronze Working');
    await expect(card.locator('.tech-choice')).toHaveCount(0);
  });
});

test('completed research and the last build prompt again on return from AI turns', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => (await import('/visual/scenes.js')).prepareScene('discovery'));
  await page.reload();
  await page.locator('#start-continue').click();
  const orders = page.locator('#turn-decisions');
  await endTurn(page);
  await expect(orders).not.toContainText('Choose research');
  await expect(orders).not.toContainText('Choose production');
  const report = page.getByRole('alertdialog');
  await expect(report.getByRole('heading')).toHaveText('Pottery discovered');
  await expect(report).toContainText('Technology completed');
  await expect(report.getByRole('listitem')).toHaveText('Granary');
  await report.getByRole('listitem').locator('img').evaluate(img => img.decode());
  await expect(report.locator('small')).toBeHidden();
  await page.keyboard.press('F1');
  await expect(page.locator('#codex-modal')).toBeHidden();
  const reward = report.getByRole('list').getByRole('link', { name: 'Granary', exact: true });
  await reward.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#codex-modal article h3')).toHaveText('Granary');
  await page.keyboard.press('Escape');
  await expect(reward).toBeFocused();
  await report.getByRole('heading').getByRole('link', { name: 'Pottery' }).click();
  await expect(page.locator('#codex-modal article h3')).toHaveText('Pottery');
  await page.getByRole('button', {name: 'Close Codex'}).click();
  await expect(report.getByRole('heading')).toHaveText('Pottery discovered');
  await expect(orders).toBeHidden();
  await report.getByRole('button', { name: 'Acknowledge' }).click();
  await page.locator('#btn-review-orders').click();
  await expect(orders).toBeVisible();
  await expect(report).toBeHidden();
  await expect(orders).toContainText('Turn 2');
  await expect(orders).toContainText('Choose research');
  await expect(orders).toContainText('Choose production');
  await orders.getByRole('button', {name: /Choose production/}).click();
  await page.locator('[data-map-order=catalogue]').click();
  const completed = page.locator('#city-active-prod .city-entry');
  await expect(completed.locator('strong')).toHaveText('Warrior');
  await expect(completed).toContainText('Last completed · Turn 1');
  await expect(completed).toBeInViewport();
  await page.getByRole('button', {name:'Queue Scout', exact:true}).click();
  await expect(page.locator('#city-active-prod h4')).toHaveText('Scout');
  await expect(completed.locator('strong')).toHaveText('Warrior');
  await page.keyboard.press('Escape');
  await page.locator('#btn-review-orders').click();
  await orders.getByRole('button', {name: /Choose research/}).click();
  await page.locator('[data-map-order=tree]').click();
  await expect(page.locator('[data-tech="pottery"]')).toHaveClass(/researched/);
});

test('a civic completion offers four governments, one per victory path, before research orders', async ({ page }, info) => {
  await page.setViewportSize({width: 390, height: 844});
  await page.goto('/');
  await page.evaluate(async () => {
    await (await import('/visual/scenes.js')).prepareScene('civic-discovery');
    const {loadGameState,saveGameState} = await import('/src/storage/saveStore.ts');
    await saveGameState('autosave',await loadGameState('autosave'),[],'field:');
  });
  await page.reload();
  await page.locator('#start-continue').click();
  await endTurn(page);
  const report = page.getByRole('alertdialog');
  await expect(report).toHaveAccessibleName('Civic completed Monarchy researched');
  await expect(report).not.toContainText('enters the Medieval Era');
  await expect(report.getByRole('list')).toContainText('Monarchy');
  await expect(report.getByRole('heading')).toBeFocused();
  await expect(page.locator('#turn-decisions')).toBeHidden();
  await report.getByRole('list').getByRole('link', {name: 'Monarchy', exact: true}).click();
  await expect(page.locator('#codex-modal article')).toContainText('3 extra production');
  await page.keyboard.press('Escape');
  await report.getByRole('button', {name: 'Acknowledge'}).click();
  await expect(page.getByRole('dialog',{name:'The Medieval Era'})).toBeHidden();
  const council = page.getByRole('dialog', {name:'Choose a government'});
  await expect(council).toBeVisible();
  await expect(council.locator('#government-title')).toBeFocused();
  await expect(council.locator('#campaign-guide[data-lesson=government]')).toBeVisible();
  await expect(council.locator('#guide-locate')).toHaveCount(0);
  await expect(council.getByRole('button', {name:/^Adopt /})).toHaveCount(4);
  await expect(council).toContainText('+3 gold, −1 science');
  await expect(council.locator('.government-perk')).toHaveText([/^Suits a Domination victory/, /^Suits an Economic victory/, /^Suits a Spaceflight victory/, /^Suits a Cultural victory/]);
  await expect(page.locator('#turn-decisions')).toBeHidden();
  await page.screenshot({path:info.outputPath('medieval-government.png')});
  await council.getByRole('button',{name:'Adopt Merchant League'}).click();
  await page.locator('#btn-review-orders').click();
  await expect(page.locator('#turn-decisions')).toContainText('Choose research');
  await page.locator('#turn-decisions').getByRole('button', {name: /Choose research/}).click();
  await page.locator('[data-map-order=tree]').click();
  const government = page.locator('#tree-government');
  await government.locator('summary').click();
  await expect(government.locator('summary')).toContainText('Merchant League');
  await expect(government.getByRole('button', {name:/^Adopt /})).toHaveCount(6);
  await expect(government.getByRole('button', {name:'Adopt Democracy'})).toHaveCount(0);
  await government.getByRole('link', {name:'Republic', exact:true}).click();
  await expect(page.locator('#codex-modal article')).toContainText('2 extra gold');
  await page.keyboard.press('Escape');
  // A fresh government needs time to settle: older and same-era governments wait out the reform period.
  await expect(government.locator('summary')).toContainText('Tradition in 20 turns · reforms settle in 10 turns');
  await expect(government.getByRole('button', {name:'Adopt Republic'})).toBeDisabled();
  await expect(government.getByRole('button', {name:'Adopt Monarchy'})).toBeDisabled();
  await expect(government.locator('.government-block').first()).toContainText('Reforms are under way: change government again in 10 turns');
});

test('Rome earns its first government through research and can defer the choice across reload', async ({page}) => {
  await page.goto('/');
  await page.evaluate(async () => {
    await (await import('/visual/scenes.js')).prepareScene('orders');
    const {loadGameState, saveGameState} = await import('/src/storage/saveStore.ts');
    const state = await loadGameState('autosave');
    const human = state.civs.find(c => c.isHuman);
    human.activeTechId = 'code_of_laws';
    human.techProgress = (await import('/visual/scenes.js')).TECHS_BY_ID.code_of_laws.cost - 1;
    await saveGameState('autosave', state);
  });
  await page.reload();
  await page.locator('#start-continue').click();
  const orders = page.locator('#turn-decisions');
  if (await orders.isVisible()) await orders.getByRole('button',{name:'Back to map'}).click();
  await page.locator('#btn-tech').click();
  await page.getByRole('button', {name:'View full tech tree'}).click();
  const governments = page.locator('#tree-government');
  await governments.locator('summary').click();
  await expect(governments.locator('summary')).toContainText('Local rule');
  await expect(governments.getByRole('button',{name:/^Adopt /})).toHaveCount(0);
  await page.keyboard.press('Escape');
  await endTurn(page);
  await page.getByRole('button',{name:'Acknowledge'}).click();
  const picker = page.getByRole('dialog',{name:'Choose a government'});
  await expect(picker).toContainText('Code of Laws');
  await expect(picker.getByRole('button',{name:/^Adopt /})).toHaveCount(3);
  await picker.getByRole('button',{name:'Decide later'}).click();
  await page.locator('#btn-review-orders').click();
  await expect(orders).toBeVisible();
  await page.reload();
  await page.locator('#start-continue').click();
  await page.locator('#hud:not([inert])').waitFor();
  await page.locator('#btn-review-orders').click();
  await expect(orders).toBeVisible();
  await expect(picker).toBeHidden();
  await orders.getByRole('button',{name:/Choose research/}).click();
  await page.locator('[data-map-order=tree]').click();
  await governments.locator('summary').click();
  await expect(governments.getByRole('button',{name:/^Adopt /})).toHaveCount(3);
});
