import * as THREE from 'three';
import { shared, GLSL_NOISE } from './ink.js';
import { rng } from './noise.js';
import type { TerrainField } from './terrain.js';

/** Layer for effects that should not get a pen outline (smoke, birds, overlays). */
export const FX_LAYER = 1;

/**
 * Chimney smoke and campfire smoke: soft watercolour puffs that rise, drift
 * with the wind and fade. One draw call; every puff is animated on the GPU.
 */
export class Smoke {
  readonly points: THREE.Points;
  private geo = new THREE.BufferGeometry();

  constructor() {
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { time: shared.time, scale: { value: 900 } },
      vertexShader: /* glsl */ `
        attribute float seed; attribute float strength;
        uniform float time; uniform float scale;
        varying float vAlpha; varying float vSeed;
        void main(){
          float t = fract(time * (.09 + .03*fract(seed*7.)) + seed);
          vec3 p = position;
          // rise, widen and lean downwind (the sun-side breeze blows toward +x)
          p.y += t * .55 * strength;
          p.x += t * t * .22 + sin(t*5. + seed*40.) * .03;
          p.z += t * .06 + cos(t*4. + seed*30.) * .03;
          vec4 mv = modelViewMatrix * vec4(p, 1.);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = (.06 + t*.22) * strength * scale / -mv.z;
          vAlpha = smoothstep(.0, .1, t) * (1. - t) * (1. - t) * .7;
          vSeed = seed;
        }`,
      fragmentShader: /* glsl */ `
        varying float vAlpha; varying float vSeed;
        ${GLSL_NOISE}
        void main(){
          vec2 c = gl_PointCoord - .5;
          float r = length(c) + (vnoise(gl_PointCoord*5. + vSeed*30.) - .5) * .22;
          float a = smoothstep(.5, .28, r) * vAlpha;
          // a darker rim where the wash dried, as in the 2D smoke
          float rim = smoothstep(.2, .42, r) * smoothstep(.5, .4, r);
          vec3 col = mix(vec3(.93,.9,.84), vec3(.66,.62,.57), rim*.6 + .15);
          if (a < .01) discard;
          gl_FragColor = vec4(col, a);
          #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(this.geo, mat);
    this.points.frustumCulled = false;
    this.points.layers.set(FX_LAYER);
    this.points.renderOrder = 5;
  }

  /** emitters: world positions with a strength (1 = chimney, 1.6 = campfire). */
  set(emitters: { p: THREE.Vector3; s: number }[]) {
    const per = 7;
    const pos = new Float32Array(emitters.length * per * 3);
    const seed = new Float32Array(emitters.length * per);
    const strength = new Float32Array(emitters.length * per);
    emitters.forEach((e, i) => {
      for (let k = 0; k < per; k++) {
        const j = i * per + k;
        pos.set([e.p.x, e.p.y, e.p.z], j * 3);
        seed[j] = k / per + (i * 0.137) % 1;
        strength[j] = e.s;
      }
    });
    this.geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.geo.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
    this.geo.setAttribute('strength', new THREE.BufferAttribute(strength, 1));
  }
}

interface Flock { cx: number; cz: number; rx: number; rz: number; speed: number; phase: number; h: number; n: number }

/** Flocks of birds drawn as two pen strokes, wheeling over the land. */
export class Birds {
  readonly mesh: THREE.InstancedMesh;
  private flocks: Flock[] = [];
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private v = new THREE.Vector3();
  private s = new THREE.Vector3();

  constructor(width: number, height: number, seed: number, private field: TerrainField) {
    // two swept wings meeting at the body (x = span, y = up, z = forward); the flap scales y
    const g = new THREE.BufferGeometry();
    const w = 0.034;
    g.setAttribute('position', new THREE.Float32BufferAttribute([
      0, 0, 0.012, 0, 0, -0.01, -w * 0.5, 0.012, -0.004,
      -w * 0.5, 0.012, -0.004, 0, 0, -0.01, -w, 0.03, -0.022,
      0, 0, 0.012, w * 0.5, 0.012, -0.004, 0, 0, -0.01,
      w * 0.5, 0.012, -0.004, w, 0.03, -0.022, 0, 0, -0.01,
    ], 3));
    const mat = new THREE.MeshBasicMaterial({ color: '#5A493A', side: THREE.DoubleSide });
    const r = rng(seed * 31 + 7);
    const nFlocks = Math.max(3, Math.round(width * height / 220));
    let total = 0;
    for (let i = 0; i < nFlocks; i++) {
      const n = 4 + Math.floor(r() * 5);
      this.flocks.push({
        cx: r() * width, cz: r() * height, rx: 2 + r() * 5, rz: 1.5 + r() * 4,
        speed: (0.05 + r() * 0.05) * (r() < 0.5 ? 1 : -1), phase: r() * Math.PI * 2, h: 1.1 + r() * 0.7, n,
      });
      total += n;
    }
    this.mesh = new THREE.InstancedMesh(g, mat, total);
    this.mesh.frustumCulled = false;
    this.mesh.layers.set(FX_LAYER);
  }

  update(time: number) {
    let i = 0;
    for (const f of this.flocks) {
      const a = time * f.speed + f.phase;
      const cx = f.cx + Math.cos(a) * f.rx, cz = f.cz + Math.sin(a) * f.rz;
      // heading along the path
      const dx = -Math.sin(a) * f.rx * Math.sign(f.speed), dz = Math.cos(a) * f.rz * Math.sign(f.speed);
      const yaw = Math.atan2(dx, dz);
      const ground = Math.max(this.field.heightAt(cx, cz), 0);
      for (let k = 0; k < f.n; k++) {
        // loose V formation behind the leader
        const side = k === 0 ? 0 : (k % 2 ? 1 : -1) * Math.ceil(k / 2);
        const back = Math.abs(side) * 0.09;
        const lx = side * 0.08, lz = -back;
        const bx = cx + lx * Math.cos(yaw) + lz * Math.sin(yaw);
        const bz = cz - lx * Math.sin(yaw) + lz * Math.cos(yaw);
        const flap = Math.sin(time * 9 + k * 1.7 + f.phase * 3);
        this.q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, yaw);
        this.v.set(bx, ground + f.h + Math.sin(time * 0.8 + k) * 0.04, bz);
        this.s.set(1, flap * 1.4, 1);
        this.m.compose(this.v, this.q, this.s);
        this.mesh.setMatrixAt(i++, this.m);
      }
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
