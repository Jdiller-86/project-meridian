import { Container, Sprite, type Spritesheet } from 'pixi.js';
import {
  getTileVisibility,
  gridToIso,
  isoToGrid,
  TILE_H,
  TILE_W,
  wrapX,
  type GameState,
} from '@meridian/sim-core';
import type { MapViewport } from '../ui/Minimap.js';
import { tradeRoutes } from './tradeRoutes.js';

type Point = { x: number; y: number };
type Puff = { sprite: Sprite; age: number };
const between = (a: number, b: number) => a + Math.random() * (b - a);
const mod = (n: number, period: number) => ((n % period) + period) % period;
const inView = (p: Point, v: MapViewport) =>
  p.x >= v.left && p.y >= v.top && p.x < v.left + v.width && p.y < v.top + v.height;

function pickVisible(points: Point[], view: MapViewport) {
  const candidates = points.filter((p) => inView(p, view));
  return candidates[Math.floor(Math.random() * candidates.length)];
}

// All timers and randomness are cosmetic. The simulation is only read here.
export class AmbientWorldLayer extends Container {
  readonly land: Point[] = [];
  readonly coast: Point[] = [];
  readonly water: Point[] = [];
  readonly chimneys: Point[] = [];
  readonly cloudLayer = new Container();
  private readonly clouds: Sprite[] = [];
  private cloudPositionsReady = false;
  private readonly flock: { bird: Sprite; shadow: Sprite }[] = [];
  private species = 'hawk';
  private flockOrigin = { x: 0, y: 0 };
  private flightDuration = 18;
  private vx = 0;
  private flight = 0;
  private nextFlock = between(6, 12);
  private nextSplash = between(12, 20);
  private splash?: Puff;
  private nextSmoke = 0.4;
  private smoke: (Puff & { tile: Point })[] = [];
  private carts: Sprite[] = [];
  private routes: ReturnType<typeof tradeRoutes> = [];
  private previous?: GameState;
  private age = 0;
  private throttleUntil = 0;

