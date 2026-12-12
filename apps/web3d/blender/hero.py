"""Hero units: sculpted, rigged, textured and animated figures for the 3D map.

    /home/user/bpyenv/bin/python apps/web3d/blender/hero.py warrior [more units...]

Each figure follows its painting in apps/web/public/assets/units/<id>/frames/idle_se.png:
the long-limbed, faceless storybook people of the 2D game, now with real anatomy and
gear. A figure is built in four stages:

1. Form: a skin-modifier body with muscle radii (subdivided), a shaped head with brow,
   nose, cheek and jaw, hair as clustered curls, and every piece of clothing and kit as
   its own modelled mesh (pleated tunic, draped wrap, twisted rope belt, spiral leg
   wraps, strapped sandals, weapons and shields with their joinery).
2. Rig: an 18-bone skeleton; each part is weighted to the bones that move it.
3. Surface: per-part procedural materials (cloth weave, leather grain, wood grain and
   knots, wicker, hammered bronze, skin tone variation) are baked with Cycles into one
   1024px albedo (with ambient occlusion) and a tangent-space normal map. The owner's
   colour areas go into the albedo's alpha so the game can dye them per civilization.
4. Motion: an idle loop (breathing, weight shifts, a look around, the weapon hand
   resting and lifting) and a walk cycle, exported as glTF animations.

Output: public3d/units/<id>.json, an embedded glTF (artifact hosting refuses .glb).
Scale: the figure stands 0.42 world units tall (a map tile is 1.0), front faces +Y.
"""
import math
import os
import random
import sys

import bpy  # noqa: E402  (bpy must load before bmesh)
import bmesh
from mathutils import Matrix, Vector, noise

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', 'public3d', 'units')
os.makedirs(OUT, exist_ok=True)
TEX = int(os.environ.get('HERO_TEX', 1024))
S = 0.42 / 1.78  # build in metres for a 1.78 m person, emit at map scale


def H(x, y, z):
    return Vector((x * S, y * S, z * S))


def srgb(hexstr):
    h = hexstr.lstrip('#')
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c)


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def activate(obj):
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj


def new_object(name, bm):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(obj)
    return obj


def smooth(obj, on=True):
    for p in obj.data.polygons:
        p.use_smooth = on
    return obj


def apply_mods(obj):
    activate(obj)
    for m in list(obj.modifiers):
        bpy.ops.object.modifier_apply(modifier=m.name)
    return obj


# ---------------------------------------------------------------- materials
# Each part gets a procedural material: a base colour with pigment variation and a bump
# pattern. `civ` marks areas dyed with the owner's colour in game.
PARTS = {}


def material(name, color, *, var=0.08, bump='none', scale=60.0, strength=0.4, civ=False, rough=0.8, color2=None):
    if name in PARTS:
        return PARTS[name]['mat']
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    nodes, links = nt.nodes, nt.links
    bsdf = nodes['Principled BSDF']
    bsdf.inputs['Roughness'].default_value = rough
    coord = nodes.new('ShaderNodeTexCoord')
    # pigment variation: two noise scales mixed into the base colour
    n1 = nodes.new('ShaderNodeTexNoise')
    n1.inputs['Scale'].default_value = 18.0 / S
    n1.inputs['Detail'].default_value = 6
    links.new(coord.outputs['Object'], n1.inputs['Vector'])
    ramp = nodes.new('ShaderNodeValToRGB')
    c1 = srgb(color)
    c2 = srgb(color2) if color2 else tuple(max(0.0, v * (1 - var * 3)) for v in c1)
    ramp.color_ramp.elements[0].color = (*c2, 1)
    ramp.color_ramp.elements[1].color = (*[min(1.0, v * (1 + var)) for v in c1], 1)
    ramp.color_ramp.elements[0].position = 0.3
    ramp.color_ramp.elements[1].position = 0.75
    links.new(n1.outputs['Fac'], ramp.inputs['Fac'])
    base = ramp.outputs['Color']
    height = None
    if bump == 'weave':  # cloth: warp and weft
        w1 = nodes.new('ShaderNodeTexWave'); w1.wave_type = 'BANDS'; w1.bands_direction = 'X'
        w2 = nodes.new('ShaderNodeTexWave'); w2.wave_type = 'BANDS'; w2.bands_direction = 'Z'
        for w in (w1, w2):
            w.inputs['Scale'].default_value = scale / S * 0.02
            w.inputs['Distortion'].default_value = 0.6
            links.new(coord.outputs['Object'], w.inputs['Vector'])
        mx = nodes.new('ShaderNodeMath'); mx.operation = 'MAXIMUM'
        links.new(w1.outputs['Fac'], mx.inputs[0]); links.new(w2.outputs['Fac'], mx.inputs[1])
        height = mx.outputs['Value']
    elif bump == 'grain':  # wood: stretched rings with knots
        w = nodes.new('ShaderNodeTexWave'); w.wave_type = 'RINGS'; w.rings_direction = 'Z'
        w.inputs['Scale'].default_value = scale / S * 0.02
        w.inputs['Distortion'].default_value = 7.0
        w.inputs['Detail'].default_value = 4
        links.new(coord.outputs['Object'], w.inputs['Vector'])
        height = w.outputs['Fac']
        mixc = nodes.new('ShaderNodeMix'); mixc.data_type = 'RGBA'; mixc.blend_type = 'MULTIPLY'
        mixc.inputs['Factor'].default_value = 0.35
        links.new(base, mixc.inputs['A']); links.new(w.outputs['Color'], mixc.inputs['B'])
        base = mixc.outputs['Result']
    elif bump in ('leather', 'skin', 'metal'):
        v = nodes.new('ShaderNodeTexVoronoi')
        v.inputs['Scale'].default_value = scale / S * 0.02
        links.new(coord.outputs['Object'], v.inputs['Vector'])
        height = v.outputs['Distance']
    elif bump == 'rope':  # twisted strands
        w = nodes.new('ShaderNodeTexWave'); w.wave_type = 'BANDS'; w.bands_direction = 'DIAGONAL'
        w.inputs['Scale'].default_value = scale / S * 0.02
        links.new(coord.outputs['Object'], w.inputs['Vector'])
        height = w.outputs['Fac']
    elif bump == 'fur':  # painted fur strokes: soft lighter and darker streaks, no heavy darkening
        w = nodes.new('ShaderNodeTexWave'); w.wave_type = 'BANDS'; w.bands_direction = 'Z'
        w.inputs['Scale'].default_value = scale / S * 0.02
        w.inputs['Distortion'].default_value = 18
        w.inputs['Detail'].default_value = 3
        links.new(coord.outputs['Object'], w.inputs['Vector'])
        height = w.outputs['Fac']
        mixc = nodes.new('ShaderNodeMix'); mixc.data_type = 'RGBA'; mixc.blend_type = 'OVERLAY'
        mixc.inputs['Factor'].default_value = 0.12
        links.new(base, mixc.inputs['A']); links.new(w.outputs['Color'], mixc.inputs['B'])
        base = mixc.outputs['Result']
    elif bump == 'hair':  # strands
        w = nodes.new('ShaderNodeTexWave'); w.wave_type = 'BANDS'; w.bands_direction = 'Z'
        w.inputs['Scale'].default_value = scale / S * 0.02
        w.inputs['Distortion'].default_value = 12
        links.new(coord.outputs['Object'], w.inputs['Vector'])
        height = w.outputs['Fac']
        mixc = nodes.new('ShaderNodeMix'); mixc.data_type = 'RGBA'; mixc.blend_type = 'MULTIPLY'
        mixc.inputs['Factor'].default_value = 0.4
        links.new(base, mixc.inputs['A']); links.new(w.outputs['Color'], mixc.inputs['B'])
        base = mixc.outputs['Result']
    links.new(base, bsdf.inputs['Base Color'])
    if height is not None:
        b = nodes.new('ShaderNodeBump')
        b.inputs['Strength'].default_value = strength
        b.inputs['Distance'].default_value = 0.002
        links.new(height, b.inputs['Height'])
        links.new(b.outputs['Normal'], bsdf.inputs['Normal'])
    PARTS[name] = {'mat': m, 'civ': civ}
    return m


