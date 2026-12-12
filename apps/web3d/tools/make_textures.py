"""Paint the tileable watercolour textures for the 3D prototype.

    python3 apps/web3d/tools/make_textures.py

No texture tool ships with this environment ("texturecraft" is not on pip or
npm), so the washes are painted here with band-limited FFT noise, which tiles
seamlessly by construction. Every terrain gets its own hand: a base wash,
drifting secondary pigments, pooled edges where a wash dried, granulation, and
its own marks (grass strokes and flowers, dune ripples, rock striations and
cracks, contour hatching on hills, leaf litter, lichen, frost).

Outputs (public/textures):
  terrain.webp  3x3 atlas of 1024px ground textures, one per terrain type
  paper.png     ivory paper grain + fibre, used as a multiply layer
  hatch.png     sepia cross-hatching strokes used in shadow
Colours follow DESIGN.md's Tier 2 map washes and the shipped 2D ground tiles.
"""
import os

import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'textures')
os.makedirs(OUT, exist_ok=True)
N = 1024
_cache = {}


def noise(seed, lo, hi, aniso=(1.0, 1.0), n=N, angle=0.0):
    """Periodic noise keeping spatial frequencies between lo and hi cycles per tile."""
    key = (seed, lo, hi, aniso, n, angle)
    if key in _cache:
        return _cache[key]
    rng = np.random.default_rng(seed)
    f = np.fft.fft2(rng.standard_normal((n, n)))
    fy0 = np.fft.fftfreq(n)[:, None] * n
    fx0 = np.fft.fftfreq(n)[None, :] * n
    c, s = np.cos(angle), np.sin(angle)
    fx = (fx0 * c - fy0 * s) * aniso[0]
    fy = (fx0 * s + fy0 * c) * aniso[1]
    r = np.sqrt(fx * fx + fy * fy)
    mask = np.exp(-((np.log(np.maximum(r, 1e-6)) - np.log((lo * hi) ** 0.5)) ** 2) / (2 * (np.log(hi / lo) / 2.5) ** 2))
    mask[0, 0] = 0
    out = np.real(np.fft.ifft2(f * mask))
    out -= out.mean()
    out /= out.std() + 1e-9
    _cache[key] = out
    return out


def hexrgb(h):
    h = h.lstrip('#')
    return np.array([int(h[i:i + 2], 16) for i in (0, 2, 4)], dtype=np.float32) / 255


def lay(img, col, mask):
    """Glaze a pigment over the image where mask (0..1) says."""
    m = np.clip(mask, 0, 1)[..., None]
    return img * (1 - m) + hexrgb(col) * m


def multiply(img, col, mask):
    """A transparent wash darkens like real pigment instead of covering."""
    m = np.clip(mask, 0, 1)[..., None]
    return img * (1 - m + m * hexrgb(col))


def isolines(field, spacing, width):
    """Thin lines along a field's contours (dune ripples, hill hatching, cracks)."""
    f = field / spacing
    d = np.abs(f - np.round(f))
    return np.clip(1 - d / width, 0, 1) ** 2


def strokes(seed, density, length, angle, thresh):
    """Short directional brush marks: thresholded anisotropic noise."""
    s = noise(seed, density * 0.6, density * 1.4, aniso=(1.0, length), angle=angle)
    return np.clip((s - thresh) / 0.9, 0, 1)


def speckle(seed, density, thresh):
    s = noise(seed, density * 0.7, density * 1.3)
    return np.clip((s - thresh) * 2.0, 0, 1)


def base(col, seed, accents, blotch=0.05, pool=0.08):
    img = np.ones((N, N, 3), np.float32) * hexrgb(col)
    for i, (c, amount, scale) in enumerate(accents):
        m = np.clip((noise(seed + i * 17, scale * 0.6, scale * 1.6) - 0.3) * 0.8, 0, 1) * amount * 0.6
        img = lay(img, c, m)
    img *= (1 + blotch * noise(seed + 101, 2, 6))[..., None]
    # pooled pigment along the dried edge of each wash
    edge = np.abs(noise(seed + 202, 3, 8))
    img *= (1 - pool * np.exp(-(edge / 0.1) ** 2))[..., None]
    return img


