
    /* ================================================================ *
     * PEOPLE
     * One skinned body per player, modelled standing with arms down and moved by seventeen
     * bones. Nothing is keyframed: the pelvis rides the stride, feet are placed where steps
     * land and the legs are solved to reach them, the weapon points where its owner looks
     * and the arms are solved to hold it.
     * ================================================================ */
    const BONE = { root: 0, pelvis: 1, spine: 2, chest: 3, head: 4, armL: 5, foreL: 6, handL: 7, armR: 8, foreR: 9, handR: 10, thighL: 11, shinL: 12, footL: 13, thighR: 14, shinR: 15, footR: 16 };
    const BIND = [[0, 0, 0], [0, 0.95, 0], [0, 1.03, 0], [0, 1.23, 0], [0, 1.51, 0], [-0.205, 1.43, 0], [-0.205, 1.14, 0], [-0.205, 0.87, 0], [0.205, 1.43, 0], [0.205, 1.14, 0], [0.205, 0.87, 0],
      [-0.095, 0.93, 0], [-0.095, 0.5, 0], [-0.095, 0.09, 0], [0.095, 0.93, 0], [0.095, 0.5, 0], [0.095, 0.09, 0]];
    const L_THIGH = 0.43, L_SHIN = 0.41, L_ARM = 0.29, L_FORE = 0.27;

    // The body, facing -z. Raiders: desert irregulars in khaki with a saffron head wrap and sash.
    // Wardens: the town guard in navy, a helmet with an indigo band, a black vest.
    function bodyGeometry(team, alt) {
      const g = GB(), R = team === TEAM_R, B = BONE;
      // Raiders wear madder red, so they stand out against plaster as strongly as the Wardens' indigo does.
      const C = R ? { jacket: alt ? [0.29, 0.125, 0.085] : [0.34, 0.135, 0.09], pants: alt ? [0.2, 0.18, 0.14] : [0.16, 0.13, 0.1], gear: [0.12, 0.09, 0.062], accent: [0.5, 0.3, 0.095], boot: [0.2, 0.14, 0.09], skin: alt ? [0.42, 0.28, 0.2] : [0.5, 0.34, 0.24], wrap: [0.6, 0.53, 0.41] }
        : { jacket: alt ? [0.13, 0.18, 0.31] : [0.115, 0.16, 0.285], pants: [0.1, 0.12, 0.18], gear: [0.115, 0.12, 0.135], accent: [0.15, 0.27, 0.62], boot: [0.06, 0.06, 0.068], skin: alt ? [0.43, 0.3, 0.22] : [0.55, 0.4, 0.31], wrap: [0.15, 0.155, 0.17] };
      const el = (rx, rf, rb, n) => { const o = [], N = n || 16; for (let i = 0; i < N; i++) { const a = i / N * TAU, s2 = Math.sin(a); o.push([Math.cos(a) * rx, s2 * (s2 > 0 ? rf : rb)]); } return o; };
      const up = (cx, cz) => g.at(cx || 0, 0, cz || 0, 0, -PI / 2, 0);        // lofts that rise instead of running along z; a profile's second number is "towards the front"
      const CLOTH = -2;
      // Hips and seat.
      g.mat(0.9, CLOTH).color(C.pants).skin(B.pelvis);
      up().loft([[0.8, el(0.1, 0.07, 0.08)], [0.86, el(0.162, 0.106, 0.122)], [0.94, el(0.172, 0.115, 0.128)], [1.02, el(0.162, 0.108, 0.115)]], true);
      // Jacket, in two lengths so it can bend at the waist and again under the ribs.
      g.color(C.jacket).skin(B.pelvis, B.spine, (x, y) => (y - 0.99) / 0.1);
      up().loft(R ? [[0.84, el(0.196, 0.135, 0.15)], [0.92, el(0.186, 0.127, 0.14)], [0.99, el(0.174, 0.118, 0.128)], [1.1, el(0.166, 0.113, 0.117)], [1.2, el(0.173, 0.121, 0.115)]]
        : [[0.915, el(0.18, 0.122, 0.136)], [0.99, el(0.173, 0.117, 0.127)], [1.04, el(0.17, 0.115, 0.122)], [1.1, el(0.166, 0.113, 0.117)], [1.2, el(0.173, 0.121, 0.115)]], true);
      g.skin(B.spine, B.chest, (x, y) => (y - 1.2) / 0.1);
      up().loft([[1.2, el(0.173, 0.121, 0.115)], [1.3, el(0.192, 0.128, 0.118)], [1.4, el(0.208, 0.125, 0.12)], [1.455, el(0.2, 0.108, 0.114)], [1.492, el(0.11, 0.078, 0.092)], [1.515, el(0.062, 0.058, 0.062)]], true);
      // Belt and buckle.
      if (!R) {
        g.color(C.gear).mat(0.5, -3).skin(B.pelvis);
        up().loft([[0.975, el(0.181, 0.124, 0.136)], [1.02, el(0.178, 0.122, 0.132)]], true);
        g.color(0.5, 0.46, 0.36).mat(0.35, 1).at(0, 0, 0).cbox(-0.022, 0.98, -0.134, 0.022, 1.016, -0.12, 0.004);
      }
      if (R) {
        // A saffron sash over the belt, a leather rig with pouches, a satchel on the hip.
        g.color(C.accent).mat(0.9, CLOTH).skin(B.pelvis, B.spine, (x, y) => (y - 1.0) / 0.1);
        up().loft([[1.0, el(0.18, 0.124, 0.134)], [1.03, el(0.188, 0.132, 0.138)], [1.09, el(0.186, 0.134, 0.134)], [1.13, el(0.178, 0.13, 0.124)]], true);
        g.skin(B.pelvis).at(-0.176, 0, 0.02).cbox(-0.012, 0.8, -0.03, 0.012, 1.03, 0.03, 0.006).at(0, 0, 0);   // the sash's tail
        g.color(C.gear).mat(0.55, -3).skin(B.spine, B.chest, (x, y) => (y - 1.17) / 0.08);
        up().loft([[1.12, el(0.178, 0.134, 0.13)], [1.24, el(0.188, 0.142, 0.134)], [1.36, el(0.2, 0.142, 0.136)], [1.4, el(0.192, 0.128, 0.13)]], true);
        g.skin(B.chest);
        for (const x of [-0.09, -0.028, 0.034, 0.096]) g.cbox(x - 0.027, 1.16, -0.178, x + 0.027, 1.262, -0.136, 0.006).cbox(x - 0.028, 1.25, -0.182, x + 0.028, 1.272, -0.136, 0.004);
        for (const sx of [-1, 1]) g.at(sx * 0.115, 0, 0, 0, 0, 0).cbox(-0.024, 1.38, -0.1, 0.024, 1.478, 0.1, 0.012).at(0, 0, 0);   // straps over the shoulders
        if (!alt) g.skin(B.pelvis).color(C.gear[0] * 1.5, C.gear[1] * 1.5, C.gear[2] * 1.5).mat(0.7, -3).cbox(-0.235, 0.82, -0.02, -0.165, 0.97, 0.1, 0.014);
        else { g.skin(B.chest).color(C.wrap).mat(0.9, CLOTH).cbox(-0.15, 1.16, 0.136, 0.15, 1.3, 0.2, 0.03); }     // a bedroll across the back
      } else {
        // A plate carrier with pouches and an indigo flash.
        g.color(C.gear).mat(0.72, 0).skin(B.spine, B.chest, (x, y) => (y - 1.14) / 0.08);
        up().loft([[1.08, el(0.178, 0.14, 0.13)], [1.18, el(0.184, 0.152, 0.136)], [1.36, el(0.198, 0.152, 0.14)], [1.425, el(0.176, 0.128, 0.128)]], true);
        g.skin(B.chest);
        for (const x of [-0.07, 0, 0.07]) g.cbox(x - 0.03, 1.1, -0.2, x + 0.03, 1.215, -0.148, 0.006);
        g.cbox(-0.085, 1.26, -0.165, 0.085, 1.345, -0.148, 0.004);
        g.color(C.accent).mat(0.7, 0).cbox(-0.06, 1.285, -0.169, 0.06, 1.322, -0.164, 0.002);
        g.color(C.gear).mat(0.72, 0);
        for (const sx of [-1, 1]) g.at(sx * 0.118, 0, 0).cbox(-0.03, 1.39, -0.105, 0.03, 1.482, 0.105, 0.012).at(0, 0, 0);
        g.cbox(-0.11, 1.12, 0.128, 0.11, 1.36, 0.165, 0.012);                                                             // the plate on the back
        g.skin(B.pelvis).cbox(0.16, 0.8, -0.05, 0.215, 0.95, 0.04, 0.012);                                                // a holster
      }
      for (const sx of [-1, 1]) {
        const T = sx < 0 ? B.thighL : B.thighR, S = T + 1, F = T + 2, x = sx * 0.095, A = sx < 0 ? B.armL : B.armR, ax = sx * 0.2;
        // Leg: one sleeve of cloth from the hip to the boot, bending at the knee. Thigh, knee and calf each have their own swell.
        g.mat(0.9, CLOTH).color(C.pants).skin(T, S, (X, y) => (0.54 - y) / 0.08);
        g.tube([[x, 0.99, 0.004], [x, 0.93, 0.004], [x * 1.02, 0.84, 0], [x * 1.02, 0.72, -0.006], [x, 0.6, -0.01], [x, 0.52, -0.014], [x, 0.47, -0.008], [x, 0.4, 0.008], [x, 0.31, 0.014], [x, 0.24, 0.008], [x, 0.2, 0.004]],
          R ? [0.06, 0.1, 0.103, 0.097, 0.085, 0.078, 0.074, 0.076, 0.076, 0.07, 0.062] : [0.06, 0.097, 0.098, 0.09, 0.078, 0.072, 0.068, 0.07, 0.069, 0.062, 0.056], 10, [1, 0, 0]);
        if (!R) { g.skin(T, S, (X, y) => (0.54 - y) / 0.08).color(C.gear).mat(0.6, -3).tube([[x, 0.572, -0.011], [x, 0.55, -0.013], [x, 0.515, -0.015], [x, 0.48, -0.011], [x, 0.452, -0.005]], [0.079, 0.0865, 0.0855, 0.082, 0.074], 10, [1, 0, 0]); }
        // Boot: a shaft that bends at the ankle, and a foot with a heel, an instep and a rounded toe.
        g.color(C.boot).mat(0.5, -3).skin(S, F, (X, y) => (0.15 - y) / 0.07);
        g.tube([[x, 0.285, 0.006], [x, 0.25, 0.006], [x, 0.17, 0.004], [x, 0.1, 0.002], [x, 0.06, 0]], [0.054, 0.062, 0.058, 0.056, 0.05], 10, [1, 0, 0]);
        const sole = [C.boot[0] * 0.45, C.boot[1] * 0.45, C.boot[2] * 0.45];
        g.skin(F).shade((px, py) => (py < 0.024 ? sole : C.boot)).at(x, 0, 0);
        g.loft([[0.086, rr(-0.04, 0, 0.04, 0.075, 0.018, 3)], [0.06, rr(-0.047, 0, 0.047, 0.104, 0.024, 3)], [0.01, rr(-0.05, 0, 0.05, 0.122, 0.028, 3)], [-0.05, rr(-0.054, 0, 0.054, 0.108, 0.03, 3)],
          [-0.11, rr(-0.057, 0, 0.057, 0.09, 0.03, 3)], [-0.165, rr(-0.056, 0, 0.056, 0.08, 0.03, 3)], [-0.2, rr(-0.05, 0, 0.05, 0.072, 0.03, 3)], [-0.218, rr(-0.036, 0.004, 0.036, 0.056, 0.022, 3)]], true);
        g.shade(null).at(0, 0, 0);
        // Arm, with a ball at the shoulder so no gap ever opens there.
        g.mat(0.9, CLOTH).color(C.jacket).skin(B.chest).at(ax * 0.955, 1.428, 0).lathe([[0, -0.062], [0.036, -0.052], [0.056, -0.027], [0.061, 0], [0.056, 0.027], [0.036, 0.052], [0, 0.062]], 10).at(0, 0, 0);
        g.skin(A, A + 1, (X, y) => (1.17 - y) / 0.06);
        g.tube([[ax, 1.47, 0], [ax, 1.44, 0], [ax, 1.38, 0], [ax, 1.28, 0], [ax, 1.18, 0], [ax, 1.14, 0], [ax, 1.1, 0], [ax, 1.0, 0], [ax, 0.9, 0], [ax, 0.868, 0]], [0.03, 0.06, 0.063, 0.056, 0.05, 0.05, 0.047, 0.044, 0.04, 0.041], 10, [1, 0, 0]);
        // The colours you tell a side by: an armband.
        g.skin(A).color(C.accent).mat(0.85, CLOTH).tube([[ax, 1.345, 0], [ax, 1.33, 0], [ax, 1.29, 0], [ax, 1.275, 0]], [0.056, 0.0625, 0.0595, 0.053], 10, [1, 0, 0]);
      }
      // Neck and head.
      g.skin(B.chest, B.head, (x, y) => (y - 1.47) / 0.06).mat(0.7, 0).color(C.skin);
      g.tube([[0, 1.45, 0.006], [0, 1.5, 0.0], [0, 1.565, -0.006]], [0.056, 0.052, 0.055], 10, [1, 0, 0]);
      g.skin(B.head);
      const head = () => g.at(0, 0, -0.012, 0, 0, 0, [1, 1, 1.13]);
      head().lathe([[0.0, 1.548], [0.05, 1.555], [0.074, 1.59], [0.088, 1.64], [0.093, 1.7], [0.088, 1.755], [0.066, 1.795], [0.03, 1.812], [0.0, 1.815]], 14);
      // A brow that shades the eyes, the eyes themselves, the bridge of the nose: enough of a face to meet.
      const dk = [C.skin[0] * 0.5, C.skin[1] * 0.46, C.skin[2] * 0.42];
      g.color(dk).at(0, 1.713, -0.108).cbox(-0.062, -0.009, -0.014, 0.062, 0.008, 0.006, 0.004);
      g.at(0, 1.684, -0.116).cbox(-0.0105, -0.02, -0.01, 0.0105, 0.02, 0.006, 0.005);
      for (const sx of [-1, 1]) {
        g.color(dk[0] * 0.6, dk[1] * 0.6, dk[2] * 0.6).at(sx * 0.036, 1.695, -0.1055, sx * -0.34, 0, 0).cbox(-0.02, -0.0095, -0.004, 0.02, 0.0095, 0.003, 0.003);
        g.color(0.045, 0.032, 0.024).mat(0.22, 0).at(sx * 0.035, 1.6945, -0.1072, sx * -0.34, 0, 0).cbox(-0.0115, -0.0048, -0.004, 0.0115, 0.0048, 0.003, 0.0022);
      }
      g.mat(0.7, 0);
      g.at(0, 0, 0);
      if (R) {
        // A scarf over the nose and mouth, bunched at the neck; a saffron wrap on the head with its tail down the back.
        const scarf = alt ? C.accent : C.wrap, turban = alt ? C.wrap : C.accent, band = alt ? C.accent : [C.accent[0] * 0.8, C.accent[1] * 0.8, C.accent[2] * 0.8];
        g.color(scarf).mat(0.9, CLOTH);
        head().lathe([[0.066, 1.505], [0.072, 1.55], [0.084, 1.59], [0.097, 1.64], [0.1, 1.668], [0.095, 1.674]], 14);
        g.skin(B.chest, B.head, (x, y) => (y - 1.47) / 0.08).at(0, 0, 0).lathe([[0.066, 1.462], [0.098, 1.478], [0.108, 1.51], [0.094, 1.545], [0.07, 1.552]], 14);
        g.skin(B.head).color(turban);
        head().lathe([[0.096, 1.714], [0.112, 1.714], [0.118, 1.745], [0.113, 1.78], [0.099, 1.806], [0.074, 1.83], [0.038, 1.845], [0.0, 1.848]], 14);
        g.color(band).at(0, 1.75, -0.012, 0, 0.1, 0.3, [1, 1, 1.13]).lathe([[0.112, -0.016], [0.125, 0], [0.112, 0.016]], 14);
        g.at(0, 1.765, -0.012, 0, -0.08, -0.22, [1, 1, 1.13]).lathe([[0.108, -0.014], [0.121, 0], [0.108, 0.014]], 14);
        g.color(turban[0] * 0.9, turban[1] * 0.9, turban[2] * 0.9).skin(B.chest, B.head, (x, y) => (y - 1.5) / 0.14).at(-0.04, 1.49, 0.112, 0, -0.1, 0.05).cbox(-0.034, 0, -0.007, 0.034, 0.22, 0.007, 0.004);
      } else {
        // A balaclava with the eyes open, goggles pushed up or worn, a helmet or a soft cap, always the indigo band.
        g.color(C.wrap).mat(0.85, CLOTH);
        head().lathe([[0.062, 1.5], [0.07, 1.55], [0.082, 1.59], [0.095, 1.64], [0.098, 1.676], [0.094, 1.681]], 14);
        head().lathe([[0.093, 1.716], [0.096, 1.72], [0.094, 1.76], [0.07, 1.8], [0.0, 1.82]], 14);
        if (!alt) {
          g.color(0.2, 0.21, 0.23).mat(0.5, 0).at(0, 1.696, -0.1).cbox(-0.07, -0.024, -0.03, 0.07, 0.024, 0.0, 0.009);              // frame
          g.color(0.32, 0.42, 0.56).mat(0.06, 1).at(0, 1.696, -0.131).cbox(-0.06, -0.016, -0.004, -0.006, 0.016, 0.002, 0.005).cbox(0.006, -0.016, -0.004, 0.06, 0.016, 0.002, 0.005);   // lenses
          g.color(0.05, 0.05, 0.056).mat(0.7, 0); head().lathe([[0.094, 1.684], [0.101, 1.69], [0.101, 1.706], [0.094, 1.712]], 14);
          g.color(0.09, 0.11, 0.17).mat(0.45, 0);
          head().lathe([[0.104, 1.694], [0.118, 1.698], [0.123, 1.737], [0.118, 1.787], [0.1, 1.828], [0.064, 1.857], [0.0, 1.868]], 14);
          g.color(C.accent).mat(0.6, 0); head().lathe([[0.119, 1.704], [0.1255, 1.712], [0.1265, 1.744], [0.1225, 1.754]], 14);
          g.color(0.09, 0.11, 0.17).mat(0.45, 0).at(0, 1.709, -0.13).cbox(-0.07, -0.006, -0.03, 0.07, 0.008, 0.01, 0.004);
        } else {
          g.color(C.accent).mat(0.9, CLOTH);
          head().lathe([[0.097, 1.72], [0.108, 1.728], [0.112, 1.756], [0.1, 1.792], [0.06, 1.822], [0.0, 1.83]], 14);
          g.color(C.accent[0] * 0.75, C.accent[1] * 0.75, C.accent[2] * 0.75).at(0, 1.724, -0.118).cbox(-0.066, -0.005, -0.05, 0.066, 0.006, 0.012, 0.004);         // the cap's peak
          g.color(0.2, 0.21, 0.23).mat(0.5, 0).at(0, 1.775, -0.085, 0, -0.5, 0).cbox(-0.062, -0.018, -0.02, 0.062, 0.018, 0.0, 0.008);                              // goggles pushed up
        }
      }
      g.at(0, 0, 0);
      const look = LOOKS[team], shape = Object.assign({ noArm: true }, legacy.shapes.grip);
      const hr = handGeometry(look[0], look[1], shape), hl = mirrorX(handGeometry(look[0], look[1], Object.assign({ noArm: true }, legacy.shapes.guard)));
      return mergeGeos([{ geo: g.build() }, { geo: hr, off: BIND[B.handR], bone: B.handR }, { geo: hl, off: BIND[B.handL], bone: B.handL }]);
    }

    const chars = [], UP = V3(0, 1, 0);
    const _t = Array.from({ length: 24 }, () => V3()), _mf = new THREE.Matrix4(), _mr = new THREE.Matrix4();
    function buildChars() {
      const geoSets = [[bodyGeometry(TEAM_R, false), bodyGeometry(TEAM_W, false)], [bodyGeometry(TEAM_R, true), bodyGeometry(TEAM_W, true)]];
      geoSets.forEach((pair, alt) => pair.forEach((geo, k) => applyAo("char." + k + "." + alt, geo))); chars.geoSets = geoSets;
      const guns = {}; for (const id of WEAPON_IDS) guns[id] = legacy.guns[id].d.world;
      for (const e of ents) {
        const geos = geoSets[e.slot & 1];       // the two on a side are not twins
        const bones = BIND.map(() => { const b = new THREE.Bone(); b.matrixAutoUpdate = false; return b; });
        const skeleton = new THREE.Skeleton(bones, BIND.map(p => new THREE.Matrix4().makeTranslation(-p[0], -p[1], -p[2])));
        const mat = dynMaterial({ vcol: true, vmat: true, fill: true, ao: true }), mesh = new THREE.SkinnedMesh(geos[0], mat);
        mesh.bind(skeleton, new THREE.Matrix4()); mesh.frustumCulled = false; mesh.visible = false; mesh.matrixAutoUpdate = false; scene.add(mesh);
        const gun = new THREE.Mesh(guns.pistol, dynMaterial({ vcol: true, vmat: true, fill: true, ao: true })); gun.frustumCulled = false; gun.matrixAutoUpdate = false; gun.visible = false; scene.add(gun);
        mesh.layers.enable(10 + e.slot); gun.layers.enable(10 + e.slot);
        chars.push({ mesh, bones, skeleton, gun, geos, guns, team: -1, cur: "", phase: e.slot * 1.7, lx: 0, lz: 0, vx: 0, vz: 0, air: 0, kick: 0, twist: 0, flashT: 0,
          f: V3(), r: V3(), a: V3(), P: V3(), gunO: V3(), Xg: V3(), Yg: V3(), Zg: V3(), muzzle: V3() });
      }
    }
    const setBone = (b, o, X, Y, Z) => { b.matrixWorld.makeBasis(X, Y, Z).setPosition(o); };
    // A frame for a limb that runs along dir, its back towards zRef.
    function limbFrame(dir, zRef, X, Y, Z) { Y.copy(dir).multiplyScalar(-1); Z.copy(zRef).addScaledVector(Y, -zRef.dot(Y)).normalize(); X.crossVectors(Y, Z); }
    // Two bones from A reaching for T (pulled in if it is too far), bending towards pole. K is where the joint ends up.
    function ik2(A, T, l1, l2, pole, K) {
      const d = _t[20].subVectors(T, A); let dist = d.length(); const far = (l1 + l2) * 0.998;
      if (dist > far) { T.copy(A).addScaledVector(d, far / dist); dist = far; }
      dist = Math.max(dist, Math.abs(l1 - l2) + 0.01); d.normalize();
      const a = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist), h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
      const p = _t[21].copy(pole).addScaledVector(d, -pole.dot(d)).normalize();
      K.copy(A).addScaledVector(d, a).addScaledVector(p, h);
    }
    // up leaned towards fwd by ang: fills Y (the new up) and Z (the new back).
    function leanFrame(up, fwd, ang, Y, Z) { const c = Math.cos(ang), s2 = Math.sin(ang); Y.copy(up).multiplyScalar(c).addScaledVector(fwd, s2); Z.copy(fwd).multiplyScalar(-c).addScaledVector(up, s2); }

    function poseChar(c, e, x, y, z, dt) {
      const B = BONE, bn = c.bones, id = e.cur, gd = legacy.guns[id].d, w = WEAPONS[id], long = w.slot === 0;
      const act = e.alive && (e.planting >= 0 || e.defusing >= 0) ? 1 : 0;
      c.act = damp(c.act || 0, act, 9, dt);
      // Bladed towards the weapon: the left shoulder leads.
      const twist = (long ? 0.42 : 0.12) * (1 - c.act), yawB = e.yaw - twist * 0.45, yawC = e.yaw - twist;
      const f = c.f.set(-Math.sin(yawB), 0, -Math.cos(yawB)), r = c.r.set(Math.cos(yawB), 0, -Math.sin(yawB));
      const fc = _t[0].set(-Math.sin(yawC), 0, -Math.cos(yawC)), rc = _t[1].set(Math.cos(yawC), 0, -Math.sin(yawC));
      const pitch = clamp(e.pitch + (e.slot === mySlot ? e.recY * DEG : 0), -1.35, 1.35);
      // How it is moving, as the eye would judge it.
      if (dt > 0) { const ivx = (x - c.lx) / dt, ivz = (z - c.lz) / dt; if (Math.hypot(ivx, ivz) < 12) { c.vx = damp(c.vx, ivx, 14, dt); c.vz = damp(c.vz, ivz, 14, dt); } else { c.vx = c.vz = 0; } c.lx = x; c.lz = z; }
      if (TEST && TEST.charVel) { c.vx = TEST.charVel[0]; c.vz = TEST.charVel[1]; }
      const dead = !e.alive, sp = dead ? 0 : Math.hypot(c.vx, c.vz), mv = clamp01(sp / 1.1);
      c.air = damp(c.air, e.ground || dead ? 0 : 1, 14, dt);
      const half = 0.13 + 0.04 * sp;
      c.phase += sp / (half * 1.3) * dt;
      if (TEST && TEST.charPhase !== undefined) c.phase = TEST.charPhase;
      const md = _t[2]; if (sp > 0.25) md.set(c.vx / sp, 0, c.vz / sp); else md.copy(f);
      const vf = c.vx * f.x + c.vz * f.z, cr = Math.max(e.crouchAmt, c.act * 0.95);
      // A body that has been hit folds at the knees first, then goes over backwards.
      const fall = dead ? clamp01(e.dieT / 0.75) : 0, fk = fall * fall * (3 - 2 * fall), buckle = dead ? Math.sin(Math.min(1, e.dieT / 0.5) * PI) * 0.3 : 0, dv = (e.slot + G.round) % 3;
      c.kick = damp(c.kick, 0, 16, dt);
      const bob = (1 - Math.abs(Math.cos(c.phase))) * 0.04 * mv * (1 - c.air);
      const P = c.P.set(x, y + 0.885 - cr * 0.36 - bob - buckle + c.air * 0.03, z).addScaledVector(r, Math.sin(c.phase) * 0.02 * mv).addScaledVector(f, -0.02 - cr * 0.06 + c.act * 0.1);
      setBone(bn[B.root], _t[3].set(x, y, z), r, UP, _t[4].copy(f).multiplyScalar(-1));
      setBone(bn[B.pelvis], P, r, UP, _t[4]);
      // Spine, chest and head lean with the stride, the crouch and the aim.
      const lean = 0.08 + cr * 0.3 + clamp(vf, -3, 6) * 0.034 - pitch * 0.28 + c.act * 0.45, Ys = _t[5], Zs = _t[6];
      leanFrame(UP, f, lean, Ys, Zs);
      const spineO = _t[7].copy(P).addScaledVector(UP, 0.08); setBone(bn[B.spine], spineO, r, Ys, Zs);
      const Yc = _t[8], Zc = _t[9]; leanFrame(UP, fc, lean + 0.06 + cr * 0.12 - pitch * 0.22, Yc, Zc);
      const chestO = _t[10].copy(spineO).addScaledVector(Ys, 0.2); setBone(bn[B.chest], chestO, rc, Yc, Zc);
      const fh = _t[11].set(-Math.sin(e.yaw), 0, -Math.cos(e.yaw)), rh = _t[12].set(Math.cos(e.yaw), 0, -Math.sin(e.yaw)), Yh = _t[13], Zh = _t[14];
      leanFrame(UP, fh, 0.05 - pitch * 0.85 + c.act * 0.4 + fk * 0.2 + Math.sin(c.phase * 2) * 0.03 * mv, Yh, Zh);
      const headO = _t[15].copy(chestO).addScaledVector(Yc, 0.28); setBone(bn[B.head], headO, rh, Yh, Zh);
      // The weapon points where its owner looks.
      const rl = e.reloadT > 0 ? 1 - e.reloadT / w.reload : -1, tilt = rl >= 0 ? track([[0, 0], [0.12, 1], [0.75, 1], [0.9, 0]], rl) : 0;
      c.ready = damp(c.ready || 0, sp > 3.4 && simTime - (c.shotAt || -9) > 0.8 && rl < 0 && !dead ? 1 : 0, 7, dt);
      const gp = pitch + tilt * 0.3 - c.kick * 0.02 - c.ready * 0.45, cp = Math.cos(gp), a = c.a.set(-Math.sin(e.yaw) * cp, Math.sin(gp), -Math.cos(e.yaw) * cp);
      const Zg = c.Zg.copy(a).multiplyScalar(-1), Xg = c.Xg.copy(rh), Yg = c.Yg.crossVectors(Zg, Xg), gunO = c.gunO.copy(chestO);
      if (long) gunO.addScaledVector(rc, 0.085).addScaledVector(Yc, 0.178 - tilt * 0.05 - c.ready * 0.1).addScaledVector(a, 0.2 - c.kick * 0.03 - c.ready * 0.02).addScaledVector(fc, c.ready * 0.06);
      else gunO.addScaledVector(rc, 0.03).addScaledVector(Yc, 0.2 - tilt * 0.06 - c.ready * 0.16).addScaledVector(a, 0.5 - c.kick * 0.04 - tilt * 0.12 - c.ready * 0.14);
      // Arms: wrists where the hands sit on the weapon, elbows down and out.
      const gs = (p, out) => out.copy(gunO).addScaledVector(Xg, p[0]).addScaledVector(Yg, p[1]).addScaledVector(Zg, p[2]);
      const hold = (1 - c.act) * (1 - fk);
      for (let k = 0; k < 2; k++) {
        const sx = k ? 1 : -1, A = k ? B.armR : B.armL, hp = k ? gd.right : gd.left, hf = k ? gd.rightF : gd.leftF;
        const S = _t[16].copy(chestO).addScaledVector(rc, sx * 0.205).addScaledVector(Yc, 0.2), W = gs(hp.pos, _t[17]);
        if (!k && rl >= 0) { const tm = track([[0.06, 0], [0.22, 1], [0.7, 1], [0.86, 0]], rl), dip = track([[0.24, 0], [0.38, 1], [0.5, 1], [0.66, 0]], rl); W.lerp(gs(gd.lhMag, _t[18]), tm).addScaledVector(UP, -0.22 * dip); }
        // Hands that are not on the weapon: down to the charge, or loose at the sides.
        if (hold < 0.999) { const rest = _t[18]; if (c.act > 0.01 && !dead) rest.set(x, y + 0.2, z).addScaledVector(f, 0.42).addScaledVector(r, sx * 0.09);
          else if (dv === 0) rest.copy(S).addScaledVector(UP, -0.22 - k * 0.2).addScaledVector(r, sx * (0.44 - k * 0.2)).addScaledVector(f, 0.12);
          else if (dv === 1) rest.copy(S).addScaledVector(UP, k ? 0.3 : -0.1).addScaledVector(r, sx * 0.24).addScaledVector(f, 0.3);
          else rest.copy(S).addScaledVector(UP, -0.4).addScaledVector(r, k ? -0.12 : -0.3).addScaledVector(f, k ? 0.3 : 0.1);
          W.lerp(rest, 1 - hold); }
        const pole = _t[19].set(0, -1, 0).addScaledVector(rc, sx * (k ? 0.75 : 0.35)).addScaledVector(fc, k ? -0.3 : 0.1), E = _t[22];
        ik2(S, W, L_ARM, L_FORE, pole, E);
        const X = _t[23], Y = _t[18], Z = _t[19], d1 = _t[21].subVectors(E, S).normalize(); limbFrame(d1, Zg, X, Y, Z); setBone(bn[A], S, X, Y, Z);
        const d2 = _t[21].subVectors(W, E).normalize(); limbFrame(d2, Zg, X, Y, Z); setBone(bn[A + 1], E, X, Y, Z);
        // The hand keeps the weapon's grip; let go, it simply follows the forearm.
        if (hold > 0.5) { X.set(0, 0, 0).addScaledVector(Xg, hf.x.x).addScaledVector(Yg, hf.x.y).addScaledVector(Zg, hf.x.z); Y.set(0, 0, 0).addScaledVector(Xg, hf.y.x).addScaledVector(Yg, hf.y.y).addScaledVector(Zg, hf.y.z); Z.crossVectors(X, Y); }
        else { Z.copy(d2).multiplyScalar(-1); Y.copy(rc).multiplyScalar(-sx).addScaledVector(Z, sx * rc.dot(Z)).normalize(); X.crossVectors(Y, Z); }
        setBone(bn[A + 2], W, X, Y, Z);
      }
      // Legs: each foot goes where its step lands; the knee points the way the body faces.
      const back = _t[4].copy(f).multiplyScalar(-1);
      for (let k = 0; k < 2; k++) {
        const sx = k ? 1 : -1, T = k ? B.thighR : B.thighL, ph = c.phase + (k ? PI : 0), swing = Math.max(0, -Math.sin(ph)), idle = 1 - mv;
        let along = half * Math.cos(ph) * mv, lift = swing * (0.07 + 0.035 * sp) * mv; const mvInv = 1 - mv * 0.5;
        const tuck = c.air; along = lerp(along, k ? -0.16 : 0.14, tuck); lift = lerp(lift, k ? 0.2 : 0.12, tuck);
        if (dead && k && dv !== 1) lift += 0.1 * fk;                                    // one knee stays up
        const foot = _t[16].set(x, y + lift, z).addScaledVector(r, sx * (0.105 + 0.045 * idle)).addScaledVector(md, along).addScaledVector(f, (idle * (k ? -0.17 : 0.17) + cr * (k ? -0.14 : 0.14) * mvInv) * (1 - c.act * 0.6));
        const ankle = _t[17].copy(foot).addScaledVector(UP, 0.09), hip = _t[22].copy(P).addScaledVector(r, sx * 0.095).addScaledVector(UP, -0.02), K = _t[5];
        const pole = _t[6].copy(f).addScaledVector(r, sx * (0.28 - 0.2 * cr)).addScaledVector(UP, 0.15);
        ik2(hip, ankle, L_THIGH, L_SHIN, pole, K);
        const X = _t[23], Y = _t[18], Z = _t[19], d1 = _t[21].subVectors(K, hip).normalize(); limbFrame(d1, back, X, Y, Z); setBone(bn[T], hip, X, Y, Z);
        const d2 = _t[21].subVectors(ankle, K).normalize(); limbFrame(d2, back, X, Y, Z); setBone(bn[T + 1], K, X, Y, Z);
        // Toes down while the foot is in the air, flat when it is planted.
        leanFrame(UP, f, Math.min(0.7, lift * 5) + tuck * 0.3, Y, Z); setBone(bn[T + 2], ankle, r, Y, Z);
      }
      // Going over: the whole pose turns about the heels and settles on its back.
      if (fk > 0) {
        const side = (e.slot & 1 ? 1 : -1) * 0.5;
        // On the back, on the face, or onto one side.
        _mf.makeTranslation(x, y + fk * (dv === 2 ? 0.2 : 0.125), z);
        if (dv === 2) _mr.makeRotationAxis(f, fk * side * 2 * (PI / 2 - 0.08)); else _mr.makeRotationAxis(r, fk * (dv === 1 ? -1 : 1) * (PI / 2 - 0.05));
        _mf.multiply(_mr); _mr.makeRotationY(fk * side); _mf.multiply(_mr); _mr.makeTranslation(-x, -y, -z); _mf.multiply(_mr);
        for (let i = 0; i < bn.length; i++) bn[i].matrixWorld.premultiply(_mf);
      }
      c.skeleton.update();
      // The weapon itself, and where its muzzle is for the flash and the tracer.
      c.gun.matrix.makeBasis(Xg, Yg, Zg).setPosition(gunO);
      if (fk > 0) { _mr.makeRotationAxis(Zg, fk * 1.4); c.gun.matrix.multiply(_mr); c.gun.matrix.elements[13] = lerp(gunO.y, y + 0.05, fk); }
      c.gun.matrixWorldNeedsUpdate = true;
      gs(gd.muzzle, c.muzzle);
    }
    bus.on("shot", (e) => { const c = chars[e.slot]; if (c) { c.kick = 1; c.flashT = 0.05; c.shotAt = simTime; } });

    // The title is a staged moment: a Raider crouched at a corner of Long, two Wardens coming down it under the cloth.
    function stageTitle() {
      const set = (e, x, z, yaw, team, gun, crouch) => { e.x = e.px = x; e.z = e.pz = z; e.y = e.py = 0; e.yaw = yaw; e.pitch = 0.02; e.alive = true; e.crouchAmt = crouch; e.cur = gun; e.team = team; e.reloadT = 0; e.planting = -1; e.defusing = -1; e.dieT = 0; e.ground = true; e.recY = 0; };
      set(ents[0], 22.75, 5.9, 0.14, TEAM_R, "kestrel", 1);
      set(ents[2], 20.3, -9.5, PI - 0.08, TEAM_W, "halberd", 0);
      set(ents[3], 23.3, -13, PI + 0.18, TEAM_W, "halberd", 1);
    }
    /* The people's own sun shadows. Each of the four gets a square of one small depth map, drawn from the sun's
     * side around where they stand, and the world reads it back (peopleSun in 32-materials.js). Under each
     * boot goes a small dark patch as well. The lowest tier keeps the old soft capsules. */
    const pshadow = (() => {
      const N = 256, rt = new THREE.WebGLRenderTarget(N * 2, N * 2, { type: THREE.UnsignedByteType, format: THREE.RGBAFormat, depthBuffer: true, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
      const cam = new THREE.OrthographicCamera(-1.4, 1.4, 1.4, -1.4, 0, 11);
      const mat = new THREE.ShaderMaterial({ side: THREE.DoubleSide,
        vertexShader: "#include <common>\n#include <skinning_pars_vertex>\nvoid main(){ vec3 transformed = position;\n#include <skinbase_vertex>\n#include <skinning_vertex>\ngl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(transformed, 1.0); }",
        fragmentShader: "vec4 packDepth(float d){ vec4 e = fract(d * vec4(1.0, 255.0, 65025.0, 16581375.0)); e -= e.yzww * vec4(1.0 / 255.0, 1.0 / 255.0, 1.0 / 255.0, 0.0); return e; }\nvoid main(){ gl_FragColor = packDepth(gl_FragCoord.z); }" });
      const bias = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1), at = V3(), white = COL(0xffffff), black = COL(0x000000);
      U.uShAtlas.value = rt.texture;
      rt.scissorTest = true;
      return function draw() {
        const on = U.uShOn.value, feet = U.uFeet.value; let any = 0;
        for (let i = 0; i < 8; i++) feet[i].w = 0;
        if (quality.tier < 1) { U.uShUse.value = 0; return; }
        const keep = scene.overrideMaterial; scene.overrideMaterial = mat;
        for (let i = 0; i < 4; i++) {
          const c = chars[i], e = ents[i]; on.setComponent(i, 0);
          if (!c || !c.cast) continue;
          const pm = c.bones[BONE.chest].matrixWorld.elements, hm = c.bones[BONE.pelvis].matrixWorld.elements;
          at.set((pm[12] + hm[12]) / 2, (pm[13] + hm[13]) / 2 - 0.1, (pm[14] + hm[14]) / 2);
          cam.position.copy(at).addScaledVector(SUN_DIR, 3); cam.up.set(0, 1, 0); cam.lookAt(at); cam.updateMatrixWorld(); cam.layers.set(10 + i);
          U.uShM.value[i].multiplyMatrices(bias, cam.projectionMatrix).multiply(cam.matrixWorldInverse);
          const x = (i & 1) * N, y = (i >> 1) * N; rt.viewport.set(x, y, N, N); rt.scissor.set(x, y, N, N);
          const mv = c.mesh.visible, gv = c.gun.visible; c.mesh.visible = true; c.gun.visible = c.act < 0.5;
          renderer.setRenderTarget(rt); renderer.setClearColor(white, 1); renderer.clear(); renderer.render(scene, cam);
          c.mesh.visible = mv; c.gun.visible = gv;
          on.setComponent(i, 1); any = 1;
          // Feet: the two foot bones, a little below the ankle. A body on the ground has no feet to stand on.
          if (e.alive) for (let k = 0; k < 2; k++) { const fm = c.bones[k ? BONE.footR : BONE.footL].matrixWorld.elements; feet[i * 2 + k].set(fm[12], fm[13] - 0.05, fm[14], 0.85); }
        }
        scene.overrideMaterial = keep; renderer.setClearColor(black, 1);
        U.uShUse.value = any;
      };
    })();

    function updateChars(alpha, dt) {
      const stage = !G.started && !playing;
      if (stage) stageTitle();
      for (const e of ents) {
        const c = chars[e.slot];
        const tp = TEST && TEST.thirdPerson;
        // (Nobody sees their own body from inside it: not alive, and not in the moment after they fall.)
        const show = stage ? e.slot !== 1 : G.started && (e.alive ? (e.slot !== camSlot || tp || !playing) : e.dieT < 3.2 && (e.slot !== camSlot || tp));
        c.mesh.visible = show; c.gun.visible = show && c.act < 0.5;
        // Your own shadow still falls, though your own body is never drawn.
        c.cast = show || (!stage && G.started && e.alive);
        if (!c.cast) continue;
        if (c.team !== e.team) { c.team = e.team; c.mesh.geometry = c.geos[e.team]; }
        if (c.cur !== e.cur) { c.cur = e.cur; c.gun.geometry = c.guns[e.cur]; }
        const own = e.slot === mySlot || (isHost() && e.bot);
        const x = own ? lerp(e.px, e.x, alpha) : e.x, y = own ? lerp(e.py, e.y, alpha) : e.y, z = own ? lerp(e.pz, e.z, alpha) : e.z;
        poseChar(c, e, x, y, z, dt);
        const fade = e.alive ? 1 : clamp01((3.2 - e.dieT) / 0.7);
        c.mesh.material.uniforms.uFade.value = fade; c.gun.material.uniforms.uFade.value = fade;
      }
    }
