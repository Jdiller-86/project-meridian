import * as THREE from 'three';

/**
 * The sketchbook look in 3D.
 *
 * Every lit material goes through `inkify`, which keeps three.js lighting and
 * shadows but replaces the plastic shading with a watercolour treatment:
 * lifted warm shadows, pigment granulation, and sepia cross-hatching that only
 * appears where a form turns away from the light. `InkPass` then draws the pen
 * line from depth and normal breaks, lets it wobble and break like a nib, and
 * lays the whole frame on ivory paper.
 */

export const PAPER = new THREE.Color('#E7DAC0');
export const INK = new THREE.Color('#3B2D22');

export const shared = {
  tPaper: { value: null as THREE.Texture | null },
  tHatch: { value: null as THREE.Texture | null },
  tFog: { value: null as THREE.Texture | null },
  mapSize: { value: new THREE.Vector2(1, 1) },
  revealAll: { value: 0 },
  time: { value: 0 },
  /** Per-tile order marks: r = reachable this turn, g = attack target, b = suggested site. */
  tMarks: { value: null as THREE.Texture | null },
  gridOn: { value: 0 },
};

/** Move range, targets and the optional tile grid, drawn into the ground like pencil on the chart. */
export const GLSL_MARKS = /* glsl */ `
vec3 applyMarks(vec3 c, vec2 g){
  vec4 mk = texture2D(tMarks, g/mapSize);
  vec2 f = fract(g);
  float edge = min(min(f.x, 1.-f.x), min(f.y, 1.-f.y));
  float wob = (vnoise(g*11.)-.5)*.012;
  if (mk.r > .5) {
    c = mix(c, vec3(1., .96, .82), .16);
    // inset pencil frame, broken at the corners like the 2D move corners
    float frame = smoothstep(.022, .008, abs(edge - .07 + wob));
    float corner = step(.32, abs(f.x-.5)) * step(.32, abs(f.y-.5));
    float side = max(step(.32, abs(f.x-.5)), step(.32, abs(f.y-.5)));
    c = mix(c, vec3(.23,.16,.09), frame * mix(.35, .75, corner) * side);
  }
  if (mk.g > .5) {
    c = mix(c, vec3(.72,.18,.12), .22);
    c = mix(c, vec3(.55,.1,.06), smoothstep(.03, .01, abs(edge - .07 + wob)) * .8);
  }
  if (mk.b > .5) c = mix(c, vec3(1.,.86,.42), (.2 + .12*sin(time*2.5)) * smoothstep(.5, .1, length(f-.5)));
  if (gridOn > .5) c *= mix(1., .72, smoothstep(.018, .004, edge + wob));
  return c;
}
`;

export const GLSL_NOISE = /* glsl */ `
float h21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }
float fbm2(vec2 p){ return vnoise(p)*.55 + vnoise(p*2.07+3.1)*.3 + vnoise(p*4.13+7.7)*.15; }
`;

/** Fog of war: unexplored land is bare chart paper, remembered land is a faded wash. */
export const GLSL_FOG = /* glsl */ `
vec3 applyFog(vec3 col, vec3 world){
  if (revealAll > .5) return col;
  vec2 uv = world.xz / mapSize;
  vec2 j = vec2(vnoise(world.xz*2.3), vnoise(world.xz*2.3+9.)) - .5;
  vec4 f = texture2D(tFog, uv + j*.35/mapSize);
  float explored = smoothstep(.35,.65,f.r + (vnoise(world.xz*5.)-.5)*.25);
  float visible = smoothstep(.4,.6,f.g);
  float l = dot(col, vec3(.299,.587,.114));
  vec3 faded = mix(col, mix(vec3(l), vec3(.91,.86,.76), .45), .55);
  col = mix(faded, col, visible);
  return mix(vec3(.906,.855,.753), col, explored);
}
`;

