#!/usr/bin/env node
// Look at a baked sculpt without building the game: node view.mjs <model> [view ...] [--w 900 --h 600] [--hide group,group] [--wire]
//   -> shots/sculpt/view/<model>-<view>.png
// Views: left right top bottom front rear q1 q2 (three-quarter), fp (as held on a phone), or "x,y,z,tx,ty,tz,fov" in mm.
// The geometry goes through the game's own loader (src/26-meshload.js), so creases and mirroring are what ships.
import fs from "fs"; import path from "path"; import http from "http"; import { fileURLToPath } from "url"; import { createRequire } from "module";
const require = createRequire(import.meta.url), { chromium } = require("playwright");
const HERE = path.dirname(fileURLToPath(import.meta.url)), DEV = path.join(HERE, "..", ".."), SHOTS = path.join(DEV, "shots", "sculpt");
const args = process.argv.slice(2), flag = (k, d) => { const i = args.indexOf("--" + k); if (i < 0) return d; const v = args[i + 1]; args.splice(i, 2); return v; };
const has = (k) => { const i = args.indexOf("--" + k); if (i < 0) return false; args.splice(i, 1); return true; };
const W = +flag("w", 1200), H = +flag("h", 520), hide = (flag("hide", "") || "").split(",").filter(Boolean), wire = has("wire"), scale = +flag("dsf", 1), suffix = flag("tag", "");
const fpPose = flag("fp", ""), pose = flag("pose", ""), zoom = +flag("zoom", 1), mode = { mat: 0, clay: 1, ao: 2, normal: 3 }[flag("mode", "mat")];
const model = args[0], views = args.slice(1).length ? args.slice(1) : ["left", "q1", "fp"];
const baked = fs.readFileSync(path.join(SHOTS, "baked", model + ".json"), "utf8");
const page_html = `<!doctype html><html><body style="margin:0;background:#20242a"><canvas id="c"></canvas><script type="module">
import * as THREE from "/three.module.js";
const sculptArrays = new Function(await (await fetch("/meshload.js")).text() + "; return sculptArrays;")();
const data = await (await fetch("/baked.json")).json();
const dec = (s, T) => { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return new T(u.buffer); };
const canvas = document.getElementById("c"), renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1); const scene = new THREE.Scene();
const mat = new THREE.ShaderMaterial({ extensions: { derivatives: true }, uniforms: { uMode: { value: window.MODE } },
  vertexShader: \`attribute float aAo, aMat; varying vec3 vO, vN, vV; varying float vAo, vMat;
    void main(){ vO = position; vAo = aAo; vMat = aMat; vec4 mv = modelViewMatrix * vec4(position, 1.0); vV = mv.xyz; vN = normalMatrix * normal; gl_Position = projectionMatrix * mv; }\`,
  fragmentShader: \`precision highp float; uniform float uMode; varying vec3 vO, vN, vV; varying float vAo, vMat;
    float h31(vec3 p){ p = fract(p * vec3(443.897, 441.423, 437.195)); p += dot(p, p.yzx + 19.19); return fract((p.x + p.y) * p.z); }
    float vn(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), f.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), f.x), f.y), mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), f.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), f.x), f.y), f.z); }
    vec3 env(vec3 r, float ro){ // a studio: soft top light, a strip at each side, a dark floor
      float top = smoothstep(-0.6, 1.0, r.y); vec3 c = mix(vec3(0.16, 0.15, 0.14), vec3(1.0, 1.04, 1.12), top);
      float strip = smoothstep(0.86 - ro * 0.6, 1.0, abs(r.x) * 0.9 + 0.14 * r.y); c += vec3(3.0, 2.9, 2.6) * strip * (1.0 - ro * 0.6);
      float box = smoothstep(0.7 - ro * 0.5, 1.0, r.y * 0.9 + 0.2 * r.z); c += vec3(2.4) * box * (1.0 - ro * 0.5);
      float band = smoothstep(0.1 + ro * 0.2, 0.0, abs(r.y - 0.12)) * (0.5 + 0.5 * sin(atan(r.z, r.x) * 3.0)); c += vec3(1.3, 1.25, 1.15) * band * (1.0 - ro);
      return c; }
    void main(){
      vec3 N = normalize(vN), V = normalize(-vV); if (dot(N, V) < 0.0) N = -N;
      int id = int(vMat + 0.5);
      vec3 D = vec3(0.18), S = vec3(0.04); float R = 0.5, wearK = 1.0, coat = 0.0;
      if (id == 0) { D = vec3(0.028, 0.029, 0.032); S = vec3(0.14, 0.145, 0.155); R = 0.42; }
      else if (id == 1) { D = vec3(0.02); S = vec3(0.55, 0.55, 0.57); R = 0.28; wearK = 0.3; }
      else if (id == 2) { D = vec3(0.022, 0.023, 0.025); S = vec3(0.04); R = 0.62; wearK = 0.25; }
      else if (id == 3) { float g = vn(vec3(vO.x * 900.0, vO.y * 120.0 + vn(vO * 30.0) * 3.0, vO.z * 14.0)); D = mix(vec3(0.20, 0.060, 0.022), vec3(0.42, 0.16, 0.055), g); S = vec3(0.04); R = 0.34; wearK = 0.0; coat = 0.6; }
      else if (id == 4) { float g = vn(vec3(vO.x * 900.0, vO.y * 120.0, vO.z * 14.0)); D = mix(vec3(0.10, 0.045, 0.02), vec3(0.2, 0.1, 0.045), g); S = vec3(0.04); R = 0.45; wearK = 0.0; }
      else if (id == 5) { D = vec3(0.03, 0.031, 0.034); S = vec3(0.09); R = 0.46; }
      else if (id == 6) { D = vec3(0.018); S = vec3(0.035); R = 0.8; wearK = 0.0; }
      else if (id == 7) { D = vec3(0.05, 0.03, 0.01); S = vec3(0.85, 0.62, 0.28); R = 0.3; wearK = 0.0; }
      else if (id == 8) { D = vec3(0.01, 0.015, 0.03); S = vec3(0.2, 0.3, 0.6); R = 0.05; wearK = 0.0; }
      else if (id == 9) { D = vec3(0.004); S = vec3(0.01); R = 0.9; wearK = 0.0; }
      else if (id == 10) { D = vec3(0.10, 0.12, 0.065); S = vec3(0.04); R = 0.6; wearK = 0.35; }
      else if (id == 11) { D = vec3(0.16, 0.11, 0.07); S = vec3(0.04); R = 0.55; wearK = 0.0; }
      else if (id == 12) { D = vec3(0.10, 0.075, 0.05); S = vec3(0.03); R = 0.85; wearK = 0.0; }
      else if (id == 13) { D = vec3(0.16, 0.14, 0.10); S = vec3(0.03); R = 0.9; wearK = 0.0; }
      else if (id == 14) { D = vec3(0.12, 0.11, 0.09); S = vec3(0.03); R = 0.9; wearK = 0.0; }
      else if (id == 15) { D = vec3(0.09, 0.085, 0.06); S = vec3(0.03); R = 0.86; wearK = 0.0; }
      else if (id == 17) { D = vec3(0.42, 0.035, 0.022); S = vec3(0.04); R = 0.5; wearK = 0.3; }
      else if (id == 18) { D = vec3(0.36, 0.28, 0.17); S = vec3(0.04); R = 0.55; wearK = 0.2; }
      else if (id == 19) { D = vec3(0.6, 0.58, 0.5); S = vec3(0.04); R = 0.5; wearK = 0.1; }
      else if (id == 20) { D = vec3(0.3, 0.17, 0.05); S = vec3(0.03); R = 0.9; wearK = 0.0; }
      else if (id == 21) { D = vec3(0.14, 0.1, 0.07); S = vec3(0.04); R = 0.6; wearK = 0.0; }
      else if (id == 22) { D = vec3(0.5, 0.44, 0.34); S = vec3(0.03); R = 0.9; wearK = 0.0; }
      else if (id == 23) { D = vec3(0.07, 0.075, 0.085); S = vec3(0.04); R = 0.5; wearK = 0.3; }
      else if (id == 24) { D = vec3(0.005); S = vec3(0.05); R = 0.07; wearK = 0.0; coat = 1.0; }
      else if (id == 25) { D = vec3(0.3, 0.036, 0.026); S = vec3(0.04); R = 0.5; wearK = 0.0; coat = 0.2; }
      // true surface curvature (1/m) from how fast the normal turns across the pixel
      vec3 dpx = dFdx(vV), dpy = dFdy(vV), dnx = dFdx(N), dny = dFdy(N);
      float curv = 0.5 * (dot(dnx, dpx) / max(dot(dpx, dpx), 1e-12) + dot(dny, dpy) / max(dot(dpy, dpy), 1e-12));
      float grit = vn(vO * 700.0) * 0.6 + vn(vO * 2300.0) * 0.4;
      float wear = smoothstep(260.0, 1100.0, curv + (grit - 0.5) * 500.0) * wearK;
      float dirt = smoothstep(200.0, 1200.0, -curv) * 0.6;
      D = mix(D, vec3(0.30, 0.30, 0.31) * 0.15, wear); S = mix(S, vec3(0.62, 0.62, 0.64), wear); R = mix(R, 0.3, wear);
      D *= 1.0 - dirt; S *= 1.0 - dirt * 0.7;
      R = clamp(R + (grit - 0.5) * 0.12, 0.04, 1.0);
      float ao = vAo * vAo;
      if (uMode > 0.5) { D = vec3(0.42); S = vec3(0.04); R = 0.5; coat = 0.0; }
      if (uMode > 1.5) { gl_FragColor = vec4(vec3(uMode > 2.5 ? 0.0 : vAo) + (uMode > 2.5 ? N * 0.5 + 0.5 : vec3(0.0)), 1.0); return; }
      vec3 L = normalize(vec3(-0.45, 0.8, 0.5)), Hh = normalize(L + V);
      float nl = max(dot(N, L), 0.0), nv = max(dot(N, V), 1e-3), nh = max(dot(N, Hh), 0.0), a2 = R * R * R * R + 1e-4;
      float Dg = a2 / (3.14159 * pow(nh * nh * (a2 - 1.0) + 1.0, 2.0));
      vec3 F = S + (1.0 - S) * pow(1.0 - nv, 5.0) * (1.0 - R * 0.8);
      vec3 Rf = reflect(-V, N);
      float shade = clamp(nl + 2.0 * ao - 1.0, 0.0, 1.0) * nl;
      vec3 c = D * (env(N, 1.0) * 0.9 * ao + vec3(3.0, 2.9, 2.7) * shade) + env(Rf, R) * F * ao + vec3(3.0, 2.9, 2.7) * shade * Dg * F * 0.25;
      if (coat > 0.0) { float cf = (0.04 + 0.96 * pow(1.0 - nv, 5.0)) * coat; c += env(Rf, 0.08) * cf * ao + vec3(3.0) * shade * pow(nh, 600.0) * coat * 2.0; }
      c = c / (1.0 + c * 0.6); c = pow(c, vec3(1.0 / 2.2));
      gl_FragColor = vec4(c, 1.0);
    }\` });
const wireMat = new THREE.MeshBasicMaterial({ color: 0x00ffaa, wireframe: true, transparent: true, opacity: 0.35, depthTest: true });
const groups = {}; let tris = 0, verts = 0; const bb = new THREE.Box3();
for (const gn in data.groups) { const G = new THREE.Group(); groups[gn] = G; scene.add(G);
  for (const k of ["full", "half"]) { const m = data.groups[gn][k]; if (!m) continue;
    const a = sculptArrays({ n: m.n, pos: dec(m.pos, Float32Array), idx: dec(m.idx, Uint32Array), runs: m.runs, ao: dec(m.ao, Uint8Array), nrm: m.nrm ? dec(m.nrm, Float32Array) : null, half: k === "half" }, data.info.crease || 48);
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(a.position, 3)); g.setAttribute("normal", new THREE.BufferAttribute(a.normal, 3)); g.setAttribute("aAo", new THREE.BufferAttribute(a.aAo, 1)); g.setAttribute("aMat", new THREE.BufferAttribute(a.aMat, 1)); g.setIndex(new THREE.BufferAttribute(a.index, 1));
    G.add(new THREE.Mesh(g, mat)); if (window.WIRE) G.add(new THREE.Mesh(g, wireMat)); tris += a.index.length / 3; verts += a.count; g.computeBoundingBox(); bb.union(g.boundingBox); } }
window.stats = { tris, verts, lo: bb.min.toArray(), hi: bb.max.toArray() };
window.shot = (v, w, h, hide, pose, zoom) => { renderer.setSize(w, h, false); canvas.style.width = w + "px"; canvas.style.height = h + "px";
  for (const gn in groups) { groups[gn].visible = !hide.includes(gn); groups[gn].position.set(0, 0, 0); groups[gn].rotation.set(0, 0, 0); }
  if (pose) for (const s of pose.split(";")) { const [gn, ...n] = s.split(":"); const q = n[0].split(",").map(Number); if (groups[gn]) { groups[gn].position.set((q[0] || 0) * 0.001, (q[1] || 0) * 0.001, (q[2] || 0) * 0.001); groups[gn].rotation.set(q[3] || 0, q[4] || 0, q[5] || 0); } }
  const c = bb.getCenter(new THREE.Vector3()), s = bb.getSize(new THREE.Vector3()); let cam; scene.rotation.set(0, 0, 0); scene.position.set(0, 0, 0);
  const ortho = (dir, up, ew, eh) => { const k = Math.max(ew / w, eh / h) * 1.06 / zoom; cam = new THREE.OrthographicCamera(-w * k / 2, w * k / 2, h * k / 2, -h * k / 2, -5, 5); cam.position.copy(c).addScaledVector(dir, 2); cam.up.copy(up); cam.lookAt(c); };
  const persp = (dir, dist, fov) => { cam = new THREE.PerspectiveCamera(fov, w / h, 0.01, 20); cam.position.copy(c).addScaledVector(dir.normalize(), dist * 0.62 / zoom); cam.lookAt(c); };
  const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1), L = Math.max(s.x, s.y, s.z);
  if (v === "left") ortho(X.clone().negate(), Y, s.z, s.y); else if (v === "right") ortho(X, Y, s.z, s.y);
  else if (v === "top") ortho(Y, X.clone().negate(), s.z, s.x * 2.5); else if (v === "bottom") ortho(Y.clone().negate(), X, s.z, s.x * 2.5);
  else if (v === "front") ortho(Z.clone().negate(), Y, s.x * 3, s.y); else if (v === "rear") ortho(Z, Y, s.x * 3, s.y);
  else if (v === "q1") persp(new THREE.Vector3(-0.75, 0.45, -0.7), L * 1.25, 30); else if (v === "q2") persp(new THREE.Vector3(0.8, 0.35, 0.75), L * 1.25, 30);
  else if (v === "q3") persp(new THREE.Vector3(-0.7, 0.5, 0.8), L * 1.25, 30); else if (v === "q4") persp(new THREE.Vector3(0.75, -0.35, -0.7), L * 1.25, 30);
  else if (v === "fp") { let P = data.info.pose || { pos: [80, -154, -225], rot: [-0.018, 0.092, 0.045] }; if (window.FP) { const q = window.FP.split(",").map(Number); P = { pos: q.slice(0, 3), rot: q.slice(3, 6) }; }
    cam = new THREE.PerspectiveCamera(62, w / h, 0.01, 10); cam.position.set(0, 0, 0); cam.lookAt(0, 0, -1);
    scene.position.set(P.pos[0] * 0.001, P.pos[1] * 0.001, P.pos[2] * 0.001); scene.rotation.set(P.rot[0], P.rot[1], P.rot[2], "YXZ"); }
  else { const q = v.split(",").map(Number); cam = new THREE.PerspectiveCamera(q[6] || 30, w / h, 0.005, 20); cam.position.set(q[0] * 0.001, q[1] * 0.001, q[2] * 0.001); cam.lookAt(q[3] * 0.001, q[4] * 0.001, q[5] * 0.001); }
  cam.updateProjectionMatrix(); scene.updateMatrixWorld(true); renderer.setClearColor(0x20242a, 1); renderer.render(scene, cam); };
window.ready = true;
</script></body></html>`;
const server = http.createServer((req, res) => {
  const u = req.url.split("?")[0];
  if (u === "/") { res.writeHead(200, { "content-type": "text/html" }); res.end(page_html.replace("window.WIRE", wire ? "true" : "false").replace("window.MODE", String(mode)).replace(/window\.FP/g, JSON.stringify(fpPose))); }
  else if (u === "/three.module.js") { res.writeHead(200, { "content-type": "text/javascript" }); res.end(fs.readFileSync(path.join(DEV, "harness", "vendor", "three.module.js"))); }
  else if (u === "/meshload.js") { res.writeHead(200, { "content-type": "text/plain" }); res.end(fs.readFileSync(path.join(DEV, "src", "26-meshload.js"))); }
  else if (u === "/baked.json") { res.writeHead(200, { "content-type": "application/json" }); res.end(baked); }
  else { res.writeHead(404); res.end(); }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: scale });
