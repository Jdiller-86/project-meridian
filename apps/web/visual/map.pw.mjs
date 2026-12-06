import { enterCampaign } from './enter-campaign.mjs';
import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test('every city painting fits its registered 2:1 diamond', async ({ page }) => {
  await page.goto('/');
  const outside = await page.evaluate(async () => {
    const root = '/assets/cities/';
    const atlas = await (await fetch(root + 'atlas.json')).json();
    const image = new Image();
    image.src = root + atlas.meta.image;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(image, 0, 0);
    return Object.entries(atlas.frames).filter(([, entry]) => {
      const { x, y, w, h } = entry.frame;
      const pixels = ctx.getImageData(x, y, w, h).data;
      for (let py = 0; py < h; py++) for (let px = 0; px < w; px++) {
        if (pixels[(py * w + px) * 4 + 3] < 5) continue;
        const dx = px + 0.5 - w * entry.anchor.x;
        const dy = py + 0.5 - h * entry.anchor.y;
        if (Math.abs(dx) + 2 * Math.abs(dy) > entry.diamondWidth / 2) return true;
      }
      return false;
    }).map(([name]) => name);
  });
  expect(outside).toEqual([]);
});

for (const scene of ['capital', 'unoccupied', 'frontier', 'coastal-frontier', 'uncharted-frontier']) {
  test('painted ownership boundary follows the save: ' + scene, async ({ page }, info) => {
    await page.goto('/');
    await enterCampaign(page);
    const samples = await page.evaluate(
      async (name) => (await import('/visual/scenes.js')).prepareScene(name),
      scene,
    );
    expect(samples.length).toBeGreaterThan(100);
    if (scene === 'uncharted-frontier')
      expect(samples.some(sample => sample.unknown && sample.edge === '0,1,-1,0')).toBe(true);
    await page.reload();
    await enterCampaign(page);
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    const shot = await page
      .locator('#app canvas')
      .screenshot({ path: info.outputPath(scene + '.png'), style: '#hud { visibility: hidden }' });
    await info.attach(scene, { body: shot, contentType: 'image/png' });
    // Compare two actor-only control scenes to locate actual opaque troop pixels.
    // Unoccupied and mountain-frontier saves independently require the entire perimeter.
    const masks = [];
    let withoutOrnaments;
    if (scene === 'coastal-frontier') {
      const blank = await page.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1]);
      await page.route('**/territory-rule.png', route =>
        route.fulfill({ contentType: 'image/png', body: Buffer.from(blank, 'base64') }),
      );
      await page.reload();
      await enterCampaign(page);
      withoutOrnaments = (await page.locator('#app canvas').screenshot({ style: '#hud { visibility: hidden }' })).toString('base64');
    }
    if (scene === 'capital')
      for (const kind of ['actors', 'plain']) {
        await page.evaluate(
          async (kind) => (await import('/visual/scenes.js')).prepareScene(kind),
          kind,
        );
        await page.reload();
        await enterCampaign(page);
        await page.evaluate(
          () =>
            new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
        );
        masks.push(
          (
            await page.locator('#app canvas').screenshot({ style: '#hud { visibility: hidden }' })
          ).toString('base64'),
        );
      }
    const missing = await page.evaluate(
      async ({ samples, png, masks, withoutOrnaments }) => {
        async function pixels(encoded) {
          const image = new Image();
          image.src = 'data:image/png;base64,' + encoded;
          await image.decode();
          const ctx = document.createElement('canvas').getContext('2d');
          ctx.canvas.width = image.width;
          ctx.canvas.height = image.height;
          ctx.drawImage(image, 0, 0);
          return ctx.getImageData(0, 0, image.width, image.height);
        }
        const map = await pixels(png);
        const [troops, empty] = await Promise.all(masks.map(pixels));
        const plainBorder = withoutOrnaments && await pixels(withoutOrnaments);
        const data = map.data;
        const interior = new Map();
        const missing = new Set();
        for (const { x, y, edge, color, sameCity, unknown, ornament } of samples) {
          if (plainBorder && ornament) {
            let painted = 0;
            for (let oy = -2; oy <= 2; oy++)
              for (let ox = -2; ox <= 2; ox++) {
                const p = 4 * ((Math.floor(ornament.y) + oy) * map.width + Math.floor(ornament.x) + ox);
                if ([0, 1, 2].some(c => Math.abs(data[p + c] - plainBorder.data[p + c]) > 20)) painted++;
              }
            if (painted < 3) missing.add('Missing engraving ' + edge);
          }
          const rgb = color.match(/\w\w/g).map((n) => parseInt(n, 16));
          let found = false;
          let obscured = false;
          for (let dy = -1; dy <= 1; dy++)
            for (let dx = -1; dx <= 1; dx++) {
              const p = 4 * ((Math.floor(y) + dy) * map.width + Math.floor(x) + dx);
              if (
                troops &&
                [0, 1, 2].some((c) => Math.abs(troops.data[p + c] - empty.data[p + c]) > 8)
              )
                obscured = true;
              if (rgb.every((value, i) => Math.abs(data[p + i] - value) <= 20)) found = true;
            }
          if (unknown) {
            if (found) missing.add('Border facing uncharted land ' + edge);
          } else if (sameCity) {
            if (found) interior.set(edge, (interior.get(edge) ?? 0) + 1);
          } else if (!found && !obscured) missing.add(edge);
        }
        for (const [edge, count] of interior)
          if (count >= 14) missing.add('Unexpected interior line ' + edge);
        return [...missing];
      },
      { samples, png: shot.toString('base64'), masks, withoutOrnaments },
    );
    expect(missing, 'Unexpected or missing territory borders').toEqual([]);
  });
}

