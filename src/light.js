import * as THREE from 'three';
import { clamp } from './util.js';

/* =========================================================
   Lights. None of them moves, so the rough materials do not run
   the generic light loop: they get the values below as constants
   (LIGHT_GLSL) and the lamps are baked once per vertex or instance.
   Glossy materials (roofs, lacquer, gold, water) use the real lights.
   ========================================================= */
const SKY = new THREE.Color(0x8e9de6), GROUND = new THREE.Color(0x3a3458), HEMI = 1.2;
const LAMP = new THREE.Color(0xffa04e), LAMP_DECAY = 1.6, ENV_INTENSITY = 0.55;
const sun = (hex, k, x, y, z) => ({ hex, k, pos: new THREE.Vector3(x, y, z), dir: new THREE.Vector3(x, y, z).normalize(), c: new THREE.Color(hex).multiplyScalar(k) });
const MOON = sun(0xd9d6ff, 2.6, -12, 22, 8), RIM = sun(0x8f7bff, 1.0, 8, 8, -16), UNDER = sun(0x6f78d8, 1.1, 12, -8, 14); // under: cool bounce that reads the rock underside
const lampUniform = { value: [0, 1, 2, 3].map(() => new THREE.Vector4(0, -1e4, 0, 1)) }, powerUniform = { value: new THREE.Vector4() };

/* night sky seen by the reflections; the same formula is integrated below for rough surfaces */
export const SKY_GLSL = `vec3 skyRadiance(float h){
  return mix(vec3(0.16,0.13,0.3), vec3(0.05,0.07,0.2), smoothstep(-0.1, 0.8, h)) + vec3(0.35,0.3,0.55) * exp(-abs(h) * 8.0) * 0.5; }`;
const radiance = h => {
  const s = THREE.MathUtils.smoothstep(h, -0.1, 0.8), e = Math.exp(-Math.abs(h) * 8) * 0.5;
  return [[0.16, 0.05, 0.35], [0.13, 0.07, 0.3], [0.3, 0.2, 0.55]].map(([a, b, c]) => a + (b - a) * s + c * e);
};
/* sky + hemisphere irradiance for a normal of height y, as a + y (b + y c) */
const AMBIENT = (() => {
  const E = ny => {
    const nx = Math.sqrt(1 - ny * ny), sum = [0, 0, 0]; let w = 0;
    for (let i = 0; i < 64; i++) for (let j = 0; j < 64; j++) {
      const y = (i + 0.5) / 32 - 1, a = (j + 0.5) / 32 * Math.PI, d = Math.max(0, y * ny + Math.sqrt(1 - y * y) * Math.cos(a) * nx);
      radiance(y).forEach((v, k) => { sum[k] += v * d; }); w += d;
    }
    const s = SKY.toArray(), g = GROUND.toArray();
    return sum.map((v, k) => v / w * Math.PI * ENV_INTENSITY + (g[k] + (s[k] - g[k]) * (ny * 0.5 + 0.5)) * HEMI);
  };
  const up = E(1), mid = E(0), dn = E(-1);
  return [mid, up.map((v, k) => (v - dn[k]) / 2), up.map((v, k) => (v + dn[k]) / 2 - mid[k])];
})();

const v3 = a => `vec3(${[...a].map(v => v.toFixed(5)).join(', ')})`;
export const LIGHT_GLSL = `
  vec3 ambientLight(vec3 n){ return ${v3(AMBIENT[0])} + n.y * (${v3(AMBIENT[1])} + n.y * ${v3(AMBIENT[2])})
    + ${v3(RIM.c)} * max(dot(n, ${v3(RIM.dir)}), 0.0) + ${v3(UNDER.c)} * max(dot(n, ${v3(UNDER.dir)}), 0.0); }
  const vec3 MOON_DIR = ${v3(MOON.dir)}, MOON_COLOR = ${v3(MOON.c)}, LAMP_COLOR = ${v3(LAMP)};
`;
/* light of the lamps at a point, folded in one vector: its dot with the normal is the irradiance */
export const LAMP_GLSL = `uniform vec4 uLamp[4]; uniform vec4 uLampPower;
  vec3 lampVector(vec3 p){ vec3 s = vec3(0.0);
    for (int i = 0; i < 4; i++) { vec3 l = uLamp[i].xyz - p; float d = length(l), f = d / uLamp[i].w; f *= f; f = clamp(1.0 - f * f, 0.0, 1.0);
      s += l / d * uLampPower[i] * f * f / max(pow(d, ${LAMP_DECAY.toFixed(1)}), 0.01); }
    return s; }
`;
export const lampUniforms = { uLamp: lampUniform, uLampPower: powerUniform };

