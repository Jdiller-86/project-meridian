import { CanvasSource, Texture } from 'pixi.js';

// Locate a broad piece of the painting by its height within the actual ink bounds.
// Side views, strides and cropped army sheets all register differently in the atlas.
const washes: Record<string, readonly [number, number, number]> = {
  warrior: [.24, .52, .44], settler: [.25, .58, .58], scout: [.22, .58, .57],
  horseman: [.24, .59, .42], knight: [.24, .59, .42],
  catapult: [.43, .68, .45], cannon: [.47, .72, .49], artillery: [.33, .63, .51],
  tank: [.33, .61, .56], aircraft: [.34, .60, .54],
  galley: [.26, .54, .56], caravel: [.26, .54, .56], cruiser: [.49, .70, .48],
  trading_barge: [.41, .69, .52],
};
const coat = [.27, .55, .56] as const;
const colors = new WeakMap<Texture, Map<string, Texture>>();

/** Glaze an existing coat, sail or vehicle panel. The resulting ordinary texture
 * is shared across actors and works in Pixi's canvas and hardware renderers. */
export function unitPigment(painting: Texture, model: string, color: string): Texture {
  let variants = colors.get(painting);
  if (!variants) { variants = new Map(); colors.set(painting, variants); }
  const cached = variants.get(color);
  if (cached) return cached;
  const { frame, orig, trim } = painting;
  const canvas = document.createElement('canvas');
  canvas.width = frame.width;
  canvas.height = frame.height;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(painting.source.resource as CanvasImageSource, frame.x, frame.y, frame.width, frame.height,
    0, 0, frame.width, frame.height);
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const rgba = image.data, width = canvas.width;
  let left = width, right = -1, top = canvas.height, bottom = -1;
  for (let y = 0; y < canvas.height; y++) for (let x = 0; x < width; x++) {
    if (rgba[(y * width + x) * 4 + 3]! < 96) continue;
    left = Math.min(left, x); right = Math.max(right, x);
    top = Math.min(top, y); bottom = y;
  }
  if (right < left) return painting;
  const [start, end, breadth] = washes[model] ?? coat;
  const y0 = Math.round(top + (bottom - top) * start), y1 = Math.round(top + (bottom - top) * end);
  const radiusX = Math.max(3, (right - left + 1) * breadth / 2);
  const radiusY = Math.max(2, (y1 - y0) / 2), centerY = (y0 + y1) / 2;
  // Project that slice onto x, so an extended spear, rein or wingtip cannot pull
  // the accent away from the coat or sail. Prefer the center on equal coverage.
  const coverage = new Float32Array(width + 1);
  for (let x = 0; x < width; x++) {
    let count = 0;
    for (let y = y0; y <= y1; y++) count += rgba[(y * width + x) * 4 + 3]! / 255;
    coverage[x + 1] = coverage[x]! + count;
  }
  const mid = (left + right) / 2;
  let cx = Math.round(mid), best = -Infinity;
  for (let x = left; x <= right; x++) {
    const half = Math.round(radiusX * .55);
    const score = coverage[Math.min(width, x + half + 1)]! - coverage[Math.max(0, x - half)]!
      - Math.abs(x - mid) * .05;
    if (score > best) { cx = x; best = score; }
  }
  const pigment = Number.parseInt(color.slice(1), 16);
  const red = pigment >> 16, green = pigment >> 8 & 255, blue = pigment & 255;
  const pigmentLight = .299 * red + .587 * green + .114 * blue;
  for (let y = y0; y <= y1; y++) for (let x = Math.max(left, Math.floor(cx - radiusX)); x <= Math.min(right, cx + radiusX); x++) {
    const i = (y * width + x) * 4;
    if (!rgba[i + 3]) continue;
    // Short falloff follows folds while keeping the borrowed field visibly broad.
    const edge = 1 - ((x - cx) / radiusX) ** 4 - ((y - centerY) / radiusY) ** 4;
    if (edge <= 0) continue;
    const r = rgba[i]!, g = rgba[i + 1]!, b = rgba[i + 2]!;
    const light = .299 * r + .587 * g + .114 * b;
    const strength = .92 * Math.min(1, edge * 3, Math.max(0, (light - 44) / 36));
    const value = .72 * (light - 145) + .20 * (145 - pigmentLight);
    rgba[i] = r + strength * (red + value - r);
    rgba[i + 1] = g + strength * (green + value - g);
    rgba[i + 2] = b + strength * (blue + value - b);
  }
  ctx.putImageData(image, 0, 0);
  const texture = new Texture({ source: new CanvasSource({ resource: canvas, autoGenerateMipmaps: true }), orig, trim });
  variants.set(color, texture);
  return texture;
}
