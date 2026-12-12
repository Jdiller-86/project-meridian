"""The rest of the foot units, built with the hero pipeline in hero.py.

    /home/user/bpyenv/bin/python apps/web3d/blender/hero_units.py settler scout archer ...

Each unit follows its painting in apps/web/public/assets/units/<id>/frames/idle_se.png.
A unit is a pose (where the hands are), a wardrobe (garments from the kit below) and its
kit (weapons, packs, shields). Garments are modelled around the same skeleton, so every
figure shares the rig and the idle and walk cycles.
"""
import math
import os
import random
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import hero  # noqa: E402
from hero import (S, Vector, bpy, clip, export, give, hair_curls, head, join, lathe, material,  # noqa: E402
                  noise, reset, skeleton, sphere, tube, weight, build_armature, bake_textures, body, activate)


def M(p):
    return Vector(p) * S


def ring_pts(c, rx, ry, n=24, z=None, tilt=0.0):
    return [Vector((c.x + math.cos(a) * rx, c.y + math.sin(a) * ry, c.z + tilt * math.sin(a))) for a in [i / n * math.tau for i in range(n + 1)]]


# ---------------------------------------------------------------- palette
def mats():
    m = {}
    m['skin'] = material('skin', '#E2B48C', var=0.06, bump='skin', scale=900, strength=0.08, color2='#C98F6A')
    m['civ'] = material('civ', '#C9C2B5', var=0.05, bump='weave', scale=1400, strength=0.25, civ=True, color2='#9C9488')
    m['civ_fine'] = material('civ_fine', '#C9C2B5', var=0.04, bump='weave', scale=2200, strength=0.15, civ=True, color2='#A29A8E')
    m['ochre'] = material('ochre', '#D9A043', var=0.1, bump='weave', scale=900, strength=0.35, color2='#B07A2E')
    m['green'] = material('green', '#6E8250', var=0.1, bump='weave', scale=900, strength=0.35, color2='#4C5E36')
    m['khaki'] = material('khaki', '#9A8A55', var=0.08, bump='weave', scale=1500, strength=0.25, color2='#6F6339')
    m['linen'] = material('linen', '#E8DDC4', var=0.05, bump='weave', scale=1500, strength=0.2, color2='#C9BC9E')
    m['navy'] = material('navy', '#3E5470', var=0.06, bump='weave', scale=1500, strength=0.2, color2='#2A3A50')
    m['hair'] = material('hair', '#3B2A1E', var=0.15, bump='hair', scale=500, strength=0.5, color2='#22170F')
    m['leather'] = material('leather', '#8A5A36', var=0.12, bump='leather', scale=700, strength=0.3, color2='#5E3B22')
    m['dark_leather'] = material('dark_leather', '#4E3524', var=0.1, bump='leather', scale=700, strength=0.3, color2='#2E1F15')
    m['rope'] = material('rope', '#B59466', var=0.1, bump='rope', scale=500, strength=0.6, color2='#86683F')
    m['wood'] = material('wood', '#7E5634', var=0.12, bump='grain', scale=180, strength=0.5, color2='#4E3420')
    m['light_wood'] = material('light_wood', '#A87D4F', var=0.1, bump='grain', scale=220, strength=0.4, color2='#7A5733')
    m['iron'] = material('iron', '#6A6560', var=0.1, bump='metal', scale=1200, strength=0.25, color2='#3E3A36')
    m['steel'] = material('steel', '#8E8C88', var=0.08, bump='metal', scale=1500, strength=0.2, color2='#5C5A56')
    m['bronze'] = material('bronze', '#B3843F', var=0.1, bump='metal', scale=800, strength=0.35, color2='#76552A')
    m['straw'] = material('straw', '#CFA65E', var=0.12, bump='weave', scale=500, strength=0.7, color2='#9C7838')
    m['canvas'] = material('canvas', '#C7AE7A', var=0.1, bump='weave', scale=900, strength=0.35, color2='#937A4C')
    m['brass'] = material('brass', '#C9A146', var=0.08, bump='metal', scale=1400, strength=0.2, color2='#8C6A28')
    m['white'] = material('white', '#EDE8DC', var=0.04, bump='weave', scale=1600, strength=0.15, color2='#CFC8B8')
    m['black'] = material('black', '#2B2724', var=0.06, bump='leather', scale=900, strength=0.2, color2='#171513')
    m['feather'] = material('feather', '#C9C2B5', var=0.05, bump='hair', scale=700, strength=0.4, civ=True, color2='#9C9488')
    return m


# ---------------------------------------------------------------- garments
def soft(o, bones=None, k=5):
    return (o, ('soft', bones, k))


def rigid(o, bone):
    return (o, ('rigid', bone))


TORSO = {'hips', 'spine', 'chest', 'neck', 'thigh.L', 'thigh.R'}


def skirt_torso(j, mat, hem=0.67, flare=0.2, pleats=14, top=1.47, name='tunic', fit=1.0, sleeveless=True):
    """Belted tunic or doublet from shoulders to hem, pleated below the waist."""
    def shape(a, z, r):
        zz = z / S
        p = 0.0
        if zz < 0.98:
            depth = min(1.0, (0.98 - zz) / 0.3)
            p = (0.008 * math.sin(a * pleats) + 0.004 * math.sin(a * 5 + 1.3)) * depth * S
        return (1.0, 0.74 if zz > 0.9 else 0.8, p)
    prof = [(hem, flare), (hem + 0.05, flare * 0.96), (0.8, 0.178), (0.88, 0.16), (0.95, 0.142), (1.0, 0.128), (1.06, 0.124),
            (1.13, 0.127), (1.22, 0.14), (1.3, 0.152), (1.37, 0.155), (1.43, 0.14), (top, 0.09)]
    prof = sorted({z: r * fit for z, r in prof if z >= hem}.items())
    o = lathe([(z * S, r * S) for z, r in prof], mat, segs=40, name=name, shape=shape)
    for v in o.data.vertices:
        if v.co.z < (hem + 0.02) * S:
            a = math.atan2(v.co.y, v.co.x)
            v.co.z += (0.015 * math.sin(a * 3 + 0.7) + 0.008 * noise.noise(Vector((math.cos(a) * 3, math.sin(a) * 3, 0)))) * S
    return [soft(o, TORSO)]


def long_coat(j, mat, hem=0.32, open_front=True, name='coat'):
    """Knee or calf length coat, open at the front, flaring with the stride."""
    def shape(a, z, r):
        zz = z / S
        return (1.0, 0.78 if zz > 0.9 else 0.86, (0.006 * math.sin(a * 9) * max(0, (0.95 - zz) / 0.6)) * S)
    prof = [(hem, 0.26), (0.5, 0.235), (0.7, 0.205), (0.85, 0.18), (0.98, 0.15), (1.06, 0.14), (1.14, 0.142), (1.24, 0.152),
            (1.32, 0.162), (1.39, 0.165), (1.45, 0.15), (1.49, 0.095)]
    o = lathe([(z * S, r * S) for z, r in prof], mat, segs=44, name=name, shape=shape)
    if open_front:
        import bmesh
        bm = bmesh.new()
        bm.from_mesh(o.data)
        kill = [f for f in bm.faces if f.calc_center_median().y > 0 and abs(math.atan2(f.calc_center_median().y, f.calc_center_median().x) - math.pi / 2) < 0.28
                and f.calc_center_median().z < 1.0 * S]
        bmesh.ops.delete(bm, geom=kill, context='FACES')
        # give the open coat cloth thickness so its edge reads
        bm.to_mesh(o.data)
        bm.free()
        mod = o.modifiers.new('thick', 'SOLIDIFY')
        mod.thickness = 0.006 * S
        hero.apply_mods(o)
    return [soft(o, TORSO, 6)]


