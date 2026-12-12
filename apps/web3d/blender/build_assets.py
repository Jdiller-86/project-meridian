"""Build every 3D model for the Meridian 3D prototype, headless.

    /path/to/python-with-bpy apps/web3d/blender/build_assets.py [out_dir]

Models are assembled from simple solids in the sketchbook proportions of the
2D art (tall, lanky, faceless figures; terracotta roofs; straw, moss and slate
washes) and exported as one .glb per asset. Materials only carry a palette
colour and a name. The game's ink-and-wash shader adds paper grain, wash
pooling, hatching and the sepia pen line, so every asset shares one hand.

Scale: one map tile is 1.0 x 1.0 world units, +Y is up in glTF (Blender +Z).
Materials named "civ" or "civ_dark" are recoloured in game with the owner's colour.
"""
import json
import math
import os
import random
import sys

import bpy  # noqa: E402  (bpy must load before bmesh)
import bmesh
from mathutils import Euler, Matrix, Vector

OUT = sys.argv[-1] if len(sys.argv) > 1 and sys.argv[-1].endswith('models') else os.path.join(
    os.path.dirname(__file__), '..', 'models-src')
os.makedirs(OUT, exist_ok=True)

# DESIGN.md canonical palette, plus a few pigments the map figures need.
PALETTE = {
    'ivory': '#F4EDDE', 'vellum': '#E7DAC0', 'paper_shadow': '#D4C3A3',
    'ink': '#3B2D22', 'graphite': '#5A493A', 'charcoal': '#262D2A',
    'moss': '#6B8456', 'slate': '#5B707B', 'straw': '#C9A45C', 'brick': '#A94B3A',
    'umber': '#7C5C42', 'plum': '#6E5568',
    'civ': '#B53228', 'civ_dark': '#7E2A22',
    'skin': '#D9A97E', 'hair': '#5A3B25', 'linen': '#E9DCC0', 'ochre': '#D39A3C',
    'wood': '#8A6440', 'wood_light': '#B88B58', 'bark': '#5E4532',
    'terracotta': '#B9573A', 'plaster': '#E6D2AE', 'stone': '#B7AA94', 'stone_dark': '#8C8272',
    'leaf': '#5F7F45', 'leaf_light': '#86A257', 'leaf_autumn': '#C77A32', 'leaf_gold': '#D6A743',
    'pine': '#3F5E45', 'cypress': '#3D5640', 'wheat': '#D8B25A', 'hay': '#C99E4E',
    'iron': '#5B5552', 'rust': '#8E5235', 'gold': '#D9A93A', 'gem': '#7B5BA6',
    'coal': '#2E2B29', 'salt': '#EDE6D6', 'horse': '#8B5A36', 'horse_dark': '#4C3424',
    'cow': '#EFE6D4', 'cow_patch': '#4A3B30', 'fish': '#8FA3A8', 'silk': '#C4566B',
    'silk2': '#5E8C9A', 'dye': '#4D5FA0', 'wine': '#6B2C3A', 'spice': '#C0632E',
    'ivory_tusk': '#F1E6CC', 'oil': '#241F1C', 'sail': '#EFE3C8', 'water_deep': '#4E7486',
    'snow': '#F3F0E8', 'rock': '#9A8F80', 'rock_dark': '#6E665C', 'fire': '#E0913A',
    'sheep': '#EEE7D7',
}


def srgb(hexstr):
    h = hexstr.lstrip('#')
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    lin = [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c]
    return (*lin, 1.0)


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)


_mats = {}


def mat(name):
    m = bpy.data.materials.get(name)
    if m is None:
        m = bpy.data.materials.new(name)
        m.use_nodes = True
        bsdf = m.node_tree.nodes.get('Principled BSDF')
        bsdf.inputs['Base Color'].default_value = srgb(PALETTE[name])
        bsdf.inputs['Roughness'].default_value = 0.95
        m.diffuse_color = srgb(PALETTE[name])
    return m


def finish(obj, material, smooth=False):
    obj.data.materials.clear()
    obj.data.materials.append(mat(material))
    if smooth:
        for p in obj.data.polygons:
            p.use_smooth = True
    return obj


def cone(p0, p1, r0, r1, material, verts=8, smooth=True):
    """A tapered limb from p0 to p1."""
    p0, p1 = Vector(p0), Vector(p1)
    d = p1 - p0
    bpy.ops.mesh.primitive_cone_add(vertices=verts, radius1=r0, radius2=r1, depth=d.length,
                                    location=(p0 + p1) / 2)
    o = bpy.context.active_object
    o.rotation_mode = 'QUATERNION'
    o.rotation_quaternion = Vector((0, 0, 1)).rotation_difference(d.normalized())
    return finish(o, material, smooth)


def ball(c, r, material, scale=(1, 1, 1), sub=2, smooth=True, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=sub, radius=r, location=c)
    o = bpy.context.active_object
    o.scale = scale
    o.rotation_euler = rot
    return finish(o, material, smooth)


def box(c, size, material, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cube_add(size=1, location=c)
    o = bpy.context.active_object
    o.scale = size
    o.rotation_euler = rot
    return finish(o, material)


def cyl(c, r, h, material, verts=10, rot=(0, 0, 0), smooth=False):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=r, depth=h, location=c, rotation=rot)
    return finish(bpy.context.active_object, material, smooth)


def torus(c, R, r, material, rot=(0, 0, 0), arc=None):
    bpy.ops.mesh.primitive_torus_add(major_radius=R, minor_radius=r, major_segments=20,
                                     minor_segments=6, location=c, rotation=rot)
    o = bpy.context.active_object
    if arc is not None:  # keep only part of the ring, for bows
        bm = bmesh.new()
        bm.from_mesh(o.data)
        kill = [v for v in bm.verts if math.atan2(v.co.y, v.co.x) > arc or math.atan2(v.co.y, v.co.x) < -arc]
        bmesh.ops.delete(bm, geom=kill, context='VERTS')
        bm.to_mesh(o.data)
        bm.free()
    return finish(o, material, True)


def prism(c, w, d, h, material, rot_z=0.0, overhang=0.04):
    """Gable roof: ridge runs along local X."""
    bm = bmesh.new()
    w2, d2 = w / 2 + overhang, d / 2 + overhang
    vs = [bm.verts.new(v) for v in [(-w2, -d2, 0), (w2, -d2, 0), (w2, d2, 0), (-w2, d2, 0),
                                       (-w2, 0, h), (w2, 0, h)]]
    for f in [(0, 1, 5, 4), (2, 3, 4, 5), (0, 4, 3), (1, 2, 5), (0, 3, 2, 1)]:
        bm.faces.new([vs[i] for i in f])
    me = bpy.data.meshes.new('roof')
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new('roof', me)
    bpy.context.collection.objects.link(o)
    o.location = c
    o.rotation_euler = (0, 0, rot_z)
    return finish(o, material)


def hip(c, w, d, h, material, rot_z=0.0, overhang=0.04):
    """Four-sided pyramid roof."""
    bpy.ops.mesh.primitive_cone_add(vertices=4, radius1=1, radius2=0, depth=h,
                                    location=(c[0], c[1], c[2] + h / 2), rotation=(0, 0, math.pi / 4 + rot_z))
    o = bpy.context.active_object
    o.scale = ((w / 2 + overhang) * 1.414, (d / 2 + overhang) * 1.414, 1)
    return finish(o, material)


def rock(c, r, material, seed, squash=0.7, rough=0.28, sub=2):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=sub, radius=r, location=c)
    o = bpy.context.active_object
    rnd = random.Random(seed)
    for v in o.data.vertices:
        v.co *= 1 + (rnd.random() - 0.5) * rough
        v.co.z *= squash
        if v.co.z < -r * 0.25:
            v.co.z = -r * 0.25
    return finish(o, material)


def shade_flat(objs):
    for o in objs:
        for p in o.data.polygons:
            p.use_smooth = False


def export(name, ground=True):
    objs = [o for o in bpy.context.scene.objects if o.type == 'MESH']
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    bpy.ops.object.join()
    o = bpy.context.active_object
    o.name = name
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    # Auto-smooth: keep crisp creases so the ink pass can find edges.
    try:
        bpy.ops.object.shade_auto_smooth(angle=math.radians(40))
    except Exception:
        pass
    path = os.path.join(OUT, name + '.glb')
    anchor_path = os.path.join(OUT, name + '.anchors.json')
    if ANCHORS:
        # glTF is Y-up: Blender (x, y, z) -> (x, z, -y)
        with open(anchor_path, 'w') as fh:
            json.dump([[round(a[0], 4), round(a[2], 4), round(-a[1], 4)] for a in ANCHORS], fh)
        ANCHORS.clear()
    elif os.path.exists(anchor_path):
        os.remove(anchor_path)
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True,
                              export_apply=True, export_yup=True, export_normals=True,
                              export_texcoords=False)
    print('exported', name, len(o.data.vertices), 'verts')


