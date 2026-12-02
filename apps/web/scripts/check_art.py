#!/usr/bin/env python3
"""Automated art-direction, cutout & proof-sheet gate for Project Meridian.

Checks raster assets under apps/web/public/ (or a targeted --path) against
the numeric rails in DESIGN.md and docs/audit/art-acceptance-protocol.md:
  - Alpha edge-halo risk (<= 2.0% bright desaturated semi-transparent fringe)
  - Isolated floating specks (tiny opaque islands disconnected from the main figure)
  - Edge clipping on transparent sprites (opaque foreground touching canvas border)
  - Dark-ink density ceiling (<= 12.0% near-black pixels on non-mask art)
  - Exact duplicate files across gameplay assets
  - Optional --proof <png> 4-panel visual inspection sheet (parchment, #FF00FF
    magenta, 1:1 anchor side-by-side, and play-size + grayscale silhouette)

Usage:
  python3 apps/web/scripts/check_art.py
  python3 apps/web/scripts/check_art.py --strict
  python3 apps/web/scripts/check_art.py --path apps/web/public/assets/advisors/seal.webp --proof /tmp/proof.png --strict
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import struct
import sys
from collections import defaultdict, deque
from pathlib import Path

from PIL import Image, ImageDraw, ImageOps

IMAGE_EXTS = {".png", ".webp", ".jpg", ".jpeg"}

# Assets intentionally rendered as solid silhouette masks or shader-tinted inputs.
SHADER_MASK_PATHS = {
    "assets/ambient/clouds/atlas.png",
    "assets/ui/chrome/population-inlay.png",
    "assets/ui/chrome/city-seal-ribbon.png",
}

# Dark pine surfaces and the narrow territory ink stroke are deliberate materials.
# They still receive the normal cutout checks.
DARK_SURFACES = {
    "assets/ui/chrome/topbar_wood.png",
    "assets/ui/chrome/topbar_strip.png",
    "assets/ui/chrome/topbar_left.png",
    "assets/ui/chrome/topbar_right.png",
    "assets/ui/frames/dark_panel.png",
    "assets/ui/chrome/city-seal.png",
    "assets/ui/chrome/unit-marker.png",
    "assets/ui/folio/embassy.webp",
    "assets/ui/folio/pine.webp",
    "assets/ui/tactical/territory-rule.png",
}

# These historical sheets and their frames are kept for reference. The game uses
# the era city atlas, procedural ground/fog, and the earth road texture instead.
REFERENCE_PREFIXES = tuple(json.loads(Path(__file__).with_name("reference-art.json").read_text()))

# Transparent assets that intentionally tile or bleed to canvas edges.
EDGE_BLEED_ALLOW_PREFIXES = (
    "assets/ui/chrome/",
    "assets/ui/cursors/",
    "assets/ui/folio/",
    "assets/ui/frames/",
    "assets/ui/tactical/",
    "assets/terrain_connected/",
)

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


def has_edge_clip(alpha_bytes: bytes, w: int, h: int) -> bool:
    """Detect whether opaque pixels touch the outer 1px border of a transparent cutout."""
    if w < 16 or h < 16:
        return False
    top_bot = any(alpha_bytes[x] > 128 or alpha_bytes[(h - 1) * w + x] > 128 for x in range(w))
    if top_bot:
        return True
    return any(alpha_bytes[y * w] > 128 or alpha_bytes[y * w + (w - 1)] > 128 for y in range(h))


def inspect_image(path: Path, rel_posix: str) -> dict:
    with Image.open(path) as im:
        w, h = im.size
        has_alpha = im.mode in ("RGBA", "LA") or ("transparency" in im.info)
        rgba = im.convert("RGBA")
        pixels = struct.iter_unpack("4B", rgba.tobytes())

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
    clipped = False
    if has_alpha and fg_ratio < 0.95 and "atlas" not in path.name.lower():
        alpha_bytes = rgba.getchannel("A").tobytes()
        floating_specks = count_floating_specks(alpha_bytes, w, h)
        if not rel_posix.startswith(EDGE_BLEED_ALLOW_PREFIXES):
            clipped = has_edge_clip(alpha_bytes, w, h)

    tier = classify_tier(rel_posix)
    rules = TIER_RULES[tier]
    issues = []
    if rel_posix not in SHADER_MASK_PATHS:
        # The unit ring supplies alpha for Pixi's civilization tint.
        if halo_pct > rules["max_halo_pct"] and rel_posix != "assets/ui/tactical/frames/unit_ring_wash.png":
            issues.append(f"halo={halo_pct:.1f}% (> {rules['max_halo_pct']}%)")
        if floating_specks > 0:
            issues.append(f"floating_specks={floating_specks}")
        if clipped:
            issues.append("edge_clipped")
        if dark_ink_pct > rules["max_dark_ink_pct"] and rel_posix not in DARK_SURFACES:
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
        "clipped": clipped,
        "issues": issues,
    }


def generate_proof_sheet(candidate_path: Path, anchor_path: Path | None, res: dict, out_path: Path) -> None:
    """Build a 4-panel visual acceptance proof sheet for manual Anti-AI-ism review."""
    cand = Image.open(candidate_path).convert("RGBA")
    pw, ph = 320, 320
    pad = 16
    hdr = 52
    W = pw * 2 + pad * 3
    H = hdr + ph * 2 + pad * 3 + 44
    sheet = Image.new("RGB", (W, H), (242, 238, 230))
    draw = ImageDraw.Draw(sheet)
    draw.rectangle([0, 0, W, hdr], fill=(38, 34, 30))
    status = "PASS" if not res["issues"] else "FLAGGED: " + ", ".join(res["issues"])
    draw.text((14, 10), f"PROOF: {res['rel']} ({res['tier']}, {res['dims']})", fill=(244, 237, 222))
    draw.text((14, 30), f"Sat={res['mean_sat']} Warm={res['warmth']} Ink={res['dark_ink_pct']}% Halo={res['halo_pct']}% | {status}", fill=(220, 208, 186))

    def paste_centered(im: Image.Image, x0: int, y0: int, box_w: int, box_h: int, bg: tuple[int, int, int], label: str) -> None:
        draw.rectangle([x0, y0, x0 + box_w, y0 + box_h], fill=bg, outline=(160, 150, 136))
        copy = im.copy()
        copy.thumbnail((box_w - 24, box_h - 38), Image.Resampling.LANCZOS)
        sheet.paste(copy, (x0 + (box_w - copy.width) // 2, y0 + 26 + (box_h - 34 - copy.height) // 2), copy)
        draw.text((x0 + 8, y0 + 6), label, fill=(255, 255, 255) if bg == (255, 0, 255) else (38, 34, 30))

    paste_centered(cand, pad, hdr + pad, pw, ph, (244, 237, 222), "1. Warm Parchment (#F4EDDE)")
    paste_centered(cand, pad * 2 + pw, hdr + pad, pw, ph, (255, 0, 255), "2. Cutout Stress Test (#FF00FF)")

    x3, y3 = pad, hdr + pad * 2 + ph
    draw.rectangle([x3, y3, x3 + pw, y3 + ph], fill=(244, 237, 222), outline=(160, 150, 136))
    draw.text((x3 + 8, y3 + 6), "3. Tier Anchor Comparison", fill=(38, 34, 30))
    if anchor_path and anchor_path.exists():
        anc = Image.open(anchor_path).convert("RGBA")
        anc.thumbnail((pw // 2 - 14, ph - 44), Image.Resampling.LANCZOS)
        c2 = cand.copy()
        c2.thumbnail((pw // 2 - 14, ph - 44), Image.Resampling.LANCZOS)
        sheet.paste(anc, (x3 + 8, y3 + 32 + (ph - 40 - anc.height) // 2), anc)
        sheet.paste(c2, (x3 + pw // 2 + 6, y3 + 32 + (ph - 40 - c2.height) // 2), c2)
    else:
        draw.text((x3 + 12, y3 + ph // 2), "Pass --anchor <path> to compare", fill=(90, 80, 70))

    x4, y4 = pad * 2 + pw, hdr + pad * 2 + ph
    draw.rectangle([x4, y4, x4 + pw, y4 + ph], fill=(244, 237, 222), outline=(160, 150, 136))
    draw.text((x4 + 8, y4 + 6), "4. Play Scale (48px / 32px) & Grayscale", fill=(38, 34, 30))
    gray_bg = Image.new("RGBA", cand.size, (244, 237, 222, 255))
    gray_bg.alpha_composite(cand)
    gray = ImageOps.grayscale(gray_bg.convert("RGB")).convert("RGBA")
    gray.thumbnail((160, 160), Image.Resampling.LANCZOS)
    sheet.paste(gray, (x4 + 14, y4 + 42), gray)
    for idx, sz in enumerate((64, 48, 32)):
        sm = cand.copy()
        sm.thumbnail((sz, sz), Image.Resampling.LANCZOS)
        sheet.paste(sm, (x4 + 210, y4 + 44 + idx * 82), sm)
        draw.text((x4 + 210, y4 + 44 + idx * 82 + sm.height + 2), f"{sz}px", fill=(60, 52, 44))

    out_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(out_path, optimize=True)
    print(f"Wrote 4-panel proof sheet: {out_path}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Check Project Meridian art assets against DESIGN.md rails.")
    parser.add_argument("--root", default="apps/web/public", help="Public asset root directory")
    parser.add_argument("--path", default="", help="Optional single file or subdirectory to inspect")
    parser.add_argument("--anchor", default="", help="Optional anchor image path for --proof comparison")
    parser.add_argument("--proof", default="", help="Optional output PNG path for 4-panel visual proof sheet (single file)")
    parser.add_argument("--strict", action="store_true", help="Exit with code 1 if any violations are found")
    parser.add_argument("--include-reference", action="store_true", help="Include retired reference art in the release checks")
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
    reference_count = 0
    reference_flags = 0
    last_res = None
    for p in files:
        try:
            rel = p.relative_to(root).as_posix()
        except ValueError:
            rel = p.name
        res = inspect_image(p, rel)
        reference = rel.startswith(REFERENCE_PREFIXES)
        if reference and not args.path and not args.include_reference:
            reference_count += 1
            reference_flags += bool(res["issues"])
            continue
        hashes[hashlib.sha256(p.read_bytes()).hexdigest()].append(rel)
        last_res = res
        if res["issues"]:
            flagged.append(res)

    if args.proof and len(files) == 1 and last_res is not None:
        default_anchor = root / {
            "tier1_folio": "assets/title/chart.webp",
            "tier2_map": "assets/units/warrior/frames/idle_se.png",
            "tier3_ui": "assets/ui/actions/frames/end_turn.png",
        }[last_res["tier"]]
        anchor = Path(args.anchor).resolve() if args.anchor else default_anchor
        generate_proof_sheet(files[0], anchor, last_res, Path(args.proof).resolve())

    dupes = [paths for paths in hashes.values() if len(paths) > 1]

    print(f"Art check scanned {len(files)} images under {target}")
    if reference_count:
        print(f"Historical reference images: {reference_count}, {reference_flags} flagged (use --include-reference for details)")
    print(f"Flagged assets: {len(flagged)} | Exact duplicate groups: {len(dupes)}")
    for item in flagged:
        print(f"  [WARN] {item['rel']} ({item['tier']}, {item['dims']}): {', '.join(item['issues'])}")
    for group in dupes:
        print(f"  [DUPE] {' == '.join(group)}")

    if args.strict and (flagged or dupes):
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