test('a plains pass preserves its playable interior between mountain ridges', async ({ page }) => {
  await page.goto('/');
  const canvas = page.locator('#app canvas');
  const shots = [];
  for (const scene of ['pass', 'open-pass']) {
    await enterCampaign(page);
    await page.evaluate(
      async (name) => (await import('/visual/scenes.js')).prepareScene(name),
      scene,
    );
    await page.reload();
    await enterCampaign(page);
    shots.push(
      (await canvas.screenshot({ style: '#hud { visibility:hidden }' })).toString('base64'),
    );
  }
  const [plains, ridge] = await page.evaluate(async (pair) => {
    const pixels = await Promise.all(
      pair.map(async (png) => {
        const img = new Image();
        img.src = 'data:image/png;base64,' + png;
        await img.decode();
        const ctx = document.createElement('canvas').getContext('2d');
        ctx.canvas.width = img.width;
        ctx.canvas.height = img.height;
        ctx.drawImage(img, 0, 0);
        return ctx.getImageData(0, 0, img.width, img.height);
      }),
    );
    return [2, 3].map((offset) => {
      const x = innerWidth / 2 + 64 * offset,
        y = innerHeight / 2 + 32 * offset;
      let changed = 0;
      for (let dy = -13; dy <= 13; dy++)
        for (let dx = -28; dx <= 28; dx++) {
          if (Math.abs(dx) / 64 + Math.abs(dy) / 32 > 0.5) continue;
          const idx = 4 * ((y + dy) * pixels[0].width + x + dx);
          if (
            [0, 1, 2].some((c) => Math.abs(pixels[0].data[idx + c] - pixels[1].data[idx + c]) > 3)
          )
            changed++;
        }
      return changed;
    });
  }, shots);
  expect(plains).toBe(0);
  expect(ridge).toBeGreaterThan(300);
});

