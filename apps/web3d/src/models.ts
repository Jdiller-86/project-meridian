import * as THREE from 'three';
import { inkify } from './ink.js';

export const MODEL_NAMES = [
  'unit_warrior', 'unit_swordsman', 'unit_settler', 'unit_scout', 'unit_archer', 'unit_horseman', 'unit_galley',
  'tree_pine', 'tree_broadleaf', 'tree_autumn', 'tree_gold', 'tree_cypress', 'bush', 'scrub', 'reeds',
  'rocks_0', 'rocks_1', 'rocks_2',
  'city_village', 'city_town', 'city_capital',
  'imp_farm', 'imp_mine', 'imp_woodcutters', 'imp_pasture', 'imp_fishery', 'imp_trading_post',
  'res_horses', 'res_cattle', 'res_sheep', 'res_wheat', 'res_iron', 'res_coal', 'res_saltpeter', 'res_stone',
  'res_gold_ore', 'res_gems', 'res_fish', 'res_wine', 'res_spices', 'res_silk', 'res_dye', 'res_ivory', 'res_oil',
  'site_ruins', 'site_village', 'site_camp',
] as const;
export type ModelName = (typeof MODEL_NAMES)[number];

interface Part { geometry: THREE.BufferGeometry; matName: string; color: THREE.Color }

const CIV_MATS = new Set(['civ', 'civ_dark']);

export class ModelLib {
  private parts = new Map<string, Part[]>();
  private mats = new Map<string, THREE.Material>();

  /** All models come packed in one JSON file (see tools/pack_models.py). */
  async load(base: string, onProgress?: (done: number, total: number) => void) {
    const res = await fetch(`${base}models.json`);
    const data = await res.json() as Record<string, { mat: string; color: string; pos: string; nor: string; idx: string; idx32: boolean }[]>;
    const bytes = (b64: string) => {
      const bin = atob(b64);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out.buffer;
    };
    let done = 0;
    for (const name of MODEL_NAMES) {
      const parts: Part[] = [];
      for (const p of data[name] ?? []) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(bytes(p.pos)), 3));
        g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(bytes(p.nor)), 3));
        g.setIndex(new THREE.BufferAttribute(p.idx32 ? new Uint32Array(bytes(p.idx)) : new Uint16Array(bytes(p.idx)), 1));
        g.computeBoundingSphere();
        parts.push({ geometry: g, matName: p.mat, color: new THREE.Color(p.color) });
      }
      this.parts.set(name, parts);
      onProgress?.(++done, MODEL_NAMES.length);
    }
  }

  material(part: Part, civColor?: THREE.Color): THREE.Material {
    const civ = CIV_MATS.has(part.matName) && civColor;
    const key = part.matName + (civ ? civColor!.getHexString() : '');
    let m = this.mats.get(key);
    if (!m) {
      const color = civ ? civColor!.clone().multiplyScalar(part.matName === 'civ_dark' ? 0.68 : 1) : part.color;
      m = inkify(new THREE.MeshLambertMaterial({ color }), { hatch: 0.5 });
      this.mats.set(key, m);
    }
    return m;
  }

  /** A posed copy for units and cities that move or change. */
  create(name: ModelName, civColor?: THREE.Color): THREE.Group {
    const g = new THREE.Group();
    for (const part of this.parts.get(name) ?? []) {
      const mesh = new THREE.Mesh(part.geometry, this.material(part, civColor));
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      g.add(mesh);
    }
    g.name = name;
    return g;
  }

  /** Thousands of trees and rocks share one draw call per part. */
  instanced(name: ModelName, matrices: THREE.Matrix4[], civColor?: THREE.Color): THREE.Group {
    const g = new THREE.Group();
    if (!matrices.length) return g;
    for (const part of this.parts.get(name) ?? []) {
      const im = new THREE.InstancedMesh(part.geometry, this.material(part, civColor), matrices.length);
      matrices.forEach((m, i) => im.setMatrixAt(i, m));
      im.instanceMatrix.needsUpdate = true;
      im.castShadow = true;
      im.receiveShadow = true;
      im.computeBoundingSphere();
      g.add(im);
    }
    return g;
  }
}
