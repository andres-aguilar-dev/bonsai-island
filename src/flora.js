import * as THREE from 'three';
import { TAU, clamp, lerp, smooth, rng, fbm, vnoise, gauss, Bucket, M, taperTube, blobGeo, mossify, windify, detailify } from './util.js';
import { matte, baked } from './materials.js';
import {
  H, edgeR, CHERRIES, PINES, MAPLES, BAMBOO, POND, pondF, pondR, WATER_Y, STREAM_PTS, polyDist, clearAt, slopeAt,
  HILL, PATH_STEP, PATH_VIEW, PATH_POND, hillLocal, fromHill, STAIR, TORII_S, TEA, ZEN,
} from './layout.js';

/* =========================================================
   Shared small geometries
   ========================================================= */
export function flowerGeo() { // 5-petal blossom facing +z
  const s = new THREE.Shape();
  for (let i = 0; i <= 20; i++) {
    const a = i / 20 * TAU, r = 0.55 + 0.45 * Math.abs(Math.cos(a * 2.5)) - 0.12 * Math.pow(Math.abs(Math.cos(a * 2.5)), 12);
    const x = Math.cos(a) * r, y = Math.sin(a) * r;
    if (i === 0) s.moveTo(x, y); else s.lineTo(x, y);
  }
  const g = new THREE.ShapeGeometry(s, 1);
  // cup it a little
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setZ(i, (p.getX(i) ** 2 + p.getY(i) ** 2) * 0.25);
  g.deleteAttribute('uv');
  g.computeVertexNormals();
  return g;
}
export function petalGeo() { // single petal lying in XZ
  const s = new THREE.Shape();
  s.moveTo(0, -0.5);
  s.bezierCurveTo(0.45, -0.25, 0.42, 0.35, 0.12, 0.5);
  s.lineTo(0, 0.4); s.lineTo(-0.12, 0.5);
  s.bezierCurveTo(-0.42, 0.35, -0.45, -0.25, 0, -0.5);
  const g = new THREE.ShapeGeometry(s, 3).rotateX(-Math.PI / 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setY(i, (p.getX(i) ** 2) * 0.3);
  g.deleteAttribute('uv');
  g.computeVertexNormals();
  return g;
}
/* light stand-ins for a blossom and a petal a few pixels wide: same area, same facing */
const flowerFar = () => new THREE.BufferGeometry()
  .setAttribute('position', new THREE.Float32BufferAttribute([0, 1, 2, 3, 4].flatMap(i => [Math.cos(i / 5 * TAU) * 0.86, Math.sin(i / 5 * TAU) * 0.86, 0.12]), 3))
  .setAttribute('normal', new THREE.Float32BufferAttribute(Array(5).fill([0, 0, 1]).flat(), 3))
  .setIndex([0, 1, 2, 0, 2, 3, 0, 3, 4]);
const petalFar = () => new THREE.BufferGeometry()
  .setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0.5, 0.36, 0.03, 0, 0, 0, -0.5, -0.36, 0.03, 0], 3))
  .setAttribute('normal', new THREE.Float32BufferAttribute(Array(4).fill([0, 1, 0]).flat(), 3))
  .setIndex([0, 1, 2, 0, 2, 3]);
function bladeTuft({ blades = 8, h = 0.22, w = 0.028, lean = 0.45, seed = 1, segs = 3 } = {}) {
  const R = rng(seed), pos = [], col = [], idx = [];
  for (let b = 0; b < blades; b++) {
    const az = b / blades * TAU + R() * 0.8, hh = h * (0.55 + R() * 0.6), ln = lean * (0.5 + R());
    const ox = (R() - 0.5) * 0.06, oz = (R() - 0.5) * 0.06;
    const px = -Math.sin(az), pz = Math.cos(az), base = pos.length / 3;
    for (let i = 0; i <= segs; i++) {
      const u = i / segs, ww = w * (1 - u * 0.92);
      const cx = ox + Math.cos(az) * ln * u * u * hh, cz = oz + Math.sin(az) * ln * u * u * hh, cy = u * hh * (1 - ln * u * 0.25);
      pos.push(cx + px * ww, cy, cz + pz * ww, cx - px * ww, cy, cz - pz * ww);
      const k = lerp(0.42, 1.05, u);
      col.push(k, k, k, k, k, k);
      if (i) { const a = base + (i - 1) * 2; idx.push(a, a + 1, a + 2); if (segs > 1) idx.push(a + 1, a + 3, a + 2); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  // blades: light from above, normals pointing up-ish read better
  const n = g.attributes.normal;
  for (let i = 0; i < n.count; i++) { const v = new THREE.Vector3(n.getX(i) * 0.4, 1, n.getZ(i) * 0.4).normalize(); n.setXYZ(i, v.x, v.y, v.z); }
  return g;
}

const _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _e = new THREE.Euler();
const Z = new THREE.Vector3(0, 0, 1);
function mat4(p, q, s) { return new THREE.Matrix4().compose(p, q, s); }
const white = geo => {
  if (!geo.attributes.color) geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 3).fill(1), 3));
  return geo;
};
/* Instances are split in square tiles so each one is culled and picks its detail on its own.
   `far` is the light geometry, used while a tile is drawn under `px` pixels per world unit. */
