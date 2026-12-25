import * as THREE from 'three';

/* Soft camera-facing sprites sharing one texture, drawn in a single call.
   Fill `data` (x, y, z, size) and `tint` (r, g, b, opacity) and call commit(count). */
export class Puffs extends THREE.Mesh {
  constructor(max, map, fog) {
    const g = new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(1, 1));
    const attr = (name, v) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(max * 4).fill(v), 4); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(name, a); return a; };
    const pos = attr('puff', 0), col = attr('tint', 1);
    super(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { map: { value: map }, uFog: { value: new THREE.Vector4(fog.color.r, fog.color.g, fog.color.b, fog.density) } },
      vertexShader: `attribute vec4 puff; attribute vec4 tint; varying vec2 vUv; varying vec4 vTint; varying float vFog; uniform vec4 uFog;
        void main(){ vUv = uv; vTint = tint; vec4 p = viewMatrix * vec4(puff.xyz, 1.0); p.xy += position.xy * puff.w;
          vFog = 1.0 - exp(-uFog.a * uFog.a * p.z * p.z); gl_Position = projectionMatrix * p; }`,
      fragmentShader: `uniform sampler2D map; uniform vec4 uFog; varying vec2 vUv; varying vec4 vTint; varying float vFog;
        void main(){ vec4 c = texture2D(map, vUv) * vTint; gl_FragColor = vec4(mix(c.rgb, uFog.rgb, vFog), c.a); }`,
    }));
    this.frustumCulled = false;
    this.data = pos.array; this.tint = col.array;
    this.commit = n => { g.instanceCount = n; pos.needsUpdate = col.needsUpdate = true; this.visible = n > 0; };
  }
  put(i, p, size, c, a) {
    const o = i * 4, d = this.data, t = this.tint;
    d[o] = p.x; d[o + 1] = p.y; d[o + 2] = p.z; d[o + 3] = size;
    t[o] = c.r; t[o + 1] = c.g; t[o + 2] = c.b; t[o + 3] = a;
  }
}
