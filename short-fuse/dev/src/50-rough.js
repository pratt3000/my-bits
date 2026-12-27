
    /* ================================================================ *
     * PLACEHOLDER BODIES, WEAPON AND EFFECTS (first pass; replaced in the art pass)
     * ================================================================ */
    const chars = [];
    function buildChars() {
      for (const e of ents) {
        const g = new THREE.Group();
        const mat = dynMaterial({ color: 0x888888, rough: 0.8 });
        const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.24, 0.95, 4, 10), mat); body.position.y = 0.78;
        const head = new THREE.Mesh(new THREE.SphereGeometry(0.15, 12, 10), dynMaterial({ color: 0xd9b38c, rough: 0.7 })); head.position.y = 1.68;
        const gun = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.1, 0.75), dynMaterial({ color: 0x222426, rough: 0.4, metal: 0.8 })); gun.position.set(0.2, 1.35, -0.42);
        g.add(body, head, gun); g.visible = false; scene.add(g);
        chars.push({ g, body, head, gun, mat });
      }
    }
    function updateChars(alpha) {
      for (const e of ents) {
        const c = chars[e.slot];
        const show = e.alive ? !(e.slot === camSlot) : e.dieT < 1.6 && G.started;
        c.g.visible = show && G.started;
        if (!c.g.visible) continue;
        c.mat.uniforms.uColor.value.set(e.team === TEAM_R ? 0xc77a2c : 0x33507f);
        c.g.position.set(lerp(e.px, e.x, alpha), lerp(e.py, e.y, alpha), lerp(e.pz, e.z, alpha));
        c.g.rotation.set(0, e.yaw, 0);
        const k = lerp(1, 0.74, e.crouchAmt);
        c.g.scale.set(1, k, 1);
        c.head.position.y = 1.68; c.gun.rotation.x = e.pitch * 0.8;
        if (!e.alive) { c.g.rotation.x = -Math.min(1.45, e.dieT * 5); c.g.position.y += 0.15; }
      }
    }
    const vm = { g: null, kick: 0, sway: 0 };
    function buildViewmodel() {
      const g = new THREE.Group();
      const gun = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.085, 0.6), dynMaterial({ color: 0x25282b, rough: 0.35, metal: 0.9, vm: true })); gun.position.set(0, 0, -0.1);
      const grip = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.13, 0.06), dynMaterial({ color: 0x4a3626, rough: 0.6, vm: true })); grip.position.set(0, -0.09, 0.1);
      gun.frustumCulled = false; grip.frustumCulled = false; g.add(gun, grip); camera.add(g); vm.g = g;
    }
    function updateViewmodel(dt) {
      const e = ents[camSlot] || null;
      vm.g.visible = !!e && e.alive && camSlot === mySlot && !e.scoped && G.started;
      if (!vm.g.visible) return;
      vm.kick = damp(vm.kick, 0, 16, dt);
      const bob = Math.sin(e.stepAcc * 3.4) * 0.006 * Math.min(1, e.speed / 4);
      const draw = clamp01(e.drawT / 0.4), rl = e.reloadT > 0 ? Math.sin(clamp01(1 - e.reloadT / curWeapon(e).reload) * PI) : 0;
      vm.g.position.set(0.155 + bob, -0.165 - draw * 0.25 - rl * 0.16 + Math.abs(bob) * 0.6, -0.36 + vm.kick * 0.05);
      vm.g.rotation.set(vm.kick * 0.09 - draw * 0.7 - rl * 0.5, 0.03, 0);
    }

    const fx = (() => {
      const tracers = [], puffs = [];
      const tMat = new THREE.LineBasicMaterial({ color: 0xfff2c0, transparent: true, opacity: 0.9, depthWrite: false });
      for (let i = 0; i < 24; i++) { const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(6), 3)); const l = new THREE.Line(geo, tMat.clone()); l.visible = false; l.frustumCulled = false; scene.add(l); tracers.push({ l, t: 0 }); }
      const pGeo = new THREE.SphereGeometry(0.06, 6, 5);
      for (let i = 0; i < 32; i++) { const m = new THREE.Mesh(pGeo, new THREE.MeshBasicMaterial({ color: 0xd8c9a8, transparent: true, depthWrite: false })); m.visible = false; scene.add(m); puffs.push({ m, t: 0 }); }
      let ti = 0, pi = 0;
      const bomb = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.12, 0.22), dynMaterial({ color: 0x2a2d30, rough: 0.5 })); bomb.visible = false; scene.add(bomb);
      const boom = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), new THREE.MeshBasicMaterial({ color: 0xffc96a, transparent: true, depthWrite: false })); boom.visible = false; scene.add(boom);
      let boomT = -1;
      bus.on("shot", (e, s) => {
        const tr = tracers[ti++ % tracers.length], p = tr.l.geometry.attributes.position;
        const mine = e.slot === camSlot;
        const sx = mine ? s.ox + s.dx * 0.9 + Math.cos(e.yaw) * 0.14 : s.ox + s.dx * 0.9, sy = s.oy + s.dy * 0.9 - (mine ? 0.12 : 0.22), sz = mine ? s.oz + s.dz * 0.9 - Math.sin(e.yaw) * 0.14 : s.oz + s.dz * 0.9;
        p.setXYZ(0, sx, sy, sz); p.setXYZ(1, s.ox + s.dx * s.t, s.oy + s.dy * s.t, s.oz + s.dz * s.t); p.needsUpdate = true; tr.l.visible = true; tr.t = 0.07;
        const pf = puffs[pi++ % puffs.length]; pf.m.position.set(s.ox + s.dx * (s.t - 0.03), s.oy + s.dy * (s.t - 0.03), s.oz + s.dz * (s.t - 0.03)); pf.m.visible = true; pf.t = 0.3; pf.m.scale.setScalar(1); pf.m.material.color.set(s.victim ? 0xffe9b0 : 0xd8c9a8);
        if (mine) vm.kick = 1;
      });
      bus.on("bomb", (d) => { if (d.st === "exploded") { boomT = 0; boom.position.set(d.x, d.y + 0.5, d.z); } });
      return {
        clearRound() { for (const t of tracers) t.l.visible = false; for (const p of puffs) p.m.visible = false; boomT = -1; boom.visible = false; },
        update(dt) {
          for (const t of tracers) if (t.l.visible) { t.t -= dt; t.l.material.opacity = clamp01(t.t / 0.07) * 0.9; if (t.t <= 0) t.l.visible = false; }
          for (const p of puffs) if (p.m.visible) { p.t -= dt; p.m.scale.setScalar(1 + (0.3 - p.t) * 5); p.m.material.opacity = clamp01(p.t / 0.3) * 0.8; if (p.t <= 0) p.m.visible = false; }
          const b = G.bomb;
          bomb.visible = G.started && (b.st === "dropped" || b.st === "planted" || b.st === "defused");
          if (bomb.visible) { bomb.position.set(b.x, b.y + 0.06, b.z); const left = b.boomAt - now(); bomb.material.uniforms.uEmissive.value.setHex(b.st === "planted" && (now() * (left < 10 ? 6 : left < 20 ? 3 : 1.5)) % 1 < 0.2 ? 0xff2200 : 0x000000).multiplyScalar(6); }
          if (boomT >= 0) { boomT += dt; boom.visible = boomT < 1.2; boom.scale.setScalar(1 + boomT * 14); boom.material.opacity = clamp01(1 - boomT / 1.2); }
        },
      };
    })();
