# Gridburn

An original open-city street racer for Plethora. Drive a wet, golden-hour city, win events, build bounty by outrunning Harbor Patrol, and climb an eight-driver ladder. The names, city, sound and game are made for this bit; the car models are by the artists credited below.

## Play
- Gas is automatic. Slide the left thumb to steer.
- **BRAKE** in a turn to drift. **BOOST** for speed. **FOCUS** slows time.
- Drive into a light column (or use Events) for circuits, sprints, time trials, speed gates, drift runs, knockouts and escapes.
- Speed past a patrol car to start a chase. Alert levels 1 to 5 add interceptors, roadblocks, spikes, rammers and a helicopter.
- Bounty only counts if you get away. Break line of sight, or drive through a wreck spot.
- Jobs, 20 billboards and 9 speed traps pay out while you roam. Beaten rivals give up their car, their parts, or your police file.
- Cars gain heat with each escape, so chases start at a higher alert. A repaint clears it. Tune handling and gearing in the garage.
- Pause menu: steering assist, slide or arrow steering, crash camera, sound.
- Keyboard: arrows or WASD, Shift boost, Space brake, F focus, P pause.

## Notes
- three.js 0.164.1 through `ctx.importModule`; no network. Car models and textures are packed into `main.js` as `GRIDBURN_MODELS`.
- `garage` local memory holds the career. Records: `chase_bounty`, `ring_time`.
- Sun shadows, planar reflections, room-interior windows, car paint and post effects are all custom shaders.
- Four quality tiers switch automatically from measured frame time.
- `window.__gridburnTest = { tier }` before load exposes test hooks.

## Car model credits
All under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changes: hidden parts and logos removed, simplified, recoloured, renamed. The authors do not endorse this game.

| In game | Original | Author |
|---|---|---|
| Moth S | [Concept Car 038](https://sketchfab.com/3d-models/0b4ca2a15ba7478db2a42ac9f0e687bf) | [Unity Fan](https://sketchfab.com/unityfan777) |
| Kestrel 240 | [Concept Car 002](https://sketchfab.com/3d-models/090898c41395478d9dc4dea261944581) | Unity Fan |
| Brawler V8, patrol interceptor | [Concept Car 040](https://sketchfab.com/3d-models/9363e93183274ea1bad403ea6fe3ee79) | Unity Fan |
| Halo One | [Concept Car 039](https://sketchfab.com/3d-models/f17b9d37e0e34f15b4c2e417a98f5ed6) | Unity Fan |
| Sable GT | [Car Concept](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CarConcept) | Eric Chadwick, Darmstadt Graphics Group, from a Unity Fan car |
| Vanta R | [V12 Goblin](https://sketchfab.com/3d-models/0a20e49ad5774d778567cb5c3f345786) | [ollitei](https://sketchfab.com/ollitei) |
| Traffic, patrol sedan and SUV | [Generic Passenger Car Pack](https://sketchfab.com/3d-models/20f9af9b8a404d5cb022ac6fe87f21f5) | [Comrade1280](https://sketchfab.com/comrade1280) |

`tools/` holds the scripts that made the pack: `bake.mjs` (cull, simplify, bake occlusion), `texprobe.mjs` (pull textures) and `pack.mjs` (quantise and compress). They expect the source GLBs in a sibling `dl/` folder and are not part of the upload.
