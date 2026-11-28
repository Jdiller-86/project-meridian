import { CanvasSource, Rectangle, Texture } from 'pixi.js';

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
  const rgba = ctx.getImageData(0, 0, width, height).data;
  // Some individual ships have much more transparent headroom than their fleets.
  // Give label placement the real mast height while keeping the atlas registration.
  let alpha = 3;
  while (alpha < rgba.length && rgba[alpha] === 0) alpha += 4;
  if (alpha >= rgba.length) return painting;
  const top = Math.floor(alpha / (width * 4));
  const bottom = new Int16Array(width).fill(-1);
  const minY = Math.max(0, Math.round(orig.height * .58) - (trim?.y ?? 0));
  for (let x = 0; x < width; x++) {
    for (let y = height - 1; y >= minY; y--) {
      if (rgba[(y * width + x) * 4 + 3]! < 96) continue;
      bottom[x] = y;
      break;
    }
  }
  // Paint contact ripples behind the ink. The galley's gunwale and individual
  // oars can be thinner than a ripple, especially in fleet formations.
  ctx.globalCompositeOperation = 'destination-over';
  ctx.lineCap = 'round';
  for (let x = 7; x < width - 4; x += 21) {
    const y = bottom[x]!;
    if (y < 0) continue;
    // Short, nearly level crests break across the ink at the waterline.
    ctx.beginPath();
    ctx.moveTo(x - 5, y);
    ctx.quadraticCurveTo(x, y + 2, x + 5 + x % 5, y);
    ctx.strokeStyle = 'rgba(216,231,216,.65)';
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  // A few spreading eddies connect the hull to the otherwise undisturbed sea.
  for (let x = 11; x < width; x += 37) {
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
  const surface = new Rectangle(0, top, width, height - top);
  const texture = new Texture({
    source: new CanvasSource({ resource: canvas, autoGenerateMipmaps: true }),
    frame: surface, orig, trim: new Rectangle(trim?.x ?? 0, (trim?.y ?? 0) + top, width, surface.height),
  });
  afloat.set(painting, texture);
  return texture;
}
