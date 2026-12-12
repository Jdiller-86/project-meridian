import * as THREE from 'three';
import { RIVER_EDGES, type GameState, type Tile, type TerrainType } from '@meridian/sim-core';
import { hash2, periodic } from './noise.js';
import { GLSL_FOG, GLSL_MARKS, GLSL_NOISE, inkify, shared } from './ink.js';

/** Same order as the atlas painted by tools/make_textures.py. */
export const TERRAIN_INDEX: Record<TerrainType, number> = {
  grassland: 0, plains: 1, forest: 2, hills: 3, desert: 4, tundra: 5, mountain: 6, coast: 7, ocean: 8,
};

const BASE_HEIGHT: Record<TerrainType, number> = {
  ocean: -0.44, coast: -0.17, grassland: 0.05, plains: 0.05, desert: 0.045, tundra: 0.06,
  forest: 0.075, hills: 0.2, mountain: 0.36,
};

/** Vertices per tile edge. 8 keeps rivers and ridges smooth without a huge mesh. */
const RES = 8;
export const RIVER_DEPTH = -0.07;

export interface TerrainField {
  width: number;
  height: number;
  /** Ground height at a world position (tile units, x right, z down the map). */
  heightAt(x: number, z: number): number;
  normalAt(x: number, z: number): THREE.Vector3;
  isRiverNear(x: number, z: number, r: number): boolean;
}

interface Segment { ax: number; az: number; bx: number; bz: number }

/**
 * One continuous heightfield for the whole map. Tile heights are blended with a
 * Gaussian so land flows from plain to hill to peak without steps; hills and
 * mountains add noise relief and jittered peaks; rivers cut wandering channels
 * along the tile edges the simulation records.
 */
