"""Warrior, adapted faithfully from the 2D sprite (apps/web/public/assets/units/warrior/frames).

    HERO_TEX=1024 /home/user/bpyenv/bin/python apps/web3d/blender/sprite_warrior.py

Read straight from the painting: a slight, long-legged youth with a blank oval face; tousled
dark hair with stray wisps; a red headband knotted at the back with two trailing tails; a
shaggy orange pelt thrown over the left shoulder, ending in a point at the left hip; a red
one-shouldered tunic with the right shoulder and a slice of ribs bare, torn into tatters at
mid-thigh and slit up the left side; a braided ochre cord belt knotted at the front; a long
knobbly club with stone chips lashed into its head; a tall oval shield of coiled cane with a
lashed cross; sandals laced criss-cross up the calf. Colours are the sprite's own (the 2D game
does not tint units by owner, so neither does this).
"""
import math
import os
import random
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import hero  # noqa: E402
from hero import S, bmesh, bpy, lathe, material, noise, sphere, tube, Vector, Matrix, new_object, give, smooth  # noqa: E402
from hero_units import assemble, pose, soft, rigid, TORSO  # noqa: E402

R = random.Random(11)


def P(v):
    return Vector(v) * S


def mats():
    m = {}
    m['skin'] = material('skin', '#F4D8BC', var=0.05, bump='skin', scale=900, strength=0.06, color2='#E2B392')
    m['tunic'] = material('tunic', '#BC4630', var=0.08, bump='weave', scale=1300, strength=0.22, color2='#8F2C1F')
    m['band'] = material('band', '#C8402E', var=0.06, bump='weave', scale=1700, strength=0.18, color2='#962A1E')
    m['pelt'] = material('pelt', '#F5AE40', var=0.06, bump='fur', scale=750, strength=0.7, color2='#E08A2C')
    m['pelt_tip'] = material('pelt_tip', '#FAD27A', var=0.06, bump='fur', scale=900, strength=0.5, color2='#F2AE48')
    m['hair'] = material('hair', '#46321F', var=0.15, bump='hair', scale=520, strength=0.5, color2='#2A1D12')
    m['cord'] = material('cord', '#C98A3E', var=0.1, bump='rope', scale=520, strength=0.6, color2='#9A6428')
    m['sandal'] = material('sandal', '#B57843', var=0.1, bump='leather', scale=700, strength=0.3, color2='#8A5530')
    m['lace'] = material('lace', '#A56A38', var=0.08, bump='leather', scale=900, strength=0.2, color2='#7C4C26')
    m['club'] = material('club', '#8E5A32', var=0.14, bump='grain', scale=200, strength=0.55, color2='#5E3A1E')
    m['stone'] = material('stone', '#9C958C', var=0.12, bump='metal', scale=900, strength=0.5, color2='#6A645D')
    m['cane'] = material('cane', '#D9A868', var=0.12, bump='grain', scale=300, strength=0.45, color2='#B07E44')
    m['cane_dark'] = material('cane_dark', '#B98448', var=0.1, bump='rope', scale=500, strength=0.5, color2='#8C5E2E')
    return m


# ----------------------------------------------------------------- pose (sprite idle, SE)
J = pose(
    # club hangs from the right hand, angled out and forward
    elbow_R=(-0.2, 0.0, 1.16), wrist_R=(-0.24, 0.06, 0.94), fingers_R=(-0.255, 0.085, 0.87),
    # shield held low at the left side by its grip
    elbow_L=(0.2, -0.01, 1.16), wrist_L=(0.235, 0.05, 0.94), fingers_L=(0.245, 0.075, 0.87),
    shin_L=(0.095, 0.02, 0.52), foot_L=(0.11, -0.01, 0.085), toe_L=(0.135, 0.13, 0.02),
    shin_R=(-0.085, -0.005, 0.52), foot_R=(-0.1, -0.04, 0.085), toe_R=(-0.135, 0.09, 0.02),
)


# ----------------------------------------------------------------- head and hair
def blank_head(j, skin):
    """The sprite's face is an unpainted oval: keep the skull, jaw and a whisper of a nose."""
    c = j['head'] + Vector((0, 0.01, 0.095))
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=36, v_segments=24, radius=1.0)
    for vt in bm.verts:
        x, y, z = vt.co
        jaw = max(0.0, -z)
        xx = x * 0.075 * (1 - 0.3 * jaw ** 1.5)
        yy = y * 0.088 * (1 - 0.14 * jaw)
        if y > 0.3:
            yy += 0.008 * math.exp(-(x / 0.15) ** 2 - ((z + 0.15) / 0.25) ** 2)  # nose, barely
            yy += 0.008 * math.exp(-(x / 0.35) ** 2 - ((z + 0.85) / 0.2) ** 2)  # chin
        vt.co = (Vector((xx, yy, z * 0.108)) + c) * S
    parts = [give(smooth(new_object('head', bm)), skin)]
    for sx in (1, -1):
        parts.append(sphere((c + Vector((sx * 0.074, -0.004, -0.01))) * S, 0.024 * S, skin, scale=(0.35, 0.7, 1.0), segs=12, rings=8, name='ear'))
    return parts, c


