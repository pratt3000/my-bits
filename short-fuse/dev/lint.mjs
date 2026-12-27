// The checks a Plethora draft upload runs on main.js and plethora.json, as far as they are
// documented or observable, so a refusal shows up here first. Exit code 1 on any error.
import fs from "node:fs";

const [srcPath, manPath] = process.argv.slice(2);
const src = fs.readFileSync(srcPath, "utf8");
const man = JSON.parse(fs.readFileSync(manPath, "utf8"));
const errors = [], warnings = [];
const lineOf = (i) => src.slice(0, i).split("\n").length;

// Mask comments and the insides of string/template/regex literals, keeping length and newlines.
function mask(s) {
  const out = s.split("");
  const strings = [];
  const blank = (a, b) => { for (let k = a; k < b; k++) if (out[k] !== "\n") out[k] = " "; };
  let i = 0, lastSig = "";
  const stack = [];
  while (i < s.length) {
    const c = s[i], d = s[i + 1];
    if (c === "/" && d === "/") { const e = s.indexOf("\n", i); const end = e < 0 ? s.length : e; blank(i, end); i = end; continue; }
    if (c === "/" && d === "*") { const e = s.indexOf("*/", i + 2); const end = e < 0 ? s.length : e + 2; blank(i, end); i = end; continue; }
    if (c === '"' || c === "'") {
      let j = i + 1; while (j < s.length && s[j] !== c) { if (s[j] === "\\") j++; j++; }
      strings.push({ at: i, text: s.slice(i + 1, j) }); blank(i + 1, j); i = j + 1; lastSig = "x"; continue;
    }
    if (c === "`" || (c === "}" && stack.length && stack[stack.length - 1] === 0)) {
      if (c === "}") stack.pop();
      let j = i + 1; const start = j;
      while (j < s.length && s[j] !== "`") { if (s[j] === "\\") { j += 2; continue; } if (s[j] === "$" && s[j + 1] === "{") break; j++; }
      strings.push({ at: i, text: s.slice(start, j) }); blank(start, j);
      if (s[j] === "`") { i = j + 1; lastSig = "x"; } else { stack.push(0); i = j + 2; lastSig = "("; }
      continue;
    }
    if (c === "{" && stack.length) stack[stack.length - 1]++;
    if (c === "}" && stack.length) stack[stack.length - 1]--;
    if (c === "/" && /[(,=:[!&|?{};+\-*%<>~^]|^$/.test(lastSig) ) {
      let j = i + 1, cls = false; while (j < s.length && (s[j] !== "/" || cls) && s[j] !== "\n") { if (s[j] === "\\") j++; else if (s[j] === "[") cls = true; else if (s[j] === "]") cls = false; j++; }
      if (s[j] === "/") { blank(i + 1, j); i = j + 1; lastSig = "x"; continue; }
    }
    if (!/\s/.test(c)) lastSig = /[A-Za-z0-9_$)\]]/.test(c) ? "x" : c;
    i++;
  }
  return { code: out.join(""), strings };
}
const { code, strings } = mask(src);

