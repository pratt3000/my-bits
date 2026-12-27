// Pasted into the page by tests/probe-style runs: why do people die?
(() => {
  const A = window.__ctx.__test.api; window.__ks = [];
  A.bus.on("kill", (d) => { const v = A.ents[d.v], k = d.by >= 0 ? A.ents[d.by] : null; if (!k) return;
    window.__ks.push({ vt: v.team, dist: Math.round(Math.hypot(v.x - k.x, v.z - k.z)), vAware: v.ai ? (v.ai.target === k.slot ? 1 : 0) : -1, vSeen: v.ai ? +(v.ai.seen[k.slot] || 0).toFixed(2) : -1, vSpeed: +v.speed.toFixed(1), vMode: v.ai ? v.ai.mode : "", kMode: k.ai ? k.ai.mode : "", hs: d.hs, vShots: v.shots, t: +(A.simTime).toFixed(0), kHp: k.hp, w: A.WEAPONS && d.w >= 0 ? Object.keys(A.WEAPONS)[d.w] : "" }); });
})();