def sleeves(j, mat, sides=('L', 'R'), to=0.85, r=(0.05, 0.04), cuff=None):
    out = []
    for s in sides:
        a, e, w = j['shoulder.' + s], j['elbow.' + s], j['wrist.' + s]
        pts = [a + (e - a) * t for t in (0, 0.5, 1.0)] + [e + (w - e) * t for t in (0.5, to)]
        rr = [r[0], r[0] * 0.95, r[1] * 1.05, r[1], r[1] * 0.95]
        o = tube([p * S for p in pts], [x * S for x in rr], mat, segs=12, name='sleeve', cap=False)
        out.append(soft(o, {'chest', f'upperarm.{s}', f'forearm.{s}'}, 3))
        if cuff:
            c = e + (w - e) * to
            out.append(soft(tube([(c + (w - e).normalized() * d) * S for d in (-0.012, 0.012)], [r[1] * 1.15 * S] * 2, cuff, segs=12, name='cuff'),
                            {f'forearm.{s}'}, 3))
    return out


def trousers(j, mat, bottom=0.18, r=(0.085, 0.06), name='trousers', blouse=False):
    out = []
    for s in ('L', 'R'):
        hip, kn, ft = j['thigh.' + s], j['shin.' + s], j['foot.' + s]
        top = hip + Vector((0, 0, 0.06))
        pts = [top, hip.lerp(kn, 0.3), hip.lerp(kn, 0.7), kn, kn.lerp(ft, 0.4), kn.lerp(ft, 1 - bottom)]
        rr = [r[0] * 1.08, r[0], r[0] * 0.85, r[1] * 1.05, r[1] * (1.15 if blouse else 1.0), r[1] * (0.95 if not blouse else 0.85)]
        o = tube([p * S for p in pts], [x * S for x in rr], mat, segs=14, cap=False, name=name,
                 ridge=lambda i, jj: 0.05 * math.sin(jj * 3.0 + i * 1.7))
        out.append(soft(o, {'hips', f'thigh.{s}', f'shin.{s}'}, 3))
    seat = sphere(M(j['hips'] + Vector((0, -0.005, -0.04))), 0.15 * S, mat, scale=(1.0, 0.75, 0.6), name='seat')
    out.append(soft(seat, {'hips', 'thigh.L', 'thigh.R'}, 4))
    return out


def boots(j, mat, top=0.42, toe_len=0.14, cuffed=False):
    out = []
    for s in ('L', 'R'):
        kn, ft, toe = j['shin.' + s], j['foot.' + s], j['toe.' + s]
        shaft_top = ft.lerp(kn, top)
        pts = [shaft_top, ft.lerp(kn, top * 0.5), ft + Vector((0, 0, 0.015))]
        out.append(soft(tube([p * S for p in pts], [0.05 * S, 0.046 * S, 0.042 * S], mat, segs=12, name='boot'), {f'shin.{s}', f'foot.{s}'}, 2))
        fwd = (toe - ft); fwd.z = 0; fwd.normalize()
        foot = [ft + Vector((0, 0, -0.04)) - fwd * 0.06, ft + Vector((0, 0, -0.045)) + fwd * 0.04, ft + fwd * toe_len + Vector((0, 0, -0.06))]
        out.append(soft(tube([p * S for p in foot], [(0.045 * S, 0.035 * S), (0.044 * S, 0.034 * S), (0.034 * S, 0.022 * S)], mat, segs=12, name='bootfoot'),
                        {f'foot.{s}'}, 2))
        sole = [p + Vector((0, 0, -0.03)) for p in foot]
        out.append(soft(tube([p * S for p in sole], [(0.047 * S, 0.01 * S)] * 3, hero.PARTS['dark_leather']['mat'] if 'dark_leather' in hero.PARTS else mat, segs=10, name='sole'), {f'foot.{s}'}, 2))
        if cuffed:
            out.append(soft(tube([(shaft_top + Vector((0, 0, d))) * S for d in (-0.02, 0.02)], [0.058 * S] * 2, mat, segs=12, name='cuff'), {f'shin.{s}'}, 2))
    return out


def sandals_wraps(j, leather, wraps=True):
    out = []
    for s in ('L', 'R'):
        if wraps:
            a0, b0 = j['shin.' + s].lerp(j['foot.' + s], 0.12), j['foot.' + s] + Vector((0, 0, 0.02))
            helix = []
            for i in range(70):
                t = i / 69
                p = a0 + (b0 - a0) * t
                rr = 0.052 - 0.018 * t
                ang = t * math.tau * 7
                helix.append(p + Vector((math.cos(ang) * rr, math.sin(ang) * rr * 1.05, 0)))
            out.append(soft(tube([p * S for p in helix], [(0.009 * S, 0.003 * S)] * 70, leather, segs=5, name='wrap'), {f'shin.{s}', f'foot.{s}'}, 3))
        f, t = j['foot.' + s], j['toe.' + s]
        mid = f.lerp(t, 0.55)
        sole = [Vector((f.x, f.y - 0.06, 0.012)), Vector((mid.x, mid.y - 0.02, 0.012)), Vector((t.x, t.y + 0.03, 0.012))]
        out.append(soft(tube([p * S for p in sole], [(0.045 * S, 0.012 * S), (0.05 * S, 0.012 * S), (0.042 * S, 0.012 * S)], leather, segs=10, name='sole'),
                        {f'foot.{s}'}, 2))
        for k in range(3):
            c = f.lerp(t, 0.25 + 0.3 * k)
            strap = [c + Vector((math.cos(a) * 0.045, 0, 0.02 + 0.03 * math.sin(a))) for a in [math.pi * i / 10 for i in range(11)]]
            out.append(soft(tube([p * S for p in strap], [0.005 * S] * 11, leather, segs=5, name='strap'), {f'foot.{s}'}, 2))
    return out


def belt(j, mat, z=1.06, r=0.012, rope=False, buckle=None):
    pts = [Vector((math.cos(a) * 0.135, math.sin(a) * 0.1, z + 0.008 * math.sin(a))) for a in [i / 40 * math.tau for i in range(41)]]
    o = tube([p * S for p in pts], [(r * S, r * 0.5 * S) if not rope else r * S] * 41, mat, segs=8, cap=False, twist=0.7 if rope else 0, name='belt',
             ridge=(lambda i, jj: 0.18 * math.sin(jj * 2 + i * 1.4)) if rope else None)
    out = [soft(o, TORSO)]
    if buckle is not None:
        out.append(soft(hero.sphere(M((0, 0.102, z)), 0.018 * S, buckle, scale=(1.2, 0.4, 0.9), segs=10, rings=6, name='buckle'), TORSO))
    return out


def cross_belts(j, mat):
    out = []
    for sx in (1, -1):
        pts = []
        for i in range(17):
            a = math.tau * i / 16
            pts.append(Vector((math.cos(a) * 0.165 * (0.95 if math.sin(a) > 0 else 1.0), math.sin(a) * 0.125, 1.18 + sx * 0.2 * math.cos(a))))
        out.append(soft(tube([p * S for p in pts], [(0.006 * S, 0.022 * S)] * 17, mat, segs=6, name='strap'), TORSO, 6))
    return out


