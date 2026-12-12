import * as THREE from 'three';
import { MapControls } from 'three/examples/jsm/controls/MapControls.js';
import { CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import {
  DEFAULT_STARTING_FORCES, applyCommand, createSoloCampaign, findPath, isEliminated, runAiTurn,
  type GameCommand, type GameState, type Unit,
} from '@meridian/sim-core';
import { CIVS_BY_ID, UNITS_BY_ID } from '@meridian/content';
import { InkPass, shared } from './ink.js';
import { MODEL_NAMES, ModelLib } from './models.js';
import { World } from './world.js';
import { Birds } from './ambient.js';
import './style.css';

const BASE = import.meta.env.BASE_URL;
const params = new URLSearchParams(location.search);
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// ---------------------------------------------------------------- renderer
const canvas = $('scene') as unknown as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: params.has('capture') });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
const labels = new CSS2DRenderer({ element: $('labels') });
const scene = new THREE.Scene();
scene.background = new THREE.Color('#E7DAC0');
const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100);
const ink = new InkPass(renderer);

const hemi = new THREE.HemisphereLight('#FFF6E4', '#8A7458', 1.5);
const sun = new THREE.DirectionalLight('#FFF1D8', 2.4);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.01;
const sc = sun.shadow.camera;
sc.left = -11; sc.right = 11; sc.top = 11; sc.bottom = -11; sc.near = 1; sc.far = 40;
scene.add(hemi, sun, sun.target);

const controls = new MapControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.12;
controls.minDistance = 2.2;
controls.maxDistance = 26;
controls.minPolarAngle = 0.35;
controls.maxPolarAngle = 1.12;
controls.screenSpacePanning = false;

function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  labels.setSize(w, h);
  ink.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

// ---------------------------------------------------------------- textures
const loader = new THREE.TextureLoader();
async function tex(name: string, srgb: boolean) {
  const t = await loader.loadAsync(`${BASE}textures/${name}`);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 8;
  return t;
}

// ---------------------------------------------------------------- game
let state: GameState;
let world: World;
let birds: Birds | undefined;
let selected: string | null = null;
let busy = false;
let autoplaying = false;
const status = $('status');

function human() { return state.civs.find(c => c.isHuman)!; }

function toast(msg: string) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout((t as any)._h);
  (t as any)._h = setTimeout(() => t.classList.remove('show'), 2600);
}

function apply(cmd: GameCommand): boolean {
  const r = applyCommand(state, cmd);
  const rej = r.events.find(e => e.type === 'COMMAND_REJECTED') as { reason?: string } | undefined;
  if (rej) { toast(rej.reason ?? 'Order refused'); return false; }
  state = r.nextState;
  world.sync(state);
  updateHud();
  return true;
}

/** Cities and research follow the AI steward's choices, so the prototype focuses on the map. */
function stewardCourt() {
  const keep = new Set(['SET_PRODUCTION', 'QUEUE_PRODUCTION', 'SELECT_TECH', 'ADOPT_GOVERNMENT', 'ACKNOWLEDGE_ERA', 'DEFER_GOVERNMENT', 'IMPROVE_TILE']);
  const orders: GameCommand[] = [];
  runAiTurn(state, undefined, { peaceful: true, onIssue: (cmd) => { if (keep.has(cmd.type)) orders.push(cmd); } });
  for (const cmd of orders) {
    const r = applyCommand(state, cmd);
    if (!r.events.some(e => e.type === 'COMMAND_REJECTED')) state = r.nextState;
  }
}

const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

async function endTurn(autoplayHuman = false) {
  if (busy || state.winner) return;
  busy = true;
  document.body.classList.add('busy');
  try {
    const me = human();
    if (autoplayHuman) {
      state = runAiTurn(state).nextState;
    } else {
      stewardCourt();
      const r = applyCommand(state, { type: 'END_TURN', civId: me.id });
      const rej = r.events.find(e => e.type === 'COMMAND_REJECTED') as { reason?: string } | undefined;
      if (rej) { toast(rej.reason ?? 'Cannot end turn'); return; }
      state = r.nextState;
    }
    while (!state.winner && !isEliminated(state, human()) && !state.civs[state.activeCivIndex]!.isHuman) {
      const active = state.civs[state.activeCivIndex]!;
      status.textContent = 'Rival turns… ' + (CIVS_BY_ID[active.templateId]?.name ?? 'Barbarians');
      state = runAiTurn(state).nextState;
      if (!autoplaying) { world.sync(state); await wait(30); }
    }
    if (!autoplaying) { world.sync(state); updateHud(); }
    if (selected && !state.units[selected]) select(null);
  } finally {
    busy = false;
    document.body.classList.remove('busy');
    status.textContent = '';
  }
}

