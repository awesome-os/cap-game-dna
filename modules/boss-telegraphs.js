/* boss-telegraphs.js - Game DNA A-22 "Boss telegraphs & phase bar" (module v1.0.0)
 *
 * One plain script, no dependencies, no import/export. Defines one global: GameDNA_BossTelegraphs.
 * A strong enemy's attacks are announced by danger shapes on the ground (circle, cone, line) that fill up over a set
 * time and only hit when full. A segmented boss bar with phase notches; crossing a notch shows a PHASE banner and the
 * pattern speeds up (never below the minimum telegraph time).
 *
 * The module never changes the game's numbers: at resolution it decides who stands inside the shape and calls the
 * game's own hit function (onHit) once per target per attack. Patterns are plain data (see presets below).
 * All state advances in step(); drawGround() / drawHud() only paint, so ?t=<ms>&freeze=1 matches live play.
 * No Math.random, no wall clock. ASCII only.
 */
(function (root) {
  'use strict';

  var VERSION = '1.0.0';
  var STEP = 1000 / 60;
  var BURST = 16;            // steps the resolution flash stays on screen
  var DEF = {
    minTelegraphMs: 600, scale: 1, bar: 'top', banner: 'on', style: 'auto', color: 'red', mode: 'top',
    speedUp: 'data', firstDelayMs: 'data', phasePauseMs: 'banner', reduced: 'system', seed: 1
  };
  var COLORS = {
    red: { fill: [232, 52, 40], edge: '#ff6a4a', hot: '#ffe0a0', dark: 'rgba(60,4,8,0.70)' },
    orange: { fill: [255, 120, 20], edge: '#ffa040', hot: '#fff0b8', dark: 'rgba(64,22,0,0.70)' },
    magenta: { fill: [220, 40, 180], edge: '#ff70d8', hot: '#ffe0f8', dark: 'rgba(52,0,44,0.70)' }
  };

  /* ---------- presets (plain data; world px for a 640x360 view with ~40 px tiles; `scale` multiplies sizes) ---------- */
  var PRESETS = {
    top: {
      name: 'Boss', minTelegraphMs: 600, firstDelayMs: 1200,
      phases: [
        { at: 1, label: 'PHASE 1', speed: 1, cycle: ['slam', 'fan', 'charge'] },
        { at: 0.66, label: 'PHASE 2', title: 'ENRAGED', speed: 1.25, cycle: ['slam', 'fan', 'rain', 'charge'] },
        { at: 0.33, label: 'PHASE 3', title: 'LAST STAND', speed: 1.5, cycle: ['star', 'rain', 'fan', 'slam'] }
      ],
      attacks: {
        slam: { windupMs: 1150, recoverMs: 1300, shapes: [{ type: 'circle', at: 'boss', r: 96 }] },
        fan: { windupMs: 1050, recoverMs: 1300, shapes: [{ type: 'cone', at: 'boss', aim: 'target', r: 230, spread: 34, turn: -48 },
          { type: 'cone', at: 'boss', aim: 'target', r: 230, spread: 34, turn: 0 }, { type: 'cone', at: 'boss', aim: 'target', r: 230, spread: 34, turn: 48 }] },
        charge: { windupMs: 950, recoverMs: 1300, shapes: [{ type: 'line', at: 'boss', aim: 'target', length: 300, width: 56 }] },
        rain: { windupMs: 1100, recoverMs: 1300, shapes: [{ type: 'circle', at: 'target', r: 50 }, { type: 'circle', at: 'target', r: 50, delayMs: 300 },
          { type: 'circle', at: 'target', r: 50, delayMs: 600 }] },
        star: { windupMs: 1100, recoverMs: 1400, shapes: [{ type: 'line', at: 'boss', aim: 'target', turn: 45, length: 280, width: 40 },
          { type: 'line', at: 'boss', aim: 'target', turn: 135, length: 280, width: 40 }, { type: 'line', at: 'boss', aim: 'target', turn: 225, length: 280, width: 40 },
          { type: 'line', at: 'boss', aim: 'target', turn: 315, length: 280, width: 40 }] }
      }
    },
    side: {
      name: 'Boss', minTelegraphMs: 600, firstDelayMs: 1200,
      phases: [
        { at: 1, label: 'PHASE 1', speed: 1, cycle: ['stomp', 'lane', 'breath'] },
        { at: 0.66, label: 'PHASE 2', title: 'ENRAGED', speed: 1.25, cycle: ['stomp', 'rockfall', 'lane', 'breath'] },
        { at: 0.33, label: 'PHASE 3', title: 'LAST STAND', speed: 1.5, cycle: ['rockfall', 'stomp', 'breath', 'lane'] }
      ],
      attacks: {
        stomp: { windupMs: 1150, recoverMs: 1400, shapes: [{ type: 'circle', at: 'boss', r: 104 }] },
        lane: { windupMs: 1000, recoverMs: 1400, shapes: [{ type: 'line', at: 'boss', aim: 'target', length: 210, width: 34 }] },
        breath: { windupMs: 1050, recoverMs: 1400, shapes: [{ type: 'cone', at: 'boss', aim: 'target', lift: 40, r: 170, spread: 40, turn: 12 }] },
        rockfall: { windupMs: 1100, recoverMs: 1400, shapes: [{ type: 'circle', at: 'target', r: 40 }, { type: 'circle', at: 'target', r: 40, delayMs: 350 }] }
      }
    }
  };

  /* ---------- small helpers ---------- */
  function num(v, d) { return v == null || v === '' || !isFinite(+v) ? d : +v; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function rnd2(v) { return Math.round(v * 100) / 100; }
  function angDiff(a, b) { var d = (a - b) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; }
  function hitRect(a, b) { return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h; }
  function rng(seed) { var a = (seed >>> 0) || 1; return function () { a = (a + 0x6D2B79F5) >>> 0; var t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function safe(fn, self, args, stats, dflt) {
    if (typeof fn !== 'function') return dflt;
    try { return fn.apply(self, args || []); } catch (e) { if (stats) { stats.errors++; stats.lastError = String(e && e.message || e); } return dflt; }
  }

  /* ---------- geometry: shapes and targets in world px ---------- */
  // shape: {type: 'circle'|'cone'|'line', x, y, r, a, half, len, w, dome}
  // target: {x, y, r} (a circle: top-down feet point + radius) or {x, y, w, h} (a box, top-left corner: side view)
  function normTarget(t) {
    if (!t) return null;
    var x = +t.x, y = +t.y;
    if (!isFinite(x) || !isFinite(y)) return null;
    if (t.w != null && t.h != null && isFinite(+t.w) && isFinite(+t.h)) return { id: t.id, box: true, x: x, y: y, w: Math.max(0, +t.w), h: Math.max(0, +t.h) };
    return { id: t.id, box: false, x: x, y: y, r: Math.max(0, num(t.r, 0)) };
  }
  function pointIn(s, px, py) {
    var dx = px - s.x, dy = py - s.y;
    if (s.type === 'circle') { if (s.dome && py > s.y + 0.001) return false; return dx * dx + dy * dy <= s.r * s.r; }
    if (s.type === 'cone') { var d = Math.sqrt(dx * dx + dy * dy); if (d > s.r) return false; if (d < 0.001) return true; return Math.abs(angDiff(Math.atan2(dy, dx), s.a)) <= s.half; }
    if (s.type === 'line') { var c = Math.cos(s.a), sn = Math.sin(s.a), u = dx * c + dy * sn, v = -dx * sn + dy * c; return u >= 0 && u <= s.len && Math.abs(v) <= s.w / 2; }
    return false;
  }
  function lineCorners(s) {
    var c = Math.cos(s.a), sn = Math.sin(s.a), hw = s.w / 2, nx = -sn * hw, ny = c * hw, ex = c * s.len, ey = sn * s.len;
    return [[s.x + nx, s.y + ny], [s.x + ex + nx, s.y + ey + ny], [s.x + ex - nx, s.y + ey - ny], [s.x - nx, s.y - ny]];
  }
  function satRectBox(poly, b) {
    var boxP = [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]], axes = [[1, 0], [0, 1]], i, k;
    for (i = 0; i < 2; i++) { var p = poly[i], q = poly[i + 1]; axes.push([-(q[1] - p[1]), q[0] - p[0]]); }
    for (k = 0; k < axes.length; k++) {
      var ax = axes[k], a0 = 1e18, a1 = -1e18, b0 = 1e18, b1 = -1e18;
      for (i = 0; i < 4; i++) { var pa = poly[i][0] * ax[0] + poly[i][1] * ax[1]; if (pa < a0) a0 = pa; if (pa > a1) a1 = pa; var pb = boxP[i][0] * ax[0] + boxP[i][1] * ax[1]; if (pb < b0) b0 = pb; if (pb > b1) b1 = pb; }
      if (a1 < b0 || b1 < a0) return false;
    }
    return true;
  }
  function inside(s, tg) {
    var t = tg && tg.box != null ? tg : normTarget(tg);
    if (!s || !t) return false;
    if (t.box) {
      var b = { x: t.x, y: t.y, w: t.w, h: t.h };
      if (s.type === 'circle') {
        if (s.dome) { if (b.y > s.y) return false; b.h = Math.min(b.y + b.h, s.y) - b.y; }
        var cx = clamp(s.x, b.x, b.x + b.w), cy = clamp(s.y, b.y, b.y + b.h);
        return (cx - s.x) * (cx - s.x) + (cy - s.y) * (cy - s.y) <= s.r * s.r;
      }
      if (s.type === 'line') return satRectBox(lineCorners(s), b);
      if (s.type === 'cone') {
        if (s.x >= b.x && s.x <= b.x + b.w && s.y >= b.y && s.y <= b.y + b.h) return true;
        for (var i = 0; i <= 6; i++) for (var j = 0; j <= 6; j++) if (pointIn(s, b.x + b.w * i / 6, b.y + b.h * j / 6)) return true;
        return false;
      }
      return false;
    }
    var dx = t.x - s.x, dy = t.y - s.y, r = t.r;
    if (s.type === 'circle') { if (s.dome && t.y - r > s.y) return false; return dx * dx + dy * dy <= (s.r + r) * (s.r + r); }
    if (s.type === 'line') {
      var c = Math.cos(s.a), sn = Math.sin(s.a), u = dx * c + dy * sn, v = -dx * sn + dy * c;
      var cu = clamp(u, 0, s.len), cv = clamp(v, -s.w / 2, s.w / 2);
      return (u - cu) * (u - cu) + (v - cv) * (v - cv) <= r * r;
    }
    if (s.type === 'cone') {
      var d = Math.sqrt(dx * dx + dy * dy);
      if (d <= r) return true;
      if (d - r > s.r) return false;
      var allow = s.half + Math.asin(Math.min(1, r / d));
      return Math.abs(angDiff(Math.atan2(dy, dx), s.a)) <= allow;
    }
    return false;
  }
  function shapeBox(s) {
    if (s.type === 'circle') return { x: s.x - s.r, y: s.y - s.r, w: s.r * 2, h: s.dome ? s.r : s.r * 2 };
    var pts;
    if (s.type === 'line') pts = lineCorners(s);
    else { pts = [[s.x, s.y]]; for (var i = 0; i <= 8; i++) { var a = s.a - s.half + (2 * s.half) * i / 8; pts.push([s.x + Math.cos(a) * s.r, s.y + Math.sin(a) * s.r]); } }
    var x0 = 1e18, y0 = 1e18, x1 = -1e18, y1 = -1e18;
    pts.forEach(function (p) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; });
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  /* ---------- pattern lint (also used by checks/pattern-check.mjs, a CI-able checker) ---------- */
  function lint(p, opt) {
    opt = opt || {};
    var errs = [], warn = [], minMs = num(opt.minTelegraphMs, num(p && p.minTelegraphMs, DEF.minTelegraphMs));
    if (!p || typeof p !== 'object') return { ok: false, errors: ['pattern is not an object'], warnings: [] };
    if (!Array.isArray(p.phases) || !p.phases.length) errs.push('phases: need at least one phase');
    if (!p.attacks || typeof p.attacks !== 'object') errs.push('attacks: missing');
    var PH = Array.isArray(p.phases) ? p.phases : [], AT = p.attacks && typeof p.attacks === 'object' ? p.attacks : {};
    var prevAt = 2, maxSpeed = 0;
    PH.forEach(function (ph, i) {
      ph = ph || {};
      var at = num(ph.at, NaN), sp = num(ph.speed, 1);
      if (i === 0 && at !== 1) errs.push('phases[0].at must be 1');
      if (!(at > 0 && at <= 1)) errs.push('phases[' + i + '].at must be in (0, 1]');
      if (!(at < prevAt)) errs.push('phases[' + i + '].at must be lower than the phase before');
      prevAt = at;
      if (!(sp >= 1 && sp <= 3)) errs.push('phases[' + i + '].speed must be 1-3');
      if (i > 0 && sp < num((PH[i - 1] || {}).speed, 1)) errs.push('phases[' + i + '].speed must not drop');
      maxSpeed = Math.max(maxSpeed, sp);
      if (!Array.isArray(ph.cycle) || !ph.cycle.length) errs.push('phases[' + i + '].cycle: empty');
      (Array.isArray(ph.cycle) ? ph.cycle : []).forEach(function (n) { if (!AT[n]) errs.push('phases[' + i + '].cycle: unknown attack "' + n + '"'); });
    });
    Object.keys(AT).forEach(function (n) {
      var a = AT[n] || {};
      if (!Array.isArray(a.shapes) || !a.shapes.length) errs.push('attacks.' + n + ': no shapes');
      var speeds = PH.filter(function (ph) { return ph && Array.isArray(ph.cycle) && ph.cycle.indexOf(n) >= 0; }).map(function (ph) { return num(ph.speed, 1); });
      var sp = speeds.length ? Math.max.apply(null, speeds) : 1, wu = num(a.windupMs, NaN);
      if (!(wu > 0)) errs.push('attacks.' + n + '.windupMs: missing');
      else if (wu / sp < minMs - 0.5) errs.push('attacks.' + n + ': telegraph ' + Math.round(wu / sp) + ' ms at speed ' + sp + ' is shorter than the minimum ' + minMs + ' ms');
      if (num(a.recoverMs, 0) < 0) errs.push('attacks.' + n + '.recoverMs: negative');
      (Array.isArray(a.shapes) ? a.shapes : []).forEach(function (s, k) {
        s = s || {};
        var w = 'attacks.' + n + '.shapes[' + k + ']';
        if (['circle', 'cone', 'line'].indexOf(s.type) < 0) errs.push(w + '.type must be circle, cone or line');
        if (['boss', 'target', 'point'].indexOf(s.at || 'boss') < 0) errs.push(w + '.at must be boss, target or point');
        if (s.type === 'circle' && !(num(s.r, 0) > 0)) errs.push(w + '.r must be > 0');
        if (s.type === 'cone' && (!(num(s.r, 0) > 0) || !(num(s.spread, 0) > 0 && num(s.spread, 0) <= 180))) errs.push(w + ': cone needs r > 0 and spread 1-180');
        if (s.type === 'line' && (!(num(s.length, 0) > 0) || !(num(s.width, 0) > 0))) errs.push(w + ': line needs length and width > 0');
        if (num(s.delayMs, 0) < 0) errs.push(w + '.delayMs: negative');
      });
    });
    return { ok: !errs.length, errors: errs, warnings: warn, maxSpeed: maxSpeed, minTelegraphMs: minMs };
  }

  /* ---------- 5x7 pixel font (uppercase) for the pixel look ---------- */
  var FONT = {
    A: '01110,10001,10001,11111,10001,10001,10001', B: '11110,10001,10001,11110,10001,10001,11110', C: '01110,10001,10000,10000,10000,10001,01110',
    D: '11110,10001,10001,10001,10001,10001,11110', E: '11111,10000,10000,11110,10000,10000,11111', F: '11111,10000,10000,11110,10000,10000,10000',
    G: '01110,10001,10000,10111,10001,10001,01111', H: '10001,10001,10001,11111,10001,10001,10001', I: '01110,00100,00100,00100,00100,00100,01110',
    J: '00111,00010,00010,00010,00010,10010,01100', K: '10001,10010,10100,11000,10100,10010,10001', L: '10000,10000,10000,10000,10000,10000,11111',
    M: '10001,11011,10101,10101,10001,10001,10001', N: '10001,10001,11001,10101,10011,10001,10001', O: '01110,10001,10001,10001,10001,10001,01110',
    P: '11110,10001,10001,11110,10000,10000,10000', Q: '01110,10001,10001,10001,10101,10010,01101', R: '11110,10001,10001,11110,10100,10010,10001',
    S: '01111,10000,10000,01110,00001,00001,11110', T: '11111,00100,00100,00100,00100,00100,00100', U: '10001,10001,10001,10001,10001,10001,01110',
    V: '10001,10001,10001,10001,10001,01010,00100', W: '10001,10001,10001,10101,10101,10101,01010', X: '10001,10001,01010,00100,01010,10001,10001',
    Y: '10001,10001,01010,00100,00100,00100,00100', Z: '11111,00001,00010,00100,01000,10000,11111',
    0: '01110,10001,10011,10101,11001,10001,01110', 1: '00100,01100,00100,00100,00100,00100,01110', 2: '01110,10001,00001,00010,00100,01000,11111',
    3: '11111,00010,00100,00010,00001,10001,01110', 4: '00010,00110,01010,10010,11111,00010,00010', 5: '11111,10000,11110,00001,00001,10001,01110',
    6: '00110,01000,10000,11110,10001,10001,01110', 7: '11111,00001,00010,00100,01000,01000,01000', 8: '01110,10001,10001,01110,10001,10001,01110',
    9: '01110,10001,10001,01111,00001,00010,01100', '-': '00000,00000,00000,01110,00000,00000,00000', '.': '00000,00000,00000,00000,00000,01100,01100',
    "'": '00100,00100,01000,00000,00000,00000,00000', '!': '00100,00100,00100,00100,00100,00000,00100', '?': '01110,10001,00001,00010,00100,00000,00100',
    ' ': '000,000,000,000,000,000,000'
  };
  var GLY = {};
  (function () { for (var k in FONT) { var r = FONT[k].split(','); GLY[k] = { w: r[0].length, rows: r }; } })();
  function ptextW(s, sc) { var w = 0; s = String(s).toUpperCase(); for (var i = 0; i < s.length; i++) { var q = GLY[s.charAt(i)] || GLY['?']; w += q.w + 1; } return Math.max(0, w - 1) * (sc || 1); }
  function ptext(g, s, x, y, col, shadow, sc) {
    s = String(s).toUpperCase(); x = Math.round(x); y = Math.round(y); sc = sc || 1;
    var pass = function (ox, oy, c) {
      g.fillStyle = c; var xx = x + ox;
      for (var i = 0; i < s.length; i++) {
        var q = GLY[s.charAt(i)] || GLY['?'];
        for (var r = 0; r < 7; r++) for (var j = 0; j < q.w; j++) if (q.rows[r].charAt(j) === '1') g.fillRect(xx + j * sc, y + oy + r * sc, sc, sc);
        xx += (q.w + 1) * sc;
      }
    };
    if (shadow) { pass(sc, sc, shadow); }
    pass(0, 0, col);
  }

  /* ---------- instance ---------- */
  function create(o) {
    o = o || {};
    var P = {};
    function setParams(p) {
      p = p || {};
      for (var k in DEF) if (P[k] === undefined) P[k] = DEF[k];
      for (var k2 in p) if (p[k2] !== undefined && p[k2] !== null && p[k2] !== '') P[k2] = p[k2];
      P.minTelegraphMs = clamp(num(P.minTelegraphMs, DEF.minTelegraphMs), 300, 3000);
      P.scale = clamp(num(P.scale, 1), 0.1, 10);
      P.seed = num(P.seed, 1) >>> 0;
      if (!COLORS[P.color]) P.color = 'red';
      if (P.mode !== 'side') P.mode = 'top';
    }
    setParams(o.params);
    var stats = { steps: 0, attacks: 0, telegraphs: 0, resolved: 0, cancelled: 0, hits: 0, hitCalls: 0, phases: 0, banners: 0, errors: 0,
      minFrames: null, maxFrames: 0, draws: 0, groundDraws: 0, hudDraws: 0, lastError: null, lastHits: [] };
    var view = { w: 320, h: 180 };
    function readView() {
      var v = typeof o.view === 'function' ? safe(o.view, null, [], stats, null) : o.view;
      if (v && v.w > 0 && v.h > 0) { view.w = +v.w; view.h = +v.h; return; }
      var c = o.canvas; if (typeof c === 'string' && typeof document !== 'undefined') c = document.querySelector(c);
      if (c && c.width > 0) { view.w = c.width; view.h = c.height; }
    }
    readView();
    var sysReduced = false;
    try { sysReduced = !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { sysReduced = false; }
    function reduced() { return P.reduced === 'on' || (P.reduced === 'system' && sysReduced); }
    var SK = null;
    try { SK = (o.skin == null || o.skin === false || !root.GameDNA_Skin) ? null : root.GameDNA_Skin.resolve(o.skin); } catch (e) { SK = null; }
    function tok(path, d) { try { if (SK && SK.lookup) { var v = SK.lookup(path); if (typeof v === 'string' && v.charAt(0) === '#') return v; } } catch (e) { } return d; }
    function pixelStyle() { return P.style === 'pixel' || (P.style !== 'smooth' && view.h <= 270); }

    var pattern = null;
    function setPattern(pt) {
      var src = typeof pt === 'string' ? PRESETS[pt] : pt;
      if (!src || typeof src !== 'object') src = PRESETS[P.mode === 'side' ? 'side' : 'top'];
      var c = clone(src);
      if (!Array.isArray(c.phases) || !c.phases.length || !c.attacks || typeof c.attacks !== 'object') { stats.lintErrors = ['pattern has no phases or attacks: using the ' + P.mode + ' preset']; c = clone(PRESETS[P.mode === 'side' ? 'side' : 'top']); }
      var L = lint(c, { minTelegraphMs: Math.max(P.minTelegraphMs, num(c.minTelegraphMs, 0)) });
      if (!L.ok) { stats.lintErrors = L.errors.slice(0, 5); }
      pattern = c;
    }
    setPattern(o.pattern);
    function minMs() { return Math.max(P.minTelegraphMs, num(pattern.minTelegraphMs, 0)); }
    function minSteps() { return Math.ceil(minMs() / STEP - 1e-9); }

    /* state: everything here advances in step() only */
    var S;
    function fresh() {
      S = { t: 0, engaged: false, phase: 0, cycleIdx: 0, nextAt: 0, atk: null, tels: [], seq: 0, banner: null, bar: null, barRect: null,
        shownHp: 1, lagHp: 1, lagHold: 0, holdUntil: 0, bannerDue: null, barAlpha: 0, dead: false, lastBoss: null, rand: rng(P.seed), ended: 0 };
    }
    fresh();

    function bossNow() {
      var b = safe(o.boss, null, [], stats, null);
      if (!b || !isFinite(+b.x) || !isFinite(+b.y)) return null;
      var hp = num(b.hp, NaN), mx = num(b.maxHp, NaN);
      if (b.alive === false || (isFinite(hp) && hp <= 0)) return { dead: true, x: +b.x, y: +b.y, hp: 0, maxHp: mx };
      return { x: +b.x, y: +b.y, hp: hp, maxHp: mx, face: b.face, id: b.id, dead: false };
    }
    function targetsNow() {
      var L = safe(o.targets, null, [], stats, []);
      if (!Array.isArray(L)) L = L ? [L] : [];
      var out = [];
      for (var i = 0; i < L.length; i++) { var t = normTarget(L[i]); if (t) { if (t.id == null) t.id = 'target' + i; out.push(t); } }
      return out;
    }
    function feet(t) { return t.box ? { x: t.x + t.w / 2, y: t.y + t.h } : { x: t.x, y: t.y }; }
    function hpFrac(b) { if (!b || !isFinite(b.hp) || !isFinite(b.maxHp) || b.maxHp <= 0) return 1; return clamp(b.hp / b.maxHp, 0, 1); }
    function phaseFor(f) {
      var ph = 0, L = pattern.phases || [];
      for (var i = 1; i < L.length; i++) if (f <= num(L[i].at, 0) + 1e-9) ph = i;
      return ph;
    }
    function phaseDef() { return (pattern.phases || [])[S.phase] || { speed: 1, cycle: [] }; }
    function speed() { if (P.speedUp !== 'data' && isFinite(+P.speedUp)) return Math.pow(clamp(+P.speedUp, 1, 2), S.phase); return Math.max(1, num(phaseDef().speed, 1)); }

    function buildShape(def, boss, tgs) {
      var sc = P.scale, side = P.mode === 'side', at = def.at || 'boss', anchor, aimT = null, i;
      // aim / anchor target: the nearest target to the boss
      var best = null, bd = 1e18;
      for (i = 0; i < tgs.length; i++) { var f = feet(tgs[i]), d = (f.x - boss.x) * (f.x - boss.x) + (f.y - boss.y) * (f.y - boss.y); if (d < bd) { bd = d; best = tgs[i]; } }
      if (best) aimT = side ? { x: best.box ? best.x + best.w / 2 : best.x, y: best.box ? best.y + best.h / 2 : best.y } : feet(best);
      if (at === 'target') { if (!best) return null; anchor = feet(best); }
      else if (at === 'point') anchor = { x: num((def.pos || [])[0], boss.x), y: num((def.pos || [])[1], boss.y) };
      else anchor = { x: boss.x, y: boss.y };
      var off = def.offset || [0, 0];
      anchor = { x: anchor.x + num(off[0], 0) * sc, y: anchor.y + num(off[1], 0) * sc };
      var a = 0, turn = num(def.turn, 0) * Math.PI / 180, dir = 1;
      if (side) {
        dir = aimT ? (aimT.x >= anchor.x ? 1 : -1) : (num(boss.face, 1) < 0 ? -1 : 1);
        if (def.aim === 'facing') dir = num(boss.face, 1) < 0 ? -1 : 1;
        else if (isFinite(+def.aim)) dir = Math.cos(+def.aim * Math.PI / 180) < 0 ? -1 : 1;
        a = dir > 0 ? -turn : Math.PI + turn;   // a positive turn tips the shape upward, toward the facing side
      } else {
        if (def.aim === 'target' && aimT) a = Math.atan2(aimT.y - anchor.y, aimT.x - anchor.x);
        else if (def.aim === 'facing') a = num(boss.face, 0);
        else if (isFinite(+def.aim)) a = +def.aim * Math.PI / 180;
        else if (aimT) a = Math.atan2(aimT.y - anchor.y, aimT.x - anchor.x);
        a += turn;
      }
      var ahead = num(def.ahead, 0) * sc;
      anchor.x += Math.cos(a) * ahead; anchor.y += Math.sin(a) * ahead;
      var s = { type: def.type, x: anchor.x, y: anchor.y, a: a, r: num(def.r, 40) * sc, half: num(def.spread, 40) * Math.PI / 360, len: num(def.length, 200) * sc, w: num(def.width, 40) * sc, dome: false };
      if (side) {
        var lift = num(def.lift, s.type === 'line' ? num(def.width, 40) / 2 : 0) * sc;
        s.y -= lift;
        if (s.type === 'circle' && def.dome !== false) s.dome = true;
      }
      return s;
    }

    function startAttack(name) {
      var A = (pattern.attacks || {})[name];
      if (!A) { S.nextAt = S.t + 30; return; }
      var sp = speed(), wu = Math.max(minSteps(), Math.round(num(A.windupMs, 1000) / sp / STEP));
      S.atk = { name: name, phase: S.phase, t0: S.t, hitIds: {}, recover: Math.round(num(A.recoverMs, 1000) / sp / STEP), parts: [] };
      (A.shapes || []).forEach(function (def, k) {
        S.atk.parts.push({ id: ++S.seq, k: k, def: def, at: S.t + Math.round(num(def.delayMs, 0) / sp / STEP), windup: wu, state: 'wait', shape: null, t0: 0, tr: 0, hits: [] });
      });
      stats.attacks++;
      safe(o.onAttack, null, [{ name: name, phase: S.phase + 1, windupMs: Math.round(wu * STEP), shapes: (A.shapes || []).length }], stats);
    }
    function cancelAll(why) {
      if (S.atk) S.atk.parts.forEach(function (q) { if (q.state === 'fill') { q.state = 'cancel'; q.tr = S.t; stats.cancelled++; } else if (q.state === 'wait') q.state = 'done'; });
      if (why) stats.lastCancel = why;
    }

    function step(dt) {
      stats.steps++; S.t++;
      readView();
      var boss = bossNow();
      if (!boss || boss.dead) {
        if (S.engaged) { cancelAll(boss ? 'boss down' : 'boss gone'); S.engaged = false; S.dead = !!boss; S.ended = S.t; if (boss) { S.shownHp = 0; } }
        advanceParts(null, []);
        S.barAlpha = Math.max(0, S.barAlpha - 1 / 24);
        if (S.banner && S.t - S.banner.t0 > bannerLife()) S.banner = null;
        S.lastBoss = boss;
        return;
      }
      S.lastBoss = boss;
      var f = hpFrac(boss);
      if (!S.engaged) {
        S.engaged = true; S.dead = false;
        S.nextAt = S.t + Math.round(num(P.firstDelayMs === 'data' ? pattern.firstDelayMs : P.firstDelayMs, 1200) / STEP);
        S.phase = Math.max(S.phase, phaseFor(f)); S.cycleIdx = 0;
        S.shownHp = f; S.lagHp = f;
        if (!S.barRect) S.barRect = placeBar();
      }
      S.barAlpha = Math.min(1, S.barAlpha + 1 / 12);
      // phase: never goes back (a heal does not re-show a banner)
      var ph = phaseFor(f);
      if (ph > S.phase) {
        S.phase = ph; S.cycleIdx = 0; stats.phases++;
        S.holdUntil = 1e9;          // no new attack until the banner has been shown and read
        S.bannerDue = ph;           // shown once the attack in flight (started before the notch) has resolved
        var pd = phaseDef();
        safe(o.onPhase, null, [ph + 1, { label: pd.label, title: pd.title, speed: num(pd.speed, 1) }], stats);
      }
      if (S.bannerDue != null && !S.atk) {
        var pd2 = (pattern.phases || [])[S.bannerDue] || {};
        if (P.banner !== 'off') { S.banner = { phase: S.bannerDue, t0: S.t, label: String(pd2.label || ('PHASE ' + (S.bannerDue + 1))), title: pd2.title ? String(pd2.title) : '', fade: 1 }; S.banner.rect = bannerRect(); stats.banners++; }
        S.holdUntil = S.t + phasePause(); S.bannerDue = null;
      }
      if (S.banner && S.t - S.banner.t0 > bannerLife()) S.banner = null;
      if (S.banner) {   // a character that walks under the banner shows through it (decided here, so stills match play)
        var cover = avoidRects().some(function (q) { return hitRect(S.banner.rect, q); });
        S.banner.fade = cover ? Math.max(0.35, S.banner.fade - 0.08) : Math.min(1, S.banner.fade + 0.08);
      }
      // bar: drop at once, the lost chunk lags then drains
      if (f < S.shownHp - 1e-9) { S.shownHp = f; S.lagHold = 30; }
      else if (f > S.shownHp) { S.shownHp = f; if (S.lagHp < f) S.lagHp = f; }
      if (S.lagHold > 0) S.lagHold--;
      else if (S.lagHp > S.shownHp) S.lagHp = Math.max(S.shownHp, S.lagHp - 0.012);
      // attacks
      var tgs = targetsNow();
      if (!S.atk && S.t >= S.nextAt && S.t >= S.holdUntil) {
        var cyc = phaseDef().cycle || [];
        if (cyc.length) { var name = cyc[S.cycleIdx % cyc.length]; S.cycleIdx++; startAttack(name); }
      }
      advanceParts(boss, tgs);
    }
    function advanceParts(boss, tgs) {
      if (!S.atk) return;
      var A = S.atk, live = false;
      A.parts.forEach(function (q) {
        if (q.state === 'wait' && boss && S.t >= q.at) {
          q.shape = buildShape(q.def, boss, tgs);
          if (!q.shape) { q.state = 'done'; return; }
          q.state = 'fill'; q.t0 = S.t; stats.telegraphs++;
        }
        if (q.state === 'fill' && S.t - q.t0 >= q.windup) resolve(q, tgs);
        if ((q.state === 'burst' || q.state === 'cancel') && S.t - q.tr >= BURST) q.state = 'done';
        if (q.state !== 'done') live = true;
      });
      if (!live) {
        S.atk = null;
        S.nextAt = S.t + A.recover;   // and a new attack also waits for S.holdUntil (the banner beat)
      }
    }
    function resolve(q, tgs) {
      var frames = S.t - q.t0, A = S.atk;
      stats.resolved++;
      stats.minFrames = stats.minFrames == null ? frames : Math.min(stats.minFrames, frames);
      stats.maxFrames = Math.max(stats.maxFrames, frames);
      q.state = 'burst'; q.tr = S.t; q.frames = frames;
      var hits = [];
      for (var i = 0; i < tgs.length; i++) {
        var t = tgs[i];
        if (!inside(q.shape, t)) continue;
        hits.push(String(t.id));
        if (A.hitIds[t.id]) continue;          // one hit per target per attack
        A.hitIds[t.id] = 1; stats.hits++;
        stats.hitCalls++;
        safe(o.onHit, null, [t.id, { attack: A.name, phase: A.phase + 1, shape: q.shape.type, telegraph: q.id, frames: frames }], stats);
      }
      q.hits = hits;
      stats.lastHits = hits.slice();
      safe(o.onResolve, null, [{ attack: A.name, shape: q.shape.type, telegraph: q.id, hits: hits.slice(), frames: frames }], stats);
    }
    function bannerLife() { return reduced() ? 100 : 110; }
    function phasePause() { var v = P.phasePauseMs; if (v === 'banner' || v == null) return P.banner === 'off' ? 30 : bannerLife() + 4; return Math.round(clamp(num(v, 0), 0, 5000) / STEP); }

    /* ---------- placement (once per fight, never moves during play) ---------- */
    function uiRects() {
      var L = safe(o.uiRects, null, [], stats, []);
      if (!Array.isArray(L)) return [];
      return L.filter(function (r) { return r && isFinite(+r.x) && isFinite(+r.y) && +r.w > 0 && +r.h > 0; }).map(function (r) { return { x: +r.x, y: +r.y, w: +r.w, h: +r.h }; });
    }
    function barGeom() {
      var px = pixelStyle(), k = px ? 1 : view.h / 360;
      var w = px ? Math.min(Math.round(view.w * 0.5), 160) : Math.round(Math.min(view.w * 0.5, 340 * k));
      var h = px ? 20 : Math.round(40 * k);
      return { px: px, k: k, w: w, h: h, m: px ? 4 : Math.round(8 * k), minW: px ? 96 : Math.round(170 * k) };
    }
    function placeBar() {
      var G = barGeom(), R = uiRects(), m = G.m, given = typeof o.barRect === 'function' ? safe(o.barRect, null, [], stats, null) : o.barRect;
      if (given && isFinite(+given.x) && +given.w > 0) return { x: +given.x, y: +given.y, w: +given.w, h: +given.h || G.h };
      var bottom = P.bar === 'bottom';
      var cand = { x: Math.round((view.w - G.w) / 2), y: bottom ? view.h - G.h - m : m, w: G.w, h: G.h };
      var hits = R.filter(function (r) { return hitRect(cand, r); });
      if (!hits.length) return cand;
      // 1) narrow it to the free gap on the same row
      var row = R.filter(function (r) { return r.y < cand.y + cand.h && r.y + r.h > cand.y; });
      var gaps = [], xs = [{ x0: m, x1: view.w - m }];
      row.forEach(function (r) {
        var nx = []; xs.forEach(function (g) { if (r.x + r.w <= g.x0 || r.x >= g.x1) nx.push(g); else { if (r.x - m > g.x0) nx.push({ x0: g.x0, x1: r.x - m }); if (r.x + r.w + m < g.x1) nx.push({ x0: r.x + r.w + m, x1: g.x1 }); } }); xs = nx;
      });
      xs.forEach(function (g) { if (g.x1 - g.x0 >= G.minW) gaps.push(g); });
      if (gaps.length) {
        gaps.sort(function (a, b) { var ca = Math.abs((a.x0 + a.x1) / 2 - view.w / 2), cb = Math.abs((b.x0 + b.x1) / 2 - view.w / 2); return (b.x1 - b.x0 >= G.w) - (a.x1 - a.x0 >= G.w) || ca - cb; });
        var g0 = gaps[0], w = Math.min(G.w, g0.x1 - g0.x0), cx = clamp(view.w / 2, g0.x0 + w / 2, g0.x1 - w / 2);
        return { x: Math.round(cx - w / 2), y: cand.y, w: Math.round(w), h: G.h };
      }
      // 2) move it past the rects (down from the top, or up from the bottom)
      for (var tries = 0; tries < 12; tries++) {
        hits = R.filter(function (r) { return hitRect(cand, r); });
        if (!hits.length) return cand;
        if (bottom) cand.y = Math.min.apply(null, hits.map(function (r) { return r.y; })) - m - G.h;
        else cand.y = Math.max.apply(null, hits.map(function (r) { return r.y + r.h; })) + m;
        if (cand.y < 0 || cand.y + cand.h > view.h) break;
      }
      return { x: Math.round((view.w - G.w) / 2), y: bottom ? view.h - G.h - m : m, w: G.w, h: G.h };
    }
    function avoidRects() {
      var L = safe(o.avoid, null, [], stats, []);
      if (!Array.isArray(L)) return [];
      return L.filter(function (r) { return r && isFinite(+r.x) && isFinite(+r.y) && +r.w > 0 && +r.h > 0; }).map(function (r) { return { x: +r.x - 3, y: +r.y - 3, w: +r.w + 6, h: +r.h + 6 }; });
    }
    function bannerRect() {
      // placed once when the banner appears: under (or above) the bar, then left / right of that, then the other screen edge;
      // the first spot clear of the HUD rects (uiRects) and of the characters (avoid) wins
      var b = S.barRect || placeBar(), G = barGeom(), px = G.px, k = G.k, m = G.m;
      var lab = S.banner ? S.banner.label : 'PHASE 2', tt = S.banner ? S.banner.title : '';
      var w = px ? Math.max(ptextW(lab, 2), ptextW(tt, 1)) + 24 : Math.round(Math.max(lab.length * 15 * k, tt.length * 8 * k) + 56 * k);
      var h = px ? (tt ? 31 : 21) : Math.round((tt ? 52 : 38) * k);
      m = px ? 6 : m;
      var bottomBar = b.y > view.h / 2, y1 = bottomBar ? b.y - h - m : b.y + b.h + m, y2 = bottomBar ? m : view.h - h - m;
      var xc = clamp(Math.round(b.x + b.w / 2 - w / 2), m, Math.max(m, view.w - w - m));
      var cands = [[xc, y1], [m, y1], [view.w - w - m, y1], [xc, y2], [m, y2], [view.w - w - m, y2]];
      var R = uiRects(), A = avoidRects(), best = null, bestCost = 1e18, c0 = cam(), T = [];
      if (S.atk) S.atk.parts.forEach(function (q) { if (q.shape && (q.state === 'fill' || q.state === 'wait')) { var bx = shapeBox(q.shape); T.push({ x: bx.x - c0.x, y: bx.y - c0.y, w: bx.w, h: bx.h }); } });
      for (var i = 0; i < cands.length; i++) {
        var r = { x: cands[i][0], y: cands[i][1], w: w, h: h }, cost = 0;
        R.forEach(function (q) { if (hitRect(r, q)) cost += 1e6; });
        T.forEach(function (q) { if (hitRect(r, q)) cost += 400; });
        if (hitRect(r, { x: b.x - 2, y: b.y - 2, w: b.w + 4, h: b.h + 4 })) cost += 1e6;
        A.forEach(function (q) { if (hitRect(r, q)) cost += 1e3 + (Math.min(r.x + r.w, q.x + q.w) - Math.max(r.x, q.x)) * (Math.min(r.y + r.h, q.y + q.h) - Math.max(r.y, q.y)); });
        cost += i;   // keep the preferred order on ties
        if (cost < bestCost) { bestCost = cost; best = r; }
      }
      return best;
    }

    /* ---------- escape helper for autopilots ---------- */
    function pending() { var out = []; if (S.atk) S.atk.parts.forEach(function (q) { if (q.state === 'fill' && q.shape) out.push(q); }); return out; }
    // a probe target: escape(x, y, r) / danger(x, y, r) for a circle, or escape({x, y, w, h}) / danger({...}) for a box
    // (top-left corner, side view); margin grows it on every side
    function probeTarget(x, y, r, margin) {
      if (x && typeof x === 'object') { var t = normTarget(x); if (!t) return null; if (t.box) { t.x -= margin; t.y -= margin; t.w += 2 * margin; t.h += 2 * margin; } else t.r += margin; return t; }
      if (!isFinite(+x) || !isFinite(+y)) return null;
      return { box: false, x: +x, y: +y, r: Math.max(0, num(r, 0)) + margin };
    }
    function danger(x, y, r) {
      var tg = probeTarget(x, y, r, 0), best = -1;
      if (!tg) return -1;
      pending().forEach(function (q) { if (inside(q.shape, tg)) { var ms = Math.max(0, (q.windup - (S.t - q.t0)) * STEP); if (best < 0 || ms < best) best = ms; } });
      return best;
    }
    function escape(x, y, r, opt) {
      if (x && typeof x === 'object') { opt = y; }
      opt = opt || {};
      var margin = num(opt.margin, 6), Q = pending(), side = P.mode === 'side';
      if (!Q.length) return null;
      var me = probeTarget(x, y, r, margin);
      if (!me) return null;
      var bad = function (dx, dy) { var t = { box: me.box, x: me.x + dx, y: me.y + dy, r: me.r, w: me.w, h: me.h }; for (var i = 0; i < Q.length; i++) if (inside(Q[i].shape, t)) return true; return false; };
      if (!bad(0, 0)) return null;
      var fx = me.box ? me.x + margin + (me.w - 2 * margin) / 2 : me.x, fy = me.box ? me.y + me.h - margin : me.y;   // feet / centre point reported back
      var can = typeof (opt.canStand || o.canStand) === 'function' ? (opt.canStand || o.canStand) : null, best = null, bd = 1e18;
      var maxD = num(opt.maxDist, 420 * P.scale), stepD = Math.max(4, 10 * P.scale);
      for (var d = stepD; d <= maxD; d += stepD) {
        var n = side ? 2 : 24;
        for (var i = 0; i < n; i++) {
          var a = side ? (i ? Math.PI : 0) : i * Math.PI * 2 / n, dx = Math.cos(a) * d, dy = side ? 0 : Math.sin(a) * d;
          if (bad(dx, dy)) continue;
          if (can && !safe(can, null, [fx + dx, fy + dy], stats, false)) continue;
          if (d < bd) { bd = d; best = { x: fx + dx, y: fy + dy, dist: d, ms: danger(x && typeof x === 'object' ? x : x, y, r) }; }
        }
        if (best) break;
      }
      return best;
    }

    /* ---------- drawing ---------- */
    var drawnRects = [];
    function cam() { var c = typeof o.camera === 'function' ? safe(o.camera, null, [], stats, null) : o.camera; return c && isFinite(+c.x) ? { x: +c.x, y: +c.y || 0 } : { x: 0, y: 0 }; }
    function lift(c) { return [Math.min(255, c[0] + 30), Math.min(255, c[1] + 58), Math.min(255, c[2] + 24)]; }
    function rgba(c, a) { return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')'; }
    function pal() {
      var C = COLORS[P.color] || COLORS.red, hex = tok('fx.hot', null), f = C.fill;
      if (hex && P.color === 'red' && o.skinColors) { var n = parseInt(hex.slice(1), 16); f = [n >> 16, (n >> 8) & 255, n & 255]; }
      return { fill: f, edge: C.edge, hot: C.hot, dark: C.dark };
    }
    function shapePath(g, s, k) {
      // k = 0..1 portion: radius (circle, cone) or length (line)
      g.beginPath();
      if (s.type === 'circle') { if (s.dome) { g.arc(s.x, s.y, Math.max(0.01, s.r * k), Math.PI, Math.PI * 2); g.closePath(); } else g.arc(s.x, s.y, Math.max(0.01, s.r * k), 0, Math.PI * 2); }
      else if (s.type === 'cone') { g.moveTo(s.x, s.y); g.arc(s.x, s.y, Math.max(0.01, s.r * k), s.a - s.half, s.a + s.half); g.closePath(); }
      else { var L = lineCorners({ x: s.x, y: s.y, a: s.a, len: s.len * k, w: s.w }); g.moveTo(L[0][0], L[0][1]); for (var i = 1; i < 4; i++) g.lineTo(L[i][0], L[i][1]); g.closePath(); }
    }
    function chevrons(g, s, k, col, w) {
      if (s.type === 'circle') return;
      var n = 3, len = s.type === 'line' ? s.len : s.r, sz = s.type === 'line' ? Math.min(s.w * 0.28, 12 * P.scale) : Math.min(s.r * 0.08, 12 * P.scale);
      g.strokeStyle = col; g.lineWidth = w; g.lineJoin = 'round'; g.lineCap = 'round';
      for (var i = 0; i < n; i++) {
        var u = len * (0.3 + 0.22 * i), cx = s.x + Math.cos(s.a) * u, cy = s.y + Math.sin(s.a) * u, bx = Math.cos(s.a), by = Math.sin(s.a);
        g.beginPath(); g.moveTo(cx - bx * sz - by * sz, cy - by * sz + bx * sz); g.lineTo(cx, cy); g.lineTo(cx - bx * sz + by * sz, cy - by * sz - bx * sz); g.stroke();
      }
    }
    function drawSmooth(g, q) {
      var s = q.shape, C = pal(), k = q.state === 'fill' ? clamp((S.t - q.t0) / q.windup, 0, 1) : 1, sc = Math.max(0.6, P.scale);
      g.save();
      if (q.state === 'fill') {
        var late = k > 0.8 ? (Math.sin((S.t - q.t0) * 0.9) * 0.5 + 0.5) : 0, appear = clamp((S.t - q.t0) / 6, 0, 1) * (q.queued ? 0.55 : 1);
        g.globalAlpha = appear;
        shapePath(g, s, 1); g.fillStyle = rgba(C.fill, 0.16); g.fill();
        g.lineJoin = 'round'; g.strokeStyle = C.dark; g.lineWidth = 4.5 * sc; g.stroke();
        g.strokeStyle = C.edge; g.lineWidth = (1.8 + late * 1.2) * sc; g.stroke();
        chevrons(g, s, k, rgba(C.fill, 0.38), 2.2 * sc);
        shapePath(g, s, k); g.fillStyle = rgba(C.fill, 0.34 + 0.12 * k); g.fill();
        // the leading edge of the fill
        g.beginPath();
        if (s.type === 'line') { var L = lineCorners({ x: s.x, y: s.y, a: s.a, len: s.len * k, w: s.w }); g.moveTo(L[1][0], L[1][1]); g.lineTo(L[2][0], L[2][1]); }
        else if (s.type === 'cone') g.arc(s.x, s.y, Math.max(0.01, s.r * k), s.a - s.half, s.a + s.half);
        else if (s.dome) g.arc(s.x, s.y, Math.max(0.01, s.r * k), Math.PI, Math.PI * 2);
        else g.arc(s.x, s.y, Math.max(0.01, s.r * k), 0, Math.PI * 2);
        g.strokeStyle = C.hot; g.globalAlpha = appear * (0.55 + 0.45 * k); g.lineWidth = 2 * sc; g.stroke();
      } else {
        var u = clamp((S.t - q.tr) / BURST, 0, 1), cancel = q.state === 'cancel';
        if (cancel) { g.globalAlpha = (1 - u) * 0.6; shapePath(g, s, 1); g.strokeStyle = C.edge; g.lineWidth = 1.5 * sc; g.stroke(); }
        else {
          var grow = reduced() ? 1 : 1 + u * 0.06, s2 = { type: s.type, x: s.x, y: s.y, a: s.a, half: s.half, r: s.r * grow, len: s.len * grow, w: s.w * grow, dome: s.dome };
          g.globalAlpha = u < 0.15 ? 0.85 : 0.85 * (1 - (u - 0.15) / 0.85);
          shapePath(g, s2, 1); g.fillStyle = u < 0.15 ? rgba(lift(C.fill), 0.72) : rgba(C.fill, 0.5); g.fill();
          g.lineJoin = 'round'; g.strokeStyle = C.dark; g.lineWidth = 5 * sc; g.stroke();
          g.strokeStyle = u < 0.3 ? '#fff6dc' : C.hot; g.lineWidth = 2.5 * sc; g.stroke();
        }
      }
      g.restore();
    }
    // pixel look: rasterise with the same point test the hit uses (what you see is what hits)
    function rasterMask(s, k, bx) {
      var x0 = Math.floor(bx.x) - 1, y0 = Math.floor(bx.y) - 1, w = Math.ceil(bx.w) + 3, h = Math.ceil(bx.h) + 3, m = new Uint8Array(w * h);
      var s2 = k >= 1 ? s : { type: s.type, x: s.x, y: s.y, a: s.a, half: s.half, r: s.r * k, len: s.len * k, w: s.w, dome: s.dome };
      for (var j = 0; j < h; j++) for (var i = 0; i < w; i++) if (pointIn(s2, x0 + i + 0.5, y0 + j + 0.5)) m[j * w + i] = 1;
      return { x0: x0, y0: y0, w: w, h: h, m: m };
    }
    function runs(g, M, test, col) {
      g.fillStyle = col;
      for (var j = 0; j < M.h; j++) { var st = -1; for (var i = 0; i <= M.w; i++) { var on = i < M.w && test(i, j); if (on && st < 0) st = i; else if (!on && st >= 0) { g.fillRect(M.x0 + st, M.y0 + j, i - st, 1); st = -1; } } }
    }
    var maskCache = {};
    function drawPixel(g, q) {
      var s = q.shape, C = pal(), k = q.state === 'fill' ? clamp((S.t - q.t0) / q.windup, 0, 1) : 1, bx = shapeBox(s);
      var key = q.id, full = maskCache[key];
      if (!full) { full = maskCache[key] = rasterMask(s, 1, bx); }
      var at = function (i, j) { return i >= 0 && j >= 0 && i < full.w && j < full.h && full.m[j * full.w + i] === 1; };
      var edge = function (i, j) { return at(i, j) && (!at(i + 1, j) || !at(i - 1, j) || !at(i, j + 1) || !at(i, j - 1)); };
      var rim = function (i, j) { return !at(i, j) && (at(i + 1, j) || at(i - 1, j) || at(i, j + 1) || at(i, j - 1)); };
      g.save();
      if (q.state === 'fill') {
        var appear = clamp((S.t - q.t0) / 6, 0, 1) * (q.queued ? 0.55 : 1), late = k > 0.8 && ((S.t - q.t0) >> 2) % 2 === 0;
        g.globalAlpha = appear;
        runs(g, full, at, rgba(C.fill, 0.2));
        var inner = rasterMask(s, k, bx), ia = function (i, j) { return i >= 0 && j >= 0 && i < inner.w && j < inner.h && inner.m[j * inner.w + i] === 1; };
        runs(g, inner, function (i, j) { return ia(i, j) && at(i, j); }, rgba(C.fill, 0.36 + 0.14 * k));
        runs(g, inner, function (i, j) { return ia(i, j) && (!ia(i + 1, j) || !ia(i - 1, j) || !ia(i, j + 1) || !ia(i, j - 1)) && !edge(i, j); }, C.hot);
        runs(g, full, rim, C.dark);
        runs(g, full, edge, late ? C.hot : C.edge);
        // stripes moving outward give the pixel fill some life
        if (!reduced()) runs(g, full, function (i, j) { return at(i, j) && !edge(i, j) && ((i + j + (S.t >> 2)) % 6 === 0); }, rgba(C.fill, 0.22));
      } else {
        var u = clamp((S.t - q.tr) / BURST, 0, 1);
        if (q.state === 'cancel') { g.globalAlpha = (1 - u) * 0.6; runs(g, full, edge, C.edge); }
        else {
          g.globalAlpha = u < 0.2 ? 0.9 : 0.9 * (1 - (u - 0.2) / 0.8);
          runs(g, full, at, u < 0.2 ? rgba(lift(C.fill), 0.78) : rgba(C.fill, 0.52));
          if (u < 0.35) runs(g, full, function (i, j) { return at(i, j) && !edge(i, j) && ((i + j) % 4 === 0); }, 'rgba(255,236,190,0.7)');
          runs(g, full, edge, u < 0.3 ? '#fff6dc' : C.hot);
          runs(g, full, rim, C.dark);
        }
      }
      g.restore();
    }
    function drawGround(g) {
      if (!g) return;
      stats.draws++; stats.groundDraws++;
      var px = pixelStyle(), c = cam(), out = [];
      try {
        if (S.atk) S.atk.parts.forEach(function (q, qi) {
          if (!q.shape || q.state === 'wait' || q.state === 'done') return;
          // a later shape of the same attack, overlapping one that resolves first, is drawn fainter until that one resolves
          q.queued = false;
          if (q.state === 'fill') for (var j = 0; j < qi; j++) { var e2 = S.atk.parts[j]; if (e2.state === 'fill' && e2.shape && hitRect(shapeBox(e2.shape), shapeBox(q.shape))) { q.queued = true; break; } }
          if (px) drawPixel(g, q); else drawSmooth(g, q);
          var b = shapeBox(q.shape); out.push({ kind: 'telegraph', id: q.id, type: q.shape.type, state: q.state, x: b.x - c.x, y: b.y - c.y, w: b.w, h: b.h });
        });
        for (var key in maskCache) { var alive = false; if (S.atk) S.atk.parts.forEach(function (q) { if (String(q.id) === key) alive = true; }); if (!alive) delete maskCache[key]; }
      } catch (e) { stats.errors++; stats.lastError = String(e && e.message || e); }
      drawnRects = drawnRects.filter(function (r) { return r.kind !== 'telegraph'; }).concat(out);
    }
    function drawHud(g) {
      if (!g) return;
      stats.draws++; stats.hudDraws++;
      var out = drawnRects.filter(function (r) { return r.kind === 'telegraph'; });
      try {
        if (P.bar !== 'off' && S.barRect && S.barAlpha > 0) { drawBar(g); out.push({ kind: 'bar', x: S.barRect.x, y: S.barRect.y, w: S.barRect.w, h: S.barRect.h }); }
        if (S.banner) { var br = drawBanner(g); if (br) out.push(br); }
      } catch (e) { stats.errors++; stats.lastError = String(e && e.message || e); }
      drawnRects = out;
    }
    function drawBar(g) {
      var b = S.barRect, G = barGeom(), px = G.px, k = G.k, L = pattern.phases || [], name = String(o.name || pattern.name || 'Boss');
      var ink = tok('ink', '#140c18'), panel = 'rgba(16,10,20,0.86)', gold = tok('text.accent', '#ffd166'), txt = tok('text.main', '#f4ecd8');
      g.save(); g.globalAlpha = S.barAlpha;
      if (px) {
        var X = Math.round(b.x), Y = Math.round(b.y), W = Math.round(b.w);
        g.fillStyle = ink; g.fillRect(X, Y, W, b.h); g.fillStyle = '#2a1c30'; g.fillRect(X + 1, Y + 1, W - 2, b.h - 2); g.fillStyle = '#3c2a44'; g.fillRect(X + 1, Y + 1, W - 2, 1);
        var label = name.toUpperCase(), maxW = W - 8 - phasePipsW(true);
        while (label.length > 1 && ptextW(label) > maxW) label = label.slice(0, -1);
        ptext(g, label, X + 4, Y + 2, txt, ink);
        drawPips(g, X + W - 4, Y + 3, true, gold);
        var bx = X + 3, by = Y + 13, bw = W - 6, bh = 4;
        g.fillStyle = ink; g.fillRect(bx - 1, by - 1, bw + 2, bh + 2); g.fillStyle = '#4a2a30'; g.fillRect(bx, by, bw, bh);
        var lw = Math.round(bw * S.lagHp), hw = Math.round(bw * S.shownHp);
        g.fillStyle = '#ffd8a0'; g.fillRect(bx, by, lw, bh);
        g.fillStyle = '#d83a2c'; g.fillRect(bx, by, hw, bh); g.fillStyle = '#ff7a50'; g.fillRect(bx, by, hw, 1); g.fillStyle = '#8a1c24'; g.fillRect(bx, by + bh - 1, hw, 1);
        for (var i = 1; i < L.length; i++) { var nx = bx + Math.round(bw * num(L[i].at, 0)); g.fillStyle = ink; g.fillRect(nx, by - 1, 1, bh + 2); g.fillStyle = i <= S.phase ? '#6a5a70' : gold; g.fillRect(nx - 1, by - 2, 3, 1); g.fillRect(nx, by - 3, 1, 1); }
      } else {
        var r = Math.round(6 * k);
        g.fillStyle = panel; rrect(g, b.x, b.y, b.w, b.h, r); g.fill();
        g.strokeStyle = 'rgba(255,214,160,0.28)'; g.lineWidth = 1.5 * k; g.stroke();
        var fs = Math.round(13 * k), pipW = phasePipsW(false) * k;
        g.font = '700 ' + fs + 'px system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif'; g.textBaseline = 'top'; g.textAlign = 'left';
        var nm = name; while (nm.length > 1 && g.measureText(nm).width > b.w - 22 * k - pipW) nm = nm.slice(0, -1);
        g.fillStyle = 'rgba(0,0,0,0.6)'; g.fillText(nm, b.x + 11 * k, b.y + 5 * k + 1);
        g.fillStyle = txt; g.fillText(nm, b.x + 10 * k, b.y + 5 * k);
        drawPips(g, b.x + b.w - 10 * k, b.y + 6 * k, false, gold);
        var bx2 = b.x + 10 * k, by2 = b.y + b.h - 15 * k, bw2 = b.w - 20 * k, bh2 = 8 * k;
        g.fillStyle = '#2a1418'; rrect(g, bx2 - 1, by2 - 1, bw2 + 2, bh2 + 2, 3 * k); g.fill();
        g.fillStyle = 'rgba(255,220,170,0.9)'; g.fillRect(bx2, by2, bw2 * S.lagHp, bh2);
        var gr = g.createLinearGradient(0, by2, 0, by2 + bh2); gr.addColorStop(0, '#ff8a5a'); gr.addColorStop(0.45, '#e03a2c'); gr.addColorStop(1, '#8e1820');
        g.fillStyle = gr; g.fillRect(bx2, by2, bw2 * S.shownHp, bh2);
        for (var j = 1; j < L.length; j++) {
          var nx2 = bx2 + bw2 * num(L[j].at, 0);
          g.fillStyle = '#1a0c10'; g.fillRect(nx2 - 1 * k, by2 - 1, 2 * k, bh2 + 2);
          g.fillStyle = j <= S.phase ? 'rgba(160,140,150,0.9)' : gold;
          g.beginPath(); g.moveTo(nx2, by2 - 1 * k); g.lineTo(nx2 + 3 * k, by2 - 4 * k); g.lineTo(nx2, by2 - 7 * k); g.lineTo(nx2 - 3 * k, by2 - 4 * k); g.closePath(); g.fill();
          g.strokeStyle = '#1a0c10'; g.lineWidth = 1; g.stroke();
        }
      }
      g.restore();
    }
    function phasePipsW(px) { var n = (pattern.phases || []).length; return px ? n * 6 : n * 12 + 4; }
    function drawPips(g, xr, y, px, gold) {
      var n = (pattern.phases || []).length;
      for (var i = 0; i < n; i++) {
        var on = i <= S.phase;
        if (px) { var X = xr - (n - i) * 6 + 1; g.fillStyle = '#140c18'; g.fillRect(X, y, 5, 5); g.fillStyle = on ? (i === S.phase ? '#ff6a4a' : '#8a5a60') : '#3c2a44'; g.fillRect(X + 1, y + 1, 3, 3); if (on && i === S.phase) { g.fillStyle = '#ffd0a0'; g.fillRect(X + 1, y + 1, 1, 1); } }
        else { var k = view.h / 360, cx = xr - (n - 1 - i) * 12 * k - 4 * k, cy = y + 5 * k; g.beginPath(); g.arc(cx, cy, 4.2 * k, 0, Math.PI * 2); g.fillStyle = '#1a0c10'; g.fill(); g.beginPath(); g.arc(cx, cy, 3 * k, 0, Math.PI * 2); g.fillStyle = on ? (i === S.phase ? '#ff6a4a' : '#9a6a70') : '#3c2a44'; g.fill(); }
      }
    }
    function drawBanner(g) {
      var B = S.banner, age = S.t - B.t0, life = bannerLife(), G = barGeom(), px = G.px, k = G.k;
      var r = B.rect || bannerRect(), inT = 10, outT = 20, a = (age < inT ? age / inT : age > life - outT ? Math.max(0, (life - age) / outT) : 1) * (B.fade == null ? 1 : B.fade);
      var dy = reduced() ? 0 : Math.round((1 - Math.min(1, age / inT)) * (px ? -4 : -10 * k));
      g.save(); g.globalAlpha = a;
      if (px) {
        var X = r.x, Y = r.y + dy;
        g.fillStyle = '#140c18'; g.fillRect(X, Y, r.w, r.h);
        g.fillStyle = '#5a1a20'; g.fillRect(X + 1, Y + 1, r.w - 2, r.h - 2);
        g.fillStyle = '#3a1016'; g.fillRect(X + 2, Y + 3, r.w - 4, r.h - 5);
        g.fillStyle = '#ff7a50'; g.fillRect(X + 2, Y + 1, r.w - 4, 1); g.fillStyle = '#c04030'; g.fillRect(X + 2, Y + 2, r.w - 4, 1);
        g.fillStyle = '#240a10'; g.fillRect(X + 2, Y + r.h - 2, r.w - 4, 1);
        [[X + 2, Y + 2], [X + r.w - 4, Y + 2], [X + 2, Y + r.h - 4], [X + r.w - 4, Y + r.h - 4]].forEach(function (c) { g.fillStyle = '#ffd166'; g.fillRect(c[0], c[1], 2, 2); g.fillStyle = '#8a5a20'; g.fillRect(c[0] + 1, c[1] + 1, 1, 1); });
        ptext(g, B.label, X + Math.round((r.w - ptextW(B.label, 2)) / 2), Y + 4, '#ffe0a0', '#140c18', 2);
        if (B.title) ptext(g, B.title, X + Math.round((r.w - ptextW(B.title)) / 2), Y + 20, '#ff9a70', '#140c18', 1);
      } else {
        var cx = r.x + r.w / 2, Y2 = r.y + dy;
        var gr = g.createLinearGradient(r.x, 0, r.x + r.w, 0); gr.addColorStop(0, 'rgba(60,8,12,0)'); gr.addColorStop(0.2, 'rgba(60,8,12,0.88)'); gr.addColorStop(0.8, 'rgba(60,8,12,0.88)'); gr.addColorStop(1, 'rgba(60,8,12,0)');
        g.fillStyle = gr; g.fillRect(r.x, Y2, r.w, r.h);
        g.fillStyle = 'rgba(255,140,90,0.9)'; g.fillRect(r.x + r.w * 0.12, Y2, r.w * 0.76, 1.5 * k); g.fillRect(r.x + r.w * 0.12, Y2 + r.h - 1.5 * k, r.w * 0.76, 1.5 * k);
        g.textAlign = 'center'; g.textBaseline = 'top';
        g.font = '900 ' + Math.round(24 * k) + 'px system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
        g.lineJoin = 'round'; g.lineWidth = 4 * k; g.strokeStyle = '#1a0608'; g.strokeText(B.label, cx, Y2 + 5 * k);
        var tg = g.createLinearGradient(0, Y2 + 5 * k, 0, Y2 + 29 * k); tg.addColorStop(0, '#fff2c8'); tg.addColorStop(1, '#ff9a50');
        g.fillStyle = tg; g.fillText(B.label, cx, Y2 + 5 * k);
        if (B.title) { g.font = '700 ' + Math.round(12 * k) + 'px system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif'; g.fillStyle = '#ffb090'; g.fillText(B.title, cx, Y2 + 32 * k); }
      }
      g.restore();
      return { kind: 'banner', x: r.x, y: r.y + dy, w: r.w, h: r.h };
    }
    function rrect(g, x, y, w, h, r) { g.beginPath(); if (g.roundRect) g.roundRect(x, y, w, h, r); else g.rect(x, y, w, h); }

    /* ---------- public instance ---------- */
    function telegraphs() {
      var out = [];
      if (S.atk) S.atk.parts.forEach(function (q) {
        if (!q.shape || q.state === 'wait' || q.state === 'done') return;
        var s = q.shape;
        out.push({ id: q.id, attack: S.atk.name, type: s.type, state: q.state, x: rnd2(s.x), y: rnd2(s.y), r: rnd2(s.r), a: rnd2(s.a), half: rnd2(s.half), len: rnd2(s.len), w: rnd2(s.w), dome: s.dome,
          k: q.state === 'fill' ? rnd2(clamp((S.t - q.t0) / q.windup, 0, 1)) : 1, framesLeft: q.state === 'fill' ? q.windup - (S.t - q.t0) : 0, windup: q.windup, hits: q.hits.slice(), shape: { type: s.type, x: s.x, y: s.y, r: s.r, a: s.a, half: s.half, len: s.len, w: s.w, dome: s.dome } });
      });
      return out;
    }
    var inst = {
      version: VERSION,
      step: function (dt) { try { step(dt); } catch (e) { stats.errors++; stats.lastError = String(e && e.message || e); } },
      drawGround: drawGround,
      drawHud: drawHud,
      draw: function (g) { inst.drawGround(g); inst.drawHud(g); },
      clear: function () { fresh(); maskCache = {}; drawnRects = []; },
      escape: function (x, y, r, opt) { try { return escape(x, y, r, opt); } catch (e) { stats.errors++; return null; } },
      danger: function (x, y, r) { try { return danger(x, y, r); } catch (e) { stats.errors++; return -1; } },
      phase: function () { return S.phase + 1; },
      busy: function () { return !!S.atk; },
      telegraphs: telegraphs,
      barRect: function () { return S.barRect ? { x: S.barRect.x, y: S.barRect.y, w: S.barRect.w, h: S.barRect.h } : null; },
      lastDrawn: function () { return drawnRects.slice(); },
      params: function () { var c = {}; for (var k in P) c[k] = P[k]; return c; },
      setParams: function (p) { setParams(p); },
      setPattern: function (p) { setPattern(p); S.cycleIdx = 0; },
      pattern: function () { return clone(pattern); },
      minFrames: function () { return minSteps(); },
      stats: function () { var c = {}; for (var k in stats) c[k] = stats[k]; return c; },
      state: function () {
        return { t: S.t, engaged: S.engaged, phase: S.phase + 1, phases: (pattern.phases || []).length, attack: S.atk ? S.atk.name : null, cycleIdx: S.cycleIdx, nextAt: S.nextAt,
          hp: rnd2(S.shownHp), lag: rnd2(S.lagHp), bar: S.barRect ? { x: S.barRect.x, y: S.barRect.y, w: S.barRect.w, h: S.barRect.h, alpha: rnd2(S.barAlpha) } : null,
          banner: S.banner ? { label: S.banner.label, title: S.banner.title, age: S.t - S.banner.t0, rect: S.banner.rect, fade: rnd2(S.banner.fade) } : null, telegraphs: telegraphs().map(function (q) { delete q.shape; return q; }),
          speed: speed(), minFrames: minSteps(), style: pixelStyle() ? 'pixel' : 'smooth', mode: P.mode };
      }
    };
    return inst;
  }

  root.GameDNA_BossTelegraphs = { version: VERSION, create: create, presets: PRESETS, inside: inside, pointIn: pointIn, shapeBox: shapeBox, lint: lint, STEP: STEP };
})(typeof window !== 'undefined' ? window : this);
