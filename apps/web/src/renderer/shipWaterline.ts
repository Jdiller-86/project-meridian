import { CanvasSource, Texture } from 'pixi.js';

const afloat = new WeakMap<Texture, Texture>();

// Follow the painted silhouette, including projecting oars. The same transparent
// edge picks up the color of the underlying coast or ocean at every map zoom.
export function shipWaterline(painting: Texture): Texture {
  const existing = afloat.get(painting);
  if (existing) return existing;
  const { frame, orig } = painting;
  // Fleet frames are tightly packed in their atlas. Leave room for water
  // outside that crop while retaining the formation's original registration.
  const trim = painting.trim?.clone().pad(18, 6).fit(orig);
  const canvas = document.createElement('canvas');
  canvas.width = trim?.width ?? frame.width;
  canvas.height = trim?.height ?? frame.height;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(painting.source.resource as CanvasImageSource, frame.x, frame.y, frame.width, frame.height,
    (painting.trim?.x ?? 0) - (trim?.x ?? 0), (painting.trim?.y ?? 0) - (trim?.y ?? 0), frame.width, frame.height);
  const { width, height } = canvas;
  const image = ctx.getImageData(0, 0, width, height);
  const rgba = image.data;
  const bottom = new Int16Array(width).fill(-1);
  const minY = Math.max(0, Math.round(orig.height * .58) - (trim?.y ?? 0));
  for (let x = 0; x < width; x++) {
    for (let y = height - 1; y >= minY; y--) {
      if (rgba[(y * width + x) * 4 + 3]! < 96) continue;
      bottom[x] = y;
      // Immerse the keel and oar tips, fading into the actual water.
      for (let dy = -3; dy <= 12; dy++) {
        if (y - dy >= height) continue;
        const alpha = ((y - dy) * width + x) * 4 + 3;
        rgba[alpha] = rgba[alpha]! * Math.max(0, (dy - 5) / 8);
      }
      break;
    }
  }
  ctx.putImageData(image, 0, 0);
  ctx.lineCap = 'round';
  for (let x = 7; x < width - 4; x += 13) {
    const y = bottom[x]!;
    if (y < 0) continue;
    // Short, nearly level crests break across the ink at the waterline.
    ctx.beginPath();
    ctx.moveTo(x - 5, y - 6);
    ctx.quadraticCurveTo(x, y - 4, x + 5 + x % 5, y - 7);
    ctx.strokeStyle = 'rgba(216,231,216,.72)';
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  // A few spreading eddies connect the hull to the otherwise undisturbed sea.
  ctx.globalCompositeOperation = 'destination-over';
  for (let x = 11; x < width; x += 23) {
    const y = bottom[x]!;
    if (y < 0) continue;
    ctx.beginPath();
    ctx.moveTo(x - 14, y - 3);
    ctx.bezierCurveTo(x - 5, y + 1, x + 6, y + 2, x + 17, y - 3);
    ctx.quadraticCurveTo(x + 4, y + 5, x - 14, y - 3);
    ctx.fillStyle = 'rgba(199,221,208,.53)';
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(x - 18, y);
    ctx.quadraticCurveTo(x - 10, y + 5, x + 7, y + 4);
    ctx.strokeStyle = 'rgba(37,89,96,.42)';
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  const texture = new Texture({ source: new CanvasSource({ resource: canvas, autoGenerateMipmaps: true }), orig, trim });
  afloat.set(painting, texture);
  return texture;
}
