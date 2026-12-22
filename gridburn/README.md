# Gridburn

An original open-city street racer for Plethora. Drive a wet, golden-hour city, win events, build bounty by outrunning Harbor Patrol, and climb an eight-driver ladder. All names, cars, art, sound and map are made for this bit, in code.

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
- three.js 0.164.1 through `ctx.importModule`; no other assets or network.
- `garage` local memory holds the career. Records: `chase_bounty`, `ring_time`.
- Sun shadows, planar reflections, room-interior windows, car paint and post effects are all custom shaders.
- Four quality tiers switch automatically from measured frame time.
- `window.__gridburnTest = { tier }` before load exposes test hooks.
