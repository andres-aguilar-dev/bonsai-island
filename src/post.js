import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

/* =========================================================
   The whole frame in as few full-size passes as possible:
     clouds (1/4 res) → scene (once, no multisampling unless asked for)
     → AO from the depth buffer (1/2 res) → bloom (1/4 res and down)
     → one final pass: FXAA, AO, clouds, bloom, tilt-shift, vignette, grain, tone map
   ========================================================= */
const VERT = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const pass = (uniforms, fragmentShader, defines = {}) => new FullScreenQuad(new THREE.ShaderMaterial({
  uniforms, defines, fragmentShader, vertexShader: VERT, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
}));
const target = (o = {}) => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, ...o });
const V2 = () => new THREE.Vector2();

const BLOOM = { strength: 0.6, threshold: 0.9, kernels: [5, 7, 9, 11], core: 0.75, weights: [0.7, 0.6, 0.62, 0.64] };

export class Post {
  constructor(renderer, scene, camera, backdrop, { samples = 0, ao = true } = {}) {
    Object.assign(this, { renderer, scene, camera, backdrop, ao });
    // 32 bits per pixel instead of 64: memory bandwidth is the scarce thing at this size
    this.color = target({ samples, depthBuffer: true, resolveDepthBuffer: ao, format: THREE.RGBFormat, internalFormat: 'R11F_G11F_B10F' });
    if (ao) this.color.depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
    this.back = target(); this.front = target();
    scene.background = this.back.texture;

    /* ambient occlusion: obscurance around the point, normal rebuilt from depth */
    if (ao) {
      const o = { format: THREE.RedFormat, type: THREE.UnsignedByteType };
      this.aoA = target(o); this.aoB = target(o);
      this.aoPass = pass({ tDepth: { value: this.color.depthTexture }, uPx: { value: V2() }, uProj: { value: new THREE.Vector4() }, uNF: { value: V2() } }, `
        uniform highp sampler2D tDepth; uniform vec2 uPx; uniform vec4 uProj; uniform vec2 uNF; varying vec2 vUv;
        float lin(float d){ return uNF.x * uNF.y / (uNF.y - d * (uNF.y - uNF.x)); }
        vec3 pos(vec2 uv){ float z = lin(texture2D(tDepth, uv).r); return vec3((uv * 2.0 - 1.0) * uProj.xy * z, -z); }
        void main(){
          vec2 c = vUv + 0.5 * uPx; // center of a full-size texel: a half-size pixel falls between four
          float d = texture2D(tDepth, c).r;
          if (d >= 0.99999) { gl_FragColor = vec4(1.0); return; }
          vec3 P = pos(c);
          vec3 r = pos(c + vec2(uPx.x, 0.0)) - P, l = P - pos(c - vec2(uPx.x, 0.0));
          vec3 u = pos(c + vec2(0.0, uPx.y)) - P, b = P - pos(c - vec2(0.0, uPx.y));
          vec3 N = normalize(cross(abs(r.z) < abs(l.z) ? r : l, abs(u.z) < abs(b.z) ? u : b));
          vec2 rad = RADIUS * uProj.zw / -P.z;
          float a = 6.2831853 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))), s = 0.0;
          for (int i = 0; i < SAMPLES; i++) {
            float k = (float(i) + 0.5) / float(SAMPLES), t = a + k * 6.2831853 * 3.0;
            vec3 v = pos(c + vec2(cos(t), sin(t)) * k * rad) - P;
            float vv = dot(v, v), f = max(RADIUS * RADIUS - vv, 0.0) / (RADIUS * RADIUS);
            s += f * f * max(dot(v, N) - 0.02, 0.0) / sqrt(vv + 0.0004);
          }
          gl_FragColor = vec4(vec3(clamp(1.0 - s * STRENGTH / float(SAMPLES), 0.0, 1.0)), 1.0);
        }`, { SAMPLES: 8, RADIUS: '0.55', STRENGTH: '8.0' });
      this.aoBlur = pass({ tAO: { value: this.aoA.texture }, tDepth: { value: this.color.depthTexture }, uPx: { value: V2() }, // half-size pixels here
        uNF: { value: V2() } }, `
        uniform sampler2D tAO; uniform highp sampler2D tDepth; uniform vec2 uPx; uniform vec2 uNF; varying vec2 vUv;
        float lin(vec2 uv){ return uNF.x * uNF.y / (uNF.y - texture2D(tDepth, uv + 0.25 * uPx).r * (uNF.y - uNF.x)); }
        void main(){
          float z = lin(vUv), s = texture2D(tAO, vUv).r, w = 1.0;
          for (int i = 0; i < 8; i++) {
            float a = float(i) * 0.7853982; vec2 uv = vUv + vec2(cos(a), sin(a)) * uPx * (i % 2 == 0 ? 1.5 : 2.7);
            float k = max(0.0, 1.0 - abs(lin(uv) - z) * 4.0);
            s += texture2D(tAO, uv).r * k; w += k;
          }
          gl_FragColor = vec4(s / w);
        }`);
    }

    /* bloom: threshold, then a chain of separable blurs; everything is gathered at 1/4 res */
    this.bright = target();
    this.brightPass = pass({ tDiffuse: { value: this.color.texture }, uPx: { value: V2() } }, `
      uniform sampler2D tDiffuse; uniform vec2 uPx; varying vec2 vUv;
      vec3 t(vec2 o){ vec3 c = texture2D(tDiffuse, vUv + o * uPx).rgb; return c * smoothstep(${BLOOM.threshold}, ${BLOOM.threshold} + 0.01, dot(c, vec3(0.2126, 0.7152, 0.0722))); }
      void main(){ gl_FragColor = vec4((t(vec2(-1.0)) + t(vec2(1.0, -1.0)) + t(vec2(-1.0, 1.0)) + t(vec2(1.0))) * 0.25, 1.0); }`);
    this.mips = BLOOM.kernels.map(r => {
      // gaussian weights folded into bilinear pairs: half the fetches
      const g = i => Math.exp(-0.5 * i * i / (r * r)), taps = [];
      let sum = g(0);
      for (let i = 1; i < r; i++) sum += 2 * g(i);
      for (let i = 1; i < r; i += 2) { const p = g(i), q = i + 1 < r ? g(i + 1) : 0; taps.push([i + q / (p + q), (p + q) / sum]); }
      const blur = pass({ tDiffuse: { value: null }, uDir: { value: V2() } }, `
        uniform sampler2D tDiffuse; uniform vec2 uDir; varying vec2 vUv;
        void main(){ vec3 c = texture2D(tDiffuse, vUv).rgb * ${(1 / sum).toFixed(6)};
          ${taps.map(([o, w]) => `c += (texture2D(tDiffuse, vUv + uDir * ${o.toFixed(5)}).rgb + texture2D(tDiffuse, vUv - uDir * ${o.toFixed(5)}).rgb) * ${w.toFixed(6)};`).join('\n')}
          gl_FragColor = vec4(c, 1.0); }`);
      return { h: target(), v: target(), blur };
    });
    this.bloom = target();
    this.gather = pass({ tB: { value: this.bright.texture }, ...Object.fromEntries(this.mips.map((m, i) => ['t' + i, { value: m.v.texture }])) }, `
      uniform sampler2D tB, ${this.mips.map((_, i) => 't' + i).join(', ')}; varying vec2 vUv;
      void main(){ gl_FragColor = vec4((texture2D(tB, vUv).rgb * ${BLOOM.core} + ${this.mips.map((_, i) => `texture2D(t${i}, vUv).rgb * ${(BLOOM.weights[i]).toFixed(3)}`).join(' + ')}) * ${BLOOM.strength}, 1.0); }`);

    this.final = pass({
      tDiffuse: { value: this.color.texture }, tBloom: { value: this.bloom.texture }, tFront: { value: this.front.texture }, tAO: { value: this.aoB?.texture ?? null },
      uRes: { value: V2() }, uTilt: { value: 1 }, uT: { value: 0 }, uAO: { value: 0.9 },
    }, `
      uniform sampler2D tDiffuse, tBloom, tFront, tAO; uniform vec2 uRes; uniform float uTilt, uT, uAO; varying vec2 vUv;
      vec3 tap(vec2 o){ return min(texture2D(tDiffuse, vUv + o).rgb, 4.0); }
      float luma(vec3 c){ float l = dot(c, vec3(0.299, 0.587, 0.114)); return sqrt(l / (1.0 + l)); }
      float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
      void main(){
        vec3 c = texture2D(tDiffuse, vUv).rgb;
        // tilt-shift: blur grows away from a horizontal focus band (miniature look)
        float r = smoothstep(0.16, 0.5, abs(vUv.y - 0.48)) * 3.2 * uTilt;
        if (r > 0.05) {
          vec2 k = r * 1.6 / uRes;
          ${Array.from({ length: 8 }, (_, i) => { const a = i * 2.39996, q = Math.sqrt(i + 0.5) / 2.85; return `c += texture2D(tDiffuse, vUv + k * vec2(${(Math.cos(a) * q).toFixed(4)}, ${(Math.sin(a) * q).toFixed(4)})).rgb;`; }).join(' ')}
          c /= 9.0;
        }
        #ifdef FXAA
        else { // the blurred bands hide their jagged edges by themselves: only the sharp one needs this
          vec2 p = 1.0 / uRes;
          vec3 nw = tap(vec2(-0.5) * p), ne = tap(vec2(0.5, -0.5) * p), sw = tap(vec2(-0.5, 0.5) * p), se = tap(vec2(0.5) * p);
          float a = luma(nw), b = luma(ne), d = luma(sw), e = luma(se), m = luma(c);
          float lo = min(m, min(min(a, b), min(d, e))), hi = max(m, max(max(a, b), max(d, e)));
          if (hi - lo > max(0.02, hi * 0.08)) {
            vec2 dir = vec2(-((a + b) - (d + e)), (a + d) - (b + e));
            dir = clamp(dir / (min(abs(dir.x), abs(dir.y)) + max((a + b + d + e) * 0.03, 0.004)), -8.0, 8.0) * p;
            vec3 A = 0.5 * (tap(dir * -0.16667) + tap(dir * 0.16667)), B = A * 0.5 + 0.25 * (tap(dir * -0.5) + tap(dir * 0.5));
            float l = luma(B);
            c = l < lo || l > hi ? A : B;
          }
        }
        #endif
        #ifdef AO
          c *= mix(1.0, texture2D(tAO, vUv).r, uAO);
        #endif
        vec4 f = texture2D(tFront, vUv);
        c = c * (1.0 - f.a) + f.rgb + texture2D(tBloom, vUv).rgb;
        vec2 q = (vUv - 0.5) * vec2(uRes.x / uRes.y, 1.0);
        c *= mix(1.0, 0.62, smoothstep(0.35, 1.05, length(q)));
        c += (hash(vUv * uRes + fract(uT) * 91.0) - 0.5) * 0.012;
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`, { ...(ao && { AO: 1 }), ...(!samples && { FXAA: 1 }) });
    this.uniforms = this.final.material.uniforms;
  }

