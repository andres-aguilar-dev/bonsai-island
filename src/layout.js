import * as THREE from 'three';
import { TAU, clamp, lerp, smooth, gauss, fbm, vnoise } from './util.js';

/* =========================================================
   Island layout: where everything sits (shared by every module)
   x → screen right-down, z → screen left-down, camera looks from +x +z
   ========================================================= */
export const R_ISL = 13;
export function edgeR(th) {
  return R_ISL * (1 + 0.05 * Math.sin(3 * th + 1.3) + 0.035 * Math.sin(5 * th + 0.4) + 0.02 * Math.sin(9 * th + 2.1) + 0.012 * Math.sin(17 * th + 0.7) + 0.006 * Math.sin(31 * th));
}

export const HILL = { x: -5, z: -5, top: 2.85, r0: 3.5, r1: 6.6 };
export const DIAG = Math.SQRT1_2;                          // stairs run along (1, 1)/√2 from the hill
export const STAIR = { s0: 3.25, s1: 7.15, y0: HILL.top, y1: 0.52, half: 0.6, n: 16 };
export const hillLocal = (x, z) => { const dx = x - HILL.x, dz = z - HILL.z; return { s: (dx + dz) * DIAG, q: (dz - dx) * DIAG }; };
export const fromHill = (s, q) => ({ x: HILL.x + (s - q) * DIAG, z: HILL.z + (s + q) * DIAG });
export const TORII_S = 7.85;

export const WATER_Y = 0.12;
export const POND = { x: -4.6, z: 4.6, r: 2.9 };
export const pondR = th => POND.r * (1 + 0.12 * Math.sin(2 * th + 1) + 0.08 * Math.sin(3 * th + 0.3) + 0.05 * Math.sin(5 * th + 2));
export function pondF(x, z) { // < 1 inside the pond
  const dx = x - POND.x, dz = z - POND.z;
  return Math.hypot(dx, dz) / pondR(Math.atan2(dz, dx));
}

const V = (x, z) => new THREE.Vector3(x, 0, z);
export const STREAM = new THREE.CatmullRomCurve3([V(-3.2, 5.9), V(-2.2, 6.8), V(-1.0, 7.7), V(0.0, 8.9), V(0.9, 10.2), V(1.7, 11.5), V(2.45, 12.8), V(3.0, 14.0)], false, 'centripetal');
export const STREAM_PTS = STREAM.getSpacedPoints(160);
export const streamY = t => lerp(WATER_Y, WATER_Y - 0.16, t);

export const BRIDGE = { x: -0.5, z: 8.3, dx: -0.8, dz: 0.6, span: 3.0, rise: 0.55, width: 0.95 };
export const TEA = { x: 6.7, z: -3.0, w: 3.0, d: 2.2, y: 0.62 };
export const ZEN = { x: 8.4, z: 2.4, w: 3.2, d: 2.1, y: 0.62 };
export const VIEW = { x: -2.95, z: 10.35, y: 0.5 };
export const BAMBOO = { x: 5.6, z: -8.6, r: 2.5 };
export const SHISHI = { x: -4.3, z: 1.55 };

// gravel path and stepping-stone paths
export const PATH_MAIN = new THREE.CatmullRomCurve3([V(0.9, 0.9), V(2.3, 1.5), V(3.7, 0.9), V(5.0, -0.4), V(6.3, -1.0)], false, 'centripetal');
export const PATH_STEP = new THREE.CatmullRomCurve3([V(2.3, 1.6), V(2.7, 3.4), V(2.1, 5.4), V(1.2, 6.8), V(0.62, 7.42)], false, 'centripetal');
export const PATH_VIEW = new THREE.CatmullRomCurve3([V(-1.55, 9.2), V(-2.2, 9.8), V(-2.75, 10.1)], false, 'centripetal');
export const PATH_POND = new THREE.CatmullRomCurve3([V(0.0, 1.6), V(-1.3, 1.2), V(-2.8, 1.2), V(-3.7, 1.5)], false, 'centripetal');
const MAIN_PTS = PATH_MAIN.getSpacedPoints(80);

export const CHERRIES = [
  { x: -1.4, z: 2.6, s: 1.08, seed: 11 },
  { x: -7.7, z: 1.0, s: 0.98, seed: 23 },
  { x: -7.5, z: -3.0, s: 0.82, seed: 37 },
  { x: 3.3, z: -3.4, s: 0.95, seed: 41 },
  { x: 9.6, z: -1.4, s: 0.86, seed: 53 },
  { x: 4.8, z: 6.0, s: 1.0, seed: 67 },
  { x: -2.4, z: -9.3, s: 0.8, seed: 71 },
  { x: 7.3, z: 8.3, s: 0.74, seed: 83 },
  { x: -10.0, z: 4.6, s: 0.72, seed: 97 },
  { x: -6.9, z: 7.4, s: 0.9, seed: 101, weep: true },
];
export const PINES = [
  { x: -1.7, z: -6.2, s: 0.95, seed: 5, lean: [0.5, 0.3] },
  { x: 3.1, z: 9.7, s: 0.8, seed: 9, lean: [0.2, 0.5] },
  { x: -9.4, z: -6.6, s: 0.9, seed: 13, lean: [-0.3, -0.2] },
  { x: 10.6, z: 4.6, s: 0.7, seed: 17, lean: [0.4, 0.1] },
];
export const MAPLES = [
  { x: 1.3, z: -6.6, s: 0.72, seed: 3 },
  { x: -5.4, z: 9.6, s: 0.62, seed: 7 },
  { x: 10.4, z: -5.4, s: 0.6, seed: 19 },
];

