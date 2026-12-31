
    /* ================================================================ *
     * RENDERER
     * The scene is drawn in linear light into a floating-point target (multisampled where
     * the device allows), then bloomed, exposed, tone-mapped and graded in one last pass.
     * The HUD is DOM and never goes through any of this.
     * ================================================================ */
    const canvas = ctx.createCanvas({ layer: "background", touchAction: "none", input: "passthrough" });
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, stencil: false, depth: false, powerPreference: "high-performance" });
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.autoClear = false;
    renderer.info.autoReset = false;
    const GLX = { hdr: !(TEST && TEST.ldr) && (renderer.extensions.has("EXT_color_buffer_float") || renderer.extensions.has("EXT_color_buffer_half_float")), aniso: renderer.capabilities.getMaxAnisotropy() };
    // 2 = everything; 1 = lighter antialiasing and resolution; 0 = the floor. Chosen at start, lowered if frames run long.
    const quality = { tier: 2, msaa: 4, maxDpr: 2, bloom: true, maskSize: 2048 };
    let tierUniform = null;         // the shaders' copy of the tier, once the shared uniforms exist
    function setTier(t) {
      quality.tier = t;
      quality.msaa = t >= 2 ? 4 : t === 1 ? 2 : 0; quality.maxDpr = t >= 2 ? 2 : t === 1 ? 1.6 : 1.25; quality.bloom = t >= 1;
      if (tierUniform) tierUniform.value = t;
    }
    { const cores = navigator.hardwareConcurrency || 4, mem = navigator.deviceMemory || 4; setTier(TEST && TEST.tier !== undefined ? TEST.tier : cores <= 4 && mem <= 3 ? 1 : 2); }

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(82, 0.46, 0.06, 420);
    camera.rotation.order = "YXZ";
    scene.add(camera);
    const view = { w: 1, h: 1, pw: 1, ph: 1, scale: 1, baseFov: 82, fov: 82, portrait: true };
    function fovFor(aspect) { return aspect < 1 ? 82 : clamp(2 * Math.atan(Math.tan(50 * DEG) / aspect) / DEG, 50, 74); }

    // Uniforms every scene material shares.
    const U = {
      uTime: { value: 0 }, uExposure: { value: 0.4 }, uDebug: { value: 0 },
      uSunDir: { value: V3(MAP.LIGHT.sun[0], MAP.LIGHT.sun[1], MAP.LIGHT.sun[2]).normalize() }, uSunE: { value: V3(MAP.LIGHT.sunE[0], MAP.LIGHT.sunE[1], MAP.LIGHT.sunE[2]) },
      uZenith: { value: V3(...MAP.LIGHT.zenith) }, uHorizon: { value: V3(...MAP.LIGHT.horizon) }, uGlow: { value: V3(...MAP.LIGHT.glow) },
      uLightMap: { value: null }, uSunMask: { value: null }, uLmScale: { value: 2 },
      uProbeR: { value: null }, uProbeG: { value: null }, uProbeB: { value: null }, uProbeMin: { value: V3() }, uProbeInv: { value: V3() }, uProbeScale: { value: 2.5 },
      uDepthMap: { value: null }, uSunMat: { value: new THREE.Matrix4() }, uDepthTexel: { value: 1 / 2048 }, uVeilDepth: { value: null }, uVeilTint: { value: null },
      uCapA: { value: [0, 1, 2, 3].map(() => new THREE.Vector4()) }, uCapB: { value: [0, 1, 2, 3].map(() => new THREE.Vector4()) },
      uFogLit: { value: 1 }, uFogDensity: { value: 0.0021 },
      uEnv: { value: null }, uEnvOn: { value: 0 },
      uShAtlas: { value: null }, uShM: { value: [0, 1, 2, 3].map(() => new THREE.Matrix4()) }, uShOn: { value: new THREE.Vector4(0, 0, 0, 0) }, uShUse: { value: 0 }, uFeet: { value: [0, 1, 2, 3, 4, 5, 6, 7].map(() => new THREE.Vector4(0, -99, 0, 0)) },
      uQ: { value: 2 }, uDrift: { value: null }, uDriftRect: { value: new THREE.Vector4(0, 0, 1, 1) },
      uVmProj: { value: new THREE.Matrix4() }, uFlashPos: { value: new THREE.Vector4(0, -99, 0, 0) }, uFlashCol: { value: V3(1.0, 0.62, 0.28) },
    };
    tierUniform = U.uQ; U.uQ.value = quality.tier;
    // What every scene shader writes through: straight linear light with an HDR target, or tone-mapped on the spot without one.
    const GLSL_OUT = `
uniform float uExposure;
vec3 sfTone(vec3 x) {
  // A filmic curve with a gentle shoulder and a firm toe (after Uchimura).
  const float P = 1.0, a = 1.08, m = 0.24, l = 0.36, c = 1.42, b = 0.0;
  float l0 = ((P - m) * l) / a, S0 = m + l0, S1 = m + a * l0, C2 = (a * P) / (P - S1), CP = -C2 / P;
  vec3 w0 = 1.0 - smoothstep(vec3(0.0), vec3(m), x), w2 = step(vec3(m + l0), x), w1 = 1.0 - w0 - w2;
  vec3 T = m * pow(x / m, vec3(c)) + b, S = P - (P - S1) * exp(CP * (x - S0)), L = m + a * (x - m);
  return T * w0 + L * w1 + S * w2;
}
vec3 sfOut(vec3 c) {
#ifdef SF_LDR
  return sfTone(c * uExposure);
#else
  return c;
#endif
}`;
    const DEFINES = () => Object.assign(GLX.hdr ? {} : { SF_LDR: 1 }, TEST ? { SF_DEBUG: 1 } : {});

    /* ---- post ---- */
    const post = (() => {
      const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), sc = new THREE.Scene();
      const tri = new THREE.Mesh(new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3)), null);
      tri.frustumCulled = false; sc.add(tri);
      const VS = "varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }";
      const mat = (fs, uniforms) => new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: fs, uniforms, depthTest: false, depthWrite: false, defines: DEFINES() });
      const type = GLX.hdr ? THREE.HalfFloatType : THREE.UnsignedByteType;
      let sceneRT = null; const levels = [];
      const mDown = mat(`varying vec2 vUv; uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uKnee;
void main(){
  vec3 a = texture2D(tSrc, vUv + uTexel * vec2(-1.0, -1.0)).rgb, b = texture2D(tSrc, vUv + uTexel * vec2(1.0, -1.0)).rgb, c = texture2D(tSrc, vUv + uTexel * vec2(-1.0, 1.0)).rgb, d = texture2D(tSrc, vUv + uTexel * vec2(1.0, 1.0)).rgb;
  vec3 s = (a + b + c + d) * 0.25;
  if (uKnee > 0.0) { float l = max(s.r, max(s.g, s.b)); s *= max(0.0, l - uKnee) / max(l, 1e-4); s = min(s, vec3(24.0)); }
  gl_FragColor = vec4(s, 1.0);
}`, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uKnee: { value: 0 } });
      const mUp = mat(`varying vec2 vUv; uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uGain;
void main(){
  vec3 s = texture2D(tSrc, vUv).rgb * 4.0;
  s += (texture2D(tSrc, vUv + uTexel * vec2(1.0, 0.0)).rgb + texture2D(tSrc, vUv - uTexel * vec2(1.0, 0.0)).rgb + texture2D(tSrc, vUv + uTexel * vec2(0.0, 1.0)).rgb + texture2D(tSrc, vUv - uTexel * vec2(0.0, 1.0)).rgb) * 2.0;
  s += texture2D(tSrc, vUv + uTexel).rgb + texture2D(tSrc, vUv - uTexel).rgb + texture2D(tSrc, vUv + uTexel * vec2(1.0, -1.0)).rgb + texture2D(tSrc, vUv + uTexel * vec2(-1.0, 1.0)).rgb;
  gl_FragColor = vec4(s / 16.0 * uGain, 1.0);
}`, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uGain: { value: 1 } });
      mUp.blending = THREE.AdditiveBlending; mUp.transparent = true;
      // Shafts of light: from each pixel, walk towards where the sun stands on screen (or away from the point
      // opposite it, when the sun is behind you) and gather whatever bright sky lies along the way.
      const mRay = mat(`varying vec2 vUv; uniform sampler2D tSrc; uniform vec4 uSunS; uniform float uExposure;
float h12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
void main(){
  vec2 to = (uSunS.xy - vUv) * uSunS.w; float len = length(to);
  vec2 d = to / max(len, 1e-4) * min(len, 0.7) * (0.92 / 16.0), p = vUv + d * h12(gl_FragCoord.xy);
  vec3 c = vec3(0.0); float w = 1.0;
  for (int i = 0; i < 16; i++) {
    // Only what is far brighter than a sunlit wall or a cloud feeds a shaft: the sky hard by the sun, or daylight seen from indoors.
    if (p.x > 0.0 && p.x < 1.0 && p.y > 0.0 && p.y < 1.0) { vec3 s = min(texture2D(tSrc, p).rgb, vec3(10.0)); c += s * smoothstep(1.0, 1.7, max(s.r, max(s.g, s.b)) * uExposure) * w; }
    w *= 0.93; p += d;
  }
  gl_FragColor = vec4(c * (uSunS.z / 16.0), 1.0);
}`, { tSrc: { value: null }, uSunS: { value: new THREE.Vector4(0.5, 0.5, 0, 1) }, uExposure: U.uExposure });
      const mBlur = mat(`varying vec2 vUv; uniform sampler2D tSrc; uniform vec2 uDir;
void main(){ vec3 c = texture2D(tSrc, vUv).rgb * 0.227; c += (texture2D(tSrc, vUv + uDir * 1.385).rgb + texture2D(tSrc, vUv - uDir * 1.385).rgb) * 0.316; c += (texture2D(tSrc, vUv + uDir * 3.23).rgb + texture2D(tSrc, vUv - uDir * 3.23).rgb) * 0.0703; gl_FragColor = vec4(c, 1.0); }`, { tSrc: { value: null }, uDir: { value: new THREE.Vector2() } });
      const rays = []; const sunP = V3(), fwd = V3();
      const mFinal = mat(GLSL_OUT + `
varying vec2 vUv; uniform sampler2D tScene, tBloom, tRays; uniform float uBloom, uTime, uFlash, uSat, uRays, uSharp; uniform vec2 uRes; uniform vec3 uTint;
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
// Bright values folded into 0..1 and back, so that an edge against the sky is sharpened like any other.
vec3 fold(vec3 x){ return x / (1.0 + max(x.r, max(x.g, x.b))); }
void main(){
  vec3 c = texture2D(tScene, vUv).rgb;
  if (uSharp > 0.0) {
    // Sharpen by the contrast already there: most where the picture is soft, hardly at all across a hard edge.
    vec2 px = 1.0 / uRes; c = fold(c);
    vec3 a = fold(texture2D(tScene, vUv + vec2(0.0, px.y)).rgb), b = fold(texture2D(tScene, vUv - vec2(px.x, 0.0)).rgb), d = fold(texture2D(tScene, vUv + vec2(px.x, 0.0)).rgb), e = fold(texture2D(tScene, vUv - vec2(0.0, px.y)).rgb);
    vec3 mn = min(c, min(min(a, b), min(d, e))), mx = max(c, max(max(a, b), max(d, e)));
    vec3 w = sqrt(clamp(min(mn, 1.0 - mx) / max(mx, 1e-4), 0.0, 1.0)) * (-1.0 / mix(8.0, 5.0, uSharp));
    c = clamp((c + (a + b + d + e) * w) / (1.0 + 4.0 * w), 0.0, 0.996);
    c = c / (1.0 - max(c.r, max(c.g, c.b)));
  }
#ifndef SF_LDR
  c += texture2D(tBloom, vUv).rgb * uBloom;
  if (uRays > 0.0) c += texture2D(tRays, vUv).rgb * vec3(1.0, 0.88, 0.66) * uRays;
  c = sfTone(c * uExposure);
#else
  c += texture2D(tBloom, vUv).rgb * uBloom * 0.5;
#endif
  // Grade: a touch more colour, cool shade and warm light, then the corners and the grain.
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, uSat);
  c *= mix(vec3(0.97, 0.99, 1.04), vec3(1.06, 1.005, 0.92), smoothstep(0.05, 0.75, l));
  c = mix(c, uTint, uFlash);
  vec2 q = vUv - 0.5; q.x *= uRes.x / uRes.y * 0.9;
  c *= 1.0 - 0.34 * smoothstep(0.38, 1.05, length(q) * 1.25);
  c = pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2));
  c += (hash12(vUv * uRes + fract(uTime) * 91.7) - 0.5) * 0.022;
  gl_FragColor = vec4(c, 1.0);
}`, { tScene: { value: null }, tBloom: { value: null }, tRays: { value: null }, uRays: { value: 0 }, uSharp: { value: 0 }, uExposure: U.uExposure, uBloom: { value: 0.055 }, uTime: U.uTime, uRes: { value: new THREE.Vector2(1, 1) }, uFlash: { value: 0 }, uTint: { value: V3(1, 1, 1) }, uSat: { value: 1.14 } });
      function resizeTargets(w, h) {
        if (sceneRT) sceneRT.dispose();
        for (const l of levels) l.dispose(); levels.length = 0;
        for (const l of rays) l.dispose(); rays.length = 0;
        if (GLX.hdr && quality.tier >= 1) for (let i = 0; i < 2; i++) rays.push(new THREE.WebGLRenderTarget(Math.max(2, w >> 2), Math.max(2, h >> 2), { type, format: THREE.RGBAFormat, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false }));
        let samples = quality.msaa;
        sceneRT = new THREE.WebGLRenderTarget(w, h, { type, format: THREE.RGBAFormat, depthBuffer: true, samples, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });
        let lw = Math.max(2, w >> 1), lh = Math.max(2, h >> 1);
        for (let i = 0; i < (quality.bloom ? 5 : 0); i++) { levels.push(new THREE.WebGLRenderTarget(lw, lh, { type, format: THREE.RGBAFormat, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false })); lw = Math.max(2, lw >> 1); lh = Math.max(2, lh >> 1); }
        mFinal.uniforms.uRes.value.set(w, h); mFinal.uniforms.uSharp.value = GLX.hdr && quality.tier >= 1 && !(TEST && TEST.noSharp) ? 0.55 : 0;
      }
      const pass = (material, target) => { tri.material = material; renderer.setRenderTarget(target); renderer.render(sc, cam); };
      return {
        resizeTargets, final: mFinal, pass, tri, sc, cam,
        get target() { return sceneRT; },
        finish() {
          if (levels.length) {
            let src = sceneRT.texture, sw = sceneRT.width, sh = sceneRT.height;
            for (let i = 0; i < levels.length; i++) { mDown.uniforms.tSrc.value = src; mDown.uniforms.uTexel.value.set(0.5 / sw, 0.5 / sh); mDown.uniforms.uKnee.value = i === 0 ? 1.15 : 0; pass(mDown, levels[i]); src = levels[i].texture; sw = levels[i].width; sh = levels[i].height; }
            for (let i = levels.length - 1; i > 0; i--) { mUp.uniforms.tSrc.value = levels[i].texture; mUp.uniforms.uTexel.value.set(1 / levels[i].width, 1 / levels[i].height); mUp.uniforms.uGain.value = 1; pass(mUp, levels[i - 1]); }
            mFinal.uniforms.tBloom.value = levels[0].texture;
          } else mFinal.uniforms.tBloom.value = null;
          mFinal.uniforms.uRays.value = 0;
          if (rays.length && !(TEST && TEST.noRays)) {
            // Where the sun's rays vanish to on screen. Behind you, they fan out from the opposite point instead, and more faintly.
            fwd.set(0, 0, -1).applyQuaternion(camera.quaternion); const f = fwd.dot(U.uSunDir.value), back = f < 0;
            sunP.copy(U.uSunDir.value).multiplyScalar(back ? -500 : 500).add(camera.position).project(camera);
            const k = back ? 0.3 * sstep(0.15, 0.7, -f) : sstep(0.05, 0.6, f);
            if (k > 0.01) {
              mRay.uniforms.tSrc.value = sceneRT.texture; mRay.uniforms.uSunS.value.set(sunP.x * 0.5 + 0.5, sunP.y * 0.5 + 0.5, k, back ? -1 : 1); pass(mRay, rays[0]);
              mBlur.uniforms.tSrc.value = rays[0].texture; mBlur.uniforms.uDir.value.set(1.2 / rays[0].width, 0); pass(mBlur, rays[1]);
              mBlur.uniforms.tSrc.value = rays[1].texture; mBlur.uniforms.uDir.value.set(0, 1.2 / rays[0].height); pass(mBlur, rays[0]);
              mFinal.uniforms.tRays.value = rays[0].texture; mFinal.uniforms.uRays.value = 0.45;
            }
          }
          mFinal.uniforms.tScene.value = sceneRT.texture;
          pass(mFinal, null);
        },
      };
    })();

    /* ---- what shiny things see ----
     * A small cube map of the world around the camera, redrawn one face a frame. Only the standing world and the
     * sky are in it (layer 1). Two maps take turns: one is read while the other is drawn, so a surface that
     * reflects can itself appear in reflections without a texture being read and written at once. */
    const env = (() => {
      const off = { on: false, update() {} };
      if (!GLX.hdr || (TEST && TEST.noEnv)) return off;
      let a, b;
      try {
        const mk = () => new THREE.WebGLCubeRenderTarget(64, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
        a = mk(); b = mk();
      } catch (e) { return off; }
      const cam = new THREE.CubeCamera(0.15, 420, b);
      cam.coordinateSystem = renderer.coordinateSystem; cam.updateCoordinateSystem();
      for (const c of cam.children) c.layers.set(1);
      U.uEnv.value = a.texture;
      let face = 0, have = false, tick = 0; const at = V3(0, -999, 0);
      return {
        on: true,
        update(pos) {
          if (quality.tier < 1) { U.uEnvOn.value = 0; return; }
          const jump = !have || pos.distanceToSquared(at) > 16;          // first frame, a respawn: all six at once
          if (!jump && quality.tier < 2 && (tick++ & 1)) return;
          if (jump) face = 0;
          if (face === 0) { cam.position.copy(pos); cam.updateMatrixWorld(true); at.copy(pos); }
          // The map is of the steady world: a flash caught on one face and not the next would show as a hard-edged block in every mirror.
          const fw = U.uFlashPos.value.w; U.uFlashPos.value.w = 0;
          for (let n = jump ? 6 : 1; n > 0; n--) { renderer.setRenderTarget(b, face); renderer.clear(); renderer.render(scene, cam.children[face]); face++; }
          U.uFlashPos.value.w = fw;
          if (face >= 6) { face = 0; const t = a; a = b; b = t; U.uEnv.value = a.texture; have = true; U.uEnvOn.value = 1; }
        },
      };
    })();

    function resize() {
      view.w = Math.max(1, ctx.width); view.h = Math.max(1, ctx.height); view.portrait = view.h >= view.w;
      // (nativeDpr is the screen's own density; dpr may be a rounder figure the host prefers. The tier decides how much of it is drawn.)
      const dpr = TEST && TEST.fixedRes ? (ctx.dpr || 1) : Math.min(ctx.nativeDpr || ctx.dpr || 1, quality.maxDpr) * view.scale;
      renderer.setPixelRatio(dpr);
      renderer.setSize(view.w, view.h, false);
      view.pw = Math.max(2, Math.round(view.w * dpr)); view.ph = Math.max(2, Math.round(view.h * dpr));
      post.resizeTargets(view.pw, view.ph);
      camera.aspect = view.w / view.h;
      view.baseFov = fovFor(camera.aspect);
      camera.fov = view.fov = view.baseFov;
      camera.updateProjectionMatrix();
      bus.emit("resize");
    }
    ctx.onDestroy(() => { renderer.dispose(); });
