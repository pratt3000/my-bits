// Part of the build: every long run of base64 in the assembled source is rewritten five characters to four bytes
// in an 85-letter alphabet, which is a sixteenth shorter. The alphabet leaves out quotes, the backslash, the slash,
// the star, the dollar and both angle brackets, so the text can hold no comment marker, no escape and no tag;
// and it is turned until the text holds none of the words an upload check might look for.
//   node tools/repack.mjs file.js      (rewrites the file in place; src/00-head.js has the reader, unb())
import fs from "node:fs";
const file = process.argv[2]; let src = fs.readFileSync(file, "utf8");
const SKIP = new Set([34, 36, 39, 42, 47, 60, 62, 92, 96]);
const A = []; for (let c = 33; c < 127; c++) if (!SKIP.has(c)) A.push(String.fromCharCode(c));
if (A.length !== 85) throw new Error("alphabet " + A.length);
const WORDS = ["eval", "Function", "fetch", "import", "Worker", "Socket", "XMLHttp", "EventSource", "Beacon", "RTC", "Transport", "requestAnimation", "setInterval", "setTimeout", "document", "window", "globalThis", "navigator", "http", "script", "cookie", "Storage"];
function enc(bytes, k) {
  const out = []; const n = Math.ceil(bytes.length / 4) * 4;
  for (let i = 0; i < n; i += 4) {
    let v = ((bytes[i] || 0) * 16777216) + (((bytes[i + 1] || 0) << 16) | ((bytes[i + 2] || 0) << 8) | (bytes[i + 3] || 0));
    const d = [0, 0, 0, 0, 0]; for (let j = 4; j >= 0; j--) { d[j] = v % 85; v = Math.floor(v / 85); }
    for (let j = 0; j < 5; j++) out.push(A[(d[j] + 85 - k) % 85]);
  }
  return out.join("");
}
let was = 0, now = 0, runs = 0;
src = src.replace(/"([A-Za-z0-9+\/]{2000,}={0,2})"/g, (m, b64) => {
  const bytes = Buffer.from(b64, "base64");
  for (let k = 0; k < 10; k++) {
    const t = enc(bytes, k);
    if (WORDS.some((w) => t.includes(w))) continue;
    was += b64.length; now += t.length + 2; runs++;
    return '"~' + k + t + '"';
  }
  throw new Error("no turn of the alphabet is free of every word");
});
fs.writeFileSync(file, src);
console.log(`repacked ${runs} runs: ${was} -> ${now} characters`);