/* flat pads under buildings (circle or rotated box) */
const PADS = [
  { x: TEA.x, z: TEA.z + 0.3, w: TEA.w + 1.6, d: TEA.d + 2.0, y: TEA.y },
  { x: ZEN.x, z: ZEN.z, w: ZEN.w + 0.5, d: ZEN.d + 0.5, y: ZEN.y },
  { x: VIEW.x, z: VIEW.z, r: 1.6, y: VIEW.y },
];

/* distance from (x, z) to a polyline; also returns the parameter (0..1) of the closest point */
export function polyDist(x, z, pts) {
  let best = Infinity, bt = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const ex = b.x - a.x, ez = b.z - a.z, l2 = ex * ex + ez * ez;
    const u = clamp(((x - a.x) * ex + (z - a.z) * ez) / l2);
    const d = (x - a.x - ex * u) ** 2 + (z - a.z - ez * u) ** 2;
    if (d < best) { best = d; bt = (i + u) / (pts.length - 1); }
  }
  return { d: Math.sqrt(best), t: bt };
}

/* =========================================================
   Terrain height
   ========================================================= */
export function H(x, z) {
  let h = 0.5 + (fbm(x * 0.11 + 3.1, z * 0.11 - 1.7) - 0.5) * 0.9 + (vnoise(x * 0.9, z * 0.9) - 0.5) * 0.05;
  h += 0.5 * gauss(x, z, 9.8, 5.2, 2.6) + 0.45 * gauss(x, z, -9.6, 1.5, 2.4) + 0.3 * gauss(x, z, 6, 9.4, 2.2) + 0.35 * gauss(x, z, 2.5, -10.5, 2.4);

  // the temple hill: flat courtyard on top, rocky slope down
  const dx = x - HILL.x, dz = z - HILL.z, ang = Math.atan2(dz, dx);
  const rr = Math.hypot(dx, dz) * (1 + 0.07 * Math.sin(3 * ang + 0.7) + 0.04 * Math.sin(5 * ang + 2));
  const hk = smooth(HILL.r1, HILL.r0, rr);
  const top = HILL.top + (fbm(x * 0.7, z * 0.7) - 0.5) * 0.12 * smooth(2.4, 3.5, rr);
  h = lerp(h, top, hk);

  // stair corridor and the torii plaza at its foot
  const { s, q } = hillLocal(x, z);
  if (s > STAIR.s0 - 0.6 && s < TORII_S + 2.2) {
    const f = clamp((s - STAIR.s0) / (STAIR.s1 - STAIR.s0));
    const sy = lerp(STAIR.y0, STAIR.y1, f) - 0.05;
    const w = smooth(1.55, 0.8, Math.abs(q)) * smooth(STAIR.s0 - 0.6, STAIR.s0, s) * smooth(TORII_S + 2.2, TORII_S + 1.2, s);
    h = lerp(h, sy, w);
  }
  for (const p of PADS) {
    let d;
    if (p.r) d = Math.hypot(x - p.x, z - p.z) - p.r;
    else d = Math.max(Math.abs(x - p.x) - p.w / 2, Math.abs(z - p.z) - p.d / 2);
    h = lerp(h, p.y, smooth(0.9, 0, d));
  }

  // pond
  const pf = pondF(x, z);
  if (pf < 1.45) h = lerp(WATER_Y - 0.55 + 0.15 * pf, h, smooth(0.62, 1.3, pf));
  // stream bed
  const st = polyDist(x, z, STREAM_PTS);
  if (st.d < 1.4) {
    const bed = streamY(st.t) - 0.22;
    h = Math.min(h, lerp(bed, h, smooth(0.22, 1.2, st.d)));
  }
  // soft rounded lip
  const r = Math.hypot(x, z), e = edgeR(Math.atan2(z, x));
  h -= 0.22 * smooth(0.93, 1.0, r / e);
  return h;
}

/* =========================================================
   Ground color
   ========================================================= */