def tousled_hair(c, mat):
    """Shaggy crop: a scalp cap, then a few hundred tapered locks that flick out in every
    direction, longer over the brow and nape, with stray wisps standing off the silhouette."""
    objs = []
    cap = sphere((c + Vector((0, -0.006, 0.014))) * S, 1.0 * S, mat, scale=(0.081, 0.094, 0.104), segs=24, rings=16, name='scalp')
    for v in cap.data.vertices:  # trim the cap above the face and ears
        lv = v.co / S - c
        if lv.y > 0.035 and lv.z < 0.03:
            v.co = (c + Vector((lv.x * 0.9, lv.y * 0.85, 0.035))) * S
        if lv.z < -0.055 and lv.y > -0.03:
            v.co.z = (c.z - 0.055) * S
    objs.append(cap)
    golden = math.pi * (3 - math.sqrt(5))
    n = 330
    for i in range(n):
        zf = 1 - (i + 0.5) / n * 2
        ring = math.sqrt(max(0.0, 1 - zf * zf))
        a = i * golden
        d = Vector((math.cos(a) * ring, math.sin(a) * ring, zf))
        # hairline: clear of the face and below the ears
        if d.z < -0.55 or (d.y > 0.45 and d.z < 0.25) or (abs(d.x) > 0.75 and d.z < -0.05 and d.y > -0.3):
            continue
        root = c + Vector((d.x * 0.08, d.y * 0.092 - 0.004, d.z * 0.104 + 0.012))
        length = R.uniform(0.03, 0.05)
        if d.y > 0.2 and d.z > 0.1:
            length *= 1.25  # fringe falls over the brow
        if d.y < -0.4 and d.z < 0.2:
            length *= 1.35  # nape
        g = Vector((0, 0, -1))
        tan = g - d * g.dot(d)
        if tan.length < 0.2:
            tan = Vector((R.uniform(-1, 1), R.uniform(-1, 1), 0))
        tan.normalize()
        out = (tan * 0.9 + d * 0.16 + Vector((R.uniform(-0.3, 0.3), R.uniform(-0.3, 0.3), R.uniform(-0.15, 0.15)))).normalized()
        flick = (d * 0.35 + tan * 0.4 + Vector((R.uniform(-0.4, 0.4), R.uniform(-0.4, 0.4), R.uniform(-0.2, 0.3)))).normalized()
        pts = [root, root + out * length * 0.4, root + out * length * 0.75 + flick * length * 0.1,
               root + out * length * 0.95 + flick * length * 0.3]
        rr = R.uniform(0.016, 0.024)
        objs.append(tube([p * S for p in pts], [(rr * S, rr * 0.55 * S), (rr * 0.85 * S, rr * 0.5 * S), (rr * 0.5 * S, rr * 0.3 * S), (0.0006 * S, 0.0005 * S)],
                         mat, segs=5, name='lock', twist=R.uniform(-0.4, 0.4)))
    for k in range(14):  # stray wisps, as in the painting's scratchy outline
        a = R.uniform(0, math.tau)
        zf = R.uniform(-0.1, 0.95)
        ring = math.sqrt(1 - zf * zf)
        d = Vector((math.cos(a) * ring, math.sin(a) * ring * 0.9 - 0.15, zf)).normalized()
        if d.y > 0.5 and d.z < 0.4:
            continue
        root = c + d * 0.1
        tipd = (d + Vector((R.uniform(-0.6, 0.6), R.uniform(-0.6, 0.6), R.uniform(0, 0.6)))).normalized()
        L = R.uniform(0.03, 0.055)
        pts = [root, root + tipd * L * 0.5, root + tipd * L + Vector((0, 0, R.uniform(-0.01, 0.015)))]
        objs.append(tube([p * S for p in pts], [0.0025 * S, 0.0016 * S, 0.0004 * S], mat, segs=4, name='wisp'))
    return objs


