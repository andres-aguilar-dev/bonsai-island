import * as THREE from 'three';
import { TAU, T, clamp, lerp, smooth, fbm3, vnoise3, hash2, rng, taperTube, Bucket, M, blobGeo } from './util.js';
import { H, edgeR, groundColor, pondR, POND, WATER_Y, STREAM, STREAM_PTS, streamY } from './layout.js';

/* =========================================================
   Island top (polar grid), rocky underside, hanging roots,
   pond + stream water and the waterfall off the edge
   ========================================================= */
const K = 130, N = 520;

export function buildTerrain(scene, mats) {
  const rings = [];
  const pos = [], col = [];
  // center vertex + K rings
  pos.push(0, H(0, 0), 0);
  for (let k = 1; k <= K; k++) {
    const f = k / K, row = [];
    for (let j = 0; j < N; j++) {
      const th = j / N * TAU;
      // last ring sits exactly on the edge
      const r = edgeR(th) * f;
      const x = Math.cos(th) * r, z = Math.sin(th) * r, y = H(x, z);
      row.push(pos.length / 3);
      pos.push(x, y, z);
    }
    rings.push(row);
  }
  const idx = [];
  for (let j = 0; j < N; j++) idx.push(0, rings[0][(j + 1) % N], rings[0][j]);
  for (let k = 0; k < K - 1; k++) for (let j = 0; j < N; j++) {
    const j2 = (j + 1) % N, a = rings[k][j], b = rings[k][j2], c = rings[k + 1][j], d = rings[k + 1][j2];
    idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const nr = g.attributes.normal;
  for (let i = 0; i < pos.length / 3; i++) {
    const slope = clamp((1 - nr.getY(i)) * 3.2);
    const c = groundColor(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2], slope);
    col.push(c.r, c.g, c.b);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const top = new THREE.Mesh(g, mats.ground);
  top.receiveShadow = true; top.castShadow = true;
  scene.add(top);

  const edgeRow = rings[K - 1].map(i => new THREE.Vector3(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]));
  const under = buildUnderside(edgeRow, mats);
  scene.add(under.mesh);
  buildRoots(scene, under, mats);
  return { top, under };
}

/* ---------- underside: a soil band under the lip, then faceted strata rock ---------- */
const STRATA = [0x6a7180, 0x555c69, 0x7c818a, 0x474d59, 0x60666f, 0x6f6a68, 0x59606c, 0x82858a];
const NRk = 24, Nk = 170, BOT = -11.5;
function rockPoint(th, t, yTop, out) {
  const e = edgeR(th);
  const y = lerp(yTop - 0.32, BOT + Math.sin(th * 2 + 1) * 0.8, Math.pow(t, 1.1));
  const n = fbm3(Math.cos(th) * 2.3, y * 0.11, Math.sin(th) * 2.3) - 0.5;   // tall buttresses
  const n2 = fbm3(Math.cos(th) * 6.5, y * 0.45, Math.sin(th) * 6.5) - 0.5;  // smaller crags
  const ramp = smooth(0, 0.14, t);
  const f = Math.pow(1 - t, 0.7) * (1 + 0.05 * Math.sin(Math.PI * Math.min(1, t * 4)));
  const r = Math.max(0, e * 0.99 * f + (n * 3.6 + n2 * 1.2) * ramp * (1 - t * 0.4));
  return out.set(Math.cos(th) * r + 1.2 * t * t, y, Math.sin(th) * r - 0.8 * t * t);
}
const edgeTop = th => { const e = edgeR(th); return H(Math.cos(th) * e, Math.sin(th) * e); };