const C = {
  grass1: new THREE.Color(0x4c7030), grass2: new THREE.Color(0x3a5a27), grass3: new THREE.Color(0x64823a),
  moss: new THREE.Color(0x3c5a2a), soil: new THREE.Color(0x6a5440), rock: new THREE.Color(0x76736e),
  gravel: new THREE.Color(0xb9b1a2), gravel2: new THREE.Color(0xa59c8c), zen: new THREE.Color(0xd8d3c6),
  bank: new THREE.Color(0x5a5040), bed: new THREE.Color(0x3b4a40), pebble: new THREE.Color(0x8c8678),
  petal: new THREE.Color(0xe8b0c2), petal2: new THREE.Color(0xf4ccd8),
};
const _c = new THREE.Color();
export function groundColor(x, y, z, slope) {
  const n = fbm(x * 0.32 + 11, z * 0.32 - 7), n2 = vnoise(x * 2.3, z * 2.3);
  _c.copy(C.grass1).lerp(n > 0.5 ? C.grass3 : C.grass2, Math.abs(n - 0.5) * 2.2);
  _c.lerp(C.moss, clamp((0.45 - n2) * 1.5) * 0.5);
  // slopes: soil then rock
  _c.lerp(C.soil, smooth(0.35, 0.7, slope) * 0.8);
  _c.lerp(C.rock, smooth(0.62, 0.95, slope));
  // fallen-petal carpets under the cherries
  let pet = 0;
  for (const t of CHERRIES) pet = Math.max(pet, gauss(x, z, t.x, t.z, 2.4 * t.s));
  pet *= smooth(0.35, 0.75, fbm(x * 1.3 + 5, z * 1.3));
  _c.lerp(n2 > 0.5 ? C.petal : C.petal2, pet * 0.75 * (1 - slope));
  // temple courtyard
  const dh = Math.hypot(x - HILL.x, z - HILL.z);
  _c.lerp(n2 > 0.55 ? C.gravel2 : C.gravel, smooth(3.1, 2.7, dh) * (1 - slope));
  // torii plaza + main path
  const { s, q } = hillLocal(x, z);
  const plaza = smooth(1.5, 1.1, Math.abs(q)) * smooth(STAIR.s1 - 0.2, STAIR.s1 + 0.2, s) * smooth(TORII_S + 1.4, TORII_S + 1.0, s);
  const pd = polyDist(x, z, MAIN_PTS).d;
  const path = Math.max(plaza, smooth(0.62, 0.48, pd + (n2 - 0.5) * 0.12));
  _c.lerp(n2 > 0.6 ? C.gravel2 : C.gravel, path);
  // zen garden bed
  if (Math.abs(x - ZEN.x) < ZEN.w / 2 + 0.3 && Math.abs(z - ZEN.z) < ZEN.d / 2 + 0.3) _c.lerp(C.zen, 1);
  // tea-house pad: packed earth
  if (Math.abs(x - TEA.x) < TEA.w / 2 + 0.5 && Math.abs(z - TEA.z) < TEA.d / 2 + 0.5) _c.lerp(C.soil, 0.45);
  // pond banks and stream bed
  const pf = pondF(x, z);
  _c.lerp(C.bank, smooth(1.22, 1.02, pf));
  _c.lerp(C.bed, smooth(0.95, 0.7, pf));
  const st = polyDist(x, z, STREAM_PTS).d;
  _c.lerp(n2 > 0.5 ? C.pebble : C.bank, smooth(0.75, 0.45, st));
  _c.lerp(C.bed, smooth(0.32, 0.12, st));
  return _c;
}

/* is (x, z) free for scattering plants: away from paths, water, buildings */
export function clearAt(x, z, m = 0) {
  const r = Math.hypot(x, z);
  if (r > edgeR(Math.atan2(z, x)) * 0.97 - m) return false;
  if (pondF(x, z) < 1.12 + m * 0.3) return false;
  if (polyDist(x, z, STREAM_PTS).d < 0.75 + m) return false;
  if (polyDist(x, z, MAIN_PTS).d < 0.75 + m) return false;
  const { s, q } = hillLocal(x, z);
  if (s > STAIR.s0 - 0.6 && s < TORII_S + 1.5 && Math.abs(q) < 1.25 + m) return false;
  if (Math.hypot(x - HILL.x, z - HILL.z) < 2.95 + m) return false;
  if (Math.abs(x - TEA.x) < TEA.w / 2 + 0.9 + m && Math.abs(z - TEA.z) < TEA.d / 2 + 1.1 + m) return false;
  if (Math.abs(x - ZEN.x) < ZEN.w / 2 + 0.35 + m && Math.abs(z - ZEN.z) < ZEN.d / 2 + 0.35 + m) return false;
  if (Math.hypot(x - VIEW.x, z - VIEW.z) < 1.3 + m) return false;
  if (Math.hypot(x - BRIDGE.x, z - BRIDGE.z) < 1.8 + m) return false;
  return true;
}

/* slope of the terrain (0 flat, 1 vertical-ish) */
export function slopeAt(x, z) {
  const e = 0.12;
  const gx = (H(x + e, z) - H(x - e, z)) / (2 * e), gz = (H(x, z + e) - H(x, z - e)) / (2 * e);
  return clamp(Math.hypot(gx, gz) / 1.6);
}
