import { Container, Rectangle, Sprite, Texture, type Spritesheet } from 'pixi.js';
import { ROAD_DIRECTIONS, TILE_H, TILE_W } from '@meridian/sim-core';

export function fogFrame(wrappedX: number, y: number) {
  const hash = (Math.imul(wrappedX, 73856093) ^ Math.imul(y, 19349663)) >>> 0;
  const roll = hash % 100;
  return roll < 65 ? (roll % 2 ? 3 : 0) : [1, 2, 4, 5][roll % 4]!;
}

export function roadMask(x: number, y: number, hasRoad: (x: number, y: number) => boolean) {
  let mask = 0;
  for (let i = 0; i < 4; i++) {
    const [dx, dy] = ROAD_DIRECTIONS[2 * i]!;
    if (hasRoad(x + dx, y + dy)) mask |= 1 << i;
  }
  return mask;
}

// The atlas has diagonal strokes and crossings. Its half-strokes meet at the
// center of an elbow or T, and continue to the midpoint of the shared tile edge.
export class RoadArt {
  private readonly halves = new Map<string, Texture>();
  constructor(private readonly sheet: Spritesheet) {}

  draw(mask: number, diagonalLinks: number, alternate: boolean) {
    const layer = new Container();
    const full = (name: string) => {
      const sprite = new Sprite(this.sheet.textures[name + '.png']!);
      sprite.anchor.set(0.5);
      sprite.width = TILE_W * 0.56;
      sprite.height = TILE_H * 0.92;
      layer.addChild(sprite);
    };
    const arm = (dir: number, frame: string, end = false) => {
      const tex = this.sheet.textures[frame + '.png']!;
      const left = end && frame === 'road_end_se';
      let half = this.halves.get(frame);
      if (!half) {
        const f = tex.frame;
        half = new Texture({
          source: tex.source,
          frame: new Rectangle(f.x + (left ? 0 : f.width / 2), f.y, f.width / 2, f.height),
        });
        this.halves.set(frame, half);
      }
      const sprite = new Sprite(half);
      // Pixel centers of the painted tracks in the 276 × 138 source frames.
      const startX = end ? (left ? 36 : 102) : 0;
      const startY = end ? 32 : frame.startsWith('road_curve') ? 55 : 69;
      const finishX = end ? (left ? 138 : 0) : 130;
      const finishY = end ? 71 : frame === 'road_curve_n' ? 30 : 105;
      const [dx, dy] = ROAD_DIRECTIONS[dir]!;
      const x = ((dx - dy) * TILE_W) / 4,
        y = ((dx + dy) * TILE_H) / 4;
      sprite.pivot.set(startX, startY);
      sprite.scale.set(Math.hypot(x, y) / Math.hypot(finishX - startX, finishY - startY));
      sprite.rotation = Math.atan2(y, x) - Math.atan2(finishY - startY, finishX - startX);
      layer.addChild(sprite);
    };
    if (mask === 15) full(alternate ? 'road_cross_alt' : 'road_cross');
    else {
      const straight = (mask & 5) === 5 ? 5 : (mask & 10) === 10 ? 10 : 0;
      if (straight) full(straight === 5 ? 'road_nw_se' : 'road_ne_sw');
      const single = mask !== 0 && (mask & (mask - 1)) === 0 && !diagonalLinks;
      for (let i = 0; i < 4; i++) {
        if (!(mask & ~straight & (1 << i))) continue;
        if (single) arm(i * 2, i % 2 ? 'road_end_sw' : 'road_end_se', true);
        else
          arm(
            i * 2,
            straight || diagonalLinks ? 'road_nw_se' : i % 2 ? 'road_curve_n' : 'road_curve_s',
          );
      }
    }
    // Simulated corner-to-corner connections can also occur on the eight-way grid.
    for (let dir = 1; dir < 8; dir += 2) {
      if (diagonalLinks & (1 << dir)) arm(dir, 'road_nw_se');
    }
    return layer;
  }
}
