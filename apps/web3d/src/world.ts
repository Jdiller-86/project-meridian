import * as THREE from 'three';
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import {
  ROAD_DIRECTIONS, getTileVisibility, roadConnected,
  type City, type Civilization, type GameState, type Tile, type Unit,
} from '@meridian/sim-core';
import { CIVS_BY_ID } from '@meridian/content';
import { ModelLib, type ModelName } from './models.js';
import { buildHeightField, buildSkirt, buildTerrainMesh, buildWater, tileTexture, type TerrainField } from './terrain.js';
import { inkify, shared } from './ink.js';
import { hash2, rng } from './noise.js';
import { FX_LAYER, Smoke } from './ambient.js';

const UNIT_MODEL: Record<string, ModelName> = {
  warrior: 'unit_warrior', scout: 'unit_scout', settler: 'unit_settler', archer: 'unit_archer',
  crossbowman: 'unit_crossbowman', horseman: 'unit_horseman', knight: 'unit_knight', cavalry: 'unit_horseman',
  swordsman: 'unit_swordsman', pikeman: 'unit_pikeman', musketman: 'unit_musketman', rifleman: 'unit_rifleman',
  infantry: 'unit_infantry', catapult: 'unit_catapult', cannon: 'unit_cannon', gatling_gun: 'unit_gatling',
  artillery: 'unit_artillery', tank: 'unit_tank', aircraft: 'unit_aircraft',
  galley: 'unit_galley', caravel: 'unit_frigate', frigate: 'unit_frigate', cruiser: 'unit_steamship', troopship: 'unit_steamship',
};
const NAVAL = new Set<ModelName>(['unit_galley', 'unit_frigate', 'unit_steamship']);

const IMPROVEMENT_MODEL: Record<string, ModelName> = {
  farm: 'imp_farm', mine: 'imp_mine', woodcutters: 'imp_woodcutters', pasture: 'imp_pasture',
  fishery: 'imp_fishery', trading_post: 'imp_trading_post',
};

/** Rivers run through tile centres; towns and works sit on the bank beside them. */
export function bankOffset(t: Tile | undefined, amount = 0.2): { x: number; z: number } {
  if (!t || !t.hasRiver || !t.riverEdges) return { x: 0, z: 0 };
  let x = 0, z = 0, first: readonly number[] | undefined;
  for (const d of RIVER_EDGES_LOCAL) if (t.riverEdges & d[2]) { x -= d[0]; z -= d[1]; first ??= d; }
  if (!x && !z && first) { x = -first[1]!; z = first[0]!; }
  const l = Math.hypot(x, z) || 1;
  return { x: x / l * amount, z: z / l * amount };
}
const RIVER_EDGES_LOCAL = [[0, -1, 1], [1, 0, 2], [0, 1, 4], [-1, 0, 8]] as const;

export function civColor(civ: Civilization | undefined): THREE.Color {
  if (!civ) return new THREE.Color('#555');
  return new THREE.Color(CIVS_BY_ID[civ.templateId]?.color ?? '#3d3a36');
}

interface UnitView {
  group: THREE.Group; from: THREE.Vector3; to: THREE.Vector3; t: number; key: string;
  model: ModelName; hp: number; hit: number; phase: number; mixers: THREE.AnimationMixer[];
}

export class World {
  readonly root = new THREE.Group();
  field!: TerrainField;
  private lib: ModelLib;
  private terrain?: THREE.Mesh;
  private statics = new THREE.Group();
  private cityGroup = new THREE.Group();
  private unitGroup = new THREE.Group();
  private units = new Map<string, UnitView>();
  private dying: { group: THREE.Group; t: number }[] = [];
  private staticSmoke: { p: THREE.Vector3; s: number }[] = [];
  readonly smoke = new Smoke();
  private cities = new Map<string, { group: THREE.Group; key: string; label: CSS2DObject; model: ModelName }>();
  private tilesTex?: THREE.DataTexture;
  private fogTex?: THREE.DataTexture;
  private civColors = new THREE.DataTexture(new Uint8Array(8 * 4), 8, 1);
  private civIndex = new Map<string, number>();
  private staticKey = '';
  private built?: ReturnType<typeof buildHeightField>;
  private skirt?: THREE.Mesh;
  private fogKey = '';
  observerId = '';
  selectionRing: THREE.Mesh;
  hoverRing: THREE.LineLoop;
  /** Per-tile order marks for the ground shader (see GLSL_MARKS). */
  marks?: THREE.DataTexture;
  /** Fills a city's nameplate; the map view draws it with the 2D game's banner art. */
  decorateCity: (city: City, el: HTMLElement, state: GameState) => void = (city, el) => { el.textContent = city.name; };

