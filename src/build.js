import * as THREE from 'three';
import { TAU, T, clamp, lerp, smooth, rng, Bucket, M, mul, yawX, yawZ, taperTube, bendY, blobGeo, mossify, frac } from './util.js';
import {
  H, HILL, STAIR, TORII_S, fromHill, hillLocal, POND, pondR, WATER_Y, BRIDGE, TEA, ZEN, VIEW, SHISHI, PATH_MAIN, streamY,
} from './layout.js';

/* =========================================================
   Geometry kit
   ========================================================= */
const box = (w, h, d, sx = 1, sy = 1, sz = 1) => new THREE.BoxGeometry(w, h, d, sx, sy, sz);
const cyl = (rt, rb, h, n = 12, open = false) => new THREE.CylinderGeometry(rt, rb, h, n, 1, open);
const sph = (r, a = 12, b = 8) => new THREE.SphereGeometry(r, a, b);

const C = {
  lac: 0xc8391d, lacDark: 0x9e2a17, black: 0x1b1a1c, wood: 0x6e4a2e, dwood: 0x3d2919, lwood: 0x9a744c,
  plaster: 0xe9e3d3, stone: 0x8e8b83, dstone: 0x6f6c66, roof: 0x3a424b, roofU: 0x5e3c25, gold: 0xd9ab48,
  bronze: 0x5b5236, paper: 0xfff1d8, red: 0xc0282a, bamboo: 0x8aa24a, dbamboo: 0x6d7f36,
};