def headband(c, band):
    objs = []
    hb = c + Vector((0, -0.002, 0.04))
    ring = [hb + Vector((math.cos(a) * 0.095, math.sin(a) * 0.107, 0.014 * math.sin(a) + 0.003 * math.sin(a * 5)))
            for a in [i / 48 * math.tau for i in range(49)]]
    objs.append(tube([p * S for p in ring], [(0.025 * S, 0.005 * S)] * 49, band, segs=8, cap=False, name='band',
                     ridge=lambda i, jj: 0.06 * math.sin(i * 1.7)))
    knot = hb + Vector((0.025, -0.112, -0.005))
    objs.append(sphere(knot * S, 0.017 * S, band, scale=(1.1, 0.75, 0.85), segs=14, rings=10, name='knot'))
    for sx, ln, sw in ((1, 0.21, 0.05), (-1, 0.17, -0.04)):  # two tails trail down the nape
        pts = []
        for t in [i / 9 for i in range(10)]:
            pts.append(knot + Vector((sx * 0.012 * t + sw * t * t, -0.012 - 0.035 * t + 0.02 * t * t, -ln * t)))
        radii = [(0.017 * S * (1 + 0.2 * t), 0.003 * S) for t in [i / 9 for i in range(10)]]
        objs.append(tube([p * S for p in pts], radii, band, segs=6, name='tail', twist=0.12 * sx,
                         ridge=lambda i, jj: 0.05 * math.sin(i * 2.3)))
        # torn tail end
        objs.append(tube([pts[-1] * S, (pts[-1] + Vector((sx * 0.006, -0.004, -0.018))) * S], [(0.008 * S, 0.0025 * S), (0.0008 * S, 0.0008 * S)],
                         band, segs=5, name='tail_end'))
    return objs


# ----------------------------------------------------------------- garments
TORSO_PROF = [(0.66, 0.188), (0.7, 0.182), (0.78, 0.168), (0.86, 0.152), (0.93, 0.136), (0.99, 0.122), (1.05, 0.114), (1.12, 0.116),
              (1.2, 0.126), (1.28, 0.136), (1.35, 0.14), (1.41, 0.13), (1.46, 0.088)]


def torso_shell(mat, prof, segs, name, shape=None):
    return lathe([(z * S, r * S) for z, r in prof], mat, segs=segs, name=name, shape=shape)


def tunic(j, mat):
    """One-shouldered tunic: the right shoulder and a slice of ribs bare, tattered hem, left slit."""
    rows = []
    z = 0.66
    while z < 1.46:
        rows.append(z)
        z += 0.008
    prof = []
    for z in rows:
        for k in range(len(TORSO_PROF) - 1):
            (z0, r0), (z1, r1) = TORSO_PROF[k], TORSO_PROF[k + 1]
            if z0 <= z <= z1:
                prof.append((z, r0 + (r1 - r0) * (z - z0) / (z1 - z0)))
                break

    def shape(a, zz, r):
        z = zz / S
        drape = 0.0
        if z < 1.0:  # loose skirt folds deepen toward the hem
            depth = min(1.0, (1.0 - z) / 0.3)
            drape = (0.009 * math.sin(a * 9 + 0.4) + 0.005 * math.sin(a * 4 + 1.9) + 0.003 * math.sin(a * 17)) * depth * S
        elif z > 1.1:  # soft creases pulled toward the left shoulder
            drape = 0.0025 * math.sin(a * 11 + z * 30) * S
        return (1.0, 0.72 if z > 0.95 else 0.8, drape)
    t = torso_shell(mat, prof, 112, 'tunic', shape)
    bm = bmesh.new()
    bm.from_mesh(t.data)
    kill = []
    for f in bm.faces:
        cen = f.calc_center_median() / S
        x, y, z = cen
        a = math.atan2(y, x)
        # bare right shoulder: cut on a diagonal from the right armpit up to the left side of the neck
        if z > 1.2 + 0.9 * (x + 0.16) * (1 if y > 0 else 0.6) and x < 0.06:
            kill.append(f)
        # slice of bare ribs under the right arm
        elif x < -0.08 and 1.12 < z < 1.27 and abs(y) < 0.06:
            kill.append(f)
        # slit up the left thigh
        elif z < 0.86 and abs(a - math.radians(25)) < 0.07 + (0.86 - z) * 0.25:
            kill.append(f)
    bmesh.ops.delete(bm, geom=kill, context='FACES')
    for v in bm.verts:  # smooth the shoulder cut onto its diagonal
        if v.is_boundary:
            x, y, z = v.co / S
            if x < 0.07 and z > 1.12:
                zl = 1.2 + 0.9 * (x + 0.16) * (1 if y > 0 else 0.6)
                if z > zl - 0.01:
                    v.co.z = zl * S
    # tattered hem: ragged teeth of uneven length
    for v in bm.verts:
        if v.co.z < 0.665 * S + 1e-6:
            a = math.atan2(v.co.y, v.co.x)
            tooth = abs(((a * 13 / math.tau) % 1.0) - 0.5) * 2  # 0..1 sawtooth
            jag = 0.05 * tooth ** 1.6 + 0.02 * noise.noise(Vector((math.cos(a) * 6, math.sin(a) * 6, 1.7)))
            v.co.z += (jag - 0.03) * S
            v.co.x *= 1.0 + 0.04 * tooth
            v.co.y *= 1.0 + 0.04 * tooth
    bm.to_mesh(t.data)
    bm.free()
    sol = t.modifiers.new('sol', 'SOLIDIFY')
    sol.thickness = 0.006 * S
    sol.offset = 1.0
    hero.apply_mods(t)
    return [soft(t, TORSO, 5)]


