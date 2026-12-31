    /* ================================================================ *
     * PEOPLE
     * One sculpted, skinned body per player (tools/sculpt/models/soldier.py), wearing its side's
     * kit and moved by seventeen bones. Nothing is keyframed. A stride is worked out from how
     * fast the body is really travelling, so a planted foot stays where it was put; standing
     * still, the feet stay down and step only when the body has turned or drifted away from
     * them. The weapon points where its owner looks, its butt in the shoulder, and both arms
     * are solved to the grips the first-person hands use. A hit body buckles, goes down the
     * way it was pushed and comes to rest.
     * ================================================================ */
    const BONE = { root: 0, pelvis: 1, spine: 2, chest: 3, head: 4, armL: 5, foreL: 6, handL: 7, armR: 8, foreR: 9, handR: 10, thighL: 11, shinL: 12, footL: 13, thighR: 14, shinR: 15, footR: 16 };
    const BIND = [[0, 0, 0], [0, 0.95, 0], [0, 1.03, 0], [0, 1.23, 0], [0, 1.51, 0], [-0.205, 1.43, 0], [-0.205, 1.14, 0], [-0.205, 0.87, 0], [0.205, 1.43, 0], [0.205, 1.14, 0], [0.205, 0.87, 0],
      [-0.095, 0.93, 0], [-0.095, 0.5, 0], [-0.095, 0.09, 0], [0.095, 0.93, 0], [0.095, 0.5, 0], [0.095, 0.09, 0]];
    const L_THIGH = 0.43, L_SHIN = 0.41, L_ARM = 0.29, L_FORE = 0.27;
    // jacket, trousers, gloves, kit, the side's colour, head cloth. The two on a side are not twins.
    // (Raiders: a brick-red tunic that stays red in sun and shade, tan trousers, and their colour in the sash. Wardens: a
    // navy that stays navy in sunlight, mid-grey kit that stands off it, and their colour in the helmet band and armband.)
    const TEAM_TINT = [
      [[[0.2, 0.052, 0.036], [0.15, 0.125, 0.095], [0.27, 0.2, 0.13], [0.1, 0.075, 0.05], [0.34, 0.18, 0.045], [0.5, 0.44, 0.34]],
        [[0.175, 0.06, 0.042], [0.185, 0.165, 0.125], [0.24, 0.18, 0.12], [0.115, 0.085, 0.055], [0.34, 0.18, 0.045], [0.44, 0.4, 0.32]]],
      [[[0.042, 0.06, 0.13], [0.05, 0.058, 0.09], [0.07, 0.072, 0.08], [0.105, 0.11, 0.122], [0.09, 0.2, 0.55], [0.06, 0.063, 0.072]],
        [[0.048, 0.066, 0.138], [0.056, 0.064, 0.096], [0.07, 0.072, 0.08], [0.115, 0.12, 0.132], [0.09, 0.2, 0.55], [0.068, 0.07, 0.08]]],
    ];
    // How each weapon is carried: [where its butt (or, for a pistol, its grip) sits on the chest when it is lowered: right, up,
    // forward], how far the body is bladed away from the aim, how far back along the weapon the support hand comes, and how
    // high its sights stand over the bore (on the aim the weapon is laid so that they are at the eye).
    const TP_HOLD = {
      kestrel: { butt: [0.12, 0.2, 0.1], twist: 0.48, slide: 0.06, sight: 0.052 }, halberd: { butt: [0.12, 0.2, 0.1], twist: 0.48, slide: 0.04, sight: 0.066 }, longbow: { butt: [0.12, 0.2, 0.1], twist: 0.5, slide: 0.1, sight: 0.068 },
      wasp: { butt: [0.1, 0.24, 0.22], twist: 0.42, slide: 0, sight: 0.062 }, pistol: { butt: [0.02, 0.36, 0.46], twist: 0.14, slide: 0, sight: 0.026 }, hammer: { butt: [0.02, 0.36, 0.46], twist: 0.14, slide: 0, sight: 0.03 },
    };

    const chars = [], UP = V3(0, 1, 0);
    const _t = Array.from({ length: 40 }, () => V3()), _cq = new THREE.Quaternion();
    // Two skinned geometries as one.
    function joinGeos(list) {
      let nv = 0, ni = 0; for (const g of list) { nv += g.attributes.position.count; ni += g.index.count; }
      const out = new THREE.BufferGeometry(), idx = new Uint32Array(ni);
      for (const name of ["position", "normal", "aAo", "aMat", "skinIndex", "skinWeight"]) {
        const a0 = list[0].attributes[name], arr = new a0.array.constructor(nv * a0.itemSize); let o = 0;
        for (const g of list) { arr.set(g.attributes[name].array, o); o += g.attributes[name].array.length; }
        out.setAttribute(name, new THREE.BufferAttribute(arr, a0.itemSize));
      }
      let v0 = 0, i0 = 0; for (const g of list) { const I = g.index.array; for (let i = 0; i < I.length; i++) idx[i0 + i] = I[i] + v0; v0 += g.attributes.position.count; i0 += I.length; }
      out.setIndex(new THREE.BufferAttribute(idx, 1)); out.computeBoundingSphere();
      return out;
    }
    function buildChars() {
      loadSculpts();
      const body = sculptGeo("soldier.body"), geos = [joinGeos([body, sculptGeo("soldier.raider")]), joinGeos([body, sculptGeo("soldier.warden")])];
      // each weapon as others see it: a lighter copy, and where its two hands go (the first-person grips, in the weapon's space)
      const guns = {}, gmat = sculptMaterial({ fill: true });
      for (const id of WEAPON_IDS) {
        const info = sculptInfo(id), G = info.grips, hand = (s, left) => {
          _cq.set(s.q[0], s.q[1], s.q[2], s.q[3]); const m = left ? -1 : 1;
          const ax = (x, y, z) => { const v = V3(x, y, z).applyQuaternion(_cq); v.x *= m; return v; }, hx = ax(1, 0, 0), hy = ax(0, 1, 0), hz = ax(0, 0, 1);
          // the first-person hand's axes (fingers -z, palm -y) -> this skeleton's hand bone (fingers -y, palm towards the body)
          return { pos: V3(s.p[0] * 0.001 * m, s.p[1] * 0.001, s.p[2] * 0.001), X: left ? hy.multiplyScalar(-1) : hy, Y: hz, Z: hx };
        };
        // the butt: the rearmost point of the weapon and the middle of its height there (a pistol: its grip)
        const geo = sculptGeo(id + ".lod") || sculptGeo(id + ".body"), P = geo.attributes.position.array; let zb = -9, y0 = 9, y1 = -9;
        for (let i = 2; i < P.length; i += 3) zb = Math.max(zb, P[i]);
        for (let i = 0; i < P.length; i += 3) if (P[i + 2] > zb - 0.012) { y0 = Math.min(y0, P[i + 1]); y1 = Math.max(y1, P[i + 1]); }
        const long = WEAPONS[id].slot === 0, H = TP_HOLD[id], left = hand(G.lh, true); left.pos.z += H.slide;
        const grip = (g) => ({ q: new THREE.Quaternion(g.q[0], g.q[1], g.q[2], g.q[3]), pose: g.pose });      // as the fingers were closed onto this weapon
        guns[id] = { geo, right: hand(G.rh, false), left, mag: hand(G.lhMag || G.lh, true), muzzle: info.muzzle.map((v) => v * 0.001), hold: H, long, butt: long ? V3(0, (y0 + y1) / 2, zb) : V3(0, G.rh.p[1] * 0.001, G.rh.p[2] * 0.001),
          gr: grip(G.rh), gl: grip(G.lh), gm: grip(G.lhMag || G.lh) };
      }
      for (const e of ents) {
        const bones = BIND.map(() => { const b = new THREE.Bone(); b.matrixAutoUpdate = false; return b; });
        const skeleton = new THREE.Skeleton(bones, BIND.map(p => new THREE.Matrix4().makeTranslation(-p[0], -p[1], -p[2])));
        const mat = sculptMaterial({ fill: true }), mesh = new THREE.SkinnedMesh(geos[0], mat);
        mesh.bind(skeleton, new THREE.Matrix4()); mesh.frustumCulled = false; mesh.visible = false; mesh.matrixAutoUpdate = false; scene.add(mesh);
        const gun = new THREE.Mesh(guns.pistol.geo, gmat.clone()); gun.frustumCulled = false; gun.matrixAutoUpdate = false; gun.visible = false; scene.add(gun);
        mesh.layers.enable(10 + e.slot); gun.layers.enable(10 + e.slot);
        const hands = [makeHand(true), makeHand(true)];                         // left, right
        for (const h of hands) { h.obj.matrixAutoUpdate = false; h.obj.visible = false; h.mesh.layers.enable(10 + e.slot); scene.add(h.obj); }
        const foot = () => ({ st: true, x: 0, z: 0, yaw: 0, t: 0, fx: 0, fz: 0, fyaw: 0, sx: 0, sz: 0, sh: 0.09, sth: 0, syaw: 0, tx: 0, tz: 0, tyaw: 0, cx: 0, cz: 0, ch: 0.09, cth: 0, cyaw: 0 });
        chars.push({ mesh, bones, skeleton, gun, hands, geos, guns, team: -1, cur: "", phase: e.slot * 1.7, lx: 0, lz: 0, vx: 0, vz: 0, air: 0, land: 0, kick: 0, flashT: 0, act: 0, ready: 0, lean: 0, moving: false, nudge: 0, hipTurn: 0, rag: RAG.make(), hit: null,
          feet: [foot(), foot()],
          f: V3(), r: V3(), a: V3(), P: V3(), gunO: V3(), Xg: V3(), Yg: V3(), Zg: V3(), muzzle: V3() });
      }
      chars.geos = geos;
    }
    const setBone = (b, o, X, Y, Z) => { b.matrixWorld.makeBasis(X, Y, Z).setPosition(o); };
    // A frame for a limb that runs along dir, its back towards zRef.
    function limbFrame(dir, zRef, X, Y, Z) { Y.copy(dir).multiplyScalar(-1); Z.copy(zRef).addScaledVector(Y, -zRef.dot(Y)).normalize(); X.crossVectors(Y, Z); }
    // Two bones from A reaching for T (pulled in if it is too far), bending towards pole. K is where the joint ends up.
    function ik2(A, T, l1, l2, pole, K) {
      const d = _t[36].subVectors(T, A); let dist = d.length(); const far = (l1 + l2) * 0.998;
      if (dist > far) { T.copy(A).addScaledVector(d, far / dist); dist = far; }
      dist = Math.max(dist, Math.abs(l1 - l2) + 0.01); d.normalize();
      const a = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist), h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
      const p = _t[37].copy(pole).addScaledVector(d, -pole.dot(d)).normalize();
      K.copy(A).addScaledVector(d, a).addScaledVector(p, h);
    }
    // up leaned towards fwd by ang: fills Y (the new up) and Z (the new back).
    function leanFrame(up, fwd, ang, Y, Z) { const c = Math.cos(ang), s2 = Math.sin(ang); Y.copy(up).multiplyScalar(c).addScaledVector(fwd, s2); Z.copy(fwd).multiplyScalar(-c).addScaledVector(up, s2); }
    const hermite = (v, m0, m1) => (v * v * v - 2 * v * v + v) * m0 + (-2 * v * v * v + 3 * v * v) + (v * v * v - v * v) * m1;

    // A gloved hand set on the end of a forearm. Its own space is the first-person hand's (fingers along -z, palm down);
    // a left hand is the same mesh turned inside out. basis: the three columns it is given; elbow: where its forearm leads.
    const _hm = new THREE.Matrix4(), _hi = new THREE.Matrix4(), _hq = new THREE.Quaternion(), _hx = V3(), _hy = V3(), _hz = V3(), _he = V3(), _hp = new Float32Array(20), LOOSE = new Float32Array(20).fill(0.42, 0, 15);
    function setHand(h, W, elbow, pose) {
      h.obj.matrix.setPosition(W); h.obj.matrixWorldNeedsUpdate = true;
      h.forearm(_he.copy(elbow).applyMatrix4(_hi.copy(h.obj.matrix).invert())); h.pose(pose);
    }
    // ... as it lies on a weapon: q is the grip's turn in the weapon's space (solved as a right hand; a left one is its mirror image)
    function handOnGun(h, left, q, Xg, Yg, Zg) {
      _hm.makeRotationFromQuaternion(q); const e = _hm.elements; if (left) { e[0] = -e[0]; e[4] = -e[4]; e[8] = -e[8]; }
      const m = h.obj.matrix.elements;
      for (let c = 0; c < 3; c++) { const x = e[c * 4], y = e[c * 4 + 1], z = e[c * 4 + 2]; m[c * 4] = Xg.x * x + Yg.x * y + Zg.x * z; m[c * 4 + 1] = Xg.y * x + Yg.y * y + Zg.y * z; m[c * 4 + 2] = Xg.z * x + Yg.z * y + Zg.z * z; m[c * 4 + 3] = 0; }
      m[15] = 1;
    }
    // ... as it hangs on a forearm whose frame is X (to the body's right), Y (up the arm), Z (the arm's back)
    function handOnArm(h, left, X, Y, Z) { if (left) h.obj.matrix.makeBasis(_hx.copy(Z), _hy.copy(X).multiplyScalar(-1), _hz.copy(Y)); else h.obj.matrix.makeBasis(Z, X, Y); }
    // working vectors for the posing, by name
    const pv = {}; for (const k of "fh rh md upP tf ts Xp Yp Zp Xs Ys Zs rc fc Yc Zc Xh Yh Zh spineO chestO headO rootO back S W E rest pole X Y Z d ff fr ankle hip K tmp eye low".split(" ")) pv[k] = V3();
    // A foot tipped by th (toes down positive) about the ball of the foot, or about the heel when the toes are up:
    // how far its ankle has come forward of where it stands flat, and how high the ankle is.
    const footRock = (th, out) => { const c = Math.cos(th), s2 = Math.sin(th); if (th >= 0) { out[0] = 0.12 - 0.12 * c + 0.09 * s2; out[1] = 0.12 * s2 + 0.09 * c; } else { out[0] = 0.08 * c + 0.09 * s2 - 0.08; out[1] = -0.08 * s2 + 0.09 * c; } return out; };
    const _rock = [0, 0];
    function poseChar(c, e, x, y, z, dt) {
      // Hit, it is no longer posed at all: it falls (see RAG below) from the pose it was caught in.
      if (!e.alive) { if (!c.rag.on) { poseLive(c, e, x, y, z, 0); RAG.start(c, e); } RAG.step(c, dt); RAG.pose(c); return; }
      c.rag.on = false; c.hit = null;
      poseLive(c, e, x, y, z, dt);
    }
    function poseLive(c, e, x, y, z, dt) {
      const B = BONE, bn = c.bones, gd = c.guns[e.cur], w = WEAPONS[e.cur], long = gd.long, v = pv;
      const act = e.planting >= 0 || e.defusing >= 0 || (TEST && TEST.charAct) ? 1 : 0;
      c.act = damp(c.act, act, 9, dt);
      // ---- how it is moving, as the eye would judge it
      if (dt > 0) { const ivx = (x - c.lx) / dt, ivz = (z - c.lz) / dt; if (Math.hypot(ivx, ivz) < 12) { c.vx = damp(c.vx, ivx, 14, dt); c.vz = damp(c.vz, ivz, 14, dt); } else { c.vx = c.vz = 0; } c.lx = x; c.lz = z; }
      if (TEST && TEST.charVel) { c.vx = TEST.charVel[0]; c.vz = TEST.charVel[1]; }
      const sp = Math.hypot(c.vx, c.vz), mv = clamp01((sp - 0.15) / 0.5), idle = 1 - mv;
      c.air = damp(c.air, e.ground ? 0 : 1, 14, dt); c.land = damp(c.land, 0, 8, dt);
      const cr = Math.max(e.crouchAmt, c.act * 0.95);
      // ---- which way it faces. Bladed towards the weapon: the left shoulder leads. Moving across its aim it does not
      //      shuffle sideways: the hips turn towards the way it is going (up to about sixty degrees) and it runs, the trunk
      //      wound back to keep the weapon where it was looking. Going backwards it simply backs away.
      const fh = v.fh.set(-Math.sin(e.yaw), 0, -Math.cos(e.yaw)), rh = v.rh.set(Math.cos(e.yaw), 0, -Math.sin(e.yaw));
      { const across = sp > 0.25 ? Math.atan2(c.vx * rh.x + c.vz * rh.z, c.vx * fh.x + c.vz * fh.z) : 0, aa = Math.abs(across);
        c.hipTurn = damp(c.hipTurn, -clamp(across, -1.05, 1.05) * smooth(clamp01((sp - 1.2) / 1.6)) * (1 - smooth(clamp01((aa - 1.6) / 0.6))), 7, dt); }
      const twist = gd.hold.twist * (1 - c.act), yawB = e.yaw - twist * 0.45 + c.hipTurn, yawC = e.yaw - twist;
      const f = c.f.set(-Math.sin(yawB), 0, -Math.cos(yawB)), r = c.r.set(Math.cos(yawB), 0, -Math.sin(yawB));
      const pitch = clamp(e.pitch + (e.slot === mySlot ? e.recY * DEG : 0), -1.35, 1.35);
      const md = v.md; if (sp > 0.25) md.set(c.vx / sp, 0, c.vz / sp); else md.copy(f);
      const vf = c.vx * f.x + c.vz * f.z, vs = c.vx * r.x + c.vz * r.z, sidey = sp > 0.25 ? Math.abs(vs) / sp : 0, backy = sp > 0.25 && vf < 0 ? -vf / sp : 0;
      const run = clamp01((sp - 2.5) / 2.5) * (1 - 0.75 * sidey) * (1 - 0.6 * backy);            // a run is a forward thing: sideways and backwards the steps stay short and low
      // ---- the stride. One step covers `step` metres; each foot is down for `duty` of the two-step cycle, and while it
      //      is down the body passes over it by `reach` metres. A walk has both feet down in turn; a run has neither
      //      down between steps (at full speed one step is 1.85 m, the distance between two footfall sounds).
      const step = Math.max(0.12, (sp <= 2.5 ? 0.45 + 0.16 * sp : lerp(0.85, 1.85, run)) * Math.sqrt(Math.min(1, sp / 0.8)) * (1 - 0.4 * sidey) * (1 - 0.25 * backy) * (1 - 0.3 * cr));
      const duty = Math.min(lerp(0.62, 0.3, run), lerp(0.86, 0.62, cr) * (1 - 0.4 * sidey) * (1 - 0.2 * backy) / (2 * step)), reach = 2 * step * duty, ahead = reach * lerp(lerp(0.42, 0.36, run), 0.6, backy);
      const dph = PI * sp / step, moving = mv >= 0.05;
      if (moving && !c.moving) {                 // setting off: the foot that is further behind goes first
        const F0 = c.feet[0], F1 = c.feet[1], k = (F1.x - x) * md.x + (F1.z - z) * md.z < (F0.x - x) * md.x + (F0.z - z) * md.z ? 1 : 0;
        c.phase = (duty - 0.5 * k) * TAU; c.nudge = 0;
      }
      c.moving = moving;
      if (moving) { c.phase += dph * dt; if (c.nudge) { const q = c.nudge * (1 - Math.exp(-10 * dt)); c.phase += q; c.nudge -= q; } }
      if (TEST && TEST.charPhase !== undefined) c.phase = TEST.charPhase;
      let u0 = c.phase / TAU; u0 -= Math.floor(u0);                 // 0 = the left heel comes down, 0.5 = the right
      // ---- feet. A foot that is down stays exactly where it was put until it is its turn to swing. Going backwards the
      //      whole thing runs the other way round: toes down first, behind, and off the heel in front.
      const cyc = dph > 0.01 ? TAU / dph : 9, bw = backy > 0.5, liftOff = bw ? -0.2 : 0.7 + 0.12 * run, strike = bw ? 0.45 : -0.3 * (1 - run) * (1 - cr) * (1 - sidey);
      for (let k = 0; k < 2; k++) {
        const sx = k ? 1 : -1, F = c.feet[k];
        const wide = sx * (lerp(0.1, 0.085, run) + 0.05 * cr + 0.07 * sidey), stag = ((k ? -0.2 : 0.2) * (long ? 1 : 0.55) + cr * (k ? -0.14 : 0.1)) * (1 - c.act * 0.6);
        let u = u0 + 0.5 * k; u -= Math.floor(u);
        let ax, az, ah, th = 0, fyaw = yawB;                          // the ankle on the ground plan, its height, the foot's tip and heading
        if (!moving) {
          // standing: a foot stays where it is until the body has turned or drifted away from it, then it steps
          const wx = x + r.x * (wide + sx * 0.05) + f.x * stag, wz = z + r.z * (wide + sx * 0.05) + f.z * stag;
          if (!F.st) { F.st = true; F.x = F.cx; F.z = F.cz; F.yaw = F.cyaw; F.t = 0; }                      // caught in the air or mid-stride: it comes down where it is
          if (Math.hypot(wx - F.x, wz - F.z) > 0.9) { F.x = wx; F.z = wz; F.yaw = yawB; F.t = 0; }          // (the body was moved from over it)
          const off = Math.hypot(wx - F.x, wz - F.z), other = c.feet[1 - k]; let lift = 0;
          if (F.t <= 0 && other.t <= 0 && (off > 0.13 || Math.abs(dyawOf(yawB, F.yaw)) > 0.55)) { F.t = 1; F.fx = F.x; F.fz = F.z; F.fyaw = F.yaw; }
          if (F.t > 0) { F.t = Math.max(0, F.t - dt / 0.26); const q = smooth(1 - F.t); F.x = lerp(F.fx, wx, q); F.z = lerp(F.fz, wz, q); F.yaw = F.fyaw + dyawOf(yawB, F.fyaw) * q; lift = Math.sin(q * PI) * 0.06; th = Math.sin(q * PI) * 0.25; }
          ax = F.x; az = F.z; ah = 0.09 + lift; fyaw = F.yaw;
        } else if (u < duty) {
          if (!F.st) { F.st = true; F.x = F.tx; F.z = F.tz; F.yaw = F.tyaw; }                               // it comes down where it was reaching
          const s = u / duty;
          if (Math.hypot(F.x - x, F.z - z) > 1.3) { F.x = x + r.x * wide + md.x * (ahead - reach * s); F.z = z + r.z * wide + md.z * (ahead - reach * s); F.yaw = yawB; }
          // heel first, then flat, then up onto the toes as the body passes over
          th = bw ? (s < 0.35 ? strike * (1 - smooth(s / 0.35)) : liftOff * smooth(clamp01((s - 0.7) / 0.3))) : s < 0.18 ? strike * (1 - s / 0.18) : liftOff * smooth(clamp01((s - 0.5) / 0.5));
          const rk = footRock(th, _rock); fyaw = F.yaw;
          ax = F.x - Math.sin(fyaw) * rk[0]; az = F.z - Math.cos(fyaw) * rk[0]; ah = rk[1];
        } else {
          if (F.st) { F.st = false; F.sx = F.cx; F.sz = F.cz; F.sh = F.ch; F.sth = F.cth; F.syaw = F.yaw; }  // it leaves the ground from where it stood
          const q = (u - duty) / (1 - duty), left = (1 - q) * (1 - duty) * cyc, es = smooth(q);
          // where it will come down: ahead of where the body will be by then
          F.tx = x + c.vx * left + md.x * ahead + r.x * wide; F.tz = z + c.vz * left + md.z * ahead + r.z * wide; F.tyaw = yawB;
          const rk = footRock(strike, _rock);
          ax = lerp(F.sx, F.tx - Math.sin(yawB) * rk[0], es); az = lerp(F.sz, F.tz - Math.cos(yawB) * rk[0], es);
          ah = lerp(F.sh, rk[1], q) + Math.pow(Math.sin(PI * Math.pow(q, 0.8)), 1.2) * (0.05 + 0.3 * run * (1 - cr));
          th = lerp(F.sth, strike, smooth(clamp01(q * 1.3))) + Math.sin(PI * q) * 0.08 * run; fyaw = F.syaw + dyawOf(yawB, F.syaw) * es;
        }
        // off the ground the legs are drawn up, one ahead of the other
        if (c.air > 0.01) {
          const qa = c.air, bx = x + r.x * wide + md.x * (k ? -0.16 : 0.14), bz = z + r.z * wide + md.z * (k ? -0.16 : 0.14);
          ax = lerp(ax, bx, qa); az = lerp(az, bz, qa); ah = lerp(ah, k ? 0.26 : 0.18, qa); th = lerp(th, 0.45, qa); fyaw = fyaw + dyawOf(yawB, fyaw) * qa;
          if (qa > 0.5) { F.st = false; F.sx = ax; F.sz = az; F.sh = ah; F.sth = th; F.syaw = fyaw; F.tx = x + r.x * wide + md.x * (k ? -0.1 : 0.12); F.tz = z + r.z * wide + md.z * (k ? -0.1 : 0.12); F.tyaw = yawB; }
        }
        F.cx = ax; F.cz = az; F.ch = ah; F.cth = th; F.cyaw = fyaw;
      }
      // ---- pelvis. Walking it rides highest over the standing leg; running it is lowest there and thrown up between
      //      steps. It shifts towards the standing foot, and turns to carry the swinging leg forward.
      c.kick = damp(c.kick, 0, 16, dt);
      const over = Math.cos(2 * TAU * (u0 - duty / 2)), ground = 1 - c.air;                      // 1 = square over a standing foot
      const bob = mv * ground * (lerp(0.018, -0.04, run) * over - lerp(0.02, 0.008, run)), sway = -Math.sin(TAU * u0) * 0.022 * mv * (1 - 0.6 * run);
      const pYaw = -Math.cos(TAU * u0) * (0.08 + 0.08 * run) * mv * (1 - sidey), pRoll = Math.sin(TAU * u0) * 0.05 * mv * ground;
      const breath = Math.sin(simTime * 1.6 + e.slot * 2.1) * 0.004, shift = Math.sin(simTime * 0.43 + e.slot) * 0.012 * idle * (1 - cr);
      // (crouched and still it kneels; crouched and moving it goes in a half crouch with the chest low)
      const standH = 0.9 - cr * lerp(0.38, 0.22, mv) + bob + c.air * 0.03 - c.land * 0.13;
      const P = c.P.set(x, y + standH, z).addScaledVector(r, sway + shift).addScaledVector(f, -0.04 - cr * 0.12 + c.act * 0.16);
      // (and never further from a foot than a leg is long: it sinks rather than drag a planted foot)
      if (c.air < 0.5) for (let k = 0; k < 2; k++) { const F = c.feet[k], sx = k ? 1 : -1, dh = Math.hypot(F.cx - P.x - r.x * sx * 0.095, F.cz - P.z - r.z * sx * 0.095); P.y = Math.min(P.y, y + F.ch + 0.02 + Math.sqrt(Math.max(0.69 - dh * dh, 0.04))); }
      // The trunk is pitched towards the target from the hips up: the weight is forward, over the leading knee. More with
      // the stride and the crouch; with the aim it follows a little.
      c.lean = damp(c.lean, clamp(vf, -3, 6) * 0.028, 8, dt);
      const flinch = Math.exp(-e.hurtT * 11) * (1 - Math.exp(-e.hurtT * 60));            // hit: the trunk is knocked back for a moment and the head goes with it
      const leanA = (long ? 0.24 : 0.16) + cr * lerp(0.28, 0.5, mv) + c.lean - pitch * 0.28 + c.act * 0.25 + c.land * 0.2 - flinch * 0.42;
      const tf = v.tf.copy(f).applyAxisAngle(UP, pYaw);
      const Xp = v.Xp, Yp = v.Yp, Zp = v.Zp;
      leanFrame(UP, tf, leanA * 0.5, Yp, Zp); Xp.crossVectors(Yp, Zp).addScaledVector(Yp, -pRoll).normalize(); Yp.crossVectors(Zp, Xp);
      setBone(bn[B.root], v.rootO.set(x, y, z), r, UP, v.back.copy(f).multiplyScalar(-1));
      setBone(bn[B.pelvis], P, Xp, Yp, Zp);
      // the small of the back takes half the turn between hips and shoulders
      const wind = (yawC - yawB) - pYaw * 2.3, ts = v.ts.copy(tf).applyAxisAngle(UP, wind * 0.5);
      const Xs = v.Xs, Ys = v.Ys, Zs = v.Zs; leanFrame(UP, ts, leanA, Ys, Zs); Xs.crossVectors(Ys, Zs);
      const spineO = v.spineO.copy(P).addScaledVector(Yp, 0.08); setBone(bn[B.spine], spineO, Xs, Ys, Zs);
      // chest: turned against the hips as they swing (the shoulders dip against them too), and away from the aim to bring
      // the weapon's shoulder back
      const rl = e.reloadT > 0 ? 1 - e.reloadT / w.reload : -1, tilt = rl >= 0 ? track([[0, 0], [0.12, 1], [0.75, 1], [0.9, 0]], rl) : 0;
      c.ready = damp(c.ready, sp > 3.4 && vf > 0.85 * sp && simTime - (c.shotAt || -9) > 0.8 && rl < 0 ? 1 : 0, 7, dt);      // lowered only in a flat run ahead
      const up = (1 - c.ready) * (1 - tilt * 0.85) * (1 - c.act);              // 1: the weapon is at the eye
      const fc = v.fc.copy(tf).applyAxisAngle(UP, wind), rc = v.rc, Yc = v.Yc, Zc = v.Zc;
      leanFrame(UP, fc, leanA + 0.08 + 0.06 * up + cr * 0.06 - pitch * 0.22, Yc, Zc); rc.crossVectors(Yc, Zc).addScaledVector(Yc, Math.sin(TAU * u0) * 0.05 * mv * ground).normalize(); Yc.crossVectors(Zc, rc);
      const chestO = v.chestO.copy(spineO).addScaledVector(Ys, 0.2 + breath); setBone(bn[B.chest], chestO, rc, Yc, Zc);
      // head: on the aim whatever the body does. With a long weapon at the eye it comes forward and down onto the stock
      // and lies over towards it.
      const Xh = v.Xh, Yh = v.Yh, Zh = v.Zh, cheek = long ? up : 0;
      leanFrame(UP, fh, 0.05 + 0.16 * cheek - pitch * 0.9 + c.act * 0.4 - flinch * 0.5 + Math.cos(2 * TAU * u0) * 0.022 * mv, Yh, Zh); Xh.crossVectors(Yh, Zh);
      if (cheek) { Yh.addScaledVector(Xh, 0.17 * cheek).normalize(); Xh.crossVectors(Yh, Zh); }
      const headO = v.headO.copy(chestO).addScaledVector(Yc, 0.28 - 0.025 * cheek).addScaledVector(rh, 0.05 * cheek).addScaledVector(fh, 0.03 * cheek); setBone(bn[B.head], headO, Xh, Yh, Zh);
      const eye = v.eye.copy(headO).addScaledVector(Xh, 0.03).addScaledVector(Yh, 0.125).addScaledVector(Zh, -0.085);          // the eye that sights
      // ---- the weapon. It points where its owner looks (never quite still: it drifts a little about the aim, and swings
      //      with the stride), lowered on the run and tipped for a reload.
      const drift = idle * 0.011, swing = mv * (0.3 + 0.7 * c.ready), ga = e.yaw + Math.sin(simTime * 0.61 + e.slot * 2.3) * drift + Math.sin(TAU * u0) * 0.035 * swing;
      const gp = pitch + tilt * 0.3 - c.kick * 0.02 - c.ready * 0.45 + Math.sin(simTime * 0.83 + e.slot * 1.7) * drift + Math.cos(2 * TAU * u0) * 0.02 * swing, cp = Math.cos(gp), a = c.a.set(-Math.sin(ga) * cp, Math.sin(gp), -Math.cos(ga) * cp);
      const Zg = c.Zg.copy(a).multiplyScalar(-1), Xg = c.Xg.copy(rh).applyAxisAngle(a, -tilt * 0.5), Yg = c.Yg.crossVectors(Zg, Xg).normalize(); Xg.crossVectors(Yg, Zg);
      // Lowered or put aside, its butt keeps a place on the chest and it swings about that. On the aim it is laid so that
      // its sights are at the eye: a long weapon with its butt drawn back into the shoulder, a pistol held out before it.
      const H = gd.hold.butt, bt = gd.butt, gunO = c.gunO.copy(chestO).addScaledVector(rc, H[0]).addScaledVector(Yc, H[1] - tilt * 0.04 - c.ready * 0.06 + Math.sin(2 * TAU * u0 + 0.6) * 0.01 * swing)
        .addScaledVector(fc, H[2]).addScaledVector(Zg, -bt.z).addScaledVector(Yg, -bt.y);
      if (up > 0.001) {
        const at = v.low.copy(eye).addScaledVector(Yg, -gd.hold.sight);
        if (long) { const pk = v.tmp.copy(chestO).addScaledVector(rc, 0.13).addScaledVector(Yc, 0.17).addScaledVector(fc, 0.1).sub(eye); at.addScaledVector(Zg, pk.dot(Zg) - bt.z); }
        else at.addScaledVector(Zg, -0.5);
        gunO.lerp(at, up);
      }
      gunO.addScaledVector(Zg, c.kick * 0.02);
      const gs = (q, out) => out.copy(gunO).addScaledVector(Xg, q.x).addScaledVector(Yg, q.y).addScaledVector(Zg, q.z);
      const gv = (q, out) => out.set(0, 0, 0).addScaledVector(Xg, q.x).addScaledVector(Yg, q.y).addScaledVector(Zg, q.z);
      const hold = 1 - c.act;
      // ---- arms: wrists where the hands sit on the weapon, elbows down and out
      for (let k = 0; k < 2; k++) {
        const sx = k ? 1 : -1, A = k ? B.armR : B.armL, hp = k ? gd.right : gd.left;
        const S = v.S.copy(chestO).addScaledVector(rc, sx * 0.205).addScaledVector(Yc, 0.2 + (k ? 0.02 * cheek : 0)).addScaledVector(fc, (long ? (k ? 0.02 : 0.035) : 0.03) * up), W = gs(hp.pos, v.W);      // the shoulders are rolled round the weapon
        if (!k && rl >= 0) { const tm = track([[0.06, 0], [0.2, 1], [0.7, 1], [0.86, 0]], rl), dip = track([[0.26, 0], [0.4, 1], [0.5, 1], [0.64, 0]], rl); W.lerp(gs(gd.mag.pos, v.tmp), tm).addScaledVector(UP, -0.24 * dip).addScaledVector(rc, -0.08 * dip); }
        // Hands that are not on the weapon are down at the charge.
        if (hold < 0.999) W.lerp(v.rest.set(x, y + 0.2, z).addScaledVector(f, 0.42).addScaledVector(r, sx * 0.09), 1 - hold);
        const pole = v.pole.set(0, -1, 0).addScaledVector(rc, sx * (k ? 0.75 : 0.35)).addScaledVector(fc, k ? -0.3 : 0.1), E = v.E;
        ik2(S, W, L_ARM, L_FORE, pole, E);
        const X = v.X, Y = v.Y, Z = v.Z, d = v.d;
        limbFrame(d.subVectors(E, S).normalize(), Zg, X, Y, Z); setBone(bn[A], S, X, Y, Z);
        limbFrame(d.subVectors(W, E).normalize(), Zg, X, Y, Z); setBone(bn[A + 1], E, X, Y, Z);
        setBone(bn[A + 2], W, X, Y, Z);
        // The gloved hand: on the weapon it lies exactly as its grip was solved (going to the magazine, it turns to that
        // grip on the way); let go, it follows the forearm, half open.
        const h = c.hands[k];
        if (hold > 0.5) {
          const g0 = k ? gd.gr : gd.gl, tm = !k && rl >= 0 ? track([[0.06, 0], [0.2, 1], [0.7, 1], [0.86, 0]], rl) : 0;
          if (tm > 0) { handOnGun(h, !k, _hq.copy(g0.q).slerp(gd.gm.q, tm), Xg, Yg, Zg); for (let i = 0; i < 20; i++) _hp[i] = lerp(g0.pose[i], gd.gm.pose[i], tm) * (1 - Math.sin(tm * PI) * 0.3); setHand(h, W, E, _hp); }
          else { handOnGun(h, !k, g0.q, Xg, Yg, Zg); setHand(h, W, E, g0.pose); }
        } else { handOnArm(h, !k, X, Y, Z); setHand(h, W, E, LOOSE); }
      }
      // ---- legs: each from its hip to the ankle worked out above, knee forward
      const back = v.back;
      for (let k = 0; k < 2; k++) {
        const sx = k ? 1 : -1, T = k ? B.thighR : B.thighL, F = c.feet[k], fyaw = F.cyaw;
        const ff = v.ff.set(-Math.sin(fyaw), 0, -Math.cos(fyaw)), fr = v.fr.set(Math.cos(fyaw), 0, -Math.sin(fyaw));
        const ankle = v.ankle.set(F.cx, y + F.ch, F.cz), hip = v.hip.copy(P).addScaledVector(Xp, sx * 0.095).addScaledVector(Yp, -0.02), K = v.K;
        const pole = v.pole.copy(f).addScaledVector(r, sx * lerp(0.22 - 0.14 * cr, 0.02 + 0.2 * sidey, mv)).addScaledVector(UP, 0.15);      // knees a little out standing, straight ahead in a stride
        ik2(hip, ankle, L_THIGH, L_SHIN, pole, K);
        const X = v.X, Y = v.Y, Z = v.Z, d = v.d;
        limbFrame(d.subVectors(K, hip).normalize(), back, X, Y, Z); setBone(bn[T], hip, X, Y, Z);
        limbFrame(d.subVectors(ankle, K).normalize(), back, X, Y, Z); setBone(bn[T + 1], K, X, Y, Z);
        leanFrame(UP, ff, F.cth, Y, Z); setBone(bn[T + 2], ankle, fr, Y, Z);
      }
      c.skeleton.update();
      // ---- the weapon itself, and where its muzzle is for the flash and the tracer
      c.gun.matrix.makeBasis(Xg, Yg, Zg).setPosition(gunO); c.gun.matrixWorldNeedsUpdate = true;
      gs(v.tmp.set(gd.muzzle[0], gd.muzzle[1], gd.muzzle[2]), c.muzzle);
    }

    /* ---- Going down. A body that is hit stops being posed and becomes eighteen points joined by rods: hips, the small
     * of the back, shoulders, head, elbows, hands, knees, ankles and toes, and two for the weapon it lets go of. They
     * start where the living pose had them, moving as the body was moving and shoved by whatever killed it, and
     * then simply fall: the rods keep their lengths, the waist and the neck bend only so far, knees fold only
     * forwards, nothing passes through the ground, a wall, or the body's own trunk. When it has come to rest it is left
     * alone. The skeleton is read back off the points. ---- */
    const RAG = (() => {
      const N = 18, HIPL = 0, HIPR = 1, SPN = 2, SHL = 3, SHR = 4, HEAD = 5, ELL = 6, HNL = 7, ELR = 8, HNR = 9, KNL = 10, FTL = 11, KNR = 12, FTR = 13, TOL = 14, TOR = 15, GA = 16, GZ = 17, H = 1 / 120;
      const bind = [[-0.095, 0.93, 0], [0.095, 0.93, 0], [0, 1.13, 0], [-0.205, 1.43, 0], [0.205, 1.43, 0], [0, 1.62, 0], [-0.205, 1.14, 0], [-0.205, 0.87, 0], [0.205, 1.14, 0], [0.205, 0.87, 0],
        [-0.095, 0.5, 0], [-0.095, 0.09, 0], [0.095, 0.5, 0], [0.095, 0.09, 0], [-0.095, 0.02, -0.18], [0.095, 0.02, -0.18]];
      const rad = [0.1, 0.1, 0.115, 0.09, 0.09, 0.11, 0.05, 0.045, 0.05, 0.045, 0.06, 0.075, 0.06, 0.075, 0.03, 0.03, 0.03, 0.02];
      const inv = [0.5, 0.5, 0.4, 0.6, 0.6, 0.8, 1.2, 1.5, 1.2, 1.5, 1, 1.2, 1, 1.2, 1.5, 1.5, 1.4, 1.4];      // one over the weight each point carries
      const bd = (i, j) => Math.hypot(bind[i][0] - bind[j][0], bind[i][1] - bind[j][1], bind[i][2] - bind[j][2]);
      const rods = [], rod = (i, j, lo, hi) => rods.push([i, j, bd(i, j) * (lo || 1), bd(i, j) * (hi || 1)]);      // [i, j, shortest, longest]
      rod(HIPL, HIPR); rod(HIPL, SPN); rod(HIPR, SPN); rod(SHL, SHR); rod(SHL, SPN); rod(SHR, SPN);
      rod(HIPL, SHL, 0.74, 1.08); rod(HIPR, SHR, 0.74, 1.08); rod(HIPL, SHR, 0.8, 1.06); rod(HIPR, SHL, 0.8, 1.06);      // the waist bends and turns, so far
      rod(SHL, HEAD); rod(SHR, HEAD); rod(SPN, HEAD, 0.9, 1);
      rod(SHL, ELL); rod(ELL, HNL); rod(SHR, ELR); rod(ELR, HNR); rod(HIPL, KNL); rod(KNL, FTL); rod(HIPR, KNR); rod(KNR, FTR); rod(FTL, TOL); rod(FTR, TOR);
      rod(KNL, TOL, 0.86, 1.2); rod(KNR, TOR, 0.86, 1.2);                                                                  // the ankle
      // what may not pass through what: [i, j, nearest]
      const apart = [[HNL, HIPL, 0.14], [HNL, HIPR, 0.14], [HNR, HIPL, 0.14], [HNR, HIPR, 0.14], [HNL, SPN, 0.17], [HNR, SPN, 0.17], [HNL, SHR, 0.2], [HNR, SHL, 0.2], [ELL, SPN, 0.17], [ELR, SPN, 0.17],
        [ELL, HIPL, 0.13], [ELR, HIPR, 0.13], [KNL, KNR, 0.17], [FTL, FTR, 0.15], [KNL, FTR, 0.14], [KNR, FTL, 0.14], [HNL, HEAD, 0.17], [HNR, HEAD, 0.17], [KNL, SHL, 0.3], [KNR, SHR, 0.3],
        [KNL, HEAD, 0.32], [KNR, HEAD, 0.32], [SHL, HNL, 0.16], [SHR, HNR, 0.16], [HIPL, FTL, 0.3], [HIPR, FTR, 0.3], [HNL, HNR, 0.09], [TOL, TOR, 0.08], [FTL, HIPR, 0.2], [FTR, HIPL, 0.2]];
      const a = V3(), b = V3(), n = V3(), nf = V3(), q = V3(), m = V3(), TIP = [FTL, FTR, HNL, HNR, KNL, KNR, ELL, ELR];
      const get = (P, i, out) => out.set(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]);
      const add = (P, i, d, k) => { P[i * 3] += d.x * k; P[i * 3 + 1] += d.y * k; P[i * 3 + 2] += d.z * k; };
      const make = () => ({ on: false, sleep: false, propped: false, quiet: 0, still: 0, calm: 1, acc: 0, t: 0, gunL: 0.5, tipX: 1, tipZ: 0, P: new Float32Array(N * 3), Q: new Float32Array(N * 3), gy: new Float32Array(N) });

      // The body is hit: take its points from the skeleton as it stands, and give them their first speeds.
      function start(c, e) {
        const R = c.rag, P = R.P, Q = R.Q, bn = c.bones, B = BONE;
        const put = (i, mtx, lx, ly, lz) => { const el = mtx.elements; P[i * 3] = el[12] + el[0] * lx + el[4] * ly + el[8] * lz; P[i * 3 + 1] = el[13] + el[1] * lx + el[5] * ly + el[9] * lz; P[i * 3 + 2] = el[14] + el[2] * lx + el[6] * ly + el[10] * lz; };
        put(HIPL, bn[B.thighL].matrixWorld, 0, 0, 0); put(HIPR, bn[B.thighR].matrixWorld, 0, 0, 0); put(SPN, bn[B.chest].matrixWorld, 0, -0.1, 0);
        put(SHL, bn[B.armL].matrixWorld, 0, 0, 0); put(SHR, bn[B.armR].matrixWorld, 0, 0, 0); put(HEAD, bn[B.head].matrixWorld, 0, 0.11, 0);
        put(ELL, bn[B.foreL].matrixWorld, 0, 0, 0); put(HNL, bn[B.handL].matrixWorld, 0, 0, 0); put(ELR, bn[B.foreR].matrixWorld, 0, 0, 0); put(HNR, bn[B.handR].matrixWorld, 0, 0, 0);
        put(KNL, bn[B.shinL].matrixWorld, 0, 0, 0); put(FTL, bn[B.footL].matrixWorld, 0, 0, 0); put(TOL, bn[B.footL].matrixWorld, 0, -0.07, -0.18);
        put(KNR, bn[B.shinR].matrixWorld, 0, 0, 0); put(FTR, bn[B.footR].matrixWorld, 0, 0, 0); put(TOR, bn[B.footR].matrixWorld, 0, -0.07, -0.18);
        const gd = c.guns[e.cur]; put(GA, c.gun.matrix, 0, 0, gd.butt.z); put(GZ, c.gun.matrix, 0, 0, gd.muzzle[2]); R.gunL = gd.butt.z - gd.muzzle[2];
        // Which way it is thrown: away from whoever fired, or from the charge. A shot knocks the chest or the head back
        // hard and the hips hardly at all, so the trunk goes over; the legs give way at once, one before the other; the
        // arms go with their shoulders and drop; and the weapon leaves the hands, turning. No two go down alike.
        const hit = c.hit || {}, k = hit.by >= 0 ? ents[hit.by] : null, bomb = !k && G.bomb && G.bomb.st !== "carried" && hit.by !== undefined, rnd = Math.random;
        let dx = -c.f.x, dz = -c.f.z, J = 3, up = 0.2;
        if (k) { dx = e.x - k.x; dz = e.z - k.z; J = hit.w === "longbow" ? 5 : hit.w === "hammer" ? 3.8 : hit.w === "kestrel" || hit.w === "halberd" ? 3.2 : 2.6; }
        else if (bomb) { dx = e.x - G.bomb.x; dz = e.z - G.bomb.z; }
        else if (hit.from) { dx = e.x - hit.from[0]; dz = e.z - hit.from[1]; }                         // (look-dev: a shot from a given place)
        const dl = Math.hypot(dx, dz) || 1; dx /= dl; dz /= dl;
        if (bomb) { J = 9 / (1 + dl * 0.45); up = J * 0.6; }                                              // the nearer the charge, the further it is thrown
        else { const ja = (rnd() - 0.5) * 0.7, cs = Math.cos(ja), sn = Math.sin(ja), tx = dx * cs - dz * sn; dz = dx * sn + dz * cs; dx = tx; J *= 0.85 + rnd() * 0.35; }
        const side = rnd() < 0.5 ? -1 : 1, sw = 0.3 + rnd() * 0.6, gs = rnd() < 0.5 ? -1 : 1;           // it turns as it goes, one way or the other
        const share = hit.hs ? [0.2, 0.2, 0.45, 0.75, 0.75, 1.9] : [0.4, 0.4, 1.05, 1, 1, 0.7];
        const drop = bomb ? 0 : 0.9 + rnd() * 0.7, buckle = [0.4 + rnd() * 1.4, 0.4 + rnd() * 1.4], fx = c.f.x, fz = c.f.z;
        const turn = (i) => i === SHL || i === ELL || i === HNL ? 1 + side * sw : i === SHR || i === ELR || i === HNR ? 1 - side * sw : 1;
        // (the skeleton as it stood may sit a little outside what the joints allow: it is eased in before anything moves,
        // so that the correction is not taken for a kick)
        Q.set(P); R.calm = 1; R.gunL = gd.butt.z - gd.muzzle[2]; solve(R); solve(R); Q.set(P);
        for (let i = 0; i < N; i++) {
          let vx = c.vx, vy = 0, vz = c.vz;
          if (bomb) { const s = i < 6 ? share[i] : 0.8; vx += dx * J * s; vz += dz * J * s; vy += up * s; }
          else if (i < 6) { const s = share[i] * J * turn(i); vx += dx * s; vz += dz * s; vy += up * share[i] - drop * (i < 2 ? 1 : i === SPN ? 0.7 : 0.4); }
          else if (i >= ELL && i <= HNR) { const s = share[i < ELR ? SHL : SHR] * J * 0.75 * turn(i), hand = i === HNL || i === HNR ? 1 : 0.5; vx += dx * s + (rnd() - 0.5) * 1.4 * hand; vz += dz * s + (rnd() - 0.5) * 1.4 * hand; vy -= (0.5 + rnd() * 1.3) * hand + drop * 0.4; }
          else if (i === KNL || i === KNR) { const b = buckle[i === KNL ? 0 : 1]; vx += fx * b + dx * J * 0.25; vz += fz * b + dz * J * 0.25; vy -= drop * 0.5; }
          if (i >= GA) {                                                   // the weapon: tossed aside and set spinning
            const end = i === GA ? 1 : -1, sp = (1 + rnd() * 1.6) * Math.min(1, R.gunL / 0.7);
            vx = c.vx + dx * J * 0.3 - dz * gs * (0.8 + rnd()) - dz * end * sp; vz = c.vz + dz * J * 0.3 + dx * gs * (0.8 + rnd()) + dx * end * sp; vy = 0.2 + rnd() * 0.8 - end * (rnd() * 1.6) * Math.min(1, R.gunL / 0.7);
          }
          Q[i * 3] = P[i * 3] - vx * H; Q[i * 3 + 1] = P[i * 3 + 1] - vy * H; Q[i * 3 + 2] = P[i * 3 + 2] - vz * H;
        }
        const ta = rnd() * TAU; R.tipX = Math.cos(ta); R.tipZ = Math.sin(ta); R.gy.fill(-99);
        R.on = true; R.sleep = false; R.propped = false; R.quiet = 0; R.still = 0; R.calm = 1; R.acc = 0; R.t = 0;
      }
      // Keep two points between two distances, sharing the correction by their weights.
      function hold(P, i, j, lo, hi) {
        const o = i * 3, p = j * 3, x = P[p] - P[o], y = P[p + 1] - P[o + 1], z = P[p + 2] - P[o + 2], d = Math.hypot(x, y, z) || 1e-6, want = d < lo ? lo : d > hi ? hi : d;
        if (want === d) return;
        const k = (d - want) / d / (inv[i] + inv[j]), ki = k * inv[i], kj = k * inv[j];
        P[o] += x * ki; P[o + 1] += y * ki; P[o + 2] += z * ki; P[p] -= x * kj; P[p + 1] -= y * kj; P[p + 2] -= z * kj;
      }
      // A joint at B between the bones B-A and B-C has turned too far: turn C back towards d by `far` metres and A the
      // other way about the same axis, so that the pair of turns leaves the body as a whole neither pushed nor spun.
      const uA = V3(), uC = V3(), tC = V3(), ax = V3(), tA = V3();
      function hinge(P, iA, iB, iC, d, far) {
        get(P, iB, m); get(P, iC, uC).sub(m); const lc = uC.length() || 1e-3; uC.multiplyScalar(1 / lc);
        tC.copy(d).addScaledVector(uC, -d.dot(uC)); const tl = tC.length(); if (tl < 0.05) return; tC.multiplyScalar(1 / tl);
        get(P, iA, uA).sub(m); const la = uA.length() || 1e-3; uA.multiplyScalar(1 / la);
        ax.crossVectors(uC, tC); tA.crossVectors(ax, uA);
        const F = far / (inv[iC] + inv[iB]), G = F * lc / la;
        add(P, iC, tC, F * inv[iC]); add(P, iB, tC, -F * inv[iB]); add(P, iA, tA, -G * inv[iA]); add(P, iB, tA, G * inv[iB]);
      }
      // Ground and walls for one point. What touches the ground is held by it, and nothing rebounds. Along the ground
      // it slides against friction (reckoned once a step, on the last pass): slowed by a fixed amount, and a point that is
      // barely moving sticks where it is. A foot under a knee that is still propped in the air is not held at all.
      function touch(R, i, last) {
        const P = R.P, Q = R.Q, o = i * 3, r = rad[i]; let px = P[o], py = P[o + 1], pz = P[o + 2];
        const gy = floorAt(px, pz, py - r - STEP_H + 0.1, 0.02).y; R.gy[i] = gy;
        if (py < gy + r) {
          P[o + 1] = Q[o + 1] = py = gy + r;
          if (last) {
            const sx = px - Q[o], sz = pz - Q[o + 2], sl = Math.hypot(sx, sz), kn = i === FTL || i === TOL ? KNL : i === FTR || i === TOR ? KNR : -1;
            if (kn >= 0 && R.calm < 0.006 && P[kn * 3 + 1] - R.gy[kn] > 0.3) { /* slides freely */ }
            else if (sl < 0.0016) { P[o] = px = Q[o]; P[o + 2] = pz = Q[o + 2]; }
            else { const f = Math.min(1, 0.00075 / sl); Q[o] += sx * f; Q[o + 2] += sz * f; }
          }
        }
        const list = cgrid(px - r, pz - r, px + r, pz + r);
        for (let k = 0; k < list.length; k++) {
          const w = list[k]; if (w.y1 < py - r + 0.1 || w.y0 > py + r || px + r <= w.x0 || px - r >= w.x1 || pz + r <= w.z0 || pz - r >= w.z1) continue;
          const x0 = px + r - w.x0, x1 = w.x1 - (px - r), z0 = pz + r - w.z0, z1 = w.z1 - (pz - r), least = Math.min(x0, x1, z0, z1);
          if (least === x0) px -= x0; else if (least === x1) px += x1; else if (least === z0) pz -= z0; else pz += z1;
          if (least === x0 || least === x1) P[o] = Q[o] = px; else P[o + 2] = Q[o + 2] = pz;
        }
      }
      function sub(R) {
        // Once it is nearly still, what movement is left along the ground or upwards is soaked up: no twitching. What is
        // still falling falls freely, and nothing is soaked up while a limb is propped in the air.
        const P = R.P, Q = R.Q, keep = R.calm < 0.0025 && !R.propped ? (R.still > 60 ? 0.7 : 0.9) : 0.9985;
        R.t += H;
        for (let i = 0; i < N * 3; i += 3) {
          const dy = P[i + 1] - Q[i + 1], vx = (P[i] - Q[i]) * keep, vy = dy * (dy > 0 ? keep : 0.9985) - 9.81 * H * H, vz = (P[i + 2] - Q[i + 2]) * keep;
          Q[i] = P[i]; Q[i + 1] = P[i + 1]; Q[i + 2] = P[i + 2]; P[i] += vx; P[i + 1] += vy; P[i + 2] += vz;
        }
        solve(R);
        // Nothing stays balanced on end: a hand, a foot, a knee or an elbow left propped in the air once the body has
        // gone quiet is tipped over, and the body is not left alone until it is down.
        let propped = false;
        if (R.calm < 0.006 && R.t < 5) for (let k = 0; k < 8; k++) {
          const i = TIP[k], h = P[i * 3 + 1] - R.gy[i] - rad[i]; if (h < (i === KNL || i === KNR ? 0.3 : 0.2)) continue;
          propped = true; P[i * 3] += R.tipX * 0.00008; P[i * 3 + 2] += R.tipZ * 0.00008;
        }
        R.propped = propped;
        // nothing has moved more than a few millimetres a second for a third of a second: it is left as it lies
        let moved = 0; for (let i = 0; i < N * 3; i++) moved = Math.max(moved, Math.abs(P[i] - Q[i]));
        R.calm = moved; if (moved < 0.00035 && !propped) { if (++R.quiet > 40) R.sleep = true; } else R.quiet = 0;
        // (and one that has done no more than shift a millimetre at a time for a second and a half is left too)
        if (moved < 0.0025 && !propped) { if (++R.still > 180) R.sleep = true; } else R.still = 0;
        if (R.t > 4.5) R.sleep = true;
      }
      // The joints, the limits and the ground, several times over.
      function solve(R) {
        const P = R.P, Q = R.Q;
        for (let it = 0; it < 6; it++) {
          for (let k = 0; k < rods.length; k++) { const c = rods[k]; hold(P, c[0], c[1], c[2], c[3]); }
          hold(P, GA, GZ, R.gunL, R.gunL);
          for (let k = 0; k < apart.length; k++) { const c = apart[k]; hold(P, c[0], c[1], c[2], 99); }
          // which way the trunk faces, from the triangle of the hips and the small of the back
          get(P, HIPL, a); get(P, HIPR, b); get(P, SPN, q); m.addVectors(a, b).multiplyScalar(0.5); n.subVectors(b, a).cross(q.sub(m)).normalize();     // n = the trunk's back
          // knees fold forwards only, a thigh goes back only a little way, toes do not point backwards
          nf.copy(n).multiplyScalar(-1);
          for (let s = 0; s < 2; s++) {
            const hp = s ? HIPR : HIPL, kn = s ? KNR : KNL, ft = s ? FTR : FTL, to = s ? TOR : TOL;
            get(P, hp, a); get(P, ft, b); get(P, kn, q); const bend = q.sub(a.add(b).multiplyScalar(0.5)).dot(n);
            if (bend > -0.02) { const k = (bend + 0.02) * 0.5 / (inv[kn] + (inv[hp] + inv[ft]) * 0.5); add(P, kn, n, -k * inv[kn]); add(P, hp, n, k * inv[hp] * 0.5); add(P, ft, n, k * inv[ft] * 0.5); }
            get(P, hp, a); get(P, kn, q); const behind = q.sub(a).dot(n); if (behind > 0.2) hinge(P, SPN, hp, kn, nf, (behind - 0.2) * 0.6);
            get(P, ft, a); get(P, to, q); const toe = q.sub(a).dot(n); if (toe > 0.04) hinge(P, kn, ft, to, nf, (toe - 0.04) * 0.6);
          }
          // the back arches only a little, and the shoulders turn only so far against the hips
          for (let s = 0; s < 2; s++) { const sh = s ? SHR : SHL; get(P, sh, a); get(P, SPN, q); const arch = a.sub(q).dot(n); if (arch > 0.09) hinge(P, s ? HIPR : HIPL, SPN, sh, nf, (arch - 0.09) * 0.6); }
          get(P, HIPL, a); get(P, HIPR, b); b.sub(a).normalize(); get(P, SHL, a); get(P, SHR, q); q.sub(a).normalize();
          const tw = b.dot(q); if (tw < 0.6) { const k = (0.6 - tw) * 0.06; add(P, SHR, b, k); add(P, SHL, b, -k); add(P, HIPR, q, k * 0.6); add(P, HIPL, q, -k * 0.6); }
          if (it > 2) for (let i = 0; i < N; i++) touch(R, i, it === 5);
        }
      }
      function step(c, dt) { const R = c.rag; if (R.sleep) return; R.acc = Math.min(R.acc + dt, 0.05); while (R.acc >= H) { R.acc -= H; sub(R); if (R.sleep) break; } }
      // The skeleton, read back off the points.
      function pose(c) {
        const P = c.rag.P, bn = c.bones, B = BONE, v = pv, t = _t;
        const hl = get(P, HIPL, t[0]), hr = get(P, HIPR, t[1]), sp = get(P, SPN, t[2]), sl = get(P, SHL, t[3]), sr = get(P, SHR, t[4]), hd = get(P, HEAD, t[5]);
        const Xp = v.Xp.subVectors(hr, hl).normalize(), hm = t[6].addVectors(hl, hr).multiplyScalar(0.5), Yp = v.Yp.subVectors(sp, hm); Yp.addScaledVector(Xp, -Yp.dot(Xp)).normalize(); const Zp = v.Zp.crossVectors(Xp, Yp);
        setBone(bn[B.root], t[7].copy(hm), Xp, Yp, Zp); setBone(bn[B.pelvis], t[7].copy(hm).addScaledVector(Yp, 0.02), Xp, Yp, Zp); setBone(bn[B.spine], t[7].copy(hm).addScaledVector(Yp, 0.1), Xp, Yp, Zp);
        const Xc = v.rc.subVectors(sr, sl).normalize(), sm = t[8].addVectors(sl, sr).multiplyScalar(0.5), Yc = v.Yc.subVectors(sm, sp); Yc.addScaledVector(Xc, -Yc.dot(Xc)).normalize(); const Zc = v.Zc.crossVectors(Xc, Yc);
        const chestO = v.chestO.copy(sp).addScaledVector(Yc, 0.1); setBone(bn[B.chest], chestO, Xc, Yc, Zc);
        const headO = v.headO.copy(chestO).addScaledVector(Yc, 0.28), Yh = v.Yh.subVectors(hd, headO).normalize(), Xh = v.Xh.copy(Xc).addScaledVector(Yh, -Xc.dot(Yh)).normalize(), Zh = v.Zh.crossVectors(Xh, Yh);
        setBone(bn[B.head], headO, Xh, Yh, Zh);
        // a limb of two bones from A through J to E: its back is the way its joint sticks out (or `ref`, when it is straight)
        const X = v.X, Y = v.Y, Z = v.Z, d = v.d, zr = v.pole;
        const frame = (from, to, alt) => { Y.subVectors(from, to).normalize(); Z.copy(zr).addScaledVector(Y, -zr.dot(Y)); if (Z.lengthSq() < 0.01) Z.copy(alt).addScaledVector(Y, -alt.dot(Y)); Z.normalize(); X.crossVectors(Y, Z); };
        const limb = (b0, iA, iJ, iE, ref, alt, sign) => {
          const A = get(P, iA, t[9]), J = get(P, iJ, t[10]), E = get(P, iE, t[11]);
          zr.copy(J).addScaledVector(A, -0.5).addScaledVector(E, -0.5).multiplyScalar(sign); if (zr.lengthSq() < 0.0009) zr.copy(ref); else zr.normalize();
          frame(A, J, alt); setBone(bn[b0], A, X, Y, Z); frame(J, E, alt); setBone(bn[b0 + 1], J, X, Y, Z);
          return E;
        };
        for (let s = 0; s < 2; s++) {
          const W = limb(s ? B.armR : B.armL, s ? SHR : SHL, s ? ELR : ELL, s ? HNR : HNL, Zc, Yc, 1); setBone(bn[s ? B.handR : B.handL], W, X, Y, Z);
          handOnArm(c.hands[s], !s, X, Y, Z); setHand(c.hands[s], W, get(P, s ? ELR : ELL, t[12]), LOOSE);
        }
        for (let s = 0; s < 2; s++) {
          const F = limb(s ? B.thighR : B.thighL, s ? HIPR : HIPL, s ? KNR : KNL, s ? FTR : FTL, Zp, Yp, -1), toe = get(P, s ? TOR : TOL, t[12]);
          // the foot: along the line to its toes, its sole square to the shin as far as that allows
          d.subVectors(toe, F).normalize(); Y.addScaledVector(d, -Y.dot(d)); if (Y.lengthSq() < 0.01) Y.copy(Yp).addScaledVector(d, -Yp.dot(d)); Y.normalize();
          Z.copy(d).multiplyScalar(-0.934).addScaledVector(Y, -0.358).normalize(); Y.addScaledVector(Z, -Y.dot(Z)).normalize(); X.crossVectors(Y, Z);
          setBone(bn[s ? B.footR : B.footL], F, X, Y, Z);
        }
        c.skeleton.update();
        // the weapon lies where it fell, on its side
        const ga = get(P, GA, t[13]), gz = get(P, GZ, t[14]), Zg = c.Zg.subVectors(ga, gz).normalize(), Xg = c.Xg.set(0, 1, 0).addScaledVector(Zg, -Zg.y); if (Xg.lengthSq() < 0.01) Xg.set(1, 0, 0); Xg.normalize();
        const Yg = c.Yg.crossVectors(Zg, Xg), gd = c.guns[c.cur] || c.guns.pistol;
        c.gun.matrix.makeBasis(Xg, Yg, Zg).setPosition(c.gunO.copy(ga).addScaledVector(Zg, -gd.butt.z)); c.gun.matrixWorldNeedsUpdate = true;
      }
      return { make, start, step, pose };
    })();
    const dyawOf = (a, b) => { let d = a - b; d -= Math.round(d / TAU) * TAU; return d; };
    bus.on("shot", (e) => { const c = chars[e.slot]; if (c) { c.kick = 1; c.flashT = 0.05; c.shotAt = simTime; } });
    bus.on("kill", (d) => { const c = chars[d.v]; if (c) c.hit = { by: d.by, hs: d.hs, w: d.w >= 0 ? WEAPON_IDS[d.w] : "" }; });
    bus.on("land", (e, fall) => { const c = chars[e.slot]; if (c) c.land = Math.min(1, 0.3 + (fall || 0) * 0.12); });
    // A footfall is heard: bring the nearer footfall of the stride to this moment (only when the stride is the length the sound assumes).
    bus.on("step", (e) => { const c = chars[e.slot]; if (c && c.moving && Math.hypot(c.vx, c.vz) > 4.6) { let d = -(c.phase % PI); if (d < -PI / 2) d += PI; c.nudge = d; } });

    // The title is a staged moment: a Raider crouched at a corner of Long, two Wardens coming down it under the cloth.
    function stageTitle() {
      const set = (e, x, z, yaw, team, gun, crouch) => { e.x = e.px = x; e.z = e.pz = z; e.y = e.py = 0; e.yaw = yaw; e.pitch = 0.02; e.alive = true; e.crouchAmt = crouch; e.cur = gun; e.team = team; e.reloadT = 0; e.planting = -1; e.defusing = -1; e.dieT = 0; e.ground = true; e.recY = 0; };
      // (a Raider near, in the sun, turned three-quarters to the eye; a Warden across the street from him; another far up it)
      set(ents[0], 20.75, 4.5, PI - 0.62, TEAM_R, "kestrel", 0);
      set(ents[2], 23.05, 3.2, PI + 0.5, TEAM_W, "halberd", 1);
      set(ents[3], 21.4, -11, PI + 0.1, TEAM_W, "longbow", 0);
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
          const mv = c.mesh.visible, gv = c.gun.visible; c.mesh.visible = c.hands[0].obj.visible = c.hands[1].obj.visible = true; c.gun.visible = c.act < 0.5;
          renderer.setRenderTarget(rt); renderer.setClearColor(white, 1); renderer.clear(); renderer.render(scene, cam);
          c.mesh.visible = c.hands[0].obj.visible = c.hands[1].obj.visible = mv; c.gun.visible = gv;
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
        const show = stage ? e.slot !== 1 : G.started && (e.alive ? (e.slot !== camSlot || tp || !playing) : e.slot !== camSlot || tp);          // the fallen lie where they fell until the round is over
        c.mesh.visible = c.hands[0].obj.visible = c.hands[1].obj.visible = show; c.gun.visible = show && c.act < 0.5;
        // Your own shadow still falls, though your own body is never drawn.
        c.cast = show || (!stage && G.started && e.alive);
        if (!c.cast) continue;
        if (c.team !== e.team) { c.team = e.team; c.mesh.geometry = c.geos[e.team]; const T = TEAM_TINT[e.team][e.slot >> 1 & 1]; for (const m of [c.mesh.material, c.gun.material, c.hands[0].mesh.material, c.hands[1].mesh.material]) T.forEach((q, i) => m.uniforms.uTint.value[i].set(q[0], q[1], q[2])); }
        if (c.cur !== e.cur) { c.cur = e.cur; c.gun.geometry = c.guns[e.cur].geo; }
        const own = e.slot === mySlot || (isHost() && e.bot);
        const x = own ? lerp(e.px, e.x, alpha) : e.x, y = own ? lerp(e.py, e.y, alpha) : e.y, z = own ? lerp(e.pz, e.z, alpha) : e.z;
        poseChar(c, e, x, y, z, dt);
      }
    }