test('the minimap reaches the four corners and horizontal keyboard panning crosses the seam', async ({
  page,
}) => {
  await page.goto('/');
  await enterCampaign(page);
  const mini = await page.locator('#minimap').boundingBox();
  // Each diamond tip on the minimap is an actual corner tile.
  for (const [u, v, key, y] of [
    [0.5, 0.01, 'ArrowUp', 0],
    [0.99, 0.5, 'ArrowRight', 0],
    [0.5, 0.99, 'ArrowDown', 35],
    [0.01, 0.5, 'ArrowLeft', 35],
  ]) {
    await page.mouse.click(mini.x + mini.width * u, mini.y + mini.height * v);
    await page.waitForTimeout(450);
    await page.locator('#app canvas').focus();
    await page.keyboard.down(key);
    // Keyboard panning eases in at 420 px/s since v1.86.0; hold long enough to cross a tile.
    await page.waitForTimeout(400);
    await page.keyboard.up(key);
    const position = await page.locator('#map-position').textContent();
    const [, column, latitude] = /Tile (\d+), (\d+)\./.exec(position);
    expect(Number(latitude)).toBe(y);
    if (key === 'ArrowRight') expect(Number(column)).toBeLessThan(5);
    else if (key === 'ArrowLeft') expect(Number(column)).toBeGreaterThan(30);
    else expect(Number(column)).toBeGreaterThanOrEqual(0);
  }
});

test('a unit on the opposite side of the seam can be selected and ordered onto the next tile', async ({page}) => {
  await page.setViewportSize({width: 1440, height: 900});
  await page.goto('/');
  await page.evaluate(async () => (await import('/visual/scenes.js')).prepareScene('seam-orders'));
  await page.reload();
  await enterCampaign(page);
  const canvas = page.locator('#app canvas');
  await page.mouse.move(656, 482);
  await expect(canvas).toHaveCSS('cursor', /chart-pointer.*2 2, grab/);
  await page.mouse.move(656, 418);
  await expect(page.locator('#hud-coord')).toHaveText('(43, 14)');
  await expect(canvas).toHaveCSS('cursor', /chart-select.*10 2, pointer/);
  await page.mouse.click(656, 418);
  await expect(page.locator('#unit-name')).toHaveText('Warrior');
  await expect(canvas).toHaveCSS('cursor', /chart-select.*10 2, pointer/);
  await page.mouse.click(656, 482);
  await page.locator('#btn-save').click();
  await page.locator('#new-save').getByRole('button', {name:'Create save'}).click();
  await expect(page.locator('#hud-toast')).toHaveText('Game saved');
  expect(await page.evaluate(async () => {
    const {listSaves, loadGameState} = await import('/src/storage/saveStore.ts');
    const s = await loadGameState((await listSaves()).find(slot => slot.id !== slot.campaignId).id);
    return Object.values(s.units)[0].pos;
  })).toEqual({x: 0, y: 15});
});

test('map drags use the compass until release, capture loss, or window blur', async ({page}) => {
  await page.goto('/');
  await page.evaluate(async () => (await import('/visual/scenes.js')).prepareScene('seam-orders'));
  await page.reload();
  await enterCampaign(page);
  const map = page.locator('#app canvas');
  const pan = /chart-pan.*16 16, grabbing/;
  await expect(page.locator('#btn-history')).toHaveCSS('cursor', /chart-select.*10 2, pointer/);
  const minimap = page.locator('.minimap-frame canvas');
  await expect(minimap).toHaveCSS('cursor', /chart-sight.*16 16, crosshair/);
  for (const end of ['release', 'capture loss', 'blur']) {
    await page.mouse.move(600, 400);
    await page.mouse.down();
    await page.mouse.move(602, 400);
    await expect(map).not.toHaveCSS('cursor', pan);
    await page.mouse.move(635, 420);
    await expect(map).toHaveCSS('cursor', pan);
    if (end === 'capture loss') {
      await map.evaluate(el => el.releasePointerCapture(1));
      await page.mouse.move(636, 420);
    } else if (end === 'blur') {
      await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    } else {
      await page.mouse.up();
    }
    await expect(map).not.toHaveCSS('cursor', pan);
    if (end !== 'release') await page.mouse.up();
  }
  await page.emulateMedia({forcedColors: 'active'});
  await expect(minimap).toHaveCSS('cursor', 'crosshair');
});