def pelt(j, fur, tip):
    """Shaggy pelt over the left shoulder: a shell cut to the painting's diagonal, then fur
    clumps along every edge and scattered over the surface so the silhouette is ragged."""
    prof = [(z, r + 0.03) for z, r in TORSO_PROF if z >= 0.98] + [(1.5, 0.075)]
    rows = []
    for k in range(len(prof) - 1):
        (z0, r0), (z1, r1) = prof[k], prof[k + 1]
        for s in range(8):
            u = s / 8
            rows.append((z0 + (z1 - z0) * u, r0 + (r1 - r0) * u))
    rows.append(prof[-1])

    def shape(a, zz, r):
        z = zz / S
        return (1.0, 0.76, 0.004 * math.sin(a * 7 + z * 23) * S)
    shell = torso_shell(fur, rows, 120, 'pelt', shape)
    # lift over the shoulder: push the shell up and out at the left shoulder so it drapes
    for v in shell.data.vertices:
        lv = v.co / S
        g = math.exp(-((lv.x - 0.13) / 0.08) ** 2 - ((lv.z - 1.42) / 0.06) ** 2)
        v.co += Vector((0.025 * g, 0, 0.02 * g)) * S
        # clumped fur: lumps pushed out from the body, streaked downward
        out = Vector((lv.x, lv.y / 0.76, 0)).normalized()
        q = Vector((lv.x * 38, lv.y * 38, lv.z * 16))
        lump = max(0.0, noise.noise(q)) * 0.016 + max(0.0, noise.noise(q * 2.3 + Vector((5, 1, 2)))) * 0.007
        v.co += out * lump * S

    def inside(x, y, z):
        if z < 0.99:
            return False
        # front: a diagonal edge from the right of the neck down to a point at the left hip
        ax, az, bx, bz = -0.085, 1.52, 0.075, 0.985
        front = (x - ax) * (az - bz) - (z - az) * (ax - bx) * -1 > 0
        front = ((x - ax) * (bz - az) - (z - az) * (bx - ax)) < 0
        # back: a broad triangle across both shoulder blades, its point just right of the spine
        back = z > 1.0 + 2.2 * abs(x + 0.035)
        if y > 0.03:
            return front
        if y < -0.03:
            return back
        return front or back
    bm = bmesh.new()
    bm.from_mesh(shell.data)
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if not inside(*(f.calc_center_median() / S))], context='FACES')
    edge_pts = []
    for e in bm.edges:
        if e.is_boundary:
            m = (e.verts[0].co + e.verts[1].co) / 2 / S
            nrm = Vector((m.x, m.y / 0.76, 0)).normalized()
            edge_pts.append((m, nrm, (e.verts[1].co - e.verts[0].co).length / S))
    # ragged edge: jitter boundary verts
    for v in bm.verts:
        if v.is_boundary:
            v.co += Vector((R.uniform(-0.006, 0.006), R.uniform(-0.006, 0.006), R.uniform(-0.012, 0.004))) * S
    surf = [(f.calc_center_median() / S, f.normal.copy(), f.calc_area() / (S * S)) for f in bm.faces]
    bm.to_mesh(shell.data)
    bm.free()
    sol = shell.modifiers.new('sol', 'SOLIDIFY')
    sol.thickness = 0.018 * S
    sol.offset = -1.0
    hero.apply_mods(shell)
    objs = [soft(shell, TORSO | {'upperarm.L'}, 5)]
    clumps = []

    def tuft(base, direction, L, w, mat):
        side = direction.cross(Vector((0, 0, 1)))
        if side.length < 1e-4:
            side = Vector((1, 0, 0))
        side.normalize()
        nrm = side.cross(direction).normalized()
        pts = [base - direction * 0.006, base + direction * L * 0.45, base + direction * L * 0.85 + nrm * 0.004, base + direction * L * 1.05 + nrm * 0.008]
        clumps.append(tube([p * S for p in pts], [(w * S, w * 0.45 * S), (w * 0.85 * S, w * 0.4 * S), (w * 0.4 * S, w * 0.22 * S), (0.001 * S, 0.001 * S)],
                           mat, segs=6, name='tuft', twist=R.uniform(-0.3, 0.3)))

    def clump(base, direction, L, r, mat):
        side = direction.cross(Vector((0, 0, 1)))
        if side.length < 1e-4:
            side = Vector((1, 0, 0))
        side.normalize()
        curl = Vector((R.uniform(-0.3, 0.3), R.uniform(-0.3, 0.3), -0.5))
        pts = [base, base + direction * L * 0.4, base + (direction * 0.85 + curl * 0.35).normalized() * L * 0.8,
               base + (direction * 0.7 + curl * 0.6).normalized() * L]
        clumps.append(tube([p * S for p in pts], [(r * S, r * 0.55 * S), (r * 0.8 * S, r * 0.45 * S), (r * 0.45 * S, r * 0.25 * S), (0.0005 * S, 0.0004 * S)],
                           mat, segs=4, name='fur'))
    # long shaggy tufts along every edge, pointing out and down
    for m, nrm, ln in edge_pts:
        for k in range(2):
            d = (nrm * 0.7 + Vector((0, 0, -0.75)) + Vector((R.uniform(-0.3, 0.3), R.uniform(-0.3, 0.3), R.uniform(-0.2, 0.2)))).normalized()
            base = m + Vector((R.uniform(-0.004, 0.004), R.uniform(-0.004, 0.004), R.uniform(-0.004, 0.004)))
            tuft(base, d, R.uniform(0.03, 0.055), R.uniform(0.014, 0.022), tip if R.random() < 0.45 else fur)
    # short fur over the surface, lying downward
    budget = 0
    total = sum(a for _, _, a in surf)
    for cen, nrm, area in surf:
        k = area / total * budget
        while k > 0:
            if R.random() < k:
                d = (nrm * 0.55 + Vector((0, 0, -0.8)) + Vector((R.uniform(-0.25, 0.25), R.uniform(-0.25, 0.25), 0))).normalized()
                base = cen + nrm * 0.012 + Vector((R.uniform(-0.01, 0.01), R.uniform(-0.01, 0.01), R.uniform(-0.01, 0.01)))
                clump(base, d, R.uniform(0.018, 0.03), R.uniform(0.006, 0.009), tip if R.random() < 0.3 else fur)
            k -= 1
    objs += [soft(o, TORSO | {'upperarm.L'}, 5) for o in clumps]
    return objs


