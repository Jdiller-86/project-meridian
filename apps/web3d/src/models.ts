import * as THREE from 'three';
import { inkify, surfaceFor } from './ink.js';

export const MODEL_NAMES = [
  'unit_warrior', 'unit_swordsman', 'unit_settler', 'unit_scout', 'unit_archer', 'unit_horseman', 'unit_galley',
  'unit_catapult', 'unit_cannon', 'unit_gatling', 'unit_artillery', 'unit_musketman', 'unit_rifleman', 'unit_infantry',
  'unit_knight', 'unit_tank', 'unit_aircraft', 'unit_frigate', 'unit_steamship',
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
const WIND: Partial<Record<ModelName, number>> = {
  tree_pine: 0.012, tree_broadleaf: 0.016, tree_autumn: 0.016, tree_gold: 0.016, tree_cypress: 0.01,
  bush: 0.01, scrub: 0.012, reeds: 0.03, res_wheat: 0.02, imp_farm: 0.006,
};

export class ModelLib {
  private parts = new Map<string, Part[]>();
  private mats = new Map<string, THREE.Material>();
  private anchorMap = new Map<string, THREE.Vector3[]>();

  /** Chimney tops and other smoke points, in model space. */
  anchors(name: ModelName): THREE.Vector3[] { return this.anchorMap.get(name) ?? []; }

  /** All models come packed in one JSON file (see tools/pack_models.py). */
  async load(base: string, onProgress?: (done: number, total: number) => void) {
    const res = await fetch(`${base}models.json`);
    const data = await res.json() as Record<string, { anchors: number[][]; parts: { mat: string; color: string; pos: string; nor: string; idx: string; idx32: boolean }[] }>;
    const bytes = (b64: string) => {
      const bin = atob(b64);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out.buffer;
    };
    let done = 0;
    for (const name of MODEL_NAMES) {
      const parts: Part[] = [];
      this.anchorMap.set(name, (data[name]?.anchors ?? []).map(a => new THREE.Vector3(a[0], a[1], a[2])));
      for (const p of data[name]?.parts ?? []) {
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

  material(part: Part, civColor?: THREE.Color, wind = 0): THREE.Material {
    const civ = CIV_MATS.has(part.matName) && civColor;
    const key = part.matName + (civ ? civColor!.getHexString() : '') + '|' + wind;
    let m = this.mats.get(key);
    if (!m) {
      const color = civ ? civColor!.clone().multiplyScalar(part.matName === 'civ_dark' ? 0.68 : 1) : part.color;
      m = inkify(new THREE.MeshLambertMaterial({ color }), { hatch: 0.5, surface: surfaceFor(part.matName), wind, contact: true });
      this.mats.set(key, m);
    }
    return m;
  }

  /** A posed copy for units and cities that move or change. */
  /** Start a model's baked animation, if it has one; returns the mixer to tick. */
  animate(_group: THREE.Group): THREE.AnimationMixer | undefined { return undefined; }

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
      // the trunk and bark stay put; leaves, reeds and grain move with the wind
      const sways = WIND[name] ?? 0;
      const w = /^(bark|wood|umber|stone|rock|rock_dark)$/.test(part.matName) ? 0 : sways;
      const im = new THREE.InstancedMesh(part.geometry, this.material(part, civColor, w), matrices.length);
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