function inst(scene, geo, mat, list, { cast = true, far = null, px = 95, tile = 9, lods = null } = {}) {
  white(geo); if (far) white(far);
  const tiles = new Map(), out = new THREE.Group();
  for (const it of list) {
    const key = tile ? Math.floor((it.m.elements[12] + 13.5) / tile) + '_' + Math.floor((it.m.elements[14] + 13.5) / tile) : 0;
    if (!tiles.has(key)) tiles.set(key, []);
    tiles.get(key).push(it);
  }
  for (const part of tiles.values()) {
    // each tile has its own geometry shells (shared buffers) to hang the baked light on
    const shell = g => { const s = new THREE.BufferGeometry().setIndex(g.index); for (const k in g.attributes) s.setAttribute(k, g.attributes[k]); return s; };
    const near = shell(geo), light = far && shell(far);
    const m = new THREE.InstancedMesh(near, mat, part.length);
    m.userData.geos = far ? [near, light] : [near];
    part.forEach((it, i) => { m.setMatrixAt(i, it.m); m.setColorAt(i, it.c); });
    m.castShadow = cast; m.receiveShadow = true;
    m.computeBoundingSphere();
    m.boundingSphere.radius += 0.3; // room for the wind
    if (far) lods.push({ mesh: m, near, far: light, px });
    out.add(m);
  }
  scene.add(out);
  return out;
}

/* Blossoms that sit inside the solid core of a foliage puff can never be seen: drop them. */
function dropBuried(flowers, puffs) {
  const CELL = 0.8, grid = new Map(), p = new THREE.Vector3(), q = new THREE.Vector3(), at = v => Math.floor(v / CELL);
  for (const { m } of puffs) {
    const it = { inv: m.clone().invert() }, [x, y, z] = m.elements.slice(12), r = m.getMaxScaleOnAxis();
    for (let i = at(x - r); i <= at(x + r); i++) for (let j = at(y - r); j <= at(y + r); j++) for (let k = at(z - r); k <= at(z + r); k++) {
      const key = i + ',' + j + ',' + k;
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key).push(it);
    }
  }
  return flowers.filter(f => {
    p.setFromMatrixPosition(f.m);
    return !grid.get(at(p.x) + ',' + at(p.y) + ',' + at(p.z))?.some(o => q.copy(p).applyMatrix4(o.inv).lengthSq() < 0.62 * 0.62);
  });
}
const col = h => new THREE.Color(h);
const pick = (R, arr) => arr[Math.floor(R() * arr.length)];

/* =========================================================
   Flora
   ========================================================= */
