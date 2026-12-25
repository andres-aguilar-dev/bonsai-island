import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TAU, T, clamp, lerp, smooth, frac, rng, vnoise3, softDot, Bucket, M, taperTube, uTime } from './util.js';
import { H, edgeR, CHERRIES, POND, pondR, pondF, WATER_Y, STREAM_PTS, streamY, BAMBOO, polyDist } from './layout.js';
import { petalGeo, flowerGeo } from './flora.js';
import { matte, tiny, patch } from './materials.js';
import { Puffs } from './puffs.js';

/* =========================================================
   Everything that moves. Each motion is a pure function of
   the loop time t ∈ [0, T), so the loop is seamless.
   ========================================================= */
const W = n => TAU * n / T; // angular speed: n full cycles per loop
const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _e = new THREE.Euler();
/* instances whose motion lives entirely in the vertex shader: `move` turns the attributes into
   vec3 at (position), vec3 rot (XYZ euler) and float k (scale) for the loop time uTime */
function drift(geo, mat, attrs, colors, move) {
  const g = new THREE.InstancedBufferGeometry(), n = colors.length / 3;
  g.setIndex(geo.index); g.setAttribute('position', geo.attributes.position); g.setAttribute('normal', geo.attributes.normal);
  g.setAttribute('color', new THREE.InstancedBufferAttribute(new Float32Array(colors), 3));
  for (const [k, v] of Object.entries(attrs)) g.setAttribute(k, new THREE.InstancedBufferAttribute(new Float32Array(v), v.length / n));
  g.instanceCount = n;
  patch(mat, 'drift' + Object.keys(attrs).join(), sh => {
    sh.uniforms.uTime = uTime;
    sh.vertexShader = 'uniform float uTime;\n' + Object.entries(attrs).map(([k, v]) => `attribute vec${v.length / n} ${k};\n`).join('') + sh.vertexShader
      .replace('#include <beginnormal_vertex>', `
        vec3 at, rot; float k;
        ${move}
        vec3 cr = cos(rot), sr = sin(rot);
        mat3 R = mat3(1.0, 0.0, 0.0, 0.0, cr.x, sr.x, 0.0, -sr.x, cr.x) * mat3(cr.y, 0.0, -sr.y, 0.0, 1.0, 0.0, sr.y, 0.0, cr.y) * mat3(cr.z, sr.z, 0.0, -sr.z, cr.z, 0.0, 0.0, 0.0, 1.0);
        vec3 objectNormal = R * normal;`)
      .replace('#include <begin_vertex>', 'vec3 transformed = R * position * k + at;');
  });
  const m = new THREE.Mesh(g, mat);
  m.frustumCulled = false; m.receiveShadow = false;
  return m;
}
const withColor = g => { if (!g.attributes.color) g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 3).fill(1), 3)); return g; };

