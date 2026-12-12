"""Pack the Blender .glb exports into one JSON file the game loads.

    python3 apps/web3d/tools/pack_models.py

One request instead of 48, and plain JSON can be served anywhere (some hosts
refuse .glb). Each model becomes a list of parts: material name, sRGB colour,
and base64 Float32 positions/normals plus Uint16/Uint32 indices.
"""
import base64
import glob
import json
import os
import struct

import numpy as np

HERE = os.path.dirname(__file__)
SRC = os.path.join(HERE, '..', 'models-src')
OUT = os.path.join(HERE, '..', 'public3d', 'models.json')

COMP = {5121: np.uint8, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
NCOMP = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}


def read_glb(path):
    b = open(path, 'rb').read()
    jlen = struct.unpack('<I', b[12:16])[0]
    j = json.loads(b[20:20 + jlen])
    off = 20 + jlen
    blen = struct.unpack('<I', b[off:off + 4])[0]
    return j, b[off + 8:off + 8 + blen]


def accessor(j, binb, i):
    a = j['accessors'][i]
    v = j['bufferViews'][a['bufferView']]
    dt = COMP[a['componentType']]
    n = NCOMP[a['type']]
    start = v.get('byteOffset', 0) + a.get('byteOffset', 0)
    arr = np.frombuffer(binb, dtype=dt, count=a['count'] * n, offset=start)
    return arr.reshape(-1, n) if n > 1 else arr


def lin_to_srgb(c):
    return [round((12.92 * x if x <= 0.0031308 else 1.055 * x ** (1 / 2.4) - 0.055) * 255) for x in c[:3]]


models = {}
for path in sorted(glob.glob(os.path.join(SRC, '*.glb'))):
    name = os.path.basename(path)[:-4]
    j, binb = read_glb(path)
    parts = []
    for node in j['nodes']:
        if 'mesh' not in node:
            continue
        t = np.array(node.get('translation', [0, 0, 0]), np.float32)
        s = np.array(node.get('scale', [1, 1, 1]), np.float32)
        assert 'rotation' not in node or np.allclose(node['rotation'], [0, 0, 0, 1], atol=1e-5), name
        for prim in j['meshes'][node['mesh']]['primitives']:
            pos = accessor(j, binb, prim['attributes']['POSITION']) * s + t
            nor = accessor(j, binb, prim['attributes']['NORMAL'])
            idx = accessor(j, binb, prim['indices'])
            m = j['materials'][prim['material']]
            col = m.get('pbrMetallicRoughness', {}).get('baseColorFactor', [1, 1, 1, 1])
            big = pos.shape[0] > 65535
            parts.append({
                'mat': m['name'],
                'color': '#%02x%02x%02x' % tuple(lin_to_srgb(col)),
                'pos': base64.b64encode(pos.astype(np.float32).tobytes()).decode(),
                'nor': base64.b64encode(nor.astype(np.float32).tobytes()).decode(),
                'idx': base64.b64encode(idx.astype(np.uint32 if big else np.uint16).tobytes()).decode(),
                'idx32': big,
            })
    anchors = path[:-4] + '.anchors.json'
    models[name] = {'parts': parts, 'anchors': json.load(open(anchors)) if os.path.exists(anchors) else []}
json.dump(models, open(OUT, 'w'), separators=(',', ':'))
print(len(models), 'models ->', os.path.abspath(OUT), os.path.getsize(OUT) // 1024, 'KB')