# ---------------------------------------------------------------- figures
def figure(x=0.0, y=0.0, h=0.42, tunic='civ', cloak='ochre', stride=0.05, lean=0.0, headwear=None,
           skirt=True, arms='down', rot=0.0, hair=True, z0=0.0, legs=True):
    """Tall lanky storybook figure, faceless. Returns key joint positions."""
    s = h / 0.42
    R = Matrix.Rotation(rot, 4, 'Z')

    def P(px, py, pz):
        v = R @ Vector((px * s, py * s, pz * s))
        return (v.x + x, v.y + y, v.z + z0)

    hip_z, sh_z, head_z = 0.21, 0.335, 0.385
    # legs, long and thin, with sandals
    for side, fwd in (((-1, stride), (1, -stride)) if legs else ()):
        hipp = P(0.018 * side, 0, hip_z)
        knee = P(0.02 * side, fwd * 0.6, 0.11)
        foot = P(0.022 * side, fwd, 0.012)
        cone(hipp, knee, 0.014 * s, 0.011 * s, 'skin')
        cone(knee, foot, 0.011 * s, 0.008 * s, 'skin')
        box(P(0.022 * side, fwd + 0.01, 0.006), (0.02 * s, 0.045 * s, 0.012 * s), 'umber',
            rot=(0, 0, rot))
        cone(P(0.02 * side, fwd * 0.75, 0.035), P(0.02 * side, fwd * 0.62, 0.075), 0.013 * s, 0.012 * s,
             'umber')  # wrapped shins
    # tunic: a flared skirt cone + tapered torso
    if skirt:
        cone(P(0, 0, 0.15), P(0, 0, 0.25), 0.055 * s, 0.035 * s, tunic, verts=9, smooth=False)
    cone(P(0, 0, 0.23), P(0, lean, sh_z), 0.032 * s, 0.04 * s, tunic, verts=8)
    # a belt
    cyl(P(0, 0, 0.235), 0.036 * s, 0.012 * s, 'umber', verts=9)
    # cloak over one shoulder, angled
    if cloak:
        cone(P(-0.01, lean, sh_z + 0.005), P(0.0, lean - 0.01, 0.25), 0.045 * s, 0.05 * s, cloak, verts=7,
             smooth=False)
    # neck + head (blank face) + hair
    cone(P(0, lean, sh_z), P(0, lean * 1.1, head_z - 0.015), 0.01 * s, 0.009 * s, 'skin')
    ball(P(0, lean * 1.1, head_z + 0.008), 0.024 * s, 'skin', scale=(0.9, 0.95, 1.15))
    if hair:
        ball(P(0, lean * 1.1 - 0.006, head_z + 0.02), 0.024 * s, 'hair', scale=(0.95, 0.95, 0.85))
    if headwear == 'band':
        cyl(P(0, lean * 1.1, head_z + 0.016), 0.0245 * s, 0.009 * s, tunic, verts=10)
    elif headwear == 'brim':  # wide traveller's hat
        cyl(P(0, lean * 1.1, head_z + 0.028), 0.05 * s, 0.006 * s, 'straw', verts=12)
        cone(P(0, lean * 1.1, head_z + 0.03), P(0, lean * 1.1, head_z + 0.065), 0.026 * s, 0.008 * s, 'straw')
    elif headwear == 'hood':
        cone(P(0, lean * 1.1 - 0.008, head_z - 0.01), P(0, lean * 1.1 - 0.012, head_z + 0.055), 0.032 * s,
             0.004 * s, cloak or 'moss', smooth=False)
    elif headwear == 'helmet':
        ball(P(0, lean * 1.1, head_z + 0.022), 0.027 * s, 'iron', scale=(1, 1, 0.8))
        cone(P(0, lean * 1.1, head_z + 0.04), P(0, lean * 1.1 - 0.02, head_z + 0.075), 0.006 * s, 0.002 * s,
             tunic)
    sh_l, sh_r = P(-0.042, lean, sh_z - 0.008), P(0.042, lean, sh_z - 0.008)
    return dict(P=P, s=s, sh_l=sh_l, sh_r=sh_r, hip_z=hip_z, lean=lean)


def arm(sh, elbow, hand, s, material='skin', sleeve=None):
    cone(sh, elbow, 0.012 * s, 0.009 * s, sleeve or material)
    cone(elbow, hand, 0.009 * s, 0.007 * s, material)
    ball(hand, 0.009 * s, 'skin')


def base_disc():
    """No base disc: figures stand on the terrain. Kept for API symmetry."""


def build_warrior():
    reset()
    f = figure(headwear='band', cloak='ochre', stride=0.045)
    P, s = f['P'], f['s']
    # club arm (right) hanging forward
    arm(f['sh_r'], P(0.06, 0.02, 0.25), P(0.062, 0.05, 0.19), s)
    cone(P(0.062, 0.05, 0.19), P(0.075, 0.14, 0.09), 0.008 * s, 0.014 * s, 'wood')
    ball(P(0.077, 0.15, 0.08), 0.02 * s, 'wood', scale=(1, 1, 1.2), smooth=False)
    # shield arm (left) with round shield
    arm(f['sh_l'], P(-0.065, 0.02, 0.27), P(-0.06, 0.06, 0.25), s)
    cyl(P(-0.075, 0.075, 0.25), 0.075 * s, 0.012 * s, 'wood_light', verts=16,
        rot=(math.radians(80), 0, math.radians(-25)))
    torus(P(-0.075, 0.075, 0.25), 0.072 * s, 0.006 * s, 'umber', rot=(math.radians(80), 0, math.radians(-25)))
    ball(P(-0.078, 0.082, 0.25), 0.014 * s, 'iron', scale=(1, 0.6, 1))
    export('unit_warrior')


def build_swordsman():
    reset()
    f = figure(headwear='helmet', cloak='civ_dark', stride=0.04, tunic='civ')
    P, s = f['P'], f['s']
    box(P(0, 0.0, 0.29), (0.085 * s, 0.07 * s, 0.09 * s), 'iron')  # cuirass
    arm(f['sh_r'], P(0.065, 0.03, 0.27), P(0.07, 0.08, 0.25), s)
    cone(P(0.07, 0.08, 0.25), P(0.07, 0.2, 0.33), 0.008 * s, 0.003 * s, 'iron', verts=4, smooth=False)
    box(P(0.07, 0.085, 0.252), (0.035 * s, 0.008 * s, 0.008 * s), 'umber')
    arm(f['sh_l'], P(-0.065, 0.03, 0.27), P(-0.06, 0.06, 0.25), s)
    box(P(-0.07, 0.07, 0.25), (0.02 * s, 0.07 * s, 0.13 * s), 'civ', rot=(0, 0, math.radians(-15)))
    export('unit_swordsman')


def build_settler():
    reset()
    f = figure(headwear='brim', tunic='linen', cloak='moss', stride=0.06, lean=0.012)
    P, s = f['P'], f['s']
    # walking staff
    arm(f['sh_r'], P(0.06, 0.04, 0.27), P(0.07, 0.08, 0.25), s)
    cone(P(0.07, 0.11, 0.0), P(0.07, 0.07, 0.42), 0.006 * s, 0.005 * s, 'wood')
    # bundle on back with rolled blanket and a pot
    ball(P(0, -0.06, 0.31), 0.05 * s, 'straw', scale=(1, 0.75, 1.2), smooth=False)
    cyl(P(0, -0.065, 0.375), 0.022 * s, 0.11 * s, 'civ', rot=(0, math.pi / 2, 0), verts=8)
    ball(P(0.03, -0.09, 0.26), 0.02 * s, 'terracotta')
    arm(f['sh_l'], P(-0.05, -0.02, 0.27), P(-0.04, -0.04, 0.33), s)
    # a goat trotting beside
    gx, gy = 0.1, -0.06
    ball(P(gx, gy, 0.075), 0.04 * s, 'ivory', scale=(0.7, 1.3, 0.7))
    for dx, dy in ((-0.015, 0.03), (0.015, 0.03), (-0.015, -0.03), (0.015, -0.03)):
        cone(P(gx + dx, gy + dy, 0.06), P(gx + dx, gy + dy, 0.0), 0.006 * s, 0.004 * s, 'umber')
    ball(P(gx, gy + 0.06, 0.11), 0.018 * s, 'ivory', scale=(0.8, 1.3, 0.9))
    cone(P(gx - 0.008, gy + 0.065, 0.125), P(gx - 0.012, gy + 0.05, 0.15), 0.004 * s, 0.001 * s, 'umber')
    cone(P(gx + 0.008, gy + 0.065, 0.125), P(gx + 0.012, gy + 0.05, 0.15), 0.004 * s, 0.001 * s, 'umber')
    export('unit_settler')