export function buildLife(scene, mats, { built, water, fog }) {
  const anim = [];
  const R = rng(1234);

  /* ---------- falling cherry petals (+ a drift of petals around the island) ---------- */
  {
    const N = 1500, from = [], to = [], beat = [], spin = [], tint = [];
    const mat = tiny({ side: THREE.DoubleSide, emissive: 0x5a1a33, emissiveIntensity: 0.6 });
    const cols = [0xffc9d8, 0xffb3c8, 0xffe3eb, 0xf9a2bd, 0xffffff];
    for (let i = 0; i < N; i++) {
      const air = i < N * 0.32;
      let x0, y0, z0, x1, y1, z1, n;
      if (air) { // a wide ring of petals drifting past the island, like snow
        const a = R() * TAU, r = 13.5 + R() * 8;
        x0 = Math.cos(a) * r; z0 = Math.sin(a) * r; y0 = 10 + R() * 8;
        x1 = x0 + 5 + R() * 4; z1 = z0 + 1 + R() * 2; y1 = -18 - R() * 6;
        n = 1 + Math.floor(R() * 2);
      } else {
        const t = CHERRIES[Math.floor(R() * CHERRIES.length)];
        const a = R() * TAU, r = Math.sqrt(R()) * 2.2 * t.s;
        x0 = t.x + Math.cos(a) * r; z0 = t.z + Math.sin(a) * r; y0 = H(t.x, t.z) + (1.8 + R() * 1.8) * t.s;
        const d = 0.6 + R() * 2.4, wa = 0.35 + (R() - 0.5) * 1.2;
        x1 = x0 + Math.cos(wa) * d; z1 = z0 + Math.sin(wa) * d;
        const e = edgeR(Math.atan2(z1, x1));
        const rr = Math.hypot(x1, z1);
        if (rr > e - 0.2) { x1 *= (e - 0.3) / rr; z1 *= (e - 0.3) / rr; }
        y1 = H(x1, z1) + 0.02;
        if (pondF(x1, z1) < 1) y1 = WATER_Y + 0.01;
        n = 2 + Math.floor(R() * 4);
      }
      const ph = R(), fl = 0.2 + R() * 0.35, k1 = 2 + Math.floor(R() * 4), k2 = 1 + Math.floor(R() * 3), k3 = 3 + Math.floor(R() * 4);
      const s = (air ? 0.032 : 0.05) + R() * (air ? 0.018 : 0.035), rp = R() * TAU;
      from.push(x0, y0, z0, n); to.push(x1, y1, z1, ph); beat.push(k1, k2, k3, fl); spin.push(rp, s, air ? 1 : 0);
      tint.push(...new THREE.Color(cols[Math.floor(R() * cols.length)]));
    }
    scene.add(drift(petalGeo(), mat, { aFrom: from, aTo: to, aBeat: beat, aSpin: spin }, tint, `
      float u = fract(uTime * aFrom.w / ${T.toFixed(1)} + aTo.w), air = aSpin.z, rp = aSpin.x;
      // falls for 80% of its cycle, then rests on the ground and fades
      float f = air > 0.5 ? u : min(1.0, u / 0.8);
      vec3 a = ${TAU.toFixed(6)} * u * aBeat.xyz;
      float h = air > 0.5 ? f : 1.0 - pow(1.0 - f, 1.15);
      at = vec3(mix(aFrom.x, aTo.x, f) + sin(a.x + rp) * aBeat.w * (1.0 - f * 0.3), mix(aFrom.y, aTo.y, h), mix(aFrom.z, aTo.z, f) + cos(a.y + rp) * aBeat.w * 0.6);
      rot = air < 0.5 && u > 0.8 ? vec3(0.0, rp, 0.0) : vec3(a.z + rp, a.y, sin(a.x) * 1.2);
      k = aSpin.y * smoothstep(0.0, 0.04, u) * (1.0 - smoothstep(air > 0.5 ? 0.9 : 0.94, 1.0, u));`));
  }

  /* ---------- koi ---------- */
  {
    const PATTERNS = ['kohaku', 'ogon', 'showa', 'kohaku', 'tancho', 'ogon', 'kohaku', 'showa', 'shiro', 'kohaku', 'ogon', 'kohaku', 'tancho', 'showa'];
    const koiMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.05, emissive: 0x1a0a04, emissiveIntensity: 0.4 });
    const fishes = [], geos = [], fish = { value: [] }, tail = { value: [] };
    PATTERNS.forEach((pat, fi) => {
      const g = koiGeo(fi * 7 + 3, pat);
      g.setAttribute('fish', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count).fill(fi), 1));
      geos.push(g);
      const sz = 0.75 + R() * 0.55;
      fishes.push({ th0: R() * TAU, dir: R() < 0.5 ? -1 : 1, m: 1 + Math.floor(R() * 2), rb: 0.32 + R() * 0.38, wob: R() * TAU, depth: 0.03 + R() * 0.07, beat: 40 + Math.floor(R() * 25) });
      fish.value.push(new THREE.Vector4()); tail.value.push(new THREE.Vector2(sz, 0));
    });
    // one mesh for the whole school: the shader places each fish and bends its tail, a travelling wave
    patch(koiMat, 'koi', sh => {
      sh.uniforms.uFish = fish; sh.uniforms.uTail = tail;
      sh.vertexShader = `attribute float fish; uniform vec4 uFish[${fishes.length}]; uniform vec2 uTail[${fishes.length}];\n` + sh.vertexShader
        .replace('#include <beginnormal_vertex>', `
          vec4 F = uFish[int(fish + 0.5)]; vec2 B = uTail[int(fish + 0.5)];
          mat3 Y = mat3(cos(F.w), 0.0, -sin(F.w), 0.0, 1.0, 0.0, sin(F.w), 0.0, cos(F.w));
          vec3 objectNormal = Y * normal;`)
        .replace('#include <begin_vertex>', `
          float bend = max(0.0, 0.2 - position.x);
          vec3 transformed = Y * (position + vec3(0.0, 0.0, sin(B.y - position.x * 14.0) * 0.8 * bend * bend)) * B.x + F.xyz;`);
    });
    const school = new THREE.Mesh(mergeGeometries(geos), koiMat);
    school.renderOrder = 1; school.frustumCulled = false;
    scene.add(school);
    const pathAt = (f, t, out) => {
      const th = f.th0 + f.dir * W(f.m) * t;
      const r = pondR(th) * f.rb * (1 + 0.16 * Math.sin(3 * th + f.wob));
      return out.set(POND.x + Math.cos(th) * r, WATER_Y - f.depth, POND.z + Math.sin(th) * r);
    };
    const a = new THREE.Vector3(), b = new THREE.Vector3();
    anim.push(t => fishes.forEach((f, i) => {
      pathAt(f, t, a); pathAt(f, t + 0.05, b);
      fish.value[i].set(a.x, a.y, a.z, Math.atan2(-(b.z - a.z), b.x - a.x));
      tail.value[i].y = W(f.beat) * t;
    }));
  }

  /* ---------- lily pads + water lilies, and petals floating on the water ---------- */
  {
    const B = new Bucket();
    const flower = flowerGeo();
    for (let i = 0; i < 22; i++) {
      const th = R() * TAU, rr = pondR(th) * (0.35 + R() * 0.55);
      const x = POND.x + Math.cos(th) * rr, z = POND.z + Math.sin(th) * rr, s = 0.14 + R() * 0.12;
      const pad = new THREE.CircleGeometry(1, 22, 0.3, TAU - 0.55).rotateX(-Math.PI / 2);
      B.add('foliage', pad, M(x, WATER_Y + 0.008, z, R() * TAU, s, 1, s), [0x3c6b2e, 0x4a7a34, 0x33602a][i % 3], 0.1, R);
      if (R() < 0.35) {
        const c = R() < 0.5 ? 0xffd2e0 : 0xfff6f0;
        for (const [k, rot] of [[0.13, 0], [0.1, 0.6]]) B.add('glow', flower, M(x + 0.03, WATER_Y + 0.04 + (0.13 - k) * 0.4, z, rot, k, k, k, -Math.PI / 2), c, 0.05, R, 0.9);
        B.add('glow', new THREE.SphereGeometry(0.025, 8, 6), M(x + 0.03, WATER_Y + 0.07, z), 0xffd24a, 0, R, 1.4);
      }
    }
    B.build(scene, mats, { noShadow: ['glow'] });

    const geo = withColor(petalGeo());
    const mat = tiny({ side: THREE.DoubleSide, emissive: 0x5a1a33, emissiveIntensity: 0.5 });
    const NP = 520, NS = 170, im = new THREE.InstancedMesh(geo, mat, NS);
    im.frustumCulled = false;
    const spot = [], turn = [], tint = [];
    for (let i = 0; i < NP; i++) {
      let x, z;
      do { const th = R() * TAU, rr = pondR(th) * Math.sqrt(R()) * 0.97; x = POND.x + Math.cos(th) * rr; z = POND.z + Math.sin(th) * rr; } while (pondF(x, z) > 0.97);
      spot.push(x, z, R() * TAU, 0.05 + R() * 0.12); turn.push(R() * TAU, 0.045 + R() * 0.03);
      tint.push(...new THREE.Color([0xffd3df, 0xffc0d0, 0xffe8ee][i % 3]));
    }
    const still = tiny({ side: THREE.DoubleSide, emissive: 0x5a1a33, emissiveIntensity: 0.5 });
    scene.add(drift(geo, still, { aSpot: spot, aTurn: turn }, tint, `
      float w = uTime * ${W(1).toFixed(6)} + aSpot.z;
      at = vec3(aSpot.x + sin(w) * aSpot.w, ${(WATER_Y + 0.006).toFixed(4)}, aSpot.y + cos(w) * aSpot.w * 0.7);
      rot = vec3(0.0, aTurn.x + sin(w) * 0.4, 0.0); k = aTurn.y;`));
    // stream path up to the lip, then down the fall
    let last = 0;
    for (let i = 0; i < STREAM_PTS.length; i++) { const p = STREAM_PTS[i]; if (Math.hypot(p.x, p.z) > edgeR(Math.atan2(p.z, p.x)) - 0.05) break; last = i; }
    const S = [];
    for (let i = 0; i < NS; i++) { S.push({ ph: R(), n: 3 + Math.floor(R() * 4), o: (R() - 0.5) * 0.7, s: 0.045 + R() * 0.03, rot: R() * TAU }); im.setColorAt(i, new THREE.Color([0xffd3df, 0xffc0d0, 0xffe8ee][i % 3])); }
    scene.add(im);
    const lip = water.lip, out = water.out;
    anim.push(t => {
      for (let i = 0; i < NS; i++) {
        const p = S[i], u = frac(t * p.n / T + p.ph);
        let k = p.s;
        if (u < 0.8) {
          const f = u / 0.8 * last, j = Math.min(last - 1, Math.floor(f)), w = f - j;
          const a = STREAM_PTS[j], b = STREAM_PTS[j + 1];
          const tx = b.x - a.x, tz = b.z - a.z, l = Math.hypot(tx, tz) || 1;
          _p.set(lerp(a.x, b.x, w) - tz / l * p.o, streamY(f / (STREAM_PTS.length - 1)) + 0.006, lerp(a.z, b.z, w) + tx / l * p.o);
          _q.setFromEuler(_e.set(0, p.rot + u * 6, 0));
        } else {
          const v = (u - 0.8) / 0.2, d = v * 11;
          _p.copy(lip).addScaledVector(out, 0.25 + 0.55 * Math.sqrt(d) + 0.04 * d);
          _p.y = lip.y - d;
          _p.x += -out.z * p.o; _p.z += out.x * p.o;
          _q.setFromEuler(_e.set(v * 20, v * 9, 0));
          k *= 1 - smooth(0.7, 1, v);
        }
        k *= smooth(0, 0.03, u);
        im.setMatrixAt(i, _m.compose(_p, _q, _s.set(k, k, k)));
      }
      im.instanceMatrix.needsUpdate = true;
    });
  }

  /* ---------- fireflies ---------- */
  {
    const N = 90, geo = new THREE.IcosahedronGeometry(0.028, 1);
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 2.8, 0.9) });
    const im = new THREE.InstancedMesh(geo, mat, N);
    im.frustumCulled = false;
    const F = [];
    for (let i = 0; i < N; i++) {
      let x, z;
      const where = R();
      if (where < 0.45) { const th = R() * TAU, rr = pondR(th) * (0.6 + R() * 0.8); x = POND.x + Math.cos(th) * rr; z = POND.z + Math.sin(th) * rr; }
      else if (where < 0.7) { const p = STREAM_PTS[Math.floor(R() * 130)]; x = p.x + (R() - 0.5) * 2; z = p.z + (R() - 0.5) * 2; }
      else { const a = R() * TAU, r = Math.sqrt(R()) * BAMBOO.r * 1.2; x = BAMBOO.x + Math.cos(a) * r; z = BAMBOO.z + Math.sin(a) * r; }
      F.push({ x, z, y: Math.max(H(x, z), WATER_Y) + 0.3 + R() * 1.2, ax: 0.2 + R() * 0.4, ay: 0.1 + R() * 0.25, n1: 1 + Math.floor(R() * 3), n2: 2 + Math.floor(R() * 3), nb: 5 + Math.floor(R() * 8), ph: R() * TAU });
    }
    scene.add(im);
    anim.push(t => {
      for (let i = 0; i < N; i++) {
        const f = F[i];
        _p.set(f.x + Math.sin(W(f.n1) * t + f.ph) * f.ax, f.y + Math.sin(W(f.n2) * t + f.ph * 2) * f.ay, f.z + Math.cos(W(f.n1) * t + f.ph * 1.3) * f.ax);
        const blink = Math.pow(Math.max(0, Math.sin(W(f.nb) * t + f.ph)), 3);
        const k = 0.25 + blink * 0.95;
        im.setMatrixAt(i, _m.compose(_p, _q.identity(), _s.set(k, k, k)));
      }
      im.instanceMatrix.needsUpdate = true;
    });
  }

  /* ---------- cranes circling the island ---------- */
  {
    const white = matte({ emissive: 0x24284a, emissiveIntensity: 0.5, side: THREE.DoubleSide });
    for (let i = 0; i < 3; i++) {
      const bird = crane(white);
      scene.add(bird.g);
      const r = 15.5 + i * 1.6, h = 7 + i * 1.3, ph = i * 0.55, dir = 1;
      anim.push(t => {
        const a = ph + dir * W(1) * t;
        const x = Math.cos(a) * r, z = Math.sin(a) * r * 0.85, y = h + Math.sin(W(2) * t + i) * 0.8;
        bird.g.position.set(x, y, z);
        const tx = -Math.sin(a) * dir, tz = Math.cos(a) * dir * 0.85;
        bird.g.rotation.set(0, Math.atan2(-tz, tx), 0);
        bird.g.rotateX(-0.28); // banking into the turn
        const flap = Math.sin(W(14) * t + i * 1.7);
        bird.wl.rotation.x = -flap * 0.7 - 0.1;
        bird.wr.rotation.x = flap * 0.7 + 0.1;
        bird.g.position.y += -flap * 0.08;
      });
    }
  }

  /* ---------- incense smoke ---------- */
  {
    const tex = softDot(64, [[0, 'rgba(255,255,255,0.9)'], [0.5, 'rgba(255,255,255,0.35)'], [1, 'rgba(255,255,255,0)']]);
    const N = 28, ph = [], j = [], smoke = new Puffs(N, tex, fog), tint = new THREE.Color(0xc9c4e8);
    for (let i = 0; i < N; i++) { ph.push(i / N); j.push(R() * TAU); }
    scene.add(smoke);
    const c = built.censer;
    anim.push(t => {
      for (let i = 0; i < N; i++) {
        const u = frac(t * 3 / T + ph[i]);
        const sw = Math.sin(TAU * u * 1.5 + j[i]) * 0.18 * u;
        _p.set(c.x + sw + u * 0.5, c.y + u * 2.6, c.z + Math.cos(TAU * u + j[i]) * 0.15 * u + u * 0.25);
        smoke.put(i, _p, 0.12 + u * 0.9, tint, 0.32 * smooth(0, 0.1, u) * (1 - u));
      }
      smoke.commit(N);
    });
  }

  /* ---------- ripples: the shishi-odoshi pour + koi touching the surface ---------- */
  {
    const ring = new THREE.RingGeometry(0.92, 1, 48).rotateX(-Math.PI / 2);
    const rings = [];
    const mk = () => { const m = new THREE.Mesh(ring, new THREE.MeshBasicMaterial({ color: 0xcfe6ff, transparent: true, opacity: 0, depthWrite: false })); m.renderOrder = 4; scene.add(m); return m; };
    const sh = built.shishi;
    const pour = new THREE.Vector3(sh.mouth.x, WATER_Y + 0.005, sh.mouth.z);
    const sR = [mk(), mk(), mk()];
    const spots = [];
    for (let i = 0; i < 7; i++) {
      const th = R() * TAU, rr = pondR(th) * (0.2 + R() * 0.6);
      spots.push({ p: new THREE.Vector3(POND.x + Math.cos(th) * rr, WATER_Y + 0.005, POND.z + Math.sin(th) * rr), n: 2 + Math.floor(R() * 3), ph: R(), m: [mk(), mk()] });
    }
    anim.push(t => {
      const cyc = sh.CYC, local = t % cyc;
      sR.forEach((m, k) => {
        const age = ((local - cyc * 0.845 - k * 0.22) % cyc + cyc) % cyc;
        const on = age > 0 && age < 2.2;
        m.visible = on;
        if (on) { const u = age / 2.2; m.position.copy(pour); m.scale.setScalar(0.08 + u * 0.75); m.material.opacity = 0.55 * (1 - u); }
      });
      for (const s of spots) s.m.forEach((m, k) => {
        const u = frac(t * s.n / T + s.ph) * 4 - k * 0.35;
        const on = u > 0 && u < 1;
        m.visible = on;
        if (on) { m.position.copy(s.p); m.scale.setScalar(0.05 + u * 0.55); m.material.opacity = 0.4 * (1 - u); }
      });
    });
  }

  /* ---------- waterfall: spray droplets + mist ---------- */
  {
    const lip = water.lip, out = water.out;
    const N = 160, im = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.03, 0), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.3, 1.5, 1.7), transparent: true, opacity: 0.75 }), N);
    im.frustumCulled = false;
    const D = [];
    for (let i = 0; i < N; i++) D.push({ ph: R(), n: 3 + Math.floor(R() * 5), o: (R() - 0.5) * 1.4, sp: (R() - 0.5) * 0.6, k: 0.6 + R() * 1.2 });
    scene.add(im);
    const tex = softDot(64);
    const mist = [], fogs = new Puffs(16, tex, fog), tint = new THREE.Color(0xa8c4ff);
    for (let i = 0; i < 16; i++) mist.push({ ph: i / 16, j: R() });
    scene.add(fogs);
    anim.push(t => {
      for (let i = 0; i < N; i++) {
        const d = D[i], u = frac(t * d.n / T + d.ph), dd = u * u * 13;
        _p.copy(lip).addScaledVector(out, 0.25 + 0.55 * Math.sqrt(dd) + 0.04 * dd + d.sp * u);
        _p.y = lip.y - dd;
        _p.x += -out.z * d.o * (0.5 + u * 0.7); _p.z += out.x * d.o * (0.5 + u * 0.7);
        const k = d.k * (1 - u);
        im.setMatrixAt(i, _m.compose(_p, _q.identity(), _s.set(k, k * 2.2, k)));
      }
      im.instanceMatrix.needsUpdate = true;
      mist.forEach((m, i) => {
        const u = frac(t * 2 / T + m.ph);
        _p.copy(lip).addScaledVector(out, 1.6 + u * 1.5);
        _p.y = lip.y - 3 - m.j * 6 - u * 1.5;
        _p.x += -out.z * (m.j - 0.5) * 2; _p.z += out.x * (m.j - 0.5) * 2;
        fogs.put(i, _p, 1.4 + u * 2.5, tint, 0.14 * Math.sin(Math.PI * u));
      });
      fogs.commit(16);
    });
  }

  return { anim };
}

