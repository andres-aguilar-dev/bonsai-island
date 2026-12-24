import * as THREE from 'three';

/* every material reads its color from the vertices, so one material serves many parts */
export function makeMats() {
  const S = o => new THREE.MeshStandardMaterial({ vertexColors: true, ...o });
  return {
    ground: S({ roughness: 0.96 }),
    cliff: S({ roughness: 0.92, flatShading: true }),
    wood: S({ roughness: 0.78 }),
    bark: S({ roughness: 0.92 }),
    lac: S({ roughness: 0.36, metalness: 0.02 }),
    black: S({ roughness: 0.3 }),
    stone: S({ roughness: 0.93 }),
    roof: S({ roughness: 0.42, metalness: 0.35 }),
    plaster: S({ roughness: 0.88 }),
    gold: S({ roughness: 0.28, metalness: 0.92 }),
    paper: S({ roughness: 0.9, emissive: 0xffa04a, emissiveIntensity: 1.25 }),
    glow: new THREE.MeshBasicMaterial({ vertexColors: true }),
    foliage: S({ roughness: 0.85 }),
    cloth: S({ roughness: 1, side: THREE.DoubleSide }),
    bamboo: S({ roughness: 0.5 }),
  };
}
