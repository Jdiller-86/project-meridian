import { expect, test } from '@playwright/test';

test('unit labels let the map show through until the player points at them', async ({ page }) => {
  await page.goto('/');
  const read = await page.evaluate(async () => {
    const { prepareScene } = await import('/visual/scenes.js');
    const { loadGameState } = await import('/src/storage/saveStore.ts');
    const { IsoMapView, LABEL_FADE } = await import('/src/renderer/IsoMapView.ts');
    await prepareScene('foreign-standards');
    const state = await loadGameState('autosave');
    const view = await IsoMapView.create(document.querySelector('#app'), state);
    view.app.ticker.stop();
    view.camera.zoom = view.camera.targetZoom = 2;
    view.centerOnHome();
    view.camera.tick(10, true);
    view.world.position.set(view.camera.x, view.camera.y);
    view.world.scale.set(2);
    view.renderVisibleWindow(true);
    const rome = view.visibleUnits.find(({ unit }) => unit.ownerCivId === 'civ_rome');
    let clock = 10000;
    // Each reading lets the labels settle fully before it is taken.
    const settle = () => { clock += 5000; view.labelFadeAt = clock - 5000; view.fadeUnitLabels(clock); return { badge: rome.badge.alpha, plate: rome.badge.children[0].alpha }; };
    view.hoverPoint = undefined;
    view.cameraMovedAt = -Infinity;
    const rest = settle();
    view.cameraMovedAt = clock + 5000;
    const panning = settle();
    view.cameraMovedAt = -Infinity;
    const box = rome.badge.getBounds();
    view.hoverPoint = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const pointed = settle();
    view.hoverPoint = undefined;
    view.selectedUnitId = rome.unit.id;
    const selected = settle();
    return { rest, panning, pointed, selected, LABEL_FADE: { ...LABEL_FADE } };
  });
  expect(read.rest).toEqual({ badge: expect.closeTo(read.LABEL_FADE.rest, 2), plate: expect.closeTo(read.LABEL_FADE.restPlate, 2) });
  expect(read.panning.badge).toBeCloseTo(read.LABEL_FADE.moving, 2);
  expect(read.pointed).toEqual({ badge: expect.closeTo(1, 2), plate: expect.closeTo(1, 2) });
  expect(read.selected).toEqual({ badge: expect.closeTo(1, 2), plate: expect.closeTo(1, 2) });
});
