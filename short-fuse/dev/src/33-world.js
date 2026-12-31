
    /* ================================================================ *
     * THE WORLD, BUILT FROM THE MAP DATA
     * ================================================================ */
    const SUN_DIR = U.uSunDir.value;
    const world = { meshes: {}, dyes: [], sky: null };
    const DYE_HEX = [0x1b3f96, 0xdaa016, 0xa5241c, 0xe2dccb];        // indigo, saffron, madder, lime
    const PACK_GLSL = `
vec4 packDepth(float d){ vec4 e = fract(d * vec4(1.0, 255.0, 65025.0, 16581375.0)); e -= e.yzww * vec4(1.0 / 255.0, 1.0 / 255.0, 1.0 / 255.0, 0.0); return e; }
float unpackDepth(vec4 v){ return dot(v, vec4(1.0, 1.0 / 255.0, 1.0 / 65025.0, 1.0 / 16581375.0)); }`;

    function buildWorld(photos) {
      buildTextures(photos);
      U.uLightMap.value = baked.lightMap; U.uLmScale.value = baked.lmScale;
      U.uProbeR.value = baked.vols[0]; U.uProbeG.value = baked.vols[1]; U.uProbeB.value = baked.vols[2]; U.uProbeScale.value = baked.prScale;
      const P = MAP.probes;
      U.uProbeMin.value.set(P.x0 - P.dx / 2, P.y0 - P.dy / 2, P.z0 - P.dz / 2); U.uProbeInv.value.set(1 / (P.nx * P.dx), 1 / (P.ny * P.dy), 1 / (P.nz * P.dz));
      // Where sand would gather: closeness to anything standing on the floor, one channel per storey, as a small map from above.
      {
        const Bd = MAP.bounds, n = 256, w = Bd.x1 - Bd.x0, d = Bd.z1 - Bd.z0, data = new Uint8Array(n * n * 4), f = new Float32Array(n * n), g = new Float32Array(n * n);
        for (let L = 0; L < 2; L++) {
          const y = L ? 3 : 0; f.fill(0);
          for (const c of MAP.colliders) {
            if (c.t !== 0 || c.pass || c.thin || c.y0 > y + 0.9 || c.y1 < y + 0.45) continue;
            const i0 = Math.max(0, Math.floor((c.x0 - Bd.x0) / w * n)), i1 = Math.min(n - 1, Math.ceil((c.x1 - Bd.x0) / w * n) - 1), j0 = Math.max(0, Math.floor((c.z0 - Bd.z0) / d * n)), j1 = Math.min(n - 1, Math.ceil((c.z1 - Bd.z0) / d * n) - 1);
            for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) f[j * n + i] = 1;
          }
          for (let pass = 0; pass < 2; pass++) {        // two box blurs each way: a soft falloff about a metre wide
            for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { let a = 0; for (let k = -3; k <= 3; k++) a += f[j * n + clamp(i + k, 0, n - 1)]; g[j * n + i] = a / 7; }
            for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { let a = 0; for (let k = -3; k <= 3; k++) a += g[clamp(j + k, 0, n - 1) * n + i]; f[j * n + i] = a / 7; }
          }
          for (let i = 0; i < n * n; i++) data[i * 4 + L] = Math.round(f[i] * 255);
        }
        const tx = new THREE.DataTexture(data, n, n, THREE.RGBAFormat); tx.minFilter = tx.magFilter = THREE.LinearFilter; tx.needsUpdate = true;
        U.uDrift.value = tx; U.uDriftRect.value.set(Bd.x0, Bd.z0, 1 / w, 1 / d);
      }
      const OPT = { plaster: { wall: true, spec: 0.25, layer: "plasterB" }, sandstone: { spec: 0.3 }, paving: { spec: 0.6, layer: "sand" }, yardstone: { spec: 1, wet: true, layer: "sand" }, tile: { spec: 1, wet: true, layer: "sand" }, wood: { spec: 0.5, grain: false }, limestone: { spec: 0.3 } };
      const DROUGH = { plaster: 0.92, sandstone: 0.9, wood: 0.8, metal: 0.45 };
      world.props = {}; world.casters = []; world.veils = []; world.lm = [];
      for (const name of Object.keys(MAP.geo)) {
        const g = MAP.geo[name], geo = new THREE.BufferGeometry(), detail = name.endsWith("#d"), base = name.replace("#d", "");
        geo.setAttribute("position", new THREE.BufferAttribute(g.pos, 3));
        geo.setAttribute("normal", new THREE.BufferAttribute(g.nrm, 3));
        geo.setAttribute("uv", new THREE.BufferAttribute(g.uv, 2));
        geo.setAttribute("aCol", new THREE.BufferAttribute(g.col, 3));
        if (!detail) { geo.setAttribute("aUv2", new THREE.BufferAttribute(g.uv2, 2)); geo.setAttribute("aAux", new THREE.BufferAttribute(g.aux, 2)); } else applyAo("trim." + base, geo);
        geo.setIndex(new THREE.BufferAttribute(g.idx, 1));
        // Trims and small parts are lit like props (probes and the sun's depth map), not from the lightmap.
        const mat = detail
          ? (textures[base] ? dynMaterial(Object.assign({ map: textures[base].a, nmap: textures[base].n, tile: textures[base].scale, vcol: true, rough: DROUGH[base] || 0.8, metal: base === "metal" ? 0.5 : 0, ao: true }, base === "plaster" && textures.plasterB ? { map2: textures.plasterB.a, nmap2: textures.plasterB.n, tile2: textures.plasterB.scale } : {})) : dynMaterial({ color: 0x030303, rough: 1 }))
          : worldMaterial(name, OPT[name]);
        const mesh = new THREE.Mesh(geo, mat);
        mesh.matrixAutoUpdate = false; mesh.frustumCulled = false;
        mesh.layers.enable(1); scene.add(mesh); world.meshes[name] = mesh; world.casters.push(mesh);
        if (!detail) world.lm.push(mesh);
      }
      // Behind every surface, something dark: a hairline gap between two pieces of wall then shows shadow, not sky.
      const backMat = new THREE.MeshBasicMaterial({ color: 0x0a0908, side: THREE.BackSide });
      // (Only the solid masses: trims and arch stones are open sheets, and theirs would show as black edges.)
      for (const name of Object.keys(world.meshes)) { if (name.endsWith("#d")) continue; const m = new THREE.Mesh(world.meshes[name].geometry, backMat); m.matrixAutoUpdate = false; m.frustumCulled = false; m.layers.enable(1); scene.add(m); }
      // And a lid on every roof too high to be seen, which the mesher leaves open: the sun must not come in over the
      // top of a ceiling, and nothing bright may show between its pieces. (Each lid overlaps its neighbours a little.)
      if (MAP.lids && MAP.lids.length) {
        const P = [], I = [];
        for (const [x0, z0, x1, z1, y] of MAP.lids) { const b = P.length / 3, e = 0.04, yy = y - 0.02; P.push(x0 - e, yy, z0 - e, x1 + e, yy, z0 - e, x1 + e, yy, z1 + e, x0 - e, yy, z1 + e); I.push(b, b + 2, b + 1, b, b + 3, b + 2); }
        const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); g.setIndex(I);
        const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0x0a0908, side: THREE.DoubleSide })); m.matrixAutoUpdate = false; m.frustumCulled = false; m.layers.enable(1); scene.add(m); world.casters.push(m);
      }
      buildProps();
      bakeSun();
      const WATER = [0.05, 0.09, 0.1];
      for (const p of MAP.props) if (p.type === "dye") {
        const m = new THREE.Mesh(new THREE.CircleGeometry(p.r, 36), dyeMaterial(p.dye === 4 ? WATER : [DYES[p.dye][0] * 0.95, DYES[p.dye][1] * 0.95, DYES[p.dye][2] * 0.95], [p.x, p.z, p.r, p.dye === 4 ? 0.6 : 0.18]));
        m.rotation.x = -PI / 2; m.position.set(p.x, p.y, p.z); m.layers.enable(1); scene.add(m); world.dyes.push(m);
      }
      const under = new THREE.Mesh(new THREE.PlaneGeometry(240, 240), new THREE.MeshBasicMaterial({ color: 0x070605 }));
      under.rotation.x = -PI / 2; under.position.y = -0.51; under.layers.enable(1); scene.add(under);
      // The sky: the same gradient the baker lit the map with, plus the sun's disc and a little high cloud.
      const sky = new THREE.Mesh(new THREE.SphereGeometry(380, 24, 16), new THREE.ShaderMaterial({
        defines: DEFINES(), uniforms: U, side: THREE.BackSide, depthTest: false, depthWrite: false,
        vertexShader: "varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0); }",
        fragmentShader: GLSL_OUT + GLSL_LIGHT + `
varying vec3 vDir;
float h2(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h2(i), h2(i + vec2(1.0, 0.0)), f.x), mix(h2(i + vec2(0.0, 1.0)), h2(i + vec2(1.0, 1.0)), f.x), f.y); }
float h3(vec3 p){ p = fract(p * vec3(.1031, .1030, .0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
float n3(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h3(i), h3(i + vec3(1.0, 0.0, 0.0)), f.x), mix(h3(i + vec3(0.0, 1.0, 0.0)), h3(i + vec3(1.0, 1.0, 0.0)), f.x), f.y), mix(mix(h3(i + vec3(0.0, 0.0, 1.0)), h3(i + vec3(1.0, 0.0, 1.0)), f.x), mix(h3(i + vec3(0.0, 1.0, 1.0)), h3(i + vec3(1.0, 1.0, 1.0)), f.x), f.y), f.z); }
// Rounded lumps: one minus the distance to the nearest of a scatter of points. Heaped at several sizes and cut off at a
// level, they give a cloud the billowed edge that smooth noise cannot.
float lumps(vec2 p){
  vec2 i = floor(p), f = fract(p); float d = 1.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(float(x), float(y)), o = vec2(h2(i + g), h2(i + g + 17.3)); d = min(d, length(g + o - f)); }
  return 1.0 - d;
}
// How much cloud there is at a place on the layer: broad shapes say where the heaps stand, lumps build them.
float cloud(vec2 p, float fine){
  float where = n2(p * 0.4 + 11.0) * 0.62 + n2(p * 0.9 - 4.0) * 0.38;
  float c = where * 0.6 + lumps(p * 1.5) * 0.3 + lumps(p * 3.4 + 5.0) * 0.13;
  if (fine > 0.5) c += lumps(p * 7.7 - 2.0) * 0.055 + n2(p * 16.0) * 0.02;
  return c;
}
void main(){
  vec3 d = normalize(vDir);
  float s = max(dot(d, uSunDir), 0.0);
  vec3 c = skyColor(d);
  // (overhead, where the blue is deepest, it is let down a little: a dusty sky over a dye town, not a postcard)
  c = mix(c, vec3(dot(c, vec3(0.3, 0.5, 0.2))) * vec3(0.96, 1.0, 1.06), 0.2 * smoothstep(0.15, 0.85, d.y));
  // The sun's disc, and the glare the eye adds around it.
  c += vec3(1.0, 0.93, 0.78) * (pow(s, 30.0) * 0.35 + pow(s, 400.0) * 4.0);
  c += vec3(1.0, 0.95, 0.85) * smoothstep(0.99955, 0.9998, s) * 60.0;
  if (d.y > 0.012) {
    float far = smoothstep(0.012, 0.16, d.y);
    // High up, thin streaks of ice cloud, combed out along the wind.
    vec2 q = d.xz / (d.y + 0.3) * 0.9 + vec2(uTime * 0.0012, 0.0);
    float ci = n2(q * vec2(0.7, 3.4) + n2(q * 1.3) * 1.2) * n2(q * 0.5 + 4.0);
    c = mix(c, c * 1.1 + vec3(0.55, 0.56, 0.58), smoothstep(0.28, 0.62, ci) * 0.3 * far);
    // Fair-weather cloud, as one flat layer of heaps seen from below, so that they shrink and crowd towards the horizon
    // the way a real sky's do. Each is bright round its edge and on the side towards the sun, and cool grey underneath
    // where it is thick; far away they fade into the haze.
    vec2 p = d.xz / (d.y + 0.11) * 1.55 + vec2(uTime * 0.0045, uTime * 0.0016), sd = normalize(uSunDir.xz + 1e-4) * 0.16;
    float dens = cloud(p, 1.0), dens2 = cloud(p + sd, 0.0);
    float cov = smoothstep(0.615, 0.652, dens), thick = smoothstep(0.67, 0.84, dens);
    float lit = clamp(0.55 + (dens - dens2) * 4.5, 0.0, 1.0);
    vec3 cc = mix(vec3(0.56, 0.6, 0.68) * 1.75, vec3(1.0, 0.985, 0.955) * 3.1, clamp(lit * (1.0 - 0.55 * thick) + (1.0 - thick) * 0.25, 0.0, 1.0));
    cc += vec3(1.0, 0.9, 0.72) * pow(s, 12.0) * (1.0 - thick) * 2.2;                  // thin cloud near the sun shines through
    cc = mix(c * 1.25 + vec3(0.25, 0.24, 0.22), cc, 0.3 + 0.7 * far);                  // lost in the haze low down
    c = mix(c, cc, cov * (0.25 + 0.75 * far) * 0.97);
  }
  if (d.y < 0.0) c = mix(c, vec3(1.3, 1.16, 0.92), min(1.0, -d.y * 5.0));
  gl_FragColor = vec4(sfOut(c), 1.0);
}`,
      }));
      sky.frustumCulled = false; sky.renderOrder = -1000; sky.layers.enable(1); scene.add(sky); world.sky = sky;
    }

    // The sun's view of the static world, as packed depth; then that shadow, filtered wide
    // where the blocker is far and tight where it is close, written into the lightmap atlas.
    // Cloth does not block the sun: it colours it, so dyed sheets throw coloured light.
    function bakeSun() {
      const S = quality.tier >= 1 ? 2048 : 1024, MS = quality.maskSize, VS2 = 1024;
      const b = MAP.bounds, cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2;
      const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 300);
      cam.position.set(cx, 0, cz).addScaledVector(SUN_DIR, 150); cam.up.set(0, 1, 0); cam.lookAt(cx, 0, cz); cam.updateMatrixWorld();
      let ext = 0, zn = 1e9, zf = -1e9; const v = V3();
      for (const x of [b.x0 - 1, b.x1 + 1]) for (const y of [-0.5, b.y1 + 3]) for (const z of [b.z0 - 1, b.z1 + 1]) { v.set(x, y, z).applyMatrix4(cam.matrixWorldInverse); ext = Math.max(ext, Math.abs(v.x), Math.abs(v.y)); zn = Math.min(zn, -v.z); zf = Math.max(zf, -v.z); }
      cam.left = -ext; cam.right = ext; cam.top = ext; cam.bottom = -ext; cam.near = zn - 1; cam.far = zf + 1; cam.updateProjectionMatrix();
      const rgba = (sz, depth, filter) => new THREE.WebGLRenderTarget(sz, sz, { type: THREE.UnsignedByteType, format: THREE.RGBAFormat, minFilter: filter, magFilter: filter, depthBuffer: depth, generateMipmaps: false });
      const depthRT = rgba(S, true, THREE.NearestFilter), veilDepthRT = rgba(VS2, true, THREE.NearestFilter), tintRT = rgba(VS2, false, THREE.LinearFilter);
      const depthVS = "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0); }";
      const depthMat = new THREE.ShaderMaterial({ side: THREE.DoubleSide, vertexShader: depthVS, fragmentShader: PACK_GLSL + "void main(){ gl_FragColor = packDepth(gl_FragCoord.z); }" });
      const depthCut = new THREE.ShaderMaterial({ side: THREE.DoubleSide, uniforms: { uMap: { value: textures.leaf.a } }, vertexShader: depthVS, fragmentShader: PACK_GLSL + "uniform sampler2D uMap; varying vec2 vUv; void main(){ if (texture2D(uMap, vUv).a < 0.5) discard; gl_FragColor = packDepth(gl_FragCoord.z); }" });
      const tintMat = new THREE.ShaderMaterial({ side: THREE.DoubleSide, depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.DstColorFactor, blendDst: THREE.ZeroFactor,
        vertexShader: "attribute vec3 aCol; varying vec3 vC; void main(){ vC = aCol; gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0); }",
        fragmentShader: "varying vec3 vC; void main(){ vec3 t = pow(clamp(vC, 0.0, 1.0), vec3(0.6)); float l = max(t.r, max(t.g, t.b)); gl_FragColor = vec4(mix(vec3(l), t, 1.35) * 0.78, 1.0); }" });
      const ds = new THREE.Scene(), vs = new THREE.Scene(), ts = new THREE.Scene();
      for (const m of world.casters) { const k = new THREE.Mesh(m.geometry, m === world.props.leaf ? depthCut : depthMat); k.frustumCulled = false; ds.add(k); }
      for (const m of world.veils) { const k = new THREE.Mesh(m.geometry, depthMat); k.frustumCulled = false; vs.add(k); const t = new THREE.Mesh(m.geometry, tintMat); t.frustumCulled = false; ts.add(t); }
      const oldClear = renderer.getClearColor(COL(0)).clone(), oldA = renderer.getClearAlpha();
      renderer.setClearColor(0xffffff, 1);
      renderer.setRenderTarget(depthRT); renderer.clear(); renderer.render(ds, cam);
      renderer.setRenderTarget(veilDepthRT); renderer.clear(); renderer.render(vs, cam);
      renderer.setRenderTarget(tintRT); renderer.clear(); renderer.render(ts, cam);
      U.uDepthMap.value = depthRT.texture; U.uDepthTexel.value = 1 / S; U.uVeilDepth.value = veilDepthRT.texture; U.uVeilTint.value = tintRT.texture;
      U.uSunMat.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
      // Bake the filtered shadow into atlas space.
      const mk = () => rgba(MS, false, THREE.LinearFilter);
      let A = mk(), B = mk();
      const bakeMat = new THREE.ShaderMaterial({
        side: THREE.DoubleSide, depthTest: false, depthWrite: false,
        uniforms: { uDepthMap: U.uDepthMap, uVeilDepth: U.uVeilDepth, uVeilTint: U.uVeilTint, uSunMat: U.uSunMat, uSunDir: U.uSunDir, uWorldPerUv: { value: ext * 2 }, uRange: { value: cam.far - cam.near } },
        vertexShader: "attribute vec2 aUv2; varying vec3 vW, vN; void main(){ vW = position; vN = normal; gl_Position = vec4(aUv2 * 2.0 - 1.0, 0.0, 1.0); }",
        fragmentShader: PACK_GLSL + `
uniform sampler2D uDepthMap, uVeilDepth, uVeilTint; uniform mat4 uSunMat; uniform vec3 uSunDir; uniform float uWorldPerUv, uRange;
varying vec3 vW, vN;
vec2 vogel(int i, float n, float rot){ float r = sqrt((float(i) + 0.5) / n), a = float(i) * 2.39996323 + rot; return vec2(cos(a), sin(a)) * r; }
void main(){
  vec3 N = normalize(vN); float ndl = dot(N, uSunDir);
  if (ndl <= 0.0) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
  vec3 p = vW + N * (0.03 + 0.07 * (1.0 - ndl));
  vec4 l = uSunMat * vec4(p, 1.0); vec2 uv = l.xy; float z = l.z - 0.00012;
  float rot = fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898, 78.233))) * 43758.5453) * 6.2832;
  float sum = 0.0, cnt = 0.0, sr = 1.1 / uWorldPerUv;
  for (int i = 0; i < 24; i++) { float d = unpackDepth(texture2D(uDepthMap, uv + vogel(i, 24.0, rot) * sr)); if (d < z) { sum += d; cnt += 1.0; } }
  float vis = 1.0;
  if (cnt > 0.5) {
    float gap = (z - sum / cnt) * uRange;
    float pen = clamp(gap * 0.042, 0.035, 0.6) / uWorldPerUv;
    vis = 0.0;
    for (int i = 0; i < 48; i++) vis += step(z, unpackDepth(texture2D(uDepthMap, uv + vogel(i, 48.0, rot) * pen)));
    vis /= 48.0;
  }
  // Coloured light through cloth, softened by how far below the cloth this point is.
  vec3 tint = vec3(0.0); float vz = unpackDepth(texture2D(uVeilDepth, uv));
  float tr = clamp((z - vz) * uRange * 0.05, 0.05, 0.3) / uWorldPerUv;
  for (int i = 0; i < 16; i++) { vec2 o = vogel(i, 16.0, rot) * tr; tint += z > unpackDepth(texture2D(uVeilDepth, uv + o)) + 0.0015 ? texture2D(uVeilTint, uv + o).rgb : vec3(1.0); }
  gl_FragColor = vec4(vis * tint / 16.0, 1.0);
}`,
      });
      const bs = new THREE.Scene();
      for (const m of world.lm) { const k = new THREE.Mesh(m.geometry, bakeMat); k.frustumCulled = false; bs.add(k); }
      renderer.setRenderTarget(A); renderer.setClearColor(0x000000, 0); renderer.clear(); renderer.render(bs, cam);
      // Spread into the texels no triangle covered, so filtering at chart edges finds real values.
      const VS = "varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }";
      const dil = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms: { tSrc: { value: null }, uT: { value: 1 / MS } }, vertexShader: VS, fragmentShader: `
varying vec2 vUv; uniform sampler2D tSrc; uniform float uT;
void main(){
  vec4 c = texture2D(tSrc, vUv);
  if (c.a > 0.5) { gl_FragColor = c; return; }
  vec4 s = vec4(0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec4 t = texture2D(tSrc, vUv + vec2(float(x), float(y)) * uT); if (t.a > 0.5) s += vec4(t.rgb, 1.0); }
  gl_FragColor = s.a > 0.0 ? vec4(s.rgb / s.a, 1.0) : vec4(0.0);
}` });
      // A light blur inside the valid area takes the sampling grain off the penumbrae.
      const blur = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms: { tSrc: { value: null }, uT: { value: 1 / MS } }, vertexShader: VS, fragmentShader: `
varying vec2 vUv; uniform sampler2D tSrc; uniform float uT;
void main(){
  vec4 c = texture2D(tSrc, vUv); if (c.a < 0.5) { gl_FragColor = c; return; }
  vec3 s = c.rgb * 4.0; float w = 4.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { if (x == 0 && y == 0) continue; vec4 t = texture2D(tSrc, vUv + vec2(float(x), float(y)) * uT); float k = t.a > 0.5 ? (x == 0 || y == 0 ? 2.0 : 1.0) : 0.0; s += t.rgb * k; w += k; }
  gl_FragColor = vec4(s / w, 1.0);
}` });
      const run = (m) => { m.uniforms.tSrc.value = A.texture; post.pass(m, B); const t = A; A = B; B = t; };
      run(blur); for (let i = 0; i < 3; i++) run(dil);
      renderer.setRenderTarget(null); renderer.setClearColor(oldClear, oldA);
      U.uSunMask.value = A.texture;
      B.dispose(); depthMat.dispose(); depthCut.dispose(); tintMat.dispose(); bakeMat.dispose(); dil.dispose(); blur.dispose();
      world.sunCam = cam; world.depthRT = depthRT; world.maskRT = A;
    }
    // Where the four bodies are, for the capsule shadows.
    function updateCapsules() {
      for (let i = 0; i < 4; i++) {
        const e = ents[i], a = U.uCapA.value[i], b = U.uCapB.value[i];
        const on = (G.started || (!playing && i !== 1)) && (e.alive || e.dieT < 3.2);
        if (!on) { b.w = 0; continue; }
        if (!e.alive && chars[i] && chars[i].mesh.visible) {
          // A body on the ground still has a shadow under it: from the hips to the head, where they lie.
          const p = chars[i].bones[BONE.pelvis].matrixWorld.elements, h = chars[i].bones[BONE.head].matrixWorld.elements;
          a.set(p[12], p[13], p[14], clamp01((3.2 - e.dieT) / 0.7)); b.set(h[12], h[13] + 0.12, h[14], 0.24);
          continue;
        }
        const k = lerp(1, 0.74, e.crouchAmt), fade = e.alive ? 1 : clamp01(1 - e.dieT / 0.6);
        a.set(e.x, e.y + 0.3, e.z, fade); b.set(e.x, e.y + 1.42 * k, e.z, 0.27);
      }
    }
