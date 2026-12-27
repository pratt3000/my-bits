// Play it with thumbs: real pointer events on the HUD, the way a hand would make them.
// Buy, walk with the left thumb, look with the right, fire and drag the fire button, jump, crouch, reload.
import { startServer, launch, openClient } from "./lib.mjs";
const srv = await startServer(), browser = await launch();
let fails = 0; const check = (ok, what, got) => { console.log((ok ? "  ok   " : "  FAIL ") + what + "  " + JSON.stringify(got)); if (!ok) fails++; };
try {
  const c = await openClient(browser, srv.base, { room: "none" });
  await c.eval(() => {
    window.__ctx.__test.noBots = true;
    const ui = document.querySelector(".sf");
    window.__ptr = (type, id, x, y) => { const r = ui.getBoundingClientRect(), t = document.elementFromPoint(r.left + x, r.top + y) || ui; t.dispatchEvent(new PointerEvent(type, { pointerId: id, clientX: r.left + x, clientY: r.top + y, bubbles: true, cancelable: true, pointerType: "touch", isPrimary: id === 1 })); };
    window.__mid = (sel) => { const r = document.querySelector(sel).getBoundingClientRect(), u = ui.getBoundingClientRect(); return [r.left - u.left + r.width / 2, r.top - u.top + r.height / 2]; };
  });
  const ptr = (type, id, x, y) => c.eval(([type, id, x, y]) => window.__ptr(type, id, x, y), [type, id, x, y]);
  const mid = (sel) => c.eval((sel) => window.__mid(sel), sel);
  const tap = async (sel, id = 9) => { const [x, y] = await mid(sel); await ptr("pointerdown", id, x, y); await c.step(16.67, 2); await ptr("pointerup", id, x, y); await c.step(16.67, 2); };
  const me = () => c.eval(() => { const A = window.__ctx.__test.api, e = A.ents[A.mySlot]; return { x: e.x, z: e.z, yaw: e.yaw, pitch: e.pitch, shots: e.shots, money: e.money, armor: e.armor, ground: e.ground, crouch: e.crouch, reloadT: e.reloadT, ammo: (e.ammo[e.cur] || [])[0], phase: A.G.phase, buy: !document.querySelector("[data-buy]").hidden, playing: A.playing, mz: A.input.mz, mx: A.input.mx, fire: A.input.fire }; });
  // The title: one touch anywhere starts it.
  await ptr("pointerdown", 1, 200, 300); await ptr("pointerup", 1, 200, 300); await c.step(16.67, 20);
  let s = await me(); check(s.playing && s.phase === "freeze", "one touch on the title starts a round", [s.playing, s.phase]);
  check(s.buy, "the buy menu is open in freeze time", s.buy);
  await tap('[data-b="best"]'); await c.step(16.67, 6);
  s = await me(); check(s.money === 150 && s.armor === 100, "QUICK BUY with $800 buys a vest", [s.money, s.armor]);
  await tap('[data-b="closebuy"]'); s = await me(); check(!s.buy, "READY closes the menu", s.buy);
  await c.eval(() => { window.__ctx.__test.noRender = true; }); await c.step(16.67, 60 * 8); await c.eval(() => { window.__ctx.__test.noRender = false; });
  s = await me(); check(s.phase === "live", "the round goes live", s.phase);
  const p0 = s;
  // Left thumb: down in the lower left, pushed up.
  await ptr("pointerdown", 1, 90, 660); await ptr("pointermove", 1, 90, 640); await ptr("pointermove", 1, 90, 606); await c.step(16.67, 60);
  s = await me(); const walked = Math.hypot(s.x - p0.x, s.z - p0.z);
  check(s.mz > 0.9 && walked > 3.5, "the left thumb walks forward (metres in one second)", [+s.mz.toFixed(2), +walked.toFixed(2)]);
  // Right thumb at the same time: a swipe to the left turns left, a swipe up looks up.
  await ptr("pointerdown", 2, 300, 380); await ptr("pointermove", 2, 270, 380); await ptr("pointermove", 2, 240, 360); await c.step(16.67, 3);
  const s2 = await me(); check(s2.yaw > s.yaw + 0.2 && s2.pitch > s.pitch + 0.05, "the right thumb turns and tilts the view while walking", [+(s2.yaw - s.yaw).toFixed(3), +(s2.pitch - s.pitch).toFixed(3)]);
  await ptr("pointerup", 2, 240, 360);
  // Fire, and drag the fire button to aim while it is held.
  const [fx, fy] = await mid('[data-b="fire"]');
  await ptr("pointerdown", 3, fx, fy); await c.step(16.67, 3); await ptr("pointermove", 3, fx - 40, fy); await c.step(16.67, 3);
  const s3 = await me(); check(s3.shots >= 1 && s3.fire, "FIRE shoots", [s3.shots, s3.fire]);
  check(s3.yaw > s2.yaw + 0.1, "dragging the held FIRE button still aims", +(s3.yaw - s2.yaw).toFixed(3));
  await ptr("pointerup", 3, fx - 40, fy); await c.step(16.67, 2);
  let s4 = await me(); check(!s4.fire, "lifting the thumb stops firing", s4.fire);
  await ptr("pointerup", 1, 90, 606); await c.step(16.67, 30);
  s4 = await me(); check(s4.mz === 0 && s4.mx === 0, "lifting the left thumb stops walking", [s4.mz, s4.mx]);
  await tap('[data-b="jump"]'); const s5 = await me(); check(!s5.ground, "JUMP leaves the ground", s5.ground);
  await c.step(16.67, 50);
  await tap('[data-b="crouch"]'); const s6 = await me(); check(s6.crouch === 1, "CROUCH toggles on", s6.crouch);
  await tap('[data-b="crouch"]'); const s7 = await me(); check(s7.crouch === 0, "and off", s7.crouch);
  await tap('[data-b="reload"]'); const s8 = await me(); check(s8.reloadT > 0, "RELOAD starts a reload after shots", +s8.reloadT.toFixed(2));
  // The charge: carry it into the yard, hold the button that appears, and it is set.
  await c.eval(() => { const A = window.__ctx.__test.api, e = A.ents[A.mySlot]; A.G.phaseEnd = A.now() + 70; A.hostEmit("bomb", { st: "carried", c: e.slot, x: e.x, y: e.y, z: e.z }); A.placeAt(e, { x: 6, z: -22, yaw: 0 }); e.drawT = 0; });
  await c.step(16.67, 20);
  let u = await c.eval(() => { const b = document.querySelector('[data-b="use"]'); return { shown: !b.hidden, text: b.textContent.trim() }; });
  check(u.shown && /PLANT/.test(u.text), "in the yard with the charge, HOLD TO PLANT appears", u);
  const [ux, uy] = await mid('[data-b="use"]');
  await ptr("pointerdown", 5, ux, uy); await c.step(16.67, 60);
  let g = await c.eval(() => { const A = window.__ctx.__test.api, e = A.ents[A.mySlot]; return { planting: e.planting >= 0, bar: getComputedStyle(document.querySelector('[data-b="use"]')).getPropertyValue("--p"), st: A.G.bomb.st }; });
  check(g.planting && Number(g.bar) > 0.2, "holding it starts the plant and fills the bar", g);
  await c.step(16.67, 60 * 3); await ptr("pointerup", 5, ux, uy); await c.step(16.67, 6);
  g = await c.eval(() => { const A = window.__ctx.__test.api; return { st: A.G.bomb.st, phase: A.G.phase, left: +(A.G.bomb.boomAt - A.now()).toFixed(0) }; });
  check(g.st === "planted" && g.phase === "planted" && g.left > 30, "after 3.2 s the charge is planted and counting", g);
  // Letting go early cancels: as a Warden at the charge, a short hold does not defuse, a full one does.
  await c.eval(() => { const A = window.__ctx.__test.api, e = A.ents[A.mySlot], b = A.G.bomb; A.G.sideA = 1; for (const o of A.ents) o.team = o.pair === 0 ? 1 : 0; A.placeAt(e, { x: b.x + 0.5, z: b.z + 0.6, yaw: 0 }); e.drawT = 0; });
  await c.step(16.67, 20);
  u = await c.eval(() => { const b = document.querySelector('[data-b="use"]'); return { shown: !b.hidden, text: b.textContent.trim() }; });
  check(u.shown && /CUT/.test(u.text), "a Warden at the charge is offered HOLD TO CUT", u);
  const [vx, vy] = await mid('[data-b="use"]');
  await ptr("pointerdown", 6, vx, vy); await c.step(16.67, 120); await ptr("pointerup", 6, vx, vy); await c.step(16.67, 10);
  g = await c.eval(() => { const A = window.__ctx.__test.api, e = A.ents[A.mySlot]; return { st: A.G.bomb.st, defusing: e.defusing >= 0 }; });
  check(g.st === "planted" && !g.defusing, "letting go after two seconds leaves it live", g);
  await ptr("pointerdown", 6, vx, vy); await c.step(16.67, 60 * 8 + 20); await ptr("pointerup", 6, vx, vy); await c.step(16.67, 6);
  g = await c.eval(() => { const A = window.__ctx.__test.api; return { st: A.G.bomb.st, phase: A.G.phase, why: A.G.lastWin && A.G.lastWin.why }; });
  check(g.st === "defused" && g.phase === "end" && g.why === "defuse", "eight seconds held cuts it and wins the round", g);
  const errs = await c.errors(); check(errs.length === 0, "no errors", errs.slice(0, 3));
  console.log(fails ? "FAILED " + fails : "ALL PASSED");
} finally { await browser.close(); srv.close(); }
