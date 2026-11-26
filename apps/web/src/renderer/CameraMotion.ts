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
    this.rate = 8;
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
    this.vx = Math.max(-2400, Math.min(2400, this.dragX * decay));
    this.vy = Math.max(-2400, Math.min(2400, this.dragY * decay));
  }
  zoomBetween(from: Point, to: Point, factor: number, pinch: boolean) {
    this.gliding = false;
    const next = Math.max(0.45, Math.min(2, this.targetZoom * factor));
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
    const speed = 680 / Math.max(1, Math.hypot(dx, dy));
    dx *= speed;
    dy *= speed;
    // Integrate the exponential velocity curve over the frame, including release.
    const rate = this.keys.size ? 12 : reducedMotion ? 28 : 6;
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