def cord_belt(cord):
    """Two turns of braided cord, knotted at the front right with two tasselled ends."""
    objs = []
    for turn, dz in ((0, 0.0), (1, -0.018)):
        for strand in range(3):  # three strands plaited around each other
            pts, radii = [], []
            for i in range(97):
                a = i / 96 * math.tau
                ph = a * 24 + strand * math.tau / 3
                rr = 0.12 + 0.0055 * math.cos(ph)
                pts.append(P((math.cos(a) * rr, math.sin(a) * rr * 0.74, 1.075 + dz + 0.0055 * math.sin(ph) + 0.006 * math.sin(a))))
                radii.append(0.0048 * S)
            objs.append(soft(tube(pts, radii, cord, segs=6, cap=False, name='cord'), {'hips', 'spine'}, 4))
    k = Vector((-0.07, 0.085, 1.065))
    objs.append(soft(sphere(P(k), 0.016 * S, cord, scale=(1.2, 0.8, 1.0), segs=12, rings=8, name='cordknot'), {'hips'}, 4))
    for dx, ln in ((-0.012, 0.15), (0.01, 0.12)):
        pts = [k + Vector((dx, 0.004, -0.006)), k + Vector((dx * 1.4, 0.012, -ln * 0.5)), k + Vector((dx * 1.8, 0.01, -ln))]
        objs.append(soft(tube([p * S for p in pts], [0.0055 * S, 0.0052 * S, 0.0048 * S], cord, segs=6, twist=1.1, name='cordend',
                              ridge=lambda i, jj: 0.2 * math.sin(jj * 3 + i * 2)), {'hips', 'thigh.R'}, 4))
        tip = pts[-1]
        for f in range(6):  # frayed tassel
            a = f / 6 * math.tau
            objs.append(soft(tube([P(tip), P(tip + Vector((math.cos(a) * 0.006, math.sin(a) * 0.006, -0.03)))], [0.0016 * S, 0.0006 * S],
                                  cord, segs=4, name='fray'), {'hips', 'thigh.R'}, 4))
    return objs