def give(obj, mat):
    obj.data.materials.clear()
    obj.data.materials.append(mat)
    return obj


# ---------------------------------------------------------------- shape helpers
def tube(points, radii, mat, segs=10, cap=True, twist=0.0, name='tube', ridge=None):
    """Sweep a circle along a polyline. radii may be (rx, ry) per point; ridge(i, j) -> radial bump."""
    bm = bmesh.new()
    pts = [Vector(p) for p in points]
    rings = []
    prev_n = None
    for i, p in enumerate(pts):
        t = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
        if prev_n is None:
            up = Vector((0, 0, 1)) if abs(t.z) < 0.9 else Vector((1, 0, 0))
            n = t.cross(up).normalized()
        else:
            n = (prev_n - t * prev_n.dot(t)).normalized()
        prev_n = n
        b = t.cross(n).normalized()
        r = radii[i]
        rx, ry = (r, r) if not isinstance(r, (tuple, list)) else r
        ring = []
        for j in range(segs):
            a = j / segs * math.tau + twist * i
            k = 1.0 + (ridge(i, j) if ridge else 0.0)
            ring.append(bm.verts.new(p + (n * math.cos(a) * rx + b * math.sin(a) * ry) * k))
        rings.append(ring)
    for i in range(len(rings) - 1):
        for j in range(segs):
            a, b2 = rings[i][j], rings[i][(j + 1) % segs]
            c, d = rings[i + 1][(j + 1) % segs], rings[i + 1][j]
            bm.faces.new((a, b2, c, d))
    if cap:
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[-1])
    obj = new_object(name, bm)
    return give(smooth(obj), mat)


def sphere(c, r, mat, scale=(1, 1, 1), segs=16, rings=10, name='ball'):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=rings, radius=1.0)
    bmesh.ops.scale(bm, vec=Vector(scale) * r, verts=bm.verts)
    bmesh.ops.translate(bm, vec=Vector(c), verts=bm.verts)
    return give(smooth(new_object(name, bm)), mat)


def lathe(profile, mat, segs=32, name='lathe', shape=None, center=(0, 0)):
    """Revolve [(z, r), ...] about Z. shape(theta, z, r) -> (rx_scale, ry_scale, dr)."""
    bm = bmesh.new()
    rings = []
    for z, r in profile:
        ring = []
        for j in range(segs):
            a = j / segs * math.tau
            sx, sy, dr = shape(a, z, r) if shape else (1, 1, 0)
            rr = r + dr
            ring.append(bm.verts.new((center[0] + math.cos(a) * rr * sx, center[1] + math.sin(a) * rr * sy, z)))
        rings.append(ring)
    for i in range(len(rings) - 1):
        for j in range(segs):
            bm.faces.new((rings[i][j], rings[i][(j + 1) % segs], rings[i + 1][(j + 1) % segs], rings[i + 1][j]))
    return give(smooth(new_object(name, bm)), mat)


def join(objs, name):
    activate(objs[0])
    for o in objs:
        o.select_set(True)
    bpy.ops.object.join()
    o = bpy.context.active_object
    o.name = name
    return o


# ---------------------------------------------------------------- anatomy
# Joint positions in metres (front +Y, up +Z). Lanky proportions from the paintings:
# long shins and forearms, narrow shoulders, small head.
def skeleton(pose):
    j = {
        'root': (0, 0, 0.0), 'hips': (0, 0, 0.96), 'spine': (0, 0.005, 1.12), 'chest': (0, 0.01, 1.30),
        'neck': (0, 0.0, 1.47), 'head': (0, 0.01, 1.56), 'top': (0, 0.0, 1.78),
    }
    for s, sx in (('L', 1), ('R', -1)):
        j['thigh.' + s] = (0.085 * sx, 0, 0.95)
        j['shin.' + s] = (0.095 * sx, 0.015, 0.52)
        j['foot.' + s] = (0.1 * sx, -0.01, 0.085)
        j['toe.' + s] = (0.105 * sx, 0.13, 0.02)
        j['shoulder.' + s] = (0.165 * sx, 0, 1.42)
    j.update(pose)
    return {k: Vector(v) for k, v in j.items()}


BONES = [  # name, head joint, tail joint, parent
    ('hips', 'hips', 'spine', None), ('spine', 'spine', 'chest', 'hips'), ('chest', 'chest', 'neck', 'spine'),
    ('neck', 'neck', 'head', 'chest'), ('head', 'head', 'top', 'neck'),
]
for _s in ('L', 'R'):
    BONES += [
        (f'thigh.{_s}', f'thigh.{_s}', f'shin.{_s}', 'hips'), (f'shin.{_s}', f'shin.{_s}', f'foot.{_s}', f'thigh.{_s}'),
        (f'foot.{_s}', f'foot.{_s}', f'toe.{_s}', f'shin.{_s}'),
        (f'upperarm.{_s}', f'shoulder.{_s}', f'elbow.{_s}', 'chest'), (f'forearm.{_s}', f'elbow.{_s}', f'wrist.{_s}', f'upperarm.{_s}'),
        (f'hand.{_s}', f'wrist.{_s}', f'fingers.{_s}', f'forearm.{_s}'),
    ]


