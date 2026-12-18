/* GameDNA_DropSort (P-02 drop-sort, v1.0.0): a falling-item sort round for a 360 x 640 portrait field.
 * Items fall in lanes, one lane per bin; the player swipes or taps to send each item into the right bin. Right bins
 * pop and score with a streak multiplier, wrong bins buzz and spit the item back out (a strike); streaks speed the
 * fall up along a speed curve. A round lasts rules.roundMs (30-45 s) or ends after rules.strikes wrong sorts, then a
 * score card with 0-3 stars. Skins (items, bins, labels, colours, brand, art keys) and rules are plain data; a brand
 * changes only data and art. Deterministic from a seed and the update() clock; draw() never changes state.
 * One classic script, no dependencies, ASCII only. API: module/README.md. */
(function (root) {
  'use strict';
  var W = 360, H = 640, HUD_H = 64, BIN_BOTTOM = 604, TOAST_Y = 622; // the toast sits on the counter strip under the bins: nothing falls there
  var VERSION = '1.0.0';

  // ---------------------------------------------------------------- default rules (data)
  var RULES = {
    roundMs: 40000,          // round length (30000-45000)
    introMs: 1500,           // READY / SORT! before the first item
    strikes: 3,              // wrong sorts that end the round early (0 = never)
    points: 100,             // per correct sort, times the multiplier
    multEvery: 4,            // the multiplier grows by 1 every N streak
    multMax: 4,
    bands: [4000, 9000, 13500], // score for 1, 2, 3 stars (ascending; perfect play scores about 16400)
    speed: [                 // speed curve: the highest row whose streak <= current streak is used
      { streak: 0, fall: 92, gap: 1250 },
      { streak: 3, fall: 112, gap: 1100 },
      { streak: 6, fall: 136, gap: 960 },
      { streak: 10, fall: 164, gap: 840 },
      { streak: 15, fall: 196, gap: 740 }
    ],
    flyMs: 240,              // a flung item reaches its bin in this time
    endHoldMs: 700           // from time-up / strike-out to the score card
  };

  // ---------------------------------------------------------------- neutral fallback skin (code-drawn art only)
  var FALLBACK_SKIN = {
    id: 'plain', name: 'Sort It',
    palette: { ink: '#3b2a20', paper: '#fff8ec', panel: '#fffaf1', edge: '#d9c3a3', accent: '#e8833a', good: '#3fa35b', bad: '#d8473b', sky: '#cfe8f3', ground: '#c99a64' },
    bins: [{ id: 'red', label: 'Red', color: '#d8573f' }, { id: 'green', label: 'Green', color: '#4f9a52' }, { id: 'blue', label: 'Blue', color: '#3f78c8' }],
    items: [{ id: 'red-ball', name: 'Red ball', bin: 'red', color: '#e0583c' }, { id: 'green-ball', name: 'Green ball', bin: 'green', color: '#58a85a' },
      { id: 'blue-ball', name: 'Blue ball', bin: 'blue', color: '#4a83d4' }],
    copy: { title: 'Sort It', how: 'Swipe or tap the right bin', win: 'All sorted!', lose: 'Mixed up!' }
  };

  // ---------------------------------------------------------------- helpers
  function rng(seed) { var a = (seed >>> 0) || 1; return function () { a = (a + 0x6D2B79F5) | 0; var t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  function num(v, d) { return v == null || v === '' || isNaN(+v) ? d : +v; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function ease(t) { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); }
  function backOut(t) { t = clamp(t, 0, 1); var s = 1.7; t -= 1; return t * t * ((s + 1) * t + s) + 1; }
  function merge(a, b) { var o = {}, k; for (k in a) o[k] = a[k]; if (b) for (k in b) if (b[k] !== undefined) o[k] = b[k]; return o; }
  function safe(fn, self, args, st, key) { if (typeof fn !== 'function') return undefined; try { return fn.apply(self, args || []); } catch (e) { st[key || 'cbErrors']++; try { console.warn('[drop-sort] callback error', e); } catch (e2) { } return undefined; } }
  function hexRgb(h) { h = String(h || '#888').replace('#', ''); if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2]; var n = parseInt(h, 16) || 0; return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
  function shade(h, k) { var c = hexRgb(h); var f = function (v) { return Math.round(k < 0 ? v * (1 + k) : v + (255 - v) * k); }; return 'rgb(' + f(c[0]) + ',' + f(c[1]) + ',' + f(c[2]) + ')'; }
  function rgba(h, a) { var c = hexRgb(h); return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')'; }
  function rr(ctx, x, y, w, h, r) { r = Math.min(r, w / 2, h / 2); ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
  function imgOk(im) { return !!(im && (im.naturalWidth || im.width) && (im.complete === undefined || im.complete)); }

  // ---------------------------------------------------------------- content checker (pure, works in Node)
  function checkContent(content) {
    content = content || {};
    var skin = content.skin || FALLBACK_SKIN, rules = merge(RULES, content.rules || {}), errors = [], warnings = [];
    var bins = skin.bins || [], items = skin.items || [], ids = {}, binIds = {};
    if (bins.length < 2 || bins.length > 4) errors.push('skin ' + skin.id + ': needs 2-4 bins, has ' + bins.length);
    bins.forEach(function (b, i) {
      if (!b || !b.id) { errors.push('bin ' + i + ' has no id'); return; }
      if (binIds[b.id]) errors.push('bin id repeated: ' + b.id); binIds[b.id] = 1;
      if (!b.label || String(b.label).length > 12) errors.push('bin ' + b.id + ': label missing or longer than 12 characters');
    });
    items.forEach(function (it, i) {
      if (!it || !it.id) { errors.push('item ' + i + ' has no id'); return; }
      if (ids[it.id]) errors.push('item id repeated: ' + it.id); ids[it.id] = 1;
      if (!binIds[it.bin]) errors.push('item ' + it.id + ': bin "' + it.bin + '" does not exist');
      if (it.weight != null && !(+it.weight > 0)) errors.push('item ' + it.id + ': weight must be > 0');
    });
    bins.forEach(function (b) { if (b && b.id && !items.some(function (it) { return it && it.bin === b.id; })) errors.push('bin ' + b.id + ' has no items'); });
    if (!(rules.roundMs >= 30000 && rules.roundMs <= 45000)) errors.push('roundMs must be 30000-45000 (a round is 30-45 s), is ' + rules.roundMs);
    var bd = rules.bands || [];
    if (bd.length !== 3 || !(bd[0] > 0 && bd[0] < bd[1] && bd[1] < bd[2])) errors.push('bands must be three ascending scores > 0');
    var sp = rules.speed || [];
    if (!sp.length || sp[0].streak !== 0) errors.push('speed curve must start at streak 0');
    for (var i = 1; i < sp.length; i++) {
      if (!(sp[i].streak > sp[i - 1].streak)) errors.push('speed curve streaks must ascend (row ' + i + ')');
      if (!(sp[i].fall >= sp[i - 1].fall)) errors.push('speed curve: fall must not slow down as the streak grows (row ' + i + ')');
      if (!(sp[i].gap <= sp[i - 1].gap)) errors.push('speed curve: gap must not grow as the streak grows (row ' + i + ')');
    }
    sp.forEach(function (r, i) {
      if (!(r.fall >= 40 && r.fall <= 400)) errors.push('speed row ' + i + ': fall 40-400 px/s');
      if (!(r.gap >= 450)) errors.push('speed row ' + i + ': gap >= 450 ms');
      var size = itemSize(bins.length || 3);
      if (r.fall * r.gap / 1000 < size + 8) errors.push('speed row ' + i + ': items in one lane could overlap (fall x gap < item size)');
    });
    if (!(rules.strikes >= 0 && rules.strikes <= 9)) errors.push('strikes must be 0-9');
    return { ok: errors.length === 0, errors: errors, warnings: warnings };
  }
  function itemSize(n) { return n >= 4 ? 56 : 64; }

  // ---------------------------------------------------------------- create
  function create(opts) {
    opts = opts || {};
    var st = { cbErrors: 0, drawErrors: 0, sorted: 0, correct: 0, wrong: 0, flings: 0, moves: 0, spawned: 0 };
    var skin = opts.skin && opts.skin.bins ? opts.skin : FALLBACK_SKIN;
    var rules = merge(RULES, opts.rules || {});
    var params = opts.params || {};
    if (params.roundSec != null) rules.roundMs = num(params.roundSec, 40) * 1000;
    if (params.strikes != null) rules.strikes = num(params.strikes, 3);
    var speedK = num(params.speed, 1), showPops = opts.pops !== false;
    var art = opts.art || {};
    var pal = merge(FALLBACK_SKIN.palette, skin.palette || {});
    var SK = null;
    try { SK = root.GameDNA_Skin && opts.uiSkin ? root.GameDNA_Skin.resolve(opts.uiSkin) : null; } catch (e) { SK = null; }
    var FONT = (SK && SK.fonts && SK.fonts.ui && !SK.pixel) ? SK.fonts.ui : '"Trebuchet MS", "Avenir Next", "Segoe UI", system-ui, sans-serif';
    var lib = { bins: (skin.bins || []).slice(), items: (skin.items || []).slice() };
    var S = null, autoMode = null, R = rng(1);

    function binIndex(id) { for (var i = 0; i < lib.bins.length; i++) if (lib.bins[i].id === id) return i; return -1; }
    function itemDef(id) { for (var i = 0; i < lib.items.length; i++) if (lib.items[i].id === id) return lib.items[i]; return null; }
    function nB() { return lib.bins.length || 3; }
    function laneW() { return W / nB(); }
    function laneX(i) { return (i + 0.5) * laneW(); }
    function size() { return itemSize(nB()); }
    function binGeom(i) {
      var b = lib.bins[i] || {}, im = art[b.art], lw = laneW(), w = Math.min(lw * 0.9, 116);
      var asp = imgOk(im) ? (im.naturalHeight || im.height) / (im.naturalWidth || im.width) : 1.08;
      var h = Math.min(w * asp, 136); if (h < w * asp) w = h / asp;
      var x = laneX(i) - w / 2, y = BIN_BOTTOM - h;
      var mouth = y + h * num(b.mouth, imgOk(im) ? 0.16 : 0.12);
      return { x: x, y: y, w: w, h: h, mouth: mouth, cx: laneX(i) };
    }
    function mouthY() { var m = 1e9; for (var i = 0; i < nB(); i++) m = Math.min(m, binGeom(i).mouth); return m; }
    function speedRow(streak) { var sp = rules.speed, r = sp[0], i; for (i = 0; i < sp.length; i++) if (streak >= sp[i].streak) r = sp[i]; return r; }
    function speedLevel(streak) { var sp = rules.speed, l = 0, i; for (i = 0; i < sp.length; i++) if (streak >= sp[i].streak) l = i; return l; }
    function emit(ev) { ev.t = S ? S.t : 0; safe(opts.onEvent, null, [ev], st); }

    function reset(seed) {
      R = rng(num(seed, 1));
      S = { seed: num(seed, 1), t: 0, phase: 'intro', phaseT: 0, items: [], fx: [], pops: [], nextId: 1, nextSpawn: rules.introMs, score: 0, shown: 0, streak: 0,
        best: 0, strikes: 0, level: 0, toast: null, banner: { text: 'Ready?', t: 0, kind: 'intro' }, bins: [], ended: false, result: null, stars: 0,
        endAt: 0, cardT: 0, lastLane: -1, spawnCount: 0, ai: { wait: 0, wrongDone: false, n: 0 }, input: [], hintDone: false, endInfo: null };
      for (var i = 0; i < nB(); i++) S.bins.push({ bump: 0, shake: 0, glow: 0 });
    }
    reset(opts.seed);

    function start(o) { o = o || {}; reset(o.seed != null ? o.seed : S.seed); emit({ kind: 'start', seed: S.seed, skin: skin.id, bins: lib.bins.map(function (b) { return b.id; }) }); return api; }

    function weightedItem() {
      var tot = 0, i, its = lib.items; for (i = 0; i < its.length; i++) tot += num(its[i].weight, 1);
      var r = R() * tot; for (i = 0; i < its.length; i++) { r -= num(its[i].weight, 1); if (r <= 0) return its[i]; } return its[its.length - 1];
    }
    function spawn() {
      if (!lib.items.length) return;
      var def = weightedItem(), n = nB(), lane = Math.floor(R() * n);
      if (lane === S.lastLane && n > 1) lane = (lane + 1 + Math.floor(R() * (n - 1))) % n;
      S.lastLane = lane;
      var sz = size(), it = { id: 'i' + (S.nextId++), item: def.id, bin: def.bin, lane: lane, x: laneX(lane), y: HUD_H - sz * 0.5 - 2, state: 'fall', t: 0,
        fx0: 0, fy0: 0, ftx: 0, fty: 0, flyT: 0, vx: 0, vy: 0, rot: 0, vr: 0, wob: R() * 6.28, target: -1, sinkT: 0, how: '' };
      if (binIndex(def.bin) < 0) emit({ kind: 'badItem', item: def.id, bin: def.bin });
      S.items.push(it); S.spawnCount++; st.spawned++;
      emit({ kind: 'spawn', id: it.id, item: def.id, bin: def.bin, lane: lane, x: it.x, y: it.y });
    }
    function active() {
      var best = null; for (var i = 0; i < S.items.length; i++) { var it = S.items[i]; if (it.state === 'fall' && (!best || it.y > best.y)) best = it; } return best;
    }
    function itemAt(x, y) {
      var sz = size(), best = null, bd = 1e9;
      for (var i = 0; i < S.items.length; i++) { var it = S.items[i]; if (it.state !== 'fall') continue; var d = Math.hypot(it.x - x, it.y - y); if (d < sz * 0.75 && d < bd) { bd = d; best = it; } }
      return best;
    }
    function moveItem(it, dir) {
      if (!it || it.state !== 'fall') return false;
      var l = clamp(it.lane + dir, 0, nB() - 1); if (l === it.lane) return false;
      it.lane = l; st.moves++; emit({ kind: 'move', id: it.id, lane: l }); return true;
    }
    function setLane(it, l) { if (!it || it.state !== 'fall') return false; l = clamp(l | 0, 0, nB() - 1); if (l === it.lane) return false; it.lane = l; st.moves++; emit({ kind: 'move', id: it.id, lane: l }); return true; }
    function fling(it, bi, how) {
      if (!it || it.state !== 'fall') return false;
      bi = clamp(bi == null ? it.lane : bi, 0, nB() - 1);
      var g = binGeom(bi);
      it.state = 'fly'; it.flyT = 0; it.fx0 = it.x; it.fy0 = it.y; it.ftx = g.cx; it.fty = g.mouth; it.target = bi; it.lane = bi; it.how = how || 'drop';
      st.flings++; emit({ kind: 'drop', id: it.id, bin: lib.bins[bi].id, lane: bi, how: it.how }); return true;
    }
    function resolve(it, bi) {
      var b = lib.bins[bi], ok = b && b.id === it.bin, g = binGeom(bi), sb = S.bins[bi];
      st.sorted++;
      var ev = { kind: 'sort', id: it.id, item: it.item, bin: b ? b.id : null, want: it.bin, correct: ok, x: g.cx, y: g.mouth, target: 'bin-' + (b ? b.id : bi), how: it.how };
      if (ok) {
        S.streak++; S.best = Math.max(S.best, S.streak); st.correct++;
        var mult = Math.min(rules.multMax, 1 + Math.floor((S.streak - 1) / rules.multEvery));
        var pts = rules.points * mult; S.score += pts;
        ev.points = pts; ev.mult = mult; ev.streak = S.streak; ev.amount = pts;
        it.state = 'in'; it.sinkT = 0; it.x = g.cx; it.y = g.mouth - 4;
        sb.bump = 1; sb.glow = 1;
        retirePops(bi);
        if (showPops) S.pops.push({ text: '+' + pts, sub: mult > 1 ? 'x' + mult : '', x: g.cx, y: g.y - 8, t: 0, kind: 'good', bin: bi });
        burst(g.cx, g.mouth, b.color || pal.accent, 12, 1);
        var lv = speedLevel(S.streak);
        if (lv > S.level) { S.level = lv; S.toast = { text: 'Faster!', t: 0 }; emit({ kind: 'speed', level: lv, streak: S.streak }); }
      } else {
        st.wrong++; S.streak = 0; S.level = speedLevel(0); S.strikes++; if (S.toast && S.toast.t < 1000) S.toast.t = 1000;
        ev.points = 0; ev.amount = 0; ev.streak = 0; ev.strike = S.strikes;
        it.state = 'out'; it.outT = 0; it.x = g.cx; it.y = g.mouth - 6; it.vy = -790; it.vx = (g.cx < W / 2 ? 1 : g.cx > W / 2 ? -1 : (R() < 0.5 ? -1 : 1)) * (55 + R() * 35); it.vr = (it.vx > 0 ? 1 : -1) * 7.5;
        sb.shake = 1;
        retirePops(bi);
        if (showPops) S.pops.push({ text: 'Nope!', sub: '', x: g.cx, y: g.y - 8, t: 0, kind: 'bad', bin: bi });
        burst(g.cx, g.mouth, pal.bad, 8, 0);
      }
      emit(ev); safe(opts.onSort, null, [ev], st);
      if (!ok) { emit({ kind: 'strike', n: S.strikes, of: rules.strikes }); if (rules.strikes > 0 && S.strikes >= rules.strikes) endRound('strikeout'); }
    }
    function puff(x, y) { for (var i = 0; i < 9; i++) { var a = i / 9 * 6.283, v = 70 + R() * 50; S.fx.push({ x: x + Math.cos(a) * 10, y: y + Math.sin(a) * 10, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 60, t: 0, life: 380 + R() * 160, c: i % 2 ? '#ffffff' : '#f3e6d2', r: 4 + R() * 3, good: 0, rot: 0, puff: 1 }); } }
    function retirePops(bi) { for (var i = 0; i < S.pops.length; i++) { var p = S.pops[i]; if (p.bin === bi && p.end == null) p.end = p.t; } }
    function burst(x, y, color, n, good) {
      for (var i = 0; i < n; i++) {
        var a = -Math.PI / 2 + (R() - 0.5) * 2.4, v = 120 + R() * 170;
        S.fx.push({ x: x + (R() - 0.5) * 20, y: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, t: 0, life: 520 + R() * 320, c: i % 3 === 0 ? '#ffffff' : color, r: 2 + R() * 3, good: good, rot: R() * 6 });
      }
    }
    function endRound(why) {
      if (S.phase === 'end' || S.phase === 'card') return;
      S.phase = 'end'; S.phaseT = 0; S.why = why;
      var stars = 0; for (var i = 0; i < 3; i++) if (S.score >= rules.bands[i]) stars = i + 1;
      if (why !== 'time') stars = 0;   // a round lost on chances earns no stars (no mixed message on the card)
      S.stars = stars; S.result = (why === 'time' && stars >= 1) ? 'win' : 'lose';
      S.banner = { text: why === 'time' ? "Time's up!" : 'Out of chances!', t: 0, kind: why };
      emit({ kind: why === 'time' ? 'timeup' : 'strikeout', score: S.score });
    }
    function finish() {
      S.phase = 'card'; S.cardT = 0; S.ended = true;
      var info = { result: S.result, score: S.score, stars: S.stars, best: S.best, correct: st.correct, wrong: st.wrong, sorted: st.sorted, why: S.why, ms: S.t };
      S.endInfo = info;
      emit({ kind: 'end', result: S.result, score: S.score, stars: S.stars, why: S.why });
      safe(opts.onEnd, null, [S.result, info], st);
    }

    // ------------------------------------------------ autoplayer (perfect, demo = one funny wrong sort first, random, passive)
    function aiStep(dt) {
      if (!autoMode || S.phase !== 'play') return;
      var ai = S.ai; ai.wait -= dt; if (ai.wait > 0) return;
      var it = active();
      if (autoMode === 'random') {
        ai.wait = 280 + R() * 420; if (!it) return;
        var r = R(), n = nB();
        if (r < 0.3) moveItem(it, -1); else if (r < 0.6) moveItem(it, 1); else if (r < 0.8) fling(it, it.lane, 'drop'); else fling(it, Math.floor(R() * n), 'tap');
        return;
      }
      if (autoMode === 'passive' || !it) { ai.wait = 120; return; }
      var want = binIndex(it.bin);
      if (autoMode === 'demo' && !ai.wrongDone && S.spawnCount >= 2 && it.id === 'i2') want = (want + 1) % nB();
      if (it.lane !== want) { moveItem(it, want > it.lane ? 1 : -1); ai.wait = 170; return; }
      if (it.y > HUD_H + 120 || (autoMode === 'demo' && it.id === 'i2' && it.y > HUD_H + 70)) {
        if (autoMode === 'demo' && it.id === 'i2') ai.wrongDone = true;
        fling(it, want, 'drop'); ai.wait = 220; return;
      }
      ai.wait = 60;
    }

    // ------------------------------------------------ update (the only place state changes)
    function update(dt) {
      dt = num(dt, 0); if (!(dt > 0) || !S) return;
      if (dt > 100) dt = 100;
      S.t += dt; S.phaseT += dt;
      var sz = size(), i, it;
      if (S.banner) S.banner.t += dt;
      if (S.toast) { S.toast.t += dt; if (S.toast.t > 1300) S.toast = null; }
      if (S.phase === 'intro') {
        if (S.phaseT > rules.introMs * 0.55 && S.banner && S.banner.kind === 'intro') S.banner = { text: 'Sort!', t: 0, kind: 'go' };
        if (S.phaseT >= rules.introMs) { S.phase = 'play'; S.phaseT = 0; S.playT = 0; S.nextSpawn = 0; emit({ kind: 'go' }); }
      }
      if (S.phase === 'play') {
        S.playT = (S.playT || 0) + dt;
        S.nextSpawn -= dt;
        if (S.nextSpawn <= 0 && S.playT < rules.roundMs - 1200) { spawn(); S.nextSpawn += speedRow(S.streak).gap / speedK; }
        aiStep(dt);
        if (S.playT >= rules.roundMs) endRound('time');
      }
      var fall = speedRow(S.streak).fall * speedK, my = mouthY();
      for (i = 0; i < S.items.length; i++) {
        it = S.items[i]; it.t += dt;
        if (it.state === 'fall') {
          if (S.phase !== 'play') { it.state = 'poof'; it.sinkT = 0; continue; }
          it.y += fall * dt / 1000;
          var tx = laneX(it.lane); it.x += (tx - it.x) * (1 - Math.exp(-dt / 55)); if (Math.abs(tx - it.x) < 0.2) it.x = tx;
          if (it.y + sz * 0.32 >= my) { fling(it, it.lane, 'land'); it.flyT = flyMs(); }
        }
        if (it.state === 'fly') {
          it.flyT += dt; var k = clamp(it.flyT / flyMs(it), 0, 1);
          it.x = it.fx0 + (it.ftx - it.fx0) * ease(k);
          it.y = it.fy0 + (it.fty - it.fy0) * k * k - Math.sin(k * Math.PI) * Math.min(40, Math.abs(it.ftx - it.fx0) * 0.25);
          it.rot = Math.sin(k * Math.PI) * 0.25 * (it.ftx >= it.fx0 ? 1 : -1);
          if (k >= 1) { it.rot = 0; resolve(it, it.target); }
        } else if (it.state === 'in') { it.sinkT += dt; if (it.sinkT > 260) it.state = 'gone'; }
        else if (it.state === 'out') { it.outT += dt; it.vy += 1500 * dt / 1000; it.x += it.vx * dt / 1000; it.y += it.vy * dt / 1000; it.rot += it.vr * dt / 1000;
          if (it.vy > 260) { it.state = 'poof'; it.sinkT = 0; puff(it.x, it.y); } }
        else if (it.state === 'poof') { it.sinkT += dt; if (it.sinkT > 360) it.state = 'gone'; }
      }
      S.items = S.items.filter(function (x) { return x.state !== 'gone'; });
      for (i = 0; i < S.bins.length; i++) { var b = S.bins[i]; b.bump = Math.max(0, b.bump - dt / 420); b.shake = Math.max(0, b.shake - dt / 520); b.glow = Math.max(0, b.glow - dt / 600); }
      for (i = 0; i < S.fx.length; i++) { var p = S.fx[i]; p.t += dt; p.vy += (p.puff ? 120 : 900) * dt / 1000; p.x += p.vx * dt / 1000; p.y += p.vy * dt / 1000; p.rot += dt / 120; }
      S.fx = S.fx.filter(function (p) { return p.t < p.life; });
      for (i = 0; i < S.pops.length; i++) S.pops[i].t += dt;
      S.pops = S.pops.filter(function (p) { return p.t < 1000 && (p.end == null || p.t - p.end < 90); });
      // the shown score counts up toward the real one (derived in update so a frozen frame equals play)
      if (S.shown < S.score) S.shown = Math.min(S.score, S.shown + Math.max(4, (S.score - S.shown) * dt / 140));
      if (S.phase === 'end' && S.phaseT >= rules.endHoldMs && !S.items.some(function (x) { return x.state === 'fly'; })) finish();
      if (S.phase === 'card') S.cardT += dt;
    }
    function flyMs(it) { return it && it.how === 'land' ? 130 : rules.flyMs; }

    // ------------------------------------------------ input (actions and pointer in field px)
    function press(action) {
      if (!S || S.phase !== 'play') return false;
      var it = active(); if (!it) return false;
      if (action === 'left') return moveItem(it, -1);
      if (action === 'right') return moveItem(it, 1);
      if (action === 'drop') return fling(it, it.lane, 'drop');
      var m = /^bin(\d)$/.exec(action || ''); if (m) return fling(it, +m[1], 'tap');
      return false;
    }
    var ptr = null;
    function binAt(x, y) { for (var i = 0; i < nB(); i++) { var g = binGeom(i); if (x >= g.x - 6 && x <= g.x + g.w + 6 && y >= g.y - 18 && y <= g.y + g.h + 10) return i; } return -1; }
    function pointer(type, x, y) {
      if (!S) return false;
      if (type === 'down') { ptr = { x: x, y: y, it: S.phase === 'play' ? itemAt(x, y) : null }; return true; }
      if (type === 'cancel') { ptr = null; return false; }
      if (type !== 'up' || !ptr) return false;
      var p = ptr; ptr = null; if (S.phase !== 'play') return false;
      var dx = x - p.x, dy = y - p.y, it = active();   // swipes and taps always steer the glowing (lowest) item
      if (!it) return false;
      if (Math.abs(dx) > 22 && Math.abs(dx) > Math.abs(dy)) { var steps = Math.max(1, Math.round(Math.abs(dx) / laneW())); return setLane(it, it.lane + (dx > 0 ? steps : -steps)); }
      if (dy > 26 && dy > Math.abs(dx)) return fling(it, it.lane, 'swipe');
      if (Math.abs(dx) <= 22 && Math.abs(dy) <= 26) {
        var bi = binAt(x, y); if (bi >= 0) return fling(active() || it, bi, 'tap');
        if (y > HUD_H) return setLane(active() || it, Math.floor(x / laneW()));
      }
      return false;
    }

    // ------------------------------------------------ drawing
    var cache = {};
    function drawBackdrop(ctx) {
      var im = art[skin.backdrop];
      if (imgOk(im)) {
        var iw = im.naturalWidth || im.width, ih = im.naturalHeight || im.height, k = Math.max(W / iw, H / ih);
        ctx.drawImage(im, (W - iw * k) / 2, (H - ih * k) / 2, iw * k, ih * k);
      } else {
        var g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, shade(pal.sky, 0.25)); g.addColorStop(0.75, pal.sky); g.addColorStop(0.78, pal.ground); g.addColorStop(1, shade(pal.ground, -0.25));
        ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = rgba('#ffffff', 0.35); for (var i = 0; i < 5; i++) { ctx.beginPath(); ctx.ellipse(40 + i * 80, 120 + (i % 2) * 40, 46, 14, 0, 0, 6.29); ctx.fill(); }
        ctx.fillStyle = shade(pal.ground, -0.12); ctx.fillRect(0, H * 0.78, W, 6);
      }
    }
    function drawLanes(ctx) {
      var it = S.phase === 'play' ? active() : null, n = nB(), lw = laneW(), my = mouthY();
      for (var i = 1; i < n; i++) { ctx.fillStyle = 'rgba(255,255,255,0.22)'; ctx.fillRect(i * lw - 0.75, HUD_H + 6, 1.5, my - HUD_H - 20); }
      if (it) {
        var x = laneX(it.lane), top = it.y + size() * 0.45, g = ctx.createLinearGradient(0, top, 0, my);
        var bc = (lib.bins[it.lane] || {}).color || pal.accent;
        g.addColorStop(0, rgba('#ffffff', 0)); g.addColorStop(0.35, rgba('#ffffff', 0.22)); g.addColorStop(1, rgba('#ffffff', 0.5));
        ctx.fillStyle = g; rr(ctx, x - lw * 0.3, top, lw * 0.6, Math.max(0, my - top), 10); ctx.fill();
        ctx.strokeStyle = rgba(bc, 0.55); ctx.lineWidth = 2; ctx.setLineDash([6, 7]); ctx.lineDashOffset = -S.t / 40;
        ctx.beginPath(); ctx.moveTo(x - lw * 0.3, top + 30); ctx.lineTo(x - lw * 0.3, my - 6); ctx.moveTo(x + lw * 0.3, top + 30); ctx.lineTo(x + lw * 0.3, my - 6); ctx.stroke(); ctx.setLineDash([]);
        var cy2 = my - 14, cw = 9; ctx.fillStyle = rgba('#ffffff', 0.85); ctx.beginPath(); ctx.moveTo(x - cw, cy2 - 6); ctx.lineTo(x, cy2 + 2); ctx.lineTo(x + cw, cy2 - 6); ctx.lineTo(x + cw, cy2 - 1); ctx.lineTo(x, cy2 + 7); ctx.lineTo(x - cw, cy2 - 1); ctx.closePath(); ctx.fill();
      }
    }
    function drawItemArt(ctx, def, sz) {
      var im = def && art[def.art];
      if (imgOk(im)) { var iw = im.naturalWidth || im.width, ih = im.naturalHeight || im.height, k = sz / Math.max(iw, ih); ctx.drawImage(im, -iw * k / 2, -ih * k / 2, iw * k, ih * k); return; }
      if (def && typeof def.draw === 'function') { try { def.draw(ctx, sz); } catch (e) { st.drawErrors++; } return; }
      // fallback sticker: cream die-cut border, colour body, highlight, initial
      var c = (def && def.color) || (lib.bins[binIndex(def && def.bin)] || {}).color || pal.accent, r = sz * 0.42;
      ctx.fillStyle = '#fffaf0'; ctx.beginPath(); ctx.arc(0, 0, r + sz * 0.07, 0, 6.29); ctx.fill();
      ctx.strokeStyle = 'rgba(60,40,30,0.55)'; ctx.lineWidth = 1.4; ctx.stroke();
      var g = ctx.createRadialGradient(-r * 0.35, -r * 0.4, r * 0.1, 0, 0, r); g.addColorStop(0, shade(c, 0.35)); g.addColorStop(1, shade(c, -0.18));
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, r, 0, 6.29); ctx.fill();
      ctx.strokeStyle = shade(c, -0.45); ctx.lineWidth = 1.6; ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.55)'; ctx.beginPath(); ctx.ellipse(-r * 0.32, -r * 0.42, r * 0.32, r * 0.18, -0.5, 0, 6.29); ctx.fill();
      ctx.fillStyle = '#ffffff'; ctx.font = '800 ' + Math.round(sz * 0.36) + 'px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String((def && (def.name || def.id)) || '?').charAt(0).toUpperCase(), 0, sz * 0.02);
    }
    function drawItem(ctx, it, hl) {
      var def = itemDef(it.item), sz = size(), sc = 1, a = 1;
      if (it.state === 'in') { var k = clamp(it.sinkT / 260, 0, 1); sc = 1 - 0.35 * k; a = 1; }
      if (it.state === 'poof') { var k2 = clamp(it.sinkT / 360, 0, 1); sc = 1 + 0.25 * k2; a = 1 - k2; }
      if (it.state === 'fall') { var e = Math.min(1, it.t / 160); sc = 0.85 + 0.15 * backOut(e); }
      var y = it.state === 'in' ? it.y + 30 * clamp(it.sinkT / 260, 0, 1) : it.y;
      ctx.save(); ctx.globalAlpha = a; ctx.translate(it.x, y);
            if (hl) {
        var pulse = 0.5 + 0.5 * Math.sin(S.t / 140);
        ctx.strokeStyle = 'rgba(255,255,255,' + (0.65 + 0.3 * pulse) + ')'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(0, 0, sz * 0.58 + pulse * 2, 0, 6.29); ctx.stroke();
        ctx.strokeStyle = rgba(pal.accent, 0.8); ctx.lineWidth = 1.6; ctx.beginPath(); ctx.arc(0, 0, sz * 0.58 + 3 + pulse * 2, 0, 6.29); ctx.stroke();
      }
      var wob = it.state === 'fall' ? Math.sin(it.wob + it.t / 260) * 0.06 : 0;
      if (it.state === 'out') { var st2 = 0.32 * Math.exp(-it.outT / 110); ctx.scale(1 - st2 * 0.6, 1 + st2); }
      ctx.rotate(it.rot + wob); ctx.scale(sc, sc);
      drawItemArt(ctx, def, sz);
      ctx.restore();
    }
    function drawBinArt(ctx, i, g) {
      var b = lib.bins[i], im = art[b.art];
      if (imgOk(im)) { ctx.drawImage(im, g.x, g.y, g.w, g.h); return; }
      // code-drawn painted crate: body with planks, rim, inner shadow, label plate
      var c = b.color || pal.accent, x = g.x, y = g.y + g.h * 0.08, w = g.w, h = g.h * 0.92;
      var body = ctx.createLinearGradient(x, 0, x + w, 0); body.addColorStop(0, shade(c, 0.12)); body.addColorStop(0.55, c); body.addColorStop(1, shade(c, -0.25));
      ctx.fillStyle = 'rgba(40,25,15,0.22)'; ctx.beginPath(); ctx.ellipse(x + w / 2, g.y + g.h, w * 0.52, 7, 0, 0, 6.29); ctx.fill();
      ctx.beginPath(); ctx.moveTo(x + w * 0.04, y + h * 0.1); ctx.lineTo(x + w * 0.96, y + h * 0.1); ctx.lineTo(x + w * 0.9, y + h); ctx.lineTo(x + w * 0.1, y + h); ctx.closePath();
      ctx.fillStyle = body; ctx.fill(); ctx.strokeStyle = shade(c, -0.55); ctx.lineWidth = 2; ctx.stroke();
      ctx.strokeStyle = rgba('#000000', 0.12); ctx.lineWidth = 1.5;
      for (var k = 1; k < 4; k++) { var yy = y + h * 0.1 + (h * 0.9) * k / 4; ctx.beginPath(); ctx.moveTo(x + w * (0.05 + 0.05 * k / 4), yy); ctx.lineTo(x + w * (0.95 - 0.05 * k / 4), yy); ctx.stroke(); }
      ctx.fillStyle = shade(c, -0.6); ctx.beginPath(); ctx.ellipse(x + w / 2, y + h * 0.1, w * 0.46, h * 0.07, 0, 0, 6.29); ctx.fill();
      ctx.fillStyle = shade(c, 0.3); rr(ctx, x, y + h * 0.02, w, h * 0.08, 4); ctx.fill(); ctx.strokeStyle = shade(c, -0.5); ctx.lineWidth = 1.5; ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.25)'; ctx.fillRect(x + w * 0.12, y + h * 0.2, w * 0.06, h * 0.6);
    }
    function plateRect(i, g) {
      var b = lib.bins[i], p = b.plate || (imgOk(art[b.art]) ? [0.5, 0.62, 0.62, 0.2] : [0.5, 0.62, 0.7, 0.22]);
      return { x: g.x + g.w * (p[0] - p[2] / 2), y: g.y + g.h * (p[1] - p[3] / 2), w: g.w * p[2], h: g.h * p[3] };
    }
    function fitText(ctx, text, w, max, weight) {
      var s = max; ctx.font = weight + ' ' + s + 'px ' + FONT;
      while (s > 8 && ctx.measureText(text).width > w) { s -= 0.5; ctx.font = weight + ' ' + s + 'px ' + FONT; }
      return s;
    }
    function drawBin(ctx, i) {
      var g = binGeom(i), sb = S.bins[i], b = lib.bins[i];
      var sq = sb.bump > 0 ? Math.sin((1 - sb.bump) * Math.PI * 2.2) * sb.bump * 0.09 : 0;
      if (sb.shake > 0) sq -= Math.sin((1 - sb.shake) * Math.PI * 3) * sb.shake * 0.12;
      var sh = sb.shake > 0 ? Math.sin((1 - sb.shake) * 46) * 5 * sb.shake : 0;
      ctx.save(); ctx.translate(g.cx + sh, g.y + g.h); ctx.scale(1 + sq, 1 - sq); ctx.rotate(sh * 0.012); ctx.translate(-g.cx, -(g.y + g.h));
      if (sb.glow > 0) { ctx.fillStyle = rgba(b.color || pal.good, 0.35 * sb.glow); ctx.beginPath(); ctx.ellipse(g.cx, g.mouth, g.w * 0.6, 18, 0, 0, 6.29); ctx.fill(); }
      drawBinArt(ctx, i, g);
      var p = plateRect(i, g), label = String(b.label || b.id);
      if (!imgOk(art[b.art])) { ctx.fillStyle = '#fff8ea'; rr(ctx, p.x, p.y, p.w, p.h, 5); ctx.fill(); ctx.strokeStyle = rgba(pal.ink, 0.5); ctx.lineWidth = 1.2; ctx.stroke(); }
      var fs = fitText(ctx, label, p.w * 0.9, Math.min(16, p.h * 0.72), '800');
      ctx.fillStyle = b.ink || pal.ink; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(label, p.x + p.w / 2, p.y + p.h / 2 + fs * 0.04);
      ctx.restore();
      if (sb.shake > 0.05) {
        ctx.save(); ctx.globalAlpha = Math.min(1, sb.shake * 1.6); var cx = g.cx + sh, cy = Math.max(g.y + 14, g.mouth - 2);
        ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 9; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(cx - 13, cy - 13); ctx.lineTo(cx + 13, cy + 13); ctx.moveTo(cx + 13, cy - 13); ctx.lineTo(cx - 13, cy + 13); ctx.stroke();
        ctx.strokeStyle = pal.bad; ctx.lineWidth = 5.5; ctx.stroke(); ctx.restore();
      }
    }
    function drawFx(ctx) {
      for (var i = 0; i < S.fx.length; i++) {
        var p = S.fx[i], a = 1 - p.t / p.life; ctx.globalAlpha = Math.max(0, a); ctx.fillStyle = p.c;
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
        if (p.good) { ctx.fillRect(-p.r, -p.r * 0.5, p.r * 2, p.r); } else { ctx.beginPath(); ctx.arc(0, 0, p.r, 0, 6.29); ctx.fill(); }
        ctx.restore();
      }
      ctx.globalAlpha = 1;
    }
    function drawWorld(ctx) {
      if (!S) return;
      try {
        ctx.save();
        drawBackdrop(ctx); drawLanes(ctx);
        var i, act = S.phase === 'play' ? active() : null;
        for (i = 0; i < S.items.length; i++) if (S.items[i].state === 'in') drawItem(ctx, S.items[i], false);
        for (i = 0; i < nB(); i++) drawBin(ctx, i);
        for (i = 0; i < S.items.length; i++) { var it = S.items[i]; if (it.state === 'fall' || it.state === 'fly' || it.state === 'poof') drawItem(ctx, it, it === act); }
        for (i = 0; i < S.items.length; i++) if (S.items[i].state === 'out') drawItem(ctx, S.items[i], false);
        drawFx(ctx);
        ctx.restore();
      } catch (e) { st.drawErrors++; try { ctx.restore(); } catch (e2) { } }
    }
    function outlinedText(ctx, text, x, y, size, fill, stroke, weight) {
      ctx.font = (weight || '900') + ' ' + size + 'px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round'; ctx.strokeStyle = stroke; ctx.lineWidth = Math.max(3, size * 0.2); ctx.strokeText(text, x, y); ctx.fillStyle = fill; ctx.fillText(text, x, y);
    }
    function panel(ctx, x, y, w, h, r) {
      ctx.save(); ctx.shadowColor = 'rgba(40,25,15,0.28)'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 3;
      ctx.fillStyle = pal.panel; rr(ctx, x, y, w, h, r); ctx.fill(); ctx.restore();
      ctx.strokeStyle = pal.edge; ctx.lineWidth = 2; rr(ctx, x + 1, y + 1, w - 2, h - 2, r - 1); ctx.stroke();
      var g = ctx.createLinearGradient(0, y, 0, y + h * 0.5); g.addColorStop(0, 'rgba(255,255,255,0.7)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g; rr(ctx, x + 3, y + 3, w - 6, h * 0.45, r - 3); ctx.fill();
    }
    function hudLayout() {
      return { score: { x: 8, y: 8, w: 150, h: 48 }, timer: { x: 164, y: 8, w: 80, h: 48 }, lives: { x: 250, y: 8, w: 102, h: 48 } };
    }
    function drawHeart(ctx, x, y, s, full) {
      ctx.save(); ctx.translate(x, y); ctx.beginPath();
      ctx.moveTo(0, s * 0.35); ctx.bezierCurveTo(-s * 0.9, -s * 0.2, -s * 0.45, -s * 0.85, 0, -s * 0.38); ctx.bezierCurveTo(s * 0.45, -s * 0.85, s * 0.9, -s * 0.2, 0, s * 0.35); ctx.closePath();
      if (full) { var g = ctx.createLinearGradient(0, -s * 0.6, 0, s * 0.4); g.addColorStop(0, '#ff8a76'); g.addColorStop(1, pal.bad); ctx.fillStyle = g; ctx.fill(); ctx.strokeStyle = shade(pal.bad, -0.45); ctx.lineWidth = 1.5; ctx.stroke(); ctx.fillStyle = 'rgba(255,255,255,0.6)'; ctx.beginPath(); ctx.ellipse(-s * 0.32, -s * 0.36, s * 0.14, s * 0.09, -0.6, 0, 6.29); ctx.fill(); }
      else { ctx.fillStyle = 'rgba(80,60,50,0.16)'; ctx.fill(); ctx.strokeStyle = 'rgba(80,60,50,0.45)'; ctx.lineWidth = 1.5; ctx.stroke(); }
      ctx.restore();
    }
    function drawFieldUI(ctx) {
      if (!S) return;
      try {
        var L = hudLayout(), fs;
        // score
        panel(ctx, L.score.x, L.score.y, L.score.w, L.score.h, 14);
        ctx.fillStyle = rgba(pal.ink, 0.7); ctx.font = '800 12px ' + FONT; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; ctx.fillText('SCORE', L.score.x + 12, L.score.y + 18);
        ctx.fillStyle = pal.ink; ctx.font = '900 ' + (S.shown >= 9999.5 ? 19 : 22) + 'px ' + FONT; ctx.fillText(String(Math.round(S.shown)), L.score.x + 12, L.score.y + 41);
        var mult = Math.min(rules.multMax, 1 + Math.floor(Math.max(0, S.streak - 1) / rules.multEvery));
        if (S.streak > 0) {
          var bx = L.score.x + L.score.w - 40, by = L.score.y + 9;
          ctx.fillStyle = mult > 1 ? pal.accent : rgba(pal.ink, 0.12); rr(ctx, bx, by, 32, 18, 9); ctx.fill();
          ctx.fillStyle = mult > 1 ? '#ffffff' : pal.ink; ctx.font = '900 12px ' + FONT; ctx.textAlign = 'center'; ctx.fillText('x' + mult, bx + 16, by + 13.5);
          ctx.fillStyle = rgba(pal.ink, 0.75); ctx.font = '800 12px ' + FONT; ctx.textAlign = 'right'; ctx.fillText(S.streak + ' in a row', bx + 32, L.score.y + 41);
        }
        // timer: shrinking pill + seconds
        panel(ctx, L.timer.x, L.timer.y, L.timer.w, L.timer.h, 14);
        var left = Math.max(0, rules.roundMs - (S.phase === 'play' ? (S.playT || 0) : S.phase === 'intro' ? 0 : rules.roundMs));
        var frac = left / rules.roundMs, secs = Math.ceil(left / 1000), warn = secs <= 5 && S.phase === 'play';
        ctx.fillStyle = warn ? pal.bad : pal.ink; ctx.font = '900 22px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
        ctx.fillText(String(secs), L.timer.x + L.timer.w / 2, L.timer.y + 30);
        var tx = L.timer.x + 12, tw = L.timer.w - 24, ty = L.timer.y + 37;
        ctx.fillStyle = rgba(pal.ink, 0.14); rr(ctx, tx, ty, tw, 6, 3); ctx.fill();
        ctx.fillStyle = warn ? pal.bad : pal.good; rr(ctx, tx, ty, Math.max(6, tw * frac), 6, 3); ctx.fill();
        // strikes as hearts (or the speed level when strikes are off)
        panel(ctx, L.lives.x, L.lives.y, L.lives.w, L.lives.h, 14);
        ctx.fillStyle = rgba(pal.ink, 0.7); ctx.font = '800 12px ' + FONT; ctx.textAlign = 'left'; ctx.fillText(rules.strikes > 0 ? 'CHANCES' : 'SPEED', L.lives.x + 12, L.lives.y + 18);
        if (rules.strikes > 0) {
          var n = rules.strikes, sp = Math.min(26, (L.lives.w - 24) / n);
          for (var i = 0; i < n; i++) drawHeart(ctx, L.lives.x + 12 + sp * (i + 0.5), L.lives.y + 34, Math.min(18, sp * 0.8), i < n - S.strikes);
        } else {
          ctx.fillStyle = pal.ink; ctx.font = '900 18px ' + FONT; ctx.fillText('Lv ' + (S.level + 1), L.lives.x + 12, L.lives.y + 41);
        }
        // pops above the bins
        for (var j = 0; j < S.pops.length; j++) {
          var p = S.pops[j], k = p.t / 1000, a = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3, rise = 34 * ease(Math.min(1, k * 1.6));
          if (p.end != null) { a *= Math.max(0, 1 - (p.t - p.end) / 90); rise += (p.t - p.end) * 0.6; }
          var s = 1 + 0.35 * (1 - backOut(Math.min(1, k * 5)));
          ctx.save(); ctx.globalAlpha = a; ctx.translate(p.x, p.y - rise); ctx.scale(s, s);
          outlinedText(ctx, p.text, 0, 0, p.kind === 'good' ? 20 : 19, p.kind === 'good' ? '#ffffff' : '#ffffff', p.kind === 'good' ? shade(pal.good, -0.35) : shade(pal.bad, -0.3));
          if (p.sub) { outlinedText(ctx, p.sub + ' streak', 0, 19, 12, '#fff3c4', shade(pal.accent, -0.45)); }
          ctx.restore();
        }
        // banner and toast
        var bn = S.banner;
        if (bn) {
          var life = bn.kind === 'intro' || bn.kind === 'go' ? 900 : 1e9, bk = bn.t / 260, ba = bn.t > life ? Math.max(0, 1 - (bn.t - life) / 250) : 1;
          if (ba > 0 && (S.phase === 'intro' || bn.kind === 'go' || S.phase === 'end')) {
            var bs = 0.6 + 0.4 * backOut(Math.min(1, bk));
            ctx.save(); ctx.globalAlpha = ba; ctx.translate(W / 2, 250); ctx.scale(bs, bs);
            outlinedText(ctx, bn.text, 0, 0, bn.kind === 'go' ? 50 : 40, '#ffffff', bn.kind === 'strikeout' ? shade(pal.bad, -0.35) : shade(pal.accent, -0.4));
            ctx.restore();
          }
        }
        if (S.toast) {
          var tk = S.toast.t / 1300, ta = tk < 0.75 ? 1 : 1 - (tk - 0.75) / 0.25, tsc = 0.7 + 0.3 * backOut(Math.min(1, S.toast.t / 220));
          ctx.save(); ctx.globalAlpha = ta; ctx.translate(W / 2, TOAST_Y); ctx.scale(tsc, tsc);
          ctx.fillStyle = pal.accent; rr(ctx, -62, -16, 124, 32, 16); ctx.fill(); ctx.strokeStyle = shade(pal.accent, -0.4); ctx.lineWidth = 2; ctx.stroke();
          ctx.fillStyle = '#ffffff'; ctx.font = '900 17px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(S.toast.text, 0, 1);
          ctx.restore();
        }
      } catch (e) { st.drawErrors++; }
    }
    function drawStar(ctx, x, y, r, on, k) {
      ctx.save(); ctx.translate(x, y); var s = on ? 0.4 + 0.6 * backOut(clamp(k, 0, 1)) : 1; ctx.scale(s, s);
      ctx.beginPath(); for (var i = 0; i < 10; i++) { var a = -Math.PI / 2 + i * Math.PI / 5, rad = i % 2 ? r * 0.48 : r; ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad); } ctx.closePath();
      if (on) { var g = ctx.createLinearGradient(0, -r, 0, r); g.addColorStop(0, '#ffe68a'); g.addColorStop(1, '#f0a524'); ctx.fillStyle = g; ctx.fill(); ctx.strokeStyle = '#a35f12'; ctx.lineWidth = 2.5; ctx.lineJoin = 'round'; ctx.stroke(); ctx.fillStyle = 'rgba(255,255,255,0.65)'; ctx.beginPath(); ctx.ellipse(-r * 0.2, -r * 0.35, r * 0.18, r * 0.1, -0.5, 0, 6.29); ctx.fill(); }
      else { ctx.fillStyle = rgba(pal.ink, 0.12); ctx.fill(); ctx.strokeStyle = rgba(pal.ink, 0.35); ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.stroke(); }
      ctx.restore();
    }
    function cardLayout() { return { card: { x: 28, y: 150, w: 304, h: 330 }, button: { x: 80, y: 414, w: 200, h: 50 } }; }
    function drawCard(ctx, o) {
      if (!S || S.phase !== 'card') return;
      o = o || {};
      try {
        var C = cardLayout(), c = C.card, k = backOut(Math.min(1, S.cardT / 380));
        ctx.save(); ctx.fillStyle = 'rgba(30,20,15,' + (0.38 * Math.min(1, S.cardT / 300)) + ')'; ctx.fillRect(0, 0, W, H);
        ctx.translate(W / 2, c.y + c.h / 2); ctx.scale(0.8 + 0.2 * k, 0.8 + 0.2 * k); ctx.translate(-W / 2, -(c.y + c.h / 2));
        panel(ctx, c.x, c.y, c.w, c.h, 22);
        var win = S.result === 'win';
        var head = win ? ((skin.copy && skin.copy.win) || 'All sorted!') : ((skin.copy && skin.copy.lose) || 'Mixed up!');
        var hs = fitText(ctx, head, c.w - 40, 28, '900');
        outlinedText(ctx, head, W / 2, c.y + 38, hs, win ? '#ffffff' : '#ffffff', win ? shade(pal.good, -0.3) : shade(pal.bad, -0.3));
        for (var i = 0; i < 3; i++) drawStar(ctx, W / 2 + (i - 1) * 62, c.y + 98 - (i === 1 ? 8 : 0), i === 1 ? 30 : 25, i < S.stars, (S.cardT - 300 - i * 220) / 260);
        var shownScore = Math.round(S.score * clamp((S.cardT - 200) / 700, 0, 1));
        ctx.fillStyle = rgba(pal.ink, 0.7); ctx.font = '800 12px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic'; ctx.fillText('SCORE', W / 2, c.y + 152);
        ctx.fillStyle = pal.ink; ctx.font = '900 34px ' + FONT; ctx.fillText(String(shownScore), W / 2, c.y + 186);
        var acc = st.sorted ? Math.round(100 * st.correct / st.sorted) : 0;
        var rows = [['Sorted right', st.correct + ' of ' + st.sorted], ['Best streak', String(S.best)], ['Accuracy', acc + '%']];
        ctx.font = '700 14px ' + FONT;
        for (var r = 0; r < rows.length; r++) {
          var ry = c.y + 210 + r * 19; ctx.textAlign = 'left'; ctx.fillStyle = rgba(pal.ink, 0.75); ctx.fillText(rows[r][0], c.x + 44, ry);
          ctx.textAlign = 'right'; ctx.fillStyle = pal.ink; ctx.font = '900 14px ' + FONT; ctx.fillText(rows[r][1], c.x + c.w - 44, ry); ctx.font = '700 14px ' + FONT;
        }
        var bt = C.button, label = o.button || 'Play again', pulse = 1 + 0.03 * Math.sin(S.cardT / 180);
        ctx.save(); ctx.translate(bt.x + bt.w / 2, bt.y + bt.h / 2); ctx.scale(pulse, pulse); ctx.translate(-(bt.x + bt.w / 2), -(bt.y + bt.h / 2));
        ctx.fillStyle = shade(pal.accent, -0.35); rr(ctx, bt.x, bt.y + 4, bt.w, bt.h, 25); ctx.fill();
        var bg = ctx.createLinearGradient(0, bt.y, 0, bt.y + bt.h); bg.addColorStop(0, shade(pal.accent, 0.2)); bg.addColorStop(1, pal.accent);
        ctx.fillStyle = bg; rr(ctx, bt.x, bt.y, bt.w, bt.h, 25); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.35)'; rr(ctx, bt.x + 8, bt.y + 4, bt.w - 16, bt.h * 0.35, 12); ctx.fill();
        ctx.fillStyle = '#ffffff'; ctx.font = '900 19px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(label, bt.x + bt.w / 2, bt.y + bt.h / 2 + 1);
        ctx.restore();
        ctx.restore();
      } catch (e) { st.drawErrors++; try { ctx.restore(); } catch (e2) { } }
    }
    function draw(ctx) { drawWorld(ctx); drawFieldUI(ctx); drawCard(ctx); }

    // ------------------------------------------------ queries
    function anchor(id) {
      if (!S) return null;
      var m = /^bin-(.+)$/.exec(id || '');
      if (m) { var bi = binIndex(m[1]); if (bi < 0 && /^\d+$/.test(m[1])) bi = +m[1]; if (bi < 0 || bi >= nB()) return null; var g = binGeom(bi); return { x: g.cx, y: g.y + g.h / 2, cy: g.y + g.h / 2, top: g.y, left: g.x, w: g.w, h: g.h, footY: g.y + g.h, dead: false }; }
      for (var i = 0; i < S.items.length; i++) { var it = S.items[i]; if (it.id === id) { var s = size(); return { x: it.x, y: it.y, cy: it.y, top: it.y - s / 2, left: it.x - s / 2, w: s, h: s, footY: it.y + s / 2, dead: it.state !== 'fall' && it.state !== 'fly' }; } }
      return null;
    }
    function uiRects() {
      if (!S) return [];
      var L = hudLayout(), out = [{ name: 'score', x: L.score.x, y: L.score.y, w: L.score.w, h: L.score.h }, { name: 'timer', x: L.timer.x, y: L.timer.y, w: L.timer.w, h: L.timer.h }, { name: 'chances', x: L.lives.x, y: L.lives.y, w: L.lives.w, h: L.lives.h }];
      if (S.toast) out.push({ name: 'toast', x: W / 2 - 62, y: TOAST_Y - 16, w: 124, h: 32 });
      if (S.phase === 'intro' || S.phase === 'end') out.push({ name: 'banner', x: 20, y: 222, w: 320, h: 56 });
      if (S.phase === 'card') { var C = cardLayout(); out.push({ name: 'card', x: C.card.x, y: C.card.y, w: C.card.w, h: C.card.h }); out.push({ name: 'button', x: C.button.x, y: C.button.y, w: C.button.w, h: C.button.h }); }
      return out;
    }
    function unitRects() {
      if (!S) return [];
      var out = [], s = size(), i;
      for (i = 0; i < S.items.length; i++) { var it = S.items[i]; if (it.state === 'fall' || it.state === 'fly') out.push({ id: it.id, x: it.x - s / 2, y: it.y - s / 2, w: s, h: s }); }
      for (i = 0; i < nB(); i++) { var g = binGeom(i); out.push({ id: 'bin-' + lib.bins[i].id, x: g.x, y: g.y, w: g.w, h: g.h }); }
      return out;
    }
    function state() {
      if (!S) return {};
      var a = active();
      return { phase: S.phase, t: Math.round(S.t), playT: Math.round(S.playT || 0), score: S.score, stars: S.stars, result: S.result, streak: S.streak, best: S.best, strikes: S.strikes,
        level: S.level, sorted: st.sorted, correct: st.correct, wrong: st.wrong, active: a ? a.id : null, auto: autoMode, skin: skin.id, seed: S.seed,
        items: S.items.map(function (it) { return { id: it.id, item: it.item, bin: it.bin, lane: it.lane, x: Math.round(it.x * 10) / 10, y: Math.round(it.y * 10) / 10, state: it.state }; }),
        bins: lib.bins.map(function (b) { return b.id; }), ended: S.ended, cardTms: Math.round(S.cardT || 0),
        pops: S.pops.filter(function (p) { return p.end == null; }).map(function (p) { return { text: p.text, bin: lib.bins[p.bin] ? lib.bins[p.bin].id : null, t: Math.round(p.t) }; }),
        toast: S.toast ? S.toast.text : null, banner: S.banner && (S.phase === 'intro' || S.phase === 'end') ? S.banner.text : null,
        flying: S.items.filter(function (x) { return x.state === 'out'; }).map(function (x) { return x.id; }) };
    }
    function hit(x, y) { if (!S || S.phase !== 'card') return null; var b = cardLayout().button; return x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h ? 'again' : null; }
    function addBin(def, items) {
      if (!def || !def.id || binIndex(def.id) >= 0 || lib.bins.length >= 4) { emit({ kind: 'badBin', bin: def && def.id }); return false; }
      lib.bins.push(def); (items || []).forEach(function (it) { if (it && it.id && !itemDef(it.id)) lib.items.push(merge({ bin: def.id }, it)); });
      if (S) { S.bins.push({ bump: 0, shake: 0, glow: 0 }); }
      return true;
    }
    function addItem(def) { if (!def || !def.id || itemDef(def.id)) return false; lib.items.push(def); return true; }

    var api = {
      version: VERSION, W: W, H: H, lib: lib, skin: skin, rules: rules,
      start: start, update: update, press: press, pointer: pointer, hit: hit,
      setAuto: function (m) { autoMode = m === true ? 'perfect' : (m || null); if (S) S.ai.wait = 0; return api; },
      auto: function () { return autoMode; },
      drawWorld: drawWorld, drawFieldUI: drawFieldUI, drawCard: drawCard, draw: draw,
      anchor: anchor, uiRects: uiRects, unitRects: unitRects, state: state,
      items: function () { return S ? S.items.slice() : []; }, active: function () { var a = active(); return a ? a.id : null; },
      binGeom: function (i) { return binGeom(i); }, laneX: laneX,
      addBin: addBin, addItem: addItem,
      stats: function () { return merge(st, {}); },
      ended: function () { return !!(S && S.ended); }, result: function () { return S ? S.endInfo : null; },
      _drawItemArt: drawItemArt
    };
    return api;
  }

  // ---------------------------------------------------------------- headless simulation for checkers
  function simulate(o) {
    o = o || {};
    var res = null, inst = create({ seed: o.seed, skin: o.skin, rules: o.rules, params: o.params, onEnd: function (r, info) { res = info; } });
    inst.start({ seed: o.seed });
    if (o.player && o.player !== 'none') inst.setAuto(o.player);
    var steps = 0;
    while (!inst.ended() && steps < 60 * 120) { inst.update(1000 / 60); steps++; }
    return res || { result: 'none', score: 0, stars: 0 };
  }

  root.GameDNA_DropSort = { version: VERSION, create: create, checkContent: checkContent, simulate: simulate, RULES: RULES, FALLBACK_SKIN: FALLBACK_SKIN, W: W, H: H };
})(typeof window !== 'undefined' ? window : globalThis);
