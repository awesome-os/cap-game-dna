/* GameDNA J-05 - Screen-space light shafts (god rays) - module v1 (plain script, no dependencies, one global).
 * Needs I-08 webgl-post.js (GameDNA_Post) loaded first.
 *
 *   const shafts = GameDNA_LightShafts.create({
 *     canvas: gameCanvas,                      // the game's 2D canvas (or post: an existing GameDNA_Post instance)
 *     clock: () => frameCount * 1000 / 60,     // game time in ms (dust motes drift on it; keeps ?t=&freeze=1 deterministic)
 *     light: () => ({ x: sun.x - camX, y: sun.y - camY }),   // light position in canvas px (or view units); may be off-screen
 *     params: { intensity: 0.9, decay: 0.965, density: 0.85, threshold: 0.72, reach: 0.6, tint: '#ffe2b0', dust: 0.5 },
 *     uiRects: () => [{ x: 0, y: 0, w: 320, h: 14 }]   // HUD rects: never a light source, never crossed by a shaft
 *   });
 *   const L = shafts.layer();                  // optional, in draw: what IS a light (window, lamp flame, glowing wisp)
 *   shafts.disc(x, y, 30, '#ffd890');          //   a soft light disc; occluders in front: draw them with 'destination-out'
 *   shafts.render();                           // once per drawn frame (same as post.render())
 *
 * Bright, unoccluded pixels near the light (soft-kneed brightness threshold, faded with distance from the light) and
 * whatever the game draws into the light layer are blurred radially toward the light position, so anything darker in
 * front of them cuts a dark streak that points away from the light. No depth buffer: occlusion comes from brightness
 * (dark = solid) and from the light layer. Optional dust motes drift inside the beams. Four passes on the shared I-08
 * pipeline (order 500-503, the volumetric band). HUD pixels (uiRects or a 'uiMask' input) never emit and are left
 * unchanged. Without WebGL, without GameDNA_Post, or with ?webgl=0, every method is a safe no-op. Never throws.
 */
