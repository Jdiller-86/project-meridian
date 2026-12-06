import { Rectangle, Texture } from 'pixi.js';
import type { TerrainType } from '@meridian/sim-core';

// Paint in grid space, then project the finished material onto the isometric map.
// A one-texel gutter carries the same landscape across filtered texture edges.
export const GROUND_SAMPLES = 64;
export const WATER_SAMPLES = 16;
const stride = GROUND_SAMPLES + 2;
const pageSize = 8;
const biome: Record<TerrainType, number> = {
  grassland: 0,
  forest: 6,
  hills: 7,
  mountain: 8,
  plains: 1,
  desert: 2,
  tundra: 3,
  coast: 4,
  ocean: 5,
};
const elevations = [0, 0, 0, 0, 0, 0, 0.08, 0.52, 1];
const pigmentOffsets = [0, 256, 512, 768 * 256, 768 * 256 + 256, 768 * 256 + 512].map(
  (offset) => offset * 4,
);
const clamp = (value: number) => Math.max(0, Math.min(1, value));
function mirror(pixel: number) {
  const phase = Math.floor(pixel) & 511;
  return phase < 256 ? phase : 511 - phase;
}
const smooth = (t: number) => t * t * (3 - 2 * t);
const wave = Float32Array.from({ length: 1024 }, (_, i) => Math.sin((i * Math.PI) / 512));
const sin = (phase: number) => wave[Math.floor(phase) & 1023]!;

// Distance to the channel in unprojected tile coordinates. Quarter-circle bends
// share a tangent with the straight reaches on either side of a tile boundary.
function channelDistance(edges: number, u: number, v: number) {
  const dx = u - .5, dy = v - .5;
  switch (edges) {
    case 3: return Math.abs(Math.hypot(1 - u, v) - .5);
    case 6: return Math.abs(Math.hypot(1 - u, 1 - v) - .5);
    case 12: return Math.abs(Math.hypot(u, 1 - v) - .5);
    case 9: return Math.abs(Math.hypot(u, v) - .5);
  }
  let distance = Math.hypot(dx, dy);
  if (edges & (dy < 0 ? 1 : 4)) distance = Math.min(distance, Math.abs(dx));
  if (edges & (dx < 0 ? 8 : 2)) distance = Math.min(distance, Math.abs(dy));
  return distance;
}

export class TerrainGround {
  private readonly pages = new Map<string, { ctx: CanvasRenderingContext2D; texture: Texture }>();
  private readonly cells = new Map<number, { signature: number; rivers: number; texture: Texture; wet?: true | ImageData }>();
  private constructor(private readonly pigments: Uint8ClampedArray) {}

  static async load() {
    const image = new Image();
    image.src = '/assets/terrain_connected/materials.webp';
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(image, 0, 0);
    return new TerrainGround(ctx.getImageData(0, 0, canvas.width, canvas.height).data);
  }

  private readonly dirtyPages = new Set<{ ctx: CanvasRenderingContext2D; texture: Texture }>();

  reset() {
    for (const cell of this.cells.values()) cell.texture.destroy();
    for (const page of this.pages.values()) page.texture.destroy(true);
    this.cells.clear();
    this.pages.clear();
    this.dirtyPages.clear();
  }

  flush() {
    if (!this.dirtyPages.size) return;
    for (const page of this.dirtyPages) page.texture.source.update();
    this.dirtyPages.clear();
  }

  paintWaterMask(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, maskX: number, maskY = y) {
    const wet = this.cells.get(y * width + x)?.wet;
    if (wet === true) ctx.fillRect(maskX * WATER_SAMPLES, maskY * WATER_SAMPLES, WATER_SAMPLES, WATER_SAMPLES);
    else if (wet) ctx.putImageData(wet, maskX * WATER_SAMPLES, maskY * WATER_SAMPLES);
    return Boolean(wet);
  }