def build_scout():
    reset()
    f = figure(headwear='hood', cloak='moss', tunic='umber', stride=0.06, lean=0.02)
    P, s = f['P'], f['s']
    arm(f['sh_r'], P(0.05, 0.05, 0.3), P(0.04, 0.09, 0.36), s)  # shading eyes / pointing
    arm(f['sh_l'], P(-0.055, 0.01, 0.26), P(-0.06, 0.03, 0.2), s)
    cone(P(-0.06, 0.04, 0.0), P(-0.06, 0.02, 0.4), 0.005 * s, 0.004 * s, 'wood')
    cyl(P(0.03, -0.04, 0.22), 0.025 * s, 0.05 * s, 'umber', verts=8)  # satchel
    export('unit_scout')


def build_archer():
    reset()
    f = figure(headwear='band', cloak=None, tunic='moss', stride=0.05)
    P, s = f['P'], f['s']
    # bow held out to the front-left, drawn
    arm(f['sh_l'], P(-0.045, 0.07, 0.31), P(-0.04, 0.13, 0.31), s)
    torus(P(-0.04, 0.12, 0.31), 0.12 * s, 0.0055 * s, 'wood', rot=(0, math.pi / 2, math.pi / 2), arc=1.1)
    cone(P(-0.04, 0.165, 0.41), P(-0.04, 0.165, 0.21), 0.0015 * s, 0.0015 * s, 'linen', verts=4)
    arm(f['sh_r'], P(0.04, 0.02, 0.31), P(0.0, 0.06, 0.31), s)
    cone(P(0.0, 0.06, 0.31), P(-0.04, 0.2, 0.31), 0.0025 * s, 0.0025 * s, 'wood', verts=4)
    # quiver
    cone(P(0.02, -0.04, 0.22), P(0.04, -0.05, 0.36), 0.016 * s, 0.018 * s, 'umber')
    for i in range(3):
        cone(P(0.035 + i * 0.006, -0.05, 0.35), P(0.04 + i * 0.008, -0.055, 0.39), 0.003 * s, 0.003 * s,
             'civ', verts=4)
    export('unit_archer')


def horse(x, y, rot=0.0, coat='horse', mane='horse_dark', scale=1.0, graze=False):
    R = Matrix.Rotation(rot, 4, 'Z')

    def P(px, py, pz):
        v = R @ Vector((px * scale, py * scale, pz * scale))
        return (v.x + x, v.y + y, v.z)
    s = scale
    ball(P(0, 0, 0.17), 0.07 * s, coat, scale=(0.62, 1.5, 0.68), rot=(0, 0, rot))  # barrel
    for dx, dy in ((-0.028, 0.07), (0.028, 0.08), (-0.028, -0.075), (0.028, -0.065)):
        cone(P(dx, dy, 0.16), P(dx, dy + 0.005, 0.08), 0.013 * s, 0.009 * s, coat)
        cone(P(dx, dy + 0.005, 0.08), P(dx, dy, 0.0), 0.008 * s, 0.007 * s, mane)
    neck_top = P(0, 0.15, 0.08) if graze else P(0, 0.15, 0.3)
    cone(P(0, 0.08, 0.2), neck_top, 0.03 * s, 0.018 * s, coat)
    head_end = P(0, 0.2, 0.02) if graze else P(0, 0.22, 0.25)
    cone(neck_top, head_end, 0.02 * s, 0.012 * s, coat)
    if not graze:
        cone(P(0, 0.075, 0.26), P(0, 0.14, 0.33), 0.008 * s, 0.006 * s, mane, verts=5)  # mane
        cone(P(-0.008, 0.155, 0.31), P(-0.01, 0.15, 0.34), 0.006 * s, 0.001 * s, coat)
        cone(P(0.008, 0.155, 0.31), P(0.01, 0.15, 0.34), 0.006 * s, 0.001 * s, coat)
    cone(P(0, -0.1, 0.19), P(0, -0.14, 0.07), 0.012 * s, 0.004 * s, mane, verts=5)  # tail
    return P


def build_horseman():
    reset()
    P = horse(0, 0, rot=0.0)
    box(P(0, 0.0, 0.225), (0.09, 0.08, 0.015), 'civ')  # saddle cloth
    f = figure(x=0, y=-0.01, h=0.3, tunic='civ', cloak='ochre', headwear='band', skirt=False, stride=0.0,
               z0=0.09, legs=False)
    fP, s = f['P'], f['s']
    for side in (-1, 1):  # legs astride the barrel
        cone(fP(0.03 * side, 0, 0.21), fP(0.06 * side, 0.03, 0.13), 0.012 * s, 0.01 * s, 'skin')
        cone(fP(0.06 * side, 0.03, 0.13), fP(0.055 * side, 0.0, 0.03), 0.01 * s, 0.008 * s, 'umber')
    arm(f['sh_l'], fP(-0.06, 0.04, 0.27), fP(-0.03, 0.1, 0.24), s)
    arm(f['sh_r'], fP(0.065, 0.02, 0.28), fP(0.07, 0.05, 0.33), s)
    hand = fP(0.07, 0.05, 0.33)
    cone((hand[0], hand[1] - 0.2, hand[2] - 0.1), (hand[0] + 0.005, hand[1] + 0.22, hand[2] + 0.13), 0.004, 0.003,
         'wood')
    cone((hand[0] + 0.005, hand[1] + 0.22, hand[2] + 0.13), (hand[0] + 0.006, hand[1] + 0.26, hand[2] + 0.155),
         0.008, 0.0, 'iron', verts=4)
    export('unit_horseman')


def build_galley():
    reset()
    # hull: a stretched, tapered boat shape built from a scaled sphere with the top cut flat
    bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=8, radius=1, location=(0, 0, 0.07))
    hull = bpy.context.active_object
    hull.scale = (0.11, 0.38, 0.1)
    bpy.ops.object.transform_apply(scale=True)
    bm = bmesh.new()
    bm.from_mesh(hull.data)
    for v in bm.verts:
        if v.co.z > 0.0:
            v.co.z = 0.0 + (abs(v.co.y) ** 2) * 0.35  # sheer line rising to bow and stern
    bm.to_mesh(hull.data)
    bm.free()
    finish(hull, 'wood')
    box((0, 0, 0.075), (0.17, 0.5, 0.012), 'wood_light')  # deck
    box((0, 0, 0.065), (0.205, 0.52, 0.02), 'civ_dark')  # painted strake
    # bow ornament and steering oar
    cone((0, 0.36, 0.1), (0, 0.44, 0.2), 0.02, 0.008, 'wood')
    cone((0.05, -0.33, 0.12), (0.08, -0.43, -0.02), 0.006, 0.012, 'wood')
    # oars
    for i in range(6):
        yy = -0.2 + i * 0.08
        for side in (-1, 1):
            cone((side * 0.09, yy, 0.08), (side * 0.26, yy + 0.03, -0.02), 0.004, 0.004, 'wood_light', verts=4)
    # mast, yard and a striped sail
    cyl((0, 0.02, 0.35), 0.01, 0.56, 'wood')
    cyl((0, 0.03, 0.56), 0.006, 0.42, 'wood', rot=(0, math.pi / 2, 0))
    for i in range(3):
        box((0, 0.045, 0.5 - i * 0.09), (0.38, 0.012, 0.09), 'sail' if i != 1 else 'civ')
    export('unit_galley')