def cuirass(j, metal):
    """Bronze muscle cuirass with modelled pectorals, abdomen and shoulder guards."""
    def shape(a, z, r):
        zz = z / S
        f = max(0.0, math.sin(a))
        bump = 0.0
        if 1.24 < zz < 1.42:  # pectorals
            bump += 0.01 * f * math.exp(-((math.cos(a) * 3.2) ** 2 - 1.0) ** 2)
        if 1.04 < zz < 1.24:  # abdominal ridges
            bump += 0.004 * f * (0.5 + 0.5 * math.cos((zz - 1.04) / 0.2 * math.tau * 2)) * math.exp(-(math.cos(a) * 2.5) ** 2)
        return (1.0, 0.82, bump * S)
    prof = [(0.96, 0.15), (1.02, 0.138), (1.1, 0.136), (1.2, 0.148), (1.3, 0.162), (1.38, 0.163), (1.44, 0.145), (1.48, 0.1)]
    out = [soft(lathe([(z * S, r * S) for z, r in prof], metal, segs=40, name='cuirass', shape=shape), TORSO)]
    for s, sx in (('L', 1), ('R', -1)):
        sh = j['shoulder.' + s]
        out.append(soft(sphere(M(sh + Vector((sx * 0.01, 0, 0.02))), 0.075 * S, metal, scale=(1.0, 1.1, 0.55), segs=14, rings=8, name='pauldron'),
                        {'chest', f'upperarm.{s}'}, 2))
    return out


def pteruges(j, mat, z=0.97, n=16, length=0.2):
    """Strips of the war skirt hanging from the cuirass."""
    out = []
    for k in range(n):
        a = k / n * math.tau
        p0 = Vector((math.cos(a) * 0.15, math.sin(a) * 0.12, z))
        p1 = Vector((math.cos(a) * 0.19, math.sin(a) * 0.155, z - length))
        o = tube([p0 * S, p0.lerp(p1, 0.5) * S, p1 * S], [(0.004 * S, 0.026 * S)] * 3, mat, segs=6, name='strip')
        out.append(soft(o, TORSO, 4))
    return out


def cloak(j, mat, hood=False, length=0.35, name='cloak', wrap=0.62):
    """A cloak from the shoulders: an open half-cylinder at the back with folds; optional hood."""
    import bmesh
    bm = bmesh.new()
    rows = 9
    cols = 18
    grid = []
    for i in range(rows):
        t = i / (rows - 1)
        z = 1.47 - (1.47 - length) * t
        r = 0.17 + 0.12 * t
        row = []
        for k in range(cols):
            u = k / (cols - 1)
            a = math.pi * (1.5 - wrap) + u * math.pi * 2 * wrap
            fold = 0.012 * t * math.sin(u * math.pi * 9)
            row.append(bm.verts.new(M((math.cos(a) * (r + fold), math.sin(a) * (r * 0.75 + fold) - 0.02, z))))
        grid.append(row)
    for i in range(rows - 1):
        for k in range(cols - 1):
            bm.faces.new((grid[i][k], grid[i][k + 1], grid[i + 1][k + 1], grid[i + 1][k]))
    o = hero.new_object(name, bm)
    give(hero.smooth(o), mat)
    mod = o.modifiers.new('thick', 'SOLIDIFY')
    mod.thickness = 0.008 * S
    hero.apply_mods(o)
    out = [soft(o, TORSO, 7)]
    if hood:
        hd = j['head'] + Vector((0, -0.04, 0.03))
        hood_o = sphere(M(hd), 0.1 * S, mat, scale=(1.0, 0.9, 0.7), segs=16, rings=8, name='hood')
        out.append(rigid(hood_o, 'chest'))
    # clasp at the collar
    out.append(rigid(sphere(M(j['neck'] + Vector((0, 0.06, -0.02))), 0.016 * S, hero.PARTS['bronze']['mat'], segs=10, rings=6, name='clasp'), 'chest'))
    return out


def neckerchief(j, mat):
    pts = ring_pts(j['neck'] + Vector((0, 0.005, -0.015)), 0.06, 0.058, n=20)
    out = [soft(tube([p * S for p in pts], [0.012 * S] * 21, mat, segs=6, cap=False, name='kerchief'), {'neck', 'chest'}, 2)]
    tip = [j['neck'] + Vector((0, 0.06, -0.02)), j['neck'] + Vector((0, 0.075, -0.07)), j['neck'] + Vector((0, 0.08, -0.1))]
    out.append(soft(tube([p * S for p in tip], [(0.03 * S, 0.004 * S), (0.02 * S, 0.004 * S), (0.004 * S, 0.003 * S)], mat, segs=6, name='kerchief_tip'), {'chest'}, 2))
    return out


def backpack(j, mat, strap, roll=None, size=1.0):
    c = j['chest'] + Vector((0, -0.17 * size, -0.02))
    out = [rigid(hero.tube([M(c + Vector((0, 0, -0.14 * size))), M(c + Vector((0, 0, 0.13 * size)))], [(0.14 * S * size, 0.07 * S * size)] * 2, mat, segs=14, name='pack'), 'chest')]
    flap = hero.tube([M(c + Vector((0, -0.02, 0.1 * size))), M(c + Vector((0, -0.075 * size, 0.0)))], [(0.13 * S * size, 0.012 * S)] * 2, mat, segs=8, name='flap')
    out.append(rigid(flap, 'chest'))
    if roll:
        rc = c + Vector((0, 0, 0.18 * size))
        out.append(rigid(hero.tube([M(rc + Vector((-0.17 * size, 0, 0))), M(rc + Vector((0.17 * size, 0, 0)))], [0.05 * S * size] * 2, roll, segs=14, name='roll',
                                   ridge=lambda i, jj: 0.06 * math.sin(jj * 1.0)), 'chest'))
        for dx in (-0.1, 0.1):
            out.append(rigid(hero.tube([M(p) for p in ring_pts(rc + Vector((dx * size, 0, 0)), 0.0, 0.0, 1)][:1] * 0 or
                                       [M(rc + Vector((dx * size, math.cos(a) * 0.053 * size, math.sin(a) * 0.053 * size))) for a in [i / 12 * math.tau for i in range(13)]],
                                       [0.005 * S] * 13, strap, segs=4, cap=False, name='tie'), 'chest'))
    for sx in (1, -1):
        pts = [j['shoulder.' + ('L' if sx > 0 else 'R')] + Vector((-sx * 0.03, d, z)) for d, z in ((-0.1, 0.03), (0.0, 0.05), (0.09, 0.0), (0.11, -0.12), (0.06, -0.26), (-0.1, -0.3))]
        out.append(soft(tube([p * S for p in pts], [(0.005 * S, 0.016 * S)] * len(pts), strap, segs=6, name='pstrap'), {'chest', 'spine'}, 3))
    return out


def quiver(j, leather, arrows_wood, fletch, at='back'):
    c = j['chest'] + Vector((0.07, -0.13, 0.02))
    axis = Vector((0.2, -0.05, 1)).normalized()
    out = [rigid(tube([M(c - axis * 0.2), M(c + axis * 0.14)], [0.04 * S, 0.046 * S], leather, segs=12, name='quiver'), 'chest')]
    rnd = random.Random(5)
    for k in range(7):
        off = Vector((rnd.uniform(-0.025, 0.025), rnd.uniform(-0.02, 0.02), 0))
        a = c + axis * 0.12 + off
        b = a + (axis + Vector((rnd.uniform(-0.05, 0.05), 0, 0))) * 0.09
        out.append(rigid(tube([M(a), M(b)], [0.004 * S] * 2, arrows_wood, segs=4, name='shaft'), 'chest'))
        out.append(rigid(tube([M(b - axis * 0.01), M(b + axis * 0.05)], [(0.014 * S, 0.002 * S)] * 2, fletch, segs=4, name='fletch'), 'chest'))
    strap = [j['shoulder.R'] + Vector((0, 0.07, 0.02)), j['chest'] + Vector((0, 0.13, -0.05)), j['spine'] + Vector((0.12, 0.08, 0.0)), j['spine'] + Vector((0.14, -0.06, 0.05))]
    out.append(soft(tube([p * S for p in strap], [(0.005 * S, 0.016 * S)] * 4, leather, segs=6, name='qstrap'), {'chest', 'spine'}, 3))
    return out


