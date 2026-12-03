import { gridToIso, TILE_H, TILE_W } from '@meridian/sim-core';

type Point = { x: number; y: number };
const PAN_KEYS: Record<string, readonly [number, number]> = {
  a: [1, 0],
  arrowleft: [1, 0],
  d: [-1, 0],
  arrowright: [-1, 0],
  w: [0, 1],
  arrowup: [0, 1],
  s: [0, -1],
  arrowdown: [0, -1],
};
const damp = (rate: number, seconds: number) => -Math.expm1(-rate * seconds);
const approach = (current: number, target: number, fraction: number) =>
  Math.abs(target - current) < 0.00001 ? target : current + (target - current) * fraction;

// Actual and requested transforms are in screen pixels, with a shared zoom origin.
export class CameraMotion {
  x = 0;
  y = 0;
  zoom = 1;
  targetX = 0;
  targetY = 0;
  targetZoom = 1;
  private minimumZoom = 0.45;
  private requestedWideView = false;
  get strategic() {
    return this.zoom <= .72 || (this.requestedWideView && this.zoom <= this.minimumZoom * 1.05);
  }
  private gliding = false;
  private rate = 12;
  private vx = 0;
  private vy = 0;
  private dragX = 0;
  private dragY = 0;
  private sampleTime = 0;
  readonly keys = new Set<string>();

  stop() {
    this.gliding = false;
    this.targetX = this.x;
    this.targetY = this.y;
    this.targetZoom = this.zoom;
    this.vx = this.vy = this.dragX = this.dragY = 0;
    this.keys.clear();
  }
  glide(x: number, y: number) {
    if (this.keys.size) return;
    this.gliding = true;
    this.vx = this.vy = 0;
    this.targetX = x;
    this.targetY = y;
    this.rate = 5.5;
  }
  grab(time: number) {
    this.stop();
    this.sampleTime = time;
  }
  pan(dx: number, dy: number) {
    if (this.gliding) this.stop();
    this.vx = this.vy = 0;
    this.targetX += dx;
    this.targetY += dy;
    this.rate = 30;
  }
  drag(dx: number, dy: number, time: number) {
    this.pan(dx, dy);
    const dt = Math.max(0.004, (time - this.sampleTime) / 1000);
    const k = damp(24, dt);
    this.dragX += (dx / dt - this.dragX) * k;
    this.dragY += (dy / dt - this.dragY) * k;
    this.sampleTime = time;
  }
  release(time: number) {
    const decay = Math.exp((-18 * Math.max(0, time - this.sampleTime)) / 1000);
    this.vx = Math.max(-1100, Math.min(1100, this.dragX * decay));
    this.vy = Math.max(-1100, Math.min(1100, this.dragY * decay));
  }
  private boundedZoom(value: number) {
    const maximumZoom = this.minimumZoom < 2 ? 2 : this.minimumZoom * 2;
    return Math.max(this.minimumZoom, Math.min(maximumZoom, value));
  }
  zoomBetween(from: Point, to: Point, factor: number, pinch: boolean) {
    this.gliding = false;
    const next = this.boundedZoom(this.targetZoom * factor);
    if (factor < 1 && next <= this.minimumZoom * 1.05) this.requestedWideView = true;
    else if (factor > 1 && next > this.minimumZoom * 1.05) this.requestedWideView = false;
    // A pinch accumulates both moving finger positions. A wheel event anchors
    // to the map point actually displayed under the cursor at event time.
    const ratio = next / (pinch ? this.targetZoom : this.zoom);
    this.targetX = to.x - (from.x - (pinch ? this.targetX : this.x)) * ratio;
    this.targetY = to.y - (from.y - (pinch ? this.targetY : this.y)) * ratio;
    this.targetZoom = next;
    this.vx = this.vy = this.dragX = this.dragY = 0;
    this.rate = pinch ? 30 : 14;
  }
  keyDown(key: string) {
    if (!Object.hasOwn(PAN_KEYS, key)) return false;
    if (!this.keys.size) this.stop();
    this.keys.add(key);
    return true;
  }
  // Project the viewport diagonal onto grid x. Reserve the renderer's overscan on either side.
  constrain(viewWidth: number, viewHeight: number, width: number, height: number) {
    const columns = Math.max(width / 2, width - 5);
    this.minimumZoom = Math.max(0.45, (viewWidth / TILE_W + viewHeight / TILE_H) / columns);
    const centerX = ((viewWidth / 2 - this.x) / TILE_W + (viewHeight / 2 - this.y) / TILE_H) / this.zoom;
    // Keep rendering coordinates small after many laps, shifting both ends of the camera glide together.
    const shift = Math.abs(centerX) > 4 * width ? Math.trunc(centerX / width) * width : 0;
    const limit = (x: number, y: number, zoom: number) => {
      const sx = (viewWidth / 2 - x) / zoom;
      const sy = (viewHeight / 2 - y) / zoom;
      const gx = sx / TILE_W + sy / TILE_H;
      const gy = sy / TILE_H - sx / TILE_W;
      const boundedZoom = this.boundedZoom(zoom);
      if (!shift && zoom === boundedZoom && gy >= 0.5 && gy <= height - 0.5) return;
      zoom = boundedZoom;
      const p = gridToIso(
        gx - shift,
        Math.max(0.5, Math.min(height - 0.5, gy)),
      );
      return { x: viewWidth / 2 - p.sx * zoom, y: viewHeight / 2 - p.sy * zoom, zoom };
    };
    const actual = limit(this.x, this.y, this.zoom);
    if (actual) {
      this.x = actual.x;
      this.y = actual.y;
      this.zoom = actual.zoom;
    }
    const target = limit(this.targetX, this.targetY, this.targetZoom);
    if (target) {
      this.targetX = target.x;
      this.targetY = target.y;
      this.targetZoom = target.zoom;
    }
  }
  tick(dt: number, reducedMotion: boolean) {
    const k = damp(reducedMotion ? 38 : this.rate, dt);
    this.x = approach(this.x, this.targetX, k);
    this.y = approach(this.y, this.targetY, k);
    this.zoom = approach(this.zoom, this.targetZoom, k);
    let dx = 0,
      dy = 0;
    for (const key of this.keys) {
      dx += PAN_KEYS[key]![0];
      dy += PAN_KEYS[key]![1];
    }
    const speed = 420 / Math.max(1, Math.hypot(dx, dy));
    dx *= speed;
    dy *= speed;
    // Integrate the exponential velocity curve over the frame, including release.
    const rate = this.keys.size ? 9 : reducedMotion ? 28 : 9;
    const blend = damp(rate, dt);
    const moveX = dx * dt + ((this.vx - dx) * blend) / rate;
    const moveY = dy * dt + ((this.vy - dy) * blend) / rate;
    this.x += moveX;
    this.y += moveY;
    this.targetX += moveX;
    this.targetY += moveY;
    this.vx = approach(this.vx, dx, blend);
    this.vy = approach(this.vy, dy, blend);
  }
}
