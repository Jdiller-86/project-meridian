import { Container, MeshPlane, Sprite, type Spritesheet } from 'pixi.js';
import {
  getTileVisibility,
  ROAD_DIRECTIONS,
  isoToGrid,
  wrapX,
  type GameState,
} from '@meridian/sim-core';
import type { MapViewport } from '../ui/Minimap.js';
import type { RoadArt } from './cartography.js';
import { tradeRoutes } from './tradeRoutes.js';
import { TerrainWildlife } from './TerrainWildlife.js';
import { WhaleBreach } from './WhaleBreach.js';

type Point = { x: number; y: number };
type Puff = { sprite: Sprite; age: number };
const between = (a: number, b: number) => a + Math.random() * (b - a);
const mod = (n: number, period: number) => ((n % period) + period) % period;
const inView = (p: Point, v: MapViewport) =>
  p.x >= v.left && p.y >= v.top && p.x < v.left + v.width && p.y < v.top + v.height;

function pickVisible<T extends Point>(points: T[], view: MapViewport) {
  const candidates = points.filter((p) => inView(p, view));
  return candidates[Math.floor(Math.random() * candidates.length)];
}

// All timers and randomness are cosmetic. The simulation is only read here.
export class AmbientWorldLayer extends Container {
  readonly land: Point[] = [];
  readonly coast: Point[] = [];
  readonly water: Point[] = [];
  readonly deepWater: Point[] = [];
  readonly chimneys: (Point & { tile: Point })[] = [];
  readonly cloudLayer = new Container();
  readonly birdLayer = new Container({eventMode: 'none'});
  readonly terrainWildlife: TerrainWildlife;
  private readonly clouds: MeshPlane[] = [];
  private readonly flock: { bird: Sprite; shadow: Sprite }[] = [];
  private species = 'hawk';
  private flockOrigin = { x: 0, y: 0 };
  private flightDuration = 18;
  private vx = 0;
  private flight = 0;
  private nextFlock = between(6, 12);
  private nextSplash = between(12, 20);
  private splash?: Puff;
  private whale?: WhaleBreach;
  private nextSmoke = 0.4;
  private smoke: (Puff & { tile: Point })[] = [];
  private carts: Sprite[] = [];
  private routes: ReturnType<typeof tradeRoutes> = [];
  private previous?: GameState;
  private age = 0;
  private throttleUntil = 0;

  constructor(
    private readonly cloudSheet: Spritesheet,
    private readonly wildlife: Spritesheet,
  ) {
    super();
    this.terrainWildlife = this.addChild(new TerrainWildlife(wildlife.textures));
    this.cloudLayer.zIndex = 13000;
    this.eventMode = 'none';
  }

  // Draw the visible part of a world-space wind field. Panning neither restarts the
  // wind nor transfers a bank from one edge of the viewport to the other.
  private drawClouds(v: MapViewport) {
    const rowHeight = 470,
      spacing = 970,
      driftY = this.age * 0.8;
    let used = 0;
    for (
      let row = Math.floor((v.top - driftY - 320) / rowHeight);
      row <= Math.ceil((v.top + v.height - driftY + 320) / rowHeight);
      row++
    ) {
      const offset = (mod(row, 2) * spacing) / 2 + this.age * (3.5 + mod(row, 3) * 0.35);
      for (
        let col = Math.ceil((v.left - offset - 700) / spacing);
        col <= Math.floor((v.left + v.width - offset + 700) / spacing);
        col++
      ) {
        const variant = mod(col + 2 * row, 3);
        const texture = this.cloudSheet.textures['cloud_shadow_' + variant + '.png']!;
        let bank = this.clouds[used++];
        if (!bank) {
          bank = new MeshPlane({ texture, verticesX: 8, verticesY: 5 });
          bank.alpha = 0.32;
          bank.blendMode = 'multiply';
          this.clouds.push(this.cloudLayer.addChild(bank));
        }
        if (bank.texture !== texture) bank.texture = texture;
        // Bend different parts of the painted bank on independent, several-minute cycles.
        // Phase belongs to the world cell so a bank keeps its shape when it re-enters view.
        const phase = col * 2.39 + row * 1.73;
        const phaseX = phase + this.age * 0.012;
        const phaseY = -phase + this.age * 0.016;
        const { positions, uvs } = bank.geometry;
        for (let i = 0; i < positions.length; i += 2) {
          const x = uvs[i]! - 0.5;
          const y = uvs[i + 1]! - 0.5;
          positions[i] = x * texture.width + 14 * Math.sin(y * 4.8 + x * 2.2 + phaseX);
          positions[i + 1] = y * texture.height + 9 * Math.sin(x * 6.2 - y * 2.6 + phaseY);
        }
        bank.geometry.getBuffer('aPosition').update();
        const scale = [2.15, 2.55, 2.35][variant]!;
        bank.scale.set(mod(col + row, 2) ? -scale : scale, scale * 0.82);
        bank.position.set(
          col * spacing + offset,
          row * rowHeight + driftY + 47 * Math.sin(col * 2.4 + row),
        );
        bank.visible = true;
      }
    }
    for (let i = used; i < this.clouds.length; i++) this.clouds[i]!.visible = false;
  }
  private sprite(name: string, scale: number, parent: Container = this) {
    const s = new Sprite(this.wildlife.textures[name + '.png']!);
    s.anchor.set(0.5);
    s.scale.set(scale);
    return parent.addChild(s);
  }
  tick(dt: number, overBudget: boolean, v: MapViewport, state: GameState, roads: RoadArt) {
    this.age += dt;
    if (overBudget) this.throttleUntil = this.age + 1;
    const slow = this.age < this.throttleUntil;
    this.drawClouds(v);
    this.terrainWildlife.tick(dt, slow, v);

    if (this.previous !== state) {
      this.previous = state;
      this.routes = tradeRoutes(state);
    }
    const human = state.civs.find((c) => c.isHuman)!;
    const visible = (x: number, y: number) =>
      y >= 0 &&
      y < state.map.height &&
      getTileVisibility(human, x, y, state.map.width) === 'VISIBLE';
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
          this.flock.push({ shadow, bird: this.sprite(name, 0.18, this.birdLayer) });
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
      const deep = pickVisible(this.deepWater, v);
      const p = deep && Math.random() < .5 ? deep : pickVisible(this.water, v);
      if (p && p === deep) {
        this.whale = this.addChild(new WhaleBreach(this.wildlife.textures['whale_breach.png']!));
        this.whale.position.copyFrom(p);
      } else if (p) {
        const sprite = this.sprite('dolphin_leap', 0.4);
        sprite.position.copyFrom(p);
        this.splash = { sprite, age: 0 };
      }
      this.nextSplash = p ? (slow ? between(17, 20) : between(12, 20)) : 1;
    }
    if (this.whale) {
      this.whale.visible = visiblePoint(this.whale.position);
      if (this.whale.tick(dt) || !this.deepWater.some(p => p.x === this.whale!.x && p.y === this.whale!.y)) {
        this.whale.destroy({ children: true });
        this.whale = undefined;
      }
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
        this.smoke.push({ sprite, age: 0, tile: p.tile });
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
      const dx = wrapX(b.x - a.x + 1, state.map.width) - 1;
      const dy = b.y - a.y;
      const dirIndex = ROAD_DIRECTIONS.findIndex(([x, y]) => x === dx && y === dy);
      const tile = f < .5 ? a : b;
      const p = roads.pointOnArm(tile.y * state.map.width + tile.x,
        f < .5 ? dirIndex : (dirIndex + 4) % 8, Math.abs(2 * f - 1));
      if (!p || !inView(p, v)) continue;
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