async function autoplay(turns: number) {
  autoplaying = true;
  try {
    for (let i = 0; i < turns && !state.winner; i++) {
      status.textContent = `Autoplay: turn ${state.turn}`;
      await endTurn(true);
      await wait(0);
    }
  } finally {
    autoplaying = false;
    world.sync(state);
    updateHud();
  }
}

function updateHud() {
  const me = human();
  $('turn').textContent = String(state.turn);
  $('gold').textContent = String(Math.floor(me.gold));
  $('civ').textContent = CIVS_BY_ID[me.templateId]?.name ?? me.id;
  $('civ').style.setProperty('--civ', CIVS_BY_ID[me.templateId]?.color ?? '#b53228');
  renderSelection();
}

function select(unitId: string | null) {
  selected = unitId;
  renderSelection();
}

function renderSelection() {
  const panel = $('selection');
  const u = selected ? state.units[selected] : undefined;
  if (!u) {
    panel.classList.add('hidden');
    world.selectionRing.visible = false;
    return;
  }
  const def = UNITS_BY_ID[u.typeId];
  const owner = state.civs.find(c => c.id === u.ownerCivId);
  const mine = owner?.isHuman;
  panel.classList.remove('hidden');
  panel.innerHTML = `
    <div class="sel-title">${def?.name ?? u.typeId}${u.isArmy ? ' Army' : ''}</div>
    <div class="sel-sub">${CIVS_BY_ID[owner?.templateId ?? '']?.name ?? 'Barbarians'} · HP ${u.hp}/${u.maxHp} · Moves ${u.movesLeft}</div>
    ${mine ? `<div class="sel-actions">
      ${def?.canFoundCity ? '<button data-act="found">Found city</button>' : ''}
      <button data-act="fortify">Fortify</button>
      <button data-act="skip">Skip</button>
    </div><div class="sel-hint">Right-click (or tap a tile) to move</div>` : ''}`;
  panel.querySelectorAll<HTMLButtonElement>('button').forEach(b => b.onclick = () => {
    if (!selected) return;
    if (b.dataset.act === 'found') { if (apply({ type: 'FOUND_CITY', settlerId: selected })) select(null); }
    if (b.dataset.act === 'fortify') apply({ type: 'FORTIFY_UNIT', unitId: selected });
    if (b.dataset.act === 'skip') { apply({ type: 'SKIP_UNIT_TURN', unitId: selected }); nextUnit(); }
  });
}

function nextUnit() {
  const me = human();
  const mine = Object.values(state.units).filter((u: Unit) => u.ownerCivId === me.id && u.movesLeft > 0 && !u.fortified && !u.transportId);
  const i = mine.findIndex(u => u.id === selected);
  const next = mine[(i + 1) % Math.max(1, mine.length)];
  if (next) { select(next.id); focusTile(next.pos.x, next.pos.y); }
}

function focusTile(x: number, y: number, distance?: number) {
  const p = world.tileCenter(x, y);
  const off = camera.position.clone().sub(controls.target);
  if (distance) off.setLength(distance);
  controls.target.copy(p);
  camera.position.copy(p).add(off);
}