/** Surface treatments, chosen from the palette name of a model's material. */
export const SURFACE = { plain: 0, roof: 1, plaster: 2, wood: 3, stone: 4, foliage: 5, straw: 6, cloth: 7, metal: 8, hide: 9 } as const;
export function surfaceFor(matName: string): number {
  if (/^(terracotta|brick)$/.test(matName)) return SURFACE.roof;
  if (/^(plaster|vellum|ivory|paper_shadow)$/.test(matName)) return SURFACE.plaster;
  if (/^(wood|wood_light|bark|umber)$/.test(matName)) return SURFACE.wood;
  if (/^(stone|stone_dark|rock|rock_dark|salt|coal|rust)$/.test(matName)) return SURFACE.stone;
  if (/^(leaf|leaf_light|leaf_autumn|leaf_gold|pine|cypress|moss)$/.test(matName)) return SURFACE.foliage;
  if (/^(wheat|hay|straw|ochre)$/.test(matName)) return SURFACE.straw;
  if (/^(civ|civ_dark|linen|sail|silk|silk2|slate|plum)$/.test(matName)) return SURFACE.cloth;
  if (/^(iron|charcoal|gold|graphite)$/.test(matName)) return SURFACE.metal;
  if (/^(horse|horse_dark|cow|cow_patch|sheep|skin|hair)$/.test(matName)) return SURFACE.hide;
  return SURFACE.plain;
}

export interface InkOptions {
  /** Extra GLSL that computes diffuse colour; receives vWorldP and vNormalW. */
  diffuse?: string;
  /** Extra declarations (uniforms, functions) for the fragment shader. */
  decl?: string;
  uniforms?: Record<string, THREE.IUniform>;
  hatch?: number;
  fog?: boolean;
  /** Painted surface detail (SURFACE.*). */
  surface?: number;
  /** Sway in the wind: foliage, reeds, grain. Strength in world units at 0.3 height. */
  wind?: number;
  /** Darken toward the ground like a contact wash (models only). */
  contact?: boolean;
}

const SURFACE_GLSL = /* glsl */ `
// Painted detail in object space, so it sticks to the model as it moves.
vec3 surfaceDetail(vec3 col, int kind, vec3 lp, vec3 n, vec3 wp){
  if (kind == 1) { // roof tiles: rows of overlapping pantiles with ragged pen joints
    float row = fract(lp.y*62. + vnoise(lp.xz*40.)*.3);
    float joint = fract((lp.x+lp.z)*48. + floor(lp.y*62.)*.5);
    col *= .9 + .14*smoothstep(.0,.6,row);
    col *= 1. - .18*smoothstep(.86,.97,row) - .1*smoothstep(.9,.98,joint);
    col = mix(col, col*vec3(.86,.9,.8), smoothstep(.55,.85, fbm2(lp.xz*18.))*.5); // lichen and soot
  } else if (kind == 2) { // limewash: stains, damp at the foot, faint coursing
    col *= .94 + .1*fbm2(lp.xy*30. + lp.z*17.);
    col *= mix(.82, 1., smoothstep(.0, .05, lp.y));
    col *= 1. - .05*smoothstep(.92,.98, fract(lp.y*55.));
  } else if (kind == 3) { // wood grain: long streaks and knots
    float g = vnoise(vec2(dot(lp.xz, vec2(.7,.7))*260., lp.y*22.));
    col *= .86 + .22*g;
    col *= 1. - .14*smoothstep(.78,.92, vnoise(lp.xz*90. + lp.y*40.));
  } else if (kind == 4) { // stone: blotched with dark cracks
    float c = abs(vnoise(lp.xz*55. + lp.y*31.) - .5);
    col *= .88 + .2*fbm2(lp.xz*30. + lp.y*12.);
    col *= 1. - .3*smoothstep(.04,.0,c);
  } else if (kind == 5) { // foliage: dappled clumps, light tips, dark hollows
    float d = fbm2(lp.xz*70. + lp.y*55.);
    col *= .78 + .38*d;
    col = mix(col, col*vec3(1.12,1.14,.86), smoothstep(.62,.8,d) * clamp(n.y,0.,1.));
  } else if (kind == 6) { // straw and grain: fine upright strokes
    col *= .86 + .2*vnoise(vec2((lp.x+lp.z)*420., lp.y*30.));
  } else if (kind == 7) { // cloth: soft folds and a faint weave
    col *= .9 + .14*vnoise(vec2((lp.x-lp.z)*80., lp.y*14.));
    col *= .97 + .05*sin((lp.x+lp.y+lp.z)*900.);
  } else if (kind == 8) { // iron: dull, mottled, a little rust in the hollows
    col *= .85 + .25*fbm2(lp.xz*60. + lp.y*40.);
    col = mix(col, vec3(.45,.27,.17), smoothstep(.65,.85, vnoise(lp.xy*90.))*.3);
  } else if (kind == 9) { // hide and skin: soft mottling
    col *= .92 + .12*fbm2(lp.xz*50. + lp.y*35.);
  }
  return col;
}
float cloudShade(vec3 wp){
  // slow cloud shadows drifting over the land
  float c = fbm2(wp.xz*.09 + vec2(time*.012, time*.005));
  return mix(1., .8, smoothstep(.52, .7, c));
}
`;