test('a zoomed-out seam renders each tile, city and unit once after repeated laps', async ({page}) => {
  await page.setViewportSize({width: 2880, height: 1440});
  await page.goto('/');
  const counts = await page.evaluate(async () => {
    const {prepareScene} = await import('/visual/scenes.js');
    const {loadGameState} = await import('/src/storage/saveStore.ts');
    const {IsoMapView} = await import('/src/renderer/IsoMapView.ts');
    await prepareScene('seam-orders');
    const state = await loadGameState('autosave');
    const view = await IsoMapView.create(document.querySelector('#app'), state);
    view.app.ticker.stop();
    const camera = view.camera, {width, height} = state.map;
    const center = {x: innerWidth / 2, y: innerHeight / 2};
    camera.constrain(innerWidth, innerHeight, width, height);
    camera.zoomBetween(center, center, 0.01, false);
    camera.tick(5, true);
    return [-21, -3, 0, 1, 14].map(lap => {
      camera.x = camera.targetX = center.x - (lap * width - 14) * 64 * camera.zoom;
      camera.y = camera.targetY = center.y - (lap * width + 15) * 32 * camera.zoom;
      camera.constrain(innerWidth, innerHeight, width, height);
      view.world.position.set(camera.x, camera.y);
      view.world.scale.set(camera.zoom);
      view.renderVisibleWindow(true);
      const tiles = [...view.tileSprites.keys()].map(key => {
        const [x, y] = key.split(',').map(Number);
        return ((x % width + width) % width) + ',' + y;
      });
      return [tiles.length - new Set(tiles).size, view.cityBanners.size, view.visibleUnits.length];
    });
  });
  for (const lap of counts) expect(lap).toEqual([0, 1, 1]);
});

test('tile grid follows both map axes across fog and the east-west seam', async ({ page }) => {
  await page.goto('/');
  await enterCampaign(page);
  await page.evaluate(async () => (await import('/visual/scenes.js')).prepareScene('clouds'));
  await page.reload();
  await enterCampaign(page);
  const { width, height } = page.viewportSize();
  // The fixture centers on (2.5, 8.5). Sample edge midpoints, clear interiors and the margin.
  const points = [[.5, 7], [1, 8.5], [2.5, 7], [4.5, 7], [-.5, 7], [.5, 7.5]];
  const capture = async () => {
    const patches = [];
    for (const [x, y] of points) {
      patches.push(await page.screenshot({ clip: {
        x: width / 2 + ((x - 2.5) - (y - 8.5)) * 64 - 3,
        y: height / 2 + ((x - 2.5) + (y - 8.5)) * 32 - 3,
        width: 6, height: 6,
      } }));
    }
    return patches;
  };
  await expect(page.locator('#btn-grid')).toHaveAttribute('aria-pressed', 'true');
  const on = await capture();
  await page.keyboard.press('g');
  await expect(page.locator('#btn-grid')).toHaveAttribute('aria-pressed', 'false');
  const off = await capture();
  expect(on.map((patch, i) => !patch.equals(off[i]))).toEqual([true, true, true, true, true, false]);
  await page.keyboard.press('g');
  const restored = await capture();
  expect(restored.every((patch, i) => patch.equals(on[i]))).toBe(true);
});

test('a flying bird paints over a tile yield at their intersection', async ({page}) => {
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.goto('/');
  const result = await page.evaluate(async () => (await import('/visual/scenes.js')).birdYieldScene());
  expect(result.overlap).toBeGreaterThan(15);
  expect(result.matchesAbove).toBe(true);
});