function buildUnderside(edgeRow, mats) {
  const group = new THREE.Group();
  const soil = new THREE.Color(0x4a3a2c), moss = new THREE.Color(0x3f5a2c), c = new THREE.Color();
  // soil band (same resolution as the top edge, so it seals perfectly)
  {
    const pos = [], col = [], idx = [];
    const rows = [[0, 0, 1], [1, -0.14, 0.996], [2, -0.42, 0.99]];
    for (const [, dy, k] of rows) for (let j = 0; j < N; j++) {
      const e = edgeRow[j];
      pos.push(e.x * k, e.y + dy + (dy ? (hash2(j, 3) - 0.5) * 0.08 : 0), e.z * k);
      c.copy(dy === 0 ? moss : soil).multiplyScalar(0.85 + hash2(j, 9) * 0.3);
      col.push(c.r, c.g, c.b);
    }
    for (let r = 0; r < 2; r++) for (let j = 0; j < N; j++) {
      const j2 = (j + 1) % N, a = r * N + j, b = r * N + j2, cc = (r + 1) * N + j, d = (r + 1) * N + j2;
      idx.push(a, b, cc, b, d, cc);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx); g.computeVertexNormals();
    const m = new THREE.Mesh(g, mats.ground); m.receiveShadow = true;
    group.add(m);
  }
  // faceted rock
  const pos = [], col = [], idx = [], v = new THREE.Vector3();
  for (let k = 0; k <= NRk; k++) {
    const t = k / NRk;
    for (let j = 0; j < Nk; j++) {
      const th = j / Nk * TAU, yTop = edgeTop(th);
      rockPoint(th, t, yTop, v);
      if (k > 0 && k < NRk) { // jitter → crisp facets
        const jr = (hash2(j, k) - 0.5) * 0.5 * (1 - t * 0.5), jy = (hash2(j + 99, k) - 0.5) * 0.45;
        const rr = Math.hypot(v.x, v.z) || 1;
        v.x += v.x / rr * jr; v.z += v.z / rr * jr; v.y += jy;
      }
      pos.push(v.x, v.y, v.z);
      const n3 = vnoise3(v.x * 0.7, v.y * 0.9, v.z * 0.7);
      c.set(STRATA[Math.floor(v.y * 1.1 + n3 * 1.6 + 40) % STRATA.length]);
      c.multiplyScalar(lerp(1.3, 0.62, Math.pow(t, 0.8)) * lerp(0.8, 1.2, n3));
      if (t < 0.06) c.lerp(soil, 0.6);
      else if (t < 0.3 && n3 > 0.6) c.lerp(moss, 0.45 * (1 - t / 0.3));
      col.push(c.r, c.g, c.b);
    }
  }
  for (let k = 0; k < NRk; k++) for (let j = 0; j < Nk; j++) {
    const j2 = (j + 1) % Nk, a = k * Nk + j, b = k * Nk + j2, cc = (k + 1) * Nk + j, d = (k + 1) * Nk + j2;
    idx.push(a, b, cc, b, d, cc);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const mesh = new THREE.Mesh(g, mats.cliff);
  mesh.receiveShadow = true; mesh.castShadow = true;
  group.add(mesh);
  return { mesh: group };
}

/* ---------- hanging roots and vines under the lip ---------- */
function buildRoots(scene, under, mats) {
  const R = rng(777), B = new Bucket();
  const rootC = new THREE.Color(0x3a2a1f), vineC = new THREE.Color(0x3d5e2c);
  const leaf = blobGeo({ detail: 1, amp: 0.2, seed: 4 });
  const v = new THREE.Vector3();
  for (let i = 0; i < 170; i++) {
    const th = R() * TAU, vine = R() < 0.4, yTop = edgeTop(th);
    const tl = (vine ? 0.03 : 0.04) + R() * (vine ? 0.09 : 0.16);
    const pts = [], radii = [];
    const out = new THREE.Vector3(Math.cos(th), 0, Math.sin(th));
    const e = edgeR(th);
    pts.push(new THREE.Vector3(Math.cos(th) * e * 0.985, yTop - 0.1, Math.sin(th) * e * 0.985));
    for (let k = 1; k <= 6; k++) {
      rockPoint(th, tl * k / 6, yTop, v);
      pts.push(v.clone().addScaledVector(out, 0.35 * smooth(0, 0.1, tl * k / 6) + 0.06));
    }
    const last = pts[pts.length - 1];
    const tail = 0.4 + R() * (vine ? 1.8 : 1.1);
    for (let s = 1; s <= 4; s++) pts.push(last.clone().add(new THREE.Vector3(out.x * 0.06 * s, -tail * s / 4, out.z * 0.06 * s)));
    const r0 = vine ? 0.022 : 0.03 + R() * 0.035;
    pts.forEach((_, n) => radii.push(r0 * (1 - n / pts.length * 0.85)));
    B.add('wood', taperTube(pts, radii, 5), null, vine ? vineC : rootC, 0.1, R);
    if (vine) for (let n = 2; n < pts.length; n++) {
      const p = pts[n], s = 0.07 + R() * 0.05;
      B.add('foliage', leaf, M(p.x + out.x * 0.05, p.y, p.z + out.z * 0.05, R() * 6, s, s * 0.7, s), R() < 0.5 ? 0x4c7a34 : 0x5f8f3c, 0.15, R);
    }
  }
  B.build(scene, mats, { noShadow: ['foliage'] });
}

/* =========================================================
   Water
   ========================================================= */
function waterNormalTex() {
  const S = 256, data = new Uint8Array(S * S * 4);
  const waves = [];
  const R = rng(4242);
  for (let i = 0; i < 14; i++) waves.push({ a: 0.6 / (1 + i * 0.4), nx: Math.round((R() - 0.5) * (4 + i * 2)), ny: Math.round((R() - 0.5) * (4 + i * 2)) || 1, ph: R() * TAU });
  const h = (u, v) => waves.reduce((s, w) => s + w.a * Math.sin(TAU * (w.nx * u + w.ny * v) + w.ph), 0);
  const e = 1 / S;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S;
    const dx = (h(u + e, v) - h(u - e, v)) * 0.6, dy = (h(u, v + e) - h(u, v - e)) * 0.6;
    const n = new THREE.Vector3(-dx, -dy, 1).normalize();
    const i = (y * S + x) * 4;
    data[i] = (n.x * 0.5 + 0.5) * 255; data[i + 1] = (n.y * 0.5 + 0.5) * 255; data[i + 2] = (n.z * 0.5 + 0.5) * 255; data[i + 3] = 255;
  }
  const t = new THREE.DataTexture(data, S, S);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.needsUpdate = true;
  return t;
}

