import { Container, Graphics, GraphicsPath, Matrix, type Texture } from 'pixi.js';
import {
  getTileIndex,
  ROAD_DIRECTIONS,
  TILE_H,
  TILE_W,
  type GameState,
} from '@meridian/sim-core';

export function tileArtHash(x: number, y: number, seed: number): number {
  let hash = Math.imul(x ^ seed, 0x85ebca6b) ^ Math.imul(y, 0xc2b2ae35);
  hash = Math.imul(hash ^ (hash >>> 16), 0x7feb352d);
  return (hash ^ (hash >>> 15)) >>> 0;
}

// Prefer a different painting from adjacent tiles of the same biome. Assign
// variants across the whole wrapped map so panning never changes the artwork.
export function terrainVariants({ map, seed }: GameState) {
  const variants = new Uint8Array(map.tiles.length);
  for (const [i, tile] of map.tiles.entries()) {
    if (tile.terrain !== 'forest' && tile.terrain !== 'hills' && tile.terrain !== 'mountain') continue;
    const counts = [0, 0, 0, 0, 0, 0];
    for (let dy = -2; dy <= 0; dy++) {
      if (tile.y + dy < 0) continue;
      for (let dx = -2; dx <= 2; dx++) {
        const j = getTileIndex(tile.x + dx, tile.y + dy, map.width);
        if (j >= i || map.tiles[j]!.terrain !== tile.terrain) continue;
        // Favor a different silhouette most strongly at a shared edge.
        const distance = Math.abs(dx) + Math.abs(dy);
        const variant = variants[j]!;
        counts[variant] = counts[variant]! + (distance === 1 ? 8 : distance === 2 ? 3 : 1);
      }
    }
    // Break up bands of repeating profiles on long valleys and wooded ridges.
    const first = tileArtHash(tile.x, tile.y, seed) % counts.length;
    let best = first;
    for (let step = 1; step < counts.length; step++) {
      const variant = (first + step) % counts.length;
      if (counts[variant]! < counts[best]!) best = variant;
    }
    variants[i] = best;
  }
  return variants;
}

const exits = ROAD_DIRECTIONS.map(([dx, dy]) => ({
  x: (dx - dy) * TILE_W / 4, y: (dx + dy) * TILE_H / 4,
}));

function cubic(start: number, control1: number, control2: number, end: number, t: number) {
  const u = 1 - t;
  return u ** 3 * start + 3 * u * u * t * control1 + 3 * u * t * t * control2 + t ** 3 * end;
}
// Pick opposite shoulders with clearance from every visible arm of the junction.
// Coordinates are relative to the tile center, in the same projection as RoadArt.
export function roadShoulder(links: number, variant: number) {
  const candidates = [[25, 0], [15, -6], [0, -12], [-15, -6]] as const;
  let best = { x: 0, y: 0 }, bestGap = -1;
  for (let n = 0; n < candidates.length; n++) {
    const [x, y] = candidates[(n + variant) % candidates.length]!;
    let gap = Infinity;
    for (const [i, e] of exits.entries()) {
      if (links & (1 << i)) gap = Math.min(gap, Math.abs(x * e.y - y * e.x) / Math.hypot(e.x, e.y));
    }
    if (gap > bestGap) {
      bestGap = gap;
      best = { x, y };
    }
  }
  return best;
}

// Ink the verges of the whole network first, then paint all the roadbeds.
// Shared endpoints have the same position and tangent on both tiles.
export class RoadArt extends Container {
  // The cart wheels and the painted ruts use the same curve from tile edge to hub.
  private readonly armPoints = new Map<number, (t: number) => { x: number; y: number }>();
  pointOnArm(tile: number, dir: number, t: number) {
    return this.armPoints.get(tile * 8 + dir)?.(t);
  }

  private readonly verges = this.addChild(new Graphics());
  private readonly beds = this.addChild(new Graphics());
  private readonly ruts = this.addChild(new Graphics());
  private readonly paperScale = new Matrix().scale(0.42, 0.42);