  tile(x: number, y: number, width: number, neighbors: TerrainType[], unexplored = 0, rivers = 0) {
    let signature = unexplored;
    for (let i = 0; i < neighbors.length; i++) signature = signature * 9 + biome[neighbors[i]!];
    const key = y * width + x;
    const cell = this.cells.get(key);
    if (cell?.signature === signature && cell.rivers === rivers) return cell.texture;

    const types = neighbors.map((t) => biome[t]);
    // Nine four-bit masks fit exactly in a JS number. At a mouth the simulation
    // marks the land exit only; continue it into the receiving water's shoreline.
    const exits = rivers ? types.map((_, i) => Math.floor(rivers / 16 ** (8 - i)) & 15) : [];
    const channels = exits.map((edges, i) => {
      if (types[i] !== biome.coast && types[i] !== biome.ocean) return edges;
      return ((exits[i - 3]! & 4) ? 1 : 0) | ((exits[i + 3]! & 1) ? 4 : 0) |
        ((i % 3 < 2 && (exits[i + 1]! & 8)) ? 2 : 0) | ((i % 3 > 0 && (exits[i - 1]! & 2)) ? 8 : 0);
    });

    const woods = types.map(t => Number(t === biome.forest));
    const wooded = woods.some(Boolean);
    const materials = types.map((t) => (t < 6 ? t : 0));
    const hiddenNeighbors = types.flatMap((_, i) =>
      unexplored & (1 << i) ? [[(i % 3) - 1, Math.floor(i / 3) - 1] as const] : [],
    );
    const waterCorners = materials.map((m) => Number(m === 4 || m === 5));
    const wet = waterCorners.every(Boolean) && !unexplored ? true :
      waterCorners.some(Boolean) ? new ImageData(WATER_SAMPLES, WATER_SAMPLES) : undefined;
    const pageKey = Math.floor(x / pageSize) + ',' + Math.floor(y / pageSize);
    let page = this.pages.get(pageKey);
    if (!page) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = pageSize * stride;
      page = { ctx: canvas.getContext('2d')!, texture: Texture.from(canvas) };
      this.pages.set(pageKey, page);
    }
    const ox = (x % pageSize) * stride,
      oy = (y % pageSize) * stride;
    const image = page.ctx.createImageData(stride, stride);
    const weights = new Float32Array(6);
    // Both the grain and the coastline must meet themselves at the cylinder seam.
    const repeats = Math.max(1, Math.round(width / 6));
    for (let j = 0; j < stride; j++)
      for (let i = 0; i < stride; i++) {
        const u = (i - 0.5) / GROUND_SAMPLES,
          v = (j - 0.5) / GROUND_SAMPLES;
        const gx = ((x + u) * repeats) / width,
          gy = y + v;
        const ax = u + 0.5 + 0.13 * sin(1024 * gx + 158 * gy) + 0.045 * sin(3072 * gx - 267 * gy);
        const ay =
          v + 0.5 + 0.13 * sin(1024 * gx - 193 * gy + 73) + 0.045 * sin(4096 * gx + 211 * gy);
        const col = Math.floor(ax),
          row = Math.floor(ay);
        const txCell = ax - col,
          tyCell = ay - row;
        const shoreX = smooth(txCell),
          shoreY = smooth(tyCell);
        const n = row * 3 + col;

        const water =
          (waterCorners[n]! * (1 - shoreX) + waterCorners[n + 1]! * shoreX) * (1 - shoreY) +
          (waterCorners[n + 3]! * (1 - shoreX) + waterCorners[n + 4]! * shoreX) * shoreY;
        // Keep the interior of a land tile its own pigment. Open the transition
        // band at water so beaches and coves can follow the coastline.
        const coastal = smooth(clamp(water * 4));
        const landX = smooth(clamp((u + 0.5 - col + 0.2 * (ax - u - 0.5) - 0.29) / 0.42));
        const landY = smooth(clamp((v + 0.5 - row + 0.2 * (ay - v - 0.5) - 0.29) / 0.42));
        const fx = landX + (shoreX - landX) * coastal,
          fy = landY + (shoreY - landY) * coastal;
        const highland =
          (elevations[types[n]!]! * (1 - fx) + elevations[types[n + 1]!]! * fx) * (1 - fy) +
          (elevations[types[n + 3]!]! * (1 - fx) + elevations[types[n + 4]!]! * fx) * fy;
        weights.fill(0);
        weights[materials[n]!]! += (1 - fx) * (1 - fy);
        weights[materials[n + 1]!]! += fx * (1 - fy);
        weights[materials[n + 3]!]! += (1 - fx) * fy;
        weights[materials[n + 4]!]! += fx * fy;
        // Drift the sampling position across the sheet so neighboring fields do not
        // repeat the same brush marks. Whole cycles in x preserve the wrapped seam.
        const tx = mirror(1024 * gx - gy * 105 + 16 * sin(1024 * gx + 53 * gy));
        const ty = mirror(1024 * gx + gy * 98 + 12 * sin(1024 * gx - 165 * gy));
        const texel = (ty * 768 + tx) * 4;
        let r = 0,
          g = 0,
          b = 0,
          total = 0;
        for (let t = 0; t < 6; t++) {
          const weight = weights[t]!;
          if (!weight) continue;
          const w = weight * weight,
            p = texel + pigmentOffsets[t]!;
          r += this.pigments[p]! * w;
          g += this.pigments[p + 1]! * w;
          b += this.pigments[p + 2]! * w;
          total += w;
        }
        r /= total;
        g /= total;
        b /= total;
        // Moss and leaf litter extend beneath the canopy and through woodland lanes.
        if (wooded) {
          const canopy = (woods[n]! * (1 - fx) + woods[n + 1]! * fx) * (1 - fy) +
            (woods[n + 3]! * (1 - fx) + woods[n + 4]! * fx) * fy;
          const shade = canopy * (.84 + .16 * sin(4096 * gx - 312 * gy));
          r *= 1 - .18 * shade;
          g *= 1 - .21 * shade;
          b *= 1 - .10 * shade;
        }
        // The stone bed and the inked relief share the same geographic footprint.
        if (highland > 0 && water < 0.5) {
          const stone = texel + pigmentOffsets[3]!;
          const amount = highland * highland * 0.68;

          r = r * (1 - amount) + (this.pigments[stone]! + 27) * amount;
          g = g * (1 - amount) + (this.pigments[stone + 1]! + 7) * amount;
          b = b * (1 - amount) + (this.pigments[stone + 2]! - 12) * amount;
        }
        if (water > 0.28 && water < 0.75) {
          const sand = texel + pigmentOffsets[2]!,
            shallow = texel + pigmentOffsets[4]!;
          const bank = clamp((water - 0.28) * 7.5) * clamp((0.58 - water) * 20);
          const shoal = clamp((water - 0.49) * 17) * clamp((0.75 - water) * 6);
          const ripple = sin(7168 * gx - 781 * gy);
          const wash = clamp(1 - Math.abs(water - 0.535 - ripple * 0.008) * 54);
          const crest = clamp(1 - Math.abs(water - 0.61 - ripple * 0.018) * 68);
          const foam = 0.82 * wash + 0.38 * crest * clamp(0.4 + ripple);
          r =
            (r * (1 - bank) + this.pigments[sand]! * bank) * (1 - shoal) +
            this.pigments[shallow]! * shoal;
          g =
            (g * (1 - bank) + this.pigments[sand + 1]! * bank) * (1 - shoal) +
            this.pigments[shallow + 1]! * shoal;
          b =
            (b * (1 - bank) + this.pigments[sand + 2]! * bank) * (1 - shoal) +
            this.pigments[shallow + 2]! * shoal;
          r += (238 - r) * foam;
          g += (245 - g) * foam;
          b += (219 - b) * foam;
        }
        if (rivers && water < .76) {
          // Warp the landscape coordinates before sampling the river, so both
          // banks meander continuously over cell, atlas-page and world seams.
          const rx = ax - .5 + .09 * sin(2048 * gx + 407 * gy);
          const ry = ay - .5 + .09 * sin(2048 * gx - 338 * gy);
          const col = Math.floor(rx), row = Math.floor(ry);
          const k = 4 + row * 3 + col, edges = channels[k]!;
          if (edges) {
            const ru = rx - col, rv = ry - row;
            let distance = channelDistance(edges, ru, rv);
            const mouth = smooth(clamp((water - .18) / .48));
            const radius = .085 + .018 * sin(3072 * gx - 220 * gy) + .065 * mouth;
            if (!(edges & (edges - 1)) && !waterCorners[k]) {
              // A river's source cell ends in a small spring pool rather than a dead-end channel,
              // its rim lobed per cell so neighbouring springs differ.
              const du = ru - .5, dv = rv - .5, lobe = .012 * Math.sin(5 * Math.atan2(dv, du) + 7 * ((x + col + width) % width) + 3 * (y + row));
              distance = Math.min(distance, Math.max(0, Math.hypot(du, dv) - .075 - lobe));
            }
            const margin = radius - distance;
            if (margin > -.045) {
              // Expose a little broken silt and shaded earth along the waterline.
              const fade = smooth(clamp((.76 - water) / .18));
              const silt = smooth(clamp((margin + .045) / .035)) * fade;
              const sand = texel + pigmentOffsets[2]!;
              const bank = silt * (.32 + .14 * sin(3072 * gx + 433 * gy));
              r += (this.pigments[sand]! - r) * bank;
              g += (this.pigments[sand + 1]! - g) * bank;
              b += (this.pigments[sand + 2]! - b) * bank;
              const ink = .52 * silt * clamp(1 - Math.abs(margin + .005) / .019);
              r += (83 - r) * ink;
              g += (77 - g) * ink;
              b += (57 - b) * ink;
              // Reuse the sea's painted grain. Lighter shallows run into the
              // coast wash, breaking the foam line where the channel enters.
              const wash = smooth(clamp(margin / .022 + .5)) * fade;
              const depth = (.65 - .49 * mouth) * smooth(clamp(margin / radius));
              const shallow = texel + pigmentOffsets[4]!, deep = texel + pigmentOffsets[5]!;
              r += (this.pigments[shallow]! * (1 - depth) + this.pigments[deep]! * depth - r) * wash;
              g += (this.pigments[shallow + 1]! * (1 - depth) + this.pigments[deep + 1]! * depth - g) * wash;
              b += (this.pigments[shallow + 2]! * (1 - depth) + this.pigments[deep + 2]! * depth - b) * wash;
              // Quiet the turquoise inland with the chart's slate-blue pigment.
              const slate = .26 * (1 - mouth) * wash;
              r += (91 - r) * slate;
              g += (112 - g) * slate;
              b += (123 - b) * slate;
            }
          }
        }
        const out = (j * stride + i) * 4;
        image.data[out] = r;
        image.data[out + 1] = g;
        image.data[out + 2] = b;
        let coverage = 1;
        if (unexplored && (u < 0.16 || v < 0.16 || u > 0.84 || v > 0.84)) {
          let nearest = 1;
          for (const [dx, dy] of hiddenNeighbors) {
            const du = Math.max(0, dx - u, u - dx - 1),
              dv = Math.max(0, dy - v, v - dy - 1);
            nearest = Math.min(nearest, du * du + dv * dv);
          }
          const edgeWidth =
            0.055 + 0.026 * sin(4096 * gx + 517 * gy) + 0.011 * sin(12288 * gx - 905 * gy);
          coverage = smooth(clamp((Math.sqrt(nearest) - edgeWidth + 0.026) / 0.052));
        }
        image.data[out + 3] = 255 * coverage;
        // Sample the same painted shoreline and fog feather as the ground, not a tile-shaped mask.
        if (wet && wet !== true && i % 4 === 3 && j % 4 === 3) {
          const k = 4 * ((j >> 2) * WATER_SAMPLES + (i >> 2));
          wet.data[k] = wet.data[k + 1] = wet.data[k + 2] = 255;
          wet.data[k + 3] = 255 * coverage * smooth(clamp((water - .59) / .22));
        }
      }
    page.ctx.putImageData(image, ox, oy);
    this.dirtyPages.add(page);
    const texture =
      cell?.texture ??
      new Texture({
        source: page.texture.source,
        frame: new Rectangle(ox + 1, oy + 1, GROUND_SAMPLES, GROUND_SAMPLES),
      });
    this.cells.set(key, { signature, rivers, texture, wet });
    return texture;
  }
}
