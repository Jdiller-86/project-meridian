#!/usr/bin/env python3
"""Automated art-direction & cutout consistency gate for Project Meridian.

Checks raster assets under apps/web/public/ (or a targeted --path) against
the numeric rails in DESIGN.md:
  - Alpha edge-halo risk (<= 2.0% bright desaturated semi-transparent fringe)
  - Isolated floating specks (tiny opaque islands disconnected from the main figure)
  - Dark-ink density ceiling (<= 12.0% near-black pixels on non-mask art)
  - Exact duplicate files across asset directories

Usage:
  python3 apps/web/scripts/check_art.py
  python3 apps/web/scripts/check_art.py --strict
  python3 apps/web/scripts/check_art.py --path apps/web/public/assets/advisors/seal.webp --strict
"""

from __future__ import annotations

import argparse
import hashlib
import os
import sys
from collections import defaultdict, deque
from pathlib import Path

from PIL import Image

IMAGE_EXTS = {".png", ".webp", ".jpg", ".jpeg"}

# Assets intentionally rendered as solid silhouette masks or shader-tinted inputs.
SHADER_MASK_PATHS = {
    "assets/ambient/clouds/atlas.png",
    "assets/ui/chrome/population-inlay.png",
}

TIER_RULES = {
    "tier1_folio": {"max_dark_ink_pct": 12.0, "max_halo_pct": 2.0},
    "tier2_map": {"max_dark_ink_pct": 12.0, "max_halo_pct": 2.0},
    "tier3_ui": {"max_dark_ink_pct": 12.0, "max_halo_pct": 2.0},
}


def classify_tier(rel_posix: str) -> str:
    if rel_posix.startswith((
        "assets/units/",
        "assets/armies/",
        "assets/cities/",
        "assets/landmarks/",
        "assets/improvements/",
        "assets/terrain",
        "assets/ambient/",
    )):
        return "tier2_map"
    if rel_posix.startswith(("assets/ui/", "icons/")):
        return "tier3_ui"
    return "tier1_folio"


def count_floating_specks(alpha_bytes: bytes, w: int, h: int, max_speck_px: int = 4, min_gap: int = 4) -> int:
    """Count tiny opaque specks (<= max_speck_px) separated by >= min_gap px from any larger shape."""
    if w * h > 512 * 512:
        return 0
    visited = bytearray(w * h)
    components: list[list[tuple[int, int]]] = []
    for idx, a in enumerate(alpha_bytes):
        if a <= 64 or visited[idx]:
            continue
        q = deque([idx])
        visited[idx] = 1
        pts: list[tuple[int, int]] = []
        while q:
            cur = q.popleft()
            x, y = cur % w, cur // w
            pts.append((x, y))
            for ny in (y - 1, y, y + 1):
                if ny < 0 or ny >= h:
                    continue
                row = ny * w
                for nx in (x - 1, x, x + 1):
                    if nx < 0 or nx >= w:
                        continue
                    ni = row + nx
                    if not visited[ni] and alpha_bytes[ni] > 64:
                        visited[ni] = 1
                        q.append(ni)
        components.append(pts)

    if len(components) <= 1:
        return 0

    major = bytearray(w * h)
    for comp in components:
        if len(comp) > max_speck_px:
            for x, y in comp:
                major[y * w + x] = 1

    floating = 0
    for comp in components:
        if len(comp) > max_speck_px:
            continue
        near_major = False
        for x, y in comp:
            for ny in range(max(0, y - min_gap), min(h, y + min_gap + 1)):
                row = ny * w
                for nx in range(max(0, x - min_gap), min(w, x + min_gap + 1)):
                    if major[row + nx]:
                        near_major = True
                        break
                if near_major:
                    break
            if near_major:
                break
        if not near_major:
            floating += 1
    return floating