// ---------------------------------------------------------------- picking
const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
function pickTile(ev: PointerEvent | MouseEvent) {
  ndc.set((ev.clientX / innerWidth) * 2 - 1, -(ev.clientY / innerHeight) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  // the world wraps: test each copy that is on screen
  let best: THREE.Intersection | undefined, bestOff = 0;
  for (const o of ink.offsets) {
    world.root.position.x = o;
    world.root.updateMatrixWorld(true);
    const h = ray.intersectObject(world.terrainMesh, false)[0];
    if (h && (!best || h.distance < best.distance)) { best = h; bestOff = o; }
  }
  world.root.position.x = 0;
  world.root.updateMatrixWorld(true);
  if (!best) return null;
  const x = Math.floor(best.point.x - bestOff), y = Math.floor(best.point.z);
  if (x < 0 || y < 0 || x >= state.map.width || y >= state.map.height) return null;
  return { x, y };
}

let downAt = { x: 0, y: 0 };
renderer.domElement.addEventListener('pointerdown', e => { downAt = { x: e.clientX, y: e.clientY }; });
renderer.domElement.addEventListener('pointerup', e => {
  if (Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 5 || busy) return;
  const t = pickTile(e);
  if (!t) return;
  const me = human();
  const here = Object.values(state.units).filter(u => u.pos.x === t.x && u.pos.y === t.y && !u.transportId);
  const mineHere = here.filter(u => u.ownerCivId === me.id);
  const sel = selected ? state.units[selected] : undefined;
  const wantsMove = e.button === 2 || (sel && sel.ownerCivId === me.id && !mineHere.length);
  if (wantsMove && sel && sel.ownerCivId === me.id) {
    const enemy = here.find(u => u.ownerCivId !== me.id);
    if (enemy && Math.max(Math.abs(enemy.pos.x - sel.pos.x), Math.abs(enemy.pos.y - sel.pos.y)) <= 1) {
      apply({ type: 'ATTACK_TILE', attackerId: sel.id, target: t });
      return;
    }
    const path = findPath(state, sel.id, t, me);
    if (!path) { toast('No route there'); return; }
    apply({ type: 'MOVE_UNIT', unitId: sel.id, path: path.path });
    return;
  }
  if (here.length) {
    const cycle = here.findIndex(u => u.id === selected);
    select(here[(cycle + 1) % here.length]!.id);
  } else {
    select(null);
    const city = Object.values(state.cities).find(c => c.pos.x === t.x && c.pos.y === t.y);
    if (city) toast(`${city.name} · population ${city.population}`);
  }
});
renderer.domElement.addEventListener('contextmenu', e => e.preventDefault());
renderer.domElement.addEventListener('pointermove', e => {
  if (!world) return;
  const t = pickTile(e);
  world.hoverRing.visible = !!t;
  if (!t) return;
  const pts = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([dx, dz]) => {
    const x = t.x + dx!, z = t.y + dz!;
    return new THREE.Vector3(x, Math.max(world.field.heightAt(x, z), 0) + 0.03, z);
  });
  world.hoverRing.geometry.setFromPoints(pts);
  const tile = state.map.tiles[t.y * state.map.width + t.x]!;
  $('tileinfo').textContent = `(${t.x}, ${t.y}) ${tile.terrain}${tile.resource ? ' · ' + tile.resource.replace('_', ' ') : ''}${tile.improvement ? ' · ' + tile.improvement.replace('_', ' ') : ''}${tile.hasRiver ? ' · river' : ''}`;
});

addEventListener('keydown', e => {
  if (e.key === 'Enter') void endTurn();
  if (e.key === 'n' || e.key === 'Tab') { e.preventDefault(); nextUnit(); }
});

// ---------------------------------------------------------------- loop
const clock = new THREE.Timer();
// ?step=0.033 runs on a fixed clock driven by meridian3d.tick(), for recording smooth clips
const fixedStep = Number(params.get('step') ?? 0);
const orbit = Number(params.get('orbit') ?? 0) * Math.PI / 180;
let fixedTime = 0;
function frame() {
  clock.update();
  const dt = fixedStep || Math.min(clock.getDelta(), 0.05);
  const time = fixedStep ? (fixedTime += fixedStep) : clock.getElapsed();
  shared.time.value = time;
  if (orbit) {
    // slow turntable around the target, for showcase clips
    const off = camera.position.clone().sub(controls.target).applyAxisAngle(THREE.Object3D.DEFAULT_UP, orbit * dt);
    camera.position.copy(controls.target).add(off);
  }
  controls.update();
  // keep the shadow frustum centred on what the player is looking at
  const t = controls.target;
  if (world && state) {
    // wrap the camera east-west and draw the neighbouring copy of the world near the seam
    const W = state.map.width;
    if (t.x < 0 || t.x >= W) {
      const shift = t.x < 0 ? W : -W;
      t.x += shift;
      camera.position.x += shift;
    }
    const reach = camera.position.distanceTo(t) * 1.6 + 4;
    ink.offsets = [0];
    if (t.x - reach < 0) ink.offsets.push(-W);
    if (t.x + reach > W) ink.offsets.push(W);
    world.placeLabels(t.x, W);
  }
  sun.position.set(t.x - 7, t.y + 12, t.z - 4);
  sun.target.position.copy(t);
  if (world) {
    world.update(dt, time);
    birds?.update(time);
    const u = selected ? world.unitObject(selected) : undefined;
    world.selectionRing.visible = !!u;
    if (u) world.selectionRing.position.set(u.position.x, u.position.y + 0.02, u.position.z);
  }
  // skip drawing while the AI fast-forwards, so turns run at full speed
  if (!autoplaying || Math.floor(time * 2) !== Math.floor((time - dt) * 2)) {
    ink.render(scene, camera);
    labels.render(scene, camera);
  }
  if (!fixedStep) requestAnimationFrame(frame);
}

