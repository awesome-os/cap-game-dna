/* GameDNA_PickDoor v1.0.0 - P-03 pick-door: an interactive ad mini-game you can put between two scenes of any game.
 * Two or three doors stand in a lantern-lit stone hall; each hides an outcome from plain data (a reward, a trap or a
 * funny fail). The player picks one (arrows + confirm, or one tap), the door swings open and the outcome plays out;
 * the GAME applies it with its own reward and damage functions (onOutcome). A wrong door is boarded up and the player
 * picks again (retry on), a right door ends the choice (onDone) and the game goes on to its next scene.
 * One classic script, one global, no dependencies, ASCII only. Deterministic: the only clock is update(dt).
 *
 *   var pd = GameDNA_PickDoor.create({ view: {w: 256, h: 224}, onOutcome: function (o, info) {...}, onDone: function (r) {...} });
 *   pd.open();               // at the moment between two scenes (or pd.open('set-id') / pd.open({doors: [...]}))
 *   pd.update(STEP_MS);      // in the fixed step, every scene; while pd.busy() the game pauses its world
 *   pd.key(event);           // key handler: true = used (only while busy)
 *   pd.tap(x, y);            // pointer handler, view px: true = used (only while busy)
 *   pd.draw(ctx);            // after the world, before or after the HUD
 *
 * Pure helpers: GameDNA_PickDoor.check(sets) (the data checker), .order(set, seed, n), .layout(view, n, ui, avoid),
 * .simulate(set, picks, params) (headless run, used by the checker), .SETS (the built-in door sets), .FX.
 */