export function buildHeightField(state: GameState): { field: TerrainField; heights: Float32Array; gw: number; gh: number } {
  const { width, height, tiles } = state.map;
  const seed = state.seed | 0;
  const P = periodic(width);
  const wrapX = (x: number) => ((x % width) + width) % width;
  const tileAt = (x: number, y: number): Tile | undefined => {
    if (y < 0 || y >= height) return undefined;
    const wx = ((x % width) + width) % width;
    return tiles[y * width + wx];
  };
  const terrainAt = (x: number, y: number): TerrainType => {
    const t = tileAt(x, Math.min(height - 1, Math.max(0, y)));
    return t ? t.terrain : 'ocean';
  };

  // River segments along tile edges, bucketed per tile for fast distance queries.
  const segs: Segment[][] = Array.from({ length: width * height }, () => []);
  const addSeg = (s: Segment) => {
    const cx = Math.floor((s.ax + s.bx) / 2), cz = Math.floor((s.az + s.bz) / 2);
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const x = cx + dx, y = cz + dy;
      if (y < 0 || y >= height) continue;
      // store with the x shift that brings the segment next to this bucket across the seam
      const shift = x < 0 ? width : x >= width ? -width : 0;
      segs[y * width + wrapX(x)]!.push(shift ? { ax: s.ax + shift, az: s.az, bx: s.bx + shift, bz: s.bz } : s);
    }
  };
  // riverEdges marks the exits a river takes from this tile's centre to its neighbours.
  for (const t of tiles) {
    if (!t.hasRiver || !t.riverEdges) continue;
    for (const [dx, dy, bit] of RIVER_EDGES) {
      if (!(t.riverEdges & bit)) continue;
      addSeg({ ax: t.x + 0.5, az: t.y + 0.5, bx: t.x + dx + 0.5, bz: t.y + dy + 0.5 });
    }
  }
  const riverDist = (x: number, z: number): number => {
    // meander: bend the query point with slow noise so straight edges become rivers
    x = wrapX(x);
    const mx = x + (P.noise(x, z, 1.7, seed + 3) - 0.5) * 0.26;
    const mz = z + (P.noise(x, z + 9, 1.7, seed + 4) - 0.5) * 0.26;
    const tx = wrapX(Math.floor(mx)), tz = Math.floor(mz);
    if (tz < 0 || tz >= height) return 9;
    let best = 9;
    for (const s of segs[tz * width + tx]!) {
      const vx = s.bx - s.ax, vz = s.bz - s.az;
      const t = Math.max(0, Math.min(1, ((mx - s.ax) * vx + (mz - s.az) * vz) / (vx * vx + vz * vz)));
      let dx = mx - (s.ax + vx * t);
      if (dx > width / 2) dx -= width; else if (dx < -width / 2) dx += width;
      const dz = mz - (s.az + vz * t);
      best = Math.min(best, Math.hypot(dx, dz));
    }
    return best;
  };

  // Peaks: one or two per mountain tile, jittered so ranges do not look gridded.
  interface Peak { x: number; z: number; h: number; r: number }
  const peaks: Peak[][] = Array.from({ length: width * height }, () => []);
  for (const t of tiles) {
    if (t.terrain !== 'mountain' && t.terrain !== 'hills') continue;
    const n = t.terrain === 'mountain' ? 2 : 1;
    for (let i = 0; i < n; i++) {
      const p: Peak = {
        x: t.x + 0.25 + hash2(t.x, t.y, seed + i * 7) * 0.5,
        z: t.y + 0.25 + hash2(t.x, t.y, seed + 99 + i * 7) * 0.5,
        h: t.terrain === 'mountain' ? (i === 0 ? 0.8 : 0.5) + hash2(t.x, t.y, seed + 5 + i) * 0.45 : 0.1 + hash2(t.x, t.y, seed + 8) * 0.06,
        r: t.terrain === 'mountain' ? 0.6 + hash2(t.y, t.x, seed + i) * 0.25 : 0.55,
      };
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const x = t.x + dx, y = t.y + dy;
        if (y < 0 || y >= height) continue;
        const shift = x < 0 ? width : x >= width ? -width : 0;
        peaks[y * width + wrapX(x)]!.push(shift ? { ...p, x: p.x + shift } : p);
      }
    }
  }

  const sigma2 = 2 * 0.42 * 0.42;
  const rawHeight = (x: number, z: number): number => {
    x = wrapX(x);
    const cx = Math.floor(x), cz = Math.floor(z);
    let sum = 0, wsum = 0, mount = 0, hill = 0, water = 0;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const tx = cx + dx, ty = cz + dy;
      const d2 = (x - tx - 0.5) ** 2 + (z - ty - 0.5) ** 2;
      const w = Math.exp(-d2 / sigma2);
      const terr = terrainAt(tx, ty);
      sum += BASE_HEIGHT[terr] * w;
      wsum += w;
      if (terr === 'mountain') mount += w;
      if (terr === 'hills') hill += w;
      if (terr === 'ocean' || terr === 'coast') water += w;
    }
    mount /= wsum; hill /= wsum; water /= wsum;
    let h = sum / wsum;
    // gentle swell everywhere, rolling relief on hills, crags on mountains
    h += (P.fbm(x, z, 0.9, 3, seed) - 0.5) * 0.05 * (1 - water);
    h += (P.fbm(x, z, 2.4, 3, seed + 1) - 0.5) * 0.12 * hill;
    const ix = wrapX(cx), iz = Math.min(height - 1, Math.max(0, cz));
    let peak = 0;
    for (const p of peaks[iz * width + ix] ?? []) {
      const d = Math.hypot(x - p.x, z - p.z) / p.r;
      if (d < 1) peak = Math.max(peak, p.h * Math.pow(1 - d, 1.5) * (0.75 + 0.5 * P.ridged(x, z, 2.2, 3, seed + 2)));
    }
    h += peak;
    h += (P.ridged(x, z, 3.1, 3, seed + 6) - 0.4) * 0.14 * mount;
    // beaches: flatten the band just above the waterline
    if (h > -0.02 && h < 0.05) h = h * 0.6 + 0.012;
    // river channels
    const rd = riverDist(x, z);
    if (rd < 0.2) {
      const k = 1 - Math.min(1, Math.max(0, (rd - 0.06) / (0.2 - 0.06)));
      const s = k * k * (3 - 2 * k);
      h = h + (Math.min(h, RIVER_DEPTH) - h) * s;
    }
    return h;
  };

  const gw = width * RES + 1, gh = height * RES + 1;
  const heights = new Float32Array(gw * gh);
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) heights[j * gw + i] = rawHeight(i / RES, j / RES);

  const heightAt = (x: number, z: number): number => {
    const fx = Math.min(gw - 1.001, Math.max(0, x * RES)), fz = Math.min(gh - 1.001, Math.max(0, z * RES));
    const i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j;
    const a = heights[j * gw + i]!, b = heights[j * gw + i + 1]!;
    const c = heights[(j + 1) * gw + i]!, d = heights[(j + 1) * gw + i + 1]!;
    return (a + (b - a) * tx) * (1 - tz) + (c + (d - c) * tx) * tz;
  };
  const normalAt = (x: number, z: number) => {
    const e = 0.5 / RES;
    return new THREE.Vector3(heightAt(x - e, z) - heightAt(x + e, z), 2 * e, heightAt(x, z - e) - heightAt(x, z + e)).normalize();
  };
  return {
    heights, gw, gh,
    field: { width, height, heightAt, normalAt, isRiverNear: (x, z, r) => riverDist(x, z) < r },
  };
}

