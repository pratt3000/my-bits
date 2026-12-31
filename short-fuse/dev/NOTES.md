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

`dev/src/NN-*.js` are concatenated in name order into one `init(ctx)` closure by `dev/build.sh`,
which also syntax-checks the result and runs `dev/lint.mjs` (the upload rules) against it.

| File | What it holds |
|---|---|
| `00-head.js` | header line, small maths, seeded random, event bus, settings, creator knobs |
| `12-data.js` | rules, money, weapons and their spray patterns, damage |
| `20-mapdef.js` | the Dyeworks map as data: boxes, patches, props, colliders, spawns. Pure JS, also run under Node by the baker and `tools/plan.mjs` |
| `21-bakedata.js` | generated: lightmap and light probes (do not edit; run the baker) |
| `25-bakeload.js` | inflate and unpack the bake; `probeAt()` |
| `30-render.js` | renderer, HDR target, bloom, tone curve, shared uniforms, quality tiers |
| `31-textures.js` | procedural surfaces rendered to textures on the GPU |
| `32-materials.js` | the world material (lightmap + sun mask + capsule shadows) and the dynamic material (probes, skinning, wind, weapons) |
| `33-world.js` | world meshes, sky, the sun-shadow bake into the lightmap atlas, coloured light through cloth |
| `34-props.js` | `GB()` mesh builder (boxes, lathes, tubes, lofts, sweeps, skin weights) and every prop |
| `40-collide.js`, `41-nav.js` | movement collision, rays, the navigation grid |
| `26-meshload.js`, `27-meshdata.js` | the sculpted models: the packed data (generated by `tools/sculpt/pack.mjs`) and its loader |
| `35-sculptmat.js` | the one shader for everything sculpted: weapons, hands, people, the charge |
| `51-viewmodel.js` | first person: the six weapons, two skinned hands, keyframed handling, recoil, sway, muzzle flash |
| `52-chars.js` | the people: skinned sculpts, the stride, how a weapon is carried, and the fall when one is hit |
| `53-fx.js` | particles, tracers, bullet holes, brass, the charge, the explosion |
| `60-game.js` | the match: rounds, economy, damage, the charge; reducers shared by every phone |
| `61-weapons.js` | movement, shooting, hit shapes, aim help, the local player |
| `62-bots.js` | bots |
| `70-net.js` | rooms: streams, events, snapshots, host migration, late join |
| `80-audio.js` | every sound, synthesised |
| `85-ui.js` | HUD, controls, screens |
| `90-loop.js` | the loop, camera, frame-rate governor, shader warm-up, start-up |

- Lighting: indirect light is path-traced offline (`node tools/bake.mjs --spp 64 --probe 128`,
  about a minute) into a lightmap and a probe volume, embedded as base64. Re-bake after any
  change to `20-mapdef.js` geometry or `LIGHT`. Sun shadows on the static world are filtered
  into the lightmap atlas on the GPU at load; cloth tints the sun instead of blocking it.
  Characters cast analytic capsule shadows. Dynamic objects read the probe volume.
- Netcode: every player owns their own movement and streams it; shooters decide their own
  hits and send them as events; the host judges damage, deaths, money, the charge and
  rounds, simulates bots and writes durable match state to host-only keys so a late joiner
  or a new host can carry on.

## Looking at it and testing it

Everything runs in headless Chromium (software GL) through `dev/harness/` (a fake Plethora
`ctx` and a fake room hub). Run `dev/setup.sh` once in a fresh checkout to fetch three.js and
the fonts. Pictures go to `dev/shots/` (ignored by git). `SCALE=2` gives sharp frames.

