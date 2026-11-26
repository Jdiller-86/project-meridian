import { Container, Graphics, Sprite, Texture } from 'pixi.js';

type Point = { x: number; y: number };

// All positions are in world space. Cosmetic variation never consumes the simulation RNG.
export class Atmosphere extends Container {
  private readonly clouds: Sprite[] = [];
  private readonly ink = new Graphics();
  readonly habitats: Point[] = [];
  readonly water: Point[] = [];
  private age = 0;
  private nextFlock = 8 + Math.random() * 6;
  private flock?: { origin: Point; born: number; count: number };
  private glint?: { origin: Point; born: number };
  private nextGlint = 1;
  constructor() {
    super();
    this.eventMode = 'none';
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 144;
    const ctx = canvas.getContext('2d')!;
    for (const [x, y, r] of [
      [72, 78, 51],
      [119, 61, 59],
      [164, 78, 62],
      [198, 71, 39],
    ] as const) {
      const shade = ctx.createRadialGradient(x, y, 0, x, y, r);
      shade.addColorStop(0, 'rgba(38,35,72,.95)');
      shade.addColorStop(0.55, 'rgba(38,35,72,.66)');
      shade.addColorStop(1, 'rgba(38,35,72,0)');
      ctx.fillStyle = shade;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    const texture = Texture.from(canvas);
    for (let i = 0; i < 4; i++) {
      const shadow = new Sprite(texture);
      shadow.anchor.set(0.5);
      shadow.scale.set(1.5 + i * 0.17);
      shadow.alpha = 0.13;
      shadow.blendMode = 'multiply';
      this.addChild(shadow);
      this.clouds.push(shadow);
    }
    this.addChild(this.ink);
  }
  tick(dt: number, slow: boolean, left: number, top: number, width: number, height: number) {
    this.age += dt / 1000;
    this.clouds.forEach((c, i) => {
      const span = width + c.width;
      const phase = i * 0.271;
      const wrap = (n: number, size: number) => ((n % size) + size) % size;
      c.position.set(
        left + wrap(phase * span + this.age * (5 + i) - left, span) - c.width / 2,
        top +
          wrap((0.22 + i * 0.314) * (height + c.height) + this.age * 2 - top, height + c.height) -
          c.height / 2,
      );
    });
    const pick = (points: Point[]) => points[Math.floor(Math.random() * points.length)];
    if (this.age >= this.nextFlock) {
      const origin = pick(this.habitats);
      if (origin)
        this.flock = {
          origin,
          born: this.age,
          count: slow ? 3 : 3 + Math.floor(Math.random() * 3),
        };
      this.nextFlock = this.age + 8 + Math.random() * 6;
    }
    this.ink.clear();
    if (this.flock) {
      const t = this.age - this.flock.born;
      if (t > 6) this.flock = undefined;
      else {
        for (let i = 0; i < this.flock.count; i++) {
          const x = this.flock.origin.x + t * 23 - i * 10,
            y = this.flock.origin.y - t * 7 - 25 + (i % 2 ? 1 : -1) * i * 3;
          const flap = 1.8 + Math.sin(t * 6 + i) * 2;
          this.ink
            .moveTo(x - 3.8, y - flap)
            .lineTo(x, y)
            .lineTo(x + 3.8, y - flap);
        }
        this.ink.stroke({ color: 0x393141, width: 1.4, alpha: Math.min(1, t, 6 - t) * 0.8 });
      }
    }
    if (this.age >= this.nextGlint) {
      const origin = pick(this.water);
      if (origin) this.glint = { origin, born: this.age };
      this.nextGlint = this.age + (slow ? 4 : 1.8);
    }
    if (this.glint) {
      const t = this.age - this.glint.born;
      if (t > 1.2) this.glint = undefined;
      else {
        const { x, y } = this.glint.origin;
        this.ink
          .moveTo(x - 5 + t, y)
          .quadraticCurveTo(x, y + 1, x + 6 + t, y - 1)
          .stroke({ color: 0xffedc6, width: 1.5, alpha: 0.6 * Math.sin((t / 1.2) * Math.PI) });
      }
    }
  }
}
