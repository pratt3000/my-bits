
    /* ================================================================ *
     * SURFACES, PAINTED ON THE GPU
     * No image files: every material is a small shader run once into a pair of tiling
     * textures (colour + roughness, and normal + height). Each one is written as a
     * height field with a colour, so light catches the same bumps the colour describes.
     * ================================================================ */
    const TEX_NOISE = `
float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
vec2 h22(vec2 p){ float n = h21(p); return vec2(n, h21(p + n + 17.17)); }
float vn(vec2 p, float per){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  float a = h21(mod(i, per)), b = h21(mod(i + vec2(1.0, 0.0), per)), c = h21(mod(i + vec2(0.0, 1.0), per)), d = h21(mod(i + vec2(1.0, 1.0), per));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y); }
float fbm(vec2 uv, float per, int oct){ float s = 0.0, a = 0.5, f = per; for (int i = 0; i < 7; i++) { if (i >= oct) break; s += a * vn(uv * f, f); f *= 2.0; a *= 0.5; } return s / (1.0 - a * 2.0 + 1e-4) * 1.0; }
vec3 vor(vec2 uv, float per){ vec2 p = uv * per, i = floor(p), f = fract(p); float d1 = 9.0, d2 = 9.0, id = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(float(x), float(y)), c = mod(i + g, per), r = g + h22(c) - f; float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; id = h21(c + 3.1); } else if (d < d2) d2 = d; }
  return vec3(sqrt(d1), sqrt(d2), id); }
`;
    const SURFACES = {
      // Lime plaster: soft undulation, trowel marks, hairline cracks, patches where the top coat has gone.
      plaster: { bump: 2.2, src: `
float surf(vec2 uv, out vec3 alb, out float rough){
  float big = fbm(uv, 3.0, 4), tr = fbm(uv * vec2(1.0, 2.0) + big * 0.2, 8.0, 3), grain = vn(uv * 96.0, 96.0) * 0.6 + vn(uv * 192.0, 192.0) * 0.4;
  vec3 v = vor(uv + (big - 0.5) * 0.06, 7.0);
  float crack = smoothstep(0.012, 0.0, v.y - v.x) * smoothstep(0.6, 0.7, fbm(uv + 3.7, 4.0, 2));       // hairlines, and only here and there
  float chip = smoothstep(0.69, 0.73, fbm(uv + 9.1, 3.0, 5));
  float h = 0.5 + (big - 0.5) * 0.4 + (tr - 0.5) * 0.18 + (grain - 0.5) * 0.08 - crack * 0.09 - chip * 0.1;
  alb = vec3(0.80, 0.77, 0.70) * (0.92 + 0.13 * big + 0.06 * (tr - 0.5) + 0.04 * (grain - 0.5));
  alb = mix(alb, vec3(0.7, 0.64, 0.54) * (0.9 + 0.2 * grain), chip * 0.5);
  alb *= 1.0 - crack * 0.22;
  rough = 0.93 - 0.06 * tr + chip * 0.04;
  return h;
}` },
      // Sandstone ashlar: courses of blocks, each its own tone, pitted, with sandy joints.
      sandstone: { bump: 3.2, src: `
float surf(vec2 uv, out vec3 alb, out float rough){
  vec2 p = uv * vec2(2.0, 4.0); float row = floor(p.y); p.x += mod(row, 2.0) * 0.5;
  vec2 id = mod(vec2(floor(p.x), row), vec2(2.0, 4.0)), f = fract(p);
  float rnd = h21(id + 7.0);
  float d = min(min(f.x, 1.0 - f.x) * 0.5, min(f.y, 1.0 - f.y) * 0.25);
  float mortar = smoothstep(0.011, 0.004, d), bevel = smoothstep(0.0, 0.028, d);
  float n1 = fbm(uv + rnd * 5.0, 6.0, 5), pits = smoothstep(0.8, 0.9, vn(uv * 64.0 + rnd * 9.0, 64.0) * 0.7 + vn(uv * 128.0 + 3.0, 128.0) * 0.3);
  float strata = fbm(uv * vec2(1.0, 4.0) + rnd, 4.0, 3);
  float h = bevel * 0.55 + (n1 - 0.5) * 0.28 - pits * 0.14 - mortar * 0.25 + rnd * 0.07 + (strata - 0.5) * 0.1;
  vec3 stone = mix(vec3(0.63, 0.52, 0.37), vec3(0.73, 0.63, 0.47), rnd) * (0.86 + 0.28 * n1);
  stone = mix(stone, stone * vec3(0.92, 0.84, 0.72), smoothstep(0.45, 0.8, strata) * 0.5);
  alb = mix(stone, vec3(0.56, 0.5, 0.41), mortar) * (1.0 - pits * 0.16);
  rough = 0.9;
  return h;
}` },
      // Street paving: irregular flags with sand in the joints, worn smooth in the middle.
      paving: { bump: 3.0, src: `
float surf(vec2 uv, out vec3 alb, out float rough){
  vec2 w = vec2(fbm(uv + 1.3, 4.0, 2), fbm(uv + 5.2, 4.0, 2)) - 0.5;
  vec3 v = vor(uv + w * 0.07, 6.0);
  float grout = smoothstep(0.075, 0.02, v.y - v.x);
  float n = fbm(uv + v.z * 3.0, 8.0, 4), fine = vn(uv * 128.0, 128.0);
  float h = (1.0 - grout) * 0.55 + (n - 0.5) * 0.2 + v.z * 0.1 + (fine - 0.5) * 0.05 + grout * fine * 0.12;
  vec3 stone = mix(vec3(0.47, 0.42, 0.34), vec3(0.6, 0.54, 0.44), v.z) * (0.84 + 0.32 * n);
  vec3 sand = vec3(0.6, 0.52, 0.38) * (0.8 + 0.3 * fine);
  alb = mix(stone, sand, grout);
  rough = mix(0.74, 0.96, grout) - 0.12 * smoothstep(0.5, 0.8, n) * (1.0 - grout);
  return h;
}` },
      // The dye yard's floor: big worn slabs, darker and damper than the street.
      yardstone: { bump: 2.6, src: `
float surf(vec2 uv, out vec3 alb, out float rough){
  vec2 p = uv * vec2(2.0, 3.0); float row = floor(p.y); p.x += mod(row, 2.0) * 0.5 + h21(vec2(row, 1.0)) * 0.2;
  vec2 id = mod(vec2(floor(p.x), row), vec2(2.0, 3.0)), f = fract(p);
  float rnd = h21(id + 11.0);
  float d = min(min(f.x, 1.0 - f.x) * 0.5, min(f.y, 1.0 - f.y) * 0.333);
  float warp = fbm(uv + 2.0, 12.0, 3);
  float grout = smoothstep(0.016, 0.004, d + (warp - 0.5) * 0.012);
  float n = fbm(uv + rnd * 4.0, 5.0, 5), fine = vn(uv * 160.0, 160.0), damp = smoothstep(0.5, 0.72, fbm(uv + 6.6, 3.0, 4));
  float h = (1.0 - grout) * 0.5 + (n - 0.5) * 0.25 + rnd * 0.06 + (fine - 0.5) * 0.04;
  vec3 stone = mix(vec3(0.5, 0.46, 0.39), vec3(0.62, 0.57, 0.48), rnd) * (0.84 + 0.3 * n);
  stone *= 1.0 - damp * 0.28;
  alb = mix(stone, vec3(0.4, 0.36, 0.3), grout);
  rough = mix(0.8 - damp * 0.42, 0.95, grout);
  return h;
}` },
      // Terracotta floor tiles, dusty, with worn glaze.
      tile: { bump: 2.0, src: `
float surf(vec2 uv, out vec3 alb, out float rough){
  vec2 p = uv * 4.0, id = mod(floor(p), 4.0), f = fract(p);
  float d = min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y)), grout = smoothstep(0.028, 0.012, d), rnd = h21(id + 2.0);
  float n = fbm(uv + rnd, 8.0, 4), wear = fbm(uv + 4.4, 3.0, 3), fine = fbm(uv + 7.7, 48.0, 2);
  float h = (1.0 - grout) * 0.5 + (n - 0.5) * 0.1 + rnd * 0.06 + smoothstep(0.0, 0.12, d) * 0.08 + (fine - 0.5) * 0.03;
  vec3 terra = mix(vec3(0.46, 0.22, 0.13), vec3(0.6, 0.32, 0.18), rnd) * (0.84 + 0.32 * n);
  vec3 dusty = mix(terra, vec3(0.6, 0.5, 0.4), wear * 0.4);
  alb = mix(dusty, vec3(0.4, 0.33, 0.26), grout);
  rough = mix(0.5 + 0.35 * wear, 0.95, grout);
  return h;
}` },
      // Old planks: grain, gaps, the odd knot.
      wood: { bump: 2.4, src: `
float surf(vec2 uv, out vec3 alb, out float rough){
  float pl = uv.y * 6.0, id = floor(pl), fy = fract(pl), rnd = h21(vec2(id, 3.0));
  float ux = uv.x + rnd * 0.37;
  float g = fbm(vec2(ux, uv.y * 8.0 + rnd), 4.0, 5), g2 = vn(vec2(ux * 8.0, uv.y * 96.0), 96.0);
  vec3 k = vor(vec2(ux, uv.y) + rnd, 3.0); float knot = smoothstep(0.09, 0.02, k.x) * step(0.6, k.z);
  float rings = 0.5 + 0.5 * sin((g * 9.0 + uv.y * 30.0 + knot * 4.0) * 6.2832);
  float gap = smoothstep(0.05, 0.0, min(fy, 1.0 - fy));
  float butt = smoothstep(0.006, 0.0, abs(fract(ux * 1.0) - 0.5) - 0.494);
  float h = 0.5 + (g - 0.5) * 0.22 + (rings - 0.5) * 0.08 + (g2 - 0.5) * 0.1 - gap * 0.45 - butt * 0.3 - knot * 0.1;
  alb = mix(vec3(0.3, 0.2, 0.115), vec3(0.45, 0.32, 0.19), rnd) * (0.72 + 0.42 * g + 0.12 * rings);
  alb = mix(alb, vec3(0.16, 0.1, 0.06), knot * 0.7);
  alb *= 1.0 - gap * 0.65 - butt * 0.5;
  rough = 0.78 - rings * 0.08;
  return h;
}` },
      // Lime-crusted masonry for the vat rims.
      limestone: { bump: 3.0, src: `
float surf(vec2 uv, out vec3 alb, out float rough){
  float b = fbm(uv, 5.0, 5), lumps = vor(uv + (b - 0.5) * 0.1, 9.0).x, st = smoothstep(0.55, 0.75, fbm(uv + 2.2, 3.0, 3)), fine = vn(uv * 128.0, 128.0);
  float h = 0.5 + (b - 0.5) * 0.5 + (0.5 - lumps) * 0.3 + (fine - 0.5) * 0.05;
  alb = vec3(0.74, 0.72, 0.66) * (0.8 + 0.32 * b);
  alb = mix(alb, alb * vec3(0.72, 0.76, 0.86), st * 0.45);
  rough = 0.95 - st * 0.2;
  return h;
}` },
      // Painted iron: scratched, rusting from the edges of the scratches.
      metal: { bump: 1.6, src: `
float surf(vec2 uv, out vec3 alb, out float rough){
  float n = fbm(uv, 6.0, 5), sc = smoothstep(0.86, 0.9, vn(uv * vec2(8.0, 96.0), 96.0)) * 0.6, rust = smoothstep(0.56, 0.7, fbm(uv + 4.0, 4.0, 5));
  float h = 0.5 + (n - 0.5) * 0.2 - sc * 0.2 + rust * 0.12;
  alb = mix(vec3(0.74, 0.74, 0.76) * (0.8 + 0.3 * n), vec3(0.42, 0.22, 0.1) * (0.6 + 0.6 * n), rust * 0.85);
  alb = mix(alb, vec3(0.55), sc * 0.5);
  rough = mix(0.42, 0.85, rust);
  return h;
}` },
      // Woven cotton, nearly white so a dye colour can tint it.
      cloth: { bump: 1.4, src: `
float surf(vec2 uv, out vec3 alb, out float rough){
  float wx = 0.5 + 0.5 * sin(uv.x * 6.2832 * 96.0), wy = 0.5 + 0.5 * sin(uv.y * 6.2832 * 96.0), n = fbm(uv, 8.0, 4), slub = vn(uv * vec2(6.0, 128.0), 128.0);
  float h = 0.5 + (wx * wy - 0.25) * 0.5 + (n - 0.5) * 0.3;
  alb = vec3(0.93, 0.92, 0.9) * (0.84 + 0.1 * wx * wy + 0.12 * n) * (0.94 + 0.1 * slub);
  rough = 0.95;
  return h;
}` },
      // Sacking.
      burlap: { bump: 2.6, src: `
float surf(vec2 uv, out vec3 alb, out float rough){
  float wx = abs(sin(uv.x * 3.14159 * 48.0)), wy = abs(sin(uv.y * 3.14159 * 48.0)), n = fbm(uv, 6.0, 4);
  float h = 0.4 + max(wx, wy) * 0.4 + (n - 0.5) * 0.3;
  alb = vec3(0.6, 0.48, 0.32) * (0.7 + 0.3 * max(wx, wy) + 0.2 * n);
  rough = 0.97;
  return h;
}` },
      // A palm frond: a rib and slanted leaflets, kept as cut-out alpha.
      leaf: { bump: 1.0, alpha: true, src: `
float surf(vec2 uv, out vec3 alb, out float rough){
  // A palm frond: a pale rib, and leaflets slanting away from it that part more and more towards their tips.
  float x = abs(uv.x - 0.5) * 2.0;
  float taper = smoothstep(0.0, 0.08, uv.y) * (1.0 - smoothstep(0.55, 1.0, uv.y) * 0.85);
  float lf = abs(fract(uv.y * 30.0 + x * 5.5) - 0.5) * 2.0;
  float gap = mix(0.82, 0.3, smoothstep(0.1, 1.0, x / max(taper, 0.05)));
  float a = step(x, taper) * smoothstep(gap + 0.08, gap, lf);
  a = max(a, step(x, 0.05) * step(uv.y, 0.98));
  vec3 young = vec3(0.4, 0.52, 0.1), old = vec3(0.12, 0.26, 0.05);
  alb = mix(young, old, smoothstep(0.1, 0.9, x) * 0.7 + lf * 0.3) * (0.85 + 0.3 * vn(uv * 32.0, 32.0));
  alb = mix(alb, vec3(0.5, 0.4, 0.16), smoothstep(0.75, 1.0, x / max(taper, 0.05)) * 0.35);
  alb = mix(alb, vec3(0.52, 0.5, 0.26), step(x, 0.05) * 0.85);
  rough = a;
  return 0.5;
}` },
    };
    const TEX_SCALE = { plaster: 1 / 3.0, sandstone: 1 / 2.0, paving: 1 / 2.4, yardstone: 1 / 3.2, tile: 1 / 1.32, wood: 1 / 1.2, limestone: 1 / 1.5 };
    // Metres of wall or floor that one tile of a photographed surface covers.
    const PHOTO_SCALE = { plaster: 1 / 2.4, plasterB: 1 / 3.4, sandstone: 1 / 2.6, paving: 1 / 2.4, yardstone: 1 / 2.2, tile: 1 / 1.7, wood: 1 / 1.8, sand: 1 / 1.6 };
    const textures = {};
    /* Photographed surfaces (23-texdata.js) arrive as WebP inside the source. Decoding is the browser's job and
     * is asynchronous, so it happens once, before the world is built. Anything that fails to decode, on any
     * device, simply leaves that surface to the painted version below. */
    async function loadPhotos() {
      const got = {};
      if (typeof SF_TEX === "undefined" || typeof createImageBitmap !== "function" || (TEST && TEST.noPhotos)) return got;
      try {
        const bin = atob(SF_TEX.b64), bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const bmp = (a, b) => createImageBitmap(new Blob([bytes.subarray(a, b)], { type: "image/webp" }));
        const jobs = []; let o = 0;
        for (const [name, S, Sn, nc, nd] of SF_TEX.list) {
          const a = o, b = o + nc, c = b + nd; o = c;
          jobs.push(Promise.all([bmp(a, b), bmp(b, c)]).then(([ci, di]) => { got[name] = { S, Sn, ci, di }; }, () => {}));
        }
        for (const [name, S, nd] of SF_TEX.det || []) { const a = o; o += nd; jobs.push(bmp(a, o).then((di) => { got[name] = { S, det: true, di }; }, () => {})); }
        await Promise.all(jobs);
      } catch (e) { /* painted surfaces everywhere */ }
      return got;
    }
    function buildTextures(photos) {
      photos = photos || {};
      const size = quality.tier >= 2 ? 1024 : 512;
      const VS = "varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }";
      const make = (fs, srgb, sz, uniforms) => {
        const rt = new THREE.WebGLRenderTarget(sz, sz, { type: THREE.UnsignedByteType, format: THREE.RGBAFormat, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, colorSpace: srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace });
        rt.texture.anisotropy = Math.min(8, GLX.aniso);
        const m = new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: fs, uniforms: uniforms || {}, depthTest: false, depthWrite: false });
        post.pass(m, rt); m.dispose();
        return rt.texture;
      };
      // A photographed surface is laid out as the painted ones are: colour + roughness, and normal + height.
      // The images are sampled inside their wrapped margins, top row first (bitmaps are not flipped on upload).
      // Finishes for what is held and worn: one sheet each, laid out as normal x | normal y over brightness | roughness.
      for (const name of Object.keys(photos)) {
        const ph = photos[name]; if (!ph.det) continue;
        const S = ph.S, g = SF_TEX.g, P = S + 2 * g, W = 2 * P;
        try {
          const td = new THREE.Texture(ph.di); td.flipY = false; td.generateMipmaps = false; td.minFilter = td.magFilter = THREE.LinearFilter; td.needsUpdate = true;
          const V4 = (x, y) => ({ value: new THREE.Vector4(x / W, y / W, S / W, S / W) });
          const d = make("precision highp float; varying vec2 vUv; uniform sampler2D tD; uniform vec4 rX, rY, rL, rR;\nfloat at(vec4 r){ return texture2D(tD, r.xy + vec2(vUv.x, 1.0 - vUv.y) * r.zw).r; }\nvoid main(){ gl_FragColor = vec4(at(rL), at(rX), at(rY), at(rR)); }", false, S, { tD: { value: td }, rX: V4(g, g), rY: V4(P + g, g), rL: V4(g, P + g), rR: V4(P + g, P + g) });
          textures[name] = { d, det: true };
          td.dispose();
        } catch (e) { delete textures[name]; }
        try { ph.di.close(); } catch (e) { /* older engines */ }
      }
      for (const name of Object.keys(photos)) {
        if (photos[name].det) continue;
        const ph = photos[name], S = ph.S, Sn = ph.Sn, g = SF_TEX.g, C = S + 2 * g, P = Sn + 2 * g, Q = S / 2 + 2 * g, W = 2 * Math.max(P, Q), Ht = P + Q;
        try {
          const tc = new THREE.Texture(ph.ci), td = new THREE.Texture(ph.di);
          for (const t of [tc, td]) { t.flipY = false; t.generateMipmaps = false; t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; }
          tc.colorSpace = THREE.SRGBColorSpace;
          const V4 = (x, y, w, h) => ({ value: new THREE.Vector4(x, y, w, h) });
          const u = { tC: { value: tc }, tD: { value: td }, rC: V4(g / C, g / C, S / C, S / C), rX: V4(g / W, g / Ht, Sn / W, Sn / Ht), rY: V4((P + g) / W, g / Ht, Sn / W, Sn / Ht), rH: V4(g / W, (P + g) / Ht, S / 2 / W, S / 2 / Ht), rR: V4((Q + g) / W, (P + g) / Ht, S / 2 / W, S / 2 / Ht) };
          const head = "precision highp float; varying vec2 vUv; uniform sampler2D tC, tD; uniform vec4 rC, rX, rY, rH, rR;\nvec4 at(sampler2D t, vec4 r){ return texture2D(t, r.xy + vec2(vUv.x, 1.0 - vUv.y) * r.zw); }\n";
          const a = make(head + "void main(){ gl_FragColor = vec4(at(tC, rC).rgb, at(tD, rR).r); }", true, S, u);
          const n = make(head + "void main(){ gl_FragColor = vec4(at(tD, rX).r, at(tD, rY).r, at(tD, rH).r, 1.0); }", false, S, u);
          textures[name] = { a, n, scale: PHOTO_SCALE[name] || 0.5, photo: true };
          tc.dispose(); td.dispose();
        } catch (e) { delete textures[name]; }
        try { ph.ci.close(); ph.di.close(); } catch (e) { /* older engines */ }
      }
      // The vat rims are the same old lime render as the walls, crusted and stained by what they hold.
      if (textures.plasterB) textures.limestone = { a: textures.plasterB.a, n: textures.plasterB.n, scale: 1 / 1.3, photo: true };
      for (const name of Object.keys(SURFACES)) {
        if (textures[name]) continue;
        const s = SURFACES[name], sz = /limestone|tile|metal|cloth|burlap|leaf/.test(name) ? 512 : size;
        const head = "precision highp float; varying vec2 vUv;\n" + TEX_NOISE + s.src;
        const a = make(head + "\nvoid main(){ vec3 alb; float r; surf(vUv, alb, r); gl_FragColor = vec4(alb, r); }", true, sz);
        const n = make(head + `\nvoid main(){ vec3 alb; float r; float e = 1.0 / ${sz.toFixed(1)};
  float h0 = surf(vUv, alb, r), hx = surf(vUv + vec2(e, 0.0), alb, r), hy = surf(vUv + vec2(0.0, e), alb, r);
  vec3 n = normalize(vec3((h0 - hx) * ${(s.bump * sz / 512).toFixed(2)} * 8.0, (h0 - hy) * ${(s.bump * sz / 512).toFixed(2)} * 8.0, 1.0));
  gl_FragColor = vec4(n.xy * 0.5 + 0.5, h0, 1.0); }`, false, sz);
        textures[name] = { a, n, scale: TEX_SCALE[name] || 0.5 };
      }
      renderer.setRenderTarget(null);
    }
