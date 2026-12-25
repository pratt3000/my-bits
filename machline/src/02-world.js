    const GX = 512, GZ = 1600, CELL = 16, X0 = -4096, H = new Float32Array(GX * GZ), jets = {}, tex = [];
    {
      const bin = atob(MACHLINE_DATA.b64), all = new Uint8Array(bin.length); for (let i = 0; i < all.length; i++) all[i] = bin.charCodeAt(i); await step(20);
      const seg = MACHLINE_DATA.seg, raw = inflate(all.subarray(0, seg[0]), MACHLINE_DATA.raw); await step(34); let o = 0;
      const take = (n) => raw.subarray(o, (o += n)), w16 = (n) => { const h = take(n), l = take(n), a = new Uint16Array(n); for (let i = 0; i < n; i++) a[i] = (h[i] << 8) | l[i]; return a; }, un = (a) => { let p = 0; const q = new Int32Array(a.length); for (let i = 0; i < a.length; i++) { const v = a[i]; p += v & 1 ? -((v + 1) >> 1) : v >> 1; q[i] = p; } return q; }, b8 = (n) => { const a = take(n), q = new Uint8Array(n); let p = 0; for (let i = 0; i < n; i++) q[i] = p = (p + a[i]) & 255; return q; };
      for (const [k, h] of Object.entries(MACHLINE_DATA.meta)) { const [n, ni, nl, x0, y0, z0, q] = h, pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), part = new Float32Array(n * 2), org = [x0, y0, z0]; for (let c = 0; c < 3; c++) { const a = un(w16(n)); for (let i = 0; i < n; i++) pos[i * 3 + c] = org[c] + a[i] * q; }
        const ox = b8(n), oy = b8(n), pt = b8(n), ao = b8(n); for (let i = 0; i < n; i++) { let x = ox[i] / 127 - 1, z = oy[i] / 127 - 1; const y = 1 - Math.abs(x) - Math.abs(z); if (y < 0) { const a = (1 - Math.abs(z)) * (x < 0 ? -1 : 1), b = (1 - Math.abs(x)) * (z < 0 ? -1 : 1); x = a; z = b; } const l = hyp(x, y, z) || 1; nor[i * 3] = x / l; nor[i * 3 + 1] = y / l; nor[i * 3 + 2] = z / l; part[i * 2] = pt[i]; part[i * 2 + 1] = Math.min(1, (ao[i] + 7) / 255); }
        const c = w16(ni), idx = new Uint16Array(ni); let hw = 0; for (let i = 0; i < ni; i++) { idx[i] = hw - c[i]; if (!c[i]) hw++; } jets[k] = { pos, nor, part, idx, lod: Uint16Array.from(un(w16(nl))) }; }
      o = MACHLINE_DATA.mesh; const la = take(GX * GZ), ha = take(GX * GZ), q = new Int32Array(GX * GZ);
      for (let j = 0; j < GZ; j++) for (let i = 0; i < GX; i++) { const k = j * GX + i, w = i ? q[k - 1] : 0, n = j ? q[k - GX] : 0; let p; if (!j) p = w; else if (!i) p = n; else { p = w + n - q[k - GX - 1]; p = Math.max(Math.min(w, n) - 20, Math.min(Math.max(w, n) + 20, p)); } const d = la[k] | (ha[k] << 8); q[k] = p + (d & 1 ? -((d + 1) >> 1) : d >> 1); H[k] = q[k] * 0.5 - 60; }
      await step(44, "Growing the forest");
      let a = seg[0]; for (let i = 0; i < 4; i++) { const b = a + seg[i + 1]; let t; try { t = new THREE.Texture(await createImageBitmap(new Blob([all.slice(a, b)], { type: "image/webp" }))); t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = 8; } catch (e) { t = new THREE.DataTexture(new Uint8Array([[90, 104, 44, 255], [96, 92, 58, 255], [130, 112, 92, 255], [215, 218, 224, 255]][i]), 1, 1); } t.wrapS = t.wrapT = THREE.RepeatWrapping; t.needsUpdate = true; tex.push(t); a = b; }
    }
    const mir = (i, n) => { i = ((i % (2 * n)) + 2 * n) % (2 * n); return i < n ? i : 2 * n - 1 - i; };
    const at = (i, j) => H[mir(j, GZ) * GX + mir(i, GX)];
    function ht(x, z) { const u = (x - X0) / CELL - 0.5, v = z / CELL - 0.5, i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j; return (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b; }
    const surf = (x, z) => Math.max(0, ht(x, z));

    // ================= shared uniforms and GLSL =================
    const U = { uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uSun: { value: new THREE.Vector3(0, 0.3, 1) }, uSunC: { value: new THREE.Color() }, uHaze: { value: 1 }, uH: { value: null }, uN: { value: null }, uG: { value: tex[0] }, uS: { value: tex[1] }, uR: { value: tex[2] }, uW: { value: tex[3] }, uTube: { value: new THREE.Vector4(0, 92, 0, 0) }, uNight: { value: 0 }, uPx: { value: 1 }, uEnv: { value: null }, uEnvOn: { value: 0 }, uShade: { value: 1 }, uCity: { value: null }, uLow: { value: 0 }, uQ: { value: 1 } };
    const G_SKY = `
      uniform vec3 uSun,uSunC; uniform float uHaze,uTime,uNight;
      const vec3 BR=vec3(5.8,13.5,33.1);
      float h21(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
      float vn(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y); }
      float fbm(vec2 p){ return vn(p)*.5+vn(p*2.03+7.1)*.27+vn(p*4.1+3.7)*.15+vn(p*8.3)*.08; }
      // single scattering: Rayleigh by wavelength plus a forward Mie lobe
      vec3 sky(vec3 d){ float y=max(d.y,0.); float mu=dot(d,uSun); float am=1./(y+.075), bm=uHaze*15.; vec3 tR=BR*.0084*am; float tM=bm*.0012*am*1.1;
        float pR=.0597*(1.+mu*mu), g=.74, pM=.0796*(1.-g*g)/pow(1.+g*g-2.*g*mu,1.5);
        vec3 k=(BR*8.4*pR+bm*1.2*pM)/(BR*8.4+bm*1.2); vec3 c=uSunC*k*(1.-exp(-(tR+tM)))*9.; c+=(vec3(.10,.17,.33)*(1.-.72*uNight)+uSunC*.030)*(1.-exp(-tR*1.8)); return c; }
      vec3 haze(vec3 c, vec3 wp, vec3 cam){ vec3 d=wp-cam; float L=length(d); d/=max(L,.01); float hy=exp(-max(min(wp.y,cam.y),0.)/900.); vec3 e=exp(-(BR*2.6e-6+uHaze*vec3(17e-6))*L*(.35+.65*hy)); return c*e+sky(normalize(vec3(d.x,max(d.y,.015),d.z)))*(1.-e)*.92; }
      vec3 amb(vec3 n){ float k=1.-.72*uNight; vec3 z=vec3(.17,.25,.42)*k+uSunC*.05, h=uSunC*.13+vec3(.10,.12,.15)*k, g=vec3(.085,.085,.055)*k+uSunC*.035; return n.y>0.?mix(h,z,n.y):mix(h,g,-n.y); }`;
    const G_TER = `
      uniform highp sampler2D uH; uniform sampler2D uN; const vec2 GS=vec2(8192.,25600.);
      vec2 tuv(vec2 p){ return vec2(p.x+4096.,p.y)/GS; }
      float hgt(vec2 p){ vec2 t=textureLod(uH,tuv(p),0.).rg; return t.r*32.+t.g; }
      vec4 nrm(vec2 p){ return texture2D(uN,tuv(p)); }`;
    const mat = (vs, fs, ex) => new THREE.ShaderMaterial(Object.assign({ uniforms: U, vertexShader: vs, fragmentShader: fs }, ex || {}));
    const scene = new THREE.Scene(), far = 1; // layer 1 is what the live reflection map sees
    const add = (g, m, o) => { const q = new THREE.Mesh(g, m); q.frustumCulled = false; Object.assign(q, o || {}); scene.add(q); return q; };

    // ----- height, normal, shadow and tree-density maps
    { const a = new Uint16Array(GX * GZ * 2), h = THREE.DataUtils.toHalfFloat, C = new Map(); const hf = (v) => { let q = C.get(v); if (q == null) C.set(v, (q = h(v))); return q; };
      for (let i = 0; i < H.length; i++) { const r = Math.floor(H[i] / 32); a[i * 2] = hf(r); a[i * 2 + 1] = hf(H[i] - r * 32); }
      const t = new THREE.DataTexture(a, GX, GZ, THREE.RGFormat, THREE.HalfFloatType); t.wrapS = t.wrapT = THREE.MirroredRepeatWrapping; t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; U.uH.value = t; }
    const nData = new Uint8Array(GX * GZ * 4), tube = { z0: 0, z1: 0, y: 92, r: 46 };
    { let z = 11000; while (ht(0, z) < tube.y - tube.r - 2 && z < 11700) z += 4; tube.z0 = z - 30; z = 12850; while (ht(0, z) < tube.y - tube.r - 2 && z > 12200) z -= 4; tube.z1 = z + 30; U.uTube.value.set(tube.y, tube.r, tube.z0, tube.z1); }
    const riverX = (z) => cx(z) + 70 * Math.sin(z / 330);
    { const v = mulberry(4), P = new Float32Array(4096); for (let i = 0; i < 4096; i++) P[i] = v(); const ns = (x, y) => { const i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j, g = (i, j) => P[((i & 63) << 6) | (j & 63)]; return lerp(lerp(g(i, j), g(i + 1, j), a), lerp(g(i, j + 1), g(i + 1, j + 1), a), b); };
      for (let j = 0; j < GZ; j++) for (let i = 0; i < GX; i++) { const k = j * GX + i, gx = (at(i + 1, j) - at(i - 1, j)) / 32, gz = (at(i, j + 1) - at(i, j - 1)) / 32, l = 1 / Math.sqrt(1 + gx * gx + gz * gz), h = H[k], x = X0 + (i + 0.5) * CELL, z = (j + 0.5) * CELL; nData[k * 4] = (-gx * l * 0.5 + 0.5) * 255; nData[k * 4 + 1] = (-gz * l * 0.5 + 0.5) * 255;
        let f = ss(0.60, 0.80, l) * ss(5, 16, h) * (1 - ss(520, 760, h)) * ss(0.30, 0.50, 0.62 * ns(i / 13, j / 13) + 0.38 * ns(i / 3.7 + 9, j / 3.7)); if (z > 12700 && z < 18500 && Math.abs(x) < 1330) f = 0; nData[k * 4 + 3] = f * 255; } }
    const nTex = new THREE.DataTexture(nData, GX, GZ); nTex.wrapS = nTex.wrapT = THREE.MirroredRepeatWrapping; nTex.minFilter = nTex.magFilter = THREE.LinearFilter; U.uN.value = nTex;
    function setSun(az, elv, haze, night) { // recolours the sky and re-casts mountain shadows
      const s = U.uSun.value.set(Math.sin(az) * Math.cos(elv), Math.sin(elv), Math.cos(az) * Math.cos(elv)), m = 1 / (s.y + 0.15 * Math.pow(Math.max(0.1, 3.885 + (elv * 180) / PI), -1.253)), T = [5.8, 13.5, 33.1].map((b) => Math.exp(-(b * 0.0084 + haze * 0.010) * Math.min(m, 9))); const E = 4.3 * (night > 0.9 ? 0.20 : 1); U.uSunC.value.setRGB(E * T[0], E * T[1], E * T[2]); U.uHaze.value = haze; U.uNight.value = night;
      const hz = hyp(s.x, s.z), dx = s.x / hz, dz = s.z / hz, up = (s.y / hz) * CELL;
      for (let j = 0; j < GZ; j++) for (let i = 0; i < GX; i++) { const k = j * GX + i, h = H[k] + 3; let m = 1, st = 1.5; for (let q = st; q < 90; q += st) { const a = i + dx * q, b = j + dz * q; if (b >= GZ || b < 0 || a < 0 || a >= GX) break; const d = h + up * q - H[(b | 0) * GX + (a | 0)]; const p = d / (1.2 * q) + 0.5; if (p < m) { m = p; if (m <= 0) break; } if (h + up * q > 1700) break; st = 1.5 + q * 0.06; } nData[k * 4 + 2] = clamp(m, 0, 1) * 255; }
      nTex.needsUpdate = true; }
    await step(56);

    // ----- sky
    const skyM = add(new THREE.SphereGeometry(100, 40, 24), mat(`varying vec3 vD; void main(){ vD=position; vec4 p=projectionMatrix*vec4(mat3(viewMatrix)*position,1.); gl_Position=p.xyww; }`,
      `varying vec3 vD; ${G_SKY} void main(){ vec3 d=normalize(vD); vec3 c=sky(d); float s=max(dot(d,uSun),0.); c+=uSunC*(60.*smoothstep(.99975,.99990,s)+.9*pow(s,900.)+.16*pow(s,60.));
        if(d.y>.01){ vec2 p=d.xz/(d.y+.16); float a=fbm(p*vec2(.9,2.3)+uTime*.003), b=fbm(p*3.1+a*2.+9.); float cl=smoothstep(.50,.86,a*.75+b*.36)*smoothstep(.01,.16,d.y); vec3 lit=uSunC*(.34+.9*pow(s,7.))+vec3(.17,.20,.27); c=mix(c,lit*(.75+.5*b),cl*.62);
          float st=step(.9988,h21(floor(d.xz/(d.y+.5)*620.))); c+=st*uNight*.5*(1.-cl); }
        gl_FragColor=vec4(c,1.); }`, { side: THREE.BackSide, depthWrite: false }), { renderOrder: 50 }); skyM.layers.enable(far);

    // ----- geometry clipmaps: nested rings that re-centre on the camera
    const clip = [], CN = 96;
    { const make = (hole) => { const P = [], I = [], n = CN; for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) P.push(i - n / 2, 0, j - n / 2); const q = n / 4 - 2; for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = i - n / 2, b = j - n / 2; if (hole && a >= -q && a < q && b >= -q && b < q) continue; const k = j * (n + 1) + i; I.push(k, k + n + 1, k + 1, k + 1, k + n + 1, k + n + 2); } const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); g.setIndex(I); return g; };
      const full = make(false), ring = make(true);
      const vs = `uniform vec3 uCam; uniform vec4 uLv; ${G_TER} varying vec3 vW; void main(){ float s=uLv.x; vec2 g=position.xz; vec2 w=uLv.yz+g*s; vec2 q=abs(w-uCam.xz)/(s*${CN / 2}.); float m=clamp((max(q.x,q.y)-.72)/.20,0.,1.); vec2 od=mod(g,2.); w-=od*s*m; float h=hgt(w);
          if(uLv.w>.5){ vec2 a=abs(g); if(max(a.x,a.y)<${CN / 4 - 1}.+.5) h-=s*1.4+2.; } vW=vec3(w.x,h,w.y); gl_Position=projectionMatrix*viewMatrix*vec4(vW,1.); }`;
      const fs = `varying vec3 vW; uniform vec3 uCam; uniform vec4 uTube; uniform sampler2D uG,uS,uR,uW; uniform float uLow,uQ; ${G_SKY} ${G_TER}
        vec3 lin(vec3 c){ return c*c; } vec3 tg(sampler2D s,vec2 u,vec2 a,vec2 b){ return lin(textureGrad(s,u,a,b).rgb); }
        void main(){ float tl=length(vW-uCam)*.035; if(vW.z>uTube.z-8.-tl&&vW.z<uTube.w+8.+tl&&length(vec2(vW.x,vW.y-uTube.x))<uTube.y+.6) discard;
          vec4 t=nrm(vW.xz); vec3 n; n.xz=t.rg*2.-1.; n.y=sqrt(max(.02,1.-dot(n.xz,n.xz))); n=normalize(n); float L=length(vW-uCam), nr=exp(-L*.0011); float a=fbm(vW.xz*.0042), b=vn(vW.xz*.045);
          vec2 u=vW.xz; vec3 gr=lin(texture2D(uG,u*.0125).rgb)*mix(vec3(1.),lin(texture2D(uG,u*.0017).rgb)*7.,.55); vec3 sc=lin(texture2D(uS,u*.0094).rgb)*mix(vec3(1.),lin(texture2D(uS,u*.0013).rgb)*6.,.5);
          float sl=n.y+(b-.5)*.10, rw=smoothstep(.80,.64,sl); vec3 gx=dFdx(vW)*.0105, gy=dFdy(vW)*.0105; vec3 rk=vec3(.1), rk2=vec3(.1); if(rw>.01){ vec3 w3=pow(abs(n),vec3(4.)); w3/=w3.x+w3.y+w3.z; rk=vec3(0.); if(w3.x>.04) rk+=tg(uR,vW.zy*.0105,gx.zy,gy.zy)*w3.x; if(w3.z>.04) rk+=tg(uR,vW.xy*.0105,gx.xy,gy.xy)*w3.z; if(w3.y>.04) rk+=tg(uR,u*.0105,gx.xz,gy.xz)*w3.y; vec2 q=vec2(vW.x+vW.z,vW.y*1.3)*.0019; rk2=tg(uR,q,vec2(gx.x+gx.z,gx.y)*.18,vec2(gy.x+gy.z,gy.y)*.18); } rk=mix(vec3(dot(rk,vec3(.34))),rk,.45)*(.45+2.6*rk2.g)*1.25;
          vec3 c=mix(gr*vec3(.95,1.02,.66),sc,smoothstep(.34,.56,a+(b-.5)*.25)); c=mix(c,c*vec3(1.35,1.15,.62),smoothstep(.45,.7,vn(u*.0016+3.))*.6);
          c=mix(c,vec3(.018,.030,.010)*(.7+.9*b),t.a*smoothstep(700.,2100.,L)*.92+t.a*.35); // canopy colour takes over where tree meshes stop
          c=mix(c,rk,rw); float sn=smoothstep(640.,860.,vW.y+(a-.5)*330.)*smoothstep(.50,.72,sl+.10*(b-.5)); if(sn>.01) c=mix(c,tg(uW,u*.02,gx.xz*1.9,gy.xz*1.9)*1.45+.05,sn);
          float bk=smoothstep(7.,1.,vW.y+b*3.); c=mix(c,vec3(.16,.135,.095)*(.6+.7*b),bk*(1.-rw)*.85); 
          { float d1=vn(vW.xz*.9+vW.y*.8), d2=vn(vW.xz*3.3+vW.y*2.9); c*=mix(1.,(.62+.76*d1)*(.75+.5*d2),nr*.9); } if(uQ>.5&&uLow<.5&&nr>.12){ float e=2.2; float h0=dot(mix(gr,rk,rw),vec3(1.)); float hx=dot(mix(lin(texture2D(uG,(u+vec2(e,0.))*.0125).rgb),lin(texture2D(uR,(vW.zy+vec2(e,e))*.0105).rgb),rw),vec3(1.)); n=normalize(n+vec3((h0-hx)*.9,0.,(h0-hx)*.6)*nr); }
          float sh=t.b, nl=max(dot(n,uSun),0.); vec3 l=amb(n)*(.55+.45*smoothstep(-.1,.8,n.y))+uSunC*nl*sh; vec3 v=normalize(uCam-vW); float bt=pow(max(dot(-v,uSun),0.),3.)*sh*(1.-rw)*(1.-sn); l+=uSunC*bt*.22; vec3 o=c*l*1.35; o+=uSunC*sh*sn*pow(max(dot(n,normalize(v+uSun)),0.),24.)*.10; gl_FragColor=vec4(haze(o,vW,uCam),1.); }`;
      for (let l = 0; l < 8; l++) { const u = Object.assign({}, U, { uLv: { value: new THREE.Vector4(8 * Math.pow(2, l), 0, 0, l ? 1 : 0) } }), m = add(l ? ring : full, new THREE.ShaderMaterial({ uniforms: u, vertexShader: vs, fragmentShader: fs, side: THREE.DoubleSide }), { renderOrder: 10 + l }); if (l > 1) m.layers.enable(far); clip.push({ m, s: 8 * Math.pow(2, l), v: u.uLv.value }); } }
    function moveClip(x, z) { for (const c of clip) { const g = c.s * 2; c.v.y = Math.round(x / g) * g; c.v.z = Math.round(z / g) * g; } }

    // ----- water: one sheet, reflections marched through the height map
    { const g = new THREE.PlaneGeometry(1, 1, 1, 1).rotateX(-PI / 2), w = add(g, mat(`uniform vec3 uCam; varying vec3 vW; void main(){ vW=vec3(position.x*60000.+uCam.x,0.,position.z*60000.+uCam.z); gl_Position=projectionMatrix*viewMatrix*vec4(vW,1.); }`,
        `varying vec3 vW; uniform vec3 uCam; ${G_SKY} ${G_TER}
        void main(){ vec3 d=vW-uCam; float L=length(d); d/=L; vec2 p=vW.xz; float k=1./(1.+L*.0011), t=uTime; vec2 e=vec2(vn(p*.055+t*vec2(.5,.3))+.6*vn(p*.17-t*.7)+.35*vn(p*.6+t), vn(p*.055+31.-t*vec2(.3,.4))+.6*vn(p*.17+8.+t*.6)+.35*vn(p*.6+19.-t))-.97; vec3 n=normalize(vec3(e.x*.060*k,1.,e.y*.060*k));
          vec3 r=reflect(d,n); r.y=abs(r.y)+.004; vec3 q=vW; float hit=0., s=26., cl=1.; for(int i=0;i<14;i++){ q+=r*s; float h=hgt(q.xz); cl=min(cl,(q.y-h)/(s*1.1)); s*=1.42; if(q.y<h||q.y>1700.) break; } hit=smoothstep(.55,.0,cl);
          vec3 rc=sky(normalize(r)); if(hit>.01){ vec4 m=nrm(q.xz); vec3 c=mix(vec3(.05,.065,.025),vec3(.11,.095,.08),step(.42,abs(m.r-.5)+abs(m.g-.5))); c=mix(c,vec3(.6),smoothstep(700.,900.,q.y)); rc=mix(rc,haze(c*(amb(vec3(0.,.6,0.))+uSunC*m.b*.35),q,vW),hit); }
          float fr=.02+.98*pow(1.-max(dot(-d,n),0.),5.); float dep=clamp(-hgt(p)/14.,0.,1.); vec3 deep=mix(vec3(.055,.085,.070),vec3(.006,.026,.036),dep)*(amb(vec3(0.,1.,0.))*1.6+uSunC*.25); float sh=nrm(p).b;
          vec3 c=mix(deep,rc,fr); vec3 hf=normalize(uSun-d); float g1=pow(max(dot(n,hf),0.),mix(320.,900.,k)); c+=uSunC*sh*g1*9.*(.1+fr*2.); float fo=smoothstep(.045,.0,dep)*smoothstep(.40,.75,vn(p*.22+t*.4)); c=mix(c,vec3(.5)*(amb(vec3(0,1,0))+uSunC*sh*.3),fo*.5);
          gl_FragColor=vec4(haze(c,vW,uCam),1.); }`), { renderOrder: 30 }); w.layers.enable(far); }

    // ----- forest: instances wrap around the camera, planted by the density map
    const woods = [];
    { const tree = (seg, tiers) => { const P = [], K = []; for (let t = 0; t < tiers; t++) { const y0 = 0.14 + (t / tiers) * 0.70, y1 = y0 + (t === tiers - 1 ? 1 - y0 : 0.40), r = 0.27 * (1 - t / (tiers + 0.5)); for (let i = 0; i < seg; i++) { const a = (i / seg) * TAU + t, b = ((i + 1) / seg) * TAU + t; P.push(0, y1, 0, Math.cos(a) * r, y0 - (i % 2) * 0.03, Math.sin(a) * r, Math.cos(b) * r, y0 - ((i + 1) % 2) * 0.03, Math.sin(b) * r); K.push(1, 0, 0); } } const g = new THREE.InstancedBufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); g.setAttribute("aK", new THREE.Float32BufferAttribute(K, 1)); return g; };
      const fs = `varying vec3 vW,vN,vQ; varying vec2 vK; uniform vec3 uCam; ${G_SKY} ${G_TER} void main(){ float an=atan(vQ.x,vQ.y); if(1.-vQ.z>.58+.42*vn(vec2(an*4.3+vK.y*40.,vK.x*3.))) discard; vec3 n=normalize(vN); float s=vn(vec2(vW.x*1.7+vW.z*1.3,vW.y*1.1)); n=normalize(n+(s-.5)*.9); float sh=nrm(vW.xz).b; vec3 v=normalize(vW-uCam); vec3 c=mix(vec3(.016,.030,.010),vec3(.040,.054,.014),vK.y)*(.35+1.2*s)*(.45+.65*vK.x); vec3 l=amb(n)*(.35+.55*vK.x)+uSunC*sh*(max(dot(n,uSun),0.)*.95+.40*pow(max(dot(v,uSun),0.),4.)*vK.x); gl_FragColor=vec4(haze(c*l*1.5,vW,uCam),1.); }`;
      const vs = `attribute vec4 aI; attribute float aK; uniform vec3 uCam; varying vec3 vW,vN,vQ; varying vec2 vK; void main(){ float h=fract(aI.w*7.13), h2=fract(aI.w*3.7); float s=aI.w*smoothstep(2150.,1750.,length(aI.xz-uCam.xz)); vec3 p=position; float a=h*40.; p.xz=mat2(cos(a),-sin(a),sin(a),cos(a))*p.xz; vW=aI.xyz+p*s*vec3(.95+.4*h2,1.,.95+.4*h2); vN=normalize(vec3(p.x,.16+.35*aK,p.z)); vK=vec2(aK+position.y,h2); vQ=vec3(position.xz*30.,aK); gl_Position=projectionMatrix*viewMatrix*vec4(vW,1.); }`, m = mat(vs, fs, { side: THREE.DoubleSide });
      for (const [seg, tiers, cap] of [[7, 5, 2600], [5, 3, 6000], [4, 2, 16000]]) { const g = tree(seg, tiers), a = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute("aI", a); g.instanceCount = 0; const q = add(g, m, { renderOrder: 6 + woods.length }); q.userData = { a, cap, n: 0, g }; woods.push(q); } }
    // Trees are planted once per tile, then only the tiles in view are drawn.
    const TS = 224, plots = new Map(), h2_ = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
    function plot(i, j) { const k = i * 4096 + j; let p = plots.get(k); if (p) return p; const L = []; for (let a = 0; a < 16; a++) for (let b = 0; b < 16; b++) { const u = i * 16 + a, v = j * 16 + b, r = h2_(u, v), r2 = h2_(u + 71, v + 13), x = (u + 0.5 + (r - 0.5) * 0.95) * 14, z = (v + 0.5 + (r2 - 0.5) * 0.95) * 14, d = nData[(mir(Math.floor(z / CELL), GZ) * GX + mir(Math.floor((x - X0) / CELL), GX)) * 4 + 3] / 255; if (r2 * 0.85 + 0.08 < d && !(Math.abs(x) < 85 && z > 10900 && z < 12990)) L.push(x, ht(x, z) - 0.6, z, 12 + 17 * r); } p = new Float32Array(L); plots.set(k, p); if (plots.size > 900) plots.delete(plots.keys().next().value); return p; }
    let woodR = 1900; const frus = new THREE.Frustum(), fm = new THREE.Matrix4(), fsph = new THREE.Sphere(new THREE.Vector3(), 175);
    function plant(cam) { fm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); frus.setFromProjectionMatrix(fm); for (const w of woods) w.userData.n = 0; const ci = Math.floor(cam.position.x / TS), cj = Math.floor(cam.position.z / TS), R = Math.ceil(woodR / TS); let fresh = 0; const V = [];
      for (let i = -R; i <= R; i++) for (let j = -R; j <= R; j++) { const x = (ci + i + 0.5) * TS, z = (cj + j + 0.5) * TS, d = hyp(x - cam.position.x, z - cam.position.z); if (d > woodR + 160) continue; fsph.center.set(x, ht(x, z) + 10, z); if (d > 260 && !frus.intersectsSphere(fsph)) continue; V.push([d, ci + i, cj + j]); } V.sort((a, b) => a[0] - b[0]);
      for (const [d, i, j] of V) { const k = i * 4096 + j; if (!plots.has(k) && fresh++ > 14 && d > 700) continue; const p = plot(i, j), w = woods[d < 330 ? 0 : d < 820 ? 1 : 2].userData; const n = Math.min(p.length / 4, w.cap - w.n); if (n > 0) { w.a.array.set(n * 4 === p.length ? p : p.subarray(0, n * 4), w.n * 4); w.n += n; } }
      for (const q of woods) { const w = q.userData; w.g.instanceCount = w.n; w.a.clearUpdateRanges(); w.a.addUpdateRange(0, w.n * 4); w.a.needsUpdate = true; q.visible = w.n > 0; } }
    await step(64, "Drawing the city");