# ---------------------------------------------------------------- headwear
def head_and_hair(j, m, hair='curls', count=150):
    hp, hc = head(j, m['skin'])
    parts = [rigid(o, 'head') for o in hp]
    if hair == 'curls':
        parts += [rigid(o, 'head') for o in hair_curls(hc, m['hair'], count=count)]
    elif hair == 'short':
        cap = sphere(M(hc + Vector((0, -0.008, 0.02))), 0.093 * S, m['hair'], scale=(0.92, 1.05, 1.0), segs=20, rings=12, name='hair')
        for v in cap.data.vertices:  # cut away the face and neck
            if v.co.y > 0.035 * S + hc.y * S and v.co.z < (hc.z + 0.05) * S:
                v.co.y -= 0.03 * S
            if v.co.z < (hc.z - 0.03) * S:
                v.co.z = (hc.z - 0.03) * S
        parts.append(rigid(cap, 'head'))
    return parts, hc


def headband(hc, mat):
    hb = hc + Vector((0, -0.004, 0.035))
    ring = [hb + Vector((math.cos(a) * 0.086, math.sin(a) * 0.1, 0.012 * math.sin(a))) for a in [i / 24 * math.tau for i in range(25)]]
    out = [rigid(tube([p * S for p in ring], [(0.017 * S, 0.005 * S)] * 25, mat, segs=6, cap=False, name='band'), 'head')]
    knot = hb + Vector((0.02, -0.1, 0.0))
    out.append(rigid(sphere(knot * S, 0.016 * S, mat, scale=(1, 0.7, 0.8), segs=10, rings=6, name='knot'), 'head'))
    for sx in (1, -1):
        tail = [knot + Vector((sx * 0.01 * t, -0.01 - 0.03 * t, -0.07 * t - 0.02 * t * t)) for t in (0, 0.33, 0.66, 1)]
        out.append(rigid(tube([p * S for p in tail], [(0.011 * S, 0.003 * S)] * 4, mat, segs=5, name='tail'), 'head'))
    return out


def straw_hat(hc, mat, band=None, peak=0.16, brim=0.2, droop=0.03):
    """Wide brim with a tall soft peak that bends over, as on the settler and scout."""
    base = hc + Vector((0, -0.005, 0.06))
    prof = [(0.0, brim), (0.012, brim * 0.75), (0.02, 0.1), (0.04, 0.095), (0.08, 0.07), (0.12, 0.04), (peak, 0.008)]
    o = lathe([(z * S, r * S) for z, r in prof], mat, segs=36, name='hat',
              shape=lambda a, z, r: (1, 1, (-0.006 * math.sin(a * 7) * (r / brim) if r > 0.12 else 0) * S))
    for v in o.data.vertices:
        z = v.co.z / S
        rr = math.hypot(v.co.x, v.co.y) / S
        v.co.z -= droop * max(0.0, rr - 0.1) / (brim - 0.1) * S * (1 + 0.5 * math.sin(math.atan2(v.co.y, v.co.x) * 2))
        # bend the peak backwards
        v.co.y -= 0.6 * max(0.0, z - 0.06) ** 2 * S * 3
        v.co += base * S
    out = [rigid(o, 'head')]
    if band:
        ring = ring_pts(base + Vector((0, 0, 0.03)), 0.098, 0.098, n=28)
        out.append(rigid(tube([p * S for p in ring], [(0.012 * S, 0.004 * S)] * 29, band, segs=6, cap=False, name='hatband'), 'head'))
    return out


def crested_helmet(hc, metal, crest):
    base = hc + Vector((0, -0.005, 0.0))
    o = sphere(M(base + Vector((0, 0, 0.03))), 0.11 * S, metal, scale=(0.9, 1.0, 1.05), segs=24, rings=14, name='helmet')
    for v in o.data.vertices:  # face opening and flared nape
        p = v.co / S - (base + Vector((0, 0, 0.03)))
        if p.y > 0.04 and -0.09 < p.z < 0.03 and abs(p.x) < 0.05:
            v.co.y -= 0.04 * S
        if p.z < -0.05 and p.y < 0:
            v.co.y -= 0.02 * S
    out = [rigid(o, 'head')]
    # horsehair crest, front to back, in the owner's colour
    arc = [base + Vector((0, 0.09 * math.cos(a), 0.13 + 0.06 * math.sin(a))) for a in [math.pi * (0.15 + 0.7 * i / 10) for i in range(11)]]
    out.append(rigid(tube([p * S for p in arc], [(0.018 * S, 0.045 * S)] * 11, crest, segs=8, name='crest',
                          ridge=lambda i, jj: 0.1 * math.sin(jj * 3 + i)), 'head'))
    out.append(rigid(tube([M(base + Vector((0, -0.02, 0.1))), M(base + Vector((0, -0.0, 0.135)))], [0.012 * S] * 2, metal, segs=8, name='crest_holder'), 'head'))
    for sx in (1, -1):  # cheek guards
        out.append(rigid(sphere(M(base + Vector((sx * 0.07, 0.04, -0.04))), 0.045 * S, metal, scale=(0.25, 0.8, 1.1), segs=12, rings=8, name='cheek'), 'head'))
    return out


def kettle_hat(hc, metal):
    base = hc + Vector((0, -0.005, 0.07))
    prof = [(-0.005, 0.16), (0.0, 0.158), (0.008, 0.11), (0.03, 0.105), (0.07, 0.09), (0.1, 0.06), (0.12, 0.01)]
    o = lathe([(z * S, r * S) for z, r in prof], metal, segs=36, name='kettle')
    for v in o.data.vertices:
        v.co += base * S
    ridge = [base + Vector((0, 0.1 * math.cos(a), 0.12 * math.sin(a))) for a in [math.pi * i / 12 for i in range(13)]]
    return [rigid(o, 'head'), rigid(tube([p * S for p in ridge], [0.005 * S] * 13, metal, segs=5, name='ridge'), 'head')]


def shako(hc, felt, trim, plume):
    base = hc + Vector((0, -0.005, 0.06))
    prof = [(0.0, 0.098), (0.02, 0.1), (0.1, 0.108), (0.17, 0.112), (0.175, 0.0)]
    o = lathe([(z * S, r * S) for z, r in prof], felt, segs=32, name='shako')
    for v in o.data.vertices:
        v.co += base * S
    out = [rigid(o, 'head')]
    out.append(rigid(tube([p * S for p in ring_pts(base + Vector((0, 0, 0.165)), 0.112, 0.112, 28)], [0.006 * S] * 29, trim, segs=5, cap=False, name='trim'), 'head'))
    visor = lathe([(0, 0.0), (0.0, 0.12)], felt, segs=20, name='visor')
    for v in visor.data.vertices:
        if v.co.y < 0:
            v.co.y = 0
        v.co.z -= 0.02 * S * (v.co.y / (0.12 * S))
        v.co += (base + Vector((0, 0.0, 0.005))) * S
    out.append(rigid(visor, 'head'))
    out.append(rigid(sphere(M(base + Vector((0, 0.1, 0.12))), 0.022 * S, trim, segs=10, rings=6, name='cockade'), 'head'))
    out.append(rigid(tube([M(base + Vector((0, 0.085, 0.17))), M(base + Vector((0, 0.08, 0.3)))], [0.022 * S, 0.012 * S], plume, segs=8, name='plume'), 'head'))
    return out


