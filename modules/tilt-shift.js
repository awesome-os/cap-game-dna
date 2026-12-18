/* GameDNA J-04 - Tilt-shift miniature - module v1 (plain script, no dependencies, one global). Needs I-08 webgl-post.js (GameDNA_Post).
 *
 *   const tilt = GameDNA_TiltShift.create({
 *     canvas: gameCanvas,                        // the game's 2D canvas (or post: an existing GameDNA_Post instance)
 *     clock: () => frameCount * 1000 / 60,       // game time in ms: focus pulls run on it (?t=&freeze=1 stays deterministic)
 *     uiRects: () => [{ x: 0, y: 0, w: 256, h: 16 }],   // HUD in canvas px: never blurred, never smeared into the world
 *     params: { center: 0.55, band: 0.2, falloff: 0.3, blur: 6, saturation: 0.18, contrast: 0.08 }
 *   });
 *   tilt.focus(hero.y - camY, { ms: 600 });     // pull the sharp band to a point of interest (on-screen px), in the game step
 *   tilt.render();                              // once per drawn frame (same as post.render(); either is enough)
 *
 * Four passes on the I-08 chain (order 400-403, the depth-of-field band): a masked downsample, a horizontal and a vertical
 * Gaussian whose radius grows with the distance from a horizontal focus band, and a composite that keeps the band
 * pixel-exact, crossfades a small full-resolution blur into the low-resolution one (no seam), and lifts saturation and
 * contrast a little so the scene reads as a tabletop model. HUD pixels (uiRects or the shared 'uiMask') stay as drawn and
 * are never blurred into the world. Optional 'depth' mode: the host draws a layer-depth canvas and the band is in depth.
 * Without WebGL, without GameDNA_Post, or with ?webgl=0, every method is a safe no-op and the 2D frame is unchanged. Never throws.
 */
