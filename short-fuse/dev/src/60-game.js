
    /* ================================================================ *
     * THE MATCH
     * Four slots: 0 and 1 are one pair, 2 and 3 the other. A pair plays one side, then they
     * swap. The host (or the only player, when there is no room) owns the rules: it starts
     * and ends rounds, judges damage, runs the bots and the charge, and hands out money.
     * Everything it decides goes out as an event that every phone applies the same way.
     * ================================================================ */
    const ents = [];
    function makeEnt(slot) {
      return {
        slot, pair: slot < 2 ? 0 : 1, team: slot < 2 ? TEAM_R : TEAM_W, bot: true, pid: null, name: "", alive: false, here: true,
        hp: 100, armor: 0, helmet: false, kit: false, money: RULES.startMoney, prim: null, sec: "pistol", cur: "pistol", ammo: {},
        x: 0, y: 0, z: 0, px: 0, py: 0, pz: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, crouch: 0, crouchAmt: 0, ground: true, surf: 0, wet: false, fall: 0,
        speed: 0, noisy: false, stepAcc: 0, fireCd: 0, shotIdx: 0, sprayRest: 9, heat: 0, reloadT: 0, drawT: 0, scoped: false, recX: 0, recY: 0,
        shots: 0, shotsSeen: 0, lastShotT: -9, k: 0, d: 0, a: 0, dealt: 0, planting: -1, defusing: -1, dieT: 0, hurtT: 9, flashT: 0, spotT: 9,
        buf: [], ai: null, vis: null, lastHitBy: -1,
      };
    }
    for (let i = 0; i < 4; i++) ents.push(makeEnt(i));
    const G = {
      phase: "idle",                  // idle | freeze | live | planted | end | over
      round: 0, score: [0, 0], sideA: TEAM_R, phaseEnd: 0, liveAt: 0, losses: [0, 0], matchId: 1, lastWin: null, over: null,
      bomb: { st: "none", c: -1, x: 0, y: 0, z: 0, at: 0, boomAt: 0, by: -1, df: -1, dfAt: 0, dfEnd: 0 },
      started: false,
    };
    let mySlot = 0, simTime = 0, specSlot = -1;
    const net = { live: false, host: true, room: null };                 // filled in by the net layer
    const now = () => (net.live ? net.room.now() / 1000 : simTime);
    const isHost = () => !net.live || net.host;
    const meEnt = () => (mySlot >= 0 ? ents[mySlot] : null);
    const teamOfPair = (pair) => (pair === 0 ? G.sideA : 1 - G.sideA);
    const aliveOn = (team) => { let n = 0; for (const e of ents) if (e.alive && e.team === team) n++; return n; };
    const inSite = (x, z) => x > MAP.site.x0 && x < MAP.site.x1 && z > MAP.site.z0 && z < MAP.site.z1;
    const zoneName = (x, z) => { for (const zn of MAP.zones) if (x >= zn.x0 && x <= zn.x1 && z >= zn.z0 && z <= zn.z1) return zn.n; return ""; };
    const canAct = () => G.phase === "live" || G.phase === "planted";
    // Who the bot brain drives: the bots, and in tests the player's own seat too.
    const driven = (e) => e.bot || !!(TEST && TEST.autoplay && e.slot === mySlot);

    function giveWeapon(e, id) {
      const w = WEAPONS[id];
      if (w.slot === 0) e.prim = id; else e.sec = id;
      e.ammo[id] = [w.mag, w.reserve];
    }
    function resetLoadout(e) { e.prim = null; e.sec = "pistol"; e.ammo = {}; giveWeapon(e, "pistol"); e.armor = 0; e.helmet = false; e.kit = false; e.cur = "pistol"; }
    function refill(e) { for (const id of [e.prim, e.sec]) if (id) { const w = WEAPONS[id]; e.ammo[id] = [w.mag, w.reserve]; } }
    function placeAt(e, sp) {
      e.x = e.px = sp.x; e.z = e.pz = sp.z; e.y = e.py = sp.y !== undefined ? sp.y : floorAt(sp.x, sp.z, 1, 0.2).y; e.vx = e.vy = e.vz = 0; e.yaw = sp.yaw; e.pitch = 0; e.ground = true;
      e.crouch = 0; e.crouchAmt = 0; e.fireCd = 0; e.shotIdx = 0; e.heat = 0; e.reloadT = 0; e.drawT = 0.5; e.scoped = false; e.recX = e.recY = 0; e.planting = -1; e.defusing = -1;
      e.buf.length = 0; e.hurtT = 9; e.dieT = 0; e.stepAcc = 0; e.speed = 0;
    }

    /* ---- snapshots: the whole match in a few hundred bytes (late joiners, new hosts) ---- */
    function packSlots() {
      return ents.map(e => [e.pair, e.bot ? 0 : 1, e.pid || 0, e.name, e.alive ? 1 : 0, e.hp, e.armor, e.helmet ? 1 : 0, e.kit ? 1 : 0, e.money, e.prim ? WEAPONS[e.prim].n : -1, WEAPONS[e.sec].n, e.k, e.d, e.a, e.here ? 1 : 0]);
    }
    function unpackSlots(list) {
      list.forEach((s, i) => {
        const e = ents[i];
        e.bot = !s[1]; e.pid = s[2] || null; e.name = s[3]; e.alive = !!s[4]; e.hp = s[5]; e.armor = s[6]; e.helmet = !!s[7]; e.kit = !!s[8]; e.money = s[9];
        const prim = s[10] >= 0 ? WEAPON_IDS[s[10]] : null, sec = WEAPON_IDS[s[11]];
        if (prim !== e.prim) { e.prim = prim; if (prim) e.ammo[prim] = e.ammo[prim] || [WEAPONS[prim].mag, WEAPONS[prim].reserve]; }
        if (sec !== e.sec) { e.sec = sec; e.ammo[sec] = e.ammo[sec] || [WEAPONS[sec].mag, WEAPONS[sec].reserve]; }
        if (e.cur !== e.prim && e.cur !== e.sec) e.cur = e.prim || e.sec;
        e.k = s[12]; e.d = s[13]; e.a = s[14]; e.here = !!s[15]; e.team = teamOfPair(e.pair);
      });
    }
    const packMatch = () => ({ id: G.matchId, ph: G.phase, r: G.round, sc: G.score, sa: G.sideA, pe: Math.round(G.phaseEnd * 1000), la: Math.round(G.liveAt * 1000), lo: G.losses, lw: G.lastWin, ov: G.over,
      b: [G.bomb.st, G.bomb.c, +G.bomb.x.toFixed(2), +G.bomb.y.toFixed(2), +G.bomb.z.toFixed(2), Math.round(G.bomb.boomAt * 1000), G.bomb.by], s: packSlots() });
    function applyMatch(m) {
      G.matchId = m.id; G.phase = m.ph; G.round = m.r; G.score = m.sc.slice(); G.sideA = m.sa; G.phaseEnd = m.pe / 1000; G.liveAt = m.la / 1000; G.losses = m.lo.slice(); G.lastWin = m.lw; G.over = m.ov;
      const b = m.b; G.bomb.st = b[0]; G.bomb.c = b[1]; G.bomb.x = b[2]; G.bomb.y = b[3]; G.bomb.z = b[4]; G.bomb.boomAt = b[5] / 1000; G.bomb.by = b[6];
      unpackSlots(m.s);
    }

    /* ---- authoritative events: emitted by the host, applied by everyone ---- */
    const reducers = {
      // A round begins: everyone to their spawn, the charge to one Raider, freeze time.
      rs(d) {
        applyMatch(d.m);
        G.started = true;
        const seed = rng(d.seed);
        const used = [0, 0], off = [seed.int(4), seed.int(4)];
        for (const e of ents) {
          e.dealt = 0; e.lastHitBy = -1;
          if (!e.alive) continue;
          const list = e.team === TEAM_R ? MAP.spawns.R : MAP.spawns.W;
          placeAt(e, list[(off[e.team] + used[e.team]++) % list.length]);
          e.cur = e.prim || e.sec;
          refill(e);
          if (driven(e) && isHost()) botReset(e);
        }
        fx.clearRound();
        bus.emit("round", d);
      },
      go(d) { G.phase = "live"; G.phaseEnd = d.end / 1000; G.liveAt = d.at / 1000; bus.emit("live"); },
      dmg(d) {
        const v = ents[d.v]; if (!v) return;
        v.hp = d.hp; v.armor = d.ar; v.hurtT = 0; v.lastHitBy = d.by;
        if (d.by >= 0) ents[d.by].dealt += d.d;
        bus.emit("dmg", d);
      },
      kill(d) {
        const v = ents[d.v]; if (!v) return;
        v.alive = false; v.hp = 0; v.d = d.vd; v.dieT = 0; v.planting = -1; v.defusing = -1; v.scoped = false;
        if (d.by >= 0) { const k = ents[d.by]; k.k = d.kk; k.money = d.km; }
        if (d.as >= 0) ents[d.as].a++;
        bus.emit("kill", d);
      },
      buy(d) {
        const e = ents[d.s]; if (!e) return;
        e.money = d.m; e.armor = d.ar; e.helmet = !!d.he; e.kit = !!d.kit;
        const prim = d.p >= 0 ? WEAPON_IDS[d.p] : null, sec = WEAPON_IDS[d.q];
        if (prim && prim !== e.prim) { giveWeapon(e, prim); e.cur = prim; e.drawT = 0.5; }
        if (sec !== e.sec) { giveWeapon(e, sec); if (!e.prim) { e.cur = sec; e.drawT = 0.4; } }
        bus.emit("buy", d);
      },
      nobuy(d) { bus.emit("nobuy", d); },
      // The charge changes hands or state.
      bomb(d) {
        const b = G.bomb, was = b.st;
        b.st = d.st; b.c = d.c; b.x = d.x; b.y = d.y; b.z = d.z; b.by = d.by === undefined ? b.by : d.by;
        if (d.st === "planted") { b.at = d.at / 1000; b.boomAt = d.boom / 1000; G.phase = "planted"; G.phaseEnd = b.boomAt; for (const e of ents) e.planting = -1; }
        if (d.st === "defused" || d.st === "exploded") { b.df = -1; for (const e of ents) e.defusing = -1; }
        bus.emit("bomb", d, was);
      },
      // Somebody starts or stops planting or defusing.
      act(d) {
        const e = ents[d.s]; if (!e) return;
        if (d.k === "plant") e.planting = d.on ? d.end / 1000 : -1;
        else { e.defusing = d.on ? d.end / 1000 : -1; G.bomb.df = d.on ? d.s : (G.bomb.df === d.s ? -1 : G.bomb.df); G.bomb.dfEnd = d.on ? d.end / 1000 : 0; G.bomb.dfAt = d.on ? d.at / 1000 : 0; }
        bus.emit("act", d);
      },
      end(d) {
        G.phase = "end"; G.phaseEnd = d.next / 1000; G.score = d.sc.slice(); G.lastWin = { team: d.win, why: d.why, pair: d.pair, mvp: d.mvp }; G.losses = d.lo.slice();
        d.money.forEach((m, i) => { ents[i].money = m; });
        for (const e of ents) { e.planting = -1; e.defusing = -1; }
        bus.emit("end", d);
      },
      over(d) { G.phase = "over"; G.over = d; G.phaseEnd = d.next / 1000; bus.emit("over", d); },
      seat(d) { applyMatch(d.m); bus.emit("seat", d); },
    };
    function hostEmit(type, data) {
      reducers[type](data);
      netSend(type, data);
      netSnapshotSoon();
    }

    /* ---- host: rounds ---- */
    function hostNewMatch() {
      G.matchId = (G.matchId + 1 + ((Math.random() * 1e6) | 0)) % 1000000 + 1;
      G.round = 0; G.score = [0, 0]; G.sideA = TEAM_R; G.losses = [0, 0]; G.lastWin = null; G.over = null; G.bomb.st = "none"; G.bomb.c = -1;
      for (const e of ents) { e.k = e.d = e.a = 0; e.money = RULES.startMoney; e.alive = false; resetLoadout(e); }
      hostSeatPlayers(true);
      hostStartRound();
    }
    // Who sits where. People keep their slot; a newcomer takes a bot's; an empty slot gets a bot.
    function hostSeatPlayers(fresh) {
      const people = net.live ? net.room.players.map(p => ({ id: p.id, name: p.name || "Player" })) : [{ id: "solo", name: (ctx.viewer && ctx.viewer.username) || "You" }];
      const ids = new Set(people.map(p => p.id));
      for (const e of ents) if (!e.bot && !ids.has(e.pid)) { e.bot = true; e.pid = null; e.name = ""; }
      const seated = new Set(ents.filter(e => !e.bot).map(e => e.pid));
      // Fill pair by pair so two people face each other and four make two full teams.
      const order = fresh ? [0, 2, 1, 3] : [0, 2, 1, 3].sort((a, b) => ents.filter(e => !e.bot && e.pair === ents[a].pair).length - ents.filter(e => !e.bot && e.pair === ents[b].pair).length);
      for (const p of people) {
        if (seated.has(p.id)) { ents.find(e => e.pid === p.id).name = p.name; continue; }
        const slot = order.find(s => ents[s].bot); if (slot === undefined) break;
        const e = ents[slot]; e.bot = false; e.pid = p.id; e.name = p.name; e.ai = null; seated.add(p.id);
      }
      const names = BOT_NAMES.slice(); const r = rng(G.matchId * 31 + 7);
      for (const e of ents) if (e.bot && !e.name) { let n; do { n = names[r.int(names.length)]; } while (ents.some(o => o.name === n)); e.name = n; }
      for (const e of ents) e.team = teamOfPair(e.pair);
    }
    function hostStartRound() {
      G.round++;
      if (G.round === RULES.swapAfter + 1) {
        G.sideA = 1 - G.sideA; G.losses = [0, 0];
        for (const e of ents) { e.money = RULES.startMoney; resetLoadout(e); e.alive = false; }
      }
      if (G.round === RULES.swapAfter * 2 + 1) for (const e of ents) e.money = Math.max(e.money, 4000);     // the decider
      hostSeatPlayers(false);
      for (const e of ents) {
        if (!e.alive) { const keepArmor = false; e.armor = keepArmor ? e.armor : 0; e.helmet = false; e.kit = false; e.prim = null; e.sec = "pistol"; e.ammo = {}; giveWeapon(e, "pistol"); }
        e.alive = true; e.hp = 100;
      }
      const raiders = ents.filter(e => e.team === TEAM_R);
      const carrier = raiders[(Math.random() * raiders.length) | 0];
      G.phase = "freeze"; G.phaseEnd = now() + RULES.freeze; G.lastWin = null;
      G.bomb.st = "carried"; G.bomb.c = carrier.slot; G.bomb.by = -1; G.bomb.df = -1; G.bomb.boomAt = 0;
      hostEmit("rs", { m: packMatch(), seed: (Math.random() * 1e9) | 0 });
      for (const e of ents) if (driven(e)) botBuy(e);
    }
    function hostEndRound(win, why) {
      if (G.phase === "end" || G.phase === "over") return;
      const pair = teamOfPair(0) === win ? 0 : 1, lose = 1 - win;
      G.score[pair]++;
      const losePair = 1 - pair;
      const objective = why === "boom" || why === "defuse";
      const lossPay = Math.min(RULES.lossMax, RULES.lossBase + RULES.lossStep * G.losses[losePair]);
      G.losses[losePair]++; G.losses[pair] = 0;
      const money = ents.map(e => {
        let m = e.money + (e.team === win ? (objective ? RULES.winObjective : RULES.winElim) : lossPay);
        if (e.team === TEAM_R && lose === TEAM_R && G.bomb.st !== "carried" && G.bomb.by >= 0) m += RULES.plantLossBonus;   // planted but lost
        if (e.team === TEAM_W && win === TEAM_R && why === "time") m = e.money;                                              // (cannot happen; kept for symmetry)
        return Math.min(RULES.maxMoney, m);
      });
      let mvp = -1, best = -1;
      for (const e of ents) if (e.team === win) { const v = e.dealt + (G.bomb.by === e.slot ? 120 : 0) + (why === "defuse" && G.bomb.df === e.slot ? 150 : 0); if (v > best) { best = v; mvp = e.slot; } }
      hostEmit("end", { win, why, pair, sc: G.score.slice(), money, lo: G.losses.slice(), mvp, next: Math.round((now() + RULES.end) * 1000) });
    }
    function hostAfterEnd() {
      const top = Math.max(G.score[0], G.score[1]);
      if (top >= RULES.winRounds) {
        const pair = G.score[0] > G.score[1] ? 0 : 1;
        hostEmit("over", { pair, sc: G.score.slice(), next: Math.round((now() + 9) * 1000), rows: ents.map(e => [e.slot, e.k, e.d, e.a]) });
      } else hostStartRound();
    }

    /* ---- host: damage ---- */
    function hostDamage(victim, by, weaponId, zone, dist, raw) {
      if (!victim.alive || !canAct()) return;
      const w = WEAPONS[weaponId];
      const r = raw !== undefined ? { hp: Math.round(raw), ar: 0 } : damageFor(w, zone, dist, victim.armor, victim.helmet);
      const hp = Math.max(0, victim.hp - r.hp), ar = Math.max(0, victim.armor - r.ar);
      hostEmit("dmg", { v: victim.slot, hp, ar, by, w: w ? w.n : -1, z: zone, d: Math.min(victim.hp, r.hp) });
      if (hp <= 0) hostKill(victim, by, w ? w.n : -1, zone === ZONE_HEAD);
    }
    function hostKill(victim, by, wn, hs) {
      const k = by >= 0 ? ents[by] : null;
      const reward = k && wn >= 0 ? WEAPONS[WEAPON_IDS[wn]].reward : 0;
      let as = -1;                                    // an assist: whoever else hurt them most recently
      hostEmit("kill", { v: victim.slot, by, w: wn, hs: hs ? 1 : 0, vd: victim.d + 1, kk: k ? k.k + (k.team !== victim.team ? 1 : 0) : 0, km: k ? Math.min(RULES.maxMoney, k.money + reward) : 0, as, x: +victim.x.toFixed(1), z: +victim.z.toFixed(1) });
      if (G.bomb.st === "carried" && G.bomb.c === victim.slot) hostEmit("bomb", { st: "dropped", c: -1, x: victim.x, y: victim.y, z: victim.z });
      if (G.bomb.df === victim.slot) hostEmit("act", { s: victim.slot, k: "defuse", on: 0 });
    }

    /* ---- host: requests from players (and from bots, directly) ---- */
    function hostBuy(e, item) {
      const inTime = G.phase === "freeze" || (G.phase === "live" && now() - G.liveAt < RULES.buyGrace);
      const sp = (e.team === TEAM_R ? MAP.spawns.R : MAP.spawns.W)[0];
      const refuse = (why) => { if (!e.bot) hostEmit("nobuy", { s: e.slot, why }); return false; };
      if (!e.alive || !inTime) return refuse("time");
      if (hypot2(e.x - sp.x, e.z - sp.z) > RULES.buyRadius + 6) return refuse("far");
      let price = 0, apply = null;
      if (WEAPONS[item]) {
        const w = WEAPONS[item];
        if (w.team !== undefined && w.team !== e.team) return refuse("team");
        if (e.prim === item || e.sec === item) return refuse("have");
        price = w.price; apply = () => giveWeapon(e, item);
      } else if (item === "vest") { if (e.armor >= 100) return refuse("have"); price = GEAR.vest.price; apply = () => { e.armor = 100; }; }
      else if (item === "helmet") { if (e.armor >= 100 && e.helmet) return refuse("have"); price = e.armor >= 100 ? GEAR.helmet.price - GEAR.vest.price : GEAR.helmet.price; apply = () => { e.armor = 100; e.helmet = true; }; }
      else if (item === "kit") { if (e.team !== TEAM_W) return refuse("team"); if (e.kit) return refuse("have"); price = GEAR.kit.price; apply = () => { e.kit = true; }; }
      else return refuse("what");
      if (e.money < price) return refuse("money");
      const before = { prim: e.prim, sec: e.sec };
      apply();
      const d = { s: e.slot, m: e.money - price, ar: e.armor, he: e.helmet ? 1 : 0, kit: e.kit ? 1 : 0, p: e.prim ? WEAPONS[e.prim].n : -1, q: WEAPONS[e.sec].n };
      e.prim = before.prim; e.sec = before.sec;          // the reducer does the real hand-over
      hostEmit("buy", d);
      return true;
    }
    function hostAct(e, kind, on) {
      const b = G.bomb, t = now();
      if (kind === "plant") {
        if (!on) { if (e.planting >= 0) hostEmit("act", { s: e.slot, k: "plant", on: 0 }); return; }
        if (e.planting >= 0 || !e.alive || G.phase !== "live" || b.st !== "carried" || b.c !== e.slot || !e.ground || !inSite(e.x, e.z)) return;
        hostEmit("act", { s: e.slot, k: "plant", on: 1, at: Math.round(t * 1000), end: Math.round((t + RULES.plantTime) * 1000) });
      } else {
        if (!on) { if (e.defusing >= 0) hostEmit("act", { s: e.slot, k: "defuse", on: 0 }); return; }
        if (e.defusing >= 0 || !e.alive || G.phase !== "planted" || b.st !== "planted" || e.team !== TEAM_W || b.df >= 0) return;
        if (Math.hypot(e.x - b.x, e.z - b.z) > 1.7 || Math.abs(e.y - b.y) > 1.2) return;
        hostEmit("act", { s: e.slot, k: "defuse", on: 1, at: Math.round(t * 1000), end: Math.round((t + (e.kit ? RULES.defuseKit : RULES.defuseTime)) * 1000) });
      }
    }
    function hostRequest(slot, type, d) {
      const e = ents[slot]; if (!e) return;
      if (type === "hit") { const v = ents[d.v], w = WEAPON_IDS[d.w]; if (v && w && e.alive && v.team !== e.team && (e.cur === w || e.prim === w || e.sec === w)) hostDamage(v, slot, w, clamp(d.z | 0, 0, 3), clamp(+d.d || 0, 0, 200)); }
      else if (type === "buyreq") hostBuy(e, String(d.i));
      else if (type === "actreq") hostAct(e, d.k === "plant" ? "plant" : "defuse", !!d.on);
      else if (type === "drop") { if (G.bomb.st === "carried" && G.bomb.c === slot && canAct()) hostEmit("bomb", { st: "dropped", c: -1, x: e.x + Math.sin(-e.yaw) * -0.9, y: e.y, z: e.z - Math.cos(e.yaw) * 0.9, cool: slot }); }
    }

    /* ---- host: every tick ---- */
    function hostTick(dt) {
      const t = now(), b = G.bomb;
      if (G.phase === "idle") return;
      if (G.phase === "freeze") { if (t >= G.phaseEnd) hostEmit("go", { at: Math.round(t * 1000), end: Math.round((t + RULES.live) * 1000) }); }
      else if (G.phase === "live" || G.phase === "planted") {
        // The charge on the ground is picked up by a Raider who walks over it.
        if (b.st === "dropped") for (const e of ents) if (e.alive && e.team === TEAM_R && Math.hypot(e.x - b.x, e.z - b.z) < 0.9 && Math.abs(e.y - b.y) < 1.4) { hostEmit("bomb", { st: "carried", c: e.slot, x: e.x, y: e.y, z: e.z }); break; }
        for (const e of ents) {
          if (e.planting >= 0) {
            if (!e.alive || !inSite(e.x, e.z) || e.speed > 0.6) hostEmit("act", { s: e.slot, k: "plant", on: 0 });
            else if (t >= e.planting) hostEmit("bomb", { st: "planted", c: -1, x: e.x + Math.sin(-e.yaw) * 0.45, y: e.y, z: e.z - Math.cos(e.yaw) * 0.45, by: e.slot, at: Math.round(t * 1000), boom: Math.round((t + RULES.planted) * 1000) });
          }
          if (e.defusing >= 0) {
            if (!e.alive || Math.hypot(e.x - b.x, e.z - b.z) > 2.0 || e.speed > 0.6) hostEmit("act", { s: e.slot, k: "defuse", on: 0 });
            else if (t >= e.defusing) { hostEmit("bomb", { st: "defused", c: -1, x: b.x, y: b.y, z: b.z }); hostEndRound(TEAM_W, "defuse"); }
          }
        }
        if (G.phase === "live") {
          if (aliveOn(TEAM_W) === 0) hostEndRound(TEAM_R, "elim");
          else if (aliveOn(TEAM_R) === 0) hostEndRound(TEAM_W, "elim");
          else if (t >= G.phaseEnd) hostEndRound(TEAM_W, "time");
        } else if (G.phase === "planted") {
          if (t >= b.boomAt && b.st === "planted") {
            hostEmit("bomb", { st: "exploded", c: -1, x: b.x, y: b.y, z: b.z });
            for (const e of ents) if (e.alive) { const d = Math.hypot(e.x - b.x, e.y - b.y, e.z - b.z); const dmg = d < 4 ? 500 : 500 * Math.max(0, 1 - (d - 4) / 12); if (dmg > 1 && (d < 5 || lineClear(b.x, b.y + 0.6, b.z, e.x, e.y + 1, e.z))) hostDamage(e, -1, null, ZONE_CHEST, 0, dmg * (e.armor > 0 ? 0.6 : 1)); }
            hostEndRound(TEAM_R, "boom");
          } else if (aliveOn(TEAM_W) === 0) hostEndRound(TEAM_R, "elim");
        }
      } else if (G.phase === "end") { if (t >= G.phaseEnd) hostAfterEnd(); }
      else if (G.phase === "over") { if (t >= G.phaseEnd) hostNewMatch(); }
      if (TEST && TEST.noBots) { /* tests park the bots */ }
      else if (canAct() || G.phase === "freeze") {
        // A bot that trips over its own thinking starts thinking again; it must never take the match down with it.
        for (const e of ents) if (driven(e) && e.alive) { if (!e.ai) botReset(e); try { botTick(e, dt); } catch (err) { botReset(e); if (TEST) throw err; } }
      }
      else for (const e of ents) if (driven(e) && e.alive) bodyTick(e, 0, 0, 0, false, dt);      // the round is over: come to rest
    }