def campaign_hat(hc, felt, band):
    base = hc + Vector((0, -0.005, 0.06))
    prof = [(0.0, 0.2), (0.008, 0.19), (0.015, 0.1), (0.06, 0.098), (0.1, 0.085), (0.11, 0.0)]
    o = lathe([(z * S, r * S) for z, r in prof], felt, segs=36, name='hat',
              shape=lambda a, z, r: (1, 1, 0))
    for v in o.data.vertices:  # pinched crown and a gently rolled brim
        z = v.co.z / S
        a = math.atan2(v.co.y, v.co.x)
        if z > 0.06:
            v.co.x *= 1 - 0.18 * abs(math.cos(a)) * (z - 0.06) / 0.05
        rr = math.hypot(v.co.x, v.co.y) / S
        v.co.z += 0.015 * max(0, rr - 0.12) / 0.08 * math.cos(2 * a) * S
        v.co += base * S
    out = [rigid(o, 'head')]
    out.append(rigid(tube([p * S for p in ring_pts(base + Vector((0, 0, 0.025)), 0.1, 0.1, 28)], [(0.014 * S, 0.004 * S)] * 29, band, segs=5, cap=False, name='hatband'), 'head'))
    return out


def brodie_helmet(hc, steel):
    base = hc + Vector((0, -0.005, 0.07))
    prof = [(-0.01, 0.17), (0.0, 0.168), (0.01, 0.12), (0.04, 0.11), (0.075, 0.085), (0.095, 0.0)]
    o = lathe([(z * S, r * S) for z, r in prof], steel, segs=36, name='brodie')
    for v in o.data.vertices:
        v.co += base * S
    return [rigid(o, 'head')]


# ---------------------------------------------------------------- weapons and kit
def staff(j, side, wood, length=1.75, pennant=None, below=0.95):
    grip = j['wrist.' + side].lerp(j['fingers.' + side], 0.55)
    bottom = Vector((grip.x + 0.02, grip.y + 0.02, 0.0))
    top = bottom + Vector((0.0, 0.0, length))
    out = [rigid(tube([M(bottom), M(bottom.lerp(top, 0.5)), M(top)], [0.013 * S, 0.012 * S, 0.01 * S], wood, segs=8, name='staff',
                      ridge=lambda i, jj: 0.08 * noise.noise(Vector((i, jj, 2)))), 'hand.' + side)]
    if pennant:
        pts = [top - Vector((0, 0, 0.02)), top - Vector((0, 0, 0.17))]
        import bmesh
        bm = bmesh.new()
        n = 8
        vs = []
        for i in range(n + 1):
            t = i / n
            wave = 0.02 * math.sin(t * math.pi * 2)
            vs.append((bm.verts.new(M(top + Vector((0.0, -0.3 * t, -0.02 - 0.03 * t + wave)))), bm.verts.new(M(top + Vector((0.0, -0.3 * t, -0.17 + 0.07 * t + wave))))))
        for i in range(n):
            bm.faces.new((vs[i][0], vs[i + 1][0], vs[i + 1][1], vs[i][1]))
        o = hero.new_object('pennant', bm)
        give(hero.smooth(o), pennant)
        mod = o.modifiers.new('t', 'SOLIDIFY'); mod.thickness = 0.004 * S
        hero.apply_mods(o)
        out.append(rigid(o, 'hand.' + side))
        out.append(rigid(sphere(M(top + Vector((0, 0, 0.01))), 0.018 * S, hero.PARTS['bronze']['mat'], segs=8, rings=6, name='finial'), 'hand.' + side))
    return out


def bow(j, wood, string, side='L'):
    grip = j['wrist.' + side].lerp(j['fingers.' + side], 0.5)
    pts, rr = [], []
    for i in range(21):
        t = i / 20 * 2 - 1  # -1..1 along the limb
        recurve = 0.05 * (abs(t) ** 3) * (1 if True else 0)
        pts.append(grip + Vector((0.0, 0.11 * (1 - t * t) - recurve, 0.62 * t)))
        rr.append((0.011 - 0.006 * abs(t)) * (1.4 if abs(t) < 0.12 else 1.0))
    # lay the bow down and forward like the painting: low and angled across the body
    rot = hero.Matrix.Rotation(math.radians(-62), 4, 'Y') @ hero.Matrix.Rotation(math.radians(20), 4, 'Z')
    pts = [grip + (rot @ (p - grip)) for p in pts]
    out = [rigid(tube([p * S for p in pts], [r * S for r in rr], wood, segs=8, name='bow'), 'hand.' + side)]
    out.append(rigid(tube([pts[0] * S, pts[-1] * S], [0.0025 * S] * 2, string, segs=4, name='string'), 'hand.' + side))
    for k in (8, 12):  # grip wrap
        out.append(rigid(sphere(pts[k] * S, 0.014 * S, hero.PARTS['leather']['mat'], scale=(1, 1, 1.2), segs=8, rings=6, name='gripwrap'), 'hand.' + side))
    return out


def short_sword(j, side, steel, grip_mat, length=0.55):
    grip = j['wrist.' + side].lerp(j['fingers.' + side], 0.55)
    d = Vector((-0.45, 0.6, -0.3)).normalized()
    tip = grip + d * length
    out = []
    # leaf-shaped blade
    blade = [grip + d * t for t in (0.09, 0.2, 0.35, 0.48, 0.55)]
    widths = [0.022, 0.026, 0.032, 0.022, 0.002]
    out.append(rigid(tube([p * S for p in blade], [(w * S, 0.004 * S) for w in widths], steel, segs=6, name='blade'), 'hand.' + side))
    out.append(rigid(tube([M(grip - d * 0.06), M(grip + d * 0.06)], [0.012 * S] * 2, grip_mat, segs=8, name='hilt',
                          ridge=lambda i, jj: 0.15 * math.sin(jj * 2)), 'hand.' + side))
    out.append(rigid(tube([M(grip + d * 0.07 + Vector((0.05, 0.03, 0.04))), M(grip + d * 0.07 - Vector((0.05, 0.03, 0.04)))], [0.009 * S] * 2,
                          hero.PARTS['bronze']['mat'], segs=8, name='guard'), 'hand.' + side))
    out.append(rigid(sphere(M(grip - d * 0.07), 0.016 * S, hero.PARTS['bronze']['mat'], segs=10, rings=6, name='pommel'), 'hand.' + side))
    return out


