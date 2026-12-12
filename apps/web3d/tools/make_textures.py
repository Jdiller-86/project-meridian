"""Paint the tileable watercolour textures for the 3D prototype.

    python3 apps/web3d/tools/make_textures.py

No texture tool ships with this environment, so the washes are painted here
with band-limited FFT noise, which tiles seamlessly by construction:
  * terrain.png  3x3 atlas of 512px ground washes, one per terrain type
  * paper.png    ivory paper grain + fibre, used as a multiply layer
  * hatch.png    sepia cross-hatching strokes used in shadow
Colours follow DESIGN.md's Tier 2 map washes and the shipped 2D ground tiles.
"""
import os

import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'textures')
os.makedirs(OUT, exist_ok=True)
N = 512


def noise(seed, lo, hi, aniso=(1.0, 1.0), n=N):
    """Periodic noise keeping spatial frequencies between lo and hi cycles per tile."""
    rng = np.random.default_rng(seed)
    f = np.fft.fft2(rng.standard_normal((n, n)))
    fy = np.fft.fftfreq(n)[:, None] * n * aniso[1]
    fx = np.fft.fftfreq(n)[None, :] * n * aniso[0]
    r = np.sqrt(fx * fx + fy * fy)
    mask = np.exp(-((np.log(np.maximum(r, 1e-6)) - np.log((lo * hi) ** 0.5)) ** 2) / (2 * (np.log(hi / lo) / 2.5) ** 2))
    mask[0, 0] = 0
    out = np.real(np.fft.ifft2(f * mask))
    out -= out.mean()
    return out / (out.std() + 1e-9)


def hexrgb(h):
    h = h.lstrip('#')
    return np.array([int(h[i:i + 2], 16) for i in (0, 2, 4)], dtype=np.float32) / 255


def wash(base, accents, seed, streak=None, speckle=0.025, pool=0.07, blotch=0.05):
    """Layer uneven washes: a base pigment, drifting secondary pigments, pooled
    darker edges where a wash dries, granulation, and optional brush streaks."""
    img = np.ones((N, N, 3), np.float32) * hexrgb(base)
    for i, (col, amount, scale) in enumerate(accents):
        m = noise(seed + i * 17, scale * 0.6, scale * 1.6)
        m = np.clip((m - 0.3) * 0.8, 0, 1)[..., None] * amount * 0.6
        img = img * (1 - m) + hexrgb(col) * m
    # Wash value variation and pooled edges (darker rim where blobs end).
    b = noise(seed + 101, 2, 6)
    img *= (1 + blotch * b)[..., None]
    edge = np.abs(noise(seed + 202, 3, 8))
    rim = np.exp(-(edge / 0.12) ** 2)
    img *= (1 - pool * rim)[..., None]
    if streak is not None:  # directional brush strokes
        s = noise(seed + 303, 8, 40, aniso=streak)
        img *= (1 + 0.035 * s)[..., None]
    g = noise(seed + 404, 90, 220)  # pigment granulation
    img *= (1 + speckle * g)[..., None]
    return np.clip(img, 0, 1)


TERRAIN = [
    # order must match terrain.ts TERRAIN_INDEX
    ('grassland', wash('#8E9F52', [('#6F8746', 0.55, 4), ('#A9A85C', 0.4, 3), ('#5F7A44', 0.3, 7)], 1,
                       streak=(1.0, 0.25))),
    ('plains', wash('#B9A35E', [('#A08F4E', 0.5, 4), ('#C9AE68', 0.45, 3), ('#8E914F', 0.35, 6)], 2,
                    streak=(1.0, 0.3))),
    ('forest', wash('#6E7D47', [('#58683D', 0.6, 5), ('#7F8A4C', 0.35, 3), ('#7C5C42', 0.2, 8)], 3)),
    ('hills', wash('#A39A5E', [('#8C8452', 0.5, 4), ('#B7A36A', 0.4, 3), ('#7C5C42', 0.25, 6)], 4,
                   streak=(0.4, 1.0))),
    ('desert', wash('#DCC089', [('#D2AE72', 0.5, 3), ('#E6D2A2', 0.45, 4), ('#C79A62', 0.25, 7)], 5,
                    streak=(1.0, 0.2), speckle=0.06)),
    ('tundra', wash('#A9A991', [('#94957F', 0.5, 4), ('#C2BFA8', 0.45, 3), ('#7E8C74', 0.3, 6)], 6)),
    ('mountain', wash('#9C907E', [('#827768', 0.55, 5), ('#B3A894', 0.4, 3), ('#6E665C', 0.3, 9)], 7,
                      streak=(0.3, 1.0), speckle=0.07, pool=0.16)),
    ('coast', wash('#86B2AA', [('#9CC1B4', 0.5, 3), ('#6F9EA0', 0.45, 4), ('#B9CDB7', 0.2, 6)], 8, pool=0.06)),
    ('ocean', wash('#5A7F8E', [('#4E7486', 0.55, 3), ('#6A8F97', 0.4, 4), ('#465F70', 0.3, 6)], 9, pool=0.06)),
]

atlas = np.zeros((N * 3, N * 3, 3), np.float32)
for i, (_, img) in enumerate(TERRAIN):
    r, c = divmod(i, 3)
    atlas[r * N:(r + 1) * N, c * N:(c + 1) * N] = img
Image.fromarray((atlas * 255).astype(np.uint8)).save(os.path.join(OUT, 'terrain.png'), optimize=True)

# Paper: soft cloudy value + fine fibres + tooth.
p = 0.5 + 0.18 * noise(50, 2, 6) + 0.25 * noise(51, 40, 120) + 0.35 * noise(52, 150, 256)
fib = noise(53, 20, 90, aniso=(1.0, 0.08))
p += 0.2 * np.clip(fib - 1.2, 0, None)
p = np.clip(0.5 + (p - p.mean()) * 0.25, 0, 1)
Image.fromarray((p * 255).astype(np.uint8), 'L').save(os.path.join(OUT, 'paper.png'), optimize=True)

# Hatching: two directions of irregular pen strokes; white = no ink.
yy, xx = np.mgrid[0:N, 0:N].astype(np.float32)
h = np.ones((N, N), np.float32)
jitter = noise(60, 3, 10) * 2.5
for k, (dx, dy, period, thresh) in enumerate(((1, 1, 8.0, 0.84), (1, -1, 16.0, 0.93))):
    phase = (xx * dx + yy * dy) / period * 1.0 + jitter * (k + 1) * 0.15
    # make the angle exactly periodic over N: (dx+dy)/period cycles must be integer per N
    line = 0.5 + 0.5 * np.cos(phase * 2 * np.pi)
    breaks = noise(61 + k, 6, 20, aniso=(dx, -dy)) > -0.4
    h = np.minimum(h, 1 - ((line > thresh) & breaks) * 0.85)
Image.fromarray((h * 255).astype(np.uint8), 'L').save(os.path.join(OUT, 'hatch.png'), optimize=True)
print('textures ->', os.path.abspath(OUT))