  constructor(lib: ModelLib, private atlas: THREE.Texture) {
    this.lib = lib;
    this.root.add(this.statics, this.cityGroup, this.unitGroup);
    const ringMat = new THREE.MeshBasicMaterial({ color: '#F4EDDE', transparent: true, opacity: 0.9, depthWrite: false });
    this.selectionRing = new THREE.Mesh(new THREE.RingGeometry(0.17, 0.21, 32).rotateX(-Math.PI / 2), ringMat);
    this.selectionRing.visible = false;
    this.selectionRing.renderOrder = 3;
    this.selectionRing.layers.set(FX_LAYER);
    const sq = new THREE.BufferGeometry().setFromPoints([0, 1, 2, 3].map(() => new THREE.Vector3()));
    this.hoverRing = new THREE.LineLoop(sq, new THREE.LineBasicMaterial({ color: '#3B2D22', transparent: true, opacity: 0.7 }));
    this.hoverRing.visible = false;
    this.hoverRing.layers.set(FX_LAYER);
    this.root.add(this.selectionRing, this.hoverRing, this.smoke.points);
  }

  /** Build everything that depends only on the map itself. */
  init(state: GameState) {
    state.civs.forEach((c, i) => this.civIndex.set(c.id, i));
    const cc = this.civColors.image.data as Uint8Array;
    state.civs.forEach((c, i) => {
      const col = civColor(c);
      const srgb = col.clone().convertLinearToSRGB();
      if (i < 8) cc.set([srgb.r * 255, srgb.g * 255, srgb.b * 255, 255], i * 4);
    });
    this.civColors.colorSpace = THREE.SRGBColorSpace;
    this.civColors.needsUpdate = true;
    const built = buildHeightField(state);
    this.built = built;
    this.field = built.field;
    this.tilesTex = tileTexture(state, this.civIndex);
    this.terrain = buildTerrainMesh(state, built, this.atlas, this.tilesTex, this.civColors);
    this.skirt = buildSkirt(state, this.field);
    this.root.add(this.terrain, buildWater(state, built, this.atlas), this.skirt);
    const { width, height } = state.map;
    this.fogTex = new THREE.DataTexture(new Uint8Array(width * height * 4), width, height, THREE.RGBAFormat);
    this.fogTex.magFilter = this.fogTex.minFilter = THREE.LinearFilter;
    this.fogTex.wrapS = THREE.RepeatWrapping;
    shared.tFog.value = this.fogTex;
    shared.mapSize.value.set(width, height);
    this.marks = new THREE.DataTexture(new Uint8Array(width * height * 4), width, height, THREE.RGBAFormat);
    this.marks.magFilter = this.marks.minFilter = THREE.NearestFilter;
    this.marks.wrapS = THREE.RepeatWrapping;
    this.marks.needsUpdate = true;
    shared.tMarks.value = this.marks;
  }

  /** Mark tiles for the ground shader: channel 0 reachable, 1 attack target, 2 suggested site. */
  setMarks(state: GameState, marks: Iterable<[x: number, y: number, channel: 0 | 1 | 2]>) {
    const d = this.marks!.image.data as Uint8Array;
    d.fill(0);
    for (const [x, y, ch] of marks) d[(y * state.map.width + x) * 4 + ch] = 255;
    this.marks!.needsUpdate = true;
  }

  cityObject(id: string) { return this.cities.get(id)?.group; }

  get terrainMesh() { return this.terrain!; }

  tileCenter(x: number, y: number): THREE.Vector3 {
    const cx = x + 0.5, cz = y + 0.5;
    return new THREE.Vector3(cx, Math.max(this.field.heightAt(cx, cz), 0), cz);
  }

  private observer(state: GameState) {
    return state.civs.find(c => c.id === this.observerId) ?? state.civs.find(c => c.isHuman) ?? state.civs[0]!;
  }

  private vis(state: GameState, x: number, y: number) {
    if (shared.revealAll.value > 0.5) return 'VISIBLE';
    return getTileVisibility(this.observer(state), x, y, state.map.width);
  }

