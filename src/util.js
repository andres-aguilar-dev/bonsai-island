import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

/* =========================================================
   Math, seeded random and noise
   ========================================================= */
export const TAU = Math.PI * 2;
export const T = 30; // loop length in seconds: every animation is periodic in T
export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
export const gauss = (x, z, cx, cz, r) => Math.exp(-((x - cx) ** 2 + (z - cz) ** 2) / (r * r));
export const frac = v => v - Math.floor(v);

export function rng(seed) {
  return () => {
    seed |= 0; seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
export function hash2(i, j) {
  let h = (Math.imul(i, 374761393) + Math.imul(j, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
export function hash3(i, j, k) {
  let h = (Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(k, 1440662683)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
export function vnoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  return lerp(lerp(hash2(xi, yi), hash2(xi + 1, yi), u), lerp(hash2(xi, yi + 1), hash2(xi + 1, yi + 1), u), v);
}
export function fbm(x, y, oct = 4) {
  let s = 0, a = 0.5, f = 1, n = 0;
  for (let o = 0; o < oct; o++) { s += a * vnoise(x * f + o * 17.3, y * f - o * 9.1); n += a; a *= 0.5; f *= 2.03; }
  return s / n;
}
export function vnoise3(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  const c = (a, b, d) => hash3(xi + a, yi + b, zi + d);
  return lerp(
    lerp(lerp(c(0, 0, 0), c(1, 0, 0), u), lerp(c(0, 1, 0), c(1, 1, 0), u), v),
    lerp(lerp(c(0, 0, 1), c(1, 0, 1), u), lerp(c(0, 1, 1), c(1, 1, 1), u), v), w);
}
export function fbm3(x, y, z, oct = 3) {
  let s = 0, a = 0.5, f = 1, n = 0;
  for (let o = 0; o < oct; o++) { s += a * vnoise3(x * f + o * 5.7, y * f, z * f - o * 3.3); n += a; a *= 0.5; f *= 2.07; }
  return s / n;
}

/* =========================================================
   Geometry buckets: many small parts merged into a few meshes,
   one per material, each vertex carrying its own color
   ========================================================= */
const _col = new THREE.Color();
export function prep(geo, color, jit = 0, r = Math.random, mult = 1) {
  let g = geo.index ? geo.toNonIndexed() : geo.clone();
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'color') g.deleteAttribute(k);
  if (!g.attributes.normal) g.computeVertexNormals();
  const n = g.attributes.position.count;
  if (color !== null && color !== undefined) {
    _col.set(color);
    if (jit) _col.offsetHSL((r() - 0.5) * jit * 0.25, (r() - 0.5) * jit, (r() - 0.5) * jit);
    // an existing vertex color (baked AO) is multiplied, otherwise filled
    const src = g.attributes.color, c = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const k = src ? [src.getX(i), src.getY(i), src.getZ(i)] : [1, 1, 1];
      c[i * 3] = _col.r * mult * k[0]; c[i * 3 + 1] = _col.g * mult * k[1]; c[i * 3 + 2] = _col.b * mult * k[2];
    }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  } else if (!g.attributes.color) {
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
  }
  return g;
}

export class Bucket {
  constructor() { this.groups = new Map(); }
  add(key, geo, matrix, color, jit = 0.05, r = Math.random, mult = 1) {
    const g = prep(geo, color, jit, r, mult);
    if (matrix) g.applyMatrix4(matrix);
    if (!this.groups.has(key)) this.groups.set(key, []);
    this.groups.get(key).push(g);
    return g;
  }
  build(parent, mats, { noShadow = [] } = {}) {
    const out = {};
    for (const [key, list] of this.groups) {
      if (!list.length) continue;
      const geo = mergeGeometries(list);
      const m = new THREE.Mesh(geo, mats[key]);
      m.castShadow = !noShadow.includes(key);
      m.receiveShadow = true;
      parent.add(m);
      out[key] = m;
    }
    this.groups.clear();
    return out;
  }
}

const _o = new THREE.Object3D();
/* position, Y rotation, scale, then optional X/Z rotations (YXZ order) */
export function M(x = 0, y = 0, z = 0, ry = 0, sx = 1, sy = sx, sz = sx, rx = 0, rz = 0) {
  _o.position.set(x, y, z);
  _o.rotation.set(rx, ry, rz, 'YXZ');
  _o.scale.set(sx, sy, sz);
  _o.updateMatrix();
  return _o.matrix.clone();
}
export const mul = (...ms) => ms.reduce((a, b) => a.clone().multiply(b));
/* rotation Y so that local +X points along (dx, dz) */
export const yawX = (dx, dz) => Math.atan2(-dz, dx);
/* rotation Y so that local +Z points along (dx, dz) */
export const yawZ = (dx, dz) => Math.atan2(dx, dz);

/* tapered tube through points, radius per point (parallel-transport frames) */
export function taperTube(pts, radii, radial = 6, colorFn = null) {
  const n = pts.length, pos = [], col = [], idx = [];
  const tang = [], nor = [], bin = [];
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    tang.push(new THREE.Vector3().subVectors(b, a).normalize());
  }
  let N0 = new THREE.Vector3(0, 1, 0);
  if (Math.abs(tang[0].dot(N0)) > 0.9) N0.set(1, 0, 0);
  N0 = new THREE.Vector3().crossVectors(tang[0], N0).normalize();
  nor.push(N0); bin.push(new THREE.Vector3().crossVectors(tang[0], N0));
  for (let i = 1; i < n; i++) {
    const axis = new THREE.Vector3().crossVectors(tang[i - 1], tang[i]);
    const N = nor[i - 1].clone();
    if (axis.length() > 1e-6) {
      axis.normalize();
      const ang = Math.acos(clamp(tang[i - 1].dot(tang[i]), -1, 1));
      N.applyAxisAngle(axis, ang);
    }
    nor.push(N); bin.push(new THREE.Vector3().crossVectors(tang[i], N));
  }
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= radial; j++) {
      const a = j / radial * TAU, c = Math.cos(a), s = Math.sin(a), r = radii[i];
      pos.push(pts[i].x + (nor[i].x * c + bin[i].x * s) * r, pts[i].y + (nor[i].y * c + bin[i].y * s) * r, pts[i].z + (nor[i].z * c + bin[i].z * s) * r);
      if (colorFn) { const cc = colorFn(i / (n - 1), j / radial); col.push(cc.r, cc.g, cc.b); }
    }
  }
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < radial; j++) {
    const a = i * (radial + 1) + j, b = a + 1, c = a + radial + 1, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  // end cap (a single fan to the last point)
  const tip = pos.length / 3;
  const L = pts[n - 1];
  pos.push(L.x + tang[n - 1].x * radii[n - 1] * 0.5, L.y + tang[n - 1].y * radii[n - 1] * 0.5, L.z + tang[n - 1].z * radii[n - 1] * 0.5);
  if (colorFn) { const cc = colorFn(1, 0); col.push(cc.r, cc.g, cc.b); }
  for (let j = 0; j < radial; j++) idx.push((n - 1) * (radial + 1) + j, (n - 1) * (radial + 1) + j + 1, tip);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  if (colorFn) g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/* bend a geometry: y += amount * (|x| / half) ^ pow  (upturned beam ends) */
export function bendY(geo, amount, half, pow = 2.4) {
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) + amount * Math.pow(Math.min(1, Math.abs(p.getX(i)) / half), pow));
  geo.computeVertexNormals();
  return geo;
}