| Command (from `dev/`) | What it shows or checks |
|---|---|
| `node tests/tour.mjs tag view,view` | first-person frames at named viewpoints (`HUD=1` keeps the HUD) |
| `node tests/cam.mjs` | a free camera |
| `node tests/vm.mjs tag weapon,...` | each first-person weapon (`T=0.5` a moment of the reload, `FIRE=1`, `HUD=1` with the controls, `VMVIEW=x,y,z,tx,ty,tz` the weapon and hands seen from somewhere other than the eye) |
| `node tests/turn.mjs tag weapon` | a weapon or hand on a turntable |
| `node tests/chars.mjs tag "cam;cam"` | the people, posed (`POSE`, `AT`, `YAW`, `SHOW=0,2`, `DIE=0.1,0.3,...` a strip of them falling, `FROM=x,z,headshot`) |
| `node tests/soldier.mjs tag` | one person from all round (`SLOT`, `GUN`, `CROUCH`, `RELOAD`, `ACT`, `ZOOM`) |
| `node tests/gait.mjs tag` | a person crossing the camera as a strip, and how far each planted foot slips (`SPEED`, `DIR`, `CROUCH`, `VIEW`, `FRAMES=0` to measure only) |
| `node tests/reload.mjs tag weapon n` | a reload as a strip of first-person frames with the crosshair marked, and how near the weapon comes to it (`EMPTY`, `CYCLE`, `FROM`, `TO`) |
| `node tests/rag.mjs` | bodies shot and thrown eight ways, followed until they lie still: nothing explodes, sinks, leaves through a wall or keeps twitching, and a shot body is down inside a second |
| `node tests/hitpose.mjs` | what can be hit is what is drawn: the head's hit sphere against the drawn head in every stance |
| `node tests/fxshot.mjs` | shots, impacts, the explosion, frame by frame |
| `node tests/critset.mjs dir` | the whole set of frames used for a critique |
| `node tests/flicker.mjs tag view` then `python3 tools/flicker.py shots/tag` | back-to-back frames: flicker and uneven motion |
| `node tests/smoke.mjs` | boot, start, walk, shoot |
| `node tests/routes.mjs` | bots reach the yard and plant by all five routes |
| `node tests/match.mjs` | a whole match played by bots, result screen, play again |
| `N=2|3|4 node tests/multi.mjs` | several phones in one room: seats, movement, hits, late join, host leaving (`LAT='{"up":160,"down":160,"jitter":20}'`) |
| `node tests/assist.mjs` | aim help and auto fire |
| `node tests/audio.mjs` | every sound exists, is audible and does not clip (a meter, not ears) |
| `node tests/variants.mjs` | phone shapes, landscape, old app frame, storage off, no float targets |
| `node tests/warm.mjs` | no shader compiles after the first frame |

What cannot be checked here: a real phone's frame rate, sound by ear, haptics, and real
rooms (a draft plays solo until it is published; there is no public room simulator).

## Uploading a draft

1. Build (`dev/build.sh`); the lint must report 0 errors.
2. Pair: the creator approves an 8-character code in the Plethora app (Create, Connect agent). The key
   that comes back lasts four hours and only saves drafts.
3. `PLETHORA_UPLOAD_KEY=plag_... node tools/upload.mjs` posts `main.js`, `plethora.json` and the honest
   notes in `tools/upload-feedback.json`. A slow or lost answer is retried as the same request with the
   same idempotency key (derived from the package), never as a new one.
4. Publishing stays with the creator, in the app. A draft plays solo until then, so rooms cannot be tried
   on a phone before publishing.

## Photographic surfaces

