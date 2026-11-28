import { Assets, Container, Graphics, Sprite, Text, type Renderer, type Texture } from 'pixi.js';
import type { tileYields } from '@meridian/sim-core';

type Yields = ReturnType<typeof tileYields>;

const iconSize = 14;
// Each kind occupies its own cluster. Three pips form a triangle around the same midline.
const layouts = [
  [[0, 0]],
  [[0, 0], [14, 0]],
  [[7, -6], [0, 6], [14, 6]],
] as const;

export class TileYieldOverlay extends Graphics {
  private readonly stamps = new Map<string, Texture>();

  private constructor(private renderer: Renderer, private icons: Texture[]) {
    super();
    this.visible = false;
    this.zIndex = 16000;
  }

  static async load(renderer: Renderer) {
    const icons = await Promise.all(['food', 'production', 'trade'].map(name =>
      Assets.load<Texture>('/assets/ui/yields/' + name + '.webp')));
    return new TileYieldOverlay(renderer, icons);
  }

  drawTile({food, prod, trade}: Yields, x: number, y: number, maxWidth: number) {
    if (!food && !prod && !trade) return;
    const key = [food, prod, trade].join('/');
    let stamp = this.stamps.get(key);
    if (!stamp) {
      // Rasterize each distinct combination once for all surveyed tiles.
      const strip = new Container();
      let left = 0;
      for (const [i, amount] of [food, prod, trade].entries()) {
        if (!amount) continue;
        const layout = amount === 2 ? layouts[1] : amount === 3 ? layouts[2] : layouts[0];
        for (const [dx, dy] of layout) {
          const shadow = strip.addChild(new Sprite(this.icons[i]!));
          shadow.setSize(iconSize, iconSize);
          shadow.position.set(left + dx + 0.5, dy + 1);
          shadow.tint = 0x332a1e;
          shadow.alpha = .65;
          const icon = strip.addChild(new Sprite(this.icons[i]!));
          icon.setSize(iconSize, iconSize);
          icon.position.set(left + dx, dy);
        }
        left += layout.length === 1 ? iconSize : 2 * iconSize;
        if (amount > 3) {
          const count = strip.addChild(new Text({text: String(amount), resolution: 3,
            style: {fontFamily: 'Source Sans 3 Variable', fontSize: 12, fontWeight: 'bold',
              fill: 0xfff4da, stroke: {color: 0x3c3021, width: 3, join: 'round'}}}));
          count.anchor.set(0, 0.5);
          count.position.set(left, iconSize / 2);
          left = Math.ceil(count.x + count.width);
        }
        left += 6;
      }
      stamp = this.renderer.generateTexture({target: strip, resolution: 3, antialias: true});
      this.stamps.set(key, stamp);
      strip.destroy({children: true});
    }
    const width = Math.min(maxWidth, stamp.width);
    const height = stamp.height * width / stamp.width;
    this.texture(stamp, 0xffffff, x - width / 2, y - height / 2, width, height);
  }
}
