// Load the map builder out of the game source so Node tools share the exact same map.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
export function loadMap() {
  const src = fs.readFileSync(path.join(here, "../src/20-mapdef.js"), "utf8");
  return new Function(src + "\nreturn buildMapDef();")();
}
