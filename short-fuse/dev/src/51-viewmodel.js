
    /* ================================================================ *
     * THE WEAPON IN YOUR HANDS
     * The weapons and the hands are sculpts (26-meshload.js). A weapon is a body plus the
     * parts that move: magazine, bolt or slide, a charging handle. Each hand is one skinned
     * glove with seventeen bones; where it sits on a weapon, and how its fingers close on
     * it, was worked out offline against the sculpt itself (tools/sculpt/handrig.py), so
     * fingers lie on the surface they hold. Handling is keyframed: a reload is a short
     * performance of the weapon, the magazine and both hands, timed to its sounds.
     * Over that run the things that are never the same twice: recoil on springs, the lag
     * of a turning weapon, the roll of a stride, a landing, breath.
     * Units here are metres; the muzzle points down -z, up is +y.
     * ================================================================ */
    // A value along a list of [time, value] keys, eased between them.
    const track = (keys, t) => { if (t <= keys[0][0]) return keys[0][1]; for (let i = 1; i < keys.length; i++) if (t <= keys[i][0]) { const a = keys[i - 1], b = keys[i], f = smooth((t - a[0]) / (b[0] - a[0])); return a[1] + (b[1] - a[1]) * f; } return keys[keys.length - 1][1]; };
    const HAND_TINT = [                                   // sleeve, second cloth, glove leather, kit, the side's colour, head cloth
      [[0.25, 0.075, 0.05], [0.15, 0.125, 0.095], [0.27, 0.2, 0.13], [0.1, 0.075, 0.05], [0.3, 0.17, 0.05], [0.5, 0.44, 0.34]],        // Raiders: madder red, worn tan leather
      [[0.08, 0.115, 0.215], [0.075, 0.088, 0.135], [0.07, 0.072, 0.08], [0.066, 0.07, 0.08], [0.1, 0.2, 0.5], [0.055, 0.058, 0.066]],        // Wardens: navy, black
    ];
    // Where the elbows are, seen from the eye: the forearms leave the wrists towards them.
    // (The support arm's elbow is under the weapon, where a rifleman keeps it: its forearm comes up from the foot of the picture.)
    const ELBOW = { r: [0.3, -0.3, 0.25], l: [-0.13, -0.5, -0.03] };

    /* ---- keyframes ---- */
    // A track is a list of [time, value, ease] with times rising; value is a number or a list of numbers.
    // ease shapes the move INTO that key: 0 straight, 1 slow in and out (the default), 2 slow start, 3 slow finish,
    // 4 past the mark and back (a part seating, a hand arriving), 5 falling (gathering speed).
    const EASE = [(f) => f, (f) => f * f * (3 - 2 * f), (f) => f * f, (f) => 1 - (1 - f) * (1 - f), (f) => { const c = 1.9; return 1 + (c + 1) * Math.pow(f - 1, 3) + c * Math.pow(f - 1, 2); }, (f) => f * f * f];
    function keyAt(keys, t) {                              // -> [index of the key before, how far to the next (eased)]
      const n = keys.length;
      if (t <= keys[0][0]) return [0, 0]; if (t >= keys[n - 1][0]) return [n - 1, 0];
      let i = 0; while (keys[i + 1][0] < t) i++;
      const a = keys[i], b = keys[i + 1], f = (t - a[0]) / (b[0] - a[0]);
      return [i, EASE[b[2] === undefined ? 1 : b[2]](f)];
    }
    function keyNum(keys, t) { if (!keys) return 0; const k = keyAt(keys, t), a = keys[k[0]][1]; return k[1] ? a + (keys[k[0] + 1][1] - a) * k[1] : a; }
    function keyVec(keys, t, out) {
      const k = keyAt(keys, t), a = keys[k[0]][1], b = k[1] ? keys[k[0] + 1][1] : a;
      for (let i = 0; i < a.length; i++) out[i] = a[i] + (b[i] - a[i]) * k[1];
      return out;
    }

    /* ---- handling: one entry a weapon ----
     * hold: where the weapon sits before the eye, [x, y, z, pitch, yaw, roll].
     * reload: tracks over the reload, times as fractions of it. The sounds fall at 0.25 (magazine out), 0.66 (in)
     * and 0.88 to 0.93 (bolt), so the pictures do too.
     *   g: the weapon's own move, added to its hold        mag: the magazine [x, y, z, rock] from seated; rock turns it about magPivot
     *   magOff: [from, to] it is out of sight (being swapped)       bolt, ch: the bolt and charging handle, 0 = home, 1 = fully back
     *   lift: a turning bolt's handle, 0 down, 1 up        lh, rh: where each hand is, as [time, grip name, ease, arc]
     * Grip names are the model's (sculptInfo(id).grips); a grip rides whatever part it was solved on. */
    const Z6 = [0, 0, 0, 0, 0, 0];
    // The magazine is changed low and to the right, never across the aim: the weapon is turned muzzle outwards and laid
    // over, so that its left side and the magazine come round to the eye below the crosshair. Nothing holds still: it
    // sinks as the hand takes the magazine's weight, kicks as the magazine comes away, tips further over and sags while
    // the hand is gone, comes up to meet the new one and jumps as that goes home. (Each key: time, what is added to
    // MAGV as [x, y, z, pitch, yaw, roll], ease.)
    const MAGV = [-0.022, 0.0, 0.0, 0.18, -0.32, -0.8];
    const magPose = (keys, v) => [[0, Z6], [0.1, v.map((q, i) => q * 0.82 - (i === 1 ? 0.012 : 0)), 3]].concat(keys.map((k) => [k[0], v.map((q, i) => q + k[1][i]), k[2]]));
    const MAG_KEYS = [[0.16, Z6], [0.225, [0, -0.008, 0, -0.01, 0, -0.03]], [0.262, [0.002, 0.016, 0.006, 0.045, -0.006, 0.09], 3], [0.31, [0, -0.004, 0, -0.005, 0, -0.02]], [0.4, [0.014, -0.03, -0.01, -0.06, 0.06, -0.2]],
      [0.5, [0.006, -0.02, -0.004, -0.04, 0.03, -0.1]], [0.6, [0, -0.004, 0.002, 0, 0, -0.02]], [0.645, [0, 0.01, 0.002, 0.025, -0.01, 0.03], 2], [0.668, [0.004, 0.024, 0.008, 0.055, -0.005, -0.08], 2], [0.71, [0, -0.006, 0, -0.01, 0, 0.02], 3], [0.74, Z6]];
    const RIFLE_G = magPose(MAG_KEYS, MAGV), plus = (v, d) => v.map((q, i) => q + d[i]);
    const PIS = [-0.004, 0.006, 0.028, 0.3, -0.08, -0.5];                // the pistol while its magazine is changed
    const BOLT_G = [-0.06, 0.03, -0.05, 0.0, -0.1, 1.0];                 // the bolt rifle while its bolt is worked: brought across and laid over, its right side and the bolt up to the eye
    const HANDLING = {
      kestrel: {
        hold: [0.06, -0.118, -0.235, -0.06, 0.07, -0.1], magPivot: [0, -0.04, -0.214], boltTravel: 0.092, fireTravel: 0.068,
        reload: {
          // then it is laid over the other way, its right side up to the eye, and the bolt is hauled back by its handle and let fly
          g: RIFLE_G.concat([[0.82, [0.006, -0.012, 0.03, 0.05, 0.0, 1.05]], [0.862, [0.006, -0.01, 0.032, 0.055, 0.0, 1.08]], [0.893, [0.008, -0.004, 0.047, 0.095, 0.012, 1.02], 3], [0.915, [0.008, -0.006, 0.045, 0.09, 0.012, 1.03]],
            [0.94, [0.004, -0.014, 0.018, 0.02, 0.0, 1.06], 2], [0.962, [0.004, -0.01, 0.026, 0.05, 0.0, 0.9], 3], [1, Z6, 4]]),
          mag: [[0.24, [0, 0, 0, 0]], [0.275, [0, 0, 0, 0.36], 2], [0.33, [0.0, -0.1, -0.03, 0.5], 2], [0.42, [-0.1, -0.46, 0.06, 0.62], 2], [0.52, [-0.1, -0.46, 0.04, 0.5], 0], [0.62, [0, -0.075, -0.036, 0.42], 3], [0.652, [0, 0, 0, 0.36], 3], [0.668, [0, 0, 0, 0], 2]],
          magOff: [0.43, 0.51], bolt: [[0.866, 0], [0.893, 1, 3], [0.915, 1], [0.936, 0, 2]],
          lh: [[0.04, "lh"], [0.17, "lhMag", 1, 0.03], [0.7, "lhMag"], [0.8, "lh", 1, 0.03]],
          rh: [[0.74, "rh"], [0.858, "rhBolt", 1, 0.02], [0.918, "rhBolt"], [1, "rh", 1, 0.02]],
        },
      },
      halberd: {
        hold: [0.06, -0.118, -0.215, -0.06, 0.07, -0.1], magPivot: [0, -0.02, -0.15], boltTravel: 0.08, fireTravel: 0.062, chTravel: 0.075, holdOpen: true,
        reload: {
          // its left side is already up to the eye: the hand goes from the magazine to the catch above it, the bolt runs home and the weapon is thrown forward by it
          g: RIFLE_G.concat([[0.82, plus(MAGV, [0.004, 0.008, 0, 0, 0.04, 0.08])], [0.888, plus(MAGV, [0.004, 0.01, 0, 0.004, 0.04, 0.1])], [0.908, plus(MAGV, [0.006, -0.008, -0.016, -0.04, 0.04, 0.16]), 3], [0.94, plus(MAGV, [0.004, 0.004, 0, 0.006, 0.04, 0.06]), 2], [1, Z6, 4]]),
          mag: [[0.24, [0, 0, 0, 0]], [0.29, [0, -0.07, 0.004, 0.06], 2], [0.4, [-0.06, -0.46, 0.04, 0.3], 2], [0.52, [-0.06, -0.46, 0.02, 0.2], 0], [0.63, [0, -0.06, 0.003, 0.05], 3], [0.668, [0, 0, 0, 0], 2]],
          magOff: [0.41, 0.51], bolt: [[0.89, 1], [0.91, 0, 2]],
          lh: [[0.04, "lh"], [0.17, "lhMag", 1, 0.03], [0.7, "lhMag"], [0.83, "lhCatch", 1, 0.02], [0.92, "lhCatch"], [1, "lh", 1, 0.04]],
        },
      },
      wasp: {
        hold: [0.058, -0.116, -0.2, -0.06, 0.07, -0.1], magPivot: [0, -0.02, -0.18], boltTravel: 0.096, fireTravel: 0.04,
        reload: {
          // first the bolt is hauled back and hooked up; then the magazine; then the handle is knocked down off its hook
          g: [[0, Z6], [0.08, [-0.004, -0.006, 0.012, 0.06, -0.14, -0.34]], [0.155, [-0.004, -0.002, 0.036, 0.09, -0.15, -0.3], 3], [0.215, MAGV]].concat(MAG_KEYS.slice(1).map((k) => [k[0], plus(MAGV, k[1]), k[2]]),
            [[0.86, [0.004, -0.004, 0.018, 0.04, -0.02, -0.2]], [0.905, [0.004, -0.024, 0.008, -0.02, -0.02, -0.28], 2], [0.94, [0.002, -0.004, 0.012, 0.02, -0.01, -0.12], 3], [1, Z6, 4]]),
          mag: [[0.24, [0, 0, 0, 0]], [0.29, [0, -0.07, 0.006, 0.05], 2], [0.4, [-0.06, -0.46, 0.04, 0.3], 2], [0.52, [-0.06, -0.46, 0.02, 0.2], 0], [0.63, [0, -0.06, 0.004, 0.05], 3], [0.668, [0, 0, 0, 0], 2]],
          magOff: [0.41, 0.51], bolt: [[0.1, 0], [0.155, 1, 3], [0.895, 1], [0.91, 0, 2]],
          lh: [[0.02, "lh"], [0.09, "lhCock", 1, 0.02], [0.16, "lhCock"], [0.23, "lhMag", 1, 0.03], [0.7, "lhMag"], [0.86, "lhSlap", 1, 0.05], [0.9, "lhCock", 2], [1, "lh", 1, 0.02]],
        },
      },
      pistol: {
        hold: [0.062, -0.102, -0.33, -0.03, 0.06, -0.06], magPivot: [0, -0.02, -0.02], boltTravel: 0.042, fireTravel: 0.042, slide: true,
        reload: {
          // tipped up and over on the firing hand; the magazine drops free, the pistol dips to meet the new one, the slide is let go
          g: [[0, Z6], [0.1, [-0.004, 0.006, 0.026, 0.28, -0.06, -0.42], 3], [0.16, PIS], [0.24, plus(PIS, [0, -0.004, 0, -0.01, 0, -0.03])], [0.268, plus(PIS, [0, 0.012, 0.004, 0.05, -0.01, 0.06]), 3], [0.33, plus(PIS, [0, -0.002, 0, 0, 0, -0.02])],
            [0.42, plus(PIS, [0.012, -0.03, -0.01, -0.12, 0.06, -0.28])], [0.52, plus(PIS, [0.008, -0.035, 0, -0.14, 0.04, -0.2])], [0.62, plus(PIS, [0.002, -0.02, 0.002, -0.06, 0.02, -0.08])], [0.668, plus(PIS, [0, 0.02, 0.006, 0.04, 0, 0.06]), 2],
            [0.73, plus(PIS, [0, -0.002, 0, 0, 0, 0.01]), 3], [0.9, [0, 0.004, 0.01, 0.05, 0.0, -0.06]], [0.928, [0, -0.004, -0.012, -0.04, 0.0, -0.05], 2], [0.96, [0, 0.002, 0.004, 0.02, 0, -0.02], 3], [1, Z6, 3]],
          mag: [[0.24, [0, 0, 0, 0]], [0.43, [0.0, -0.5, 0.06, 0.25], 5], [0.5, [-0.04, -0.4, 0.05, 0.2], 0], [0.63, [-0.004, -0.07, 0.016, 0.03], 3], [0.668, [0, 0, 0, 0], 2]],
          magOff: [0.4, 0.5], bolt: [[0.9, 1], [0.925, 0, 2]],
          lh: [[0.05, "lh"], [0.2, "lhAway", 1, 0.0], [0.5, "lhAway"], [0.52, "lhMag", 0], [0.69, "lhMag"], [0.86, "lh", 1, 0.02]],
        },
      },
      longbow: {
        hold: [0.062, -0.15, -0.235, -0.05, 0.07, -0.1], magPivot: [0, -0.02, -0.17], boltTravel: 0.096, liftAngle: 1.08, manual: true,
        reload: {
          // then it is canted the other way and the bolt worked: handle up, back, home, down
          g: RIFLE_G.concat([[0.775, BOLT_G], [0.82, plus(BOLT_G, [0.002, 0.008, 0.004, 0.02, 0, 0.07]), 3], [0.87, plus(BOLT_G, [0.002, 0.004, 0.03, 0.045, 0.01, 0.04]), 3], [0.915, plus(BOLT_G, [0, -0.006, -0.012, -0.03, 0, 0.02]), 2], [0.95, plus(BOLT_G, [0, -0.012, -0.004, -0.02, 0, -0.1]), 2], [1, Z6, 3]]),
          mag: [[0.24, [0, 0, 0, 0]], [0.29, [0, -0.06, 0.004, 0.04], 2], [0.4, [-0.06, -0.44, 0.04, 0.25], 2], [0.52, [-0.06, -0.44, 0.02, 0.2], 0], [0.63, [0, -0.05, 0.003, 0.04], 3], [0.668, [0, 0, 0, 0], 2]],
          magOff: [0.41, 0.51], lift: [[0.78, 0], [0.82, 1, 3], [0.92, 1], [0.95, 0, 2]], bolt: [[0.82, 0], [0.87, 1, 3], [0.885, 1], [0.92, 0, 2]],
          lh: [[0.04, "lh"], [0.17, "lhMag", 1, 0.03], [0.7, "lhMag"], [0.8, "lh", 1, 0.03]],
          rh: [[0.7, "rh"], [0.775, "rhBolt", 1, 0.02], [0.955, "rhBolt"], [1, "rh", 1, 0.015]],
        },
        // after every shot the bolt is worked by hand: times in seconds from the shot. The rifle stays low and is canted to bring the bolt up to the eye.
        cycle: { dur: 1.05, g: [[0.1, Z6], [0.3, BOLT_G], [0.4, plus(BOLT_G, [0.002, 0.008, 0.004, 0.02, 0, 0.07]), 3], [0.52, plus(BOLT_G, [0.002, 0.004, 0.03, 0.045, 0.01, 0.04]), 3], [0.57, plus(BOLT_G, [0.002, 0.004, 0.028, 0.04, 0.01, 0.04])],
            [0.72, plus(BOLT_G, [0, -0.006, -0.012, -0.03, 0, 0.02]), 2], [0.84, plus(BOLT_G, [0, -0.012, -0.004, -0.02, 0, -0.1]), 2], [1.05, Z6, 3]],
          lift: [[0.3, 0], [0.4, 1, 3], [0.74, 1], [0.84, 0, 2]], bolt: [[0.4, 0], [0.52, 1, 3], [0.57, 1], [0.72, 0, 2]], rh: [[0.1, "rh"], [0.28, "rhBolt", 1, 0.02], [0.86, "rhBolt"], [1.05, "rh", 1, 0.015]], eject: 0.5 },
      },
    };
    HANDLING.hammer = Object.assign({}, HANDLING.pistol, { hold: [0.062, -0.104, -0.34, -0.03, 0.06, -0.06], boltTravel: 0.05, fireTravel: 0.05 });

    const vm = { root: null, guns: {}, hands: null, cur: null, team: -1, kick: 0, kickV: 0, rotK: 0, rotKV: 0, yawK: 0, rollK: 0, swayX: 0, swayY: 0, lagX: 0, lagY: 0, bob: 0, land: 0, landV: 0, strafe: 0, flashT: 0, boltT: 9, act: 0, flash: null, dry: 0, inHand: 0 };
    const _vq = new THREE.Quaternion(), _vq2 = new THREE.Quaternion(), _vp = V3(), _vp2 = V3(), _g6 = [0, 0, 0, 0, 0, 0], _m4 = [0, 0, 0, 0], _pose = new Float32Array(20);
    const AX_Y = V3(0, 1, 0), AX_Z = V3(0, 0, 1);

    // A gloved hand: the skinned sculpt and its bones. The hand bone is the root; the forearm hangs off the wrist.
    // One gloved hand on its seventeen bones. In first person it comes with its sleeve and the first-person lens; on
    // another person (other: true) it is a lighter copy without the sleeve, worn on the end of that person's own.
    let handGeo = null;
    function makeHand(other) {
      const info = sculptInfo("hand"), T = info.bones, bones = T.map(() => new THREE.Bone()), ax = T.map((b) => V3(b[5], b[6], b[7]).normalize());
      T.forEach((b, i) => { const p = b[1], q = p < 0 ? [0, 0, 0, 0, 0] : T[p]; bones[i].position.set((b[2] - q[2]) * 0.001, (b[3] - q[3]) * 0.001, (b[4] - q[4]) * 0.001); if (p >= 0) bones[p].add(bones[i]); });
      const geo = other ? sculptGeo("hand.lod") : handGeo || (handGeo = joinGeos([sculptGeo("hand.hand"), sculptGeo("hand.sleeve")]));
      const mesh = new THREE.SkinnedMesh(geo, sculptMaterial(other ? { fill: true } : { vm: true })); mesh.frustumCulled = false;
      mesh.add(bones[1]); mesh.updateMatrixWorld(true); mesh.bind(new THREE.Skeleton(bones));
      const obj = new THREE.Group(); obj.add(mesh);
      const swing = V3(T[15][2] - T[14][2], T[15][3] - T[14][3], T[15][4] - T[14][4]).cross(ax[14]).normalize(), q = new THREE.Quaternion(), qs = new THREE.Quaternion();
      return { obj, mesh, bones,
        // 20 angles: 15 flexes, 4 spreads at the knuckles, the thumb's swing (as tools/sculpt/handrig.py)
        pose(p) {
          for (let k = 0; k < 15; k++) {
            const b = bones[2 + k]; q.setFromAxisAngle(ax[2 + k], -p[k]);
            if (k < 12 && k % 3 === 0) b.quaternion.multiplyQuaternions(qs.setFromAxisAngle(AX_Y, p[15 + k / 3]), q);
            else if (k === 12) b.quaternion.multiplyQuaternions(qs.setFromAxisAngle(swing, p[19]), q);
            else b.quaternion.copy(q);
          }
        },
        // the forearm leaves the wrist along dir (in the hand's own space), as far as a wrist bends
        forearm(dir) { const d = dir.normalize(), a = Math.acos(clamp(d.z, -1, 1)), lim = 1.19; if (a > lim) { const k = Math.sin(lim) / Math.max(1e-6, Math.hypot(d.x, d.y)); d.set(d.x * k, d.y * k, Math.cos(lim)); } bones[0].quaternion.setFromUnitVectors(AX_Z, d); } };
    }

    function buildViewmodel() {
      vm.root = new THREE.Group(); camera.add(vm.root);
      loadSculpts();
      const mat = sculptMaterial({ vm: true });
      vm.hands = { r: makeHand(), l: makeHand() };
      for (const id of WEAPON_IDS) {
        const H = HANDLING[id], info = sculptInfo(id), g = new THREE.Group(), mirror = new THREE.Group(); mirror.scale.x = -1; g.add(mirror);
        const part = (name) => { const geo = sculptGeo(id + "." + name); if (!geo) return null; const m = new THREE.Mesh(geo, mat); m.frustumCulled = false; g.add(m); return m; };
        const gun = { id, g, mirror, H, info, body: part("body"), mag: part("mag"), round: part("round"), bolt: part("bolt"), chandle: part("chandle"), grips: {},
          muzzle: info.muzzle.map((v) => v * 0.001), port: info.port.map((v) => v * 0.001) };
        for (const k in info.grips) { const s = info.grips[k]; gun.grips[k] = { p: V3(s.p[0] * 0.001, s.p[1] * 0.001, s.p[2] * 0.001), q: new THREE.Quaternion(s.q[0], s.q[1], s.q[2], s.q[3]), pose: s.pose, on: s.on, left: s.hand === "l" }; }
        if (gun.round && gun.mag) gun.mag.add(gun.round);
        gun.d = { muzzle: gun.muzzle, port: gun.port };                 // what the effects ask for
        g.visible = false; vm.root.add(g); vm.guns[id] = gun;
      }
      // (The hands start on the first weapon, unseen, so that they are in the scene when the shaders are warmed up.)
      { const g0 = vm.guns[WEAPON_IDS[0]]; g0.g.add(vm.hands.r.obj); g0.mirror.add(vm.hands.l.obj); vm.hands.r.obj.visible = vm.hands.l.obj.visible = false; }
      // The muzzle flash: a burst seen from the side and one seen end-on, drawn bright enough to bloom.
      const fg = new THREE.BufferGeometry();
      const P = [], Uv = [], I = [];
      const quad = (pts) => { const b0 = P.length / 3; for (const q of pts) P.push(q[0], q[1], q[2]); Uv.push(0, 0, 1, 0, 1, 1, 0, 1); I.push(b0, b0 + 1, b0 + 2, b0, b0 + 2, b0 + 3); };
      quad([[0, -0.06, 0.02], [0, -0.06, -0.26], [0, 0.06, -0.26], [0, 0.06, 0.02]]); quad([[-0.06, 0, 0.02], [-0.06, 0, -0.26], [0.06, 0, -0.26], [0.06, 0, 0.02]]); quad([[-0.075, -0.075, -0.03], [0.075, -0.075, -0.03], [0.075, 0.075, -0.03], [-0.075, 0.075, -0.03]]);
      fg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(P), 3)); fg.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(Uv), 2)); fg.setIndex(I);
      vm.flash = new THREE.Mesh(fg, new THREE.ShaderMaterial({
        defines: DEFINES(), transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
        uniforms: { uVmProj: U.uVmProj, uSeed: { value: 0 }, uPow: { value: 1 }, uExposure: U.uExposure },
        vertexShader: "uniform mat4 uVmProj; varying vec2 vUv; void main(){ vUv = uv; gl_Position = uVmProj * viewMatrix * modelMatrix * vec4(position, 1.0); gl_Position.z = gl_Position.z * 0.1 - gl_Position.w * 0.9; }",
        fragmentShader: GLSL_OUT + `
varying vec2 vUv; uniform float uSeed, uPow;
float hf(float n){ return fract(sin(n * 127.1 + uSeed * 31.7) * 43758.5453); }
void main(){
  vec2 p = vUv - 0.5; float a = atan(p.y, p.x), r = length(p) * 2.0;
  // Ragged tongues around a white-hot middle.
  float k = floor(a * 1.9 + 3.2 + uSeed), spikes = 0.55 + 0.45 * hf(k) + 0.25 * sin(a * 7.0 + uSeed * 9.0);
  float core = smoothstep(0.42, 0.0, r), flame = smoothstep(spikes, spikes * 0.25, r);
  float side = smoothstep(1.0, 0.25, r);
  vec3 c = vec3(1.0, 0.72, 0.36) * flame * 5.0 + vec3(1.0, 0.95, 0.85) * core * 14.0;
  gl_FragColor = vec4(sfOut(c * uPow * side), 1.0);
}`,
      }));
      vm.flash.frustumCulled = false; vm.flash.visible = false; vm.flash.renderOrder = 50; vm.root.add(vm.flash);
    }
    // A point in a weapon's own space -> world, as it appears on screen (the weapon has its own lens).
    function vmToWorld(local, out) {
      const gun = vm.guns[vm.cur]; if (!gun) return out.copy(camera.position);
      out.set(local[0], local[1], local[2]).applyMatrix4(gun.g.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
      const k = Math.tan(vmCam.fov * DEG / 2) / Math.tan(camera.fov * DEG / 2);
      out.x *= k; out.y *= k;
      return out.applyMatrix4(camera.matrixWorld);
    }
    bus.on("shot", (e) => {
      if (e.slot !== camSlot || camSlot !== mySlot) return;
      const w = curWeapon(e);
      vm.kickV += 2.6 * w.kick; vm.rotKV += 9 * w.kick; vm.yawK += (Math.random() - 0.5) * 0.02 * w.kick; vm.rollK += (Math.random() - 0.5) * 0.05 * w.kick;
      vm.flashT = 0.036; vm.boltT = 0;
      vm.flash.material.uniforms.uSeed.value = Math.random() * 100; vm.flash.rotation.z = Math.random() * TAU; vm.flash.scale.setScalar((0.46 + Math.random() * 0.22) * (w.id === "longbow" ? 1.5 : w.slot === 1 ? 0.75 : 1));
    });
    bus.on("dry", (e) => { if (e.slot === mySlot) vm.dry = 1; });
    bus.on("land", (e, fall) => { if (e.slot === mySlot) vm.landV -= Math.min(1.2, fall * 0.12); });

    // Where a named grip is right now, in the space of the weapon (or of its mirror, for a left hand): a grip
    // solved on a moving part goes where the part has gone.
    function gripFrame(gun, name, pos, quat) {
      const s = gun.grips[name] || gun.grips[name[0] === "r" ? "rh" : "lh"], part = s.on === "body" ? null : gun[s.on];
      pos.copy(s.p); quat.copy(s.q);
      // (a weapon that is rolled over turns in the hand that carries it: the hand stays under it, it does not go round with it)
      if (name === "lh" && vm.inHand) { _vq2.setFromAxisAngle(AX_Z, vm.inHand); pos.y += 0.012; pos.applyQuaternion(_vq2); pos.y -= 0.012; quat.premultiply(_vq2); }
      if (part) {
        _vp2.copy(part.position); _vq2.copy(part.quaternion);
        if (s.left) { _vp2.x = -_vp2.x; _vq2.y = -_vq2.y; _vq2.z = -_vq2.z; }
        pos.applyQuaternion(_vq2).add(_vp2); quat.premultiply(_vq2);
      }
      return s;
    }
    // Put a hand where its track says: between two grips, eased, lifting off the weapon on the way.
    function placeHand(hand, gun, keys, t, fallback) {
      let s0, s1 = null, f = 0;
      if (keys) {
        const k = keyAt(keys, t), a = keys[k[0]];
        s0 = gripFrame(gun, a[1], hand.obj.position, hand.obj.quaternion);
        if (k[1] > 0) {
          const b = keys[k[0] + 1]; f = k[1]; s1 = gripFrame(gun, b[1], _vp, _vq);
          hand.obj.position.lerp(_vp, f); hand.obj.quaternion.slerp(_vq, f);
          if (b[3]) hand.obj.position.y -= Math.sin(f * PI) * b[3];
        }
      } else s0 = gripFrame(gun, fallback, hand.obj.position, hand.obj.quaternion);
      for (let i = 0; i < 20; i++) _pose[i] = s1 ? s0.pose[i] + (s1.pose[i] - s0.pose[i]) * f : s0.pose[i];
      // a hand on its way opens a little
      if (s1) { const open = Math.sin(f * PI) * 0.35; for (let i = 0; i < 15; i++) _pose[i] *= 1 - open; }
      hand.pose(_pose);
    }

    function updateViewmodel(dt) {
      const hands = vm.hands;
      if (TEST && TEST.turn) {                         // look-dev: one model held in front of the lens, no game
        const t = TEST.turn; vm.flash.visible = false;
        for (const id of WEAPON_IDS) {
          const gun = vm.guns[id]; gun.g.visible = id === t.id; if (!gun.g.visible) continue;
          gun.g.position.set(t.x || 0, t.y || 0, -t.dist); gun.g.rotation.set(t.pitch || 0, t.yaw || 0, t.roll || 0, "YXZ");
          for (const k of ["mag", "bolt", "chandle"]) if (gun[k]) { gun[k].position.set(0, 0, 0); gun[k].quaternion.identity(); gun[k].visible = true; }
          if (t.hands) { gun.g.add(hands.r.obj); gun.mirror.add(hands.l.obj); placeHand(hands.r, gun, null, 0, t.rh || "rh"); placeHand(hands.l, gun, null, 0, t.lh || "lh"); }
          hands.r.obj.visible = hands.l.obj.visible = !!t.hands;
        }
        vm.cur = null; return;
      }
      const e = ents[camSlot] || null;
      const show = !!e && e.alive && camSlot === mySlot && G.started && !(e.scoped && curWeapon(e).zoom) && !(TEST && TEST.thirdPerson);
      if (vm.cur && (!show || vm.cur !== e.cur)) { vm.guns[vm.cur].g.visible = false; vm.cur = null; }
      vm.flash.visible = false;
      if (!show) return;
      const gun = vm.guns[e.cur], H = gun.H, w = curWeapon(e);
      if (vm.cur !== e.cur) { vm.cur = e.cur; gun.g.visible = true; gun.g.add(hands.r.obj); gun.mirror.add(hands.l.obj); hands.r.obj.visible = hands.l.obj.visible = true; vm.boltT = 9; }
      if (vm.team !== e.team) { vm.team = e.team; for (const h of [hands.r, hands.l]) HAND_TINT[e.team].forEach((c, i) => h.mesh.material.uniforms.uTint.value[i].set(c[0], c[1], c[2])); }
      const hold = TEST && TEST.vmHold ? TEST.vmHold : H.hold;
      // Springs: recoil, landing.
      vm.kickV += (-vm.kick * 320 - vm.kickV * 24) * dt; vm.kick += vm.kickV * dt;
      vm.rotKV += (-vm.rotK * 260 - vm.rotKV * 20) * dt; vm.rotK += vm.rotKV * dt;
      vm.landV += (-vm.land * 140 - vm.landV * 15) * dt; vm.land += vm.landV * dt;
      vm.yawK = damp(vm.yawK, 0, 14, dt); vm.rollK = damp(vm.rollK, 0, 12, dt); vm.dry = damp(vm.dry, 0, 22, dt);
      // The weapon lags behind where you look: it turns late (quickly) and it trails (slowly), and it leans into a sidestep.
      vm.swayX = damp(vm.swayX, clamp(look.vx * 0.0009, -0.05, 0.05), 9, dt); vm.swayY = damp(vm.swayY, clamp(look.vy * 0.0009, -0.04, 0.04), 9, dt);
      vm.lagX = damp(vm.lagX, vm.swayX, 4.5, dt); vm.lagY = damp(vm.lagY, vm.swayY, 4.5, dt);
      const side = e.speed > 0.2 ? ((e.vx || 0) * Math.cos(e.yaw) - (e.vz || 0) * Math.sin(e.yaw)) / 5.5 : 0;
      vm.strafe = damp(vm.strafe, clamp(side, -1, 1), 7, dt);
      // A stride: the weapon swings out and back once a pair of steps and dips at each footfall.
      const moveAmt = Math.min(1, e.speed / 5) * (e.ground ? 1 : 0.25) * (1 - 0.45 * e.crouchAmt);
      vm.bob += e.speed * dt * 2.05;
      const bx = Math.sin(vm.bob) * 0.0058 * moveAmt, by = (0.5 - Math.abs(Math.cos(vm.bob))) * 0.0064 * moveAmt, bz = Math.cos(vm.bob * 2) * 0.0016 * moveAmt;
      const breathe = Math.sin(simTime * 1.3) * 0.0012, breathe2 = Math.sin(simTime * 0.9 + 1) * 0.0018;
      const air = e.ground ? 0 : clamp(-(e.vy || 0) * 0.004, -0.02, 0.03);
      // Hands are busy with the charge: the weapon hangs low until they are free again.
      vm.act = damp(vm.act, e.planting >= 0 || e.defusing >= 0 ? 1 : 0, 9, dt);
      const drawK = clamp01(e.drawT / (w.slot === 0 ? 0.55 : 0.38)), draw = Math.max(drawK * drawK * (3 - 2 * drawK), vm.act);
      // The keyframed part: a reload, or working the bolt after a shot.
      const R = e.reloadT > 0 ? H.reload : null, rt = R ? 1 - e.reloadT / w.reload : 0;
      const C = !R && H.cycle && vm.boltT < H.cycle.dur ? H.cycle : null, K = R || C, kt = R ? rt : vm.boltT;
      const g6 = K && K.g ? keyVec(K.g, kt, _g6) : Z6, crouch = e.crouchAmt;
      gun.g.position.set(
        hold[0] + g6[0] + bx + vm.lagX * 0.3 - vm.strafe * 0.006,
        hold[1] + g6[1] + by + breathe + vm.land * 0.05 - draw * 0.3 - crouch * 0.006 + vm.lagY * 0.24 + air - vm.dry * 0.002,
        hold[2] + g6[2] + bz + vm.kick * 0.05 + draw * 0.05);
      gun.g.rotation.set(
        hold[3] + g6[3] + vm.rotK * 0.045 - draw * 1.0 + vm.swayY * 0.9 + vm.land * 0.2 + breathe2 * 0.6 + air * 1.6 - vm.dry * 0.012,
        hold[4] + g6[4] + vm.yawK + vm.swayX * 1.1,
        hold[5] + g6[5] + vm.rollK + bx * 2.5 + crouch * 0.04 - vm.strafe * 0.05 - vm.swayX * 0.7, "YXZ");
      // Moving parts.
      vm.boltT += dt;
      const cyc = w.auto || H.slide ? clamp01(1 - vm.boltT / Math.min(0.09, w.interval * 0.8)) : 0;
      const open = H.slide || H.holdOpen, dryMag = !!(e.ammo[e.cur] && e.ammo[e.cur][0] === 0), empty = open && dryMag && !R ? 1 : 0;
      let bolt = K && K.bolt ? keyNum(K.bolt, kt) : 0;
      if (open && R) bolt = dryMag ? bolt : 0;            // a weapon that holds open on its last round stays open until it is let go; with a round still in it, it never opened
      const back = Math.max(Math.sin(cyc * PI) * (H.fireTravel || 0), bolt * H.boltTravel, empty * H.boltTravel);
      if (gun.bolt) { gun.bolt.position.z = back; gun.bolt.rotation.z = H.liftAngle ? -keyNum(K && K.lift, kt) * H.liftAngle : 0; }
      if (gun.chandle) gun.chandle.position.z = K && K.ch ? keyNum(K.ch, kt) * H.chTravel : 0;
      if (gun.mag) {
        if (R && R.mag) {
          const m = keyVec(R.mag, rt, _m4), pv = H.magPivot;
          gun.mag.quaternion.setFromAxisAngle(_vp.set(1, 0, 0), m[3]);
          gun.mag.position.set(pv[0], pv[1], pv[2]).applyQuaternion(gun.mag.quaternion).multiplyScalar(-1).add(_vp.set(pv[0] + m[0], pv[1] + m[1], pv[2] + m[2]));
          gun.mag.visible = !(rt > R.magOff[0] && rt < R.magOff[1]);
        } else { gun.mag.position.set(0, 0, 0); gun.mag.quaternion.identity(); gun.mag.visible = true; }
        if (gun.round) gun.round.visible = !dryMag || !!(R && rt >= R.magOff[1]);      // a magazine that has run dry comes out empty; its replacement is full
      }
      // Hands.
      vm.inHand = g6[5] * 0.8;
      placeHand(hands.r, gun, K && K.rh, kt, "rh"); placeHand(hands.l, gun, K && K.lh, kt, "lh");
      gun.g.updateMatrixWorld(true);
      for (const k of ["r", "l"]) { const h = hands[k], el = ELBOW[k]; _vp.set(el[0], el[1] - draw * 0.2, el[2]).applyMatrix4(camera.matrixWorld); h.obj.worldToLocal(_vp); h.forearm(_vp); }
      // Flash.
      if (vm.flashT > 0) {
        vm.flashT -= dt;
        gun.g.updateMatrix();
        vm.flash.visible = true; vm.flash.position.set(gun.muzzle[0], gun.muzzle[1], gun.muzzle[2]).applyMatrix4(gun.g.matrix); vm.flash.quaternion.copy(gun.g.quaternion); vm.flash.rotateZ(vm.flash.rotation.z);
        vm.flash.material.uniforms.uPow.value = clamp01(vm.flashT / 0.036);
      }
    }
