import * as THREE from 'three';
import { LIGHT_GLSL, LAMP_GLSL, lampUniforms } from './light.js';

/* add a shader patch to a material, keeping the ones it already has */
export function patch(mat, key, fn) {
  const prev = mat.onBeforeCompile, prevKey = mat.customProgramCacheKey;
  const had = Object.hasOwn(mat, 'onBeforeCompile');
  mat.onBeforeCompile = (sh, r) => { if (had) prev.call(mat, sh, r); fn(sh, r); };
  mat.customProgramCacheKey = () => (had ? prevKey.call(mat) : '') + '|' + key;
  return mat;
}

const lambert = (light, o) => { const m = new THREE.MeshLambertMaterial({ vertexColors: true, ...o }); m.userData.light = light; return m; };

/* Rough surfaces: diffuse light from the constants of light.js, only the moon looks up its shadow.
   The lamps come baked (aLamp, see bakeLight) or, for big flat faces, are computed per pixel. */
export const matte = (o = {}, perPixel = false) => patch(lambert(perPixel ? 'pixel' : 'lamp', o), 'matte' + perPixel, sh => {
  if (perPixel) Object.assign(sh.uniforms, lampUniforms);
  sh.vertexShader = (perPixel ? 'varying vec3 vLamp;\n' : 'attribute vec3 aLamp; varying vec3 vLamp;\n') + sh.vertexShader
    .replace('#include <fog_vertex>', `#include <fog_vertex>
      vLamp = ${perPixel ? 'worldPosition.xyz' : 'aLamp'};`);
  sh.fragmentShader = 'varying vec3 vLamp;\n' + LIGHT_GLSL + (perPixel ? LAMP_GLSL : '') + sh.fragmentShader
    .replace('#include <lights_lambert_fragment>', '').replace('#include <lights_fragment_maps>', '').replace('#include <lights_fragment_end>', '')
    .replace('#include <lights_fragment_begin>', `
      vec3 wn = (vec4(normal, 0.0) * viewMatrix).xyz;
      vec3 light = ambientLight(wn) + LAMP_COLOR * max(dot(wn, ${perPixel ? 'lampVector(vLamp)' : 'vLamp'}), 0.0);
      float moon = dot(wn, MOON_DIR);
      #if NUM_DIR_LIGHT_SHADOWS > 0
        if (moon > 0.0 && receiveShadow) moon *= getShadow(directionalShadowMap[0], directionalLightShadows[0].shadowMapSize, 1.0, directionalLightShadows[0].shadowBias, 1.0, vDirectionalShadowCoord[0]);
      #endif
      reflectedLight.directDiffuse = (light + MOON_COLOR * max(moon, 0.0)) * RECIPROCAL_PI * diffuseColor.rgb;`);
});

/* Thousands of still instances a few pixels wide (grass, blossoms, fallen petals): the whole light
   is baked per instance for its front and back faces. `face` is the way the geometry looks. */
export const baked = (o = {}, face = 'faceY') => patch(lambert(face, { side: THREE.DoubleSide, ...o }), 'baked', sh => {
  sh.vertexShader = `
    attribute vec3 aBack; varying vec3 vFront; varying vec3 vBack; varying float vDepth;
    #include <common>
    void main() {
      vec3 transformed = position;
      #include <project_vertex>
      vFront = color * instanceColor; vBack = color * aBack; vDepth = mvPosition.z;
    }`;
  sh.fragmentShader = `
    uniform vec3 emissive, fogColor; uniform float fogDensity; varying vec3 vFront; varying vec3 vBack; varying float vDepth;
    void main() {
      vec3 c = (gl_FrontFacing ? vFront : vBack) + emissive;
      gl_FragColor = vec4(mix(fogColor, c, exp(-fogDensity * fogDensity * vDepth * vDepth)), 1.0);
    }`;
});

/* the same for the petals that move: light per vertex, for both faces */
export const tiny = (o = {}) => patch(lambert(null, o), 'tiny', sh => {
  Object.assign(sh.uniforms, lampUniforms);
  sh.vertexShader = sh.vertexShader
    .replace('#include <common>', `#include <common>
      varying vec3 vFront; varying vec3 vBack;
      ${LIGHT_GLSL}${LAMP_GLSL}`)
    .replace('#include <shadowmap_pars_vertex>', `#include <shadowmap_pars_vertex>
      #if NUM_DIR_LIGHT_SHADOWS > 0
        uniform highp sampler2DShadow directionalShadowMap[ NUM_DIR_LIGHT_SHADOWS ];
      #endif`)
    .replace('#include <fog_vertex>', `#include <fog_vertex>
      {
        vec3 n = normalize((vec4(transformedNormal, 0.0) * viewMatrix).xyz);
        vec3 c = MOON_COLOR;
        #if NUM_DIR_LIGHT_SHADOWS > 0
          vec3 s = vDirectionalShadowCoord[0].xyz;
          if (all(greaterThan(s.xy, vec2(0.0))) && all(lessThan(s, vec3(1.0)))) c *= texture(directionalShadowMap[0], s + vec3(0.0, 0.0, directionalLightShadows[0].shadowBias));
        #endif
        float d = dot(n, MOON_DIR), l = dot(n, lampVector(worldPosition.xyz));
        vFront = ambientLight(n) + c * max(d, 0.0) + LAMP_COLOR * max(l, 0.0);
        vBack = ambientLight(-n) + c * max(-d, 0.0) + LAMP_COLOR * max(-l, 0.0);
        vFront *= RECIPROCAL_PI; vBack *= RECIPROCAL_PI;
      }`);
  sh.fragmentShader = `
    uniform vec3 diffuse; uniform vec3 emissive; varying vec3 vFront; varying vec3 vBack;
    #include <common>
    #include <color_pars_fragment>
    #include <fog_pars_fragment>
    void main() {
      gl_FragColor = vec4(diffuse * vColor * (gl_FrontFacing ? vFront : vBack) + emissive, 1.0);
      #include <fog_fragment>
    }`;
});

/* every material reads its color from the vertices, so one material serves many parts */
export function makeMats() {
  const S = o => new THREE.MeshStandardMaterial({ vertexColors: true, ...o });
  return {
    ground: matte(),
    cliff: matte({ flatShading: true }),
    wood: matte({}, true),
    bark: matte(),
    lac: S({ roughness: 0.36, metalness: 0.02 }),
    black: S({ roughness: 0.3 }),
    stone: matte(),
    roof: S({ roughness: 0.42, metalness: 0.35 }),
    plaster: matte({}, true),
    gold: S({ roughness: 0.28, metalness: 0.92 }),
    paper: matte({ emissive: 0xffa04a, emissiveIntensity: 1.25 }, true),
    glow: new THREE.MeshBasicMaterial({ vertexColors: true }),
    foliage: matte(),
    cloth: matte({ side: THREE.DoubleSide }, true),
    bamboo: S({ roughness: 0.5 }),
  };
}