export function makeLights(scene, renderer, shadowSize) {
  scene.add(new THREE.HemisphereLight(SKY, GROUND, HEMI));
  const [moon, rim, under] = [MOON, RIM, UNDER].map(l => { const d = new THREE.DirectionalLight(l.hex, l.k); d.position.copy(l.pos); return d; });
  moon.castShadow = true;
  moon.shadow.mapSize.set(shadowSize, shadowSize);
  Object.assign(moon.shadow.camera, { left: -17, right: 17, top: 17, bottom: -17, near: 1, far: 70 });
  moon.shadow.bias = -0.0003;
  moon.shadow.normalBias = 0.035;
  scene.add(moon, rim, under);

  // night-sky environment for reflections (water, lacquer, gold)
  const pm = new THREE.PMREMGenerator(renderer), es = new THREE.Scene();
  es.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `varying vec3 vP; ${SKY_GLSL}
      void main(){ gl_FragColor = vec4(skyRadiance(vP.y) + vec3(1.6,1.6,1.9) * smoothstep(0.995, 0.999, dot(vP, normalize(vec3(-0.45,0.8,0.3)))), 1.0); }`,
  })));
  const warm = new THREE.Mesh(new THREE.SphereGeometry(3, 12, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 2.2, 0.9) }));
  warm.position.set(20, -6, 30); es.add(warm);
  scene.environment = pm.fromScene(es, 0.02).texture;
  scene.environmentIntensity = ENV_INTENSITY;
  return moon;
}

export function addLamps(world, lamps) {
  lamps.forEach((l, i) => {
    const pl = new THREE.PointLight(LAMP, l.i * 6, l.d * 1.6, LAMP_DECAY);
    pl.position.copy(l.p);
    world.add(pl);
    lampUniform.value[i].set(l.p.x, l.p.y, l.p.z, pl.distance);
    powerUniform.value.setComponent(i, pl.intensity);
  });
}

/* ---------- load-time baking (after the shadow map is drawn) ---------- */
export function bakeLight(world, moon, readShadow) {
  const l = new THREE.Vector3(), p = new THREE.Vector3(), n = new THREE.Vector3(), s = new THREE.Vector3(), E = [0, 0, 0];
  const lamp = (at, out) => {
    out.set(0, 0, 0);
    lampUniform.value.forEach((L, i) => {
      l.set(L.x, L.y, L.z).sub(at); const d = l.length(); if (d > L.w) return;
      const f = clamp(1 - (d / L.w) ** 4);
      out.addScaledVector(l, powerUniform.value.getComponent(i) * f * f / Math.max(d ** LAMP_DECAY, 0.01) / d);
    });
    return out;
  };
  const irradiance = (at, nr, w) => {
    const rim = Math.max(0, nr.dot(RIM.dir)), un = Math.max(0, nr.dot(UNDER.dir)), la = Math.max(0, nr.dot(w));
    let mo = Math.max(0, nr.dot(MOON.dir));
    if (mo) mo *= readShadow(s.copy(at).addScaledVector(nr, moon.shadow.normalBias));
    ['r', 'g', 'b'].forEach((c, k) => {
      E[k] = AMBIENT[0][k] + nr.y * (AMBIENT[1][k] + nr.y * AMBIENT[2][k]) + RIM.c[c] * rim + UNDER.c[c] * un + MOON.c[c] * mo + LAMP[c] * la;
    });
    return E;
  };
  const w = new THREE.Vector3();
  world.updateMatrixWorld(true);
  world.traverse(m => {
    const mode = m.material?.userData.light;
    if (!mode || mode === 'pixel') return;
    if (!m.isInstancedMesh) { // one lamp vector per vertex
      const a = m.geometry.attributes.position, out = new Float32Array(a.count * 3);
      let any = false;
      for (let i = 0; i < a.count; i++) { lamp(p.fromBufferAttribute(a, i).applyMatrix4(m.matrixWorld), w); if (w.x || w.y || w.z) any = true; w.toArray(out, i * 3); }
      if (any) m.geometry.setAttribute('aLamp', new THREE.BufferAttribute(out, 3));
      return;
    }
    const e = m.instanceMatrix.array, extra = new Float32Array(m.count * 3), c = m.instanceColor?.array;
    for (let i = 0; i < m.count; i++) {
      const o = i * 16;
      p.set(e[o + 12], e[o + 13], e[o + 14]); lamp(p, w);
      if (mode === 'lamp') { w.toArray(extra, i * 3); continue; }
      // full light, one color for each face
      const ax = mode === 'faceZ' ? 8 : 4;
      n.set(e[o + ax], e[o + ax + 1], e[o + ax + 2]).normalize();
      irradiance(p, n.negate(), w).forEach((v, k) => { extra[i * 3 + k] = c[i * 3 + k] * v / Math.PI; });
      irradiance(p, n.negate(), w).forEach((v, k) => { c[i * 3 + k] *= v / Math.PI; });
    }
    if (mode !== 'lamp') m.instanceColor.needsUpdate = true; // the shadow pass already uploaded it
    const attr = new THREE.InstancedBufferAttribute(extra, 3);
    for (const g of m.userData.geos ?? [m.geometry]) g.setAttribute(mode === 'lamp' ? 'aLamp' : 'aBack', attr);
  });
}
