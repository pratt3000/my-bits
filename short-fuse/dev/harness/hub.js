// A fake of Plethora's rooms service for tests: seats, the host, streams, events, shared
// state, the lobby and start consensus, with per-client latency and jitter on a virtual
// clock. Written from the public Rooms reference (SDK 1.14.0). Real rooms only exist for
// published Bits, so this is the only multiplayer evidence available before publishing.

const TYPE_RE = /^[a-z0-9_.\-]+$/;
const KEY_RE = /^[a-z0-9_\-/:.]{1,64}$/;
const bytes = (v) => new TextEncoder().encode(JSON.stringify(v === undefined ? null : v)).length;
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

function lerpValue(a, b, t) {
  if (typeof a === "number" && typeof b === "number") return a + (b - a) * t;
  if (Array.isArray(a) && Array.isArray(b)) return b.map((x, i) => (i < a.length ? lerpValue(a[i], x, t) : x));
  if (a && b && typeof a === "object" && typeof b === "object") { const o = {}; for (const k of Object.keys(b)) o[k] = k in a ? lerpValue(a[k], b[k], t) : b[k]; return o; }
  return b;
}

export function createHub(options = {}) {
  const roomDecl = options.room || { maxPlayers: 4 };
  const streamInterval = 1000 / (roomDecl.streamHz || 15);
  const hostPrefixes = (roomDecl.state && roomDecl.state.host) || [];
  const ownerPrefixes = (roomDecl.state && roomDecl.state.owner) || [];
  const joinMode = roomDecl.join || "anytime";
  const hub = {
    now: 1700000000000, queue: [], seq: 0, clients: new Map(), seats: [], nextPid: 1,
    state: new Map(), seed: options.seed || "5eed1e55c0ffee42", locked: false, started: false, round: 1, votes: new Set(),
    stats: { streamFrames: 0, events: 0, stateWrites: 0, refusedEvents: 0, streamBytesMax: 0, eventBytesMax: 0 },
    rand: mulberry(options.rngSeed || 12345),
  };
  function mulberry(a) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

  const post = (at, fn) => { hub.queue.push({ at, id: ++hub.seq, fn }); };
  const jit = (c) => (c.lat.jitter ? hub.rand() * c.lat.jitter : 0);
  // Per link, deliveries never overtake each other (the transport is ordered).
  const upAt = (c) => (c.lastUp = Math.max(c.lastUp + 0.01, hub.now + c.lat.up + jit(c)));
  const downAt = (c, from) => (c.lastDown = Math.max(c.lastDown + 0.01, from + c.lat.down + jit(c)));
  const hostSeat = () => hub.seats.find(s => s.connected) || null;
  const fire = (c, name, payload) => { for (const fn of (c.listeners[name] || []).slice()) { try { fn(payload); } catch (e) { c.onError("room.on(" + name + "): " + (e && e.stack || e)); } } };
  const viewOf = (c, s) => {
    let v = c.views.get(s.id);
    const host = hostSeat();
    const isHost = !!host && host.id === s.id;
    if (!v || v.isHost !== isHost) { v = { id: s.id, name: s.name, knot: s.knot, avatarUrl: "", isHost, isYou: s.cid === c.cid, joinedAt: s.joinedAt }; c.views.set(s.id, v); c.playerObjs.delete(s.id); }
    return v;
  };
  const refreshRoster = (c) => { c.room.players = c.roster.map(id => hub.seats.find(s => s.id === id)).filter(Boolean).map(s => viewOf(c, s)); const mine = c.seat && c.room.players.find(p => p.isYou); c.room.me = mine && c.live ? Object.assign(c.meObj, mine) : null; };
  const readinessSnapshot = () => Object.freeze({ round: hub.round, playerIds: Object.freeze([...hub.votes]), required: hub.seats.filter(s => s.connected).length, started: hub.started });

  function broadcast(fn, exceptCid) { for (const c of hub.clients.values()) if (c.seat && c.seat.connected && c.cid !== exceptCid) fn(c); }
  function checkConsensus() {
    const seated = hub.seats.filter(s => s.connected);
    const all = seated.length >= 2 && seated.every(s => hub.votes.has(s.id));
    if (all && !hub.started) {
      hub.started = true;
      if (joinMode === "together") hub.locked = true;
    }
    const snap = readinessSnapshot();
    const started = hub.started, locked = hub.locked;
    broadcast(c => post(downAt(c, hub.now), () => {
      c.room.readiness = snap; c.room.lobby.readiness = snap; fire(c, "readiness", snap); c.lobbyFire("readiness", snap);
      if (started && !c.room.lobby.started) { c.room.lobby.started = true; fire(c, "started", {}); c.lobbyFire("started", {}); }
      if (locked !== c.room.locked) { c.room.locked = locked; fire(c, "lock", { locked }); }
    }));
  }

  hub.attach = function attach(cid, o = {}) {
    const c = {
      cid, lat: { up: 40, down: 40, jitter: 0, ...(o.lat || {}) }, lastUp: 0, lastDown: 0, listeners: {}, lobbyListeners: {},
      seat: null, live: false, roster: [], views: new Map(), playerObjs: new Map(), replica: new Map(), streams: new Map(),
      onError: o.onError || ((m) => console.error(m)), eventTimes: [], frozen: false, name: o.name || ("Player " + cid), tapAt: -1e9,
      meObj: {}, pendingStream: null, lastStreamAt: -1e9, streamDue: null,
    };
    c.lobbyFire = (name, payload) => { for (const fn of (c.lobbyListeners[name] || []).slice()) { try { fn(payload); } catch (e) { c.onError("lobby.on(" + name + "): " + (e && e.stack || e)); } } };
    const on = (map) => (name, fn) => { (map[name] = map[name] || []).push(fn); return () => { const l = map[name]; const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); }; };

    function sendStreamNow() {
      const v = c.pendingStream; c.pendingStream = null; c.streamDue = null; c.lastStreamAt = hub.now;
      if (c.frozen) return;
      const sent = hub.now, from = c.seat.id;
      hub.stats.streamFrames++;
      post(upAt(c), () => { const at = hub.now; broadcast(d => post(downAt(d, hub.now), () => { let buf = d.streams.get(from); if (!buf) d.streams.set(from, (buf = [])); buf.push({ v, at, sent, recv: hub.now }); if (buf.length > 40) buf.shift(); }), cid); });
    }
    c.meObj.stream = {
      set(value) {
        if (!c.live || c.room.status !== "live") return false;
        const n = bytes(value);
        hub.stats.streamBytesMax = Math.max(hub.stats.streamBytesMax, n);
        if (n > 512) { c.onError("stream value is " + n + " bytes (limit 512)"); return false; }
        c.pendingStream = clone(value);
        if (hub.now - c.lastStreamAt >= streamInterval) sendStreamNow(); else c.streamDue = c.lastStreamAt + streamInterval;
        return true;
      },
    };

    const lobby = {
      state: "idle", started: false, rooms: [], readiness: null,
      on: on(c.lobbyListeners),
      watch() { lobby.rooms = hub.seats.length ? [{ handle: "r1", kind: "open", open: true, max: roomDecl.maxPlayers, count: hub.seats.filter(s => s.connected).length, status: hub.started ? "playing" : "waiting", started: hub.started, yours: false, players: hub.seats.map(s => ({ name: s.name, knot: s.knot, avatarUrl: "" })) }] : []; c.lobbyFire("rooms", lobby.rooms); fire(c, "rooms", lobby.rooms); return () => {}; },
      async create() { if (c.seat) return { ok: false, reason: "busy" }; hub.seat(cid); return { ok: true }; },
      async join(handle) { if (handle !== "r1") return { ok: false, reason: "gone" }; if (hub.seats.filter(s => s.connected).length >= roomDecl.maxPlayers) return { ok: false, reason: "full" }; if (hub.locked) return { ok: false, reason: "playing" }; hub.seat(cid); return { ok: true }; },
      async leave() { if (!c.seat) return { ok: false, reason: "not-seated" }; hub.unseat(cid, "left"); return { ok: true }; },
      async start() { if (!c.seat) return { ok: false, reason: "not-seated" }; post(upAt(c), () => { hub.votes.add(c.seat.id); checkConsensus(); }); return { ok: true }; },
      invite() { c.sheet = "invite"; return !!c.seat; }, people() { c.sheet = "people"; return !!c.seat; }, chat() { c.sheet = "chat"; return !!c.seat; },
      kit(theme) { return o.makeKit ? o.makeKit(c, lobby, theme) : null; },
    };

    c.room = {
      status: "solo", me: null, players: [], seed: hub.seed, ping: null, locked: false, readiness: null, lobby,
      on: on(c.listeners),
      player(id) { let p = c.playerObjs.get(id); if (!p) { p = { id, stream: streamReader(c, id) }; c.playerObjs.set(id, p); } return p; },
      send(type, data) {
        if (!c.live || c.room.status !== "live") return false;
        if (typeof type !== "string" || !TYPE_RE.test(type) || type.startsWith("plethora.")) { c.onError("bad event type: " + type); return false; }
        const n = bytes({ type, data });
        hub.stats.eventBytesMax = Math.max(hub.stats.eventBytesMax, n);
        if (n > 1024) { c.onError("event " + type + " is " + n + " bytes (limit 1024)"); return false; }
        c.eventTimes = c.eventTimes.filter(t => hub.now - t < 1000);
        if (c.eventTimes.length >= 20) { hub.stats.refusedEvents++; return false; }
        c.eventTimes.push(hub.now); hub.stats.events++;
        const sent = hub.now, from = c.seat.id, payload = clone(data);
        post(upAt(c), () => broadcast(d => post(downAt(d, hub.now), () => fire(d, "event", { from, type, data: clone(payload), sent, age: Math.max(0, hub.now - sent) })), cid));
        return true;
      },
      state: {
        get: (key) => { const e = c.replica.get(key); return e ? clone(e.value) : undefined; },
        version: (key) => { const e = c.replica.get(key); return e ? e.version : 0; },
        keys: (prefix) => [...c.replica.keys()].filter(k => !prefix || k.startsWith(prefix)).sort(),
        set: (key, value, so) => write(c, key, { value: clone(value) }, so),
        patch: (key, partial) => write(c, key, { patch: clone(partial) }),
        delete: (key) => write(c, key, { del: true }),
      },
      now: () => hub.now + (o.clockSkew || 0),
      async lock() { return lockRequest(c, true); },
      async unlock() { return lockRequest(c, false); },
      showRoom() { c.sheet = "people"; },
      knotUrl: () => "",
    };
    c.tickStream = () => { if (c.streamDue === null || hub.now < c.streamDue) return; if (c.pendingStream !== null && c.live) sendStreamNow(); else c.streamDue = null; };
    hub.clients.set(cid, c);
    return c.room;
  };

  function streamReader(c, id) {
    const buf = () => c.streams.get(id) || [];
    return {
      latest() { const b = buf(); if (!b.length) return null; const f = b[b.length - 1]; return { v: clone(f.v), at: f.at, age: Math.max(0, hub.now - f.sent), sent: f.sent }; },
      sample(time) {
        const b = buf(); if (!b.length) return null;
        let t = time;
        if (t === undefined) { let late = 0; for (const f of b.slice(-8)) late = Math.max(late, f.recv - f.sent); t = hub.now - Math.min(400, Math.max(60, late + streamInterval)); }
        if (t <= b[0].sent) return clone(b[0].v);
        for (let i = b.length - 1; i >= 0; i--) if (b[i].sent <= t) { const a = b[i], n = b[i + 1]; if (!n) return clone(a.v); return lerpValue(a.v, n.v, (t - a.sent) / Math.max(1, n.sent - a.sent)); }
        return clone(b[b.length - 1].v);
      },
    };
  }

  function write(c, key, op, so) {
    return new Promise((resolve) => {
      if (!c.live || c.room.status !== "live") return resolve({ ok: false, reason: "not-ready" });
      if (typeof key !== "string" || !KEY_RE.test(key)) return resolve({ ok: false, reason: "bad-key" });
      const writer = c.seat.id;
      post(upAt(c), () => {
        const fail = (reason) => post(downAt(c, hub.now), () => resolve({ ok: false, reason }));
        const hp = hostPrefixes.find(p => key.startsWith(p));
        if (hp && (hostSeat() || {}).id !== writer) return fail("host-only");
        const op2 = ownerPrefixes.find(p => key.startsWith(p));
        if (op2) { const rest = key.slice(op2.length); if (!(rest === writer || rest.startsWith(writer + "/"))) return fail("owner-only"); }
        const cur = hub.state.get(key);
        if (so && so.ifVersion !== undefined && (cur ? cur.version : 0) !== so.ifVersion) return fail("version");
        let value;
        if (op.del) value = undefined;
        else if (op.patch) value = Object.assign({}, cur && cur.value && typeof cur.value === "object" ? cur.value : {}, op.patch);
        else value = op.value;
        if (value !== undefined && bytes(value) > 4096) return fail("too-large");
        if (value !== undefined && !cur && hub.state.size >= 256) return fail("too-many-keys");
        const version = (cur ? cur.version : 0) + 1;
        if (value === undefined) hub.state.delete(key); else hub.state.set(key, { value, version });
        let total = 0; for (const e of hub.state.values()) total += bytes(e.value);
        if (total > 65536) { if (cur) hub.state.set(key, cur); else hub.state.delete(key); return fail("too-large"); }
        hub.stats.stateWrites++;
        broadcast(d => post(downAt(d, hub.now), () => {
          if (value === undefined) d.replica.delete(key); else d.replica.set(key, { value: clone(value), version });
          fire(d, "state", { key, value: clone(value), version, by: writer });
          if (d === c) resolve({ ok: true, version });
        }));
      });
    });
  }
  function lockRequest(c, want) {
    return new Promise((resolve) => {
      if (!c.live) return resolve({ ok: false, reason: "not-ready" });
      post(upAt(c), () => {
        if ((hostSeat() || {}).id !== c.seat.id) return post(downAt(c, hub.now), () => resolve({ ok: false, reason: "host-only" }));
        if (!hub.started) return post(downAt(c, hub.now), () => resolve({ ok: false, reason: "not-ready" }));
        hub.locked = want;
        if (!want && joinMode === "together") { hub.started = false; hub.votes.clear(); hub.round++; }
        const snap = readinessSnapshot(), started = hub.started;
        broadcast(d => post(downAt(d, hub.now), () => { d.room.locked = want; fire(d, "lock", { locked: want }); if (d.room.lobby.started !== started) { d.room.lobby.started = started; d.room.readiness = snap; d.room.lobby.readiness = snap; fire(d, "readiness", snap); d.lobbyFire("readiness", snap); } if (d === c) resolve({ ok: true }); }));
      });
    });
  }

  // ---- what the test driver does ----
  hub.seat = function seat(cid) {
    const c = hub.clients.get(cid);
    if (c.seat && c.seat.connected) return c.seat.id;
    const s = { id: "p" + hub.nextPid++, cid, name: c.name, knot: "k" + cid, joinedAt: hub.now, connected: true };
    hub.seats.push(s); c.seat = s;
    c.room.status = "connecting"; c.room.lobby.state = "joining"; fire(c, "status", { status: "connecting" }); c.lobbyFire("state", "joining"); fire(c, "lobby", "joining");
    const roster = hub.seats.filter(x => x.connected).map(x => x.id);
    const snapshot = [...hub.state.entries()].map(([k, e]) => [k, { value: clone(e.value), version: e.version }]);
    post(downAt(c, hub.now + c.lat.up), () => {
      c.live = true; c.roster = roster.slice(); c.replica = new Map(snapshot); c.room.status = "live"; c.room.ping = Math.round(c.lat.up + c.lat.down);
      c.room.locked = hub.locked; c.room.lobby.started = hub.started; c.room.readiness = readinessSnapshot(); c.room.lobby.readiness = c.room.readiness;
      c.room.lobby.state = "seated"; refreshRoster(c);
      fire(c, "status", { status: "live" }); c.lobbyFire("state", "seated"); fire(c, "lobby", "seated");
    });
    broadcast(d => post(downAt(d, hub.now), () => { if (!d.live) return; if (!d.roster.includes(s.id)) d.roster.push(s.id); refreshRoster(d); fire(d, "join", viewOf(d, s)); if (d.kit) d.kit._emit("join", viewOf(d, s)); }), cid);
    checkConsensus();
    return s.id;
  };
  hub.unseat = function unseat(cid, reason = "left") {
    const c = hub.clients.get(cid);
    if (!c.seat || !c.seat.connected) return;
    const s = c.seat, wasHost = (hostSeat() || {}).id === s.id;
    s.connected = false; hub.votes.delete(s.id);
    c.live = false; c.seat = null; c.room.status = reason === "network" ? "solo" : "solo"; c.room.me = null; c.room.players = []; c.roster = []; c.streams.clear(); c.room.lobby.state = "idle"; c.room.lobby.started = false; c.room.locked = false;
    fire(c, "status", { status: "solo", reason }); c.lobbyFire("state", "idle"); fire(c, "lobby", "idle");
    const newHost = hostSeat();
    broadcast(d => post(downAt(d, hub.now), () => {
      const view = viewOf(d, s);
      d.roster = d.roster.filter(id => id !== s.id); d.streams.delete(s.id); refreshRoster(d);
      fire(d, "leave", { player: view, reason }); if (d.kit) d.kit._emit("leave", view);
      if (wasHost && newHost) fire(d, "host", { id: newHost.id });
    }));
    checkConsensus();
  };
  hub.setLatency = (cid, lat) => Object.assign(hub.clients.get(cid).lat, lat);
  hub.freeze = (cid, on) => { hub.clients.get(cid).frozen = !!on; };
  hub.vote = (cid) => hub.clients.get(cid).room.lobby.start();
  hub.chat = (fromCid, text) => { const s = hub.clients.get(fromCid).seat; broadcast(d => post(downAt(d, hub.now), () => fire(d, "chat", { from: s.id, kind: "preset", text })), fromCid); };
  hub.advance = function advance(ms) {
    const until = hub.now + ms;
    for (;;) {
      let next = null;
      for (const q of hub.queue) if (q.at <= until && (!next || q.at < next.at || (q.at === next.at && q.id < next.id))) next = q;
      let due = null;
      for (const c of hub.clients.values()) if (c.streamDue !== null && c.streamDue <= until && (due === null || c.streamDue < due)) due = c.streamDue;
      if (!next && due === null) break;
      if (due !== null && (!next || due <= next.at)) { hub.now = Math.max(hub.now, due); for (const c of hub.clients.values()) c.tickStream(); continue; }
      hub.queue.splice(hub.queue.indexOf(next), 1);
      hub.now = Math.max(hub.now, next.at);
      next.fn();
    }
    hub.now = until;
  };
  return hub;
}