test('resource stamps respect survey and discovery, coexist with yields, and persist', async ({page}, info) => {
  await page.setViewportSize({width:1440, height:900});
  await page.goto('/');
  await page.evaluate(async () => {
    await (await import('/visual/scenes.js')).prepareScene('clouds');
    const {loadGameState, saveGameState} = await import('/src/storage/saveStore.ts');
    const state = await loadGameState('autosave');
    const at = (x,y) => state.map.tiles[y * state.map.width + x];
    at(1,8).resource = 'silk'; // Uncharted
    Object.assign(at(2,9), {terrain:'coast',resource:'fish'}); // Surveyed, outside sight
    at(3,9).resource = 'wheat';
    at(2,8).resource = 'cattle'; // Beneath the capital
    Object.assign(at(3,8), {terrain:'hills',resource:'iron'});
    localStorage.setItem('meridian-settings', JSON.stringify({ambient:false}));
    await saveGameState('autosave', state);
  });
  await page.reload();
  await enterCampaign(page);
  const button = page.getByRole('button', {name:'Resource icons (Q)'});
  await expect(button).toHaveAttribute('aria-pressed','true');
  const tip = page.locator('#resource-tooltip');
  await page.mouse.move(624,482);
  await expect(tip).toBeVisible();
  await expect(tip).toHaveText(/^Fish \(bonus\) · \+\d food when worked/);
  await page.screenshot({path:info.outputPath('fish-hover.png'),clip:{x:538,y:404,width:180,height:112}});
  await page.mouse.move(648,482);
  await expect(tip).toBeHidden();
  await page.mouse.move(816,482);
  await expect(tip).toBeHidden(); // Iron still needs Iron Working.
  await page.mouse.move(688,418);
  await expect(tip).toBeHidden(); // Uncharted Silk.
  await button.click();
  const capture = async () => {
    const patches = [];
    for (const [x,y] of [[1,8],[2,9],[3,9],[2,8],[3,8],[4,9]]) {
      patches.push(await page.screenshot({clip:{
        x:720 + ((x-2)-(y-8))*64 + (x===2 && y===9 ? -32 : 32) - 9,
        y:450 + ((x-2)+(y-8))*32 + (x===3 && y===9 ? 6 : 0) - 9, width:18, height:18,
      }}));
    }
    return patches;
  };
  const before = await capture();
  await button.click();
  const after = await capture();
  expect(after.map((patch,i) => !patch.equals(before[i]))).toEqual([false,true,true,true,false,false]);
  await page.keyboard.press('y');
  const together = await capture();
  for (const i of [1,2,3]) expect(together[i].equals(after[i])).toBe(true);
  await page.screenshot({path:info.outputPath('resource-map.png'),clip:{x:560,y:362,width:400,height:220}});
  await page.reload();
  await enterCampaign(page);
  await expect(button).toHaveAttribute('aria-pressed','true');
  await page.keyboard.press('q');
  await expect(button).toHaveAttribute('aria-pressed','false');
  await page.reload();
  await enterCampaign(page);
  await expect(button).toHaveAttribute('aria-pressed','false');
  await page.mouse.move(624,482);
  await expect(tip).toBeHidden();
  await expect(page.locator('#btn-yields')).toHaveAttribute('aria-pressed','true');
  await page.locator('#btn-settings').click();
  await page.locator('#settings-resources').check();
  await expect(button).toHaveAttribute('aria-pressed','true');
  await page.evaluate(async () => {
    const {loadGameState, saveGameState} = await import('/src/storage/saveStore.ts');
    const state = await loadGameState('autosave');
    state.civs.find(c => c.isHuman).unlockedTechs.push('iron_working');
    await saveGameState('autosave', state);
  });
  await page.reload();
  await enterCampaign(page);
  expect((await capture())[4].equals(together[4])).toBe(false);
});

