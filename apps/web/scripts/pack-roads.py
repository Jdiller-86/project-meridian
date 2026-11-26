"""Pack the original brushwork and its tile-aligned junctions into one Pixi atlas."""
import json
import math
from pathlib import Path
from PIL import Image, ImageChops, ImageDraw, ImageOps

root = Path(__file__).resolve().parents[1] / "public/assets/terrain_connected/roads"
frames = {p.stem: Image.open(p).convert("RGBA") for p in sorted((root / "frames").glob("*.png"))}
size = (276, 138)
cx, cy = 138, 69
# The renderer oversizes these frames by 6%. Clip one pixel beyond the shared edge.
rx, ry = round(cx / 1.06) + 1, round(cy / 1.06) + 1
diamond = Image.new("L", size)
ImageDraw.Draw(diamond).polygon([(cx-rx,cy),(cx,cy-ry),(cx+rx,cy),(cx,cy+ry)], fill=255)

# The source illustrations fill a whole tile. Keep the painted ruts and
# shoulder, and register each narrow track to the 2:1 map projection.
for name, original in list(frames.items()):
    if "cross" in name:
        continue
    track = Image.new("RGBA", size)
    for x in range(original.width):
        column = original.crop((x, 0, x + 1, original.height))
        bounds = column.getchannel("A").getbbox()
        if not bounds:
            continue
        _, top, _, bottom = bounds
        center = (top + bottom) / 2
        if name in ("road_nw_se", "road_ne_sw"):
            slope = 0.5 if name == "road_nw_se" else -0.5
            center = cy + (x - cx) * slope
        elif name == "road_end_se":
            center = 36 + (x - 46) / 2
        elif name == "road_end_sw":
            center = 36 + (size[0] - 1 - x - 46) / 2
        height = max(1, round((bottom - top) * 0.30))
        ink = column.crop((0, top, 1, bottom)).resize((1, height), Image.Resampling.LANCZOS)
        track.paste(ink, (x, round(center - height / 2)))
    frames[name] = track

def arm(direction, kind):
    # Build a right-facing SE or NE half, then flip it for the western exits.
    south = direction in (0, 1)
    if kind == "end":
        name = "road_end_se" if south else "road_end_sw"
        art = frames[name] if south else ImageOps.mirror(frames[name])
        # Keep the milestone at the center; the original has a short tail behind it.
        if not south:
            art = ImageOps.flip(art)
        start = (46, 36 if south else 102)
    else:
        art = frames["road_nw_se" if south else "road_ne_sw"]
        start = (cx, cy)
    x, y = start
    strip = art.crop((0 if kind == "end" else x-5, 0, size[0], size[1]))
    layer = Image.new("RGBA", size)
    layer.alpha_composite(strip, (cx-x if kind == "end" else cx-5, cy-y))
    return ImageOps.mirror(layer) if direction in (1,2) else layer

def bend(directions):
    # Sweep a curved brushstroke between two edge midpoints. Starting slightly
    # outside the diamond lets the same clipping edge join bends and straights.
    exits = [(65, 32.5), (-65, 32.5), (-65, -32.5), (65, -32.5)]
    (ax, ay), (bx, by) = [exits[d] for d in directions]
    art = frames["road_curve_n" if ay < 0 else "road_curve_s"]
    pixels = art.load()
    center = []
    for x in range(art.width):
        weights = [pixels[x, y][3] for y in range(art.height)]
        center.append(sum(y * w for y, w in enumerate(weights)) / max(1, sum(weights)))
    out = Image.new("RGBA", size)
    dst = out.load()
    # Map each pixel to the closest segment, including pixels between normals.
    nearest = [math.inf] * (size[0] * size[1])
    for n in range(-12, 112):
        t = n / 100
        u = (n + 1) / 100
        x0 = cx + (1-t)**2 * ax + t*t*bx
        y0 = cy + (1-t)**2 * ay + t*t*by
        dx = (1-u)**2 * ax + u*u*bx - (x0-cx)
        dy = (1-u)**2 * ay + u*u*by - (y0-cy)
        length = math.hypot(dx, dy)
        for x in range(max(0,int(x0)-30), min(size[0],int(x0)+31)):
            for y in range(max(0,int(y0)-30), min(size[1],int(y0)+31)):
                along = ((x-x0)*dx + (y-y0)*dy) / length**2
                along = max(0, min(1, along))
                distance = (x-x0-along*dx)**2 + (y-y0-along*dy)**2
                index = y*size[0] + x
                if distance >= nearest[index]:
                    continue
                nearest[index] = distance
                across = math.copysign(math.sqrt(distance), (y-y0)*dx - (x-x0)*dy)
                sx = round(73 + (n + along)*1.3)
                sy = round(center[sx] + across)
                dst[x, y] = pixels[sx, sy] if 0 <= sy < art.height else (0, 0, 0, 0)
    return out

for mask in range(1, 17):
    if mask in (15, 16):
        a, b = ("road_nw_se", "road_ne_sw") if mask == 15 else ("road_ne_sw", "road_nw_se")
        tile = Image.alpha_composite(frames[a], frames[b])
    elif mask in (5, 10):
        name = "road_nw_se" if mask == 5 else "road_ne_sw"
        tile = frames[name].copy()
    elif mask in (3, 6, 9, 12):
        tile = bend([d for d in range(4) if mask & (1 << d)])
    else:
        straight = 5 if mask & 5 == 5 else 10 if mask & 10 == 10 else 0
        tile = Image.new("RGBA", size)
        for direction in range(4):
            if (mask & ~straight) & (1 << direction):
                tile.alpha_composite(arm(direction, "end" if mask.bit_count()==1 else "straight"))
        if straight:
            tile.alpha_composite(frames["road_nw_se" if straight == 5 else "road_ne_sw"])
    tile.putalpha(ImageChops.multiply(tile.getchannel("A"), diamond))
    frames[f"tile_{mask}"] = tile

atlas = Image.new("RGBA", (4*size[0], ((len(frames)+3)//4)*size[1]))
entries = {}
for i, (name, image) in enumerate(frames.items()):
    x, y = i % 4 * size[0], i // 4 * size[1]
    atlas.paste(image, (x,y))
    entries[name+".png"] = {"frame":{"x":x,"y":y,"w":size[0],"h":size[1]},
        "rotated":False,"trimmed":False,"spriteSourceSize":{"x":0,"y":0,"w":size[0],"h":size[1]},
        "sourceSize":{"w":size[0],"h":size[1]},"anchor":{"x":.5,"y":.5}}
atlas.save(root / "atlas.png", optimize=True)
meta = {"image":"atlas.png","format":"RGBA8888","size":{"w":atlas.width,"h":atlas.height},"scale":"1"}
(root/"atlas.json").write_text(json.dumps({"frames":entries,"meta":meta},indent=2)+"\n")
