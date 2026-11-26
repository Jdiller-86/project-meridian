import { Texture, type Spritesheet } from 'pixi.js';
import {
  getTileIndex,
  getTileVisibility,
  wrapX,
  TILE_W,
  TILE_H,
  type Civilization,
  type GameState,
  type TerrainType,
} from '@meridian/sim-core';

// Retain atlas detail at the map's 2x zoom limit.
const resolution = 2;
const W = (TILE_W + 18) * resolution,
  H = (TILE_H + 9) * resolution;
const outerEdge = W / (2 * TILE_W * resolution);
const fold = (n: number) => (n > 0.5 ? 1 - n : n < -0.5 ? -1 - n : n);
const washes = {
  coast_water: [0xb5dfda, 0x92bcca, 0xffffff],
  grassland: [0xc3dbcb, 0xc4e0d7, 0xffffff],
  plains: [0xf0ecef, 0xfdfff1, 0xfff8e0],
};
const clamp = (v: number) => Math.max(0, Math.min(1, v));
function smooth(v: number) {
  const t = clamp(v);
  return t * t * (3 - 2 * t);
}
type Paint = { id: string; data: Uint8ClampedArray; wet: boolean };

// Bake only visible diamonds. Every overlapping diamond samples the same
// continuous map coordinates, including where four biomes meet at a vertex.
export class TerrainSurface {
  private paints = new Map<string, Paint>();
  private tiles = new Map<number, { signature: string; texture: Texture }>();
  private used = new Set<number>();

  constructor(private readonly sheet: Spritesheet) {}

  private paint(terrain: TerrainType, x: number, y: number): Paint {
    const variant = ((Math.imul(x, 73856093) ^ Math.imul(y, 19349663)) >>> 0) % 3;
    const id = terrain + variant;
    const cached = this.paints.get(id);
    if (cached) return cached;
    const wet = terrain === 'coast' || terrain === 'ocean';
    const base = wet
      ? 'coast_water'
      : ['plains', 'tundra', 'desert'].includes(terrain)
        ? 'plains'
        : 'grassland';
    const texture = this.sheet.textures[base + '_' + variant + '.png']!;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d')!;
    const f = texture.frame;
    ctx.drawImage(
      texture.source.resource as CanvasImageSource,
      f.x,
      f.y,
      f.width,
      f.height,
      0,
      0,
      W,
      H,
    );
    const { data } = ctx.getImageData(0, 0, W, H);
    const tint =
      terrain === 'desert'
        ? 0xeccc94
        : terrain === 'tundra'
          ? 0xc3d0dd
          : terrain === 'ocean'
            ? 0x7799b4
            : 0xffffff;
    for (let channel = 0; channel < 3; channel++) {
      const shift = 16 - 8 * channel;
      const factor =
        (((tint >> shift) & 255) * ((washes[base][variant]! >> shift) & 255)) / (255 * 255);
      for (let i = channel; i < data.length; i += 4) data[i] = data[i]! * factor;
    }
    const result = { id, data, wet };
    this.paints.set(id, result);
    return result;
  }

