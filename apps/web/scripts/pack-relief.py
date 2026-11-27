"""Register painted landforms inside the same 2:1 diamond used for tile picking."""
import json
from pathlib import Path
from PIL import Image

root = Path(__file__).resolve().parents[1] / "public/assets/terrain_connected"
out = root / "relief"
out.mkdir(exist_ok=True)
width, height = 256, 128
variants = 6
atlas = Image.new("RGBA", (width * variants, height * 4))
frames = {}
roadside = Image.open(root / "features/roadside.png").convert("RGBA")
for row, terrain in enumerate(("forest", "hills", "mountain", "roadside")):
    for col in range(variants):
        name = f"{terrain}_{col}.png"
        if terrain == "roadside":
            source = roadside.crop((col*256, 0, (col+1)*256, 256))
        else:
            source = Image.open(root / "features/frames" / name).convert("RGBA")
        # Map relief uses a low side elevation. In the diamond's diagonal axes,
        # fitting the visible silhouette is an ordinary bounding-box calculation.
        elevation = .80 if terrain == "hills" else .90
        source = source.resize((source.width, round(source.height * elevation)), Image.Resampling.LANCZOS)
        alpha = source.getchannel("A")
        points = [(x + 2*y, x - 2*y) for y in range(source.height)
                  for x in range(source.width) if alpha.getpixel((x, y))]
        u, v = zip(*points)
        scale = (width - 8) / max(max(u)-min(u), max(v)-min(v))
        cu, cv = (min(u)+max(u))/2, (min(v)+max(v))/2
        left = round(width/2 - scale*(cu+cv)/2)
        top = round(height/2 - scale*(cu-cv)/4)
        stamp = Image.new("RGBA", (width, height))
        stamp.alpha_composite(source.resize((round(source.width*scale), round(source.height*scale)),
                                            Image.Resampling.LANCZOS), (left, top))
        # Filtering the ink can leave a few faint samples beyond its silhouette.
        pixels = stamp.load()
        for y in range(height):
            for x in range(width):
                if abs(x+.5-width/2) + 2*abs(y+.5-height/2) >= width/2-1:
                    pixels[x,y] = (0,0,0,0)
        atlas.paste(stamp, (col*width, row*height))
        frames[name] = {"frame":{"x":col*width,"y":row*height,"w":width,"h":height},
                        "rotated":False,"trimmed":False,"sourceSize":{"w":width,"h":height},
                        "spriteSourceSize":{"x":0,"y":0,"w":width,"h":height}}
atlas.save(out / "atlas.png", optimize=True)
(out / "atlas.json").write_text(json.dumps({"frames":frames,"meta":{
    "image":"atlas.png","scale":"1","size":{"w":atlas.width,"h":atlas.height}}}, indent=2) + "\n")
