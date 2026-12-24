# Bonsai Island 3D

An animated floating island at blue hour, built with [Three.js](https://threejs.org/). It has a five-storey pagoda on a hill, a tunnel of torii gates down the stairs, a koi pond with a shishi-odoshi, a red arched bridge, a tea house with lit shoji, a raked zen garden, a bamboo grove and cherry trees shedding petals. Every model is generated in code, with no external assets.

**Demo:** https://andres-aguilar-dev.github.io/bonsai-island/

![Bonsai Island 3D](docs/preview.jpg)

## Controls

- Drag to orbit, right click to pan, wheel to zoom
- **Orbit** (O): slow automatic orbit, one turn every 60 s
- **Focus** (F): toggles the miniature tilt-shift blur
- **Hide UI** (H): hides the interface for recording; click "Click to show UI" or press H to bring it back

## URL options

- `?t=12` freezes the scene at second 12 of the loop
- `?video` hides the interface and orbits on a fixed 60 s path, so a 60 s recording loops seamlessly
- `?q=low` turns off ambient occlusion and MSAA and uses smaller shadows, for slower machines

All animation is a function of a 30 s loop time: petals, koi, fireflies, cranes, water, smoke and the shishi-odoshi all repeat exactly.

## Run locally

```bash
python3 -m http.server
```

## Code

- `src/layout.js`: where everything sits, the terrain height and the ground colors
- `src/terrain.js`: island top, faceted rock underside, hanging roots, pond, stream and waterfall
- `src/flora.js`: cherries, maples, pines, bamboo, azaleas, rocks, grass and fallen petals
- `src/build.js`: pagoda, torii, stairs, bridge, tea house, lanterns, zen garden and shishi-odoshi
- `src/life.js`: falling petals, koi, lily pads, fireflies, cranes, incense smoke, ripples and spray
- `src/main.js`: renderer, lights, sky, post-processing (GTAO, bloom, tilt-shift) and the loop

Made by [@AndresA_Dev](https://x.com/AndresA_Dev).
