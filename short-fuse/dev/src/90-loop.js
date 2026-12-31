
    /* ================================================================ *
     * THE LOOP
     * A fixed 60 Hz simulation for what this phone owns (my player, and the bots when I am
     * the host), drawn with interpolation. Remote people are placed every drawn frame.
     * ================================================================ */
    let camSlot = 0, playing = false, acc = 0, frameNo = 0, deadT = 0, menuT = 0;
    const TICK = 1 / 60;
    const cam = { x: 0, y: 2, z: 0, yaw: 0, pitch: 0, eyeY: 0, kick: 0 };
    const vmCam = new THREE.PerspectiveCamera(60, 0.46, 0.02, 10), _pl = [0, 0, 0];
    let fogLit = 1, lumAhead = 0; const _fw = V3();
    let lobbyKit = null;

    function startLocalMatch() { mySlot = 0; camSlot = 0; hostNewMatch(); }
    function startFromMenu() {
      if (playing) return;
      playing = true;
      try { ctx.platform.start(); } catch (e) { /* host not listening */ }
      showScreen("play");
      if (!net.live && !G.started) startLocalMatch();
      else if (G.started) bus.emit("round", {});
    }
    function openLobby() { if (lobbyKit && lobbyKit.open) lobbyKit.open(); else if (ctx.room && ctx.room.showRoom) ctx.room.showRoom(); }
    function setupLobby() {
      const room = ctx.room, lobby = room && room.lobby;
      if (!lobby || typeof lobby.kit !== "function") return;
      try { lobbyKit = lobby.kit({ accent: "#f4efe4", onAccent: "#16130e", surface: "#14161a", onSurface: "#f4efe4", muted: "#9a927f", font: "'SF Inter', system-ui", radius: 4, edge: "hard", backdrop: "dim" }); } catch (e) { lobbyKit = null; }
      const refresh = () => { el.together.hidden = !lobbyKit || lobby.state === "off"; };
      if (typeof lobby.on === "function") lobby.on("state", (s) => { refresh(); if ((lobby.state === "joining" || lobby.state === "seated") && !playing) startFromMenu(); });
      refresh();
      // Opened already in a room (an invite, a chat): skip the title.
      if (lobby.state === "joining" || lobby.state === "seated") startFromMenu();
    }
    bus.on("netmode", () => { if (net.live && !playing) startFromMenu(); });
    let scoreTrack = null, matchNo = 0;
    bus.on("matchover", () => {
      const me = meEnt(); if (!me) return;
      const won = !!G.over && G.over.pair === me.pair, pts = me.k * 100 + G.score[me.pair] * 150 + (won ? 500 : 0), my = ++matchNo;
      try {
        scoreTrack = scoreTrack || ctx.game.score(); scoreTrack.set(pts);
        // Every finished match counts, won or lost; the board keeps each player's best.
        Promise.resolve(scoreTrack.submit("match", { label: pts + " pts" })).catch(() => null)
          .then(() => ctx.memory.record("match").leaderboard({ scope: "global", period: "all_time", limit: 3 }))
          .then((lb) => { if (disposed || my !== matchNo || !lb) return; const vr = lb.viewerRank; renderBoard((lb.rows || []).map(r => ({ name: r.displayName || r.username || r.name, value: r.value, isViewer: !!r.isViewer })), vr ? { rank: vr.rank, value: vr.value } : null); })
          .catch(() => { if (!disposed && my === matchNo) renderBoard(null, null, true); });
        ctx.platform.complete({ score: pts });
        if (ctx.pulse && won) ctx.pulse.complete({ score: pts, text: "Won a match of Short Fuse" });
      } catch (e) { /* a host without scores: the match still ends properly */ }
      if (!net.live) G.phaseEnd = now() + 1e6;       // alone: wait for the tap
    });

    // Who the camera looks through: me while I live, then my teammate.
    function pickCamSlot(dt) {
      const me = meEnt();
      if (me && me.alive) { deadT = 0; return me.slot; }
      deadT += dt;
      if (me && deadT < 1.4) return me.slot;
      const team = me ? me.team : TEAM_R;
      const mate = ents.find(o => o.alive && o.team === team && o !== me) || ents.find(o => o.alive);
      return mate ? mate.slot : (me ? me.slot : 0);
    }
    function spotting(dt) {
      const me = ents[camSlot]; if (!me) return;
      for (const o of ents) {
        if (!o.alive || o.team === me.team) continue;
        for (const s of ents) if (s.alive && s.team === me.team) {
          const dx = o.x - s.x, dz = o.z - s.z;
          if (Math.abs(angDiff(s.yaw, Math.atan2(-dx, -dz))) < 0.8 && lineClear(s.x, eyeY(s), s.z, o.x, o.y + 1.2, o.z)) { o.spotT = 0; break; }
        }
      }
    }

    function simTick(dt) {
      simTime += dt;
      after.step(dt);
      const me = meEnt();
      if (G.started) {
        if (me && !(TEST && TEST.autoplay)) tickMe(me, dt);
        if (isHost()) hostTick(dt);
        for (const e of ents) if (!e.alive) e.dieT += dt;
      }
      netTick(dt);
    }
    // Hold the frame rate: if frames run long for a while, draw fewer pixels (and, at the limit, drop the
    // costlier effects); when there has been room for a good while, give some back, but never back to a
    // size that has just proved too much.
    const gov = { acc: 0, n: 0, cool: 4, cap: 1, capT: 0 };
    function govern(dtMs) {
      if (TEST || !playing) return;
      gov.acc += dtMs; gov.n++; gov.cool -= dtMs / 1000; gov.capT -= dtMs / 1000;
      if (gov.n < 50) return;
      const avg = gov.acc / gov.n; gov.acc = 0; gov.n = 0;
      if (gov.cool > 0) return;
      let sc = view.scale;
      if (avg > 23.5) {
        if (sc > 0.62) { gov.cap = sc * 0.97; gov.capT = 90; sc = Math.max(0.6, sc * (avg > 34 ? 0.78 : 0.88)); }
        else if (quality.tier > 0) { setTier(quality.tier - 1); sc = 0.8; gov.cap = 0.85; gov.capT = 1e9; }
      } else if (avg < 17.6 && sc < Math.min(1, gov.capT > 0 ? gov.cap : 1)) sc = Math.min(1, gov.capT > 0 ? gov.cap : 1, sc * 1.07);
      if (sc !== view.scale) { gov.cool = sc < view.scale ? 2.5 : 8; view.scale = sc; resize(); }
    }
    function update(dtMs) {
      if (disposed) return;
      govern(dtMs);
      const dt = Math.min(0.1, dtMs / 1000);
      frameNo++;
      acc += dt;
      let n = 0;
      while (acc >= TICK && n < 6) { simTick(TICK); acc -= TICK; n++; }
      if (acc > TICK) acc = 0;
      // People and bots other phones own.
      if (net.live) for (const e of ents) { if (e.slot === mySlot) continue; if (!e.bot || !net.host) tickRemote(e, dt); }
      camSlot = G.started ? pickCamSlot(dt) : 0;
      if (frameNo % 6 === 0 && G.started) spotting(dt);
      fx.update(dt);
      sound.frame(dt);
      frameDt = dt;
    }
    let frameDt = 1 / 60;
    function placeCamera(alpha, dt) {
      if (!G.started || !playing) {
        // The title: a few slow steps up Long, a Raider and a Warden near at hand in the light, another far up the street under the drying cloth.
        menuT += dt;
        const k = 0.5 - 0.5 * Math.cos(menuT * 0.09);
        camera.position.set(21.75 + Math.sin(menuT * 0.19) * 0.25, 1.5 + Math.sin(menuT * 0.31) * 0.03, lerp(8.5, 7.5, k));
        camera.up.set(0, 1, 0); camera.lookAt(21.6 + Math.sin(menuT * 0.13) * 0.3, 2.25, -12);
        camera.fov = view.baseFov; camera.updateProjectionMatrix();
        return;
      }
      const e = ents[camSlot];
      const mine = camSlot === mySlot;
      const x = mine || isHost() ? lerp(e.px, e.x, alpha) : e.x, z = mine || isHost() ? lerp(e.pz, e.z, alpha) : e.z, y = (mine || isHost() ? lerp(e.py, e.y, alpha) : e.y) + lerp(EYE_H, EYE_H_CROUCH, e.crouchAmt);
      // Steps and landings are smoothed for the eye, never for the body.
      cam.eyeY = Math.abs(y - cam.eyeY) > 1.2 ? y : damp(cam.eyeY, y, e.ground ? 16 : 40, dt);
      camera.position.set(x, cam.eyeY, z);
      const yaw = viewYaw(e), pitch = viewPitch(e);
      if (mine) { cam.yaw = yaw; cam.pitch = pitch; } else { cam.yaw = dampAngle(cam.yaw, yaw, 14, dt); cam.pitch = damp(cam.pitch, pitch, 14, dt); }
      // Explosions and hits shake the view a little.
      const sh = fx.shake, st = simTime * 37;
      camera.position.x += Math.sin(st * 1.3) * sh * 0.035; camera.position.y += Math.sin(st * 1.7 + 1) * sh * 0.03;
      camera.rotation.set((e.alive ? cam.pitch : Math.max(-1.2, cam.pitch - Math.min(0.5, e.dieT))) + Math.sin(st) * sh * 0.016, cam.yaw + Math.sin(st * 0.8 + 2) * sh * 0.014, (e.alive ? 0 : Math.min(0.35, e.dieT * 0.6)) + Math.sin(st * 1.1 + 4) * sh * 0.02);
      if (!e.alive) camera.position.y = Math.max(e.y + 0.35, cam.eyeY - Math.min(1.1, e.dieT * 2.2));
      const w = curWeapon(e), want = e.scoped && w.zoom ? view.baseFov / w.zoom : view.baseFov;
      if (Math.abs(camera.fov - want) > 0.05) { camera.fov = damp(camera.fov, want, 18, dt); camera.updateProjectionMatrix(); }
    }
    function render(alpha) {
      if (disposed) return;
      const dt = frameDt;
      placeCamera(alpha || 0, dt);
      if (TEST && TEST.cam) { const c = TEST.cam; camera.position.set(c.x, c.y, c.z); camera.up.set(0, c.up || 1, c.up ? 0 : 0); if (c.down) camera.rotation.set(-PI / 2, 0, 0); else camera.lookAt(c.tx, c.ty, c.tz); if (c.fov) { camera.fov = c.fov; camera.updateProjectionMatrix(); } }
      updateChars(alpha || 0, dt);
      updateViewmodel(dt);
      updateHud(dt);
      U.uTime.value = simTime % 3600;
      // The eye adapts: step into the Store and it opens up, step out and it stops down.
      probeAt(camera.position.x, camera.position.y, camera.position.z, _pl);
      let lumHere = _pl[0] * 0.25 + _pl[1] * 0.6 + _pl[2] * 0.15;
      {
        // ...and it is drawn to what it is looking at: from a dark doorway, the sunlit yard ahead sets the exposure, not the doorway.
        _fw.set(0, 0, -1).applyQuaternion(camera.quaternion);
        const hit = rayWorld(camera.position.x, camera.position.y, camera.position.z, _fw.x || 1e-6, _fw.y || 1e-6, _fw.z || 1e-6, 9, true), far = Math.max(0.5, (hit >= 0 ? hit : 9) - 0.6);
        probeAt(camera.position.x + _fw.x * far, camera.position.y + _fw.y * far, camera.position.z + _fw.z * far, _pl);
        lumAhead = damp(lumAhead, _pl[0] * 0.25 + _pl[1] * 0.6 + _pl[2] * 0.15, 6, dt);
        lumHere = Math.max(lumHere, lumAhead * 0.45);
      }
      const wantExp = TEST && TEST.exposure ? TEST.exposure : 0.275 + 0.62 * (1 - sstep(0.03, 0.42, lumHere));
      U.uExposure.value = damp(U.uExposure.value, wantExp, TEST && TEST.fastEye ? 40 : 1.6, dt);
      // Haze is sunlit dust: under a roof there is no light in it to see.
      fogLit = damp(fogLit, 0.08 + 0.92 * sstep(0.06, 0.42, lumHere), TEST && TEST.fastEye ? 40 : 2.5, dt);
      U.uFogLit.value = fogLit;
      if (TEST) { if (TEST.clean !== ui.hidden) ui.hidden = !!TEST.clean; if (TEST.noRender) return; }
      updateCapsules();
      vmCam.aspect = camera.aspect; vmCam.fov = TEST && TEST.vmFov ? TEST.vmFov : view.portrait ? 62 : 50; vmCam.updateProjectionMatrix(); U.uVmProj.value.copy(vmCam.projectionMatrix);
      // (look-dev: the weapon and hands seen from somewhere other than the eye; [x, y, z, tx, ty, tz] in the eye's own space)
      if (TEST && TEST.vmView) { const q = TEST.vmView, m = new THREE.Matrix4().lookAt(V3(q[0], q[1], q[2]), V3(q[3], q[4], q[5]), V3(0, 1, 0)); m.setPosition(q[0], q[1], q[2]); U.uVmProj.value.multiply(m.invert()); }
      renderer.info.reset();
      renderer.setClearColor(0x000000, 1);
      pshadow();
      env.update(camera.position);
      renderer.setRenderTarget(post.target); renderer.clear();
      renderer.render(scene, camera);
      post.finish();
    }

    /* ---- start ---- */
    buildWorld(await loadPhotos());
    buildViewmodel();
    buildChars();
    ctx.onResize(resize, { immediate: true });
    layoutUi();
    for (const [family, name, weight] of [["SF Bebas", "bebas-neue", 400], ["SF Inter", "inter", 400], ["SF Inter", "inter", 700]]) {
      try { ctx.loadFont(family, name, "1.0.0", { weight }).catch(() => {}); } catch (e) { /* the fallback stack is fine */ }
    }
    netInit();
    setupLobby();
    showScreen(playing ? "play" : "menu");
    if (TEST) {
      TEST.api = { THREE, G, ents, chars, vm, sound, fx, GLX, input, net, MAP, U, quality, post, world, textures, nav, settings, camera, renderer, scene, bus, RULES, WEAPONS, view, view2,
        get mySlot() { return mySlot; }, get camSlot() { return camSlot; }, get simTime() { return simTime; }, get playing() { return playing; },
        startFromMenu, startLocalMatch, hostNewMatch, hostEndRound, hostDamage, hostRequest, floorAt, blockedAt, rayWorld, lineClear, now, openBuy, request, fireShot, botReset, placeAt, SPOTS, teamPlan, BOT, reducers, packMatch, hostEmit, headAt };
    }
    // Compile every material that can appear, hidden things included, before the first frame is shown:
    // the first shot, the first enemy and the first explosion must not cost a stutter.
    (function warmUp() {
      const hidden = [];
      scene.traverse((o) => { if (!o.visible) { hidden.push(o); o.visible = true; } });
      try { renderer.setRenderTarget(post.target); renderer.render(scene, camera); } catch (e) { /* the real frame will compile what it needs */ }
      renderer.setRenderTarget(null);
      for (const o of hidden) o.visible = false;
    })();
    render(0);
    ctx.markVisualReady("title scene drawn");
    ctx.platform.ready();
    if (ctx.game && ctx.game.loop) ctx.game.loop({ update, render, resetOnResume: true, maxDeltaMs: 100 });
    else ctx.onFrame((dt) => { update(dt); render(0); });
  },
};
