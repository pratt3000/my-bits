// Print the nav grid around a region as text (# blocked, digits = floor height in half metres).
import { startServer, launch, openClient } from "./lib.mjs";
const [x0, z0, x1, z1] = (process.argv[2] || "12,-16,24,-8").split(",").map(Number);
const srv = await startServer(), browser = await launch();
try {
  const c = await openClient(browser, srv.base, { room: "none" });
  const out = await c.eval(([x0, z0, x1, z1]) => {
    const A = window.__ctx.__test.api, n = A.nav, rows = [];
    for (let z = z0; z <= z1; z += n.CS) { let r = (z.toFixed(1) + "      ").slice(0, 6) + " "; for (let x = x0; x <= x1; x += n.CS) { const c = n.cellOf(x + 0.01, z + 0.01); r += n.ok[c] ? String(Math.min(9, Math.round(n.hgt[c] * 2))) : "#"; } rows.push(r); }
    return rows.join("\n") + "\nfloorAt(17,-12.5)=" + A.floorAt(17, -12.5, 5, 0.2).y + " blocked=" + A.blockedAt(17, -12.5, 0, 1.8, 0.38);
  }, [x0, z0, x1, z1]);
  console.log(out);
} finally { await browser.close(); srv.close(); }
