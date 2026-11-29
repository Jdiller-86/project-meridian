import { CanvasSource, Texture, type TextureSource } from 'pixi.js';

const papers = new WeakMap<TextureSource, CanvasSource>();

// Open the tonal range before mipmapping so the small map paintings retain their ink and paper.
export function sitePigment(painting: Texture): Texture {
  const original = painting.source;
  let paper = papers.get(original);
  if (!paper) {
    const canvas = document.createElement('canvas');
    canvas.width = original.pixelWidth;
    canvas.height = original.pixelHeight;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(original.resource as CanvasImageSource, 0, 0);
    const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const pixels = image.data;
    const tones = Uint8ClampedArray.from({ length: 256 }, (_, v) =>
      v < 104 ? v * .60 : v < 187 ? 62 + (v - 104) * 1.78 : 210 + (v - 187) * .66);
    const radius = 2, stride = canvas.width * 4;
    for (let i = 0; i < pixels.length; i += 4) {
      if (!pixels[i + 3]) continue;
      // Strengthen the inward pencil edge of a silhouette while preserving transparent brushwork.
      const x = (i / 4) % canvas.width;
      const adjacent = Math.min(x < radius ? 0 : pixels[i + 3 - radius * 4]!,
        x + radius >= canvas.width ? 0 : pixels[i + 3 + radius * 4]!,
        pixels[i + 3 - radius * stride] ?? 0, pixels[i + 3 + radius * stride] ?? 0);
      const ink = Math.max(0, pixels[i + 3]! - adjacent) * .23;
      for (let c = i; c < i + 3; c++) pixels[c] = tones[pixels[c]!]! - ink;
    }
    ctx.putImageData(image, 0, 0);
    paper = new CanvasSource({ resource: canvas, autoGenerateMipmaps: true });
    papers.set(original, paper);
  }
  const { frame, orig, trim, rotate, defaultAnchor } = painting;
  return new Texture({ source: paper, frame, orig, trim, rotate, defaultAnchor });
}
