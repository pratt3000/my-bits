    /* Baked occlusion for the built models (24-aodata.js): one value a vertex, handed back by name. A model whose
     * vertex count no longer matches the bake goes without, everything open, until tools/aobake.mjs is run again. */
    let aoBytes = null;
    function applyAo(name, geo) {
      const n = geo.attributes.position.count; let a = geo.attributes.aAo;
      if (!a) { a = new THREE.BufferAttribute(new Float32Array(n).fill(1), 1); geo.setAttribute("aAo", a); }
      if (typeof SF_AO === "undefined") return geo;
      const at = SF_AO.at[name]; if (!at || at[1] !== n) return geo;
      if (!aoBytes) { const bin = atob(SF_AO.b64); aoBytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) aoBytes[i] = bin.charCodeAt(i); }
      const arr = a.array; for (let i = 0; i < n; i++) arr[i] = ((aoBytes[at[0] + (i >> 1)] >> ((i & 1) * 4)) & 15) / 15;
      a.needsUpdate = true; return geo;
    }

    /* ================================================================ *
     * UNPACKING THE BAKED LIGHT
     * The lightmap and the probe grid travel as base64 raw-deflate of plane-predicted
     * bytes. A small inflate lives here so nothing depends on what the WebView offers.
     * ================================================================ */
    function inflateRaw(src, outLen) {
      const out = new Uint8Array(outLen);
      let op = 0, ip = 0, buf = 0, cnt = 0;
      const bits = (n) => { while (cnt < n) { buf |= src[ip++] << cnt; cnt += 8; } const v = buf & ((1 << n) - 1); buf >>>= n; cnt -= n; return v; };
      const build = (lens, n) => { const count = new Uint16Array(16), sym = new Uint16Array(n), offs = new Uint16Array(16); for (let i = 0; i < n; i++) count[lens[i]]++; count[0] = 0; for (let i = 1; i < 16; i++) offs[i] = offs[i - 1] + count[i - 1]; for (let i = 0; i < n; i++) if (lens[i]) sym[offs[lens[i]]++] = i; return { count, sym }; };
      const decode = (h) => { let code = 0, first = 0, index = 0; for (let len = 1; len < 16; len++) { code |= bits(1); const c = h.count[len]; if (code - c < first) return h.sym[index + (code - first)]; index += c; first += c; first <<= 1; code <<= 1; } return -1; };
      const LBASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258], LEXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
      const DBASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577], DEXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
      const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
      let last = 0;
      while (!last) {
        last = bits(1);
        const type = bits(2);
        if (type === 0) { buf = 0; cnt = 0; const len = src[ip] | (src[ip + 1] << 8); ip += 4; out.set(src.subarray(ip, ip + len), op); op += len; ip += len; continue; }
        let lh, dh;
        if (type === 1) {
          const l = new Uint8Array(288); l.fill(8, 0, 144); l.fill(9, 144, 256); l.fill(7, 256, 280); l.fill(8, 280, 288);
          lh = build(l, 288); dh = build(new Uint8Array(30).fill(5), 30);
        } else {
          const hlit = bits(5) + 257, hdist = bits(5) + 1, hclen = bits(4) + 4, cl = new Uint8Array(19);
          for (let i = 0; i < hclen; i++) cl[ORDER[i]] = bits(3);
          const ch = build(cl, 19), lens = new Uint8Array(hlit + hdist);
          for (let i = 0; i < hlit + hdist;) {
            const s = decode(ch);
            if (s < 16) lens[i++] = s;
            else { let prev = 0, rep; if (s === 16) { prev = lens[i - 1]; rep = 3 + bits(2); } else if (s === 17) rep = 3 + bits(3); else rep = 11 + bits(7); while (rep-- > 0) lens[i++] = prev; }
          }
          lh = build(lens.subarray(0, hlit), hlit); dh = build(lens.subarray(hlit), hdist);
        }
        for (;;) {
          let s = decode(lh);
          if (s < 256) { out[op++] = s; continue; }
          if (s === 256 || s < 0) break;
          s -= 257;
          const len = LBASE[s] + bits(LEXT[s]), ds = decode(dh), dist = DBASE[ds] + bits(DEXT[ds]);
          for (let k = 0; k < len; k++, op++) out[op] = out[op - dist];
        }
      }
      return out;
    }
    function unpackPlane(b64, len, stride, row) {
      const bin = atob(b64), src = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) src[i] = bin.charCodeAt(i);
      const f = inflateRaw(src, len);
      for (let i = 0; i < len; i++) { const l = i % row >= stride ? f[i - stride] : 0, u = i >= row ? f[i - row] : 0, ul = i >= row && i % row >= stride ? f[i - row - stride] : 0; f[i] = (f[i] + l + u - ul) & 255; }
      return f;
    }
    const baked = (() => {
      const L = BAKE.lm.size, H = L / 2;
      const lum = unpackPlane(BAKE.lm.lum, L * L, 1, L), chr = unpackPlane(BAKE.lm.chroma, H * H * 2, 2, H * 2);
      // To sRGB bytes of (linear / scale): the GPU then filters in linear light.
      const toSrgb = (v) => { v = clamp01(v); return Math.round((v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055) * 255); };
      const px = new Uint8Array(L * L * 4);
      for (let y = 0; y < L; y++) for (let x = 0; x < L; x++) {
        const i = y * L + x, c = ((y >> 1) * H + (x >> 1)) * 2;
        const Y = (lum[i] / 255) * (lum[i] / 255), r = Y * (chr[c] / 255 * 1.6 + 0.4), b = Y * (chr[c + 1] / 255 * 1.6 + 0.4), g = Math.max(0, (4 * Y - r - b) / 2);
        px[i * 4] = toSrgb(r); px[i * 4 + 1] = toSrgb(g); px[i * 4 + 2] = toSrgb(b); px[i * 4 + 3] = 255;
      }
      const lightMap = new THREE.DataTexture(px, L, L, THREE.RGBAFormat);
      lightMap.colorSpace = THREE.SRGBColorSpace; lightMap.magFilter = lightMap.minFilter = THREE.LinearFilter; lightMap.generateMipmaps = false; lightMap.needsUpdate = true;
      const P = MAP.probes, n = P.nx * P.ny * P.nz;
      const pr = unpackPlane(BAKE.probes.data, n * 12, 4, P.nx * 4);
      const vols = [0, 1, 2].map((ch) => {
        const t = new THREE.Data3DTexture(pr.slice(ch * n * 4, (ch + 1) * n * 4), P.nx, P.ny, P.nz);
        t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType; t.magFilter = t.minFilter = THREE.LinearFilter; t.wrapS = t.wrapT = t.wrapR = THREE.ClampToEdgeWrapping; t.unpackAlignment = 1; t.needsUpdate = true;
        return t;
      });
      return { lightMap, vols, lmScale: BAKE.lm.scale, prScale: BAKE.probes.scale, probeRaw: pr, n };
    })();
    // The same probe lookup on the CPU, for things that are lit per object rather than per pixel.
    function probeAt(x, y, z, out) {
      const P = MAP.probes;
      const i = clamp(Math.round((x - P.x0) / P.dx), 0, P.nx - 1), j = clamp(Math.round((y - P.y0) / P.dy), 0, P.ny - 1), k = clamp(Math.round((z - P.z0) / P.dz), 0, P.nz - 1);
      const id = (k * P.ny + j) * P.nx + i;
      for (let ch = 0; ch < 3; ch++) { const v = baked.probeRaw[ch * baked.n * 4 + id * 4] / 255; out[ch] = v * v * baked.prScale; }
      return out;
    }
