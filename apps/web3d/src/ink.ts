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
};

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

export interface InkOptions {
  /** Extra GLSL that computes diffuse colour; receives vWorldP and vNormalW. */
  diffuse?: string;
  /** Extra declarations (uniforms, functions) for the fragment shader. */
  decl?: string;
  uniforms?: Record<string, THREE.IUniform>;
  hatch?: number;
  fog?: boolean;
}

export function inkify<T extends THREE.MeshLambertMaterial>(material: T, opts: InkOptions = {}): T {
  const hatch = opts.hatch ?? 0.55;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared, opts.uniforms ?? {});
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWorldP;\nvarying vec3 vNormalW;')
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
        uniform sampler2D tPaper; uniform sampler2D tHatch; uniform sampler2D tFog;
        uniform vec2 mapSize; uniform float revealAll; uniform float time;
        ${GLSL_NOISE}
        ${GLSL_FOG}
        ${opts.decl ?? ''}`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        ${opts.diffuse ?? ''}
        // uneven wash: pigment settles more in some places than others
        float washN = fbm2(vWorldP.xz*6. + vWorldP.y*3.);
        diffuseColor.rgb *= .9 + .2*washN;`)
      .replace('#include <opaque_fragment>', `#include <opaque_fragment>
        {
          vec3 base = max(diffuseColor.rgb, vec3(.02));
          float shade = clamp(dot(outgoingLight, vec3(.333)) / dot(base, vec3(.333)), 0., 2.);
          // lift and warm the shadows like a dilute umber wash, never black
          vec3 col = mix(base * vec3(.62,.55,.5), outgoingLight, smoothstep(.0, .9, shade));
          col = mix(col, base*1.04, .18);
          // watercolour highlights: the lit side lets the ivory paper through
          col = mix(col, vec3(.91,.86,.76), smoothstep(.85, 1.25, shade) * .28);
          col = mix(col, vec3(dot(col, vec3(.3,.59,.11))), .08);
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
  material.customProgramCacheKey = () => 'ink' + hatch + (opts.diffuse ? opts.diffuse.length : 0) + (opts.fog === false ? 'nf' : '');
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

  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    const r = this.renderer;
    if (!this.enabled) {
      r.setRenderTarget(null);
      r.render(scene, camera);
      return;
    }
    this.material.uniforms.near!.value = camera.near;
    this.material.uniforms.far!.value = camera.far;
    const bg = scene.background;
    r.setRenderTarget(this.colorRT);
    scene.background = null;
    r.setClearColor(0x000000, 0);
    r.render(scene, camera);
    // normals pass for crease lines; skip sprites/lines that have no surface
    scene.overrideMaterial = this.normalMat;
    r.setRenderTarget(this.normalRT);
    r.setClearColor(0x8080ff, 1);
    r.render(scene, camera);
    scene.overrideMaterial = null;
    scene.background = bg;
    r.setRenderTarget(null);
    r.render(this.quadScene, this.quadCam);
  }
}
