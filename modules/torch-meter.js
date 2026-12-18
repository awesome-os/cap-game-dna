/* torch-meter.js - Game DNA J-10 "Torchlight risk meter" (module v1.0.0)
 *
 * One plain script, no dependencies, no import/export, Canvas 2D only (no WebGL). Defines one global: GameDNA_TorchMeter.
 * The party's light runs from 100 down to 0 while it moves and comes back when a torch is lit. The light falls through
 * tiers (plain data): each darker tier draws a darker screen with a smaller pool of light around the torch, and reports
 * bigger multipliers for loot, enemy surprise and enemy crits. The module only REPORTS the current tier's multipliers
 * (mult(), loot(), surprise(), crit()); the game applies them with its own numbers and its own random numbers.
 * The HUD is never darkened: the darkness is meant to be drawn before the HUD, and every uiRects() rect is cut out of
 * it anyway. All state advances in step(); drawDark() / drawMeter() only paint, so ?t=<ms>&freeze=1 stills match play.
 * No Math.random, no wall clock. ASCII only.
 */
(function (root) {
  'use strict';

  var VERSION = '1.0.0';
  var STEP = 1000 / 60;
  var MAX_DARK = 0.92;        // never pitch black: the game stays playable
  var DEF = {
    drainPerSec: 1, torchAmount: 60, startLight: 100, tiers: 'five', darkness: 1, meter: 'bottom-left', eyes: 'on',
    tint: 'warm', style: 'auto', uiScale: 'auto', reduced: 'system', seed: 1
  };

  /* ---------- tier tables (plain data). Brightest first. `above`: the tier holds while light > above; the last tier
     (above: null) holds everything below, light 0 included. dark = darkness alpha outside the light pool (0..0.92),
     sight = light pool radius as a share of the full radius, loot / surprise / crit = multipliers the game applies. ---------- */
  var PRESETS = {
    five: [
      { name: 'Radiant', above: 75, dark: 0.00, sight: 1.00, loot: 1.00, surprise: 1.00, crit: 1.00, color: '#ffe7a0' },
      { name: 'Lit', above: 50, dark: 0.26, sight: 0.82, loot: 1.10, surprise: 1.25, crit: 1.10, color: '#ffc861' },
      { name: 'Dim', above: 25, dark: 0.48, sight: 0.66, loot: 1.25, surprise: 1.60, crit: 1.25, color: '#ff9a3c' },
      { name: 'Gloom', above: 0, dark: 0.68, sight: 0.50, loot: 1.50, surprise: 2.00, crit: 1.50, color: '#f0602a' },
      { name: 'Dark', above: null, dark: 0.86, sight: 0.36, loot: 1.75, surprise: 2.50, crit: 2.00, color: '#d02a2a' }
    ],
    four: [
      { name: 'Bright', above: 66, dark: 0.00, sight: 1.00, loot: 1.00, surprise: 1.00, crit: 1.00, color: '#ffd77a' },
      { name: 'Dim', above: 33, dark: 0.40, sight: 0.72, loot: 1.20, surprise: 1.50, crit: 1.20, color: '#ffa040' },
      { name: 'Gloom', above: 0, dark: 0.64, sight: 0.52, loot: 1.50, surprise: 2.00, crit: 1.50, color: '#f0602a' },
      { name: 'Dark', above: null, dark: 0.84, sight: 0.38, loot: 2.00, surprise: 3.00, crit: 2.00, color: '#d02a2a' }
    ]
  };
  var KEYS = ['dark', 'sight', 'loot', 'surprise', 'crit'];
  var TINTS = {
    warm: { dark: [12, 7, 12], glow: [255, 168, 84] },
    cold: { dark: [8, 14, 30], glow: [150, 190, 255] },
    none: { dark: [8, 8, 10], glow: null }
  };

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function num(v, d) { return v == null || v === '' || isNaN(+v) ? d : +v; }
  function round2(v) { return Math.round(v * 100) / 100; }
  function copyTiers(t) { var o = []; for (var i = 0; i < t.length; i++) { var s = {}; for (var k in t[i]) s[k] = t[i][k]; o.push(s); } return o; }
  function fmtMul(v) { var s = String(round2(v)); if (s.indexOf('.') < 0) s += '.0'; return s; }
  function safe(fn, dflt, args, st) {
    if (typeof fn !== 'function') return dflt;
    try { var r = fn.apply(null, args || []); return r === undefined ? dflt : r; } catch (e) { if (st) { st.errors++; st.lastError = String(e && e.message || e); } return dflt; }
  }

  /* ---------- lint: tier tables are data, the checker in the repo runs this plus a simulation ---------- */
  function lint(tiers, opt) {
    opt = opt || {};
    var max = num(opt.max, 100), errs = [], warn = [];
    if (typeof tiers === 'string') tiers = PRESETS[tiers];
    if (!tiers || typeof tiers.length !== 'number') return { ok: false, errors: ['tiers must be an array'], warnings: warn };
    if (tiers.length < 2 || tiers.length > 8) errs.push('2 to 8 tiers, got ' + tiers.length);
    var names = {};
    for (var i = 0; i < tiers.length; i++) {
      var t = tiers[i], at = 'tier ' + i + (t && t.name ? ' (' + t.name + ')' : '');
      if (!t || typeof t !== 'object') { errs.push(at + ': not an object'); continue; }
      if (typeof t.name !== 'string' || !t.name.trim()) errs.push(at + ': name missing');
      else if (t.name.length > 10) errs.push(at + ': name longer than 10 characters (the meter label)');
      else if (names[t.name.toLowerCase()]) errs.push(at + ': name used twice'); else names[t.name.toLowerCase()] = 1;
      for (var k = 0; k < KEYS.length; k++) if (typeof t[KEYS[k]] !== 'number' || !isFinite(t[KEYS[k]])) errs.push(at + ': ' + KEYS[k] + ' must be a number');
      if (t.dark < 0 || t.dark > MAX_DARK) errs.push(at + ': dark ' + t.dark + ' outside 0..' + MAX_DARK);
      if (t.sight < 0.15 || t.sight > 1) errs.push(at + ': sight ' + t.sight + ' outside 0.15..1');
      ['loot', 'surprise', 'crit'].forEach(function (m) { if (t[m] < 0.25 || t[m] > 5) errs.push(at + ': ' + m + ' ' + t[m] + ' outside 0.25..5'); });
      var last = i === tiers.length - 1;
      if (last) { if (t.above != null) errs.push(at + ': the last tier must have above: null (it holds light 0)'); }
      else if (typeof t.above !== 'number' || t.above < 0 || t.above >= max) errs.push(at + ': above must be a number in 0..' + (max - 1));
      if (i > 0 && !last && typeof t.above === 'number' && typeof tiers[i - 1].above === 'number' && t.above >= tiers[i - 1].above)
        errs.push(at + ': above ' + t.above + ' must be lower than the tier before (' + tiers[i - 1].above + ')');
      if (t.color != null && !/^#[0-9a-fA-F]{6}$/.test(String(t.color))) errs.push(at + ': color must be #rrggbb');
      if (i > 0) {
        var p = tiers[i - 1];
        if (!(t.dark > p.dark)) errs.push(at + ': dark must rise tier by tier (' + p.dark + ' -> ' + t.dark + ')');
        if (!(t.sight < p.sight)) errs.push(at + ': sight must shrink tier by tier (' + p.sight + ' -> ' + t.sight + ')');
        ['loot', 'surprise', 'crit'].forEach(function (m) { if (!(t[m] >= p[m])) errs.push(at + ': ' + m + ' must not fall in a darker tier (' + p[m] + ' -> ' + t[m] + ')'); });
      }
    }
    if (!errs.length) {
      var a = tiers[0], z = tiers[tiers.length - 1];
      if (!(z.loot > a.loot)) errs.push('no reward: the darkest tier must pay more loot than the brightest');
      if (!(z.surprise > a.surprise || z.crit > a.crit)) errs.push('no risk: the darkest tier must raise surprise or crit');
      if (a.dark > 0.3) warn.push('the brightest tier is already dark (' + a.dark + ')');
    }
    return { ok: !errs.length, errors: errs, warnings: warn };
  }
  function tierOf(tiers, light) {
    for (var i = 0; i < tiers.length - 1; i++) if (light > tiers[i].above) return i;
    return tiers.length - 1;
  }

  /* ---------- tiny pixel fonts for the pixel look: 5x7 caps, 3x5 digits ---------- */
  var F57 = {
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
    '%': '11001,11010,00010,00100,01000,01011,10011', '!': '00100,00100,00100,00100,00100,00000,00100', ' ': '000,000,000,000,000,000,000'
  };
  var F35 = {
    0: '111,101,101,101,111', 1: '010,110,010,010,111', 2: '111,001,111,100,111', 3: '111,001,011,001,111', 4: '101,101,111,001,001',
    5: '111,100,111,001,111', 6: '111,100,111,101,111', 7: '111,001,010,010,010', 8: '111,101,111,101,111', 9: '111,101,111,001,111',
    '.': '0,0,0,0,1', x: '000,000,101,010,101', ' ': '0,0,0,0,0'
  };
  function glyphs(F) { var G = {}; for (var k in F) { var r = F[k].split(','); G[k] = { w: r[0].length, rows: r }; } return G; }
  var G57 = glyphs(F57), G35 = glyphs(F35);
  function pW(G, s, sc) { var w = 0; for (var i = 0; i < s.length; i++) { var q = G[s.charAt(i)] || G[' ']; w += q.w + 1; } return Math.max(0, w - 1) * sc; }
  function pText(g, G, s, x, y, col, shadow, sc) {
    sc = sc || 1; x = Math.round(x); y = Math.round(y);
    var pass = function (ox, oy, c) {
      g.fillStyle = c; var xx = x + ox;
      for (var i = 0; i < s.length; i++) {
        var q = G[s.charAt(i)] || G[' '];
        for (var r = 0; r < q.rows.length; r++) for (var j = 0; j < q.w; j++) if (q.rows[r].charAt(j) === '1') g.fillRect(xx + j * sc, y + oy + r * sc, sc, sc);
        xx += (q.w + 1) * sc;
      }
    };
    if (shadow) pass(sc, sc, shadow);
    pass(0, 0, col);
  }

  /* ---------- instance ---------- */
  function create(o) {
    o = o || {};
    var P = {}, TIERS = PRESETS.five, tierSrc = 'five';
    var st = { steps: 0, moved: 0, drained: 0, refuels: 0, refueled: 0, spent: 0, outs: 0, tierChanges: 0, minLight: 100, maxTier: 0,
      tiersSeen: [], applied: { loot: 0, surprise: 0, crit: 0 }, appliedByTier: {}, darkDraws: 0, meterDraws: 0, eyesShown: 0, errors: 0, lastError: null };
    var view = { w: 320, h: 180 };
    function readView() {
      var v = typeof o.view === 'function' ? safe(o.view, null, [], st) : o.view;
      if (v && v.w > 0 && v.h > 0) { view.w = +v.w; view.h = +v.h; return; }
      var c = o.canvas; if (typeof c === 'string' && typeof document !== 'undefined') c = document.querySelector(c);
      if (c && c.width > 0) { view.w = c.width; view.h = c.height; }
    }
    function setTiers(t) {
      var arr = typeof t === 'string' ? PRESETS[t] : t;
      if (!arr) { arr = PRESETS.five; t = 'five'; }
      var L = lint(arr);
      if (!L.ok) { st.errors++; st.lastError = 'tiers rejected: ' + L.errors[0]; arr = PRESETS.five; t = 'five'; }
      TIERS = copyTiers(arr); tierSrc = typeof t === 'string' ? t : 'custom';
      for (var i = 0; i < TIERS.length; i++) if (!TIERS[i].color) TIERS[i].color = PRESETS.five[Math.round(i * 4 / Math.max(1, TIERS.length - 1))].color;
      placed = null;
      if (S) S.tier = tierOf(TIERS, S.light);   // the shown darkness eases to the new table in step()
    }
    function setParams(p) {
      p = p || {};
      for (var k in DEF) if (P[k] === undefined) P[k] = DEF[k];
      for (var k2 in p) if (p[k2] !== undefined && p[k2] !== null && p[k2] !== '') P[k2] = p[k2];
      P.drainPerSec = clamp(num(P.drainPerSec, DEF.drainPerSec), 0, 50);
      P.torchAmount = clamp(num(P.torchAmount, DEF.torchAmount), 1, 100);
      P.startLight = clamp(num(P.startLight, 100), 0, 100);
      P.darkness = clamp(num(P.darkness, 1), 0, 1.5);
      P.seed = num(P.seed, 1) >>> 0;
      if (!TINTS[P.tint]) P.tint = 'warm';
      if (['top-left', 'top-right', 'bottom-left', 'bottom-right', 'off'].indexOf(P.meter) < 0) P.meter = 'bottom-left';
      if (p.tiers !== undefined && p.tiers !== tierSrc) setTiers(p.tiers);
      placed = null;
    }
    var S = null, placed = null, sysReduced = false;
    try { sysReduced = !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { sysReduced = false; }
    function reduced() { return P.reduced === 'on' || (P.reduced === 'system' && sysReduced); }
    setParams(o.params);
    if (o.tiers) setTiers(o.tiers); else setTiers(P.tiers);
    readView();

    function target() { var t = TIERS[S ? S.tier : 0]; return { dark: Math.min(MAX_DARK, t.dark * P.darkness), sight: t.sight }; }
    function rng(n) { var x = (n * 374761393 + P.seed * 668265263) | 0; x = (x ^ (x >>> 13)) * 1274126177 | 0; x ^= x >>> 16; return (x >>> 0) / 4294967296; }
    function reset() {
      S = { n: 0, light: P.startLight, tier: 0, shownDark: 0, shownSight: 1, shownLight: P.startLight, flare: 0, outPulse: 0, pop: 0,
        eyes: [], eyeSeq: 0, lastMove: 0 };
      S.tier = tierOf(TIERS, S.light); S.shownDark = target().dark; S.shownSight = target().sight;
      st.minLight = Math.min(st.minLight, S.light);
    }
    reset();

    function changeTier(nt, why) {
      var old = S.tier; if (nt === old) return;
      S.tier = nt; st.tierChanges++; S.pop = 1;
      if (nt > st.maxTier) st.maxTier = nt;
      if (st.tiersSeen.indexOf(TIERS[nt].name) < 0) st.tiersSeen.push(TIERS[nt].name);
      safe(o.onTier, null, [tierInfo(nt), tierInfo(old), { why: why, light: S.light }], st);
    }
    function setLight(v, why) {
      var was = S.light;
      S.light = clamp(v, 0, 100);
      if (S.light < 1e-6) S.light = 0;   // float drift must not keep a hair of light (the last tier holds exactly 0)
      if (S.light < st.minLight) st.minLight = S.light;
      changeTier(tierOf(TIERS, S.light), why);
      if (was > 0 && S.light <= 0) { st.outs++; S.outPulse = 1; safe(o.onOut, null, [{ light: 0, tier: tierInfo(S.tier) }], st); }
      return S.light;
    }
    function tierInfo(i) {
      var t = TIERS[i]; if (!t) return null;
      return { index: i, name: t.name, dark: Math.min(MAX_DARK, t.dark * P.darkness), sight: t.sight, loot: t.loot, surprise: t.surprise, crit: t.crit, color: t.color, last: i === TIERS.length - 1 };
    }

    /* screen-space light centre and pools */
    function cam() { var c = safe(o.camera, null, [], st); return c && isFinite(c.x) && isFinite(c.y) ? c : { x: 0, y: 0 }; }
    function srcScreen() {
      var s = safe(o.source, null, [], st); if (!s || !isFinite(s.x) || !isFinite(s.y)) return null;
      var c = cam(); return { x: s.x - c.x, y: s.y - c.y };
    }
    function fullR() { return 0.56 * Math.sqrt(view.w * view.w + view.h * view.h); }
    function flicker(n) { return reduced() ? 1 : 1 + 0.022 * Math.sin(n * 0.29) + 0.014 * Math.sin(n * 0.83 + 1.3) + 0.008 * Math.sin(n * 2.1 + 0.4); }
    function pools() {
      var c = srcScreen(), R = fullR(), r0 = S.shownSight * R * 0.62 * flicker(S.n) * (1 + 0.3 * S.flare), r1 = r0 * 1.45 + 6;
      return { c: c, r0: r0, r1: r1 };
    }
    function rectsOf(fn) { var r = safe(fn, null, [], st), out = []; if (r && r.length) for (var i = 0; i < r.length; i++) { var q = r[i]; if (q && q.w > 0 && q.h > 0 && isFinite(q.x) && isFinite(q.y)) out.push({ x: +q.x, y: +q.y, w: +q.w, h: +q.h }); } return out; }
    function hitR(a, b, m) { m = m || 0; return a.x - m < b.x + b.w && b.x < a.x + a.w + m && a.y - m < b.y + b.h && b.y < a.y + a.h + m; }

    /* eyes in the dark: world-anchored pairs that open beyond the light pool in the darkest tiers */
    function eyesWanted() {
      if (P.eyes !== 'on') return 0;
      var t = target().dark; return t >= 0.75 ? 3 : t >= 0.55 ? 1 : 0;
    }
    function updateEyes() {
      var want = eyesWanted(), pl = pools(), c = cam(), ui = rectsOf(o.uiRects), av = rectsOf(o.avoid), u = unit();
      for (var i = S.eyes.length - 1; i >= 0; i--) {
        var e = S.eyes[i]; e.age++;
        var sx = e.x - c.x, sy = e.y - c.y, d = pl.c ? Math.hypot(sx - pl.c.x, sy - pl.c.y) : 1e9;
        var lit = d < pl.r1 * 0.95, off = sx - 9 * u < 2 || sy - 5 * u < 2 || sx + 9 * u > view.w - 2 || sy + 5 * u > view.h - 2;
        if (e.out == null && (lit || e.age > e.life || want === 0 || off)) e.out = 0;
        if (e.out != null) { e.out++; if (e.out > 14) S.eyes.splice(i, 1); }
      }
      var live = 0; for (var j = 0; j < S.eyes.length; j++) if (S.eyes[j].out == null) live++;
      if (live >= want || !pl.c || S.n % 47 !== 0) return;
      var lraw = safe(o.lights, null, [], st), lts = [];
      if (lraw && lraw.length) for (var li = 0; li < lraw.length; li++) { var L0 = lraw[li]; if (L0 && isFinite(L0.x) && isFinite(L0.y) && L0.r > 0) lts.push(L0); }
      for (var tries = 0; tries < 24; tries++) {
        S.eyeSeq++;
        var a = rng(S.eyeSeq * 3 + 1) * Math.PI * 2, rr = pl.r1 + 14 * u + rng(S.eyeSeq * 3 + 2) * Math.max(10, fullR() * 0.5);
        var x = pl.c.x + Math.cos(a) * rr, y = pl.c.y + Math.sin(a) * rr * 0.8, box = { x: x - 8 * u, y: y - 4 * u, w: 16 * u, h: 8 * u };
        if (box.x < 6 * u || box.y < 6 * u || box.x + box.w > view.w - 6 * u || box.y + box.h > view.h - 6 * u) continue;
        var bad = false;
        for (var k = 0; k < ui.length && !bad; k++) if (hitR(box, ui[k], 4)) bad = true;
        for (var k2 = 0; k2 < av.length && !bad; k2++) if (hitR(box, av[k2], 6)) bad = true;
        if (P.meter !== 'off' && hitR(box, placed || place(), 6)) bad = true;   // pure: the same place freeze or live
        for (var k4 = 0; k4 < lts.length && !bad; k4++) if (Math.hypot(lts[k4].x - c.x - x, lts[k4].y - c.y - y) < lts[k4].r + 10 * u) bad = true;
        for (var k3 = 0; k3 < S.eyes.length && !bad; k3++) if (Math.hypot(S.eyes[k3].x - c.x - x, S.eyes[k3].y - c.y - y) < 40 * u) bad = true;
        if (bad) continue;
        S.eyes.push({ x: x + c.x, y: y + c.y, age: 0, life: 200 + Math.floor(rng(S.eyeSeq * 3 + 3) * 160), out: null, ph: Math.floor(rng(S.eyeSeq * 7) * 90) });
        st.eyesShown++;
        return;
      }
    }

    /* ---------- public: rules ---------- */
    function step(dt, moving) {
      dt = num(dt, STEP); if (!(dt > 0)) return;
      readView();
      S.n++; st.steps++;
      var m = moving === true ? 1 : moving === false || moving == null ? 0 : clamp(num(moving, 0), 0, 2);
      if (m > 0) {
        st.moved++; S.lastMove = S.n;
        var d = P.drainPerSec * m * dt / 1000;
        if (d > 0 && S.light > 0) { st.drained += Math.min(d, S.light); setLight(S.light - d, 'walk'); }
      }
      // display eases: never jumps in one frame
      var T = target(), rate = S.flare > 0.05 ? 0.05 : 0.012;
      S.shownDark += clamp(T.dark - S.shownDark, -rate, rate);
      S.shownSight += clamp(T.sight - S.shownSight, -rate * 0.9, rate * 0.9);
      S.shownLight += clamp(S.light - S.shownLight, -2.2, 2.2);
      if (Math.abs(S.shownDark - T.dark) < 1e-9) S.shownDark = T.dark;
      if (S.flare > 0) S.flare = Math.max(0, S.flare - 1 / 48);
      if (S.outPulse > 0) S.outPulse = Math.max(0, S.outPulse - 1 / 150);
      if (S.pop > 0) S.pop = Math.max(0, S.pop - 1 / 24);
      updateEyes();
    }
    function refuel(amount) {
      var a = clamp(num(amount, P.torchAmount), 0, 100), was = S.light;
      setLight(S.light + a, 'torch');
      st.refuels++; st.refueled += S.light - was; S.flare = 1; S.outPulse = 0;
      for (var i = 0; i < S.eyes.length; i++) if (S.eyes[i].out == null) S.eyes[i].out = 0;
      safe(o.onRefuel, null, [{ amount: S.light - was, light: S.light }], st);
      return S.light;
    }
    function spend(n) { var a = clamp(num(n, 0), 0, 100); st.spent += Math.min(a, S.light); return setLight(S.light - a, 'spend'); }
    function apply(kind, v) {
      if (kind !== 'loot' && kind !== 'surprise' && kind !== 'crit') return num(v, 0);
      var t = TIERS[S.tier], base = num(v, 0);
      st.applied[kind]++; var key = t.name; st.appliedByTier[key] = (st.appliedByTier[key] || 0) + 1;
      var r = base * t[kind];
      return kind === 'loot' ? r : clamp(r, 0, 1);
    }

    /* ---------- drawing helpers ---------- */
    function devScale(g) { try { var m = g.getTransform(); return Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) || 1; } catch (e) { return 1; } }
    function pixelStyle() { return P.style === 'pixel' || (P.style !== 'smooth' && view.h <= 270); }
    function unit() {
      var s = num(P.uiScale, NaN);
      if (s > 0) return s;
      return pixelStyle() ? Math.max(1, Math.floor(view.h / 224)) : Math.max(0.5, view.h / 360);
    }
    var LAYER = null;
    function layer(w, h) {
      if (!LAYER) { if (typeof document === 'undefined') return null; LAYER = document.createElement('canvas'); }
      if (LAYER.width !== w || LAYER.height !== h) { LAYER.width = w; LAYER.height = h; }
      return LAYER;
    }
    function rgba(c, a) { return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')'; }
    var last = { dark: null, meter: null, eyes: [] };

    function drawDark(g) {
      if (!g) return;
      try {
        st.darkDraws++;
        var pl = pools(), dk = S.shownDark, tint = TINTS[P.tint], px = pixelStyle();
        var glowA = tint.glow ? (0.07 + 0.22 * S.flare) * (0.55 + 0.45 * Math.min(1, dk / 0.4 + 0.25)) : 0;
        last.dark = { alpha: round2(dk), target: round2(target().dark), tier: S.tier, cx: pl.c ? Math.round(pl.c.x) : null, cy: pl.c ? Math.round(pl.c.y) : null,
          r0: Math.round(pl.r0), r1: Math.round(pl.r1), drawn: false };
        if (dk < 0.004 && glowA < 0.004) { drawEyes(g, pl); return; }
        var ds = devScale(g), q = px ? 1 : clamp(0.35 * ds, 0.25, 1);
        var LW = Math.max(1, Math.ceil(view.w * q)), LH = Math.max(1, Math.ceil(view.h * q)), L = layer(LW, LH);
        if (!L) return;
        var c = L.getContext('2d');
        c.setTransform(1, 0, 0, 1, 0, 0); c.globalCompositeOperation = 'source-over'; c.globalAlpha = 1; c.clearRect(0, 0, LW, LH);
        c.setTransform(q, 0, 0, q, 0, 0);
        c.fillStyle = rgba(tint.dark, dk); c.fillRect(0, 0, view.w, view.h);
        c.globalCompositeOperation = 'destination-out';
        if (pl.c) hole(c, pl.c.x, pl.c.y, pl.r0, pl.r1, px);
        var cm = cam(), raw = safe(o.lights, null, [], st);
        if (raw && raw.length) for (var j = 0; j < raw.length && j < 24; j++) {
          var lt = raw[j]; if (!lt || !isFinite(lt.x) || !isFinite(lt.y) || !(lt.r > 0)) continue;
          var fl = reduced() ? 1 : 1 + 0.03 * Math.sin(S.n * 0.37 + j * 1.7);
          hole(c, lt.x - cm.x, lt.y - cm.y, lt.r * 0.3 * fl, lt.r * fl, px, num(lt.k, 1));
        }
        c.globalCompositeOperation = 'source-over';
        if (glowA > 0 && pl.c) {
          var gr = c.createRadialGradient(pl.c.x, pl.c.y, 0, pl.c.x, pl.c.y, pl.r1);
          gr.addColorStop(0, rgba(tint.glow, round2(glowA * 1.4))); gr.addColorStop(0.45, rgba(tint.glow, round2(glowA * 0.6))); gr.addColorStop(1, rgba(tint.glow, 0));
          c.fillStyle = gr; c.fillRect(pl.c.x - pl.r1, pl.c.y - pl.r1, pl.r1 * 2, pl.r1 * 2);
        }
        // the HUD is never darkened: cut every ui rect out (with a margin so smoothing never bleeds into it)
        var ui = rectsOf(o.uiRects), mg = px ? 0 : 2 / q;
        for (var k = 0; k < ui.length; k++) c.clearRect(ui[k].x - mg, ui[k].y - mg, ui[k].w + 2 * mg, ui[k].h + 2 * mg);
        g.save();
        g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
        g.imageSmoothingEnabled = !px; if (!px) g.imageSmoothingQuality = 'low';
        g.drawImage(L, 0, 0, LW, LH, 0, 0, LW / q, LH / q);
        g.restore();
        last.dark.drawn = true; last.dark.ui = ui.length;
        drawEyes(g, pl);
      } catch (e) { st.errors++; st.lastError = String(e && e.message || e); }
    }
    function hole(c, x, y, r0, r1, px, k) {
      k = k == null ? 1 : clamp(k, 0, 1);
      var gr = c.createRadialGradient(x, y, 0, x, y, r1), f = clamp(r0 / r1, 0, 0.98);
      if (px) {   // hard bands: reads as pixel-art light rings
        var b = (1 - f) / 3;
        gr.addColorStop(0, 'rgba(0,0,0,' + k + ')'); gr.addColorStop(f, 'rgba(0,0,0,' + k + ')');
        gr.addColorStop(f, 'rgba(0,0,0,' + round2(k * 0.68) + ')'); gr.addColorStop(f + b, 'rgba(0,0,0,' + round2(k * 0.68) + ')');
        gr.addColorStop(f + b, 'rgba(0,0,0,' + round2(k * 0.36) + ')'); gr.addColorStop(f + 2 * b, 'rgba(0,0,0,' + round2(k * 0.36) + ')');
        gr.addColorStop(f + 2 * b, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
      } else {
        gr.addColorStop(0, 'rgba(0,0,0,' + k + ')'); gr.addColorStop(f, 'rgba(0,0,0,' + k + ')');
        gr.addColorStop(f + (1 - f) * 0.45, 'rgba(0,0,0,' + round2(k * 0.55) + ')'); gr.addColorStop(1, 'rgba(0,0,0,0)');
      }
      c.fillStyle = gr; c.fillRect(x - r1, y - r1, r1 * 2, r1 * 2);
    }
    function drawEyes(g, pl) {
      last.eyes = [];
      if (!S.eyes.length) return;
      var c = cam(), u = unit(), px = pixelStyle();
      g.save();
      for (var i = 0; i < S.eyes.length; i++) {
        var e = S.eyes[i], a = e.out != null ? 1 - e.out / 14 : Math.min(1, e.age / 24);
        var blink = ((e.age + e.ph) % 110) < 7 && !reduced();
        a *= Math.min(1, S.shownDark / 0.5);
        if (a <= 0.02) continue;
        var x = e.x - c.x, y = e.y - c.y, gap = 5 * u;
        if (x - gap - 3 * u < 0 || y - 2 * u < 0 || x + gap + 3 * u > view.w || y + 2 * u > view.h) continue;   // never half off the view
        last.eyes.push({ x: Math.round(x - gap - 3 * u), y: Math.round(y - 2 * u), w: Math.round(gap * 2 + 6 * u), h: Math.round(4 * u) });
        g.globalAlpha = a;
        if (px) {
          var X = Math.round(x), Y = Math.round(y);
          g.fillStyle = 'rgba(120,10,10,0.55)'; g.fillRect(X - gap - 1, Y - 1, 4, 3); g.fillRect(X + gap - 2, Y - 1, 4, 3);
          g.fillStyle = blink ? '#5a0a0a' : '#ff3a2a';
          if (blink) { g.fillRect(X - gap, Y, 2, 1); g.fillRect(X + gap - 1, Y, 2, 1); }
          else { g.fillRect(X - gap, Y, 2, 1); g.fillRect(X + gap - 1, Y, 2, 1); g.fillStyle = '#ffd0b0'; g.fillRect(X - gap, Y, 1, 1); g.fillRect(X + gap, Y, 1, 1); }
        } else {
          for (var s = -1; s <= 1; s += 2) {
            var ex = x + s * gap, gw = g.createRadialGradient(ex, y, 0, ex, y, 7 * u);
            gw.addColorStop(0, 'rgba(255,60,40,0.55)'); gw.addColorStop(1, 'rgba(255,40,30,0)');
            g.fillStyle = gw; g.fillRect(ex - 7 * u, y - 7 * u, 14 * u, 14 * u);
            g.beginPath(); g.ellipse(ex, y, 2.6 * u, blink ? 0.35 * u : 1.5 * u, s * -0.18, 0, Math.PI * 2);
            g.fillStyle = blink ? '#6a1010' : '#ff4a30'; g.fill();
            if (!blink) { g.beginPath(); g.ellipse(ex + s * 0.3 * u, y, 0.55 * u, 1.2 * u, 0, 0, Math.PI * 2); g.fillStyle = '#2a0404'; g.fill(); }
          }
        }
      }
      g.restore();
    }

    /* ---------- meter (HUD widget): placed once off the uiRects, never moves during play ---------- */
    function meterSize() {
      var u = unit();
      return pixelStyle() ? { w: 94 * u, h: 28 * u, u: u } : { w: 184 * u, h: 48 * u, u: u };
    }
    function place() {
      // keepClear(): rects the meter must not cover but that are not HUD (banner bands, the area above the characters)
      var ms = meterSize(), ui = rectsOf(o.uiRects).concat(rectsOf(o.keepClear)), m = (pixelStyle() ? 4 : 8) * ms.u;
      var order = [P.meter, 'bottom-left', 'bottom-right', 'top-left', 'top-right'];
      for (var i = 0; i < order.length; i++) {
        var cn = order[i], right = cn.indexOf('right') > 0, bottom = cn.indexOf('bottom') === 0;
        var r = { x: right ? view.w - ms.w - m : m, y: bottom ? view.h - ms.h - m : m, w: ms.w, h: ms.h };
        for (var guard = 0; guard < 12; guard++) {
          var hitAny = null;
          for (var k = 0; k < ui.length; k++) if (hitR(r, ui[k], 2 * ms.u)) { hitAny = ui[k]; break; }
          if (!hitAny) break;
          r.y = bottom ? hitAny.y - ms.h - 4 * ms.u : hitAny.y + hitAny.h + 4 * ms.u;
        }
        // stay in the chosen corner's half: a meter pushed into the middle of the view is worse than another corner
        var clear = r.y >= 0 && r.y + r.h <= view.h && (bottom ? r.y >= view.h * 0.5 : r.y + r.h <= view.h * 0.5);
        for (var k2 = 0; k2 < ui.length && clear; k2++) if (hitR(r, ui[k2], 1)) clear = false;
        if (clear) { r.x = Math.round(r.x); r.y = Math.round(r.y); r.corner = cn; return r; }
      }
      return { x: Math.round(m), y: Math.round(view.h - ms.h - m), w: ms.w, h: ms.h, corner: 'bottom-left', crowded: true };
    }
    function skin() {
      if (o.skin == null || o.skin === false || !root.GameDNA_Skin) return null;
      try { return root.GameDNA_Skin.resolve(o.skin); } catch (e) { return null; }
    }
    function drawMeter(g) {
      if (!g || P.meter === 'off') { last.meter = null; return; }
      try {
        st.meterDraws++;
        readView();
        if (!placed || placed.vw !== view.w || placed.vh !== view.h || placed.u !== unit()) { placed = place(); placed.vw = view.w; placed.vh = view.h; placed.u = unit(); }
        // the meter steps aside while a game window covers its place (the window opens over it, whatever the draw order)
        var r = placed, t = TIERS[S.tier], vis = 1, ur = rectsOf(o.uiRects);
        for (var q = 0; q < ur.length; q++) if (hitR(r, ur[q], 0)) { vis = 0; break; }
        last.meter = vis > 0.5 ? { x: r.x, y: r.y, w: r.w, h: r.h, tier: t.name, light: Math.round(S.light), corner: r.corner } : null;
        if (vis <= 0) return;
        g.save(); g.globalAlpha = vis; g.globalCompositeOperation = 'source-over';
        if (pixelStyle()) meterPixel(g, r, t); else meterSmooth(g, r, t);
        g.restore();
      } catch (e) { st.errors++; st.lastError = String(e && e.message || e); }
    }
    function segs(x, w) {   // tier boundaries along the gauge, left = 0 light
      var out = [];
      for (var i = 0; i < TIERS.length - 1; i++) out.push(x + w * TIERS[i].above / 100);
      return out;
    }
    function hex2(c) { var n = parseInt(String(c).slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; }
    function mix(a, b, k) { return [Math.round(a[0] + (b[0] - a[0]) * k), Math.round(a[1] + (b[1] - a[1]) * k), Math.round(a[2] + (b[2] - a[2]) * k)]; }
    function chips(t) { return [{ k: 'loot', v: t.loot }, { k: 'surprise', v: t.surprise }, { k: 'crit', v: t.crit }]; }

    function meterPixel(g, r, t) {
      var u = r.w / 94, x = Math.round(r.x), y = Math.round(r.y), W = Math.round(r.w), H = Math.round(r.h);
      var alert = S.outPulse > 0 && ((S.n >> 3) & 1);
      g.imageSmoothingEnabled = false;
      g.fillStyle = '#100a10'; g.fillRect(x, y, W, H);
      g.fillStyle = alert ? '#b0282a' : '#8a6a32'; g.fillRect(x, y, W, u); g.fillRect(x, y + H - u, W, u); g.fillRect(x, y, u, H); g.fillRect(x + W - u, y, u, H);
      g.fillStyle = '#2a1c22'; g.fillRect(x + u, y + u, W - 2 * u, u);
      // torch icon: handle, wrap, flame by light
      var ix = x + 4 * u, iy = y + 4 * u;
      g.fillStyle = '#5a3418'; g.fillRect(ix + 3 * u, iy + 10 * u, 2 * u, 10 * u);
      g.fillStyle = '#8a5a2a'; g.fillRect(ix + 3 * u, iy + 10 * u, u, 10 * u);
      g.fillStyle = '#3a2a24'; g.fillRect(ix + 2 * u, iy + 8 * u, 4 * u, 3 * u);
      var l = S.shownLight / 100, fh = Math.round((l > 0.001 ? 2 + 6 * l : 0) * u), wob = reduced() ? 0 : ((S.n >> 2) % 3) - 1;
      if (fh > 0) {
        g.fillStyle = '#d02a1a'; g.fillRect(ix + 2 * u, iy + 8 * u - fh, 4 * u, fh);
        g.fillStyle = '#ff9a2a'; g.fillRect(ix + 3 * u + (wob > 0 ? u : 0), iy + 8 * u - fh + u, 2 * u, Math.max(u, fh - u));
        g.fillStyle = '#ffe890'; g.fillRect(ix + 3 * u, iy + 8 * u - Math.max(u, Math.round(fh * 0.5)), u, Math.max(u, Math.round(fh * 0.5) - u));
      } else {
        g.fillStyle = '#6a6070'; g.fillRect(ix + 3 * u, iy + 5 * u, u, 2 * u); g.fillRect(ix + 4 * u, iy + 3 * u, u, 2 * u); g.fillRect(ix + 3 * u, iy + u, u, 2 * u);
        g.fillStyle = '#ff5020'; g.fillRect(ix + 3 * u, iy + 7 * u, u, u);
      }
      // name and percent
      var nx = x + 14 * u, name = t.name.toUpperCase(), pct = Math.round(S.light) + '%';
      pText(g, G57, name, nx, y + 3 * u, t.color, '#000', u);
      pText(g, G57, pct, x + W - 4 * u - pW(G57, pct, u), y + 3 * u, '#e8dcc0', '#000', u);
      // gauge
      var gx = nx, gy = y + 12 * u, gw = W - 18 * u, gh = 4 * u;
      g.fillStyle = '#000'; g.fillRect(gx - u, gy - u, gw + 2 * u, gh + 2 * u);
      g.fillStyle = '#2a2026'; g.fillRect(gx, gy, gw, gh);
      var fw = Math.round(gw * clamp(S.shownLight / 100, 0, 1) / u) * u;
      g.fillStyle = t.color; g.fillRect(gx, gy, fw, gh);
      g.fillStyle = 'rgba(255,255,255,0.35)'; g.fillRect(gx, gy, fw, u);
      var sg = segs(gx, gw); g.fillStyle = '#000';
      for (var i = 0; i < sg.length; i++) g.fillRect(Math.round(sg[i] / u) * u, gy, u, gh);
      // chips: coin, eye, burst + 3x5 digits
      var cx = nx, cy = y + 19 * u, ch = chips(t);
      for (var k = 0; k < ch.length; k++) {
        var s = 'x' + fmtMul(ch[k].v);
        iconPixel(g, ch[k].k, cx, cy, u);
        pText(g, G35, s, cx + 6 * u, cy + u, k === 0 ? '#ffd860' : '#ff8070', '#000', u);
        cx += 6 * u + pW(G35, s, u) + 3 * u;
      }
    }
    function iconPixel(g, k, x, y, u) {
      if (k === 'loot') { g.fillStyle = '#8a5a10'; g.fillRect(x, y + u, 5 * u, 5 * u); g.fillStyle = '#ffd040'; g.fillRect(x + u, y + u, 3 * u, 4 * u); g.fillStyle = '#fff0a0'; g.fillRect(x + u, y + u, u, 2 * u); }
      else if (k === 'surprise') { g.fillStyle = '#300'; g.fillRect(x, y + 2 * u, 5 * u, 3 * u); g.fillStyle = '#ff3a2a'; g.fillRect(x, y + 3 * u, u, u); g.fillRect(x + 3 * u, y + 3 * u, u, u); }
      else { g.fillStyle = '#ff5a3a'; g.fillRect(x + 2 * u, y, u, 7 * u); g.fillRect(x, y + 3 * u, 5 * u, u); g.fillStyle = '#ffd0a0'; g.fillRect(x + 2 * u, y + 3 * u, u, u); }
    }

    function meterSmooth(g, r, t) {
      var u = r.h / 48, x = r.x, y = r.y, W = r.w, H = r.h, SK = skin(), FONT = 'Georgia, "Times New Roman", serif';
      var tc = hex2(t.color), alert = S.outPulse > 0 ? (0.5 + 0.5 * Math.sin(S.n * 0.22)) * S.outPulse : 0;
      // panel
      if (SK && SK.frame) { SK.frame(g, { x: x, y: y, w: W, h: H }, { role: 'window', alert: alert > 0.3, team: 'a' }); }
      else {
        rr(g, x, y, W, H, 6 * u);
        var bg = g.createLinearGradient(0, y, 0, y + H); bg.addColorStop(0, 'rgba(36,24,28,0.94)'); bg.addColorStop(1, 'rgba(12,8,11,0.94)');
        g.fillStyle = bg; g.fill();
        g.lineWidth = 1.5 * u; g.strokeStyle = alert > 0 ? 'rgba(' + mix([150, 112, 52], [220, 50, 40], alert).join(',') + ',1)' : '#96703a'; g.stroke();
        rr(g, x + 3 * u, y + 3 * u, W - 6 * u, H - 6 * u, 4 * u); g.lineWidth = 0.75 * u; g.strokeStyle = 'rgba(242,215,142,0.22)'; g.stroke();
      }
      // torch icon
      var ix = x + 18 * u, base = y + H - 7 * u, l = clamp(S.shownLight / 100, 0, 1);
      g.save(); g.translate(ix, base); g.rotate(-0.12);
      var hg = g.createLinearGradient(-2.5 * u, 0, 2.5 * u, 0); hg.addColorStop(0, '#3a2410'); hg.addColorStop(0.5, '#8a5a2c'); hg.addColorStop(1, '#2a180a');
      g.fillStyle = hg; rr(g, -2.2 * u, -20 * u, 4.4 * u, 20 * u, 1.5 * u); g.fill();
      g.fillStyle = '#2e2224'; rr(g, -3.6 * u, -24 * u, 7.2 * u, 6 * u, 1.6 * u); g.fill();
      g.strokeStyle = '#5a4a40'; g.lineWidth = 0.8 * u; for (var w2 = 0; w2 < 3; w2++) { g.beginPath(); g.moveTo(-3.4 * u, (-23 + w2 * 2) * u); g.lineTo(3.4 * u, (-22 + w2 * 2) * u); g.stroke(); }
      var fh = l > 0.001 ? (6 + 15 * l) * u * (1 + (reduced() ? 0 : 0.06 * Math.sin(S.n * 0.4))) * (1 + 0.25 * S.flare) : 0;
      if (fh > 0) {
        var gl = g.createRadialGradient(0, -24 * u - fh * 0.4, 0, 0, -24 * u - fh * 0.4, fh * 1.3);
        gl.addColorStop(0, 'rgba(255,190,90,' + (0.35 + 0.3 * S.flare) + ')'); gl.addColorStop(1, 'rgba(255,140,40,0)');
        g.fillStyle = gl; g.fillRect(-fh * 1.3, -24 * u - fh * 1.7, fh * 2.6, fh * 2.6);
        var sway = reduced() ? 0 : Math.sin(S.n * 0.21) * 1.4 * u;
        flameShape(g, 0, -23.5 * u, 4.6 * u, fh, sway, '#c8321c');
        flameShape(g, 0.3 * u, -23.5 * u, 3.2 * u, fh * 0.74, sway * 0.8, '#ff8a2a');
        flameShape(g, 0.4 * u, -23.5 * u, 1.7 * u, fh * 0.42, sway * 0.5, '#ffe7a0');
      } else {
        g.strokeStyle = 'rgba(150,140,150,0.6)'; g.lineWidth = 1.2 * u; g.lineCap = 'round';
        var sm = (S.n % 90) / 90;
        g.beginPath(); g.moveTo(0, -25 * u); g.bezierCurveTo(4 * u, -29 * u, -4 * u, -33 * u, (1 + sm) * u, -38 * u); g.stroke();
        g.fillStyle = '#ff5020'; g.beginPath(); g.arc(0, -24.5 * u, 1.2 * u, 0, Math.PI * 2); g.fill();
      }
      g.restore();
      // name + percent
      var tx = x + 36 * u, nameS = 12.5 * u, pct = Math.round(S.light) + '%';
      var popS = 1 + 0.18 * Math.sin(Math.min(1, 1 - S.pop) * Math.PI) * (S.pop > 0 ? 1 : 0);
      g.save(); g.translate(tx, y + 6 * u + nameS * 0.5); g.scale(popS, popS);
      txt(g, SK, t.name.toUpperCase(), 0, -nameS * 0.5, { size: nameS, color: t.color, weight: 700, font: FONT, spacing: 0.6 * u });
      g.restore();
      txt(g, SK, pct, x + W - 9 * u, y + 7 * u, { size: 11 * u, color: '#e8dcc4', weight: 700, font: FONT, align: 'right' });
      // gauge
      var gx = tx, gy = y + 22 * u, gw = W - 36 * u - 9 * u, gh = 7 * u, fr = clamp(S.shownLight / 100, 0, 1);
      rr(g, gx - u, gy - u, gw + 2 * u, gh + 2 * u, 2.5 * u); g.fillStyle = '#060406'; g.fill();
      g.strokeStyle = 'rgba(201,160,74,0.55)'; g.lineWidth = 0.75 * u; g.stroke();
      if (fr > 0) {
        var fg = g.createLinearGradient(0, gy, 0, gy + gh);
        fg.addColorStop(0, 'rgb(' + mix(tc, [255, 255, 255], 0.45).join(',') + ')'); fg.addColorStop(0.5, t.color); fg.addColorStop(1, 'rgb(' + mix(tc, [40, 0, 0], 0.45).join(',') + ')');
        rr(g, gx, gy, gw * fr, gh, 2 * u); g.fillStyle = fg; g.fill();
        g.fillStyle = 'rgba(255,240,200,0.8)'; g.fillRect(gx + gw * fr - 1 * u, gy, 1 * u, gh);
      }
      var sg = segs(gx, gw);
      g.fillStyle = 'rgba(6,4,6,0.95)';
      for (var i = 0; i < sg.length; i++) g.fillRect(sg[i] - 0.6 * u, gy - u, 1.2 * u, gh + 2 * u);
      g.fillStyle = 'rgba(242,215,142,0.7)';
      for (var i2 = 0; i2 < sg.length; i2++) g.fillRect(sg[i2] - 0.3 * u, gy + gh + u, 0.6 * u, 1.6 * u);
      // chips
      var cx = gx, cy = y + 35.5 * u, ch = chips(t), cs = 10 * u;
      for (var k = 0; k < ch.length; k++) {
        iconSmooth(g, ch[k].k, cx + 4.5 * u, cy + 0.2 * u, u);
        var s = '\u00d7' + fmtMul(ch[k].v), wv = txt(g, SK, s, cx + 10.5 * u, cy - cs * 0.55, { size: cs, color: k === 0 ? '#f2d78e' : '#ff8a72', weight: 700, font: FONT });
        cx += 10.5 * u + wv + 7 * u;
      }
    }
    function flameShape(g, x, y, w, h, sway, col) {
      g.beginPath(); g.moveTo(x - w, y);
      g.bezierCurveTo(x - w, y - h * 0.5, x + sway * 0.5 - w * 0.2, y - h * 0.75, x + sway, y - h);
      g.bezierCurveTo(x + sway * 0.5 + w * 0.3, y - h * 0.72, x + w, y - h * 0.45, x + w, y);
      g.quadraticCurveTo(x, y + w * 0.7, x - w, y); g.closePath(); g.fillStyle = col; g.fill();
    }
    function iconSmooth(g, k, x, y, u) {
      g.save();
      if (k === 'loot') {
        var cg = g.createRadialGradient(x - 1.2 * u, y - 1.2 * u, 0, x, y, 4 * u); cg.addColorStop(0, '#fff2b0'); cg.addColorStop(0.6, '#e0a830'); cg.addColorStop(1, '#7a5010');
        g.beginPath(); g.arc(x, y, 3.8 * u, 0, Math.PI * 2); g.fillStyle = cg; g.fill(); g.strokeStyle = '#4a2e08'; g.lineWidth = 0.7 * u; g.stroke();
        g.fillStyle = '#7a5010'; g.fillRect(x - 0.5 * u, y - 2 * u, u, 4 * u);
      } else if (k === 'surprise') {
        g.beginPath(); g.ellipse(x, y, 4.4 * u, 2.6 * u, 0, 0, Math.PI * 2); g.fillStyle = '#1a0606'; g.fill();
        for (var s = -1; s <= 1; s += 2) { g.beginPath(); g.ellipse(x + s * 1.9 * u, y, 1.2 * u, 0.8 * u, s * -0.25, 0, Math.PI * 2); g.fillStyle = '#ff3a2a'; g.fill(); }
      } else {
        g.translate(x, y); g.fillStyle = '#ff5a3a';
        g.beginPath();
        for (var i = 0; i < 8; i++) { var a = i * Math.PI / 4, rr2 = i % 2 ? 1.6 * u : 4.4 * u; g.lineTo(Math.cos(a) * rr2, Math.sin(a) * rr2); }
        g.closePath(); g.fill(); g.fillStyle = '#ffe0b0'; g.beginPath(); g.arc(0, 0, 1.1 * u, 0, Math.PI * 2); g.fill();
      }
      g.restore();
    }
    function rr(g, x, y, w, h, r) { r = Math.min(r, w / 2, h / 2); g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
    function txt(g, SK, s, x, y, op) {   // top-left text; returns width
      if (SK && SK.text && SK.measure && !SK.pixel) {
        var sc = op.size / 7.5;
        var wv = SK.measure(s, { font: 'ui', scale: sc });
        SK.text(g, s, op.align === 'right' ? x - wv : x, y, { font: 'ui', scale: sc, color: op.color });
        return wv;
      }
      g.font = (op.weight || 400) + ' ' + op.size + 'px ' + op.font; g.textBaseline = 'top'; g.textAlign = op.align || 'left';
      try { g.letterSpacing = op.spacing ? op.spacing + 'px' : '0px'; } catch (e) { }
      g.lineWidth = Math.max(1, op.size * 0.22); g.strokeStyle = 'rgba(0,0,0,0.85)'; g.lineJoin = 'round'; g.strokeText(s, x, y);
      g.fillStyle = op.color; g.fillText(s, x, y);
      var wv2 = g.measureText(s).width;
      try { g.letterSpacing = '0px'; } catch (e) { }
      g.textAlign = 'left';
      return wv2;
    }

    /* ---------- instance API ---------- */
    var inst = {
      version: VERSION,
      step: step,
      refuel: refuel,
      spend: spend,
      set: function (v) { return setLight(num(v, S.light), 'set'); },
      light: function () { return S.light; },
      tier: function () { return tierInfo(S.tier); },
      tiers: function () { return copyTiers(TIERS); },
      mult: function () { var t = TIERS[S.tier]; return { loot: t.loot, surprise: t.surprise, crit: t.crit, sight: t.sight, dark: tierInfo(S.tier).dark, tier: t.name, index: S.tier }; },
      apply: apply,
      loot: function (v) { return apply('loot', v); },
      surprise: function (p) { return apply('surprise', p); },
      crit: function (p) { return apply('crit', p); },
      drawDark: drawDark,
      drawMeter: drawMeter,
      draw: function (g) { drawDark(g); drawMeter(g); },
      clear: function () { reset(); placed = null; },
      layout: function () { placed = null; },
      meterRect: function () { if (!placed) { readView(); placed = place(); placed.vw = view.w; placed.vh = view.h; placed.u = unit(); } return { x: placed.x, y: placed.y, w: placed.w, h: placed.h, corner: placed.corner }; },
      setParams: function (p) { setParams(p); },
      setTiers: function (t) { setTiers(t); },
      params: function () { var c = {}; for (var k in P) c[k] = P[k]; return c; },
      state: function () {
        var pl = pools(), T = target();
        return { n: S.n, light: round2(S.light), tier: S.tier, tierName: TIERS[S.tier].name, dark: round2(T.dark), shownDark: Math.round(S.shownDark * 1000) / 1000,
          sight: T.sight, shownSight: round2(S.shownSight), shownLight: round2(S.shownLight), flare: round2(S.flare), out: S.light <= 0,
          eyes: S.eyes.filter(function (e) { return e.out == null; }).length, radius: Math.round(pl.r0), center: pl.c ? { x: Math.round(pl.c.x), y: Math.round(pl.c.y) } : null,
          meter: placed ? { x: placed.x, y: placed.y, w: placed.w, h: placed.h, corner: placed.corner } : null, style: pixelStyle() ? 'pixel' : 'smooth' };
      },
      stats: function () {
        var c = {}; for (var k in st) c[k] = st[k];
        c.applied = { loot: st.applied.loot, surprise: st.applied.surprise, crit: st.applied.crit }; c.tiersSeen = st.tiersSeen.slice();
        c.drained = round2(st.drained); c.refueled = round2(st.refueled); c.minLight = round2(st.minLight); return c;
      },
      lastDrawn: function () { var out = []; if (last.meter) out.push({ kind: 'meter', x: last.meter.x, y: last.meter.y, w: last.meter.w, h: last.meter.h }); for (var i = 0; i < last.eyes.length; i++) out.push({ kind: 'eyes', x: last.eyes[i].x, y: last.eyes[i].y, w: last.eyes[i].w, h: last.eyes[i].h }); return out; },
      lastDark: function () { return last.dark ? JSON.parse(JSON.stringify(last.dark)) : null; }
    };
    return inst;
  }

  root.GameDNA_TorchMeter = { version: VERSION, create: create, lint: lint, tierOf: tierOf, presets: PRESETS, MAX_DARK: MAX_DARK };
})(typeof window !== 'undefined' ? window : this);