# ---------------------------------------------------------------- nature
def build_trees():
    reset()
    cone((0, 0, 0), (0, 0, 0.1), 0.02, 0.014, 'bark')
    for i, (z, r) in enumerate(((0.07, 0.11), (0.15, 0.085), (0.22, 0.06))):
        cone((0, 0, z), (0, 0, z + 0.13), r, 0.0, 'pine', verts=7, smooth=False)
    export('tree_pine')

    for name, leaf in (('tree_broadleaf', 'leaf'), ('tree_autumn', 'leaf_autumn'), ('tree_gold', 'leaf_gold')):
        reset()
        cone((0, 0, 0), (0.01, 0, 0.14), 0.022, 0.014, 'bark')
        cone((0.005, 0, 0.11), (0.05, 0.02, 0.18), 0.01, 0.006, 'bark')
        rnd = random.Random(name)
        for i in range(5):
            a = i / 5 * math.tau
            ball((math.cos(a) * 0.05, math.sin(a) * 0.05, 0.19 + rnd.random() * 0.05), 0.065 + rnd.random() * 0.02,
                 leaf, sub=1, smooth=False)
        ball((0, 0, 0.25), 0.075, leaf, sub=1, smooth=False)
        export(name)

    reset()
    cone((0, 0, 0), (0, 0, 0.05), 0.012, 0.01, 'bark')
    ball((0, 0, 0.16), 0.05, 'cypress', scale=(1, 1, 2.6), sub=2, smooth=False)
    export('tree_cypress')

    reset()
    rnd = random.Random(7)
    for i in range(4):
        ball((rnd.uniform(-0.04, 0.04), rnd.uniform(-0.04, 0.04), 0.025), 0.035 + rnd.random() * 0.015,
             'leaf_light', sub=1, smooth=False, scale=(1, 1, 0.7))
    export('bush')

    # desert scrub / cactus-like agave
    reset()
    for i in range(7):
        a = i / 7 * math.tau
        cone((0, 0, 0.005), (math.cos(a) * 0.07, math.sin(a) * 0.07, 0.09), 0.012, 0.0, 'leaf_light', verts=4,
             smooth=False)
    export('scrub')

    for k in range(3):
        reset()
        rnd = random.Random(k)
        rock((0, 0, 0.0), 0.07 + 0.02 * k, 'rock', seed=k, squash=0.6)
        rock((0.07, 0.03, 0.0), 0.04, 'rock_dark', seed=k + 10, squash=0.6)
        export('rocks_%d' % k)

    # reeds for river banks and marsh edges
    reset()
    rnd = random.Random(3)
    for i in range(9):
        x, y = rnd.uniform(-0.05, 0.05), rnd.uniform(-0.05, 0.05)
        cone((x, y, 0), (x + rnd.uniform(-0.02, 0.02), y + rnd.uniform(-0.02, 0.02), 0.08 + rnd.random() * 0.05),
             0.004, 0.0, 'straw' if i % 3 else 'moss', verts=3, smooth=False)
    export('reeds')


# ---------------------------------------------------------------- settlements
ANCHORS = []  # smoke points (chimney tops) for the model being built


def local(x, y, rot, lx, ly):
    c, sn = math.cos(rot), math.sin(rot)
    return x + lx * c - ly * sn, y + lx * sn + ly * c


def house(x, y, w, d, h, rot, roof='terracotta', wall='plaster', door=True, hipped=False, chimney=False, seed=0):
    rnd = random.Random(seed)
    box((x, y, h / 2), (w, d, h), wall, rot=(0, 0, rot))
    # a darker plinth course where the wall meets the ground
    box((x, y, 0.008), (w + 0.006, d + 0.006, 0.016), 'stone', rot=(0, 0, rot))
    roof_h = h * 0.55
    if hipped:
        hip((x, y, h), w, d, h * 0.5, roof, rot_z=rot)
    else:
        prism((x, y, h), w, d, roof_h, roof, rot_z=rot)
        box((x, y, h + roof_h + 0.002), (w + 0.09, 0.012, 0.01), roof, rot=(0, 0, rot))  # ridge tiles
    if door:  # doorway with a lintel and a step on the -Y face
        px, py = local(x, y, rot, 0, -d / 2 - 0.002)
        box((px, py, h * 0.27), (w * 0.24, 0.006, h * 0.54), 'ink', rot=(0, 0, rot))
        px, py = local(x, y, rot, 0, -d / 2 - 0.004)
        box((px, py, h * 0.56), (w * 0.34, 0.01, 0.01), 'wood', rot=(0, 0, rot))
        px, py = local(x, y, rot, 0, -d / 2 - 0.012)
        box((px, py, 0.005), (w * 0.36, 0.02, 0.01), 'stone', rot=(0, 0, rot))
    # shuttered windows on every face
    for face in range(4):
        along_x = face % 2 == 0
        sign = 1 if face < 2 else -1
        if along_x:
            n = 1 if w < 0.1 else 2
            for k in range(n):
                off = (k - (n - 1) / 2) * w * 0.42
                if face == 2 and door and abs(off) < w * 0.2:
                    continue
                px, py = local(x, y, rot, off, sign * (d / 2 + 0.003))
                box((px, py, h * 0.64), (0.016, 0.006, h * 0.2), 'ink', rot=(0, 0, rot))
                for side in (-1, 1):
                    qx, qy = local(x, y, rot, off + side * 0.013, sign * (d / 2 + 0.004))
                    box((qx, qy, h * 0.64), (0.008, 0.005, h * 0.22), rnd.choice(('slate', 'moss', 'wood')), rot=(0, 0, rot))
        else:
            px, py = local(x, y, rot, sign * (w / 2 + 0.003), 0)
            box((px, py, h * 0.64), (0.006, 0.016, h * 0.2), 'ink', rot=(0, 0, rot))
    if chimney:
        lx = rnd.uniform(-w * 0.3, w * 0.3)
        px, py = local(x, y, rot, lx, d * 0.18)
        top = h + roof_h * 0.85 + 0.035
        box((px, py, top - 0.03), (0.018, 0.018, 0.06), 'stone', rot=(0, 0, rot))
        box((px, py, top), (0.024, 0.024, 0.008), 'stone_dark', rot=(0, 0, rot))
        ANCHORS.append((px, py, top + 0.005))
    # a pot of flowers or a barrel by some doors
    if door and rnd.random() < 0.5:
        px, py = local(x, y, rot, w * 0.32, -d / 2 - 0.02)
        if rnd.random() < 0.5:
            cyl((px, py, 0.012), 0.01, 0.024, 'terracotta', verts=8)
            ball((px, py, 0.03), 0.013, rnd.choice(('leaf', 'leaf_light')), sub=1, smooth=False)
        else:
            cyl((px, py, 0.014), 0.011, 0.028, 'wood', verts=8)


def temple(x, y, rot=0.0, s=1.0):
    box((x, y, 0.02 * s), (0.26 * s, 0.34 * s, 0.04 * s), 'stone', rot=(0, 0, rot))  # stylobate
    box((x, y, 0.045 * s), (0.22 * s, 0.3 * s, 0.015 * s), 'stone', rot=(0, 0, rot))
    box((x, y, 0.11 * s), (0.14 * s, 0.22 * s, 0.13 * s), 'plaster', rot=(0, 0, rot))  # cella
    c, sn = math.cos(rot), math.sin(rot)
    for i in range(4):
        for side in (-1, 1):
            lx, ly = (-0.08 + i * 0.053) * s, side * 0.13 * s
            # columns along the long front face: rotate local (ly, lx)
            px, py = x + lx * c - ly * sn, y + lx * sn + ly * c
            px2, py2 = x + ly * c - lx * sn, y + ly * sn + lx * c
            cyl((px2, py2, 0.12 * s), 0.012 * s, 0.15 * s, 'ivory', verts=8)
    box((x, y, 0.2 * s), (0.24 * s, 0.32 * s, 0.02 * s), 'stone', rot=(0, 0, rot))
    prism((x, y, 0.21 * s), 0.24 * s, 0.32 * s, 0.06 * s, 'terracotta', rot_z=rot + math.pi / 2, overhang=0.01)


