// The game's inflate against Node's zlib, on random-ish and compressible data.
import fs from "node:fs";
import zlib from "node:zlib";
const src = fs.readFileSync(new URL("../src/25-bakeload.js", import.meta.url), "utf8");
const body = src.slice(src.indexOf("function inflateRaw"), src.indexOf("function unpackPlane"));
const inflateRaw = new Function(body + "; return inflateRaw;")();
let ok = true;
for (const [name, data] of [["smooth", Buffer.from(Array.from({ length: 200000 }, (_, i) => (Math.sin(i / 37) * 40 + 128 + (i % 7)) & 255))], ["random", Buffer.from(Array.from({ length: 50000 }, () => (Math.random() * 256) | 0))], ["zeros", Buffer.alloc(70000)], ["text", Buffer.from(src.repeat(3))], ["tiny", Buffer.from([1, 2, 3])]]) {
  for (const level of [1, 6, 9]) {
    const z = zlib.deflateRawSync(data, { level });
    const out = inflateRaw(new Uint8Array(z), data.length);
    const same = Buffer.compare(Buffer.from(out), data) === 0;
    if (!same) { ok = false; console.log("MISMATCH", name, level); }
  }
}
console.log(ok ? "inflate ok" : "inflate FAILED");
process.exit(ok ? 0 : 1);
