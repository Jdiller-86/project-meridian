/** Model review table: ?gallery=<name prefix>[&az=..&el=..&dist=..]. Used for before/after renders. */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { InkPass, shared } from './ink.js';
import { MODEL_NAMES, ModelLib } from './models.js';

const BASE = import.meta.env.BASE_URL;
const params = new URLSearchParams(location.search);
const canvas = document.createElement('canvas');
document.body.style.margin = '0';
document.body.style.overflow = 'hidden';
document.body.append(canvas);
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
const scene = new THREE.Scene();
scene.background = new THREE.Color('#E7DAC0');
const camera = new THREE.PerspectiveCamera(30, 1, 0.05, 100);
const ink = new InkPass(renderer);
const controls = new OrbitControls(camera, canvas);
scene.add(new THREE.HemisphereLight('#FFF6E4', '#8A7458', 1.5));
const sun = new THREE.DirectionalLight('#FFF1D8', 2.4);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0004;
Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6, near: 1, far: 30 });
scene.add(sun, sun.target);

function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  canvas.style.width = innerWidth + 'px';
  canvas.style.height = innerHeight + 'px';
  ink.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

const loader = new THREE.TextureLoader();
const tex = async (n: string) => {
  const t = await loader.loadAsync(BASE + '3d/textures/' + n);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
};

async function boot() {
  const lib = new ModelLib();
  const [paper, hatch] = await Promise.all([tex('paper.png'), tex('hatch.png'), lib.load(BASE + '3d/'), params.has('old') ? null : lib.loadHeroes(BASE + '3d/')]);
  shared.tPaper.value = paper;
  shared.tHatch.value = hatch;
  shared.revealAll.value = 1;
  const prefix = params.get('gallery') || 'unit_';
  const names = MODEL_NAMES.filter(n => n.startsWith(prefix));
  const cols = Math.ceil(Math.sqrt(names.length));
  const gap = Number(params.get('gap') ?? 0.75);
  const table = new THREE.Mesh(new THREE.PlaneGeometry(60, 60).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ color: '#5A493A', opacity: 0.18 }));
  table.receiveShadow = true;
  scene.add(table);
  const civ = new THREE.Color(params.get('civ') ?? '#357db9');
  const mixers: THREE.AnimationMixer[] = [];
  names.forEach((n, i) => {
    const g = lib.create(n, civ);
    g.position.set((i % cols) * gap, 0, Math.floor(i / cols) * gap);
    g.rotation.y = -3 * Math.PI / 4;
    scene.add(g);
    const m = lib.animate(g, params.get('clip') ?? 'idle');
    if (m) mixers.push(m);
  });
  const c = (cols - 1) * gap / 2;
  const rows = Math.ceil(names.length / cols);
  const cz = (rows - 1) * gap / 2;
  const dist = Number(params.get('dist') ?? Math.max(2.2, cols * gap * 1.6));
  const az = Number(params.get('az') ?? 45) * Math.PI / 180, el = Number(params.get('el') ?? 30) * Math.PI / 180;
  const ty = Number(params.get('ty') ?? 0.15);
  controls.target.set(c, ty, cz);
  camera.position.set(c + Math.sin(az) * Math.cos(el) * dist, ty + Math.sin(el) * dist, cz + Math.cos(az) * Math.cos(el) * dist);
  sun.position.set(c - 5, 9, cz - 3);
  sun.target.position.set(c, 0, cz);
  ink.enabled = !params.has('noink');
  const clock = new THREE.Timer();
  const step = Number(params.get('step') ?? 0);
  let t = 0;
  const frame = () => {
    clock.update();
    const dt = step || Math.min(clock.getDelta(), 0.05);
    t += dt;
    shared.time.value = t;
    for (const m of mixers) m.update(dt);
    controls.update();
    ink.render(scene, camera);
    if (!step) requestAnimationFrame(frame);
  };
  (window as unknown as { gallery: unknown }).gallery = { tick: (n = 1) => { for (let i = 0; i < n; i++) frame(); } };
  frame();
  document.body.dataset.ready = '1';
}
void boot();
