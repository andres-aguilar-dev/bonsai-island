import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { T, TAU, uTime, rng, softDot } from './util.js';
import { makeMats } from './materials.js';
import { buildTerrain, buildWater } from './terrain.js';
import { buildFlora } from './flora.js';
import { buildStructures } from './build.js';
import { buildLife } from './life.js';

const params = new URLSearchParams(location.search);
const FREEZE = params.has('t') ? parseFloat(params.get('t')) : null;
const VIDEO = params.has('video');
const LOW = params.get('q') === 'low';
if (VIDEO) document.body.classList.add('clean', 'video');

/* =========================================================
   Renderer, camera, controls
   ========================================================= */
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: VIDEO });
renderer.setPixelRatio(Math.min(devicePixelRatio, LOW ? 1 : 1.5));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const TARGET = new THREE.Vector3(0, -0.6, 0.6);
const camera = new THREE.PerspectiveCamera(24, innerWidth / innerHeight, 1, 500);
const CAM_DIR = new THREE.Vector3(1, 0.66, 1).normalize();
camera.position.copy(TARGET).addScaledVector(CAM_DIR, 66);
camera.lookAt(TARGET);

const controls = new OrbitControls(camera, renderer.domElement);
controls.target.copy(TARGET);
controls.enableDamping = true;
controls.dampingFactor = 0.07;
controls.screenSpacePanning = true;
controls.minDistance = 18;
controls.maxDistance = 110;
controls.minPolarAngle = 0.25;
controls.maxPolarAngle = 1.62;
controls.autoRotateSpeed = 60 / (2 * T); // one turn every 2 loops
controls.update();

/* =========================================================
   Sky: gradient, stars, a sea of clouds far below
   ========================================================= */
{
  const c = document.createElement('canvas'); c.width = c.height = 1024;
  const x = c.getContext('2d');
  const lg = x.createLinearGradient(0, 0, 0, 1024);
  lg.addColorStop(0, '#070b20'); lg.addColorStop(0.45, '#141a3d'); lg.addColorStop(0.8, '#2a2556'); lg.addColorStop(1, '#3b2c5c');
  x.fillStyle = lg; x.fillRect(0, 0, 1024, 1024);
  const rg = x.createRadialGradient(512, 470, 0, 512, 470, 560);
  rg.addColorStop(0, 'rgba(90,110,190,0.35)'); rg.addColorStop(1, 'rgba(90,110,190,0)');
  x.fillStyle = rg; x.fillRect(0, 0, 1024, 1024);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  scene.background = tex;
}
scene.fog = new THREE.FogExp2(0x1c2148, 0.0055);

const stars = (() => {
  const R = rng(9), n = 1800, pos = [], size = [], ph = [];
  for (let i = 0; i < n; i++) {
    const u = R() * 2 - 1, a = R() * TAU, r = 170 + R() * 40, s = Math.sqrt(1 - u * u);
    pos.push(Math.cos(a) * s * r, u * r, Math.sin(a) * s * r);
    size.push(R() < 0.06 ? 3.2 : 1 + R() * 1.6); ph.push(R() * TAU);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('size', new THREE.Float32BufferAttribute(size, 1));
  g.setAttribute('ph', new THREE.Float32BufferAttribute(ph, 1));
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, fog: false,
    uniforms: { uT: { value: 0 }, uPR: { value: renderer.getPixelRatio() } },
    vertexShader: `attribute float size; attribute float ph; uniform float uT; uniform float uPR; varying float vA;
      void main(){ vA = 0.55 + 0.45 * sin(uT * ${(TAU * 4 / T).toFixed(5)} + ph * 3.0) * sin(uT * ${(TAU * 3 / T).toFixed(5)} + ph);
        gl_PointSize = size * uPR; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `varying float vA; void main(){ float d = length(gl_PointCoord - 0.5); if (d > 0.5) discard;
        gl_FragColor = vec4(vec3(0.85, 0.9, 1.0) * 1.6, vA * smoothstep(0.5, 0.0, d)); }`,
  });
  const p = new THREE.Points(g, m);
  scene.add(p);
  return m;
})();

const clouds = (() => {
  const R = rng(31), tex = softDot(128), list = [];
  for (let i = 0; i < 26; i++) {
    const m = new THREE.SpriteMaterial({ map: tex, color: i % 3 ? 0x2c2a5e : 0x4a3a78, transparent: true, opacity: 0.32 + R() * 0.2, depthWrite: false });
    const s = new THREE.Sprite(m);
    const a = R() * TAU, r = 14 + R() * 32;
    s.userData = { a, r, y: -22 - R() * 12, k: 18 + R() * 26, dir: R() < 0.5 ? -1 : 1 };
    s.scale.setScalar(s.userData.k);
    scene.add(s); list.push(s);
  }
  return list;
})();

/* =========================================================
   Lights + environment
   ========================================================= */
const hemi = new THREE.HemisphereLight(0x8e9de6, 0x3a3458, 1.2);
scene.add(hemi);
const moon = new THREE.DirectionalLight(0xd9d6ff, 2.6);
moon.position.set(-12, 22, 8);
moon.castShadow = true;
moon.shadow.mapSize.set(LOW ? 1024 : 2048, LOW ? 1024 : 2048);
Object.assign(moon.shadow.camera, { left: -17, right: 17, top: 17, bottom: -17, near: 1, far: 70 });
moon.shadow.bias = -0.0003;
moon.shadow.normalBias = 0.035;
moon.shadow.radius = 3;
scene.add(moon, moon.target);
const rim = new THREE.DirectionalLight(0x8f7bff, 1.0);
rim.position.set(8, 8, -16);
scene.add(rim);
const under = new THREE.DirectionalLight(0x6f78d8, 1.1); // cool bounce that reads the rock underside
under.position.set(12, -8, 14);
scene.add(under);

{ // night-sky environment for reflections (water, lacquer, gold)
  const pm = new THREE.PMREMGenerator(renderer);
  const es = new THREE.Scene();
  const sky = new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: `varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `varying vec3 vP; void main(){
      float h = vP.y;
      vec3 c = mix(vec3(0.16,0.13,0.3), vec3(0.05,0.07,0.2), smoothstep(-0.1, 0.8, h));
      c += vec3(0.35,0.3,0.55) * exp(-abs(h) * 8.0) * 0.5;
      c += vec3(1.6,1.6,1.9) * smoothstep(0.995, 0.999, dot(vP, normalize(vec3(-0.45,0.8,0.3))));
      gl_FragColor = vec4(c, 1.0); }`,
  }));
  es.add(sky);
  const warm = new THREE.Mesh(new THREE.SphereGeometry(3, 12, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 2.2, 0.9) }));
  warm.position.set(20, -6, 30); es.add(warm);
  scene.environment = pm.fromScene(es, 0.02).texture;
  scene.environmentIntensity = 0.55;
}