def city(name, n_houses, temple_on=True, walls=False, seed=1, radius=0.34, tower=False):
    reset()
    ANCHORS.clear()
    rnd = random.Random(seed)
    placed = []
    if temple_on:
        temple(0.02, 0.02, rot=math.radians(90), s=0.72)
        placed.append((0.02, 0.02, 0.15))
    tries = 0
    while len(placed) < n_houses + (1 if temple_on else 0) and tries < 3000:
        tries += 1
        a = rnd.random() * math.tau
        r = math.sqrt(rnd.random()) * radius
        x, y = math.cos(a) * r, math.sin(a) * r
        w, d = rnd.uniform(0.08, 0.13), rnd.uniform(0.07, 0.1)
        if any(math.hypot(x - px, y - py) < pr + max(w, d) * 0.62 for px, py, pr in placed):
            continue
        h = rnd.uniform(0.07, 0.11) * (1.25 if r < radius * 0.4 else 1.0)
        rot = rnd.choice((0, math.pi / 2)) + rnd.uniform(-0.12, 0.12)
        house(x, y, w, d, h, rot, roof=rnd.choice(('terracotta', 'terracotta', 'terracotta', 'brick')),
              wall=rnd.choice(('plaster', 'plaster', 'vellum')), hipped=rnd.random() < 0.25,
              chimney=rnd.random() < 0.45, seed=rnd.randrange(1 << 30))
        placed.append((x, y, max(w, d) * 0.62))
        if rnd.random() < 0.35:  # small courtyard cypress or olive next to houses
            tx, ty = x + rnd.uniform(-0.07, 0.07), y + rnd.uniform(-0.07, 0.07)
            if all(math.hypot(tx - px, ty - py) > pr + 0.02 for px, py, pr in placed):
                ball((tx, ty, 0.07), 0.025, 'cypress', scale=(1, 1, 2.4), smooth=False)
                placed.append((tx, ty, 0.03))
    if tower:
        cyl((-0.2, 0.18, 0.13), 0.04, 0.26, 'stone', verts=8)
        cone((-0.2, 0.18, 0.26), (-0.2, 0.18, 0.34), 0.055, 0.0, 'terracotta', verts=8, smooth=False)
        cone((-0.2, 0.18, 0.34), (-0.2, 0.18, 0.42), 0.003, 0.003, 'wood', verts=4)
        box((-0.18, 0.18, 0.4), (0.04, 0.004, 0.025), 'civ')
    if walls:
        segs = 16
        for i in range(segs):
            a0, a1 = i / segs * math.tau, (i + 1) / segs * math.tau
            R = radius + 0.1
            if i in (3, 4):  # gate gap facing the viewer
                continue
            p0 = (math.cos(a0) * R, math.sin(a0) * R)
            p1 = (math.cos(a1) * R, math.sin(a1) * R)
            mx, my = (p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2
            L = math.hypot(p1[0] - p0[0], p1[1] - p0[1])
            box((mx, my, 0.035), (L + 0.01, 0.025, 0.07), 'stone', rot=(0, 0, math.atan2(p1[1] - p0[1], p1[0] - p0[0])))
            if i % 2 == 0:
                cyl((p0[0], p0[1], 0.05), 0.03, 0.1, 'stone', verts=8)
    # flag on the tallest roof: civ colour
    cone((0.02, 0.02, 0.27), (0.02, 0.02, 0.36), 0.003, 0.003, 'wood', verts=4)
    box((0.045, 0.02, 0.34), (0.05, 0.004, 0.03), 'civ')
    export(name)


def build_cities():
    city('city_village', 6, temple_on=False, seed=2, radius=0.28)
    city('city_town', 8, temple_on=True, seed=5, radius=0.32)
    city('city_capital', 12, temple_on=True, walls=True, seed=9, radius=0.33, tower=True)


# ---------------------------------------------------------------- improvements
def build_improvements():
    # farm: raised wheat furrows, haystack, a split-rail fence corner
    reset()
    for i in range(5):
        x = -0.28 + i * 0.12
        box((x, 0.0, 0.02), (0.07, 0.6, 0.04), 'wheat')
        box((x + 0.06, 0.0, 0.004), (0.03, 0.6, 0.008), 'umber')
    cone((0.3, 0.3, 0.0), (0.3, 0.3, 0.13), 0.075, 0.01, 'hay', verts=9, smooth=False)
    cone((0.3, 0.3, 0.12), (0.3, 0.3, 0.18), 0.004, 0.004, 'wood', verts=4)
    for i in range(5):
        cyl((-0.34 + i * 0.12, 0.34, 0.035), 0.008, 0.07, 'wood', verts=5)
    box((-0.1, 0.34, 0.05), (0.5, 0.008, 0.01), 'wood_light')
    box((-0.1, 0.34, 0.025), (0.5, 0.008, 0.01), 'wood_light')
    export('imp_farm')

    # mine: timber-framed adit in a spoil mound, rails, ore cart
    reset()
    rock((0.05, 0.12, 0.0), 0.2, 'rock_dark', seed=4, squash=0.55, rough=0.3)
    box((0.05, -0.04, 0.06), (0.1, 0.02, 0.11), 'ink')  # shaft mouth
    for x in (-0.005, 0.105):
        box((x, -0.06, 0.065), (0.02, 0.02, 0.13), 'wood')
    box((0.05, -0.06, 0.135), (0.15, 0.025, 0.02), 'wood')
    for x in (0.03, 0.07):
        box((x, -0.2, 0.004), (0.008, 0.28, 0.008), 'iron')
    for i in range(5):
        box((0.05, -0.08 - i * 0.055, 0.002), (0.07, 0.012, 0.006), 'wood')
    box((0.05, -0.24, 0.04), (0.07, 0.09, 0.05), 'wood')
    rock((0.05, -0.24, 0.07), 0.035, 'rust', seed=2, squash=0.7)
    for dy in (-0.27, -0.21):
        for x in (0.012, 0.088):
            cyl((x, dy, 0.015), 0.014, 0.008, 'iron', verts=8, rot=(0, math.pi / 2, 0))
    rock((-0.2, -0.15, 0.0), 0.08, 'rock', seed=6, squash=0.5)
    export('imp_mine')

    # woodcutters: log pile, stumps, sawbuck, hut
    reset()
    for row, n in enumerate((4, 3, 2)):
        for i in range(n):
            cyl((-0.15 + i * 0.045 + row * 0.022, -0.1, 0.02 + row * 0.036), 0.02, 0.22, 'wood', verts=7,
                rot=(math.pi / 2, 0, 0))
    for (x, y) in ((0.15, 0.1), (0.05, 0.22), (0.25, -0.12), (-0.25, 0.2)):
        cyl((x, y, 0.015), 0.03, 0.03, 'wood_light', verts=8)
    cone((0.15, 0.1, 0.03), (0.18, 0.12, 0.08), 0.004, 0.004, 'wood', verts=4)
    box((0.17, 0.11, 0.075), (0.02, 0.004, 0.025), 'iron')
    house(-0.08, 0.17, 0.14, 0.1, 0.08, 0.2, roof='umber', wall='wood_light', chimney=True, seed=4)
    export('imp_woodcutters')

    # pasture: post-and-rail ring with a little shelter
    reset()
    n = 14
    for i in range(n):
        a0, a1 = i / n * math.tau, (i + 1) / n * math.tau
        R = 0.33
        p0, p1 = (math.cos(a0) * R, math.sin(a0) * R * 0.9), (math.cos(a1) * R, math.sin(a1) * R * 0.9)
        cyl((p0[0], p0[1], 0.035), 0.008, 0.07, 'wood', verts=5)
        if i == 5:
            continue
        mx, my = (p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2
        L = math.hypot(p1[0] - p0[0], p1[1] - p0[1])
        r = math.atan2(p1[1] - p0[1], p1[0] - p0[0])
        box((mx, my, 0.05), (L, 0.007, 0.009), 'wood_light', rot=(0, 0, r))
        box((mx, my, 0.025), (L, 0.007, 0.009), 'wood_light', rot=(0, 0, r))
    box((0.12, 0.15, 0.05), (0.12, 0.08, 0.1), 'wood')
    prism((0.12, 0.15, 0.1), 0.12, 0.08, 0.04, 'hay')
    box((-0.05, -0.05, 0.012), (0.1, 0.03, 0.025), 'wood')  # trough
    export('imp_pasture')

    # fishery: pier on stilts, moored boat, drying rack
    reset()
    box((0, -0.05, 0.05), (0.08, 0.5, 0.012), 'wood_light')
    for y in (-0.28, -0.14, 0.0, 0.14):
        for x in (-0.035, 0.035):
            cyl((x, y, 0.0), 0.008, 0.12, 'wood', verts=5)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=10, ring_count=6, radius=1, location=(0.13, -0.1, 0.02))
    b = bpy.context.active_object
    b.scale = (0.045, 0.14, 0.04)
    finish(b, 'umber')
    box((0.13, -0.1, 0.045), (0.07, 0.2, 0.006), 'wood_light')
    for x in (-0.18, -0.08):
        cyl((x, 0.2, 0.06), 0.006, 0.12, 'wood', verts=5)
    box((-0.13, 0.2, 0.115), (0.12, 0.006, 0.006), 'wood')
    for i in range(3):
        cone((-0.165 + i * 0.035, 0.2, 0.11), (-0.165 + i * 0.035, 0.2, 0.06), 0.01, 0.004, 'fish')
    export('imp_fishery')

    # trading post: striped awning stall, crates, sacks, amphorae
    reset()
    for x in (-0.12, 0.12):
        for y in (-0.08, 0.08):
            cyl((x, y, 0.07), 0.008, 0.14, 'wood', verts=5)
    for i in range(5):
        box((-0.1 + i * 0.05, 0, 0.15), (0.05, 0.2, 0.008), 'civ' if i % 2 == 0 else 'sail',
            rot=(0.12, 0, 0))
    box((0, 0.0, 0.05), (0.22, 0.08, 0.035), 'wood_light')
    for (x, y) in ((0.2, 0.15), (0.26, 0.08), (0.22, 0.1)):
        box((x, y, 0.025), (0.05, 0.05, 0.05), 'wood')
    box((0.23, 0.12, 0.07), (0.045, 0.045, 0.04), 'wood_light')
    for (x, y) in ((-0.22, 0.12), (-0.18, 0.18), (-0.26, 0.18)):
        ball((x, y, 0.03), 0.032, 'linen', scale=(1, 1, 1.1), sub=1, smooth=False)
    for (x, y) in ((-0.05, -0.2), (0.0, -0.22)):
        ball((x, y, 0.04), 0.025, 'terracotta', scale=(1, 1, 1.5))
        cone((x, y, 0.07), (x, y, 0.09), 0.01, 0.008, 'terracotta')
    export('imp_trading_post')

    # roadside milestone (used for road markers)
    reset()
    cyl((0, 0, 0.03), 0.015, 0.06, 'stone', verts=6)
    export('milestone')


# ---------------------------------------------------------------- resources
def pile(material, n, seed, spread=0.07, r=0.03, squash=0.7):
    rnd = random.Random(seed)
    for i in range(n):
        rock((rnd.uniform(-spread, spread), rnd.uniform(-spread, spread), 0), r * rnd.uniform(0.7, 1.2), material,
             seed=seed + i, squash=squash, sub=1)


def build_resources():
    reset()  # horses: two grazing horses
    horse(-0.06, 0.02, rot=0.6, scale=0.55, graze=True)
    horse(0.08, -0.04, rot=-2.2, scale=0.5, coat='horse_dark', mane='charcoal')
    export('res_horses')

    reset()  # cattle
    for (x, y, rot) in ((-0.05, 0.03, 0.4), (0.07, -0.03, -1.9)):
        P = horse(x, y, rot=rot, coat='cow', mane='cow_patch', scale=0.45, graze=True)
        ball(P(0, 0, 0.2), 0.03, 'cow_patch', scale=(0.6, 1.2, 0.5))
    export('res_cattle')

    reset()  # sheep (used for pasture flavour)
    for (x, y) in ((0, 0), (0.06, 0.05), (-0.05, 0.06)):
        ball((x, y, 0.035), 0.03, 'sheep', scale=(0.8, 1.2, 0.8), sub=1, smooth=False)
        ball((x, y + 0.035, 0.04), 0.012, 'charcoal')
    export('res_sheep')

    reset()  # wheat: standing sheaves
    for (x, y) in ((-0.06, 0), (0.0, 0.05), (0.06, -0.02), (0.02, -0.07)):
        cone((x, y, 0), (x, y, 0.1), 0.012, 0.03, 'wheat', verts=8, smooth=False)
        cyl((x, y, 0.05), 0.014, 0.01, 'umber', verts=8)
    export('res_wheat')

    reset(); pile('rust', 5, 11); pile('iron', 3, 12, r=0.025); export('res_iron')
    reset(); pile('coal', 7, 21, r=0.028); export('res_coal')
    reset(); pile('salt', 5, 31, squash=1.0, r=0.025); export('res_saltpeter')

    reset()  # stone: quarried blocks
    for i, (x, y, z) in enumerate(((-0.04, 0, 0.02), (0.04, 0.01, 0.02), (0.0, 0.0, 0.058), (0.02, -0.07, 0.02))):
        box((x, y, z), (0.07, 0.045, 0.04), 'stone', rot=(0, 0, i * 0.3))
    export('res_stone')

    reset()  # gold ore: rock with nuggets
    rock((0, 0, 0), 0.07, 'rock', seed=5, squash=0.6)
    for i in range(5):
        a = i * 1.3
        ball((math.cos(a) * 0.05, math.sin(a) * 0.05, 0.03), 0.014, 'gold', sub=1, smooth=False)
    export('res_gold_ore')

    reset()  # gems: crystals breaking out of a rock
    rock((0, 0, 0), 0.06, 'rock_dark', seed=8, squash=0.6)
    for i in range(5):
        a = i * 1.25
        cone((math.cos(a) * 0.03, math.sin(a) * 0.03, 0.01),
             (math.cos(a) * 0.06, math.sin(a) * 0.06, 0.08 + (i % 2) * 0.03), 0.014, 0.0, 'gem', verts=5,
             smooth=False)
    export('res_gems')

    reset()  # fish: a jumping fish over ripples (on water)
    cone((0, -0.03, 0.06), (0, 0.04, 0.09), 0.018, 0.004, 'fish')
    cone((0, -0.03, 0.06), (0, -0.06, 0.05), 0.016, 0.0, 'fish')
    cone((0, -0.065, 0.05), (0, -0.075, 0.07), 0.003, 0.012, 'fish', verts=4, smooth=False)
    torus((0, 0, 0.005), 0.06, 0.004, 'ivory')
    torus((0, 0, 0.005), 0.1, 0.003, 'ivory')
    export('res_fish')

    reset()  # wine: barrels and a vine row
    for (x, y) in ((-0.05, -0.04), (0.0, -0.05)):
        cyl((x, y, 0.03), 0.025, 0.06, 'wood', verts=10, smooth=True)
        cyl((x, y, 0.03), 0.027, 0.008, 'iron', verts=10)
    for i in range(3):
        cyl((-0.06 + i * 0.06, 0.06, 0.04), 0.005, 0.08, 'wood', verts=4)
        ball((-0.06 + i * 0.06, 0.06, 0.07), 0.03, 'leaf', sub=1, smooth=False)
        ball((-0.05 + i * 0.06, 0.04, 0.05), 0.012, 'wine', sub=1)
    export('res_wine')

    reset()  # spices: open sacks
    for i, (x, y) in enumerate(((-0.04, 0), (0.04, 0.02), (0, -0.05))):
        cone((x, y, 0), (x, y, 0.06), 0.03, 0.026, 'linen', verts=9)
        ball((x, y, 0.06), 0.024, ('spice', 'ochre', 'brick')[i], scale=(1, 1, 0.5), sub=1)
    export('res_spices')

    reset()  # silk: bolts of cloth on a frame
    cyl((-0.07, 0, 0.05), 0.006, 0.1, 'wood', verts=5)
    cyl((0.07, 0, 0.05), 0.006, 0.1, 'wood', verts=5)
    for i, m in enumerate(('silk', 'silk2', 'ochre')):
        cyl((0, 0, 0.025 + i * 0.03), 0.016, 0.13, m, verts=10, rot=(0, math.pi / 2, 0), smooth=True)
    export('res_silk')

    reset()  # dye: vats
    for i, (x, y) in enumerate(((-0.04, 0.0), (0.04, 0.02), (0.0, -0.05))):
        cyl((x, y, 0.025), 0.03, 0.05, 'wood', verts=10)
        cyl((x, y, 0.049), 0.026, 0.004, ('dye', 'plum', 'brick')[i], verts=10)
    export('res_dye')

    reset()  # ivory: crossed tusks
    for side in (-1, 1):
        torus((side * 0.02, 0, 0.0), 0.07, 0.01, 'ivory_tusk', rot=(math.pi / 2, 0, side * 0.5), arc=1.3)
    export('res_ivory')

    reset()  # oil: seep pool + wooden derrick
    cyl((0, 0, 0.002), 0.07, 0.004, 'oil', verts=12)
    for (x, y) in ((-0.05, -0.05), (0.05, -0.05), (0.05, 0.05), (-0.05, 0.05)):
        cone((x, y, 0), (0, 0, 0.22), 0.006, 0.004, 'wood', verts=4)
    box((0, 0, 0.1), (0.06, 0.06, 0.006), 'wood')
    export('res_oil')


# ---------------------------------------------------------------- sites
def build_sites():
    reset()  # ruins: broken columns and fallen stones
    for i, (x, y, h) in enumerate(((-0.08, 0.05, 0.16), (0.0, 0.07, 0.09), (0.08, 0.05, 0.13))):
        cyl((x, y, h / 2), 0.016, h, 'stone', verts=8)
    box((-0.04, 0.05, 0.168), (0.1, 0.03, 0.016), 'stone')
    cyl((0.05, -0.06, 0.016), 0.016, 0.1, 'stone', verts=8, rot=(0, math.pi / 2, 0.4))
    pile('stone_dark', 4, 77, spread=0.1, r=0.02)
    export('site_ruins')

    reset()  # tribal village: round huts with conical thatch
    for (x, y, r) in ((-0.07, 0.03, 0.05), (0.07, 0.05, 0.045), (0.0, -0.07, 0.04)):
        cyl((x, y, 0.03), r, 0.06, 'wood_light', verts=10)
        cone((x, y, 0.06), (x, y, 0.13), r * 1.3, 0.0, 'hay', verts=10, smooth=False)
    export('site_village')

    reset()  # barbarian camp: hide tents, fire, banner
    for (x, y, rot) in ((-0.07, 0.04, 0.3), (0.08, 0.03, -0.4)):
        cone((x, y, 0), (x, y, 0.14), 0.06, 0.0, 'umber', verts=5, smooth=False)
    cyl((0, -0.06, 0.008), 0.03, 0.016, 'charcoal', verts=8)
    cone((0, -0.06, 0.01), (0, -0.06, 0.07), 0.02, 0.0, 'fire', verts=5, smooth=False)
    cone((0.0, 0.08, 0), (0.0, 0.08, 0.22), 0.004, 0.003, 'wood', verts=4)
    box((0.025, 0.08, 0.19), (0.05, 0.004, 0.05), 'charcoal')
    export('site_camp')


# ---------------------------------------------------------------- later eras
def wheel(c, r, material='wood', axis_rot=(0, math.pi / 2, 0), spokes=6):
    torus(c, r, r * 0.12, material, rot=axis_rot)
    for i in range(spokes):
        a = i / spokes * math.pi
        d = Vector((0, math.cos(a) * r, math.sin(a) * r))
        cone(Vector(c) - d, Vector(c) + d, r * 0.06, r * 0.06, material, verts=4)


def build_catapult():
    reset()
    for y in (-0.1, 0.1):  # side beams
        for x in (-0.06, 0.06):
            pass
    box((-0.06, 0, 0.05), (0.02, 0.3, 0.025), 'wood')
    box((0.06, 0, 0.05), (0.02, 0.3, 0.025), 'wood')
    for y in (-0.12, 0.12):
        box((0, y, 0.05), (0.14, 0.02, 0.02), 'wood')
    for x in (-0.075, 0.075):
        for y in (-0.1, 0.1):
            wheel((x, y, 0.04), 0.04)
    # A-frame uprights and crossbar
    for x in (-0.055, 0.055):
        cone((x, -0.03, 0.06), (x, 0.03, 0.17), 0.008, 0.007, 'wood_light')
        cone((x, 0.09, 0.06), (x, 0.03, 0.17), 0.008, 0.007, 'wood_light')
    box((0, 0.03, 0.17), (0.13, 0.02, 0.02), 'wood_light')
    # throwing arm, cocked back, with a sling bucket and stone
    cone((0, 0.08, 0.07), (0, -0.16, 0.2), 0.01, 0.007, 'wood')
    ball((0, -0.17, 0.205), 0.025, 'umber', scale=(1, 1, 0.6))
    ball((0, -0.17, 0.225), 0.018, 'rock', sub=1)
    box((0, 0.14, 0.065), (0.08, 0.04, 0.03), 'civ')  # painted counterweight box
    f = figure(x=0.14, y=-0.06, h=0.34, tunic='civ', cloak=None, headwear='band', stride=0.05, rot=0.6)
    arm(f['sh_r'], f['P'](0.05, 0.05, 0.28), f['P'](0.03, 0.1, 0.3), f['s'])
    arm(f['sh_l'], f['P'](-0.05, 0.04, 0.27), f['P'](-0.02, 0.1, 0.29), f['s'])
    export('unit_catapult')


def gun_carriage(barrel_len=0.26, barrel_r=0.028, gatling=False):
    box((0, -0.06, 0.05), (0.05, 0.22, 0.025), 'wood', rot=(0.2, 0, 0))  # trail
    for x in (-0.07, 0.07):
        wheel((x, 0.03, 0.065), 0.065, spokes=6)
    cyl((0, 0.03, 0.065), 0.01, 0.15, 'iron', rot=(0, math.pi / 2, 0))
    if gatling:
        for i in range(6):
            a = i / 6 * math.tau
            cone((math.cos(a) * 0.014, 0.0, 0.1 + math.sin(a) * 0.014),
                 (math.cos(a) * 0.014, barrel_len, 0.1 + math.sin(a) * 0.014), 0.005, 0.005, 'iron', verts=5)
        cyl((0, 0.03, 0.1), 0.026, 0.02, 'iron', rot=(math.pi / 2, 0, 0))
        box((0, -0.03, 0.1), (0.04, 0.05, 0.04), 'iron')
        cyl((0.03, -0.03, 0.1), 0.012, 0.012, 'wood', rot=(0, math.pi / 2, 0))
    else:
        cone((0, -0.06, 0.09), (0, barrel_len, 0.105), barrel_r, barrel_r * 0.75, 'charcoal', verts=10)
        torus((0, barrel_len - 0.005, 0.105), barrel_r * 0.78, barrel_r * 0.18, 'charcoal', rot=(math.pi / 2, 0, 0))


def build_cannon():
    reset()
    gun_carriage()
    f = figure(x=0.12, y=-0.12, h=0.36, tunic='civ', cloak=None, headwear='brim', stride=0.04, rot=0.5)
    arm(f['sh_r'], f['P'](0.05, 0.05, 0.27), f['P'](0.04, 0.12, 0.3), f['s'])
    cone(f['P'](0.04, 0.12, 0.3), f['P'](0.0, 0.3, 0.18), 0.004, 0.004, 'wood')  # rammer
    arm(f['sh_l'], f['P'](-0.05, 0.03, 0.25), f['P'](-0.05, 0.05, 0.2), f['s'])
    for i in range(3):
        ball((-0.1 + i * 0.03, -0.16, 0.015), 0.015, 'charcoal', sub=1)
    export('unit_cannon')

    reset()
    gun_carriage(gatling=True, barrel_len=0.18)
    f = figure(x=0.0, y=-0.17, h=0.36, tunic='slate', cloak=None, headwear='brim', stride=0.0)
    arm(f['sh_r'], f['P'](0.05, 0.05, 0.25), f['P'](0.03, 0.12, 0.27), f['s'])
    arm(f['sh_l'], f['P'](-0.05, 0.05, 0.25), f['P'](-0.03, 0.12, 0.27), f['s'])
    export('unit_gatling')

    reset()
    gun_carriage(barrel_len=0.36, barrel_r=0.022)
    box((0, 0.05, 0.13), (0.17, 0.012, 0.11), 'moss')  # gun shield
    f = figure(x=0.13, y=-0.1, h=0.36, tunic='moss', cloak=None, headwear='helmet', stride=0.04, rot=0.4)
    arm(f['sh_r'], f['P'](0.05, 0.04, 0.26), f['P'](0.04, 0.1, 0.25), f['s'])
    arm(f['sh_l'], f['P'](-0.05, 0.04, 0.26), f['P'](-0.04, 0.1, 0.25), f['s'])
    export('unit_artillery')


def build_musket(name='unit_musketman', tunic='civ', hat='tricorn', coat='civ_dark', gun='wood'):
    reset()
    f = figure(headwear=None, cloak=None, tunic=tunic, stride=0.04)
    P, s = f['P'], f['s']
    # long coat skirts and crossbelts
    cone(P(0, 0, 0.13), P(0, 0, 0.27), 0.05 * s, 0.038 * s, coat, verts=8, smooth=False)
    box(P(0, 0.035, 0.29), (0.008 * s, 0.004 * s, 0.11 * s), 'ivory', rot=(0, 0.6, 0))
    box(P(0, 0.035, 0.29), (0.008 * s, 0.004 * s, 0.11 * s), 'ivory', rot=(0, -0.6, 0))
    if hat == 'tricorn':
        cyl(P(0, 0, 0.415), 0.04 * s, 0.01 * s, 'charcoal', verts=3)
        ball(P(0, 0, 0.42), 0.022 * s, 'charcoal', scale=(1, 1, 0.6))
    elif hat == 'kepi':
        cyl(P(0, 0, 0.415), 0.024 * s, 0.03 * s, coat, verts=10)
        box(P(0, 0.02, 0.405), (0.03 * s, 0.02 * s, 0.004 * s), 'charcoal')
    else:  # brodie helmet
        cyl(P(0, 0, 0.408), 0.04 * s, 0.006 * s, 'moss', verts=12)
        ball(P(0, 0, 0.41), 0.025 * s, 'moss', scale=(1, 1, 0.7))
    # musket held at port arms
    arm(f['sh_r'], P(0.05, 0.04, 0.26), P(0.03, 0.08, 0.28), s)
    arm(f['sh_l'], P(-0.05, 0.05, 0.28), P(-0.03, 0.08, 0.32), s)
    cone(P(0.05, 0.07, 0.2), P(-0.06, 0.09, 0.44), 0.008 * s, 0.005 * s, gun)
    cone(P(-0.06, 0.09, 0.44), P(-0.075, 0.093, 0.48), 0.003 * s, 0.001 * s, 'iron', verts=4)
    export(name)


def build_knight():
    reset()
    P = horse(0, 0, rot=0.0, coat='horse_dark')
    # caparison in civ colour draped over the horse
    cone(P(0, 0, 0.23), P(0, 0, 0.1), 0.06, 0.09, 'civ', verts=10, smooth=False)
    f = figure(x=0, y=-0.01, h=0.3, tunic='iron', cloak='civ', headwear='helmet', skirt=False, stride=0.0, z0=0.09,
               legs=False)
    fP, s = f['P'], f['s']
    for side in (-1, 1):
        cone(fP(0.03 * side, 0, 0.21), fP(0.06 * side, 0.03, 0.13), 0.012 * s, 0.01 * s, 'iron')
        cone(fP(0.06 * side, 0.03, 0.13), fP(0.055 * side, 0.0, 0.03), 0.01 * s, 0.008 * s, 'iron')
    arm(f['sh_l'], fP(-0.06, 0.03, 0.27), fP(-0.06, 0.06, 0.26), s, material='iron')
    box(fP(-0.075, 0.06, 0.25), (0.012, 0.07, 0.1), 'civ')  # heater shield
    arm(f['sh_r'], fP(0.06, 0.02, 0.27), fP(0.06, 0.06, 0.27), s, material='iron')
    h = fP(0.06, 0.06, 0.27)
    cone((h[0], h[1] - 0.15, h[2] - 0.02), (h[0] - 0.01, h[1] + 0.34, h[2] + 0.05), 0.008, 0.002, 'wood_light')
    export('unit_knight')


def build_tank():
    reset()
    box((0, 0, 0.06), (0.16, 0.3, 0.06), 'moss')
    box((0, 0.02, 0.1), (0.14, 0.2, 0.03), 'moss')
    for x in (-0.095, 0.095):  # tracks
        box((x, 0, 0.035), (0.04, 0.32, 0.06), 'charcoal')
        for i in range(5):
            cyl((x, -0.12 + i * 0.06, 0.03), 0.022, 0.042, 'iron', rot=(0, math.pi / 2, 0), verts=8)
    cyl((0, -0.01, 0.135), 0.055, 0.045, 'moss', verts=10)
    cone((0, 0.03, 0.14), (0, 0.26, 0.145), 0.012, 0.01, 'charcoal', verts=8)
    box((0, -0.03, 0.16), (0.03, 0.03, 0.006), 'civ')  # roundel plate
    export('unit_tank')


def build_aircraft():
    reset()
    S = 0.72  # noqa: N806 (scaled down at export)
    cone((0, -0.2, 0.2), (0, 0.16, 0.2), 0.012, 0.03, 'wood_light', verts=8)  # fuselage tapering aft
    ball((0, 0.17, 0.2), 0.03, 'wood_light', scale=(1, 0.8, 1))
    box((0, 0.05, 0.23), (0.42, 0.07, 0.01), 'sail')  # upper wing
    box((0, 0.06, 0.18), (0.38, 0.065, 0.01), 'sail')  # lower wing
    for x in (-0.15, 0.15):
        cone((x, 0.05, 0.18), (x, 0.05, 0.23), 0.003, 0.003, 'wood', verts=4)
    box((0.17, 0.05, 0.232), (0.04, 0.05, 0.004), 'civ')
    box((-0.17, 0.05, 0.232), (0.04, 0.05, 0.004), 'civ')
    box((0, -0.19, 0.2), (0.14, 0.04, 0.008), 'sail')  # tailplane
    box((0, -0.2, 0.23), (0.008, 0.05, 0.05), 'civ')  # fin
    box((0, 0.205, 0.2), (0.11, 0.008, 0.012), 'wood')  # propeller
    for o in bpy.context.scene.objects:
        o.location *= S
        o.scale *= S
    export('unit_aircraft')


def ship_hull(length=0.42, beam=0.13, depth=0.1, material='wood', stripe='civ_dark'):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=8, radius=1, location=(0, 0, 0.07))
    hull = bpy.context.active_object
    hull.scale = (beam, length, depth)
    bpy.ops.object.transform_apply(scale=True)
    bm = bmesh.new()
    bm.from_mesh(hull.data)
    for v in bm.verts:
        if v.co.z > 0.0:
            v.co.z = 0.0 + (abs(v.co.y) / length) ** 2 * 0.06
    bm.to_mesh(hull.data)
    bm.free()
    finish(hull, material)
    box((0, 0, 0.074), (beam * 1.92, length * 1.55, 0.01), 'wood_light')  # deck covers the hull opening
    box((0, 0, 0.058), (beam * 2.02, length * 1.45, 0.014), stripe)  # painted band just under the rail