def sandals(j, sandal, lace, skin):
    """Sole with a toe post, criss-cross laces up to mid-calf, three turns at the top."""
    objs = []
    for s in ('L', 'R'):
        f, t = j['foot.' + s], j['toe.' + s]
        fwd = Vector((t.x - f.x, t.y - f.y, 0)).normalized()
        side = fwd.cross(Vector((0, 0, 1))).normalized()
        heel = Vector((f.x, f.y, 0)) - fwd * 0.07
        # sole outline: rounded heel, wide ball, rounded toe
        pts, radii = [], []
        for i in range(9):
            u = i / 8
            pts.append(heel + fwd * (0.26 * u) + Vector((0, 0, 0.011)))
            w = 0.036 + 0.016 * math.sin(math.pi * min(1.0, u * 1.3)) - 0.012 * max(0.0, u - 0.8) * 5
            radii.append((w * S, 0.011 * S))
        objs.append(soft(tube([p * S for p in pts], radii, sandal, segs=14, name='sole'), {'foot.' + s}, 3))
        toes = heel + fwd * 0.235
        for k in range(5):  # toes peeking past the straps
            off = side * (0.024 - 0.012 * k) * (1 if s == 'L' else -1)
            objs.append(soft(sphere(P(toes + off + Vector((0, 0, 0.026)) - fwd * 0.004 * k), (0.013 - 0.0015 * k) * S, skin,
                                    scale=(1, 1.3, 0.8), segs=10, rings=6, name='toe'), {'foot.' + s}, 3))
        # straps across the instep and the toe post
        for u in (0.55, 0.78):
            c = heel + fwd * 0.26 * u
            arc = [P(c + side * math.cos(a) * 0.045 + Vector((0, 0, 0.012 + 0.04 * math.sin(a)))) for a in [math.pi * i / 12 for i in range(13)]]
            objs.append(soft(tube(arc, [0.0045 * S] * 13, lace, segs=5, name='strap'), {'foot.' + s}, 3))
        # criss-cross laces from the ankle up the calf
        a0 = j['foot.' + s] + Vector((0, 0, 0.0))
        a1 = j['shin.' + s].lerp(j['foot.' + s], 0.38)
        for hand in (1, -1):
            pts = []
            for i in range(61):
                u = i / 60
                c = a0.lerp(a1, u)
                rr = 0.031 + 0.013 * math.sin(math.pi * min(1.0, u * 1.25))
                ang = hand * u * math.tau * 5 + (0 if hand > 0 else math.pi)
                pts.append(P(c + Vector((math.cos(ang) * rr, math.sin(ang) * rr * 1.1, 0))))
            objs.append(soft(tube(pts, [(0.0065 * S, 0.002 * S)] * 61, lace, segs=5, name='lace'), {'shin.' + s, 'foot.' + s}, 3))
        for k in range(3):  # turns at the top
            c = a1 + Vector((0, 0, -0.012 * k))
            ring = [P(c + Vector((math.cos(a) * 0.05, math.sin(a) * 0.054, 0))) for a in [i / 24 * math.tau for i in range(25)]]
            objs.append(soft(tube(ring, [(0.0055 * S, 0.002 * S)] * 25, lace, segs=5, cap=False, name='cuff'), {'shin.' + s}, 3))
        # heel strap up the back of the ankle
        objs.append(soft(tube([P(heel + Vector((0, 0, 0.015))), P(heel + fwd * 0.02 + Vector((0, 0, 0.06))), P(a0 + Vector((0, -0.03, 0.02)))],
                              [(0.008 * S, 0.002 * S)] * 3, lace, segs=5, name='heelstrap'), {'foot.' + s}, 3))
    return objs


def fist(j, s, skin, axis):
    """Four curled fingers and a thumb around a grip running along `axis`."""
    objs = []
    w, f = j['wrist.' + s], j['fingers.' + s]
    grip = w.lerp(f, 0.75)
    axis = axis.normalized()
    out = Vector((-1 if s == 'R' else 1, 0, 0))
    out = (out - axis * out.dot(axis)).normalized()
    up = axis.cross(out).normalized()
    for k in range(4):
        c = grip + axis * (0.012 - 0.0085 * k) * (1 if s == 'R' else 1)
        r = 0.026
        arc = []
        for i in range(8):
            a = -0.4 + i / 7 * 3.6
            arc.append(P(c + (out * math.cos(a) + up * math.sin(a)) * r))
        rad = 0.0068 - 0.0004 * k
        objs.append(rigid(tube(arc, [rad * S] * 7 + [rad * 0.7 * S], skin, segs=6, name='finger'), 'hand.' + s))
    thumb = [grip + axis * 0.03 + out * 0.02, grip + axis * 0.026 + up * 0.02 + out * 0.012, grip + axis * 0.018 + up * 0.03]
    objs.append(rigid(tube([p * S for p in thumb], [0.008 * S, 0.0075 * S, 0.0055 * S], skin, segs=6, name='thumb'), 'hand.' + s))
    return objs, grip


