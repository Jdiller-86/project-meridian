// Small deterministic value noise for terrain shaping and scatter. Rendering only:
// nothing here touches the simulation, so Math-free hashing keeps maps stable per seed.

export function hash2(x: number, y: number, seed = 0): number {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const smooth = (t: number) => t * t * (3 - 2 * t);

export function valueNoise(x: number, y: number, seed = 0): number {
  const xi = Math.floor(x), yi = Math.floor(y);
  const tx = smooth(x - xi), ty = smooth(y - yi);
  const a = hash2(xi, yi, seed), b = hash2(xi + 1, yi, seed);
  const c = hash2(xi, yi + 1, seed), d = hash2(xi + 1, yi + 1, seed);
  return (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
}

export function fbm(x: number, y: number, octaves = 4, seed = 0): number {
  let sum = 0, amp = 0.5, f = 1, norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise(x * f, y * f, seed + i * 31);
    norm += amp;
    amp *= 0.5;
    f *= 2.03;
  }
  return sum / norm;
}

/** Ridged noise for mountain crests: 1 on ridges, 0 in valleys. */
export function ridged(x: number, y: number, octaves = 4, seed = 0): number {
  let sum = 0, amp = 0.5, f = 1, norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n = 1 - Math.abs(valueNoise(x * f, y * f, seed + i * 17) * 2 - 1);
    sum += amp * n * n;
    norm += amp;
    amp *= 0.5;
    f *= 2.1;
  }
  return sum / norm;
}

export function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Noise that repeats every `width` world units along x, so the terrain joins
 * seamlessly where the map wraps east to west. Each octave's lattice is snapped
 * to a whole number of cells across the map.
 */
export function periodic(width: number) {
  const vn = (x: number, y: number, period: number, seed: number) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const tx = smooth(x - xi), ty = smooth(y - yi);
    const x0 = ((xi % period) + period) % period, x1 = (x0 + 1) % period;
    const a = hash2(x0, yi, seed), b = hash2(x1, yi, seed);
    const c = hash2(x0, yi + 1, seed), d = hash2(x1, yi + 1, seed);
    return (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
  };
  const octave = (x: number, y: number, freq: number, seed: number) => {
    const period = Math.max(1, Math.round(width * freq));
    const f = period / width;
    return vn(x * f, y * freq, period, seed);
  };
  return {
    noise: (x: number, y: number, freq: number, seed = 0) => octave(x, y, freq, seed),
    fbm(x: number, y: number, freq: number, octaves = 4, seed = 0) {
      let sum = 0, amp = 0.5, f = freq, norm = 0;
      for (let i = 0; i < octaves; i++) {
        sum += amp * octave(x, y, f, seed + i * 31);
        norm += amp; amp *= 0.5; f *= 2.03;
      }
      return sum / norm;
    },
    ridged(x: number, y: number, freq: number, octaves = 4, seed = 0) {
      let sum = 0, amp = 0.5, f = freq, norm = 0;
      for (let i = 0; i < octaves; i++) {
        const n = 1 - Math.abs(octave(x, y, f, seed + i * 17) * 2 - 1);
        sum += amp * n * n;
        norm += amp; amp *= 0.5; f *= 2.1;
      }
      return sum / norm;
    },
  };
}