/** Per-tile data the terrain shader reads: terrain id and owner. */
export function tileTexture(state: GameState, civIndex: Map<string, number>): THREE.DataTexture {
  const { width, height, tiles } = state.map;
  const data = new Uint8Array(width * height * 4);
  for (const t of tiles) {
    const i = (t.y * width + t.x) * 4;
    data[i] = TERRAIN_INDEX[t.terrain];
    data[i + 1] = t.ownerCivId ? (civIndex.get(t.ownerCivId) ?? 0) + 1 : 0;
    data[i + 2] = t.hasRoad ? 255 : 0;
    data[i + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  tex.magFilter = tex.minFilter = THREE.NearestFilter;
  tex.wrapS = THREE.RepeatWrapping; // the map wraps east to west
  tex.needsUpdate = true;
  return tex;
}

const terrainDecl = /* glsl */ `
uniform sampler2D tAtlas; uniform sampler2D tTiles; uniform sampler2D tCivColors;
uniform sampler2D tMarks; uniform float gridOn;
${GLSL_MARKS}
// wrap inside one atlas cell; pass the unwrapped gradients so mip level stays smooth across the seam
vec3 atlas(float id, vec2 p){
  vec2 cell = vec2(mod(id, 3.), floor(id/3.));
  vec2 uv = (cell + fract(p)*.98 + .01) / 3.;
  vec2 dx = dFdx(p) * .98 / 3., dy = dFdy(p) * .98 / 3.;
  return textureGrad(tAtlas, vec2(uv.x, 1.-uv.y), vec2(dx.x, -dx.y), vec2(dy.x, -dy.y)).rgb;
}
float terrainId(vec2 g){ return floor(texture2D(tTiles, g/mapSize).r*255.+.5); }
`;

const terrainDiffuse = /* glsl */ `
{
  vec2 g = vWorldP.xz;
  // wobble the tile lookup so washes meet along hand-drawn, irregular edges
  vec2 jit = (vec2(fbm2(g*1.6), fbm2(g*1.6+19.)) - .5) * .55 + (vec2(vnoise(g*7.), vnoise(g*7.+3.)) - .5)*.12;
  float id = terrainId(g + jit);
  vec2 tp = g * .3;
  // two scales of the same wash hide the repeat
  vec3 c = mix(atlas(id, tp), atlas(id, tp*.37 + vec2(.31,.67)), .38);
  // where two washes meet, a darker line of pooled pigment
  float id2 = terrainId(g + jit + vec2(.05,.035));
  if (id2 != id) c *= .86;
  float slope = 1. - clamp(vNormalW.y, 0., 1.);
  float y = vWorldP.y;
  // bare rock on steep ground, paper-white snow on the high summits
  c = mix(c, atlas(6., tp*1.3), smoothstep(.28, .5, slope) * (1. - step(y, .0)));
  float snow = smoothstep(.88, 1.0, y + (vnoise(g*4.)-.5)*.16) * smoothstep(.35, .7, vNormalW.y + .15);
  // snow lies in streaks down the gullies, with rock showing between
  snow *= smoothstep(.25, .6, vnoise(vec2(g.x*9. + g.y*3., y*26.)) + snow*.5);
  c = mix(c, vec3(.93,.91,.87), snow*.92);
  // sand at the waterline, wet sand just under it
  float beach = smoothstep(.055, .02, y) * smoothstep(-.06, .0, y) * (1. - smoothstep(.2, .4, slope));
  c = mix(c, atlas(4., tp) * vec3(1.02,1.,.96), beach * .8);
  // underwater shelf colour (seen through the water)
  c = mix(c, atlas(7., tp)*.9, smoothstep(-.02, -.12, y));
  // territory wash in the owner's colour
  vec4 t = texture2D(tTiles, g/mapSize);
  float owner = floor(t.g*255.+.5);
  if (owner > .5) {
    vec3 civ = texture2D(tCivColors, vec2((owner-.5)/8., .5)).rgb;
    c = mix(c, civ, .13);
  }
  c = applyMarks(c, g);
  diffuseColor.rgb = c;
}
`;

export function buildTerrainMesh(
  state: GameState, built: ReturnType<typeof buildHeightField>, atlasTex: THREE.Texture,
  tilesTex: THREE.DataTexture, civColors: THREE.DataTexture,
): THREE.Mesh {
  const { heights, gw, gh } = built;
  const geo = new THREE.PlaneGeometry(state.map.width, state.map.height, gw - 1, gh - 1);
  geo.rotateX(-Math.PI / 2);
  geo.translate(state.map.width / 2, 0, state.map.height / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let k = 0; k < pos.count; k++) {
    const i = Math.round(pos.getX(k) * RES), j = Math.round(pos.getZ(k) * RES);
    pos.setY(k, heights[j * gw + i]!);
  }
  geo.computeVertexNormals();
  const mat = inkify(new THREE.MeshLambertMaterial({ color: 0xffffff }), {
    decl: terrainDecl,
    diffuse: terrainDiffuse,
    uniforms: { tAtlas: { value: atlasTex }, tTiles: { value: tilesTex }, tCivColors: { value: civColors }, tMarks: shared.tMarks, gridOn: shared.gridOn },
    hatch: 0.75,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.name = 'terrain';
  return mesh;
}

/** A skirt of land under the map edge so the world reads as a solid block on the chart. */
export function buildWater(state: GameState, built: ReturnType<typeof buildHeightField>, atlasTex: THREE.Texture): THREE.Mesh {
  const { width, height } = state.map;
  const res = 4;
  const geo = new THREE.PlaneGeometry(width, height, width * res, height * res);
  geo.rotateX(-Math.PI / 2);
  geo.translate(width / 2, 0, height / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const depth = new Float32Array(pos.count);
  for (let k = 0; k < pos.count; k++) depth[k] = -built.field.heightAt(pos.getX(k), pos.getZ(k));
  geo.setAttribute('depth', new THREE.BufferAttribute(depth, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    uniforms: { ...shared, tAtlas: { value: atlasTex } },
    vertexShader: /* glsl */ `
      attribute float depth; varying float vDepth; varying vec3 vWorldP;
      void main(){ vDepth = depth; vec4 wp = modelMatrix*vec4(position,1.); vWorldP = wp.xyz;
        gl_Position = projectionMatrix*viewMatrix*wp; }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D tAtlas; uniform sampler2D tFog; uniform sampler2D tPaper; uniform vec2 mapSize;
      uniform float revealAll; uniform float time; uniform sampler2D tMarks; uniform float gridOn;
      varying float vDepth; varying vec3 vWorldP;
      ${GLSL_NOISE}
      ${GLSL_FOG}
      ${GLSL_MARKS}
      vec3 atlas(float id, vec2 p){ vec2 cell = vec2(mod(id,3.), floor(id/3.));
        vec2 uv = (cell + fract(p)*.98+.01)/3.;
        vec2 dx = dFdx(p)*.98/3., dy = dFdy(p)*.98/3.;
        return textureGrad(tAtlas, vec2(uv.x, 1.-uv.y), vec2(dx.x,-dx.y), vec2(dy.x,-dy.y)).rgb; }
      void main(){
        if (vDepth < -.002) discard;
        vec2 g = vWorldP.xz;
        float d = vDepth + (vnoise(g*3.)-.5)*.04;
        vec3 shallow = atlas(7., g*.42 + time*.004);
        vec3 deep = atlas(8., g*.42 - time*.003);
        vec3 col = mix(shallow, deep, smoothstep(.08, .38, d));
        // a few horizontal ripple strokes, like a pen skipping over the sea
        float r = sin((g.x*.9 + g.y*.35)*9. + fbm2(g*1.3)*7. + time*.6);
        float strokes = smoothstep(.985, .998, r) * smoothstep(.62, .85, vnoise(g*1.1 + time*.03)) * smoothstep(.05, .2, d);
        col = mix(col, vec3(.95,.93,.86), strokes*.4);
        // ivory foam where the water thins onto the beach, lapping in and out
        float lap = .5 + .5*sin(time*.9 - d*55. + vnoise(g*2.)*6.);
        float foam = smoothstep(.035 + .02*lap, .012, d + (vnoise(g*14. + time*.2)-.5)*.02);
        col = mix(col, vec3(.95,.93,.86), foam*.75);
        // a second, fainter line of surf further out
        float surf = smoothstep(.02, .0, abs(d - .07 - .03*lap)) * smoothstep(.3, .6, vnoise(g*3. + time*.05));
        col = mix(col, vec3(.93,.92,.86), surf*.35);
        // cloud shadows drift over the sea too
        float cl = fbm2(g*.09 + vec2(time*.012, time*.005));
        col *= mix(1., .84, smoothstep(.52, .7, cl));
        col *= .95 + .1*texture2D(tPaper, g*.9).r;
        col = applyMarks(col, g);
        col = applyFog(col, vWorldP);
        float a = mix(.72, .96, smoothstep(.0, .25, d));
        gl_FragColor = vec4(col, a);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'water';
  mesh.renderOrder = 2;
  return mesh;
}

/** The cut edge of the map: a slab of earth under the land, like a museum relief. */
export function buildSkirt(state: GameState, field: TerrainField): THREE.Mesh {
  const { width, height } = state.map;
  const pts: number[] = [];
  const idx: number[] = [];
  const bottom = -0.6;
  // north and south edges only: east and west join up, because the world wraps
  const step = 0.125;
  for (const z of [0, height]) {
    const base = pts.length / 3;
    let n = 0;
    for (let x = 0; x <= width + 1e-6; x += step, n++) {
      const top = Math.max(field.heightAt(Math.min(x, width - 1e-3), z), 0);
      pts.push(x, top, z, x, bottom, z);
    }
    for (let i = 0; i < n - 1; i++) {
      const a = base + i * 2;
      idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mat = inkify(new THREE.MeshLambertMaterial({ color: '#9C8064', side: THREE.DoubleSide }), { fog: false, hatch: 0.9 });
  return new THREE.Mesh(geo, mat);
}
