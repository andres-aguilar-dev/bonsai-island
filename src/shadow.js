import * as THREE from 'three';

/* =========================================================
   Static shadow map. Nothing that casts a visible shadow moves
   (the wind never reached the depth pass), so the map is drawn
   once. It is read through the hardware depth comparison: four
   filtered taps give exactly the 3x3 PCF_SOFT result that the
   stock chunk builds from sixteen.
   Import this before any material compiles.
   ========================================================= */
{
  let c = THREE.ShaderChunk.shadowmap_pars_fragment;
  const a = c.indexOf('float getShadow('), b = c.indexOf('vec2 cubeToUV(');
  c = c.slice(0, a) + `float getShadow( sampler2DShadow shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord ) {
    vec3 sc = shadowCoord.xyz / shadowCoord.w;
    sc.z += shadowBias;
    if ( any( lessThan( sc.xy, vec2( 0.0 ) ) ) || any( greaterThan( sc, vec3( 1.0 ) ) ) ) return 1.0;
    vec2 st = sc.xy * shadowMapSize + 0.5, f = fract( st ), base = floor( st ) - 0.5;
    vec2 w0 = 2.0 - f, w1 = 1.0 + f;
    vec2 p0 = ( base - 1.0 + 1.0 / w0 ) / shadowMapSize, p1 = ( base + 1.0 + f / w1 ) / shadowMapSize;
    float s = w0.x * w0.y * texture( shadowMap, vec3( p0, sc.z ) )
            + w1.x * w0.y * texture( shadowMap, vec3( p1.x, p0.y, sc.z ) )
            + w0.x * w1.y * texture( shadowMap, vec3( p0.x, p1.y, sc.z ) )
            + w1.x * w1.y * texture( shadowMap, vec3( p1, sc.z ) );
    return mix( 1.0, s / 9.0, shadowIntensity );
  }
  ` + c.slice(b);
  THREE.ShaderChunk.shadowmap_pars_fragment = c.replace('uniform sampler2D directionalShadowMap[', 'uniform highp sampler2DShadow directionalShadowMap[');
}

export function bakeShadow(renderer, scene, camera, light) {
  const { x: w, y: h } = light.shadow.mapSize;
  const depth = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
  depth.compareFunction = THREE.LessEqualCompare;
  depth.minFilter = depth.magFilter = THREE.LinearFilter;
  light.shadow.map?.dispose();
  const map = light.shadow.map = new THREE.WebGLRenderTarget(w, h, { depthTexture: depth, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  light.shadow.camera.updateProjectionMatrix(); // three only does this when it creates the map itself
  // draw the shadow pass alone: the override material reads no shadow map
  const tiny = new THREE.WebGLRenderTarget(1, 1), prev = renderer.getRenderTarget(), flat = new THREE.MeshBasicMaterial();
  const bg = scene.background;
  scene.background = null; scene.overrideMaterial = flat;
  renderer.shadowMap.autoUpdate = false; renderer.shadowMap.needsUpdate = true;
  renderer.setRenderTarget(tiny); renderer.render(scene, camera);
  renderer.setRenderTarget(prev);
  scene.background = bg; scene.overrideMaterial = null;
  tiny.dispose(); flat.dispose();
  // from now on materials sample the depth attachment itself
  light.shadow.map = { texture: depth, dispose: () => map.dispose() };

  // and the packed depth is read back once, to bake the light of the small instances (3x3 average)
  const px = new Uint8Array(w * h * 4), p = new THREE.Vector3();
  renderer.readRenderTargetPixels(map, 0, 0, w, h, px);
  const D = 255 / 256 / 255, at = i => (px[i] + px[i + 1] / 256 + px[i + 2] / 65536) * D + px[i + 3] / 255 / 16777216;
  return point => {
    p.copy(point).applyMatrix4(light.shadow.matrix);
    const x = Math.floor(p.x * w), y = Math.floor(p.y * h), z = p.z + light.shadow.bias;
    if (x < 1 || y < 1 || x > w - 2 || y > h - 2 || z > 1) return 1;
    let lit = 0;
    for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) if (z <= at(((y + j) * w + x + i) * 4)) lit++;
    return lit / 9;
  };
}