  setAO(on) { // the depth resolve and both AO passes go away with it
    if (!this.aoA || this.ao === on) return;
    this.ao = this.color.resolveDepthBuffer = on;
    const { material } = this.final;
    if (on) material.defines.AO = 1; else delete material.defines.AO;
    material.needsUpdate = true;
  }

  setSize(w, h) { // in device pixels
    const d = (t, k) => t.setSize(Math.max(1, Math.ceil(w / k)), Math.max(1, Math.ceil(h / k)));
    d(this.color, 1); d(this.back, 4); d(this.front, 4); d(this.bright, 4); d(this.bloom, 4);
    if (this.aoA) { d(this.aoA, 2); d(this.aoB, 2); }
    this.mips.forEach((m, i) => { d(m.h, 4 << i); d(m.v, 4 << i); });
    this.brightPass.material.uniforms.uPx.value.set(1 / w, 1 / h);
    this.uniforms.uRes.value.set(w, h);
  }

  draw(quad, to) { this.renderer.setRenderTarget(to); quad.render(this.renderer); }

  render() {
    const { renderer, camera, color } = this;
    this.backdrop.render(renderer, camera, this.back, this.front);
    renderer.setRenderTarget(color);
    renderer.render(this.scene, camera);

    if (this.ao) {
      const u = this.aoPass.material.uniforms, b = this.aoBlur.material.uniforms, t = Math.tan(camera.fov * Math.PI / 360);
      u.uPx.value.set(1 / color.width, 1 / color.height);
      u.uProj.value.set(t * camera.aspect, t, 0.5 / (t * camera.aspect), 0.5 / t);
      u.uNF.value.set(camera.near, camera.far); b.uNF.value.copy(u.uNF.value);
      b.uPx.value.set(1 / this.aoA.width, 1 / this.aoA.height);
      this.draw(this.aoPass, this.aoA); this.draw(this.aoBlur, this.aoB);
    }

    this.draw(this.brightPass, this.bright);
    let src = this.bright;
    for (const m of this.mips) {
      const u = m.blur.material.uniforms;
      u.tDiffuse.value = src.texture; u.uDir.value.set(1 / m.h.width, 0); this.draw(m.blur, m.h);
      u.tDiffuse.value = m.h.texture; u.uDir.value.set(0, 1 / m.h.height); this.draw(m.blur, m.v);
      src = m.v;
    }
    this.draw(this.gather, this.bloom);
    this.draw(this.final, null);
  }
}