  constructor(
    cloudSheet: Spritesheet,
    private readonly wildlife: Spritesheet,
  ) {
    super();
    this.cloudLayer.zIndex = -907000;
    this.eventMode = 'none';
    for (let i = 0; i < 20; i++) {
      const sprite = new Sprite(cloudSheet.textures['cloud_shadow_' + (i % 3) + '.png']!);
      sprite.anchor.set(0.5);
      // Keep the scalloped outline visible within a few tiles. Smaller
      // detached shadows leave sunlit gaps between the larger cloud banks.
      const scale = i % 5 === 0 ? between(0.64, 0.9) : between(1.12, 1.52);
      sprite.scale.set(i % 2 ? -scale : scale, scale * 0.76);
      sprite.alpha = i % 5 === 0 ? 0.37 : 0.52;
      sprite.blendMode = 'multiply';
      this.clouds.push(this.cloudLayer.addChild(sprite));
    }
  }
  private sprite(name: string, scale: number) {
    const s = new Sprite(this.wildlife.textures[name + '.png']!);
    s.anchor.set(0.5);
    s.scale.set(scale);
    return this.addChild(s);
  }
  tick(dt: number, overBudget: boolean, v: MapViewport, state: GameState) {
    this.age += dt;
    if (overBudget) this.throttleUntil = this.age + 1;
    const slow = this.age < this.throttleUntil;
    for (const [i, c] of this.clouds.entries()) {
      const row = Math.floor(i / 5);
      // Wrap each bank beyond the screen edge. Shared periods keep neighboring
      // silhouettes spaced apart as the wind carries them across the map.
      const width = v.width + 780,
        height = v.height + 300;
      const left = v.left - 390,
        top = v.top - 150;
      if (!this.cloudPositionsReady) {
        c.position.set(
          left + width * mod(((i % 5) + 0.5 + row * 0.43) / 5, 1),
          top + (height * (row + 0.61 + 0.27 * Math.sin(i * 2.4))) / 4,
        );
      }
      c.position.set(
        left + mod(c.x + dt * (18 + row * 2) - left, width),
        top + mod(c.y + dt * 4 - top, height),
      );
    }
    this.cloudPositionsReady = true;

    if (this.previous !== state) {
      this.previous = state;
      this.routes = tradeRoutes(state);
    }
    const human = state.civs.find((c) => c.isHuman)!;
    const visible = (x: number, y: number) =>
      y >= 0 &&
      y < state.map.height &&
      getTileVisibility(human, wrapX(x, state.map.width), y, state.map.width) === 'VISIBLE';
    const visiblePoint = (p: Point) => {
      const tile = isoToGrid(p.x, p.y);
      return inView(p, v) && visible(tile.x, tile.y);
    };

    if (!this.flock.length) this.nextFlock -= dt;
    if (this.nextFlock <= 0 && !this.flock.length) {
      const land = pickVisible(this.land, v),
        coast = pickVisible(this.coast, v);
      const origin = land && coast ? (Math.random() < 0.5 ? land : coast) : (land ?? coast);
      if (origin) {
        this.flightDuration = between(16, 22);
        const direction = Math.random() < 0.5 ? -1 : 1;
        this.vx = (direction * (v.width + 96)) / this.flightDuration;
        this.flockOrigin = {
          x: direction > 0 ? v.left - 24 : v.left + v.width + 24,
          y: Math.max(v.top + 48, Math.min(v.top + v.height - 36, origin.y)),
        };
        this.species = origin === coast ? 'gull' : 'hawk';
        this.flight = 0;
        const count = slow ? 3 : Math.floor(between(3, 6));
        for (let i = 0; i < count; i++) {
          const name = 'bird_' + this.species + '_0';
          const shadow = this.sprite(name, 0.15);
          shadow.tint = 0x423e50;
          shadow.blendMode = 'multiply';
          this.flock.push({ shadow, bird: this.sprite(name, 0.18) });
        }
      }
      this.nextFlock = origin ? between(6, 12) : 1;
    }
    this.flight += dt;
    if (this.flight >= this.flightDuration) {
      for (const { bird, shadow } of this.flock) {
        bird.destroy();
        shadow.destroy();
      }
      this.flock.length = 0;
    }
    for (const [i, { bird, shadow }] of this.flock.entries()) {
      const rank = Math.ceil(i / 2),
        side = i % 2 ? -1 : 1;
      const x = this.flockOrigin.x + this.flight * this.vx - rank * 13 * Math.sign(this.vx);
      const y = this.flockOrigin.y + 6 * Math.sin(this.flight * 0.32) + rank * side * 8;
      bird.texture = shadow.texture =
        this.wildlife.textures[
          'bird_' + this.species + '_' + (Math.floor(this.flight * 5 + i * 0.35) % 2) + '.png'
        ]!;
      bird.scale.x = -Math.sign(this.vx) * Math.abs(bird.scale.y);
      shadow.scale.x = -Math.sign(this.vx) * Math.abs(shadow.scale.y);
      bird.position.set(x, y - 24);
      shadow.position.set(x + 4, y);
      bird.alpha = Math.min(1, this.flight / 1.5, (this.flightDuration - this.flight) / 1.5);
      shadow.alpha = 0.18 * bird.alpha;
      bird.visible = inView(bird.position, v);
      shadow.visible = visiblePoint(shadow.position);
    }

    this.nextSplash -= dt;
    if (this.nextSplash <= 0) {
      const p = pickVisible(this.water, v);
      if (p) {
        const sprite = this.sprite(Math.random() < 0.5 ? 'whale_breach' : 'dolphin_leap', 0.4);
        sprite.position.copyFrom(p);
        this.splash = { sprite, age: 0 };
      }
      this.nextSplash = p ? (slow ? between(17, 20) : between(12, 20)) : 1;
    }
    if (this.splash) {
      const splash = this.splash,
        s = splash.sprite;
      const phase = Math.min(1, (splash.age += dt) / 2.3);
      const crest = Math.sin(phase * Math.PI);
      s.scale.set(0.22 + 0.18 * crest);
      s.alpha = crest;
      s.visible = visiblePoint(s.position);
      if (phase === 1) {
        s.destroy();
        this.splash = undefined;
      }
    }

    this.nextSmoke -= dt;
    if (this.nextSmoke <= 0) {
      const p = pickVisible(this.chimneys, v);
      if (p && this.smoke.length < (slow ? 2 : 7)) {
        const sprite = this.sprite('smoke_puff', 0.09);
        sprite.position.copyFrom(p);
        this.smoke.push({ sprite, age: 0, tile: isoToGrid(p.x - 8, p.y + 34) });
      }
      this.nextSmoke = slow ? 1.5 : 0.55;
    }
    for (let i = this.smoke.length - 1; i >= 0; i--) {
      const puff = this.smoke[i]!,
        s = puff.sprite;
      const phase = Math.min(1, (puff.age += dt) / 2.1);
      s.visible = visible(puff.tile.x, puff.tile.y);
      s.x += dt * 4;
      s.y -= dt * 12;
      s.alpha = 0.55 * Math.sin(phase * Math.PI);
      s.scale.set(0.07 + phase * 0.12);
      if (phase === 1) {
        s.destroy();
        this.smoke.splice(i, 1);
      }
    }

    // Choose the nearest world copy and suppress carts on concealed road segments.
    const { width } = state.map;
    const cameraX = (v.left + v.width / 2) / TILE_W + (v.top + v.height / 2) / TILE_H - 0.5;
    let used = 0;
    for (const [i, path] of this.routes.entries()) {
      const last = path.length - 1;
      const loop = mod(this.age * 0.28 + i * 0.73, 2 * last);
      const t = loop < last ? loop : 2 * last - loop;
      const step = Math.min(last - 1, Math.floor(t)),
        f = t - step;
      const a = path[step]!,
        b = path[step + 1]!;
      if (!visible(a.x, a.y) || !visible(b.x, b.y)) continue;
      const dx = wrapX(b.x - a.x + width / 2, width) - width / 2;
      const gx = a.x + dx * f,
        gy = a.y + (b.y - a.y) * f;
      const { sx, sy } = gridToIso(gx + Math.round((cameraX - gx) / width) * width, gy);
      const p = { x: sx, y: sy + TILE_H / 2 };
      if (!inView(p, v)) continue;
      const cart = this.carts[used] ?? (this.carts[used] = this.sprite('trade_cart_ne', 0.23));
      const dir = loop < last ? 1 : -1;
      const right = (dx - (b.y - a.y)) * dir >= 0;
      cart.texture = this.wildlife.textures[right ? 'trade_cart_ne.png' : 'trade_cart_nw.png']!;
      cart.anchor.set(0.5, 0.76);
      cart.position.copyFrom(p);
      cart.visible = true;
      if (++used >= (slow ? 1 : 4)) break;
    }
    for (let i = used; i < this.carts.length; i++) this.carts[i]!.visible = false;
  }
}
