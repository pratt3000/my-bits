# Machline

An original low-level jet game for Plethora: 25 km of eroded mountains, a lake, a tunnel, a city, a fjord and open sea. All names, jets, places and missions are invented for this bit.

## Play
- Drag the left thumb to fly. Up climbs, down dives (Invert is in the pause menu).
- **Burner** goes supersonic. Gates and flying low refill it.
- **Roll**: hold to fly on edge, tap to spin. The needle gap is thinner than your wings.
- **Fire** when the box turns gold. **Flare** or roll late to shake a missile.
- Missions: three races, a drone hunt and two radar-ceiling strikes, three stars each, plus free flight. Stars unlock the Stiletto and the Monsoon.
- Keyboard: arrows or WASD, Shift burner, Q or E roll, Space fire, F flare, P pause.

## How it is built
Twelve techniques carry the look: hydraulic erosion (`tools/terrain.mjs`), geometry clipmaps, texture splatting, Rayleigh scattering, image-based lighting (a live 64 px cube map), crepuscular rays, wingtip vortices, shock diamonds, a vapor cone, wave function collapse for the streets, interior mapping, and quaternion rotation. The list follows a reel by ali.builds.things; the code and art here are our own.

`main.js` is generated: edit `src/`, then run `tools/build.py`, which joins the source and the packed data. The tools use scratch paths, so adjust them first. `tools/jets.py` sculpts the jets, `bakejet.mjs` simplifies them and bakes occlusion, `pack.mjs` compresses everything.

- three.js 0.164.1 through `ctx.importModule`; no network.
- `logbook` local memory holds progress. Records: `line_time`, `style_score`.
- Four quality tiers switch on measured frame time. `window.__machTest = { tier }` before load exposes test hooks.

Ground textures: [Poly Haven](https://polyhaven.com) (CC0) `rocky_terrain_02`, `aerial_rocks_04`, `rock_face_03`, `snow_02`.