def body(j, mat, muscle=1.0):
    """One continuous skin: torso, limbs and neck from a skin-modifier skeleton, subdivided."""
    verts, edges, radii = [], [], []

    def v(p, r):
        verts.append(tuple(p * S))
        radii.append((r[0] * S, r[1] * S))
        return len(verts) - 1

    m = muscle
    pel = v(j['hips'] + Vector((0, 0, -0.03)), (0.135, 0.095))
    waist = v(j['spine'], (0.118 * m, 0.085))
    ribs = v(j['chest'] + Vector((0, 0.005, -0.04)), (0.135 * m, 0.095 * m))
    chest = v(j['chest'] + Vector((0, 0.008, 0.07)), (0.145 * m, 0.09 * m))
    neck0 = v(j['neck'], (0.05, 0.05))
    neck1 = v(j['head'] + Vector((0, -0.005, -0.0)), (0.047, 0.047))
    neck2 = v(j['head'] + Vector((0, 0.0, 0.07)), (0.05, 0.05))
    edges += [(pel, waist), (waist, ribs), (ribs, chest), (chest, neck0), (neck0, neck1), (neck1, neck2)]
    for s in ('L', 'R'):
        sh = v(j['shoulder.' + s], (0.05 * m, 0.05 * m))
        edges.append((chest, sh))
        bic = v(j['shoulder.' + s].lerp(j['elbow.' + s], 0.4), (0.042 * m, 0.045 * m))
        el = v(j['elbow.' + s], (0.032, 0.034))
        fa = v(j['elbow.' + s].lerp(j['wrist.' + s], 0.3), (0.036 * m, 0.032 * m))
        wr = v(j['wrist.' + s], (0.024, 0.018))
        hd = v(j['wrist.' + s].lerp(j['fingers.' + s], 0.55), (0.033, 0.016))
        fg = v(j['fingers.' + s], (0.022, 0.012))
        edges += [(sh, bic), (bic, el), (el, fa), (fa, wr), (wr, hd), (hd, fg)]
        hip = v(j['thigh.' + s], (0.075, 0.075))
        edges.append((pel, hip))
        th = v(j['thigh.' + s].lerp(j['shin.' + s], 0.3), (0.07 * m, 0.072 * m))
        kn = v(j['shin.' + s], (0.046, 0.048))
        cf = v(j['shin.' + s].lerp(j['foot.' + s], 0.28), (0.05 * m, 0.055 * m))
        an = v(j['foot.' + s], (0.03, 0.032))
        heel = v(j['foot.' + s] + Vector((0, -0.03, -0.05)), (0.03, 0.03))
        toe = v(j['toe.' + s], (0.035, 0.018))
        edges += [(hip, th), (th, kn), (kn, cf), (cf, an), (an, heel), (an, toe)]
    me = bpy.data.meshes.new('body')
    me.from_pydata(verts, edges, [])
    obj = bpy.data.objects.new('body', me)
    bpy.context.collection.objects.link(obj)
    sk = obj.modifiers.new('Skin', 'SKIN')
    sk.use_smooth_shade = True
    sk.branch_smoothing = 0.6
    for i, r in enumerate(radii):
        obj.data.skin_vertices[0].data[i].radius = r
    obj.data.skin_vertices[0].data[pel].use_root = True
    sub = obj.modifiers.new('Sub', 'SUBSURF')
    sub.levels = 2
    apply_mods(obj)
    return give(smooth(obj), mat)


def head(j, skin_mat):
    """Head with brow ridge, nose, cheekbones, jaw and ears; the face is left unpainted as in the 2D art."""
    c = j['head'] + Vector((0, 0.012, 0.095))
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=28, v_segments=20, radius=1.0)
    for vt in bm.verts:
        x, y, z = vt.co
        # cranium longer than wide, jaw narrower than skull
        sx, sy, sz = 0.078, 0.092, 0.112
        jaw = max(0.0, -z)
        x *= sx * (1 - 0.28 * jaw ** 1.4)
        yy = y * sy * (1 - 0.12 * jaw)
        z *= sz
        front = max(0.0, y)
        # chin forward, brow ridge, nose, eye sockets, cheekbones
        g = lambda a, b, w: math.exp(-((vt.co.x / w[0]) ** 2) - ((vt.co.z - a) / w[1]) ** 2) if vt.co.y > b else 0.0
        yy += 0.012 * g(-0.85, 0.3, (0.35, 0.18))           # chin
        yy += 0.012 * g(0.18, 0.4, (0.6, 0.1))              # brow
        yy += 0.034 * g(-0.12, 0.6, (0.13, 0.22)) * front   # nose bridge to tip
        yy -= 0.006 * (g(0.05, 0.4, (0.22, 0.09)) if abs(vt.co.x) > 0.18 else 0)  # eye sockets
        x += 0.006 * math.copysign(1, x) * g(-0.1, 0.1, (0.9, 0.15)) * (abs(vt.co.x) > 0.5)  # cheekbones
        vt.co = (Vector((x, yy, z)) + c) * S
    obj = new_object('head', bm)
    parts = [give(smooth(obj), skin_mat)]
    for sx in (1, -1):  # ears
        parts.append(sphere((c + Vector((sx * 0.077, 0.0, 0))) * S, 0.026 * S, skin_mat,
                            scale=(0.35, 0.7, 1.0), segs=10, rings=8, name='ear'))
    return parts, c


def hair_curls(c, mat, seed=3, count=150, back=-0.2, front_line=0.35, top_bias=0.25, r=(0.018, 0.028)):
    """Tight curls over the scalp, thicker at the crown, framing the face."""
    rnd = random.Random(seed)
    objs = []
    golden = math.pi * (3 - math.sqrt(5))
    for i in range(count * 2):
        zf = 1 - (i + 0.5) / (count * 2) * 2
        ring = math.sqrt(1 - zf * zf)
        a = i * golden
        x, y, z = math.cos(a) * ring, math.sin(a) * ring, zf
        if z < back - 0.35 * (y < 0) * 0 or (y > front_line and z < 0.45) or z < -0.15 + 0.45 * max(0, y):
            continue
        if len(objs) >= count:
            break
        p = c + Vector((x * 0.083, y * 0.097 - 0.004, z * 0.115 + 0.006))
        rr = rnd.uniform(*r) * (1.0 + top_bias * max(0, z))
        objs.append(sphere(p * S, rr * S, mat, scale=(1, 1, 0.8), segs=7, rings=5, name='curl'))
    return objs


