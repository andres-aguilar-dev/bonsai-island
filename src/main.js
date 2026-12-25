import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { makeLights, addLamps, bakeLight } from './light.js';
import { bakeShadow } from './shadow.js';
import { Post } from './post.js';
import { Puffs } from './puffs.js';
import { T, TAU, uTime, rng, softDot } from './util.js';
import { makeMats } from './materials.js';
import { buildTerrain, buildWater } from './terrain.js';
import { buildFlora } from './flora.js';
import { buildStructures } from './build.js';
import { buildLife } from './life.js';

const params = new URLSearchParams(location.search);
const FREEZE = params.has('t') ? parseFloat(params.get('t')) : null;
const VIDEO = params.has('video');
const LOW = params.get('q') === 'low', HIGH = params.get('q') === 'high';
if (VIDEO) document.body.classList.add('clean', 'video');

/* =========================================================
   Renderer, camera, controls
   ========================================================= */
const renderer = new THREE.WebGLRenderer({ antialias: false, depth: false, stencil: false, powerPreference: 'high-performance', preserveDrawingBuffer: VIDEO });
const basePR = () => Math.min(devicePixelRatio, LOW ? 1 : 1.5);
renderer.setPixelRatio(basePR());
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

/* The sky and the cloud sea are pure soft gradients: they are drawn at a quarter of the
   resolution. Clouds behind the island go in the background, those in front in an overlay. */
const backdrop = {
  scene: new THREE.Scene(), clouds: [], v: new THREE.Vector3(), clear: new THREE.Color(),
  render(renderer, camera, back, front) {
    const { scene: s, clouds, v } = this, bg = s.background;
    camera.updateMatrixWorld();
    const depth = p => -v.copy(p).applyMatrix4(camera.matrixWorldInverse).z, mid = depth(ORIGIN);
    for (const c of clouds) c.z = depth(c.p);
    clouds.sort((a, b) => b.z - a.z);
    const layer = (part, to) => {
      part.forEach((c, i) => this.puffs.put(i, c.p, c.k, c.color, c.a0));
      this.puffs.commit(part.length);
      renderer.setRenderTarget(to); renderer.render(s, camera);
    };
    layer(clouds.filter(c => c.z >= mid), back);
    s.background = null;
    renderer.getClearColor(this.clear); const ca = renderer.getClearAlpha();
    renderer.setClearColor(0x000000, 0);
    layer(clouds.filter(c => c.z < mid), front);
    renderer.setClearColor(this.clear, ca);
    s.background = bg;
  },
};
const ORIGIN = new THREE.Vector3();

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
  backdrop.scene.background = tex;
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
  const R = rng(31), list = [], N = 26;
  for (let i = 0; i < N; i++) {
    const color = new THREE.Color(i % 3 ? 0x2c2a5e : 0x4a3a78), a0 = 0.32 + R() * 0.2;
    const a = R() * TAU, r = 14 + R() * 32;
    list.push({ p: new THREE.Vector3(), color, a0, a, r, y: -22 - R() * 12, k: 18 + R() * 26 });
    R(); // keeps the sequence of the original layout
  }
  backdrop.scene.add(backdrop.puffs = new Puffs(N, softDot(128), scene.fog));
  return backdrop.clouds = list;
})();

const moon = makeLights(scene, renderer, LOW ? 1024 : 2048);

/* =========================================================
   World
   ========================================================= */
const mats = makeMats();
const updaters = [];
const world = new THREE.Group();
scene.add(world);

const terrain = buildTerrain(world, mats);
const water = buildWater(world);
updaters.push(water.update);
const flora = buildFlora(world, mats, { low: LOW });
console.log('flora', flora.counts);
const built = buildStructures(world, mats);
updaters.push(...built.anim);
const life = buildLife(world, mats, { built, water, fog: scene.fog });
updaters.push(...life.anim);
// warm lamps: a handful of real point lights, the rest stay emissive only
addLamps(world, built.lights.sort((a, b) => b.i - a.i).slice(0, LOW ? 2 : 4));
bakeLight(world, moon, bakeShadow(renderer, scene, camera, moon));

/* =========================================================
   Post-processing (see post.js) and resolution
   ========================================================= */