Walls, floors and timber use photographed materials, the way the Machline bit does: CC0 textures from
[Poly Haven](https://polyhaven.com), graded to the colours the light bake assumes, shrunk and packed into
the source as WebP (`src/23-texdata.js`, generated). Nothing is fetched at run time.

| Surface | Poly Haven asset |
|---|---|
| plaster (new coat) | `painted_plaster_wall` |
| plaster (old render, vat rims) | `medieval_wall_01` |
| ashlar | `sandstone_blocks_05` |
| street | `cobblestone_floor_13` |
| yard slabs | `mixed_rock_tiles` |
| floor tiles | `brown_floor_tiles` |
| timber | `weathered_brown_planks` |
| drifted sand, close-up grain | `sand_01` |

To change them: `tools/texfetch.sh <scratch dir> 1k "Diffuse nor_gl Rough Displacement" <ids>` (downloads are
kept out of the repo), edit the table at the top of `tools/texpack.py`, run `python3 -I tools/texpack.py
<scratch dir>`, then `./build.sh`. Each surface is two images: colour, and a greyscale sheet of normal x,
normal y, height and roughness; `31-textures.js` turns them into the same two textures the painted
surfaces use. If a device cannot decode them, the painted surfaces take over (`?flags=noPhotos` in the
harness shows that path).

## Finishes and baked occlusion on models

Weapons, hands, people and props are still built in code, but take two things from files made offline:

- **Finishes** (`dCloth`, `dLeather`, `dWood`, `dSteel` in `tools/texpack.py`; Poly Haven `denim_fabric_03`,
  `fabric_leather_02`, `wood_table_001`, `green_metal_rust`): brightness, relief and roughness, wrapped on
  from three sides in each part's own space. A part says which finish it wants with the second number of
  `GB.mat(rough, kind)`: `-3` leather, `-2` cloth, `-1` wood, `> 0` metal, `0` plain.
- **Occlusion** (`src/24-aodata.js`, generated): one value per vertex, traced by `node tools/aobake.mjs`,
  which starts the game headless, lifts the finished geometry out of it and writes four bits a vertex.
  Run it again after changing any model; until then a changed model simply goes without (its vertex count
  no longer matches). The first-person weapon also has a soft light of its own from over the shoulder.

## Sky, reflections, light shafts

- **Sky and haze** (`skyColor`, `applyFog` in `32-materials.js`; the twin in JS is `skyRadiance` in
  `20-mapdef.js`): single scattering by air and dust plus two terms for light scattered more than once.
  The bake uses the same formula scaled by `LIGHT.skyK` and a little desaturated, so shade is cooler than
  sunlit plaster without turning blue. Change one, change the other, then re-bake.
- **Reflections** (`env` in `30-render.js`): two 64 px cube maps of layer 1 (the standing world and the sky)
  take turns, one face drawn a frame around the camera. Off without float targets and on tier 0; every other
  frame on tier 1. `?flags=noEnv` shows the fallback.
- **Light shafts** (`mRay` in `30-render.js`): gathered on screen along the line to the sun's vanishing
  point, from pixels that are bright for the current exposure. `?flags=noRays` turns them off.
- **Tiers**: `?flags=tier:0` / `tier:1` force a tier in the harness. Tier 0 drops the second wall and floor
  layer, the close-up grain, reflections, shafts and bloom.

What was taken from the Machline bit (`machline/` on branch `claude/festive-fermi-bd63ny`): photographed
CC0 textures packed as WebP and decoded with `createImageBitmap`, a scattering sky with matching haze, a
live low-resolution reflection map read by roughness, screen-space light shafts, models carrying baked
occlusion made by an offline tool, and quality tiers. Its terrain, clipmaps, city generator and jet effects
have no counterpart here.

## After the second critique (graphics)

A fresh reviewer went through 35 final frames and listed 25 problems. What was done about them:

- **People's shadows** (`pshadow` in `52-chars.js`, `peopleSun` and `feetShade` in `32-materials.js`): each of
  the four people is drawn from the sun's side into a 256 px square of one depth map every frame, and walls,
  floors and props read it back. Your own shadow falls too. Under each boot there is a small dark patch.
  Tier 0 keeps the old capsules.
- **Occlusion bake**: an arm is shaded only by itself (it will not stay where it was modelled), and layers
  lying on one another do not shade each other (`tmin`). This removed the sooty smudges.
- **Roofs and cracks**: the mesher records the roofs it leaves open (`MAP.lids`); the renderer closes them with
  dark, overlapping lids that also cast the sun's shadow, and draws the solid masses' back faces dark, so a
  hairline gap shows shadow and the sun no longer reaches the tops of the store's beams.
- **Reflections**: the reflection map is drawn without the muzzle-flash light, so a flash caught on one face
  and not the next cannot show as a block in the vats.
- **Vats**: opaque, saturated dye with half the mirror it had, a harder glint and a darker wet line; a charge
  set down in a vat stands in the dye.
- **Sky and air**: small crisp cumulus, white on top and grey underneath; haze halved; indirect light is
  warmer low on walls; exposure also looks a few metres ahead along the view.
- **Close-up**: a second, finer grain within arm's reach; trims and the town beyond take the old render too.
- **Stairs**: paler treads, darker risers, a nosing on each step.
- **Hands and weapons**: rounder tubes and rods on what is held (`GB_FINE`), slimmer duller sleeves, a lower
  fill indoors, more wear on steel.
- **Cloth and leaves**: uneven folds, more light through cloth from behind, softer shadow edges across it;
  cut-out leaves use alpha-to-coverage.
- **Effects**: a thin tracer, a white-hot heart to the blast, debris of mixed sizes, lit smoke.

Not done: recessed doors and windows, pilasters where two houses meet, battens on crates, a real scope
picture, rebuilt faces and hands, a death pose that never folds through itself.

## Sculpted models, people and movement (third pass)

Asked to bring the weapons, the hands, the people and the way everything moves up to the standard of the
flying game made in the same repository (Machline). What makes that one look sharp is not pixel count but that
its aircraft are sculpted offline as solids and shaded in their own space, so nothing is a blurred texture.
The same was done here.

**The pipeline** (`tools/sculpt/`, Python and Node, not shipped):

- `sdf.py` builds shapes as signed distance fields in millimetres: boxes, prisms from outlines, lathes, rods,
  smooth unions and cuts. Round things are made of flats so they simplify exactly and still shade round.
- `models/*.py`: one file a model (six weapons, the charge, the hand, the soldier). A model is a list of parts,
  each with a material, a triangle budget and the group it moves with. Weapons also ask for hands: `M.grip(...)`
  says where a palm goes and `handrig.py` closes the fingers onto the shape.
- `build.py <model>` meshes each part (marching cubes on a sparse grid); `simplify.mjs <model>` welds, simplifies
  (meshoptimizer) to the budget, bakes occlusion by ray casting, and for weapons makes a lighter copy
  (`lod`) for other players' hands; `pack.mjs` writes all models into `src/27-meshdata.js` (about six bytes a
  point). `view.mjs <model>` shows a model through the game's own loader without starting the game.