# ---------------------------------------------------------------- rig and weights
def build_armature(j):
    arm = bpy.data.armatures.new('rig')
    rig = bpy.data.objects.new('rig', arm)
    bpy.context.collection.objects.link(rig)
    activate(rig)
    bpy.ops.object.mode_set(mode='EDIT')
    eb = arm.edit_bones
    for name, a, b, parent in BONES:
        bone = eb.new(name)
        bone.head = j[a] * S
        bone.tail = j[b] * S
        if parent:
            bone.parent = eb[parent]
            bone.use_connect = False
    bpy.ops.object.mode_set(mode='OBJECT')
    return rig


def seg_dist(p, a, b):
    ab = b - a
    t = max(0.0, min(1.0, (p - a).dot(ab) / max(ab.length_squared, 1e-12)))
    return (p - (a + ab * t)).length, t


def weight(obj, rig, allow=None, rigid=None, sigma=0.035):
    """Smooth weights from distance to each bone segment (two strongest bones), or one rigid bone."""
    for b in rig.data.bones:
        if b.name not in obj.vertex_groups:
            obj.vertex_groups.new(name=b.name)
    if rigid:
        obj.vertex_groups[rigid].add(range(len(obj.data.vertices)), 1.0, 'REPLACE')
        return obj
    segs = [(b.name, b.head_local.copy(), b.tail_local.copy()) for b in rig.data.bones if not allow or b.name in allow]
    for v in obj.data.vertices:
        ws = []
        for name, a, b in segs:
            d, _ = seg_dist(v.co, a, b)
            ws.append((math.exp(-(d / sigma) ** 2) + 1e-12, name))
        ws.sort(reverse=True)
        top = ws[:2]
        # favour the nearest bone strongly so limbs do not drag the torso
        tot = sum(w for w, _ in top)
        for w, name in top:
            obj.vertex_groups[name].add([v.index], w / tot, 'REPLACE')
    return obj


# ---------------------------------------------------------------- baking
SMALL_AREA = 0.006  # m^2 (before map scale): loose parts below this share a material swatch


def layout_uvs(obj):
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.faces.ensure_lookup_table()
    uv = bm.loops.layers.uv.active or bm.loops.layers.uv.new()
    seen, comps = set(), []
    for f in bm.faces:
        if f.index in seen:
            continue
        stack, comp = [f], []
        seen.add(f.index)
        while stack:
            g = stack.pop()
            comp.append(g)
            for e in g.edges:
                for h in e.link_faces:
                    if h.index not in seen:
                        seen.add(h.index)
                        stack.append(h)
        comps.append(comp)
    small = [c for c in comps if sum(f.calc_area() for f in c) / (S * S) < SMALL_AREA]
    small_faces = {f.index for c in small for f in c}
    small = [[f.index for f in c] for c in small]
    n_comps = len(comps)
    # big parts: select and pack into the left 7/8 of the atlas
    for f in bm.faces:
        f.select = f.index not in small_faces
    bm.to_mesh(obj.data)
    bm.free()
    activate(obj)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_mode(type='FACE')
    bpy.ops.uv.smart_project(angle_limit=math.radians(70), island_margin=0.003, area_weight=0.0, scale_to_bounds=False)
    bpy.ops.object.mode_set(mode='OBJECT')
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.faces.ensure_lookup_table()
    uv = bm.loops.layers.uv.active
    W = 0.875
    for f in bm.faces:
        if f.index not in small_faces:
            for l in f.loops:
                l[uv].uv.x *= W
    # small parts: one 1/16 swatch per material in the right-hand columns
    cell = 1 / 16
    rects = {}
    for ci in small:
        c = [bm.faces[i] for i in ci]
        mi = c[0].material_index
        if mi not in rects:
            k = len(rects)
            col, row = divmod(k, 16)
            u0, v0 = W + col * cell, row * cell
            rects[mi] = (u0, v0, u0 + cell, v0 + cell)
        u0, v0, u1, v1 = rects[mi]
        pad = 3 / TEX
        verts = {v for f in c for v in f.verts}
        nrm = sum((f.normal * f.calc_area() for f in c), Vector())
        ax = max(range(3), key=lambda i: abs(nrm[i]))
        a, b = [i for i in range(3) if i != ax]
        lo_a = min(v.co[a] for v in verts); hi_a = max(v.co[a] for v in verts)
        lo_b = min(v.co[b] for v in verts); hi_b = max(v.co[b] for v in verts)
        for f in c:
            for l in f.loops:
                ua = (l.vert.co[a] - lo_a) / max(hi_a - lo_a, 1e-9)
                ub = (l.vert.co[b] - lo_b) / max(hi_b - lo_b, 1e-9)
                l[uv].uv = (u0 + pad + ua * (cell - 2 * pad), v0 + pad + ub * (cell - 2 * pad))
    bm.to_mesh(obj.data)
    bm.free()
    print('uv layout:', n_comps - len(small), 'parts packed,', len(small), 'small parts in', len(rects), 'swatches')
    return list(rects.values())