const post = new Post(renderer, scene, camera, backdrop, { samples: HIGH ? 4 : 0, ao: !LOW });
let scale = 1; // lowered by the adaptive quality when the GPU cannot keep up
function fit() {
  renderer.setPixelRatio(basePR() * scale);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  post.setSize(renderer.domElement.width, renderer.domElement.height);
  stars.uniforms.uPR.value = renderer.getPixelRatio();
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
function setFocus(v) { post.uniforms.uTilt.value = v ? 1 : 0; btnFocus?.classList.toggle('on', v); btnFocus?.setAttribute('aria-pressed', v); }
btnOrbit?.addEventListener('click', () => setOrbit(!controls.autoRotate));
btnFocus?.addEventListener('click', () => setFocus(!post.uniforms.uTilt.value));
btnClean?.addEventListener('click', () => document.body.classList.add('clean'));
document.getElementById('show-ui')?.addEventListener('click', () => document.body.classList.remove('clean'));
addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k === 'o') setOrbit(!controls.autoRotate);
  else if (k === 'f') setFocus(!post.uniforms.uTilt.value);
  else if (k === 'h') document.body.classList.toggle('clean');
});
setOrbit(VIDEO);
setFocus(true);

/* =========================================================
   Loop (all animation is a function of loop time t ∈ [0, T))
   ========================================================= */
const t0 = performance.now();
let last = t0;
/* adaptive quality: hold the refresh rate of the display (up to 120 fps). When frames are
   missed the drawing resolution goes down a step, the last one without AO; after a calm while it is tried again.
   A step that does not help is undone, and the next try waits longer each time. */
const STEPS = [1, 0.85, 0.72, 0.6];
const perf = { dts: [], refresh: 1 / 50, step: 0, slow: 0, calm: 0, wait: 12, before: 0, retry: 2e4, until: 0 };
function setStep(n) { perf.step = n; scale = STEPS[n]; post.setAO(n < STEPS.length - 1); fit(); perf.dts.length = 0; perf.slow = perf.calm = 0; perf.skip = 10; }
function adapt(raw) {
  if (document.visibilityState !== 'visible' || raw > 0.25) { perf.dts.length = 0; perf.skip = 20; return; }
  if (perf.skip-- > 0) return;             // shader warm-up, tab switches, resizes
  if (perf.dts.push(raw) < 60) return;
  const d = perf.dts.sort((x, y) => x - y).slice(3, 54), avg = d.reduce((x, y) => x + y, 0) / d.length; // lone hiccups do not count
  perf.refresh = Math.max(1 / 120, Math.min(perf.refresh, d[14]));
  perf.dts = [];
  if (avg < perf.refresh * 1.2 && avg < 1 / 57) {
    perf.slow = perf.before = 0;
    if (perf.step && ++perf.calm > perf.wait) { perf.wait = Math.min(perf.wait * 2, 96); setStep(perf.step - 1); }
    return;
  }
  perf.calm = 0;
  // too many pixels make every frame late by the same; on time some, very late others, is a busy CPU
  if (d[50] - d[3] > perf.refresh * 1.6) { perf.slow = perf.before = 0; return; }
  if (++perf.slow < 3) return;
  // fewer pixels did not help: the limit is elsewhere, give the sharpness back
  if (perf.before && avg > perf.before * 0.88) {
    perf.before = 0; perf.until = performance.now() + perf.retry; perf.retry = Math.min(perf.retry * 2, 6e5);
    setStep(perf.step - 1); return;
  }
  if (perf.before) { perf.before = 0; perf.retry = 2e4; }
  if (performance.now() < perf.until || perf.step === STEPS.length - 1) return;
  perf.before = avg; setStep(perf.step + 1);
}
perf.skip = 60;
function frame(now) {
  const raw = (now - last) / 1000;
  const dt = Math.min(0.05, raw); last = now;
  if (FREEZE === null && !VIDEO) adapt(raw);
  const el = (now - t0) / 1000;
  const t = FREEZE !== null ? FREEZE % T : el % T;
  uTime.value = t;
  stars.uniforms.uT.value = t;
  post.uniforms.uT.value = t;
  for (const c of clouds) {
    const a = c.a + Math.sin(TAU * t / T + c.a) * 0.03;
    c.p.set(Math.cos(a) * c.r, c.y + Math.sin(TAU * t / T * 2 + c.r) * 0.6, Math.sin(a) * c.r);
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
  flora.updateLod(camera, renderer.domElement.height);
  post.render();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
requestAnimationFrame(() => document.body.classList.add('ready'));

window.__isla = { scene, camera, renderer, post, controls, mats, flora, terrain, updaters, uTime, perf };