// What ctx.room looks like when there is no room: rooms are on, nobody is seated.
export function soloRoom(o = {}) {
  const listeners = {}, lobbyListeners = {};
  const on = (map) => (name, fn) => { (map[name] = map[name] || []).push(fn); return () => {}; };
  const lobby = {
    state: o.lobbyOff ? "off" : "idle", started: false, rooms: [], readiness: null, on: on(lobbyListeners),
    watch() { return () => {}; }, async create() { return { ok: false, reason: "offline" }; }, async join() { return { ok: false, reason: "gone" }; },
    async leave() { return { ok: false, reason: "not-seated" }; }, async start() { return { ok: false, reason: "not-seated" }; },
    invite: () => false, people: () => false, chat: () => false, kit: (theme) => (o.makeKit ? o.makeKit(null, lobby, theme) : null),
  };
  return {
    status: "solo", me: null, players: [], seed: "0000000000000000", ping: null, locked: false, readiness: null, lobby: o.noLobby ? undefined : lobby,
    on: on(listeners), player: () => ({ stream: { sample: () => null, latest: () => null } }), send: () => false,
    state: { get: () => undefined, version: () => 0, keys: () => [], set: async () => ({ ok: false, reason: "not-ready" }), patch: async () => ({ ok: false, reason: "not-ready" }), delete: async () => ({ ok: false, reason: "not-ready" }) },
    now: () => Date.now(), lock: async () => ({ ok: false, reason: "not-ready" }), unlock: async () => ({ ok: false, reason: "not-ready" }), showRoom() {}, knotUrl: () => "",
  };
}