  /** Sync the 3D world to a new game state. */
  sync(state: GameState) {
    // per-tile textures: owners, roads, fog
    const { width, height, tiles } = state.map;
    const td = this.tilesTex!.image.data as Uint8Array;
    const fd = this.fogTex!.image.data as Uint8Array;
    const obs = this.observer(state);
    for (const t of tiles) {
      const i = (t.y * width + t.x) * 4;
      td[i + 1] = t.ownerCivId ? (this.civIndex.get(t.ownerCivId) ?? 0) + 1 : 0;
      const v = getTileVisibility(obs, t.x, t.y, width);
      fd[i] = v === 'UNEXPLORED' ? 0 : 255;
      fd[i + 1] = v === 'VISIBLE' ? 255 : 0;
    }
    this.tilesTex!.needsUpdate = true;
    this.fogTex!.needsUpdate = true;
    this.flattenUncharted(state);

    // Static dressing rebuilds only when something it depends on changed.
    const key = tiles.map(t => (t.improvement ?? '') + (t.hasRoad ? 'r' : '') + (t.hasRailroad ? 'R' : '') +
      (t.resource ?? '') + (t.hasRuins ? 'u' : '') + (t.hasVillage ? 'v' : '') + (t.hasBarbarianCamp ? 'b' : '') +
      (t.ownerCivId ?? '') + (shared.revealAll.value > .5 ? 'A' : this.vis(state, t.x, t.y)[0])).join('|') +
      Object.values(state.cities).map(c => c.id + c.pos.x + ',' + c.pos.y).join();
    if (key !== this.staticKey) {
      this.staticKey = key;
      this.rebuildStatics(state);
    }
    this.syncCities(state);
    this.syncUnits(state);
    this.syncSmoke(state);
    void height;
  }

  /**
   * Uncharted land is blank paper: flatten its relief so neither the shading nor
   * the pen line gives away mountains the player has not seen.
   */
  private flattenUncharted(state: GameState) {
    const { width, height, tiles } = state.map;
    const reveal = shared.revealAll.value > 0.5;
    const obs = this.observer(state);
    const explored = new Float32Array(width * height);
    for (const t of tiles) explored[t.y * width + t.x] = reveal || getTileVisibility(obs, t.x, t.y, width) !== 'UNEXPLORED' ? 1 : 0;
    const key = reveal ? 'all' : explored.join('');
    if (key === this.fogKey) return;
    this.fogKey = key;
    const ex = (x: number, z: number) => {
      const fx = Math.min(width - 1, Math.max(0, x - 0.5)), fz = Math.min(height - 1, Math.max(0, z - 0.5));
      const i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j;
      const i1 = Math.min(width - 1, i + 1), j1 = Math.min(height - 1, j + 1);
      const a = explored[j * width + i]!, b = explored[j * width + i1]!, c = explored[j1 * width + i]!, d = explored[j1 * width + i1]!;
      return (a + (b - a) * tx) * (1 - tz) + (c + (d - c) * tx) * tz;
    };
    const flatY = 0.035;
    const shape = (x: number, z: number, h: number) => {
      const f = Math.min(1, Math.max(0, (ex(x, z) + (hash2(Math.floor(x * 4), Math.floor(z * 4), 11) - 0.5) * 0.2 - 0.3) / 0.35));
      return flatY + (h - flatY) * f * f * (3 - 2 * f);
    };
    const { heights, gw } = this.built!;
    const pos = this.terrain!.geometry.attributes.position as THREE.BufferAttribute;
    const RES = (gw - 1) / width;
    for (let k = 0; k < pos.count; k++) {
      const x = pos.getX(k), z = pos.getZ(k);
      const i = Math.round(x * RES), j = Math.round(z * RES);
      pos.setY(k, reveal ? heights[j * gw + i]! : shape(x, z, heights[j * gw + i]!));
    }
    pos.needsUpdate = true;
    this.terrain!.geometry.computeVertexNormals();
    this.terrain!.geometry.computeBoundingSphere();
    const sp = this.skirt!.geometry.attributes.position as THREE.BufferAttribute;
    for (let k = 0; k < sp.count; k += 2) {
      const x = sp.getX(k), z = sp.getZ(k);
      const h = Math.max(this.field.heightAt(x, z), 0);
      sp.setY(k, reveal ? h : shape(x, z, h));
    }
    sp.needsUpdate = true;
  }