- In the game, `sculptGeo("kestrel.body")` gives a geometry: mirrored halves welded, normals rebuilt with a crease
  angle, a material number and an occlusion value at every vertex, bone weights where the model is skinned.
  `sculptMaterial()` shades it: the finish is chosen by material number, edge wear and cavity dirt come from the
  surface's real curvature (so they hold however close the lens is, and fade out across a street), and the
  photographed finishes are wrapped on in the model's own space.

**First person**: one right hand is sculpted and skinned to seventeen bones; the left is its mirror image. A
weapon's `HANDLING` entry holds where it sits and the keyframe tracks of its reload (the weapon's own move, the
magazine, the bolt, and which solved grip each hand is on at each moment); forearms aim at fixed elbow points.
Beats fall on the existing sounds (magazine out at 0.25 of the reload, in at 0.66, bolt at 0.88 to 0.93).

**People**: one sculpted body and a kit for each side, skinned to the same seventeen bones as before. Nothing is
keyframed:

- The stride is worked out from the speed the body is really travelling. A foot that is down is held at the
  spot it landed on until it is its turn to swing; it lands on the heel and leaves off the toes; the pelvis
  never rides further from a foot than a leg is long. `tests/gait.mjs` measures the slip of a planted foot: 0.0 mm
  at a walk, a run, backwards, sideways, diagonally and crouched.
- A run has a flight phase and steps of 1.85 m, the distance between two footfall sounds, and a footfall heard
  pulls the stride into step with it. Sideways and backwards the steps stay short. Standing, the feet stay
  where they are and step only when the body has turned or drifted off them.
- The weapon's butt sits in the shoulder, both hands are solved onto the grips the first-person hands use, the
  head is laid to the stock. In a flat run it is lowered.
- Hit, a body becomes eighteen points joined by rods (`RAG` in `52-chars.js`) and falls from the pose it was
  caught in, shoved by the shot or thrown by the charge, against the ground and the walls. Joint limits are
  applied as pairs of opposite turns so they cannot push or spin the body as a whole.

**Also**: the charge is a sculpt (five sticks, two straps, a clockwork timer with a lamp); clouds are one flat
layer seen from below; the picture is drawn at the screen's own pixel density (`ctx.nativeDpr`) up to the
tier's limit and sharpened by local contrast in the last pass.

The old code-built weapons, hands and figures (`50-legacy.js`) and their occlusion data are gone; `24-aodata.js`
now only covers the world's trims and props.

## After the third critique (people, hands, handling)

