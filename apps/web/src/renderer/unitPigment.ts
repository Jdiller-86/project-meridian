import { CanvasSource, Texture } from 'pixi.js';

const colors = new WeakMap<Texture, Map<string, Texture>>();

// Match the pigments of the cloth, sails and painted panels already present
// on each sheet. A soft color boundary retains the original inks and folds.
function washCoverage(model: string, r: number, g: number, b: number) {
  const shade = Math.max(r, g, b) - Math.min(r, g, b);
  const clamp = (x: number) => Math.max(0, Math.min(1, x));
  if (shade < 6) return 0;
  if ((model === 'musketman' || model === 'cruiser') && b > r && g > r)
    return clamp((Math.min(b, g) - r) / 14);

  if (r <= b) return 0;
  const warmth = (g - b) / (r - b);
  let material = (.34 - warmth) * 12; // Venetian red
  if (model === 'scout' || model === 'infantry')
    material = (warmth - (model === 'scout' ? .72 : .60)) * 12;
  if (model === 'tank' || model === 'artillery' || model === 'caravel' || model === 'trading_barge')
    material = Math.max(material, clamp((warmth - .57) * 10) * clamp((r - 178) / 40));
  if (model === 'rifleman')
    material = Math.max(material, clamp((warmth - .48) * 10) * clamp((shade - 72) / 40));
  return clamp(material) * clamp((shade - 6) / 24);
}

/** Glaze existing material in the original watercolor. Shared across actors and
 * poses that use the same texture in either the canvas or hardware renderer. */
export function unitPigment(painting: Texture, model: string, color: string): Texture {
  let variants = colors.get(painting);
  if (!variants) {
    variants = new Map();
    colors.set(painting, variants);
  }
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
  const rgba = image.data;
  const pigment = Number.parseInt(color.slice(1), 16);
  const red = pigment >> 16, green = pigment >> 8 & 255, blue = pigment & 255;
  const pigmentLight = .299 * red + .587 * green + .114 * blue;
  for (let i = 0; i < rgba.length; i += 4) {
    if (!rgba[i + 3]) continue;
    const r = rgba[i]!, g = rgba[i + 1]!, b = rgba[i + 2]!;
    const light = .299 * r + .587 * g + .114 * b;
    const coverage = washCoverage(model, r, g, b);
    const strength = .90 * coverage * Math.max(0, Math.min(1, (light - 35) / 45));
    if (!strength) continue;
    const value = .80 * (light - 140) + .20 * (140 - pigmentLight);
    rgba[i] = r + strength * (red + value - r);
    rgba[i + 1] = g + strength * (green + value - g);
    rgba[i + 2] = b + strength * (blue + value - b);
  }
  ctx.putImageData(image, 0, 0);
  const texture = new Texture({ source: new CanvasSource({ resource: canvas, autoGenerateMipmaps: true }), orig, trim });
  variants.set(color, texture);
  return texture;
}