def bake_textures(hi, name, target_tris=10000):
    """Decimate a game mesh from the detailed one, then bake the detailed surfaces onto it:
    one albedo+AO texture (civ mask in alpha) and a tangent-space normal map."""
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = 24
    scene.render.bake.margin = 6
    tris = sum(len(p.vertices) - 2 for p in hi.data.polygons)
    print("hi tris", tris)
    obj = hi.copy()
    obj.data = hi.data.copy()
    obj.name = name
    bpy.context.collection.objects.link(obj)
    if tris > target_tris:
        dec = obj.modifiers.new('dec', 'DECIMATE')
        dec.ratio = target_tris / tris
        dec.use_collapse_triangulate = True
        activate(obj)
        bpy.ops.object.modifier_apply(modifier='dec')
    scene.render.bake.use_selected_to_active = True
    scene.render.bake.cage_extrusion = 0.0025
    scene.render.bake.max_ray_distance = 0.006
    # unwrap the dense mesh (coherent islands), let decimation carry the UVs, then repack.
    # Tiny loose parts (locks, stitches, fingers, tufts...) would each eat a packing margin and
    # shrink everything else, so they share one small swatch per material at the atlas edge.
    swatch = layout_uvs(obj)
    imgs = {}
    for kind in ('albedo', 'ao', 'normal', 'mask'):
        img = bpy.data.images.new(f'{name}_{kind}', TEX, TEX, alpha=False, float_buffer=False)
        if kind == 'normal':
            img.colorspace_settings.name = 'Non-Color'
        imgs[kind] = img
    mats = [s.material for s in obj.material_slots]
    hi.select_set(True)
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj

    def target(kind):
        for m in mats:
            nt = m.node_tree
            node = nt.nodes.get('bake_target') or nt.nodes.new('ShaderNodeTexImage')
            node.name = 'bake_target'
            node.image = imgs[kind]
            nt.nodes.active = node
    target('albedo')
    bpy.ops.object.bake(type='DIFFUSE', pass_filter={'COLOR'}, use_clear=True)
    target('normal')
    bpy.ops.object.bake(type='NORMAL', normal_space='TANGENT', use_clear=True)
    scene.cycles.samples = 64
    target('ao')
    bpy.ops.object.bake(type='AO', use_clear=True)
    # civ mask: temporarily make every material emit white (civ) or black
    saved = []
    for m in mats:
        nt = m.node_tree
        out = nt.nodes['Material Output']
        em = nt.nodes.new('ShaderNodeEmission')
        v = 1.0 if PARTS.get(m.name, {}).get('civ') else 0.0
        em.inputs['Color'].default_value = (v, v, v, 1)
        saved.append((m, out.inputs['Surface'].links[0].from_socket, em))
        nt.links.new(em.outputs['Emission'], out.inputs['Surface'])
    scene.cycles.samples = 1
    target('mask')
    bpy.ops.object.bake(type='EMIT', use_clear=True)
    for m, sock, em in saved:
        m.node_tree.links.new(sock, m.node_tree.nodes['Material Output'].inputs['Surface'])
        m.node_tree.nodes.remove(em)
    # combine: albedo * soft AO, mask into alpha
    n = TEX * TEX * 4
    alb = list(imgs['albedo'].pixels[:])
    ao = imgs['ao'].pixels[:]
    mk = imgs['mask'].pixels[:]
    nrm_px = list(imgs['normal'].pixels[:])
    for (u0, v0, u1, v1) in swatch:
        x0, y0, x1, y1 = int(u0 * TEX), int(v0 * TEX), int(u1 * TEX), int(v1 * TEX)
        # a swatch is many overlapping tiny parts: flat normal, gentle constant occlusion
        for y in range(y0, y1):
            for x in range(x0, x1):
                k = (y * TEX + x) * 4
                nrm_px[k:k + 3] = [0.5, 0.5, 1.0]
    imgs['normal'].pixels[:] = nrm_px
    sw_ao = list(ao)
    for (u0, v0, u1, v1) in swatch:
        for y in range(int(v0 * TEX), int(v1 * TEX)):
            for x in range(int(u0 * TEX), int(u1 * TEX)):
                sw_ao[(y * TEX + x) * 4] = 0.8
    ao = sw_ao
    for i in range(0, n, 4):
        a = 0.62 + 0.38 * ao[i]
        alb[i] *= a; alb[i + 1] *= a; alb[i + 2] *= a
        alb[i + 3] = mk[i]
    final = bpy.data.images.new(f'{name}_color', TEX, TEX, alpha=True)
    final.pixels[:] = alb
    final.file_format = 'PNG'
    final.pack()
    imgs['normal'].file_format = 'PNG'
    imgs['normal'].pack()
    # one export material using the baked maps
    out = bpy.data.materials.new(name + '_baked')
    out.use_nodes = True
    nt = out.node_tree
    bsdf = nt.nodes['Principled BSDF']
    ti = nt.nodes.new('ShaderNodeTexImage'); ti.image = final
    nt.links.new(ti.outputs['Color'], bsdf.inputs['Base Color'])
    tn = nt.nodes.new('ShaderNodeTexImage'); tn.image = imgs['normal']
    nm = nt.nodes.new('ShaderNodeNormalMap')
    nt.links.new(tn.outputs['Color'], nm.inputs['Color'])
    nt.links.new(nm.outputs['Normal'], bsdf.inputs['Normal'])
    bsdf.inputs['Roughness'].default_value = 0.9
    obj.data.materials.clear()
    obj.data.materials.append(out)
    for p in obj.data.polygons:
        p.material_index = 0
    bpy.data.objects.remove(hi)
    final.save(filepath=os.path.join('/tmp', name + '_color.png'))
    imgs['normal'].save(filepath=os.path.join('/tmp', name + '_normal.png'))


# ---------------------------------------------------------------- animation
def key_pose(rig, frame, pose):
    for bone, rot in pose.items():
        if bone == 'hips@loc':
            continue
        pb = rig.pose.bones[bone]
        pb.rotation_mode = 'XYZ'
        pb.rotation_euler = [math.radians(a) for a in rot]
        pb.keyframe_insert('rotation_euler', frame=frame)
    if 'hips@loc' in pose:
        pb = rig.pose.bones['hips']
        pb.location = Vector(pose['hips@loc']) * S
        pb.keyframe_insert('location', frame=frame)


def clip(rig, name, length, keys):
    """keys: {frame: {bone: (x, y, z) degrees}}; every bone keyed in any frame is keyed in all."""
    rig.animation_data_create()
    act = bpy.data.actions.new(name)
    rig.animation_data.action = act
    bones = sorted({b for p in keys.values() for b in p})
    for pb in rig.pose.bones:
        pb.rotation_mode = 'XYZ'
        pb.rotation_euler = (0, 0, 0)
        pb.location = (0, 0, 0)
    for f in sorted(keys):
        pose = {b: keys[f].get(b, (0, 0, 0) if b != 'hips@loc' else (0, 0, 0)) for b in bones}
        key_pose(rig, f, pose)
    # loop seamlessly: copy the first key to the end
    key_pose(rig, length, {b: keys[min(keys)].get(b, (0, 0, 0)) for b in bones})
    track = rig.animation_data.nla_tracks.new()
    track.name = name
    strip = track.strips.new(name, 1, act)
    strip.name = name
    rig.animation_data.action = None
    return act


