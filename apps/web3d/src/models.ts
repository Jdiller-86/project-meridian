import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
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

  async load(base: string, onProgress?: (done: number, total: number) => void) {
    const loader = new GLTFLoader();
    let done = 0;
    await Promise.all(MODEL_NAMES.map(async (name) => {
      const gltf = await loader.loadAsync(`${base}models/${name}.glb`);
      const parts: Part[] = [];
      gltf.scene.updateMatrixWorld(true);
      gltf.scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const mat = m.material as THREE.MeshStandardMaterial;
        const g = m.geometry.clone();
        g.applyMatrix4(m.matrixWorld);
        parts.push({ geometry: g, matName: mat.name, color: mat.color.clone() });
      });
      this.parts.set(name, parts);
      onProgress?.(++done, MODEL_NAMES.length);
    }));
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
