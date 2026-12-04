import { enterCampaign } from './enter-campaign.mjs';
import { expect, test } from '@playwright/test';

for (const [width, height] of [
  [320, 568],
  [390, 844],
  [740, 360],
  [830, 800],
  [1024, 768],
  [1280, 720],
  [1440, 900],
  [1920, 1080],
]) {
  test(`header art and controls at ${width}×${height}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await enterCampaign(page);
    const header = page.locator('.hud-topbar');
    await expect(header.locator('#hud-year')).toHaveText('4000 BCE');
    await page.mouse.move(width / 2 - 64, height / 2 + 32);
    const tile = page.getByRole('region', {name: 'Tile information'});
    await expect(tile.locator('#hud-coord')).toHaveText(/\(\d+, \d+\)/);
    const bounds = await tile.boundingBox();
    expect(Math.abs(bounds.x + bounds.width / 2 - width / 2)).toBeLessThan(1);
    const top = await header.boundingBox();
    const title = await header.locator('.wordmark').boundingBox();
    if (title && title.width > 1) {
      // The engraved left cap is a 99 × 141 image scaled to the header height.
      expect(title.x - top.x).toBeGreaterThanOrEqual(top.height * 99 / 141 + 4);
    }
    expect(bounds.y).toBeGreaterThanOrEqual(top.y + top.height);
    const history = await page.locator('#btn-history').boundingBox();
    if (width <= 700) {
      const alerts = await page.getByRole('navigation', {name: 'Turn alerts'}).boundingBox();
      expect(Math.abs(alerts.y - history.y)).toBeLessThan(2);
      expect(alerts.y + alerts.height).toBeLessThanOrEqual(bounds.y);
    }
    await page.mouse.click(history.x + history.width / 2, history.y + history.height / 2);
    await expect(page.locator('#event-history')).toBeVisible();
    await page.keyboard.press('Escape');
    const ribbon = await page.locator('#btn-end-turn span').boundingBox();
    expect(ribbon.x + ribbon.width).toBeLessThanOrEqual(width);
    const layers = page.getByRole('group', {name: 'Map layers'});
    const summary = page.locator('.minimap-frame summary');
    for (let i = 0; i < 2; i++) {
      const frame = await page.locator('.minimap-frame').boundingBox();
      const open = await page.locator('.minimap-frame').evaluate(el => el.open);
      if (width <= 385 && !open) {
        // The narrowest dock keeps only the Map toggle until the overview is open.
        await expect(layers).toBeHidden();
        expect(Math.min(frame.width, frame.height)).toBeGreaterThanOrEqual(44);
        await summary.click();
        continue;
      }
      const rail = await layers.boundingBox();
      if (width <= 385) {
        const chart = await page.locator('#minimap').boundingBox();
        expect(Math.abs(rail.y + rail.height + 2 - frame.y)).toBeLessThan(2);
        expect(Math.abs(rail.x - frame.x)).toBeLessThan(2);
        expect(chart.y + chart.height).toBeLessThanOrEqual(rail.y + 1);
        expect(chart.x).toBeGreaterThanOrEqual(0);
        expect(chart.x + chart.width).toBeLessThanOrEqual(width);
      } else if (width <= 700) {
        expect(Math.abs(rail.x + rail.width - frame.x)).toBeLessThan(2);
        expect(Math.abs(rail.y + rail.height - frame.y - frame.height)).toBeLessThan(2);
        if (await page.locator('.minimap-frame').evaluate(el => el.open)) {
          const chart = await page.locator('#minimap').boundingBox();
          expect(Math.abs(chart.x - rail.x)).toBeLessThan(2);
          expect(Math.abs(chart.width - rail.width - frame.width)).toBeLessThan(2);
        }
      } else {
        expect(Math.abs(rail.y + rail.height - frame.y)).toBeLessThan(1);
        expect(Math.abs(rail.x - frame.x) + Math.abs(rail.width - frame.width)).toBeLessThan(1);
      }
      expect((await summary.boundingBox()).height).toBeGreaterThanOrEqual(24);
      for (const button of await layers.getByRole('button').all()) {
        const box = await button.boundingBox();
        expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
        const before = await button.getAttribute('aria-pressed');
        await button.click();
        await expect(button).toHaveAttribute('aria-pressed', String(before === 'false'));
      }
      if (width === 390 || width === 1440) {
        await page.mouse.move(width / 2, height / 2);
        await page.locator('.minimap-dock').screenshot({path:info.outputPath('map-layers-' + i + '.png')});
      }
      await summary.click();
    }
    const screenshot = await header.screenshot({ path: info.outputPath('header.png') });
    const error = await page.evaluate(async (png) => {
      const load = async (path) => {
        const image = new Image();
        image.src = path;
        await image.decode();
        return image;
      };
      const shot = await load('data:image/png;base64,' + png);
      const read = (image, w, h) => {
        const ctx = document.createElement('canvas').getContext('2d');
        ctx.canvas.width = shot.width;
        ctx.canvas.height = shot.height;
        ctx.drawImage(image, 0, 0, w, h);
        return ctx.getImageData(0, 0, shot.width, shot.height).data;
      };
      const actual = read(shot, shot.width, shot.height);
      const errors = [];
      for (const side of ['left', 'right']) {
        const art = await load('/assets/ui/chrome/topbar_' + side + '.png');
        const w = Math.round((shot.height * art.width) / art.height);
        const expected = read(art, w, shot.height);
        for (let y = 5; y < shot.height - 5; y++)
          for (let dx = 2; dx < 11; dx++) {
            const a = 4 * (y * shot.width + (side === 'left' ? dx : shot.width - 1 - dx));
            const e = 4 * (y * shot.width + (side === 'left' ? dx : w - 1 - dx));
            if (expected[e + 3] < 250) continue;
            for (let c = 0; c < 3; c++) errors.push(Math.abs(actual[a + c] - expected[e + c]));
          }
      }
      return errors.reduce((a, b) => a + b, 0) / errors.length;
    }, screenshot.toString('base64'));
    expect(error, 'Rendered end caps must retain the engraving proportions').toBeLessThan(14);

    // Late-game values exert much more layout pressure than the starting treasury.
    const outside = await header.evaluate((frame) => {
      frame.querySelector('#hud-turn').textContent = '648';
      frame.querySelector('#hud-gold').textContent = '19842 (+187/turn)';
      frame.querySelector('#hud-science').textContent = '+215/turn';
      frame.querySelector('#btn-tech').lastChild.textContent = 'Industrialization · 398/400';
      const bounds = frame.getBoundingClientRect();
      return [...frame.querySelectorAll('button,strong,#hud-year')]
        .filter((element) => {
          if (!element.getClientRects().length) return false;
          const box = element.getBoundingClientRect();
          return (
            box.left < bounds.left ||
            box.right > bounds.right ||
            !element.contains(
              document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2),
            )
          );
        })
        .map((element) => element.id);
    });
    expect(outside).toEqual([]);

    const menu = page.locator('#btn-actions');
    const compact = await menu.isVisible();
    if (compact) await menu.click();
    const references = header.locator('.header-reference button');
    // An unread-counsel mark may follow the Advisors label; screen readers skip it.
    await expect(references).toHaveText([/^Advisors!?$/, 'Victory', 'Diplomacy', 'Codex']);
    for (const [i, name] of ['Advisors', 'Victory', 'Diplomacy', 'Codex'].entries())
      await expect(references.nth(i)).toHaveAccessibleName(name);
    const rightEdges = await references.evaluateAll(buttons => buttons.map(b => b.getBoundingClientRect().right));
    expect(rightEdges.at(-1)).toBe(Math.max(...rightEdges));
    const clipped = await header.locator('button:visible').evaluateAll((buttons) =>
      buttons
        .filter((b) => {
          const rect = b.getBoundingClientRect();
          const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
          return (
            !b.contains(hit) ||
            rect.left < 0 ||
            rect.right > innerWidth ||
            rect.top < 0 ||
            rect.bottom > innerHeight
          );
        })
        .map((b) => b.id),
    );
    expect(clipped).toEqual([]);
    const victory = page.locator('#btn-victory');
    const nested = await victory.evaluate((b) => !!b.closest('[popover]'));
    if (compact && !nested) await page.keyboard.press('Escape');
    await victory.click();
    await expect(page.locator('#victory-screen')).toBeVisible();
    await page.locator('#victory-close').click();
    await expect(nested ? menu : victory).toBeFocused();
  });
}
