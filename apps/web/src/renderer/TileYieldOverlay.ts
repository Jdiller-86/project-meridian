import { Assets, Container, Graphics, Sprite, Text, type Renderer, type Texture } from 'pixi.js';
import type { tileYields } from '@meridian/sim-core';

type Yields = ReturnType<typeof tileYields>;

export class TileYieldOverlay extends Graphics {
  private readonly stamps = new Map<string, Texture>();

  private constructor(private renderer: Renderer, private icons: Texture[]) {
    super();
    this.visible = false;
    this.zIndex = 18000;
  }

  static async load(renderer: Renderer) {
    const icons = await Promise.all(['food', 'production', 'trade'].map(name =>
      Assets.load<Texture>('/assets/ui/yields/' + name + '.webp')));
    return new TileYieldOverlay(renderer, icons);
  }

  drawTile({food, prod, trade}: Yields, x: number, y: number) {
    if (!food && !prod && !trade) return;
    const key = [food, prod, trade].join('/');
    let stamp = this.stamps.get(key);
    if (!stamp) {
      // Nearby tiles share a handful of yield combinations. Rasterize the type
      // and paintings once per combination, then reuse that strip across the map.
      const strip = new Container();
      let left = 0;
      for (const [i, amount] of [food, prod, trade].entries()) {
        if (!amount) continue;
        const copies = amount <= 3 ? amount : 1;
        for (let j = 0; j < copies; j++) {
          const shadow = strip.addChild(new Sprite(this.icons[i]!));
          shadow.setSize(17, 17);
          shadow.position.set(left + 1, 1.5);
          shadow.tint = 0x332a1e;
          shadow.alpha = .82;
          const icon = strip.addChild(new Sprite(this.icons[i]!));
          icon.setSize(17, 17);
          icon.x = left;
          left += j + 1 < copies ? 10 : 17;
        }
        if (amount > 3) {
          const count = strip.addChild(new Text({text: String(amount), resolution: 3,
            style: {fontFamily: 'Source Sans 3 Variable', fontSize: 14, fontWeight: 'bold',
              fill: 0xfff4da, stroke: {color: 0x3c3021, width: 3, join: 'round'}}}));
          count.position.set(left - 3, 0);
          left = Math.ceil(count.x + count.width);
        }
        left += 2;
      }
      stamp = this.renderer.generateTexture({target: strip, resolution: 3, antialias: true});
      this.stamps.set(key, stamp);
      strip.destroy({children: true});
    }
    const width = Math.min(80, stamp.width);
    const height = stamp.height * width / stamp.width;
    this.texture(stamp, 0xffffff, x - width / 2, y - height / 2, width, height);
  }
}