/* hip roof with concave slopes, upturned corners and corrugated tiles */
function roofGeo({ w, d, rise, over = 0.6, lift = 0.22, flare = 0.18, thick = 0.09, tile = 0.1, tileAmp = 0.02, segA = 44, segB = 12, top = C.roof, under = C.roofU, edge = C.dwood, ends = true }) {
  const W = w / 2 + over, D = d / 2 + over, Rr = Math.max(0, W - D);
  const sides = [[0, W, Rr, D, 0], [Math.PI, W, Rr, D, 0], [Math.PI / 2, D, 0, W, Rr], [-Math.PI / 2, D, 0, W, Rr]];
  const out = [], corners = [];
  const cT = new THREE.Color(top), cU = new THREE.Color(under), cE = new THREE.Color(edge), c = new THREE.Color();
  sides.forEach(([ry, Le, Lt, De, Dt], si) => {
    const pt = (a, b, layer) => {
      let x = lerp(a * Le, a * Lt, b), z = lerp(De, Dt, b);
      const ca = Math.pow(Math.abs(a), 4), fb = (1 - b) ** 2, f = flare * ca * fb;
      z += f; x += Math.sign(a) * f;
      let y = rise * Math.pow(b, 1.45) + lift * ca * fb;
      if (layer === 0) y += tileAmp * Math.abs(Math.sin(Math.PI * a * Le / tile)) * (1 - b * 0.4);
      else y -= thick;
      return [x, y, z];
    };
    const pos = [], col = [], idx = [];
    const vid = (layer, i, j) => layer * (segA + 1) * (segB + 1) + i * (segB + 1) + j;
    for (let layer = 0; layer < 2; layer++) for (let i = 0; i <= segA; i++) for (let j = 0; j <= segB; j++) {
      const a = i / segA * 2 - 1, b = j / segB;
      pos.push(...pt(a, b, layer));
      if (layer === 0) {
        const rib = Math.abs(Math.sin(Math.PI * a * Le / tile));
        c.copy(cT).multiplyScalar(0.72 + 0.32 * rib + (j % 2 ? 0.03 : 0));
      } else c.copy(cU).multiplyScalar(j % 2 ? 0.85 : 1);
      col.push(c.r, c.g, c.b);
    }
    for (let i = 0; i < segA; i++) for (let j = 0; j < segB; j++) {
      const A = vid(0, i, j), B = vid(0, i + 1, j), Cc = vid(0, i, j + 1), D2 = vid(0, i + 1, j + 1);
      idx.push(A, B, Cc, B, D2, Cc);
      const a2 = vid(1, i, j), b2 = vid(1, i + 1, j), c2 = vid(1, i, j + 1), d2 = vid(1, i + 1, j + 1);
      idx.push(a2, c2, b2, b2, c2, d2);
    }
    // fascia joining top and underside along the eave
    const f0 = pos.length / 3;
    for (let i = 0; i <= segA; i++) {
      const a = i / segA * 2 - 1;
      pos.push(...pt(a, 0, 0), ...pt(a, 0, 1));
      col.push(cE.r, cE.g, cE.b, cE.r, cE.g, cE.b);
      if (i) { const o = f0 + (i - 1) * 2; idx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    g.rotateY(ry);
    g.computeVertexNormals();
    out.push({ key: 'roof', geo: g });
    // hip ridges (on the two long sides cover all four corners)
    if (si < 2) for (const a of [-1, 1]) {
      const pts = [], rad = [];
      for (let j = 0; j <= 10; j++) { const p = pt(a, j / 10, 0); pts.push(new THREE.Vector3(p[0], p[1] + 0.035, p[2]).applyAxisAngle(new THREE.Vector3(0, 1, 0), ry)); rad.push(0.045); }
      out.push({ key: 'roof', geo: taperTube(pts, rad, 6), color: 0x2c3138 });
      const cp = pts[0];
      corners.push(cp.clone());
      // upturned hip-end tile
      out.push({ key: 'roof', geo: sph(0.07, 8, 6).scale(1, 0.7, 1).translate(cp.x, cp.y + 0.03, cp.z), color: 0x2c3138 });
    }
    // round tile ends along the eave
    if (ends) for (let k = -Math.floor(Le / tile); k < Math.floor(Le / tile); k++) {
      const a = ((k + 0.5) * tile) / Le;
      if (Math.abs(a) > 0.97) continue;
      const p = new THREE.Vector3(...pt(a, 0, 0)).applyAxisAngle(new THREE.Vector3(0, 1, 0), ry);
      const g2 = cyl(0.028, 0.028, 0.03, 8).rotateX(Math.PI / 2).rotateY(ry).translate(p.x, p.y - 0.012, p.z);
      out.push({ key: 'roof', geo: g2, color: 0x2a2f35 });
    }
  });
  if (Rr > 0) out.push({ key: 'roof', geo: box(Rr * 2 + 0.1, 0.12, 0.12).translate(0, rise + 0.04, 0), color: 0x2c3138 });
  return { parts: out, corners, apex: rise };
}

/* =========================================================
   Builder
   ========================================================= */
export function buildStructures(scene, mats) {
  const B = new Bucket();
  const R = rng(2024);
  const lights = [];    // warm lamp positions → point lights
  const anim = [];      // per-frame updaters
  const add = (key, geo, m, color, jit = 0.04, mult = 1) => B.add(key, geo, m, color, jit, R, mult);
  const addParts = (parts, m) => { for (const p of parts) add(p.key, p.geo, m, p.color ?? null, 0); };

  /* ---------- stone lanterns ---------- */
  function kasuga(x, z, s = 1, glow = true, ry = 0) {
    const y = H(x, z) - 0.03, m = M(x, y, z, ry, s);
    const st = (g, yy, col = C.stone) => { const gg = add('stone', g, mul(m, M(0, yy, 0)), col, 0.06); mossify(gg, 0.5, x * 7 + yy); };
    st(cyl(0.24, 0.27, 0.12, 6), 0.06);
    st(cyl(0.19, 0.22, 0.08, 6), 0.16);
    st(cyl(0.075, 0.085, 0.55, 14), 0.47);
    st(cyl(0.11, 0.11, 0.05, 14), 0.47);
    st(cyl(0.22, 0.16, 0.1, 6), 0.79);
    st(cyl(0.15, 0.15, 0.04, 6), 0.86);
    // fire box: six posts around a lit core
    for (let i = 0; i < 6; i++) { const a = i / 6 * TAU + Math.PI / 6; add('stone', box(0.045, 0.2, 0.045), mul(m, M(Math.cos(a) * 0.12, 0.98, Math.sin(a) * 0.12, -a)), C.stone, 0.05); }
    add(glow ? 'glow' : 'stone', cyl(0.1, 0.1, 0.18, 6), mul(m, M(0, 0.98, 0)), glow ? 0xffb35c : C.dstone, 0, glow ? 3.2 : 1);
    st(cyl(0.16, 0.14, 0.035, 6), 1.1);
    // roof with curled corners
    st(cyl(0.05, 0.33, 0.15, 6), 1.2);
    for (let i = 0; i < 6; i++) { const a = i / 6 * TAU; add('stone', sph(0.035, 6, 4), mul(m, M(Math.cos(a) * 0.32, 1.15, Math.sin(a) * 0.32)), C.stone, 0.05); }
    st(sph(0.06, 10, 8), 1.32);
    st(cyl(0.0, 0.05, 0.09, 10), 1.41);
    if (glow) lights.push({ p: new THREE.Vector3(x, y + 0.98 * s, z), i: 1.4 * s, d: 3.2 });
  }
  function yukimi(x, z, s = 1, ry = 0) { // snow-viewing lantern on curved legs, by the water
    const y = H(x, z) - 0.02, m = M(x, y, z, ry, s);
    for (let i = 0; i < 3; i++) {
      const a = i / 3 * TAU, pts = [], rad = [];
      for (let k = 0; k <= 6; k++) { const u = k / 6; pts.push(new THREE.Vector3(Math.cos(a) * lerp(0.4, 0.14, u), lerp(0, 0.48, Math.sin(u * Math.PI / 2)), Math.sin(a) * lerp(0.4, 0.14, u))); rad.push(0.045); }
      add('stone', taperTube(pts, rad, 6), m, C.stone, 0.05);
    }
    add('stone', cyl(0.2, 0.2, 0.06, 6), mul(m, M(0, 0.5, 0)), C.stone);
    add('glow', cyl(0.12, 0.12, 0.2, 6), mul(m, M(0, 0.63, 0)), 0xffb35c, 0, 3.2);
    for (let i = 0; i < 6; i++) { const a = i / 6 * TAU + Math.PI / 6; add('stone', box(0.04, 0.2, 0.04), mul(m, M(Math.cos(a) * 0.14, 0.63, Math.sin(a) * 0.14, -a)), C.stone); }
    const rf = add('stone', cyl(0.08, 0.62, 0.14, 6), mul(m, M(0, 0.8, 0)), C.stone);
    mossify(rf, 0.7, 3);
    add('stone', cyl(0.62, 0.6, 0.03, 6), mul(m, M(0, 0.72, 0)), C.dstone);
    add('stone', sph(0.07, 10, 8), mul(m, M(0, 0.92, 0)), C.stone);
    lights.push({ p: new THREE.Vector3(x, y + 0.63 * s, z), i: 1.6, d: 3.5 });
  }

  /* ---------- torii gate (span along local x) ---------- */
  function torii(m, { span = 2.2, h = 2.6, r = 0.11, plaque = true }) {
    for (const sx of [-1, 1]) {
      add('lac', cyl(r * 0.86, r, h, 18), mul(m, M(sx * span / 2, h / 2, 0, 0, 1, 1, 1, 0, -sx * 0.03)), C.lac, 0.03);
      add('black', cyl(r * 1.28, r * 1.34, 0.3, 18), mul(m, M(sx * span / 2, 0.15, 0)), C.black, 0.02);
      add('black', cyl(r * 1.15, r * 1.15, 0.06, 18), mul(m, M(sx * (span / 2 - 0.02), h - 0.02, 0)), C.black, 0.02);
      add('lac', box(0.08, 0.16, 0.2), mul(m, M(sx * (span / 2 + r + 0.05), h * 0.76, 0)), C.lacDark, 0.02);
    }
    add('lac', box(span + 0.75, 0.15, 0.1), mul(m, M(0, h * 0.76, 0)), C.lac, 0.02);
    add('lac', bendY(box(span + 1.15, 0.14, 0.17, 32, 1, 1), 0.1, (span + 1.15) / 2), mul(m, M(0, h + 0.04, 0)), C.lac, 0.02);
    add('black', bendY(box(span + 1.5, 0.12, 0.24, 32, 1, 1), 0.17, (span + 1.5) / 2), mul(m, M(0, h + 0.17, 0)), C.black, 0.02);
    add('lac', box(0.1, h * 0.22, 0.08), mul(m, M(0, h * 0.88, 0)), C.lac, 0.02);
    if (plaque) {
      add('black', box(0.34, 0.46, 0.06), mul(m, M(0, h * 0.88, 0.03)), C.black, 0);
      add('gold', box(0.26, 0.38, 0.03), mul(m, M(0, h * 0.88, 0.06)), C.gold, 0);
    }
  }

  /* ---------- the five-storey pagoda ---------- */
  {
    const S = 0.78, yb0 = HILL.top - 0.02;
    const m0 = M(HILL.x, yb0, HILL.z, Math.PI / 4, S);
    const P = (key, geo, x, y, z, color, ry = 0, sx = 1, sy = 1, sz = 1, jit = 0.04, mult = 1) => add(key, geo, mul(m0, M(x, y, z, ry, sx, sy, sz)), color, jit, mult);
    // podium + steps
    const pod = P('stone', box(3.5, 0.5, 3.5), 0, 0.25, 0, C.stone, 0, 1, 1, 1, 0.05);
    mossify(pod, 0.4, 1);
    P('stone', box(3.6, 0.07, 3.6), 0, 0.53, 0, 0xa19d94);
    for (let i = 0; i < 3; i++) P('stone', box(1.2, 0.17, 0.32), 0, 0.085 + i * 0.165, 1.75 + 0.32 * (2 - i) + 0.02, C.stone);
    let yb = 0.56;
    for (let i = 0; i < 5; i++) {
      const s = 2.0 - i * 0.24, h = i === 0 ? 1.0 : 0.7, hs = s / 2;
      if (i > 0) { // balcony + railing
        P('wood', box(s + 0.55, 0.07, s + 0.55), 0, yb + 0.035, 0, C.dwood);
        const rr = hs + 0.22;
        for (let k = 0; k < 4; k++) {
          const ry = k * Math.PI / 2;
          for (let p = -rr; p <= rr + 1e-3; p += rr / 4) add('lac', cyl(0.018, 0.018, 0.22, 6), mul(m0, M(0, 0, 0, ry), M(p, yb + 0.18, rr)), C.lac);
          add('lac', box(rr * 2 + 0.04, 0.035, 0.04), mul(m0, M(0, 0, 0, ry), M(0, yb + 0.29, rr)), C.lac);
          add('lac', box(rr * 2, 0.025, 0.03), mul(m0, M(0, 0, 0, ry), M(0, yb + 0.15, rr)), C.lac);
        }
      }
      // walls, posts, beams
      P('plaster', box(s - 0.08, h, s - 0.08), 0, yb + h / 2, 0, C.plaster, 0, 1, 1, 1, 0.02);
      for (let k = 0; k < 4; k++) {
        const ry = k * Math.PI / 2, mk = mul(m0, M(0, 0, 0, ry));
        for (const px of [-hs, -hs / 3, hs / 3]) add('lac', cyl(0.05, 0.05, h, 10), mul(mk, M(px, yb + h / 2, hs)), C.lac, 0.03);
        add('lac', box(s + 0.04, 0.09, 0.07), mul(mk, M(0, yb + h - 0.05, hs)), C.lac, 0.03);
        add('lac', box(s + 0.04, 0.07, 0.06), mul(mk, M(0, yb + 0.05, hs)), C.lac, 0.03);
        // central bay: doors on the ground floor, lattice windows above
        const bw = s / 3 - 0.1;
        if (i === 0) {
          const open = k === 0;
          add('glow', box(bw, h - 0.18, 0.02), mul(mk, M(0, yb + h / 2, hs - 0.03)), 0xffa850, 0, open ? 3.4 : 1.6);
          for (const sd of [-1, 1]) {
            const dx = open ? sd * (bw / 2 + bw / 4 - 0.02) : sd * bw / 4;
            add('wood', box(bw / 2 - 0.01, h - 0.18, 0.04), mul(mk, M(dx, yb + h / 2, hs + (open ? 0.05 : 0.01))), 0x4a2a1a, 0.03);
            for (let rI = 0; rI < 4; rI++) for (let cI = 0; cI < 2; cI++) add('gold', sph(0.014, 6, 4), mul(mk, M(dx + (cI - 0.5) * bw / 4, yb + 0.2 + rI * 0.18, hs + (open ? 0.075 : 0.035))), C.gold, 0);
          }
          // side windows
          for (const sd of [-1, 1]) {
            add('glow', box(bw * 0.6, 0.32, 0.02), mul(mk, M(sd * s / 3, yb + h * 0.58, hs - 0.02)), 0xffa850, 0, 1.4);
            for (let b = 0; b < 5; b++) add('wood', box(0.018, 0.34, 0.03), mul(mk, M(sd * s / 3 + (b - 2) * bw * 0.13, yb + h * 0.58, hs + 0.005)), C.dwood, 0);
          }
        } else {
          add('glow', box(bw, h * 0.55, 0.02), mul(mk, M(0, yb + h * 0.5, hs - 0.02)), 0xffa850, 0, 1.25 + (i % 2) * 0.4);
          for (let b = 0; b < 7; b++) add('wood', box(0.016, h * 0.56, 0.03), mul(mk, M((b - 3) * bw / 7, yb + h * 0.5, hs + 0.005)), C.dwood, 0);
          for (let b = 0; b < 3; b++) add('wood', box(bw, 0.016, 0.03), mul(mk, M(0, yb + h * (0.3 + b * 0.2), hs + 0.005)), C.dwood, 0);
        }
        // three-step brackets carrying the eaves
        const yk = yb + h;
        for (let p = -hs; p <= hs + 1e-3; p += s / 6) {
          add('wood', box(0.1, 0.07, 0.16), mul(mk, M(p, yk + 0.035, hs + 0.08)), 0x8a5a32, 0.04);
          add('wood', box(0.08, 0.06, 0.24), mul(mk, M(p, yk + 0.1, hs + 0.15)), 0x7a4e2c, 0.04);
          add('wood', box(0.07, 0.05, 0.3), mul(mk, M(p, yk + 0.155, hs + 0.24)), 0x8a5a32, 0.04);
        }
        add('lac', box(s + 0.5, 0.05, 0.05), mul(mk, M(0, yk + 0.06, hs + 0.2)), C.lac, 0.03);
      }
      const roof = roofGeo({ w: s + 0.4, d: s + 0.4, rise: 0.45, over: 0.58 - i * 0.03, lift: 0.24, flare: 0.2, segA: 48, segB: 12 });
      const ry0 = yb + h + 0.18;
      addParts(roof.parts, mul(m0, M(0, ry0, 0)));
      // wind bells at the corners
      for (const c of roof.corners) {
        add('gold', cyl(0.025, 0.05, 0.09, 10), mul(m0, M(c.x, ry0 + c.y - 0.11, c.z)), C.gold, 0);
        add('gold', cyl(0.005, 0.005, 0.08, 4), mul(m0, M(c.x, ry0 + c.y - 0.04, c.z)), C.gold, 0);
      }
      yb = ry0 + 0.1;
    }
    // sōrin spire
    const ys = yb + 0.25;
    P('roof', box(0.42, 0.22, 0.42), 0, ys - 0.1, 0, 0x2c3138);
    P('gold', cyl(0.18, 0.22, 0.16, 16), 0, ys + 0.08, 0, C.gold);
    P('gold', cyl(0.05, 0.06, 2.0, 10), 0, ys + 1.15, 0, C.gold);
    for (let k = 0; k < 9; k++) P('gold', new THREE.TorusGeometry(0.17 - k * 0.006, 0.025, 6, 20).rotateX(Math.PI / 2), 0, ys + 0.35 + k * 0.13, 0, C.gold);
    P('gold', cyl(0.0, 0.2, 0.12, 12), 0, ys + 1.6, 0, C.gold);
    for (let k = 0; k < 4; k++) P('gold', box(0.03, 0.22, 0.1), Math.cos(k * Math.PI / 2) * 0.1, ys + 1.82, Math.sin(k * Math.PI / 2) * 0.1, C.gold, -k * Math.PI / 2);
    P('gold', sph(0.08, 12, 8), 0, ys + 2.08, 0, C.gold);
    P('gold', cyl(0.0, 0.04, 0.12, 8), 0, ys + 2.2, 0, C.gold);
    // chains with bells to the top roof corners
    const topRoofY = yb - 0.1, topCorner = 0.58 - 4 * 0.03 + (2.0 - 4 * 0.24 + 0.4) / 2;
    for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const a = new THREE.Vector3(0, ys + 1.25, 0), b = new THREE.Vector3(sx * (topCorner + 0.18), topRoofY + 0.28, sz * (topCorner + 0.18));
      const pts = [], rad = [];
      for (let k = 0; k <= 10; k++) { const u = k / 10; const p = a.clone().lerp(b, u); p.y -= Math.sin(Math.PI * u) * 0.18; pts.push(p); rad.push(0.008); }
      add('gold', taperTube(pts, rad, 4), m0, C.gold, 0);
    }
    const door = new THREE.Vector3(0, 0.56 + 0.5, 1.0 * 0.95).applyMatrix4(m0);
    lights.push({ p: door, i: 3.5, d: 5 });
    lights.push({ p: new THREE.Vector3(0, 0.56 + 2.2, 0.9).applyMatrix4(m0), i: 0.9, d: 3 });
  }

  /* ---------- stairs with a tunnel of small torii ---------- */
  {
    const { s0, s1, y0, y1, n, half } = STAIR, ds = (s1 - s0) / n, dy = (y0 - y1) / n;
    for (let i = 0; i < n; i++) {
      const sm = s0 + (i + 0.5) * ds, top = y0 - (i + 1) * dy, p = fromHill(sm, 0);
      const g = add('stone', box(half * 2, 0.55, ds + 0.03, 4, 1, 2), M(p.x, top - 0.275, p.z, Math.PI / 4 + (R() - 0.5) * 0.02), [0x8f8b83, 0x99958c, 0x85827a][i % 3], 0.08);
      mossify(g, 0.35, i * 3);
      for (const q of [-1, 1]) {
        const pc = fromHill(sm, q * (half + 0.1));
        const cg = add('stone', box(0.2, 0.3, ds + 0.02), M(pc.x, top + 0.1, pc.z, Math.PI / 4), 0x7d7a73, 0.08);
        mossify(cg, 0.7, i * 5 + q);
      }
      if (i % 2 === 0) {
        const pt = fromHill(sm, 0);
        torii(M(pt.x, top, pt.z, Math.PI / 4), { span: 1.72, h: 1.7, r: 0.065, plaque: false });
      }
    }
    // main torii at the foot of the stairs
    const pt = fromHill(TORII_S, 0);
    torii(M(pt.x, H(pt.x, pt.z) - 0.02, pt.z, Math.PI / 4, 1.0), { span: 2.5, h: 2.9, r: 0.12 });
    for (const q of [-1, 1]) { const p = fromHill(TORII_S + 0.9, q * 1.55); kasuga(p.x, p.z, 1.05, true, Math.PI / 4); }
    for (const q of [-1, 1]) { const p = fromHill(2.75, q * 1.05); kasuga(p.x, p.z, 0.9, true, Math.PI / 4); }
  }

  /* ---------- incense burner in front of the pagoda ---------- */
  const censer = fromHill(2.05, 0);
  {
    const y = HILL.top, m = M(censer.x, y, censer.z, Math.PI / 4);
    add('stone', box(0.7, 0.15, 0.7), mul(m, M(0, 0.075, 0)), C.stone);
    const prof = [[0, 0], [0.22, 0.02], [0.3, 0.12], [0.32, 0.24], [0.27, 0.32], [0.29, 0.35], [0, 0.35]].map(([a, b]) => new THREE.Vector2(a, b));
    add('gold', new THREE.LatheGeometry(prof, 20), mul(m, M(0, 0.32, 0)), C.bronze, 0);
    for (let k = 0; k < 3; k++) { const a = k / 3 * TAU; add('gold', cyl(0.03, 0.025, 0.2, 6), mul(m, M(Math.cos(a) * 0.2, 0.25, Math.sin(a) * 0.2)), C.bronze, 0); }
    for (let k = 0; k < 4; k++) { const a = k / 4 * TAU + Math.PI / 4; add('gold', cyl(0.015, 0.015, 0.35, 6), mul(m, M(Math.cos(a) * 0.2, 0.85, Math.sin(a) * 0.2)), C.bronze, 0); }
    add('gold', cyl(0.04, 0.36, 0.16, 4), mul(m, M(0, 1.08, 0, Math.PI / 4)), C.bronze, 0);
    add('gold', sph(0.05, 8, 6), mul(m, M(0, 1.2, 0)), C.gold, 0);
    add('glow', cyl(0.24, 0.24, 0.02, 16), mul(m, M(0, 0.68, 0)), 0xff7a3a, 0, 2.2);
  }

  /* ---------- jizō statues with red bibs ---------- */
  for (let k = 0; k < 3; k++) {
    const p = fromHill(1.7 + k * 0.42, -2.2), y = H(p.x, p.z), m = M(p.x, y, p.z, Math.PI / 4 + (k - 1) * 0.1, 0.9 + k * 0.05);
    add('stone', box(0.3, 0.1, 0.26), mul(m, M(0, 0.05, 0)), C.dstone);
    add('stone', new THREE.CapsuleGeometry(0.1, 0.16, 4, 10), mul(m, M(0, 0.3, 0)), 0x9b978e);
    add('stone', sph(0.085, 12, 10), mul(m, M(0, 0.5, 0)), 0x9b978e);
    add('cloth', cyl(0.07, 0.15, 0.12, 14), mul(m, M(0, 0.38, 0.01)), C.red, 0.05);
    add('cloth', cyl(0.06, 0.095, 0.06, 14), mul(m, M(0, 0.58, 0)), C.red, 0.05);
  }

  /* ---------- arched bridge ---------- */
  {
    const { x, z, dx, dz, span: L, rise, width } = BRIDGE;
    const yb = 0.5, m = M(x, yb, z, yawX(dx, dz));
    const arch = u => rise * (1 - (2 * u - 1) ** 2); // u: 0..1 along the span
    const P = u => new THREE.Vector3(-L / 2 + u * L, arch(u), 0);
    const np = 26;
    for (let i = 0; i < np; i++) {
      const u = (i + 0.5) / np, p = P(u), sl = Math.atan(-4 * rise * (2 * u - 1) / L);
      add('wood', box(L / np * 0.95, 0.05, width), mul(m, M(p.x, p.y, 0, 0, 1, 1, 1, 0, sl)), [0x8a6340, 0x7c5838, 0x936b45][i % 3], 0.06);
    }
    for (const sz of [-1, 1]) {
      // side beams (lacquered), posts, rails
      const beam = [], br = [], top = [], tr = [], mid = [], mr = [];
      for (let k = 0; k <= 24; k++) {
        const u = k / 24, p = P(u);
        beam.push(new THREE.Vector3(p.x, p.y - 0.06, sz * width / 2)); br.push(0.05);
        top.push(new THREE.Vector3(p.x, p.y + 0.5, sz * (width / 2 - 0.02))); tr.push(0.025);
        mid.push(new THREE.Vector3(p.x, p.y + 0.26, sz * (width / 2 - 0.02))); mr.push(0.016);
      }
      add('lac', taperTube(beam, br, 6), m, C.lac, 0.02);
      add('lac', taperTube(top, tr, 6), m, C.lac, 0.02);
      add('lac', taperTube(mid, mr, 5), m, C.lac, 0.02);
      for (let k = 0; k <= 6; k++) {
        const u = k / 6, p = P(u);
        add('lac', cyl(0.035, 0.035, 0.56, 8), mul(m, M(p.x, p.y + 0.24, sz * (width / 2 - 0.02))), C.lac, 0.02);
        if (k === 0 || k === 6) {
          add('gold', sph(0.06, 10, 8).scale(1, 1.25, 1), mul(m, M(p.x, p.y + 0.6, sz * (width / 2 - 0.02))), C.gold, 0);
          add('gold', cyl(0, 0.035, 0.08, 8), mul(m, M(p.x, p.y + 0.71, sz * (width / 2 - 0.02))), C.gold, 0);
        }
      }
      for (const u of [0.22, 0.78]) {
        const p = P(u);
        add('lac', cyl(0.05, 0.05, p.y + 0.7, 8), mul(m, M(p.x, (p.y - 0.7) / 2, sz * width * 0.4)), C.lacDark, 0.02);
      }
    }
    for (const u of [0.22, 0.78]) { const p = P(u); add('lac', box(0.08, 0.06, width * 0.9), mul(m, M(p.x, p.y - 0.12, 0)), C.lacDark); }
  }

  /* ---------- tea house ---------- */
  {
    const { x, z, w, d, y } = TEA;
    const m = M(x, y, z, 0);
    const fh = 0.42, eh = 2.0, hw = w / 2, hd = d / 2;
    const P = (key, geo, px, py, pz, color, ry = 0, jit = 0.04, mult = 1) => add(key, geo, mul(m, M(px, py, pz, ry)), color, jit, mult);
    // foundation stones + posts
    const posts = [];
    for (const px of [-hw, -hw / 3, hw / 3, hw]) for (const pz of [-hd, hd]) posts.push([px, pz]);
    for (const pz of [0]) for (const px of [-hw, hw]) posts.push([px, pz]);
    for (const [px, pz] of posts) {
      const g = P('stone', blobGeo({ detail: 1, amp: 0.2, seed: px * 3 + pz }).scale(0.13, 0.08, 0.13), px, 0.02, pz, C.stone);
      P('wood', box(0.1, eh, 0.1), px, eh / 2, pz, C.wood, 0, 0.05);
    }
    // floor, veranda planks, step stone
    P('wood', box(w, 0.08, d), 0, fh, 0, C.dwood);
    for (let k = 0; k < 10; k++) P('wood', box(w + 0.6, 0.04, 0.072), 0, fh - 0.01, hd + 0.08 + k * 0.075, [0x8b6644, 0x7d5a3a, 0x94704c][k % 3], 0.05);
    for (const px of [-hw - 0.25, 0, hw + 0.25]) P('wood', box(0.08, fh, 0.08), px, fh / 2, hd + 0.75, C.wood);
    const st = P('stone', blobGeo({ detail: 2, amp: 0.15, seed: 4 }).scale(0.5, 0.12, 0.3), 0, 0.08, hd + 1.15, 0x9a958c, 0, 0.05);
    mossify(st, 0.3, 2);
    // front: shoji panels with kumiko lattice; centre bay half open
    const sh = 1.3;
    for (let b = 0; b < 3; b++) {
      const cx = -hw + w / 6 + b * w / 3;
      for (const half of [-1, 1]) {
        const open = b === 1 && half === 1;
        const px = cx + half * w / 12 + (open ? -w / 6 + 0.02 : 0), pz = hd + (open ? 0.05 : 0);
        P('paper', box(w / 6 - 0.03, sh, 0.02), px, fh + sh / 2 + 0.04, pz, C.paper, 0, 0.02);
        for (let k = 0; k <= 3; k++) P('wood', box(0.02, sh, 0.03), px - (w / 12 - 0.015) + k * (w / 6 - 0.03) / 3, fh + sh / 2 + 0.04, pz + 0.012, C.dwood, 0, 0);
        for (let k = 0; k <= 6; k++) P('wood', box(w / 6 - 0.03, 0.02, 0.03), px, fh + 0.04 + k * sh / 6, pz + 0.012, C.dwood, 0, 0);
      }
    }
    // interior glow seen through the opening + a hanging scroll
    P('glow', box(w / 6 - 0.04, sh, 0.02), -hw + w / 2 + w / 12, fh + sh / 2 + 0.04, hd - 0.4, 0xffb060, 0, 0, 2.6);
    P('cloth', box(0.28, 0.7, 0.01), -hw + w / 2 + w / 12, fh + 0.85, hd - 0.38, 0xe9dcc0, 0, 0);
    // tatami floor inside
    P('cloth', box(w - 0.1, 0.02, d - 0.1), 0, fh + 0.05, 0, 0xb9b071, 0, 0);
    // transom + plaster above
    P('plaster', box(w, eh - fh - sh - 0.08, 0.05), 0, (fh + sh + 0.06 + eh) / 2, hd - 0.01, C.plaster, 0, 0.02);
    P('wood', box(w + 0.1, 0.1, 0.12), 0, fh + sh + 0.08, hd, C.wood);
    P('wood', box(w + 0.1, 0.12, 0.12), 0, eh, hd, C.wood);
    // sides: plaster with a round window (glowing paper behind a lattice)
    for (const sx of [-1, 1]) {
      P('plaster', box(0.05, eh - fh, d), sx * hw, (eh + fh) / 2, 0, C.plaster, 0, 0.02);
      P('glow', cyl(0.36, 0.36, 0.06, 28).rotateZ(Math.PI / 2), sx * (hw + 0.005), fh + 0.85, 0, 0xffad5c, 0, 0, 2.2);
      P('wood', new THREE.TorusGeometry(0.37, 0.035, 8, 32).rotateY(Math.PI / 2), sx * (hw + 0.03), fh + 0.85, 0, C.dwood, 0, 0);
      for (let k = -2; k <= 2; k++) P('wood', box(0.02, Math.sqrt(0.36 ** 2 - (k * 0.12) ** 2) * 2, 0.018), sx * (hw + 0.04), fh + 0.85, k * 0.12, C.dwood, 0, 0);
      P('wood', box(0.02, 0.018, 0.72), sx * (hw + 0.04), fh + 0.85, 0, C.dwood, 0, 0);
    }
    P('plaster', box(w, eh - fh, 0.05), 0, (eh + fh) / 2, -hd, C.plaster, 0, 0.02);
    // roof
    const roof = roofGeo({ w: w, d: d, rise: 0.95, over: 0.6, lift: 0.14, flare: 0.12, segA: 40, segB: 12, top: 0x343a41, tile: 0.11 });
    addParts(roof.parts, mul(m, M(0, eh + 0.06, 0)));
    // noren curtain + paper lanterns at the eaves
    for (let k = 0; k < 3; k++) P('cloth', box(w / 3 / 3 - 0.02, 0.42, 0.01), -hw + w / 2 + (k - 1) * (w / 9) + w / 6 - w / 6, fh + sh - 0.2, hd + 0.09, 0x23345e, 0, 0.03);
    for (const sx of [-1, 1]) {
      const lp = new THREE.Vector3(sx * (hw + 0.3), eh - 0.35, hd + 0.5).applyMatrix4(m);
      chochin(lp, 0.62, 0xd8402a);
      add('wood', cyl(0.006, 0.006, 0.3, 4), M(lp.x, lp.y + 0.33, lp.z), C.black, 0);
      lights.push({ p: lp, i: 0.9, d: 3 });
    }
    lights.push({ p: new THREE.Vector3(0.4, fh + 0.9, hd + 0.4).applyMatrix4(m), i: 2.6, d: 5 });
    // stone wash basin (tsukubai) with a bamboo spout
    const tb = new THREE.Vector3(x - hw - 0.85, 0, z + hd + 0.9);
    const ty = H(tb.x, tb.z);
    const bprof = [[0, 0], [0.25, 0], [0.3, 0.12], [0.28, 0.3], [0.22, 0.32], [0.2, 0.25], [0, 0.24]].map(([a, b]) => new THREE.Vector2(a, b));
    const bg = add('stone', new THREE.LatheGeometry(bprof, 18), M(tb.x, ty - 0.02, tb.z), 0x8a867e, 0.05);
    mossify(bg, 0.8, 5);
    add('glow', cyl(0.2, 0.2, 0.01, 18), M(tb.x, ty + 0.27, tb.z), 0x2a4a66, 0, 0.6);
    add('bamboo', cyl(0.03, 0.03, 0.55, 8), M(tb.x + 0.42, ty + 0.27, tb.z), C.dbamboo);
    add('bamboo', cyl(0.022, 0.022, 0.45, 8).rotateZ(Math.PI / 2), M(tb.x + 0.22, ty + 0.5, tb.z, 0, 1, 1, 1, 0, -0.15), C.bamboo);
    add('bamboo', cyl(0.018, 0.018, 0.35, 6).rotateZ(Math.PI / 2), M(tb.x + 0.05, ty + 0.34, tb.z + 0.12, 0.6), C.lwood);
  }

  /* ---------- zen garden: raked gravel around three rocks ---------- */
  {
    const { x, z, w, d, y } = ZEN;
    const rocks = [[-0.85, -0.15, 0.42], [0.75, 0.3, 0.3], [0.2, -0.55, 0.2]];
    const g = new THREE.PlaneGeometry(w, d, 260, 170).rotateX(-Math.PI / 2);
    const p = g.attributes.position, col = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const px = p.getX(i), pz = p.getZ(i);
      let pat = Math.cos(TAU * pz / 0.09), near = 9;
      for (const [rx, rz, rr] of rocks) {
        const dd = Math.hypot(px - rx, pz - rz) - rr;
        if (dd < near) near = dd;
      }
      if (near < 0.42) pat = Math.cos(TAU * near / 0.09);
      const edge = Math.min(w / 2 - Math.abs(px), d / 2 - Math.abs(pz));
      const hgt = 0.014 * (0.5 + 0.5 * pat) * smooth(0, 0.08, edge);
      p.setY(i, hgt);
      const k = 0.82 + 0.18 * (0.5 + 0.5 * pat);
      col[i * 3] = 0.84 * k; col[i * 3 + 1] = 0.82 * k; col[i * 3 + 2] = 0.77 * k;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.computeVertexNormals();
    add('stone', g, M(x, y + 0.01, z), null, 0);
    for (const [sx, sz, len, vert] of [[0, d / 2, w, 0], [0, -d / 2, w, 0], [w / 2, 0, d, 1], [-w / 2, 0, d, 1]]) {
      add('wood', vert ? box(0.12, 0.12, len + 0.12) : box(len + 0.12, 0.12, 0.12), M(x + sx, y + 0.02, z + sz), 0x4a3a2c, 0.03);
    }
    rocks.forEach(([rx, rz, rr], i) => {
      const rg = add('stone', blobGeo({ detail: 3, amp: 0.22, freq: 1.3, seed: 40 + i, flatBottom: 0.1, dark: 0.35 }), M(x + rx, y + 0.02, z + rz, i * 1.7, rr, rr * (1.1 - i * 0.2), rr * 0.85), [0x6d6b66, 0x7c7972, 0x5f5d59][i], 0.04);
      mossify(rg, 0.4, i);
      // moss ring around each rock
      add('foliage', new THREE.RingGeometry(rr * 0.85, rr * 1.15, 24).rotateX(-Math.PI / 2), M(x + rx, y + 0.026, z + rz), 0x3f5e2c, 0.05);
    });
  }

  /* ---------- paper lanterns (chōchin) ---------- */
  function chochin(p, s = 1, color = 0xe04a2c, light = 3) {
    const prof = [];
    for (let k = 0; k <= 24; k++) {
      const u = k / 24, r = 0.12 * Math.pow(Math.sin(Math.PI * (0.08 + u * 0.84)), 0.7) * (k % 2 ? 0.97 : 1);
      prof.push(new THREE.Vector2(r, u * 0.3 - 0.15));
    }
    add('glow', new THREE.LatheGeometry(prof, 16), M(p.x, p.y, p.z, 0, s), color, 0, light);
    add('black', cyl(0.06, 0.06, 0.03, 12), M(p.x, p.y + 0.15 * s, p.z, 0, s), C.black, 0);
    add('black', cyl(0.06, 0.06, 0.03, 12), M(p.x, p.y - 0.15 * s, p.z, 0, s), C.black, 0);
  }
  // a string of lanterns along the main path
  {
    const L = PATH_MAIN.getLength(), n = 5, poles = [];
    for (let k = 0; k < n; k++) {
      const u = 0.06 + k / (n - 1) * 0.86, p = PATH_MAIN.getPointAt(u), tg = PATH_MAIN.getTangentAt(u);
      const x = p.x + tg.z * 0.78, z = p.z - tg.x * 0.78, y = H(x, z);
      add('wood', cyl(0.035, 0.045, 2.0, 8), M(x, y + 1.0, z), C.dwood, 0.05);
      add('wood', box(0.1, 0.06, 0.1), M(x, y + 2.0, z), C.dwood);
      poles.push(new THREE.Vector3(x, y + 1.95, z));
    }
    for (let k = 0; k < n - 1; k++) {
      const a = poles[k], b = poles[k + 1], pts = [], rad = [];
      for (let i = 0; i <= 12; i++) { const u = i / 12; const q = a.clone().lerp(b, u); q.y -= Math.sin(Math.PI * u) * 0.35; pts.push(q); rad.push(0.006); }
      add('black', taperTube(pts, rad, 4), null, 0x222024, 0);
      for (const u of [0.25, 0.5, 0.75]) {
        const q = a.clone().lerp(b, u); q.y -= Math.sin(Math.PI * u) * 0.35 + 0.2;
        chochin(q, 0.55, (k + u * 4) % 2 < 1 ? 0xe04a2c : 0xfff0d0, 2.6);
      }
      const mid = a.clone().lerp(b, 0.5); mid.y -= 0.55;
      lights.push({ p: mid, i: 0.7, d: 2.6 });
    }
  }

  /* ---------- lanterns around the island ---------- */
  kasuga(3.3, 2.35, 0.85, true, 0.4);
  kasuga(5.0, -1.65, 0.8, true, 0);
  kasuga(VIEW.x - 0.9, VIEW.z + 0.55, 0.8, true, 0.3);
  kasuga(ZEN.x - 1.9, ZEN.z + 1.25, 0.75, true, 0.2);
  { const th = 0.3, r = pondR(th) * 1.05; yukimi(POND.x + Math.cos(th) * r, POND.z + Math.sin(th) * r, 0.78, 0.2); }

  /* ---------- red umbrella + bench at the viewing spot ---------- */
  {
    const { x, z } = VIEW, y = H(x, z), m = M(x, y, z, 0.6);
    for (const [lx, lz] of [[-0.55, -0.18], [0.55, -0.18], [-0.55, 0.18], [0.55, 0.18]]) add('wood', box(0.06, 0.36, 0.06), mul(m, M(lx, 0.18, lz)), C.dwood);
    add('wood', box(1.3, 0.05, 0.5), mul(m, M(0, 0.38, 0)), C.wood);
    add('cloth', box(1.36, 0.02, 0.56), mul(m, M(0, 0.415, 0)), C.red, 0.03);
    add('cloth', box(1.36, 0.16, 0.01), mul(m, M(0, 0.34, 0.28)), C.red, 0.03);
    const um = mul(m, M(0.25, 0, -0.35, 0, 1, 1, 1, 0.12, -0.08));
    add('bamboo', cyl(0.025, 0.025, 2.1, 8), mul(um, M(0, 1.05, 0)), C.lwood);
    add('cloth', cyl(0.04, 1.05, 0.34, 32, true), mul(um, M(0, 2.0, 0)), 0xc42b26, 0.02);
    add('cloth', cyl(0.035, 0.035, 0.08, 10), mul(um, M(0, 2.2, 0)), 0xc42b26, 0.02);
    for (let k = 0; k < 16; k++) {
      const a = k / 16 * TAU;
      add('wood', box(1.0, 0.012, 0.012), mul(um, M(Math.cos(a) * 0.52, 2.0, Math.sin(a) * 0.52, -a, 1, 1, 1, 0, -0.32)), C.lwood, 0);
    }
    // tea set on the bench
    add('stone', cyl(0.05, 0.04, 0.07, 12), mul(m, M(-0.3, 0.46, 0.05)), 0x2b3a3a, 0);
    add('stone', cyl(0.04, 0.03, 0.05, 12), mul(m, M(-0.15, 0.45, 0.08)), 0x2b3a3a, 0);
    add('wood', box(0.3, 0.02, 0.2), mul(m, M(-0.22, 0.43, 0.06)), 0x3a2416, 0);
  }

  /* ---------- bamboo fence in front of the grove ---------- */
  {
    const a = new THREE.Vector3(3.6, 0, -6.3), b = new THREE.Vector3(8.6, 0, -5.1);
    const len = a.distanceTo(b), ry = yawX(b.x - a.x, b.z - a.z);
    const np = Math.round(len / 0.9);
    for (let k = 0; k <= np; k++) {
      const p = a.clone().lerp(b, k / np), y = H(p.x, p.z);
      add('bamboo', cyl(0.035, 0.04, 1.1, 8), M(p.x, y + 0.5, p.z), C.dbamboo, 0.06);
    }
    for (let k = 0; k < np; k++) {
      const p = a.clone().lerp(b, (k + 0.5) / np), y = H(p.x, p.z);
      for (const hh of [0.3, 0.6, 0.88]) add('bamboo', cyl(0.018, 0.018, len / np + 0.04, 6).rotateZ(Math.PI / 2), M(p.x, y + hh, p.z, ry), C.bamboo, 0.06);
      for (let v = 0; v < 5; v++) {
        const q = a.clone().lerp(b, (k + 0.1 + v * 0.2) / np), yq = H(q.x, q.z);
        add('bamboo', cyl(0.014, 0.014, 0.95, 6), M(q.x, yq + 0.47, q.z, 0, 1, 1, 1, 0, 0), C.bamboo, 0.08);
        for (const hh of [0.3, 0.6, 0.88]) add('black', box(0.03, 0.03, 0.05), M(q.x, yq + hh, q.z, ry), 0x1e1c1a, 0);
      }
    }
  }

  /* ---------- shishi-odoshi: bamboo that fills, tips and clacks ---------- */
  let shishiTube;
  const shishi = { pours: [] };
  {
    const { x, z } = SHISHI;
    const y = H(x, z), ry = yawZ(POND.x - x, POND.z - z);
    const m = M(x, y, z, ry);
    for (const sx of [-0.09, 0.09]) add('bamboo', cyl(0.03, 0.03, 0.55, 8), mul(m, M(sx, 0.27, 0)), C.dbamboo, 0.05);
    add('bamboo', cyl(0.012, 0.012, 0.22, 6).rotateZ(Math.PI / 2), mul(m, M(0, 0.42, 0)), C.lwood, 0);
    const sg = add('stone', blobGeo({ detail: 1, amp: 0.2, seed: 8 }), mul(m, M(0, 0.06, -0.36, 0, 0.14, 0.08, 0.14)), C.stone);
    // feed pipe dripping into the tube mouth
    add('bamboo', cyl(0.035, 0.035, 0.85, 8), mul(m, M(0.25, 0.42, 0.35)), C.dbamboo, 0.05);
    add('bamboo', cyl(0.022, 0.022, 0.32, 8).rotateZ(Math.PI / 2), mul(m, M(0.12, 0.8, 0.35, 0, 1, 1, 1, 0, -0.25)), C.bamboo, 0.05);
    add('glow', cyl(0.006, 0.006, 0.12, 4), mul(m, M(-0.03, 0.7, 0.35)), 0x8fc6ff, 0, 1.3);
    const tube = new THREE.Group();
    tube.position.set(0, 0.42, 0);
    const prof = [];
    for (let k = 0; k <= 30; k++) { const u = k / 30, node = Math.abs(u - 0.45) < 0.02 ? 1.12 : 1; prof.push(new THREE.Vector2(0.045 * node, u * 0.95 - 0.33)); }
    const tg = new THREE.LatheGeometry(prof, 12).rotateX(Math.PI / 2);
    const col = new Float32Array(tg.attributes.position.count * 3);
    const cc = new THREE.Color(C.bamboo);
    for (let i = 0; i < col.length / 3; i++) { col[i * 3] = cc.r; col[i * 3 + 1] = cc.g; col[i * 3 + 2] = cc.b; }
    tg.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const tm = new THREE.Mesh(tg, mats.bamboo);
    tm.castShadow = true;
    tube.add(tm);
    const g = new THREE.Group();
    g.matrixAutoUpdate = false; g.matrix.copy(m);
    g.add(tube);
    scene.add(g);
    shishiTube = tube;
    const CYC = 6, mouth = new THREE.Vector3(0, 0.3, 0.7).applyMatrix4(m);
    shishi.mouth = mouth; shishi.CYC = CYC;
    anim.push(t => {
      const u = (t % CYC) / CYC;
      let a;
      if (u < 0.78) a = -0.32 + 0.14 * (u / 0.78) ** 2;
      else if (u < 0.84) a = lerp(-0.18, 0.55, smooth(0.78, 0.84, u));
      else if (u < 0.9) a = 0.55;
      else if (u < 0.945) a = lerp(0.55, -0.38, smooth(0.9, 0.945, u));
      else a = lerp(-0.38, -0.32, smooth(0.945, 1, u));
      tube.rotation.x = a;
    });
  }

  const meshes = B.build(scene, mats, { noShadow: ['glow'] });
  return { meshes, lights, anim, shishi, censer: new THREE.Vector3(censer.x, HILL.top + 1.25, censer.z) };
}