export function inkify<T extends THREE.MeshLambertMaterial>(material: T, opts: InkOptions = {}): T {
  const hatch = opts.hatch ?? 0.55;
  const surface = opts.surface ?? 0;
  const wind = opts.wind ?? 0;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared, opts.uniforms ?? {});
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWorldP; varying vec3 vNormalW; varying vec3 vLocalP;
        uniform float time;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vLocalP = transformed;
        ${wind > 0 ? `{
          vec3 ip = vec3(0.);
          #ifdef USE_INSTANCING
            ip = instanceMatrix[3].xyz;
          #endif
          float k = max(transformed.y, 0.) / .3; k *= k;
          float gust = .6 + .4*sin(time*.7 + ip.x*.35 + ip.z*.2);
          transformed.x += sin(time*1.9 + ip.x*1.7 + ip.z*1.3 + transformed.y*6.) * ${wind.toFixed(4)} * k * gust;
          transformed.z += cos(time*1.6 + ip.x*1.1 + ip.z*1.9) * ${(wind * 0.6).toFixed(4)} * k * gust;
        }` : ''}`)
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
        vec4 wp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          wp = instanceMatrix * wp;
        #endif
        wp = modelMatrix * wp;
        vWorldP = wp.xyz;
        vNormalW = normalize(mat3(modelMatrix) * objectNormal);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWorldP;
        varying vec3 vNormalW;
        varying vec3 vLocalP;
        uniform sampler2D tPaper; uniform sampler2D tHatch; uniform sampler2D tFog;
        uniform vec2 mapSize; uniform float revealAll; uniform float time;
        ${GLSL_NOISE}
        ${GLSL_FOG}
        ${SURFACE_GLSL}
        ${opts.decl ?? ''}`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        ${opts.diffuse ?? ''}
        // uneven wash: pigment settles more in some places than others
        float washN = fbm2(vWorldP.xz*6. + vWorldP.y*3.);
        diffuseColor.rgb *= .9 + .2*washN;
        diffuseColor.rgb = surfaceDetail(diffuseColor.rgb, ${surface}, vLocalP, vNormalW, vWorldP);
        ${opts.contact ? 'diffuseColor.rgb *= mix(.68, 1., smoothstep(.0, .045, vLocalP.y));' : ''}`)
      .replace('#include <opaque_fragment>', `#include <opaque_fragment>
        {
          vec3 base = max(diffuseColor.rgb, vec3(.02));
          vec3 lit = outgoingLight * cloudShade(vWorldP);
          float shade = clamp(dot(lit, vec3(.333)) / dot(base, vec3(.333)), 0., 2.);
          // lift and warm the shadows like a dilute umber wash, never black
          vec3 col = mix(base * vec3(.62,.55,.5), lit, smoothstep(.0, .9, shade));
          col = mix(col, base*1.04, .18);
          // watercolour highlights: the lit side lets the ivory paper through
          col = mix(col, vec3(.93,.88,.78), smoothstep(.95, 1.35, shade) * .22);
          col = mix(vec3(dot(col, vec3(.3,.59,.11))), col, 1.1);
          // hatching where the form turns from the light
          float hz = texture2D(tHatch, gl_FragCoord.xy/420.).r;
          float hatchAmt = smoothstep(.62, .25, shade) * ${hatch.toFixed(3)};
          col *= mix(1., mix(1., hz, .85), hatchAmt);
          // granulation
          col *= .96 + .08*texture2D(tPaper, vWorldP.xz*.9).r;
          ${opts.fog === false ? '' : 'col = applyFog(col, vWorldP);'}
          gl_FragColor = vec4(col, diffuseColor.a);
        }`);
  };
  material.customProgramCacheKey = () => ['ink', hatch, surface, wind, opts.contact ? 'c' : '', opts.diffuse ? opts.diffuse.length : 0, opts.fog === false ? 'nf' : ''].join('|');
  return material;
}

const quadVS = /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`;