test('every resource has a distinct illustrated stamp on the map', async ({page}, info) => {
  await page.setViewportSize({width:1440, height:900});
  await page.goto('/?renderer=canvas');
  const resources = JSON.parse(await readFile(new URL('../../../packages/content/data/resources.json', import.meta.url), 'utf8'));
  const samples = await page.evaluate(async (resources) => {
    await (await import('/visual/scenes.js')).prepareScene('clouds');
    const {loadGameState, saveGameState} = await import('/src/storage/saveStore.ts');
    const atlas = await (await fetch('/assets/ui/resources/atlas.json')).json();
    const state = await loadGameState('autosave');
    const human = state.civs.find(c => c.isHuman);
    human.visibleBitset.fill(-1);
    human.exploredBitset.fill(-1);
    const samples = resources.map((resource, i) => {
      if (!atlas.frames[resource.id]) throw new Error('Missing stamp for ' + resource.name);
      const x = 1 + i % 4, y = 7 + Math.floor(i / 4);
      const tile = state.map.tiles[y * state.map.width + x];
      Object.assign(tile, {terrain:resource.validTerrains[0], resource:resource.id});
      if (resource.revealTech && !human.unlockedTechs.includes(resource.revealTech)) human.unlockedTechs.push(resource.revealTech);
      return {name:resource.name,x,y};
    });
    await saveGameState('autosave', state);
    return samples;
  }, resources);
  await page.reload();
  await enterCampaign(page);
  const icons = new Set();
  for (const {name,x,y} of samples) {
    const markX = 720 + ((x-2)-(y-8))*64 + (x===2 && y===9 ? -32 : 32);
    const markY = 450 + ((x-2)+(y-8))*32 + (x===3 && y===9 ? 6 : 0);
    const icon = await page.screenshot({clip:{x:markX-8,y:markY-8,width:16,height:16}});
    icons.add(icon.toString('base64'));
    await page.mouse.move(markX,markY);
    await expect(page.locator('#resource-tooltip')).toBeVisible();
    await expect(page.locator('#resource-tooltip')).toHaveText(new RegExp('^' + name + ' [(](bonus|luxury|strategic)[)] · '));
    await page.mouse.move(1,1);
  }
  expect(icons.size).toBe(samples.length);
  await page.screenshot({path:info.outputPath('resource-survey.png'),clip:{x:452,y:343,width:536,height:274}});
  await page.mouse.move(720,450);
  await page.mouse.wheel(0,32);
  await expect(page.locator('#hud-zoom')).toHaveText('0.77x');
  const fishTile = samples.find(s => s.name === 'Fish');
  const fishX = ((fishTile.x - 2) - (fishTile.y - 8)) * 64 + 32;
  const fishY = ((fishTile.x - 2) + (fishTile.y - 8)) * 32;
  await page.mouse.move(720 + fishX * .77, 450 + fishY * .77);
  await expect(page.locator('#resource-tooltip')).toBeVisible();
  await expect(page.locator('#resource-tooltip')).toHaveText(/^Fish \(bonus\) · \+\d food when worked/);
  await page.keyboard.press('Escape');
  await expect(page.locator('#resource-tooltip')).toBeHidden();
  await page.mouse.move(1,1);
  await page.screenshot({path:info.outputPath('resource-survey-small.png'),clip:{x:500,y:369,width:440,height:218}});
});

test('the tile yield switch paints surveyed plots, follows Y, and survives reloading', async ({page}, info) => {
  await page.setViewportSize({width:1440, height:900});
  await page.goto('/');
  await page.evaluate(async () => {
    await (await import('/visual/scenes.js')).prepareScene('clouds');
    const {loadGameState, saveGameState} = await import('/src/storage/saveStore.ts');
    const state = await loadGameState('autosave');
    const at = (x,y) => state.map.tiles[y * state.map.width + x];
    at(4,8).terrain = 'mountain';
    at(2,9).terrain = 'ocean';
    at(3,8).terrain = 'coast';
    at(4,9).terrain = 'forest';
    at(4,9).improvement = 'woodcutters';
    at(3,9).improvement = 'farm';
    at(3,9).resource = 'wheat';
    await saveGameState('autosave', state);
  });
  await page.reload();
  await enterCampaign(page);
  const button = page.getByRole('button',{name:'Tile yields (Y)',exact:true});
  await expect(button).toHaveAttribute('aria-pressed','false');
  await button.locator('img').evaluate(img => img.decode());
  const capture = async () => {
    const patches = [];
    for (const [x,y] of [[1,9],[2,9],[3,8],[3,9],[4,8],[-1,9]]) {
      patches.push(await page.screenshot({clip:{
        x:720 + ((x-2)-(y-8))*64-14, y:450 + ((x-2)+(y-8))*32+8, width:28, height:9
      }}));
    }
    return patches;
  };
  const off = await capture();
  await button.click();
  await page.mouse.move(1,1);
  await expect(button).toHaveAttribute('aria-pressed','true');
  const on = await capture();
  expect(on.map((patch,i) => !patch.equals(off[i]))).toEqual([false,true,true,true,false,true]);
  await page.screenshot({path:info.outputPath('grouped-yields.png'),clip:{x:592,y:425,width:320,height:168}});
  for (const [x, y, amounts] of [[2,9,'0/0/1'], [3,8,'1/0/2'], [4,9,'1/3/0']]) {
    await page.mouse.move(720 + ((x-2)-(y-8))*64, 450 + ((x-2)+(y-8))*32);
    await expect(page.locator('#hud-yields')).toHaveAttribute('data-values', amounts);
  }
  await page.mouse.move(720,514);
  await expect(page.locator('#hud-yields')).toHaveAttribute('data-values','4/1/1');
  await page.screenshot({path:info.outputPath('field-survey.png')});
  await page.reload();
  await enterCampaign(page);
  await expect(button).toHaveAttribute('aria-pressed','true');
  await page.keyboard.press('y');
  await expect(button).toHaveAttribute('aria-pressed','false');
  expect((await capture()).every((patch,i) => patch.equals(off[i]))).toBe(true);
  await page.locator('#btn-settings').click();
  await expect(page.locator('#settings-yields')).not.toBeChecked();
  await page.locator('#settings-yields').check();
  await expect(page.locator('#btn-yields')).toHaveAttribute('aria-pressed','true');
});