def club(j, wood, stone, cord, skin):
    w, f = j['wrist.R'], j['fingers.R']
    grip = w.lerp(f, 0.75)
    head = grip + Vector((-0.2, 0.13, -0.36))
    axis = (head - grip)
    hand, g = fist(j, 'R', skin, axis)
    objs = list(hand)
    n = 22
    pts, radii = [], []
    for i in range(n):
        u = -0.14 + i / (n - 1) * 1.14
        pts.append(P(grip + axis * u))
        r = 0.018 + 0.03 * max(0.0, (u - 0.35) / 0.65) ** 1.3
        if u > 0.95:
            r *= 1 - (u - 0.95) / 0.05 * 0.45
        if u < -0.1:
            r *= 0.85
        radii.append(r * S)
    objs.append(rigid(tube(pts, radii, wood, segs=16, name='club',
                           ridge=lambda i, jj: 0.28 * noise.noise(Vector((i * 0.45, jj * 0.6, 3.1))) + 0.14 * noise.noise(Vector((i * 1.3, jj * 1.6, 7.7)))), 'hand.R'))
    ax = axis.normalized()
    side = ax.cross(Vector((0, 0, 1))).normalized()
    up = side.cross(ax).normalized()
    for k in range(14):  # knots in the wood
        u = R.uniform(0.15, 0.8)
        a = R.uniform(0, math.tau)
        r = 0.018 + 0.03 * max(0.0, (u - 0.35) / 0.65) ** 1.3
        c = grip + axis * u + (side * math.cos(a) + up * math.sin(a)) * r * 0.8
        objs.append(rigid(sphere(P(c), R.uniform(0.008, 0.014) * S, wood, scale=(1, 1, 0.7), segs=8, rings=6, name='knot'), 'hand.R'))
    for k in range(5):  # stone chips lashed into the head
        u = 0.72 + 0.05 * k
        a = k * 2.3 + 0.6
        r = 0.018 + 0.03 * max(0.0, (u - 0.35) / 0.65) ** 1.3
        dirn = side * math.cos(a) + up * math.sin(a)
        c = grip + axis * u + dirn * r * 0.9
        bm = bmesh.new()
        bmesh.ops.create_icosphere(bm, subdivisions=1, radius=1.0)
        for v in bm.verts:
            v.co = Vector((v.co.x * R.uniform(0.7, 1.2), v.co.y * R.uniform(0.7, 1.2), v.co.z * R.uniform(0.7, 1.2)))
        rot = Matrix((dirn.normalized(), ax, dirn.normalized().cross(ax))).transposed()
        for v in bm.verts:
            v.co = (rot @ Vector((v.co.x * 0.04, v.co.y * 0.02, v.co.z * 0.014)) + c + dirn.normalized() * 0.012) * S
        o = give(new_object('chip', bm), stone)
        objs.append(rigid(o, 'hand.R'))
    for u0 in (0.66, 0.92):  # cord lashings binding the chips
        for k in range(3):
            u = u0 + 0.012 * k
            r = (0.018 + 0.03 * max(0.0, (u - 0.35) / 0.65) ** 1.3) * 1.02 + 0.003
            c = grip + axis * u
            ring = [P(c + (side * math.cos(a) + up * math.sin(a)) * r) for a in [i / 18 * math.tau for i in range(19)]]
            objs.append(rigid(tube(ring, [0.0035 * S] * 19, cord, segs=5, cap=False, name='lash'), 'hand.R'))
    return objs