/* =========================================================
   World
   ========================================================= */
const mats = makeMats();
const updaters = [];
const noAO = [];
const world = new THREE.Group();
scene.add(world);

const terrain = buildTerrain(world, mats);
const water = buildWater(world);
updaters.push(water.update);
noAO.push(...water.meshes, ...clouds);
const flora = buildFlora(world, mats, { low: LOW });
// thin, uncast layers add little to ambient occlusion: keep them out of its normal pass
noAO.push(flora.grass, flora.flower, flora.petal, flora.fern, flora.leaf);
console.log('flora', flora.counts);
const built = buildStructures(world, mats);
updaters.push(...built.anim);
const life = buildLife(world, mats, { built, water });
updaters.push(...life.anim);
noAO.push(...life.noAO);
// warm lamps: a handful of real point lights, the rest stay emissive only
for (const l of built.lights.sort((a, b) => b.i - a.i).slice(0, LOW ? 2 : 4)) {
  const pl = new THREE.PointLight(0xffa04e, l.i * 6, l.d * 1.6, 1.6);
  pl.position.copy(l.p);
  world.add(pl);
}

/* =========================================================
   Post-processing: AO → bloom → tilt-shift/vignette → output
   ========================================================= */
let pr = renderer.getPixelRatio();
const rt = new THREE.WebGLRenderTarget(innerWidth * pr, innerHeight * pr, { type: THREE.HalfFloatType, samples: LOW ? 0 : 4 });
const composer = new EffectComposer(renderer, rt);
composer.addPass(new RenderPass(scene, camera));
let gtao = null;
if (!LOW) {
  gtao = new GTAOPass(scene, camera, innerWidth, innerHeight);
  gtao.output = GTAOPass.OUTPUT.Default;
  gtao.blendIntensity = 0.9;
  gtao.updateGtaoMaterial({ radius: 0.55, distanceExponent: 1.4, thickness: 1.2, scale: 1.1, samples: 12 });
  gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 5, rings: 2, samples: 10 });
  // transparent water / particles must not occlude
  const ov = gtao.overrideVisibility.bind(gtao), rv = gtao.restoreVisibility.bind(gtao);
  gtao.overrideVisibility = () => { ov(); for (const o of noAO) { o.userData.aoVis = o.visible; o.visible = false; } };
  gtao.restoreVisibility = () => { for (const o of noAO) o.visible = o.userData.aoVis; rv(); };
  // AO at half resolution: it is soft anyway and costs a quarter
  const gs = gtao.setSize.bind(gtao);
  gtao.setSize = (w, h) => gs(Math.ceil(w / 2), Math.ceil(h / 2));
  gtao.setSceneClipBox(new THREE.Box3(new THREE.Vector3(-16, -14, -16), new THREE.Vector3(16, 12, 16)));
  composer.addPass(gtao);
}
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.6, 0.55, 0.9);
composer.addPass(bloom);
const finish = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, uRes: { value: new THREE.Vector2() }, uTilt: { value: 1 }, uT: { value: 0 } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform vec2 uRes; uniform float uTilt; uniform float uT; varying vec2 vUv;
    float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
    void main(){
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      // tilt-shift: blur grows away from a horizontal focus band (miniature look)
      float d = abs(vUv.y - 0.48);
      float r = smoothstep(0.16, 0.5, d) * 3.2 * uTilt;
      if (r > 0.05) {
        vec3 acc = c; float w = 1.0;
        for (int i = 0; i < 12; i++) {
          float a = float(i) * 2.39996, s = sqrt(float(i) + 0.5) / 3.5;
          vec2 o = vec2(cos(a), sin(a)) * s * r / uRes * 1.6;
          acc += texture2D(tDiffuse, vUv + o).rgb; w += 1.0;
        }
        c = acc / w;
      }
      vec2 q = (vUv - 0.5) * vec2(uRes.x / uRes.y, 1.0);
      c *= mix(1.0, 0.62, smoothstep(0.35, 1.05, length(q)));
      c += (hash(vUv * uRes + fract(uT) * 91.0) - 0.5) * 0.012;
      gl_FragColor = vec4(c, 1.0);
    }`,
});
composer.addPass(finish);
composer.addPass(new OutputPass());

function fit() {
  pr = renderer.getPixelRatio();
  composer.setPixelRatio(pr);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  composer.setSize(innerWidth, innerHeight);
  finish.uniforms.uRes.value.set(innerWidth * pr, innerHeight * pr);
}
addEventListener('resize', fit);
fit();

/* =========================================================
   UI
   ========================================================= */
const btnOrbit = document.getElementById('tool-orbit');
const btnFocus = document.getElementById('tool-focus');
const btnClean = document.getElementById('tool-clean');
function setOrbit(v) { controls.autoRotate = v; btnOrbit?.classList.toggle('on', v); btnOrbit?.setAttribute('aria-pressed', v); }
function setFocus(v) { finish.uniforms.uTilt.value = v ? 1 : 0; btnFocus?.classList.toggle('on', v); btnFocus?.setAttribute('aria-pressed', v); }
btnOrbit?.addEventListener('click', () => setOrbit(!controls.autoRotate));
btnFocus?.addEventListener('click', () => setFocus(!finish.uniforms.uTilt.value));
btnClean?.addEventListener('click', () => document.body.classList.add('clean'));
document.getElementById('show-ui')?.addEventListener('click', () => document.body.classList.remove('clean'));
addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k === 'o') setOrbit(!controls.autoRotate);
  else if (k === 'f') setFocus(!finish.uniforms.uTilt.value);
  else if (k === 'h') document.body.classList.toggle('clean');
});
setOrbit(VIDEO);
setFocus(true);

/* =========================================================
   Loop (all animation is a function of loop time t ∈ [0, T))
   ========================================================= */
const t0 = performance.now();
let last = t0;
// adaptive quality: if the first seconds run slow, drop AO, then resolution
const perf = { n: 0, sum: 0, step: 0 };
function adapt(raw) {
  if (document.visibilityState !== 'visible' || raw > 0.25 || perf.step > 1) return;
  if (++perf.n < 20) return;               // skip warm-up frames
  perf.sum += raw;
  if (perf.n < 110) return;
  const avg = perf.sum / 90;
  perf.n = 0; perf.sum = 0;
  if (avg < 1 / 42) { perf.step = 2; return; }
  if (perf.step === 0 && gtao) { gtao.enabled = false; perf.step = 1; console.info('quality: AO off', (1 / avg).toFixed(0), 'fps'); }
  else { renderer.setPixelRatio(1); fit(); perf.step = 2; console.info('quality: pixel ratio 1', (1 / avg).toFixed(0), 'fps'); }
}
function frame(now) {
  const raw = (now - last) / 1000;
  const dt = Math.min(0.05, raw); last = now;
  if (FREEZE === null && !VIDEO) adapt(raw);
  const el = (now - t0) / 1000;
  const t = FREEZE !== null ? FREEZE % T : el % T;
  uTime.value = t;
  stars.uniforms.uT.value = t;
  finish.uniforms.uT.value = t;
  for (const c of clouds) {
    const u = c.userData, a = u.a + u.dir * TAU * t / T * 0.0 + Math.sin(TAU * t / T + u.a) * 0.03;
    c.position.set(Math.cos(a) * u.r, u.y + Math.sin(TAU * t / T * 2 + u.r) * 0.6, Math.sin(a) * u.r);
  }
  for (const u of updaters) u(t, dt);
  if (VIDEO && FREEZE === null) {
    // deterministic orbit: one turn every 2 loops, so a 2T recording loops seamlessly
    const az = TAU * (el % (2 * T)) / (2 * T);
    const off = camera.position.clone().sub(controls.target);
    const sph = new THREE.Spherical().setFromVector3(off);
    sph.theta = Math.PI / 4 + az;
    camera.position.copy(controls.target).add(new THREE.Vector3().setFromSpherical(sph));
    camera.lookAt(controls.target);
  } else controls.update(dt);
  composer.render(dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
requestAnimationFrame(() => document.body.classList.add('ready'));

window.__isla = { scene, camera, renderer, composer, controls, gtao, bloom, finish, mats, flora, terrain, updaters, uTime };
