
    /* ================================================================ *
     * SOUND
     * Everything is made here, in code, when it is needed: gunfire with the walls answering,
     * steps that say what is underfoot, the charge counting down, and a quiet noon over the
     * town. Other people's sounds come from where they are, duller through walls. The few
     * notes there are sit in D Hijaz.
     * ================================================================ */
    const sound = (() => {
      const AC = window.AudioContext || window.webkitAudioContext;
      let ac = null, out = null, sfx = null, echo = null, bed = null, mus = null, noiseBuf = null, voices = 0, bedNodes = null;
      const L = { x: 0, y: 0, z: 0, rx: 1, rz: 0 };
      let nextFlap = 4, nextDove = 12, nextBeat = 0, beatNo = 0, stepAlt = 0, lastHit = -9, hitRun = 0, inside = 0;
      function start() {
        if (ac || !AC || !settings.sound) { if (ac && ac.state === "suspended") ac.resume().catch(() => {}); return; }
        try { ac = new AC(); } catch (e) { ac = null; return; }
        const comp = ac.createDynamicsCompressor(); comp.threshold.value = -3; comp.knee.value = 3; comp.ratio.value = 20;       // a safety limiter only: loud stays loud, far stays far comp.attack.value = 0.002; comp.release.value = 0.14;
        out = ac.createGain(); out.gain.value = 0.9; comp.connect(out); out.connect(ac.destination);
        sfx = ac.createGain(); sfx.gain.value = 0.4; sfx.connect(comp);                // headroom, so near and far keep their difference
        bed = ac.createGain(); bed.gain.value = 0.0; bed.connect(comp);
        mus = ac.createGain(); mus.gain.value = 0.34; mus.connect(comp);
        // The walls throw gunfire back: two taps of delay, darker each time round.
        echo = ac.createGain();
        const d1 = ac.createDelay(0.5), d2 = ac.createDelay(0.5), fb = ac.createGain(), lp = ac.createBiquadFilter(), eg = ac.createGain();
        d1.delayTime.value = 0.093; d2.delayTime.value = 0.171; fb.gain.value = 0.28; lp.type = "lowpass"; lp.frequency.value = 1500; eg.gain.value = 0.55;
        echo.connect(d1); echo.connect(d2); d1.connect(lp); d2.connect(lp); lp.connect(eg); eg.connect(comp); lp.connect(fb); fb.connect(d1);
        noiseBuf = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
        const ch = noiseBuf.getChannelData(0); for (let i = 0; i < ch.length; i++) ch[i] = Math.random() * 2 - 1;
        startBed();
        if (ac.state === "suspended") ac.resume().catch(() => {});
      }
      const live = () => !!ac && settings.sound && ac.state === "running" && voices < 64;
      const voice = (n) => { voices++; n.onended = () => { voices--; }; };
      const env = (g, t, a, peak, d) => { g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d); };
      // A burst of filtered noise. f2 sweeps the filter.
      function noise(t, dur, type, f, q, peak, a, dst, f2) {
        const s = ac.createBufferSource(), fl = ac.createBiquadFilter(), g = ac.createGain();
        s.buffer = noiseBuf; s.loop = true; fl.type = type; fl.frequency.setValueAtTime(f, t); if (f2) fl.frequency.exponentialRampToValueAtTime(f2, t + a + dur); fl.Q.value = q;
        env(g, t, a, peak, dur); s.connect(fl); fl.connect(g); g.connect(dst); s.start(t, Math.random() * 1.6); s.stop(t + a + dur + 0.03); voice(s);
      }
      function tone(t, dur, type, f, f2, peak, a, dst) {
        const o = ac.createOscillator(), g = ac.createGain();
        o.type = type; o.frequency.setValueAtTime(f, t); if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + a + dur);
        env(g, t, a, peak, dur); o.connect(g); g.connect(dst); o.start(t); o.stop(t + a + dur + 0.03); voice(o);
      }
      // Where a sound in the world goes in: quieter with distance, panned to its side, dulled by walls.
      function at(x, y, z, vol, ref, send) {
        const dx = x - L.x, dy = y - L.y, dz = z - L.z, d = Math.hypot(dx, dy, dz);
        let g = vol * ref / (ref + Math.max(0, d - 1.5)), cut = 15000 / (1 + d / 20);
        const pan = d > 0.3 ? clamp((dx * L.rx + dz * L.rz) / d, -1, 1) * 0.85 : 0;
        if (d > 3 && !lineClear(L.x, L.y, L.z, x, y, z)) { g *= 0.5; cut = Math.min(cut, 1200); }
        if (g < 0.004) return null;
        const inG = ac.createGain(), lp = ac.createBiquadFilter(); inG.gain.value = g; lp.type = "lowpass"; lp.frequency.value = cut; inG.connect(lp);
        let last = lp;
        if (ac.createStereoPanner) { const p = ac.createStereoPanner(); p.pan.value = pan; lp.connect(p); last = p; }
        last.connect(sfx);
        if (send) { const e = ac.createGain(); e.gain.value = send; last.connect(e); e.connect(echo); }
        return inG;
      }
      function near(vol, send) { const g = ac.createGain(); g.gain.value = vol; g.connect(sfx); if (send) { const e = ac.createGain(); e.gain.value = send; g.connect(e); e.connect(echo); } return g; }

      /* ---- weapons: [crack centre, crack length, body cutoff, body length, thump from, loudness] ---- */
      const GUN = { pistol: [2600, 0.06, 760, 0.09, 150, 0.5], hammer: [1800, 0.1, 460, 0.2, 105, 0.95], wasp: [3200, 0.045, 950, 0.07, 175, 0.42], kestrel: [2000, 0.085, 500, 0.17, 118, 0.85], halberd: [2700, 0.07, 640, 0.13, 140, 0.72], longbow: [1400, 0.15, 340, 0.45, 82, 1.2] };
      bus.on("shot", (e, s) => {
        if (!live()) return;
        const mine = e.slot === camSlot, p = GUN[s.w.id] || GUN.pistol, t = ac.currentTime, k = 1 + (Math.random() - 0.5) * 0.07;
        const dst = mine ? near(p[5], 0.4) : at(e.x, e.y + 1.4, e.z, p[5] * 1.15, 7, 0.6);
        if (dst) {
          noise(t, p[1], "bandpass", p[0] * k, 0.8, 0.9, 0.001, dst);
          noise(t, p[3], "lowpass", p[2] * k, 0.6, 0.85, 0.002, dst);
          tone(t, p[3] * 0.8, "sine", p[4] * k, p[4] * 0.36, 0.9, 0.001, dst);
          if (mine) noise(t + 0.014, 0.02, "bandpass", 4300, 3, 0.16, 0.001, dst);                    // the action cycling
          // A bolt rifle is worked by hand after every shot: handle up, bolt back, bolt home, handle down, in time with the hand.
          if (s.w.id === "longbow") {
            const b = mine ? near(0.42, 0) : at(e.x, e.y + 1.4, e.z, 0.4, 3, 0);
            if (b) { noise(t + 0.36, 0.03, "bandpass", 2900, 4, 0.42, 0.001, b); noise(t + 0.5, 0.05, "bandpass", 1700, 3, 0.55, 0.001, b); noise(t + 0.7, 0.04, "bandpass", 2100, 3, 0.62, 0.001, b); noise(t + 0.82, 0.03, "bandpass", 3100, 4, 0.4, 0.001, b); }
          }
        }
        // Where it lands.
        if (s.wall && voices < 40) {
          const h = s.wall, S = MAP.SURF, w = at(h.x, h.y, h.z, 0.5, 4, 0);
          if (w) {
            if (h.surf === S.metal) { tone(t + 0.02, 0.22, "sine", 2100 + Math.random() * 900, 0, 0.5, 0.001, w); tone(t + 0.02, 0.12, "sine", 3400 + Math.random() * 600, 0, 0.3, 0.001, w); }
            else if (h.surf === S.wood) { noise(t + 0.02, 0.07, "bandpass", 520, 3, 0.9, 0.001, w); }
            else if (h.surf === S.water) { noise(t + 0.02, 0.2, "bandpass", 700, 1.5, 0.8, 0.004, w, 2200); }
            else if (h.surf === S.cloth) { noise(t + 0.02, 0.06, "lowpass", 900, 0.7, 0.4, 0.004, w); }
            else { noise(t + 0.02, 0.05, "bandpass", 1500, 1.2, 0.8, 0.001, w); noise(t + 0.03, 0.12, "lowpass", 600, 0.7, 0.35, 0.003, w); }
          }
        }
        // A round that passes close makes itself heard.
        if (!mine && e.team !== (ents[camSlot] || e).team) {
          const me = ents[camSlot], px = me.x - s.ox, py = me.y + 1.5 - s.oy, pz = me.z - s.oz, along = px * s.dx + py * s.dy + pz * s.dz;
          if (along > 2 && along < s.t + 1) { const miss = Math.hypot(px - s.dx * along, py - s.dy * along, pz - s.dz * along); if (miss < 1.6 && s.victim !== me) { const g = near(0.5 * (1 - miss / 1.8), 0); noise(t + along / 340, 0.07, "bandpass", 3800, 6, 0.9, 0.002, g, 1400); } }
        }
      });
      bus.on("dry", (e) => { if (live() && e.slot === camSlot) noise(ac.currentTime, 0.02, "bandpass", 3200, 4, 0.3, 0.001, near(0.5, 0)); });
      bus.on("reload", (e) => {
        if (!live()) return;
        const w = curWeapon(e), t = ac.currentTime, dst = e.slot === camSlot ? near(0.5, 0) : at(e.x, e.y + 1.2, e.z, 0.5, 3, 0); if (!dst) return;
        // The magazine comes out, the new one goes home, the bolt runs forward: in time with the hands.
        noise(t + w.reload * 0.24, 0.05, "bandpass", 1700, 3, 0.5, 0.001, dst); noise(t + w.reload * 0.26, 0.09, "lowpass", 500, 0.8, 0.3, 0.002, dst);
        noise(t + w.reload * 0.66, 0.04, "bandpass", 2300, 3, 0.7, 0.001, dst); tone(t + w.reload * 0.66, 0.06, "sine", 190, 90, 0.5, 0.001, dst);
        noise(t + w.reload * 0.88, 0.03, "bandpass", 2800, 4, 0.6, 0.001, dst); noise(t + w.reload * 0.93, 0.035, "bandpass", 2000, 4, 0.8, 0.001, dst);
        // (the submachine gun's bolt is hauled back and hooked up before the magazine is touched)
        if (w.id === "wasp") { noise(t + w.reload * 0.115, 0.05, "bandpass", 1900, 3, 0.5, 0.001, dst); noise(t + w.reload * 0.155, 0.03, "bandpass", 3000, 4, 0.55, 0.001, dst); }
      });
      bus.on("switch", (e) => { if (live() && e.slot === camSlot) { const t = ac.currentTime, dst = near(0.4, 0); noise(t, 0.12, "lowpass", 1200, 0.7, 0.35, 0.03, dst); noise(t + 0.16, 0.03, "bandpass", 2600, 4, 0.5, 0.001, dst); } });
      bus.on("casing", (p) => { if (live() && voices < 30) { const w = at(p.x, p.y, p.z, 0.25, 2, 0); if (w) tone(ac.currentTime, 0.09, "sine", 4200 + Math.random() * 1800, 0, 0.5, 0.001, w); } });

      /* ---- feet ---- */
      function footfall(e, wet, landing) {
        if (!live() || voices > 44) return;
        const own = e.slot === camSlot, vol = (own ? 0.42 : 1.1) * (landing ? 1.6 : 1), dst = own ? near(vol, 0) : at(e.x, e.y + 1.0, e.z, vol, 5, 0); if (!dst) return;
        const t = ac.currentTime, S = MAP.SURF, sf = wet ? S.water : (e.surf === undefined ? floorAt(e.x, e.z, e.y + 0.5, 0.2).surf : e.surf), k = (stepAlt ^= 1) ? 1.08 : 0.94, r = k * (0.95 + Math.random() * 0.1);
        if (sf === S.water) { noise(t, 0.16, "bandpass", 650 * r, 1.4, 0.8, 0.006, dst, 1900); noise(t + 0.05, 0.12, "lowpass", 480, 0.7, 0.4, 0.01, dst); }
        else if (sf === S.wood) { noise(t, 0.07, "bandpass", 380 * r, 4, 1.0, 0.002, dst); tone(t, 0.07, "sine", 130 * r, 80, 0.6, 0.002, dst); }
        else if (sf === S.metal) { tone(t, 0.16, "sine", 880 * r, 0, 0.35, 0.001, dst); tone(t, 0.1, "sine", 1460 * r, 0, 0.2, 0.001, dst); noise(t, 0.03, "bandpass", 2400, 2, 0.4, 0.001, dst); }
        else if (sf === S.sand || sf === S.cloth) { noise(t, 0.11, "lowpass", 700 * r, 0.7, 0.6, 0.012, dst); }
        else if (sf === S.tile) { noise(t, 0.035, "bandpass", 1700 * r, 2, 0.8, 0.001, dst); tone(t, 0.05, "sine", 170 * r, 90, 0.5, 0.001, dst); }
        else { noise(t, 0.045, "bandpass", 1050 * r, 1.4, 0.75, 0.001, dst); tone(t, 0.06, "sine", 120 * r, 70, 0.6, 0.002, dst); noise(t + 0.02, 0.06, "lowpass", 380, 0.7, 0.3, 0.004, dst); }
      }
      bus.on("step", (e, wet) => footfall(e, wet, false));
      bus.on("land", (e) => footfall(e, e.wet, true));
      bus.on("jump", (e) => { if (live() && e.slot === camSlot) noise(ac.currentTime, 0.1, "lowpass", 600, 0.7, 0.25, 0.02, near(0.5, 0)); });

      /* ---- being hit, hitting ---- */
      bus.on("hitmark", (e, v, zone) => {
        if (!live() || e.slot !== mySlot) return;
        // Hits that follow each other step up the scale: the sound of a burst landing.
        const t = ac.currentTime; hitRun = simTime - lastHit < 0.5 ? Math.min(5, hitRun + 1) : 0; lastHit = simTime;
        const dst = near(0.8, 0), f = 1250 * Math.pow(2, [0, 1, 4, 5, 7, 8][hitRun] / 12);
        if (zone === ZONE_HEAD) { tone(t, 0.16, "sine", 2950, 0, 0.7, 0.001, dst); tone(t, 0.09, "triangle", 4400, 0, 0.3, 0.001, dst); }
        else { tone(t, 0.05, "triangle", f, 0, 0.55, 0.001, dst); noise(t, 0.03, "bandpass", 2400, 2, 0.3, 0.001, dst); }
      });
      bus.on("dmg", (d) => {
        if (!live()) return; const t = ac.currentTime;
        if (d.v === mySlot) { const dst = near(0.75, 0); tone(t, 0.14, "sine", 150, 60, 0.9, 0.002, dst); noise(t, 0.1, "lowpass", 800, 0.7, 0.6, 0.003, dst); }
      });
      bus.on("kill", (d) => {
        if (!live()) return; const t = ac.currentTime, v = ents[d.v];
        if (d.by === mySlot && d.v !== mySlot) { const dst = near(0.55, 0); tone(t + 0.03, 0.12, "triangle", 587, 0, 0.6, 0.002, dst); tone(t + 0.1, 0.2, "triangle", 880, 0, 0.6, 0.002, dst); }
        if (v) { const w = at(v.x, v.y + 0.3, v.z, 0.7, 4, 0); if (w) { noise(t + 0.45, 0.14, "lowpass", 420, 0.7, 0.9, 0.01, w); tone(t + 0.45, 0.12, "sine", 90, 50, 0.7, 0.004, w); } }
      });

      /* ---- the charge ---- */
      bus.on("beep", (b) => { if (live()) { const w = at(b.x, b.y + 0.1, b.z, 0.9, 9, 0.1); if (w) { tone(ac.currentTime, 0.07, "square", 2350, 0, 0.3, 0.002, w); tone(ac.currentTime, 0.07, "sine", 2350, 0, 0.5, 0.002, w); } } });
      bus.on("act", (d) => {
        if (!live() || !d.on) return; const e = ents[d.s], t = ac.currentTime, dst = d.s === camSlot ? near(0.5, 0) : at(e.x, e.y + 0.3, e.z, 0.6, 4, 0); if (!dst) return;
        // Arming is a row of key presses; disarming is cutters at work.
        if (d.k === "plant") for (let i = 0; i < 7; i++) tone(t + 0.25 + i * 0.36, 0.05, "square", [1568, 1760, 1568, 1976, 1760, 1568, 2093][i], 0, 0.25, 0.002, dst);
        else for (let i = 0; i < 12; i++) noise(t + 0.2 + i * 0.62, 0.03, "bandpass", 3000 + (i % 3) * 500, 5, 0.5, 0.001, dst);
      });
      bus.on("bomb", (d, was) => {
        if (!live()) return; const t = ac.currentTime;
        if (d.st === "planted") { for (let i = 0; i < 3; i++) { tone(t + i * 0.22, 0.16, "sawtooth", 311, 0, 0.16, 0.01, mus); tone(t + i * 0.22, 0.16, "sawtooth", 294, 0, 0.16, 0.01, mus); } nextBeat = t + 1; beatNo = 0; }
        else if (d.st === "defused") { [62, 67, 69, 74].forEach((m, i) => pluck(t + i * 0.13, m, 0.6)); }
        else if (d.st === "exploded") {
          const w = at(d.x, d.y + 1, d.z, 3.2, 30, 0.9) || near(0.4, 0.5);
          // Silence would be stronger still, but a charge has to be heard: a low heave, a crack, a long roll.
          tone(t, 1.1, "sine", 95, 26, 1.0, 0.004, w); noise(t, 0.25, "bandpass", 1400, 0.6, 1.0, 0.001, w); noise(t, 1.6, "lowpass", 380, 0.5, 1.0, 0.004, w); noise(t + 0.25, 2.6, "lowpass", 170, 0.5, 0.7, 0.3, w);
          for (let i = 0; i < 9; i++) noise(t + 0.5 + Math.random() * 1.6, 0.05, "bandpass", 900 + Math.random() * 2500, 2, 0.25, 0.001, w);
        }
        else if (d.st === "carried" && was === "dropped" && d.c === camSlot) pluck(t, 62, 0.4);
      });

      /* ---- the few notes ---- */
      const HIJAZ = [0, 1, 4, 5, 7, 8, 10];
      const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
      // A plucked string: bright at the start, closing quickly.
      function pluck(t, midi, vol, dst) {
        const o = ac.createOscillator(), o2 = ac.createOscillator(), f = ac.createBiquadFilter(), g = ac.createGain(), fq = hz(midi);
        o.type = "sawtooth"; o2.type = "triangle"; o.frequency.value = fq; o2.frequency.value = fq * 2.003; f.type = "lowpass"; f.Q.value = 2.5; f.frequency.setValueAtTime(fq * 7, t); f.frequency.exponentialRampToValueAtTime(fq * 1.3, t + 0.3);
        env(g, t, 0.004, vol * 0.4, 0.5); o.connect(f); o2.connect(f); f.connect(g); g.connect(dst || mus); o.start(t); o2.start(t); o.stop(t + 0.6); o2.stop(t + 0.6); voice(o);
      }
      function drum(t, f, vol) { tone(t, 0.22, "sine", f, f * 0.45, vol, 0.002, mus); noise(t, 0.04, "bandpass", 900, 1, vol * 0.4, 0.001, mus); }
      bus.on("round", () => { if (!live()) return; const t = ac.currentTime + 0.05; drum(t, 110, 0.7); drum(t + 0.3, 82, 0.8); [50, 54, 55, 57].forEach((m, i) => pluck(t + 0.6 + i * 0.16, m + 12, 0.5)); });
      bus.on("live", () => { if (!live()) return; const t = ac.currentTime; drum(t, 73, 0.9); pluck(t, 74, 0.55); pluck(t + 0.02, 69, 0.4); });
      bus.on("end", (d) => {
        if (!live()) return; const t = ac.currentTime + 0.25, me = ents[mySlot >= 0 ? mySlot : camSlot], won = me && d.win === me.team;
        (won ? [62, 66, 69, 74, 78] : [69, 67, 63, 62, 50]).forEach((m, i) => pluck(t + i * (won ? 0.12 : 0.19), m, 0.6)); drum(t, won ? 110 : 62, 0.7);
      });
      bus.on("over", (d) => { if (!live()) return; const t = ac.currentTime + 0.4, me = ents[mySlot >= 0 ? mySlot : camSlot], won = me && d.pair === me.pair; (won ? [62, 66, 69, 74, 69, 74, 78, 81, 86] : [74, 70, 69, 67, 63, 62, 57, 50]).forEach((m, i) => pluck(t + i * 0.15, m, 0.65)); drum(t, 73, 0.8); drum(t + 0.6, 73, 0.8); });
      bus.on("buy", (d) => { if (live() && d.s === mySlot) { const t = ac.currentTime, dst = near(0.4, 0); tone(t, 0.05, "triangle", 1568, 0, 0.5, 0.001, dst); tone(t + 0.07, 0.09, "triangle", 2093, 0, 0.5, 0.001, dst); } });
      bus.on("nobuy", (d) => { if (live() && d.s === mySlot) tone(ac.currentTime, 0.12, "square", 147, 0, 0.2, 0.004, near(0.4, 0)); });
      bus.on("uitick", () => { if (live()) tone(ac.currentTime, 0.025, "triangle", 1175, 0, 0.3, 0.001, near(0.3, 0)); });

      /* ---- the place: wind, cicadas, cloth on the lines, a dove now and then ---- */
      function startBed() {
        const wind = ac.createBufferSource(), wf = ac.createBiquadFilter(), wg = ac.createGain(), cic = ac.createBufferSource(), cf = ac.createBiquadFilter(), cg = ac.createGain(), trem = ac.createOscillator(), tg = ac.createGain();
        wind.buffer = noiseBuf; wind.loop = true; wf.type = "lowpass"; wf.frequency.value = 420; wf.Q.value = 0.4; wg.gain.value = 0.12; wind.connect(wf); wf.connect(wg); wg.connect(bed);
        cic.buffer = noiseBuf; cic.loop = true; cic.playbackRate.value = 1.31; cf.type = "bandpass"; cf.frequency.value = 5600; cf.Q.value = 11; cg.gain.value = 0.02;
        trem.type = "sawtooth"; trem.frequency.value = 17; tg.gain.value = 0.02; trem.connect(tg); tg.connect(cg.gain); cic.connect(cf); cf.connect(cg); cg.connect(bed);
        wind.start(); cic.start(); trem.start();
        bedNodes = { wg, wf, cg };
      }
      function frame(dt) {
        if (!ac) return;
        const want = settings.sound ? 0.9 : 0;
        if (Math.abs(out.gain.value - want) > 0.01) out.gain.setTargetAtTime(want, ac.currentTime, 0.05);
        if (!live()) return;
        const t = ac.currentTime;
        L.x = camera.position.x; L.y = camera.position.y; L.z = camera.position.z; L.rx = Math.cos(cam.yaw); L.rz = -Math.sin(cam.yaw);
        // Under a roof the town goes quiet.
        inside = damp(inside, U.uExposure.value > 0.62 ? 1 : 0, 2, dt);
        bed.gain.setTargetAtTime(1.0 * (1 - inside * 0.6), t, 0.3);
        bedNodes.wg.gain.setTargetAtTime(0.09 + 0.07 * Math.sin(simTime * 0.23) * Math.sin(simTime * 0.071), t, 0.8);
        bedNodes.cg.gain.setTargetAtTime(0.016 + 0.012 * Math.max(0, Math.sin(simTime * 0.11)), t, 1.2);
        nextFlap -= dt; nextDove -= dt;
        if (nextFlap <= 0) { nextFlap = 5 + Math.random() * 9; const g = ac.createGain(); g.gain.value = 0.5; g.connect(bed); noise(t, 0.3, "lowpass", 800, 0.6, 0.12, 0.08, g, 400); noise(t + 0.22, 0.2, "lowpass", 1000, 0.6, 0.08, 0.05, g); }
        if (nextDove <= 0) { nextDove = 18 + Math.random() * 30; const g = ac.createGain(); g.gain.value = 0.5; g.connect(bed); tone(t, 0.22, "sine", 470, 430, 0.06, 0.05, g); tone(t + 0.34, 0.2, "sine", 520, 470, 0.07, 0.04, g); tone(t + 0.62, 0.5, "sine", 480, 400, 0.07, 0.06, g); }
        // With the charge set, a pulse under everything that quickens as the time goes.
        if (G.started && G.phase === "planted" && G.bomb.st === "planted" && t >= nextBeat) {
          const left = Math.max(0, G.bomb.boomAt - now()), gap = left < 6 ? 0.3 : left < 14 ? 0.42 : left < 24 ? 0.56 : 0.72;
          drum(t, beatNo % 4 === 0 ? 73 : 55, beatNo % 4 === 0 ? 0.55 : 0.3);
          if (beatNo % 4 === 2) pluck(t, 50 + HIJAZ[(beatNo * 3) % 7], 0.3);
          if (left < 14 && beatNo % 2 === 1) pluck(t, 62 + HIJAZ[(beatNo * 5) % 7], 0.22);
          beatNo++; nextBeat = t + gap;
        }
      }
      bus.on("gesture", start);
      bus.on("settings", () => { if (settings.sound) start(); });
      ctx.onDestroy(() => { try { if (ac) ac.close(); } catch (e) { /* already closed */ } });
      // For the tests: how loud the output is right now (nobody can listen to a test run, but a meter can).
      let an = null, buf = null;
      function meter() { if (!ac) return null; if (!an) { an = ac.createAnalyser(); an.fftSize = 2048; buf = new Float32Array(2048); out.connect(an); } an.getFloatTimeDomainData(buf); let pk = 0, sq = 0; for (let i = 0; i < buf.length; i++) { const v = Math.abs(buf[i]); if (v > pk) pk = v; sq += v * v; } return { peak: +pk.toFixed(3), rms: +Math.sqrt(sq / buf.length).toFixed(4), state: ac.state, voices }; }
      return { frame, start, meter, get on() { return !!ac; }, get voices() { return voices; } };
    })();
