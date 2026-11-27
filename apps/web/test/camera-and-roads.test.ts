import { expect, it } from 'vitest';
import { createInitialGameState } from '@meridian/sim-core';
import { CameraMotion } from '../src/renderer/CameraMotion.js';
import { tradeRoutes } from '../src/renderer/tradeRoutes.js';

it('keeps the cursor over its world point at every intermediate zoom', () => {
  const camera = new CameraMotion();
  camera.glide(-300, 150);
  camera.tick(1, false);
  const cursor = { x: 450, y: 220 };
  const wx = cursor.x - camera.x,
    wy = cursor.y - camera.y;
  camera.zoomBetween(cursor, cursor, 1.7, false);
  expect(camera.zoom).toBe(1);
  for (let i = 0; i < 30; i++) {
    camera.tick(1 / 60, false);
    expect((cursor.x - camera.x) / camera.zoom).toBeCloseTo(wx, 3);
    expect((cursor.y - camera.y) / camera.zoom).toBeCloseTo(wy, 3);
  }
});

it('integrates held keys, release and drag momentum consistently at 30, 60 and 120 Hz', () => {
  function travel(fps: number) {
    const c = new CameraMotion();
    const advance = () => {
      for (let i = 0; i < fps; i++) c.tick(1 / fps, false);
    };
    c.keyDown('d');
    c.keyDown('arrowup');
    advance();
    c.keys.clear();
    advance();
    c.grab(2000);
    c.drag(24, 8, 2020);
    c.release(2020);
    advance();
    expect(c.x).toBeLessThan(0);
    expect(c.y).toBeGreaterThan(0);
    return [c.x, c.y];
  }
  const reference = travel(60);
  for (const fps of [30, 120])
    travel(fps).forEach((n, i) => expect(n).toBeCloseTo(reference[i]!, 3));
});

it('cancels a destination immediately on grab or the first pan key', () => {
  const c = new CameraMotion();
  c.glide(200, 300);
  c.tick(0.1, false);
  c.grab(100);
  const stopped = c.x;
  c.tick(0.2, false);
  expect(c.x).toBe(stopped);
  c.glide(-1000, 0);
  c.keyDown('a');
  c.tick(0.1, false);
  expect(c.x).toBeGreaterThan(stopped);
});

it('connects same-owner cities across a wrapped road and rejects broken or hostile links', () => {
  const state = createInitialGameState(1, 32, 22, 3, 'rome', 'Prince', {worldType: 'Frontier', startingForces: 'Established'});
  const [a, b] = Object.values(state.cities);
  a!.pos = { x: 31, y: 5 };
  b!.pos = { x: 1, y: 5 };
  b!.ownerCivId = a!.ownerCivId;
  state.cities = { [a!.id]: a!, [b!.id]: b! };
  const row = 5 * 32;
  for (const tile of state.map.tiles) tile.hasRoad = false;
  for (const x of [31, 0, 1]) {
    const t = state.map.tiles[row + x]!;
    t.hasRoad = true;
    delete t.roadLinks; // Legacy save with implicit cardinal connections.
    t.ownerCivId = a!.ownerCivId;
  }
  const paths = () => tradeRoutes(state).map((route) => route.map((p) => p.x));
  expect(paths()).toEqual([[31, 0, 1]]);
  state.map.tiles[row]!.roadLinks = 0;
  expect(paths()).toEqual([]);
  state.map.tiles[row]!.roadLinks = 17;
  expect(paths()).toEqual([[31, 0, 1]]);
  state.map.tiles[row]!.hasRoad = false;
  expect(paths()).toEqual([]);
  state.map.tiles[row]!.hasRoad = true;
  b!.ownerCivId = 'rival';
  expect(paths()).toEqual([]);
});

it('keeps every viewport within one circumference after wheel, pinch and resize', () => {
  for (const width of [28, 36, 44]) {
    const camera = new CameraMotion();
    for (const [w, h] of [[390, 844], [5120, 2160], [1920, 1080], [740, 360]] as const) {
      const center = {x: w / 2, y: h / 2};
      camera.constrain(w, h, width, 28);
      for (const pinch of [true, false]) {
        camera.zoomBetween(center, center, 0.01, pinch);
        camera.tick(1, true);
        camera.constrain(w, h, width, 28);
        for (const zoom of [camera.zoom, camera.targetZoom])
          expect((w / 128 + h / 64) / zoom + 1).toBeLessThan(width);
        camera.zoomBetween(center, center, 1.5, pinch);
        expect(camera.targetZoom).toBeGreaterThan(camera.zoom);
      }
    }
  }
});

it('limits latitude and visible longitude after fling, pinch and resize on rectangular saves', () => {
  const camera = new CameraMotion();
  camera.grab(0);
  camera.drag(9500, -8000, 16);
  camera.release(16);
  camera.zoomBetween({ x: 17, y: 500 }, { x: 601, y: 20 }, 0.45, true);
  for (const [w, h] of [
    [1400, 800],
    [390, 844],
  ] as const) {
    for (let i = 0; i < 80; i++) {
      camera.tick(1 / 60, false);
      camera.constrain(w, h, 44, 28);
      for (const [x, y, z] of [
        [camera.x, camera.y, camera.zoom],
        [camera.targetX, camera.targetY, camera.targetZoom],
      ] as const) {
        const sx = (w / 2 - x) / z,
          sy = (h / 2 - y) / z;
        expect((w / 128 + h / 64) / z).toBeLessThan(44);
        expect(sy / 64 - sx / 128).toBeGreaterThanOrEqual(0.5 - 1e-7);
        expect(sy / 64 - sx / 128).toBeLessThanOrEqual(27.5 + 1e-7);
      }
    }
  }
});
