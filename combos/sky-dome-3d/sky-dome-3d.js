/* GameDNA_SkyDome3D v1.0.0: a sky and a clock for an existing three.js scene (three.js 0.149.0, window.THREE).
   One plain script, one global, ASCII only, no imports, nothing fetched.

   What it draws (three screen-filling layers that sit behind everything, at any camera far plane):
     1. the dome: zenith / horizon / ground-haze gradient, a warm glow that hugs the horizon on the sun side,
        the sun disc with halo, the moon (lit side, soft maria), a faint star band;
     2. stars: seeded points that fade in at night, twinkle and turn with the hour;
     3. one layer of drifting clouds drawn in code (layered value noise): soft edges, lit from the sun side,
        dark bases, fading into the haze toward the horizon.
   What it drives (only what the game hands over, or what it finds when asked to): the directional light's direction,
   colour and strength, hemisphere / ambient lights, the fog colour and the clear colour. Lights, fog objects and
   materials stay the game's own; remove() puts every value back.

   Clock: hours 0..24. setTime(h, {blend}) travels along the day so nothing pops; play(daySeconds) runs the day.
   update(dtMs) is the only place time advances (deterministic: no wall clock). */
(function (root) {
  'use strict';
  var VERSION = '1.0.0';
  var PRESETS = { dawn: 6.6, noon: 12.25, dusk: 18.0, night: 23.5 };
  var DEFAULTS = {
    time: 12.25,        // hours, or a preset name through `preset`
    dayLength: 0,       // seconds for 24 hours; 0 = the clock stands still
    clouds: 0.45,       // 0 clear .. 1 overcast
    cloudSpeed: 1,      // drift speed multiplier
    cloudScale: 1,      // bigger = smaller, more numerous clouds
    wind: 30,           // drift direction, degrees (0 = toward +X, 90 = toward +Z)
    stars: 1,           // star brightness multiplier (0 = none)
    moon: true,
    moonPhase: 0.8,     // 1 full, 0.5 half, 0.15 thin crescent
    latitude: 35,       // tilt of the sun's path: the noon sun stands 90 - latitude degrees high
    heading: 0,         // degrees: turns sunrise / sunset round the compass (0 = sun rises at +X, noon sun leans to +Z)
    moonLight: 0.24,    // moonlight strength as a share of the light's daytime strength
    ambientNight: 0.55, // ambient strength at night as a share of its daytime strength
    quality: 'high',    // 'low' = fewer cloud octaves (phones, software rendering)
    fog: true, background: true, driveLights: true,
    matchFog: true,     // fogged mesh materials fade into the dome's colour behind each pixel (false = one fog colour)
    seed: 7
  };
  /* Palette keys by hour (display colours). zen / hor / gnd: gradient; glow: sun-side horizon glow; sun: disc;
     lt: tint of the directional light; amb, at: ambient strength and tint; cl / cs: cloud lit side / shaded side. */
  var KEYS = [
    { h: 0.0,   zen: 0x060b20, hor: 0x16213f, gnd: 0x080c18, glow: 0x000000, sun: 0xff8a3a, lt: 0xffb27a, amb: 0.42, at: 0x8ca6ff, cl: 0x3a4668, cs: 0x0e1428 },
    { h: 4.8,   zen: 0x0a1230, hor: 0x1c2a50, gnd: 0x0a0f1e, glow: 0x000000, sun: 0xff8a3a, lt: 0xffb27a, amb: 0.42, at: 0x8ca6ff, cl: 0x3c4a70, cs: 0x10172e },
    { h: 5.6,   zen: 0x1a2858, hor: 0x4a4a7a, gnd: 0x141a30, glow: 0x7a2a1a, sun: 0xff8a3a, lt: 0xffb27a, amb: 0.50, at: 0xb0a8e8, cl: 0x8a6a8a, cs: 0x20244a },
    { h: 6.3,   zen: 0x2e5596, hor: 0xe8a488, gnd: 0x3a3a4e, glow: 0xb84a18, sun: 0xff8a3a, lt: 0xffb27a, amb: 0.76, at: 0xf0c4c0, cl: 0xffc4a0, cs: 0x5a4a70 },
    { h: 7.2,   zen: 0x3a74c4, hor: 0xc4d6e6, gnd: 0x6a7480, glow: 0x6a3a10, sun: 0xffd28a, lt: 0xffdcae, amb: 0.86, at: 0xfff0e4, cl: 0xfff0dc, cs: 0x8a94b0 },
    { h: 9.0,   zen: 0x2f72d2, hor: 0xa8cfee, gnd: 0x7a8a96, glow: 0x181008, sun: 0xfff2cc, lt: 0xfff4e0, amb: 1.00, at: 0xffffff, cl: 0xffffff, cs: 0x8fa2c4 },
    { h: 12.25, zen: 0x2a6ccf, hor: 0xa4cdf0, gnd: 0x7c8c98, glow: 0x000000, sun: 0xfffbe8, lt: 0xffffff, amb: 1.00, at: 0xffffff, cl: 0xffffff, cs: 0x93a6c8 },
    { h: 15.5,  zen: 0x2f70cc, hor: 0xacd0ec, gnd: 0x7c8a94, glow: 0x181008, sun: 0xfff2cc, lt: 0xfff6e4, amb: 1.00, at: 0xffffff, cl: 0xffffff, cs: 0x90a2c2 },
    { h: 17.0,  zen: 0x3668b8, hor: 0xd8cdb8, gnd: 0x787878, glow: 0x6a3c10, sun: 0xffd890, lt: 0xffe0b4, amb: 0.90, at: 0xfff0e0, cl: 0xfff0d8, cs: 0x8c90ac },
    { h: 17.9,  zen: 0x34509a, hor: 0xf0a868, gnd: 0x54464e, glow: 0xc05a18, sun: 0xff8c38, lt: 0xffae6c, amb: 0.82, at: 0xf6ccb8, cl: 0xffbc8c, cs: 0x5c4a74 },
    { h: 18.5,  zen: 0x262c6c, hor: 0xc8685a, gnd: 0x2e2838, glow: 0xa03c18, sun: 0xff6a2a, lt: 0xff9a5a, amb: 0.66, at: 0xc8a8d8, cl: 0xe88a70, cs: 0x3a3060 },
    { h: 19.2,  zen: 0x121a48, hor: 0x4a3c70, gnd: 0x121426, glow: 0x4a1a18, sun: 0xff6a2a, lt: 0xff9a5a, amb: 0.48, at: 0xa0a0ec, cl: 0x6a5a88, cs: 0x181c3c },
    { h: 20.2,  zen: 0x080e28, hor: 0x1a2648, gnd: 0x0a0e1c, glow: 0x000000, sun: 0xff8a3a, lt: 0xffb27a, amb: 0.42, at: 0x8ca6ff, cl: 0x3c4a70, cs: 0x10162c },
    { h: 24.0,  zen: 0x060b20, hor: 0x16213f, gnd: 0x080c18, glow: 0x000000, sun: 0xff8a3a, lt: 0xffb27a, amb: 0.42, at: 0x8ca6ff, cl: 0x3a4668, cs: 0x0e1428 }
  ];
  var COLS = ['zen', 'hor', 'gnd', 'glow', 'sun', 'lt', 'at', 'cl', 'cs'];
  var MOON_TINT = [0.66, 0.76, 1.0], MOON_COL = [0.93, 0.95, 1.0];
  function hex3(h) { return [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255]; }
  for (var ki = 0; ki < KEYS.length; ki++) for (var ci = 0; ci < COLS.length; ci++) KEYS[ki]['_' + COLS[ci]] = hex3(KEYS[ki][COLS[ci]]);

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function sstep(a, b, x) { var t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
  function wrap24(h) { h = h % 24; return h < 0 ? h + 24 : h; }
  function num(v, d) { v = (v == null || v === '') ? NaN : +v; return isFinite(v) ? v : d; }
  function rng(seed) { var s = (seed >>> 0) || 1; return function () { s += 0x6D2B79F5; var t = Math.imul(s ^ (s >>> 15), 1 | s); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  function toHex(c) { return (Math.round(clamp(c[0], 0, 1) * 255) << 16) | (Math.round(clamp(c[1], 0, 1) * 255) << 8) | Math.round(clamp(c[2], 0, 1) * 255); }

  /* ---- palette at an hour: smooth between keys, so nothing has a kink at a key ---- */
  function paletteAt(h, out) {
    h = wrap24(h); var i = 0; while (i < KEYS.length - 2 && KEYS[i + 1].h <= h) i++;
    var a = KEYS[i], b = KEYS[i + 1], t = sstep(0, 1, (h - a.h) / (b.h - a.h));
    for (var c = 0; c < COLS.length; c++) {
      var k = COLS[c], x = a['_' + k], y = b['_' + k], o = out[k] || (out[k] = [0, 0, 0]);
      o[0] = x[0] + (y[0] - x[0]) * t; o[1] = x[1] + (y[1] - x[1]) * t; o[2] = x[2] + (y[2] - x[2]) * t;
    }
    out.amb = a.amb + (b.amb - a.amb) * t;
    return out;
  }
  /* ---- sun and moon directions (unit vectors, +Y up) ---- */
  function bodyDir(hours, peakHour, latDeg, headDeg, out) {
    var a = (hours - peakHour) / 24 * Math.PI * 2, T = latDeg * Math.PI / 180, H = headDeg * Math.PI / 180;
    var x = -Math.sin(a), y = Math.cos(a) * Math.cos(T), z = Math.cos(a) * Math.sin(T);
    out[0] = x * Math.cos(H) + z * Math.sin(H); out[1] = y; out[2] = -x * Math.sin(H) + z * Math.cos(H);
    return out;
  }
  /* ---- the dome gradient: the SAME formula as the fragment shader below (the fog colour comes from here) ---- */
  function gradAt(P, sun, dx, dy, dz, out) {
    var l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1; dx /= l; dy /= l; dz /= l;
    var up = clamp(dy, 0, 1), k = 1 - Math.pow(1 - up, 3.2), dn = clamp(-dy, 0, 1), g = 1 - Math.pow(1 - dn, 5.0);
    var mu = Math.max(dx * sun[0] + dy * sun[1] + dz * sun[2], 0), hz = Math.exp(-Math.abs(dy) * 4.0);
    var gl = (Math.pow(mu, 3.0) * 0.72 + Math.pow(mu, 30.0) * 0.28) * hz;
    for (var i = 0; i < 3; i++) {
      var c = P.hor[i] + (P.zen[i] - P.hor[i]) * k; if (dy < 0) c = P.hor[i] + (P.gnd[i] - P.hor[i]) * g;
      out[i] = 1 - (1 - c) * Math.exp(-P.glow[i] * gl * 1.3);
    }
    return out;
  }

  var VERT_FS = [
    'varying vec3 vDir;',
    'void main() {',
    '  vec2 p = position.xy; vec3 ray;',
    '  if (projectionMatrix[3][3] > 0.5) ray = vec3(p.x * 0.42 * projectionMatrix[1][1] / projectionMatrix[0][0], p.y * 0.42, -1.0);',
    '  else ray = vec3((p.x + projectionMatrix[2][0]) / projectionMatrix[0][0], (p.y + projectionMatrix[2][1]) / projectionMatrix[1][1], -1.0);',
    '  vDir = ray * mat3(viewMatrix);',
    '  gl_Position = vec4(p, 1.0, 1.0);',
    '}'
  ].join('\n');
  var NOISE_FN = [
    'uniform sampler2D uNoise;',
    'float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return texture2D(uNoise, (i + f + 0.5) / 64.0).r; }'
  ].join('\n');
  var SKY_FRAG = [
    'varying vec3 vDir;',
    'uniform vec3 uZen, uHor, uGnd, uGlow, uSunDir, uSunCol, uMoonDir, uMoonCol, uMoonL;',
    'uniform float uSunCos, uSunVis, uSunHot, uMoonR, uMoonVis, uBand;',
    'uniform mat3 uSpinInv;',
    NOISE_FN,
    'vec3 grad(vec3 d) {',
    '  float up = clamp(d.y, 0.0, 1.0), k = 1.0 - pow(1.0 - up, 3.2), dn = clamp(-d.y, 0.0, 1.0), g = 1.0 - pow(1.0 - dn, 5.0);',
    '  vec3 c = d.y < 0.0 ? mix(uHor, uGnd, g) : mix(uHor, uZen, k);',
    '  float mu = max(dot(d, uSunDir), 0.0), hz = exp(-abs(d.y) * 4.0);',
    '  return 1.0 - (1.0 - c) * exp(-uGlow * ((pow(mu, 3.0) * 0.72 + pow(mu, 30.0) * 0.28) * hz * 1.3));',
    '}',
    'void main() {',
    '  vec3 d = normalize(vDir);',
    '  vec3 c = grad(d);',
    '  float above = smoothstep(-0.014, 0.004, d.y);',
    '  if (uBand > 0.002 && d.y > -0.05) {',
    '    vec3 s = uSpinInv * d; float b = exp(-s.x * s.x * 7.0);',
    '    c += vec3(0.40, 0.48, 0.78) * uBand * b * (0.45 + 0.55 * vn(s.yz * 7.0 + 5.0) + 0.5 * vn(s.zy * 19.0 + 1.0)) * smoothstep(-0.02, 0.3, d.y);',
    '  }',
    '  float mu = dot(d, uSunDir), m = max(mu, 0.0);',
    '  float disc = smoothstep(uSunCos - 0.00005, uSunCos + 0.00005, mu) * above * uSunVis;',
    '  vec3 halo = uSunCol * (pow(m, 900.0) * 1.1 + pow(m, 120.0) * 0.42 + pow(m, 18.0) * 0.15) * uSunVis * mix(0.35, 1.0, above) * mix(0.3, 1.0, uSunHot);',
    '  c = 1.0 - (1.0 - c) * exp(-halo);',                                   // soft knee: the glow never clips channel by channel
    '  float limb = smoothstep(uSunCos, uSunCos + (1.0 - uSunCos) * 0.55, mu);',
    '  vec3 core = mix(mix(vec3(1.0, 0.80, 0.52), vec3(1.0, 0.985, 0.90), limb), vec3(1.0, 0.99, 0.94), uSunHot);',
    '  c = mix(c, max(c, core), disc);',
    '  float mm = dot(d, uMoonDir);',
    '  if (uMoonVis > 0.002 && mm > 0.99) {',
    '    vec3 mx = normalize(cross(vec3(0.0, 1.0, 0.0), uMoonDir)), my = cross(uMoonDir, mx);',
    '    vec2 p = vec2(dot(d, mx), dot(d, my)) / uMoonR; float r = length(p);',
    '    c += uMoonCol * (exp(-r * 0.9) * 0.16) * uMoonVis * above;',
    '    if (r < 1.0) {',
    '      vec3 n = vec3(p, sqrt(max(1.0 - r * r, 0.0)));',
    '      float edge = smoothstep(1.0, 0.965, r), ph = smoothstep(-0.05, 0.16, dot(n, uMoonL)) * edge;',
    '      float maria = vn(p * 2.1 + 11.0) * 0.62 + vn(p * 5.0 + 3.0) * 0.38;',
    '      vec3 mc = uMoonCol * (0.8 + 0.2 * n.z) * (1.0 - 0.13 * smoothstep(0.42, 0.66, maria));',
    '      c = mix(c, max(c, mc * 0.2), edge * (1.0 - ph) * uMoonVis * above * 0.85);',
    '      c = mix(c, mc, ph * uMoonVis * above);',
    '    }',
    '  }',
    '  c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;',
    '  gl_FragColor = vec4(c, 1.0);',
    '}'
  ].join('\n');
  var STAR_VERT = [
    'attribute float aSize; attribute float aPhase; attribute vec3 aCol;',
    'uniform mat3 uSpin; uniform float uPx, uTime, uAlpha, uMoonCos; uniform vec3 uMoonDir;',
    'varying vec4 vCol;',
    'void main() {',
    '  vec3 d = uSpin * position;',
    '  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * d, 1.0); gl_Position.z = gl_Position.w;',
    '  float tw = 0.78 + 0.22 * sin(uTime * (1.3 + aPhase * 2.4) + aPhase * 40.0);',
    '  float px = aSize * uPx, dim = min(px, 1.0);',
    '  vCol = vec4(aCol, uAlpha * tw * smoothstep(0.01, 0.2, d.y) * dim * (1.0 - smoothstep(uMoonCos - 0.0006, uMoonCos - 0.0001, dot(d, uMoonDir))));',
    '  gl_PointSize = max(px, 1.5);',
    '}'
  ].join('\n');
  var STAR_FRAG = [
    'varying vec4 vCol;',
    'void main() { float r = length(gl_PointCoord - 0.5) * 2.0; float a = smoothstep(1.0, 0.1, r); gl_FragColor = vec4(vCol.rgb * vCol.a * a * a * a, 0.0); }'
  ].join('\n');
  var CLOUD_FRAG = [
    'varying vec3 vDir;',
    'uniform vec3 uLightDir, uLit, uShade, uHaze, uRim;',
    'uniform vec2 uOff; uniform float uCover, uScale, uLitAmt, uAlpha;',
    NOISE_FN,
    'float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < OCT; i++) { s += a * vn(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.3; a *= 0.5; } return s / OCT_SUM; }',
    'float fbm3(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < LOCT; i++) { s += a * vn(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.3; a *= 0.5; } return s / LOCT_SUM; }',
    'void main() {',
    '  vec3 d = normalize(vDir);',
    '  if (d.y < 0.012 || uAlpha < 0.002) { gl_FragColor = vec4(0.0); return; }',
    '  float inv = 1.0 / (d.y + 0.11);',
    '  vec2 base = d.xz * inv, uv = base * uScale * (1.0 + 0.8 * smoothstep(0.3, 0.95, d.y)) + uOff;',
    '  uv += (vec2(vn(uv * 0.7 + 3.1), vn(uv * 0.7 + 17.7)) - 0.5) * 0.28;',
    '  float n = fbm(uv), thr = mix(0.74, 0.17, uCover * uCover * (3.0 - 2.0 * uCover) * 0.5 + uCover * 0.5) - 0.2 * smoothstep(0.8, 1.0, uCover);',
    '  float big = vn(uv * 0.23 + 40.0);',                                   // patches of clear sky between cloud fields
    '  float bigAmt = 0.22 * (1.0 - 0.85 * smoothstep(0.6, 1.0, uCover));',
    '  n += (big - 0.5) * bigAmt;',
    '  float dens = smoothstep(thr, thr + 0.10, n);',
    '  if (dens < 0.003) { gl_FragColor = vec4(0.0); return; }',
    '  vec2 L = uLightDir.xz / (max(uLightDir.y, 0.0) + 0.11) - base; float ld = length(L); L /= (ld + 0.0001);',
    '  float n2 = fbm3(uv + L * 0.11) + (vn((uv + L * 0.11) * 0.23 + 40.0) - 0.5) * bigAmt;',
    '  float lit = clamp(0.5 + (n - n2) * 7.0 * uLitAmt * smoothstep(0.0, 0.6, ld), 0.0, 1.0);',
    '  float core = smoothstep(0.0, 0.30, n - thr);',
    '  vec3 col = mix(uShade, uLit, clamp(lit * (1.0 - 0.45 * core) + 0.22 * (1.0 - core), 0.0, 1.0));',
    '  float mu = max(dot(d, uLightDir), 0.0);',
    '  col += uRim * (pow(mu, 9.0) * 0.5 + pow(mu, 60.0) * 0.5) * (1.0 - dens * 0.75);',
    '  col = mix(col, uHaze, exp(-d.y * 6.5) * 0.85);',
    '  float a = smoothstep(0.0, 0.7, dens) * smoothstep(0.012, 0.13, d.y) * uAlpha;',
    '  gl_FragColor = vec4(clamp(col, 0.0, 1.0) * a, a);',
    '}'
  ].join('\n');

  /* Sky-matched fog: the stock fog mixes every far pixel toward ONE colour. Patched materials mix toward the dome's
     gradient in the direction of the pixel instead (elevation clamped to the horizon), so a far peak fades into the sky
     that is really behind it. Same formula as grad() above. */
  var FOG_PARS = 'varying vec3 vSkyFogDir;\nuniform vec3 uSkyFogZen, uSkyFogHor, uSkyFogGlow, uSkyFogSun; uniform float uSkyFogOn;\n';
  var FOG_VERT = '#include <fog_vertex>\n#ifdef USE_FOG\n  vSkyFogDir = mvPosition.xyz * mat3(viewMatrix);\n#endif';
  var FOG_FRAG = [
    '#ifdef USE_FOG',
    '  #ifdef FOG_EXP2',
    '    float fogFactor = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);',
    '  #else',
    '    float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);',
    '  #endif',
    '  vec3 sfD = normalize(vSkyFogDir); if (sfD.y < 0.0) sfD = normalize(vec3(sfD.x, 0.0, sfD.z) + vec3(0.0, 0.0, 0.00001));',
    '  float sfMu = max(dot(sfD, uSkyFogSun), 0.0);',
    '  vec3 sfC = 1.0 - (1.0 - mix(uSkyFogHor, uSkyFogZen, 1.0 - pow(1.0 - clamp(sfD.y, 0.0, 1.0), 3.2))) * exp(-uSkyFogGlow * ((pow(sfMu, 3.0) * 0.72 + pow(sfMu, 30.0) * 0.28) * exp(-abs(sfD.y) * 4.0) * 1.3));',
    '  gl_FragColor.rgb = mix(gl_FragColor.rgb, mix(fogColor, sfC, uSkyFogOn), fogFactor);',
    '#endif'
  ].join('\n');

  function stub(msg) {
    if (root.console && console.warn) console.warn('GameDNA_SkyDome3D: ' + msg);
    var f = function () { return s; }, s = { ok: false, error: msg, update: f, setTime: f, setPreset: f, play: f, pause: f, set: f, setEnabled: f, hide: f, remove: f,
      hours: function () { return 12; }, night: function () { return 0; }, sunDirection: function () { return [0, 1, 0]; }, lightDirection: function () { return [0, 1, 0]; },
      horizonColor: function () { return [0.6, 0.8, 0.95]; }, state: function () { return { ok: false, error: msg, errors: 1 }; }, group: null, params: {} };
    return s;
  }
  function webglOK() { try { var c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch (e) { return false; } }

  function create(options) {
    options = options || {};
    var THREE = options.THREE || root.THREE;
    if (!THREE) return stub('three.js is missing: load three.min.js (0.149.0) before this module or pass options.THREE');
    var scene = options.scene;
    if (!scene || !scene.isScene) return stub('options.scene (a THREE.Scene) is required');
    var P = {}; for (var dk in DEFAULTS) P[dk] = options[dk] != null ? options[dk] : DEFAULTS[dk];
    ['time', 'dayLength', 'clouds', 'cloudSpeed', 'cloudScale', 'wind', 'stars', 'moonPhase', 'latitude', 'heading', 'moonLight', 'ambientNight', 'seed'].forEach(function (k) { P[k] = num(P[k], DEFAULTS[k]); });
    if (typeof options.preset === 'string' && PRESETS[options.preset] != null) P.time = PRESETS[options.preset];
    var S = { hours: wrap24(P.time), playing: P.dayLength > 0, blend: null, cloudT: 0, updates: 0, renders: 0, errors: 0, lastError: null, enabled: true, removed: false, cpuMs: 0, maxStep: 0 };
    var renderer = options.renderer || null, camera = options.camera || null;
    var pal = {}, sun = [0, 1, 0], moon = [0, -1, 0], lightDir = [0, 1, 0], hzCol = [0, 0, 0], tmp3 = [0, 0, 0];
    var cur = { lightFactor: 1, body: 'sun', night: 0, ambFactor: 1, sunY: 1, moonY: -1, cloudLight: 1 };
    function fail(e) { S.errors++; S.lastError = String(e && e.message || e); }

    /* ---- textures and layers ---- */
    var R = rng(P.seed * 7919 + 13), nd = new Uint8Array(64 * 64 * 4);
    for (var i = 0; i < 64 * 64; i++) { var v = (R() * 256) | 0; nd[i * 4] = v; nd[i * 4 + 1] = (R() * 256) | 0; nd[i * 4 + 2] = v; nd[i * 4 + 3] = 255; }
    var noise = new THREE.DataTexture(nd, 64, 64, THREE.RGBAFormat);
    noise.wrapS = noise.wrapT = THREE.RepeatWrapping; noise.magFilter = noise.minFilter = THREE.LinearFilter; noise.generateMipmaps = false; noise.needsUpdate = true;
    var tri = new THREE.BufferGeometry(); tri.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    function V3() { return new THREE.Vector3(); }
    var uSky = { uZen: { value: V3() }, uHor: { value: V3() }, uGnd: { value: V3() }, uGlow: { value: V3() }, uSunDir: { value: V3() }, uSunCol: { value: V3() },
      uMoonDir: { value: V3() }, uMoonCol: { value: new THREE.Vector3(MOON_COL[0], MOON_COL[1], MOON_COL[2]) }, uMoonL: { value: V3() }, uSunCos: { value: 0.9995 }, uSunVis: { value: 1 }, uSunHot: { value: 1 },
      uMoonR: { value: 0.04 }, uMoonVis: { value: 0 }, uBand: { value: 0 }, uSpinInv: { value: new THREE.Matrix3() }, uNoise: { value: noise } };
    var uCloud = { uLightDir: { value: V3() }, uLit: { value: V3() }, uShade: { value: V3() }, uHaze: { value: V3() }, uRim: { value: V3() }, uOff: { value: new THREE.Vector2() },
      uCover: { value: P.clouds }, uScale: { value: 1 }, uLitAmt: { value: 1 }, uAlpha: { value: 1 }, uNoise: { value: noise } };
    var uStar = { uSpin: { value: new THREE.Matrix3() }, uPx: { value: 1 }, uTime: { value: 0 }, uAlpha: { value: 0 }, uMoonCos: { value: 2 }, uMoonDir: { value: V3() } };
    function layer(mat, order) { mat.fog = false; mat.toneMapped = false; var m = new THREE.Mesh(tri, mat); m.frustumCulled = false; m.renderOrder = order; m.castShadow = m.receiveShadow = false; m.raycast = function () {}; return m; }
    var skyMat = new THREE.ShaderMaterial({ uniforms: uSky, vertexShader: VERT_FS, fragmentShader: SKY_FRAG, depthWrite: false, depthTest: true });
    function cloudDefs() { var low = P.quality === 'low'; return { OCT: low ? 4 : 6, OCT_SUM: low ? '0.9375' : '0.984375', LOCT: low ? 2 : 3, LOCT_SUM: low ? '0.75' : '0.875' }; }
    var cloudMat = new THREE.ShaderMaterial({ uniforms: uCloud, defines: cloudDefs(), vertexShader: VERT_FS, fragmentShader: CLOUD_FRAG, depthWrite: false, depthTest: true,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor });
    var starMat = new THREE.ShaderMaterial({ uniforms: uStar, vertexShader: STAR_VERT, fragmentShader: STAR_FRAG, depthWrite: false, depthTest: true,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });
    var NS = 2400, sp = new Float32Array(NS * 3), ss = new Float32Array(NS), sph = new Float32Array(NS), scol = new Float32Array(NS * 3), RS = rng(P.seed * 104729 + 5);
    for (i = 0; i < NS; i++) {
      var sz = RS() * 2 - 1, sa = RS() * Math.PI * 2, sr = Math.sqrt(1 - sz * sz), mag = Math.pow(RS(), 5.5), warm = RS();
      // a share of the stars gathers along the band the dome shader paints (x near 0 before the spin)
      var sx = sr * Math.cos(sa); if (RS() < 0.42) sx *= 0.28; var ln = Math.sqrt(sx * sx + sz * sz + sr * sr * Math.sin(sa) * Math.sin(sa)) || 1;
      sp[i * 3] = sx / ln; sp[i * 3 + 1] = sz / ln; sp[i * 3 + 2] = sr * Math.sin(sa) / ln;
      ss[i] = 1.5 + mag * 3.4; sph[i] = RS();
      var br = 0.6 + 0.9 * mag + 0.35 * RS();
      scol[i * 3] = br * (warm > 0.8 ? 1.0 : 0.86); scol[i * 3 + 1] = br * (warm > 0.8 ? 0.86 : 0.92); scol[i * 3 + 2] = br * (warm > 0.8 ? 0.7 : 1.0);
    }
    var sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(sp, 3)); sg.setAttribute('aSize', new THREE.BufferAttribute(ss, 1));
    sg.setAttribute('aPhase', new THREE.BufferAttribute(sph, 1)); sg.setAttribute('aCol', new THREE.BufferAttribute(scol, 3));
    starMat.fog = false; starMat.toneMapped = false;
    var stars = new THREE.Points(sg, starMat); stars.frustumCulled = false; stars.renderOrder = -9999; stars.raycast = function () {};
    var skyMesh = layer(skyMat, -10000), cloudMesh = layer(cloudMat, -9998);
    var group = new THREE.Group(); group.name = 'GameDNA_SkyDome3D';
    group.userData.skyDome = true; group.userData.toon = false; group.userData.noBounds = true;
    group.add(skyMesh); group.add(stars); group.add(cloudMesh); scene.add(group);

    /* ---- sky-matched fog: patch the game's fogged mesh materials (chained onBeforeCompile; undone by remove()) ---- */
    var uFogOn = { value: 0 }, fogMats = [], scanIn = 0;
    function patchMat(m) {
      if (!m || !m.isMaterial || m.__skyFog || m.fog !== true || m.isShaderMaterial || m.isRawShaderMaterial || (m.userData && m.userData.skyFog === false)) return;
      var rec = { mat: m, obc: m.onBeforeCompile, key: m.customProgramCacheKey };
      m.onBeforeCompile = function (shader, r) {
        if (typeof rec.obc === 'function') rec.obc.call(this, shader, r);
        if (shader.vertexShader.indexOf('#include <fog_vertex>') < 0 || shader.fragmentShader.indexOf('#include <fog_fragment>') < 0) return;
        shader.uniforms.uSkyFogZen = uSky.uZen; shader.uniforms.uSkyFogHor = uSky.uHor; shader.uniforms.uSkyFogGlow = uSky.uGlow; shader.uniforms.uSkyFogSun = uSky.uSunDir; shader.uniforms.uSkyFogOn = uFogOn;
        shader.vertexShader = 'varying vec3 vSkyFogDir;\n' + shader.vertexShader.replace('#include <fog_vertex>', FOG_VERT);
        shader.fragmentShader = FOG_PARS + shader.fragmentShader.replace('#include <fog_fragment>', FOG_FRAG);
      };
      m.customProgramCacheKey = function () { var k = ''; try { k = typeof rec.key === 'function' ? rec.key.call(this) : ''; } catch (e) {} return k + '|' + (typeof rec.obc === 'function' ? rec.obc.toString() : '') + '|skyfog2'; };
      m.__skyFog = rec; m.needsUpdate = true; fogMats.push(rec);
    }
    function scanFog() {
      if (!P.matchFog) return;
      scene.traverse(function (o) { if (!o.isMesh || o === skyMesh || o === cloudMesh) return; var m = o.material; if (Array.isArray(m)) for (var i = 0; i < m.length; i++) patchMat(m[i]); else patchMat(m); });
    }
    function unpatchFog() {
      for (var i = 0; i < fogMats.length; i++) { var r = fogMats[i], m = r.mat; m.onBeforeCompile = r.obc; m.customProgramCacheKey = r.key; delete m.__skyFog; m.needsUpdate = true; }
      fogMats.length = 0;
    }

    /* ---- what the game hands over ---- */
    var D = { sun: null, amb: [], fogs: [], bg: null, clear: null, hidden: [] };
    function lightRec(l) { return { light: l, baseI: l.intensity, baseC: [l.color.r, l.color.g, l.color.b], baseG: l.groundColor ? [l.groundColor.r, l.groundColor.g, l.groundColor.b] : null,
      origI: l.intensity, origC: l.color.clone(), origG: l.groundColor ? l.groundColor.clone() : null, origP: l.position.clone(), wI: null, wC: null, wG: null }; }
    function findLights() {
      var dirs = [], ambs = [];
      scene.traverse(function (o) { if (o.isDirectionalLight) dirs.push(o); else if (o.isHemisphereLight || o.isAmbientLight) ambs.push(o); });
      dirs.sort(function (a, b) { return ((b.castShadow ? 1000 : 0) + b.intensity) - ((a.castShadow ? 1000 : 0) + a.intensity); });
      return { sun: dirs[0] || null, amb: ambs.concat(dirs.slice(1)) };
    }
    (function () {
      var found = (options.sun === undefined || options.ambient === undefined) ? findLights() : null;
      var sl = options.sun === undefined ? found.sun : options.sun;
      if (sl && sl.isDirectionalLight) D.sun = lightRec(sl);
      var al = options.ambient === undefined ? found.amb : options.ambient;
      (al ? (Array.isArray(al) ? al : [al]) : []).forEach(function (l) { if (l && l.isLight && (!D.sun || l !== D.sun.light)) D.amb.push(lightRec(l)); });
    })();
    var hideSrc = options.hide || null, hideExtra = [];
    function hideList() {
      var out = hideExtra.slice(), h = hideSrc;
      try { if (typeof h === 'function') h = h(); } catch (e) { fail(e); h = null; }
      if (h) (Array.isArray(h) ? h : [h]).forEach(function (o) { if (o) out.push(o); });
      return out;
    }
    function unhide(o) { if (o.userData && o.userData.skyDomeWasVisible !== undefined) { o.visible = o.userData.skyDomeWasVisible; delete o.userData.skyDomeWasVisible; } }
    function applyHide() {
      var list = hideList();
      // an object the game no longer lists (a sky rebuilt for the next level) is given back and forgotten
      for (var j = D.hidden.length - 1; j >= 0; j--) { var h = D.hidden[j]; if (list.indexOf(h) < 0) { unhide(h); D.hidden.splice(j, 1); } }
      for (var i = 0; i < list.length; i++) { var o = list[i]; if (!o || o === group) continue;
        if (D.hidden.indexOf(o) < 0) { D.hidden.push(o); o.userData = o.userData || {}; o.userData.skyDomeWasVisible = o.visible; }
        if (S.enabled && o.visible) o.visible = false; }
    }

    /* ---- the state of the sky at the current hour ---- */
    var spinM4 = new THREE.Matrix4(), headM4 = new THREE.Matrix4(), axis = V3(), m3 = new THREE.Matrix3();
    function compute() {
      var h = S.hours; paletteAt(h, pal);
      bodyDir(h, 12.25, P.latitude, P.heading, sun); bodyDir(h, 0.75, Math.min(P.latitude + 28, 72), P.heading + 14, moon);
      var oc = sstep(0.6, 1.0, P.clouds) * 0.8;                                    // overcast: zenith and horizon go toward the cloud's grey
      if (oc > 0) for (var q = 0; q < 3; q++) { var grey = pal.cs[q] * 0.55 + pal.cl[q] * 0.45; pal.zen[q] += (grey * 0.82 - pal.zen[q]) * oc; pal.hor[q] += (grey - pal.hor[q]) * oc; pal.glow[q] *= 1 - oc; }
      var sy = sun[1], my = P.moon ? moon[1] : -1;
      cur.sunY = sy; cur.moonY = my; cur.night = sstep(0.05, -0.2, sy);
      var is = sstep(-0.02, 0.22, sy), im = sstep(-0.02, 0.25, my) * P.moonLight;
      cur.cloudLight = 1 - 0.55 * sstep(0.6, 1.0, P.clouds);                                     // an overcast sky takes more than half of the direct light
      cur.body = is >= im ? 'sun' : 'moon'; cur.lightFactor = Math.abs(is - im) * cur.cloudLight;
      var b = cur.body === 'sun' ? sun : moon; lightDir[0] = b[0]; lightDir[1] = b[1]; lightDir[2] = b[2];
      // ambient: the palette runs 1 (day) .. 0.42 (night); stretch its night end to the ambientNight parameter
      cur.ambFactor = (1 - (1 - pal.amb) * (1 - P.ambientNight) / 0.58) * (1 - 0.12 * sstep(0.6, 1.0, P.clouds));
      var u = uSky;
      u.uZen.value.fromArray(pal.zen); u.uHor.value.fromArray(pal.hor); u.uGnd.value.fromArray(pal.gnd); u.uGlow.value.fromArray(pal.glow);
      u.uSunDir.value.fromArray(sun); u.uSunCol.value.fromArray(pal.sun); u.uMoonDir.value.fromArray(moon);
      var low = 1 - sstep(0.0, 0.4, sy), ang = 0.027 * (1 + 0.55 * low);
      u.uSunCos.value = Math.cos(ang); u.uSunVis.value = sstep(-0.09, -0.01, sy); u.uSunHot.value = sstep(0.0, 0.35, sy);
      u.uMoonR.value = Math.sin(0.036); u.uMoonVis.value = P.moon ? sstep(-0.04, 0.03, my) * (0.3 + 0.7 * cur.night) : 0;
      var ph = (1 - clamp(P.moonPhase, 0.05, 1)) * Math.PI; u.uMoonL.value.set(Math.sin(ph) * 0.96, Math.sin(ph) * 0.28, Math.cos(ph)).normalize();
      var T = P.latitude * Math.PI / 180, a = (h - 12.25) / 24 * Math.PI * 2;
      axis.set(0, Math.sin(T), -Math.cos(T)); spinM4.makeRotationAxis(axis, a); headM4.makeRotationY(P.heading * Math.PI / 180); headM4.multiply(spinM4);
      uStar.uSpin.value.setFromMatrix4(headM4); m3.copy(uStar.uSpin.value).transpose(); u.uSpinInv.value.copy(m3);
      var starA = sstep(-0.05, -0.24, sy) * P.stars; uStar.uAlpha.value = starA; uStar.uTime.value = S.cloudT; u.uBand.value = 0;
      uStar.uMoonDir.value.fromArray(moon); uStar.uMoonCos.value = u.uMoonVis.value > 0.01 ? Math.cos(0.036 * 1.25) : 2;
      stars.visible = starA > 0.003;
      // clouds: lit from the sun side while it is near or above the horizon, from the moon side at night
      var c = uCloud, sunSide = sy > -0.14, w = sunSide ? sstep(-0.14, -0.05, sy) : sstep(-0.14, -0.24, sy) * sstep(-0.05, 0.1, my);
      var cb = sunSide ? sun : moon; c.uLightDir.value.fromArray(cb); c.uLitAmt.value = w;                 // 0 at the hand-over: nothing jumps when the side changes
      c.uLit.value.fromArray(pal.cl); c.uShade.value.fromArray(pal.cs); gradAt(pal, sun, cb[0], 0.0, cb[2], tmp3); c.uHaze.value.set(pal.hor[0] + (tmp3[0] - pal.hor[0]) * 0.5 * w, pal.hor[1] + (tmp3[1] - pal.hor[1]) * 0.5 * w, pal.hor[2] + (tmp3[2] - pal.hor[2]) * 0.5 * w);
      var rim = sunSide ? pal.sun : MOON_COL, rs = (sunSide ? 0.5 * u.uSunVis.value : 0.16 * u.uMoonVis.value) * w; c.uRim.value.set(rim[0] * rs, rim[1] * rs, rim[2] * rs);
      var wd = P.wind * Math.PI / 180, sp = 0.012 * P.cloudSpeed; c.uOff.value.set(-Math.cos(wd) * sp * S.cloudT + 3.7, -Math.sin(wd) * sp * S.cloudT + 1.9);
      c.uCover.value = clamp(P.clouds, 0, 1); c.uScale.value = 1.6 * P.cloudScale; c.uAlpha.value = P.clouds > 0.01 ? 1 : 0; cloudMesh.visible = P.clouds > 0.01;
    }
    /* ---- drive the game's lights, fog and clear colour ---- */
    function changed(a, b) { return Math.abs(a - b) > 1e-6; }
    function driveLight(rec, factor, tint, isSun) {
      var l = rec.light;
      if (rec.wI != null && changed(l.intensity, rec.wI)) rec.baseI = l.intensity;                 // the game set a new strength: that is the new daytime value
      if (rec.wC && (changed(l.color.r, rec.wC[0]) || changed(l.color.g, rec.wC[1]) || changed(l.color.b, rec.wC[2]))) rec.baseC = [l.color.r, l.color.g, l.color.b];
      if (rec.baseG && rec.wG && (changed(l.groundColor.r, rec.wG[0]) || changed(l.groundColor.g, rec.wG[1]) || changed(l.groundColor.b, rec.wG[2]))) rec.baseG = [l.groundColor.r, l.groundColor.g, l.groundColor.b];
      var ni = rec.baseI * factor, prev = rec.wI;
      l.intensity = ni; rec.wI = ni;
      l.color.r = rec.baseC[0] * tint[0]; l.color.g = rec.baseC[1] * tint[1]; l.color.b = rec.baseC[2] * tint[2]; rec.wC = [l.color.r, l.color.g, l.color.b];
      if (rec.baseG) { var g = l.groundColor; g.r = rec.baseG[0] * tint[0] * 0.9; g.g = rec.baseG[1] * tint[1] * 0.9; g.b = rec.baseG[2] * tint[2]; rec.wG = [g.r, g.g, g.b]; }
      if (isSun && S.stepping && prev != null && rec.baseI > 0) { var st = Math.abs(ni - prev) / rec.baseI; if (st > S.maxStep) S.maxStep = st; }
    }
    var wp = V3(), tp = V3(), dv = V3(), fwd = V3();
    function aimLight() {
      if (!D.sun || !S.enabled || !P.driveLights) return;
      var l = D.sun.light;
      try {
        l.target.updateMatrixWorld(); tp.setFromMatrixPosition(l.target.matrixWorld);
        l.updateMatrixWorld(); wp.setFromMatrixPosition(l.matrixWorld);
        var dist = wp.distanceTo(tp); if (!(dist > 0.001)) dist = 50;
        wp.set(tp.x + lightDir[0] * dist, tp.y + lightDir[1] * dist, tp.z + lightDir[2] * dist);
        if (l.parent && l.parent !== scene) l.parent.worldToLocal(wp);
        l.position.copy(wp); l.updateMatrixWorld();
      } catch (e) { fail(e); }
    }
    function headingOf(cam) {
      if (cam && cam.matrixWorld) { var e = cam.matrixWorld.elements; fwd.set(-e[8], 0, -e[10]); if (fwd.lengthSq() > 1e-8) { fwd.normalize(); return fwd; } fwd.set(e[4], 0, e[6]); if (fwd.lengthSq() > 1e-8) { fwd.normalize(); return fwd; } }
      return fwd.set(lightDir[0], 0, lightDir[2]).lengthSq() > 1e-8 ? fwd.normalize() : fwd.set(0, 0, 1);
    }
    function fogRec(f) { for (var i = 0; i < D.fogs.length; i++) if (D.fogs[i].fog === f) return D.fogs[i]; var r = { fog: f, orig: f.color.clone() }; D.fogs.push(r); if (D.fogs.length > 8) D.fogs.shift(); return r; }
    function driveAir(cam) {
      var hd = headingOf(cam || camera); gradAt(pal, sun, hd.x, 0, hd.z, hzCol);
      if (!S.enabled) return;
      if (P.fog && scene.fog && scene.fog.color) { fogRec(scene.fog); var fc = scene.fog.color; fc.r = hzCol[0]; fc.g = hzCol[1]; fc.b = hzCol[2]; }
      if (P.background) {
        if (scene.background && scene.background.isColor) { if (!D.bg || D.bg.obj !== scene.background) D.bg = { obj: scene.background, orig: scene.background.clone() }; var b = scene.background; b.r = hzCol[0]; b.g = hzCol[1]; b.b = hzCol[2]; }
        else if (!scene.background && renderer && renderer.getClearColor && renderer.setClearColor) {
          if (!D.clear) { D.clear = { c: new THREE.Color(), a: renderer.getClearAlpha ? renderer.getClearAlpha() : 1 }; renderer.getClearColor(D.clear.c); D.cc = new THREE.Color(); }
          D.cc.r = hzCol[0]; D.cc.g = hzCol[1]; D.cc.b = hzCol[2]; renderer.setClearColor(D.cc, D.clear.a);
        }
      }
    }
    function drive() {
      if (!S.enabled) return;
      if (P.driveLights) {
        if (D.sun) driveLight(D.sun, cur.lightFactor, cur.body === 'sun' ? pal.lt : MOON_TINT, true);
        for (var i = 0; i < D.amb.length; i++) driveLight(D.amb[i], cur.ambFactor, pal.at, false);
        aimLight();
      }
      driveAir(null); applyHide();
      uFogOn.value = (P.matchFog && P.fog) ? 1 : 0;
      if (--scanIn <= 0) { scanIn = 15; scanFog(); }
    }
    /* ---- render-time hook: the game may move its camera or re-place its light after update(); pin both here ---- */
    var prevHook = scene.onBeforeRender, sizeV = new THREE.Vector2();
    function hook(r, sc, cam) {
      if (typeof prevHook === 'function') { try { prevHook.apply(this, arguments); } catch (e) { fail(e); } }
      if (S.removed) return;
      try {
        group.visible = S.enabled && !scene.overrideMaterial;
        if (!S.enabled) { uFogOn.value = 0; return; }
        S.renders++;
        aimLight(); driveAir(cam);
        var hpx = 720; if (r && r.getDrawingBufferSize) { r.getDrawingBufferSize(sizeV); hpx = sizeV.y || 720; }
        uStar.uPx.value = Math.max(1, hpx / 720);
        stars.visible = uStar.uAlpha.value > 0.003 && !(cam && cam.isOrthographicCamera);
      } catch (e) { fail(e); }
    }
    scene.onBeforeRender = hook;

    var api = {
      ok: true, error: null, group: group, params: P, version: VERSION,
      update: function (dtMs) {
        if (S.removed) return api;
        var t0 = (root.performance && performance.now) ? performance.now() : 0;
        try {
          var dt = num(dtMs, 0); if (dt < 0) dt = 0; if (dt > 1000) dt = 1000;
          if (dt > 0) {
            S.cloudT += dt / 1000;
            if (S.blend) {
              var B = S.blend; B.t += dt; var k = clamp(B.t / B.ms, 0, 1), e = k * k * (3 - 2 * k);
              S.hours = wrap24(B.from + B.delta * e); if (k >= 1) S.blend = null;
            } else if (S.playing && P.dayLength > 0) S.hours = wrap24(S.hours + dt / 1000 * 24 / P.dayLength);
          }
          S.updates++;
          S.stepping = dt > 0; compute(); drive(); S.stepping = false;
        } catch (e2) { fail(e2); }
        if (t0) S.cpuMs = S.cpuMs * 0.9 + (performance.now() - t0) * 0.1;
        return api;
      },
      /* setTime(hours, {blend: ms | true | false, dir: 1 | -1}): blend travels along the day (shortest way unless dir is given) */
      setTime: function (h, o) {
        if (typeof h === 'string') h = PRESETS[h]; h = num(h, NaN); if (!isFinite(h)) return api; h = wrap24(h);
        o = o || {}; var bl = o.blend;
        var delta = h - S.hours; if (o.dir > 0) { if (delta < 0) delta += 24; } else if (o.dir < 0) { if (delta > 0) delta -= 24; } else { if (delta > 12) delta -= 24; if (delta < -12) delta += 24; }
        if (bl && Math.abs(delta) > 1e-4) {
          var ms = typeof bl === 'number' ? bl : clamp(Math.abs(delta) * 450, 800, 6000);
          ms = Math.max(ms, Math.abs(delta) * 200);              // never faster than 200 ms per game hour: no light pop
          S.blend = { from: S.hours, delta: delta, ms: ms, t: 0 };
        } else { S.blend = null; S.hours = h; compute(); drive(); }
        return api;
      },
      setPreset: function (name, o) { return PRESETS[name] != null ? api.setTime(PRESETS[name], o === undefined ? { blend: true } : o) : api; },
      play: function (daySeconds) { if (daySeconds != null) P.dayLength = Math.max(0, num(daySeconds, P.dayLength)); S.playing = P.dayLength > 0; return api; },
      pause: function () { S.playing = false; return api; },
      set: function (o) {
        o = o || {};
        if (o.driveLights === false && P.driveLights) restoreLights();
        if (o.fog === false && P.fog) D.fogs.forEach(function (r) { r.fog.color.copy(r.orig); });
        if (o.background === false && P.background) restoreBg();
        for (var k in o) if (k in DEFAULTS && k !== 'seed' && k !== 'time') P[k] = (typeof DEFAULTS[k] === 'number') ? num(o[k], P[k]) : o[k];
        if (o.dayLength != null) S.playing = P.dayLength > 0;
        if (o.matchFog === false || o.fog === false) uFogOn.value = 0;
        if (o.matchFog === true) scanIn = 0;
        if (o.quality != null) { cloudMat.defines = cloudDefs(); cloudMat.needsUpdate = true; }
        if (o.time != null) return api.setTime(o.time);
        if (o.preset != null) return api.setPreset(o.preset, false);
        compute(); drive(); return api;
      },
      hide: function (objs) { (Array.isArray(objs) ? objs : [objs]).forEach(function (o) { if (o && hideExtra.indexOf(o) < 0) hideExtra.push(o); }); applyHide(); return api; },
      setEnabled: function (on) {
        on = !!on; if (on === S.enabled || S.removed) return api;
        if (!on) restore(false); S.enabled = on; group.visible = on;
        if (on) { compute(); drive(); }
        return api;
      },
      remove: function () {
        if (S.removed) return api; restore(true); S.removed = true; S.enabled = false;
        if (group.parent) group.parent.remove(group);
        if (scene.onBeforeRender === hook) scene.onBeforeRender = prevHook || function () {};
        tri.dispose(); sg.dispose(); skyMat.dispose(); cloudMat.dispose(); starMat.dispose(); noise.dispose();
        return api;
      },
      hours: function () { return S.hours; },
      night: function () { return cur.night; },
      preset: function () { var best = null, bd = 99; for (var n in PRESETS) { var d = Math.abs(PRESETS[n] - S.hours); d = Math.min(d, 24 - d); if (d < bd) { bd = d; best = n; } } return best; },
      sunDirection: function () { return sun.slice(); }, moonDirection: function () { return moon.slice(); }, lightDirection: function () { return lightDir.slice(); },
      /* the dome colour toward a direction (array [x, y, z] or Vector3); horizonColor(cameraOrDir) is the colour the fog gets */
      colorAt: function (d) { var a = d && d.isVector3 ? [d.x, d.y, d.z] : d; return gradAt(pal, sun, a[0], a[1], a[2], [0, 0, 0]); },
      horizonColor: function (c) {
        var hd; if (c && c.isCamera) hd = headingOf(c); else if (c && c.isVector3) hd = c; else if (Array.isArray(c)) hd = { x: c[0], z: c[2] }; else hd = headingOf(camera);
        return gradAt(pal, sun, hd.x, 0, hd.z, [0, 0, 0]);
      },
      state: function () {
        var l = D.sun && D.sun.light, ang = null, li = null;
        if (l) {
          try { l.target.updateMatrixWorld(); tp.setFromMatrixPosition(l.target.matrixWorld); wp.setFromMatrixPosition(l.matrixWorld); dv.subVectors(wp, tp);
            if (dv.lengthSq() > 1e-10) { dv.normalize(); ang = Math.acos(clamp(dv.x * lightDir[0] + dv.y * lightDir[1] + dv.z * lightDir[2], -1, 1)) * 180 / Math.PI; } } catch (e) { fail(e); }
          li = l.intensity;
        }
        var fogHex = scene.fog && scene.fog.color ? toHex([scene.fog.color.r, scene.fog.color.g, scene.fog.color.b]) : null;
        return { ok: true, version: VERSION, enabled: S.enabled, hours: +S.hours.toFixed(4), preset: api.preset(), playing: S.playing && P.dayLength > 0, blending: !!S.blend, dayLength: P.dayLength,
          sunDir: sun.slice(), moonDir: moon.slice(), lightDir: lightDir.slice(), lightBody: cur.body, lightFactor: +cur.lightFactor.toFixed(5), cloudLight: +cur.cloudLight.toFixed(4), ambientFactor: +cur.ambFactor.toFixed(5), night: +cur.night.toFixed(4),
          lightAngleDeg: ang == null ? null : +ang.toFixed(4), lightIntensity: li, lightBase: D.sun ? D.sun.baseI : null, maxLightStep: +S.maxStep.toFixed(5),
          horizon: toHex(hzCol), horizonRGB: hzCol.slice(), fog: fogHex, fogDriven: !!(P.fog && scene.fog && scene.fog.color), fogMaterials: uFogOn.value ? fogMats.length : 0, backgroundKept: !!(scene.background && !scene.background.isColor),
          drives: { sun: !!D.sun && !!P.driveLights, ambient: P.driveLights ? D.amb.length : 0, fog: !!(P.fog && scene.fog), hidden: D.hidden.length }, clouds: P.clouds, stars: +uStar.uAlpha.value.toFixed(4),
          updates: S.updates, renders: S.renders, cpuMs: +S.cpuMs.toFixed(4), errors: S.errors, lastError: S.lastError };
      }
    };
    function restoreLight(rec) {
      var l = rec.light; l.intensity = rec.baseI; l.color.r = rec.baseC[0]; l.color.g = rec.baseC[1]; l.color.b = rec.baseC[2];
      if (rec.baseG) { l.groundColor.r = rec.baseG[0]; l.groundColor.g = rec.baseG[1]; l.groundColor.b = rec.baseG[2]; }
      rec.wI = rec.wC = rec.wG = null;
    }
    function restoreLights() {
      if (D.sun) { restoreLight(D.sun); D.sun.light.position.copy(D.sun.origP); D.sun.light.updateMatrixWorld(); }
      D.amb.forEach(restoreLight);
    }
    function restoreBg() {
      if (D.bg) { D.bg.obj.copy(D.bg.orig); D.bg = null; }
      if (D.clear && renderer) { renderer.setClearColor(D.clear.c, D.clear.a); D.clear = null; }
    }
    function restore(final) {
      uFogOn.value = 0; if (final) unpatchFog();
      if (P.driveLights) restoreLights();
      if (P.fog) D.fogs.forEach(function (r) { r.fog.color.copy(r.orig); }); if (final) D.fogs.length = 0;
      if (P.background) restoreBg();
      D.hidden.forEach(unhide); D.hidden.length = 0;
    }
    try { compute(); drive(); } catch (e) { fail(e); }
    return api;
  }

  root.GameDNA_SkyDome3D = { version: VERSION, PRESETS: PRESETS, DEFAULTS: DEFAULTS, KEYS: KEYS, create: create, webglOK: webglOK,
    /* pure helpers (no three.js needed): used by checks */
    _paletteAt: paletteAt, _bodyDir: bodyDir, _gradAt: gradAt };
})(typeof window !== 'undefined' ? window : this);