def oval_shield(j, side, face, rim, boss, R=(0.33, 0.42)):
    sc = j['wrist.' + side].lerp(j['elbow.' + side], 0.35) + Vector((0.08, 0.04, -0.02))
    nrm = Vector((0.85, 0.4, 0.0)).normalized()
    u = nrm.cross(Vector((0, 0, 1))).normalized()
    v = u.cross(nrm).normalized()
    loc = hero.Matrix((u, v, nrm)).transposed()
    prof = [(0.0, 0.0), (0.02, 0.1), (0.032, 0.2), (0.034, 0.3), (0.028, 0.42)]
    out = []
    for name, sgn in (('shield', 1), ('shield_back', -1)):
        o = lathe([(z * S - (0.012 * S if sgn < 0 else 0), r * S) for z, r in (prof if sgn > 0 else list(reversed(prof)))], face if sgn > 0 else rim, segs=48, name=name)
        for vt in o.data.vertices:
            p = vt.co
            q = Vector((p.x * R[0] / 0.42, p.y * R[1] / 0.42, p.z))
            vt.co = loc @ q + sc * S
        out.append(rigid(o, 'forearm.' + side))
    edge = [sc + (u * math.cos(a) * R[0] + v * math.sin(a) * R[1]) + nrm * 0.022 for a in [i / 64 * math.tau for i in range(65)]]
    out.append(rigid(tube([p * S for p in edge], [0.013 * S] * 65, rim, segs=8, cap=False, name='rim'), 'forearm.' + side))
    out.append(rigid(sphere((sc + nrm * 0.045) * S, 0.06 * S, boss, segs=20, rings=10, name='boss'), 'forearm.' + side))
    # painted motif: a raised wreath ring
    ring = [sc + (u * math.cos(a) * R[0] * 0.62 + v * math.sin(a) * R[1] * 0.62) + nrm * 0.045 for a in [i / 48 * math.tau for i in range(49)]]
    out.append(rigid(tube([p * S for p in ring], [0.008 * S] * 49, boss, segs=6, cap=False, name='motif',
                          ridge=lambda i, jj: 0.4 * (i % 2)), 'forearm.' + side))
    return out


def pike(j, wood, steel, length=2.6):
    grip_r = j['wrist.R'].lerp(j['fingers.R'], 0.55)
    bottom = Vector((grip_r.x, grip_r.y + 0.02, 0.0))
    top = bottom + Vector((0.0, 0.05, length))
    out = [rigid(tube([M(bottom), M(top)], [0.014 * S, 0.012 * S], wood, segs=8, name='pike'), 'hand.R')]
    head_pts = [top, top + Vector((0, 0.003, 0.08)), top + Vector((0, 0.005, 0.2))]
    out.append(rigid(tube([p * S for p in head_pts], [(0.02 * S, 0.005 * S), (0.026 * S, 0.006 * S), (0.002 * S, 0.002 * S)], steel, segs=6, name='pikehead'), 'hand.R'))
    out.append(rigid(tube([M(top - Vector((0, 0, 0.03))), M(top + Vector((0, 0, 0.01)))], [0.018 * S] * 2, steel, segs=8, name='socket'), 'hand.R'))
    return out


def long_gun(j, wood, steel, length=1.45, bayonet=False, slung=False):
    """Musket or rifle held upright at the side (order arms)."""
    grip = j['wrist.R'].lerp(j['fingers.R'], 0.5)
    butt = Vector((grip.x - 0.02, grip.y + 0.04, 0.02))
    up = Vector((0.0, 0.02, 1.0)).normalized()
    muzzle = butt + up * length
    side = Vector((1, 0, 0))
    out = []
    stock = [butt, butt + up * 0.18, butt + up * 0.3, butt + up * 0.95]
    out.append(rigid(tube([p * S for p in stock], [(0.03 * S, 0.016 * S), (0.022 * S, 0.014 * S), (0.016 * S, 0.012 * S), (0.014 * S, 0.012 * S)], wood, segs=8, name='stock'), 'hand.R'))
    out.append(rigid(tube([M(butt + up * 0.3), M(muzzle)], [0.009 * S, 0.008 * S], steel, segs=8, name='barrel'), 'hand.R'))
    for t in (0.45, 0.7, 0.92):
        out.append(rigid(tube([M(butt + up * (length * t - 0.01)), M(butt + up * (length * t + 0.01))], [0.016 * S] * 2, steel, segs=8, name='band'), 'hand.R'))
    out.append(rigid(sphere(M(butt + up * 0.34 + Vector((0.02, 0, 0))), 0.018 * S, steel, scale=(0.6, 1, 1.4), segs=8, rings=6, name='lock'), 'hand.R'))
    if bayonet:
        out.append(rigid(tube([M(muzzle), M(muzzle + up * 0.3)], [(0.008 * S, 0.003 * S), (0.001 * S, 0.001 * S)], steel, segs=4, name='bayonet'), 'hand.R'))
    return out


def crossbow(j, wood, steel, string):
    grip = j['wrist.R'].lerp(j['fingers.R'], 0.5)
    fwd = Vector((-0.2, 1.0, 0.15)).normalized()
    tip = grip + fwd * 0.42
    out = [rigid(tube([M(grip - fwd * 0.15), M(grip), M(tip)], [(0.02 * S, 0.026 * S), (0.018 * S, 0.022 * S), (0.014 * S, 0.016 * S)], wood, segs=8, name='tiller'), 'hand.R')]
    side = fwd.cross(Vector((0, 0, 1))).normalized()
    pts = [tip + side * (0.3 * t) - fwd * (0.07 * t * t) for t in [-1 + i * 0.1 for i in range(21)]]
    out.append(rigid(tube([p * S for p in pts], [(0.012 - 0.005 * abs(i / 10 - 1)) * S for i in range(21)], steel, segs=6, name='prod'), 'hand.R'))
    out.append(rigid(tube([pts[0] * S, (grip + fwd * 0.12) * S, pts[-1] * S], [0.0025 * S] * 3, string, segs=4, name='string'), 'hand.R'))
    out.append(rigid(tube([M(tip - fwd * 0.02), M(tip + fwd * 0.05)], [0.02 * S] * 2, steel, segs=6, name='stirrup'), 'hand.R'))
    return out


def bolt_case(j, leather, wood):
    c = j['hips'] + Vector((-0.17, 0.02, 0.0))
    out = [rigid(tube([M(c + Vector((0, 0, -0.12))), M(c + Vector((0, 0, 0.08)))], [(0.04 * S, 0.03 * S)] * 2, leather, segs=10, name='case'), 'hips')]
    for k in range(5):
        a = c + Vector((-0.02 + 0.01 * k, 0.0, 0.08))
        out.append(rigid(tube([M(a), M(a + Vector((0, 0, 0.06)))], [0.004 * S] * 2, wood, segs=4, name='bolt'), 'hips'))
    return out


# ---------------------------------------------------------------- assembly
def idle_keys(variant=None):
    k = {
        1: {'chest': (0, 0, 0), 'spine': (0, 0, 0), 'neck': (0, 0, 0), 'head': (0, 0, 0), 'hips': (0, 0, 0),
            'upperarm.R': (0, 0, 0), 'forearm.R': (0, 0, 0), 'upperarm.L': (0, 0, 0), 'forearm.L': (0, 0, 0), 'hips@loc': (0, 0, 0)},
        25: {'chest': (2.5, 0, 0), 'spine': (1, 0, 1), 'neck': (-1, 0, 0), 'head': (-2, 8, 0), 'hips': (0, 0, 1.5),
             'upperarm.R': (2, 0, 0), 'forearm.R': (-3, 0, 0), 'upperarm.L': (-2, 0, 1), 'forearm.L': (2, 0, 0), 'hips@loc': (0.004, 0, 0)},
        49: {'chest': (0, 0, 0), 'spine': (0, 0, 2), 'neck': (0, 0, 0), 'head': (0, 18, 0), 'hips': (0, 0, 2.5),
             'upperarm.R': (-2, 0, 0), 'forearm.R': (2, 0, 0), 'upperarm.L': (0, 0, 0), 'forearm.L': (0, 0, 0), 'hips@loc': (0.008, 0, -0.002)},
        73: {'chest': (2.5, 0, 0), 'spine': (1, 0, 0), 'neck': (1, 0, 0), 'head': (3, -6, 0), 'hips': (0, 0, 0.5),
             'upperarm.R': (4, 0, -2), 'forearm.R': (-6, 0, 0), 'upperarm.L': (2, 0, -1), 'forearm.L': (-3, 0, 0), 'hips@loc': (0.002, 0, 0)},
    }
    if variant == 'lookout':  # the scout scans the horizon
        k[49]['head'] = (8, 24, 0)
        k[49]['neck'] = (4, 6, 0)
    return k