async function start(developed: number) {
  $('start').classList.add('hidden');
  const seed = Number(params.get('seed') ?? 2026);
  const w = Number(params.get('w') ?? 44), h = Number(params.get('h') ?? 28);
  state = createSoloCampaign(seed, w, h, 5, params.get('civ') ?? 'greece', 'Prince',
    { worldType: 'Continents', startingForces: DEFAULT_STARTING_FORCES });
  world.init(state);
  birds = new Birds(state.map.width, state.map.height, state.seed, world.field);
  world.root.add(birds.mesh);
  world.observerId = human().id;
  world.sync(state);
  updateHud();
  const me = human();
  const first = Object.values(state.units).find(u => u.ownerCivId === me.id);
  if (first) setView(first.pos.x, first.pos.y, 9, 40, 45);
  if (developed > 0) await autoplay(developed);
  const cap = Object.values(state.cities).find(c => c.ownerCivId === me.id);
  if (cap && developed > 0) setView(cap.pos.x, cap.pos.y, 10, 40, 45);
  const fc = params.get('focusCity');
  const fcity = fc && Object.values(state.cities).find(c => c.name.toLowerCase() === fc.toLowerCase());
  if (fcity) setView(fcity.pos.x, fcity.pos.y, Number(params.get('dist') ?? 7), Number(params.get('az') ?? 45), Number(params.get('el') ?? 42));
  if (params.has('reveal')) { shared.revealAll.value = 1; world.sync(state); }
  if (params.has('cam')) {
    const [x, y, d, az, el] = params.get('cam')!.split(',').map(Number);
    setView(x!, y!, d!, az!, el!);
  }
  document.body.dataset.ready = '1';
}

function setView(x: number, y: number, dist: number, azimuthDeg: number, elevationDeg: number) {
  const target = world.tileCenter(x, y);
  const az = azimuthDeg * Math.PI / 180, el = elevationDeg * Math.PI / 180;
  controls.target.copy(target);
  camera.position.set(target.x + Math.sin(az) * Math.cos(el) * dist, target.y + Math.sin(el) * dist, target.z + Math.cos(az) * Math.cos(el) * dist);
  controls.update();
}
(window as any).meridian3d = { setView, get state() { return state; }, autoplay, endTurn, tick(n = 1) { for (let i = 0; i < n; i++) frame(); } };

/** Debug view: every model whose name starts with a prefix, laid out on a paper table. */
function showGallery(lib: ModelLib, prefix: string) {
  $('start').classList.add('hidden');
  const names = MODEL_NAMES.filter(n => n.startsWith(prefix));
  const cols = Math.ceil(Math.sqrt(names.length));
  const table = new THREE.Mesh(new THREE.PlaneGeometry(40, 40).rotateX(-Math.PI / 2),
    new THREE.MeshLambertMaterial({ color: '#B9A35E' }));
  table.receiveShadow = true;
  scene.add(table);
  const civ = new THREE.Color('#357db9');
  names.forEach((n, i) => {
    const g = lib.create(n, civ);
    g.position.set((i % cols) * 0.75, 0, Math.floor(i / cols) * 0.75);
    g.rotation.y = -3 * Math.PI / 4;
    scene.add(g);
  });
  shared.revealAll.value = 1;
  const c = (cols - 1) * 0.375;
  controls.target.set(c, 0, c);
  camera.position.set(c + 3.2, 3.4, c + 3.2);
  document.body.dataset.ready = '1';
}

async function boot() {
  status.textContent = 'Loading models…';
  const lib = new ModelLib();
  const [atlas, paper, hatch] = await Promise.all([
    tex('terrain.webp', true), tex('paper.png', false), tex('hatch.png', false),
    lib.load(BASE, (d, n) => { status.textContent = `Loading models ${d}/${n}`; }),
  ]);
  shared.tPaper.value = paper;
  shared.tHatch.value = hatch;
  world = new World(lib, atlas);
  scene.add(world.root);
  ink.wrapRoot = world.root;
  camera.position.set(30, 9, 30);
  controls.target.set(22, 0, 14);
  status.textContent = '';
  requestAnimationFrame(frame);
  $('btn-new').onclick = () => void start(0);
  $('btn-developed').onclick = () => void start(70);
  $('btn-end').onclick = () => void endTurn();
  $('btn-next').onclick = () => nextUnit();
  $('btn-auto').onclick = () => void autoplay(10);
  $('btn-reveal').onclick = () => { shared.revealAll.value = shared.revealAll.value ? 0 : 1; world.sync(state); };
  $('btn-ink').onclick = () => { ink.enabled = !ink.enabled; };
  if (params.has('turns')) void start(Number(params.get('turns')));
  if (params.has('gallery')) showGallery(lib, params.get('gallery') || 'unit_');
}

void boot().catch(e => { console.error(e); status.textContent = 'Could not start: ' + (e as Error).message; });
