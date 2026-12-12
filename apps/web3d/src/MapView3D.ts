/**
 * The 3D world map, as a drop-in replacement for the 2D game's IsoMapView.
 *
 * The campaign, HUD, city screen, tech tree and every other panel come from apps/web unchanged
 * (vite.config.ts swaps this module in for renderer/IsoMapView). This class keeps the exact
 * public API and callback contract of the 2D map, and ports its order logic (routes, attacks,
 * boarding, rally, hover readouts) line for line, so the game plays the same; only the drawing
 * is three.js. Map chrome (city ribbons, seals, unit plates, path markers, the selection ring)
 * uses the 2D game's own art from /assets/ui.
 */
import * as THREE from 'three';
import { MapControls } from 'three/examples/jsm/controls/MapControls.js';
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import {
  BALANCE, CIVS_BY_ID, DISCOVERIES, IMPROVEMENTS_BY_ID, RESOURCES_BY_ID, TERRAIN_BY_ID, UNITS_BY_ID,
} from '@meridian/content';
import {
  TILE_H, TILE_W,
  campSettlementChance, canEmbark, caravanService, caravanTile, chebyshevDistance, depositCopies, findPath,
  getAvailableTechs, getMoveGroup, getProductionItemCost, getReachableTiles, getTileIndex, getTileVisibility,
  isCoastEmbarked, knowsCity, previewCombat, routeTurns, siteDefense, surpriseWarTarget, surveySettleSites,
  tileYields, wrapX,
  type City, type CombatPreview, type GameState, type GridCoord, type ReachableTile, type SimEvent,
  type SiteSurvey, type TerrainType, type Unit,
} from '@meridian/sim-core';
import { unitAllegiance } from '../../web/src/ui/unitAllegiance.js';
import { awaitsOrders, oceanResearch, unitStatus } from '../../web/src/ui/unitSelection.js';
import { siteReasons, suggestedSites } from '../../web/src/ui/settlementSurvey.js';
import { resourceSummary } from '../../web/src/ui/resourceGuide.js';
import { rivalDeadlines } from '../../web/src/ui/rivalDeadlines.js';
import { cityOutlook } from '../../web/src/ui/loyaltySurvey.js';
import type { MapViewport } from '../../web/src/ui/Minimap.js';
import { InkPass, shared } from './ink.js';
import { ModelLib } from './models.js';
import { World } from './world.js';
import { Birds, FX_LAYER } from './ambient.js';
import './map3d.css';

export interface HoverInfo {
  x: number; y: number; terrain: TerrainType; terrainName: string;
  food: number; prod: number; trade: number; featureText: string | null; forces: string;
}
export interface CombatReadout {
  surpriseWarOn?: string; odds: CombatPreview; target: GridCoord; context: string; inRange: boolean;
}
export type MoveMode = false | 'unit' | 'group' | 'attack';
export interface IsoMapCallbacks {
  onHover?: (info: HoverInfo | null) => void;
  onCombat?: (readout: CombatReadout | null, inspecting?: boolean) => void;
  onMoveModeChange?: (mode: MoveMode, hasTargets: boolean) => void;
  onViewport?: (v: MapViewport) => void;
  onZoomChange?: (zoom: number, strategic: boolean) => void;
  onSelectUnit?: (unitId: string | null) => void;
  onRallySelect?: (unitIds: string[]) => void;
  onRally?: (target: GridCoord) => void;
  onCancelRally?: () => void;
  onNextUnit?: () => void;
  onFinishTurn?: () => void;
  onOpenCity?: (cityId: string) => void;
  onMoveUnit?: (unitId: string, path: GridCoord[], moveStack?: boolean, queue?: boolean) => void;
  onAttackTile?: (attackerId: string, target: GridCoord, surpriseWarOn?: string) => void;
  onBoardShip?: (unitId: string, shipId: string) => void;
}

const BASE = import.meta.env.BASE_URL;
const UI = BASE + 'assets/ui/';
const params = new URLSearchParams(location.search);
const nearestColumn = (x: number, near: number, width: number) => x + Math.round((near - x) / width) * width;
const STRATEGIC_DISTANCE = 15;
const LABEL_FADE = { rest: 0.8, restPlate: 0.5, moving: 0.3, settleMs: 220 };
type Route = { path: GridCoord[]; turns: number[]; attack: boolean; estimate: boolean; shot?: boolean; boardShip?: Unit; swap?: boolean };
type ScreenPoint = { x: number; y: number };

const el = (tag: string, cls?: string, text?: string) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

/** A flat decal draped over one tile; the 2D art is an isometric diamond, so its corners land on the tile's corners. */
class TileDecal {
  readonly mesh: THREE.Mesh;
  private readonly n = 8;
  constructor(texture: THREE.Texture, opacity = 1, private readonly inset = 0) {
    const geo = new THREE.PlaneGeometry(1, 1, this.n, this.n);
    const mat = new THREE.MeshBasicMaterial({ map: texture, transparent: true, opacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.renderOrder = 4;
    this.mesh.layers.set(FX_LAYER);
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
  }
  /** Place over tile (x, y) at column x (unwrapped), following the ground. */
  place(heightAt: (x: number, z: number) => number, x: number, y: number, scale = 1) {
    const pos = this.mesh.geometry.attributes.position as THREE.BufferAttribute;
    const uv = this.mesh.geometry.attributes.uv as THREE.BufferAttribute;
    const n = this.n, pad = (1 - scale) / 2 + this.inset;
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
      const k = j * (n + 1) + i;
      const fu = i / n, fv = j / n;
      const wx = x + pad + fu * (1 - 2 * pad), wz = y + pad + fv * (1 - 2 * pad);
      pos.setXYZ(k, wx, Math.max(heightAt(wx, wz), 0) + 0.012, wz);
      // tile corner (0,0) is the diamond's top, (1,0) its right, (1,1) bottom, (0,1) left
      uv.setXY(k, 0.5 + (fu - fv) / 2, 1 - (fu + fv) / 2);
    }
    pos.needsUpdate = uv.needsUpdate = true;
    this.mesh.geometry.computeBoundingSphere();
    this.mesh.visible = true;
  }
}

export class IsoMapView {
  private state: GameState;
  private readonly callbacks: IsoMapCallbacks;
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly labels: CSS2DRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(32, 1, 0.1, 120);
  private readonly controls: MapControls;
  private readonly ink: InkPass;
  private readonly sun = new THREE.DirectionalLight('#FFF1D8', 2.4);
  private readonly world: World;
  private birds?: Birds;
  private readonly tex: Record<string, THREE.Texture>;
  private readonly fx = new THREE.Group();
  private readonly hoverDecal: TileDecal;
  private readonly selectDecal: TileDecal;
  private readonly rallyDecal: TileDecal;
  private readonly guideDecal: TileDecal;
  private readonly routeGroup = new THREE.Group();
  private readonly routeLabels: CSS2DObject[] = [];
  private readonly unitBadges = new Map<string, { obj: CSS2DObject; unitId: string; focus: boolean }>();
  private readonly resourceIcons = new Map<string, CSS2DObject>();
  private readonly siteLabels: CSS2DObject[] = [];
  private readonly yieldMeshes: THREE.InstancedMesh[] = [];
  private resourceAtlas: Record<string, { x: number; y: number; w: number; h: number }> = {};

  private selectedUnitId: string | null = null;
  private moveMode: MoveMode = false;
  private reachable = new Map<string, ReachableTile>();
  private rallyIds = new Set<string>();
  private rallyPicking = false;
  private rallyTarget?: GridCoord;
  private guideDestination?: GridCoord;
  private settleSites = new Map<string, { site: SiteSurvey; rank: number }>();
  private siteSuggestions = false;
  private effects = true;
  private yieldsOn = false;
  private resourcesOn = false;
  private strategic = false;
  private pinnedCombat: CombatReadout | null = null;
  private hoverKey = '';
  private hoverPoint?: ScreenPoint;
  private isRightPreview = false;
  private isDragging = false;
  private loyaltyCityId = '';
  private glide?: { from: THREE.Vector3; to: THREE.Vector3; t: number };
  private readonly keys = new Set<string>();
  private cameraMovedAt = 0;
  private lastView = '';
  private lastZoom = '';
  private readonly reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  private readonly clock = new THREE.Timer();

  private constructor(container: HTMLElement, state: GameState, callbacks: IsoMapCallbacks, lib: ModelLib, tex: Record<string, THREE.Texture>) {
    this.state = state;
    this.callbacks = callbacks;
    this.tex = tex;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'm3-canvas';
    container.style.position = 'relative';
    container.appendChild(this.canvas);
    const labelRoot = el('div', 'm3-labels');
    container.appendChild(labelRoot);
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, preserveDrawingBuffer: params.has('capture') });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.labels = new CSS2DRenderer({ element: labelRoot });
    this.scene.background = new THREE.Color('#E7DAC0');
    this.ink = new InkPass(this.renderer);

    const hemi = new THREE.HemisphereLight('#FFF6E4', '#8A7458', 1.5);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(4096, 4096);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.01;
    const sc = this.sun.shadow.camera;
    sc.left = -11; sc.right = 11; sc.top = 11; sc.bottom = -11; sc.near = 1; sc.far = 40;
    this.scene.add(hemi, this.sun, this.sun.target);

    this.world = new World(lib, tex.terrain!);
    this.world.decorateCity = (city, banner, s) => this.decorateCity(city, banner, s);
    this.world.observerId = state.civs.find(c => c.isHuman)?.id ?? '';
    this.world.selectionRing.visible = false;
    this.scene.add(this.world.root);
    this.ink.wrapRoot = this.world.root;
    this.world.init(state);
    this.birds = new Birds(state.map.width, state.map.height, state.seed, this.world.field);
    this.world.root.add(this.birds.mesh);

    const decal = (name: string, opacity = 1, inset = 0) => {
      const d = new TileDecal(tex[name]!, opacity, inset);
      this.world.root.add(d.mesh);
      return d;
    };
    this.hoverDecal = decal('tile_frame_gold', 0.95);
    this.selectDecal = decal('select_ring');
    this.rallyDecal = decal('path_dest_move');
    this.guideDecal = decal('tile_frame_gold', 1);
    this.world.root.add(this.routeGroup, this.fx);