def inspect_image(path: Path, rel_posix: str) -> dict:
    with Image.open(path) as im:
        w, h = im.size
        has_alpha = im.mode in ("RGBA", "LA") or ("transparency" in im.info)
        rgba = im.convert("RGBA")
        pixels = list(rgba.getdata())

    fg_count = 0
    sat_sum = 0.0
    warm_sum = 0.0
    dark_ink = 0
    semi_total = 0
    semi_halo = 0

    for r, g, b, a in pixels:
        if a > 24:
            fg_count += 1
            rf, gf, bf = r / 255.0, g / 255.0, b / 255.0
            mx = max(rf, gf, bf)
            mn = min(rf, gf, bf)
            sat_sum += (mx - mn) / mx if mx > 1e-5 else 0.0
            warm_sum += rf - bf
            if mx < 0.25:
                dark_ink += 1
        if has_alpha and 20 < a < 210:
            semi_total += 1
            rf, gf, bf = r / 255.0, g / 255.0, b / 255.0
            mx = max(rf, gf, bf)
            mn = min(rf, gf, bf)
            sat = (mx - mn) / mx if mx > 1e-5 else 0.0
            if mx > 0.85 and sat < 0.15:
                semi_halo += 1

    fg_ratio = fg_count / max(1, w * h)
    halo_pct = (semi_halo / semi_total * 100.0) if (has_alpha and semi_total > 20 and fg_ratio < 0.96) else 0.0
    dark_ink_pct = (dark_ink / fg_count * 100.0) if fg_count else 0.0
    mean_sat = (sat_sum / fg_count) if fg_count else 0.0
    warmth = (warm_sum / fg_count) if fg_count else 0.0

    floating_specks = 0
    if has_alpha and fg_ratio < 0.95 and "atlas" not in path.name.lower():
        alpha_bytes = rgba.getchannel("A").tobytes()
        floating_specks = count_floating_specks(alpha_bytes, w, h)

    tier = classify_tier(rel_posix)
    rules = TIER_RULES[tier]
    issues = []
    if rel_posix not in SHADER_MASK_PATHS:
        if halo_pct > rules["max_halo_pct"]:
            issues.append(f"halo={halo_pct:.1f}% (> {rules['max_halo_pct']}%)")
        if floating_specks > 0:
            issues.append(f"floating_specks={floating_specks}")
        if dark_ink_pct > rules["max_dark_ink_pct"]:
            issues.append(f"dark_ink={dark_ink_pct:.1f}% (> {rules['max_dark_ink_pct']}%)")

    return {
        "rel": rel_posix,
        "tier": tier,
        "dims": f"{w}x{h}",
        "mean_sat": round(mean_sat, 3),
        "warmth": round(warmth, 3),
        "dark_ink_pct": round(dark_ink_pct, 1),
        "halo_pct": round(halo_pct, 1),
        "floating_specks": floating_specks,
        "issues": issues,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Check Project Meridian art assets against DESIGN.md rails.")
    parser.add_argument("--root", default="apps/web/public", help="Public asset root directory")
    parser.add_argument("--path", default="", help="Optional single file or subdirectory to inspect")
    parser.add_argument("--strict", action="store_true", help="Exit with code 1 if any violations are found")
    args = parser.parse_args()

    root = Path(args.root).resolve()
    target = Path(args.path).resolve() if args.path else root
    if not target.exists():
        print(f"ERROR: path does not exist: {target}", file=sys.stderr)
        return 2

    files: list[Path] = []
    if target.is_file():
        files = [target]
    else:
        for dirpath, _, filenames in os.walk(target):
            for fn in sorted(filenames):
                p = Path(dirpath) / fn
                if p.suffix.lower() in IMAGE_EXTS:
                    files.append(p)

    hashes: dict[str, list[str]] = defaultdict(list)
    flagged = []
    for p in files:
        try:
            rel = p.relative_to(root).as_posix()
        except ValueError:
            rel = p.name
        digest = hashlib.sha256(p.read_bytes()).hexdigest()
        hashes[digest].append(rel)
        res = inspect_image(p, rel)
        if res["issues"]:
            flagged.append(res)

    dupes = [paths for paths in hashes.values() if len(paths) > 1]

    print(f"Art check scanned {len(files)} images under {target}")
    print(f"Flagged assets: {len(flagged)} | Exact duplicate groups: {len(dupes)}")
    for item in flagged[:40]:
        print(f"  [WARN] {item['rel']} ({item['tier']}, {item['dims']}): {', '.join(item['issues'])}")
    if len(flagged) > 40:
        print(f"  ... and {len(flagged) - 40} more flagged assets")
    for group in dupes:
        print(f"  [DUPE] {' == '.join(group)}")

    if args.strict and (flagged or dupes):
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