def shield(j, cane, cane_dark, cord, skin):
    """Tall oval of coiled cane: concentric rolls stitched together, a lashed cross over the
    face and a bound rim; carried at the left side by a grip on the back."""
    grip_axis = Vector((0.0, -0.25, 1.0))
    hand, g = fist(j, 'L', skin, grip_axis)
    objs = list(hand)
    nrm = Vector((0.62, 0.78, 0.0)).normalized()
    u = Vector((0, 0, 1)).cross(nrm).normalized()  # horizontal across the face
    v = Vector((0, 0, 1))
    c = g + nrm * 0.05 + Vector((0, 0, 0.02))
    A, B = 0.24, 0.39  # half width, half height
    rolls = 15
    for k in range(rolls + 1):
        t = (k + 0.5) / (rolls + 0.5)
        dome = 0.035 * (1 - t * t)
        pts = []
        for i in range(97):
            a = i / 96 * math.tau
            pts.append(P(c + u * math.cos(a) * A * t + v * math.sin(a) * B * t + nrm * dome))
        rr = 0.0105 if k < rolls else 0.015
        objs.append(rigid(tube(pts, [rr * S] * 97, cane if k < rolls else cane_dark, segs=7, cap=False, name='roll',
                               ridge=lambda i, jj: 0.12 * math.sin(i * 0.9 + k)), 'hand.L'))
    # stitches binding neighbouring rolls
    for k in range(1, rolls):
        t = (k + 0.5) / (rolls + 0.5)
        for i in range(0, 24):
            a = (i + 0.5 * (k % 2)) / 24 * math.tau
            p = c + u * math.cos(a) * A * t + v * math.sin(a) * B * t + nrm * (0.035 * (1 - t * t) + 0.009)
            d = (u * math.cos(a) * A + v * math.sin(a) * B).normalized()
            objs.append(rigid(tube([P(p - d * 0.008), P(p + d * 0.008)], [(0.0028 * S, 0.0015 * S)] * 2, cane_dark, segs=4, name='stitch'), 'hand.L'))
    # backing disc so the shield is solid from behind
    disc = []
    for i in range(65):
        a = i / 64 * math.tau
        disc.append((math.cos(a), math.sin(a)))
    bm = bmesh.new()
    cv = bm.verts.new(P(c - nrm * 0.008))
    ring = [bm.verts.new(P(c + u * x * A + v * y * B - nrm * 0.004)) for x, y in disc[:-1]]
    for i in range(len(ring)):
        bm.faces.new((cv, ring[(i + 1) % len(ring)], ring[i]))
    objs.append(rigid(give(new_object('backing', bm), cane_dark), 'hand.L'))
    # lashed cross: a vertical and a horizontal binding over the face, tied at the centre
    for axis_v, half in ((v, B), (u, A)):
        pts = []
        for i in range(25):
            s = -1 + i / 12
            t = abs(s)
            pts.append(P(c + axis_v * s * half * 0.98 + nrm * (0.035 * (1 - t * t) + 0.014)))
        objs.append(rigid(tube(pts, [(0.009 * S, 0.0035 * S)] * 25, cord, segs=6, name='cross',
                               ridge=lambda i, jj: 0.25 * (i % 2) * math.sin(jj * 2)), 'hand.L'))
    objs.append(rigid(sphere(P(c + nrm * 0.05), 0.018 * S, cord, scale=(1, 1, 0.6), segs=12, rings=8, name='tie'), 'hand.L'))
    # grip bar on the back
    objs.append(rigid(tube([P(g + grip_axis.normalized() * -0.05), P(g + grip_axis.normalized() * 0.05)], [0.012 * S] * 2, cane_dark, segs=8, name='grip'), 'hand.L'))
    return objs


def swap(name):
    return name[:-2] + ('.R' if name.endswith('.L') else '.L') if name[-2:] in ('.L', '.R') else name


def swap_spec(spec):
    if spec[0] == 'rigid':
        return ('rigid', swap(spec[1]))
    return ('soft', {swap(b) for b in spec[1]} if spec[1] else spec[1], spec[2])


def mirror(parts):
    for o, _ in parts:
        bm = bmesh.new()
        bm.from_mesh(o.data)
        for v in bm.verts:
            v.co.x = -v.co.x
        bmesh.ops.reverse_faces(bm, faces=bm.faces)
        bm.to_mesh(o.data)
        bm.free()


def build():
    hero.reset()
    hero.PARTS.clear()
    m = mats()
    j = hero.skeleton(J)
    parts = []
    hp, hc = blank_head(j, m['skin'])
    parts += [rigid(o, 'head') for o in hp]
    parts += [rigid(o, 'head') for o in tousled_hair(hc, m['hair'])]
    parts += [rigid(o, 'head') for o in headband(hc, m['band'])]
    parts += tunic(j, m['tunic'])
    parts += pelt(j, m['pelt'], m['pelt_tip'])
    parts += cord_belt(m['cord'])
    parts += sandals(j, m['sandal'], m['lace'], m['skin'])
    parts += club(j, m['club'], m['stone'], m['cord'], m['skin'])
    parts += shield(j, m['cane'], m['cane_dark'], m['cord'], m['skin'])
    mirror(parts)
    j = {k: Vector((-v.x, v.y, v.z)) for k, v in j.items()}
    # bone names follow the anatomy after the mirror: swap .L/.R in the skeleton and the parts
    j = {(k[:-2] + ('.R' if k.endswith('.L') else '.L')) if k[-2:] in ('.L', '.R') else k: v for k, v in j.items()}
    parts = [(o, swap_spec(spec)) for o, spec in parts]
    assemble('warrior', j, parts, m, walk_arms=True, muscle=0.82, target_tris=int(os.environ.get('HERO_TRIS', 32000)))


if __name__ == '__main__':
    build()
