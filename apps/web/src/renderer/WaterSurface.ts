import { Container, Matrix, Sprite, Texture, TilingSprite } from 'pixi.js';
import { TILE_H, TILE_W } from '@meridian/sim-core';
import { WATER_SAMPLES } from './TerrainGround.js';
import type { MapViewport } from '../ui/Minimap.js';

// Sparse broken pen strokes. Copies at the margins make the painted swatch repeat seamlessly.
function waveTexture(fine: boolean) {
  const canvas = document.createElement('canvas');
  canvas.width = 384;
  canvas.height = 192;
  const ink = canvas.getContext('2d')!;
  ink.lineCap = 'round';
  for (let i = 0; i < (fine ? 39 : 62); i++) {
    const x = (i * 113 + 27 * Math.sin(i * 2.3)) % 384;
    const y = (i * 53 + 14 * Math.cos(i * 5.1)) % 192;
    const w = (fine ? 7 : 13) + 9 * (1 + Math.sin(i * 3.7));
    for (const dx of [-384, 0, 384]) for (const dy of [-192, 0, 192]) {
      const a = x + dx, b = y + dy;
      ink.beginPath();
      ink.moveTo(a, b);
      ink.bezierCurveTo(a + w * .4, b + 1.6, a + w * .63, b - 2.8, a + w, b - .9);
      ink.strokeStyle = fine ? '#f1f0cc' : '#164f60';
      ink.lineWidth = fine ? 1.2 : 1.5;
      ink.stroke();
      if (!fine) {
        ink.beginPath();
        ink.moveTo(a + w * .17, b - .8);
        ink.quadraticCurveTo(a + w * .45, b - .1, a + w * .73, b - 2.4);
        ink.strokeStyle = '#adcfc1';
        ink.lineWidth = 1;
        ink.stroke();
      }
    }
  }
  return Texture.from(canvas);
}

export class WaterSurface extends Container {
  hasWater = false;
  readonly clip = new Sprite();
  private readonly swell = this.addChild(new TilingSprite({ texture: waveTexture(false) }));
  private readonly glints = this.addChild(new TilingSprite({ texture: waveTexture(true) }));
  private context?: CanvasRenderingContext2D;
  private age = 0;

  constructor() {
    super();
    this.mask = this.clip;
    this.zIndex = -500_000;
    this.eventMode = 'none';
    this.swell.alpha = .35;
    this.glints.tileScale.set(.84, .86);
    this.clip.setFromMatrix(new Matrix(TILE_W / (2 * WATER_SAMPLES), TILE_H / (2 * WATER_SAMPLES),
      -TILE_W / (2 * WATER_SAMPLES), TILE_H / (2 * WATER_SAMPLES), 0, -.2));
  }

  beginMask(cols: number, rows: number) {
    this.hasWater = false;
    const w = cols * WATER_SAMPLES, h = rows * WATER_SAMPLES;
    if (!this.context || this.context.canvas.width !== w || this.context.canvas.height !== h) {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      if (this.context) this.clip.texture.destroy(true);
      this.context = canvas.getContext('2d')!;
      this.context.fillStyle = 'white';
      this.clip.texture = Texture.from(canvas);
    } else this.context.clearRect(0, 0, w, h);
    return this.context;
  }

  tick(dt: number, view: MapViewport) {
    this.age += dt;
    for (const layer of [this.swell, this.glints]) {
      layer.position.set(view.left, view.top);
      layer.setSize(view.width, view.height);
    }
    const t = this.age;
    this.swell.tilePosition.set(-view.left + 4.8 * t, -view.top + 1.45 * t);
    this.glints.tilePosition.set(-view.left + 2.1 * t, -view.top - .8 * t + .9 * Math.sin(t * .45));
    this.glints.alpha = .29 + .07 * Math.sin(t * .52);
  }
}