def build_frigate():
    reset()
    ship_hull()
    box((0, -0.3, 0.11), (0.16, 0.1, 0.06), 'wood')  # stern castle
    for y, h in ((0.17, 0.5), (0.0, 0.62), (-0.17, 0.46)):
        cyl((0, y, 0.07 + h / 2), 0.009, h, 'wood')
        for k in range(2):
            z = 0.2 + k * 0.16 + (h - 0.5) * 0.6
            cyl((0, y, z + 0.07), 0.005, 0.28 - k * 0.06, 'wood', rot=(0, math.pi / 2, 0))
            box((0, y + 0.012, z), (0.27 - k * 0.06, 0.012, 0.13), 'sail')
    box((0, 0.002, 0.7), (0.005, 0.06, 0.035), 'civ')  # pennant
    cone((0, 0.32, 0.09), (0, 0.48, 0.2), 0.008, 0.005, 'wood')  # bowsprit
    for i in range(4):
        for side in (-1, 1):
            cyl((side * 0.1, -0.12 + i * 0.08, 0.06), 0.008, 0.04, 'charcoal', rot=(0, math.pi / 2, 0), verts=6)
    export('unit_frigate')


def build_steamship():
    reset()
    ship_hull(length=0.46, beam=0.12, material='charcoal', stripe='civ')
    box((0, -0.04, 0.11), (0.12, 0.26, 0.06), 'ivory')  # superstructure
    box((0, 0.02, 0.16), (0.08, 0.1, 0.05), 'ivory')
    for y in (-0.05, -0.15):
        cyl((0, y, 0.2), 0.025, 0.14, 'charcoal', verts=10)
        cyl((0, y, 0.265), 0.026, 0.02, 'civ', verts=10)
    cyl((0, 0.18, 0.2), 0.006, 0.26, 'charcoal', verts=6)
    cyl((0, 0.27, 0.13), 0.025, 0.03, 'charcoal', verts=10)  # forward turret
    cone((0, 0.27, 0.135), (0, 0.38, 0.14), 0.007, 0.006, 'charcoal', verts=6)
    export('unit_steamship')


if __name__ == '__main__':
    build_warrior()
    build_swordsman()
    build_settler()
    build_scout()
    build_archer()
    build_horseman()
    build_galley()
    build_catapult()
    build_cannon()
    build_musket()
    build_musket('unit_rifleman', tunic='slate', hat='kepi', coat='slate', gun='wood')
    build_musket('unit_infantry', tunic='moss', hat='brodie', coat='moss', gun='umber')
    build_knight()
    build_tank()
    build_aircraft()
    build_frigate()
    build_steamship()
    build_trees()
    build_cities()
    build_improvements()
    build_resources()
    build_sites()
    print('done ->', os.path.abspath(OUT))