  texture(map: GameState['map'], human: Civilization, x: number, y: number) {
    const idx = getTileIndex(x, y, map.width);
    this.used.add(idx);
    const paints: Paint[] = [];
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        let nx = wrapX(x + dx, map.width),
          ny = y + dy;
        if (
          ny < 0 ||
          ny >= map.height ||
          getTileVisibility(human, nx, ny, map.width) === 'UNEXPLORED'
        ) {
          nx = x;
          ny = y;
        }
        paints.push(this.paint(map.tiles[getTileIndex(nx, ny, map.width)]!.terrain, nx, ny));
      }
    }
    const signature = [map.width, x, y, ...paints.map((p) => p.id)].join('/');
    const cached = this.tiles.get(idx);
    if (cached?.signature === signature) return cached.texture;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d')!;
    const pixels = ctx.createImageData(W, H);
    const freq = (2 * Math.PI * Math.round(map.width * 0.64)) / map.width;
    for (let py = 0; py < H; py++) {
      for (let px = 0; px < W; px++) {
        const u =
          (px + 0.5 - W / 2) / (TILE_W * resolution) + (py + 0.5 - H / 2) / (TILE_H * resolution);
        const v =
          (py + 0.5 - H / 2) / (TILE_H * resolution) - (px + 0.5 - W / 2) / (TILE_W * resolution);
        const edge = Math.max(Math.abs(u), Math.abs(v));
        if (edge >= outerEdge) continue;
        const east = freq * (x + u),
          south = y + v;
        const ripple = Math.sin(east * 2 + south * 5) + 0.5 * Math.sin(east * 3 - south * 9);
        const su = u + 0.055 * ripple,
          sv = v + 0.075 * Math.sin(east - south * 6);
        const ix = Math.floor(su),
          iy = Math.floor(sv);
        // Interlock narrow patches of brushwork across the biome boundary.
        // The slower gradient below independently sets beach and surf width.
        const fx = smooth((su - ix - 0.38) / 0.24),
          fy = smooth((sv - iy - 0.38) / 0.24);
        const wx = smooth((su - ix - 0.22) / 0.56),
          wy = smooth((sv - iy - 0.22) / 0.56);
        let r = 0,
          g = 0,
          b = 0,
          water = 0;
        for (let j = 0; j < 2; j++) {
          for (let i = 0; i < 2; i++) {
            const weight = (i ? fx : 1 - fx) * (j ? fy : 1 - fy);
            const dx = ix + i,
              dy = iy + j;
            const paint = paints[(dy + 1) * 3 + dx + 1]!;
            if (paint.wet) water += (i ? wx : 1 - wx) * (j ? wy : 1 - wy);
            if (!weight) continue;
            // Reflect the source brushwork back into its painted interior
            // when its contribution extends beyond its own diamond.
            const a = fold(u - dx) * 0.92,
              c = fold(v - dy) * 0.92;
            const tx = Math.floor(W * (0.5 + (a - c) / 2)),
              ty = Math.floor(H * (0.5 + (a + c) / 2));
            const k = (ty * W + tx) * 4;
            r += weight * paint.data[k]!;
            g += weight * paint.data[k + 1]!;
            b += weight * paint.data[k + 2]!;
          }
        }
        if (water > 0 && water < 1) {
          const grain = (r + g + b) / 3 - 145;
          const sand = smooth(water / 0.32) * (1 - smooth((water - 0.48) / 0.12));
          const shallows = smooth((water - 0.47) / 0.12) * (1 - smooth((water - 0.66) / 0.34));
          const foam = Math.max(0, 1 - Math.abs(water - 0.55) * 17) * (0.68 + 0.18 * ripple);
          const shore = (color: number, beach: number, sea: number) => {
            color += sand * (beach + grain * 0.52 - color);
            color += shallows * (sea + grain * 0.52 - color);
            return color + foam * (247 - color);
          };
          r = shore(r, 210, 98);
          g = shore(g, 185, 171);
          b = shore(b, 132, 162);
        }
        const k = (py * W + px) * 4;
        pixels.data[k] = r;
        pixels.data[k + 1] = g;
        pixels.data[k + 2] = b;
        pixels.data[k + 3] = 255 * (1 - smooth((edge - 0.485) / (outerEdge - 0.485)));
      }
    }
    ctx.putImageData(pixels, 0, 0);
    cached?.texture.destroy(true);
    const texture = Texture.from(canvas);
    this.tiles.set(idx, { signature, texture });
    return texture;
  }

  finishWindow() {
    for (const [idx, tile] of this.tiles) {
      if (this.used.has(idx)) continue;
      tile.texture.destroy(true);
      this.tiles.delete(idx);
    }
    this.used.clear();
  }
}