test('one cloud field crosses parchment and surveyed terrain and stops at the map border', async ({
  page,
}) => {
  await page.goto('/');
  await enterCampaign(page);
  await page.evaluate(async () => (await import('/visual/scenes.js')).prepareScene('clouds'));
  await page.reload();
  await enterCampaign(page);
  const canvas = page.locator('#app canvas');
  const capture = async () =>
    (await canvas.screenshot({ style: '#hud{visibility:hidden}' })).toString('base64');
  const clear = await capture();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  const shadow = await capture();
  const result = await page.evaluate(
    async ([clear, shadow]) => {
      const images = await Promise.all(
        [clear, shadow].map(async (png) => {
          const img = new Image();
          img.src = 'data:image/png;base64,' + png;
          await img.decode();
          const ctx = document.createElement('canvas').getContext('2d');
          ctx.canvas.width = img.width;
          ctx.canvas.height = img.height;
          ctx.drawImage(img, 0, 0);
          return ctx.getImageData(0, 0, img.width, img.height).data;
        }),
      );
      const opacity = (x, y) => {
        const i = 4 * (y * innerWidth + x);
        return (images[0][i] - images[1][i]) / Math.max(1, images[0][i]);
      };
      const counts = { unknown: 0, explored: 0, visible: 0, outside: 0, joins: 0 };
      for (let y = 6; y < innerHeight - 6; y += 2)
        for (let x = 6; x < innerWidth - 6; x += 2) {
          const gx = 2.5 + (x - innerWidth / 2) / 128 + (y - innerHeight / 2) / 64;
          const gy = 8.5 - (x - innerWidth / 2) / 128 + (y - innerHeight / 2) / 64;
          if (opacity(x, y) < 0.065) continue;
          if (gy < -0.12) counts.outside++;
          if (gy < 0.12 || gx < 0.12) continue;
          if (gx < 2) counts.unknown++;
          else if (gx < 3) counts.explored++;
          else counts.visible++;
          if (
            gx > 1.97 &&
            gx < 2 &&
            opacity(x + 6, y) > 0.065 &&
            Math.abs(opacity(x + 6, y) - opacity(x, y)) < 0.04
          )
            counts.joins++;
        }
      return counts;
    },
    [clear, shadow],
  );
  expect(result.unknown).toBeGreaterThan(100);
  expect(result.explored).toBeGreaterThan(100);
  expect(result.visible).toBeGreaterThan(100);
  expect(result.joins).toBeGreaterThan(5);
  expect(result.outside).toBe(0);
});