def walk_keys(arms=True):
    walk = {}
    for f, ph in ((1, 0), (7, 1), (13, 2), (19, 3)):
        s = 1 if ph < 2 else -1
        lift = ph % 2
        walk[f] = {
            'thigh.L': (-28 * s if not lift else (-12 if s < 0 else 4), 0, 0), 'thigh.R': (28 * s if not lift else (-12 if s > 0 else 4), 0, 0),
            'shin.L': (6 + (42 if (lift and s < 0) else 0), 0, 0), 'shin.R': (6 + (42 if (lift and s > 0) else 0), 0, 0),
            'foot.L': (-10 * s if not lift else 0, 0, 0), 'foot.R': (10 * s if not lift else 0, 0, 0),
            'hips': (0, 0, 4 * s), 'chest': (3, 0, -5 * s), 'head': (0, 2 * s, 0),
            'upperarm.R': (-18 * s if arms else -3 * s, 0, 0), 'forearm.R': (-8 if arms else 0, 0, 0), 'upperarm.L': (7 * s, 0, 0),
            'hips@loc': (0, 0, 0.012 if lift else 0),
        }
    return walk


def assemble(name, j, parts, m, idle_variant=None, walk_arms=True, muscle=1.0, target_tris=10000):
    body_obj = body(j, m['skin'], muscle=muscle)
    rig = build_armature(j)
    weight(body_obj, rig, sigma=0.03 * S * 4)
    objs = [body_obj]
    for o, spec in parts:
        if spec[0] == 'rigid':
            weight(o, rig, rigid=spec[1])
        else:
            weight(o, rig, allow=spec[1], sigma=0.03 * S * spec[2])
        objs.append(o)
    mesh = join(objs, name)
    activate(mesh)
    bpy.ops.object.shade_smooth()
    mesh.parent = rig
    mod = mesh.modifiers.new('rig', 'ARMATURE')
    mod.object = rig
    bake_textures(mesh, name + '_lo', target_tris=target_tris)
    mesh = bpy.data.objects[name + '_lo']
    mesh.name = name
    clip(rig, 'idle', 97, idle_keys(idle_variant))
    clip(rig, 'walk', 25, walk_keys(walk_arms))
    export(rig, mesh, name)


ARMS_DOWN = {
    'elbow.R': (-0.22, 0.0, 1.15), 'wrist.R': (-0.25, 0.05, 0.92), 'fingers.R': (-0.255, 0.07, 0.85),
    'elbow.L': (0.22, 0.0, 1.15), 'wrist.L': (0.25, 0.05, 0.92), 'fingers.L': (0.255, 0.07, 0.85),
}
STANCE = {
    'shin.L': (0.10, 0.03, 0.52), 'foot.L': (0.115, -0.02, 0.085), 'toe.L': (0.13, 0.12, 0.02),
    'shin.R': (-0.09, -0.01, 0.52), 'foot.R': (-0.1, -0.05, 0.085), 'toe.R': (-0.13, 0.08, 0.02),
}


def pose(**kw):
    p = dict(ARMS_DOWN)
    p.update(STANCE)
    p.update({k.replace('_', '.'): v for k, v in kw.items()})
    return p


def start():
    reset()
    hero.PARTS.clear()
    return mats()


def build_settler():
    m = start()
    # staff in the right hand, held high; left hand at the pack strap
    j = skeleton(pose(elbow_R=(-0.24, 0.05, 1.2), wrist_R=(-0.26, 0.16, 1.12), fingers_R=(-0.26, 0.22, 1.12),
                      elbow_L=(0.2, 0.06, 1.18), wrist_L=(0.12, 0.13, 1.3), fingers_L=(0.09, 0.15, 1.36)))
    parts, hc = head_and_hair(j, m, hair='short')
    parts += straw_hat(hc, m['straw'], band=m['civ'])
    parts += skirt_torso(j, m['civ'], hem=0.72, flare=0.19)
    parts += sleeves(j, m['civ'], r=(0.05, 0.038))
    parts += long_coat(j, m['ochre'], hem=0.34)
    parts += belt(j, m['leather'], buckle=m['bronze'])
    parts += trousers(j, m['canvas'], bottom=0.3, r=(0.08, 0.058))
    parts += boots(j, m['leather'], top=0.4, cuffed=True)
    parts += backpack(j, m['canvas'], m['leather'], roll=m['ochre'], size=1.15)
    parts += staff(j, 'R', m['light_wood'], length=1.95, pennant=m['civ'])
    assemble('settler', j, parts, m, walk_arms=False)


def build_scout():
    m = start()
    # staff in the right hand; left hand raised to shade the eyes
    j = skeleton(pose(elbow_R=(-0.24, 0.05, 1.18), wrist_R=(-0.26, 0.14, 1.06), fingers_R=(-0.26, 0.2, 1.05),
                      elbow_L=(0.24, 0.12, 1.42), wrist_L=(0.1, 0.13, 1.66), fingers_L=(0.03, 0.12, 1.69)))
    parts, hc = head_and_hair(j, m, hair='short')
    parts += straw_hat(hc, m['straw'], band=m['leather'], peak=0.15, brim=0.17)
    parts += skirt_torso(j, m['ochre'], hem=0.7, flare=0.19)
    parts += sleeves(j, m['ochre'], r=(0.048, 0.037))
    parts += cloak(j, m['green'], hood=True, length=0.5, wrap=0.7)
    parts += belt(j, m['leather'])
    parts += trousers(j, m['khaki'], bottom=0.3, r=(0.078, 0.056))
    parts += boots(j, m['leather'], top=0.45)
    parts += staff(j, 'R', m['wood'], length=1.7)
    assemble('scout', j, parts, m, idle_variant='lookout', walk_arms=False)


def build_archer():
    m = start()
    # bow held low across the body in the left hand, right hand resting near the string
    j = skeleton(pose(elbow_L=(0.22, 0.06, 1.14), wrist_L=(0.16, 0.2, 0.98), fingers_L=(0.12, 0.25, 0.97),
                      elbow_R=(-0.23, 0.03, 1.14), wrist_R=(-0.22, 0.12, 0.95), fingers_R=(-0.2, 0.17, 0.9)))
    parts, hc = head_and_hair(j, m, hair='curls', count=150)
    parts += headband(hc, m['civ'])
    parts += skirt_torso(j, m['civ'], hem=0.72, flare=0.19)
    parts += sleeves(j, m['civ'], r=(0.05, 0.045), to=0.3)
    parts += belt(j, m['rope'], rope=True)
    parts += sandals_wraps(j, m['leather'], wraps=False)
    parts += quiver(j, m['leather'], m['light_wood'], m['white'])
    parts += bow(j, m['wood'], m['linen'], side='L')
    assemble('archer', j, parts, m)


