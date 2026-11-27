import { Container, Graphics, Sprite, type Texture } from 'pixi.js';

export class WhaleBreach extends Container {
  private readonly wake = this.addChild(new Graphics());
  private readonly body: Sprite;
  private readonly spray = new Graphics();
  private age = 0;

  constructor(texture: Texture) {
    super();
    this.body = this.addChild(new Sprite(texture));
    this.body.anchor.set(.5);
    this.body.scale.set(.48);
    const surface = this.addChild(new Graphics());
    surface.moveTo(-52, -65).lineTo(52, -65).lineTo(52, 1)
      .bezierCurveTo(25, -1, 10, 2, -6, 0).quadraticCurveTo(-32, -2, -52, 1).closePath().fill(0xffffff);
    this.body.mask = surface;
    this.addChild(this.spray);
    this.scale.x = Math.random() < .5 ? -1 : 1;
    this.eventMode = 'none';
    this.tick(0);
  }

  tick(dt: number) {
    this.age += dt;
    const jump = Math.min(1, Math.max(0, (this.age - .65) / 2.65));
    this.body.position.set(-9 + 18 * jump, 22 - 39 * Math.sin(Math.PI * jump));
    this.body.rotation = -.80 + 1.36 * jump;
    this.wake.clear();
    for (const [start, x, size] of [[0, -10, 21], [.38, -10, 16], [2.65, 10, 27], [3.05, 10, 23]] as const) {
      const t = (this.age - start) / 2.65;
      if (t < 0 || t >= 1) continue;
      const radius = 4 + size * t;
      const alpha = Math.sin(Math.PI * t);
      this.wake.moveTo(x - radius, 0).quadraticCurveTo(x - radius * .7, radius * .46, x + radius * .52, radius * .18)
        .stroke({ color: 0xc4e1d6, width: 1.35, alpha: alpha * .84 });
      this.wake.moveTo(x + radius, -1).quadraticCurveTo(x + radius * .65, -radius * .4, x - radius * .45, -radius * .14)
        .stroke({ color: 0x244f58, width: 1, alpha: alpha * .60 });
    }
    this.spray.clear();
    const splash = (this.age - 2.65) / 1.10;
    if (splash > 0 && splash < 1) {
      for (let i = 0; i < 8; i++) {
        const x = 9 + (i - 3.5) * (1 + 4.3 * splash);
        const y = -Math.sin(Math.PI * splash) * (4 + (i * 7 % 11));
        this.spray.ellipse(x, y, .85, 1.6).fill({ color: 0xe0ece0, alpha: Math.sin(Math.PI * splash) });
      }
    }
    return this.age >= 5.7;
  }
}
