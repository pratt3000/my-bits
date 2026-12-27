
    /* ================================================================ *
     * NUMBERS: weapons, money, timings
     * Speeds in m/s, angles in degrees, time in seconds, range in metres.
     * ================================================================ */
    const TEAM_R = 0, TEAM_W = 1;                       // Raiders attack, Wardens defend
    const TEAM_NAME = ["Raiders", "Wardens"], TEAM_ONE = ["Raider", "Warden"];
    const TEAM_HEX = ["#f2a03d", "#4f8fe8"];           // saffron, indigo
    const RULES = {
      freeze: 7, live: 80, planted: 35, end: 5, plantTime: 3.2, defuseTime: 8, defuseKit: 4,
      winRounds: 5, swapAfter: 4,
      startMoney: 800, maxMoney: 8000, winElim: 2750, winObjective: 3000, lossBase: 1800, lossStep: 500, lossMax: 2800,
      plantBonus: 300, plantLossBonus: 600, buyRadius: 9, buyGrace: 12,
    };
    // spray: degrees the view climbs for shot n (cumulative, [yaw, pitch]); the pattern is the
    // weapon's signature and is the same every time, so it can be learned.
    function sprayPattern(seed, n, up, side, settle) {
      const r = rng(seed), out = [[0, 0]];
      let x = 0, y = 0, dir = r.sign(), run = 0;
      for (let i = 1; i < n; i++) {
        const climb = i < settle ? up * (0.55 + 0.6 * (i / settle)) : up * 0.12 * (r() - 0.35);
        y += climb;
        if (i >= settle - 2) { if (run <= 0) { dir = -dir; run = 3 + r.int(4); } x += dir * side * (0.55 + r() * 0.6); run--; } else x += (r() - 0.5) * side * 0.5;
        out.push([x, y]);
      }
      return out;
    }
    const WEAPONS = {
      pistol: { name: "Sidearm", slot: 1, price: 0, dmg: 30, pen: 0.52, rpm: 400, auto: false, mag: 13, reserve: 39, reload: 2.2, speed: 6.1, range: 0.88, reward: 300,
        inacc: [0.22, 0.14, 4.2, 9], recoilUp: 1.5, recoilSide: 0.35, settle: 4, recover: 9, kick: 1.0, zoom: 0 },
      hammer: { name: "Hammer .50", slot: 1, price: 700, dmg: 53, pen: 0.93, rpm: 210, auto: false, mag: 7, reserve: 21, reload: 2.2, speed: 5.9, range: 0.84, reward: 300,
        inacc: [0.16, 0.12, 5.5, 12], recoilUp: 4.2, recoilSide: 0.9, settle: 3, recover: 5, kick: 2.2, zoom: 0 },
      wasp: { name: "Wasp", slot: 0, price: 1250, dmg: 26, pen: 0.6, rpm: 857, auto: true, mag: 30, reserve: 90, reload: 2.1, speed: 6.0, range: 0.86, reward: 600,
        inacc: [0.38, 0.3, 1.6, 6], recoilUp: 0.62, recoilSide: 0.42, settle: 9, recover: 10, kick: 0.6, zoom: 0 },
      kestrel: { name: "Kestrel", slot: 0, price: 2700, team: TEAM_R, dmg: 36, pen: 0.775, rpm: 600, auto: true, mag: 30, reserve: 90, reload: 2.5, speed: 5.4, range: 0.98, reward: 300,
        inacc: [0.1, 0.07, 4.6, 12], recoilUp: 1.04, recoilSide: 0.64, settle: 8, recover: 7.5, kick: 1.12, zoom: 0 },
      halberd: { name: "Halberd", slot: 0, price: 2900, team: TEAM_W, dmg: 33, pen: 0.7, rpm: 666, auto: true, mag: 30, reserve: 90, reload: 3.0, speed: 5.6, range: 0.97, reward: 300,
        inacc: [0.1, 0.07, 4.2, 11], recoilUp: 0.92, recoilSide: 0.55, settle: 9, recover: 8, kick: 1.0, zoom: 0 },
      longbow: { name: "Longbow", slot: 0, price: 4750, dmg: 115, pen: 0.975, rpm: 41, auto: false, mag: 5, reserve: 20, reload: 3.6, speed: 5.0, range: 0.99, reward: 100,
        inacc: [2.6, 2.2, 6, 14], recoilUp: 3.2, recoilSide: 0.4, settle: 1, recover: 4, kick: 3.0, zoom: 3.2, scopedInacc: 0.02, scopedSpeed: 2.6 },
    };
    const WEAPON_IDS = Object.keys(WEAPONS);
    WEAPON_IDS.forEach((id, i) => { const w = WEAPONS[id]; w.id = id; w.n = i; w.interval = 60 / w.rpm; w.spray = sprayPattern(1000 + i * 77, w.mag + 1, w.recoilUp, w.recoilSide, w.settle); });
    const GEAR = { vest: { name: "Vest", price: 650 }, helmet: { name: "Vest + Helmet", price: 1000 }, kit: { name: "Defuse kit", price: 400, team: TEAM_W } };
    const ZONE_MULT = [4, 1, 1.25, 0.75];              // head, chest and arms, stomach, legs
    const ZONE_HEAD = 0, ZONE_CHEST = 1, ZONE_GUT = 2, ZONE_LEG = 3;
    const BOT_NAMES = ["Vega", "Tariq", "Mira", "Oslo", "Juno", "Idris", "Lark", "Sable", "Remy", "Zadie", "Bram", "Noor"];

    // What one bullet does to one person. Returns health and armour lost.
    function damageFor(w, zone, dist, armor, helmet) {
      let d = w.dmg * Math.pow(w.range, dist / 12.7) * ZONE_MULT[zone];
      let arLoss = 0;
      const covered = zone === ZONE_HEAD ? helmet : zone !== ZONE_LEG && armor > 0;
      if (covered) { const through = d * w.pen; arLoss = Math.min(armor, (d - through) * 0.5); d = through; }
      return { hp: Math.max(1, Math.round(d)), ar: Math.round(arLoss) };
    }
