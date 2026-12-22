# Gridburn

An original open-city street racer for Plethora. Drive a wet dusk city, win events, build bounty by outrunning Harbor Patrol, and climb an eight-driver ladder. All names, cars, art, sound and map are made for this bit, in code.

## Play
- Gas is automatic. Slide the left thumb to steer.
- **BRAKE** in a turn to drift. **BOOST** for speed. **FOCUS** slows time.
- Drive into a light column (or use Events) for circuits, sprints, time trials, speed gates and escapes.
- Speed past a patrol car to start a chase. Alert levels 1 to 5 add interceptors, roadblocks, spikes, rammers and a helicopter.
- Bounty only counts if you get away. Break line of sight, or drive through a wreck spot.
- Keyboard: arrows or WASD, Shift boost, Space brake, F focus, P pause.

## Notes
- three.js 0.164.1 through `ctx.importModule`; no other assets or network.
- `garage` local memory holds the career. Records: `chase_bounty`, `ring_time`.
- Four quality tiers switch automatically from measured frame time.
- `window.__gridburnTest = { tier }` before load exposes test hooks.