  private rebuildStatics(state: GameState) {
    for (const c of [...this.statics.children]) {
      this.statics.remove(c);
      c.traverse(o => { if ((o as THREE.Mesh).isMesh && o instanceof THREE.Mesh && !(o instanceof THREE.InstancedMesh)) o.geometry.dispose(); });
    }
    this.staticSmoke = [];
    const { width, height, tiles } = state.map;
    const field = this.field;
    const cityAt = new Set(Object.values(state.cities).map(c => c.pos.y * width + c.pos.x));
    const buckets = new Map<ModelName, THREE.Matrix4[]>();
    const put = (name: ModelName, x: number, z: number, opts: { rot?: number; scale?: number; y?: number; tilt?: number } = {}) => {
      const y = opts.y ?? field.heightAt(x, z);
      const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), opts.rot ?? 0);
      if (opts.tilt) {
        const n = field.normalAt(x, z);
        const up = new THREE.Vector3(0, 1, 0).lerp(n, opts.tilt).normalize();
        q.premultiply(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), up));
      }
      const s = opts.scale ?? 1;
      const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y - 0.004, z), q, new THREE.Vector3(s, s, s));
      if (!buckets.has(name)) buckets.set(name, []);
      buckets.get(name)!.push(m);
      for (const a of this.lib.anchors(name)) this.staticSmoke.push({ p: a.clone().applyMatrix4(m), s: 0.7 });
    };
    const terrainAt = (x: number, y: number) => tiles[Math.min(height - 1, Math.max(0, y)) * width + ((x + width) % width)]!.terrain;
    const cold = (t: Tile) => t.y < 3 || t.y >= height - 3 || [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => terrainAt(t.x + dx!, t.y + dy!) === 'tundra');

    for (const t of tiles) {
      if (this.vis(state, t.x, t.y) === 'UNEXPLORED') continue;
      const idx = t.y * width + t.x;
      const r = rng(state.seed * 7919 + idx * 31 + 1);
      const hasCity = cityAt.has(idx);
      const busyCenter = hasCity || !!t.improvement || t.hasRuins || t.hasVillage || t.hasBarbarianCamp;
      const scatter = (name: ModelName | (() => ModelName), n: number, minR = 0, s0 = 0.8, s1 = 1.15) => {
        for (let i = 0; i < n; i++) {
          let x = 0, z = 0, ok = false;
          for (let k = 0; k < 6 && !ok; k++) {
            x = t.x + 0.06 + r() * 0.88; z = t.y + 0.06 + r() * 0.88;
            const dc = Math.hypot(x - t.x - 0.5, z - t.y - 0.5);
            const dres = Math.hypot(x - t.x - 0.76, z - t.y - 0.76);
            ok = dc >= (busyCenter ? Math.max(minR, hasCity ? 0.62 : 0.36) : minR) && (!t.resource || dres > 0.17) &&
              field.heightAt(x, z) > 0.015 && !field.isRiverNear(x, z, 0.1);
          }
          if (ok) put(typeof name === 'function' ? name() : name, x, z, { rot: r() * Math.PI * 2, scale: s0 + r() * (s1 - s0) });
        }
      };
      const leafy = () => { const v = r(); return v < 0.62 ? 'tree_broadleaf' : v < 0.8 ? 'tree_autumn' : v < 0.9 ? 'tree_gold' : 'tree_cypress'; };
      switch (t.terrain) {
        case 'forest':
          scatter(cold(t) ? () => (r() < 0.85 ? 'tree_pine' : 'tree_broadleaf') : leafy, t.improvement ? 5 : 9, 0, 0.85, 1.3);
          scatter('bush', 2);
          break;
        case 'grassland':
          if (r() < 0.35) scatter(leafy, 1 + Math.floor(r() * 3));
          if (r() < 0.5) scatter('bush', 1 + Math.floor(r() * 2));
          break;
        case 'plains':
          if (r() < 0.25) scatter(r() < 0.5 ? 'tree_cypress' : 'tree_broadleaf', 1 + Math.floor(r() * 2));
          if (r() < 0.4) scatter('bush', 1);
          break;
        case 'desert':
          if (r() < 0.45) scatter('scrub', 1 + Math.floor(r() * 2), 0, 0.7, 1.1);
          if (r() < 0.25) scatter(() => (['rocks_0', 'rocks_1', 'rocks_2'] as const)[Math.floor(r() * 3)]!, 1);
          break;
        case 'tundra':
          if (r() < 0.4) scatter('tree_pine', 1 + Math.floor(r() * 3), 0, 0.6, 0.95);
          if (r() < 0.3) scatter('rocks_0', 1);
          break;
        case 'hills':
          if (r() < 0.6) scatter(() => (['rocks_0', 'rocks_1', 'rocks_2'] as const)[Math.floor(r() * 3)]!, 1 + Math.floor(r() * 2));
          if (r() < 0.5) scatter(cold(t) ? 'tree_pine' : leafy, 1 + Math.floor(r() * 2));
          break;
        case 'mountain':
          scatter(() => (['rocks_0', 'rocks_1', 'rocks_2'] as const)[Math.floor(r() * 3)]!, 2, 0, 0.7, 1.1);
          if (r() < 0.5) scatter('tree_pine', 2, 0, 0.7, 1);
          break;
        default: break;
      }
      if (t.hasRiver && t.terrain !== 'ocean' && t.terrain !== 'coast') {
        for (let i = 0; i < 2; i++) {
          // reeds hug the banks
          for (let k = 0; k < 8; k++) {
            const x = t.x + r(), z = t.y + r();
            if (field.isRiverNear(x, z, 0.19) && !field.isRiverNear(x, z, 0.11) && field.heightAt(x, z) > 0) {
              put('reeds', x, z, { rot: r() * 6.28 }); break;
            }
          }
        }
      }
      const bank = bankOffset(t, 0.22);
      const cx = t.x + 0.5 + bank.x, cz = t.y + 0.5 + bank.z;
      if (t.improvement && IMPROVEMENT_MODEL[t.improvement] && !hasCity) {
        const water = t.terrain === 'coast' || t.terrain === 'ocean';
        put(IMPROVEMENT_MODEL[t.improvement]!, cx, cz, {
          rot: Math.floor(hash2(t.x, t.y, 5) * 4) * Math.PI / 2 + (hash2(t.x, t.y, 6) - 0.5) * 0.3,
          tilt: 0.7, y: water ? 0.0 : undefined,
        });
      }
      if (t.resource) {
        const water = t.terrain === 'coast' || t.terrain === 'ocean';
        const name = ('res_' + t.resource) as ModelName;
        const rx = hasCity ? t.x + 0.84 : t.x + 0.76, rz = hasCity ? t.y + 0.84 : t.y + 0.76;
        put(name, rx, rz, { rot: hash2(t.x, t.y, 9) * 6.28, y: water ? 0 : undefined, tilt: 0.5, scale: 1.15 });
        if ((t.resource === 'horses' || t.resource === 'cattle') && t.improvement === 'pasture') {
          put(name, cx - 0.08, cz + 0.02, { rot: 1.3, scale: 1.0 });
        }
      }
      if (t.hasRuins) put('site_ruins', cx, cz, { rot: hash2(t.x, t.y, 2) * 6.28, scale: 1.4, tilt: 0.6 });
      if (t.hasVillage) put('site_village', cx, cz, { rot: hash2(t.x, t.y, 3) * 6.28, scale: 1.5, tilt: 0.6 });
      if (t.hasBarbarianCamp) put('site_camp', cx, cz, { rot: hash2(t.x, t.y, 4) * 6.28, scale: 1.5, tilt: 0.6 });
    }
    for (const [name, mats] of buckets) this.statics.add(this.lib.instanced(name, mats));
    this.statics.add(this.buildRoads(state), this.buildBorders(state));
  }

  /** Draped ribbon following the ground between two points. */
  private ribbon(pos: number[], idx: number[], ax: number, az: number, bx: number, bz: number, w: number, lift: number) {
    const steps = Math.max(2, Math.ceil(Math.hypot(bx - ax, bz - az) * 10));
    const nx = -(bz - az), nz = bx - ax;
    const nl = Math.hypot(nx, nz) || 1;
    const ox = nx / nl * w / 2, oz = nz / nl * w / 2;
    const base = pos.length / 3;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const x = ax + (bx - ax) * t, z = az + (bz - az) * t;
      const y1 = Math.max(this.field.heightAt(x + ox, z + oz), 0) + lift;
      const y2 = Math.max(this.field.heightAt(x - ox, z - oz), 0) + lift;
      pos.push(x + ox, y1, z + oz, x - ox, y2, z - oz);
      if (i < steps) {
        const a = base + i * 2;
        idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
      }
    }
  }

  private buildRoads(state: GameState): THREE.Object3D {
    const { width, height, tiles } = state.map;
    const pos: number[] = [], idx: number[] = [];
    const rail: number[] = [], railIdx: number[] = [];
    for (const t of tiles) {
      if (!t.hasRoad || this.vis(state, t.x, t.y) === 'UNEXPLORED') continue;
      ROAD_DIRECTIONS.forEach(([dx, dy], dir) => {
        if (dir > 3) return;
        const ny = t.y + dy;
        if (ny < 0 || ny >= height) return;
        const n = tiles[ny * width + ((t.x + dx + width) % width)]!;
        if (Math.abs(n.x - t.x) > 1) return;
        if (!roadConnected(t, n, dir)) return;
        // bend each road a little through the middle so it reads as a worn track
        const mx = (t.x + n.x) / 2 + 0.5 + (hash2(t.x, t.y, dir) - 0.5) * 0.12;
        const mz = (t.y + n.y) / 2 + 0.5 + (hash2(t.y, t.x, dir) - 0.5) * 0.12;
        this.ribbon(pos, idx, t.x + 0.5, t.y + 0.5, mx, mz, 0.075, 0.012);
        this.ribbon(pos, idx, mx, mz, n.x + 0.5, n.y + 0.5, 0.075, 0.012);
        if (t.hasRailroad && n.hasRailroad) this.ribbon(rail, railIdx, t.x + 0.5, t.y + 0.5, n.x + 0.5, n.y + 0.5, 0.03, 0.02);
      });
    }
    const g = new THREE.Group();
    const mk = (p: number[], i: number[], color: string) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
      geo.setIndex(i);
      geo.computeVertexNormals();
      const m = inkify(new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 }), { hatch: 0.3 });
      const mesh = new THREE.Mesh(geo, m);
      mesh.receiveShadow = true;
      g.add(mesh);
    };
    if (pos.length) mk(pos, idx, '#A98660');
    if (rail.length) mk(rail, railIdx, '#3A332D');
    return g;
  }

  private buildBorders(state: GameState): THREE.Object3D {
    const { width, height, tiles } = state.map;
    const byCiv = new Map<string, { pos: number[]; idx: number[] }>();
    const owner = (x: number, y: number) => (y < 0 || y >= height ? null : tiles[y * width + ((x + width) % width)]!.ownerCivId);
    const inset = 0.05;
    for (const t of tiles) {
      if (!t.ownerCivId || this.vis(state, t.x, t.y) === 'UNEXPLORED') continue;
      const b = byCiv.get(t.ownerCivId) ?? { pos: [], idx: [] };
      byCiv.set(t.ownerCivId, b);
      const x = t.x, z = t.y;
      if (owner(x, z - 1) !== t.ownerCivId) this.ribbon(b.pos, b.idx, x, z + inset, x + 1, z + inset, 0.045, 0.02);
      if (owner(x, z + 1) !== t.ownerCivId) this.ribbon(b.pos, b.idx, x, z + 1 - inset, x + 1, z + 1 - inset, 0.045, 0.02);
      if (owner(x - 1, z) !== t.ownerCivId) this.ribbon(b.pos, b.idx, x + inset, z, x + inset, z + 1, 0.045, 0.02);
      if (owner(x + 1, z) !== t.ownerCivId) this.ribbon(b.pos, b.idx, x + 1 - inset, z, x + 1 - inset, z + 1, 0.045, 0.02);
    }
    const g = new THREE.Group();
    for (const [civId, b] of byCiv) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
      geo.setIndex(b.idx);
      const civ = state.civs.find(c => c.id === civId);
      const m = new THREE.MeshBasicMaterial({ color: civColor(civ).multiplyScalar(0.85), transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4 });
      const mesh = new THREE.Mesh(geo, m);
      mesh.renderOrder = 3;
      mesh.layers.set(FX_LAYER);
      g.add(mesh);
    }
    return g;
  }

  private cityModel(city: City): ModelName {
    if (city.isCapital || city.population >= 9) return 'city_capital';
    return city.population >= 4 ? 'city_town' : 'city_village';
  }

  private syncSmoke(state: GameState) {
    const em: { p: THREE.Vector3; s: number }[] = [...this.staticSmoke];
    for (const v of this.cities.values()) {
      v.group.updateMatrixWorld(true);
      for (const a of this.lib.anchors(v.model)) em.push({ p: a.clone().applyMatrix4(v.group.matrixWorld), s: 1 });
    }
    for (const t of state.map.tiles) {
      if (!t.hasBarbarianCamp || this.vis(state, t.x, t.y) === 'UNEXPLORED') continue;
      em.push({ p: this.tileCenter(t.x, t.y).add(new THREE.Vector3(0, 0.05, -0.08)), s: 1.6 });
    }
    this.smoke.set(em);
  }

  private syncCities(state: GameState) {
    const seen = new Set<string>();
    for (const city of Object.values(state.cities)) {
      if (this.vis(state, city.pos.x, city.pos.y) === 'UNEXPLORED') continue;
      seen.add(city.id);
      const model = this.cityModel(city);
      const key = model + city.ownerCivId;
      let view = this.cities.get(city.id);
      if (view && view.key !== key) {
        this.cityGroup.remove(view.group);
        view = undefined;
      }
      if (!view) {
        const civ = state.civs.find(c => c.id === city.ownerCivId);
        const group = this.lib.create(model, civColor(civ));
        const tile = state.map.tiles[city.pos.y * state.map.width + city.pos.x];
        const bank = bankOffset(tile, 0.16);
        const cx = city.pos.x + 0.5 + bank.x, cz = city.pos.y + 0.5 + bank.z;
        // sit the town into the slope, ignoring the river channel beside it
        let y = Infinity;
        for (const [dx, dz] of [[0, 0], [-0.2, -0.2], [0.2, -0.2], [-0.2, 0.2], [0.2, 0.2]]) {
          const hh = this.field.heightAt(cx + dx!, cz + dz!);
          if (hh > 0.01) y = Math.min(y, hh);
        }
        if (!Number.isFinite(y)) y = 0.02;
        group.position.set(cx, Math.max(y, 0) - 0.01, cz);
        group.rotation.y = -Math.PI / 4 + (hash2(city.pos.x, city.pos.y, 1) - 0.5) * 0.4;
        group.scale.setScalar(model === 'city_capital' ? 1.25 : 1.4);
        const el = document.createElement('div');
        el.className = 'm3-banner';
        el.dataset.city = city.id;
        const label = new CSS2DObject(el);
        label.position.set(0.18, 0, 0.18);
        label.center.set(0.5, 0);
        group.add(label);
        group.userData.cityId = city.id;
        view = { group, key, label, model };
        this.cities.set(city.id, view);
        this.cityGroup.add(group);
      }
      this.decorateCity(city, view.label.element, state);
    }
    for (const [id, v] of this.cities) if (!seen.has(id) || !state.cities[id]) {
      this.cityGroup.remove(v.group);
      v.label.element.remove();
      this.cities.delete(id);
    }
  }

  private unitSpot(state: GameState, u: Unit, stack: Unit[]): THREE.Vector3 {
    const c = this.tileCenter(u.pos.x, u.pos.y);
    const cityHere = Object.values(state.cities).some(ct => ct.pos.x === u.pos.x && ct.pos.y === u.pos.y);
    const i = stack.indexOf(u);
    let ox = 0, oz = 0;
    if (cityHere) { ox = 0.4; oz = -0.4; } // on the corner beside the town, clear of its walls and banner
    if (stack.length > 1) {
      const a = (i / stack.length) * Math.PI * 2 + 0.6;
      ox += Math.cos(a) * 0.16; oz += Math.sin(a) * 0.16;
    }
    const x = c.x + ox, z = c.z + oz;
    const naval = this.isNaval(u);
    return new THREE.Vector3(x, naval ? 0 : Math.max(this.field.heightAt(x, z), 0), z);
  }

  private isNaval(u: Unit) { return NAVAL.has(UNIT_MODEL[u.typeId]!); }

  private syncUnits(state: GameState) {
    const byTile = new Map<string, Unit[]>();
    for (const u of Object.values(state.units)) {
      if (u.transportId) continue;
      const k = u.pos.x + ',' + u.pos.y;
      if (!byTile.has(k)) byTile.set(k, []);
      byTile.get(k)!.push(u);
    }
    const seen = new Set<string>();
    for (const [, stack] of byTile) for (const u of stack) {
      if (this.vis(state, u.pos.x, u.pos.y) !== 'VISIBLE') continue;
      seen.add(u.id);
      const civ = state.civs.find(c => c.id === u.ownerCivId);
      const model = UNIT_MODEL[u.typeId] ?? 'unit_warrior';
      const key = model + u.ownerCivId + (u.isArmy ? 'A' : '');
      const spot = this.unitSpot(state, u, stack);
      let view = this.units.get(u.id);
      if (view && view.key !== key) { this.unitGroup.remove(view.group); view = undefined; }
      if (!view) {
        const group = new THREE.Group();
        const n = u.isArmy ? 3 : 1;
        const mixers: THREE.AnimationMixer[] = [];
        for (let i = 0; i < n; i++) {
          const fig = this.lib.create(model, civColor(civ));
          const mixer = this.lib.animate(fig);
          if (mixer) mixers.push(mixer);
          if (n > 1) fig.position.set((i - 1) * 0.11, 0, i === 1 ? -0.06 : 0.04);
          fig.scale.setScalar(NAVAL.has(model) ? 0.8 : 0.78);
          group.add(fig);
        }
        group.rotation.y = -3 * Math.PI / 4 + (hash2(u.pos.x, u.pos.y, u.id.length) - 0.5) * 0.7;
        group.position.copy(spot);
        group.userData.unitId = u.id;
        view = { group, mixers, from: spot.clone(), to: spot.clone(), t: 1, key, model, hp: u.hp, hit: 0, phase: hash2(u.id.length, u.id.charCodeAt(u.id.length - 1) || 0, 3) * 6.28 };
        this.units.set(u.id, view);
        this.unitGroup.add(group);
      } else {
        if (u.hp < view.hp) view.hit = 1;
        view.hp = u.hp;
      }
      if (!view.to.equals(spot)) {
        view.from.copy(view.group.position);
        view.to.copy(spot);
        view.t = 0;
        const d = new THREE.Vector3().subVectors(spot, view.from);
        if (d.lengthSq() > 1e-4) view.group.rotation.y = Math.atan2(-d.x, -d.z);
      }
    }
    for (const [id, v] of this.units) if (!seen.has(id)) {
      // a fallen unit sinks into the ground instead of vanishing
      if (!state.units[id]) this.dying.push({ group: v.group, t: 0 });
      else this.unitGroup.remove(v.group);
      this.units.delete(id);
    }
  }

  unitObject(id: string) { return this.units.get(id)?.group; }

  /** Labels are drawn once, so put each on the copy of the world nearest the camera. */
  placeLabels(targetX: number, width: number) {
    for (const v of this.cities.values()) {
      const gx = v.group.position.x;
      const k = Math.round((targetX - gx) / width);
      const w = v.group.localToWorld(new THREE.Vector3(0.18, 0, 0.18));
      w.x += k * width;
      v.label.position.copy(v.group.worldToLocal(w));
    }
  }

  update(dt: number, time: number) {
    for (const v of this.units.values()) {
      const naval = NAVAL.has(v.model);
      const air = v.model === 'unit_aircraft';
      if (v.t < 1) {
        v.t = Math.min(1, v.t + dt / 0.55);
        const e = v.t * v.t * (3 - 2 * v.t);
        v.group.position.lerpVectors(v.from, v.to, e);
        // follow the ground while walking, with a little hop for each step
        const p = v.group.position;
        if (!naval) p.y = Math.max(this.field.heightAt(p.x, p.z), 0) + Math.abs(Math.sin(v.t * Math.PI * 4)) * 0.018;
      }
      const walking = v.t < 1;
      if (v.mixers.length) {
        // rigged figures carry their own idle and walk cycles
        v.group.children.forEach((fig, i) => {
          this.lib.play(fig as THREE.Group, walking ? 'walk' : 'idle');
          v.mixers[i]?.update(dt * (walking ? 1.4 : 1));
          fig.position.x = v.hit > 0 ? Math.sin(time * 60) * 0.025 * v.hit : (fig.userData.baseX ??= fig.position.x);
        });
        if (v.hit > 0) v.hit = Math.max(0, v.hit - dt * 1.6);
        continue;
      }
      v.group.children.forEach((fig, i) => {
        const ph = v.phase + i * 1.3;
        if (naval) {
          // ships ride the swell
          fig.position.y = Math.sin(time * 1.5 + ph) * 0.01;
          fig.rotation.z = Math.sin(time * 1.1 + ph) * 0.05;
          fig.rotation.x = Math.sin(time * 0.9 + ph) * 0.03;
        } else if (air) {
          // aircraft circle their field
          const a = time * 0.6 + ph;
          fig.position.set(Math.cos(a) * 0.22, 0.25 + Math.sin(time * 1.3 + ph) * 0.03, Math.sin(a) * 0.22);
          fig.rotation.set(0, -a, -0.35);
        } else if (walking) {
          fig.rotation.z = Math.sin(v.t * Math.PI * 8 + ph) * 0.06; // side-to-side stride
          fig.rotation.x = 0.08;
          fig.scale.y = fig.scale.x;
        } else {
          // breathing and shifting weight while they wait
          fig.rotation.z = Math.sin(time * 0.9 + ph) * 0.025;
          fig.rotation.x = Math.sin(time * 0.6 + ph) * 0.015;
          fig.scale.y = fig.scale.x * (1 + Math.sin(time * 1.8 + ph) * 0.012);
        }
        if (v.hit > 0) fig.position.x = Math.sin(time * 60) * 0.025 * v.hit; // flinch when struck
      });
      if (v.hit > 0) v.hit = Math.max(0, v.hit - dt * 1.6);
    }
    for (const d of this.dying) {
      d.t += dt / 1.2;
      d.group.position.y -= dt * 0.22;
      d.group.rotation.z = Math.min(1, d.t * 2) * 1.2;
    }
    this.dying = this.dying.filter(d => {
      if (d.t < 1) return true;
      this.unitGroup.remove(d.group);
      return false;
    });
  }
}
