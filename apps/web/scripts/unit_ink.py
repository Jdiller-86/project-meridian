"""Measure the drawn rim at a common study size using the shipped unit paintings."""
import argparse
import csv
import json
import sys
from pathlib import Path

from PIL import Image, ImageOps, ImageFilter, ImageChops

assets = Path(__file__).resolve().parents[1] / "public/assets"
roster = json.loads((assets.parents[3] / "packages/content/data/units.json").read_text())


def outline(image):
    image = image.convert("RGBA")
    bounds = image.getchannel("A").point(lambda a: 255 if a >= 32 else 0).getbbox()
    if bounds is None:
        raise ValueError("Empty painting")
    crop = image.crop(bounds)
    ratio = 128 / max(crop.size)
    study = ImageOps.expand(crop.resize(tuple(max(1, round(v * ratio)) for v in crop.size),
                                       Image.Resampling.LANCZOS), border=3)
    alpha = study.getchannel("A")
    solid = alpha.point(lambda a: 255 if a >= 128 else 0)
    inner = solid.filter(ImageFilter.MinFilter(3))
    # The first pixel of pigment inside the silhouette, then the next pixel in.
    rim = ImageChops.subtract(solid, inner)
    second = ImageChops.subtract(inner, inner.filter(ImageFilter.MinFilter(3)))
    value = study.convert("L")
    hist = value.histogram(mask=rim)
    inset = value.histogram(mask=second)
    return (sum(i * n for i, n in enumerate(hist)) / sum(hist),
            100 * sum(inset[:96]) / sum(inset))


def samples():
    formations = assets / "armies"
    meta = json.loads((formations / "atlas.json").read_text())
    with Image.open(formations / meta["meta"]["image"]) as fleet:
        for unit in roster:
            name = unit["id"]
            folder = assets / "units" / name
            unit_atlas = json.loads((folder / "atlas.json").read_text())
            with Image.open(folder / unit_atlas["meta"]["image"]) as sheet:
                third = "found" if "found_ne.png" in unit_atlas["frames"] else "attack"
                for action in ("idle", "move", third):
                    for facing in ("ne", "se", "nw", "sw"):
                        pose = f"{action}_{facing}"
                        filename = pose + ".png"
                        rect = unit_atlas["frames"][filename]["frame"]
                        x, y, w, h = (rect[k] for k in ("x", "y", "w", "h"))
                        tile = sheet.crop((x, y, x + w, y + h)).convert("RGBA")
                        with Image.open(folder / "frames" / filename) as source:
                            frame = source.convert("RGBA")
                            if frame.size != tile.size or frame.tobytes() != tile.tobytes():
                                raise ValueError(f"{name}/{filename}: atlas and standalone frame differ")
                        yield (name, "unit", pose, *outline(tile))
            if unit["attack"] <= 0:
                continue
            for pose in ("idle", "move", "attack"):
                for facing in ("ne", "se", "nw", "sw"):
                    key = f"{name}_{pose}_{facing}.png"
                    rect = meta["frames"][key]["frame"]
                    x, y, w, h = (rect[k] for k in ("x", "y", "w", "h"))
                    yield (name, "army", f"{pose}_{facing}", *outline(fleet.crop((x, y, x+w, y+h))))
            with Image.open(formations / "portraits" / (name + ".webp")) as portrait:
                yield (name, "army portrait", "portrait", *outline(portrait))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--csv", type=Path, help="Write one measurement for every frame and portrait")
    args = parser.parse_args()
    rows = list(samples())
    # The reference studies and comparison sizes are documented in DESIGN.md.
    # A formation packs three pieces and an emblem into the same study width.
    def passes(row):
        _, kind, _, outer, inner = row
        low, high, thin, thick = (100, 165, 0, 36) if kind == "unit" else (100, 148, 0, 42)
        return low <= outer <= high and thin <= inner <= thick

    if args.csv:
        with args.csv.open("w", newline="", encoding="utf-8") as out:
            writer = csv.writer(out, lineterminator="\n")
            writer.writerow(("unit", "asset", "pose", "rim luminance", "dark inner rim %", "result"))
            writer.writerows((*r[:3], round(r[3], 1), round(r[4], 1), "pass" if passes(r) else "review") for r in rows)
    failures = [r for r in rows if not passes(r)]
    for unit, kind, pose, outer, inner in failures:
        print(f"{unit} {kind} {pose}: rim {outer:.1f}, dark inner rim {inner:.1f}%", file=sys.stderr)
    print(f"Outline review: {len(rows)-len(failures)}/{len(rows)} paintings within the reference ranges.")
    sys.exit(bool(failures))