/* lumpy blob used for foliage clusters and rocks */
export function blobGeo({ detail = 2, amp = 0.28, freq = 2.1, amp2 = 0.08, freq2 = 5.5, seed = 1, dark = 0.45, flatBottom = 0 } = {}) {
  let g = new THREE.IcosahedronGeometry(1, detail);
  g.deleteAttribute('normal'); g.deleteAttribute('uv');
  g = mergeVertices(g);
  const p = g.attributes.position, n = p.count, col = new Float32Array(n * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    v.fromBufferAttribute(p, i);
    const d1 = fbm3(v.x * freq + seed * 3.1, v.y * freq, v.z * freq - seed) - 0.5;
    const d2 = vnoise3(v.x * freq2 + seed, v.y * freq2, v.z * freq2) - 0.5;
    const r = 1 + d1 * amp * 2 + d2 * amp2 * 2;
    v.multiplyScalar(r);
    if (flatBottom && v.y < -flatBottom) v.y = -flatBottom + (v.y + flatBottom) * 0.25;
    p.setXYZ(i, v.x, v.y, v.z);
    // darker in crevices and underneath: fake ambient occlusion baked in the vertex color
    const ao = clamp(0.55 + (r - 1) * 1.6 + v.y * 0.22, 0, 1);
    const k = lerp(1 - dark, 1, ao);
    col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = k;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

/* moss: tint the up-facing vertices of a stone geometry green */
const _moss = new THREE.Color(0x4f6b33);
export function mossify(g, amount = 0.6, seed = 0, offset = new THREE.Vector3()) {
  const p = g.attributes.position, nr = g.attributes.normal, c = g.attributes.color;
  for (let i = 0; i < p.count; i++) {
    const up = nr.getY(i);
    const nz = vnoise3(p.getX(i) * 4 + offset.x + seed, p.getY(i) * 4 + offset.y, p.getZ(i) * 4 + offset.z);
    const m = clamp((up - 0.35) * 2.2) * clamp((nz - 0.35) * 3) * amount;
    if (m > 0) c.setXYZ(i, lerp(c.getX(i), _moss.r, m), lerp(c.getY(i), _moss.g, m), lerp(c.getZ(i), _moss.b, m));
  }
  return g;
}

/* =========================================================
   Wind: vertex sway injected in standard materials, periodic in T
   ========================================================= */
export const uTime = { value: 0 };
export function windify(mat, { amp = 0.06, y0 = 0, y1 = 4, freq = 10, instanced = true } = {}) {
  mat.onBeforeCompile = sh => {
    sh.uniforms.uTime = uTime;
    sh.vertexShader = 'uniform float uTime;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      {
        ${instanced ? 'mat4 im = modelMatrix * instanceMatrix;' : 'mat4 im = modelMatrix;'}
        vec4 wp = im * vec4(transformed, 1.0);
        float k = clamp((wp.y - ${y0.toFixed(2)}) / ${(y1 - y0).toFixed(2)}, 0.0, 1.0); k *= k;
        float ph = dot(wp.xz, vec2(0.37, 0.23));
        float w = sin(uTime * ${(TAU * freq / T).toFixed(5)} + ph) + 0.45 * sin(uTime * ${(TAU * freq * 2 / T).toFixed(5)} + ph * 1.9 + 1.3);
        vec3 off = vec3(w, 0.0, w * 0.55) * ${amp.toFixed(3)} * k;
        transformed += inverse(mat3(im)) * off;
      }`);
  };
  mat.customProgramCacheKey = () => 'wind' + amp + y0 + y1 + freq + instanced;
  return mat;
}

/* soft round sprite texture */
export function softDot(size = 64, stops = [[0, 'rgba(255,255,255,1)'], [0.4, 'rgba(255,255,255,0.5)'], [1, 'rgba(255,255,255,0)']]) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const x = c.getContext('2d');
  const gr = x.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [o, s] of stops) gr.addColorStop(o, s);
  x.fillStyle = gr; x.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/* =========================================================
   Surface detail without geometry: tiny florets / needles drawn
   in the fragment shader (noise-bumped normals + speckles)
   ========================================================= */
export function detailify(mat, { freq = 30, bump = 0.55, tint = 0.3, speck = 0.0, speckColor = [1, 1, 1], instanced = true } = {}) {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    if (prev) prev(sh, r);
    sh.vertexShader = 'varying vec3 vWP;\n' + sh.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
      vWP = (modelMatrix * ${instanced ? 'instanceMatrix *' : ''} vec4(transformed, 1.0)).xyz;`);
    sh.fragmentShader = `varying vec3 vWP;
      float dH3(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
      float dN3(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
        return mix(mix(mix(dH3(i), dH3(i + vec3(1,0,0)), f.x), mix(dH3(i + vec3(0,1,0)), dH3(i + vec3(1,1,0)), f.x), f.y),
                   mix(mix(dH3(i + vec3(0,0,1)), dH3(i + vec3(1,0,1)), f.x), mix(dH3(i + vec3(0,1,1)), dH3(i + vec3(1,1,1)), f.x), f.y), f.z); }
      ` + sh.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 dP = vWP * ${freq.toFixed(1)};
        float dn = dN3(dP), dn2 = dN3(dP * 2.3 + 7.0);
        diffuseColor.rgb *= mix(1.0 - ${tint.toFixed(2)}, 1.0 + ${(tint * 0.5).toFixed(2)}, dn * 0.7 + dn2 * 0.3);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(${speckColor.map(v => v.toFixed(2)).join(',')}), smoothstep(0.42, 0.62, dn2 * dn) * ${speck.toFixed(2)});`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          vec3 q = vWP * ${freq.toFixed(1)}; float e = 0.35;
          vec3 g = vec3(dN3(q + vec3(e,0,0)) - dN3(q - vec3(e,0,0)), dN3(q + vec3(0,e,0)) - dN3(q - vec3(0,e,0)), dN3(q + vec3(0,0,e)) - dN3(q - vec3(0,0,e)));
          normal = normalize(normal - (viewMatrix * vec4(g, 0.0)).xyz * ${bump.toFixed(2)});
        }`);
  };
  const prevKey = mat.customProgramCacheKey ? mat.customProgramCacheKey.bind(mat) : () => '';
  mat.customProgramCacheKey = () => prevKey() + 'detail' + freq + bump + tint + speck;
  return mat;
}