const rules = [
  [/\brequestAnimationFrame\s*\(/, "requestAnimationFrame( is the runtime's: use ctx.onFrame / ctx.game.loop"],
  [/\bsetInterval\s*\(/, "setInterval( is the runtime's: use ctx.interval"],
  [/\bdocument\s*\.\s*(?:body|documentElement)\b/, "document.body / documentElement"],
  [/\bdocument\s*\.\s*createElement\s*\(\s*(['"`])\s*(?:canvas|script)?/, null],
  [/\bdocument\s*\.\s*head\s*\.\s*(?:appendChild|insertBefore|replaceChild)\s*\(/, "document.head insertion"],
  [/\bdocument\s*\.\s*(?:querySelector|getElementById)\b/, "global document query"],
  [/\bnew\s+Worker\s*\(/, "new Worker("],
  [/\bfetch\s*\(/, "fetch( (any call named fetch)"],
  [/\b(?:XMLHttpRequest|WebSocket|EventSource|SharedWorker|Worker|RTCPeerConnection|RTCDataChannel|WebTransport)\b/, "forbidden network word"],
  [/\bsendBeacon\s*\(/, "sendBeacon("],
  [/\bimportScripts\s*\(/, "importScripts("],
  [/\bimport\s*\(/, "import( (any call named import)"],
  [/\b(?:eval|Function)\b/, "the word eval or Function"],
  [/\b(?:window|globalThis|self|navigator)\s*\[/, "bracket access on window/globalThis/self/navigator"],
];
for (const [re, msg] of rules) {
  if (!msg) continue;
  const g = new RegExp(re.source, "g");
  for (const m of code.matchAll(g)) errors.push(`line ${lineOf(m.index)}: ${msg}: ${src.slice(m.index, m.index + 60).split("\n")[0]}`);
}
// createElement("canvas"|"script"): the tag name is inside a string, so read it from the source.
for (const m of src.matchAll(/\bdocument\s*\.\s*createElement\s*\(\s*(['"`])(canvas|script)\1/g)) errors.push(`line ${lineOf(m.index)}: document.createElement("${m[2]}")`);
const wholeWords = new Set(["XMLHttpRequest", "WebSocket", "EventSource", "SharedWorker", "Worker", "RTCPeerConnection", "RTCDataChannel", "WebTransport", "eval", "Function"]);
for (const s of strings) if (wholeWords.has(s.text)) errors.push(`line ${lineOf(s.at)}: string literal "${s.text}" is refused`);
// URLs: comments are ignored by the upload; strings are not.
const noComments = (() => { const { code: c } = mask(src); const o = src.split(""); for (let k = 0; k < o.length; k++) if (c[k] === " " && src[k] !== " ") o[k] = src[k]; return o; })();
{
  // Rebuild "source without comments": keep string contents, drop comment text.
  let s2 = ""; let i = 0;
  while (i < src.length) {
    if (src[i] === "/" && src[i + 1] === "/" && code[i] === " ") { const e = src.indexOf("\n", i); i = e < 0 ? src.length : e; continue; }
    if (src[i] === "/" && src[i + 1] === "*" && code[i] === " ") { const e = src.indexOf("*/", i + 2); i = e < 0 ? src.length : e + 2; continue; }
    s2 += src[i++];
  }
  for (const m of s2.matchAll(/(?:https?|wss?):\/\/[^\s'"`<>)}\]]+/g)) {
    const u = m[0];
    if (/^https:\/\/libs\.plethora\.studio\//.test(u) || /^http:\/\/www\.w3\.org\//.test(u)) continue;
    errors.push(`URL in source: ${u.slice(0, 80)}`);
  }
}
void noComments;
// Words the checker would refuse in code are kept out of comments and strings too.
for (const m of src.matchAll(/\b(?:XMLHttpRequest|WebSocket|EventSource|SharedWorker|RTCPeerConnection|RTCDataChannel|WebTransport|importScripts|sendBeacon)\b/g)) warnings.push(`line ${lineOf(m.index)}: "${m[0]}" appears in a comment or string; reword it`);

if (!src.startsWith("// Plethora Bit · docs and draft upload: https://agent.plethora.studio/v1/agent/start.md\n")) errors.push("first line must be the Plethora Bit header comment");
if (!/(?:window|globalThis)\s*\.\s*plethoraBit\s*=(?![=>])/.test(code)) errors.push("source must assign window.plethoraBit");
const size = Buffer.byteLength(src, "utf8");
if (size > 2097152) errors.push(`source is ${size} bytes (limit 2097152)`);

// Permissions the source triggers.
const uses = {
  audio: /\b(?:AudioContext|webkitAudioContext)\b|\bnew\s+Audio\s*\(|\bctx\s*\.\s*(?:audio|assets\s*\.\s*audio)\b/.test(code) || strings.some(s => s.text === "AudioContext" || s.text === "webkitAudioContext"),
  haptics: /\bctx\s*\.\s*platform\s*\.\s*haptic\s*\(|\bnavigator\s*\.\s*vibrate\s*\(/.test(code),
  backgroundMusic: /\bctx\s*\.\s*music\b/.test(code),
  storage: /\bctx\s*\.\s*storage\b/.test(code),
  motion: /\bctx\s*\.\s*(?:motion|sensors)\b/.test(code),
  camera: /\bctx\s*\.\s*camera\b/.test(code),
  microphone: /\bctx\s*\.\s*(?:microphone|mic)\b/.test(code),
};
const perms = new Set(man.permissions || []);
for (const [p, used] of Object.entries(uses)) {
  if (used && !perms.has(p)) errors.push(`source uses ${p} but plethora.json does not declare it`);
  if (!used && perms.has(p)) warnings.push(`plethora.json declares ${p} but the source never uses it`);
}

// Manifest.
const need = (cond, msg) => { if (!cond) errors.push("plethora.json: " + msg); };
need(man.schemaVersion === 1, "schemaVersion must be 1");
need(man.runtime === "plethora-bit@2", 'runtime must be "plethora-bit@2"');
need(man.display === "fullscreen", 'display must be "fullscreen"');
need(typeof man.title === "string" && man.title.length > 0 && man.title.length <= 160, "title required (<= 160)");
need(typeof man.description === "string" && man.description.length <= 2000, "description <= 2000");
need(Array.isArray(man.tags) && man.tags.length <= 12 && man.tags.every(t => /^[a-z0-9-]{1,32}$/.test(t)), "tags: at most 12, each ^[a-z0-9-]{1,32}$");
need(man.onboarding && ["immersive", "one_line", "guided", "briefing"].includes(man.onboarding.kind), "onboarding.kind required");
const known = new Set(["schemaVersion", "runtime", "entry", "title", "description", "tags", "permissions", "dependencies", "externalDependencies", "memory", "game", "tuning", "onboarding", "display", "room"]);
for (const k of Object.keys(man)) need(known.has(k), "unknown field " + k);
const hasRoom = perms.has("room");
need(hasRoom === (man.room !== undefined), '"room" permission and the "room" block go together');
if (man.room) {
  const r = man.room;
  for (const k of Object.keys(r)) need(["maxPlayers", "streamHz", "state", "bubbles", "join", "lobby"].includes(k), "room: unknown field " + k);
  need(Number.isInteger(r.maxPlayers) && r.maxPlayers >= 2 && r.maxPlayers <= 4, "room.maxPlayers 2-4");
  if (r.streamHz !== undefined) need(Number.isInteger(r.streamHz) && r.streamHz >= 1 && r.streamHz <= 20, "room.streamHz 1-20");
  if (r.join !== undefined) need(["anytime", "rounds", "together"].includes(r.join), "room.join");
  if (r.lobby !== undefined) need(["plethora", "bit"].includes(r.lobby), "room.lobby");
  const all = [];
  for (const w of ["host", "owner"]) for (const p of ((r.state || {})[w] || [])) { need(/^[a-z0-9][a-z0-9_-]*\/$/.test(p), "room.state prefix " + p); all.push(p); }
  for (const a of all) for (const b of all) if (a !== b) need(!a.startsWith(b), "room.state prefixes overlap: " + a + " " + b);
}
for (const dep of man.dependencies || []) {
  need(dep === "three@0.164.1", "dependency not known to this lint: " + dep);
  const [name, version] = dep.split("@");
  need(new RegExp(`\\bctx\\s*\\.\\s*importModule\\s*\\(\\s*(['"])${name}\\1\\s*,\\s*(['"])${version.replace(/\./g, "\\.")}\\2`).test(src), `declared dependency ${dep} is never loaded with string literals`);
}
for (const m of src.matchAll(/\bctx\s*\.\s*loadFont\s*\(\s*(['"])([^'"]+)\1\s*,\s*(['"])([^'"]+)\3\s*,\s*(['"])([^'"]+)\5/g)) {
  const ok = ["inter@1.0.0", "nunito-sans@1.0.0", "space-grotesk@1.0.0", "space-mono@1.0.0", "bebas-neue@1.0.0", "cormorant-garamond@1.0.0", "dm-serif-display@1.0.0", "press-start-2p@1.0.0"];
  need(ok.includes(m[4] + "@" + m[6]), "font not in the registry: " + m[4] + "@" + m[6]);
}

for (const w of warnings) console.log("warn  " + w);
for (const e of errors) console.log("ERROR " + e);
console.log(`lint: ${errors.length} errors, ${warnings.length} warnings, ${size} bytes`);
process.exit(errors.length ? 1 : 0);