page.on("console", (m) => { if (m.type() === "error") console.log("page:", m.text()); }); page.on("pageerror", (e) => console.log("pageerror:", e.message));
await page.goto(`http://127.0.0.1:${server.address().port}/`);
await page.waitForFunction("window.ready === true", null, { timeout: 60000 });
const st = await page.evaluate("window.stats"); console.log(`${model}: ${st.tris} triangles, ${st.verts} vertices, box ${st.lo.map((v) => (v * 1000).toFixed(0))} .. ${st.hi.map((v) => (v * 1000).toFixed(0))} mm`);
fs.mkdirSync(path.join(SHOTS, "view"), { recursive: true });
for (const v of views) {
  const fp = v === "fp", w = fp ? 402 * 2 : W, h = fp ? 874 * 2 : H;
  await page.setViewportSize({ width: w, height: h });
  await page.evaluate(([v, w, h, hide, pose, zoom]) => window.shot(v, w, h, hide, pose, zoom), [v, w, h, hide, pose, zoom]);
  const name = `${model}-${v.includes(",") ? "cam" : v}${mode ? "-" + ["mat", "clay", "ao", "normal"][mode] : ""}${suffix ? "-" + suffix : ""}.png`;
  await page.locator("#c").screenshot({ path: path.join(SHOTS, "view", name) }); console.log("  " + path.join("shots/sculpt/view", name));
}
await browser.close(); server.close();
