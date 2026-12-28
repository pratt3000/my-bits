// A stand-in for the Plethora runtime's `ctx`, written from the public SDK reference
// (context plethora-agent-context-2026-10-22.1, SDK 1.14.0). It implements what this Bit
// uses and throws on what it does not, so an accidental call to an unimplemented API is
// loud. It is not Plethora's runtime: passing here is evidence, not proof.

export const PHONES = {
  "iphone-17-pro": { w: 402, h: 874, safe: { top: 62, right: 0, bottom: 34, left: 0 }, contentBottom: 108.5 },
  "iphone-17e": { w: 390, h: 844, safe: { top: 47, right: 0, bottom: 34, left: 0 }, contentBottom: 108.5 },
  "android-3-button": { w: 412, h: 915, safe: { top: 36, right: 0, bottom: 48, left: 0 }, contentBottom: 130.5 },
  "android-punch-hole": { w: 384, h: 832, safe: { top: 32, right: 0, bottom: 24, left: 0 }, contentBottom: 100 },
  "landscape": { w: 874, h: 402, safe: { top: 0, right: 62, bottom: 21, left: 62 }, contentBottom: 90 },
};

const LAYER_Z = { background: 0, content: 1000, overlay: 2000, modal: 3000 };

export function makeCtx(opts) {
  const { container, manifest, phone = "iphone-17-pro", test = false, legacyFrame = false, storageOff = false, roomBit = false, ldr = false, flags = "" } = opts;
  const P = PHONES[phone] || PHONES["iphone-17-pro"];
  const events = (window.__events = window.__events || []);
  const log = (n, p) => { events.push({ n, p, t: clock.now }); };
  const perms = new Set(manifest.permissions || []);
  const cleanups = [];
  let destroyed = false;

  // ---- virtual clock: tests drive time by hand, a live page uses the real frame clock ----
  const clock = { now: 0, timers: [], seq: 0 };
  const frameCbs = [];
  const loops = [];
  function addTimer(fn, ms, repeat) {
    clock.timers.push({ at: clock.now + Math.max(0, ms || 0), fn, every: repeat ? Math.max(1, ms || 0) : 0, id: ++clock.seq });
  }
  function runTimers() {
    for (let guard = 0; guard < 2000; guard++) {
      let pick = null;
      for (const t of clock.timers) if (t.at <= clock.now && (!pick || t.at < pick.at || (t.at === pick.at && t.id < pick.id))) pick = t;
      if (!pick) break;
      if (pick.every) pick.at += pick.every; else clock.timers.splice(clock.timers.indexOf(pick), 1);
      try { pick.fn(); } catch (e) { window.__errors.push("timer: " + (e && e.stack || e)); }
    }
  }
  function frame(dtMs) {
    if (destroyed) return;
    clock.now += dtMs;
    runTimers();
    for (const cb of frameCbs.slice()) { try { cb(dtMs, clock.now); } catch (e) { window.__errors.push("frame: " + (e && e.stack || e)); } }
    for (const l of loops.slice()) l._tick(dtMs);
  }

  // ---- layout ----
  const safeArea = legacyFrame ? { top: 0, right: 0, bottom: 120, left: 0 } : Object.freeze({ ...P.safe });
  const roomBand = roomBit ? 44 : 0;
  const contentSafeArea = legacyFrame ? undefined : Object.freeze({ top: P.safe.top + roomBand, right: P.safe.right, bottom: P.contentBottom, left: P.safe.left });
  const logoArea = legacyFrame ? undefined : Object.freeze({ x: P.w / 2 - 37, y: P.h - P.contentBottom + 6, width: 74, height: P.contentBottom - P.safe.bottom - 8 });
  const rootStyle = document.documentElement.style;
  if (!legacyFrame) {
    for (const k of ["top", "right", "bottom", "left"]) {
      rootStyle.setProperty("--plethora-safe-" + k, safeArea[k] + "px");
      rootStyle.setProperty("--plethora-content-safe-" + k, contentSafeArea[k] + "px");
    }
  }
  const resizeCbs = [];
  const sizeSnapshot = () => ({ width: ctx.width, height: ctx.height, dpr: ctx.dpr, nativeDpr: ctx.nativeDpr, safeArea: legacyFrame ? { top: 0, right: 0, bottom: 0, left: 0 } : safeArea, contentSafeArea, logoArea });

  // ---- surfaces ----
  const placements = new WeakMap();
  function applyPlacement(el, o) {
    const p = placements.get(el) || { layer: null, order: 0, zIndex: null, input: null };
    if (o.layer !== undefined) p.layer = LAYER_Z[o.layer] !== undefined ? o.layer : null;
    if (o.order !== undefined) p.order = Math.max(-999999, Math.min(999999, Math.round(o.order) || 0));
    if (o.zIndex !== undefined) p.zIndex = Number.isFinite(o.zIndex) ? Math.round(o.zIndex) : null;
    const inp = o.input !== undefined ? o.input : o.pointerEvents === "none" ? "passthrough" : o.pointerEvents === "auto" ? "auto" : undefined;
    if (inp !== undefined) p.input = inp === "passthrough" || inp === "auto" ? inp : null;
    placements.set(el, p);
    const z = p.zIndex !== null ? p.zIndex : p.layer ? LAYER_Z[p.layer] + p.order : null;
    if (z !== null) el.style.zIndex = String(z);
    if (p.input === "passthrough") el.style.pointerEvents = "none";
    else if (p.input === "auto") el.style.pointerEvents = "auto";
    p.computedZIndex = z;
    return el;
  }
  function fill(el, o) {
    el.style.cssText = "position:absolute;left:0;top:0;width:100%;height:100%;";
    if (o && o.touchAction) el.style.touchAction = o.touchAction;
    container.appendChild(el);
    cleanups.push(() => el.remove());
    return applyPlacement(el, o || {});
  }
  const needPerm = (name) => { if (!perms.has(name)) { const e = new Error("NotAllowedError: " + name + " permission not declared"); e.name = "NotAllowedError"; throw e; } };
  const notImplemented = (name) => () => { throw new Error("harness: " + name + " is not implemented in the fake ctx"); };

  // ---- storage / memory ----
  const mem = new Map();
  const storeKey = (k) => "sf-harness:" + (manifest.title || "bit") + ":" + k;
  const storage = {
    get(key) { needPerm("storage"); if (storageOff) throw new Error("storage unavailable"); const v = mem.get(key); return v === undefined ? null : JSON.parse(v); },
    set(key, value) { needPerm("storage"); if (storageOff) throw new Error("storage unavailable"); mem.set(key, JSON.stringify(value)); },
    remove(key) { needPerm("storage"); mem.delete(key); },
    clear() { needPerm("storage"); mem.clear(); },
  };
  const localMem = new Map();
  const records = new Map();
  const declared = (family, id) => { const m = manifest.memory && manifest.memory[family]; if (!m || !m[id]) throw new Error("memory channel not declared: " + family + "." + id); return m[id]; };
  const memory = {
    local(id) {
      declared("local", id);
      return {
        async get() { const v = localMem.get(id); return v ? { value: JSON.parse(v.json), updatedAt: v.at } : { value: null, updatedAt: null }; },
        async set(value) { const json = JSON.stringify(value); if (json.length > 8192) throw new Error("local state too large"); const at = new Date().toISOString(); localMem.set(id, { json, at }); log("memory.local.set", { id, bytes: json.length }); return { value, updatedAt: at }; },
      };
    },
    record(id) {
      const decl = declared("records", id);
      const rows = () => records.get(id) || [];
      const board = () => {
        const dir = decl.order === "asc" ? 1 : -1;
        const best = new Map();
        for (const r of rows()) { const b = best.get(r.who); if (!b || (r.value - b.value) * dir < 0) best.set(r.who, r); }
        return [...best.values()].sort((a, b) => (a.value - b.value) * dir);
      };
      return {
        async submit(value, o) { if (!Number.isFinite(value)) throw new Error("bad value"); const list = rows(); const before = board().find(r => r.who === "you"); list.push({ who: "you", value, label: o && o.label }); records.set(id, list); log("record.submit", { id, value }); const after = board(); const mine = after.find(r => r.who === "you"); return { accepted: true, isPersonalBest: !before || mine.value !== before.value, standing: { viewerRank: { rank: after.indexOf(mine) + 1 }, totalRanked: after.length } }; },
        async checkpoint(value) { log("record.checkpoint", { id, value }); return { queued: true, checkpointId: "c" + Date.now(), submitted: false }; },
        async leaderboard(o) { const b = board(); const mine = b.find(r => r.who === "you"); return { rows: b.slice(0, (o && o.limit) || 10).map((r, i) => ({ rank: i + 1, value: r.value, label: r.label, username: r.who, isViewer: r.who === "you" })), viewerRank: mine ? { rank: b.indexOf(mine) + 1, value: mine.value } : null, totalRanked: b.length }; },
        async rank() { const b = board(); const mine = b.find(r => r.who === "you"); return { viewerRank: mine ? { rank: b.indexOf(mine) + 1, value: mine.value } : null, totalRanked: b.length }; },
        async checkpointStatus() { return { pending: 0, failed: 0, lastFailure: null }; },
      };
    },
    tally: notImplemented("ctx.memory.tally"),
    world: notImplemented("ctx.memory.world"),
  };
  // Seed a few other people on every declared board so result screens have something to show.
  for (const id of Object.keys((manifest.memory && manifest.memory.records) || {})) {
    records.set(id, [{ who: "mara", value: 4200 }, { who: "ibn", value: 3100 }, { who: "quill", value: 1900 }, { who: "sol", value: 900 }]);
  }

  // ---- tuning ----
  const knobs = (manifest.tuning && manifest.tuning.knobs) || {};
  const tuneOverrides = opts.tune || {};
  const knobValue = (id) => (id in tuneOverrides ? tuneOverrides[id] : knobs[id] ? knobs[id].default : undefined);
  const tune = {
    get: knobValue, number: knobValue, integer: knobValue, boolean: knobValue, choice: knobValue, multiChoice: knobValue, color: knobValue,
    range: knobValue, point2: knobValue, vec2: knobValue, seed: knobValue, durationMs: knobValue, percent: knobValue,
    has: (id) => id in knobs, snapshot: () => Object.fromEntries(Object.keys(knobs).map(k => [k, knobValue(k)])), meta: (id) => knobs[id],
    onChange: () => () => {}, curve: (id) => ({ id, points: [], at: () => 0, toJSON: () => ({}) }), applyPreset: () => [], reset: () => [],
  };

  // ---- game helpers ----
  function gameLoop(o) {
    const loop = {
      frame: 0, elapsedMs: 0, timeScale: o.timeScale || 1, isRunning: o.autoStart !== false, isPaused: false,
      stats: { fps: 60, frameMs: 16.7, updateMs: 0, renderMs: 0, droppedFrames: 0, clampedDeltas: 0, substeps: 0 },
      _acc: 0,
      _tick(dtMs) {
        if (!loop.isRunning || loop.isPaused) return;
        const max = o.maxDeltaMs || 80;
        let dt = dtMs * loop.timeScale;
        if (dt > max) { dt = max; loop.stats.clampedDeltas++; }
        loop.frame++; loop.elapsedMs += dt;
        const state = o.state || {};
        try {
          const t0 = performance.now();
          if (o.update) o.update(dt, state);
          if (o.fixedUpdate) {
            const step = 1000 / (o.fixedHz || 60);
            loop._acc += dt;
            let n = 0;
            while (loop._acc >= step && n < (o.maxSubsteps || 4)) { o.fixedUpdate(step, state); loop._acc -= step; n++; }
            if (loop._acc >= step) loop._acc = 0;
            loop.stats.substeps = n;
          }
          const t1 = performance.now();
          if (o.render) o.render(o.fixedUpdate ? loop._acc / (1000 / (o.fixedHz || 60)) : 0, state);
          loop.stats.updateMs = t1 - t0; loop.stats.renderMs = performance.now() - t1;
        } catch (e) { if (o.onError) o.onError(e, "frame"); else window.__errors.push("loop: " + (e && e.stack || e)); }
      },
      pause() { loop.isPaused = true; }, resume() { loop.isPaused = false; }, stop() { loop.isRunning = false; }, start() { loop.isRunning = true; loop.isPaused = false; },
      destroy() { loop.isRunning = false; const i = loops.indexOf(loop); if (i >= 0) loops.splice(i, 1); },
      step(ms) { loop._tick(ms || 1000 / 60); }, resetClock() { loop._acc = 0; }, setFps() {}, setTimeScale(v) { loop.timeScale = v; },
    };
    loops.push(loop);
    return loop;
  }
  const tracks = new Map();
  function gameScore(idOrOptions, options) {
    const id = typeof idOrOptions === "string" ? idOrOptions : "score";
    const o = (typeof idOrOptions === "object" && idOrOptions) || options || {};
    if (tracks.has(id)) return tracks.get(id);
    const listeners = [];
    const s = {
      id, initial: o.initial || 0, value: o.initial || 0, previous: 0, delta: 0, lowest: o.initial || 0, highest: o.initial || 0, primary: id === "score" || !!o.primary,
      set(v, m) { if (!Number.isFinite(v)) throw new Error("score must be finite"); if (o.min !== undefined) v = Math.max(o.min, v); if (o.max !== undefined) v = Math.min(o.max, v); s.previous = s.value; s.delta = v - s.value; s.value = v; s.lowest = Math.min(s.lowest, v); s.highest = Math.max(s.highest, v); for (const l of listeners) l({ id, value: v, previous: s.previous, delta: s.delta, reason: m && m.reason, source: "local" }); return s; },
      add(a, m) { return s.set(s.value + a, m); }, reset(m) { return s.set(s.initial, m); }, flush() { log("score.flush", { id, value: s.value }); return s; },
      onChange(fn) { listeners.push(fn); return () => listeners.splice(listeners.indexOf(fn), 1); },
      submit(ch, so) { s.flush(); return memory.record(ch).submit(s.value, so); },
      checkpoint(ch, so) { return memory.record(ch).checkpoint(s.value, so); },
      rank(ch, so) { return memory.record(ch).rank(so); }, leaderboard(ch, so) { return memory.record(ch).leaderboard(so); },
      checkpointStatus(ch, so) { return memory.record(ch).checkpointStatus(so); },
    };
    tracks.set(id, s);
    return s;
  }

  const ctx = {
    container,
    width: P.w, height: P.h, dpr: opts.dpr || 1, nativeDpr: opts.dpr || 1,
    safeArea, contentSafeArea, logoArea,
    manifest: JSON.parse(JSON.stringify(manifest)),
    runtime: { version: "plethora-bit@2", schemaVersion: 1 },
    capabilities: Object.fromEntries(["audio", "backgroundMusic", "camera", "haptics", "microphone", "motion", "room", "storage"].map(k => [k, perms.has(k)])),
    viewer: { username: opts.username || "" },
    markVisualReady(reason) { log("markVisualReady", reason); },
    onResize(cb, o) { resizeCbs.push(cb); if (o && o.immediate) cb(sizeSnapshot()); return () => resizeCbs.splice(resizeCbs.indexOf(cb), 1); },
    platform: {
      ready(p) { log("ready", p); window.__ready = true; }, start(p) { log("start", p); }, interact(p) { log("interact", p); },
      setScore(v, p) { log("setScore", v); }, setProgress(v) { log("setProgress", v); }, milestone(n, p) { log("milestone", n); },
      complete(p) { log("complete", p); }, fail(p) { log("fail", p); }, error(p) { log("error", p); window.__errors.push("platform.error: " + JSON.stringify(p).slice(0, 600)); },
      emit(n, p) { log("emit:" + n, p); }, haptic(kind) { needPerm("haptics"); log("haptic", kind); },
    },
    listen(target, name, handler, options) { target.addEventListener(name, handler, options); const off = () => target.removeEventListener(name, handler, options); cleanups.push(off); return off; },
    onFrame(cb) { frameCbs.push(cb); },
    raf(cb) { frameCbs.push(cb); },
    timeout(fn, ms) { addTimer(fn, ms, false); },
    interval(fn, ms) { addTimer(fn, ms, true); },
    onDestroy(fn) { cleanups.push(fn); },
    createRoot(o) { const el = document.createElement("div"); fill(el, o); if (o && o.className) el.className = o.className; if (o && typeof o.style === "string") el.style.cssText += o.style; return el; },
    createCanvas2D(o) { const c = document.createElement("canvas"); fill(c, o); const d = o && o.maxDpr ? Math.min(o.maxDpr, ctx.dpr) : 1; c.width = Math.round(P.w * d); c.height = Math.round(P.h * d); return c; },
    createCanvas(o) { const c = document.createElement("canvas"); fill(c, o); c.width = Math.round(P.w * ctx.dpr); c.height = Math.round(P.h * ctx.dpr); return c; },
    surface: { place: (el, o) => applyPlacement(el, o || {}), getPlacement: (el) => placements.get(el) || null, enableInput: (el) => { el.style.pointerEvents = "auto"; return el; } },
    input: new Proxy({}, { get: (_, k) => notImplemented("ctx.input." + String(k)) }),
    game: {
      loop: gameLoop, score: gameScore,
      clamp: (v, a, b) => Math.min(b, Math.max(a, v)), lerp: (a, b, t) => a + (b - a) * t,
      timer: notImplemented("ctx.game.timer"), cooldown: notImplemented("ctx.game.cooldown"), every: notImplemented("ctx.game.every"),
      stopwatch: notImplemented("ctx.game.stopwatch"), progress: new Proxy({}, { get: (_, k) => notImplemented("ctx.game.progress." + String(k)) }),
    },
    music: new Proxy({}, { get: (_, k) => { needPerm("backgroundMusic"); return notImplemented("ctx.music." + String(k)); } }),
    audio: new Proxy({}, { get: (_, k) => { needPerm("audio"); return notImplemented("ctx.audio." + String(k)); } }),
    storage,
    memory,
    tune,
    onboarding: { state: () => Object.freeze({ kind: (manifest.onboarding || {}).kind || "immersive", version: 1, active: false, completed: false, currentIndex: 0, currentStepId: null, replayable: false }), start: () => false, next: () => false, advance: () => false, complete: () => false, dismiss: () => false, focus: () => false, clearFocus: () => false, replay: () => false },
    pulse: { complete(o) { log("pulse.complete", o); } },
    share(o) { log("share", o); },
    async loadFont(family, name, version, o) {
      const w = String((o && o.weight) || 400), st = (o && o.style) || "normal";
      const lib = await (await window.fetch("vendor/libraries.json")).json();
      const fonts = (lib.data || lib).fontRegistry.fonts.filter(f => f.name === name && f.version === version);
      if (!fonts.length) throw new Error("font not in registry: " + name + "@" + version);
      const pick = fonts.find(f => String(f.weight) === w && f.style === st) || fonts.find(f => String(f.weight).split(" ").length === 2 && f.style === st) || null;
      if (!pick) throw new Error("font cut not in registry: " + name + " " + w + " " + st);
      const file = "vendor/font-" + pick.name + "-" + String(pick.weight).replace(" ", "_") + "-" + pick.style + "." + pick.url.split(".").pop();
      const face = new FontFace(family, "url(" + file + ")", { weight: String(pick.weight).includes(" ") ? String(pick.weight) : w, style: st });
      await face.load(); document.fonts.add(face); return face;
    },
    async importModule(name, version) {
      const dep = name + "@" + version;
      if (!(manifest.dependencies || []).includes(dep)) throw new Error("dependency not declared: " + dep);
      if (dep === "three@0.164.1") return await import("./vendor/three.module.js");
      throw new Error("harness has no local copy of " + dep);
    },
    loadScript: notImplemented("ctx.loadScript"),
    visual: {
      sprite: Object.assign(notImplemented("ctx.visual.sprite"), {
        custom(spec) {
          const w = Math.min(512, Math.max(1, Math.round(spec.width))), h = Math.min(512, Math.max(1, Math.round(spec.height)));
          let cv = null;
          return { width: w, height: h, frames: 1, canvas() { if (!cv) { cv = document.createElement("canvas"); cv.width = w; cv.height = h; spec.draw(cv.getContext("2d"), 0, {}, { width: w, height: h }); } return cv; }, dispose() { cv = null; } };
        },
      }),
    },
    fx: new Proxy({}, { get: (_, k) => notImplemented("ctx.fx." + String(k)) }),
    room: opts.room || undefined,
  };
  if (test) { ctx.__test = { clock, ldr: !!ldr }; for (const f of String(flags).split(",")) if (f) { const [k, v] = f.split(":"); ctx.__test[k] = v === undefined ? true : isNaN(Number(v)) ? v : Number(v); } }      // ?flags=noPhotos,tier:1

  return {
    ctx, clock, frame,
    resize(w, h) { ctx.width = w; ctx.height = h; container.style.width = w + "px"; container.style.height = h + "px"; for (const cb of resizeCbs.slice()) cb(sizeSnapshot()); },
    destroy() { destroyed = true; for (const fn of cleanups.splice(0).reverse()) { try { fn(); } catch (e) { window.__errors.push("cleanup: " + e); } } frameCbs.length = 0; loops.length = 0; clock.timers.length = 0; },
  };
}