    // Our pointer handler runs first, so it can decide whether the right button turns the camera.
    this.bindInput();
    this.controls = new MapControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.minDistance = 2.4;
    this.controls.maxDistance = 30;
    this.controls.minPolarAngle = 0.35;
    this.controls.maxPolarAngle = 1.12;
    this.controls.screenSpacePanning = false;
    this.controls.zoomToCursor = true;
    this.controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.ROTATE, RIGHT: THREE.MOUSE.ROTATE };
    this.controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE };
    this.controls.keys = { LEFT: '', UP: '', RIGHT: '', BOTTOM: '' };
    this.controls.addEventListener('change', () => { this.cameraMovedAt = performance.now(); });
    this.controls.addEventListener('start', () => { this.glide = undefined; });

    const resize = () => {
      const w = container.clientWidth || innerWidth, h = container.clientHeight || innerHeight;
      this.renderer.setSize(w, h, false);
      this.canvas.style.width = w + 'px';
      this.canvas.style.height = h + 'px';
      this.labels.setSize(w, h);
      this.ink.setSize(w, h);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    };
    new ResizeObserver(resize).observe(container);
    resize();

    this.world.sync(state);
    this.centerOnHome();
    this.refreshReachable();
    this.syncOverlays();
    this.frame = this.frame.bind(this);
    requestAnimationFrame(this.frame);
    (window as unknown as { meridian3d: unknown }).meridian3d = {
      setView: this.setView.bind(this),
      get state() { return view.state; },
      reveal: (on = true) => { shared.revealAll.value = on ? 1 : 0; this.world.sync(this.state); },
      tick: (n = 1) => { for (let i = 0; i < n; i++) this.frame(); },
    };
    const view = this;
    document.body.dataset.ready3d = '1';
  }

  static async create(container: HTMLElement, state: GameState, callbacks?: IsoMapCallbacks): Promise<IsoMapView> {
    const loader = new THREE.TextureLoader();
    const load = async (url: string, srgb = true, repeat = false) => {
      const t = await loader.loadAsync(url);
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = 8;
      return t;
    };
    const lib = new ModelLib();
    const tactical = ['tile_frame_gold', 'select_ring', 'path_dest_move', 'path_dest_attack', 'path_dot_turn', 'path_dot_far', 'unit_ring_wash', 'unit_ring_ink'];
    const yields = ['food', 'production', 'trade'];
    const [terrain, paper, hatch, ...rest] = await Promise.all([
      load(BASE + '3d/textures/terrain.webp', true, true),
      load(BASE + '3d/textures/paper.png', false, true),
      load(BASE + '3d/textures/hatch.png', false, true),
      ...tactical.map(n => load(UI + 'tactical/frames/' + n + '.png')),
      ...yields.map(n => load(UI + 'yields/' + n + '.webp')),
      lib.load(BASE + '3d/'),
      lib.loadHeroes(BASE + '3d/'),
    ]);
    shared.tPaper.value = paper;
    shared.tHatch.value = hatch;
    const tex: Record<string, THREE.Texture> = { terrain };
    tactical.forEach((n, i) => { tex[n] = rest[i] as THREE.Texture; });
    yields.forEach((n, i) => { tex['yield_' + n] = rest[tactical.length + i] as THREE.Texture; });
    const view = new IsoMapView(container, state, callbacks ?? {}, lib, tex);
    try {
      const atlas = await (await fetch(UI + 'resources/atlas.json')).json() as { frames: Record<string, { frame: { x: number; y: number; w: number; h: number } }> };
      for (const [id, f] of Object.entries(atlas.frames)) view.resourceAtlas[id] = f.frame;
    } catch { /* Resource stamps are optional. */ }
    return view;
  }

  // ------------------------------------------------------------------ public API (matches the 2D map)

  setState(nextState: GameState, events: SimEvent[] = [], selectedUnitId = this.selectedUnitId): void {
    const previous = this.state;
    this.state = nextState;
    this.hoverKey = '';
    if (selectedUnitId && this.state.units[selectedUnitId]?.ownerCivId !== this.humanId) selectedUnitId = null;
    if (this.selectedUnitId !== selectedUnitId || this.moveMode === 'group') this.setMoveMode(false);
    this.selectedUnitId = selectedUnitId;
    this.world.sync(nextState);
    for (const ev of events) {
      if (ev.type !== 'COMBAT_RESOLVED' && ev.type !== 'RANGED_ATTACK_RESOLVED') continue;
      if (getTileVisibility(this.human, ev.target.x, ev.target.y, this.state.map.width) !== 'VISIBLE') continue;
      if (!this.isDragging && !this.keys.size) this.panToTile(ev.target.x, ev.target.y);
      if (!this.effects || this.reducedMotion.matches) continue;
      const attacker = previous.units[ev.attackerId];
      if (ev.type === 'RANGED_ATTACK_RESOLVED') {
        const text = ev.damage ? `−${ev.damage} HP${ev.defenderHpAfter ? ` (${ev.defenderHpAfter} left)` : ' · Defeated'}` : 'Miss';
        const good = ev.damage > 0 ? attacker?.ownerCivId === this.humanId : attacker?.ownerCivId !== this.humanId;
        this.spawnCombatFx(ev.target, good, text);
      } else {
        const attackerIsHuman = attacker?.ownerCivId === this.humanId;
        const defenderUnit = ev.defenderId ? previous.units[ev.defenderId] : undefined;
        const defenderIsHuman = defenderUnit?.ownerCivId === this.humanId || ev.siteOwnerId === this.humanId;
        const survivor = ev.attackerWon ? nextState.units[ev.attackerId] : ev.defenderId ? nextState.units[ev.defenderId] : undefined;
        const hpNote = survivor ? ` · ${survivor.hp}/${survivor.maxHp} HP` : '';
        const good = attackerIsHuman ? ev.attackerWon : defenderIsHuman ? !ev.attackerWon : ev.attackerWon;
        const text = ev.withdrew ? `Withdrew${hpNote}`
          : attackerIsHuman ? (ev.attackerWon ? `Won${hpNote}` : `Defeated${hpNote}`)
          : defenderIsHuman ? (ev.attackerWon ? `Lost unit${hpNote}` : `Defended${hpNote}`)
          : ev.attackerWon ? `Attacker won${hpNote}` : `Repelled${hpNote}`;
        this.spawnCombatFx(ev.target, good, text);
      }
    }
    this.refreshReachable();
    this.syncOverlays();
    if (!this.hoverPoint) this.clearHover();
    else this.updateHover(this.hoverPoint.x, this.hoverPoint.y);
  }

  setSelectedUnit(unitId: string | null): void {
    if (this.selectedUnitId === unitId && !this.moveMode) return;
    this.setMoveMode(false);
    this.selectedUnitId = unitId;
    this.refreshReachable();
    this.syncBadges();
    if (!this.hoverPoint) this.clearHover();
  }

  setRally(ids: Set<string>, picking: boolean, target?: GridCoord) {
    this.rallyIds = new Set(ids);
    this.rallyPicking = picking;
    this.rallyTarget = target;
    this.rallyDecal.mesh.visible = false;
    this.setMoveMode(false);
    if (target) this.placeDecal(this.rallyDecal, target, 0.8);
    this.syncBadges();
  }

  inspectTile(pos: GridCoord) {
    const target = this.controls.target.clone(), position = this.camera.position.clone();
    this.panToTile(pos.x, pos.y);
    return () => {
      this.glide = undefined;
      const shift = target.clone().sub(this.controls.target);
      this.glideBy(shift);
      void position;
    };
  }

  panToTile(gx: number, gy: number) {
    this.clearHover();
    this.hoverPoint = undefined;
    const t = this.controls.target;
    const x = nearestColumn(gx, t.x - 0.5, this.state.map.width);
    const goal = this.world.tileCenter(x, gy);
    this.glideBy(goal.sub(t));
  }

  showLoyalty(cityId: string) {
    this.loyaltyCityId = cityId;
    const city = this.state.cities[cityId];
    if (city) this.panToTile(city.pos.x, city.pos.y);
    this.world.sync(this.state);
  }

  setGrid(enabled: boolean) { shared.gridOn.value = enabled ? 1 : 0; }
  setYields(enabled: boolean) {
    if (this.yieldsOn === enabled) return;
    this.yieldsOn = enabled;
    this.syncYields();
  }
  setSiteSuggestions(enabled: boolean) {
    if (this.siteSuggestions === enabled) return;
    this.siteSuggestions = enabled;
    this.refreshSettleSites();
    this.syncMarks();
  }
  setResourceIcons(enabled: boolean) {
    if (this.resourcesOn === enabled) return;
    this.resourcesOn = enabled;
    this.syncResourceIcons();
  }
  setEffects(enabled: boolean) {
    this.effects = enabled;
    this.world.smoke.points.visible = enabled;
    if (this.birds) this.birds.mesh.visible = enabled;
  }

  centerOnHome(): void {
    const home = Object.values(this.state.cities).find(c => c.ownerCivId === this.humanId && c.isCapital) ??
      Object.values(this.state.cities).find(c => c.ownerCivId === this.humanId) ??
      Object.values(this.state.units).find(u => u.ownerCivId === this.humanId);
    const target = home ? home.pos : { x: Math.floor(this.state.map.width / 2), y: Math.floor(this.state.map.height / 2) };
    this.setView(target.x, target.y, 9.5, 45, 42);
  }

  toggleMoveMode(group = false): void {
    const unit = this.selectedUnitId && this.state.units[this.selectedUnitId];
    if (!unit || unit.transportId || unit.resting || (group && getMoveGroup(this.state, unit).length < 2)) return;
    this.setMoveMode(group ? 'group' : this.moveMode === 'unit' || this.moveMode === 'group' ? false : 'unit');
  }

  toggleAttackMode(): void {
    const unit = this.selectedUnitId && this.state.units[this.selectedUnitId];
    if (!unit || unit.transportId || unit.resting || isCoastEmbarked(this.state, unit) || !unit.movesLeft || !UNITS_BY_ID[unit.typeId]?.attack) return;
    this.setMoveMode(this.moveMode === 'attack' ? false : 'attack');
    this.canvas.focus({ preventScroll: true });
  }

  setGuideDestination(show: boolean) {
    const occupied = (p: GridCoord) => [...Object.values(this.state.units), ...Object.values(this.state.cities)]
      .some(actor => actor.pos.x === p.x && actor.pos.y === p.y);
    const tile = show && this.moveMode ? [...this.reachable.values()].find(({ coord, isAttackTarget }) =>
      !isAttackTarget && getTileVisibility(this.human, coord.x, coord.y, this.state.map.width) === 'VISIBLE' && !occupied(coord))?.coord : undefined;
    if (this.guideDestination === tile) return;
    this.guideDestination = tile;
    if (tile) this.placeDecal(this.guideDecal, tile);
    else this.guideDecal.mesh.visible = false;
  }

  locateGuideTile(immediate = false) {
    if (!this.guideDestination) return;
    this.panToTile(this.guideDestination.x, this.guideDestination.y);
    if (immediate && this.glide) {
      const g = this.glide;
      this.glide = undefined;
      this.moveCamera(g.to.clone().sub(g.from).multiplyScalar(1));
    }
    this.canvas.focus({ preventScroll: true });
  }

  guideTileBounds() {
    if (!this.guideDestination) return;
    const { x, y } = this.guideDestination;
    const col = nearestColumn(x, this.controls.target.x - 0.5, this.state.map.width);
    const rect = this.canvas.getBoundingClientRect();
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
    for (const [dx, dz] of [[0, 0], [1, 0], [1, 1], [0, 1]] as const) {
      const p = new THREE.Vector3(col + dx, Math.max(this.world.field.heightAt(col + dx, y + dz), 0), y + dz).project(this.camera);
      const sx = rect.left + (p.x + 1) / 2 * rect.width, sy = rect.top + (1 - p.y) / 2 * rect.height;
      l = Math.min(l, sx); r = Math.max(r, sx); t = Math.min(t, sy); b = Math.max(b, sy);
    }
    return new DOMRect(l, t, r - l, b - t);
  }

  // ------------------------------------------------------------------ camera

  setView(x: number, y: number, dist: number, azimuthDeg: number, elevationDeg: number) {
    const target = this.world.tileCenter(x, y);
    const az = azimuthDeg * Math.PI / 180, el = elevationDeg * Math.PI / 180;
    this.controls?.target.copy(target);
    this.camera.position.set(target.x + Math.sin(az) * Math.cos(el) * dist, target.y + Math.sin(el) * dist, target.z + Math.cos(az) * Math.cos(el) * dist);
    this.camera.lookAt(target);
    this.controls?.update();
    this.glide = undefined;
  }

  private glideBy(delta: THREE.Vector3) {
    const from = this.controls.target.clone();
    if (this.reducedMotion.matches) { this.moveCamera(delta); return; }
    this.glide = { from, to: from.clone().add(delta), t: 0 };
  }

  private moveCamera(delta: THREE.Vector3) {
    this.controls.target.add(delta);
    this.camera.position.add(delta);
    this.cameraMovedAt = performance.now();
  }

  private get distance() { return this.camera.position.distanceTo(this.controls.target); }

  /** The 2D minimap draws the view as a rectangle in isometric screen space; report the ground the camera sees in those units. */
  private reportViewport() {
    const ray = new THREE.Raycaster();
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
    const t0 = this.controls.target;
    for (const [nx, ny] of [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, 0]] as const) {
      ray.setFromCamera(new THREE.Vector2(nx, ny * 0.92), this.camera);
      const hit = new THREE.Vector3();
      if (!ray.ray.intersectPlane(plane, hit) || hit.distanceTo(t0) > this.distance * 3) {
        hit.copy(ray.ray.direction).setY(0).normalize().multiplyScalar(this.distance * 3).add(t0);
      }
      const sx = (hit.x - hit.z) * TILE_W / 2, sy = (hit.x + hit.z) * TILE_H / 2;
      l = Math.min(l, sx); r = Math.max(r, sx); t = Math.min(t, sy); b = Math.max(b, sy);
    }
    const key = [l, t, r, b].map(v => Math.round(v / 8)).join();
    if (key !== this.lastView) {
      this.lastView = key;
      this.callbacks.onViewport?.({ left: l, top: t, width: r - l, height: b - t });
    }
    const zoom = 10 / this.distance;
    const strategic = this.distance > STRATEGIC_DISTANCE;
    const zkey = zoom.toFixed(2) + strategic;
    if (zkey !== this.lastZoom) {
      this.lastZoom = zkey;
      this.callbacks.onZoomChange?.(zoom, strategic);
      if (strategic !== this.strategic) {
        this.strategic = strategic;
        this.canvas.dataset.mapScale = strategic ? 'strategic' : 'local';
        this.world.sync(this.state);
        this.syncBadges();
      }
    }
  }

  // ------------------------------------------------------------------ frame loop

  private frame() {
    this.clock.update();
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const time = this.clock.getElapsed();
    shared.time.value = time;
    // keyboard panning, relative to the way the camera faces
    if (this.keys.size) {
      const fwd = new THREE.Vector3().subVectors(this.controls.target, this.camera.position).setY(0).normalize();
      const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
      const step = this.distance * 0.9 * dt;
      const move = new THREE.Vector3();
      for (const k of this.keys) {
        if (k === 'w' || k === 'arrowup') move.add(fwd);
        if (k === 's' || k === 'arrowdown') move.sub(fwd);
        if (k === 'd' || k === 'arrowright') move.add(right);
        if (k === 'a' || k === 'arrowleft') move.sub(right);
      }
      if (move.lengthSq()) this.moveCamera(move.normalize().multiplyScalar(step));
    }
    if (this.glide) {
      const g = this.glide;
      g.t = Math.min(1, g.t + dt / 0.45);
      const e = 1 - Math.pow(1 - g.t, 3);
      const want = g.from.clone().lerp(g.to, e);
      this.moveCamera(want.sub(this.controls.target));
      if (g.t >= 1) this.glide = undefined;
    }
    this.controls.update();
    const t = this.controls.target;
    const W = this.state.map.width;
    if (t.x < 0 || t.x >= W) {
      const shift = t.x < 0 ? W : -W;
      t.x += shift;
      this.camera.position.x += shift;
      if (this.glide) { this.glide.from.x += shift; this.glide.to.x += shift; }
    }
    const reach = this.distance * 1.6 + 4;
    this.ink.offsets = [0];
    if (t.x - reach < 0) this.ink.offsets.push(-W);
    if (t.x + reach > W) this.ink.offsets.push(W);
    this.world.placeLabels(t.x, W);
    this.placeOverlayLabels();
    this.sun.position.set(t.x - 7, t.y + 12, t.z - 4);
    this.sun.target.position.copy(t);
    this.world.update(dt, time);
    if (this.effects) this.birds?.update(time);
    const sel = this.selectedUnitId && this.state.units[this.selectedUnitId];
    const marked = sel ? (sel.transportId ?? sel.id) : null;
    const fig = marked ? this.world.unitObject(marked) : undefined;
    this.selectDecal.mesh.visible = !!fig;
    if (fig) {
      const p = fig.position;
      this.selectDecal.mesh.position.set(p.x - Math.floor(p.x) - 0.5, 0, p.z - Math.floor(p.z) - 0.5);
      if (this.selectDecalAt !== Math.floor(p.x) + ',' + Math.floor(p.z)) {
        this.selectDecalAt = Math.floor(p.x) + ',' + Math.floor(p.z);
        this.selectDecal.place((x, z) => this.world.field.heightAt(x, z), Math.floor(p.x), Math.floor(p.z), 0.62);
      }
      const pulse = 1 + Math.sin(time * 3) * 0.015;
      (this.selectDecal.mesh.material as THREE.MeshBasicMaterial).opacity = 0.88 + 0.12 * Math.sin(time * 3);
      void pulse;
    }
    this.updateBadges();
    this.reportViewport();
    this.ink.render(this.scene, this.camera);
    this.labels.render(this.scene, this.camera);
    requestAnimationFrame(this.frame);
  }
  private selectDecalAt = '';

  // ------------------------------------------------------------------ helpers

  private get human() { return this.state.civs.find(c => c.isHuman)!; }
  private get humanId() { return this.human.id; }

  private isVisible(x: number, y: number): boolean {
    return getTileVisibility(this.human, x, y, this.state.map.width) === 'VISIBLE';
  }

  private placeDecal(decal: TileDecal, tile: GridCoord, scale = 1) {
    const col = nearestColumn(tile.x, this.controls ? this.controls.target.x - 0.5 : tile.x, this.state.map.width);
    decal.place((x, z) => this.world.field.heightAt(x, z), col, tile.y, scale);
  }

  private revealedResource(tile: GameState['map']['tiles'][number]) {
    const def = tile.resource && RESOURCES_BY_ID[tile.resource];
    const tech = def && def.revealTech;
    return def && (!tech || this.human.unlockedTechs.includes(tech)) ? def : null;
  }

  private civColor(owner: string): string {
    const civ = this.state.civs.find(c => c.id === owner);
    return CIVS_BY_ID[civ?.templateId ?? '']?.color ?? '#a54e39';
  }

  private refreshReachable(): void {
    const unit = !this.rallyPicking && !this.rallyTarget && this.selectedUnitId && this.state.units[this.selectedUnitId];
    if (this.moveMode === 'group' && unit) {
      this.reachable = getReachableTiles(this.state, unit.id, getMoveGroup(this.state, unit));
    } else {
      this.reachable = unit ? getReachableTiles(this.state, unit.id) : new Map();
      if (this.moveMode === 'unit' && unit) {
        for (const ship of Object.values(this.state.units))
          if (canEmbark(this.state, unit, ship))
            this.reachable.set(ship.pos.x + ',' + ship.pos.y, { coord: ship.pos, cost: unit.movesLeft, isAttackTarget: false });
      }
      if (this.moveMode === 'attack' && unit) {
        for (const [key, tile] of this.reachable)
          if (!tile.isAttackTarget || !this.isVisible(tile.coord.x, tile.coord.y) || (UNITS_BY_ID[unit.typeId]?.rangedShot && !tile.shot))
            this.reachable.delete(key);
      }
    }
    this.refreshSettleSites();
    this.syncMarks();
  }

  /** Move range shows while a move or attack is being chosen; settler sites while a settler is selected. */
  private syncMarks() {
    const marks: [number, number, 0 | 1 | 2][] = [];
    if (this.moveMode || this.isRightPreview) {
      for (const r of this.reachable.values()) {
        const target = r.isAttackTarget && this.isVisible(r.coord.x, r.coord.y);
        marks.push([r.coord.x, r.coord.y, target ? 1 : 0]);
      }
    }
    for (const { site } of this.settleSites.values()) marks.push([site.pos.x, site.pos.y, 2]);
    this.world.setMarks(this.state, marks);
    for (const o of this.siteLabels) o.removeFromParent();
    this.siteLabels.length = 0;
    for (const { site, rank } of this.settleSites.values()) {
      const tag = el('div', 'm3-site', String(rank));
      tag.title = siteReasons(site, rank);
      const obj = new CSS2DObject(tag);
      obj.position.copy(this.world.tileCenter(site.pos.x, site.pos.y)).add(new THREE.Vector3(0, 0.08, 0));
      this.world.root.add(obj);
      this.siteLabels.push(obj);
    }
  }

  private refreshSettleSites(): void {
    this.settleSites = new Map();
    const unit = this.selectedUnitId ? this.state.units[this.selectedUnitId] : undefined;
    const def = unit && UNITS_BY_ID[unit.typeId];
    if (!this.siteSuggestions || !unit || !def?.canFoundCity || unit.ownerCivId !== this.humanId || this.state.winner) return;
    const { sites } = surveySettleSites(this.state, unit.pos, unit.ownerCivId);
    suggestedSites(sites, this.state.map.width).forEach((site, i) => this.settleSites.set(site.pos.x + ',' + site.pos.y, { site, rank: i + 1 }));
  }

  private setMoveMode(mode: MoveMode): void {
    this.moveMode = mode;
    this.refreshReachable();
    this.callbacks.onMoveModeChange?.(mode, !!this.pinnedCombat);
    this.hoverKey = '';
    this.clearRoute();
  }

  private campRewardHint() {
    const civ = this.human;
    const cityChance = campSettlementChance(civ);
    const options = [];
    if (cityChance) options.push(Math.round(cityChance * 100) + '% chance of a city (3+ tiles from every city)');
    if (getAvailableTechs(this.state, civ.id).length) options.push(Math.round(BALANCE.barbarians.campResearchChance * 100) + '% chance of science');
    const bounty = DISCOVERIES.camp.find(reward => reward.kind === 'gold')!.amount;
    return 'On occupation, collect ' + bounty + ' gold.' + (options.length ? ' You also have a ' + options.join(' or a ') + '.' : '');
  }

  private combatReadout(unitId: string, target: GridCoord, inRange: boolean): CombatReadout | null {
    const odds = previewCombat(this.state, unitId, target);
    if (!odds) return null;
    const defender = odds.defenderId && this.state.units[odds.defenderId];
    const ownerId = defender ? defender.ownerCivId : odds.siteOwnerId;
    const owner = ownerId ? unitAllegiance(this.state, this.humanId, ownerId) : undefined;
    const surprise = (this.moveMode === 'attack' || !this.moveMode) && surpriseWarTarget(this.state, this.state.units[unitId]!, target);
    let context = `In range · ${owner ? owner.name + ' ' : ''}(${target.x}, ${target.y})`;
    if (!inRange) {
      const attacker = this.state.units[unitId]!;
      const bow = UNITS_BY_ID[attacker.typeId]?.rangedShot;
      context = owner && owner.treaty !== 'war' ? owner.name + ' · ' + owner.stance
        : this.moveMode === 'group' ? 'Groups move together. Units attack individually.' :
          bow && odds.shot && chebyshevDistance(attacker.pos, target, this.state.map.width) > bow.range
            ? 'Outside bow range' : 'Attack unavailable this turn';
    }
    if (surprise && this.moveMode === 'attack') context = 'Attacking starts a war with ' + owner?.name + '.';
    if (!defender && !odds.shot && UNITS_BY_ID[this.state.units[unitId]!.typeId]?.domain === 'land' &&
        this.state.map.tiles[getTileIndex(target.x, target.y, this.state.map.width)]?.hasBarbarianCamp)
      context += ' · ' + this.campRewardHint();
    return { odds, target, context, inRange, ...(surprise && { surpriseWarOn: surprise }) };
  }

  private routeTo(unit: Unit, target: GridCoord): Route | null {
    if (unit.transportId || unit.resting) return null;
    if (this.moveMode !== 'attack' && this.moveMode !== 'group' && UNITS_BY_ID[unit.typeId]!.domain === 'land') {
      const ship = Object.values(this.state.units).find(s => s.pos.x === target.x && s.pos.y === target.y && canEmbark(this.state, unit, s));
      if (ship) return { path: [target], turns: [1], attack: false, estimate: false, boardShip: ship };
    }
    const civ = this.human;
    const reachable = this.reachable.get(target.x + ',' + target.y);
    const seen = this.isVisible(target.x, target.y);
    const attack = seen && reachable?.isAttackTarget === true;
    if ((this.moveMode === 'attack' && !attack) || (this.moveMode === 'unit' && attack)) return null;
    if (!attack && reachable?.isSwap) return { path: [target], turns: [1], attack: false, estimate: false, swap: true };
    if (attack && reachable?.shot) return { path: [target], turns: [1], attack: true, estimate: false, shot: true };
    if (seen && !attack && this.state.map.tiles[getTileIndex(target.x, target.y, this.state.map.width)]?.hasBarbarianCamp) return null;
    if (seen && !attack && [...Object.values(this.state.units), ...Object.values(this.state.cities)].some(
      actor => actor.ownerCivId !== civ.id && actor.pos.x === target.x && actor.pos.y === target.y)) return null;
    const group = this.moveMode === 'group' ? getMoveGroup(this.state, unit) : undefined;
    const route = findPath(this.state, unit.id, target, civ, group);
    if (!route?.path.length) return null;
    let path = route.path;
    let turns = routeTurns(this.state, group ?? [unit], path);
    if (reachable && turns.at(-1) !== 1 && chebyshevDistance(unit.pos, target, this.state.map.width) === 1) {
      path = [target];
      turns = [1];
    }
    if (!turns.length) return null;
    if (attack) turns[turns.length - 1] = 1;
    const estimate = path.some(p => getTileVisibility(civ, p.x, p.y, this.state.map.width) === 'UNEXPLORED');
    return { path, turns, attack, estimate };
  }

  // ------------------------------------------------------------------ picking

  /** The tile under a screen point, as an unwrapped column so it can be drawn on the copy the camera sees. */
  private pickGround(screenX: number, screenY: number): { x: number; y: number } | null {
    const ndc = new THREE.Vector2(screenX / this.canvas.clientWidth * 2 - 1, -(screenY / this.canvas.clientHeight) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    let best: THREE.Intersection | undefined, bestOff = 0;
    for (const o of this.ink.offsets) {
      this.world.root.position.x = o;
      this.world.root.updateMatrixWorld(true);
      const h = ray.intersectObject(this.world.terrainMesh, false)[0];
      if (h && (!best || h.distance < best.distance)) { best = h; bestOff = o; }
    }
    this.world.root.position.x = 0;
    this.world.root.updateMatrixWorld(true);
    if (!best) return null;
    return { x: Math.floor(best.point.x - bestOff) + bestOff, y: Math.floor(best.point.z) };
  }

  /** A figure stands taller than its tile: test units by where they are drawn on screen. */
  private unitAt(screenX: number, screenY: number): Unit | undefined {
    let best: Unit | undefined, bestD = Infinity;
    const W = this.state.map.width, tx = this.controls.target.x;
    for (const u of Object.values(this.state.units)) {
      if (u.transportId || !this.isVisible(u.pos.x, u.pos.y)) continue;
      const g = this.world.unitObject(u.id);
      if (!g) continue;
      const p = g.position.clone();
      p.x = nearestColumn(p.x, tx, W);
      const foot = p.clone().project(this.camera);
      const head = p.clone().add(new THREE.Vector3(0, 0.32, 0)).project(this.camera);
      const fx = (foot.x + 1) / 2 * this.canvas.clientWidth, fy = (1 - foot.y) / 2 * this.canvas.clientHeight;
      const hy = (1 - head.y) / 2 * this.canvas.clientHeight;
      const halfW = Math.max(10, (fy - hy) * 0.38);
      if (Math.abs(screenX - fx) > halfW || screenY > fy + 6 || screenY < hy - 4) continue;
      const d = Math.abs(screenX - fx) + Math.abs(screenY - (fy + hy) / 2) * 0.5;
      if (d < bestD) { bestD = d; best = u; }
    }
    return best;
  }

  private pickOrderTile(screenX: number, screenY: number): GridCoord {
    const ground = this.pickGround(screenX, screenY) ?? { x: -1, y: -1 };
    const picked = { x: ground.x, y: ground.y };
    const selected = this.selectedUnitId && this.state.units[this.selectedUnitId];
    if (!selected) return picked;
    if (this.moveMode === 'unit' && this.guideDestination?.y === picked.y &&
        this.guideDestination.x === wrapX(picked.x, this.state.map.width)) return picked;
    const unit = this.unitAt(screenX, screenY);
    if (!unit) return picked;
    if (unit.ownerCivId === this.humanId) {
      const garrison = Object.values(this.state.cities).some(c => c.pos.x === unit.pos.x && c.pos.y === unit.pos.y);
      const orderingGarrison = garrison && (this.moveMode || this.isRightPreview);
      if (!orderingGarrison && (!(this.isRightPreview || this.moveMode === 'unit') || !canEmbark(this.state, selected, unit))) return picked;
    } else if (!UNITS_BY_ID[selected.typeId]?.attack) return picked;
    return { x: nearestColumn(unit.pos.x, picked.x, this.state.map.width), y: unit.pos.y };
  }

  private issueOrderTo(tile: GridCoord): void {
    if (!this.selectedUnitId) return;
    const picked = { x: wrapX(tile.x, this.state.map.width), y: tile.y };
    if (picked.y < 0 || picked.y >= this.state.map.height) return;
    const unit = this.state.units[this.selectedUnitId]!;
    const surprise = (this.moveMode === 'attack' || !this.moveMode) && surpriseWarTarget(this.state, unit, picked);
    if (surprise) { this.callbacks.onAttackTile?.(unit.id, picked, surprise); return; }
    const group = this.moveMode === 'group';
    const route = this.routeTo(unit, picked);
    if (!route) return;
    this.setMoveMode(false);
    if (route.boardShip) { this.callbacks.onBoardShip?.(unit.id, route.boardShip.id); return; }
    if (!route.attack) { this.callbacks.onMoveUnit?.(unit.id, route.path, group); return; }
    if (route.shot) { this.callbacks.onAttackTile?.(unit.id, picked); return; }
    const approach = route.path.slice(0, -1);
    if (approach.length) this.callbacks.onMoveUnit?.(unit.id, approach, false, false);
    const attacker = this.state.units[unit.id];
    if (attacker && attacker.movesLeft > 0 && chebyshevDistance(attacker.pos, picked, this.state.map.width) === 1)
      this.callbacks.onAttackTile?.(unit.id, picked);
  }

  private cityTarget(screenX: number, screenY: number, tileOnly = false) {
    const owner = this.humanId;
    if (!tileOnly) {
      const unit = this.unitAt(screenX, screenY);
      const garrison = unit && unit.ownerCivId === owner && Object.values(this.state.cities).find(c => c.ownerCivId === owner && c.pos.x === unit.pos.x && c.pos.y === unit.pos.y);
      if (garrison) return { city: garrison, troop: true };
    }
    const tile = this.pickGround(screenX, screenY);
    if (!tile) return;
    const gx = wrapX(tile.x, this.state.map.width);
    const city = Object.values(this.state.cities).find(c => c.ownerCivId === owner && c.pos.x === gx && c.pos.y === tile.y);
    if (city) return { city, troop: false };
  }

  private handleTileClick(screenX: number, screenY: number, tileOnly = false): void {
    const target = this.cityTarget(screenX, screenY, tileOnly);
    if (target && !target.troop) {
      if (this.reachable.has(target.city.pos.x + ',' + target.city.pos.y)) this.issueOrderTo(target.city.pos);
      else this.callbacks.onOpenCity?.(target.city.id);
      return;
    }
    const picked = target ? { ...target.city.pos } : this.pickOrderTile(screenX, screenY);
    picked.x = wrapX(picked.x, this.state.map.width);
    if (picked.y < 0 || picked.y >= this.state.map.height) return;
    const reach = this.reachable.get(`${picked.x},${picked.y}`);
    const friendly = Object.values(this.state.units).filter(u => u.ownerCivId === this.humanId && u.pos.x === picked.x && u.pos.y === picked.y);
    if (friendly.length > 0) {
      const idx = friendly.findIndex(u => u.id === this.selectedUnitId);
      this.callbacks.onSelectUnit?.(friendly[(idx + 1) % friendly.length]!.id);
      return;
    }
    if (this.selectedUnitId && (reach || surpriseWarTarget(this.state, this.state.units[this.selectedUnitId]!, picked))) {
      this.issueOrderTo(picked);
      return;
    }
    this.callbacks.onSelectUnit?.(null);
  }

  private rallyTile(screenX: number, screenY: number): GridCoord | undefined {
    const t = this.pickGround(screenX, screenY);
    if (!t || t.y < 0 || t.y >= this.state.map.height) return;
    return { x: wrapX(t.x, this.state.map.width), y: t.y };
  }

  // ------------------------------------------------------------------ hover

  private clearHover(clearReadout = true) {
    if (this.rallyPicking) this.rallyDecal.mesh.visible = false;
    this.hoverKey = '';
    this.hoverDecal.mesh.visible = false;
    this.clearRoute();
    delete this.canvas.dataset.hover;
    if (clearReadout) this.callbacks.onHover?.(null);
    this.callbacks.onCombat?.(this.pinnedCombat);
  }

  private updateHover(screenX: number, screenY: number): void {
    const rallyTile = this.rallyPicking ? this.rallyTile(screenX, screenY) : undefined;
    if (this.rallyPicking && !rallyTile) { this.clearHover(); return; }
    if (rallyTile) this.placeDecal(this.rallyDecal, rallyTile, 0.8);
    const picked = rallyTile ? { ...rallyTile } : this.pickOrderTile(screenX, screenY);
    const target = !this.rallyPicking && !this.moveMode && !this.isRightPreview ? this.cityTarget(screenX, screenY) : undefined;
    if (target) {
      picked.x = nearestColumn(target.city.pos.x, picked.x, this.state.map.width);
      picked.y = target.city.pos.y;
    }
    const displayX = picked.x;
    picked.x = wrapX(displayX, this.state.map.width);
    const key = [displayX, picked.y, this.selectedUnitId, this.moveMode, this.isRightPreview, target?.troop].join('/');
    if (key === this.hoverKey) return;
    this.hoverKey = key;
    const human = this.human;
    if (picked.y < 0 || picked.y >= this.state.map.height) { this.clearHover(); return; }
    this.clearRoute();
    const selectedUnit = !this.rallyPicking && this.selectedUnitId ? this.state.units[this.selectedUnitId] : null;
    const preview = selectedUnit && (this.isRightPreview || this.moveMode) ? this.routeTo(selectedUnit, picked) : null;
    if (preview && selectedUnit) this.drawRoute(selectedUnit, displayX, preview);
    if (getTileVisibility(human, picked.x, picked.y, this.state.map.width) === 'UNEXPLORED') {
      this.hoverDecal.mesh.visible = false;
      this.canvas.dataset.hover = preview || this.rallyPicking ? 'action' : 'map';
      this.callbacks.onHover?.(null);
      this.callbacks.onCombat?.(this.pinnedCombat);
      return;
    }
    const tile = this.state.map.tiles[getTileIndex(picked.x, picked.y, this.state.map.width)]!;
    const terrainDef = TERRAIN_BY_ID[tile.terrain];
    this.hoverDecal.place((x, z) => this.world.field.heightAt(x, z), displayX, picked.y);

    const visible = this.isVisible(picked.x, picked.y);
    const attack = visible && this.reachable.get(`${picked.x},${picked.y}`)?.isAttackTarget === true;
    let nextCursor = attack ? 'attack' : preview ? 'action' : 'map';
    if (!preview) {
      const mine = Object.values(this.state.units).some(u => u.ownerCivId === this.humanId && u.pos.x === picked.x && u.pos.y === picked.y) ||
        Object.values(this.state.cities).some(c => c.ownerCivId === this.humanId && c.pos.x === picked.x && c.pos.y === picked.y);
      if (mine) nextCursor = 'action';
    }
    this.canvas.dataset.hover = this.rallyPicking ? 'action' : nextCursor;

    const details: string[] = [];
    const siteHint = this.settleSites.get(picked.x + ',' + picked.y);
    if (siteHint) details.push(siteReasons(siteHint.site, siteHint.rank));
    const surprise = selectedUnit && (!this.moveMode || this.moveMode === 'attack') && surpriseWarTarget(this.state, selectedUnit, picked);
    if (surprise) {
      this.canvas.dataset.hover = 'attack';
      details.push('Attack to review a declaration of war');
    }
    if (target) details.push(target.troop ? 'Select garrison' : (this.reachable.has(picked.x + ',' + picked.y) ? 'Move to ' : 'Open ') + target.city.name);
    for (const home of Object.values(this.state.cities)) {
      if (!visible && home.ownerCivId !== human.id) continue;
      for (const route of home.tradeRoutes ?? []) {
        if (caravanTile(route) !== getTileIndex(tile.x, tile.y, this.state.map.width)) continue;
        const service = caravanService(this.state, home.ownerCivId, route.path).train ? 'rail freight' : 'caravan';
        details.push(home.ownerCivId === human.id
          ? home.name + ' ' + service + ' · ' + (route.step < route.path.length - 1 ? 'to ' + this.state.cities[route.destinationId]!.name : 'returning home')
          : 'Foreign ' + service);
      }
    }
    if (tile.terrain === 'ocean') {
      const domain = selectedUnit && UNITS_BY_ID[selectedUnit.typeId]?.domain;
      const research = oceanResearch(human);
      if (domain !== 'air' && research) details.push(research);
      else if (domain === 'naval') details.push('Deep ocean · use Move to sail');
      else if (selectedUnit?.transportId) details.push('Select the transport to sail');
      else if (domain !== 'air') details.push('Board a transport ship to cross deep ocean');
    } else if (selectedUnit && !selectedUnit.transportId && UNITS_BY_ID[selectedUnit.typeId]?.domain === 'land' && terrainDef?.domain === 'naval') {
      if (terrainDef.embarkTech && human.unlockedTechs.includes(terrainDef.embarkTech)) details.push('Coastal passage · use Move to sail');
      else details.push('Board a transport, or research Navigation for coastal passage');
    }
    if (tile.terrain === 'mountain') {
      const type = selectedUnit && UNITS_BY_ID[selectedUnit.typeId];
      if (type?.domain === 'air') details.push('Aircraft can fly over');
      else if (this.moveMode === 'group' && selectedUnit && getMoveGroup(this.state, selectedUnit).some(u => !UNITS_BY_ID[u.typeId]!.crossesMountains))
        details.push('This group needs a route around the peak');
      else details.push(type?.crossesMountains ? 'Climbing ends movement for the turn' : 'Riflemen and Infantry can climb');
    }
    const defense = visible ? siteDefense(this.state, tile) : null;
    if (tile.hasBarbarianCamp) details.push('Barbarian camp · ' + this.campRewardHint());
    if (defense) details.push(defense.name + ' · Base defense ' + defense.base.strength + ' · ' + defense.hp + '/' + defense.base.hp + ' HP');
    if (tile.hasRuins) details.push('Ancient ruins · Move a unit here to investigate');
    if (tile.hasVillage) details.push('Village · Move a unit here to receive a gift');
    if (tile.improvement) {
      const improvement = IMPROVEMENTS_BY_ID[tile.improvement]!;
      const yieldName = { food: 'food', prod: 'production', trade: 'trade' }[improvement.yield];
      details.push(improvement.name + ' · +' + improvement.bonus + ' ' + yieldName + ' when worked');
    }
    const resource = this.revealedResource(tile);
    if (resource) details.push(resourceSummary(this.state, human.id, resource.id) +
      (tile.connectedResource ? ' · this deposit supplies ' + depositCopies(tile) : resource.category !== 'bonus' && tile.ownerCivId === human.id ? ' · not connected yet' : ''));
    if (tile.hasRiver) details.push('River · +1 trade with a road after Engineering');
    if (tile.hasRoad) details.push(tile.terrain === 'mountain' ? 'Supply route' : tile.hasRailroad ? 'Railroad / 1/6 move along track' : 'Road / 1/2 move');
    if (tile.ownerCivId) {
      const owner = this.state.civs.find(c => c.id === tile.ownerCivId);
      details.push((CIVS_BY_ID[owner?.templateId ?? '']?.name ?? 'Barbarians') + ' territory');
    }
    const forces = new Map<string, number>();
    let foreignUnit = false;
    if (visible) {
      for (const unit of Object.values(this.state.units)) {
        if (unit.transportId || unit.pos.x !== picked.x || unit.pos.y !== picked.y) continue;
        if (unit.ownerCivId !== human.id) foreignUnit = true;
        const owner = unitAllegiance(this.state, human.id, unit.ownerCivId);
        const unitName = UNITS_BY_ID[unit.typeId]!.name + (unit.isArmy ? ' Army' : '');
        const stance = unit.ownerCivId === human.id ? 'Yours' : owner.stance;
        const label = owner.name + ' · ' + unitName + ' · ' + stance;
        forces.set(label, (forces.get(label) ?? 0) + 1);
      }
    }
    const city = tile.ownerCityId ? this.state.cities[tile.ownerCityId] : undefined;
    const yields = tileYields(tile, human, city?.ownerCivId === human.id ? city : undefined);
    const hoveredCombat = selectedUnit && (foreignUnit || attack || (defense && defense.owner !== human.id)) ? this.combatReadout(selectedUnit.id, picked, attack) : null;
    if (attack && hoveredCombat) this.pinnedCombat = hoveredCombat;
    this.callbacks.onCombat?.(hoveredCombat ?? this.pinnedCombat, !!hoveredCombat);
    this.callbacks.onHover?.({
      x: picked.x, y: picked.y, terrain: tile.terrain, terrainName: terrainDef?.name ?? tile.terrain, ...yields,
      forces: [...forces].map(([label, count]) => count > 1 ? label + ' ×' + count : label).join('\n'),
      featureText: details.length > 0 ? details.join(' / ') : null,
    });
  }

  // ------------------------------------------------------------------ route preview

  private clearRoute() {
    this.canvas.removeAttribute('aria-description');
    for (const c of [...this.routeGroup.children]) {
      this.routeGroup.remove(c);
      if (c instanceof THREE.Mesh) c.geometry.dispose();
    }
    for (const o of this.routeLabels) o.removeFromParent();
    this.routeLabels.length = 0;
  }

  private drawRoute(unit: Unit, destinationX: number, { path, turns, attack, estimate, shot, boardShip, swap }: Route) {
    const W = this.state.map.width;
    const h = (x: number, z: number) => Math.max(this.world.field.heightAt(x, z), 0) + 0.035;
    let column = destinationX;
    const points = [unit.pos, ...path].reverse().map(step => {
      column = nearestColumn(step.x, column, W);
      return new THREE.Vector2(column + 0.5, step.y + 0.5);
    }).reverse();
    // a bowed pen line of short dashes, following the ground
    const pos: number[] = [], idx: number[] = [];
    const dash = (a: THREE.Vector2, b: THREE.Vector2) => {
      const dx = b.x - a.x, dz = b.y - a.y, len = Math.hypot(dx, dz) || 1;
      const nx = -dz / len * 0.018, nz = dx / len * 0.018;
      const base = pos.length / 3;
      pos.push(a.x + nx, h(a.x, a.y), a.y + nz, a.x - nx, h(a.x, a.y), a.y - nz, b.x + nx, h(b.x, b.y), b.y + nz, b.x - nx, h(b.x, b.y), b.y - nz);
      idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    };
    const dotMat = (name: string) => new THREE.MeshBasicMaterial({ map: this.tex[name], transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6 });
    const flat = (name: string, x: number, z: number, size: number) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2), dotMat(name));
      m.position.set(x, h(x, z) + 0.004, z);
      m.renderOrder = 6;
      m.layers.set(FX_LAYER);
      this.routeGroup.add(m);
    };
    const label = (text: string, x: number, z: number, cls: string) => {
      const obj = new CSS2DObject(el('div', cls, text));
      obj.position.set(x, h(x, z) + 0.12, z);
      obj.center.set(0.5, 1);
      this.world.root.add(obj);
      this.routeLabels.push(obj);
    };
    for (let i = 0; i < path.length; i++) {
      const a = points[i]!, b = points[i + 1]!;
      const dx = b.x - a.x, dz = b.y - a.y;
      const length = Math.hypot(dx, dz);
      const point = (t: number) => {
        const bend = 0.11 * t * (1 - t);
        return new THREE.Vector2(a.x + dx * t - dz * bend, a.y + dz * t + dx * bend);
      };
      for (let d = 0; d < length; d += 0.11) dash(point(d / length), point(Math.min(1, (d + 0.065) / length)));
      const mid = point(0.5);
      if (i + 1 < path.length && turns[i] !== turns[i + 1]) label('Turn ' + (this.state.turn + turns[i]! - 1), b.x, b.y, 'm3-path-label m3-path-stop');
      if (!shot) flat(turns[i] === 1 ? 'path_dot_turn' : 'path_dot_far', mid.x, mid.y, 0.11);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    const line = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x3a2818, transparent: true, opacity: 0.7, depthWrite: false, side: THREE.DoubleSide }));
    line.renderOrder = 5;
    line.layers.set(FX_LAYER);
    this.routeGroup.add(line);
    const dest = points[points.length - 1]!;
    const later = turns[turns.length - 1]! - 1;
    const eta = later === 0 ? 'This turn' : later === 1 ? 'Next turn' : 'In ' + later + ' turns';
    let text = boardShip ? 'Board ' + UNITS_BY_ID[boardShip.typeId]!.name : swap ? 'Swap places' :
      shot ? 'Shoot from here' : attack ? 'Attack this turn' : estimate ? eta + ' (est.)' : eta;
    if (!boardShip && !swap && !attack && !estimate && UNITS_BY_ID[unit.typeId]!.domain === 'land') {
      const from = path.at(-2) ?? unit.pos, to = path.at(-1)!;
      const terrainAt = (p: GridCoord) => this.state.map.tiles[getTileIndex(p.x, p.y, W)]!.terrain;
      if (terrainAt(to) === 'coast' && terrainAt(from) !== 'coast') text = 'Embark · ' + eta;
      if (terrainAt(from) === 'coast' && terrainAt(to) !== 'coast') text = 'Land · ' + eta;
    }
    label(text, dest.x, dest.y, 'm3-path-label');
    this.canvas.setAttribute('aria-description', text);
    flat(attack ? 'path_dest_attack' : 'path_dest_move', dest.x, dest.y, 0.3);
  }

  // ------------------------------------------------------------------ combat

  private spawnCombatFx(target: GridCoord, good: boolean, text: string) {
    const col = nearestColumn(target.x, this.controls.target.x - 0.5, this.state.map.width);
    const c = this.world.tileCenter(col, target.y);
    const node = el('div', 'm3-combat ' + (good ? 'good' : 'bad'), text);
    const obj = new CSS2DObject(node);
    obj.position.copy(c).add(new THREE.Vector3(0, 0.3, 0));
    this.world.root.add(obj);
    // a burst of dust and sparks in the 2D game's combat colours
    const colors = [0xf4d06f, 0xd97736, 0xe6d5b8, 0xc44536];
    const geo = new THREE.SphereGeometry(0.018, 6, 4);
    const bits = Array.from({ length: 14 }, (_, i) => {
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: colors[i % 4], transparent: true }));
      m.position.copy(c).add(new THREE.Vector3(0, 0.12, 0));
      m.layers.set(FX_LAYER);
      this.fx.add(m);
      const a = (i / 14) * Math.PI * 2;
      return { m, v: new THREE.Vector3(Math.cos(a) * 0.5, 0.6 + (i % 3) * 0.25, Math.sin(a) * 0.5) };
    });
    const start = performance.now();
    const tick = () => {
      const t = (performance.now() - start) / 1500;
      if (t >= 1) {
        obj.removeFromParent();
        for (const b of bits) { this.fx.remove(b.m); (b.m.material as THREE.Material).dispose(); }
        geo.dispose();
        return;
      }
      for (const b of bits) {
        b.m.position.addScaledVector(b.v, 0.016);
        b.v.y -= 0.035;
        (b.m.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 1 - t * 2.2);
      }
      obj.position.y = c.y + 0.3 + t * 0.25;
      node.style.opacity = String(t < 0.6 ? 1 : Math.max(0, 1 - (t - 0.6) / 0.4));
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  // ------------------------------------------------------------------ map chrome: banners, plates, overlays

  /** The 2D game's city nameplate: paper ribbon, enamel seal in the owner's colour, production bar. */
  private decorateCity(city: City, banner: HTMLElement, state: GameState) {
    const human = state.civs.find(c => c.isHuman) ?? state.civs[0]!;
    let loss = 0;
    if (city.ownerCivId === human.id) loss = cityOutlook(state, city).loss;
    else if (getTileVisibility(human, city.pos.x, city.pos.y, state.map.width) === 'VISIBLE' && city.loyalty < 100) loss = city.loyaltyLoss ?? 0;
    let deadline = '';
    if (this.strategic) for (const race of rivalDeadlines(state, human, true)) {
      if (!race.location || race.turn === undefined || race.location.pos.x !== city.pos.x || race.location.pos.y !== city.pos.y) continue;
      deadline = [deadline, (race.path === 'tech' ? 'Ship' : 'Bank') + ' · T' + race.turn].filter(Boolean).join(' / ');
    }
    const hosted: { ownerId: string; open: boolean }[] = [];
    if (city.isCapital) {
      for (const [dKey, pair] of Object.entries(state.diplomacy)) {
        if (!pair.branches || !dKey.split('/').includes(city.ownerCivId)) continue;
        for (const [ownerId, b] of Object.entries(pair.branches)) if (ownerId !== city.ownerCivId) hosted.push({ ownerId, open: b.status === 'open' });
      }
      hosted.sort((a, b) => a.ownerId.localeCompare(b.ownerId));
    }
    const active = city.productionQueue[0];
    const cost = active ? getProductionItemCost(active.kind, active.id, state.civs.find(c => c.id === city.ownerCivId)) : 1;
    const pct = Math.min(1, city.productionProgress / Math.max(1, cost));
    const sig = [this.strategic, deadline, hosted.map(b => b.ownerId + b.open).join(), city.ownerCivId, city.loyalty, loss, city.name, city.population, pct.toFixed(2), active?.id, city.isCapital].join('|');
    banner.hidden = city.id === this.loyaltyCityId;
    banner.classList.toggle('strategic', this.strategic);
    if (banner.dataset.sig === sig) return;
    banner.dataset.sig = sig;
    banner.replaceChildren();
    banner.style.setProperty('--civ', this.civColorFor(state, city.ownerCivId));
    if (hosted.length) {
      const row = el('div', 'm3-branches');
      for (const b of hosted) {
        const m = el('i');
        m.style.setProperty('--civ', this.civColorFor(state, b.ownerId));
        m.style.opacity = b.open ? '1' : '.65';
        row.append(m);
      }
      banner.append(row);
    }
    const ribbon = el('div', 'm3-ribbon');
    const seal = el('span', 'm3-seal');
    seal.append(el('b', '', String(city.population)));
    const name = el('span', 'm3-name', city.name);
    ribbon.append(seal, name);
    banner.append(ribbon);
    if (active && !this.strategic) {
      const bar = el('div', 'm3-progress');
      const fill = el('i');
      fill.style.width = (pct * 100).toFixed(1) + '%';
      bar.append(fill);
      banner.append(bar);
    }
    if (deadline || (loss && !this.strategic)) {
      const turns = Math.ceil(city.loyalty / loss);
      banner.append(el('div', 'm3-warn', deadline || 'Loyalty falling · ' + turns + (turns === 1 ? ' turn' : ' turns')));
    }
    if (!banner.dataset.bound) {
      banner.dataset.bound = '1';
      banner.addEventListener('click', (e) => {
        e.stopPropagation();
        const c = this.state.cities[banner.dataset.city ?? ''];
        if (!c) return;
        if (this.rallyPicking) { this.callbacks.onRally?.(c.pos); return; }
        if (this.selectedUnitId && (this.moveMode || this.reachable.has(c.pos.x + ',' + c.pos.y)) && c.ownerCivId === this.humanId) { this.issueOrderTo(c.pos); return; }
        if (this.strategic) this.panToTile(c.pos.x, c.pos.y);
        if (c.ownerCivId === this.humanId) this.callbacks.onOpenCity?.(c.id);
      });
      banner.addEventListener('pointerdown', e => e.stopPropagation());
    }
  }

  private civColorFor(state: GameState, owner: string) {
    const civ = state.civs.find(c => c.id === owner);
    return CIVS_BY_ID[civ?.templateId ?? '']?.color ?? '#a54e39';
  }

  /** Unit nameplates, one per stack, with the same wording as the 2D map. */
  private syncBadges() {
    const human = this.human;
    const selected = this.selectedUnitId ? this.state.units[this.selectedUnitId] : undefined;
    const markedId = selected?.transportId ?? selected?.id;
    const stacks = new Map<string, Unit[]>();
    for (const u of Object.values(this.state.units)) {
      if (u.transportId || !this.isVisible(u.pos.x, u.pos.y)) continue;
      const k = u.pos.x + ',' + u.pos.y;
      if (!stacks.has(k)) stacks.set(k, []);
      stacks.get(k)!.push(u);
    }
    const seen = new Set<string>();
    for (const [key, stack] of stacks) {
      stack.sort((a, b) => Number(b.id === markedId) - Number(a.id === markedId));
      const topUnit = stack[0]!;
      const foreign = topUnit.ownerCivId !== human.id;
      const allegiance = unitAllegiance(this.state, human.id, topUnit.ownerCivId);
      const active = topUnit.id === markedId;
      const city = Object.values(this.state.cities).find(c => c.pos.x === topUnit.pos.x && c.pos.y === topUnit.pos.y);
      const embarked = !!this.state.map.tiles[getTileIndex(topUnit.pos.x, topUnit.pos.y, this.state.map.width)] &&
        UNITS_BY_ID[topUnit.typeId]?.domain === 'land' && isCoastEmbarked(this.state, topUnit);
      const stackReady = !foreign && stack.some(u => awaitsOrders(u));
      const labelled = active && selected ? selected : topUnit;
      const unitName = UNITS_BY_ID[labelled.typeId]!.name;
      const garrison = city?.ownerCivId === human.id && !foreign ? city : undefined;
      const rallied = this.rallyIds.size ? stack.filter(u => this.rallyIds.has(u.id)).length : 0;
      const showName = active || ((rallied || garrison) && stack.length === 1);
      const identity = [rallied && (stack.length === 1 ? 'Rally' : 'Rally · ' + rallied + '/' + stack.length), garrison && 'Garrison', showName && unitName, labelled.isArmy && 'Army', embarked && 'Coastal passage',
        stack.length > 1 && `${stack.length} units`].filter(Boolean).join(' · ');
      const health = active || foreign || labelled.hp < labelled.maxHp ? `HP ${labelled.hp}/${labelled.maxHp}` : '';
      const status = labelled.ownerCivId === human.id ? unitStatus(labelled) : '';
      const statusText = active || status !== 'Ready' ? status : '';
      const concentration = stack.length > 1 || labelled.isArmy;
      const text = this.strategic && !active && !rallied && concentration
        ? (foreign ? allegiance.name + ' · ' : '') + (stack.length > 1 ? stack.length + ' units' : 'Army')
        : foreign
          ? [stack.length > 1 ? stack.length + ' units' : unitName + (labelled.isArmy ? ' Army' : ''), health].join(' · ')
          : [identity || unitName, [health, statusText].filter(Boolean).join(' · ')].filter(Boolean).join('\n');
      let entry = this.unitBadges.get(key);
      if (!entry) {
        const node = el('div', 'm3-plate');
        node.addEventListener('pointerdown', e => e.stopPropagation());
        node.addEventListener('click', e => {
          e.stopPropagation();
          const id = entry!.unitId, u = this.state.units[id];
          if (!u) return;
          if (e.shiftKey) {
            this.callbacks.onRallySelect?.(Object.values(this.state.units).filter(o => o.ownerCivId === this.humanId && o.pos.x === u.pos.x && o.pos.y === u.pos.y).map(o => o.id));
            return;
          }
          if (this.rallyPicking) { this.callbacks.onRally?.(u.pos); return; }
          if (u.ownerCivId !== this.humanId || this.moveMode) { if (this.selectedUnitId) this.issueOrderTo(u.pos); return; }
          const mine = Object.values(this.state.units).filter(o => o.ownerCivId === this.humanId && o.pos.x === u.pos.x && o.pos.y === u.pos.y);
          const i = mine.findIndex(o => o.id === this.selectedUnitId);
          this.callbacks.onSelectUnit?.(mine[(i + 1) % mine.length]!.id);
        });
        const obj = new CSS2DObject(node);
        obj.center.set(0.5, 1);
        this.world.root.add(obj);
        entry = { obj, unitId: topUnit.id, focus: false };
        this.unitBadges.set(key, entry);
      }
      entry.unitId = topUnit.id;
      entry.focus = active || !!rallied;
      seen.add(key);
      const node = entry.obj.element;
      node.hidden = this.strategic && !active && !concentration && !rallied;
      const tone = rallied || active || stackReady ? 'ready' : foreign ? 'foreign' : 'idle';
      const sig = text + tone + (foreign ? allegiance.name + allegiance.stance + allegiance.treaty : '');
      if (node.dataset.sig !== sig) {
        node.dataset.sig = sig;
        node.dataset.tone = tone;
        node.replaceChildren();
        if (foreign && (!this.strategic || active)) {
          const head = el('div', 'm3-plate-head' + (allegiance.treaty === 'war' ? ' war' : ''));
          const sw = el('i');
          sw.style.background = allegiance.color;
          head.append(sw, document.createTextNode(allegiance.name + ' · ' + allegiance.stance));
          node.append(head);
        }
        for (const line of text.split('\n')) node.append(el('div', 'm3-plate-line', line));
      }
    }
    for (const [key, entry] of this.unitBadges) if (!seen.has(key)) {
      entry.obj.removeFromParent();
      this.unitBadges.delete(key);
    }
  }

  /** Keep each plate over its figure (they walk), and let unfocused ones recede like the 2D labels. */
  private updateBadges() {
    const now = performance.now();
    const moving = this.isDragging || now - this.cameraMovedAt < LABEL_FADE.settleMs;
    const hovered = this.hoverPoint && this.unitAt(this.hoverPoint.x, this.hoverPoint.y);
    for (const entry of this.unitBadges.values()) {
      const g = this.world.unitObject(entry.unitId);
      const u = this.state.units[entry.unitId];
      if (!g || !u) continue;
      const naval = UNITS_BY_ID[u.typeId]?.domain !== 'land';
      entry.obj.position.set(g.position.x, g.position.y + (naval ? 0.42 : 0.34), g.position.z);
      const focused = entry.focus || (hovered && hovered.pos.x === u.pos.x && hovered.pos.y === u.pos.y);
      const node = entry.obj.element;
      const target = focused ? 1 : moving ? LABEL_FADE.moving : LABEL_FADE.rest;
      const cur = Number(node.style.opacity || 1);
      node.style.opacity = String(cur + (target - cur) * 0.25);
      node.classList.toggle('rest', !focused);
      node.style.zIndex = focused ? '3' : '1';
    }
  }

  /** Labels are drawn once, so keep each on the copy of the world nearest the camera. */
  private placeOverlayLabels() {
    const W = this.state.map.width, tx = this.controls.target.x;
    for (const o of [...this.unitBadges.values()].map(e => e.obj).concat([...this.resourceIcons.values()], this.siteLabels, this.routeLabels)) {
      const near = nearestColumn(o.position.x, tx, W);
      if (near !== o.position.x) o.position.x = near;
    }
  }

  private syncOverlays() {
    this.syncBadges();
    if (this.resourcesOn) this.syncResourceIcons();
    if (this.yieldsOn) this.syncYields();
  }

  /** Resource stamps from the 2D game's resource atlas, standing over each known deposit. */
  private syncResourceIcons() {
    const seen = new Set<string>();
    if (this.resourcesOn) {
      for (const tile of this.state.map.tiles) {
        if (getTileVisibility(this.human, tile.x, tile.y, this.state.map.width) === 'UNEXPLORED') continue;
        const def = this.revealedResource(tile);
        if (!def) continue;
        const f = this.resourceAtlas[def.id];
        if (!f) continue;
        const key = tile.x + ',' + tile.y + def.id;
        seen.add(key);
        if (this.resourceIcons.has(key)) continue;
        const node = el('div', 'm3-resource');
        node.title = def.name;
        node.style.backgroundPosition = `-${f.x * 0.36}px -${f.y * 0.36}px`;
        const obj = new CSS2DObject(node);
        obj.position.copy(this.world.tileCenter(tile.x, tile.y)).add(new THREE.Vector3(-0.28, 0.05, 0.28));
        this.world.root.add(obj);
        this.resourceIcons.set(key, obj);
      }
    }
    for (const [key, obj] of this.resourceIcons) if (!seen.has(key)) { obj.removeFromParent(); this.resourceIcons.delete(key); }
  }

  /** Yield marks laid flat on each worked-looking tile, using the HUD's food, production and trade art. */
  private syncYields() {
    for (const m of this.yieldMeshes) { m.removeFromParent(); m.geometry.dispose(); (m.material as THREE.Material).dispose(); }
    this.yieldMeshes.length = 0;
    if (!this.yieldsOn) return;
    const human = this.human;
    const kinds = [['food', 'yield_food'], ['prod', 'yield_production'], ['trade', 'yield_trade']] as const;
    const spots: THREE.Matrix4[][] = [[], [], []];
    const m = new THREE.Matrix4(), q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
    for (const tile of this.state.map.tiles) {
      if (getTileVisibility(human, tile.x, tile.y, this.state.map.width) === 'UNEXPLORED') continue;
      const city = tile.ownerCityId ? this.state.cities[tile.ownerCityId] : undefined;
      const y = tileYields(tile, human, city?.ownerCivId === human.id ? city : undefined);
      const values = [y.food, y.prod, y.trade];
      const total = values.reduce((a, b) => a + Math.min(b, 3), 0);
      let i = 0;
      values.forEach((v, k) => {
        for (let n = 0; n < Math.min(v, 3); n++, i++) {
          const x = tile.x + 0.5 + (i - (total - 1) / 2) * 0.13, z = tile.y + 0.78;
          m.compose(new THREE.Vector3(x, Math.max(this.world.field.heightAt(x, z), 0) + 0.03, z), q, new THREE.Vector3(1, 1, 1));
          spots[k]!.push(m.clone());
        }
      });
    }
    kinds.forEach(([, texName], k) => {
      const list = spots[k]!;
      if (!list.length) return;
      const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.13, 0.13),
        new THREE.MeshBasicMaterial({ map: this.tex[texName], transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -5 }), list.length);
      list.forEach((mat, i) => mesh.setMatrixAt(i, mat));
      mesh.renderOrder = 5;
      mesh.layers.set(FX_LAYER);
      mesh.frustumCulled = false;
      this.world.root.add(mesh);
      this.yieldMeshes.push(mesh);
    });
  }

  // ------------------------------------------------------------------ input (same bindings as the 2D map)

  private bindInput(): void {
    const canvas = this.canvas;
    canvas.tabIndex = 0;
    canvas.setAttribute('aria-label', 'World map');
    canvas.setAttribute('aria-describedby', 'map-keys');
    let tapStart: ScreenPoint | null = null;
    let tapButton = 0;
    let previewPointer: number | null = null;
    const localPoint = (e: MouseEvent): ScreenPoint => {
      const rect = canvas.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    };
    const slop = (e: PointerEvent) => (e.pointerType === 'touch' ? 10 : 5);
    const endPreview = () => {
      previewPointer = null;
      this.isRightPreview = false;
      this.syncMarks();
      this.clearRoute();
    };
    canvas.addEventListener('pointerleave', (event) => {
      this.hoverPoint = undefined;
      const reading = event.relatedTarget instanceof Element && event.relatedTarget.closest('#tile-readout, #combat-preview');
      this.clearHover(!reading);
    });
    canvas.addEventListener('contextmenu', e => e.preventDefault());
    canvas.addEventListener('pointerdown', (e) => {
      this.hoverPoint = undefined;
      const p = localPoint(e);
      tapStart = p;
      tapButton = e.button;
      // With a unit selected the right button previews and gives orders, as on the 2D map; otherwise it turns the camera.
      const ordering = e.button === 2 && !this.rallyPicking && !!this.selectedUnitId;
      this.controls.mouseButtons.RIGHT = (ordering ? -1 : THREE.MOUSE.ROTATE) as THREE.MOUSE;
      if (ordering) {
        previewPointer = e.pointerId;
        this.isRightPreview = true;
        this.syncMarks();
        this.updateHover(p.x, p.y);
      } else if (e.button === 0) {
        if (previewPointer !== null) endPreview();
        this.isDragging = true;
      }
    });
    canvas.addEventListener('pointermove', (e) => {
      const p = localPoint(e);
      if (previewPointer === e.pointerId) { this.hoverKey = ''; this.updateHover(p.x, p.y); return; }
      if (e.buttons) {
        if (tapStart && Math.hypot(tapStart.x - p.x, tapStart.y - p.y) > slop(e)) {
          tapStart = null;
          canvas.dataset.panning = '';
          this.clearHover();
        }
        return;
      }
      if (e.pointerType !== 'touch') {
        this.hoverPoint = p;
        this.updateHover(p.x, p.y);
      }
    });
    addEventListener('pointerup', (e) => {
      const p = localPoint(e);
      const overMap = document.elementFromPoint(e.clientX, e.clientY) === canvas;
      this.hoverKey = '';
      this.isDragging = false;
      delete canvas.dataset.panning;
      if (previewPointer === e.pointerId) {
        if (overMap && e.button === 2) this.issueOrderTo(this.pickOrderTile(p.x, p.y));
        endPreview();
        if (overMap) this.updateHover(p.x, p.y); else this.clearHover();
        return;
      }
      const tapped = overMap && tapStart && tapButton === 0 && Math.hypot(tapStart.x - p.x, tapStart.y - p.y) <= slop(e as PointerEvent);
      tapStart = null;
      if (tapped) {
        if (e.shiftKey) {
          const hit = this.unitAt(p.x, p.y);
          const tile = hit && hit.ownerCivId === this.humanId ? hit.pos : this.rallyTile(p.x, p.y);
          if (tile) this.callbacks.onRallySelect?.(Object.values(this.state.units).filter(u => u.ownerCivId === this.humanId &&
            u.pos.x === tile.x && u.pos.y === tile.y).map(u => u.id));
        } else if (this.rallyPicking) {
          const target = this.rallyTile(p.x, p.y);
          if (target) this.callbacks.onRally?.(target);
        } else if (this.moveMode && this.selectedUnitId) {
          this.issueOrderTo(this.pickOrderTile(p.x, p.y));
        } else {
          this.handleTileClick(p.x, p.y);
        }
      }
      if (overMap) {
        if (e.pointerType !== 'touch') this.hoverPoint = p;
        this.updateHover(p.x, p.y);
      }
    });
    canvas.addEventListener('wheel', (e) => {
      const p = localPoint(e);
      this.hoverPoint = p;
      this.hoverKey = '';
    }, { passive: true });
    window.addEventListener('keyup', (e) => {
      if (this.keys.delete(e.key.toLowerCase()) && document.activeElement === canvas) {
        const t = this.controls.target;
        document.getElementById('map-position')!.textContent = 'Tile ' + wrapX(Math.floor(t.x), this.state.map.width) + ', ' + Math.floor(t.z) + '. ' +
          document.getElementById('hud-terrain')!.textContent;
      }
    });
    window.addEventListener('blur', () => {
      this.keys.clear();
      endPreview();
      tapStart = null;
      this.isDragging = false;
      delete canvas.dataset.panning;
      this.hoverPoint = undefined;
      this.clearHover();
    });
    window.addEventListener('keydown', (e) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey ||
        document.querySelector('dialog[open], #stack-roster:popover-open') ||
        (e.target instanceof HTMLElement && e.target.closest('input, select, textarea, [role=combobox], [contenteditable]'))) return;
      const key = e.key.toLowerCase();
      const layer = ({ g: 'btn-grid', y: 'btn-yields', q: 'btn-resources' } as Record<string, string>)[key];
      if (layer && !e.repeat) { e.preventDefault(); document.getElementById(layer)!.click(); return; }
      if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(key)) {
        this.keys.add(key);
        this.glide = undefined;
        this.hoverPoint = canvas === document.activeElement ? { x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 } : undefined;
        e.preventDefault();
        return;
      }
      // Turn the camera a quarter step at a time.
      if (key === '[' || key === ']') {
        const off = this.camera.position.clone().sub(this.controls.target).applyAxisAngle(THREE.Object3D.DEFAULT_UP, (key === '[' ? 1 : -1) * Math.PI / 8);
        this.camera.position.copy(this.controls.target).add(off);
        e.preventDefault();
        return;
      }
      if (!e.repeat && e.shiftKey && e.key === 'Enter') { e.preventDefault(); this.callbacks.onFinishTurn?.(); return; }
      if (!e.repeat && !e.shiftKey && key === 'n') { e.preventDefault(); this.callbacks.onNextUnit?.(); return; }
      if (canvas === document.activeElement && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        const x = canvas.clientWidth / 2, y = canvas.clientHeight / 2;
        this.glide = undefined;
        this.updateHover(x, y);
        if (this.rallyPicking) {
          const target = this.rallyTile(x, y);
          if (target) this.callbacks.onRally?.(target);
        } else if (this.moveMode) this.issueOrderTo(this.pickOrderTile(x, y));
        else this.handleTileClick(x, y, true);
        return;
      }
      if (e.key === 'Escape') {
        if (this.rallyPicking || this.rallyTarget) this.callbacks.onCancelRally?.();
        endPreview();
        this.setMoveMode(false);
        return;
      }
      if (!this.rallyPicking && key === 'm' && this.selectedUnitId) { this.toggleMoveMode(); return; }
      if (!e.repeat && !e.shiftKey) {
        const shortcutId = ({ f: 'btn-fortify', r: 'btn-rest', b: 'btn-found' } as Record<string, string>)[key];
        if (shortcutId) {
          const btn = document.getElementById(shortcutId) as HTMLButtonElement | null;
          if (btn && !btn.hidden && !btn.disabled && !btn.classList.contains('hidden')) { e.preventDefault(); btn.click(); }
        }
      }
    });
  }
}

void knowsCity;