def granulate(img, seed, amount=0.03):
    g = noise(seed + 404, 180, 420)
    return img * (1 + amount * g)[..., None]


def grassland():
    img = base('#8E9F52', 1, [('#6F8746', 0.55, 4), ('#A9A85C', 0.4, 3), ('#5F7A44', 0.3, 7)])
    for k, (col, amt) in enumerate((('#5E7740', 0.45), ('#B4B868', 0.35), ('#4F6A3A', 0.3))):
        img = lay(img, col, strokes(10 + k, 70, 5.0, 0.35 + k * 0.4, 1.3) * amt)
    img = lay(img, '#E9DFA8', speckle(20, 160, 2.2) * 0.8)  # cream flowers
    img = lay(img, '#B8603F', speckle(21, 150, 2.5) * 0.6)  # poppies
    img = lay(img, '#D9B54E', speckle(22, 140, 2.3) * 0.6)  # buttercups
    return granulate(img, 1)


def plains():
    img = base('#BCA45E', 2, [('#A08F4E', 0.5, 4), ('#CDB06A', 0.45, 3), ('#8E914F', 0.35, 6)])
    for k, (col, amt) in enumerate((('#9C8746', 0.45), ('#D7BE78', 0.4), ('#7F8649', 0.25))):
        img = lay(img, col, strokes(30 + k, 60, 6.0, 1.2 + k * 0.25, 1.25) * amt)
    img = multiply(img, '#9A8656', isolines(noise(33, 2, 5), 0.9, 0.04) * 0.25)  # field furrows
    img = lay(img, '#EAD9A0', speckle(34, 150, 2.4) * 0.5)
    return granulate(img, 2)


def forest():
    img = base('#6E7D47', 3, [('#58683D', 0.6, 5), ('#7F8A4C', 0.35, 3), ('#7C5C42', 0.25, 8)])
    img = lay(img, '#4A5A35', strokes(40, 50, 3.0, 0.8, 1.2) * 0.4)
    img = lay(img, '#8E6A40', speckle(41, 120, 1.9) * 0.55)  # leaf litter
    img = lay(img, '#B07A3A', speckle(42, 140, 2.3) * 0.45)
    img = lay(img, '#3E4C2E', speckle(43, 60, 1.7) * 0.35)  # shade under canopy
    return granulate(img, 3, 0.035)


def hills():
    img = base('#A39A5E', 4, [('#8C8452', 0.5, 4), ('#B7A36A', 0.4, 3), ('#7C5C42', 0.25, 6)])
    img = lay(img, '#7E7A4A', strokes(50, 55, 4.0, 2.2, 1.3) * 0.35)
    # contour hatching like a surveyor's sketch of the slope
    img = multiply(img, '#6E5E44', isolines(noise(51, 1.5, 4), 0.55, 0.05) * 0.35)
    img = lay(img, '#C9B988', speckle(52, 130, 2.2) * 0.4)
    return granulate(img, 4)


def desert():
    img = base('#DCC089', 5, [('#D2AE72', 0.5, 3), ('#E6D2A2', 0.45, 4), ('#C79A62', 0.25, 7)])
    dunes = noise(60, 4, 12, aniso=(1.0, 0.35), angle=0.4)
    img = multiply(img, '#B38A58', isolines(dunes, 0.3, 0.09) * 0.45)
    img = lay(img, '#F0E2BC', isolines(dunes + 0.09, 0.3, 0.06) * 0.5)  # lit crest of each ripple
    img = lay(img, '#8E7456', speckle(61, 200, 2.6) * 0.6)  # pebbles
    return granulate(img, 5, 0.05)


def tundra():
    img = base('#A9A991', 6, [('#94957F', 0.5, 4), ('#C2BFA8', 0.45, 3), ('#7E8C74', 0.3, 6)])
    img = lay(img, '#8C9A6E', np.clip(noise(70, 10, 30) - 1.0, 0, 1) * 0.5)  # lichen
    img = lay(img, '#B49A6A', np.clip(noise(71, 12, 30) - 1.4, 0, 1) * 0.5)
    img = lay(img, '#F2EFE6', speckle(72, 120, 1.8) * 0.6)  # frost
    img = lay(img, '#7B7466', strokes(73, 50, 3.0, 0.2, 1.4) * 0.3)
    return granulate(img, 6)