def build_swordsman():
    m = start()
    j = skeleton(pose(elbow_R=(-0.24, 0.04, 1.15), wrist_R=(-0.3, 0.12, 0.97), fingers_R=(-0.31, 0.17, 0.92),
                      elbow_L=(0.25, 0.03, 1.15), wrist_L=(0.25, 0.25, 1.12), fingers_L=(0.24, 0.32, 1.12)))
    parts, hc = head_and_hair(j, m, hair=None)
    parts += crested_helmet(hc, m['bronze'], m['feather'])
    parts += skirt_torso(j, m['civ'], hem=0.72, flare=0.2, pleats=18)
    parts += cuirass(j, m['bronze'])
    parts += pteruges(j, m['civ'])
    parts += sleeves(j, m['civ'], r=(0.05, 0.045), to=0.25)
    for s in ('L', 'R'):  # bronze greaves
        a, b = j['shin.' + s].lerp(j['foot.' + s], 0.08), j['foot.' + s] + Vector((0, 0, 0.04))
        parts.append(soft(tube([M(a), M(a.lerp(b, 0.4)), M(b)], [0.056 * S, 0.058 * S, 0.042 * S], m['bronze'], segs=14, name='greave'), {f'shin.{s}'}, 2))
    parts += sandals_wraps(j, m['leather'], wraps=False)
    parts += short_sword(j, 'R', m['steel'], m['leather'])
    parts += oval_shield(j, 'L', m['civ'], m['leather'], m['bronze'])
    assemble('swordsman', j, parts, m, muscle=1.1)


def build_pikeman():
    m = start()
    j = skeleton(pose(elbow_R=(-0.24, 0.05, 1.18), wrist_R=(-0.25, 0.15, 1.08), fingers_R=(-0.25, 0.21, 1.08),
                      elbow_L=(0.22, 0.02, 1.15), wrist_L=(0.2, 0.1, 0.95), fingers_L=(0.18, 0.14, 0.9)))
    parts, hc = head_and_hair(j, m, hair='short')
    parts += kettle_hat(hc, m['steel'])
    parts += skirt_torso(j, m['civ'], hem=0.8, flare=0.17)
    parts += sleeves(j, m['civ'], r=(0.052, 0.042), cuff=m['white'])
    for o, spec in cuirass(j, m['steel'])[:1]:
        parts.append((o, spec))
    parts += belt(j, m['leather'], buckle=m['brass'])
    parts += trousers(j, m['green'], bottom=0.15, r=(0.075, 0.052))
    parts += boots(j, m['leather'], top=0.25)
    parts += pike(j, m['wood'], m['steel'])
    assemble('pikeman', j, parts, m, walk_arms=False)


def build_crossbowman():
    m = start()
    j = skeleton(pose(elbow_R=(-0.2, 0.08, 1.12), wrist_R=(-0.12, 0.2, 1.08), fingers_R=(-0.08, 0.25, 1.08),
                      elbow_L=(0.2, 0.1, 1.15), wrist_L=(0.06, 0.28, 1.12), fingers_L=(0.02, 0.33, 1.12)))
    parts, hc = head_and_hair(j, m, hair='short')
    parts += kettle_hat(hc, m['steel'])
    parts += skirt_torso(j, m['ochre'], hem=0.74, flare=0.18, pleats=10)
    parts += sleeves(j, m['ochre'], r=(0.055, 0.045))
    parts += belt(j, m['leather'], buckle=m['brass'])
    parts += trousers(j, m['khaki'], bottom=0.15, r=(0.075, 0.052))
    parts += boots(j, m['leather'], top=0.25)
    parts += crossbow(j, m['wood'], m['steel'], m['linen'])
    parts += bolt_case(j, m['leather'], m['light_wood'])
    assemble('crossbowman', j, parts, m, walk_arms=False)


def build_musketman():
    m = start()
    j = skeleton(pose(elbow_R=(-0.22, 0.05, 1.15), wrist_R=(-0.24, 0.1, 0.95), fingers_R=(-0.24, 0.15, 0.92)))
    parts, hc = head_and_hair(j, m, hair='short')
    parts += shako(hc, m['black'], m['brass'], m['feather'])
    parts += long_coat(j, m['navy'], hem=0.62, open_front=True)
    parts += skirt_torso(j, m['white'], hem=0.9, flare=0.15, fit=0.98)
    parts += sleeves(j, m['navy'], r=(0.052, 0.044), cuff=m['civ'])
    parts += cross_belts(j, m['white'])
    parts += trousers(j, m['white'], bottom=0.22, r=(0.078, 0.054))
    parts += boots(j, m['black'], top=0.36)
    parts += long_gun(j, m['wood'], m['steel'], bayonet=True)
    assemble('musketman', j, parts, m, walk_arms=False)


def build_rifleman():
    m = start()
    j = skeleton(pose(elbow_R=(-0.22, 0.05, 1.15), wrist_R=(-0.24, 0.1, 0.95), fingers_R=(-0.24, 0.15, 0.92)))
    parts, hc = head_and_hair(j, m, hair='short')
    parts += campaign_hat(hc, m['khaki'], m['leather'])
    parts += skirt_torso(j, m['ochre'], hem=0.86, flare=0.16, fit=1.02)
    parts += sleeves(j, m['ochre'], r=(0.052, 0.044))
    parts += neckerchief(j, m['civ'])
    parts += belt(j, m['leather'], buckle=m['brass'])
    parts += trousers(j, m['khaki'], bottom=0.3, r=(0.08, 0.058), blouse=True)
    parts += boots(j, m['leather'], top=0.45)
    parts += backpack(j, m['canvas'], m['leather'], roll=m['khaki'], size=0.9)
    parts += long_gun(j, m['wood'], m['steel'], length=1.25)
    assemble('rifleman', j, parts, m, walk_arms=False)


def build_infantry():
    m = start()
    j = skeleton(pose(elbow_R=(-0.22, 0.05, 1.15), wrist_R=(-0.24, 0.1, 0.95), fingers_R=(-0.24, 0.15, 0.92)))
    parts, hc = head_and_hair(j, m, hair='short')
    parts += brodie_helmet(hc, m['khaki'])
    parts += skirt_torso(j, m['khaki'], hem=0.84, flare=0.16, fit=1.03)
    parts += sleeves(j, m['khaki'], r=(0.054, 0.045))
    parts += belt(j, m['canvas'], r=0.02, buckle=m['brass'])
    parts += trousers(j, m['khaki'], bottom=0.28, r=(0.082, 0.058))
    for s in ('L', 'R'):  # puttees
        a0, b0 = j['shin.' + s].lerp(j['foot.' + s], 0.05), j['foot.' + s] + Vector((0, 0, 0.03))
        helix = [a0 + (b0 - a0) * (i / 59) + Vector((math.cos(i / 59 * math.tau * 8) * (0.056 - 0.012 * i / 59), math.sin(i / 59 * math.tau * 8) * (0.058 - 0.012 * i / 59), 0)) for i in range(60)]
        parts.append(soft(tube([p * S for p in helix], [(0.012 * S, 0.006 * S)] * 60, m['khaki'], segs=5, name='puttee'), {f'shin.{s}', f'foot.{s}'}, 3))
    parts += boots(j, m['leather'], top=0.12)
    parts += backpack(j, m['canvas'], m['canvas'], roll=m['khaki'], size=0.95)
    parts += long_gun(j, m['wood'], m['steel'], length=1.25, bayonet=True)
    assemble('infantry', j, parts, m, walk_arms=False)


BUILDERS = {
    'settler': build_settler, 'scout': build_scout, 'archer': build_archer, 'swordsman': build_swordsman,
    'pikeman': build_pikeman, 'crossbowman': build_crossbowman, 'musketman': build_musketman,
    'rifleman': build_rifleman, 'infantry': build_infantry,
}

if __name__ == '__main__':
    names = [a for a in sys.argv[1:] if a in BUILDERS] or list(BUILDERS)
    for n in names:
        try:
            BUILDERS[n]()
        except Exception:
            import traceback
            traceback.print_exc()
            print('FAILED', n)
