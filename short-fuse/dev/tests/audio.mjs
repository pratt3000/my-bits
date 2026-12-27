// Sound check, in real time: trigger each kind of sound and read a meter on the output.
// Nobody can listen to this; it proves the sounds exist, are not silent and do not clip.
import { startServer, launch, openClient, sleep } from "./lib.mjs";
const srv = await startServer(), browser = await launch();
try {
  const c = await openClient(browser, srv.base, { room: "none" });
  await c.eval(() => { window.__ctx.__test.noRender = true; window.__ctx.__test.noBots = true; });
  await c.page.touchscreen.tap(200, 300);
  await c.step(16.67, 4);
  await c.eval(() => { const T = window.__ctx.__test, A = T.api; A.openBuy(false); A.G.phase = "live"; A.G.phaseEnd = A.now() + 9999; A.G.liveAt = A.now() - 99; const e = A.ents[A.mySlot]; A.placeAt(e, { x: 6, z: -7, yaw: 0.1 }); A.sound.start(); });
  await sleep(300);
  console.log("context", JSON.stringify(await c.eval(() => window.__ctx.__test.api.sound.meter())));
  const measure = async (name, fn, ms = 350) => {
    await c.eval(fn);
    let pk = 0, rms = 0, v = 0;
    const t0 = Date.now();
    while (Date.now() - t0 < ms) { await c.step(16.67, 1); const m = await c.eval(() => window.__ctx.__test.api.sound.meter()); if (m) { pk = Math.max(pk, m.peak); rms = Math.max(rms, m.rms); v = Math.max(v, m.voices); } await sleep(8); }
    console.log(name.padEnd(22), "peak", pk.toFixed(3), "rms", rms.toFixed(4), "voices", v, pk > 0.02 ? "" : "  <-- SILENT", pk > 0.99 ? "  <-- CLIPS" : "");
    await sleep(250);
  };
  const A = "const A = window.__ctx.__test.api, e = A.ents[A.mySlot];";
  for (const id of ["pistol", "hammer", "wasp", "kestrel", "halberd", "longbow"])
    await measure("own shot " + id, new Function(A + `const w = A.WEAPONS["${id}"]; if (w.slot === 0) e.prim = "${id}"; else e.sec = "${id}"; e.ammo["${id}"] = [w.mag, w.reserve]; e.cur = "${id}"; e.fireCd = 0; e.drawT = 0; A.fireShot(e, true);`));
  await measure("burst kestrel x6", new Function(A + `e.cur = "kestrel"; let n = 0; const f = () => { e.fireCd = 0; A.fireShot(e, true); if (++n < 6) setTimeout(f, 100); }; f();`), 900);
  await measure("enemy shot 20 m", new Function(A + `const v = A.ents[2]; A.placeAt(v, { x: 6, z: -27, yaw: Math.PI }); v.cur = "pistol"; v.ammo.pistol = [13, 39]; A.fireShot(v, true);`));
  await measure("step stone", new Function(A + `e.surf = 0; A.bus.emit("step", e, 0);`));
  await measure("step wood", new Function(A + `e.surf = 2; A.bus.emit("step", e, 0);`));
  await measure("step in dye", new Function(A + `A.bus.emit("step", e, 1);`));
  await measure("enemy step 6 m", new Function(A + `const v = A.ents[2]; A.placeAt(v, { x: 6, z: -13, yaw: 0 }); v.surf = 0; A.bus.emit("step", v, 0);`));
  await measure("reload", new Function(A + `e.ammo.kestrel = [3, 90]; A.bus.emit("reload", e);`), 2600);
  await measure("hit marker", new Function(A + `A.bus.emit("hitmark", e, A.ents[2], 1);`));
  await measure("headshot marker", new Function(A + `A.bus.emit("hitmark", e, A.ents[2], 0);`));
  await measure("round start sting", new Function(A + `A.bus.emit("round", {});`), 1500);
  await measure("beep", new Function(A + `A.bus.emit("beep", { x: 7, y: 0, z: -12 }, 20);`));
  await measure("explosion 12 m", new Function(A + `A.bus.emit("bomb", { st: "exploded", x: 7, y: 0, z: -19 }, "planted");`), 2500);
  await measure("bed only", new Function(""), 1500);
  const errs = await c.errors(); console.log("errors", JSON.stringify(errs.slice(0, 5)));
} finally { await browser.close(); srv.close(); }