const inkFS = /* glsl */ `
uniform sampler2D tColor; uniform sampler2D tDepth; uniform sampler2D tNormal; uniform sampler2D tPaper;
uniform vec2 resolution; uniform float near; uniform float far; uniform vec3 inkColor; uniform vec3 paperColor;
uniform float lineWidth; uniform float lineStrength; uniform float debug;
varying vec2 vUv;
${GLSL_NOISE}
float lin(float d){ float z = d*2.-1.; return (2.*near*far)/(far+near-z*(far-near)); }
void main(){
  vec2 px = 1./resolution;
  // nib wobble: offset the sample point along slow noise so lines wander a little
  vec2 wob = (vec2(vnoise(vUv*resolution/38.), vnoise(vUv*resolution/38.+11.)) - .5) * 1.6 * px;
  vec2 uv = vUv + wob;
  float w = lineWidth * (.75 + .6*vnoise(vUv*resolution/90.));
  float d0 = lin(texture2D(tDepth, uv).r);
  vec3 n0 = texture2D(tNormal, uv).rgb*2.-1.;
  float edge = 0.;
  for (int i=0;i<4;i++){
    vec2 o = (i==0? vec2(1,0) : i==1? vec2(-1,0) : i==2? vec2(0,1) : vec2(0,-1)) * w * px;
    float d = lin(texture2D(tDepth, uv+o).r);
    vec3 n = texture2D(tNormal, uv+o).rgb*2.-1.;
    float dd = abs(d-d0) / max(d0, .001);
    edge = max(edge, smoothstep(.006, .02, dd));
    edge = max(edge, smoothstep(.18, .45, 1.-dot(n,n0)) * .8);
  }
  // pen lifts: break lines in places
  float lift = smoothstep(.18, .42, vnoise(vUv*resolution/24.));
  edge *= mix(.55, 1., lift) * lineStrength;
  // fade lines into the distance so far terrain stays a quiet wash
  edge *= 1. - smoothstep(18., 40., d0);
  vec4 c = texture2D(tColor, vUv);
  float paper = texture2D(tPaper, vUv*resolution/700.).r;
  vec3 col = c.a < .01 ? paperColor : c.rgb;
  // paper tooth shows through every wash
  col *= .93 + .14*paper;
  col = mix(col, inkColor, clamp(edge, 0., 1.) * .9);
  // gentle vignette into the folio edge
  vec2 v = vUv - .5; col *= 1. - dot(v,v)*.35;
  if (debug > .5) col = vec3(fract(d0), edge, texture2D(tNormal, vUv).b);
  gl_FragColor = vec4(col, 1.);
  #include <colorspace_fragment>
}`;

