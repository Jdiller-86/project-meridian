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

// Each cardinal junction reaches the shared tile edges. Diagonal links reuse
// a half-stroke from the same painted atlas.
export class RoadArt {
  private readonly diagonal: Texture;
  constructor(private readonly sheet: Spritesheet) {
    const stroke = sheet.textures['road_nw_se.png']!;
    const f = stroke.frame;
    this.diagonal = new Texture({
      source: stroke.source,
      frame: new Rectangle(f.x + f.width / 2, f.y, f.width / 2, f.height),
    });
  }

  draw(mask: number, diagonalLinks: number, alternate: boolean) {
    const layer = new Container();
    if (mask) {
      const frame = mask === 15 && alternate ? 16 : mask;
      const sprite = new Sprite(this.sheet.textures['tile_' + frame + '.png']!);
      sprite.anchor.set(0.5);
      sprite.width = TILE_W * 1.06;
      sprite.height = TILE_H * 1.06;
      layer.addChild(sprite);
    }
    // Explicit corner-to-corner connections meet at the tile vertex on the eight-way grid.
    for (let dir = 1; dir < 8; dir += 2) {
      if (!(diagonalLinks & (1 << dir))) continue;
      const [dx, dy] = ROAD_DIRECTIONS[dir]!;
      const x = ((dx - dy) * TILE_W) / 4,
        y = ((dx + dy) * TILE_H) / 4;
      const sprite = new Sprite(this.diagonal);
      sprite.pivot.set(0, 69);
      sprite.scale.set(Math.hypot(x, y) / Math.hypot(130, 36));
      sprite.rotation = Math.atan2(y, x) - Math.atan2(36, 130);
      layer.addChild(sprite);
    }
    return layer;
  }
}