  constructor(private readonly pigment: Texture) {
    super();
    this.zIndex = -400_000;
    this.eventMode = 'none';
  }

  clear() {
    this.armPoints.clear();
    this.verges.clear();
    this.beds.clear();
    this.ruts.clear();
  }

  draw(tile: number, cx: number, cy: number, links: number, bendX: number, bendY: number, explored: boolean, rail: boolean) {
    const arms = [...exits.entries()].filter(([dir]) => links & (1 << dir));
    const hubX = cx + bendX, hubY = cy + bendY;
    const path = new GraphicsPath();
    for (const [i, [dir, e]] of arms.entries()) {
      // For a two-arm bend, ease through the hub along their common tangent.
      const other = arms.length === 2 ? arms[1 - i]?.[1] : undefined;
      const tx = other ? (e.x - other.x) * .16 : e.x * .32;
      const ty = other ? (e.y - other.y) * .16 : e.y * .32;
      const point = (t: number) => ({
        x: cx + cubic(e.x, .66 * e.x, bendX + tx, bendX, t),
        y: cy + cubic(e.y, .66 * e.y, bendY + ty, bendY, t),
      });
      this.armPoints.set(tile * 8 + dir, point);
      path.moveTo(cx + e.x, cy + e.y).bezierCurveTo(
        cx + .66 * e.x, cy + .66 * e.y, hubX + tx, hubY + ty, hubX, hubY,
      );
      if (rail) {
        // Follow the local tangent so sleepers stay square to the rails through bends.
        const samples = Math.ceil(Math.hypot(e.x,e.y) / 4);
        const left = new GraphicsPath(), right = new GraphicsPath(), sleepers = new GraphicsPath();
        for (let k = 0; k <= samples; k++) {
          const t = k/samples, p = point(t), ahead = point(t+.002);
          const dx = ahead.x-p.x, dy = ahead.y-p.y, len = Math.hypot(dx,dy);
          const nx = -dy/len, ny = dx/len;
          if (k % 2 === 1) sleepers.moveTo(p.x-2.8*nx,p.y-2.8*ny).lineTo(p.x+2.8*nx,p.y+2.8*ny);
          if (k === 0) {
            left.moveTo(p.x-1.6*nx,p.y-1.6*ny);
            right.moveTo(p.x+1.6*nx,p.y+1.6*ny);
          } else {
            left.lineTo(p.x-1.6*nx,p.y-1.6*ny);
            right.lineTo(p.x+1.6*nx,p.y+1.6*ny);
          }
        }
        this.ruts.path(sleepers).stroke({width:1.05,color:0x745b42,alpha:.88});
        this.ruts.path(left).path(right).stroke({width:.85,color:explored ? 0x615b52 : 0x4b5254});
        continue;
      }
      // Short, broken pencil ruts follow the approach and stop before the fork.
      // Evaluate the same cubic as the roadbed so the pen never cuts a corner.
      for (const side of [-1, 1]) {
        const normal = side * 1.05 / Math.hypot(e.x, e.y);
        for (let k = 0; k <= 3; k++) {
          const t = (side < 0 ? .09 : .28) + k * .11;
          const center = point(t);
          const x = center.x - normal * e.y, y = center.y + normal * e.x;
          if (k === 0) this.ruts.moveTo(x, y);
          else this.ruts.lineTo(x, y);
        }
      }
    }
    this.verges.path(path).stroke({ width: 5.4, color: explored ? 0x85745a : 0xa0875c, cap: 'round' });
    this.beds.path(path).stroke({
      width: 4.1, texture: this.pigment, textureSpace: 'global', matrix: this.paperScale,
      color: rail ? 0x9caeb9 : explored ? 0xc7b99e : 0xe3d8bf, cap: 'round',
    });
    if (!rail) this.ruts.stroke({ width: .58, color: 0x846440, alpha: .47, cap: 'round' });
    return arms.length;
  }
}