(function (root) {
  'use strict';
  var VERSION = '1.1.0';
  var DEFAULTS = {
    intensity: 0.9,      // 0..3: strength of the shafts
    decay: 0.965,        // 0.8..1: weight kept per 1/64 of a ray (lower = shafts fade faster away from their source)
    contrast: 1.6,       // 1..3: power on the gathered light (higher = crisper streaks, less overall haze)
    haze: 0.3,           // 0..1: share of the light added as fog (0 = only lights what is there: darks stay dark)
    veil: 0.7,           // 0..1: how far the fog may go toward white at the brightest point (1 = it may turn white and hide sprites)
    wrap: 0,             // 0..1: light that wraps onto things standing right in front of the light (a backlit post keeps its value
                         //   next to the lit air around it instead of reading as a dark cut-out); 0 = streaks only (default; 0.6-0.8 for a
                         //   light that hides behind posts or columns)
    density: 0.85,       // 0.1..1: share of the way to the light each ray gathers (longer streaks at 1)
    threshold: 0.72,     // 0..1: brightness (brightest RGB channel) above which a pixel lets light through
    knee: 0.35,          // 0..1: soft knee width as a fraction of threshold
    reach: 0.6,          // 0.05..3: radius of the emitting area around the light, in screen heights
    tint: '#ffe2b0',     // shaft colour multiplier
    blend: 'add',        // 'add' (soft add) | 'screen' (never clips; bright scenes)
    source: 'both',      // 'both' | 'luma' (bright pixels) | 'layer' (only what the game draws into layer())
    samples: 32,         // 8..64: ray samples per pixel (quality 'high'); 'cheap' uses at most 16
    quality: 'auto',     // 'auto' | 'high' (1/2 res, two ray passes) | 'cheap' (1/4 res: phones)
    dust: 0.5,           // 0..1: dust motes drifting inside the beams (0 = none)
    dustSize: 1,         // 0.5..3: mote size multiplier
    dustStyle: 'auto',   // 'auto' | 'soft' | 'pixel' (square motes on the game's pixel grid; auto = pixel when view <= 480 px wide)
    wind: 0.3,           // -1..1: horizontal drift of the motes
    enabled: true
  };
  var NAMES = ['shafts-src', 'shafts-ray1', 'shafts-ray2', 'shafts'];
  var ORDER = 500;

  // ------------------------------------------------------------------ GLSL (ES 1.00; the I-08 prelude is added)
  var SRC = [
    'uniform float uThr, uKnee, uNorm, uLumaW, uLayerW, uReach, uAspect; uniform vec2 uLight;',
    'float pass(vec3 c) {',
    '  float br = max(c.r, max(c.g, c.b));',
    '  float kw = max(uThr * uKnee, 0.0001);',
    '  float rq = clamp(br - uThr + kw, 0.0, 2.0 * kw);',
    '  rq = rq * rq / (4.0 * kw);',
    '  return clamp(max(rq, br - uThr) * uNorm, 0.0, 1.0);',
    '}',
    'void main() {',
    '  vec2 t = 0.75 / uPrevRes;',
    '  vec3 a = texture2D(uPrev, vUv + vec2(-t.x, -t.y)).rgb, b = texture2D(uPrev, vUv + vec2(t.x, -t.y)).rgb;',
    '  vec3 c = texture2D(uPrev, vUv + vec2(-t.x, t.y)).rgb, d = texture2D(uPrev, vUv + vec2(t.x, t.y)).rgb;',
    '  vec3 s = (a * pass(a) + b * pass(b) + c * pass(c) + d * pass(d)) * 0.25 * uLumaW;',
    '  vec4 l = texture2D(uL, vUv);',
    '  s += l.rgb * l.a * uLayerW * uLOn;',
    '  vec2 lc = clamp(uLight, 0.0, 1.0);',                         // an off-screen light emits from the screen edge nearest to it
    '  vec2 dv = (vUv - lc) * vec2(uAspect, 1.0);',
    '  float q = dot(dv, dv) / max(uReach * uReach, 1e-5);',
    '  float hud = clamp(texture2D(uUi, vUv).r, 0.0, 1.0) * uUiOn;',   // HUD pixels never emit (white text would streak)
    '  gl_FragColor = vec4(clamp(s * exp(-q) * (1.0 - hud), 0.0, 1.0), 1.0);',
    '}'
  ].join('\n');
  var RAY1 = [   // radial gather toward the light: N samples over density x the distance to the light, weight decay^i
    'uniform vec2 uLight; uniform float uN, uDensity, uDecay, uNormW;',
    'void main() {',
    '  vec2 delta = (uLight - vUv) * uDensity / uN;',
    '  vec2 p = vUv + delta * (hash12(gl_FragCoord.xy) - 0.5);',   // a sub-step jitter per pixel hides banding (ray2 smooths it)
    '  vec3 sum = vec3(0.0); float w = 1.0;',
    '  for (int i = 0; i < 64; i++) {',
    '    if (float(i) >= uN) break;',
    '    vec2 e = step(vec2(0.0), p) * step(p, vec2(1.0));',            // off-screen samples are unknown: they add nothing
    '    sum += texture2D(uIn, p).rgb * (w * e.x * e.y);',
    '    w *= uDecay; p += delta;',
    '  }',
    '  gl_FragColor = vec4(clamp(sum / uNormW, 0.0, 1.0), 1.0);',
    '}'
  ].join('\n');
  var RAY2 = [   // a second, fine gather over one step of the first: N1 x N2 effective samples, no banding
    'uniform vec2 uLight; uniform float uN, uStep;',
    'void main() {',
    '  vec2 delta = (uLight - vUv) * uStep / uN;',
    '  vec2 p = vUv; vec3 sum = vec3(0.0);',
    '  for (int i = 0; i < 16; i++) {',
    '    if (float(i) >= uN) break;',
    '    vec2 e = step(vec2(0.0), p) * step(p, vec2(1.0));',
    '    sum += texture2D(uIn, p).rgb * (e.x * e.y); p += delta;',
    '  }',
    '  gl_FragColor = vec4(sum / uN, 1.0);',
    '}'
  ].join('\n');
  var COMPOSITE = [   // full res: shafts tinted and added (soft add or screen), dust motes lit by the shafts, HUD untouched
    'uniform vec3 uTint; uniform float uInt, uScreen, uDust, uDustSize, uPixel, uWind, uContrast, uHaze, uVeil, uWrap, uAspect; uniform vec2 uView;',
    'vec3 shaped(vec3 s) { float l = max(s.r, max(s.g, s.b)); return s * pow(max(l, 1e-4), uContrast - 1.0); }',
    'float mote(vec2 vp, float cs, float seed, float sp) {',
    '  vec2 q = vp + vec2(-uWind * 9.0 * sp, 3.0 * sp) * uTime;',          // the whole grid drifts: motes cross the screen
    '  vec2 id = floor(q / cs), f = q - id * cs;',
    '  float h = hash12(id + seed), h2 = hash12(id * 1.7 + seed + 11.3), h3 = hash12(id * 2.3 + seed + 27.1);',
    '  if (h > 0.25 + uDust * 0.6) return 0.0;',                                 // share of cells holding a mote
    '  float ph = h2 * 6.2832;',
    '  vec2 c = cs * (0.25 + 0.5 * vec2(h2, h3)) + cs * 0.12 * vec2(sin(uTime * (0.6 + h3) + ph), cos(uTime * (0.5 + h2) + ph * 1.3));',
    '  float r = mix(0.8, 1.7, h3) * uDustSize;',
    '  float tw = 0.55 + 0.45 * sin(uTime * (1.3 + 2.0 * h) + ph * 3.0);',  // twinkle as the mote turns in the light
    '  float m;',
    '  if (uPixel > 0.5) { vec2 d = abs(floor(f) + 0.5 - floor(c) - 0.5); m = step(max(d.x, d.y), r * 0.5); }',
    '  else { float d = length(f - c); m = 1.0 - smoothstep(r * 0.35, r, d); }',
    '  return m * tw;',
    '}',
    'void main() {',
    '  vec3 c = texture2D(uPrev, vUv).rgb;',
    '  vec3 s = texture2D(uS, vUv).rgb;',
    '  float sl = max(s.r, max(s.g, s.b));',
    '  vec3 sc = shaped(s);',                                               // contrast on the brightness, hue kept: streaks crisper, haze fades
    '  float gain = uInt * 2.2 * (1.0 + 0.6 * (uContrast - 1.0));',
    '  vec3 add = sc * uTint * gain;',
    '  vec3 fog = uScreen > 0.5 ? 1.0 - (1.0 - c) * (1.0 - clamp(add, 0.0, 1.0) * uVeil) : c + (1.0 - c) * (1.0 - exp(-add)) * uVeil;',   // never all the way to white: a sprite at the light keeps its face
    '  vec3 addL = add;',
    '  if (uWrap > 0.0) {',                                                 // light wrapping onto what stands right in front of the light
    '    vec2 r1 = vec2(0.04 / uAspect, 0.04), r2 = r1 * 2.0; vec3 w = vec3(0.0);',
    '    w += texture2D(uS, vUv + vec2(r1.x, 0.0)).rgb + texture2D(uS, vUv - vec2(r1.x, 0.0)).rgb;',
    '    w += texture2D(uS, vUv + vec2(0.0, r1.y)).rgb + texture2D(uS, vUv - vec2(0.0, r1.y)).rgb;',
    '    w += texture2D(uS, vUv + r2 * 0.7071).rgb + texture2D(uS, vUv - r2 * 0.7071).rgb;',
    '    w += texture2D(uS, vUv + vec2(r2.x, -r2.y) * 0.7071).rgb + texture2D(uS, vUv - vec2(r2.x, -r2.y) * 0.7071).rgb;',
    '    addL = max(add, shaped(w * 0.125) * uTint * gain * uWrap);',
    '  }',
    '  vec3 lit = c + c * (1.0 - c) * (1.0 - exp(-2.6 * addL));',          // light falling on what is there: darks stay dark, at most c(2 - c): never clips, values keep their order
    '  vec3 o = mix(lit, fog, uHaze);',
    '  float mk = 0.0;',
    '  if (uDust > 0.0) {',
    '    vec2 vp = vec2(vUv.x, 1.0 - vUv.y) * uView;',
    '    if (uPixel > 0.5) vp = floor(vp) + 0.5;',
    '    float beam = smoothstep(0.03, 0.15, luma(sc));',                   // motes show only inside a lit beam
    '    if (beam > 0.0) mk = (mote(vp, 22.0, 3.1, 1.0) + 0.8 * mote(vp, 14.0, 9.7, 0.6)) * beam * uDust * 1.1 * min(1.0, 0.5 + uInt);',
    '  }',
    '  o += (1.0 - o) * (1.0 - exp(-uTint * mk * 1.6));',
    '  o += (hash12(gl_FragCoord.xy + 7.0) - 0.5) / 255.0 * step(0.002, max(add.r, max(add.g, add.b)));',
    '  float hud = clamp(texture2D(uUi, vUv).r, 0.0, 1.0) * uUiOn;',
    '  gl_FragColor = vec4(mix(clamp(o, 0.0, 1.0), c, hud), 1.0);',
    '}'
  ].join('\n');

  // ------------------------------------------------------------------ helpers
  function num(v, d) { if (v == null || v === '') return d; v = Number(v); return isFinite(v) ? v : d; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function warn(msg) { try { if (root.console && console.warn) console.warn('[GameDNA_LightShafts] ' + msg); } catch (e) { } }
  var colorCtx = null, colorCache = {};
  function rgbOf(col, d) {   // any CSS colour (or [r,g,b] 0..1) -> [r, g, b] 0..1
    if (Array.isArray(col) && col.length >= 3) return [num(col[0], 1), num(col[1], 1), num(col[2], 1)];
    var key = String(col == null ? '' : col).trim(); if (!key) return d;
    if (colorCache[key]) return colorCache[key];
    var m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(key), out = null;
    if (m) {
      var s = m[1]; if (s.length === 3) s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
      out = [parseInt(s.slice(0, 2), 16) / 255, parseInt(s.slice(2, 4), 16) / 255, parseInt(s.slice(4, 6), 16) / 255];
    } else {
      try {
        if (!colorCtx) colorCtx = document.createElement('canvas').getContext('2d');
        colorCtx.fillStyle = '#000'; colorCtx.fillStyle = key; var v = String(colorCtx.fillStyle);
        var h = /^#([0-9a-f]{6})$/i.exec(v), r = /rgba?\(([^)]+)\)/.exec(v);
        if (h) out = rgbOf(v, d); else if (r) { var p = r[1].split(','); out = [num(p[0], 255) / 255, num(p[1], 255) / 255, num(p[2], 255) / 255]; }
      } catch (e) { out = null; }
    }
    if (!out) return d;
    colorCache[key] = out; return out;
  }
  function css(rgb, a) { return 'rgba(' + Math.round(rgb[0] * 255) + ',' + Math.round(rgb[1] * 255) + ',' + Math.round(rgb[2] * 255) + ',' + a + ')'; }
  function okRect(r) { return r && isFinite(r.x) && isFinite(r.y) && isFinite(r.w) && isFinite(r.h) && r.w > 0 && r.h > 0; }
  function okPt(p) { return p && isFinite(Number(p.x)) && isFinite(Number(p.y)); }

  function applyParams(P, p) {
    for (var k in p) {
      if (!(k in DEFAULTS)) continue;
      var d = DEFAULTS[k];
      if (typeof d === 'number') P[k] = num(p[k], P[k]);
      else if (typeof d === 'boolean') P[k] = p[k] !== false && p[k] !== 'false' && p[k] !== 0 && p[k] !== '0';
      else if (p[k] != null) P[k] = String(p[k]);
    }
    P.intensity = clamp(P.intensity, 0, 3); P.decay = clamp(P.decay, 0.8, 1); P.contrast = clamp(P.contrast, 1, 3); P.haze = clamp(P.haze, 0, 1); P.veil = clamp(P.veil, 0, 1); P.wrap = clamp(P.wrap, 0, 1); P.density = clamp(P.density, 0.1, 1);
    P.threshold = clamp(P.threshold, 0, 1); P.knee = clamp(P.knee, 0, 1); P.reach = clamp(P.reach, 0.05, 3);
    P.samples = Math.round(clamp(P.samples, 8, 64)); P.dust = clamp(P.dust, 0, 1); P.dustSize = clamp(P.dustSize, 0.5, 3); P.wind = clamp(P.wind, -1, 1);
    if (P.blend !== 'screen') P.blend = 'add';
    if (P.source !== 'luma' && P.source !== 'layer') P.source = 'both';
    if (P.quality !== 'high' && P.quality !== 'cheap') P.quality = 'auto';
    if (P.dustStyle !== 'soft' && P.dustStyle !== 'pixel') P.dustStyle = 'auto';
  }

  // ------------------------------------------------------------------ the no-op instance
  var DUMMY = null;
  function dummyCtx() {
    try { if (!DUMMY) { var c = document.createElement('canvas'); c.width = 1; c.height = 1; DUMMY = c.getContext('2d'); } } catch (e) { DUMMY = null; }
    return DUMMY;
  }
  function offInstance(reason, P, post) {
    var api = {
      version: VERSION, active: false, reason: reason, post: post || null, shared: false,
      layer: function () { var c = dummyCtx(); try { if (c) { c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, 1, 1); } } catch (e) { } return c; },
      disc: function () { return api; }, setLight: function () { return api; }, light: function () { return null; }, clear: function () { return api; },
      render: function (a) { try { if (post && post.render) post.render(a); } catch (e) { } return api; },
      setParams: function (p) { try { applyParams(P, p || {}); } catch (e) { } return api; },
      params: function () { var o = {}; for (var k in P) o[k] = P[k]; return o; },
      setEnabled: function () { return api; }, setUiRects: function () { return api; },
      stats: function () { return { active: false, reason: reason, mode: post && post.mode || 'off', frames: 0, layerFrames: 0, passes: [] }; },
      destroy: function () { return api; }
    };
    return api;
  }

  // ------------------------------------------------------------------ create
  function create(o) {
    o = o || {};
    var P = {}, k;
    for (k in DEFAULTS) P[k] = DEFAULTS[k];
    try { applyParams(P, o.params || {}); } catch (e) { }
    var SK = null;
    try { SK = o.skin === false || !root.GameDNA_Skin ? null : root.GameDNA_Skin.resolve(o.skin); } catch (e) { SK = null; }
    var tok = function (c) { try { if (SK && typeof c === 'string' && /^[a-z]+(\.[a-zA-Z]+)+$/.test(c) && SK.token) return SK.token(c) || c; } catch (e) { } return c; };

    var GP = root.GameDNA_Post;
    var src = o.canvas || null;
    if (typeof src === 'string') { try { src = document.querySelector(src); } catch (e) { src = null; } }
    if (src && src.canvas && src.canvas.getContext) src = src.canvas;
    var post = o.post || null, own = false;
    if (!post && src && GP && GP.instances) {   // share the game's GameDNA_Post if it already made one for this canvas
      try { var L0 = GP.instances(); for (var i = 0; i < L0.length; i++) if (L0[i].source === src) { post = L0[i]; break; } } catch (e) { }
    }
    if (!src && post && post.source) src = post.source;
    if (!post) {
      if (!GP || !GP.create) { warn('GameDNA_Post (webgl-post.js) is not loaded; light shafts off'); return offInstance('no-post', P, null); }
      if (!src) { warn('no canvas given; light shafts off'); return offInstance('no-canvas', P, null); }
      var pp = { passes: 'none' }; if (o.postParams) for (k in o.postParams) pp[k] = o.postParams[k];
      try { post = GP.create({ canvas: src, clock: o.clock, params: pp, skin: o.skin }); own = true; } catch (e) { post = null; }
      if (!post) return offInstance('no-post', P, null);
    }
    if (!post.active || !post.addPass) return offInstance(post.reason || 'off', P, post);

    var clock = typeof o.clock === 'function' ? o.clock : null;
    // coordinate space of light, uiRects, disc() and the layer context: o.view {w, h} (e.g. 640x360 while the canvas backing
    // store is 1280x720), default the canvas's own pixels
    var view = o.view && Number(o.view.w) > 0 && Number(o.view.h) > 0 ? { w: Number(o.view.w), h: Number(o.view.h) } : null;
    function vw() { return view ? view.w : Math.max(1, src.width | 0); }
    function vh() { return view ? view.h : Math.max(1, src.height | 0); }
    function vs() { return view && src && src.width ? [src.width / view.w, src.height / view.h] : [1, 1]; }
    var S = { frames: 0, layerFrames: 0, touched: false, needClear: true, lastReq: -2, useLayer: false, uiSig: '', uiCount: 0, errors: 0,
      lightFn: null, lightPt: null, lastLight: null, uv: [0.15, 1.25], quality: 'high', autoAt: -999, rebuilds: 0, lightOn: 0, lightOff: 0 };

    // ---- light position: a point {x, y} or a function returning one, in view units; off-screen is fine
    function setLight(a, b) {
      try {
        if (typeof a === 'function') { S.lightFn = a; S.lightPt = null; }
        else if (okPt(a)) { S.lightFn = null; S.lightPt = { x: Number(a.x), y: Number(a.y) }; }
        else if (isFinite(Number(a)) && isFinite(Number(b)) && a !== null && b !== null) { S.lightFn = null; S.lightPt = { x: Number(a), y: Number(b) }; }
      } catch (e) { }
      return api;
    }
    function readLight() {
      var p = null;
      if (S.lightFn) { try { p = S.lightFn(); } catch (e) { p = null; S.errors++; } }
      else p = S.lightPt;
      if (okPt(p)) S.lastLight = { x: Number(p.x), y: Number(p.y) };
      if (!S.lastLight) S.lastLight = { x: vw() * 0.15, y: -vh() * 0.25 };   // default: off-screen above the top-left
      var L = S.lastLight;
      var u = L.x / vw(), v = 1 - L.y / vh();
      u = clamp(u, -20, 21); v = clamp(v, -20, 21);   // a light far away: nearly parallel rays, never NaN
      S.uv = [u, v];
      return L;
    }
    if (o.light) setLight(o.light);

    // ---- light layer (what IS a light: window, lamp, glowing creature), same aspect as the game canvas, at most 640 px wide
    var hostLayer = o.layer && o.layer.getContext ? o.layer : null;
    var lay = null, lg = null;
    function ls() { return Math.min(1, 640 / Math.max(1, src.width | 0)); }
    function ensureLayer() {
      if (hostLayer) return null;
      try {
        var w = Math.max(1, Math.round(src.width * ls())), h = Math.max(1, Math.round(src.height * ls()));
        if (!lay) { lay = document.createElement('canvas'); lg = lay.getContext('2d'); post.setInput('shaftLight', lay, { filter: 'linear', live: true }); }
        if (lay.width !== w || lay.height !== h) { lay.width = w; lay.height = h; S.needClear = false; }
      } catch (e) { }
      return lg;
    }
    if (hostLayer) post.setInput('shaftLight', hostLayer, { filter: 'linear', live: true });
    else ensureLayer();
    function layer() {
      try {
        if (!P.enabled || !post.active) return dummyCtx();
        var c = ensureLayer();
        if (!c) return hostLayer ? hostLayer.getContext('2d') : dummyCtx();
        if (S.needClear) { c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 1; c.globalCompositeOperation = 'source-over'; c.clearRect(0, 0, lay.width, lay.height); S.needClear = false; }
        var kk = vs(), e0 = ls(); c.setTransform(kk[0] * e0, 0, 0, kk[1] * e0, 0, 0);   // every call hands the context back in view units
        c.globalCompositeOperation = 'source-over'; c.globalAlpha = 1;
        S.touched = true;
        return c;
      } catch (e) { return dummyCtx(); }
    }
    function disc(x, y, r, color, alpha) {
      try {
        x = Number(x); y = Number(y); r = Number(r);
        if (!isFinite(x) || !isFinite(y) || !isFinite(r) || r <= 0) return api;
        var a = clamp(num(alpha, 1), 0, 1); if (a <= 0) return api;
        var rgb = rgbOf(tok(color == null ? '#ffffff' : color), [1, 1, 1]);
        var c = layer(); if (!c || c === DUMMY) return api;
        var gr = c.createRadialGradient(x, y, 0, x, y, r);
        gr.addColorStop(0, css(rgb, a)); gr.addColorStop(0.35, css(rgb, a * 0.8)); gr.addColorStop(0.7, css(rgb, a * 0.3)); gr.addColorStop(1, css(rgb, 0));
        c.save(); c.globalCompositeOperation = 'lighter'; c.fillStyle = gr; c.fillRect(x - r, y - r, r * 2, r * 2); c.restore();
      } catch (e) { }
      return api;
    }

    // ---- HUD mask from uiRects (white = HUD), redrawn and re-uploaded only when the rects change. A game may pass its own
    // 'uiMask' canvas instead; with neither, whatever another element put in the shared 'uiMask' slot is read.
    var uiFn = o.uiRects, mask = null, mg = null;
    if (o.uiMask && o.uiMask.getContext) post.setInput('uiMask', o.uiMask, { filter: 'nearest', live: true });
    function ensureMask() {
      if (mask) return;
      try { mask = document.createElement('canvas'); mask.width = Math.max(1, src.width | 0); mask.height = Math.max(1, src.height | 0); mg = mask.getContext('2d'); } catch (e) { mask = null; }
    }
    if (uiFn && !(o.uiMask && o.uiMask.getContext)) ensureMask();
    function rectFill(g, r) {
      var x0 = Math.floor(r.x), y0 = Math.floor(r.y), w = Math.ceil(r.x + r.w) - x0, h = Math.ceil(r.y + r.h) - y0;
      var rad = r.r > 0 ? Math.min(r.r, w / 2, h / 2) : 0;
      if (rad <= 0.5) { g.fillRect(x0, y0, w, h); return; }
      g.beginPath(); g.moveTo(x0 + rad, y0); g.arcTo(x0 + w, y0, x0 + w, y0 + h, rad); g.arcTo(x0 + w, y0 + h, x0, y0 + h, rad);
      g.arcTo(x0, y0 + h, x0, y0, rad); g.arcTo(x0, y0, x0 + w, y0, rad); g.closePath(); g.fill();
    }
    function updateMask(force) {
      if (!mask) return;
      var list = null;
      if (uiFn) { try { list = typeof uiFn === 'function' ? uiFn() : uiFn; } catch (e) { list = null; S.errors++; } }
      var rects = [], kk = vs(), j;
      if (list && list.length) for (j = 0; j < list.length; j++) if (okRect(list[j])) { var q = list[j]; rects.push({ x: q.x * kk[0], y: q.y * kk[1], w: q.w * kk[0], h: q.h * kk[1], r: Math.max(0, +q.r || 0) * kk[0] }); }
      var w = Math.max(1, src.width | 0), h = Math.max(1, src.height | 0);
      var sig = w + 'x' + h + ':' + rects.map(function (r) { return [Math.floor(r.x), Math.floor(r.y), Math.ceil(r.w), Math.ceil(r.h), Math.round(r.r * 4)].join(','); }).join(';');
      if (sig === S.uiSig && !force) return;
      S.uiSig = sig; S.uiCount = rects.length;
      if (mask.width !== w || mask.height !== h) { mask.width = w; mask.height = h; }
      mg.setTransform(1, 0, 0, 1, 0, 0); mg.fillStyle = '#000'; mg.fillRect(0, 0, w, h);
      mg.fillStyle = '#fff'; for (j = 0; j < rects.length; j++) rectFill(mg, rects[j]);
      try { post.setInput('uiMask', mask, { filter: 'nearest', live: false }); } catch (e) { }
    }

    // ---- quality: 'auto' picks 'cheap' (1/4 res, one ray pass of <= 16 samples) on coarse-pointer devices and on very large overlays
    function pickQuality() {
      if (P.quality !== 'auto') return P.quality;
      var coarse = false, big = false;
      try { coarse = !!(root.matchMedia && root.matchMedia('(pointer: coarse)').matches); } catch (e) { }
      try { var st = post.stats() || {}; big = (st.w || 0) * (st.h || 0) > 3200000; } catch (e) { }
      return coarse || big ? 'cheap' : 'high';
    }
    function cfg() {
      var cheap = S.quality === 'cheap';
      return { scale: cheap ? 0.25 : 0.5, n1: cheap ? Math.min(16, P.samples) : P.samples, n2: cheap ? 4 : 6 };
    }

    // ---- per-frame bookkeeping, inside the post flush before any pass draws (from the first pass's skip())
    function preFrame() {
      try {
        S.frames++;
        var req = -1; try { req = post.stats().requests; } catch (e) { }
        if (req === S.lastReq && S.frames > 1) { if (mask) updateMask(); return; }   // a watchdog repaint (no new game frame): keep this frame's layer
        S.lastReq = req;
        S.useLayer = hostLayer ? true : S.touched;
        if (S.useLayer) S.layerFrames++;
        if (!hostLayer && !S.touched && lay && !S.needClear) { lg.setTransform(1, 0, 0, 1, 0, 0); lg.clearRect(0, 0, lay.width, lay.height); }
        S.touched = false; S.needClear = true;
        if (mask) updateMask();
        var L = readLight();
        if (L.x >= 0 && L.y >= 0 && L.x <= vw() && L.y <= vh()) S.lightOn++; else S.lightOff++;
        if (P.quality === 'auto' && S.frames - S.autoAt >= 120) { S.autoAt = S.frames; var qn = pickQuality(); if (qn !== S.quality) { S.quality = qn; rebuildSoon = true; } }
      } catch (e) { S.errors++; }
    }
    var rebuildSoon = false;
    function off() { return !P.enabled || P.intensity <= 0; }
    function curve(br, thr, knee) {
      var kw = Math.max(thr * knee, 0.0001), rq = clamp(br - thr + kw, 0, 2 * kw); rq = rq * rq / (4 * kw);
      return Math.max(rq, br - thr);
    }

    // ---- passes (band 500-599 of the I-08 order)
    function defs() {
      var C = cfg();
      return [
        { name: 'shafts-src', order: ORDER, scale: C.scale, branch: true, inputs: { uL: 'shaftLight', uUi: 'uiMask' }, frag: SRC,
          skip: function () { preFrame(); return off(); },
          uniforms: function (s) {
            var thr = clamp(P.threshold, 0.01, 0.995);
            var lw = P.source === 'layer' ? 0 : 1, ew = P.source === 'luma' ? 0 : (S.useLayer ? 1 : 0);
            var res = s && s.res ? s.res : [16, 9];
            return { uThr: thr, uKnee: P.knee, uNorm: 1 / Math.max(0.005, curve(1, thr, P.knee)), uLumaW: lw, uLayerW: ew, uReach: P.reach,
              uAspect: res[0] / Math.max(1, res[1]), uLight: S.uv };
          } },
        { name: 'shafts-ray1', order: ORDER + 1, scale: C.scale, branch: true, inputs: { uIn: 'shafts-src' }, frag: RAY1,
          skip: function () { return off(); },
          uniforms: function () {
            var c = cfg(), n = c.n1, d = Math.pow(P.decay, 64 / n), nw = d >= 0.99999 ? n : (1 - Math.pow(d, n)) / (1 - d);   // decay is per 1/64 of the ray: the same look at any sample count
            return { uLight: S.uv, uN: n, uDensity: P.density, uDecay: d, uNormW: nw };
          } },
        { name: 'shafts-ray2', order: ORDER + 2, scale: C.scale, branch: true, inputs: { uIn: 'shafts-ray1' }, frag: RAY2,
          skip: function () { return off(); },
          uniforms: function () { var c = cfg(); return { uLight: S.uv, uN: c.n2, uStep: P.density / c.n1 }; } },
        { name: 'shafts', order: ORDER + 3, scale: 1, inputs: { uS: 'shafts-ray2', uUi: 'uiMask' }, frag: COMPOSITE,
          skip: function () { return off(); },
          uniforms: function () {
            var pix = P.dustStyle === 'pixel' || (P.dustStyle === 'auto' && vw() <= 480);
            return { uTint: rgbOf(tok(P.tint), [1, 0.89, 0.69]), uInt: P.intensity, uScreen: P.blend === 'screen' ? 1 : 0,
              uContrast: P.contrast, uHaze: P.haze, uVeil: P.veil, uWrap: P.wrap, uAspect: vw() / vh(), uDust: P.dust, uDustSize: P.dustSize * (pix ? 1 : Math.max(1, vh() / 300)), uPixel: pix ? 1 : 0, uWind: P.wind, uView: [vw(), vh()] };
          } }
      ];
    }
    var broken = [];
    function install() {
      var D = defs();
      for (var di = 0; di < D.length; di++) { D[di].enabled = P.enabled !== false; D[di].defaults = {}; post.addPass(D[di]); }
      broken = [];
      for (di = 0; di < NAMES.length; di++) { var g0 = post.get(NAMES[di]); if (!g0 || g0.error) broken.push(NAMES[di]); }
      if (broken.length) warn('light-shaft passes failed to compile: ' + broken.join(', '));
    }
    S.quality = pickQuality();
    install();
    function maybeRebuild() { if (rebuildSoon) { rebuildSoon = false; S.rebuilds++; try { install(); } catch (e) { S.errors++; } } }

    function setEnabled(on) {
      P.enabled = on !== false;
      try { for (var i2 = 0; i2 < NAMES.length; i2++) post.enable(NAMES[i2], P.enabled); } catch (e) { }
      return api;
    }

    var api = {
      version: VERSION, active: true, reason: '', post: post, shared: !own,
      layer: layer, disc: disc, setLight: setLight,
      light: function () { try { return readLight(); } catch (e) { return null; } },
      clear: function () { try { if (lg && lay) { lg.setTransform(1, 0, 0, 1, 0, 0); lg.clearRect(0, 0, lay.width, lay.height); } } catch (e) { } return api; },
      render: function (a) { try { maybeRebuild(); post.render(a); } catch (e) { } return api; },
      setParams: function (p) {
        try {
          var was = P.enabled, wq = P.quality; applyParams(P, p || {});
          if (P.enabled !== was) setEnabled(P.enabled);
          if (P.quality !== wq || (p && p.samples != null)) { var qn = pickQuality(); if (qn !== S.quality || P.quality !== wq) { S.quality = qn; rebuildSoon = true; } }
          maybeRebuild(); post.render();
        } catch (e) { }
        return api;
      },
      params: function () { var oo = {}; for (var key in P) oo[key] = P[key]; return oo; },
      setEnabled: setEnabled,
      setUiRects: function (fn) { try { uiFn = fn || null; if (uiFn) ensureMask(); if (mask) updateMask(true); } catch (e) { } return api; },
      stats: function () {
        var st = {}; try { st = post.stats() || {}; } catch (e) { }
        var L = S.lastLight, C = cfg();
        return { active: !!post.active, reason: post.reason || '', mode: post.mode, shared: !own, enabled: P.enabled,
          quality: S.quality, scale: C.scale, samples: C.n1 * C.n2, frames: S.frames, layerFrames: S.layerFrames, layerOn: S.useLayer,
          light: L ? { x: Math.round(L.x * 10) / 10, y: Math.round(L.y * 10) / 10, onScreen: L.x >= 0 && L.y >= 0 && L.x <= vw() && L.y <= vh() } : null,
          lightOnFrames: S.lightOn, lightOffFrames: S.lightOff, uiRects: S.uiCount, errors: S.errors, rebuilds: S.rebuilds, broken: broken.slice(),
          passes: (st.passes || []).filter(function (n) { return NAMES.indexOf(n) >= 0; }), postPasses: st.passes || [],
          w: st.w, h: st.h, avgMs: st.avgMs, lastMs: st.lastMs };
      },
      destroy: function () {
        try { for (var i3 = 0; i3 < NAMES.length; i3++) post.removePass(NAMES[i3]); } catch (e) { }
        try { if (lay) post.removeInput('shaftLight'); if (mask) post.removeInput('uiMask'); } catch (e) { }
        try { if (own) post.destroy(); } catch (e) { }
        api.active = false; api.reason = 'destroyed'; return api;
      }
    };
    try { post.render(); } catch (e) { }
    return api;
  }

  root.GameDNA_LightShafts = { version: VERSION, create: create, defaults: DEFAULTS, passNames: NAMES.slice() };
})(typeof window !== 'undefined' ? window : this);
