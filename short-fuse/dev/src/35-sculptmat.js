
    /* ================================================================ *
     * THE FINISH ON SCULPTED MODELS
     * One shader for weapons, hands and people. A triangle's material number (tools/sculpt/mats.py)
     * picks the finish; nothing here is a texture of the model itself, so nothing blurs up close:
     *  - how fast the normal turns across a pixel is the surface's true curvature, so every
     *    bevel can wear bright and every groove can hold dirt, however near the lens is;
     *  - grain, plies, weave and machining are worked out in the model's own space;
     *  - a few photographed finishes (wood, steel, leather, cloth) are wrapped on from three sides.
     * Lighting is the same as for everything else that moves: the probe grid, the sun past the
     * static world, the live reflection map, and baked occlusion a vertex.
     * o: { vm: first-person (own lens, a light of its own), skin: skinned, fill: people's shade fill,
     *      tint: [cloth, cloth 2, leather, kit, the side's colour, head cloth] as [r, g, b] each }
     * ================================================================ */
    const GLSL_SCULPT = `
float gh(vec3 p){ p = fract(p * vec3(.1031, .1030, .0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
float gn(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(gh(i), gh(i + vec3(1,0,0)), f.x), mix(gh(i + vec3(0,1,0)), gh(i + vec3(1,1,0)), f.x), f.y), mix(mix(gh(i + vec3(0,0,1)), gh(i + vec3(1,0,1)), f.x), mix(gh(i + vec3(0,1,1)), gh(i + vec3(1,1,1)), f.x), f.y), f.z); }
// A photographed finish wrapped onto the model from three sides, in its own space so it stays put as the model moves.
// Returns brightness (0.5 = unchanged) in r and roughness in a; bump is the relief as an offset to the model's own normal.
vec4 tri(sampler2D t, vec3 p, vec3 dx, vec3 dy, vec3 n, out vec3 bump) {
  vec3 w = pow(abs(n), vec3(4.0)); w /= w.x + w.y + w.z + 1e-5;
  vec4 s = vec4(0.0); bump = vec3(0.0);
  if (w.x > 0.03) { vec4 q = textureGrad(t, p.zy, dx.zy, dy.zy); s += q * w.x; bump += vec3(0.0, q.b - 0.5, q.g - 0.5) * w.x; }
  if (w.y > 0.03) { vec4 q = textureGrad(t, p.xz, dx.xz, dy.xz); s += q * w.y; bump += vec3(q.g - 0.5, 0.0, q.b - 0.5) * w.y; }
  if (w.z > 0.03) { vec4 q = textureGrad(t, p.xy, dx.xy, dy.xy); s += q * w.z; bump += vec3(q.g - 0.5, q.b - 0.5, 0.0) * w.z; }
  return s;
}`;
    function sculptMaterial(o) {
      o = o || {};
      const defines = Object.assign({}, DEFINES()); if (o.vm) defines.SF_VM = 1; if (o.fill) defines.SF_FILL = 1;
      const det = !!(textures.dCloth && textures.dLeather && textures.dWood && textures.dSteel); if (det) defines.SF_DET = 1;
      const tint = (o.tint || [[0.3, 0.28, 0.22], [0.2, 0.2, 0.2], [0.2, 0.15, 0.1], [0.1, 0.1, 0.09], [0.5, 0.3, 0.1], [0.5, 0.45, 0.38]]).map((c) => V3(c[0], c[1], c[2]));
      return new THREE.ShaderMaterial({
        defines,
        uniforms: Object.assign({
          uTint: { value: tint }, uFade: { value: 1 }, uLit: { value: V3(1, 1, 1) }, uEmissive: { value: COL(0x000000) },
          uDtCloth: { value: det ? textures.dCloth.d : null }, uDtLeather: { value: det ? textures.dLeather.d : null }, uDtWood: { value: det ? textures.dWood.d : null }, uDtSteel: { value: det ? textures.dSteel.d : null },
        }, U),
        vertexShader: `
#include <common>
#include <skinning_pars_vertex>
uniform mat4 uVmProj;
attribute float aAo, aMat;
varying vec3 vWorld, vN, vObj, vObjN; varying float vAo, vMat;
void main(){
  vAo = aAo; vMat = aMat; vObj = position; vObjN = normal;
  vec3 transformed = position; vec3 objectNormal = normal;
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <skinning_vertex>
  vec4 w = modelMatrix * vec4(transformed, 1.0);
  vWorld = w.xyz; vN = normalize(mat3(modelMatrix) * objectNormal);
#ifdef SF_VM
  gl_Position = uVmProj * viewMatrix * w;
  gl_Position.z = gl_Position.z * 0.1 - gl_Position.w * 0.9;
#else
  gl_Position = projectionMatrix * viewMatrix * w;
#endif
}`,
        fragmentShader: GLSL_OUT + GLSL_LIGHT + GLSL_PROBE + GLSL_SCULPT + `
uniform vec3 uTint[6], uEmissive, uLit; uniform float uFade, uDebug; uniform vec4 uFlashPos; uniform vec3 uFlashCol; uniform mat4 modelMatrix;
#ifdef SF_DET
uniform sampler2D uDtCloth, uDtLeather, uDtWood, uDtSteel;
#endif
varying vec3 vWorld, vN, vObj, vObjN; varying float vAo, vMat;
void main(){
  vec3 N = normalize(vN); if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(cameraPosition - vWorld);
  int id = int(vMat + 0.5);
  // The surface's own curvature, in turns per metre: positive on an outside edge, negative in a groove.
  vec3 dpx = dFdx(vWorld), dpy = dFdy(vWorld), dnx = dFdx(N), dny = dFdy(N);
  float curv = 0.5 * (dot(dnx, dpx) / max(dot(dpx, dpx), 1e-12) + dot(dny, dpy) / max(dot(dpy, dpy), 1e-12));
  float n1 = gn(vObj * 90.0), n2 = gn(vObj * 420.0), n3 = gn(vObj * 19.0);
  vec3 ox = dFdx(vObj), oy = dFdy(vObj), on = normalize(vObjN);
  // D: what it scatters, F0: what it mirrors head-on, R: roughness. wearK: how readily its edges rub through to
  // wearC / wearF. coat: a clear layer on top (lacquer, glass).
  vec3 D = vec3(0.2), F0 = vec3(0.04), wearC = vec3(0.03), wearF = vec3(0.44, 0.44, 0.46), bump = vec3(0.0);
  float R = 0.6, wearK = 0.0, wearR = 0.4, coat = 0.0, dirtK = 0.6, sheen = 0.0;
  vec4 dt = vec4(0.5);
  if (id == 0) {                    // blued steel
    D = vec3(0.016, 0.017, 0.02); F0 = vec3(0.085, 0.088, 0.1); R = 0.54; wearK = 1.0;
#ifdef SF_DET
    dt = tri(uDtSteel, vObj * 6.0, ox * 6.0, oy * 6.0, on, bump); bump *= 0.9;
#endif
    R = clamp(R + (dt.a - 0.5) * 0.3 + (n3 - 0.5) * 0.2 + (n2 - 0.5) * 0.08, 0.32, 0.85); F0 *= 0.75 + 0.5 * dt.r; D *= 0.7 + 0.6 * dt.r;
  } else if (id == 1) {             // bare steel, machined: fine lines along the bore
    float st = gn(vObj * vec3(2600.0, 2600.0, 40.0));
    D = vec3(0.02); F0 = vec3(0.34, 0.34, 0.36) * (0.84 + 0.24 * st); R = 0.42 + 0.2 * st + (n3 - 0.5) * 0.14; wearK = 0.15; dirtK = 1.0;
  } else if (id == 2) {             // polymer: a fine moulded grain
    D = vec3(0.021, 0.022, 0.024) * (0.9 + 0.2 * n3); F0 = vec3(0.04); R = 0.56 + (n2 - 0.5) * 0.14; wearK = 0.55; wearC = vec3(0.06, 0.062, 0.066); wearF = vec3(0.04); wearR = 0.42;
    vec3 g = vec3(gn(vObj * 2200.0), gn(vObj * 2200.0 + 7.3), gn(vObj * 2200.0 + 13.7)) - 0.5; bump = g * 0.35 * clamp(1.0 - length(ox) * 1400.0, 0.0, 1.0);
  } else if (id == 3 || id == 4) {  // wood under lacquer (3: red laminate, 4: oiled walnut)
#ifdef SF_DET
    // (the photograph's grain runs up the picture: the model is turned a quarter about its width before it is wrapped,
    // so that on the long faces the grain runs along the weapon, and stretched so that it runs long)
    const vec3 gs = vec3(11.0, 3.6, 11.0);
    dt = tri(uDtWood, vec3(vObj.x, vObj.z, -vObj.y) * gs, vec3(ox.x, ox.z, -ox.y) * gs, vec3(oy.x, oy.z, -oy.y) * gs, vec3(on.x, on.z, -on.y), bump); bump = vec3(bump.x, -bump.z, bump.y);
#endif
    float ply = gn(vObj * vec3(260.0, 180.0, 6.0)), streak = gn(vObj * vec3(70.0, 50.0, 1.8) + 9.0);
    float tone = clamp(dt.r * 1.5 - 0.25 + (streak - 0.5) * 0.5 + (ply - 0.5) * 0.3, 0.0, 1.0);
    D = id == 3 ? mix(vec3(0.046, 0.017, 0.008), vec3(0.155, 0.06, 0.025), tone) : mix(vec3(0.05, 0.026, 0.013), vec3(0.2, 0.105, 0.05), tone);
    R = clamp(dt.a * 0.7 + 0.34, 0.44, 0.86); coat = id == 3 ? 0.14 : 0.1;          // a worn finish: its colour holds in sun and shade alike, it does not mirror the sky wearK = 0.5; wearC = D * 1.5 + 0.03; wearF = vec3(0.04); wearR = 0.7; bump *= id == 3 ? 0.5 : 1.3;
  } else if (id == 5) {             // dark anodised aluminium
    D = vec3(0.028, 0.029, 0.032) * (0.9 + 0.2 * n3); F0 = vec3(0.085, 0.087, 0.092); R = 0.6 + (n3 - 0.5) * 0.14 + (n2 - 0.5) * 0.1; wearK = 0.9; wearF = vec3(0.5, 0.51, 0.52); wearR = 0.4;
  } else if (id == 6) {             // rubber
    D = vec3(0.016) * (0.9 + 0.2 * n3); R = 0.86; dirtK = 0.3;
  } else if (id == 7) {             // brass
    D = vec3(0.0); F0 = vec3(0.86, 0.6, 0.26) * (0.85 + 0.2 * n3); R = 0.27 + (n1 - 0.5) * 0.1;
  } else if (id == 8) {             // coated glass
    D = vec3(0.003, 0.004, 0.006); F0 = vec3(0.03, 0.05, 0.06); R = 0.05; coat = 1.0; dirtK = 0.0;
  } else if (id == 24) {            // a smoked lens
    D = vec3(0.005, 0.006, 0.007); F0 = vec3(0.05, 0.055, 0.06); R = 0.07; coat = 1.0; dirtK = 0.0;
  } else if (id == 25) {            // waxed paper round a blasting stick: dull red, a little sheen, the grain of the paper running round it
    float fb = gn(vObj * vec3(900.0, 900.0, 60.0));
    D = vec3(0.3, 0.036, 0.026) * (0.78 + 0.3 * n3 + 0.16 * fb); R = 0.5 + (n2 - 0.5) * 0.2; coat = 0.2; dirtK = 1.1;
  } else if (id == 9) {             // inside a hole
    D = vec3(0.004); F0 = vec3(0.004); R = 1.0; dirtK = 0.0;
  } else if (id == 10 || (id >= 17 && id <= 19)) {   // paint: olive, red, sand, white
    D = (id == 10 ? vec3(0.062, 0.078, 0.04) : id == 17 ? vec3(0.42, 0.035, 0.022) : id == 18 ? vec3(0.36, 0.28, 0.17) : vec3(0.6, 0.58, 0.5)) * (0.85 + 0.3 * n3); R = 0.52 + (n2 - 0.5) * 0.16; wearK = 0.8; wearC = vec3(0.02); wearF = vec3(0.45, 0.45, 0.47);
  } else if (id == 23) {            // a hard shell in the kit's colour: helmet, plates, pads
    D = uTint[3] * 1.5 * (0.85 + 0.3 * n3); R = 0.5 + (n2 - 0.5) * 0.14; wearK = 0.7; wearC = uTint[3] * 3.0 + 0.03; wearF = vec3(0.05); wearR = 0.42;
  } else if (id == 11 || id == 12 || id == 21) { // glove leather, the suede of its palm; boot leather
#ifdef SF_DET
    dt = tri(uDtLeather, vObj * 9.0, ox * 9.0, oy * 9.0, on, bump); bump *= 1.5;
#endif
    D = (id == 21 ? uTint[2] * 0.6 : uTint[2]) * (id == 12 ? 0.62 : 1.0) * (0.6 + 0.8 * dt.r) * (0.9 + 0.2 * n3); R = id == 12 ? 0.92 : clamp(dt.a * 0.8 + 0.2, 0.34, 0.9); wearK = id == 12 ? 0.0 : 0.6; wearC = D * 1.8 + 0.02; wearF = vec3(0.04); wearR = 0.6;
  } else if (id == 13 || id == 14 || id == 20 || id == 22) { // cloth: jacket, trousers, the side's colour, head cloth
#ifdef SF_DET
    dt = tri(uDtCloth, vObj * 8.0, ox * 8.0, oy * 8.0, on, bump); bump *= 2.1;
#endif
    // worn cloth is never one colour: the weave, broad patches faded by sun and washing, and dust in the low places
    float fade = gn(vObj * 6.3 + 3.1) * 0.6 + n3 * 0.4;
    D = uTint[id == 13 ? 0 : id == 14 ? 1 : id == 20 ? 4 : 5] * (0.5 + 1.0 * dt.r) * (0.8 + 0.42 * fade); D = mix(D, vec3(dot(D, vec3(0.33))) * 1.15, 0.16 * fade);
    R = clamp(dt.a + 0.2, 0.62, 0.98); dirtK = 1.0; sheen = 1.0;
  } else if (id == 15) {            // webbing: a coarse woven strap
    float wv = sin(dot(vObj, vec3(1500.0, 2100.0, 900.0))) * sin(dot(vObj, vec3(-2100.0, 1500.0, 1300.0))) * clamp(1.0 - length(ox) * 900.0, 0.0, 1.0);
    D = uTint[3] * (0.88 + 0.2 * wv) * (0.9 + 0.2 * n3); R = 0.86; dirtK = 0.9;
  } else {                          // skin
    D = vec3(0.42, 0.25, 0.17) * (0.92 + 0.14 * n3); R = 0.55; dirtK = 0.4;
  }
  // Wear and dirt, from the curvature: broken up by grain so no edge wears evenly.
  // (Seen from across a street a pixel is wider than a bevel, and every edge would read as worn: there the wear and the dirt fade out.)
  float grit = n1 * 0.6 + n2 * 0.4, fine = clamp(1.6 - length(dpx) * 700.0, 0.12, 1.0);
  wearK *= fine; dirtK *= 0.4 + 0.6 * fine;
  float wear = smoothstep(380.0, 1500.0, curv + (grit - 0.5) * 380.0) * wearK * 0.8;
  wear = max(wear, smoothstep(0.86, 0.97, grit * 0.5 + n3 * 0.5 + wearK * 0.06) * wearK * 0.22);      // the odd scuff on a flat
  float dirt = smoothstep(160.0, 900.0, -curv + (n3 - 0.5) * 200.0) * dirtK;
  D = mix(D, wearC, wear); F0 = mix(F0, wearF, wear); R = mix(R, wearR, wear);
  D *= 1.0 - 0.55 * dirt; F0 *= 1.0 - 0.6 * dirt; R = mix(R, 0.9, dirt * 0.6);
  N = normalize(N + mat3(modelMatrix) * bump * (1.0 - wear * 0.6));
  R = clamp(R, 0.04, 1.0);

  float ndl = max(dot(N, uSunDir), 0.0), ndv = max(dot(N, V), 1e-3);
  vec3 sun3 = ndl > 0.0 ? staticSun(vWorld, N) : vec3(0.0);
#if !defined(SF_VM) && !defined(SF_FILL)
  if (uShUse > 0.5) sun3 *= peopleSun(vWorld);
#endif
  float sun = max(sun3.r, max(sun3.g, sun3.b));
  vec3 ind = max(probeLight(vWorld, N) * uLit, vec3(0.06, 0.056, 0.052));
#ifdef SF_VM
  ind = max(ind, vec3(0.085, 0.087, 0.092)) + vec3(0.025) * (0.5 + 0.5 * N.y);
#endif
#ifdef SF_FILL
  ind = max(ind, vec3(0.085, 0.088, 0.096));
#endif
  // Baked occlusion: hollows and joins get less of the sky, and the sun does not reach into them at a glancing angle.
  float ao = vAo, so = clamp(pow(ndv + ao, 1.5) - 1.0 + ao, 0.0, 1.0);          // what a mirror-like surface can still see past its neighbours
  ind *= 0.25 + 0.75 * ao;
  sun3 *= clamp(ndl + 2.2 * ao * ao - 0.5, 0.0, 1.0);
  vec3 fl = uFlashPos.xyz - vWorld; float fd = dot(fl, fl);
  vec3 flash = uFlashCol * uFlashPos.w * max(dot(N, fl * inversesqrt(max(fd, 1e-4))), 0.0) / (1.0 + fd * 2.5);
  vec3 c = D * (uSunE * ndl * sun3 + ind + flash);
  // cloth catches light along its edges, where the nap stands across the view
  if (sheen > 0.0) c += D * (ind + uSunE * sun3 * (0.25 + 0.75 * ndl)) * pow(1.0 - ndv, 3.0) * 0.9 * sheen;
  vec3 H = normalize(V + uSunDir); float a = max(R * R, 0.02), ndh = max(dot(N, H), 0.0), vdh = max(dot(V, H), 0.0);
  vec3 fres = F0 + (1.0 - F0) * pow(1.0 - vdh, 5.0);
  c += uSunE * ndl * sun3 * min(ggx(ndh, a), 40.0) * fres * 0.25;
  vec3 Rv = reflect(-V, N);
#ifdef SF_VM
  float seen = uEnvOn > 0.5 ? 1.0 : 0.3 + 0.7 * min(1.0, length(ind) * 1.1);
#else
  float seen = 0.3 + 0.7 * min(1.0, length(ind) * 1.1);
#endif
  vec3 fe = F0 + (max(vec3(1.0 - R), F0) - F0) * pow(1.0 - ndv, 5.0);
#ifdef SF_FILL
  fe *= 0.45; coat *= 0.4;              // (across a street a dark weapon is dark, not a strip of sky)
#endif
  c += envColor(Rv, R, sun) * fe * seen * so;
  c += F0 * flash * 0.6;
  if (coat > 0.0) {
    // The clear coat: a second, sharp reflection over whatever is under it.
    float cf = (0.04 + 0.96 * pow(1.0 - ndv, 5.0)) * coat;
    c += envColor(Rv, 0.1, sun) * cf * seen * so + uSunE * ndl * sun3 * min(ggx(ndh, 0.012), 60.0) * (0.04 + 0.96 * pow(1.0 - vdh, 5.0)) * coat * 0.25;
  }
#ifdef SF_VM
  {
    // What you hold is lit as a subject, not as scenery: besides the sun, a soft light from over your shoulder,
    // as bright as the place you are standing in, so its shape and finish read whichever way you face.
    vec3 kd = normalize(vec3(-0.42, 0.6, 0.68) * mat3(viewMatrix));
    vec3 kc = uSunE * 0.2 * sun + ind * 0.7;
    float kl = clamp(dot(N, kd) * 0.62 + 0.38, 0.0, 1.0);
    c += D * kc * kl * kl * (0.5 + 0.5 * ao);
    vec3 kh = normalize(V + kd); float kf = pow(1.0 - max(dot(V, kh), 0.0), 5.0);
    c += kc * min(ggx(max(dot(N, kh), 0.0), a), 24.0) * (F0 + (1.0 - F0) * kf) * max(dot(N, kd), 0.0) * 0.25 * so;
    if (coat > 0.0) c += kc * min(ggx(max(dot(N, kh), 0.0), 0.02), 40.0) * (0.04 + 0.96 * kf) * coat * max(dot(N, kd), 0.0) * 0.25 * so;
  }
#endif
#ifdef SF_FILL
  c += (D + 0.02) * vec3(0.55, 0.62, 0.75) * pow(1.0 - ndv, 3.0) * (0.25 + 0.75 * clamp(N.y + 0.6, 0.0, 1.0)) * 0.9;
#endif
  c += uEmissive;
#ifndef SF_VM
  c = applyFog(c, vWorld, cameraPosition);
#endif
#ifdef SF_DEBUG
  if (uDebug > 5.5) c = uDebug < 6.5 ? vec3(ao) * 2.0 : uDebug < 7.5 ? (N * 0.5 + 0.5) * 2.0 : uDebug < 8.5 ? D * 2.0 : vec3(wear, dirt, clamp(curv * 0.001 + 0.5, 0.0, 1.0)) * 2.0;
#endif
  if (uFade < 0.999 && fract(dot(floor(gl_FragCoord.xy), vec2(0.7548777, 0.5698403))) > uFade) discard;
  gl_FragColor = vec4(sfOut(c), 1.0);
}`,
      });
    }
