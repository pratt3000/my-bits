
    /* ================================================================ *
     * MATERIALS
     * Two families. The static world reads baked light: the indirect lightmap and a sun
     * mask filtered into the same atlas at load. Things that move read the probe grid and
     * test the sun against a depth map of the static world. Both add soft capsule shadows
     * under the four players.
     * ================================================================ */
    const GLSL_LIGHT = `
uniform vec3 uSunDir, uSunE, uZenith, uHorizon, uGlow;
uniform float uFogDensity, uFogLit, uTime;
uniform vec4 uCapA[4], uCapB[4];
// The sun through the four players' bodies, as capsules: x = how much sun gets past, y = contact shade for skylight.
uniform sampler2D uShAtlas; uniform mat4 uShM[4]; uniform vec4 uShOn, uFeet[8]; uniform float uShUse;
float unpackD(vec4 v) { return dot(v, vec4(1.0, 1.0 / 255.0, 1.0 / 65025.0, 1.0 / 16581375.0)); }
// The four people's own sun shadows, read from the squares drawn for them from the sun's side (52-chars.js):
// a figure throws a figure's shadow, weapon and all, on ground and wall alike.
float peopleSun(vec3 p) {
  float s = 1.0;
  for (int i = 0; i < 4; i++) {
    if (uShOn[i] < 0.5) continue;
    vec4 q = uShM[i] * vec4(p, 1.0);
    if (q.x <= 0.02 || q.x >= 0.98 || q.y <= 0.02 || q.y >= 0.98 || q.z >= 1.0 || q.z <= 0.0) continue;
    vec2 uv = q.xy * 0.5 + vec2(mod(float(i), 2.0), floor(float(i) * 0.5)) * 0.5; float z = q.z - 0.0045, e = 0.9 / 512.0;
    float lit = step(z, unpackD(texture2D(uShAtlas, uv))) * 2.0 + step(z, unpackD(texture2D(uShAtlas, uv + vec2(e, e * 0.4)))) + step(z, unpackD(texture2D(uShAtlas, uv + vec2(-e * 0.4, e))))
      + step(z, unpackD(texture2D(uShAtlas, uv + vec2(-e, -e * 0.4)))) + step(z, unpackD(texture2D(uShAtlas, uv + vec2(e * 0.4, -e))));
    s = min(s, lit / 6.0);
  }
  return s;
}
// Where a boot meets the floor the sky cannot get in: a small dark patch under each of the eight feet.
float feetShade(vec3 p, vec3 n) {
  float a = 1.0;
  for (int i = 0; i < 8; i++) {
    if (uFeet[i].w <= 0.0) continue;
    vec3 d = uFeet[i].xyz - p; float d2 = dot(d, d);
    if (d2 > 0.2) continue;
    a *= 1.0 - uFeet[i].w * clamp(0.021 / (d2 + 0.012), 0.0, 1.0) * clamp(dot(n, d) * inversesqrt(d2 + 1e-4) * 1.6 + 0.3, 0.0, 1.0);
  }
  return a;
}
vec2 capsuleShade(vec3 p, vec3 n) {
  float sun = 1.0, amb = 1.0;
  for (int i = 0; i < 4; i++) {
    if (uCapB[i].w <= 0.0) continue;
    vec3 a = uCapA[i].xyz, ab = uCapB[i].xyz - a; float r = uCapB[i].w;
    vec3 pa = p - a;
    if (dot(pa, pa) > 36.0) continue;
    // Closest approach between the ray p + t*sun and the segment a..b.
    float d1 = dot(ab, ab), d2 = dot(ab, uSunDir), d3 = dot(ab, pa), d4 = dot(uSunDir, pa);
    float den = d1 - d2 * d2;
    float s = clamp(den > 1e-5 ? (d3 - d2 * d4) / den : 0.0, 0.0, 1.0);
    float t = max(0.0, d2 * s - d4);
    s = clamp((d3 + d2 * t) / d1, 0.0, 1.0);
    float dist = length(pa + uSunDir * t - ab * s);
    float pen = r * 0.35 + t * 0.07;
    sun *= mix(1.0, smoothstep(r - pen, r + pen, dist), smoothstep(0.02, 0.25, t) * uCapA[i].w);
    // Skylight is blocked a little close to the body, mostly under the feet.
    float sc = clamp(dot(pa, ab) / d1, 0.0, 1.0); vec3 q = pa - ab * sc; float dq = length(q);
    float cosA = dot(n, -q) / max(dq, 1e-3);
    amb *= 1.0 - 0.6 * uCapA[i].w * clamp(cosA, 0.0, 1.0) * pow(clamp(r * 1.6 / max(dq, r), 0.0, 1.0), 2.0);
  }
  return vec2(sun, amb);
}
// The sky: sunlight scattered once on its way down, by air (Rayleigh, strongest in blue) and by dust (a forward
// Mie lobe around the sun), plus what has been scattered more than once: blue from the depth of air overhead,
// and a pale band of dust lying low over the town.
const vec3 SKY_BR = vec3(5.8, 13.5, 33.1);
vec3 skyColor(vec3 d) {
  float y = max(d.y, 0.0), mu = dot(d, uSunDir);
  float am = 1.0 / (y + 0.08);                                               // how much air lies along this line of sight
  vec3 tR = SKY_BR * 0.0084 * am; float tM = 0.045 * am;
  float pR = 0.0597 * (1.0 + mu * mu), pM = 0.02866 / pow(1.64 - 1.6 * mu, 1.5);
  vec3 k = (SKY_BR * 8.4 * pR + vec3(45.0, 42.75, 38.7) * pM) / (SKY_BR * 8.4 + 45.0);
  vec3 c = 24.0 * k * (1.0 - exp(-(tR + tM)));
  c += vec3(0.176, 0.352, 0.792) * (1.0 - exp(-tR * 1.8));
  c += vec3(1.7, 1.62, 1.42) * (1.0 - exp(-0.04 / (y + 0.04)));
  return c;
}
// Air between here and there takes a little of what is far away and puts lit dust in its place, more of it
// in blue than in red. (uFogLit: under a roof there is no light in the dust to see.)
vec3 applyFog(vec3 c, vec3 world, vec3 camPos) {
  vec3 v = world - camPos; float d = length(v); vec3 dir = v / max(d, 1e-3);
  float thick = d * uFogDensity * (1.0 + 0.6 * exp(-max(world.y, 0.0) * 0.25));
  vec3 T = exp(-thick * vec3(0.8, 1.0, 1.3));
  vec3 air = skyColor(normalize(vec3(dir.x, 0.07 + max(dir.y, 0.0) * 0.5, dir.z)));
  air = mix(vec3(dot(air, vec3(0.3, 0.5, 0.2))), air, 0.6) * 0.5 * uFogLit;
  return c * T + air * (1.0 - T);
}
uniform samplerCube uEnv; uniform float uEnvOn;
// What a surface of this roughness sees along r: the live cube map where there is one, else sky above and lit ground below.
vec3 envColor(vec3 r, float rough, float lit) {
  if (uEnvOn > 0.5) return textureLod(uEnv, r, rough * 5.0).rgb;
  return r.y > 0.0 ? skyColor(r) * 0.4 : mix(uHorizon, vec3(0.5, 0.43, 0.33) * (0.5 + lit), clamp(-r.y * 3.0, 0.0, 1.0));
}
float ggx(float ndh, float a) { float a2 = a * a, d = ndh * ndh * (a2 - 1.0) + 1.0; return a2 / (3.14159 * d * d); }
`;
    const GLSL_PROBE = `
uniform sampler3D uProbeR, uProbeG, uProbeB; uniform vec3 uProbeMin, uProbeInv; uniform float uProbeScale;
// Irradiance from the probe grid for a normal: a constant plus a gradient per colour.
vec3 probeLight(vec3 p, vec3 n) {
  vec3 q = (p - uProbeMin) * uProbeInv;
  vec4 r = texture(uProbeR, q), g = texture(uProbeG, q), b = texture(uProbeB, q);
  vec3 e0 = vec3(r.x * r.x, g.x * g.x, b.x * b.x) * uProbeScale;
  vec3 dir = vec3(dot(r.yzw * 2.0 - 1.0, n), dot(g.yzw * 2.0 - 1.0, n), dot(b.yzw * 2.0 - 1.0, n)) * 2.0;
  return e0 * max(vec3(0.18), 1.0 + dir);
}
uniform sampler2D uDepthMap; uniform mat4 uSunMat; uniform float uDepthTexel;
float unpackDepth(vec4 v) { return dot(v, vec4(1.0, 1.0 / 255.0, 1.0 / 65025.0, 1.0 / 16581375.0)); }
uniform sampler2D uVeilDepth, uVeilTint;
// One look at the sun's depth map: four taps weighted by where the point falls between them, so the answer changes
// smoothly from texel to texel instead of in squares.
float sunTap(vec2 uv, float z) {
  vec2 f = fract(uv / uDepthTexel - 0.5), b = uv - f * uDepthTexel;
  float a0 = step(z, unpackDepth(texture2D(uDepthMap, b))), a1 = step(z, unpackDepth(texture2D(uDepthMap, b + vec2(uDepthTexel, 0.0))));
  float a2 = step(z, unpackDepth(texture2D(uDepthMap, b + vec2(0.0, uDepthTexel)))), a3 = step(z, unpackDepth(texture2D(uDepthMap, b + uDepthTexel)));
  return mix(mix(a0, a1, f.x), mix(a2, a3, f.x), f.y);
}
// Sunlight past solid things only (walls, roofs): for what is itself thin and moving. Four such looks on a turned
// square, so a wall's shadow falls across hanging cloth as a soft edge three texels wide.
float staticSunSolid(vec3 p, vec3 n) {
  vec4 l = uSunMat * vec4(p + n * 0.05, 1.0);
  vec2 uv = l.xy; float z = l.z - 0.0012;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return 1.0;
  vec2 o = vec2(1.38, 0.6) * uDepthTexel, q = vec2(-o.y, o.x);
  return 0.25 * (sunTap(uv + o, z) + sunTap(uv - o, z) + sunTap(uv + q, z) + sunTap(uv - q, z));
}
// How much sun reaches this point past the static world, then coloured by any cloth in the way.
vec3 staticSun(vec3 p, vec3 n) {
  vec4 l = uSunMat * vec4(p + n * 0.05, 1.0);
  vec2 uv = l.xy; float z = l.z - 0.0012;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return vec3(1.0);
  vec3 tint = z > unpackDepth(texture2D(uVeilDepth, uv)) + 0.002 ? texture2D(uVeilTint, uv).rgb : vec3(1.0);
  return sunTap(uv, z) * tint;
}`;
    const DADO_COLORS = [COL(0x2f5f9e), COL(0x2b7a72), COL(0xa8482e), COL(0xb08a32)];
    // o: { wall, wet, spec, bump, grain: false to leave out the close-up mineral grain,
    //      layer: a second surface that takes over in places (old render on walls, drifted sand on floors) }
    function worldMaterial(name, o) {
      o = o || {};
      const t = textures[name] || textures.plaster, t2 = o.layer ? textures[o.layer] : null, td = textures.sand && o.grain !== false ? textures.sand : null;
      return new THREE.ShaderMaterial({
        defines: Object.assign({}, DEFINES(), o.wall ? { SF_WALL: 1 } : {}, o.wet ? { SF_WET: 1 } : {}, t2 ? { SF_LAYER: o.wall ? 1 : 2 } : {}, td ? { SF_GRAIN: 1 } : {}),
        uniforms: Object.assign({
          uAlbedo: { value: t.a }, uNormal: { value: t.n }, uTile: { value: o.tile || t.scale }, uSpec: { value: o.spec === undefined ? 0.5 : o.spec }, uBump: { value: o.bump === undefined ? 1 : o.bump },
          uAlbedo2: { value: t2 ? t2.a : null }, uNormal2: { value: t2 ? t2.n : null }, uTile2: { value: t2 ? t2.scale : 1 },
          uDetA: { value: td ? td.a : null }, uDetN: { value: td ? td.n : null },
          uDado: { value: DADO_COLORS },
        }, U),
        vertexShader: `
attribute vec2 aUv2; attribute vec3 aCol; attribute vec2 aAux;
varying vec3 vWorld, vN, vCol; varying vec2 vUv, vUv2, vAux;
void main(){ vWorld = position; vN = normal; vCol = aCol; vUv = uv; vUv2 = aUv2; vAux = aAux; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`,
        fragmentShader: GLSL_OUT + GLSL_LIGHT + `
uniform sampler2D uAlbedo, uNormal, uLightMap, uSunMask, uDrift; uniform float uTile, uSpec, uBump, uLmScale, uDebug, uQ; uniform vec3 uDado[4]; uniform vec4 uFlashPos, uDriftRect; uniform vec3 uFlashCol;
#ifdef SF_LAYER
uniform sampler2D uAlbedo2, uNormal2; uniform float uTile2;
#endif
#ifdef SF_GRAIN
uniform sampler2D uDetA, uDetN;
#endif
varying vec3 vWorld, vN, vCol; varying vec2 vUv, vUv2, vAux;
float hsh(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float noise2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hsh(i), hsh(i + vec2(1.0, 0.0)), f.x), mix(hsh(i + vec2(0.0, 1.0)), hsh(i + vec2(1.0, 1.0)), f.x), f.y); }
void main(){
  vec3 N = normalize(vN);
  // The surface's own texture axes in world space, found from how position and texture coordinate change across
  // the pixel. Right for every face whichever way its mapping runs, so a joint is lit on the side the sun is on.
  vec3 dp1 = dFdx(vWorld), dp2 = dFdy(vWorld); vec2 du1 = dFdx(vUv), du2 = dFdy(vUv);
  vec3 p2 = cross(dp2, N), p1 = cross(N, dp1);
  vec3 T = p2 * du1.x + p1 * du2.x, B = p2 * du1.y + p1 * du2.y;
  float tinv = inversesqrt(max(max(dot(T, T), dot(B, B)), 1e-10)); T *= tinv; B *= tinv;
  float dist = length(vWorld - cameraPosition);
  vec2 uv = vUv * uTile;
  vec4 al = texture2D(uAlbedo, uv), nm = texture2D(uNormal, uv);
  vec3 tint = vCol;
#ifdef SF_LAYER
  if (uQ > 0.5) {          // the lowest tier keeps to one surface a wall
    vec2 uv2 = vUv * uTile2; vec4 a2 = texture2D(uAlbedo2, uv2), n2 = texture2D(uNormal2, uv2);
#if SF_LAYER == 1
    // Older render shows through the newer coat in patches, most of all low down, where walls are splashed and knocked.
    float run = dot(vWorld.xz, T.xz), yy = vWorld.y - vAux.y;
    float m = noise2(vec2(run * 0.23, vWorld.y * 0.31) + 11.0) * 0.62 + noise2(vec2(run * 0.9, vWorld.y * 1.1) + 3.0) * 0.38 + 0.2 * exp(-max(yy, 0.0) * 1.3) - 0.61;
    vec3 t2 = mix(vec3(1.0), vCol, 0.6);
#else
    // Sand gathers along the foot of walls and in corners, and settles into the joints first.
    vec2 dr = texture2D(uDrift, (vWorld.xz - uDriftRect.xy) * uDriftRect.zw).rg; float drift = vWorld.y > 1.6 ? dr.g : dr.r;
    float m = drift * 1.3 + noise2(vWorld.xz * 0.35 + 5.0) * 0.4 + noise2(vWorld.xz * 1.7) * 0.12 - 0.74 + (0.5 - nm.z) * 0.45;
    vec3 t2 = vec3(1.0);
#endif
    float w = smoothstep(-0.09, 0.09, m + (n2.z - nm.z) * 0.25);
    al = mix(al, a2, w); nm = mix(nm, n2, w); tint = mix(tint, t2, w);
  }
#endif
  vec3 nt = vec3((nm.xy * 2.0 - 1.0) * uBump, 1.0);
  vec3 albedo = al.rgb * tint; float rough = al.a;
  // Up close, a finer grain: something to look at when your nose is on the wall.
  float dk = smoothstep(6.5, 1.2, dist) * step(0.5, uQ);
  if (dk > 0.0) {
#ifdef SF_GRAIN
    vec2 uvd = vUv * 2.3 + vec2(0.37, 0.11); vec4 a2 = texture2D(uDetA, uvd), n2 = texture2D(uDetN, uvd);
    albedo *= mix(1.0, clamp(dot(a2.rgb, vec3(0.333)) / 0.5, 0.72, 1.3), dk * 0.55);
    nt.xy += (n2.xy * 2.0 - 1.0) * 0.5 * dk;
    // And finer still within arm's reach, where the first grain has itself gone soft.
    float dk2 = smoothstep(2.4, 0.6, dist);
    if (dk2 > 0.0) {
      vec2 uve = vUv * 9.7 + vec2(0.13, 0.71); vec4 a3 = texture2D(uDetA, uve), n3 = texture2D(uDetN, uve);
      albedo *= mix(1.0, clamp(dot(a3.rgb, vec3(0.333)) / 0.5, 0.7, 1.3), dk2 * 0.6);
      nt.xy += (n3.xy * 2.0 - 1.0) * 0.55 * dk2;
    }
#else
    vec2 uvd = uv * 5.3 + vec2(0.37, 0.11); vec4 a2 = texture2D(uAlbedo, uvd), n2 = texture2D(uNormal, uvd); vec3 avg = texture2D(uAlbedo, uv, 9.0).rgb;
    albedo *= mix(1.0, clamp(dot(a2.rgb, vec3(0.333)) / max(dot(avg, vec3(0.333)), 0.05), 0.6, 1.4), dk * 0.5);
    nt.xy += (n2.xy * 2.0 - 1.0) * uBump * 0.55 * dk;
#endif
  }
  vec3 Np = normalize(T * nt.x + B * nt.y + N * nt.z);
  // Big, slow variation so a long wall is not one repeated tile.
  float macro = noise2(vWorld.xz * 0.21 + vWorld.y * 0.13) * 0.6 + noise2(vWorld.xz * 0.9 + vWorld.y * 0.7) * 0.4;
  albedo *= 0.9 + 0.2 * macro;
#ifdef SF_WALL
  // A painted band along the foot of some walls, chipped where the plaster stands proud.
  // aAux.x = band height in metres + 10 * colour index (0 = no band); aAux.y = the floor this wall stands on.
  float dadoH = mod(vAux.x, 10.0);
  if (dadoH > 0.01) {
    float edge = dadoH + (noise2(vWorld.xz * 3.0 + vWorld.y * 1.7) - 0.5) * 0.07;
    float yy = vWorld.y - vAux.y;
    float m = smoothstep(edge + 0.012, edge - 0.012, yy);
    // The paint wears off low down, where feet and carts scuff it, and flakes a little everywhere else.
    float wear = noise2(vWorld.xz * 6.0 + vWorld.y * 4.0) * 0.6 + noise2(vWorld.xz * 19.0 + vWorld.y * 13.0) * 0.4;
    m *= smoothstep(0.0, 0.08, wear - 0.07 - 0.5 * exp(-yy * 6.0) + (nm.z - 0.5) * 0.12);
    albedo *= 1.0 - 0.25 * smoothstep(0.05, 0.0, abs(yy - edge)) * m;
    vec3 dc = uDado[0]; int k = int(floor(vAux.x / 10.0 + 0.01)); if (k == 1) dc = uDado[1]; else if (k == 2) dc = uDado[2]; else if (k == 3) dc = uDado[3];
    albedo = mix(albedo, dc * (0.75 + 0.4 * macro) * (0.8 + 0.4 * dot(al.rgb, vec3(0.45))), m * 0.92); rough = mix(rough, 0.6, m);
  }
  // Dirt climbs a little way up from the ground and stains run down from the top.
  float foot = exp(-max(vWorld.y - vAux.y, 0.0) * 4.2) * (0.55 + 0.6 * noise2(vWorld.xz * 2.3));
  albedo *= mix(vec3(1.0), vec3(0.62, 0.55, 0.45), clamp(foot, 0.0, 0.75));
  // Runs of stain: only where water has reason to come down (here and there, not at even spacing), each its own length.
  float along = dot(vWorld.xz, vec2(T.x, T.z)), where = smoothstep(0.52, 0.74, noise2(vec2(along * 0.55, 3.7)));
  float streak = noise2(vec2(along * 2.4, vWorld.y * 0.22)) * noise2(vec2(along * 9.0, vWorld.y * 0.5));
  float reach = smoothstep(0.0, 1.6, vWorld.y - vAux.y - 0.6 - 3.2 * noise2(vec2(along * 1.3, 9.1)));
  albedo *= 1.0 - 0.34 * smoothstep(0.3, 0.58, streak) * where * reach;
#endif
  vec3 mask3 = texture2D(uSunMask, vUv2).rgb; float mask = max(mask3.r, max(mask3.g, mask3.b));
  vec3 ind = max(texture2D(uLightMap, vUv2).rgb * uLmScale, vec3(0.05, 0.046, 0.042));      // nowhere is quite black: eyes adjust, and a phone in daylight needs it
  ind += vec3(0.05, 0.047, 0.043) * exp(-dot(ind, vec3(7.0)));                                  // (and the deepest shade is lifted a little more: an enemy in a dark room must still be seen)
#ifdef SF_WALL
  // Low on a wall the light is what the sunlit ground throws back, warm; higher up it is more of the sky's.
  ind *= mix(vec3(1.09, 1.0, 0.88), vec3(0.97, 1.0, 1.04), smoothstep(0.1, 3.4, vWorld.y - vAux.y));
#else
  ind *= vec3(1.03, 1.0, 0.95);
#endif
  vec2 cap = capsuleShade(vWorld, N);
  float ndl = max(dot(Np, uSunDir), 0.0) * smoothstep(-0.02, 0.06, dot(N, uSunDir));
  vec3 sun = mask3 * (uShUse > 0.5 ? peopleSun(vWorld) : cap.x);
  cap.y *= feetShade(vWorld, N);
  // Skylight read through the bump: surfaces tipped towards the sky and the open get a little more, hollows a little less.
  float hem = (0.78 + 0.34 * dot(Np, normalize(N + vec3(0.0, 0.55, 0.0)))) * (0.86 + 0.28 * nm.z);
  vec3 fl = uFlashPos.xyz - vWorld; float fd = dot(fl, fl);
  vec3 flash = uFlashCol * uFlashPos.w * max(dot(Np, fl * inversesqrt(max(fd, 1e-4))), 0.0) / (1.0 + fd * 2.5);
  vec3 c = albedo * (uSunE * ndl * sun + ind * hem * cap.y + flash);
  vec3 V = normalize(cameraPosition - vWorld), H = normalize(V + uSunDir);
  float a = max(rough * rough, 0.03), fres = 0.04 + 0.96 * pow(1.0 - max(dot(V, H), 0.0), 5.0);
  c += uSunE * ndl * sun * ggx(max(dot(Np, H), 0.0), a) * fres * 0.25 * uSpec;
#ifdef SF_WET
  // Damp stone picks up the sky at a glancing angle.
  float gl = pow(1.0 - max(dot(V, Np), 0.0), 4.0) * (1.0 - rough) * 1.6;
  c += envColor(reflect(-V, Np), rough * 0.7, mask) * gl * (uEnvOn > 0.5 ? 0.55 : 0.25 + 0.75 * mask);
#endif
  c = applyFog(c, vWorld, cameraPosition);
#ifdef SF_DEBUG
  if (uDebug > 0.5) c = uDebug < 1.5 ? ind : uDebug < 2.5 ? vec3(mask) * 2.0 : uDebug < 3.5 ? albedo * 2.0 : uDebug < 4.5 ? (Np * 0.5 + 0.5) * 2.0 : vec3(vUv2, 0.0) * 2.0;
#endif
  gl_FragColor = vec4(sfOut(c), 1.0);
}`,
      });
    }

    // Things that are not in the lightmap: players, weapons, cloth, clutter, the charge.
    // o: { map, color, rough, metal, skin (skinned mesh), vm (first-person weapon), emissive, alphaTest, wind, double }
    function dynMaterial(o) {
      o = o || {};
      const defines = Object.assign({}, DEFINES());
      if (o.map) defines.SF_MAP = 1; if (o.nmap) defines.SF_NMAP = 1; if (o.map2 && o.nmap) defines.SF_MAP2 = 1; if (o.vm) defines.SF_VM = 1; if (o.vcol) defines.SF_VCOL = 1; if (o.wind) defines.SF_WIND = 1; if (o.alphaTest) defines.SF_ATEST = 1; if (o.thin) defines.SF_THIN = 1; if (o.vmat) defines.SF_VMAT = 1;
      const det = o.vmat && textures.dCloth && textures.dLeather && textures.dWood && textures.dSteel; if (det) defines.SF_DET = 1; if (o.fill) defines.SF_FILL = 1; if (o.ao) defines.SF_AO = 1;
      const m = new THREE.ShaderMaterial({
        defines,
        uniforms: Object.assign({
          uColor: { value: COL(o.color === undefined ? 0xffffff : o.color) }, uMap: { value: o.map || null }, uNMap: { value: o.nmap || null }, uMap2: { value: o.map2 || null }, uNMap2: { value: o.nmap2 || null }, uTile2: { value: o.tile2 || 1 }, uBumpD: { value: o.bump === undefined ? 1 : o.bump }, uRough: { value: o.rough === undefined ? 0.7 : o.rough }, uMetal: { value: o.metal || 0 },
          uEmissive: { value: COL(o.emissive || 0x000000) }, uFade: { value: 1 }, uLit: { value: V3(1, 1, 1) }, uTileD: { value: o.tile || 1 },
          uDtCloth: { value: det ? textures.dCloth.d : null }, uDtLeather: { value: det ? textures.dLeather.d : null }, uDtWood: { value: det ? textures.dWood.d : null }, uDtSteel: { value: det ? textures.dSteel.d : null },
        }, U),
        side: o.double ? THREE.DoubleSide : THREE.FrontSide,
        vertexShader: `
#include <common>
#include <skinning_pars_vertex>
uniform mat4 uVmProj; uniform float uTime;
#ifdef SF_VCOL
attribute vec3 aCol;
#endif
#ifdef SF_WIND
attribute float aWind;
#endif
#ifdef SF_VMAT
attribute vec4 aMat; varying vec4 vMat; varying vec3 vObj, vObjN;
#endif
#ifdef SF_AO
attribute float aAo; varying float vAo;
#endif
varying vec3 vWorld, vN, vCol; varying vec2 vUv;
void main(){
  vUv = uv;
#ifdef SF_AO
  vAo = aAo;
#endif
#ifdef SF_VMAT
  vMat = aMat; vObj = position; vObjN = normal;
#endif
#ifdef SF_VCOL
  vCol = aCol;
#else
  vCol = vec3(1.0);
#endif
  vec3 transformed = position; vec3 objectNormal = normal;
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <skinning_vertex>
  mat4 mm = modelMatrix;
#ifdef USE_INSTANCING
  mm = modelMatrix * instanceMatrix;
#endif
  vec4 w = mm * vec4(transformed, 1.0);
#ifdef SF_WIND
  // Hanging cloth and fronds swing along their own normal; aWind says how free each vertex is.
  float ph = w.x * 0.7 + w.z * 0.9 + w.y * 0.4;
  vec3 wn = normalize(mat3(mm) * objectNormal);
  float sway = sin(uTime * 1.6 + ph) * 0.085 + sin(uTime * 2.9 + ph * 2.3) * 0.035 + sin(uTime * 0.7 + ph * 0.3) * 0.06;
  w.xyz += (wn * sway + vec3(0.0, -abs(sway) * 0.25, 0.0)) * aWind;
#endif
  vWorld = w.xyz; vN = normalize(mat3(mm) * objectNormal);
#ifdef SF_VM
  gl_Position = uVmProj * viewMatrix * w;
  gl_Position.z = gl_Position.z * 0.1 - gl_Position.w * 0.9;
#else
  gl_Position = projectionMatrix * viewMatrix * w;
#endif
}`,
        fragmentShader: GLSL_OUT + GLSL_LIGHT + GLSL_PROBE + `
uniform vec3 uColor, uEmissive, uLit; uniform float uRough, uMetal, uFade, uTileD, uBumpD, uDebug; uniform sampler2D uMap, uNMap, uMap2, uNMap2; uniform float uTile2; uniform vec4 uFlashPos; uniform vec3 uFlashCol;
varying vec3 vWorld, vN, vCol; varying vec2 vUv;
#ifdef SF_AO
varying float vAo;
#endif
#ifdef SF_DET
uniform sampler2D uDtCloth, uDtLeather, uDtWood, uDtSteel; uniform mat4 modelMatrix;
// A photographed finish wrapped onto a part from three sides, in the part's own space so it stays put as the part moves.
// Returns brightness (0.5 = unchanged) in r and roughness in a; bump is the relief as an offset to the part's normal.
vec4 tri(sampler2D t, vec3 p, vec3 dx, vec3 dy, vec3 n, out vec3 bump) {
  vec3 w = pow(abs(n), vec3(4.0)); w /= w.x + w.y + w.z + 1e-5;
  vec4 s = vec4(0.0); bump = vec3(0.0);
  if (w.x > 0.03) { vec4 q = textureGrad(t, p.zy, dx.zy, dy.zy); s += q * w.x; bump += vec3(0.0, q.b - 0.5, q.g - 0.5) * w.x; }
  if (w.y > 0.03) { vec4 q = textureGrad(t, p.xz, dx.xz, dy.xz); s += q * w.y; bump += vec3(q.g - 0.5, 0.0, q.b - 0.5) * w.y; }
  if (w.z > 0.03) { vec4 q = textureGrad(t, p.xy, dx.xy, dy.xy); s += q * w.z; bump += vec3(q.g - 0.5, q.b - 0.5, 0.0) * w.z; }
  return s;
}
#endif
#ifdef SF_VMAT
varying vec4 vMat; varying vec3 vObj, vObjN;
float gh(vec3 p){ p = fract(p * vec3(.1031, .1030, .0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
float gn(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(gh(i), gh(i + vec3(1,0,0)), f.x), mix(gh(i + vec3(0,1,0)), gh(i + vec3(1,1,0)), f.x), f.y), mix(mix(gh(i + vec3(0,0,1)), gh(i + vec3(1,0,1)), f.x), mix(gh(i + vec3(0,1,1)), gh(i + vec3(1,1,1)), f.x), f.y), f.z); }
#endif
void main(){
  vec3 N = normalize(vN);
  if (!gl_FrontFacing) N = -N;
  vec4 base = vec4(uColor * vCol, 1.0);
  float rough = uRough, metal = uMetal;
#ifdef SF_VMAT
  rough = vMat.x; metal = max(vMat.y, 0.0);
  // How close this point is to a real edge of the part: edges take the knocks.
  float ed = 1.0;
  if (vMat.z > 0.0) ed = min(vUv.x, vMat.z - vUv.x);
  if (vMat.w > 0.0) ed = min(ed, min(vUv.y, vMat.w - vUv.y));
  float n1 = gn(vObj * 70.0), n2 = gn(vObj * 260.0), n3 = gn(vObj * 17.0);
  float wear = smoothstep(0.0028, 0.0003, ed) * smoothstep(0.3, 0.62, n1 * 0.6 + n2 * 0.4 + 0.12);
  vec4 dt = vec4(0.5, 0.5, 0.5, rough); vec3 bump = vec3(0.0);
#ifdef SF_DET
  {
    vec3 ox = dFdx(vObj), oy = dFdy(vObj), on = normalize(vObjN);
    if (vMat.y < -2.5) dt = tri(uDtLeather, vObj * 7.0, ox * 7.0, oy * 7.0, on, bump);
    else if (vMat.y < -1.5) dt = tri(uDtCloth, vObj * 6.5, ox * 6.5, oy * 6.5, on, bump);
    else if (vMat.y < -0.5) dt = tri(uDtWood, vObj * vec3(9.0, 9.0, 3.0), ox * vec3(9.0, 9.0, 3.0), oy * vec3(9.0, 9.0, 3.0), on, bump);
    else if (metal > 0.01) dt = tri(uDtSteel, vObj * 5.0, ox * 5.0, oy * 5.0, on, bump);
    bump = mat3(modelMatrix) * bump;
  }
#endif
  if (vMat.y < -2.5) {
    // Leather: creased and scuffed, a low sheen, paler where it folds and where it rubs.
    N = normalize(N + bump * 2.2);
    base.rgb *= (0.62 + 0.76 * dt.r) * (0.9 + 0.2 * n3);
    rough = clamp(dt.a * 0.8 + 0.22 + (n3 - 0.5) * 0.1, 0.3, 0.9);
    base.rgb = mix(base.rgb, base.rgb * 1.7 + 0.02, wear * 0.45);
  } else if (vMat.y < -1.5) {
    // Cloth: soft folds that turn the light, and a weave you can just make out.
    vec3 q = vObj * vec3(26.0, 26.0, 9.0);
    float f0 = gn(q), fx = gn(q + vec3(0.35, 0.0, 0.0)), fy = gn(q + vec3(0.0, 0.35, 0.0)), fz = gn(q + vec3(0.0, 0.0, 0.35));
    N = normalize(N + (vec3(fx, fy, fz) - f0) * 1.1 + bump * 2.0);
#ifdef SF_DET
    base.rgb *= (0.92 + 0.1 * f0) * (0.6 + 0.8 * dt.r) * (0.95 + 0.07 * n3);
    rough = clamp(dt.a + 0.2, 0.6, 0.98);
#else
    float wv = sin(dot(vObj, vec3(2600.0, 900.0, 1700.0))) * sin(dot(vObj, vec3(-900.0, 2600.0, 1500.0))) * clamp(1.0 - length(fwidth(vObj)) * 1100.0, 0.0, 1.0);
    base.rgb *= (0.92 + 0.1 * f0) * (0.95 + 0.07 * wv) * (0.95 + 0.07 * n3);
    rough = 0.95;
#endif
  } else if (vMat.y < -0.5) {
    // Wood laminate: long streaks of lighter and darker plies, fine pores, an oiled sheen.
    float ply = gn(vObj * vec3(210.0, 150.0, 5.0)), streak = gn(vObj * vec3(60.0, 40.0, 1.6) + 9.0), pore = gn(vObj * vec3(520.0, 520.0, 30.0));
    float band = smoothstep(0.35, 0.65, 0.5 + 0.5 * sin((vObj.x * 300.0 + vObj.y * 190.0) + streak * 9.0 + ply * 2.0));
#ifdef SF_DET
    // Oiled walnut, from a photograph: the figure of the grain, pores that catch the light across them.
    N = normalize(N + bump * 1.6);
    base.rgb *= mix(vec3(0.62, 0.5, 0.42), vec3(1.2, 1.04, 0.88), clamp(dt.r * 1.5 - 0.25 + (streak - 0.5) * 0.3, 0.0, 1.0)) * (0.9 + 0.16 * ply);
    rough = clamp(dt.a + 0.18 + 0.15 * pore, 0.25, 0.7);
#else
    base.rgb *= mix(vec3(0.5, 0.42, 0.36), vec3(1.12, 1.0, 0.86), band * 0.7 + streak * 0.3) * (0.82 + 0.3 * ply) * (1.0 - 0.3 * smoothstep(0.62, 0.9, pore));
    rough = mix(0.3, 0.55, pore);
#endif
    base.rgb = mix(base.rgb, base.rgb * 1.5 + 0.04, wear * 0.55); rough = mix(rough, 0.7, wear);
  } else if (metal > 0.01) {
    // Coated steel: uneven sheen, bare bright metal where the coat has rubbed through, dust in the hollows.
    N = normalize(N + bump * 1.8);
    base.rgb *= (0.82 + 0.24 * n3 + 0.1 * n2) * (0.5 + 1.0 * dt.r);
    rough = clamp(rough * 0.82 + (n3 - 0.5) * 0.26 + (n2 - 0.5) * 0.1 + (dt.a - 0.5) * 0.4, 0.1, 1.0);
    float bare = max(wear, smoothstep(0.7, 0.86, n1 * 0.4 + n3 * 0.3 + (1.0 - dt.r) * 0.5) * 0.55);
    base.rgb = mix(base.rgb, vec3(0.56, 0.56, 0.58), bare * 0.85); metal = mix(metal, 1.0, bare); rough = mix(rough, 0.32, bare);
  } else {
    // Polymer, leather, cloth: scuffed paler at the edges, a soft mottling everywhere.
    base.rgb *= 0.86 + 0.2 * n3 + 0.08 * n2;
    rough = clamp(rough + (n3 - 0.5) * 0.18, 0.15, 1.0);
    base.rgb = mix(base.rgb, base.rgb * 1.9 + 0.02, wear * 0.5);
  }
#endif
#ifdef SF_MAP
  vec4 tx = texture2D(uMap, vUv * uTileD); base.rgb *= tx.rgb; base.a = tx.a;
#endif
#ifdef SF_ATEST
  base.a = clamp((base.a - 0.5) / max(fwidth(base.a), 1e-4) + 0.5, 0.0, 1.0);
  if (base.a < 0.04) discard;
#endif
#ifdef SF_NMAP
  {
    // The surface's relief, in the texture's own axes (found as in the world shader).
    vec3 q1 = dFdx(vWorld), q2 = dFdy(vWorld); vec2 s1 = dFdx(vUv), s2 = dFdy(vUv); vec3 c2 = cross(q2, N), c1 = cross(N, q1);
    vec3 Tn = c2 * s1.x + c1 * s2.x, Bn = c2 * s1.y + c1 * s2.y; float iv = inversesqrt(max(max(dot(Tn, Tn), dot(Bn, Bn)), 1e-10));
    vec4 nq = texture2D(uNMap, vUv * uTileD);
#ifdef SF_MAP2
    {
      // Older render shows through in patches, as on the walls these trims belong to.
      vec3 hp = vWorld * vec3(0.23, 0.31, 0.23); vec3 hi = floor(hp), hf = fract(hp); hf = hf * hf * (3.0 - 2.0 * hf);
      #define HN(o) fract(sin(dot(hi + o, vec3(127.1, 311.7, 74.7))) * 43758.5453)
      float m = mix(mix(mix(HN(vec3(0,0,0)), HN(vec3(1,0,0)), hf.x), mix(HN(vec3(0,1,0)), HN(vec3(1,1,0)), hf.x), hf.y), mix(mix(HN(vec3(0,0,1)), HN(vec3(1,0,1)), hf.x), mix(HN(vec3(0,1,1)), HN(vec3(1,1,1)), hf.x), hf.y), hf.z);
      vec4 t2 = texture2D(uMap2, vUv * uTile2), n2 = texture2D(uNMap2, vUv * uTile2);
      float w = smoothstep(-0.09, 0.09, m - 0.5 + (n2.z - nq.z) * 0.25);
      base.rgb *= mix(vec3(1.0), t2.rgb / max(tx.rgb, vec3(0.05)), w); tx.a = mix(tx.a, t2.a, w); nq = mix(nq, n2, w);
    }
#endif
    N = normalize(N + (Tn * (nq.x * 2.0 - 1.0) + Bn * (nq.y * 2.0 - 1.0)) * iv * uBumpD);
    rough = mix(rough, tx.a, 0.6); base.rgb *= 0.86 + 0.28 * nq.z;
  }
#endif
  vec3 V = normalize(cameraPosition - vWorld);
#ifdef SF_WIND
  // Soft vertical folds: they turn the normal and sit a little darker in the valleys.
  float fph = vUv.x * 7.0 + sin(vUv.x * 2.3 + vUv.y * 0.9) * 2.4 + sin(vUv.y * 2.1 + vUv.x * 5.1) * 0.8;        // no two folds the same width
  float fold = sin(fph) * 0.55 + sin(fph * 2.37 + 1.7 + vUv.y * 1.3) * 0.3 + sin(vUv.x * 31.0 + vUv.y * 3.0) * 0.15;
  vec3 tW = normalize(cross(N, vec3(0.0, 1.0, 0.0)) + 1e-4);
  N = normalize(N + tW * fold * 0.55);
  // Hand-dyed cloth is never even: blotches, a paler top where it hung in the sun, a darker foot where the dye ran down.
  float blot = sin(vUv.x * 3.1 + vUv.y * 1.7) * sin(vUv.y * 2.3 - vUv.x * 0.9);
  base.rgb *= (0.8 + 0.2 * fold) * (0.93 + 0.1 * blot);
  base.rgb = mix(base.rgb, vec3(dot(base.rgb, vec3(0.33))), 0.12);
#endif
  float ndl = max(dot(N, uSunDir), 0.0);
#ifdef SF_THIN
  vec3 sun3 = vec3(staticSunSolid(vWorld, N * sign(dot(N, uSunDir))));
#else
  vec3 sun3 = ndl > 0.0 ? staticSun(vWorld, N) : vec3(0.0);
#endif
#if !defined(SF_VM) && !defined(SF_FILL) && !defined(SF_THIN)
  if (uShUse > 0.5) sun3 *= peopleSun(vWorld);
#endif
  float sun = max(sun3.r, max(sun3.g, sun3.b));
  vec3 ind = max(probeLight(vWorld, N) * uLit, vec3(0.06, 0.056, 0.052));
#ifdef SF_VM
  // What is in your own hands is never lost in shadow: a soft fill, a little more from above.
  ind = max(ind, vec3(0.085, 0.087, 0.092)) + vec3(0.025) * (0.5 + 0.5 * N.y);
#endif
#ifdef SF_FILL
  // People keep their shape in the shade: a floor under the ambient light and a cool rim against the sky.
  ind = max(ind, vec3(0.085, 0.088, 0.096));
#endif
#ifdef SF_AO
  // Baked occlusion: hollows and joins get less of the sky, and the sun does not reach into them at a glancing angle.
  float ao = vAo;
  ind *= 0.3 + 0.7 * ao;
  sun3 *= clamp(ndl + 2.2 * ao * ao - 0.5, 0.0, 1.0);
#else
  float ao = 1.0;
#endif
  vec3 diff = base.rgb * (1.0 - metal);
  // The muzzle flash is a small, short light of its own.
  vec3 fl = uFlashPos.xyz - vWorld; float fd = dot(fl, fl);
  vec3 flash = uFlashCol * uFlashPos.w * max(dot(N, fl * inversesqrt(max(fd, 1e-4))), 0.0) / (1.0 + fd * 2.5);
  vec3 c = diff * (uSunE * ndl * sun3 + ind + flash);
#ifdef SF_THIN
  // Sun from behind comes through thin cloth and leaves, in their own colour.
  c += diff * (base.rgb * 0.7 + 0.3 * diff) * uSunE * max(dot(-N, uSunDir), 0.0) * sun3 * 2.1;
#endif
  vec3 H = normalize(V + uSunDir); float a = max(rough * rough, 0.02);
  vec3 f0 = mix(vec3(0.04), base.rgb, metal);
  vec3 fres = f0 + (1.0 - f0) * pow(1.0 - max(dot(V, H), 0.0), 5.0);
  c += uSunE * ndl * sun3 * min(ggx(max(dot(N, H), 0.0), a), 30.0) * fres * 0.25;
  // What a shiny thing sees around it: sky above, the lit ground below, dimmed in the shade.
  vec3 R = reflect(-V, N);
  vec3 env = envColor(R, rough, sun);
  vec3 fe = f0 + (max(vec3(1.0 - rough), f0) - f0) * pow(1.0 - max(dot(N, V), 0.0), 5.0) * 0.55;
#ifdef SF_VM
  float seen = uEnvOn > 0.5 ? 1.0 : 0.3 + 0.7 * min(1.0, length(ind) * 1.1);          // the map was drawn from where you stand
#else
  float seen = 0.3 + 0.7 * min(1.0, length(ind) * 1.1);                               // elsewhere, shade dims what is mirrored
#endif
  c += env * fe * (0.3 + 0.7 * (1.0 - rough)) * seen * ao;
  c += f0 * flash * 0.6;
#ifdef SF_VM
  {
    // What you hold is lit as a subject, not as scenery: besides the sun, a soft light from over your shoulder,
    // as bright as the place you are standing in, so that its shape and its finish read whichever way you face.
    vec3 kd = normalize(vec3(-0.42, 0.6, 0.68) * mat3(viewMatrix));
    vec3 kc = uSunE * 0.2 * sun + ind * 0.7;
    float kl = clamp(dot(N, kd) * 0.62 + 0.38, 0.0, 1.0);
    c += diff * kc * kl * kl * (0.5 + 0.5 * ao);
    vec3 kh = normalize(V + kd);
    c += kc * min(ggx(max(dot(N, kh), 0.0), a), 20.0) * (f0 + (1.0 - f0) * pow(1.0 - max(dot(V, kh), 0.0), 5.0)) * max(dot(N, kd), 0.0) * 0.25 * ao;
  }
#endif
#ifdef SF_FILL
  c += (diff + 0.02) * vec3(0.55, 0.62, 0.75) * pow(1.0 - max(dot(N, V), 0.0), 3.0) * (0.25 + 0.75 * clamp(N.y + 0.6, 0.0, 1.0)) * 0.9;
#endif
  c += uEmissive;
#ifndef SF_VM
  c = applyFog(c, vWorld, cameraPosition);
#endif
#ifdef SF_DEBUG
  if (uDebug > 5.5) c = uDebug < 6.5 ? vec3(ao) * 2.0 : uDebug < 7.5 ? (N * 0.5 + 0.5) * 2.0 : base.rgb * 2.0;
#endif
  // Fading is done by leaving pixels out, so nothing needs sorting.
  if (uFade < 0.999 && fract(dot(floor(gl_FragCoord.xy), vec2(0.7548777, 0.5698403))) > uFade) discard;
#ifdef SF_ATEST
  gl_FragColor = vec4(sfOut(c), base.a);
#else
  gl_FragColor = vec4(sfOut(c), 1.0);
#endif
}`,
      });
      if (o.alphaTest) m.alphaToCoverage = true;
      if (o.skin) m.skinning = true;
      if (o.transparent) { m.transparent = true; m.depthWrite = false; }
      return m;
    }

    // Dye standing in a vat: a deep body colour, slow ripples that bend what it reflects (sky overhead,
    // sunlit walls lower down), a hard glint of sun, scum drifted to one side, a dark wet line at the stone,
    // and the rim's shadow worked out from the circle that casts it, so its edge is clean.
    function dyeMaterial(rgb, vat) {
      return new THREE.ShaderMaterial({
        defines: DEFINES(), uniforms: Object.assign({ uDye: { value: V3(rgb[0], rgb[1], rgb[2]) }, uVat: { value: new THREE.Vector4(vat[0], vat[1], vat[2], vat[3]) } }, U),
        vertexShader: "varying vec3 vWorld; varying vec2 vUv; void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }",
        fragmentShader: GLSL_OUT + GLSL_LIGHT + GLSL_PROBE + `
uniform vec3 uDye; uniform vec4 uVat; varying vec3 vWorld; varying vec2 vUv;
float hh(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float nn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hh(i), hh(i + vec2(1.0, 0.0)), f.x), mix(hh(i + vec2(0.0, 1.0)), hh(i + vec2(1.0, 1.0)), f.x), f.y); }
float wave(vec2 p){ return nn(p * 1.9 + vec2(uTime * 0.2, uTime * 0.13)) * 0.62 + nn(p * 4.3 - vec2(uTime * 0.26, uTime * 0.1)) * 0.38 + sin(length(p - uVat.xy) * 21.0 - uTime * 1.1) * 0.035; }
void main(){
  vec2 p = vWorld.xz; float e = 0.09;
  float h0 = wave(p), hx = wave(p + vec2(e, 0.0)), hz = wave(p + vec2(0.0, e));
  vec3 N = normalize(vec3((h0 - hx) * 0.8, 1.0, (h0 - hz) * 0.8));
  vec3 Nm = normalize(vec3((h0 - hx) * 0.22, 1.0, (h0 - hz) * 0.22));        // the mirror is calmer than the glints
  vec3 V = normalize(cameraPosition - vWorld);
  float r = length(vUv - 0.5) * 2.0;
  vec2 q = p + uSunDir.xz / uSunDir.y * uVat.w - uVat.xy;
  float rim = smoothstep(uVat.z + 0.015, uVat.z - 0.035, length(q));
  vec3 sun3 = staticSun(vWorld + vec3(0.0, uVat.w + 0.08, 0.0), vec3(0.0, 1.0, 0.0)) * rim;
  vec3 ind = probeLight(vWorld, vec3(0.0, 1.0, 0.0));
  float drift = dot(normalize(vUv - 0.5 + 1e-4), vec2(0.74, 0.5));
  float sn = nn(p * 3.2 + uTime * 0.03) * 0.72 + nn(p * 7.0 - uTime * 0.02) * 0.28;
  float scum = smoothstep(0.52, 0.78, sn * 0.75 + r * 0.45 + drift * 0.3 - 0.36) * smoothstep(1.0, 0.9, r);
  float wet = smoothstep(0.9, 0.985, r);
  // Thick, opaque dye: its own colour is what you see; froth is a paler tint of the same dye, not grey.
  // (deeper, and so darker, towards the middle; a paler ring of froth where it laps the rim)
  vec3 body = uDye * (0.82 + 0.3 * h0) * mix(0.66, 1.0, smoothstep(0.15, 0.92, r));
  float froth = smoothstep(0.8, 0.95, r + (sn - 0.5) * 0.16) * smoothstep(1.0, 0.94, r);
  body = mix(body, uDye * 0.55 + vec3(0.3, 0.29, 0.27), max(scum * 0.45, froth * 0.6)) * (1.0 - wet * 0.62);
  vec3 c = body * (uSunE * max(uSunDir.y, 0.0) * sun3 * 0.9 + ind * 1.2);
  float fres = (0.035 + 0.965 * pow(1.0 - max(dot(V, N), 0.0), 5.0)) * 0.85;
  vec3 R = reflect(-V, uEnvOn > 0.5 ? Nm : N); R.y = abs(R.y);
  vec3 sky = mix(vec3(0.78, 0.82, 0.8), vec3(0.08, 0.26, 0.7), smoothstep(0.0, 0.8, R.y)) * 2.4;
  vec3 walls = vec3(1.0, 0.95, 0.84) * (0.35 + 1.5 * dot(ind, vec3(0.333)));
  vec3 mirrored = uEnvOn > 0.5 ? textureLod(uEnv, R, 2.3).rgb : mix(walls, sky, smoothstep(0.03, 0.32, R.y));
  c = mix(c, mirrored, fres * (1.0 - scum * 0.85));
  float nh = max(dot(N, normalize(V + uSunDir)), 0.0);
  c += uSunE * sun3 * (pow(nh, 420.0) * 9.0 + pow(nh, 40.0) * 0.25) * (1.0 - scum);
  c = applyFog(c, vWorld, cameraPosition);
  gl_FragColor = vec4(sfOut(c), 1.0);
}`,
      });
    }
