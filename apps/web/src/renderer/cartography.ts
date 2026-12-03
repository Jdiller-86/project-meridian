import { Container, Graphics, GraphicsPath, Matrix, type Texture } from 'pixi.js';
import {
  getTileIndex,
  RIVER_EDGES,
  ROAD_DIRECTIONS,
  TILE_H,
  TILE_W,
  type GameState,
  type TerrainType,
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

const fieldBanks = [[-32, 0], [32, 0], [0, -17], [0, 17], [-20, -9], [20, 9], [-20, 9], [20, -9]] as const;

// Transparent earth washes pick up the underlying watercolor and its paper grain.
const railEarth: Record<TerrainType, number> = {
  grassland: 0x969364, plains: 0xb8a16e, forest: 0x837e5d, hills: 0x9a8b6c,
  mountain: 0x928875, tundra: 0xa8a599, desert: 0xc5a376, coast: 0xa39979, ocean: 0xa39979,
};

// Ink the verges of the whole network first, then paint all the roadbeds.
// Shared endpoints have the same position and tangent on both tiles.
export class RoadArt extends Container {
  // The cart wheels and the painted ruts use the same curve from tile edge to hub.
  private readonly armPoints = new Map<number, (t: number) => { x: number; y: number }>();
  pointOnArm(tile: number, dir: number, t: number) {
    return this.armPoints.get(tile * 8 + dir)?.(t);
  }
  // Fit the painted centers of the crop rows and their resource to the open ground.
  fieldPlots(tile: number, cx: number, cy: number) {
    const plots = fieldBanks.map(([x, y]) => ({ x, y, gap: Infinity }));
    for (let dir = 0; dir < 8; dir++) {
      const arm = this.armPoints.get(tile * 8 + dir);
      if (!arm) continue;
      for (let step = 0; step <= 8; step++) {
        const p = arm(step / 8);
        for (const plot of plots) {
          const dx = plot.x - (p.x - cx), dy = plot.y - (p.y - cy);
          plot.gap = Math.min(plot.gap, dx * dx + 3 * dy * dy);
        }
      }
    }
    plots.sort((a, b) => b.gap - a.gap);
    const field = plots[0]!;
    const resource = plots.find(p => p.x * field.x + 3 * p.y * field.y < 0)!;
    return { field, resource };
  }

  private readonly verges = this.addChild(new Graphics());
  private readonly beds = this.addChild(new Graphics());
  private readonly ruts = this.addChild(new Graphics());
  private readonly iron = this.addChild(new Graphics());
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
    this.iron.clear();
  }

  draw(tile: number, cx: number, cy: number, links: number, bendX: number, bendY: number, explored: boolean, rail: boolean, terrain: TerrainType) {
    const arms = [...exits.entries()].filter(([dir]) => links & (1 << dir));
    const hubX = cx + bendX, hubY = cy + bendY;
    const path = new GraphicsPath();
    // At a turnout the branch joins the through line on the same pair of rails.
    const through = rail && arms.length === 3
      ? arms.find(([dir]) => links & (1 << ((dir + 4) % 8)))?.[1] : undefined;
    for (const [i, [dir, e]] of arms.entries()) {
      // For a two-arm bend, ease through the hub along their common tangent.
      const other = arms.length === 2 ? arms[1 - i]?.[1] : undefined;
      const sign = through && e.x * through.x + e.y * through.y < 0 ? -1 : 1;
      const tx = through ? through.x * .32 * sign : other ? (e.x - other.x) * .16 : e.x * .32;
      const ty = through ? through.y * .32 * sign : other ? (e.y - other.y) * .16 : e.y * .32;
      const point = (t: number) => ({
        x: cx + cubic(e.x, .66 * e.x, bendX + tx, bendX, t),
        y: cy + cubic(e.y, .66 * e.y, bendY + ty, bendY, t),
      });
      this.armPoints.set(tile * 8 + dir, point);
      path.moveTo(cx + e.x, cy + e.y).bezierCurveTo(
        cx + .66 * e.x, cy + .66 * e.y, hubX + tx, hubY + ty, hubX, hubY,
      );
      if (rail) {
        const samples = 2 * Math.ceil(Math.hypot(e.x, 2 * e.y) / 7.8);
        const left = new GraphicsPath(), right = new GraphicsPath();
        const sleepers = new GraphicsPath(), highlights = new GraphicsPath();
        const bankA: number[] = [], bankB: number[] = [];
        for (let k = 0; k <= samples; k++) {
          const grain = tileArtHash(tile, dir, k);
          const spacing = k % 2 ? ((grain >>> 8 & 7) - 3.5) * .045 : 0;
          const t = (k + spacing) / samples, p = point(t);
          const before = point(t - .001), after = point(t + .001);
          const dx = after.x - before.x, dy = after.y - before.y, len = Math.hypot(dx, 2 * dy);
          // Turn the tangent in ground space before projecting the gauge and ties.
          const nx = -2 * dy / len, ny = .5 * dx / len;
          const halfGauge = 3.8;
          const edge = k === 0 || k === samples;
          const bankLeft = 6.3 + (edge ? 0 : (grain & 3) * .62);
          const bankRight = 6.3 + (edge ? 0 : ((grain >>> 2) & 3) * .62);
          bankA.push(p.x - bankLeft * nx, p.y - bankLeft * ny);
          bankB.unshift(p.x + bankRight * nx, p.y + bankRight * ny);
          // Keep the gauge fixed at seams. Vary the pencil and timber inside each arm.
          const drift = edge ? 0 : ((grain & 15) / 15 - .5) * .38;
          const lx = p.x + (drift - halfGauge) * nx, ly = p.y + (drift - halfGauge) * ny;
          const rx = p.x + (drift + halfGauge) * nx, ry = p.y + (drift + halfGauge) * ny;
          if (k % 2 === 1) {
            const end = halfGauge + 1.1 + (grain % 5) * .23;
            const skew = ((grain >>> 4 & 7) - 3) * .13;
            sleepers.moveTo(p.x - (halfGauge + 1.3) * nx, p.y - (halfGauge + 1.3) * ny)
              .lineTo(p.x + end * nx + skew * ny, p.y + end * ny - skew * nx);
          }
          if (k === 0) {
            left.moveTo(lx, ly);
            right.moveTo(rx, ry);
          } else {
            left.lineTo(lx, ly);
            right.lineTo(rx, ry);
          }
          // A few dry strokes on the light-facing iron leave the darker contour legible.
          if (k % 4 === 1) highlights.moveTo(lx, ly);
          if (k % 4 === 2) highlights.lineTo(lx, ly);
        }
        this.beds.poly([...bankA, ...bankB]).fill({
          texture: this.pigment, textureSpace: 'global', matrix: this.paperScale,
          color: railEarth[terrain], alpha: explored ? .31 : .38,
        });
        this.ruts.path(sleepers).stroke({ width: 1.28, color: explored ? 0x6e624e : 0x735839, alpha: .85 });
        this.iron.path(left).path(right).stroke({ width: 1, color: explored ? 0x585647 : 0x494b3f, alpha: .92 });
        this.iron.path(highlights).stroke({ width: .48, color: 0xe3d1a9, alpha: .72 });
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
    if (rail) return arms.length;
    this.verges.path(path).stroke({ width: 5.4, color: explored ? 0x85745a : 0xa0875c, cap: 'round' });
    this.beds.path(path).stroke({
      width: 4.1, texture: this.pigment, textureSpace: 'global', matrix: this.paperScale,
      color: explored ? 0xc7b99e : 0xe3d8bf, cap: 'round',
    });
    this.ruts.stroke({ width: .58, color: 0x846440, alpha: .47, cap: 'round' });
    return arms.length;
  }
}

// Edge midpoints for the four grid directions that rivers follow (N, E, S, W).
const riverExits = RIVER_EDGES.map(([dx, dy, bit]) => ({
  bit, x: (dx - dy) * TILE_W / 4, y: (dx + dy) * TILE_H / 4,
}));

// Rivers are inked beneath the roads: a dark bank line, a watercolor channel and a glint.
export class RiverArt extends Container {
  private readonly banks = this.addChild(new Graphics());
  private readonly water = this.addChild(new Graphics());
  private readonly glints = this.addChild(new Graphics());

  constructor() {
    super();
    this.zIndex = -400_001;
    this.eventMode = 'none';
  }

  clear() {
    this.banks.clear();
    this.water.clear();
    this.glints.clear();
  }

  draw(gx: number, gy: number, cx: number, cy: number, edges: number, explored: boolean) {
    const arms = riverExits.filter(e => edges & e.bit);
    if (!arms.length) return;
    // Meander the confluence a little off center, the same way on every wrapped copy.
    const grain = tileArtHash(gx, gy, 0x5249);
    const hubX = cx + ((grain & 15) / 15 - .5) * 7, hubY = cy + ((grain >>> 4 & 15) / 15 - .5) * 3.5;
    const path = new GraphicsPath();
    for (const e of arms) {
      // Leave the edge along the line between tile centers so the next tile's arm meets it smoothly.
      const sway = ((grain >>> 8 & 7) - 3.5) * 1.6;
      const nx = -e.y / Math.hypot(e.x, e.y), ny = e.x / Math.hypot(e.x, e.y);
      path.moveTo(cx + e.x, cy + e.y).bezierCurveTo(
        cx + .62 * e.x, cy + .62 * e.y,
        hubX + .3 * e.x + sway * nx, hubY + .3 * e.y + sway * ny,
        hubX, hubY,
      );
    }
    this.banks.path(path).stroke({ width: 7.4, color: explored ? 0x6f7466 : 0x4f6466, alpha: .55, cap: 'round', join: 'round' });
    this.water.path(path).stroke({ width: 5, color: explored ? 0xa9ab98 : 0x7fa6ad, alpha: .95, cap: 'round', join: 'round' });
    this.glints.path(path).stroke({ width: .8, color: 0xe4ecdf, alpha: explored ? .25 : .5, cap: 'round' });
  }
}
