"""Bake formation sprites from the directional unit paintings and army command art."""
import json
from pathlib import Path

from PIL import Image, ImageChops, ImageEnhance, ImageFilter, ImageOps

from unit_ink import outline

web = Path(__file__).resolve().parents[1]
assets = web / "public/assets"
out = assets / "armies"
(out / "portraits").mkdir(parents=True, exist_ok=True)
source = web / "scripts/army-art"
canvas_size = (256, 176)
frames = []


def tight(image):
    return image.crop(image.getchannel("A").point(lambda a: 255 if a >= 10 else 0).getbbox())


def cells(name, cols, rows):
    sheet = Image.open(source / (name + ".webp")).convert("RGBA")
    return [tight(sheet.crop((col * sheet.width // cols, row * sheet.height // rows,
                              (col + 1) * sheet.width // cols, (row + 1) * sheet.height // rows)))
            for row in range(rows) for col in range(cols)]


def scale(image, ratio):
    return image.resize((round(image.width * ratio), round(image.height * ratio)), Image.Resampling.LANCZOS)


standards = cells("standards", 3, 2)
officers = cells("officers", 4, 2)
leaders = cells("flight-leader", 2, 1)
mounted = {"horseman", "knight", "cavalry"}
machines = {"catapult", "cannon", "artillery", "gatling_gun", "tank"}
units = json.loads((web.parents[1] / "packages/content/data/units.json").read_text())

for unit in units:
    if unit["attack"] <= 0:
        continue
    kind, era, domain = unit["id"], unit["era"] - 1, unit["domain"]
    foot = domain == "land" and kind not in mounted | machines
    air, sea = domain == "air", domain == "naval"
    base = assets / "units" / kind / "frames"
    for facing in ("se", "sw", "ne", "nw"):
        east, south = facing.endswith("e"), facing.startswith("s")
        dx, dy = (1 if east else -1), (1 if south else -1)
        poses = {p: Image.open(base / f"{p}_{facing}.png").convert("RGBA") for p in ("idle", "move", "attack")}
        idle = poses["idle"].getchannel("A").point(lambda a: 255 if a >= 10 else 0).getbbox()
        anchor = ((idle[0] + idle[2]) / 2, idle[3])
        member_scale = min((60 if foot else 92) / (idle[2] - idle[0]),
                           (95 if foot else 82) / (idle[3] - idle[1]))
        # Space both wings laterally so each silhouette reads at normal map zoom.
        spread = 40 if foot else 52
        depth = 14 if foot else 19
        # Reserve room on both wings for the widest stride or extended weapon.
        for pose in poses.values():
            left, _, right, _ = pose.getchannel("A").getbbox()
            cx = (left + right) / 2 if air else anchor[0]
            reach = max(cx - left, right - cx)
            member_scale = min(member_scale, (canvas_size[0] / 2 - spread - 3) / reach)
        places = [(0, 6, depth), (1, -spread, 0), (2, spread, -depth)]
        for action in ("idle", "move", "attack"):
            image = Image.new("RGBA", canvas_size)
            positioned = [(i, canvas_size[0] // 2 + dx * across, 139 + dy * back) for i, across, back in places]
            for i, x, y in sorted(positioned, key=lambda v: v[2]):
                if i == 0 and (foot or air):
                    officer_era = 3 if kind == "rifleman" else era
                    command = leaders[0 if south else 1] if air else officers[officer_era + (0 if south else 4)]
                    if not east:
                        command = ImageOps.mirror(command)
                    stamp = scale(command, 100 / command.width if air else 90 / command.height)
                    image.alpha_composite(stamp, (round(x - stamp.width / 2), round(y - stamp.height)))
                else:
                    # The rear rank moves up while the leading rank strikes.
                    pose = "move" if i == 1 and action == "attack" else action
                    member = poses[pose]
                    factor = member_scale * (0.94 if i == 1 else 1)
                    stamp = scale(member, factor)
                    ax, ay = anchor
                    if air:
                        # The flight paintings use different offsets within their source cells.
                        left, _, right, ay = member.getchannel("A").getbbox()
                        ax = (left + right) / 2
                    image.alpha_composite(stamp, (round(x - ax * factor), round(y - ay * factor)))
                if i == 0 and not air:
                    flag_id = 4 if sea else 5 if kind in {"tank", "artillery"} else era
                    flag = standards[flag_id]
                    height = 70 if foot else 62 if kind in mounted else 45
                    flag = scale(flag, height / flag.height)
                    # The staff meets the officer's hand, a saddle, or the flagship's deck.
                    grip = 46 if foot else 39 if kind in mounted else 30
                    staff_x = x + dx * (13 if foot else -9)
                    if not east:
                        flag = ImageOps.mirror(flag)
                    pole = flag.width * (0.12 if east else 0.88)
                    image.alpha_composite(flag, (round(staff_x - pole), round(y - grip - flag.height * .86)))
            bounds = image.getbbox()
            assert bounds and bounds[0] > 0 and bounds[1] > 0 and bounds[2] < image.width and bounds[3] < image.height, (kind, facing, action, bounds)
            # Small riders, spars and gun barrels lose ink when the formation is reduced.
            rim_value, _ = outline(image)
            if rim_value > 140:
                alpha = image.getchannel("A")
                rim = ImageChops.subtract(alpha, alpha.filter(ImageFilter.MinFilter(7)))
                shade = ImageEnhance.Brightness(image).enhance(140 / rim_value)
                image = Image.composite(shade, image, rim)
            art = image.crop(bounds)
            frames.append((f"{kind}_{action}_{facing}.png", bounds, art))
            if facing == "se" and action == "idle":
                # The standalone HUD portrait needs a clear edge even when a spear
                # or a wing extends to the boundary of the packed formation.
                ImageOps.expand(art, border=2).save(out / "portraits" / (kind + ".webp"), lossless=True, method=6)

# Trim the transparent margins for storage, retaining a common origin for all animation frames.
atlas_width = 2048
x = y = row_height = 0
entries, stamps = {}, []
for key, (left, top, right, bottom), stamp in frames:
    if x + stamp.width + 4 > atlas_width:
        x, y, row_height = 0, y + row_height, 0
    rect = dict(x=x + 2, y=y + 2, w=stamp.width, h=stamp.height)
    entries[key] = dict(frame=rect, trimmed=True, rotated=False,
                        spriteSourceSize=dict(x=left, y=top, w=stamp.width, h=stamp.height),
                        sourceSize=dict(w=canvas_size[0], h=canvas_size[1]))
    stamps.append((stamp, (x + 2, y + 2)))
    x += stamp.width + 4
    row_height = max(row_height, stamp.height + 4)
atlas = Image.new("RGBA", (atlas_width, y + row_height))
for stamp, xy in stamps:
    atlas.paste(stamp, xy)
atlas.save(out / "atlas.webp", quality=94, method=6)
meta = dict(image="atlas.webp", scale="1", size=dict(w=atlas.width, h=atlas.height))
(out / "atlas.json").write_text(json.dumps(dict(frames=entries, meta=meta), separators=(",", ":")) + "\n")
