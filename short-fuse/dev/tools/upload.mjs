// Save the built Bit (../main.js + ../plethora.json) as a draft in the paired creator's Plethora account.
//   PLETHORA_UPLOAD_KEY=plag_... node tools/upload.mjs
// The key comes from pairing (the creator approves a code in the Plethora app), lasts four hours and is
// never written anywhere by this script. A lost or slow answer is retried as the SAME request with the SAME
// idempotency key, as the upload reference asks; the key changes only when the package does.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
const DEV = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const key = process.env.PLETHORA_UPLOAD_KEY;
if (!key) { console.error("PLETHORA_UPLOAD_KEY is not set"); process.exit(2); }
const source = fs.readFileSync(path.join(DEV, "..", "main.js"), "utf8");
const manifest = JSON.parse(fs.readFileSync(path.join(DEV, "..", "plethora.json"), "utf8"));
const feedback = JSON.parse(fs.readFileSync(path.join(DEV, "tools", "upload-feedback.json"), "utf8"));
const hash = crypto.createHash("sha256").update(source).update(JSON.stringify(manifest)).digest("hex");
const idem = "short-fuse-" + hash.slice(0, 32);
const body = JSON.stringify({ title: manifest.title, description: manifest.description, tags: manifest.tags, source, manifest, generated: true, agentFeedback: feedback });
const headers = { Authorization: "Plethora-Agent " + key, "Content-Type": "application/json", "X-Plethora-Command-Protocol": "v1", "Idempotency-Key": idem };
const BASE = "https://agent.plethora.studio/v1/agent";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const brief = (j) => JSON.stringify(j, (k, v) => (k === "source" && typeof v === "string" ? `<${v.length} chars>` : v)).slice(0, 1500);
console.log("package", (body.length / 1024).toFixed(0), "KB, idempotency key", idem);
let commandId = null;
for (let attempt = 1; attempt <= 8; attempt++) {
  let res, text;
  try {
    res = commandId ? await fetch(`${BASE}/commands/${commandId}`, { headers }) : await fetch(`${BASE}/bits/drafts`, { method: "POST", headers, body });
    text = await res.text();
  } catch (e) { console.log("attempt", attempt, "network error:", String(e.message).slice(0, 200)); await sleep(2000 * attempt); continue; }
  let j = null; try { j = JSON.parse(text); } catch (e) { /* not JSON */ }
  console.log("attempt", attempt, commandId ? "status read" : "upload", "->", res.status, j ? brief(j.ok === undefined ? j : { ok: j.ok, error: j.error, data: j.data && { action: j.data.action, id: j.data.bit && j.data.bit.id, title: j.data.bit && j.data.bit.title, packageHash: j.data.packageHash, packageBytes: j.data.packageBytes, notices: j.data.notices, command: j.data.command, result: j.data.result && { statusCode: j.data.result.statusCode, ok: j.data.result.envelope && j.data.result.envelope.ok, error: j.data.result.envelope && j.data.result.envelope.error, data: j.data.result.envelope && j.data.result.envelope.data && { action: j.data.result.envelope.data.action, id: j.data.result.envelope.data.bit && j.data.result.envelope.data.bit.id, notices: j.data.result.envelope.data.notices } } } }) : text.slice(0, 300));
  if (res.status === 200 && j && j.ok && !commandId) { console.log("SAVED"); process.exit(0); }
  if (commandId && res.status === 200 && j && j.data && j.data.result) { console.log(j.data.result.envelope && j.data.result.envelope.ok ? "SAVED" : "REFUSED"); process.exit(j.data.result.envelope && j.data.result.envelope.ok ? 0 : 1); }
  if (res.status === 202 && j && j.data && j.data.command) { commandId = j.data.command.id; await sleep(3000); continue; }
  if (commandId) { await sleep(4000); continue; }
  if (res.status === 504 || res.status >= 500 || res.status === 429) { await sleep(Math.min(20000, 3000 * attempt)); continue; }      // same request, same key
  console.log("STOPPED: this answer needs a person or a changed package, not a retry"); process.exit(1);
}
console.log("UNKNOWN: no final answer; the draft may still have been saved. Check Create > Drafts before sending anything again."); process.exit(3);
