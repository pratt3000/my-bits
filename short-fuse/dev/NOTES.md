# Short Fuse: working notes

Dev notes for whoever continues this Bit (human or agent). The shipped package is
`../main.js` + `../plethora.json`; everything in `dev/` is tooling and source modules.
`main.js` is generated: edit `dev/src/*.js` and run `dev/build.sh`.

## The brief

- **What it is:** a 2v2 bomb-defusal first-person shooter in the Counter-Strike Wingman mould.
  Raiders attack and plant the charge; Wardens defend and defuse. One site, short rounds,
  money and a buy phase, first to 5 rounds with a side swap after round 4.
- **Thumb:** left thumb walks, right thumb aims, right thumb holds FIRE.
- **Hero:** the weapon in your hands and the opponent at the end of it.
- **Place:** Dyeworks, a small desert-coast town built around a tannery/dye yard. Late-morning
  sun (about 42 degrees up, from the south-east), white-hot plaster and sandstone, cool blue
  sky shade, warm bounce off the ground. Accent colours come from the dyes and sit on the
  site: indigo, saffron, madder red, lime white. The charge is planted on the pigment store;
  when it goes off it throws coloured powder.
- **Teams:** Raiders = saffron/orange accent, scarves and jackets. Wardens = indigo accent,
  helmets and vests. Bots are always labelled BOT.
- **No gore:** hits are dust and sparks, eliminated players fall and fade. Words: "eliminated".
- **Movers with nobody touching:** hanging dyed cloth, palm fronds, dust in the sun shafts,
  pigeons, the dye surfaces.

## Reference numbers (Counter-Strike, checked Dec 2026)

- Wingman: 2v2, one site, first to 9, round 1:30, freeze 10 s, buy 20 s, bomb 40 s, start
  $800, cap $8000, elimination/time win $2750, detonation/defuse $3000.
- AK: $2700, 36 dmg, 77.5% armour penetration, 600 rpm, 30/90, head x4. M4: $2900, 33 dmg,
  70%, 666 rpm. Kill reward $300 (SMG $600, sniper $100).
- Movement: max 250 u/s with knife (rifle 215-225), accelerate 5.5, friction 5.2, stop
  speed 80, walk 52%, crouch 34%. Player box 32x32x72 u, eye 64 u (46 crouched), step 18 u.
- Ours, in metres: rifle run 5.4 m/s, eye 1.62 m (1.17 crouched), box 0.8 x 1.8 m,
  step 0.45 m, jump apex 1.1 m. Round 80 s, freeze 7 s, charge 35 s, plant 3.2 s,
  defuse 8 s (4 s with kit).

## Plethora contract (context plethora-agent-context-2026-10-22.1, SDK 1.14.0)

- First source line: `// Plethora Bit · docs and draft upload: https://agent.plethora.studio/v1/agent/start.md`
- Manifest: schemaVersion 1, runtime plethora-bit@2, entry main.js, display "fullscreen",
  onboarding (immersive), permissions used: audio, haptics, storage, room; room block
  { maxPlayers 4, streamHz 20, join "anytime", lobby "bit", state { host: [...], owner: [...] } };
  dependencies ["three@0.164.1"].
- Upload refuses these in source (comments and strings are mostly masked, avoid anyway):
  `requestAnimationFrame(`, `setInterval(`, `document.body`, `document.documentElement`,
  `document.createElement("canvas"|"script")`, `document.head.appendChild`,
  `document.querySelector`, `document.getElementById`, `new Worker(`, any `fetch(`, any
  `import(`, the words `XMLHttpRequest WebSocket EventSource SharedWorker Worker
  RTCPeerConnection RTCDataChannel WebTransport eval Function`, `sendBeacon(`,
  `importScripts(`, `window[`/`globalThis[`/`self[`/`navigator[`, any http(s)/ws(s) URL
  outside the registry host. `dev/lint.mjs` checks these.
- Permission triggers: `AudioContext`/`webkitAudioContext`/`new Audio(`/`ctx.audio` -> audio;
  `ctx.platform.haptic(`/`navigator.vibrate(` -> haptics; `ctx.music` -> backgroundMusic;
  `ctx.storage` -> storage.
- Off-screen canvases: `ctx.visual.sprite.custom({ width, height, draw }).canvas()`.
  No workers, no dynamic code. Fonts: `ctx.loadFont(family, name, version, { weight })`.
- Layout from `ctx.contentSafeArea ?? ctx.safeArea`; keep `ctx.logoArea` free; the top-right
  band between safeArea.top and contentSafeArea.top belongs to the people count.
- Rooms: up to 4 people; stream <= 512 B JSON at <= 20 Hz (latest wins); events reliable,
  ordered, <= 1024 B, <= 20/s per sender; state keys with host/owner prefixes, values
  <= 4096 B; host = earliest-joined connected player and it moves at once; `room.now()`
  shared clock; every room Bit must play alone; a draft plays solo until published.
- Budget on a phone: 300k triangles, 120 draw calls, compile every effect before ready().

## Architecture

- `dev/src/NN-*.js` are concatenated in name order into one `init(ctx)` closure.
- `dev/src/20-mapdef.js` is pure JS (no three.js): it also runs under Node for the baker.
- Lighting: indirect light is path-traced offline (`dev/bake/bake.mjs`) into a lightmap and
  a probe volume, embedded as base64 in `dev/src/21-bakedata.js`. Sun shadows on the static
  world are filtered into the lightmap atlas on the GPU at load. Characters cast analytic
  capsule shadows. Dynamic objects read the probe volume.
- Netcode: every player owns their own movement and streams it; shooters decide their own
  hits and send them as events; the host judges damage, deaths, money, the charge and
  rounds, simulates bots and writes durable match state to host-only keys so a late joiner
  or a new host can carry on.
- Tests: `dev/harness/` holds a fake Plethora `ctx` and a fake room hub with several
  clients and adjustable latency. Real rooms cannot be tested before publishing.