export class InkPass {
  private colorRT: THREE.WebGLRenderTarget;
  private normalRT: THREE.WebGLRenderTarget;
  private quad: THREE.Mesh;
  private quadScene = new THREE.Scene();
  private quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private normalMat = new THREE.MeshNormalMaterial();
  readonly material: THREE.ShaderMaterial;
  enabled = true;

  constructor(private renderer: THREE.WebGLRenderer) {
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const depthTexture = new THREE.DepthTexture(size.x, size.y);
    this.colorRT = new THREE.WebGLRenderTarget(size.x, size.y, { depthTexture, samples: 0, type: THREE.HalfFloatType });
    this.normalRT = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType });
    this.material = new THREE.ShaderMaterial({
      vertexShader: quadVS,
      fragmentShader: inkFS,
      uniforms: {
        tColor: { value: this.colorRT.texture },
        tDepth: { value: depthTexture },
        tNormal: { value: this.normalRT.texture },
        tPaper: shared.tPaper,
        resolution: { value: size.clone() },
        near: { value: 0.1 },
        far: { value: 100 },
        inkColor: { value: INK.clone() },
        paperColor: { value: PAPER.clone() },
        lineWidth: { value: 1.2 },
        lineStrength: { value: 1 },
        debug: { value: new URLSearchParams(location.search).has('inkdebug') ? 1 : 0 },
      },
      depthTest: false,
      depthWrite: false,
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    this.quadScene.add(this.quad);
  }

  setSize(w: number, h: number) {
    const pr = this.renderer.getPixelRatio();
    this.colorRT.setSize(w * pr, h * pr);
    this.normalRT.setSize(w * pr, h * pr);
    (this.material.uniforms.resolution!.value as THREE.Vector2).set(w * pr, h * pr);
    this.material.uniforms.lineWidth!.value = Math.max(1.8, pr * 1.6);
  }

  /** World copies to draw, as x offsets (the map wraps east to west). */
  offsets: number[] = [0];
  /** The group that is shifted for each copy. */
  wrapRoot?: THREE.Object3D;

  private draw(scene: THREE.Scene, camera: THREE.Camera, shadows = true) {
    const r = this.renderer;
    // shadows are drawn once per world copy in the colour pass, never for the normals pass
    r.shadowMap.autoUpdate = false;
    if (!this.wrapRoot || this.offsets.length === 1) { r.shadowMap.needsUpdate = shadows; r.render(scene, camera); return; }
    const auto = r.autoClear;
    const x0 = this.wrapRoot.position.x;
    this.offsets.forEach((o, i) => {
      this.wrapRoot!.position.x = x0 + o;
      this.wrapRoot!.updateMatrixWorld(true);
      r.autoClear = i === 0;
      r.shadowMap.needsUpdate = shadows;
      r.render(scene, camera);
    });
    this.wrapRoot.position.x = x0;
    this.wrapRoot.updateMatrixWorld(true);
    r.autoClear = auto;
  }

  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    const r = this.renderer;
    if (!this.enabled) {
      r.setRenderTarget(null);
      this.draw(scene, camera);
      return;
    }
    this.material.uniforms.near!.value = camera.near;
    this.material.uniforms.far!.value = camera.far;
    const bg = scene.background;
    r.setRenderTarget(this.colorRT);
    scene.background = null;
    r.setClearColor(0x000000, 0);
    camera.layers.enableAll();
    this.draw(scene, camera);
    // normals pass for crease lines; effects (smoke, birds, overlays) get no pen line
    scene.overrideMaterial = this.normalMat;
    r.setRenderTarget(this.normalRT);
    r.setClearColor(0x8080ff, 1);
    camera.layers.set(0);
    this.draw(scene, camera, false);
    camera.layers.enableAll();
    scene.overrideMaterial = null;
    scene.background = bg;
    r.setRenderTarget(null);
    r.render(this.quadScene, this.quadCam);
  }
}