export function buildWater(scene) {
  const nTex = waterNormalTex();
  const mk = (rep) => {
    const tex = nTex.clone(); tex.needsUpdate = true; tex.repeat.set(rep[0], rep[1]);
    return new THREE.MeshStandardMaterial({
      color: 0x16384a, roughness: 0.06, metalness: 0.15, transparent: true, opacity: 0.64,
      normalMap: tex, normalScale: new THREE.Vector2(0.35, 0.35), envMapIntensity: 1.4, depthWrite: false,
    });
  };
  // pond
  const shape = new THREE.Shape();
  for (let i = 0; i <= 96; i++) {
    const th = i / 96 * TAU, r = pondR(th) * 1.12;
    const x = Math.cos(th) * r, y = -Math.sin(th) * r;
    if (i === 0) shape.moveTo(x, y); else shape.lineTo(x, y);
  }
  const pg = new THREE.ShapeGeometry(shape, 1).rotateX(-Math.PI / 2);
  const uv = pg.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 6, uv.getY(i) / 6);
  const pondMat = mk([1, 1]);
  const pond = new THREE.Mesh(pg, pondMat);
  pond.position.set(POND.x, WATER_Y, POND.z);
  pond.receiveShadow = true;
  pond.renderOrder = 2;
  scene.add(pond);

  // stream ribbon (ends exactly at the island edge)
  const pts = [];
  for (const p of STREAM_PTS) {
    if (Math.hypot(p.x, p.z) > edgeR(Math.atan2(p.z, p.x)) - 0.02) {
      // clip to the edge
      const th = Math.atan2(p.z, p.x), r = edgeR(th) - 0.02;
      pts.push(new THREE.Vector3(Math.cos(th) * r, 0, Math.sin(th) * r));
      break;
    }
    pts.push(p.clone());
  }
  const sp = [], suv = [], si = [];
  let along = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    const tx = b.x - a.x, tz = b.z - a.z, l = Math.hypot(tx, tz) || 1;
    const nx = -tz / l, nz = tx / l, w = i < 6 ? 0.9 : 0.62;
    if (i) along += pts[i].distanceTo(pts[i - 1]);
    const y = streamY(i / (pts.length - 1));
    sp.push(pts[i].x + nx * w, y, pts[i].z + nz * w, pts[i].x - nx * w, y, pts[i].z - nz * w);
    suv.push(0, along / 2, 1, along / 2);
    if (i) { const o = (i - 1) * 2; si.push(o, o + 2, o + 1, o + 1, o + 2, o + 3); }
  }
  const sg = new THREE.BufferGeometry();
  sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
  sg.setAttribute('uv', new THREE.Float32BufferAttribute(suv, 2));
  sg.setIndex(si);
  sg.computeVertexNormals();
  const streamMat = mk([1, 1]);
  streamMat.color.set(0x1d4a5c);
  const stream = new THREE.Mesh(sg, streamMat);
  stream.receiveShadow = true;
  stream.renderOrder = 2;
  scene.add(stream);

  const lip = pts[pts.length - 1].clone();
  lip.y = streamY(1);
  const out = new THREE.Vector3(lip.x, 0, lip.z).normalize();
  const fall = buildFall(scene, lip, out);

  return {
    meshes: [pond, stream, fall.mesh],
    lip, out,
    update(t) {
      const u = t / T;
      pondMat.normalMap.offset.set(u * 2, u * 1);
      streamMat.normalMap.offset.set(0, -u * 30);
      fall.update(t);
    },
  };
}

