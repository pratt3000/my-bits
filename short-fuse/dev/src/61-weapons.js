
    /* ================================================================ *
     * BODIES IN MOTION, AND SHOOTING
     * The same code moves the local player and the bots; remote people are drawn from
     * what they send. Forward for yaw 0 is north (-z); yaw grows to the left.
     * ================================================================ */
    const input = { mx: 0, mz: 0, lookX: 0, lookY: 0, fire: false, fireTap: false, jump: false, crouchTap: false, reload: false, swap: false, use: false, scopeTap: false, drop: false };
    const fwdX = (yaw) => -Math.sin(yaw), fwdZ = (yaw) => -Math.cos(yaw);
    const eyeY = (e) => e.y + lerp(EYE_H, EYE_H_CROUCH, e.crouchAmt);
    const viewYaw = (e) => e.yaw - e.recX * DEG, viewPitch = (e) => clamp(e.pitch + e.recY * DEG, -1.55, 1.55);
    const curWeapon = (e) => WEAPONS[e.cur] || WEAPONS.pistol;
    function maxSpeed(e) {
      const w = curWeapon(e);
      let s = e.scoped && w.scopedSpeed ? w.scopedSpeed : w.speed;
      s *= lerp(1, 0.34, e.crouchAmt);
      if (e.wet) s *= 0.72;
      if (e.planting >= 0 || e.defusing >= 0 || G.phase === "freeze") s = 0;
      return s;
    }
    // Source-style ground friction and acceleration, in metres.
    function accelBody(e, wx, wz, wish, dt) {
      if (e.ground) {
        const sp = hypot2(e.vx, e.vz);
        if (sp > 0.0001) { const drop = Math.max(sp, 1.9) * 5.2 * dt, k = Math.max(0, sp - drop) / sp; e.vx *= k; e.vz *= k; }
        const add = wish - (e.vx * wx + e.vz * wz);
        if (add > 0) { const a = Math.min(add, 5.6 * dt * Math.max(wish, 3)); e.vx += wx * a; e.vz += wz * a; }
      } else {
        const cap = Math.min(wish, 0.8), add = cap - (e.vx * wx + e.vz * wz);
        if (add > 0) { const a = Math.min(add, 12 * dt * wish); e.vx += wx * a; e.vz += wz * a; }
      }
    }
    // Everything a body does in one tick once its wishes are known.
    function bodyTick(e, wx, wz, wishFrac, wantJump, dt) {
      const top = maxSpeed(e), wish = top * clamp01(wishFrac);
      accelBody(e, wx, wz, wish, dt);
      if (wantJump && e.ground && top > 0) { e.vy = JUMP_V; e.ground = false; bus.emit("jump", e); }
      const wasAir = !e.ground;
      const landed = stepBody(e, dt);
      e.crouchAmt = approach(e.crouchAmt, e.crouch, dt * 7);
      if (e.crouch < 0.5 && e.crouchAmt > 0.02 && ceilingAt(e.x, e.z, e.y + BODY_H_CROUCH, BODY_R * 0.9) < e.y + BODY_H) e.crouchAmt = Math.max(e.crouchAmt, 0.98);   // no room to stand
      e.speed = hypot2(e.vx, e.vz);
      const full = curWeapon(e).speed;
      e.noisy = e.ground && e.speed > full * 0.56;
      if (e.ground && e.speed > 0.4) {
        e.stepAcc += e.speed * dt;
        const stride = e.noisy ? 1.85 : 1.25;
        if (e.stepAcc >= stride) { e.stepAcc -= stride; if (e.noisy || e.wet) bus.emit("step", e, e.wet ? 1 : 0); }
      }
      if (landed && wasAir) bus.emit("land", e, e.fall);
      // Weapon clocks.
      const w = curWeapon(e);
      if (e.fireCd > 0) e.fireCd -= dt;
      if (e.drawT > 0) e.drawT -= dt;
      e.sprayRest += dt;
      e.heat = Math.max(0, e.heat - dt * (0.7 + e.heat * w.recover * 0.45));
      if (e.sprayRest > w.interval * 1.7) {
        const k = Math.exp(-w.recover * dt);
        e.recX *= k; e.recY *= k;
        if (e.sprayRest > 0.42) e.shotIdx = 0; else if (e.shotIdx > 0 && e.sprayRest > w.interval * 3) e.shotIdx = Math.max(0, e.shotIdx - dt * 14);
      }
      if (e.reloadT > 0) {
        e.reloadT -= dt;
        if (e.reloadT <= 0) { const a = e.ammo[e.cur]; if (a) { const take = Math.min(w.mag - a[0], a[1]); a[0] += take; a[1] -= take; } bus.emit("reloaded", e); }
      }
      e.hurtT += dt; e.spotT += dt;
    }
    function startReload(e) {
      const w = curWeapon(e), a = e.ammo[e.cur];
      if (!a || e.reloadT > 0 || a[0] >= w.mag || a[1] <= 0 || !e.alive) return false;
      e.reloadT = w.reload; e.scoped = false; bus.emit("reload", e); return true;
    }
    function switchWeapon(e, id) {
      if (!id || id === e.cur || (id !== e.prim && id !== e.sec)) return false;
      e.cur = id; e.reloadT = 0; e.drawT = WEAPONS[id].slot === 0 ? 0.55 : 0.38; e.scoped = false; e.shotIdx = 0; e.recX = e.recY = 0; e.heat = 0; e.fireCd = Math.max(e.fireCd, 0);
      bus.emit("switch", e); return true;
    }
    // How wide the cone is right now, in degrees.
    function inaccuracy(e) {
      const w = curWeapon(e);
      if (w.zoom && e.scoped) return (e.speed < 0.8 && e.ground ? w.scopedInacc : 1.2 + e.speed * 0.5) + (e.ground ? 0 : w.inacc[3]);
      let a = lerp(w.inacc[0], w.inacc[1], e.crouchAmt);
      const mv = clamp01((e.speed / w.speed - 0.34) / 0.61);
      a += w.inacc[2] * Math.pow(mv, 0.6);
      if (!e.ground) a += w.inacc[3];
      return a + e.heat;
    }

    /* ---- where bullets go ---- */
    const _hit = { ent: null, zone: 0, t: 0 };
    function rayCyl(ox, oy, oz, dx, dy, dz, cx, cz, r, ya, yb) {
      const px = ox - cx, pz = oz - cz, a = dx * dx + dz * dz;
      if (a < 1e-9) return -1;
      const b = px * dx + pz * dz, c = px * px + pz * pz - r * r, disc = b * b - a * c;
      if (disc < 0) return -1;
      const s = Math.sqrt(disc), t0 = (-b - s) / a, t1 = (-b + s) / a;
      if (t1 < 0) return -1;
      let t = Math.max(0, t0);
      let y = oy + dy * t;
      if (y < ya || y > yb) {
        // Came in through the top or the bottom.
        if (Math.abs(dy) < 1e-9) return -1;
        const tc = ((y < ya ? ya : yb) - oy) / dy;
        if (tc < t || tc > t1) return -1;
        t = tc;
      }
      return t;
    }
    function raySphere(ox, oy, oz, dx, dy, dz, cx, cy, cz, r) {
      const px = ox - cx, py = oy - cy, pz = oz - cz, b = px * dx + py * dy + pz * dz, c = px * px + py * py + pz * pz - r * r, disc = b * b - c;
      if (disc < 0) return -1;
      const t = -b - Math.sqrt(disc);
      return t >= 0 ? t : (c < 0 ? 0 : -1);
    }
    // Where the head is. It follows the stance that is drawn (52-chars.js): ahead of the feet and lower than the eye its
    // owner looks out of, over the stock of a long weapon, further forward and down when looking down, lower in a crouch
    // and lower again while setting or clearing the charge. tests/hitpose.mjs holds the drawing and this together.
    const _head = { x: 0, y: 0, z: 0 };
    function headAt(e) {
      const long = curWeapon(e).slot === 0, cr = e.crouchAmt, p = clamp(e.pitch, -1.2, 1.2), fx_ = fwdX(e.yaw), fz_ = fwdZ(e.yaw);
      const mv = clamp01(e.speed / 2), mf = clamp((e.vx * fx_ + e.vz * fz_) / 2, -0.6, 1), act = e.planting >= 0 || e.defusing >= 0 ? 1 : 0;
      const dn = Math.max(-p, 0) * mv * cr;
      const F = (long ? 0.16 : 0.1) - 0.26 * p + mf * 0.03 + mv * cr * 0.1 + act * 0.31 - dn * (long ? 0.12 : 0.04), R = (long ? 0.12 - 0.07 * p + 0.07 * mv * cr : 0.02) * (1 - act);
      _head.x = e.x + fx_ * F - fz_ * R; _head.z = e.z + fz_ * F + fx_ * R;
      _head.y = e.y + lerp(long ? 1.52 : 1.56, long ? 1.07 : 1.12, cr) + (p < 0 ? 0.16 : 0.05 + 0.08 * cr) * p + mv * (0.08 * cr - 0.03) - dn * 0.07 - act * lerp(0.49, 0.11, cr);
      return _head;
    }
    // Hit shapes follow the pose: the head, then chest, stomach, legs.
    function rayEnt(e, ox, oy, oz, dx, dy, dz, maxT) {
      const k = lerp(1, 0.74, e.crouchAmt), h = headAt(e), cf = 0.05 - 0.08 * clamp(e.pitch, -1, 1) + (e.planting >= 0 || e.defusing >= 0 ? 0.18 : 0), cx = e.x + fwdX(e.yaw) * cf, cz = e.z + fwdZ(e.yaw) * cf;      // the trunk is carried ahead of the feet
      let best = maxT, zone = -1, t;
      t = raySphere(ox, oy, oz, dx, dy, dz, h.x, h.y, h.z, 0.15); if (t >= 0 && t < best) { best = t; zone = ZONE_HEAD; }
      t = rayCyl(ox, oy, oz, dx, dy, dz, cx, cz, 0.26, e.y + 0.98 * k, e.y + 1.45 * k); if (t >= 0 && t < best) { best = t; zone = ZONE_CHEST; }
      t = rayCyl(ox, oy, oz, dx, dy, dz, e.x, e.z, 0.235, e.y + 0.74 * k, e.y + 0.98 * k); if (t >= 0 && t < best) { best = t; zone = ZONE_GUT; }
      t = rayCyl(ox, oy, oz, dx, dy, dz, e.x, e.z, 0.21, e.y + 0.02, e.y + 0.74 * k); if (t >= 0 && t < best) { best = t; zone = ZONE_LEG; }
      if (zone < 0) return false;
      _hit.t = best; _hit.zone = zone; _hit.ent = e;
      return true;
    }
    const _dir = { x: 0, y: 0, z: 0 };
    function aimDir(yaw, pitch, spreadDeg, seed) {
      const cp = Math.cos(pitch);
      let x = -Math.sin(yaw) * cp, y = Math.sin(pitch), z = -Math.cos(yaw) * cp;
      if (spreadDeg > 0) {
        const r = rng(seed), ang = r() * TAU, rad = spreadDeg * DEG * Math.sqrt(r());
        // Two axes across the aim: right, and up-ish.
        const rx = Math.cos(yaw), rz = -Math.sin(yaw);
        const ux = Math.sin(yaw) * Math.sin(pitch), uy = cp, uz = Math.cos(yaw) * Math.sin(pitch);
        const a = Math.cos(ang) * rad, b = Math.sin(ang) * rad;
        x += rx * a + ux * b; y += uy * b; z += rz * a + uz * b;
        const l = Math.sqrt(x * x + y * y + z * z); x /= l; y /= l; z /= l;
      }
      _dir.x = x; _dir.y = y; _dir.z = z;
      return _dir;
    }
    // One bullet. real = this phone decides the hit (my own shots, and the host's bots).
    function fireShot(e, real) {
      const w = curWeapon(e), a = e.ammo[e.cur];
      if (real) { a[0]--; e.shots++; }
      const vy = viewYaw(e), vp = viewPitch(e);
      const d = aimDir(vy, vp, inaccuracy(e), (e.slot * 7919 + e.shots * 104729 + G.matchId * 13) >>> 0);
      const ox = e.x, oy = eyeY(e), oz = e.z, dx = d.x, dy = d.y, dz = d.z;
      let tw = rayWorld(ox, oy, oz, dx || 1e-9, dy || 1e-9, dz || 1e-9, 220, false);
      const wallT = tw < 0 ? 220 : tw, wall = tw >= 0 ? { x: rayHit.x, y: rayHit.y, z: rayHit.z, nx: rayHit.nx, ny: rayHit.ny, nz: rayHit.nz, surf: rayHit.surf } : null;
      let victim = null, zone = 0, vt = wallT;
      for (const o of ents) if (o !== e && o.alive && o.team !== e.team && rayEnt(o, ox, oy, oz, dx, dy, dz, vt)) { victim = o; zone = _hit.zone; vt = _hit.t; }
      const endT = victim ? vt : wallT;
      bus.emit("shot", e, { ox, oy, oz, dx, dy, dz, t: endT, wall: victim ? null : wall, victim, zone, w });
      if (real) {
        // Recoil: the view climbs along the weapon's pattern; the bullets go where the view is.
        const i = Math.min(w.spray.length - 1, Math.round(e.shotIdx) + 1), p0 = w.spray[Math.max(0, i - 1)], p1 = w.spray[i];
        const sc = lerp(1, 0.8, e.crouchAmt);
        e.recX += (p1[0] - p0[0]) * sc; e.recY += (p1[1] - p0[1]) * sc + (i === 1 ? w.recoilUp * 0.35 : 0);
        e.shotIdx = i; e.sprayRest = 0; e.heat = Math.min(3.5, e.heat + (w.auto ? 0.16 : 0.5) * w.kick);
        e.fireCd = w.interval; e.lastShotT = simTime;
        if (w.zoom) e.scoped = false;
        if (victim) { if (isHost()) hostDamage(victim, e.slot, w.id, zone, vt); else netSend("hit", { v: victim.slot, z: zone, w: w.n, d: +vt.toFixed(1) }); bus.emit("hitmark", e, victim, zone); }
        if (a[0] <= 0 && a[1] > 0) after(0.25, () => { if (e.alive && e.cur === w.id) startReload(e); });
      }
    }
    function canFire(e) { const a = e.ammo[e.cur]; return e.alive && canAct() && e.fireCd <= 0 && e.reloadT <= 0 && e.drawT <= 0 && a && a[0] > 0 && e.planting < 0 && e.defusing < 0; }

    /* ---- the local player ---- */
    const aim = { assist: 0, target: null, dyaw: 0, dpitch: 0, onT: 0 }, look = { vx: 0, vy: 0 };
    // A thumb on glass is not a mouse. Near an enemy the view slows down and leans towards them a
    // little while it is being moved; with auto fire on, the weapon fires once the sights are truly on.
    function aimHelp(e, dt) {
      let best = null, bestAng = 0.105;
      const ey = eyeY(e), yaw = viewYaw(e), pit = viewPitch(e), cp = Math.cos(pit), ax = -Math.sin(yaw) * cp, ay = Math.sin(pit), az = -Math.cos(yaw) * cp;
      if (canAct()) for (const o of ents) {
        if (!o.alive || o.team === e.team) continue;
        const tx = o.x - e.x, ty = o.y + lerp(1.22, 0.9, o.crouchAmt) - ey, tz = o.z - e.z, d = Math.hypot(tx, ty, tz);
        if (d > 55 || d < 0.5) continue;
        const ang = Math.acos(clamp((tx * ax + ty * ay + tz * az) / d, -1, 1));
        if (ang < bestAng && lineClear(e.x, ey, e.z, o.x, o.y + 1.2, o.z)) { bestAng = ang; best = o; aim.dyaw = angDiff(yaw, Math.atan2(-tx, -tz)); aim.dpitch = Math.asin(ty / d) - pit; }
      }
      aim.target = best; aim.assist = damp(aim.assist, best ? clamp01(1.15 - bestAng / 0.09) : 0, 14, dt);
      if (settings.autoFire && best && !(curWeapon(e).zoom && !e.scoped)) {
        const tw = rayWorld(e.x, ey, e.z, ax || 1e-9, ay || 1e-9, az || 1e-9, 80, false), lim = tw < 0 ? 80 : tw; let hit = false;
        for (const o of ents) if (o.alive && o.team !== e.team && rayEnt(o, e.x, ey, e.z, ax, ay, az, lim)) hit = true;
        aim.onT = hit ? aim.onT + dt : 0;
      } else aim.onT = 0;
    }
    function tickMe(e, dt) {
      // Look.
      if (e.alive) aimHelp(e, dt); else { aim.assist = 0; aim.target = null; aim.onT = 0; }
      const sens = 0.0052 * settings.sens * (e.scoped ? 0.32 : 1) * (1 - aim.assist * 0.45), moving = Math.abs(input.lookX) + Math.abs(input.lookY) > 0.4 || Math.abs(input.mx) + Math.abs(input.mz) > 0.2;
      e.yaw = wrapPi(e.yaw - input.lookX * sens); e.pitch = clamp(e.pitch - input.lookY * sens, -1.5, 1.5);
      if (aim.target && moving) { e.yaw = wrapPi(e.yaw + aim.dyaw * 0.055 * aim.assist); e.pitch = clamp(e.pitch + aim.dpitch * 0.04 * aim.assist, -1.5, 1.5); }
      look.vx = damp(look.vx, input.lookX / dt, 30, dt); look.vy = damp(look.vy, input.lookY / dt, 30, dt);     // how fast the view is turning, for the weapon's lag
      input.lookX = 0; input.lookY = 0;
      if (!e.alive) return;
      // Move: the stick is analogue, so a gentle push is a quiet walk.
      let mx = input.mx, mz = input.mz, mag = Math.min(1, Math.hypot(mx, mz));
      if (mag > 0.001) { mx /= Math.hypot(input.mx, input.mz); mz /= Math.hypot(input.mx, input.mz); }
      const fx_ = fwdX(e.yaw), fz_ = fwdZ(e.yaw), rx = Math.cos(e.yaw), rz = -Math.sin(e.yaw);
      const wx = fx_ * mz + rx * mx, wz = fz_ * mz + rz * mx;
      if (input.crouchTap) { e.crouch = e.crouch ? 0 : 1; input.crouchTap = false; }
      const frac = mag < 0.12 ? 0 : mag < 0.62 ? 0.5 * (mag / 0.62) : lerp(0.5, 1, (mag - 0.62) / 0.3);
      bodyTick(e, wx, wz, Math.min(1, frac), input.jump, dt);
      input.jump = false;
      // Weapon.
      const w = curWeapon(e);
      if (input.swap) { input.swap = false; switchWeapon(e, e.cur === e.prim ? e.sec : (e.prim || e.sec)); }
      if (input.reload) { input.reload = false; startReload(e); }
      if (input.scopeTap) { input.scopeTap = false; if (w.zoom && e.reloadT <= 0 && e.drawT <= 0) e.scoped = !e.scoped; }
      const auto = aim.onT > (w.auto ? 0.08 : 0.14);
      const wantFire = w.auto ? input.fire || auto : input.fireTap || (auto && e.fireCd <= 0);
      if (wantFire && canFire(e)) fireShot(e, true);
      else if (input.fireTap && e.alive && canAct() && e.ammo[e.cur] && e.ammo[e.cur][0] <= 0 && e.reloadT <= 0) { if (!startReload(e)) bus.emit("dry", e); }
      input.fireTap = false;
      // Plant and defuse are held.
      const b = G.bomb;
      const wantPlant = input.use && G.phase === "live" && b.st === "carried" && b.c === e.slot && inSite(e.x, e.z) && e.ground;
      const wantDefuse = input.use && G.phase === "planted" && e.team === TEAM_W && Math.hypot(e.x - b.x, e.z - b.z) < 1.7;
      if (wantPlant !== (e.planting >= 0 || e.reqPlant === true)) { e.reqPlant = wantPlant; request("actreq", { k: "plant", on: wantPlant ? 1 : 0 }); }
      if (wantDefuse !== (e.defusing >= 0 || e.reqDefuse === true)) { e.reqDefuse = wantDefuse; request("actreq", { k: "defuse", on: wantDefuse ? 1 : 0 }); }
      if (e.planting < 0 && !wantPlant) e.reqPlant = false;
      if (e.defusing < 0 && !wantDefuse) e.reqDefuse = false;
      if (input.drop) { input.drop = false; request("drop", {}); }
    }
    // A request to the host: handled on the spot when this phone is the host.
    function request(type, d) { if (isHost()) hostRequest(mySlot, type, d); else netSend(type, d); }