A fresh reviewer was given 53 frames of the third pass and asked to be hard on them. The verdict was no: the
parts just re-made (hands, soldiers, their movement, reloads, falls, clouds) had become the weakest things on
screen. Thirty problems came back, ranked. What was done, in that order:

- **Stance** (1, 3, 6). Every pose leaned back with the rifle off the face. The pose is now built from the
  weapon: the trunk is pitched towards the target with the weight forward, and the weapon is laid so that its
  sights are at the sighting eye (the butt drawn back into the shoulder for a long weapon, a pistol held out).
  Moving across its aim a body turns its hips into the run and winds its trunk back, instead of shuffling
  sideways. Crouched and still it kneels; crouched and moving it goes in a half crouch. The trunk, the head and
  the weapon all move with the stride now.
- **Hit shapes** follow that stance. The drawn head had drifted about 20 cm from the head's hit sphere, so a shot
  through the middle of a visible head could miss. `headAt()` in `61-weapons.js` puts the sphere where the head
  is drawn for every weapon, stance, aim and speed, bots aim at it, and `tests/hitpose.mjs` holds the two
  together (worst case 7 cm apart, against a sphere 15 cm in radius).
- **Falls** (7, 13). The knee that kicked up as a body was hit was the first step of the simulation snapping the
  live pose into the joints' limits; the points are now eased into those limits before they are given any speed.
  A shot knocks the chest or the head back hard and the hips hardly at all, the legs give way at once and one
  before the other, arms go with their shoulders and drop, the weapon is flung aside spinning. On the ground,
  points slide against friction instead of being glued, a limb left propped in the air is tipped over, and a
  body that only creeps is put to rest. Bodies are down in about half a second, and they now stay where they
  fell until the round is over.
- **Hands** (2, 11). The glove was re-sculpted: slimmer separate fingers with creased joints, knuckles, a moulded
  guard and pads, a woven back panel, a long cuff with a strap, a thumb of true length, the sleeve narrowing into
  the cuff. Thumbs wrap what they hold; on a pistol both lie forward along the frame; firing hands close on
  their grips. The grip solver gained a `wrap` option, but the thumbs are mostly set by hand per weapon
  (`set={12..14, 19}` in each model).
- **Reloads** (4, 9, 16). The old reload raised the muzzle across the crosshair. Now the magazine is changed low
  and to the right with the muzzle turned outwards; `tests/reload.mjs` measures the clearance (75 px or more of a
  402 px picture on every weapon, where it had been 14 to 24). The weapon reacts to every beat, the hand goes to
  the real control (the rifle's handle is hooked and hauled with the weapon laid right side up, the carbine's
  catch is thumbed, the bolt rifle is brought across and its bolt worked in a fist), a rolled weapon turns in
  the support hand rather than carrying it round, and a magazine that has run dry comes out empty.
- **Models** (5, 8, 14, 15, 20, 21). The body has a collar, a lapped and buttoned front, shoulder straps, a
  sleeve pocket and real folds; the Raider a pleated tunic skirt carried by his thighs and a face under the
  cloth; the Warden a face under the balaclava and a helmet with rim, rails and chin strap. Wood is a worn
  finish rather than lacquer, glass is dark, wear keeps to true edges, rails are parts of their own so their
  teeth stay square, and people's weapons no longer mirror the sky. Team colours are deepened.
- **HUD and screens** (10, 25, 26, 29, 30). Ring buttons with a light fill, bare numerals, announcements on a
  dark band, an arc for the direction of a hit, a whole-circle scope with a proper reticle, a result screen that
  explains the score, a title with its words at the top and two figures in the clear.
- **World** (12, 17, 18, 24, 27, 28). Clouds built from rounded lumps; dye with depth, froth and a stronger
  mirror; smoke that no longer shows the edge of its square; debris as small broken pieces; stains that are each
  their own shape; dusty palms; the deepest shade indoors lifted.

Not done from that list, or only in part: the scripted variety of falls the reviewer asked for (the simulation
gives variety instead, but there is still no muscle tone in it); cloth that hangs and swings on its own (sash
ends, the head cloth's tail are still rigid); irregular vat rims with drips; soft shadow edges on the player's
own arm; the yard floor, parapet and tower brought up to the cobbles' standard; weapon silhouettes in the buy
grid; a bullet's own mark for each surface beyond dust and a decal.