(function (root) {
  'use strict';
  var VERSION = '1.0.0';
  var DEFAULTS = {
    center: 0.55,        // band centre: fraction of the view height from the top (depth mode: the depth in focus, 0..1)
    band: 0.2,           // full height of the sharp band, fraction of the view height (depth mode: depth units)
    falloff: 0.3,        // distance over which the blur grows from 0 to `blur`, fraction of the view height (depth: depth units)
    blur: 6,             // largest blur radius in px at a 360 px tall view (scales with the view height); 0 = no blur
    angle: 0,            // band tilt in degrees (0 = horizontal; positive turns it clockwise)
    saturation: 0.18,    // colour lift outside the HUD (0 = none; 0.18 = +18 %)
    contrast: 0.08,      // contrast lift outside the HUD
    pullMs: 600,         // default focus-pull time in game ms (focus() without ms)
    lag: 220,            // track(): spring time scale in ms; a jump of the target settles in about 2.4 x lag (needs update() per step)
    res: 'auto',         // blur buffer scale: 'auto' (0.5, or 0.25 on a large overlay) | 1 | 0.5 | 0.25
    mode: 'band',        // 'band' (screen rows) | 'depth' (a host depth canvas: options.depth)
    split: 0,            // demo / test aid: the left fraction of the view is shown untouched
    showBand: false,     // draws thin guide lines at the band edges and where the blur reaches full strength
    enabled: true
  };
  var NAMES = ['tilt-down', 'tilt-h', 'tilt-v', 'tilt'];
  var IN_MASK = 'tiltMask', IN_DEPTH = 'tiltDepth';

  // ------------------------------------------------------------------ GLSL (ES 1.00; the I-08 prelude is added)
  var COMMON = [
    'uniform vec4 uBand;      // centre, half band, falloff, mode (0 rows, 1 depth); view-height fractions or depth units',
    'uniform vec2 uN;         // band normal in (x * aspect, y down) view units',
    'uniform float uAspect, uMaxR;',
    'float hudAt(vec2 uv) {',
    '  float m = 0.0;',
    '  if (uUiOn > 0.5) m = max(m, step(0.5, texture2D(uUi, uv).r));',
    '  if (uTmOn > 0.5) m = max(m, step(0.5, texture2D(uTm, uv).r));',
    '  return m;',
    '}',
    'float bandDist(vec2 uv) {',
    '  if (uBand.w > 0.5) return abs(texture2D(uDp, uv).r * uDpOn - uBand.x);',
    '  vec2 p = vec2((uv.x - 0.5) * uAspect, 1.0 - uv.y);',
    '  return abs(dot(p - vec2(0.0, uBand.x), uN));',
    '}',
    'float rampAt(vec2 uv) {',
    '  float r = clamp((bandDist(uv) - uBand.y) / max(uBand.z, 0.0001), 0.0, 1.0);',
    '  return r * r * (3.0 - 2.0 * r);',
    '}'
  ].join('\n');
  var DOWN = [
    'uniform float uOff;      // source px between the four taps (0.25 / scale): a box filter over the output texel',
    'void main() {',
    '  vec2 o = uOff / uPrevRes; vec4 acc = vec4(0.0);',
    '  for (int i = 0; i < 4; i++) {',
    '    vec2 uv = vUv + vec2(i == 0 || i == 2 ? -o.x : o.x, i < 2 ? -o.y : o.y);',
    '    float k = 1.0 - hudAt(uv);',   // HUD pixels carry weight 0: they can never be blurred into the world
    '    acc += vec4(texture2D(uPrev, uv).rgb * k, k);',
    '  }',
    '  gl_FragColor = acc * 0.25;',
    '}'
  ].join('\n');
  var BLUR = [
    'uniform vec2 uDirB; uniform float uS;',
    'void main() {',
    '  float R = rampAt(vUv) * uMaxR * uS;   // this row\'s radius in buffer px',
    '  vec4 c = texture2D(uIn, vUv);',
    '  if (R < 0.05) { gl_FragColor = c; return; }',
    '  vec2 st = uDirB * (R / 6.0) / uRes;',
    '  vec4 acc = c; float ws = 1.0;',
    '  for (int i = 1; i <= 6; i++) {',   // 13 taps, sigma = R / 2: the same Gaussian shape at every radius
    '    float fi = float(i), w = exp(-0.5 * fi * fi / 9.0);',
    '    acc += (texture2D(uIn, vUv + st * fi) + texture2D(uIn, vUv - st * fi)) * w; ws += 2.0 * w;',
    '  }',
    '  gl_FragColor = acc / ws;',
    '}'
  ].join('\n');
  var COMPOSITE = [
    'uniform float uRlow, uSat, uCon, uSplit, uGuide;',
    'vec3 lift(vec3 c) {',
    '  float l = dot(c, vec3(0.299, 0.587, 0.114));',
    '  c = mix(vec3(l), c, 1.0 + uSat);',
    '  c = (c - 0.5) * (1.0 + uCon) + 0.5;',
    '  return clamp(c, 0.0, 1.0);',
    '}',
    'void main() {',
    '  vec4 sh = texture2D(uPrev, vUv);',
    '  if (hudAt(vUv) > 0.5 || vUv.x < uSplit) { gl_FragColor = vec4(sh.rgb, 1.0); return; }',
    '  float R = rampAt(vUv) * uMaxR;          // overlay px',
    '  vec3 col = sh.rgb;',
    '  if (R > 0.0) {',
    '    vec3 small = col;',
    '    if (R < uRlow) {',   // near the band: a 25-tap Gaussian disc at full resolution (three rings out to R), HUD-masked
    '      vec2 px = R / uPrevRes; vec4 acc = vec4(sh.rgb, 1.0);',
    '      float nearHud = max(max(hudAt(vUv + px), hudAt(vUv - px)), max(hudAt(vUv + vec2(px.x, -px.y)), hudAt(vUv - vec2(px.x, -px.y))));',
    '      for (int i = 0; i < 24; i++) {',
    '        float fi = float(i), ri = floor(fi / 8.0), ring = (ri + 1.0) / 3.0;',
    '        float a = (fi - ri * 8.0) * 0.7853982 + ri * 0.2617994;',
    '        float w = exp(-2.0 * ring * ring);',   // sigma = R / 2
    '        vec2 uv = vUv + vec2(cos(a), sin(a)) * ring * px;',
    '        float k = (nearHud > 0.5 ? 1.0 - hudAt(uv) : 1.0) * w;',   // per-tap HUD test only when a HUD rect touches the disc box
    '        acc += vec4(texture2D(uPrev, uv).rgb * k, k);',
    '      }',
    '      small = acc.rgb / acc.a;',
    '    }',
    '    vec4 b = texture2D(uB, vUv);',
    '    vec3 big = (uBOn > 0.5 && b.a > 0.02) ? b.rgb / b.a : small;',
    '    col = mix(small, big, smoothstep(0.4 * uRlow, uRlow, R));',   // crossfade: the two blurs agree at R = uRlow
    '  }',
    '  col = lift(col);',
    '  if (uGuide > 0.5) {',
    '    float d = bandDist(vUv), px = uBand.w > 0.5 ? 0.004 : 1.0 / uRes.y;',
    '    float e1 = abs(d - uBand.y), e2 = abs(d - uBand.y - uBand.z);',
    '    float dash = step(0.5, fract((vUv.x * uRes.x) / 14.0));',
    '    if (e1 < 1.2 * px) col = mix(col, vec3(1.0, 0.97, 0.88), 0.85);',
    '    else if (e2 < 1.0 * px && dash > 0.5) col = mix(col, vec3(0.62, 0.86, 1.0), 0.7);',
    '  }',
    '  gl_FragColor = vec4(col, 1.0);',
    '}'
  ].join('\n');

  // ------------------------------------------------------------------ helpers
  function num(v, d) { if (v == null || v === '') return d; v = Number(v); return isFinite(v) ? v : d; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function warn(msg) { try { if (root.console && console.warn) console.warn('[GameDNA_TiltShift] ' + msg); } catch (e) { } }
  function okRect(r) { return r && isFinite(r.x) && isFinite(r.y) && isFinite(r.w) && isFinite(r.h) && r.w > 0 && r.h > 0; }
  function ease(x) { return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; }   // ease in-out cubic
  function applyParams(P, p) {
    for (var k in p) {
      if (!(k in DEFAULTS)) continue;
      var d = DEFAULTS[k], v = p[k];
      if (k === 'res') { P.res = v === 'auto' || v == null || v === '' ? 'auto' : (num(v, 0.5) >= 0.75 ? 1 : num(v, 0.5) >= 0.375 ? 0.5 : 0.25); continue; }
      if (typeof d === 'number') P[k] = num(v, P[k]);
      else if (typeof d === 'boolean') P[k] = d ? !(v === false || v === 'false' || v === 0 || v === '0') : (v === true || v === 'true' || v === 1 || v === '1');
      else P[k] = String(v);
    }
    P.center = clamp(P.center, -0.5, 1.5); P.band = clamp(P.band, 0, 2); P.falloff = clamp(P.falloff, 0.005, 2);
    P.blur = clamp(P.blur, 0, 16); P.angle = clamp(P.angle, -60, 60); P.saturation = clamp(P.saturation, -1, 1); P.contrast = clamp(P.contrast, -0.5, 1);
    P.pullMs = Math.max(0, P.pullMs); P.lag = Math.max(1, P.lag); P.split = clamp(P.split, 0, 1);
    if (P.mode !== 'depth') P.mode = 'band';
  }

  // ------------------------------------------------------------------ the no-op instance
  function offInstance(reason, P, post) {
    var api = {
      version: VERSION, active: false, reason: reason, post: post || null, shared: false,
      focus: function () { return api; }, track: function () { return api; }, update: function () { return api; },
      render: function (a) { try { if (post && post.render) post.render(a); } catch (e) { } return api; },
      setUiRects: function () { return api; }, setDepth: function () { return api; },
      setParams: function (p) { try { applyParams(P, p || {}); } catch (e) { } return api; },
      params: function () { var o = {}; for (var k in P) o[k] = P[k]; return o; },
      setEnabled: function () { return api; }, band: function () { return null; }, blurAt: function () { return 0; },
      stats: function () { return { active: false, reason: reason, mode: post && post.mode || 'off', frames: 0, drawn: 0, focusCalls: 0, passes: [] }; },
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

    var GP = root.GameDNA_Post;
    var src = o.canvas || null;
    if (typeof src === 'string') { try { src = document.querySelector(src); } catch (e) { src = null; } }
    if (src && src.canvas && src.canvas.getContext) src = src.canvas;
    var post = o.post || null, own = false;
    if (!post && src && GP && GP.instances) {   // share the game's GameDNA_Post if it already made one for this canvas
      try { var L = GP.instances(); for (var i = 0; i < L.length; i++) if (L[i].source === src) { post = L[i]; break; } } catch (e) { }
    }
    if (!src && post && post.source) src = post.source;
    if (!post) {
      if (!GP || !GP.create) { warn('GameDNA_Post (webgl-post.js) is not loaded; tilt-shift off'); return offInstance('no-post', P, null); }
      if (!src) { warn('no canvas given; tilt-shift off'); return offInstance('no-canvas', P, null); }
      var pp = { passes: 'none' }; if (o.postParams) for (k in o.postParams) pp[k] = o.postParams[k];
      try { post = GP.create({ canvas: src, clock: o.clock, params: pp, skin: o.skin }); own = true; } catch (e) { post = null; }
      if (!post) return offInstance('no-post', P, null);
    }
    if (!post.active || !post.addPass) return offInstance(post.reason || 'off', P, post);

    var clock = typeof o.clock === 'function' ? o.clock : null;
    var view = o.view && Number(o.view.w) > 0 && Number(o.view.h) > 0 ? { w: Number(o.view.w), h: Number(o.view.h) } : null;
    function VW() { return view ? view.w : (src.width || 1); }
    function VH() { return view ? view.h : (src.height || 1); }
    function vs() { return view && src && src.width ? [src.width / view.w, src.height / view.h] : [1, 1]; }
    var S = { lastMs: 0, frames: 0, drawn: 0, focusCalls: 0, focusIgnored: 0, focusBad: 0, tracks: 0, updates: 0, errors: 0, uiErrors: 0, trackErrors: 0,
      uiSig: '', uiCount: 0, scale: 0, rebuilds: 0 };
    function nowMs() {
      if (clock) { try { var v = Number(clock()); if (isFinite(v)) return v; } catch (e) { } }
      return S.lastMs;
    }

    // ---- focus: a base band, an optional timed pull (pure function of the game clock), an optional tracked target
    var base = { c: P.center, b: P.band }, tween = null, trackFn = null, trackC = null, trackV = 0, trackLag = null;
    function bandAt(ms) {
      if (trackFn) {
        var tgt = readTrack();
        if (tgt != null) { if (trackC == null || S.updates === 0) trackC = tgt; return { c: trackC, b: base.b }; }
      }
      if (!tween) return { c: base.c, b: base.b };
      var x = tween.dur > 0 ? clamp((ms - tween.t0) / tween.dur, 0, 1) : 1;
      if (ms < tween.t0) x = 0;
      var e = ease(x);
      return { c: tween.fc + (tween.tc - tween.fc) * e, b: tween.fb + (tween.tb - tween.fb) * e };
    }
    function centreOf(target) {   // view px (a number, {y} or {x, y}) -> band centre as a view-height fraction
      var x = null, y = null;
      if (target && typeof target === 'object') { y = Number(target.y); if (target.x != null) x = Number(target.x); }
      else y = Number(target);
      if (!isFinite(y)) return null;
      var c = y / VH();
      if (x != null && isFinite(x) && P.angle) c -= Math.tan(P.angle * Math.PI / 180) * (x - VW() / 2) / VH();   // the tilted line passes through the point
      return clamp(c, -0.5, 1.5);
    }
    function readTrack() {
      try { var v = trackFn(); return centreOf(v); } catch (e) { S.trackErrors++; return null; }
    }
    function focus(target, opts) {
      try {
        opts = opts || {};
        S.focusCalls++;
        if (P.mode === 'depth') { var dz = Number(target && typeof target === 'object' ? target.depth : target); if (!isFinite(dz)) { S.focusBad++; return api; } return pull(clamp(dz, 0, 1), opts.band != null ? num(opts.band, base.b) : null, opts); }
        var c = centreOf(target);
        if (c == null) { S.focusBad++; return api; }   // NaN or nothing: keep the band where it is (never jumps to the centre)
        var b = opts.band != null && isFinite(opts.band) ? clamp(Number(opts.band) / VH(), 0, 2) : null;
        return pull(c, b, opts);
      } catch (e) { S.errors++; return api; }
    }
    function pull(c, b, opts) {
      var ms = nowMs(), cur = bandAt(ms), tb = b == null ? cur.b : b;
      var aim = tween ? { c: tween.tc, b: tween.tb } : base;
      if (Math.abs(aim.c - c) < 0.002 && Math.abs(aim.b - tb) < 0.002) { S.focusIgnored++; return api; }   // the same target again (a per-frame caller): no restart
      var dur = opts.ms != null ? Math.max(0, num(opts.ms, P.pullMs)) : P.pullMs;
      if (opts.instant || dur <= 0) { base = { c: c, b: tb }; tween = null; return api; }
      tween = { fc: cur.c, fb: cur.b, tc: c, tb: tb, t0: ms, dur: dur };
      base = { c: c, b: tb };
      return api;
    }
    function track(fn, opts) {
      var now0 = bandAt(nowMs());   // a new target is reached by easing from where the band is now (no jump)
      trackFn = typeof fn === 'function' ? fn : null; trackC = trackFn ? now0.c : null; S.tracks++;
      if (opts && opts.lag != null) trackLag = Math.max(1, num(opts.lag, P.lag));
      if (!trackFn) { base = { c: now0.c, b: now0.b }; tween = null; trackV = 0; }
      return api;
    }
    function update(dt) {
      try {
        S.updates++;
        dt = num(dt, 1000 / 60); if (dt <= 0) return api;
        if (trackFn) {
          var tgt = readTrack(); if (tgt == null) return api;
          if (trackC == null) { trackC = tgt; trackV = 0; }
          // critically damped spring (starts from rest, no overshoot): settles about 2.4 x lag after a jump of the target
          var w = 2000 / (trackLag || P.lag), h = dt / 1000, n = Math.max(1, Math.ceil(h / 0.008)), hs = h / n;
          for (var i = 0; i < n; i++) { trackV += (w * w * (tgt - trackC) - 2 * w * trackV) * hs; trackC += trackV * hs; }
        }
      } catch (e) { S.errors++; }
      return api;
    }

    // ---- HUD: an own exact mask (full canvas size, nearest) from uiRects; the shared 'uiMask' is read too, never written
    var uiFn = o.uiRects || null, mk = null, mg = null;
    function updateMask() {
      if (!uiFn) { if (S.uiCount) { S.uiCount = 0; S.uiSig = ''; try { post.removeInput(IN_MASK); } catch (e) { } } return; }
      var list = null;
      try { list = typeof uiFn === 'function' ? uiFn() : uiFn; } catch (e) { list = null; S.uiErrors++; }
      var rects = [], kk = vs(), i;
      if (list && list.length) for (i = 0; i < list.length && i < 64; i++) if (okRect(list[i])) {
        var q = list[i]; rects.push({ x: q.x * kk[0], y: q.y * kk[1], w: q.w * kk[0], h: q.h * kk[1], r: Math.max(0, +q.r || 0) * kk[0] });
      }
      var W = Math.max(1, src.width | 0), H = Math.max(1, src.height | 0);
      var sig = W + 'x' + H + ':' + rects.map(function (r) { return [Math.floor(r.x), Math.floor(r.y), Math.ceil(r.w), Math.ceil(r.h), Math.round(r.r)].join(','); }).join(';');
      if (sig === S.uiSig) return;
      S.uiSig = sig; S.uiCount = rects.length;
      try {
        if (!mk) { mk = document.createElement('canvas'); mg = mk.getContext('2d'); }
        if (mk.width !== W || mk.height !== H) { mk.width = W; mk.height = H; }
        mg.setTransform(1, 0, 0, 1, 0, 0); mg.fillStyle = '#000'; mg.fillRect(0, 0, W, H); mg.fillStyle = '#fff';
        for (i = 0; i < rects.length; i++) {
          var r = rects[i], x0 = Math.floor(r.x), y0 = Math.floor(r.y), w = Math.ceil(r.x + r.w) - x0, h = Math.ceil(r.y + r.h) - y0, rad = Math.min(r.r, w / 2, h / 2);
          if (rad <= 0.5) { mg.fillRect(x0, y0, w, h); continue; }
          mg.beginPath(); mg.moveTo(x0 + rad, y0); mg.arcTo(x0 + w, y0, x0 + w, y0 + h, rad); mg.arcTo(x0 + w, y0 + h, x0, y0 + h, rad);
          mg.arcTo(x0, y0 + h, x0, y0, rad); mg.arcTo(x0, y0, x0 + w, y0, rad); mg.closePath(); mg.fill();
        }
        post.setInput(IN_MASK, mk, { filter: 'nearest', live: false });
      } catch (e) { S.errors++; }
    }

    // ---- depth mode: a host canvas, red = layer depth 0..1, same orientation and aspect as the game canvas
    var depthCv = null;
    function setDepth(cv) {
      try {
        depthCv = cv && cv.getContext ? cv : null;
        if (depthCv) post.setInput(IN_DEPTH, depthCv, { filter: 'nearest', live: true }); else post.removeInput(IN_DEPTH);
      } catch (e) { S.errors++; }
      return api;
    }
    if (o.depth) setDepth(o.depth);

    // ---- per frame (inside the post flush, from the first pass's skip())
    var cur = { c: P.center, b: P.band, maxR: 0, idle: true };
    function wantScale() {
      if (P.res !== 'auto') return P.res;
      var h = 0; try { var st = post.stats(); h = st.h || 0; } catch (e) { }
      return h * 0.5 <= 400 ? 0.5 : 0.25;
    }
    function frameState(s) {
      S.lastMs = clock ? nowMs() : s.ms; S.frames++;
      updateMask();
      var bd = bandAt(S.lastMs);
      cur.c = bd.c; cur.b = bd.b;
      cur.maxR = P.blur * ((src.height || 360) / 360) * (s.scale || 1);   // overlay px
      cur.blurIdle = !(cur.maxR > 0.05);
      cur.idle = !P.enabled || (cur.blurIdle && !P.saturation && !P.contrast && !P.showBand);
      if (!cur.idle) S.drawn++;
      var w = wantScale();
      if (w !== S.scale && !S.pending) { S.pending = true; setTimeout(function () { S.pending = false; addPasses(); try { post.render(); } catch (e) { } }, 0); }
    }
    function common() {
      var a = P.angle * Math.PI / 180, depth = P.mode === 'depth' ? 1 : 0;
      return { uBand: [cur.c, cur.b / 2, P.falloff, depth], uN: [-Math.sin(a), Math.cos(a)], uAspect: (src.width || 1) / (src.height || 1), uMaxR: cur.maxR };
    }
    function blurOff() { return cur.idle || cur.blurIdle; }
    var broken = [];
    function addPasses() {
      var sc = wantScale(); S.scale = sc; S.rebuilds++;
      var en = P.enabled !== false;
      var defs = [
        { name: 'tilt-down', order: 400, scale: sc, branch: true, inputs: { uUi: 'uiMask', uTm: IN_MASK, uDp: IN_DEPTH }, frag: COMMON + '\n' + DOWN,
          skip: function (s) { try { frameState(s); } catch (e) { S.errors++; cur.idle = true; } return blurOff(); },
          uniforms: function () { var u = common(); u.uOff = 0.25 / sc; return u; } },
        { name: 'tilt-h', order: 401, scale: sc, branch: true, inputs: { uIn: 'tilt-down', uDp: IN_DEPTH, uUi: 'uiMask', uTm: IN_MASK }, frag: COMMON + '\n' + BLUR,
          skip: blurOff, uniforms: function () { var u = common(); u.uDirB = [1, 0]; u.uS = sc; return u; } },
        { name: 'tilt-v', order: 402, scale: sc, branch: true, inputs: { uIn: 'tilt-h', uDp: IN_DEPTH, uUi: 'uiMask', uTm: IN_MASK }, frag: COMMON + '\n' + BLUR,
          skip: blurOff, uniforms: function () { var u = common(); u.uDirB = [0, 1]; u.uS = sc; return u; } },
        { name: 'tilt', order: 403, scale: 1, inputs: { uB: 'tilt-v', uUi: 'uiMask', uTm: IN_MASK, uDp: IN_DEPTH }, frag: COMMON + '\n' + COMPOSITE,
          skip: function () { return cur.idle; },
          uniforms: function () {
            var u = common(); u.uRlow = 1.5 / sc; u.uSat = P.saturation; u.uCon = P.contrast; u.uSplit = P.split; u.uGuide = P.showBand ? 1 : 0;
            if (cur.blurIdle) u.uMaxR = 0;
            return u;
          } }
      ];
      broken = [];
      for (var di = 0; di < defs.length; di++) { defs[di].enabled = en; defs[di].defaults = {}; post.addPass(defs[di]); }
      for (di = 0; di < NAMES.length; di++) { var g0 = post.get(NAMES[di]); if (!g0 || g0.error) broken.push(NAMES[di]); }
      if (broken.length) warn('tilt-shift passes failed to compile: ' + broken.join(', ') + (post.get(broken[0]) ? ' ' + String(post.get(broken[0]).error).slice(0, 300) : ''));
    }
    try { post.resize(); } catch (e) { }
    addPasses();

    function setEnabled(on) {
      P.enabled = on !== false;
      try { for (var i = 0; i < NAMES.length; i++) post.enable(NAMES[i], P.enabled); post.render(); } catch (e) { }
      return api;
    }
    function blurAt(x, y) {   // the blur radius (view px) the shader uses at a view point; depth mode: needs the depth there (third arg)
      var bd = bandAt(nowMs()), d;
      if (P.mode === 'depth') d = Math.abs(num(arguments[2], 0) - bd.c);
      else {
        var a = P.angle * Math.PI / 180, px = (num(x, VW() / 2) - VW() / 2) / VH(), py = num(y, 0) / VH();
        d = Math.abs(-Math.sin(a) * px + Math.cos(a) * (py - bd.c));
      }
      var r = clamp((d - bd.b / 2) / Math.max(P.falloff, 0.0001), 0, 1);
      return r * r * (3 - 2 * r) * P.blur * VH() / 360;
    }
    var api = {
      version: VERSION, active: true, reason: '', post: post, shared: !own,
      focus: focus, track: track, update: update, blurAt: blurAt, setDepth: setDepth,
      band: function () {   // the band now, in view px: {center, top, bottom, falloff, angle} (depth mode: depth units)
        var bd = bandAt(nowMs()), H = P.mode === 'depth' ? 1 : VH();
        return { center: bd.c * H, top: (bd.c - bd.b / 2) * H, bottom: (bd.c + bd.b / 2) * H, falloff: P.falloff * H, angle: P.angle, mode: P.mode, pulling: !!(tween && nowMs() < tween.t0 + tween.dur) || !!(trackFn && (function () { var tg = readTrack(); return tg != null && Math.abs(tg - bd.c) * VH() > 3; })()), tracking: !!trackFn };
      },
      render: function (a) { try { post.render(a); } catch (e) { } return api; },
      setUiRects: function (fn) { uiFn = fn || null; S.uiSig = ''; try { updateMask(); post.render(); } catch (e) { } return api; },
      setParams: function (p) {
        try {
          var was = P.enabled, wasRes = P.res; p = p || {};
          applyParams(P, p);
          if (p.center != null || p.band != null) { var cb = bandAt(nowMs()); base = { c: p.center != null ? P.center : cb.c, b: p.band != null ? P.band : cb.b }; tween = null; }
          if (P.res !== wasRes) addPasses();
          if (P.enabled !== was) setEnabled(P.enabled);
          post.render();
        } catch (e) { S.errors++; }
        return api;
      },
      params: function () { var oo = {}; for (var key in P) oo[key] = P[key]; return oo; },
      setEnabled: setEnabled,
      stats: function () {
        var st = {}; try { st = post.stats() || {}; } catch (e) { }
        var bd = bandAt(nowMs());
        return { active: !!post.active, reason: post.reason || '', mode: post.mode, shared: !own, enabled: P.enabled, bandMode: P.mode,
          frames: S.frames, drawn: S.drawn, focusCalls: S.focusCalls, focusIgnored: S.focusIgnored, focusBad: S.focusBad, tracks: S.tracks, updates: S.updates,
          center: Math.round(bd.c * 1000) / 1000, band: Math.round(bd.b * 1000) / 1000, maxR: Math.round(cur.maxR * 100) / 100, scale: S.scale, rebuilds: S.rebuilds,
          uiRects: S.uiCount, depth: !!depthCv, errors: S.errors, uiErrors: S.uiErrors, trackErrors: S.trackErrors, broken: broken.slice(),
          passes: (st.passes || []).filter(function (n) { return NAMES.indexOf(n) >= 0; }), postPasses: st.passes || [], w: st.w, h: st.h, avgMs: st.avgMs, lastMs: st.lastMs };
      },
      destroy: function () {
        try { for (var i = 0; i < NAMES.length; i++) post.removePass(NAMES[i]); } catch (e) { }
        try { if (mk) post.removeInput(IN_MASK); if (depthCv) post.removeInput(IN_DEPTH); } catch (e) { }
        try { if (own) post.destroy(); } catch (e) { }
        api.active = false; api.reason = 'destroyed'; return api;
      }
    };
    try { post.render(); } catch (e) { }
    return api;
  }

  root.GameDNA_TiltShift = { version: VERSION, create: create, defaults: DEFAULTS, passNames: NAMES.slice() };
})(typeof window !== 'undefined' ? window : this);