def mountain():
    img = base('#9C907E', 7, [('#827768', 0.55, 5), ('#B3A894', 0.4, 3), ('#6E665C', 0.3, 9)], pool=0.14)
    strata = noise(80, 6, 20, aniso=(1.0, 0.15), angle=1.4)
    img *= (1 + 0.045 * strata)[..., None]
    img = multiply(img, '#5E554A', isolines(noise(81, 6, 18), 0.8, 0.025) * 0.6)  # cracks
    img = lay(img, '#C8BFAE', np.clip(noise(82, 8, 24) - 0.9, 0, 1) * 0.45)  # lit facets
    img = lay(img, '#7E8A6A', np.clip(noise(83, 10, 30) - 1.5, 0, 1) * 0.35)  # moss
    return granulate(img, 7, 0.06)


def coast():
    img = base('#86B2AA', 8, [('#9CC1B4', 0.5, 3), ('#6F9EA0', 0.45, 4), ('#B9CDB7', 0.2, 6)], pool=0.05)
    img = lay(img, '#B4D0C0', isolines(noise(90, 3, 9, aniso=(1.0, 0.5)), 0.6, 0.05) * 0.3)  # sand ripples below
    return granulate(img, 8, 0.02)


def ocean():
    img = base('#5A7F8E', 9, [('#4E7486', 0.55, 3), ('#6A8F97', 0.4, 4), ('#465F70', 0.3, 6)], pool=0.05)
    img = multiply(img, '#41596A', np.clip(noise(91, 2, 6) - 0.4, 0, 1) * 0.18)
    return granulate(img, 9, 0.02)


TERRAIN = [grassland, plains, forest, hills, desert, tundra, mountain, coast, ocean]  # matches terrain.ts

atlas = np.zeros((N * 3, N * 3, 3), np.float32)
for i, paint in enumerate(TERRAIN):
    r, c = divmod(i, 3)
    atlas[r * N:(r + 1) * N, c * N:(c + 1) * N] = np.clip(paint(), 0, 1)
    print('painted', paint.__name__)
Image.fromarray((atlas * 255).astype(np.uint8)).save(os.path.join(OUT, 'terrain.webp'), quality=90, method=6)

# Paper: soft cloudy value + fine fibres + tooth.
M = 512
p = 0.5 + 0.18 * noise(50, 2, 6, n=M) + 0.25 * noise(51, 40, 120, n=M) + 0.35 * noise(52, 150, 256, n=M)
fib = noise(53, 20, 90, aniso=(1.0, 0.08), n=M)
p += 0.2 * np.clip(fib - 1.2, 0, None)
p = np.clip(0.5 + (p - p.mean()) * 0.25, 0, 1)
Image.fromarray((p * 255).astype(np.uint8), 'L').save(os.path.join(OUT, 'paper.png'), optimize=True)

# Hatching: two directions of tapered, broken pen strokes; white = no ink.
yy, xx = np.mgrid[0:M, 0:M].astype(np.float32)
h = np.ones((M, M), np.float32)
jitter = noise(60, 3, 10, n=M) * 2.5
for k, (dx, dy, period, thresh) in enumerate(((1, 1, 8.0, 0.84), (1, -1, 16.0, 0.93))):
    phase = (xx * dx + yy * dy) / period + jitter * (k + 1) * 0.15
    line = 0.5 + 0.5 * np.cos(phase * 2 * np.pi)
    taper = np.clip(noise(61 + k, 6, 20, aniso=(dx, -dy), n=M) + 0.4, 0, 1)  # strokes fade at their ends
    pressure = 0.6 + 0.4 * np.clip(noise(63 + k, 2, 6, n=M) + 0.5, 0, 1)
    h = np.minimum(h, 1 - (line > thresh) * taper * pressure * 0.85)
Image.fromarray((h * 255).astype(np.uint8), 'L').save(os.path.join(OUT, 'hatch.png'), optimize=True)
print('textures ->', os.path.abspath(OUT))