(function (root) {
  'use strict';
  var VERSION = '1.0.0';

  /* ------------------------------------------------------------------ data */
  var FX = {
    chest:  { kind: 'reward', stat: 'gold', text: '+{n} GOLD', light: '#ffcf6a' },
    potion: { kind: 'reward', stat: 'hp',   text: '+{n} HP',   light: '#ff8fa0' },
    gem:    { kind: 'reward', stat: 'gold', text: '+{n} GOLD', light: '#8ff0ff' },
    exit:   { kind: 'reward', stat: null,   text: 'THE WAY ON', light: '#fff3c2' },
    spikes: { kind: 'trap',   stat: 'hp',   text: '-{n} HP',   light: '#c9d4e8' },
    flame:  { kind: 'trap',   stat: 'hp',   text: '-{n} HP',   light: '#ff7a2a' },
    rocks:  { kind: 'trap',   stat: 'hp',   text: '-{n} HP',   light: '#b8a58c' },
    glove:  { kind: 'funny',  stat: null,   text: 'BONK!',     light: '#ffd890' },
    bucket: { kind: 'funny',  stat: null,   text: 'SPLASH!',   light: '#7ad0ff' },
    closet: { kind: 'funny',  stat: null,   text: 'JUST BROOMS', light: '#d8c8a8' }
  };
  var LOOKS = ['oak', 'iron', 'crimson', 'sea'];
  var SETS = [
    { id: 'first', title: 'WHICH DOOR?', doors: [
      { id: 'a', look: 'oak', outcome: { fx: 'glove' } },
      { id: 'b', look: 'crimson', outcome: { fx: 'chest', amount: 30 } },
      { id: 'c', look: 'iron', outcome: { fx: 'spikes', amount: 6 } } ] },
    { id: 'way-out', title: 'ONE DOOR LEADS OUT', doors: [
      { id: 'a', look: 'sea', outcome: { fx: 'exit' } },
      { id: 'b', look: 'oak', outcome: { fx: 'bucket' } },
      { id: 'c', look: 'iron', outcome: { fx: 'flame', amount: 8 } } ] },
    { id: 'tonic', title: 'FIND THE TONIC', doors: [
      { id: 'a', look: 'crimson', outcome: { fx: 'potion', amount: 20 } },
      { id: 'b', look: 'oak', outcome: { fx: 'rocks', amount: 6 } },
      { id: 'c', look: 'sea', outcome: { fx: 'closet' } } ] },
    { id: 'two-paths', title: 'LEFT OR RIGHT?', doors: [
      { id: 'a', look: 'iron', outcome: { fx: 'gem', amount: 50 } },
      { id: 'b', look: 'oak', outcome: { fx: 'glove' } } ] },
    { id: 'vault', title: 'THE LAST VAULT', doors: [
      { id: 'a', look: 'oak', outcome: { fx: 'flame', amount: 8 } },
      { id: 'b', look: 'crimson', outcome: { fx: 'chest', amount: 60 } },
      { id: 'c', look: 'sea', outcome: { fx: 'bucket' } } ] }
  ];
  var DEFAULTS = { seed: 1, retry: 'on', shuffle: 'on', look: 'auto', autoPick: 'failFirst', autoplay: false, dim: 0.6,
    hintMs: 3000, labels: 'numerals', speed: 1, title: 'on' };
  // stage lengths in ms at speed 1
  var T = { enter: 420, approach: 220, open: 460, impact: 320, reveal: 1400, shut: 520, win: 950, lose: 1000, exit: 380,
    autoDwell: 1000, autoStep: 280 };
  var MAX_LABEL = 10, MAX_TEXT = 16, MAX_AMOUNT = 999;

  function num(v, d) { return v == null || v === '' || isNaN(+v) ? d : +v; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function ease(u) { u = clamp(u, 0, 1); return u * u * (3 - 2 * u); }
  function outBack(u) { u = clamp(u, 0, 1); var c = 1.70158; return 1 + (c + 1) * Math.pow(u - 1, 3) + c * Math.pow(u - 1, 2); }
  function outCubic(u) { u = clamp(u, 0, 1); return 1 - Math.pow(1 - u, 3); }
  function rngOf(seed) {
    var s = (seed >>> 0) || 1;
    return function () { s = (s + 0x6d2b79f5) >>> 0; var t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  function hash(str) { var h = 2166136261; str = String(str); for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function safe(fn, args, self) { if (typeof fn !== 'function') return undefined; try { return fn.apply(self || null, args || []); } catch (e) { return undefined; } }

  /* normalise one door set; never throws (bad entries are kept with problems listed by check()) */
  function normSet(set, i) {
    set = set || {};
    var doors = (set.doors || []).map(function (d, j) {
      d = d || {};
      var o = d.outcome || {}, fx = FX[o.fx] ? o.fx : null, F = FX[fx] || {};
      var kind = o.kind || F.kind || 'funny', amt = num(o.amount, F.stat ? 5 : 0);
      var text = o.text != null ? String(o.text) : String(F.text || '').replace('{n}', String(Math.round(amt)));
      return { id: String(d.id != null ? d.id : String.fromCharCode(97 + j)), look: LOOKS.indexOf(d.look) >= 0 ? d.look : LOOKS[j % LOOKS.length],
        label: d.label != null ? String(d.label) : null, correct: d.correct != null ? !!d.correct : kind === 'reward',
        outcome: { kind: kind, fx: fx || o.fx || null, amount: amt, stat: o.stat !== undefined ? o.stat : (F.stat || null), text: text, data: o.data } };
    });
    return { id: String(set.id != null ? set.id : 'set-' + (i + 1)), title: set.title != null ? String(set.title) : 'WHICH DOOR?', doors: doors };
  }
  /* seeded door order for the n-th opening of a set (positions -> door index) */
  function order(set, seed, n, shuffle) {
    var k = (set && set.doors ? set.doors.length : 0), idx = [];
    for (var i = 0; i < k; i++) idx.push(i);
    if (shuffle === 'off' || shuffle === false) return idx;
    var r = rngOf((hash(set.id) ^ Math.imul((seed >>> 0) || 1, 2654435761) ^ Math.imul((n | 0) + 1, 40503)) >>> 0);
    for (var j = k - 1; j > 0; j--) { var q = Math.floor(r() * (j + 1)), tmp = idx[j]; idx[j] = idx[q]; idx[q] = tmp; }
    return idx;
  }

  /* data checker: every set has 2-3 doors, unique ids, at least one correct door, a correct door is a reward, every
     fx is known and of its kind, amounts and texts in range; and a headless run of every pick order reaches the end,
     calls onOutcome once per opened door with that door's data, and the fail-first autoplayer fails once then wins */
  function check(sets, opt) {
    opt = opt || {};
    var problems = [], report = [];
    (sets || []).forEach(function (raw, i) {
      var s = normSet(raw, i), P = function (m) { problems.push(s.id + ': ' + m); };
      var n = s.doors.length;
      if (n < 2 || n > 3) P('has ' + n + ' doors (2-3 allowed)');
      var ids = {}; s.doors.forEach(function (d) { if (ids[d.id]) P('door id ' + d.id + ' twice'); ids[d.id] = 1; });
      var correct = s.doors.filter(function (d) { return d.correct; });
      if (!correct.length) P('no correct door');
      if (correct.length === n && n > 0) P('every door is correct (nothing to pick)');
      s.doors.forEach(function (d) {
        var o = d.outcome, F = FX[o.fx];
        if (!F) P('door ' + d.id + ': unknown fx ' + o.fx);
        else if (F.kind !== o.kind) P('door ' + d.id + ': fx ' + o.fx + ' is a ' + F.kind + ', not a ' + o.kind);
        if (d.correct && o.kind !== 'reward') P('door ' + d.id + ': a correct door must be a reward (is ' + o.kind + ')');
        if (!(o.amount >= 0 && o.amount <= MAX_AMOUNT) || !isFinite(o.amount)) P('door ' + d.id + ': amount ' + o.amount + ' outside 0..' + MAX_AMOUNT);
        if (o.kind === 'trap' && !(o.amount > 0)) P('door ' + d.id + ': a trap with no damage');
        if (o.text.length > MAX_TEXT) P('door ' + d.id + ': text longer than ' + MAX_TEXT);
        if (d.label != null && d.label.length > MAX_LABEL) P('door ' + d.id + ': label longer than ' + MAX_LABEL);
      });
      if (s.title.length > 22) P('title longer than 22');
      var runs = [];
      if (n >= 2 && n <= 3 && correct.length) {
        // every order of wrong doors first, then a correct one; and each door alone with retry off
        var wrong = [], right = [];
        s.doors.forEach(function (d, j) { (d.correct ? right : wrong).push(j); });
        var orders = permutations(wrong).map(function (p) { return p.concat([right[0]]); });
        orders.forEach(function (picks) {
          var r = simulate(s, picks, { retry: 'on', shuffle: 'off' });
          runs.push({ picks: picks.join(''), ok: r.ok, outcomes: r.outcomes.length, ms: r.ms });
          if (!r.ok) P('order ' + picks.join(',') + ': ' + r.why);
        });
        s.doors.forEach(function (d, j) {
          var r = simulate(s, [j], { retry: 'off', shuffle: 'off' });
          if (!r.ok) P('door ' + d.id + ' alone (retry off): ' + r.why);
        });
        var a = simulate(s, null, { retry: 'on', shuffle: 'on', autoplay: true, autoPick: 'failFirst', seed: opt.seed || 1 });
        var hasFunny = s.doors.some(function (d) { return !d.correct && d.outcome.kind === 'funny'; });
        if (!a.ok) P('autoplay: ' + a.why);
        else if (hasFunny && !(a.fails === 1 && a.correct)) P('fail-first autoplay: ' + a.fails + ' fails, correct ' + a.correct + ' (want 1 funny fail, then the right door)');
        runs.push({ picks: 'auto', ok: a.ok, fails: a.fails, ms: a.ms });
      }
      report.push({ id: s.id, doors: n, correct: correct.length, runs: runs });
    });
    return { ok: problems.length === 0, problems: problems, sets: report };
  }
  function permutations(a) {
    if (a.length <= 1) return [a.slice()];
    var out = [];
    a.forEach(function (x, i) { permutations(a.slice(0, i).concat(a.slice(i + 1))).forEach(function (p) { out.push([x].concat(p)); }); });
    return out;
  }
  /* headless run: picks = door indexes to choose in turn (null = autoplay). Returns what the game would have seen. */
  function simulate(set, picks, params) {
    var seen = [], done = null, P = Object.assign({}, params || {}, { autoplay: !picks });
    var inst = create({ view: { w: 256, h: 224 }, sets: [set], params: P, headless: true,
      onOutcome: function (o, info) { seen.push({ o: o, info: info }); },
      onDone: function (r) { done = r; } });
    inst.open(set.id);
    var k = 0, ms = 0, step = 1000 / 60, guard = 0;
    while (!done && ms < 60000 && guard++ < 10000) {
      var st = inst.state();
      if (picks && st.stage === 'choose' && st.stageMs > 100) {
        var want = picks[k], pos = st.order.indexOf(want);
        if (want == null || pos < 0 || st.opened.indexOf(want) >= 0) break;
        inst.choose(pos); k++;
      }
      inst.update(step); ms += step;
    }
    var S = normSet(set, 0), why = '';
    if (!done) why = 'never finished (' + Math.round(ms) + ' ms)';
    var opened = done ? done.picks : [];
    seen.forEach(function (e, i) {
      var d = S.doors[opened[i]];
      if (!d || e.info.door !== d.id || e.o.fx !== d.outcome.fx || e.o.amount !== d.outcome.amount) why = why || 'outcome ' + i + ' does not match door data';
    });
    if (done && seen.length !== opened.length) why = why || 'onOutcome called ' + seen.length + ' times for ' + opened.length + ' doors';
    if (done && picks && done.correct !== !!(S.doors[picks[picks.length - 1]] || {}).correct) why = why || 'result.correct wrong';
    var fails = seen.filter(function (e) { return !e.info.correct; }).length;
    return { ok: !why, why: why, outcomes: seen, ms: Math.round(ms), fails: fails, correct: !!(done && done.correct), result: done };
  }

  /* ------------------------------------------------------------------ layout (pure) */
  function hitR(a, b) { return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h; }
  function overlapArea(a, b) { var w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y); return w > 0 && h > 0 ? w * h : 0; }
  function layout(view, n, ui, avoid) {
    var W = Math.max(64, num(view && view.w, 256)), H = Math.max(64, num(view && view.h, 224));
    ui = (ui || []).filter(function (r) { return r && r.w > 0 && r.h > 0; });
    avoid = (avoid || []).filter(function (r) { return r && r.w > 0 && r.h > 0; });
    var m = Math.max(3, Math.round(Math.min(W, H) * 0.02));
    // free vertical band: drop wide UI rects (bars along the top or bottom) from the band
    var top = m, bot = H - m;
    // UI rects along the top or bottom edge (wide bars, or HUD boxes in the outer 22 %) shrink the band, with a gap
    ui.forEach(function (r) {
      var cy = r.y + r.h / 2;
      if (r.w < W * 0.45 && cy > H * 0.22 && cy < H * 0.78) return;
      if (cy < H / 2) top = Math.max(top, r.y + r.h + m); else bot = Math.min(bot, r.y - m);
    });
    if (bot - top < H * 0.45) { top = m; bot = H - m; }
    // boxes to avoid (the hero): when the band above or below them is still tall enough, keep the hall inside it
    var gapA = m * 1.5;
    avoid.forEach(function (r) {
      var nt = top, nb = bot;
      if (r.y + r.h / 2 > (top + bot) / 2) nb = Math.min(bot, r.y - gapA); else nt = Math.max(top, r.y + r.h + gapA);
      if (nb - nt >= Math.min(H * 0.42, 300)) { top = nt; bot = nb; }
    });
    var ph = Math.min(H * 0.74, bot - top, 640);
    var dh = ph * 0.58, dw = dh * 0.52, need = n * dw + (n + 1) * dw * 0.62;
    var pw = Math.min(W - 2 * m, Math.max(need, ph * 1.05));
    if (need > pw) { dw = Math.min(dw, pw / (n + (n + 1) * 0.36)); dh = dw / 0.52; ph = Math.min(ph, Math.max(dh / 0.58, Math.min(dh / 0.5, H * 0.74, bot - top))); }
    pw = Math.round(pw); ph = Math.round(ph);
    var best = null, cands = [];
    var xs = [Math.round((W - pw) / 2), m, W - m - pw], ys = [];
    for (var k = 0; k <= 6; k++) ys.push(Math.round(top + (bot - top - ph) * k / 6));
    var cy = Math.round((top + bot - ph) / 2);
    ys.forEach(function (y) { xs.forEach(function (x) { cands.push({ x: x, y: y }); }); });
    cands.forEach(function (c) {
      var r = { x: c.x, y: c.y, w: pw, h: ph }, cost = 0;
      ui.forEach(function (u) { cost += overlapArea(r, u) * 8; });
      avoid.forEach(function (u) { cost += overlapArea(r, u) * 1; });
      cost += Math.abs(c.y - cy) * 0.5 + Math.abs(c.x - (W - pw) / 2) * 0.5;
      if (!best || cost < best.cost - 1e-6) best = { cost: cost, r: r };
    });
    var P = best.r;
    var u = P.h / 100;
    dh = Math.min(dh, P.h * 0.86 - 29 * u - dw * 0.13); dw = Math.min(dw, dh * 0.52);
    dw = Math.round(dw); dh = Math.round(dh);
    var gap = (P.w - n * dw) / (n + 1);
    var floorY = P.y + Math.round(P.h * 0.86);
    var doors = [];
    for (var i = 0; i < n; i++) doors.push({ x: Math.round(P.x + gap + i * (dw + gap)), y: floorY - dh, w: dw, h: dh });
    return { panel: P, doors: doors, floorY: floorY, u: u, titleY: P.y + Math.round(P.h * 0.085), view: { w: W, h: H } };
  }

  /* ------------------------------------------------------------------ pixel look: palette pass (also public) */
  var PAL = ['#0e0a14', '#1e1626', '#2e2238', '#43324a', '#5c4a5e', '#7a6a78', '#9c8e96', '#c4b8b8', '#ece4d8', '#fff8ec',
    '#2a1a12', '#46281a', '#663a22', '#8a522c', '#b06e38', '#d09450', '#e8bc78',
    '#2c3040', '#404a5e', '#5a6680', '#7c8aa4', '#a8b4c8',
    '#5a1e1e', '#8a2626', '#b83a30', '#e05a40', '#ff8a5a',
    '#ff6a1a', '#ffa02a', '#ffd04a', '#fff08a',
    '#7a5a10', '#b08a1a', '#e0b830', '#ffe070',
    '#123a3a', '#1e5a5a', '#2e8484', '#58b0a8', '#9ae0d0',
    '#1a2a5a', '#2a4a9a', '#4a7ad0', '#7ab4f0', '#c0e8ff',
    '#3a1a4a', '#6a2a7a', '#a050b0', '#ff7aa8', '#ffb0c8',
    '#1e3a1a', '#2e6a2a', '#5aa040', '#9ad860'].map(function (h) { return [parseInt(h.substr(1, 2), 16), parseInt(h.substr(3, 2), 16), parseInt(h.substr(5, 2), 16)]; });
  var LUT = null;
  var BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
  function nearest(r, g, b) {
    var best = 0, bd = 1e9;
    for (var i = 0; i < PAL.length; i++) { var p = PAL[i], dr = r - p[0], dg = g - p[1], db = b - p[2], dd = dr * dr * 3 + dg * dg * 4 + db * db * 2; if (dd < bd) { bd = dd; best = i; } }
    return best;
  }
  function pixelize(c, x, y, w, h, o) {
    var outline = !(o && o.outline === false);
    if (w <= 0 || h <= 0) return;
    var q = c.getContext('2d'), im = q.getImageData(x, y, w, h), d = im.data, n = w * h, i, k;
    if (!LUT) { LUT = new Int16Array(32768); for (i = 0; i < 32768; i++) LUT[i] = -1; }
    var solid = new Uint8Array(n);
    for (k = 0; k < n; k++) {
      i = k * 4;
      var al = d[i + 3];
      if (al === 0) continue;
      var px = (x + (k % w)) & 3, py = (y + ((k / w) | 0)) & 3, th = 40 + BAYER[py * 4 + px] * 9;
      if (al < th) { d[i + 3] = 0; continue; }
      var r = d[i], g = d[i + 1], b = d[i + 2];
      // dithered quantisation between ramp steps
      var j = (BAYER[py * 4 + px] - 7.5) * 0.5;
      r = clamp(r + j, 0, 255); g = clamp(g + j, 0, 255); b = clamp(b + j, 0, 255);
      var key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3), pi = LUT[key];
      if (pi < 0) { pi = nearest(r, g, b); LUT[key] = pi; }
      var pc = PAL[pi]; d[i] = pc[0]; d[i + 1] = pc[1]; d[i + 2] = pc[2]; d[i + 3] = 255; solid[k] = 1;
    }
    for (k = 0; outline && k < n; k++) {
      if (solid[k]) continue;
      var xx = k % w, yy = (k / w) | 0;
      if ((xx > 0 && solid[k - 1]) || (xx < w - 1 && solid[k + 1]) || (yy > 0 && solid[k - w]) || (yy < h - 1 && solid[k + w])) {
        i = k * 4; d[i] = 14; d[i + 1] = 10; d[i + 2] = 20; d[i + 3] = 255;
      }
    }
    q.putImageData(im, x, y);
  }

  /* ------------------------------------------------------------------ the instance */
  function create(opt) {
    opt = opt || {};
    var P = Object.assign({}, DEFAULTS);
    setP(opt.params || {});
    function setP(p) { for (var k in p) if (p[k] !== undefined && Object.prototype.hasOwnProperty.call(DEFAULTS, k)) P[k] = p[k]; P.seed = num(P.seed, 1) >>> 0; P.speed = clamp(num(P.speed, 1), 0.25, 4); P.dim = clamp(num(P.dim, 0.6), 0, 0.9); P.hintMs = Math.max(500, num(P.hintMs, 3000)); }
    var view = { w: num(opt.view && opt.view.w, 256), h: num(opt.view && opt.view.h, 224) };
    var sets = (opt.sets && opt.sets.length ? opt.sets : SETS).map(normSet);
    var SK = null, API = root.GameDNA_Skin || null;
    if (opt.skin !== false && !opt.headless) { try { SK = API && API.resolve ? API.resolve(opt.skin) : null; } catch (e) { SK = null; } }
    var S = null, queue = [], opens = 0, clock = 0, drawnRects = [], lastL = null, setIx = 0, hover = -1;

    function dbg(e) { if (opt.debug) safe(opt.debug, [e]); }
    function look() { var l = P.look; if (l === 'hd' || l === 'pixel') return l; return view.h < 300 ? 'pixel' : 'hd'; }
    function findSet(which) {
      if (which && typeof which === 'object') return normSet(which, sets.length);
      if (which != null) { for (var i = 0; i < sets.length; i++) if (sets[i].id === String(which)) return sets[i]; }
      var s = sets[setIx % sets.length]; setIx++; return s;
    }
    function open(which, o) {
      var set = findSet(which);
      if (!set || !set.doors.length) return false;
      if (S) { queue.push([set, o]); dbg({ event: 'queued', set: set.id }); return true; }
      start(set, o || {});
      return true;
    }
    function start(set, o) {
      var ord = order(set, P.seed, opens, P.shuffle);
      opens++;
      S = { set: set, who: o.who != null ? o.who : null, order: ord, stage: 'enter', stageMs: 0, cursor: 0, opened: [], picks: [],
        outcomes: [], tries: 0, current: -1, fired: false, idleMs: 0, auto: !!P.autoplay, autoPlan: null, autoMs: 0, drawn: false,
        result: null, n: opens };
      // the cursor starts on the middle door (fair to every door)
      S.cursor = Math.floor((ord.length - 1) / 2);
      dbg({ event: 'open', set: set.id, order: ord.slice(), auto: S.auto, n: opens, doors: set.doors.map(function (d) { return d.id; }) });
    }
    function busy() { return !!S; }
    function stage(name) { S.stage = name; S.stageMs = 0; }
    function unopenedPositions() { var a = []; for (var p = 0; p < S.order.length; p++) if (S.opened.indexOf(S.order[p]) < 0) a.push(p); return a; }
    function moveCursor(dir) {
      var free = unopenedPositions(); if (!free.length) return;
      var i = free.indexOf(S.cursor);
      if (i < 0) { S.cursor = free[0]; return; }
      S.cursor = free[(i + dir + free.length) % free.length];
    }
    function choose(pos) {
      if (!S || S.stage !== 'choose') return false;
      pos = pos | 0;
      if (pos < 0 || pos >= S.order.length) return false;
      var di = S.order[pos];
      if (S.opened.indexOf(di) >= 0) return false;
      S.cursor = pos; S.current = pos; S.tries++; S.fired = false; S.picks.push(di); S.opened.push(di);
      stage('approach');
      dbg({ event: 'pick', set: S.set.id, door: S.set.doors[di].id, index: di, position: pos, tries: S.tries, auto: S.auto });
      return true;
    }
    function fireOutcome() {
      var di = S.order[S.current], d = S.set.doors[di];
      var o = { kind: d.outcome.kind, fx: d.outcome.fx, amount: d.outcome.amount, stat: d.outcome.stat, text: d.outcome.text, data: d.outcome.data };
      var info = { set: S.set.id, door: d.id, index: di, position: S.current, tries: S.tries, correct: d.correct, who: S.who, auto: S.auto };
      S.outcomes.push({ door: d.id, kind: o.kind, fx: o.fx, amount: o.amount });
      S.fired = true;
      dbg({ event: 'outcome', set: S.set.id, door: d.id, index: di, kind: o.kind, fx: o.fx, amount: o.amount, correct: d.correct });
      safe(opt.onOutcome, [o, info]);
    }
    function finish(correct) {
      var r = { set: S.set.id, correct: !!correct, tries: S.tries, picks: S.picks.slice(), doors: S.picks.map(function (i) { return S.set.doors[i].id; }),
        outcomes: S.outcomes.slice(), who: S.who, auto: S.auto };
      var drawn = S.drawn;
      S = null;
      dbg({ event: 'done', set: r.set, correct: r.correct, tries: r.tries, drawn: drawn });
      safe(opt.onDone, [r]);
      if (!S && queue.length) { var q = queue.shift(); start(q[0], q[1] || {}); }
    }
    function autoTarget() {
      var free = unopenedPositions(), set = S.set;
      var isC = function (p) { return set.doors[S.order[p]].correct; };
      var funny = free.filter(function (p) { return !isC(p) && set.doors[S.order[p]].outcome.kind === 'funny'; });
      var right = free.filter(isC), anyWrong = free.filter(function (p) { return !isC(p); });
      var mode = P.autoPick;
      if (mode === 'failFirst') return S.tries === 0 && funny.length && P.retry !== 'off' ? funny[0] : right.length ? right[0] : free[0];
      if (mode === 'first') return free[0];
      if (mode === 'random') { var r = rngOf(P.seed * 7 + S.n * 31 + S.tries)(); return free[Math.floor(r * free.length)]; }
      return right.length ? right[0] : anyWrong[0];
    }
    function update(dt) {
      dt = clamp(num(dt, 1000 / 60), 0, 250);
      clock += dt;
      if (!S) return;
      var d = dt * P.speed;
      S.stageMs += d;
      switch (S.stage) {
        case 'enter': if (S.stageMs >= T.enter) stage('choose'); break;
        case 'choose':
          S.idleMs += dt;
          if (S.auto || P.autoplay) {
            S.auto = true;
            S.autoMs += d;
            var tgt = autoTarget();
            if (S.autoMs >= T.autoDwell) {
              if (S.cursor !== tgt) { if (S.autoMs >= T.autoDwell + T.autoStep * 0.5) { moveCursor(tgt > S.cursor ? 1 : -1); S.autoMs = T.autoDwell - T.autoStep * 0.5; } }
              else if (S.autoMs >= T.autoDwell + T.autoStep) { S.autoMs = 0; choose(tgt); }
            }
          }
          break;
        case 'approach': if (S.stageMs >= T.approach) stage('open'); break;
        case 'open': if (S.stageMs >= T.open) stage('reveal'); break;
        case 'reveal':
          if (!S.fired && S.stageMs >= T.impact) fireOutcome();
          if (S.stageMs >= T.reveal) {
            var door = S.set.doors[S.order[S.current]];
            if (door.correct) stage('win');
            else if (P.retry === 'off' || !unopenedPositions().length) stage('lose');
            else stage('shut');
          }
          break;
        case 'shut':
          if (S.stageMs >= T.shut) {
            var free = unopenedPositions();
            // the cursor moves to the nearest door still closed, so pressing confirm again tries another door
            var best = free[0]; free.forEach(function (p) { if (Math.abs(p - S.current) < Math.abs(best - S.current)) best = p; });
            S.cursor = best; S.current = -1; S.idleMs = 0; S.autoMs = 0; stage('choose');
          }
          break;
        case 'win': if (S.stageMs >= T.win) { S.result = true; stage('exit'); } break;
        case 'lose': if (S.stageMs >= T.lose) { S.result = false; stage('exit'); } break;
        case 'exit': if (S.stageMs >= T.exit) finish(S.result); break;
      }
    }
    var KEYMAP = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'left', ArrowDown: 'right', a: 'left', d: 'right', A: 'left', D: 'right',
      KeyA: 'left', KeyD: 'right', z: 'confirm', Z: 'confirm', KeyZ: 'confirm', Enter: 'confirm', ' ': 'confirm', Space: 'confirm',
      left: 'left', right: 'right', up: 'left', down: 'right', confirm: 'confirm', ok: 'confirm', enter: 'confirm', select: 'confirm', a_button: 'confirm' };
    function key(e, down) {
      if (!S) return false;
      var name = null;
      if (typeof e === 'string') name = KEYMAP[e] || null;
      else if (e) { if (e.type === 'keyup' || down === false) return true; if (e.repeat) return true; name = KEYMAP[e.key] || KEYMAP[e.code] || null; }
      if (!name) return true;           // busy: the world is paused, every key belongs to the choice
      S.idleMs = 0;
      if (S.stage !== 'choose') return true;
      if (S.auto && !P.autoplay) S.auto = false;
      if (S.auto) { S.auto = false; }   // a real key takes over from the autoplayer
      if (name === 'left') moveCursor(-1);
      else if (name === 'right') moveCursor(1);
      else if (name === 'confirm') choose(S.cursor);
      return true;
    }
    function doorAt(x, y) {
      if (!lastL || !S) return -1;
      for (var p = 0; p < lastL.doors.length; p++) {
        var r = lastL.doors[p], pad = r.w * 0.12;
        if (x >= r.x - pad && x <= r.x + r.w + pad && y >= r.y - r.h * 0.18 && y <= r.y + r.h + pad) return p;
      }
      return -1;
    }
    function tap(x, y) {
      if (!S) return false;
      S.idleMs = 0;
      if (S.stage !== 'choose') return true;
      var p = doorAt(num(x, -1), num(y, -1));
      if (p >= 0 && S.opened.indexOf(S.order[p]) < 0) { S.auto = false; choose(p); }
      return true;
    }
    function point(x, y) { if (!S || S.stage !== 'choose') return false; var p = doorAt(num(x, -1), num(y, -1)); if (p >= 0 && S.opened.indexOf(S.order[p]) < 0 && p !== S.cursor) { S.cursor = p; } hover = p; return p >= 0; }
    function clear() { S = null; queue = []; drawnRects = []; }
    function state() {
      if (!S) return { stage: 'idle', busy: false, clock: clock, queued: queue.length, opens: opens };
      return { stage: S.stage, busy: true, set: S.set.id, title: S.set.title, order: S.order.slice(), cursor: S.cursor, current: S.current,
        opened: S.opened.slice(), picks: S.picks.slice(), tries: S.tries, stageMs: Math.round(S.stageMs), idleMs: Math.round(S.idleMs),
        auto: S.auto, hint: hintOn(), clock: clock, look: look(), queued: queue.length, opens: opens,
        doors: S.order.map(function (di) { var d = S.set.doors[di]; return { id: d.id, look: d.look, open: S.opened.indexOf(di) >= 0, correct: S.opened.indexOf(di) >= 0 ? d.correct : undefined }; }) };
    }
    function hintOn() { return !!S && S.stage === 'choose' && (S.idleMs >= P.hintMs || (S.auto && S.autoMs > 200)); }
    function uiList() { var a = safe(opt.uiRects) || []; return Array.isArray(a) ? a : []; }
    function avoidList() { var a = safe(opt.avoid) || []; return Array.isArray(a) ? a : []; }

    /* ---------------- drawing ---------------- */
    function draw(ctx) {
      drawnRects = [];
      if (!S || !ctx || opt.headless) return;
      S.drawn = true;
      try { render(ctx); } catch (e) { if (!draw.warned) { draw.warned = true; dbg({ event: 'error', where: 'draw', msg: String(e && e.message) }); } }
    }
    function render(ctx) {
      var L = layout(view, S.order.length, uiList(), avoidList()); lastL = L;
      var lk = look(), u = L.u, Pn = L.panel;
      var a = S.stage === 'enter' ? ease(S.stageMs / T.enter) : S.stage === 'exit' ? 1 - ease(S.stageMs / T.exit) : 1;
      // dim the world
      ctx.save();
      ctx.globalAlpha = 1;
      ctx.fillStyle = 'rgba(8,6,16,' + (P.dim * a).toFixed(3) + ')';
      ctx.fillRect(0, 0, view.w, view.h);
      ctx.restore();
      var rise = (1 - a) * 18 * u;
      if (lk === 'pixel') {
        var pad = Math.ceil(6 * u) + 2, rx = Math.max(0, Math.floor(Pn.x - pad)), ry = Math.max(0, Math.floor(Pn.y - pad - 14 * u)),
          rw = Math.min(view.w, Math.ceil(Pn.x + Pn.w + pad)) - rx, rh = Math.min(view.h, Math.ceil(Pn.y + Pn.h + pad + 4)) - ry;
        var c = scratch(view.w, view.h), q = c.getContext('2d');
        q.setTransform(1, 0, 0, 1, 0, 0); q.globalAlpha = 1; q.globalCompositeOperation = 'source-over'; q.clearRect(0, 0, c.width, c.height);
        q.imageSmoothingEnabled = true;
        q.save(); q.translate(0, Math.round(rise)); paintHall(q, L, lk); q.restore();
        pixelize(c, rx, ry, rw, rh);
        ctx.save(); ctx.globalAlpha = a; ctx.imageSmoothingEnabled = false;
        ctx.drawImage(c, rx, ry, rw, rh, rx, ry, rw, rh);
        ctx.restore();
        ctx.save(); ctx.globalAlpha = a; ctx.translate(0, Math.round(rise)); paintText(ctx, L, lk); ctx.restore();
      } else {
        ctx.save(); ctx.globalAlpha = a; ctx.translate(0, rise);
        paintHall(ctx, L, lk);
        paintText(ctx, L, lk);
        ctx.restore();
      }
      drawnRects.push({ kind: 'panel', x: Pn.x, y: Pn.y, w: Pn.w, h: Pn.h });
      L.doors.forEach(function (r, p) { drawnRects.push({ kind: 'door', position: p, door: S.set.doors[S.order[p]].id, x: r.x, y: r.y, w: r.w, h: r.h }); });
    }

    // ---- pixel post-process: alpha threshold with ordered dither, nearest palette colour, 1 px outline
    var SCR = null;
    function scratch(w, h) {
      if (!SCR) SCR = (root.document && root.document.createElement) ? root.document.createElement('canvas') : null;
      if (!SCR) return null;
      if (SCR.width !== w) SCR.width = w; if (SCR.height !== h) SCR.height = h;
      return SCR;
    }
    // ---- the hall: wall, floor, lanterns, door frames, doors, outcomes, plates
    function paintHall(g, L, lk) {
      var Pn = L.panel, u = L.u, t = clock;
      g.save();
      roundRect(g, Pn.x, Pn.y, Pn.w, Pn.h, 6 * u);
      g.clip();
      // wall
      var wg = g.createLinearGradient(0, Pn.y, 0, L.floorY);
      wg.addColorStop(0, '#2a2236'); wg.addColorStop(0.55, '#3c3046'); wg.addColorStop(1, '#4a3a4c');
      g.fillStyle = wg; g.fillRect(Pn.x, Pn.y, Pn.w, L.floorY - Pn.y);
      // stone blocks
      var bh = 9 * u, bw = 22 * u, row = 0;
      for (var by = L.floorY - bh; by > Pn.y - bh; by -= bh, row++) {
        var off = (row % 2) * bw / 2;
        for (var bx = Pn.x - off; bx < Pn.x + Pn.w; bx += bw) {
          var shade = (hash(Math.round(bx / u) * 7 + row * 131) % 9) / 100;
          g.fillStyle = 'rgba(' + (88 + shade * 300 | 0) + ',' + (74 + shade * 260 | 0) + ',' + (98 + shade * 200 | 0) + ',0.38)';
          g.fillRect(bx + 0.6 * u, by + 0.6 * u, bw - 1.2 * u, bh - 1.2 * u);
          g.fillStyle = 'rgba(255,240,220,0.07)'; g.fillRect(bx + 0.6 * u, by + 0.6 * u, bw - 1.2 * u, Math.max(1, 1.1 * u));
          g.fillStyle = 'rgba(10,6,16,0.28)'; g.fillRect(bx + 0.6 * u, by + bh - 1.6 * u, bw - 1.2 * u, Math.max(1, u));
        }
      }
      // floor
      var fg = g.createLinearGradient(0, L.floorY, 0, Pn.y + Pn.h);
      fg.addColorStop(0, '#5a4636'); fg.addColorStop(1, '#2e2018');
      g.fillStyle = fg; g.fillRect(Pn.x, L.floorY, Pn.w, Pn.y + Pn.h - L.floorY);
      g.fillStyle = 'rgba(255,220,170,0.16)'; g.fillRect(Pn.x, L.floorY, Pn.w, Math.max(1, 1.2 * u));
      for (var fx = Pn.x + 10 * u; fx < Pn.x + Pn.w; fx += 26 * u) { g.fillStyle = 'rgba(10,6,12,0.35)'; g.fillRect(fx, L.floorY + 2 * u, Math.max(1, 0.8 * u), Pn.y + Pn.h - L.floorY); }
      g.fillStyle = 'rgba(10,6,12,0.3)'; g.fillRect(Pn.x, L.floorY + (Pn.y + Pn.h - L.floorY) * 0.55, Pn.w, Math.max(1, 0.8 * u));
      // lantern sconces between doors and at the ends
      var D = L.doors, lx = [];
      lx.push((Pn.x + D[0].x) / 2);
      for (var i = 0; i < D.length - 1; i++) lx.push((D[i].x + D[i].w + D[i + 1].x) / 2);
      lx.push((D[D.length - 1].x + D[D.length - 1].w + Pn.x + Pn.w) / 2);
      var gapIn = D.length > 1 ? D[1].x - (D[0].x + D[0].w) - 2 * D[0].w * 0.13 : 99 * u, gapEnd = D[0].x - Pn.x - D[0].w * 0.13, gapEnd2 = Pn.x + Pn.w - (D[D.length - 1].x + D[D.length - 1].w) - D[0].w * 0.13;
      lx.forEach(function (x, j) {
        var room = j === 0 ? gapEnd : j === lx.length - 1 ? gapEnd2 : gapIn, f = clamp(room / (9 * u), 0, 1);
        if (f < 0.55) return;
        g.save(); g.translate(x, D[0].y + D[0].h * 0.28); g.scale(f, f); lantern(g, 0, 0, u, t + j * 377); g.restore();
      });
      // doors
      for (var p = 0; p < D.length; p++) doorSlot(g, L, p, lk);
      // vignette
      var vg = g.createRadialGradient(Pn.x + Pn.w / 2, Pn.y + Pn.h * 0.55, Pn.h * 0.3, Pn.x + Pn.w / 2, Pn.y + Pn.h * 0.55, Pn.w * 0.62);
      vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(6,4,12,0.5)');
      g.fillStyle = vg; g.fillRect(Pn.x, Pn.y, Pn.w, Pn.h);
      g.restore();
      // frame of the panel
      g.save();
      g.lineWidth = Math.max(1, 2.2 * u); g.strokeStyle = '#1a1220'; roundRect(g, Pn.x, Pn.y, Pn.w, Pn.h, 6 * u); g.stroke();
      g.lineWidth = Math.max(1, 1 * u); g.strokeStyle = 'rgba(232,188,120,0.55)'; roundRect(g, Pn.x + 2 * u, Pn.y + 2 * u, Pn.w - 4 * u, Pn.h - 4 * u, 4.5 * u); g.stroke();
      g.restore();
      // title ribbon
      if (P.title !== 'off') ribbon(g, Pn.x + Pn.w / 2, L.titleY, Math.min(Pn.w * 0.62, 120 * u), u, '#8a2626', '#5a1e1e');
      // outcome plate and hand (painted part)
      if (platePos() >= 0) plateShape(g, L, platePos());
      if (hintOn()) hand(g, L);
    }
    function lastOpenPos() { return S.order.indexOf(S.picks[S.picks.length - 1]); }
    function roundRect(g, x, y, w, h, r) {
      r = Math.min(r, w / 2, h / 2);
      g.beginPath(); g.moveTo(x + r, y); g.lineTo(x + w - r, y); g.quadraticCurveTo(x + w, y, x + w, y + r); g.lineTo(x + w, y + h - r);
      g.quadraticCurveTo(x + w, y + h, x + w - r, y + h); g.lineTo(x + r, y + h); g.quadraticCurveTo(x, y + h, x, y + h - r); g.lineTo(x, y + r);
      g.quadraticCurveTo(x, y, x + r, y); g.closePath();
    }
    function lantern(g, x, y, u, t) {
      // a brass wall lantern on a curled iron bracket: warm glow on the wall, a flame behind four glass panes
      var fl = 1 + Math.sin(t / 97) * 0.07 + Math.sin(t / 41 + 1.3) * 0.05;
      var rg = g.createRadialGradient(x, y, 0, x, y, 30 * u * fl);
      rg.addColorStop(0, 'rgba(255,200,120,0.42)'); rg.addColorStop(0.4, 'rgba(255,150,70,0.16)'); rg.addColorStop(1, 'rgba(255,120,60,0)');
      g.fillStyle = rg; g.beginPath(); g.arc(x, y, 30 * u * fl, 0, Math.PI * 2); g.fill();
      // bracket: wall plate and a curl
      g.strokeStyle = INK; g.lineWidth = Math.max(1, 1.3 * u); g.lineCap = 'round';
      g.beginPath(); g.moveTo(x, y + 5.5 * u); g.lineTo(x, y + 9 * u); g.quadraticCurveTo(x - 3.2 * u, y + 9.5 * u, x - 2.6 * u, y + 7 * u); g.stroke();
      g.lineCap = 'butt';
      shaded(g, function () { roundRect(g, x - 1.6 * u, y + 8.4 * u, 3.2 * u, 3 * u, 0.6 * u); }, x - 1.6 * u, 0, x + 1.6 * u, 0, '#8a7c90', '#4a4058', '#2a2236', Math.max(1, 0.5 * u));
      // cage and glass
      shaded(g, function () { roundRect(g, x - 3.3 * u, y - 4.4 * u, 6.6 * u, 9.6 * u, 1.4 * u); }, x - 3.3 * u, 0, x + 3.3 * u, 0, '#6a4a2a', '#3a2418', '#1e140e', Math.max(1, 0.6 * u));
      var lg = g.createRadialGradient(x, y + 1.2 * u, 0, x, y + 1.2 * u, 4.4 * u);
      lg.addColorStop(0, '#fff6c8'); lg.addColorStop(0.45, '#ffc060'); lg.addColorStop(1, '#c86a28');
      g.fillStyle = lg; roundRect(g, x - 2.4 * u, y - 3.3 * u, 4.8 * u, 7.6 * u, 0.8 * u); g.fill();
      // the flame
      var fh = 3 * u * (0.9 + 0.1 * Math.sin(t / 53));
      g.fillStyle = '#fffbe8'; g.beginPath(); g.moveTo(x - 0.9 * u, y + 2.6 * u); g.quadraticCurveTo(x - 0.9 * u, y + 2.6 * u - fh * 0.6, x + 0.1 * u * Math.sin(t / 70), y + 2.6 * u - fh); g.quadraticCurveTo(x + 0.9 * u, y + 2.6 * u - fh * 0.6, x + 0.9 * u, y + 2.6 * u); g.closePath(); g.fill();
      g.fillStyle = INK; g.fillRect(x - 0.35 * u, y - 3.3 * u, 0.7 * u, 7.6 * u); g.fillRect(x - 2.4 * u, y + 0.4 * u, 4.8 * u, 0.6 * u);
      g.fillStyle = 'rgba(255,255,255,0.55)'; g.fillRect(x - 2 * u, y - 2.8 * u, Math.max(1, 0.5 * u), 2.4 * u);
      // brass cap and ring
      shaded(g, function () { g.beginPath(); g.moveTo(x - 4.2 * u, y - 4.2 * u); g.lineTo(x + 4.2 * u, y - 4.2 * u); g.lineTo(x + 2 * u, y - 6.8 * u); g.lineTo(x - 2 * u, y - 6.8 * u); g.closePath(); }, x - 4 * u, 0, x + 4 * u, 0, '#fff08a', '#d0a040', '#7a5a10', Math.max(1, 0.6 * u));
      g.strokeStyle = '#b08a1a'; g.lineWidth = Math.max(1, 0.7 * u); g.beginPath(); g.arc(x, y - 8 * u, 1.3 * u, 0, Math.PI * 2); g.stroke();
      shaded(g, function () { roundRect(g, x - 3.6 * u, y + 5 * u, 7.2 * u, 1.6 * u, 0.5 * u); }, x - 3.6 * u, 0, x + 3.6 * u, 0, '#fff08a', '#d0a040', '#7a5a10', Math.max(1, 0.5 * u));
    }
    function ribbon(g, cx, cy, w, u, c1, c2) {
      var h = 11 * u, tail = 7 * u;
      g.fillStyle = c2;
      g.beginPath(); g.moveTo(cx - w / 2 - tail, cy - h * 0.35); g.lineTo(cx - w / 2 + 2 * u, cy - h * 0.35); g.lineTo(cx - w / 2 + 2 * u, cy + h * 0.65); g.lineTo(cx - w / 2 - tail, cy + h * 0.65); g.lineTo(cx - w / 2 - tail + 3 * u, cy + h * 0.15); g.closePath(); g.fill();
      g.beginPath(); g.moveTo(cx + w / 2 + tail, cy - h * 0.35); g.lineTo(cx + w / 2 - 2 * u, cy - h * 0.35); g.lineTo(cx + w / 2 - 2 * u, cy + h * 0.65); g.lineTo(cx + w / 2 + tail, cy + h * 0.65); g.lineTo(cx + w / 2 + tail - 3 * u, cy + h * 0.15); g.closePath(); g.fill();
      var rg = g.createLinearGradient(0, cy - h / 2, 0, cy + h / 2);
      rg.addColorStop(0, '#c8443a'); rg.addColorStop(0.5, c1); rg.addColorStop(1, '#6a1e1e');
      g.fillStyle = rg; roundRect(g, cx - w / 2, cy - h / 2, w, h, 1.5 * u); g.fill();
      g.fillStyle = 'rgba(255,220,180,0.35)'; g.fillRect(cx - w / 2 + 2 * u, cy - h / 2 + 1 * u, w - 4 * u, Math.max(1, 0.8 * u));
      g.strokeStyle = '#e8bc78'; g.lineWidth = Math.max(1, 0.7 * u); roundRect(g, cx - w / 2 + 1.5 * u, cy - h / 2 + 1.5 * u, w - 3 * u, h - 3 * u, 1 * u); g.stroke();
    }
    function doorState(p) {
      var di = S.order[p], opened = S.opened.indexOf(di) >= 0, cur = p === S.current, d = S.set.doors[di];
      var open = 0, boarded = 0, glow = 0;
      if (opened && !cur) { open = d.correct ? 1 : 0; boarded = d.correct ? 0 : 1; }
      if (cur) {
        if (S.stage === 'approach') open = 0;
        else if (S.stage === 'open') open = outBack(S.stageMs / T.open) ;
        else if (S.stage === 'reveal' || S.stage === 'win' || S.stage === 'lose' || S.stage === 'exit') open = 1;
        else if (S.stage === 'shut') { var k = S.stageMs / T.shut; open = 1 - ease(k / 0.45); boarded = k > 0.45 ? ease((k - 0.45) / 0.4) : 0; }
      }
      if (S.stage === 'exit' || S.stage === 'win' || S.stage === 'lose') { if (cur || (opened && S.picks[S.picks.length - 1] === di)) open = 1; }
      var sel = S.stage === 'choose' && p === S.cursor && !opened;
      if (sel) glow = 1;
      if (cur && S.stage === 'approach') glow = 1;
      return { di: di, d: d, opened: opened, cur: cur || (S.current < 0 && S.picks[S.picks.length - 1] === di && (S.stage === 'win' || S.stage === 'lose' || S.stage === 'exit')), open: clamp(open, 0, 1.12), boarded: boarded, glow: glow, sel: sel };
    }
    function doorSlot(g, L, p, lk) {
      var r = L.doors[p], u = L.u, st = doorState(p), t = clock;
      var pop = 0;
      if (st.sel) pop = 0.5 + 0.5 * Math.sin(t / 180);
      if (S.current === p && S.stage === 'approach') pop = 1 + Math.sin(S.stageMs / T.approach * Math.PI) * 0.6;
      var lift = (st.sel ? 1.5 * u * (0.5 + 0.5 * Math.sin(t / 220)) : 0);
      var x = r.x, y = r.y - lift, w = r.w, h = r.h;
      var archH = w * 0.5, fw = Math.max(2, w * 0.13);
      // floor shadow + light pool in front of an open door
      var F = FX[st.d.outcome.fx] || FX.closet;
      if (st.open > 0.05) {
        var pg = g.createRadialGradient(x + w / 2, L.floorY + 3 * u, 0, x + w / 2, L.floorY + 3 * u, w * 0.95);
        pg.addColorStop(0, hexA(F.light, 0.5 * Math.min(1, st.open))); pg.addColorStop(1, hexA(F.light, 0));
        g.fillStyle = pg; g.fillRect(x - w, L.floorY - 2 * u, w * 3, w);
      }
      // glow of the selected door
      if (st.glow) {
        g.save(); g.shadowColor = 'rgba(255,214,120,' + (0.55 + 0.35 * pop) + ')'; g.shadowBlur = (lk === 'pixel' ? 4 : 14) * u;
        g.fillStyle = 'rgba(255,214,120,' + (0.35 + 0.3 * pop) + ')'; archPath(g, x - fw * 1.6, y - fw * 1.6, w + fw * 3.2, h + fw * 1.6, archH + fw * 1.6); g.fill(); g.restore();
      }
      // stone arch frame
      var sg = g.createLinearGradient(x - fw, 0, x + w + fw, 0);
      sg.addColorStop(0, '#5a5068'); sg.addColorStop(0.5, '#8a7c90'); sg.addColorStop(1, '#4a4058');
      g.fillStyle = sg; archPath(g, x - fw, y - fw, w + fw * 2, h + fw, archH + fw); g.fill();
      // voussoir joints
      g.strokeStyle = 'rgba(20,14,26,0.55)'; g.lineWidth = Math.max(1, 0.7 * u);
      var cx = x + w / 2, cyA = y + archH;
      for (var k = 1; k < 8; k++) {
        var ang = Math.PI + k * Math.PI / 8, r1 = archH, r2 = archH + fw;
        g.beginPath(); g.moveTo(cx + Math.cos(ang) * r1 * (w / 2) / archH, cyA + Math.sin(ang) * r1); g.lineTo(cx + Math.cos(ang) * r2 * (w / 2 + fw) / r2, cyA + Math.sin(ang) * r2); g.stroke();
      }
      for (var jy = cyA + fw * 1.6; jy < y + h; jy += fw * 1.8) { g.beginPath(); g.moveTo(x - fw, jy); g.lineTo(x, jy); g.moveTo(x + w, jy + fw * 0.9); g.lineTo(x + w + fw, jy + fw * 0.9); g.stroke(); }
      // keystone
      g.fillStyle = '#9a8ca0'; g.beginPath(); g.moveTo(cx - fw * 0.8, y - fw * 1.05); g.lineTo(cx + fw * 0.8, y - fw * 1.05); g.lineTo(cx + fw * 0.55, y + fw * 0.25); g.lineTo(cx - fw * 0.55, y + fw * 0.25); g.closePath(); g.fill();
      g.fillStyle = 'rgba(255,240,220,0.25)'; g.fillRect(cx - fw * 0.7, y - fw * 1.0, fw * 1.4, Math.max(1, 0.6 * u));
      // the doorway: dark void, or the outcome's light behind an open leaf
      var vg = g.createLinearGradient(0, y, 0, y + h);
      vg.addColorStop(0, '#0c0810'); vg.addColorStop(1, '#1c1420');
      g.fillStyle = vg; archPath(g, x, y, w, h, archH); g.fill();
      if (st.open > 0.02) {
        g.save(); archPath(g, x, y, w, h, archH); g.clip();
        doorwayLight(g, x, y, w, h, F, st, u);
        g.restore();
      }
      // outcome art (behind the leaf for the part inside the doorway, the rest spills out over it)
      if (st.open > 0.02 && st.cur) outcomeArt(g, L, p, x, y, w, h, st, u, 'inside');
      // the leaf
      if (st.open < 1) leaf(g, st.d.look, x, y, w, h, archH, u, st.open);
      else { // thin leaf edge swung inward
        g.fillStyle = 'rgba(20,12,16,0.85)'; g.fillRect(x, y + archH * 0.5, Math.max(1, w * 0.08), h - archH * 0.5);
      }
      if (st.boarded > 0) boards(g, x, y, w, h, archH, u, st.boarded);
      // number plate on the keystone line
      if (P.labels !== 'none' && platePos() !== p) plaqueShape(g, cx, y - fw - 5.5 * u, u, st.sel);
      if (st.open > 0.02 && st.cur) outcomeArt(g, L, p, x, y, w, h, st, u, 'front');
    }
    function hexA(hex, a) { var r = parseInt(hex.substr(1, 2), 16), g = parseInt(hex.substr(3, 2), 16), b = parseInt(hex.substr(5, 2), 16); return 'rgba(' + r + ',' + g + ',' + b + ',' + clamp(a, 0, 1).toFixed(3) + ')'; }
    function archPath(g, x, y, w, h, ah) {
      g.beginPath(); g.moveTo(x, y + h); g.lineTo(x, y + ah);
      g.ellipse(x + w / 2, y + ah, w / 2, ah, 0, Math.PI, Math.PI * 2);
      g.lineTo(x + w, y + h); g.closePath();
    }
    function doorwayLight(g, x, y, w, h, F, st, u) {
      var kind = F.kind, k = Math.min(1, st.open);
      var lg = g.createRadialGradient(x + w / 2, y + h * 0.62, 0, x + w / 2, y + h * 0.62, h * 0.75);
      var core = kind === 'reward' ? '#fff3c2' : kind === 'trap' ? '#3a1210' : '#2a2a3a';
      lg.addColorStop(0, hexA(F.light, 0.95 * k)); lg.addColorStop(0.45, hexA(core, 0.55 * k)); lg.addColorStop(1, 'rgba(12,8,16,0)');
      g.fillStyle = lg; g.fillRect(x, y, w, h);
      // back room: floor line in perspective
      g.fillStyle = hexA(kind === 'reward' ? '#e8bc78' : '#5a4a5a', 0.45 * k);
      g.beginPath(); g.moveTo(x, y + h); g.lineTo(x + w * 0.22, y + h * 0.74); g.lineTo(x + w * 0.78, y + h * 0.74); g.lineTo(x + w, y + h); g.closePath(); g.fill();
    }
    function leaf(g, look, x, y, w, h, ah, u, open) {
      // open = 0 closed .. 1 swung away; the leaf turns on its left hinge (drawn as a horizontal squeeze with shading)
      var sx = 1 - clamp(open, 0, 1) * 0.9;
      g.save();
      archPath(g, x, y, w, h, ah); g.clip();
      g.translate(x, 0); g.scale(sx, 1); g.translate(-x, 0);
      var C = { oak: ['#7a4a26', '#a8693a', '#5a321a'], iron: ['#3e4454', '#646e84', '#262a36'], crimson: ['#8a2626', '#c0443a', '#5a161a'], sea: ['#1e5a5a', '#3a8a84', '#123a3a'] }[look] || ['#7a4a26', '#a8693a', '#5a321a'];
      var lg = g.createLinearGradient(x, 0, x + w, 0);
      lg.addColorStop(0, C[2]); lg.addColorStop(0.35, C[1]); lg.addColorStop(1, C[0]);
      g.fillStyle = lg; g.fillRect(x, y, w, h);
      if (look === 'oak') {
        var planks = 4, pw = w / planks;
        for (var i = 1; i < planks; i++) { g.fillStyle = 'rgba(30,14,6,0.6)'; g.fillRect(x + i * pw - 0.5 * u, y, Math.max(1, 0.9 * u), h); }
        for (var j = 0; j < planks; j++) { g.fillStyle = 'rgba(255,220,170,0.12)'; g.fillRect(x + j * pw + 1.2 * u, y + ah * 0.4, Math.max(1, 0.6 * u), h); }
        // grain
        g.strokeStyle = 'rgba(40,20,8,0.35)'; g.lineWidth = Math.max(0.6, 0.5 * u);
        for (var gx = 0; gx < planks; gx++) { var px = x + gx * pw + pw * 0.55; g.beginPath(); g.moveTo(px, y + h * 0.3); g.quadraticCurveTo(px + pw * 0.2, y + h * 0.55, px - pw * 0.05, y + h * 0.9); g.stroke(); }
        bands(g, x, y, w, h, u, '#2a2a30', '#8a8e9a');
        ring(g, x + w * 0.78, y + h * 0.6, u, '#c8a050');
      } else if (look === 'iron') {
        g.fillStyle = 'rgba(255,255,255,0.08)'; g.fillRect(x + w * 0.06, y + ah * 0.5, w * 0.06, h);
        for (var sy = y + ah * 0.75; sy < y + h - 3 * u; sy += 8 * u) for (var sx2 = x + w * 0.18; sx2 < x + w * 0.9; sx2 += w * 0.22) stud(g, sx2, sy, u);
        g.fillStyle = 'rgba(140,70,40,0.35)'; g.fillRect(x + w * 0.1, y + h * 0.82, w * 0.3, h * 0.04); g.fillRect(x + w * 0.6, y + h * 0.4, w * 0.18, h * 0.03);
        g.fillStyle = '#1a1c24'; g.fillRect(x + w * 0.42, y + h * 0.55, w * 0.16, h * 0.09);
        g.fillStyle = '#c8a050'; g.fillRect(x + w * 0.47, y + h * 0.575, w * 0.06, h * 0.045);
      } else if (look === 'crimson') {
        g.strokeStyle = '#e8bc78'; g.lineWidth = Math.max(1, 0.9 * u);
        roundRect(g, x + w * 0.16, y + ah * 0.55, w * 0.68, h * 0.34, 2 * u); g.stroke();
        roundRect(g, x + w * 0.16, y + h * 0.6, w * 0.68, h * 0.3, 2 * u); g.stroke();
        g.fillStyle = 'rgba(255,200,160,0.12)'; g.fillRect(x + w * 0.2, y + ah * 0.6, w * 0.6, h * 0.05);
        // round window with a warm pane
        var wx = x + w / 2, wy = y + ah * 0.55;
        g.fillStyle = '#e8bc78'; g.beginPath(); g.arc(wx, wy, w * 0.15, 0, Math.PI * 2); g.fill();
        var wg = g.createRadialGradient(wx - w * 0.04, wy - w * 0.04, 0, wx, wy, w * 0.12);
        wg.addColorStop(0, '#5a3a5a'); wg.addColorStop(1, '#1e1226');
        g.fillStyle = wg; g.beginPath(); g.arc(wx, wy, w * 0.115, 0, Math.PI * 2); g.fill();
        g.fillStyle = '#e8bc78'; g.fillRect(wx - 0.4 * u, wy - w * 0.115, 0.8 * u, w * 0.23); g.fillRect(wx - w * 0.115, wy - 0.4 * u, w * 0.23, 0.8 * u);
        ring(g, x + w * 0.8, y + h * 0.62, u, '#e8c060');
      } else { // sea
        for (var b = 0; b < 3; b++) { g.fillStyle = 'rgba(160,230,220,0.18)'; g.fillRect(x, y + ah + b * h * 0.22 + h * 0.08, w, Math.max(1, 0.8 * u)); }
        g.strokeStyle = 'rgba(10,30,30,0.6)'; g.lineWidth = Math.max(1, 0.8 * u);
        g.beginPath(); g.moveTo(x + w / 2, y); g.lineTo(x + w / 2, y + h); g.stroke();
        // shell emblem
        var ex = x + w / 2, ey = y + h * 0.42, er = w * 0.14;
        g.fillStyle = '#e8d8b0'; g.beginPath(); g.moveTo(ex, ey + er); g.arc(ex, ey + er * 0.2, er, Math.PI * 1.05, Math.PI * 1.95); g.closePath(); g.fill();
        g.strokeStyle = '#9a7a50'; g.lineWidth = Math.max(0.6, 0.5 * u);
        for (var s = -2; s <= 2; s++) { g.beginPath(); g.moveTo(ex, ey + er); g.lineTo(ex + s * er * 0.42, ey - er * 0.6); g.stroke(); }
        ring(g, x + w * 0.38, y + h * 0.62, u, '#d8c090'); ring(g, x + w * 0.62, y + h * 0.62, u, '#d8c090');
      }
      // shading when swinging away
      if (open > 0) { g.fillStyle = 'rgba(8,4,12,' + (0.55 * clamp(open, 0, 1)).toFixed(3) + ')'; g.fillRect(x, y, w, h); }
      // top light from the lanterns, bottom darkening
      var sh = g.createLinearGradient(0, y, 0, y + h);
      sh.addColorStop(0, 'rgba(255,220,170,0.12)'); sh.addColorStop(0.6, 'rgba(0,0,0,0)'); sh.addColorStop(1, 'rgba(10,6,12,0.35)');
      g.fillStyle = sh; g.fillRect(x, y, w, h);
      g.restore();
      // threshold step
      g.fillStyle = '#6a5c70'; g.fillRect(x - w * 0.06, y + h - 1.6 * u, w * 1.12, 2.2 * u);
      g.fillStyle = 'rgba(255,240,220,0.2)'; g.fillRect(x - w * 0.06, y + h - 1.6 * u, w * 1.12, Math.max(1, 0.5 * u));
    }
    function bands(g, x, y, w, h, u, c, hi) {
      [0.42, 0.78].forEach(function (f) {
        var by = y + h * f;
        g.fillStyle = c; g.fillRect(x, by, w * 0.86, 3 * u);
        g.fillStyle = hi; g.fillRect(x, by, w * 0.86, Math.max(1, 0.6 * u));
        for (var k = 0; k < 3; k++) stud(g, x + w * (0.12 + k * 0.26), by + 1.5 * u, u * 0.8);
      });
    }
    function stud(g, x, y, u) {
      g.fillStyle = '#1a1c22'; g.beginPath(); g.arc(x, y + 0.3 * u, 1.3 * u, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#9aa2b4'; g.beginPath(); g.arc(x - 0.2 * u, y - 0.1 * u, 1 * u, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#e8ecf4'; g.fillRect(x - 0.6 * u, y - 0.6 * u, Math.max(1, 0.5 * u), Math.max(1, 0.5 * u));
    }
    function ring(g, x, y, u, col) {
      g.strokeStyle = '#1a1210'; g.lineWidth = Math.max(1, 1.4 * u); g.beginPath(); g.arc(x, y + 2.4 * u, 2.4 * u, 0, Math.PI * 2); g.stroke();
      g.strokeStyle = col; g.lineWidth = Math.max(1, 0.8 * u); g.beginPath(); g.arc(x, y + 2.4 * u, 2.4 * u, 0, Math.PI * 2); g.stroke();
      g.fillStyle = col; g.beginPath(); g.arc(x, y, 1 * u, 0, Math.PI * 2); g.fill();
    }
    function boards(g, x, y, w, h, ah, u, k) {
      var drop = (1 - k) * h * 0.4, al = clamp(k * 1.4, 0, 1);
      g.save(); g.globalAlpha *= al;
      g.fillStyle = 'rgba(8,4,12,0.45)'; archPath(g, x, y, w, h, ah); g.fill();
      [[-0.48, 0], [0.48, 1]].forEach(function (b) {
        g.save(); g.translate(x + w / 2, y + h * 0.58 - drop); g.rotate(b[0]);
        var bw = w * 1.18, bh = Math.max(3, 5.5 * u);
        var bg = g.createLinearGradient(0, -bh / 2, 0, bh / 2); bg.addColorStop(0, '#b07a44'); bg.addColorStop(1, '#6a4020');
        g.fillStyle = '#2a160a'; g.fillRect(-bw / 2 - 0.8 * u, -bh / 2 - 0.8 * u, bw + 1.6 * u, bh + 1.6 * u);
        g.fillStyle = bg; g.fillRect(-bw / 2, -bh / 2, bw, bh);
        g.fillStyle = 'rgba(255,230,190,0.3)'; g.fillRect(-bw / 2, -bh / 2, bw, Math.max(1, 0.7 * u));
        g.fillStyle = '#c8ccd8'; g.fillRect(-bw / 2 + 2 * u, -0.7 * u, 1.4 * u, 1.4 * u); g.fillRect(bw / 2 - 3.4 * u, -0.7 * u, 1.4 * u, 1.4 * u);
        g.restore();
      });
      g.restore();
    }
    function plaqueShape(g, cx, cy, u, sel) {
      var w = 15 * u, h = 8 * u;
      g.fillStyle = '#1a1220'; roundRect(g, cx - w / 2 - 0.8 * u, cy - h / 2 - 0.8 * u, w + 1.6 * u, h + 1.6 * u, 2 * u); g.fill();
      var pg = g.createLinearGradient(0, cy - h / 2, 0, cy + h / 2);
      pg.addColorStop(0, sel ? '#fff0a8' : '#e8c070'); pg.addColorStop(1, sel ? '#d09450' : '#8a6a3a');
      g.fillStyle = pg; roundRect(g, cx - w / 2, cy - h / 2, w, h, 1.6 * u); g.fill();
    }
    // ---- outcomes (drawn where the door is; 'inside' = clipped to the doorway, 'front' = spills over it)
    function outcomeArt(g, L, p, x, y, w, h, st, u, layer) {
      var o = st.d.outcome, fx = o.fx, k = S.current === p ? (S.stage === 'reveal' ? S.stageMs : S.stage === 'open' ? -T.open + S.stageMs : 9999) : 9999;
      if (S.stage === 'win' || S.stage === 'lose' || S.stage === 'exit') k = T.reveal + S.stageMs + (S.stage === 'exit' ? T.win : 0);
      if (S.stage === 'shut') k = T.reveal + S.stageMs;
      var cx = x + w / 2, fy = y + h, t = clock;
      var imp = T.impact;
      if (layer === 'inside') {
        if (fx === 'chest') chestArt(g, cx, fy - 1 * u, w * 0.9, u, clamp((k - 60) / 320, 0, 1), t);
        else if (fx === 'potion') potionArt(g, cx, fy - h * 0.3 - Math.min(1, Math.max(0, k) / 600) * h * 0.08, w * 0.34, u, t);
        else if (fx === 'gem') gemArt(g, cx, fy - h * 0.34 - Math.sin(t / 300) * 1.5 * u, w * 0.36, u, t);
        else if (fx === 'exit') exitArt(g, x, y, w, h, u, t, clamp(k / 500, 0, 1));
        else if (fx === 'closet') closetArt(g, cx, fy, w, h, u, k);
        else if (fx === 'flame') { var fg = g.createRadialGradient(cx, fy - h * 0.2, 0, cx, fy - h * 0.2, h * 0.7); fg.addColorStop(0, 'rgba(255,120,40,0.85)'); fg.addColorStop(1, 'rgba(90,20,10,0)'); g.fillStyle = fg; g.fillRect(x, y, w, h); }
        return;
      }
      // front layer
      if (fx === 'chest' && k > imp - 60) coins(g, cx, fy - w * 0.5, w, u, k - imp + 60, t);
      if ((fx === 'potion' || fx === 'gem') && k > imp - 100) sparkles(g, cx, fy - h * 0.34, w * 0.6, u, t, '#fff8ec');
      if (fx === 'exit' && k > 0) { var rg = g.createRadialGradient(cx, fy, 0, cx, fy, w * 1.2); rg.addColorStop(0, 'rgba(255,244,200,' + (0.35 * clamp(k / 500, 0, 1)).toFixed(3) + ')'); rg.addColorStop(1, 'rgba(255,244,200,0)'); g.fillStyle = rg; g.fillRect(cx - w * 1.4, y - h * 0.2, w * 2.8, h * 1.4); }
      if (fx === 'spikes') spikesArt(g, cx, fy, w, u, k);
      if (fx === 'flame') flameArt(g, cx, fy, w, h, u, k, t);
      if (fx === 'rocks') rocksArt(g, cx, y, fy, w, h, u, k);
      if (fx === 'glove') gloveArt(g, cx, y + h * 0.52, w, h, u, k);
      if (fx === 'bucket') bucketArt(g, cx, y, fy, w, h, u, k, t);
      if (fx === 'closet' && k > imp) dust(g, cx, fy, w, u, k - imp);
      if (o.kind === 'trap' && k >= imp && k < imp + 140) { g.fillStyle = 'rgba(255,60,40,' + (0.28 * (1 - (k - imp) / 140)).toFixed(3) + ')'; g.fillRect(L.panel.x, L.panel.y, L.panel.w, L.panel.h); }
      if (o.kind === 'funny' && k >= imp && k < imp + 400) starBurst(g, cx + w * 0.46, y + h * 0.42, u, (k - imp) / 400, '#ffe070');
    }
    // ---- props share one light: warm key from the upper left (the lanterns), a rim of the doorway's light on the right
    var INK = '#1a1220';
    function shaded(g, path, x0, y0, x1, y1, c0, c1, c2, outline) {
      var gr = g.createLinearGradient(x0, y0, x1, y1); gr.addColorStop(0, c0); gr.addColorStop(0.55, c1); gr.addColorStop(1, c2);
      path(); g.fillStyle = gr; g.fill();
      if (outline) { g.lineWidth = outline; g.strokeStyle = INK; g.stroke(); }
    }
    function chestArt(g, cx, by, w, u, open, t) {
      // a banded wooden chest seen from the front: the lid swings back (its inside shows behind), a mound of gold
      // rises out of the box and lights everything
      var bh = w * 0.44, x = cx - w / 2, top = by - bh, lw = Math.max(1, 0.9 * u), lidH = w * 0.3;
      var a = clamp(open, 0, 1) * Math.PI * 0.62, front = Math.cos(a), o = clamp(1 - front, 0, 1.4);
      g.fillStyle = 'rgba(8,4,12,0.45)'; g.beginPath(); g.ellipse(cx, by, w * 0.6, w * 0.07, 0, 0, Math.PI * 2); g.fill();
      if (front < 0.98) {
        var gg = g.createRadialGradient(cx, top, 0, cx, top, w * 1.1); gg.addColorStop(0, 'rgba(255,236,150,' + (0.7 * Math.min(1, o)).toFixed(3) + ')'); gg.addColorStop(1, 'rgba(255,200,80,0)');
        g.fillStyle = gg; g.fillRect(cx - w * 1.2, top - w, w * 2.4, w * 1.6);
      }
      if (front < 0) {   // the inside of the lid, standing up behind the box
        var ih = lidH * Math.min(1, -front * 1.6);
        shaded(g, function () { g.beginPath(); g.moveTo(x, top); g.lineTo(x + w * 0.04, top - ih); g.quadraticCurveTo(cx, top - ih * 1.3, x + w * 0.96, top - ih); g.lineTo(x + w, top); g.closePath(); }, cx, top - ih, cx, top, '#ffd890', '#a06838', '#4a2a16', lw);
        g.fillStyle = 'rgba(60,30,12,0.5)'; g.fillRect(x + w * 0.08, top - ih * 0.55, w * 0.84, Math.max(1, 0.6 * u));
      }
      if (front < 0.98) {   // the gold mound and its coins
        var mh = w * 0.2 * Math.min(1, o * 1.2);
        shaded(g, function () { g.beginPath(); g.moveTo(x + w * 0.06, top + 1 * u); g.quadraticCurveTo(cx, top - mh * 2, x + w * 0.94, top + 1 * u); g.closePath(); }, cx, top - mh, cx, top, '#fff6c0', '#ffd04a', '#c08a1a', lw);
        for (var c = 0; c < 7; c++) { var px = x + w * (0.18 + c * 0.11), py = top - mh * (0.35 + 0.5 * Math.sin((c + 0.5) / 7 * Math.PI)) + 1.5 * u;
          g.fillStyle = '#9a6a10'; g.beginPath(); g.ellipse(px, py + 0.5 * u, w * 0.06, w * 0.035, 0, 0, Math.PI * 2); g.fill();
          g.fillStyle = c % 2 ? '#ffe68a' : '#ffd04a'; g.beginPath(); g.ellipse(px, py, w * 0.055, w * 0.03, 0, 0, Math.PI * 2); g.fill(); }
        var gem = function (gx, gy, col) { g.fillStyle = INK; g.beginPath(); g.moveTo(gx, gy - 2.6 * u); g.lineTo(gx + 2.2 * u, gy); g.lineTo(gx, gy + 2.2 * u); g.lineTo(gx - 2.2 * u, gy); g.closePath(); g.fill(); g.fillStyle = col; g.beginPath(); g.moveTo(gx, gy - 1.9 * u); g.lineTo(gx + 1.5 * u, gy); g.lineTo(gx, gy + 1.5 * u); g.lineTo(gx - 1.5 * u, gy); g.closePath(); g.fill(); };
        if (o > 0.5) { gem(cx - w * 0.12, top - mh * 0.7, '#ff6a8a'); gem(cx + w * 0.16, top - mh * 0.5, '#7ad0ff'); }
      }
      // the box: planks, outline, iron bands, rivets
      shaded(g, function () { roundRect(g, x, top, w, bh, 1.6 * u); }, x, top, x + w * 0.35, by, '#d08c50', '#9a5e30', '#5a321a', lw);
      g.fillStyle = 'rgba(40,18,6,0.6)'; g.fillRect(x + 1 * u, top + bh * 0.5, w - 2 * u, Math.max(1, 0.7 * u));
      g.fillStyle = 'rgba(255,220,170,0.3)'; g.fillRect(x + 1.2 * u, top + 1 * u, w - 2.4 * u, Math.max(1, 0.7 * u));
      [x + w * 0.1, x + w * 0.78].forEach(function (bx) {
        shaded(g, function () { g.beginPath(); g.rect(bx, top, w * 0.12, bh); }, bx, 0, bx + w * 0.12, 0, '#d8dce8', '#7c8aa4', '#404a5e', Math.max(1, 0.6 * u));
        [0.22, 0.78].forEach(function (f) { g.fillStyle = '#f4f6fa'; g.beginPath(); g.arc(bx + w * 0.06, top + bh * f, Math.max(0.8, 0.9 * u), 0, Math.PI * 2); g.fill(); });
      });
      if (front >= 0) {   // the closed / lifting lid: a curved front face that flattens as it swings back
        g.save(); g.translate(cx, top); g.scale(1, Math.max(0.04, front));
        shaded(g, function () { g.beginPath(); g.moveTo(-w / 2, 0); g.lineTo(-w / 2, -lidH * 0.5); g.quadraticCurveTo(0, -lidH * 1.25, w / 2, -lidH * 0.5); g.lineTo(w / 2, 0); g.closePath(); }, -w / 2, -lidH, -w * 0.15, 0, '#e09c60', '#a8693a', '#6a3a1e', lw / Math.max(0.3, front));
        g.fillStyle = '#9aa2b4'; g.fillRect(-w * 0.4, -lidH * 0.84, w * 0.12, lidH * 0.84); g.fillRect(w * 0.28, -lidH * 0.84, w * 0.12, lidH * 0.84);
        g.restore();
      }
      shaded(g, function () { roundRect(g, cx - w * 0.08, top - w * 0.02, w * 0.16, bh * 0.46, 1 * u); }, cx - w * 0.08, 0, cx + w * 0.08, 0, '#fff08a', '#e0b830', '#a07818', Math.max(1, 0.6 * u));
      g.fillStyle = INK; g.beginPath(); g.arc(cx, top + bh * 0.12, Math.max(1, w * 0.022), 0, Math.PI * 2); g.fill(); g.fillRect(cx - w * 0.01, top + bh * 0.12, w * 0.02, bh * 0.14);
    }
    function coins(g, cx, cy, w, u, k, t) {
      // coins pop out of the chest, arc to both sides and land on the floor in front of the door (they stay there)
      var n = 6, floor = cy + w * 0.42;
      for (var i = 0; i < n; i++) {
        var side = i % 2 ? 1 : -1, reach = w * (0.32 + (i >> 1) * 0.12), tt = clamp(k / (520 + i * 60), 0, 1);
        var px = cx + side * reach * tt, py = cy - Math.sin(tt * Math.PI) * w * (0.55 + (i % 3) * 0.12) + (floor - cy) * tt;
        var r = Math.max(1.5, w * 0.065), spin = tt < 1 ? Math.abs(Math.cos(t / 70 + i)) : 0.85;
        g.fillStyle = 'rgba(8,4,12,0.35)'; if (tt >= 1) { g.beginPath(); g.ellipse(px, py + r * 0.9, r * 1.1, r * 0.3, 0, 0, Math.PI * 2); g.fill(); }
        g.fillStyle = '#7a5a10'; g.beginPath(); g.ellipse(px, py + 0.5 * u, r * Math.max(0.3, spin) + 0.6 * u, r + 0.6 * u, 0, 0, Math.PI * 2); g.fill();
        var cg = g.createLinearGradient(px - r, py - r, px + r, py + r); cg.addColorStop(0, '#fff6c0'); cg.addColorStop(0.5, '#ffd04a'); cg.addColorStop(1, '#c08a1a');
        g.fillStyle = cg; g.beginPath(); g.ellipse(px, py, r * Math.max(0.25, spin), r, 0, 0, Math.PI * 2); g.fill();
      }
      sparkles(g, cx, cy - w * 0.25, w * 0.7, u, t, '#fff6c0');
    }
    function sparkles(g, cx, cy, r, u, t, col) {
      for (var i = 0; i < 6; i++) {
        var a = i * 1.047 + t / 900, ph = (t / 420 + i * 0.37) % 1, s = Math.sin(ph * Math.PI) * 2.4 * u;
        var px = cx + Math.cos(a) * r * (0.5 + 0.4 * ((i * 37) % 10) / 10), py = cy + Math.sin(a) * r * 0.6;
        star4(g, px, py, s, col);
      }
    }
    function star4(g, x, y, s, col) {
      if (s <= 0.3) return;
      g.fillStyle = col; g.beginPath(); g.moveTo(x, y - s * 1.6); g.lineTo(x + s * 0.35, y - s * 0.35); g.lineTo(x + s * 1.6, y); g.lineTo(x + s * 0.35, y + s * 0.35);
      g.lineTo(x, y + s * 1.6); g.lineTo(x - s * 0.35, y + s * 0.35); g.lineTo(x - s * 1.6, y); g.lineTo(x - s * 0.35, y - s * 0.35); g.closePath(); g.fill();
    }
    function potionArt(g, cx, cy, s, u, t) {
      var glow = g.createRadialGradient(cx, cy, 0, cx, cy, s * 1.8); glow.addColorStop(0, 'rgba(255,140,170,0.6)'); glow.addColorStop(1, 'rgba(255,140,170,0)');
      g.fillStyle = glow; g.fillRect(cx - s * 2, cy - s * 2, s * 4, s * 4);
      g.fillStyle = '#1a1220'; g.beginPath(); g.arc(cx, cy + s * 0.25, s * 0.78, 0, Math.PI * 2); g.fill(); g.fillRect(cx - s * 0.28, cy - s * 0.85, s * 0.56, s * 0.8);
      var bg = g.createRadialGradient(cx - s * 0.2, cy, 0, cx, cy + s * 0.25, s * 0.7); bg.addColorStop(0, '#ff8aa8'); bg.addColorStop(1, '#b02a4a');
      g.fillStyle = '#c4dce8'; g.beginPath(); g.arc(cx, cy + s * 0.25, s * 0.68, 0, Math.PI * 2); g.fill(); g.fillRect(cx - s * 0.2, cy - s * 0.75, s * 0.4, s * 0.75);
      g.fillStyle = bg; g.beginPath(); g.arc(cx, cy + s * 0.3, s * 0.6, Math.PI * 0.02 + Math.sin(t / 300) * 0.05, Math.PI * 0.98 + Math.sin(t / 300) * 0.05); g.closePath(); g.fill();
      g.fillStyle = 'rgba(255,255,255,0.75)'; g.fillRect(cx - s * 0.4, cy - s * 0.05, Math.max(1, s * 0.12), s * 0.35);
      g.fillStyle = '#8a522c'; g.fillRect(cx - s * 0.26, cy - s * 1.0, s * 0.52, s * 0.28);
      // heart mark
      g.fillStyle = '#fff0f4'; heart(g, cx + s * 0.08, cy + s * 0.42, s * 0.22);
    }
    function heart(g, x, y, s) { g.beginPath(); g.moveTo(x, y + s * 0.9); g.bezierCurveTo(x - s * 1.4, y - s * 0.1, x - s * 0.6, y - s * 1.1, x, y - s * 0.35); g.bezierCurveTo(x + s * 0.6, y - s * 1.1, x + s * 1.4, y - s * 0.1, x, y + s * 0.9); g.fill(); }
    function gemArt(g, cx, cy, s, u, t) {
      var glow = g.createRadialGradient(cx, cy, 0, cx, cy, s * 1.9); glow.addColorStop(0, 'rgba(140,240,255,0.65)'); glow.addColorStop(1, 'rgba(140,240,255,0)');
      g.fillStyle = glow; g.fillRect(cx - s * 2, cy - s * 2, s * 4, s * 4);
      var pts = [[0, -0.9], [0.8, -0.3], [0.5, 0.85], [-0.5, 0.85], [-0.8, -0.3]];
      g.fillStyle = '#0e2a40'; g.beginPath(); pts.forEach(function (p, i) { var px = cx + p[0] * s * 1.1, py = cy + p[1] * s * 1.1; if (i) g.lineTo(px, py); else g.moveTo(px, py); }); g.closePath(); g.fill();
      var cols = ['#c0f4ff', '#7ad0f0', '#2a7ab0', '#4aa0d8', '#9ae8ff'];
      for (var i = 0; i < 5; i++) { var a = pts[i], b = pts[(i + 1) % 5]; g.fillStyle = cols[i]; g.beginPath(); g.moveTo(cx, cy + s * 0.05); g.lineTo(cx + a[0] * s, cy + a[1] * s); g.lineTo(cx + b[0] * s, cy + b[1] * s); g.closePath(); g.fill(); }
      star4(g, cx - s * 0.3, cy - s * 0.4, s * 0.18 * (0.6 + 0.4 * Math.sin(t / 160)), '#ffffff');
    }
    function exitArt(g, x, y, w, h, u, t, k) {
      var sky = g.createLinearGradient(0, y, 0, y + h); sky.addColorStop(0, hexA('#bfe8ff', k)); sky.addColorStop(0.7, hexA('#fff3c2', k)); sky.addColorStop(1, hexA('#9ad860', k));
      g.fillStyle = sky; g.fillRect(x, y, w, h);
      g.fillStyle = hexA('#5aa040', k); g.beginPath(); g.moveTo(x, y + h * 0.78); g.quadraticCurveTo(x + w * 0.5, y + h * 0.66, x + w, y + h * 0.76); g.lineTo(x + w, y + h); g.lineTo(x, y + h); g.closePath(); g.fill();
      g.fillStyle = hexA('#e8bc78', k); g.beginPath(); g.moveTo(x + w * 0.42, y + h * 0.72); g.lineTo(x + w * 0.58, y + h * 0.72); g.lineTo(x + w * 0.85, y + h); g.lineTo(x + w * 0.15, y + h); g.closePath(); g.fill();
      g.fillStyle = hexA('#ffffff', 0.9 * k); g.beginPath(); g.arc(x + w * 0.7, y + h * 0.36, w * 0.09, 0, Math.PI * 2); g.fill();
      for (var i = 0; i < 5; i++) { var a = t / 2400 + i * 1.256; g.strokeStyle = hexA('#fffbe0', 0.35 * k); g.lineWidth = Math.max(1, u); g.beginPath(); g.moveTo(x + w * 0.7 + Math.cos(a) * w * 0.13, y + h * 0.36 + Math.sin(a) * w * 0.13); g.lineTo(x + w * 0.7 + Math.cos(a) * w * 0.22, y + h * 0.36 + Math.sin(a) * w * 0.22); g.stroke(); }
    }
    function flameArt(g, cx, fy, w, h, u, k, t) {
      // a roaring fire bursts out of the doorway: three layers of flickering tongues (red, orange, yellow core), embers, smoke
      var e = k < T.impact - 120 ? 0 : k < T.impact ? outBack((k - T.impact + 120) / 120) : k < T.reveal - 300 ? 1 : 1 - ease((k - T.reveal + 300) / 300);
      if (e <= 0) return;
      var base = fy + 1.5 * u;
      // smoke rolling up over the arch
      for (var sIx = 0; sIx < 4; sIx++) {
        var sph = ((t / 900) + sIx * 0.25) % 1, sx = cx + Math.sin(sIx * 2.1 + t / 400) * w * 0.25, sy = base - h * (0.8 + sph * 0.4) * e;
        g.fillStyle = 'rgba(40,30,40,' + (0.45 * (1 - sph) * e).toFixed(3) + ')'; g.beginPath(); g.arc(sx, sy, w * (0.16 + sph * 0.16), 0, Math.PI * 2); g.fill();
      }
      var layers = [[1.0, ['#8a1a12', '#e0401e'], 5], [0.78, ['#d8501a', '#ffa02a'], 4], [0.52, ['#ffb030', '#fff4a0'], 3]];
      layers.forEach(function (L, li) {
        var n = L[2];
        for (var i = 0; i < n; i++) {
          var f = n === 1 ? 0.5 : i / (n - 1), x = cx + (f - 0.5) * w * 0.95 * L[0];
          var ph = t / (90 + li * 17) + i * 1.7 + li, fl = 0.82 + 0.18 * Math.sin(ph) + 0.08 * Math.sin(ph * 2.3);
          var hh = h * 0.95 * L[0] * fl * e * (1 - Math.abs(f - 0.5) * 0.7), ww = w * 0.42 * L[0], lean = Math.sin(ph * 0.7) * w * 0.12;
          var gr = g.createLinearGradient(0, base, 0, base - hh); gr.addColorStop(0, L[1][0]); gr.addColorStop(1, L[1][1]);
          g.fillStyle = gr;
          g.beginPath(); g.moveTo(x - ww / 2, base);
          g.bezierCurveTo(x - ww * 0.62, base - hh * 0.45, x + lean - ww * 0.12, base - hh * 0.7, x + lean, base - hh);
          g.bezierCurveTo(x + lean + ww * 0.1, base - hh * 0.66, x + ww * 0.62, base - hh * 0.42, x + ww / 2, base);
          g.closePath(); g.fill();
        }
      });
      // heat glow spilling onto the floor and the frame
      var hg = g.createRadialGradient(cx, base - h * 0.2, 0, cx, base - h * 0.2, w * 1.1);
      hg.addColorStop(0, hexA('#ffb030', 0.35 * e)); hg.addColorStop(1, hexA('#ff6a1a', 0));
      g.fillStyle = hg; g.fillRect(cx - w * 1.2, base - h * 1.1, w * 2.4, h * 1.3);
      for (var j = 0; j < 9; j++) {
        var eph = ((t / 700) + j * 0.137) % 1, ex = cx + Math.sin(j * 2.7 + t / 260) * w * (0.2 + eph * 0.5), ey = base - h * (0.2 + eph * 0.9) * e;
        g.fillStyle = j % 2 ? '#ffd04a' : '#ff8a5a'; g.fillRect(ex, ey, Math.max(1, 1.3 * u), Math.max(1, 1.3 * u));
      }
    }
    function spikesArt(g, cx, fy, w, u, k) {
      // floor slots in front of the door; steel spikes shoot up with an overshoot, glint, then sink back
      var e = k < T.impact - 90 ? 0 : k < T.impact ? outBack((k - (T.impact - 90)) / 90) : k < T.reveal - 260 ? 1 : 1 - ease((k - T.reveal + 260) / 260);
      var n = 5, sw = w * 1.08 / n, base = fy + 2.2 * u;
      for (var s = 0; s < n; s++) { var sx0 = cx - w * 0.54 + s * sw + sw / 2; g.fillStyle = '#120c14'; g.beginPath(); g.ellipse(sx0, base, sw * 0.36, 1.3 * u, 0, 0, Math.PI * 2); g.fill(); }
      if (e <= 0) return;
      for (var i = 0; i < n; i++) {
        var sx = cx - w * 0.54 + i * sw + sw / 2, hgt = w * 0.66 * e * (0.82 + 0.18 * ((i * 7) % 3) / 2), half = sw * 0.34;
        g.fillStyle = 'rgba(8,4,12,0.4)'; g.beginPath(); g.ellipse(sx + hgt * 0.12, base + 0.6 * u, half * 1.2, 1 * u, 0, 0, Math.PI * 2); g.fill();
        shaded(g, function () { g.beginPath(); g.moveTo(sx - half, base); g.lineTo(sx, base - hgt); g.lineTo(sx + half, base); g.closePath(); }, sx - half, 0, sx + half, 0, '#f4f8ff', '#a8b4c8', '#4a5468', Math.max(1, 0.7 * u));
        g.strokeStyle = 'rgba(255,255,255,0.85)'; g.lineWidth = Math.max(1, 0.5 * u); g.beginPath(); g.moveTo(sx - half * 0.35, base - hgt * 0.12); g.lineTo(sx - half * 0.06, base - hgt * 0.85); g.stroke();
        if (k > T.impact && k < T.impact + 260 && i % 2 === 0) star4(g, sx, base - hgt, 2.2 * u * Math.sin((k - T.impact) / 260 * Math.PI), '#ffffff');
      }
    }
    function boulder(g, x, y, r, seed, u, rim) {
      var pts = [], n = 8, R = rngOf(seed);
      for (var i = 0; i < n; i++) { var a = i / n * Math.PI * 2, rr = r * (0.82 + R() * 0.26); pts.push([x + Math.cos(a) * rr, y + Math.sin(a) * rr * 0.86]); }
      var poly = function () { g.beginPath(); pts.forEach(function (p, i) { if (i) g.lineTo(p[0], p[1]); else g.moveTo(p[0], p[1]); }); g.closePath(); };
      shaded(g, poly, x - r, y - r, x + r * 0.7, y + r, '#c4b8b8', '#8a7c84', '#4a3a4a', Math.max(1, 0.9 * u));
      // a lit facet on the upper left and a dark one on the lower right
      g.fillStyle = 'rgba(255,236,214,0.28)'; g.beginPath(); g.moveTo(pts[4][0], pts[4][1]); g.lineTo(pts[5][0], pts[5][1]); g.lineTo(pts[6][0], pts[6][1]); g.lineTo(x - r * 0.05, y - r * 0.05); g.closePath(); g.fill();
      g.fillStyle = 'rgba(20,12,24,0.3)'; g.beginPath(); g.moveTo(pts[0][0], pts[0][1]); g.lineTo(pts[1][0], pts[1][1]); g.lineTo(pts[2][0], pts[2][1]); g.lineTo(x + r * 0.05, y + r * 0.1); g.closePath(); g.fill();
      g.strokeStyle = 'rgba(30,20,34,0.75)'; g.lineWidth = Math.max(1, 0.6 * u); g.beginPath(); g.moveTo(x - r * 0.3, y - r * 0.5); g.lineTo(x - r * 0.05, y - r * 0.1); g.lineTo(x - r * 0.2, y + r * 0.35); g.stroke();
      if (rim) { g.strokeStyle = rim; g.lineWidth = Math.max(1, 0.8 * u); g.beginPath(); g.moveTo(pts[7][0], pts[7][1]); g.lineTo(pts[0][0], pts[0][1]); g.lineTo(pts[1][0], pts[1][1]); g.stroke(); }
    }
    function rocksArt(g, cx, y, fy, w, h, u, k) {
      // boulders break from the lintel, fall, bounce once and settle in front of THIS door (never on a neighbour)
      var R = [[-0.2, 0.26, 0], [0.24, 0.22, 70], [0.02, 0.32, 130], [-0.04, 0.17, 210]];
      R.forEach(function (r, i) {
        var tt = (k - (T.impact - 230) - r[2] * 0.7) / 240;
        if (tt < 0) return;
        var rad = r[1] * w, fall = Math.min(1, tt), bounce = tt > 1 ? Math.sin(Math.min(1, (tt - 1) * 2.2) * Math.PI) * 0.1 : 0;
        var rx = cx + r[0] * w, ry = (y - h * 0.08) + (fy - rad * 0.86 - (y - h * 0.08)) * fall * fall - bounce * h;
        if (fall >= 1) { g.fillStyle = 'rgba(8,4,12,0.4)'; g.beginPath(); g.ellipse(rx, fy, rad * 1.05, rad * 0.22, 0, 0, Math.PI * 2); g.fill(); }
        boulder(g, rx, ry, rad, 97 + i * 13, u, 'rgba(255,200,150,0.6)');
      });
      if (k > T.impact - 20) dust(g, cx, fy, w * 0.95, u, k - T.impact + 20);
    }
    function dust(g, cx, fy, w, u, k) {
      // soft puffs that roll outward and curl up
      var e = clamp(k / 800, 0, 1);
      for (var i = 0; i < 6; i++) {
        var side = i % 2 ? 1 : -1, d = w * (0.18 + 0.4 * outCubic(e)) * (0.7 + (i >> 1) * 0.25), px = cx + side * d, py = fy - w * (0.05 + 0.25 * e * ((i % 3) / 2 + 0.3)), rad = w * (0.12 + 0.06 * (i % 3)) * (0.7 + e * 0.8);
        var dg = g.createRadialGradient(px - rad * 0.3, py - rad * 0.3, 0, px, py, rad);
        dg.addColorStop(0, 'rgba(236,222,196,' + (0.6 * (1 - e)).toFixed(3) + ')'); dg.addColorStop(0.7, 'rgba(196,176,150,' + (0.4 * (1 - e)).toFixed(3) + ')'); dg.addColorStop(1, 'rgba(196,176,150,0)');
        g.fillStyle = dg; g.beginPath(); g.arc(px, py, rad, 0, Math.PI * 2); g.fill();
      }
    }
    function coil(g, x0, y0, x1, y1, rad, n, u) {
      // a coil spring along the line: back half dark, front half lit, each turn an ellipse
      var dx = x1 - x0, dy = y1 - y0, len = Math.sqrt(dx * dx + dy * dy) || 1, ang = Math.atan2(dy, dx);
      g.save(); g.translate(x0, y0); g.rotate(ang);
      for (var i = 0; i <= n; i++) {
        var px = len * i / n;
        g.lineWidth = Math.max(1.2, 1.6 * u); g.strokeStyle = '#4a4a58'; g.beginPath(); g.ellipse(px, 0, rad * 0.28, rad, 0, Math.PI * 0.5, Math.PI * 1.5); g.stroke();
      }
      for (var j = 0; j <= n; j++) {
        var qx = len * j / n;
        g.lineWidth = Math.max(1.6, 2.2 * u); g.strokeStyle = INK; g.beginPath(); g.ellipse(qx, 0, rad * 0.28, rad, 0, -Math.PI * 0.5, Math.PI * 0.5); g.stroke();
        g.lineWidth = Math.max(1, 1.2 * u); g.strokeStyle = '#d8dce8'; g.beginPath(); g.ellipse(qx, 0, rad * 0.28, rad, 0, -Math.PI * 0.45, Math.PI * 0.25); g.stroke();
      }
      g.restore();
    }
    function gloveArt(g, cx, cy, w, h, u, k) {
      // a boxing glove on a coil spring shoots out of the doorway toward the player, squashes on the hit, wobbles, springs back
      var e = k < T.impact - 120 ? 0 : k < T.impact ? outBack((k - T.impact + 120) / 120) : k < T.reveal - 360 ? 1 + Math.sin((k - T.impact) / 40) * Math.exp(-(k - T.impact) / 200) * 0.1 : 1 - ease((k - T.reveal + 360) / 360);
      if (e <= 0) return;
      var s = w * (0.3 + 0.5 * e), gx = cx + w * 0.04 * e, gy = cy + h * 0.12 * e;
      var sq = k >= T.impact && k < T.impact + 90 ? Math.sin((k - T.impact) / 90 * Math.PI) * 0.16 : 0;
      // the spring comes from deep in the doorway (small, high) to the back of the glove
      coil(g, cx, cy - h * 0.2, gx, gy - s * 0.35, w * 0.08 * (0.6 + e * 0.4), 6, u);
      if (k >= T.impact - 40 && k < T.impact + 480) {   // speed lines around the punch
        var la = 1 - clamp((k - T.impact + 40) / 520, 0, 1);
        g.lineCap = 'round'; g.strokeStyle = 'rgba(255,248,236,' + (0.85 * la).toFixed(3) + ')'; g.lineWidth = Math.max(1, 1.3 * u);
        for (var q = 0; q < 10; q++) { var a = q * Math.PI / 5 + 0.3, r1 = s * 0.78, r2 = s * (1.05 + 0.35 * la); g.beginPath(); g.moveTo(gx + Math.cos(a) * r1, gy + Math.sin(a) * r1 * 0.9); g.lineTo(gx + Math.cos(a) * r2, gy + Math.sin(a) * r2 * 0.9); g.stroke(); }
        g.lineCap = 'butt';
      }
      g.fillStyle = 'rgba(8,4,12,0.35)'; g.beginPath(); g.ellipse(gx, cy + h * 0.5, s * 0.6, s * 0.1, 0, 0, Math.PI * 2); g.fill();
      g.save(); g.translate(gx, gy); g.scale(1 + sq, 1 - sq * 0.8); g.translate(-gx, -gy);
      g.fillStyle = INK;
      g.beginPath(); g.ellipse(gx, gy, s * 0.6, s * 0.56, 0, 0, Math.PI * 2); g.fill();
      g.beginPath(); g.ellipse(gx - s * 0.5, gy + s * 0.12, s * 0.26, s * 0.34, 0.25, 0, Math.PI * 2); g.fill();
      roundRect(g, gx - s * 0.42, gy + s * 0.32, s * 0.84, s * 0.38, s * 0.12); g.fill();
      shaded(g, function () { roundRect(g, gx - s * 0.38, gy + s * 0.36, s * 0.76, s * 0.3, s * 0.1); }, gx - s * 0.4, 0, gx + s * 0.4, 0, '#fff8ec', '#ece4d8', '#a89c98', 0);
      g.fillStyle = '#c4b8b8'; g.fillRect(gx - s * 0.38, gy + s * 0.5, s * 0.76, Math.max(1, s * 0.05));
      var gg = g.createRadialGradient(gx - s * 0.18, gy - s * 0.22, 0, gx, gy, s * 0.62); gg.addColorStop(0, '#ff9a8a'); gg.addColorStop(0.45, '#e43a3a'); gg.addColorStop(1, '#8a1a1e');
      g.fillStyle = gg; g.beginPath(); g.ellipse(gx, gy, s * 0.55, s * 0.51, 0, 0, Math.PI * 2); g.fill();
      var tg = g.createRadialGradient(gx - s * 0.55, gy + s * 0.05, 0, gx - s * 0.5, gy + s * 0.12, s * 0.3); tg.addColorStop(0, '#ff7a6a'); tg.addColorStop(1, '#a0222a');
      g.fillStyle = tg; g.beginPath(); g.ellipse(gx - s * 0.5, gy + s * 0.12, s * 0.21, s * 0.29, 0.25, 0, Math.PI * 2); g.fill();
      g.strokeStyle = 'rgba(90,10,20,0.75)'; g.lineWidth = Math.max(1, 0.8 * u);
      g.beginPath(); g.moveTo(gx - s * 0.3, gy + s * 0.18); g.quadraticCurveTo(gx + s * 0.05, gy + s * 0.32, gx + s * 0.42, gy + s * 0.12); g.stroke();
      g.fillStyle = 'rgba(255,255,255,0.78)'; g.beginPath(); g.ellipse(gx + s * 0.1, gy - s * 0.3, s * 0.2, s * 0.09, -0.35, 0, Math.PI * 2); g.fill();
      g.fillStyle = 'rgba(255,255,255,0.45)'; g.beginPath(); g.ellipse(gx + s * 0.34, gy - s * 0.12, s * 0.06, s * 0.04, -0.6, 0, Math.PI * 2); g.fill();
      g.restore();
    }
    function bucketArt(g, cx, y, fy, w, h, u, k, t) {
      // a wooden bucket balanced on the lintel tips over the doorway: a sheet of water pours down, splashes and pools
      var tip = ease(clamp((k - (T.impact - 260)) / 260, 0, 1)), s = w * 0.42, bx = cx + w * 0.08, by = y + h * 0.16;
      var wt = (k - T.impact + 60) / 700;
      if (wt > 0 && wt < 1.5) {
        var al = clamp(1.4 - wt, 0, 1), mouthX = bx - s * 0.55, mouthY = by - s * 0.05, bot = Math.min(fy, mouthY + (fy - mouthY) * Math.min(1, wt * 2.4));
        var sheetW = w * 0.34, wob = Math.sin(t / 60) * w * 0.02;
        var wg = g.createLinearGradient(mouthX - sheetW, 0, mouthX + sheetW, 0); wg.addColorStop(0, hexA('#2a4a9a', 0.85 * al)); wg.addColorStop(0.4, hexA('#7ab4f0', 0.9 * al)); wg.addColorStop(0.7, hexA('#c0e8ff', 0.9 * al)); wg.addColorStop(1, hexA('#4a7ad0', 0.85 * al));
        g.fillStyle = wg; g.beginPath(); g.moveTo(mouthX - sheetW * 0.3, mouthY);
        g.bezierCurveTo(mouthX - sheetW * 0.5 + wob, mouthY + (bot - mouthY) * 0.4, mouthX - sheetW * 0.7 - wob, bot - (bot - mouthY) * 0.25, mouthX - sheetW * 0.8, bot);
        g.lineTo(mouthX + sheetW * 0.8, bot); g.bezierCurveTo(mouthX + sheetW * 0.6 + wob, bot - (bot - mouthY) * 0.3, mouthX + sheetW * 0.4 - wob, mouthY + (bot - mouthY) * 0.4, mouthX + sheetW * 0.3, mouthY); g.closePath(); g.fill();
        g.strokeStyle = hexA('#ffffff', 0.6 * al); g.lineWidth = Math.max(1, 0.7 * u); g.beginPath(); g.moveTo(mouthX + sheetW * 0.05, mouthY + 2 * u); g.quadraticCurveTo(mouthX - sheetW * 0.1 + wob, (mouthY + bot) / 2, mouthX - sheetW * 0.15, bot - 2 * u); g.stroke();
        if (bot >= fy - 1) {   // splash crown and puddle
          var sp = clamp((wt - 0.35) * 2, 0, 1);
          g.fillStyle = hexA('#4a7ad0', 0.75 * al); g.beginPath(); g.ellipse(mouthX, fy + 0.8 * u, w * (0.3 + 0.35 * sp), 2.6 * u, 0, 0, Math.PI * 2); g.fill();
          g.fillStyle = hexA('#c0e8ff', 0.8 * al); g.beginPath(); g.ellipse(mouthX - w * 0.05, fy, w * (0.18 + 0.2 * sp), 1.2 * u, 0, 0, Math.PI * 2); g.fill();
          for (var i = 0; i < 9; i++) { var a = Math.PI + (i + 0.5) * Math.PI / 9, rr = w * (0.2 + 0.45 * sp); g.fillStyle = hexA(i % 2 ? '#c0e8ff' : '#7ab4f0', al); g.beginPath(); g.ellipse(mouthX + Math.cos(a) * rr, fy + Math.sin(a) * rr * 0.7 * (1 - sp * 0.4), Math.max(1, 1.5 * u), Math.max(1, 2.2 * u), a, 0, Math.PI * 2); g.fill(); }
        }
      }
      // the bucket itself: staves, two iron hoops, a rope handle; it tips toward the left
      g.save(); g.translate(bx, by); g.rotate(-tip * 2.1);
      shaded(g, function () { g.beginPath(); g.moveTo(-s * 0.5, -s * 0.45); g.lineTo(s * 0.5, -s * 0.45); g.lineTo(s * 0.4, s * 0.45); g.lineTo(-s * 0.4, s * 0.45); g.closePath(); }, -s * 0.5, 0, s * 0.5, 0, '#e8bc78', '#b07a44', '#6a4020', Math.max(1, 0.9 * u));
      g.strokeStyle = 'rgba(60,30,12,0.6)'; g.lineWidth = Math.max(1, 0.5 * u);
      for (var st = -1; st <= 1; st++) { g.beginPath(); g.moveTo(st * s * 0.18, -s * 0.45); g.lineTo(st * s * 0.15, s * 0.45); g.stroke(); }
      [[-0.22, 0.47], [0.24, 0.43]].forEach(function (b) { shaded(g, function () { g.beginPath(); g.rect(-s * b[1], s * b[0] - s * 0.05, s * b[1] * 2, s * 0.1); }, 0, s * b[0] - s * 0.05, 0, s * b[0] + s * 0.05, '#c8ccd8', '#7c8aa4', '#404a5e', Math.max(1, 0.5 * u)); });
      g.fillStyle = '#123a6a'; g.beginPath(); g.ellipse(0, -s * 0.45, s * 0.5, s * 0.1, 0, 0, Math.PI * 2); g.fill();
      if (tip < 0.5) { g.fillStyle = '#4a7ad0'; g.beginPath(); g.ellipse(0, -s * 0.44, s * 0.44, s * 0.07, 0, 0, Math.PI * 2); g.fill(); g.fillStyle = 'rgba(255,255,255,0.6)'; g.fillRect(-s * 0.2, -s * 0.46, s * 0.12, Math.max(1, 0.4 * u)); }
      g.strokeStyle = '#d8c090'; g.lineWidth = Math.max(1, 0.8 * u); g.beginPath(); g.arc(0, -s * 0.45, s * 0.42, Math.PI * 1.1, Math.PI * 1.9); g.stroke();
      g.restore();
    }
    function closetArt(g, cx, fy, w, h, u, k) {
      // a broom closet: two shelves of jars and rags, and a broom that topples out toward the player
      [0.6, 0.38].forEach(function (f) {
        var sy = fy - h * f;
        shaded(g, function () { g.beginPath(); g.rect(cx - w * 0.46, sy, w * 0.92, Math.max(1.5, 1.8 * u)); }, 0, sy, 0, sy + 2 * u, '#a8693a', '#7a4a26', '#46281a', 0);
        g.fillStyle = 'rgba(8,4,12,0.45)'; g.fillRect(cx - w * 0.46, sy + 1.8 * u, w * 0.92, Math.max(1, 1.2 * u));
      });
      [[-0.32, '#7ab4f0', 5], [-0.12, '#9ad860', 6.5], [0.16, '#ffb0c8', 4.5], [0.3, '#e8bc78', 5.5]].forEach(function (j) {
        var jx = cx + j[0] * w, jh = j[2] * u, jy = fy - h * 0.6;
        shaded(g, function () { roundRect(g, jx, jy - jh, 4.2 * u, jh, 1 * u); }, jx, 0, jx + 4.2 * u, 0, '#ffffff', j[1], '#2c3040', Math.max(1, 0.5 * u));
        g.fillStyle = '#8a522c'; g.fillRect(jx + 0.6 * u, jy - jh - 1.2 * u, 3 * u, 1.4 * u);
      });
      shaded(g, function () { roundRect(g, cx + w * 0.02, fy - h * 0.38 - 6 * u, 8 * u, 6 * u, 1.2 * u); }, cx, 0, cx + 8 * u, 0, '#d8dce8', '#8a96ac', '#404a5e', Math.max(1, 0.5 * u));
      var tip = ease(clamp((k - (T.impact - 180)) / 300, 0, 1)), bounce = k > T.impact + 120 ? Math.sin(clamp((k - T.impact - 120) / 160, 0, 1) * Math.PI) * 0.06 : 0;
      g.save(); g.translate(cx - w * 0.24, fy); g.rotate(tip * 1.05 - bounce);
      shaded(g, function () { g.beginPath(); g.rect(-0.9 * u, -h * 0.74, 1.8 * u, h * 0.6); }, -u, 0, u, 0, '#e8bc78', '#b07a44', '#6a4020', Math.max(1, 0.5 * u));
      shaded(g, function () { g.beginPath(); g.moveTo(-5.4 * u, 0); g.lineTo(5.4 * u, 0); g.lineTo(2.8 * u, -h * 0.15); g.lineTo(-2.8 * u, -h * 0.15); g.closePath(); }, -5 * u, 0, 5 * u, 0, '#ffe8a8', '#d8b060', '#8a6a2a', Math.max(1, 0.7 * u));
      g.strokeStyle = 'rgba(110,80,30,0.7)'; g.lineWidth = Math.max(0.6, 0.4 * u);
      for (var b = -3; b <= 3; b++) { g.beginPath(); g.moveTo(b * 0.75 * u, -h * 0.13); g.lineTo(b * 1.45 * u, -0.4 * u); g.stroke(); }
      g.fillStyle = '#8a2626'; g.fillRect(-3 * u, -h * 0.15, 6 * u, 1.6 * u);
      g.restore();
    }
    function starBurst(g, x, y, u, e, col) {
      var s = 9 * u * outBack(Math.min(1, e * 2.5)) * (1 - Math.max(0, e - 0.7) / 0.3);
      if (s <= 0) return;
      g.fillStyle = '#1a1220'; burst(g, x, y, s + 1.2 * u, 8); g.fill();
      g.fillStyle = col; burst(g, x, y, s, 8); g.fill();
    }
    function burst(g, x, y, r, n) { g.beginPath(); for (var i = 0; i < n * 2; i++) { var a = i * Math.PI / n - Math.PI / 2, rr = i % 2 ? r * 0.5 : r; if (i) g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); else g.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); } g.closePath(); }
    // ---- the result plate under the door and the hint hand
    // the result plate sits ABOVE the opened door, in place of its sign, so it never covers the outcome
    function platePos() {
      if (!S) return -1;
      if (S.current >= 0 && S.stage === 'reveal' && S.stageMs >= T.impact) return S.current;
      if (S.stage === 'shut' && S.current >= 0) return S.current;
      if (S.stage === 'win' || S.stage === 'lose' || S.stage === 'exit') return lastOpenPos();
      return -1;
    }
    function plateRect(L, p) {
      var r = L.doors[p], u = L.u, d = S.set.doors[S.order[p]], lk = look(), txt = d.outcome.text, fw = Math.max(2, r.w * 0.13);
      var pitch = L.doors.length > 1 ? L.doors[1].x - L.doors[0].x : r.w * 2, maxW = pitch * 0.94, fs = fontPx(L, 'plate'), tw = textW(txt, fs, lk);
      if (lk !== 'pixel' && tw + 10 * u > maxW) { fs = Math.max(6, Math.floor(fs * (maxW - 10 * u) / tw)); tw = textW(txt, fs, lk); }
      var w = Math.min(maxW, Math.max(r.w * 1.15, tw + 10 * u)), h = lk === 'pixel' ? 7 * pixScale(L, 'plate') + 6 : Math.max(fs + 5 * u, 11 * u);
      var x = clamp(r.x + r.w / 2 - w / 2, L.panel.x + 3 * u, L.panel.x + L.panel.w - w - 3 * u), y = r.y - fw - 5 * u - h / 2;
      return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h), fs: fs };
    }
    function plateAnim() {
      if (S.stage === 'reveal') return outBack((S.stageMs - T.impact) / 260);
      if (S.stage === 'shut') return 1 - ease(S.stageMs / (T.shut * 0.4));
      return 1;
    }
    function plateShape(g, L, p) {
      if (p < 0) return;
      var R = plateRect(L, p), u = L.u, d = S.set.doors[S.order[p]], e = plateAnim();
      if (e <= 0.01) return;
      var col = d.outcome.kind === 'reward' ? ['#ffe070', '#b08a1a'] : d.outcome.kind === 'trap' ? ['#ff6a50', '#8a2626'] : ['#c890ff', '#6a2a7a'];
      g.save(); g.translate(R.x + R.w / 2, R.y + R.h / 2); g.scale(e, e);
      g.fillStyle = '#0e0a14'; roundRect(g, -R.w / 2 - 1.2 * u, -R.h / 2 - 1.2 * u, R.w + 2.4 * u, R.h + 2.4 * u, 3.4 * u); g.fill();
      var pg = g.createLinearGradient(0, -R.h / 2, 0, R.h / 2); pg.addColorStop(0, col[0]); pg.addColorStop(1, col[1]);
      g.fillStyle = pg; roundRect(g, -R.w / 2, -R.h / 2, R.w, R.h, 2.6 * u); g.fill();
      g.fillStyle = 'rgba(255,255,255,0.35)'; g.fillRect(-R.w / 2 + 2 * u, -R.h / 2 + 1 * u, R.w - 4 * u, Math.max(1, 0.8 * u));
      g.restore();
    }
    function hand(g, L) {
      var p = S.cursor, r = L.doors[p], u = L.u;
      if (!r) return;
      var ph = (clock % 900) / 900, press = ph < 0.25 ? ph / 0.25 : ph < 0.4 ? 1 : 1 - (ph - 0.4) / 0.6;
      var x = r.x + r.w * 0.72, y = r.y + r.h * 0.62 + (1 - press) * 7 * u, s = 9 * u * (1 - press * 0.08);
      if (press > 0.9) { g.strokeStyle = 'rgba(255,255,255,0.8)'; g.lineWidth = Math.max(1, u); g.beginPath(); g.arc(r.x + r.w * 0.6, r.y + r.h * 0.5, 5 * u + (ph - 0.25) * 30 * u, 0, Math.PI * 2); g.stroke(); }
      g.save(); g.translate(x, y); g.rotate(-0.35);
      // pointing glove hand (index finger up-left), outline then fill
      var drawHand = function (pad, col) {
        g.fillStyle = col;
        roundRect(g, -s * 0.55 - pad, -s * 0.1 - pad, s * 1.1 + pad * 2, s * 0.95 + pad * 2, s * 0.3); g.fill();
        roundRect(g, -s * 0.5 - pad, -s * 1.25 - pad, s * 0.34 + pad * 2, s * 1.3 + pad * 2, s * 0.17); g.fill();
        roundRect(g, -s * 0.6 - pad, s * 0.65 - pad, s * 1.2 + pad * 2, s * 0.5 + pad * 2, s * 0.12); g.fill();
      };
      drawHand(1.2 * u, '#0e0a14'); drawHand(0, '#fff8ec');
      g.fillStyle = '#c4b8b8'; g.fillRect(-s * 0.6, s * 0.65, s * 1.2, Math.max(1, s * 0.12));
      g.fillStyle = 'rgba(180,160,160,0.6)'; g.fillRect(-s * 0.12, s * 0.1, Math.max(1, s * 0.06), s * 0.4); g.fillRect(s * 0.18, s * 0.1, Math.max(1, s * 0.06), s * 0.4);
      g.restore();
    }
    // ---- text: HD canvas font with an outline, or a crisp 5x7 bitmap font in the pixel look
    var F5 = {
      A: [14, 17, 17, 31, 17, 17, 17], B: [30, 17, 17, 30, 17, 17, 30], C: [14, 17, 16, 16, 16, 17, 14], D: [30, 17, 17, 17, 17, 17, 30], E: [31, 16, 16, 30, 16, 16, 31],
      F: [31, 16, 16, 30, 16, 16, 16], G: [14, 17, 16, 23, 17, 17, 15], H: [17, 17, 17, 31, 17, 17, 17], I: [14, 4, 4, 4, 4, 4, 14], J: [7, 2, 2, 2, 2, 18, 12],
      K: [17, 18, 20, 24, 20, 18, 17], L: [16, 16, 16, 16, 16, 16, 31], M: [17, 27, 21, 21, 17, 17, 17], N: [17, 17, 25, 21, 19, 17, 17], O: [14, 17, 17, 17, 17, 17, 14],
      P: [30, 17, 17, 30, 16, 16, 16], Q: [14, 17, 17, 17, 21, 18, 13], R: [30, 17, 17, 30, 20, 18, 17], S: [15, 16, 16, 14, 1, 1, 30], T: [31, 4, 4, 4, 4, 4, 4],
      U: [17, 17, 17, 17, 17, 17, 14], V: [17, 17, 17, 17, 17, 10, 4], W: [17, 17, 17, 21, 21, 21, 10], X: [17, 17, 10, 4, 10, 17, 17], Y: [17, 17, 10, 4, 4, 4, 4],
      Z: [31, 1, 2, 4, 8, 16, 31], 0: [14, 17, 19, 21, 25, 17, 14], 1: [4, 12, 4, 4, 4, 4, 14], 2: [14, 17, 1, 2, 4, 8, 31], 3: [31, 2, 4, 2, 1, 17, 14],
      4: [2, 6, 10, 18, 31, 2, 2], 5: [31, 16, 30, 1, 1, 17, 14], 6: [6, 8, 16, 30, 17, 17, 14], 7: [31, 1, 2, 4, 8, 8, 8], 8: [14, 17, 17, 14, 17, 17, 14],
      9: [14, 17, 17, 15, 1, 2, 12], '!': [4, 4, 4, 4, 4, 0, 4], '?': [14, 17, 1, 2, 4, 0, 4], '+': [0, 4, 4, 31, 4, 4, 0], '-': [0, 0, 0, 31, 0, 0, 0],
      '.': [0, 0, 0, 0, 0, 12, 12], ',': [0, 0, 0, 0, 12, 4, 8], "'": [4, 4, 8, 0, 0, 0, 0], ':': [0, 12, 12, 0, 12, 12, 0], '/': [1, 1, 2, 4, 8, 16, 16], ' ': [0, 0, 0, 0, 0, 0, 0]
    };
    function fontPx(L, role) {
      var u = L.u;
      if (look() === 'pixel') return role === 'title' ? 7 : 7;
      return Math.round((role === 'title' ? 6.4 : role === 'plaque' ? 4.6 : 5.6) * u);
    }
    function pixScale(L, role) { var u = L.u; var s = Math.max(1, Math.floor(u * (role === 'title' ? 0.72 : role === 'plaque' ? 0.6 : 0.72))); return s; }
    function textW(str, fs, lk) {
      if (lk === 'pixel') { return String(str).length * 6 - 1; }
      if (!root.document) return String(str).length * fs * 0.62;
      var c = scratchText(); c.font = hdFont(fs); return c.measureText(String(str)).width;
    }
    var TXT = null;
    function scratchText() { if (!TXT) TXT = root.document.createElement('canvas').getContext('2d'); return TXT; }
    function hdFont(fs) {
      var fam = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
      try { if (SK && SK.fonts && SK.fonts.ui && !SK.pixel) { var f = String(SK.fonts.ui); var m = f.match(/(?:\d+px\s+)(.+)$/); if (m) fam = m[1]; } } catch (e) { }
      return '800 ' + fs + 'px ' + fam;
    }
    function bitmapText(g, str, x, y, s, col, outline) {
      str = String(str).toUpperCase();
      var w = str.length * 6 * s - s;
      var x0 = Math.round(x - w / 2), y0 = Math.round(y - 3.5 * s);
      var paint = function (dx, dy, c) {
        g.fillStyle = c;
        for (var i = 0; i < str.length; i++) {
          var gl = F5[str[i]] || F5['?'];
          for (var r = 0; r < 7; r++) for (var b = 0; b < 5; b++) if (gl[r] & (16 >> b)) g.fillRect(x0 + (i * 6 + b) * s + dx, y0 + r * s + dy, s, s);
        }
      };
      if (outline) { for (var ox = -1; ox <= 1; ox++) for (var oy = -1; oy <= 2; oy++) if (ox || oy) paint(ox * s, oy * s, outline); }
      paint(0, 0, col);
      return { x: x0, y: y0, w: w, h: 7 * s };
    }
    function hdText(g, str, x, y, fs, col, outline) {
      g.font = hdFont(fs); g.textAlign = 'center'; g.textBaseline = 'middle';
      if (outline) { g.lineJoin = 'round'; g.lineWidth = Math.max(2, fs * 0.28); g.strokeStyle = outline; g.strokeText(String(str), x, y + fs * 0.04); }
      g.fillStyle = col; g.fillText(String(str), x, y + fs * 0.04);
    }
    function label(g, str, x, y, role, col, outline, L) {
      if (look() === 'pixel') return bitmapText(g, str, x, y, pixScale(L, role), col, outline);
      hdText(g, str, x, y, fontPx(L, role), col, outline);
    }
    function doorLabel(p) {
      var d = S.set.doors[S.order[p]];
      if (d.label) return d.label;
      if (P.labels === 'letters') return String.fromCharCode(65 + p);
      if (P.labels === 'none') return '';
      return ['I', 'II', 'III'][p] || String(p + 1);
    }
    function paintText(g, L, lk) {
      var u = L.u, Pn = L.panel;
      g.save();
      if (lk === 'pixel') g.imageSmoothingEnabled = false;
      if (P.title !== 'off') label(g, S.set.title, Pn.x + Pn.w / 2, L.titleY, 'title', '#fff4d8', '#3a0e10', L);
      L.doors.forEach(function (r, p) {
        var st = doorState(p), fw = Math.max(2, r.w * 0.13), lift = (st.sel ? 1.5 * u * (0.5 + 0.5 * Math.sin(clock / 220)) : 0);
        var t = platePos() === p ? '' : doorLabel(p);
        if (t) label(g, t, r.x + r.w / 2, r.y - lift - fw - 5.5 * u, 'plaque', '#2a160a', null, L);
      });
      var p = platePos();
      if (p >= 0) {
        var R = plateRect(L, p), e = plateAnim();
        if (e > 0.6) {
          var d = S.set.doors[S.order[p]];
          g.save(); g.globalAlpha *= clamp((e - 0.6) / 0.4, 0, 1);
          if (lk === 'pixel') label(g, d.outcome.text, R.x + R.w / 2, R.y + R.h / 2, 'plate', '#ffffff', '#1a0e14', L);
          else hdText(g, d.outcome.text, R.x + R.w / 2, R.y + R.h / 2, R.fs, '#ffffff', '#1a0e14');
          g.restore();
          drawnRects.push({ kind: 'plate', x: R.x, y: R.y, w: R.w, h: R.h });
        }
      }
      // footer: what to do now
      var foot = '';
      if (S.stage === 'choose') foot = S.tries ? 'TRY ANOTHER DOOR' : (lk === 'pixel' ? 'PICK A DOOR' : 'TAP A DOOR');
      if (S.stage === 'win' || (S.stage === 'exit' && S.result)) foot = 'WELL PICKED!';
      if (S.stage === 'lose' || (S.stage === 'exit' && S.result === false)) foot = 'NO LUCK THIS TIME';
      if (foot) {
        var fy = L.floorY + (Pn.y + Pn.h - L.floorY) * 0.5;
        var pulse = S.stage === 'choose' ? 0.75 + 0.25 * Math.sin(clock / 160) : 1;
        g.save(); g.globalAlpha *= pulse;
        label(g, foot, Pn.x + Pn.w / 2, fy, 'title', S.stage === 'choose' ? '#fff4d8' : S.result === false || S.stage === 'lose' ? '#ff9a8a' : '#ffe070', '#140a10', L);
        g.restore();
      }
      g.restore();
    }

    return {
      open: open, busy: busy, update: update, key: key, tap: tap, point: point, choose: function (pos) { return choose(pos); },
      draw: draw, clear: clear, state: state, lastDrawn: function () { return drawnRects.slice(); },
      setParams: function (p) { setP(p || {}); }, params: function () { return Object.assign({}, P); },
      sets: function () { return sets.map(function (s) { return JSON.parse(JSON.stringify(s)); }); },
      setView: function (v) { if (v) { view.w = num(v.w, view.w); view.h = num(v.h, view.h); } },
      layout: function () { return S ? layout(view, S.order.length, uiList(), avoidList()) : null; },
      version: VERSION
    };
  }

  var API = { create: create, check: check, pixelate: function (c, x, y, w, h, o) { try { pixelize(c, x | 0, y | 0, w | 0, h | 0, o); return true; } catch (e) { return false; } }, simulate: simulate, order: order, layout: layout, normSet: normSet,
    SETS: SETS, FX: FX, LOOKS: LOOKS, defaults: DEFAULTS, timings: T, version: VERSION };
  root.GameDNA_PickDoor = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