/* ---------- koi body: a swept ellipse with fins, color patterns baked in ---------- */
function koiGeo(seed, pattern) {
  const R = rng(seed), segs = 24, rad = 10;
  const pos = [], col = [], idx = [];
  const c = new THREE.Color();
  const WHITE = new THREE.Color(0xf4f0e6), RED = new THREE.Color(0xe0401c), GOLD = new THREE.Color(0xf6a531), BLACK = new THREE.Color(0x1c1b1e), ORANGE = new THREE.Color(0xf07a22);
  const colorAt = (x, y, z, top) => {
    const n = vnoise3(x * 16 + seed, y * 16, z * 16 - seed), n2 = vnoise3(x * 10 - seed, y * 10 + 3, z * 10);
    switch (pattern) {
      case 'ogon': return c.copy(GOLD).lerp(WHITE, top ? 0 : 0.35);
      case 'shiro': return c.copy(WHITE).lerp(ORANGE, top && n > 0.62 ? 0.7 : 0);
      case 'tancho': return c.copy(WHITE).lerp(RED, top && x > 0.13 && x < 0.19 && Math.abs(z) < 0.03 ? 1 : 0);
      case 'showa': return n2 > 0.55 ? c.copy(BLACK) : (top && n > 0.5 ? c.copy(RED) : c.copy(WHITE));
      default: return top && n > 0.48 ? c.copy(RED) : c.copy(WHITE);
    }
  };
  for (let i = 0; i <= segs; i++) {
    const u = i / segs, x = lerp(-0.2, 0.22, u);
    const w = 0.055 * Math.pow(Math.sin(Math.PI * (0.1 + 0.88 * u)), 0.75) + 0.006, h = w * 0.85;
    for (let j = 0; j <= rad; j++) {
      const a = j / rad * TAU, y = Math.sin(a) * h, z = Math.cos(a) * w;
      pos.push(x, y, z);
      const cc = colorAt(x, y, z, y > -h * 0.25);
      if (u > 0.93) cc.multiplyScalar(0.92);
      col.push(cc.r, cc.g, cc.b);
    }
  }
  for (let i = 0; i < segs; i++) for (let j = 0; j < rad; j++) {
    const a = i * (rad + 1) + j, b = a + 1, cc = a + rad + 1, d = cc + 1;
    idx.push(a, b, cc, b, d, cc);
  }
  const fin = (pts, color) => {
    const o = pos.length / 3;
    for (const p of pts) { pos.push(...p); col.push(color.r, color.g, color.b); }
    for (let k = 1; k < pts.length - 1; k++) idx.push(o, o + k, o + k + 1, o, o + k + 1, o + k);
  };
  const fc = pattern === 'ogon' ? GOLD.clone().lerp(WHITE, 0.3) : WHITE.clone().lerp(new THREE.Color(0xffb27a), 0.25);
  fin([[-0.19, 0, 0], [-0.3, 0.075, 0.0], [-0.33, 0.03, 0], [-0.31, 0, 0], [-0.33, -0.03, 0], [-0.3, -0.075, 0]], fc);
  for (const s of [-1, 1]) fin([[0.1, -0.02, s * 0.045], [0.04, -0.04, s * 0.11], [0.07, -0.035, s * 0.12], [0.12, -0.025, s * 0.06]], fc);
  fin([[0.08, 0.045, 0], [0.0, 0.08, 0], [-0.08, 0.05, 0], [-0.08, 0.035, 0]], fc);
  // whiskers / eyes
  for (const s of [-1, 1]) {
    const o = pos.length / 3;
    pos.push(0.19, 0.018, s * 0.03, 0.2, 0.026, s * 0.03, 0.2, 0.018, s * 0.04);
    col.push(0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05);
    idx.push(o, o + 1, o + 2, o, o + 2, o + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/* ---------- red-crowned crane ---------- */
function crane(mat) {
  const g = new THREE.Group();
  const B = [];
  const add = (geo, color, m) => { const gg = geo.clone(); if (m) gg.applyMatrix4(m); const n = gg.attributes.position.count, c = new Float32Array(n * 3), cc = new THREE.Color(color); for (let i = 0; i < n; i++) { c[i * 3] = cc.r; c[i * 3 + 1] = cc.g; c[i * 3 + 2] = cc.b; } gg.setAttribute('color', new THREE.BufferAttribute(c, 3)); for (const k of Object.keys(gg.attributes)) if (!['position', 'normal', 'color'].includes(k)) gg.deleteAttribute(k); B.push(gg.index ? gg.toNonIndexed() : gg); };
  add(new THREE.SphereGeometry(0.22, 14, 10), 0xf6f6f8, new THREE.Matrix4().makeScale(1.8, 0.75, 0.8));
  // neck (black), head with red crown, beak
  const neck = [], nr = [];
  for (let k = 0; k <= 8; k++) { const u = k / 8; neck.push(new THREE.Vector3(0.3 + u * 0.55, 0.05 + Math.sin(u * 2) * 0.06, 0)); nr.push(0.06 * (1 - u * 0.45)); }
  add(taperTube(neck, nr, 6), 0x1d1d22);
  add(new THREE.SphereGeometry(0.055, 10, 8), 0xf6f6f8, new THREE.Matrix4().makeTranslation(0.9, 0.12, 0));
  add(new THREE.SphereGeometry(0.025, 8, 6), 0xe0202a, new THREE.Matrix4().makeTranslation(0.91, 0.165, 0));
  add(new THREE.ConeGeometry(0.018, 0.2, 6).rotateZ(-Math.PI / 2), 0x8f8a60, new THREE.Matrix4().makeTranslation(1.03, 0.11, 0));
  // black tail plumes + trailing legs
  add(new THREE.ConeGeometry(0.1, 0.32, 8).rotateZ(Math.PI / 2), 0x1d1d22, new THREE.Matrix4().makeTranslation(-0.48, 0.02, 0));
  for (const s of [-1, 1]) add(new THREE.CylinderGeometry(0.012, 0.012, 0.75, 5).rotateZ(Math.PI / 2), 0x3a3a3e, new THREE.Matrix4().makeTranslation(-0.85, -0.04, s * 0.04));
  const body = new THREE.Mesh(mergeAll(B), mat);
  g.add(body);
  // wings (hinged at the shoulders), black primaries
  const wing = (side) => {
    const s = new THREE.Shape();
    s.moveTo(0, 0); s.bezierCurveTo(0.25, 0.1 * side, 0.3, 0.6 * side, 0.12, 1.15 * side);
    s.lineTo(-0.12, 1.05 * side); s.bezierCurveTo(-0.18, 0.6 * side, -0.25, 0.25 * side, -0.25, 0);
    const wg = new THREE.ShapeGeometry(s, 6).rotateX(Math.PI / 2);
    const p = wg.attributes.position, c = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) { const tip = Math.abs(p.getZ(i)) > 0.75 || p.getX(i) < -0.12 && Math.abs(p.getZ(i)) > 0.5; const v = tip ? 0.1 : 0.96; c[i * 3] = v; c[i * 3 + 1] = v; c[i * 3 + 2] = v * 1.02; }
    wg.setAttribute('color', new THREE.BufferAttribute(c, 3));
    wg.deleteAttribute('uv');
    const m = new THREE.Mesh(wg, mat);
    const pivot = new THREE.Group(); pivot.position.set(0.05, 0.06, side * 0.1); pivot.add(m); g.add(pivot);
    return pivot;
  };
  const wl = wing(-1), wr = wing(1);
  g.scale.setScalar(0.62);
  return { g, wl, wr };
}
function mergeAll(list) {
  let n = 0; for (const g of list) n += g.attributes.position.count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3);
  let o = 0;
  for (const g of list) {
    if (!g.attributes.normal) g.computeVertexNormals();
    pos.set(g.attributes.position.array, o); nor.set(g.attributes.normal.array, o); col.set(g.attributes.color.array, o);
    o += g.attributes.position.count * 3;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}