/* ---------- waterfall: a ribbon with scrolling streaks ---------- */
function buildFall(scene, lip, out) {
  const side = new THREE.Vector3(-out.z, 0, out.x);
  const n = 60, pos = [], uv = [], idx = [];
  const drop = 13;
  for (let i = 0; i <= n; i++) {
    const v = i / n;
    // arc over the lip, then fall away from the cliff
    const d = v * drop;
    const o = 0.25 + 0.55 * Math.sqrt(d) + 0.04 * d;
    const y = lip.y - (i === 0 ? -0.02 : d) - 0.05;
    const c = new THREE.Vector3(lip.x, y, lip.z).addScaledVector(out, i === 0 ? -0.05 : o * Math.min(1, v * 20));
    const w = 0.42 + v * 0.75;
    for (const s of [-1, 1]) { const p = c.clone().addScaledVector(side, s * w); pos.push(p.x, p.y, p.z); }
    uv.push(0, v, 1, v);
    if (i) { const a = (i - 1) * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    uniforms: { uT: { value: 0 } },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `
      varying vec2 vUv; uniform float uT;
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
      // value noise that repeats every P cells in y, so scrolling P cells per loop is seamless
      float n(vec2 p, float P){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
        vec2 a=vec2(i.x, mod(i.y, P)), b=vec2(i.x, mod(i.y+1., P));
        return mix(mix(h(a),h(a+vec2(1,0)),f.x), mix(h(b),h(b+vec2(1,0)),f.x), f.y); }
      void main(){
        float y = vUv.y * 9.0 - uT * 18.0;
        float x = vUv.x * 14.0;
        float s = n(vec2(x, y), 18.0) * 0.6 + n(vec2(x * 2.3, y * 2.0), 36.0) * 0.4;
        float streak = smoothstep(0.35, 0.85, s);
        float edge = smoothstep(0.0, 0.22, vUv.x) * smoothstep(1.0, 0.78, vUv.x);
        float fade = smoothstep(1.0, 0.45, vUv.y) * smoothstep(0.0, 0.03, vUv.y + 0.02);
        vec3 col = mix(vec3(0.32, 0.55, 0.72), vec3(0.92, 0.97, 1.0), streak);
        float a = (0.22 + streak * 0.55) * edge * fade;
        gl_FragColor = vec4(col * 1.15, a);
      }`,
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.renderOrder = 3;
  scene.add(mesh);
  return { mesh, update: t => { mat.uniforms.uT.value = t / T; } };
}