def export(rig, mesh, name):
    activate(mesh)
    rig.select_set(True)
    path = os.path.join('/tmp', name + '.glb')
    bpy.ops.export_scene.gltf(
        filepath=path, export_format='GLB', use_selection=True, export_yup=True,
        export_animations=True, export_animation_mode='NLA_TRACKS', export_skins=True,
        export_texcoords=True, export_normals=True, export_tangents=False, export_materials='EXPORT',
        export_image_format='AUTO', export_def_bones=False, export_optimize_animation_size=True,
    )
    final = os.path.join(OUT, name + '.json')
    glb_to_json(path, final)
    tris = sum(len(p.vertices) - 2 for p in mesh.data.polygons)
    print('exported', final, len(mesh.data.vertices), 'verts', tris, 'tris', os.path.getsize(final) // 1024, 'KB')


def glb_to_json(src, dst):
    """Repack a .glb as a self-contained glTF JSON (binary buffer as a data URI)."""
    import base64, json, struct
    data = open(src, 'rb').read()
    pos, doc, binary = 12, None, b''
    while pos < len(data):
        length, kind = struct.unpack_from('<II', data, pos)
        chunk = data[pos + 8:pos + 8 + length]
        if kind == 0x4E4F534A:
            doc = json.loads(chunk)
        elif kind == 0x004E4942:
            binary = chunk
        pos += 8 + length
    doc['buffers'][0]['uri'] = 'data:application/octet-stream;base64,' + base64.b64encode(binary).decode()
    with open(dst, 'w') as fh:
        json.dump(doc, fh, separators=(',', ':'))


# ---------------------------------------------------------------- the warrior
def build_warrior():
    """Club, wicker shield, red tunic and headband, ochre shoulder wrap, wrapped shins, sandals."""
    reset()
    PARTS.clear()
    # relaxed stance: club hangs in the right hand, shield held across the left forearm
    pose = {
        'elbow.R': (-0.23, 0.04, 1.14), 'wrist.R': (-0.27, 0.13, 0.93), 'fingers.R': (-0.275, 0.17, 0.86),
        'elbow.L': (0.25, 0.03, 1.15), 'wrist.L': (0.25, 0.25, 1.12), 'fingers.L': (0.24, 0.32, 1.12),
        'shin.L': (0.10, 0.03, 0.52), 'foot.L': (0.115, -0.02, 0.085), 'toe.L': (0.13, 0.12, 0.02),
        'shin.R': (-0.09, -0.01, 0.52), 'foot.R': (-0.1, -0.05, 0.085), 'toe.R': (-0.13, 0.08, 0.02),
    }
    j = skeleton(pose)
    skin = material('skin', '#E2B48C', var=0.06, bump='skin', scale=900, strength=0.08, color2='#C98F6A')
    cloth = material('tunic', '#C9C2B5', var=0.05, bump='weave', scale=1400, strength=0.25, civ=True, color2='#9C9488')
    band = material('band', '#C9C2B5', var=0.05, bump='weave', scale=1600, strength=0.2, civ=True, color2='#9C9488')
    wrap = material('wrap', '#D9A043', var=0.1, bump='weave', scale=900, strength=0.35, color2='#B07A2E')
    hair = material('hair', '#3B2A1E', var=0.15, bump='hair', scale=500, strength=0.5, color2='#22170F')
    leather = material('leather', '#8A5A36', var=0.12, bump='leather', scale=700, strength=0.3, color2='#5E3B22')
    rope = material('rope', '#B59466', var=0.1, bump='rope', scale=500, strength=0.6, color2='#86683F')
    wood = material('wood', '#7E5634', var=0.12, bump='grain', scale=180, strength=0.5, color2='#4E3420')
    iron = material('iron', '#55504C', var=0.1, bump='metal', scale=1200, strength=0.3, color2='#34302D')
    wicker = material('wicker', '#C9A060', var=0.12, bump='weave', scale=260, strength=0.9, color2='#94703B')
    bronze = material('bronze', '#A97C3E', var=0.1, bump='metal', scale=800, strength=0.4, color2='#6E4E23')

    parts = {}
    parts['body'] = [body(j, skin, muscle=1.05)]
    hp, hc = head(j, skin)
    parts['head'] = hp + hair_curls(hc, hair, count=170)

    # headband with a knot and two tails at the back
    hb = hc + Vector((0, -0.004, 0.035))
    ring = [hb + Vector((math.cos(a) * 0.086, math.sin(a) * 0.1, 0.012 * math.sin(a))) for a in [i / 24 * math.tau for i in range(25)]]
    parts['head'].append(tube([p * S for p in ring], [(0.017 * S, 0.005 * S)] * 25, band, segs=6, cap=False, name='band'))
    knot = hb + Vector((0.02, -0.1, 0.0))
    parts['head'].append(sphere(knot * S, 0.016 * S, band, scale=(1, 0.7, 0.8), segs=10, rings=6, name='knot'))
    for k, sx in ((0, 1), (1, -1)):
        tail = [knot + Vector((sx * 0.01 * t, -0.01 - 0.03 * t, -0.07 * t - 0.02 * t * t)) for t in (0, 0.33, 0.66, 1)]
        parts['head'].append(tube([p * S for p in tail], [(0.011 * S, 0.003 * S)] * 4, band, segs=5, name='tail'))

    # tunic: fitted torso, rope-belted waist, pleated skirt to mid-thigh with an uneven hem
    def tunic_shape(a, z, r):
        zz = z / S
        pleat = 0.0
        if zz < 0.98:
            depth = min(1.0, (0.98 - zz) / 0.3)
            pleat = (0.008 * math.sin(a * 14) + 0.004 * math.sin(a * 5 + 1.3)) * depth * S
        return (1.0, 0.74 if zz > 0.9 else 0.8, pleat)
    prof = [(0.67, 0.2), (0.72, 0.192), (0.8, 0.178), (0.88, 0.16), (0.95, 0.142), (1.0, 0.128), (1.06, 0.124), (1.13, 0.127),
            (1.22, 0.14), (1.3, 0.152), (1.37, 0.155), (1.43, 0.14), (1.47, 0.09)]
    tunic = lathe([(z * S, r * S) for z, r in prof], cloth, segs=40, name='tunic', shape=tunic_shape)
    # uneven hem
    for v in tunic.data.vertices:
        if v.co.z < 0.69 * S:
            a = math.atan2(v.co.y, v.co.x)
            v.co.z += (0.02 * math.sin(a * 3 + 0.7) + 0.01 * noise.noise(Vector((math.cos(a) * 3, math.sin(a) * 3, 0)))) * S
    parts['tunic'] = [tunic]

    # ochre wrap: a broad band over the left shoulder, crossing the chest to the right hip, with folds
    path = []
    for i in range(16):
        t = i / 15
        a = math.tau * (0.04 + 0.92 * t)
        # an ellipse tilted from left shoulder to right hip
        x = math.cos(a) * 0.17
        y = math.sin(a) * 0.125
        z = 1.2 + 0.24 * math.cos(a)
        path.append(Vector((x, y, z)))
    folds = lambda i, jj: 0.22 * math.sin(jj * 2.1 + i * 0.7) * (0.6 + 0.4 * math.sin(i * 1.9)) + 0.08 * math.sin(jj * 5.3)
    parts['tunic'].append(tube([p * S for p in path], [(0.026 * S, 0.085 * S)] * 16, wrap, segs=16, name='wrap', ridge=folds))
    # the wrap's loose end hanging at the back
    end = [Vector((0.15, -0.06, 1.38)), Vector((0.17, -0.1, 1.22)), Vector((0.16, -0.11, 1.06)), Vector((0.15, -0.1, 0.98))]
    parts['tunic'].append(tube([p * S for p in end], [(0.012 * S, 0.06 * S), (0.014 * S, 0.065 * S), (0.012 * S, 0.06 * S), (0.008 * S, 0.05 * S)],
                               wrap, segs=10, name='wrap_end', ridge=folds))

    # twisted rope belt with a knot and hanging ends
    belt = [Vector((math.cos(a) * 0.132, math.sin(a) * 0.098, 1.06 + 0.01 * math.sin(a))) for a in [i / 40 * math.tau for i in range(41)]]
    parts['tunic'].append(tube([p * S for p in belt], [0.011 * S] * 41, rope, segs=8, cap=False, twist=0.7, name='belt',
                               ridge=lambda i, jj: 0.18 * math.sin(jj * 2 + i * 1.4)))
    bk = Vector((-0.06, 0.115, 1.055))
    parts['tunic'].append(sphere(bk * S, 0.018 * S, rope, segs=10, rings=8, name='beltknot'))
    for dx in (-0.012, 0.014):
        drop = [bk + Vector((dx, 0.005, 0)), bk + Vector((dx * 1.3, 0.012, -0.08)), bk + Vector((dx * 1.5, 0.01, -0.16))]
        parts['tunic'].append(tube([p * S for p in drop], [0.008 * S, 0.008 * S, 0.006 * S], rope, segs=6, twist=0.9, name='belt_end'))
        parts['tunic'].append(sphere((drop[-1] + Vector((0, 0, -0.01))) * S, 0.011 * S, rope, scale=(1, 1, 1.6), segs=8, rings=6, name='tassel'))

    # spiral leather leg wraps and sandals
    parts['legs'] = []
    for s in ('L', 'R'):
        a0, b0 = j['shin.' + s].lerp(j['foot.' + s], 0.12), j['foot.' + s] + Vector((0, 0, 0.02))
        axis = (b0 - a0)
        helix = []
        for i in range(70):
            t = i / 69
            p = a0 + axis * t
            rr = 0.052 - 0.018 * t
            ang = t * math.tau * 7
            helix.append(p + Vector((math.cos(ang) * rr, math.sin(ang) * rr * 1.05, 0)))
        parts['legs'].append(tube([p * S for p in helix], [(0.009 * S, 0.003 * S)] * 70, leather, segs=5, name='wrap'))
        # sandal sole, heel cup and toe straps
        f, t = j['foot.' + s], j['toe.' + s]
        mid = f.lerp(t, 0.55)
        sole = [Vector((f.x, f.y - 0.06, 0.012)), Vector((mid.x, mid.y - 0.02, 0.012)), Vector((t.x, t.y + 0.03, 0.012))]
        parts['legs'].append(tube([p * S for p in sole], [(0.045 * S, 0.012 * S), (0.05 * S, 0.012 * S), (0.042 * S, 0.012 * S)],
                                  leather, segs=10, name='sole'))
        for k in range(3):
            c = f.lerp(t, 0.25 + 0.3 * k)
            strap = [c + Vector((math.cos(a) * 0.045, math.sin(a) * 0.02 * 0, 0.02 + 0.03 * math.sin(a))) for a in [math.pi * i / 10 for i in range(11)]]
            parts['legs'].append(tube([p * S for p in strap], [0.005 * S] * 11, leather, segs=5, name='strap'))

    # club: knotty hardwood, grip wrapped in leather, head studded with iron
    grip = j['wrist.R'].lerp(j['fingers.R'], 0.6)
    tip = grip + Vector((0.03, 0.2, -0.44))
    shaft = [grip + (tip - grip) * t for t in [-0.18 + i * 0.1 for i in range(13)]]
    rad = [0.021 + 0.036 * max(0.0, (k - 5) / 7) ** 1.4 for k in range(13)]
    rad[-1] *= 0.7
    rnd = random.Random(7)
    parts['club'] = [tube([p * S for p in shaft], [r * S for r in rad], wood, segs=12, name='club',
                          ridge=lambda i, jj: 0.12 * noise.noise(Vector((i * 0.7, jj * 0.9, 3.1))))]
    for k in range(5):
        c = grip + (tip - grip) * (-0.12 + k * 0.05)
        parts['club'].append(tube([(c + Vector((math.cos(a) * 0.021, math.sin(a) * 0.021, (tip - grip).normalized().z * 0))) * S
                                   for a in [i / 12 * math.tau for i in range(13)]], [0.004 * S] * 13, leather, segs=4, cap=False, name='grip'))
    axis = (tip - grip).normalized()
    side = axis.cross(Vector((0, 0, 1))).normalized()
    up = side.cross(axis).normalized()
    for k in range(18):
        t = 0.6 + 0.38 * (k / 17)
        a = k * 2.4
        rr = 0.021 + 0.036 * max(0.0, (t * 12 + 2.2 - 5) / 7) ** 1.4
        base = grip + (tip - grip) * t + (side * math.cos(a) + up * math.sin(a)) * rr * 0.95
        outward = (side * math.cos(a) + up * math.sin(a))
        parts['club'].append(tube([base * S, (base + outward * 0.024) * S], [0.009 * S, 0.002 * S], iron, segs=6, name='stud'))

    # round wicker shield on the left forearm: woven body, radial ribs, rim binding, bronze boss
    sc = j['wrist.L'].lerp(j['elbow.L'], 0.35) + Vector((0.07, 0.03, 0.0))
    nrm = Vector((0.85, 0.35, 0.05)).normalized()
    u = nrm.cross(Vector((0, 0, 1))).normalized()
    v = u.cross(nrm).normalized()
    R = 0.33
    shield = []
    # dished body (lathe in local frame)
    loc = Matrix((u, v, nrm)).transposed()
    prof = [(0.0, 0.0), (0.012, 0.06), (0.02, 0.14), (0.022, 0.22), (0.018, R)]
    body_s = lathe([(z * S, r * S) for z, r in prof], wicker, segs=48, name='shield')
    for vt in body_s.data.vertices:
        vt.co = (loc @ Vector((vt.co.x, vt.co.y, vt.co.z))) + sc * S
    shield.append(body_s)
    # back face so the shield has thickness
    back = lathe([(z * S - 0.012 * S, r * S) for z, r in reversed(prof)], wicker, segs=48, name='shield_back')
    for vt in back.data.vertices:
        vt.co = (loc @ Vector((vt.co.x, vt.co.y, vt.co.z))) + sc * S
    shield.append(back)
    for k in range(16):  # radial ribs
        a = k / 16 * math.tau
        pts = [sc + (u * math.cos(a) + v * math.sin(a)) * rr + nrm * (0.024 - 0.01 * (rr / R) ** 2 + 0.004) for rr in (0.05, 0.13, 0.2, R - 0.01)]
        shield.append(tube([p * S for p in pts], [0.006 * S] * 4, wood, segs=5, name='rib'))
    for rr in (0.09, 0.165, 0.235):  # woven rings
        z = 0.024 - 0.01 * (rr / R) ** 2 + 0.003
        ringp = [sc + (u * math.cos(a) + v * math.sin(a)) * rr + nrm * z for a in [i / 48 * math.tau for i in range(49)]]
        shield.append(tube([p * S for p in ringp], [0.005 * S] * 49, wicker, segs=5, cap=False, twist=1.3, name='weave',
                           ridge=lambda i, jj: 0.3 * math.sin(i * 1.2)))
    rim = [sc + (u * math.cos(a) + v * math.sin(a)) * R + nrm * 0.012 for a in [i / 64 * math.tau for i in range(65)]]
    shield.append(tube([p * S for p in rim], [0.014 * S] * 65, leather, segs=8, cap=False, name='rim',
                       ridge=lambda i, jj: 0.12 * (i % 4 == 0)))
    shield.append(sphere((sc + nrm * 0.03) * S, 0.055 * S, bronze, scale=(1, 1, 1), segs=20, rings=10, name='boss'))
    for k in range(8):  # rivets round the boss
        a = k / 8 * math.tau
        shield.append(sphere((sc + (u * math.cos(a) + v * math.sin(a)) * 0.07 + nrm * 0.03) * S, 0.007 * S, bronze, segs=6, rings=4, name='rivet'))
    parts['shield'] = shield

    # ----- rig and weights
    rig = build_armature(j)
    limbs = None
    groups = []
    body_obj = parts['body'][0]
    weight(body_obj, rig, sigma=0.03 * S * 4)
    groups.append(body_obj)
    for o in parts['head']:
        weight(o, rig, rigid='head')
    torso_bones = {'hips', 'spine', 'chest', 'neck', 'thigh.L', 'thigh.R'}
    for o in parts['tunic']:
        weight(o, rig, allow=torso_bones | {'upperarm.L'} if o.name.startswith('wrap') else torso_bones, sigma=0.03 * S * 5)
    for o in parts['legs']:
        weight(o, rig, allow={'shin.L', 'shin.R', 'foot.L', 'foot.R'}, sigma=0.03 * S * 3)
    for o in parts['club']:
        weight(o, rig, rigid='hand.R')
    for o in parts['shield']:
        weight(o, rig, rigid='forearm.L')
    allparts = [o for group in parts.values() for o in group]
    mesh = join(allparts, 'warrior')
    activate(mesh)
    bpy.ops.object.shade_smooth()
    mesh.parent = rig
    mod = mesh.modifiers.new('rig', 'ARMATURE')
    mod.object = rig
    rig_mod_hi = mesh
    bake_textures(mesh, 'warrior_lo')
    mesh = bpy.data.objects['warrior_lo']
    mesh.name = 'warrior'

    # ----- motion (24 fps)
    idle = {
        1: {'chest': (0, 0, 0), 'spine': (0, 0, 0), 'neck': (0, 0, 0), 'head': (0, 0, 0), 'hips': (0, 0, 0),
            'upperarm.R': (0, 0, 0), 'forearm.R': (0, 0, 0), 'upperarm.L': (0, 0, 0), 'hips@loc': (0, 0, 0)},
        25: {'chest': (2.5, 0, 0), 'spine': (1, 0, 1), 'neck': (-1, 0, 0), 'head': (-2, 8, 0), 'hips': (0, 0, 1.5),
             'upperarm.R': (3, 0, 0), 'forearm.R': (-4, 0, 0), 'upperarm.L': (-2, 0, 1), 'hips@loc': (0.004, 0, 0)},
        49: {'chest': (0, 0, 0), 'spine': (0, 0, 2), 'neck': (0, 0, 0), 'head': (0, 18, 0), 'hips': (0, 0, 2.5),
             'upperarm.R': (-2, 0, 0), 'forearm.R': (2, 0, 0), 'upperarm.L': (0, 0, 0), 'hips@loc': (0.008, 0, -0.002)},
        73: {'chest': (2.5, 0, 0), 'spine': (1, 0, 0), 'neck': (1, 0, 0), 'head': (3, -6, 0), 'hips': (0, 0, 0.5),
             'upperarm.R': (6, 0, -3), 'forearm.R': (-12, 0, 0), 'upperarm.L': (2, 0, -1), 'hips@loc': (0.002, 0, 0)},
    }
    clip(rig, 'idle', 97, idle)
    walk = {}
    for f, ph in ((1, 0), (7, 1), (13, 2), (19, 3)):
        s = 1 if ph < 2 else -1
        lift = ph % 2
        walk[f] = {
            'thigh.L': (-28 * s if not lift else (-12 if s < 0 else 4), 0, 0), 'thigh.R': (28 * s if not lift else (-12 if s > 0 else 4), 0, 0),
            'shin.L': (6 + (42 if (lift and s < 0) else 0), 0, 0), 'shin.R': (6 + (42 if (lift and s > 0) else 0), 0, 0),
            'foot.L': (-10 * s if not lift else 0, 0, 0), 'foot.R': (10 * s if not lift else 0, 0, 0),
            'hips': (0, 0, 4 * s), 'chest': (3, 0, -5 * s), 'head': (0, 2 * s, 0),
            'upperarm.R': (-18 * s, 0, 0), 'forearm.R': (-8, 0, 0), 'upperarm.L': (7 * s, 0, 0),
            'hips@loc': (0, 0, 0.012 if lift else 0),
        }
    clip(rig, 'walk', 25, walk)
    export(rig, mesh, 'warrior')


BUILDERS = {'warrior': build_warrior}

if __name__ == '__main__':
    names = [a for a in sys.argv[1:] if a in BUILDERS] or list(BUILDERS)
    for n in names:
        BUILDERS[n]()
