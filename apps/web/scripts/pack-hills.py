"""Register the original hill brushwork on the same ground diamond as its neighbors."""
import json
from pathlib import Path

from PIL import Image

assets = Path(__file__).resolve().parents[1] / "public/assets"
tiles = assets / "terrain_suite/tiles"
slots = json.loads((tiles / "atlas.json").read_text())["frames"]
atlas = Image.open(tiles / "atlas.png").convert("RGBA")

for variant in range(3):
    name = f"hills_{variant}.png"
    ground = Image.open(tiles / "frames" / f"grassland_{variant}.png").convert("RGBA")
    relief = Image.open(assets / "terrain_connected/features/frames" / name).convert("RGBA")
    relief = relief.crop(relief.getchannel("A").point(lambda a: 255 if a > 20 else 0).getbbox())
    relief.thumbnail((228, 132), Image.Resampling.LANCZOS)
    left = (ground.width - relief.width) // 2
    top = 176 - relief.height
    alpha = relief.getchannel("A")
    for x in range(relief.width):
        bounds = alpha.crop((x, 0, x + 1, relief.height)).point(lambda a: a > 20).getbbox()
        if not bounds:
            continue
        # Keep the crest in ink. Let the near slope give way to meadow at
        # its actual footing, including where it meets a neighboring diamond.
        foot = min(bounds[3], ground.height - abs(left + x - ground.width / 2) / 2 - top)
        for y in range(max(0, int(foot) - 20), relief.height):
            fade = max(0, min(1, (foot - y) / 20))
            alpha.putpixel((x, y), round(alpha.getpixel((x, y)) * fade))
    relief.putalpha(alpha)
    ground.alpha_composite(relief, (left, top))
    ground.save(tiles / "frames" / name, optimize=True)
    slot = slots[name]["frame"]
    atlas.paste(ground, (slot["x"], slot["y"]))

atlas.save(tiles / "atlas.png", optimize=True)