export function buildFlora(scene, mats, { low = false } = {}) {
  const B = new Bucket();
  const DENS = low ? 0.5 : 1;
  const lists = { blossom: [], maple: [], pine: [], bush: [], flower: [], leaf: [], culm: [], grass: [], fern: [], petal: [] };
  const blossomBlob = blobGeo({ detail: 2, amp: 0.26, freq: 2.6, amp2: 0.16, freq2: 8, seed: 2, dark: 0.6 });
  const pineBlob = blobGeo({ detail: 3, amp: 0.16, freq: 3.0, amp2: 0.32, freq2: 17, seed: 5, dark: 0.7, flatBottom: 0.3 });
  const bushBlob = blobGeo({ detail: 2, amp: 0.16, freq: 2.0, amp2: 0.12, freq2: 8, seed: 9, dark: 0.5, flatBottom: 0.5 });
  const flower = flowerGeo(), petal = petalGeo();

  const addFlowersOn = (R, c, r, n, colors, size, upOnly = 0.1) => {
    for (let i = 0; i < n; i++) {
      const d = new THREE.Vector3(R() - 0.5, R() * (1 + upOnly) - 0.5 + upOnly, R() - 0.5).normalize();
      _p.copy(c).add(new THREE.Vector3(d.x * r.x, d.y * r.y, d.z * r.z).multiplyScalar(0.93));
      _q.setFromUnitVectors(Z, d);
      const k = size * (0.75 + R() * 0.5);
      lists.flower.push({ m: mat4(_p, _q, _s.set(k, k, k)), c: col(pick(R, colors)) });
    }
  };

  /* ---------- cherry & maple: recursive branching ---------- */
  const SAKURA_PINK = [0xffb7cb, 0xffa3bf, 0xffc8d7, 0xf890b1, 0xffd6e2, 0xfcaac2];
  const SAKURA_WHITE = [0xffe0e8, 0xffd0dc, 0xffe9ef, 0xfcc4d3, 0xffd8e2];
  const MAPLE_RED = [0xb02a22, 0xc83d26, 0x9a2420, 0xd5562c, 0xa8301f];
  function growTree({ x, z, s, seed, weep = false }, kind) {
    const R = rng(seed);
    const y0 = H(x, z) - 0.15;
    const isMaple = kind === 'maple';
    const bark = isMaple ? 0x4a3832 : 0x3a2b2a;
    const palette = isMaple ? MAPLE_RED : (R() < 0.45 ? SAKURA_WHITE : SAKURA_PINK);
    const maxL = 4;
    const tips = [];
    function branch(p0, dir, len, rad, lvl) {
      const segs = lvl < 2 ? 7 : 5;
      const side = new THREE.Vector3(R() - 0.5, (R() - 0.5) * 0.3, R() - 0.5).cross(dir).normalize();
      const bend = len * (0.1 + R() * 0.14);
      const pts = [], radii = [];
      for (let i = 0; i <= segs; i++) {
        const u = i / segs;
        const p = p0.clone().addScaledVector(dir, len * u).addScaledVector(side, bend * Math.sin(Math.PI * u));
        if (weep && lvl >= 2) p.y -= len * 0.9 * u * u;
        if (i) { p.x += (R() - 0.5) * len * 0.035; p.z += (R() - 0.5) * len * 0.035; }
        pts.push(p);
        radii.push(rad * lerp(1, 0.68, u));
      }
      if (lvl === 0) { radii[0] *= 1.7; radii[1] *= 1.2; }
      B.add('bark', taperTube(pts, radii, lvl < 2 ? 9 : 5), null, bark, 0.06, R);
      const end = pts[segs], ed = end.clone().sub(pts[segs - 1]).normalize();
      if (weep && lvl >= 2) for (let i = 1; i <= segs; i++) tips.push({ p: pts[i], d: ed, small: true });
      if (lvl >= maxL) { tips.push({ p: end, d: ed }); return; }
      if (lvl >= maxL - 1) tips.push({ p: pts[Math.floor(segs / 2)], d: ed, mid: true });
      const nC = lvl === 0 ? 3 + (R() < 0.45 ? 1 : 0) : (R() < 0.35 ? 3 : 2);
      const az0 = R() * TAU;
      for (let c = 0; c < nC; c++) {
        const az = az0 + c / nC * TAU + (R() - 0.5) * 0.9;
        const spread = lvl === 0 ? 0.8 + R() * 0.2 : 0.4 + R() * 0.35;
        const outv = new THREE.Vector3(Math.cos(az), 0, Math.sin(az));
        const nd = ed.clone().multiplyScalar(Math.cos(spread)).addScaledVector(outv, Math.sin(spread));
        if (weep) nd.y = lvl >= 1 ? -0.35 : Math.max(nd.y, 0.45);
        else nd.y = Math.max(nd.y, lvl === 0 ? 0.35 : 0.12);
        nd.normalize();
        branch(end, nd, len * (0.66 + R() * 0.14), rad * 0.6, lvl + 1);
      }
    }
    const trunkDir = new THREE.Vector3((R() - 0.5) * 0.35, 1, (R() - 0.5) * 0.35).normalize();
    branch(new THREE.Vector3(x, y0, z), trunkDir, (isMaple ? 1.1 : 1.35) * s * (weep ? 1.25 : 1), (isMaple ? 0.15 : 0.2) * s, 0);

    // foliage clusters at the tips
    const target = isMaple ? lists.maple : lists.blossom;
    for (const t of tips) {
      const n = t.small ? 2 : t.mid ? 3 : 5 + Math.floor(R() * 3);
      for (let i = 0; i < n; i++) {
        const k = s * (t.small ? 0.13 + R() * 0.07 : (isMaple ? 0.15 : 0.17) + R() * 0.14) * (t.mid ? 0.85 : 1);
        _p.copy(t.p).addScaledVector(t.d, k * 0.6).add(new THREE.Vector3((R() - 0.5) * k * 3.2, (R() - 0.35) * k * 1.8, (R() - 0.5) * k * 3.2));
        _e.set(R() * TAU, R() * TAU, R() * TAU); _q.setFromEuler(_e);
        const sc = new THREE.Vector3(k * (0.9 + R() * 0.3), k * (0.65 + R() * 0.2), k * (0.9 + R() * 0.3));
        const c = col(pick(R, palette));
        target.push({ m: mat4(_p, _q, sc), c });
        if (!isMaple) if (R() < DENS) addFlowersOn(R, _p.clone(), sc, t.small ? 2 : 5, [0xffffff, 0xfff2f6, 0xffe1ea, palette[0]], 0.05 * s);
      }
    }
  }
  for (const t of CHERRIES) growTree(t, 'cherry');
  for (const t of MAPLES) growTree(t, 'maple');

  /* ---------- black pines: leaning trunk, cloud-pruned pads ---------- */
  for (const t of PINES) {
    const R = rng(t.seed), s = t.s;
    const y0 = H(t.x, t.z) - 0.15;
    const pts = [], radii = [];
    for (let i = 0; i <= 10; i++) {
      const u = i / 10;
      pts.push(new THREE.Vector3(
        t.x + t.lean[0] * 2.2 * s * Math.pow(u, 1.3) + Math.sin(u * 7 + t.seed) * 0.12 * s,
        y0 + u * 3.6 * s,
        t.z + t.lean[1] * 2.2 * s * Math.pow(u, 1.3) + Math.cos(u * 6 + t.seed) * 0.12 * s));
      radii.push(0.2 * s * lerp(1, 0.35, u) * (i === 0 ? 1.6 : 1));
    }
    B.add('bark', taperTube(pts, radii, 9), null, 0x3d3229, 0.05, R);
    const pad = (c, k) => {
      for (let n = 0; n < 4 + Math.floor(R() * 3); n++) {
        _p.copy(c).add(new THREE.Vector3((R() - 0.5) * k * 1.6, (R() - 0.5) * k * 0.3, (R() - 0.5) * k * 1.6));
        _q.setFromEuler(_e.set(0, R() * TAU, 0));
        const sc = new THREE.Vector3(k * (0.55 + R() * 0.25), k * (0.26 + R() * 0.08), k * (0.55 + R() * 0.25));
        lists.pine.push({ m: mat4(_p, _q, sc), c: col(pick(R, [0x2f4b2b, 0x36552f, 0x2a4227, 0x3d5d33])) });
      }
    };
    const nb = 7;
    for (let b = 0; b < nb; b++) {
      const u = 0.38 + b / nb * 0.6;
      const i0 = Math.floor(u * 10), base = pts[i0];
      const az = b * 2.4 + R() * 0.8, len = s * (1.3 - u * 0.6) * (0.8 + R() * 0.4);
      const bp = [], br = [];
      for (let i = 0; i <= 5; i++) {
        const v = i / 5;
        bp.push(base.clone().add(new THREE.Vector3(Math.cos(az) * len * v, -0.25 * s * Math.sin(Math.PI * v) + v * v * 0.25 * s, Math.sin(az) * len * v)));
        br.push(0.07 * s * (1 - v * 0.7));
      }
      B.add('bark', taperTube(bp, br, 5), null, 0x3d3229, 0.05, R);
      pad(bp[5].clone().add(new THREE.Vector3(0, 0.12 * s, 0)), 0.85 * s);
    }
    pad(pts[10].clone().add(new THREE.Vector3(0, 0.15 * s, 0)), 1.0 * s);
  }

  /* ---------- bamboo grove ---------- */
  {
    const R = rng(55);
    const prof = [];
    // a ring only where the profile changes: each internode is a straight tube
    const ring = (y, node) => prof.push(new THREE.Vector2(node * (1 - y * 0.25), y));
    for (let i = 0; i <= 11; i++) {
      const y = i / 11, n = 0.07 / 11, e = 0.0025;
      if (i) { ring(y - n - e, 1); ring(y - n, 1.13); }
      if (i < 11) { if (!i) ring(0, 1.13); ring(y + n, 1.13); ring(y + n + e, 1); }
    }
    const culm = new THREE.LatheGeometry(prof, 8);
    culm.deleteAttribute('uv');
    const lg = new THREE.PlaneGeometry(1, 0.16, 4, 1).translate(0.5, 0, 0);
    { const p = lg.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i); p.setY(i, p.getY(i) * Math.sin(Math.PI * Math.min(1, x * 1.05)) ); p.setZ(i, -x * x * 0.18); } lg.rotateX(-Math.PI / 2); lg.deleteAttribute('uv'); lg.computeVertexNormals(); }
    let placed = 0;
    for (let a = 0; a < 400 && placed < 64; a++) {
      const r = Math.sqrt(R()) * BAMBOO.r, th = R() * TAU;
      const x = BAMBOO.x + Math.cos(th) * r * 1.3, z = BAMBOO.z + Math.sin(th) * r * 0.8;
      if (!clearAt(x, z, -0.3)) continue;
      placed++;
      const h = 3.6 + R() * 2.2, rad = 0.045 + R() * 0.025, y0 = H(x, z) - 0.1;
      const lx = (R() - 0.5) * 0.12, lz = (R() - 0.5) * 0.12;
      const rot = new THREE.Quaternion().setFromEuler(_e.set(lx, 0, lz));
      lists.culm.push({ m: mat4(new THREE.Vector3(x, y0, z), rot, new THREE.Vector3(rad, h, rad)), c: col(pick(R, [0x7c9a3c, 0x8aa645, 0x6e8c33, 0x98a84e, 0x7a9040])) });
      for (let l = 0; l < 46; l++) {
        const u = 0.5 + R() * 0.5, az = R() * TAU, off = 0.06 + R() * 0.35;
        const lp = new THREE.Vector3(Math.cos(az) * off, u * h, Math.sin(az) * off).applyQuaternion(rot).add(new THREE.Vector3(x, y0, z));
        _q.setFromEuler(_e.set(0, -az + (R() - 0.5) * 0.6, -(0.25 + R() * 0.7), 'YXZ'));
        const k = 0.24 + R() * 0.14;
        lists.leaf.push({ m: mat4(lp, _q.clone(), new THREE.Vector3(k, k, k)), c: col(pick(R, [0x5d8a32, 0x6f9a3c, 0x4f7a2b, 0x80a648])) });
      }
    }
    lists.culmGeo = culm; lists.leafGeo = lg;
  }

  /* ---------- trimmed azalea bushes ---------- */
  {
    const R = rng(91);
    const spots = [];
    for (const a of [-0.4, 0.4, 1.9, 2.4, -2.0, -2.6, 3.4, 4.0]) spots.push({ x: HILL.x + Math.cos(a + 0.8) * 3.2, z: HILL.z + Math.sin(a + 0.8) * 3.2 });
    for (const q of [-1.5, 1.5]) { const p = fromHill(TORII_S + 0.2, q * 1.25); spots.push(p); }
    spots.push({ x: TEA.x - 2.1, z: TEA.z + 0.3 }, { x: TEA.x + 2.0, z: TEA.z + 1.0 }, { x: ZEN.x - 2.0, z: ZEN.z + 1.3 });
    for (let a = 0; a < 7; a++) { const th = 2.2 + a * 0.55; const r = pondR(th) * 1.28; spots.push({ x: POND.x + Math.cos(th) * r, z: POND.z + Math.sin(th) * r }); }
    for (let a = 0; a < 60 && spots.length < 34; a++) {
      const th = R() * TAU, r = Math.sqrt(R()) * 11;
      const x = Math.cos(th) * r, z = Math.sin(th) * r;
      if (clearAt(x, z, 0.3) && slopeAt(x, z) < 0.35) spots.push({ x, z });
    }
    const FL = [[0xd8337a, 0xe8559a, 0xf07ab0], [0xf2f0f4, 0xffffff, 0xf4dbe6], [0xe24a6a, 0xff6f8e, 0xd93a5a]];
    for (const sp of spots) {
      const n = 2 + Math.floor(R() * 3), fl = pick(R, FL);
      for (let i = 0; i < n; i++) {
        const k = 0.28 + R() * 0.2;
        const x = sp.x + (R() - 0.5) * 0.7, z = sp.z + (R() - 0.5) * 0.7;
        _p.set(x, H(x, z) + k * 0.35, z);
        _q.setFromEuler(_e.set(0, R() * TAU, 0));
        const sc = new THREE.Vector3(k * 1.25, k * 0.85, k * 1.25);
        lists.bush.push({ m: mat4(_p, _q, sc), c: col(pick(R, [0x355e2a, 0x3d6a2f, 0x2f5426])) });
        addFlowersOn(R, _p.clone(), sc, 26, fl, 0.05, 0.4);
      }
    }
  }

  /* ---------- rocks ---------- */
  {
    const R = rng(303);
    const variants = [0, 1, 2, 3, 4, 5].map(i => blobGeo({ detail: 2, amp: 0.2, freq: 1.2 + i * 0.15, amp2: 0.06, freq2: 4, seed: 20 + i, dark: 0.35, flatBottom: 0.15 }));
    const rock = (x, y, z, k, sy = 0.6, tint = 0x8a877f, moss = 0.7) => {
      const g = B.add('stone', variants[Math.floor(R() * variants.length)], M(x, y, z, R() * TAU, k, k * sy, k * (0.8 + R() * 0.4), (R() - 0.5) * 0.2, (R() - 0.5) * 0.2), tint, 0.12, R);
      mossify(g, moss, R() * 100);
    };
    // pond rim
    for (let i = 0; i < 46; i++) {
      const th = i / 46 * TAU + R() * 0.08, r = pondR(th) * (1.0 + R() * 0.08);
      const x = POND.x + Math.cos(th) * r, z = POND.z + Math.sin(th) * r;
      if (polyDist(x, z, STREAM_PTS).d < 0.8) continue;
      rock(x, WATER_Y - 0.02, z, 0.16 + R() * 0.26, 0.55, pick(R, [0x8a877f, 0x7a786f, 0x96918a]), 0.55);
    }
    // stream banks
    for (let i = 4; i < STREAM_PTS.length - 4; i += 3) {
      const p = STREAM_PTS[i], q = STREAM_PTS[i + 1];
      if (Math.hypot(p.x, p.z) > edgeR(Math.atan2(p.z, p.x)) - 0.25) break;
      const tx = q.x - p.x, tz = q.z - p.z, l = Math.hypot(tx, tz);
      for (const sd of [-1, 1]) {
        if (R() < 0.35) continue;
        const o = 0.6 + R() * 0.25, x = p.x - tz / l * o * sd, z = p.z + tx / l * o * sd;
        if (Math.hypot(x - -0.5, z - 8.3) < 1.0) continue; // bridge
        rock(x, H(x, z) + 0.02, z, 0.12 + R() * 0.2, 0.6);
      }
    }
    // stones in the stream itself + big rocks at the waterfall lip
    for (let i = 18; i < STREAM_PTS.length - 8; i += 9) {
      const p = STREAM_PTS[i];
      if (Math.hypot(p.x, p.z) > edgeR(Math.atan2(p.z, p.x)) - 0.4) break;
      rock(p.x + (R() - 0.5) * 0.5, -0.05, p.z + (R() - 0.5) * 0.5, 0.1 + R() * 0.08, 0.7, 0x6f6d66, 0.3);
    }
    // hill slope boulders
    for (let i = 0; i < 70; i++) {
      const th = R() * TAU, rr = 3.6 + R() * 2.6;
      const x = HILL.x + Math.cos(th) * rr, z = HILL.z + Math.sin(th) * rr;
      const { s, q } = hillLocal(x, z);
      if (Math.abs(q) < 1.3 && s > 2 && s < 9) continue;
      if (Math.hypot(x, z) > edgeR(Math.atan2(z, x)) - 0.3) continue;
      if (slopeAt(x, z) < 0.3) continue;
      rock(x, H(x, z) - 0.05, z, 0.25 + R() * 0.45, 0.75, pick(R, [0x7d7a73, 0x6f6c66, 0x8a8680]), 0.8);
    }
    // scattered
    for (let i = 0; i < 160; i++) {
      const th = R() * TAU, r = Math.sqrt(R()) * 12.4;
      const x = Math.cos(th) * r, z = Math.sin(th) * r;
      if (!clearAt(x, z, 0.1)) continue;
      const big = R() < 0.18;
      rock(x, H(x, z) - 0.04, z, big ? 0.35 + R() * 0.35 : 0.06 + R() * 0.12, 0.6);
    }
    // stepping stones
    for (const path of [PATH_STEP, PATH_VIEW, PATH_POND]) {
      const L = path.getLength(), n = Math.floor(L / 0.48);
      for (let i = 0; i <= n; i++) {
        const p = path.getPointAt(i / n), tg = path.getTangentAt(i / n);
        const o = (i % 2 ? 1 : -1) * 0.08;
        const x = p.x - tg.z * o, z = p.z + tg.x * o;
        const g = B.add('stone', variants[i % 6], M(x, H(x, z) + 0.0, z, R() * TAU, 0.24 + R() * 0.05, 0.07, 0.2 + R() * 0.05), 0x9c978d, 0.1, R);
        mossify(g, 0.25, i);
      }
    }
  }

  /* ---------- grass, ferns, irises, ground flowers ---------- */
  {
    const R = rng(17);
    const GR = [0x4f7533, 0x5b7f38, 0x435f2a, 0x66883c, 0x4a6a2f, 0x6f8f42];
    let tries = 0;
    while (lists.grass.length < 16000 * DENS && tries++ < 60000) {
      const th = R() * TAU, r = Math.sqrt(R()) * 13.4;
      const x = Math.cos(th) * r, z = Math.sin(th) * r;
      if (r > edgeR(th) - 0.12) continue;
      const clump = fbm(x * 0.6 + 4, z * 0.6 - 2);
      if (R() > smooth(0.3, 0.6, clump) + 0.12) continue;
      if (!clearAt(x, z, -0.45)) {
        // allow grass right up to path edges, but not on them / in water
        continue;
      }
      if (slopeAt(x, z) > 0.62) continue;
      const k = 0.7 + R() * 0.9;
      _p.set(x, H(x, z) - 0.02, z);
      _q.setFromEuler(_e.set((R() - 0.5) * 0.2, R() * TAU, (R() - 0.5) * 0.2));
      lists.grass.push({ m: mat4(_p, _q, _s.set(k, k * (0.8 + R() * 0.5), k)), c: col(pick(R, GR)) });
    }
    // ferns + irises at the water's edge
    for (let i = 0; i < 120; i++) {
      let x, z;
      if (i < 60) { const th = R() * TAU, r = pondR(th) * (1.1 + R() * 0.25); x = POND.x + Math.cos(th) * r; z = POND.z + Math.sin(th) * r; }
      else {
        const p = STREAM_PTS[Math.floor(R() * 120)], sd = R() < 0.5 ? -1 : 1;
        x = p.x + sd * (0.75 + R() * 0.4); z = p.z + (R() - 0.5) * 0.6;
      }
      if (Math.hypot(x, z) > edgeR(Math.atan2(z, x)) - 0.2) continue;
      if (Math.hypot(x - -0.5, z - 8.3) < 1.6) continue;
      const iris = R() < 0.4;
      const k = iris ? 1 : 0.8 + R() * 0.6;
      _p.set(x, H(x, z) - 0.02, z);
      _q.setFromEuler(_e.set(0, R() * TAU, 0));
      lists.fern.push({ m: mat4(_p, _q, _s.set(k, k, k)), c: col(iris ? 0x4f7f3a : pick(R, [0x3f6b2c, 0x4b7a32, 0x36602a])), iris });
      if (iris) {
        for (let f = 0; f < 3; f++) {
          const fp = new THREE.Vector3(x + (R() - 0.5) * 0.12, _p.y + 0.48 + R() * 0.12, z + (R() - 0.5) * 0.12);
          const q2 = new THREE.Quaternion().setFromUnitVectors(Z, new THREE.Vector3(R() - 0.5, 1, R() - 0.5).normalize());
          lists.flower.push({ m: mat4(fp, q2, _s.set(0.07, 0.07, 0.07)), c: col(pick(R, [0x5b3fa8, 0x6d4cc0, 0x8467d8, 0xf1eef8])) });
        }
      }
    }
    // tiny wild flowers in the grass
    for (let i = 0; i < 2600 * DENS; i++) {
      const th = R() * TAU, r = Math.sqrt(R()) * 12.6;
      const x = Math.cos(th) * r, z = Math.sin(th) * r;
      if (!clearAt(x, z, -0.2) || slopeAt(x, z) > 0.5) continue;
      if (vnoise(x * 0.8, z * 0.8) < 0.55) continue;
      _p.set(x, H(x, z) + 0.1 + R() * 0.08, z);
      _q.setFromUnitVectors(Z, new THREE.Vector3((R() - 0.5) * 0.5, 1, (R() - 0.5) * 0.5).normalize());
      const k = 0.03 + R() * 0.025;
      lists.flower.push({ m: mat4(_p, _q, _s.set(k, k, k)), c: col(pick(R, [0xffffff, 0xfff4b8, 0xf2d0ff, 0xffd6e4, 0xfff9e8])) });
    }
    // fallen petals carpet
    for (let i = 0; i < 9000 * DENS; i++) {
      const t = CHERRIES[Math.floor(R() * CHERRIES.length)];
      const a = R() * TAU, rr = Math.sqrt(-2 * Math.log(1 - R() * 0.98)) * 1.25 * t.s;
      const x = t.x + Math.cos(a) * rr, z = t.z + Math.sin(a) * rr;
      if (Math.hypot(x, z) > edgeR(Math.atan2(z, x)) - 0.1) continue;
      if (pondF(x, z) < 1.03 || polyDist(x, z, STREAM_PTS).d < 0.55) continue;
      _p.set(x, H(x, z) + 0.015, z);
      _q.setFromEuler(_e.set((R() - 0.5) * 0.4, R() * TAU, (R() - 0.5) * 0.4));
      const k = 0.045 + R() * 0.03;
      lists.petal.push({ m: mat4(_p, _q, _s.set(k, k, k)), c: col(pick(R, [0xfbd3de, 0xf4b9ca, 0xffe8ee, 0xeea9bd])) });
    }
  }

  /* ---------- build meshes ---------- */
  const out = {};
  out.static = B.build(scene, mats);
  const blossomMat = detailify(windify(matte({ emissive: 0x6a1d3c, emissiveIntensity: 0.65 }), { amp: 0.05, y0: 0.5, y1: 5, freq: 8 }), { freq: 26, bump: 0.7, tint: 0.32, speck: 0.85, speckColor: [1.15, 1.05, 1.1] });
  const mapleMat = detailify(windify(matte({ emissive: 0x220606, emissiveIntensity: 0.5 }), { amp: 0.05, y0: 0.5, y1: 5, freq: 8 }), { freq: 24, bump: 0.7, tint: 0.35, speck: 0.4, speckColor: [0.95, 0.45, 0.2] });
  const pineMat = detailify(windify(matte(), { amp: 0.025, y0: 0.5, y1: 5, freq: 6 }), { freq: 34, bump: 0.9, tint: 0.4, speck: 0.35, speckColor: [0.35, 0.5, 0.25] });
  const bushMat = detailify(matte(), { freq: 30, bump: 0.8, tint: 0.35 });
  const flowerMat = windify(baked({ emissive: 0x2a1018, emissiveIntensity: 0.5 }, 'faceZ'), { amp: 0.05, y0: 0.5, y1: 5, freq: 8 });
  const grassMat = windify(baked(), { amp: 0.05, y0: -1, y1: 1.6, freq: 10 });
  const fernMat = windify(baked(), { amp: 0.04, y0: -1, y1: 1.6, freq: 10 });
  const culmMat = windify(matte(), { amp: 0.16, y0: 0.4, y1: 6.5, freq: 6 });
  const leafMat = windify(baked(), { amp: 0.16, y0: 0.4, y1: 6.5, freq: 6 });
  const petalMat = baked({ emissive: 0x2a1018, emissiveIntensity: 0.5 });

  lists.flower = dropBuried(lists.flower, lists.blossom.concat(lists.maple, lists.bush));
  const lods = out.lods = [], blobFar = blobGeo({ detail: 1, amp: 0.26, freq: 2.6, amp2: 0.16, freq2: 8, seed: 2, dark: 0.6 });
  out.blossom = inst(scene, blossomBlob, blossomMat, lists.blossom, { far: blobFar, lods });
  out.maple = inst(scene, blossomBlob, mapleMat, lists.maple, { far: blobFar, lods });
  out.pine = inst(scene, pineBlob, pineMat, lists.pine, { tile: 0 });
  out.bush = inst(scene, bushBlob, bushMat, lists.bush, { tile: 0 });
  out.flower = inst(scene, flower, flowerMat, lists.flower, { cast: false, far: flowerFar(), px: 130, lods });
  out.grass = inst(scene, bladeTuft({ blades: 8, h: 0.24, seed: 3, segs: 2 }), grassMat, lists.grass, { cast: false, far: bladeTuft({ blades: 8, h: 0.24, seed: 3, segs: 1 }), px: 80, lods });
  out.fern = inst(scene, bladeTuft({ blades: 7, h: 0.55, w: 0.05, lean: 0.9, seed: 8, segs: 5 }), fernMat, lists.fern, { cast: false, tile: 0 });
  out.culm = inst(scene, lists.culmGeo, culmMat, lists.culm, { tile: 0 });
  out.leaf = inst(scene, lists.leafGeo, leafMat, lists.leaf, { tile: 0 });
  out.petal = inst(scene, petal, petalMat, lists.petal, { cast: false, far: petalFar(), px: 130, lods });
  // called once per frame with the drawing height in pixels
  const c = new THREE.Vector3();
  out.updateLod = (camera, height) => {
    const k = height / (2 * Math.tan(camera.fov * Math.PI / 360));
    for (const l of lods) {
      const s = l.mesh.boundingSphere, d = Math.max(camera.near, c.copy(s.center).distanceTo(camera.position) - s.radius);
      const near = k / d > l.px * (l.mesh.geometry === l.near ? 0.94 : 1.06); // hysteresis, no flicker at the border
      l.mesh.geometry = near ? l.near : l.far;
    }
  };
  out.counts = Object.fromEntries(Object.entries(lists).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, v.length]));
  return out;
}
