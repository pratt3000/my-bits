// What can be hit is what is drawn: the head's hit sphere against the head of the figure on screen, in every stance.
//   node tests/hitpose.mjs
import { startServer, launch, openClient } from "./lib.mjs";
const srv = await startServer(), browser = await launch(); let bad = 0;
try {
  const c = await openClient(browser, srv.base, { room: "none", dpr: "1" }, { scale: 1 });
  await c.eval(() => { const T = window.__ctx.__test; T.noRender = true; T.noBots = true; T.fastEye = true; });
  await c.page.touchscreen.tap(200, 300); await c.step(16.67, 4);
  await c.eval(() => { const T = window.__ctx.__test, A = T.api; T.clean = true; T.thirdPerson = true; A.openBuy(false); A.G.phase = "live"; A.G.phaseEnd = A.now() + 9999; A.G.liveAt = A.now() - 99; });
  const cases = [];
  for (const gun of ["kestrel", "longbow", "wasp", "pistol"]) for (const cr of [0, 1]) for (const [sp, dir] of [[0, 0], [2.2, 0], [5.4, 0], [4.5, 90], [3.5, 180]]) for (const pitch of [0, -0.7, 0.7]) {
    if ((cr || pitch) && sp > 3) continue; if (gun !== "kestrel" && gun !== "pistol" && (pitch || sp > 3)) continue; cases.push({ gun, cr, sp, dir, pitch, act: 0 }); }
  cases.push({ gun: "kestrel", cr: 0, sp: 0, dir: 0, pitch: 0, act: 1 }, { gun: "pistol", cr: 1, sp: 0, dir: 0, pitch: -0.3, act: 1 });
  for (const k of cases) {
    await c.eval((k) => { const T = window.__ctx.__test, A = T.api, e = A.ents[0], w = A.WEAPONS[k.gun]; A.placeAt(e, { x: -9, z: 18, yaw: 0 }); if (w.slot === 0) e.prim = k.gun; else e.sec = k.gun; e.ammo[k.gun] = [w.mag, w.reserve]; e.cur = k.gun; e.drawT = 0; e.alive = true; window.__k = k; window.__i = 0; T.charAct = !!k.act; }, k);
    let worst = 0, sum = 0, n = 0, worstC = 0; const er = [0, 0, 0];
    for (let i = 0; i < 100; i++) {
      await c.eval(() => { const k = window.__k, T = window.__ctx.__test, A = T.api, e = A.ents[0], i = window.__i++, t = i / 60, a = k.dir * Math.PI / 180, yaw = Math.atan2(-1, 0) + a;
        e.x = e.px = -9 + k.sp * t; e.z = e.pz = 18; e.vx = e.vz = 0; e.yaw = yaw; e.ground = true; e.pitch = k.pitch; e.crouch = k.cr; e.crouchAmt = k.cr; });
      await c.step(16.67, 1);
      if (i < 64) continue;
      const d = await c.eval(() => { const k = window.__k, A = window.__ctx.__test.api, ch = A.chars[0], e = A.ents[0], hm = ch.bones[4].matrixWorld.elements, cm = ch.bones[3].matrixWorld.elements;
        // (the game sees the body's own velocity; here it is carried by hand, so say so)
        const a = k.dir * Math.PI / 180, save = [e.vx, e.vz, e.speed, e.planting]; e.vx = k.sp; e.vz = 0; e.speed = k.sp; if (k.act) e.planting = 0.5;
        const h = A.headAt(e), hx = h.x, hy = h.y, hz = h.z; e.vx = save[0]; e.vz = save[1]; e.speed = save[2]; e.planting = save[3];
        const vx = hm[12] + hm[4] * 0.115 - hm[8] * 0.02, vy = hm[13] + hm[5] * 0.115 - hm[9] * 0.02, vz = hm[14] + hm[6] * 0.115 - hm[10] * 0.02;
        const fx = -Math.sin(e.yaw), fz = -Math.cos(e.yaw), rx = Math.cos(e.yaw), rz = -Math.sin(e.yaw);
        return [Math.hypot(vx - hx, vy - hy, vz - hz), Math.hypot(cm[12] + cm[4] * 0.1 - e.x + Math.sin(e.yaw) * (0.05 - 0.08 * k.pitch + k.act * 0.18), cm[14] + cm[6] * 0.1 - e.z + Math.cos(e.yaw) * (0.05 - 0.08 * k.pitch + k.act * 0.18)), (vx - hx) * rx + (vz - hz) * rz, vy - hy, (vx - hx) * fx + (vz - hz) * fz]; });
      worst = Math.max(worst, d[0]); sum += d[0]; n++; worstC = Math.max(worstC, d[1]); er[0] += d[2]; er[1] += d[3]; er[2] += d[4];
    }
    // the sphere is 0.15 across the radius and a head about 0.11: the centres may be 0.075 apart before the far side of the head shows outside it
    const ok = worst < 0.085 && sum / n < 0.065 && worstC < 0.2; if (!ok) bad++;
    console.log(`${ok ? "ok  " : "FAIL"} ${k.gun.padEnd(7)} ${k.cr ? "crouched" : "standing"} ${String(k.sp).padEnd(3)} m/s at ${String(k.dir).padEnd(3)} pitch ${String(k.pitch).padEnd(4)}${k.act ? " setting the charge" : ""}: head off by ${(sum / n * 100).toFixed(1)} cm (worst ${(worst * 100).toFixed(1)}), chest off centre ${(worstC * 100).toFixed(0)} cm` + (process.env.VERBOSE || !ok ? `   (the drawn head is ${er.map((v) => (v / n * 100).toFixed(1)).join(", ")} cm right, up, ahead of the sphere)` : ""));
  }
  console.log(bad ? `${bad} FAILED` : "ALL PASSED");
} finally { await browser.close(); srv.close(); }
process.exit(bad ? 1 : 0);
