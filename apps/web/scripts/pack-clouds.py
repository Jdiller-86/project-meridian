"""Pack broad shadow masks from the original painted cloud frames."""
import json
from pathlib import Path

from PIL import Image, ImageFilter

root = Path(__file__).resolve().parents[1] / "public/assets/ambient/clouds"
sheet = json.loads((root / "atlas.json").read_text())
size = sheet["meta"]["size"]
atlas = Image.new("RGBA", (size["w"], size["h"]))
for name, entry in sheet["frames"].items():
    cloud = Image.open(root / "frames" / name).convert("RGBA")
    # Smooth the brushwork before extracting the silhouette. Only the narrow
    # penumbra varies in opacity; terrain receives one even shadow inside it.
    density = cloud.getchannel("A").filter(ImageFilter.GaussianBlur(7))
    mask = density.point(lambda a: max(0, min(255, (a - 68) * 11)))
    cloud.putalpha(mask.filter(ImageFilter.GaussianBlur(2)))
    frame = entry["frame"]
    atlas.paste(cloud, (frame["x"], frame["y"]))
atlas.save(root / "atlas.png", optimize=True)
