/* GameDNA_PowerTower v1.0.0 (P-04 power-tower). One plain script, no dependencies, ASCII only.
 * A cut-away tower of floors; each room holds a foe or a pick-up with a power number; the hero has its own number.
 * Drag the hero into a room: a higher number wins and adds the foe's number, lower or equal is a funny defeat.
 * Pick-ups (+N, xN, a shield, a /N trap) change the number; a locked room opens when the floor below is cleared.
 * Win by beating the boss on the top floor. Levels are plain data; solve() / check() prove them headless (node).
 * Deterministic: every animation, effect, hint and autoplayer decision advances only in update(), at 60 Hz steps. */
(function (root) {
  'use strict';
  var VERSION = '1.0.0', W = 360, H = 640, STEP = 1000 / 60, MAXN = 99999;
  var FONT = '"Trebuchet MS", "Avenir Next", "Segoe UI", system-ui, sans-serif';

  // ---------------------------------------------------------------------------------------------------------
  // 1. Content tables (data). Foes are drawn from art keys '<art>-idle' / '-attack' / '-hit'; h = height vs the hero.
  // ---------------------------------------------------------------------------------------------------------
  var FOES = {
    dust: { name: 'Dust bunny', art: 'dust', h: 0.78, ring: '#d46a4f' },
    sock: { name: 'Sock serpent', art: 'sock', h: 1.0, ring: '#b0507a' },
    blocks: { name: 'Block brute', art: 'blocks', h: 1.02, ring: '#3d73b8' },
    boss: { name: 'Pillow Baron', art: 'boss', h: 1.38, ring: '#7b4f9e', boss: true }
  };
  // Pick-ups: op 'add' | 'sub' | 'mul' | 'div' | 'shield', or apply(hero, room) -> {n, shield}. label(room) is the badge text.
  var PICKS = {
    battery: { name: 'Battery', op: 'add', art: 'pick-battery', ring: '#3fa98b', tip: 'Battery: adds its number to yours' },
    gears: { name: 'Twin gears', op: 'mul', art: 'pick-gears', ring: '#c99a2e', tip: 'Twin gears: multiply your number' },
    shield: { name: 'Cap shield', op: 'shield', art: 'pick-shield', ring: '#d9463b', tip: 'Bottle cap: blocks one bonk' },
    oil: { name: 'Rusty oil', op: 'div', art: 'pick-oil', ring: '#6f6a66', trap: true, tip: 'Rusty oil: divides your number!' }
  };

  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function num(v, d) { return v == null || v === '' || isNaN(+v) ? d : +v; }
  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function tables(opts) {
    opts = opts || {}; var f = {}, p = {}, k;
    for (k in FOES) f[k] = FOES[k]; for (k in PICKS) p[k] = PICKS[k];
    if (opts.foes) for (k in opts.foes) if (has(opts.foes, k)) f[k] = opts.foes[k];
    if (opts.picks) for (k in opts.picks) if (has(opts.picks, k)) p[k] = opts.picks[k];
    return { foes: f, picks: p, allowLocked: !!(opts.rules && opts.rules.allowLocked), maxN: num(opts.maxN, MAXN) };
  }

  // ---------------------------------------------------------------------------------------------------------
  // 2. Rules (pure; shared by the live game, the solver and the checker)
  // ---------------------------------------------------------------------------------------------------------
  function flatten(level) {
    var rooms = [], floors = level.floors || [];
    for (var f = 0; f < floors.length; f++) {
      var rs = (floors[f] && floors[f].rooms) || [];
      for (var i = 0; i < rs.length; i++) { var r = rs[i]; rooms.push({ id: String(r.id), floor: f, col: i, cols: rs.length, src: r }); }
    }
    return rooms;
  }
  function bossIndex(rooms, T) {
    for (var i = 0; i < rooms.length; i++) { var s = rooms[i].src; if (s.boss || (s.foe && T.foes[s.foe] && T.foes[s.foe].boss)) return i; }
    return rooms.length - 1;
  }
  // a room is open when it is not locked, or every room of the floor below is cleared
  function isOpen(rooms, cleared, i, T) {
    var r = rooms[i]; if (!r.src.lock || r.floor === 0 || (T && T.allowLocked)) return true;
    for (var j = 0; j < rooms.length; j++) if (rooms[j].floor === r.floor - 1 && !cleared[j]) return false;
    return true;
  }
  function pickLabel(def, room) {
    if (def && typeof def.label === 'function') { try { return String(def.label(room)); } catch (e) { return '?'; } }
    var op = def ? def.op : '', n = room.n;
    return op === 'add' ? '+' + n : op === 'sub' ? '-' + n : op === 'mul' ? 'x' + n : op === 'div' ? '/' + n : op === 'shield' ? 'Block' : String(n == null ? '' : n);
  }
  function applyPick(def, hero, room) {
    var n = hero.n, sh = hero.shield;
    if (def && typeof def.apply === 'function') {
      try { var r = def.apply({ n: n, shield: sh }, room) || {}; return { n: Math.floor(num(r.n, n)), shield: Math.max(0, num(r.shield, sh) | 0) }; } catch (e) { return { n: n, shield: sh }; }
    }
    var v = num(room.n, 0), op = def ? def.op : 'add';
    if (op === 'add') n = n + v; else if (op === 'sub') n = Math.max(1, n - v); else if (op === 'mul') n = n * v;
    else if (op === 'div') n = Math.max(1, Math.floor(n / Math.max(1, v))); else if (op === 'shield') sh = sh + 1;
    return { n: Math.floor(n), shield: sh };
  }
  // what happens when the hero enters room i: {kind: 'beat' | 'lose' | 'block' | 'pick' | 'invalid', n, shield, gain, boss}
  function resolve(rooms, cleared, i, hero, T) {
    var r = rooms[i]; if (!r || cleared[i]) return { kind: 'invalid', why: 'cleared' };
    if (!isOpen(rooms, cleared, i, T)) return { kind: 'invalid', why: 'locked' };
    var s = r.src;
    if (s.pick) { var d = T.picks[s.pick]; if (!d) return { kind: 'invalid', why: 'unknown pick ' + s.pick }; var a = applyPick(d, hero, s); return { kind: 'pick', n: a.n, shield: a.shield, before: hero.n, trap: !!d.trap || a.n < hero.n }; }
    var fn = num(s.n, 0), boss = i === T._boss;
    if (hero.n > fn) return { kind: 'beat', n: hero.n + fn, shield: hero.shield, gain: fn, boss: boss };
    if (hero.shield > 0) return { kind: 'block', n: hero.n, shield: hero.shield - 1 };
    return { kind: 'lose', n: hero.n, shield: hero.shield };
  }
  function prep(level, opts) { var T = tables(opts), rooms = flatten(level); T._boss = bossIndex(rooms, T); return { T: T, rooms: rooms }; }

  // play an order of room ids from the start: {result: 'win' | 'lose' | 'open' | 'invalid', at, n, shield, steps, why}
  function play(level, order, opts) {
    var P = prep(level, opts), T = P.T, rooms = P.rooms, cleared = {}, hero = { n: num(level.hero, 1), shield: num(level.shield, 0) }, steps = [], maxN = hero.n;
    for (var k = 0; k < (order || []).length; k++) {
      var id = String(order[k]), i = -1;
      for (var j = 0; j < rooms.length; j++) if (rooms[j].id === id) i = j;
      if (i < 0) return { result: 'invalid', at: k, why: 'no room ' + id, steps: steps, n: hero.n, maxN: maxN };
      var o = resolve(rooms, cleared, i, hero, T);
      steps.push({ room: id, kind: o.kind, n: o.n });
      if (o.kind === 'invalid') return { result: 'invalid', at: k, why: id + ' is ' + o.why, steps: steps, n: hero.n, maxN: maxN };
      if (o.kind === 'lose') return { result: 'lose', at: k, steps: steps, n: hero.n, maxN: maxN };
      hero = { n: o.n, shield: o.shield }; if (hero.n > maxN) maxN = hero.n;
      if (o.kind !== 'block') cleared[i] = true;
      if (o.kind === 'beat' && o.boss) return { result: 'win', at: k, steps: steps, n: hero.n, shield: hero.shield, maxN: maxN };
    }
    return { result: 'open', at: (order || []).length, steps: steps, n: hero.n, shield: hero.shield, maxN: maxN };
  }

  // every order: counts of winning and losing orders, the shortest win, a sample loss, the largest number reached
  function solve(level, opts, from) {
    var P = prep(level, opts), T = P.T, rooms = P.rooms, N = rooms.length, memo = {}, maxN = 0, overflow = false;
    var c0 = 0, h0 = { n: num(level.hero, 1), shield: num(level.shield, 0) };
    if (from) { c0 = from.mask || 0; h0 = { n: from.n, shield: from.shield || 0 }; }
    if (N > 16) return { error: 'too many rooms (max 16)', wins: 0, losses: 0 };
    function rec(mask, n, sh, depth) {
      if (n > maxN) maxN = n; if (n > T.maxN) overflow = true;
      var key = mask + ':' + n + ':' + sh; if (memo[key]) return memo[key];
      var out = { wins: 0, losses: 0, win: null, lose: null };
      if (depth > 64) { memo[key] = out; return out; }
      var cl = {}; for (var b = 0; b < N; b++) if (mask & (1 << b)) cl[b] = true;
      for (var i = 0; i < N; i++) {
        if (cl[i]) continue;
        var o = resolve(rooms, cl, i, { n: n, shield: sh }, T);
        if (o.kind === 'invalid') continue;
        var id = rooms[i].id;
        if (o.n > maxN) maxN = o.n; if (o.n > T.maxN) overflow = true;
        if (o.kind === 'lose') { out.losses += 1; if (!out.lose) out.lose = [id]; continue; }
        if (o.kind === 'beat' && o.boss) { out.wins += 1; if (!out.win || out.win.length > 1) out.win = [id]; continue; }
        var sub = rec(o.kind === 'block' ? mask : (mask | (1 << i)), o.n, o.shield, depth + 1);
        out.wins += sub.wins; out.losses += sub.losses;
        if (sub.win && (!out.win || out.win.length > sub.win.length + 1)) out.win = [id].concat(sub.win);
        if (sub.lose && !out.lose) out.lose = [id].concat(sub.lose);
      }
      memo[key] = out; return out;
    }
    var r = rec(c0, h0.n, h0.shield, 0);
    return { wins: r.wins, losses: r.losses, win: r.win, lose: r.lose, maxN: maxN, overflow: overflow, rooms: N };
  }

  // the level rules plus the solver: {ok, problems: [..], solve, solution, bait}
  function check(level, opts) {
    var probs = [], T = tables(opts), L = level || {};
    if (!L.id) probs.push('level has no id');
    var floors = L.floors || [];
    if (floors.length < 2 || floors.length > 4) probs.push('floors must be 2-4 (has ' + floors.length + ')');
    var ids = {}, rooms = flatten(L), bosses = 0;
    if (!(num(L.hero, 0) >= 1) || num(L.hero, 0) % 1) probs.push('hero number must be a positive whole number');
    floors.forEach(function (f, i) { var n = (f && f.rooms || []).length; if (n < 1 || n > 3) probs.push('floor ' + (i + 1) + ' must have 1-3 rooms (has ' + n + ')'); });
    rooms.forEach(function (r) {
      var s = r.src;
      if (ids[r.id]) probs.push('duplicate room id ' + r.id); ids[r.id] = 1;
      if (!s.foe && !s.pick) probs.push('room ' + r.id + ' has neither foe nor pick');
      if (s.foe && !T.foes[s.foe]) probs.push('room ' + r.id + ': unknown foe ' + s.foe);
      if (s.pick && !T.picks[s.pick]) probs.push('room ' + r.id + ': unknown pick-up ' + s.pick);
      if ((s.foe || (s.pick && (T.picks[s.pick] || {}).op !== 'shield')) && !(num(s.n, 0) >= 1 && num(s.n, 0) % 1 === 0)) probs.push('room ' + r.id + ': n must be a positive whole number');
      if (num(s.n, 0) > T.maxN) probs.push('room ' + r.id + ': number ' + s.n + ' over the cap ' + T.maxN);
      if (s.boss || (s.foe && T.foes[s.foe] && T.foes[s.foe].boss)) { bosses++; if (r.floor !== floors.length - 1) probs.push('the boss must be on the top floor'); }
      if (s.lock && r.floor === 0) probs.push('room ' + r.id + ' on the bottom floor cannot be locked');
    });
    if (bosses !== 1) probs.push('a level needs exactly one boss (has ' + bosses + ')');
    var sv = probs.length ? { wins: 0, losses: 0 } : solve(L, opts);
    if (!probs.length) {
      if (sv.error) probs.push(sv.error);
      if (!(sv.wins > 0)) probs.push('no winning order');
      if (!(sv.losses > 0)) probs.push('every order wins (no losing order)');
      if (sv.overflow) probs.push('number overflow: an order reaches ' + sv.maxN + ' (cap ' + T.maxN + ')');
    }
    var sol = null, bait = null;
    if (!probs.length) {
      if (!L.solution || !L.solution.length) probs.push('no solution order'); else { sol = play(L, L.solution, opts); if (sol.result !== 'win') probs.push('the solution does not win (' + sol.result + (sol.why ? ': ' + sol.why : '') + ')'); }
      if (!L.bait || !L.bait.length) probs.push('no bait order'); else {
        bait = play(L, L.bait, opts);
        if (bait.result === 'invalid') probs.push('the bait order is not playable (' + bait.why + ')');
        else if (bait.result !== 'lose') probs.push('the bait order does not lose (' + bait.result + ')');
        else if (bait.at !== L.bait.length - 1) probs.push('the bait order loses before its last move');
        if (L.solution && L.bait[0] === L.solution[0]) probs.push('the bait must start with a different room than the solution');
      }
      // a drag into a room that is locked at the start must be refused by the live rules
      var P = prep(L, opts);
      for (var i = 0; i < P.rooms.length; i++) if (P.rooms[i].src.lock && P.rooms[i].floor > 0) {
        var o = resolve(P.rooms, {}, i, { n: MAXN, shield: 0 }, P.T);
        if (o.kind !== 'invalid') { probs.push('a drag into locked room ' + P.rooms[i].id + ' was accepted'); break; }
      }
    }
    return { ok: probs.length === 0, id: L.id, problems: probs, wins: sv.wins, losses: sv.losses, shortest: sv.win, maxN: sv.maxN, solution: sol, bait: bait };
  }

  // ---------------------------------------------------------------------------------------------------------
  // 3. Layout of the tower in world px (360 x 640): crown, floors (bottom = floor 0), plinth, the hero's start
  // ---------------------------------------------------------------------------------------------------------
  var CAB = { x: 14, w: 332, post: 12, shelf: 10, topMin: 104, baseY: 540, plinth: 18, startY: 630, maxH: 168, bossH: 206 };
  function layoutTower(level, T) {
    var floors = level.floors || [], F = Math.max(1, floors.length), rooms = flatten(level), wts = [], tw = 0;
    for (var f = 0; f < F; f++) { var big = ((floors[f] || {}).rooms || []).some(function (r) { return r.boss || (r.foe && T.foes[r.foe] && T.foes[r.foe].boss); }); wts.push(big ? 1.4 : 1); tw += wts[f]; }
    var span = CAB.baseY - CAB.topMin - (F - 1) * CAB.shelf, unitH = Math.min(CAB.maxH, span / tw), y = CAB.baseY, fl = [];
    for (f = 0; f < F; f++) { var h = Math.round(Math.min(wts[f] > 1 ? CAB.bossH : CAB.maxH, unitH * wts[f])); fl.push({ y: y - h, h: h, floorY: y }); y = y - h - CAB.shelf; }
    var topY = fl[F - 1].y, inner = CAB.w - 2 * CAB.post, x0 = CAB.x + CAB.post, unit = Math.min.apply(null, fl.map(function (q) { return q.h; }));
    var charH = Math.max(44, Math.min(112, unit - 36));
    rooms.forEach(function (r) {
      var q = fl[r.floor], gap = 8, rw = (inner - (r.cols - 1) * gap) / r.cols;
      r.x = Math.round(x0 + r.col * (rw + gap)); r.w = Math.round(rw); r.y = q.y; r.h = q.h; r.floorY = q.floorY - 6;
      var single = r.cols === 1;
      var nar = r.cols >= 3; r.heroX = r.x + r.w * (single ? 0.27 : nar ? 0.25 : 0.29); r.foeX = r.x + r.w * (single ? 0.66 : nar ? 0.76 : 0.71);
    });
    return { floors: fl, rooms: rooms, charH: charH, start: { x: 180, y: CAB.startY }, cab: CAB, topY: topY, crownY: topY - 30 };
  }

  // ---------------------------------------------------------------------------------------------------------
  // 4. Small helpers: seeded RNG, easing
  // ---------------------------------------------------------------------------------------------------------
  function rng(seed) { var s = (seed >>> 0) || 1; return function () { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return (s >>> 0) / 4294967296; }; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function ease(t) { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); }
  function easeOut(t) { t = clamp(t, 0, 1); return 1 - (1 - t) * (1 - t) * (1 - t); }
  function back(t) { t = clamp(t, 0, 1); var c = 1.7; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); }

  // ---------------------------------------------------------------------------------------------------------
  // 5. The live instance
  // ---------------------------------------------------------------------------------------------------------
  function create(options) {
    var O = options || {};
    var PRM = { hopMs: 400, dropMs: 220, fightMs: 1040, loseMs: 1350, blockMs: 1150, pickMs: 820, winMs: 1500, hintMs: 3000, tutorialMs: 500,
      botWaitMs: 540, botDragMs: 720, retryMs: 1300, hints: 'on', tutorial: 'on', pickReach: 0 };
    var k; if (O.params) for (k in O.params) if (has(PRM, k)) PRM[k] = typeof PRM[k] === 'number' ? num(O.params[k], PRM[k]) : O.params[k];
    var T = tables(O), art = O.art || null, seed = O.seed == null ? 7 : O.seed | 0;
    var lv = null, L = null, rooms = [], cleared = {}, hero = null, phase = 'play', cause = null, attempt = 0, levelId = null;
    var act = null, fx = [], evs = [], R = rng(seed), stepN = 0, quietMs = 0, idleMs = 0, inputs = 0, drag = null, cursor = null;
    var auto = O.auto || false, autoRetry = O.autoRetry !== false, baitLeft = null, bot = null, hint = null, hand = null, outT = 0, unlockFx = {};
    var lastLocked = -9999, shieldPop = null, order = [], hintCache = { sig: '', move: null }, retryIn = 0, lockShake = {}, shownN = 1, lastN = 1, countFrom = 1, countT = 1;

    function emit(ev) {
      ev.t = Math.round(stepN * STEP); evs.push(ev); if (evs.length > 200) evs.shift();
      if (typeof O.onEvent === 'function') { try { O.onEvent(ev); } catch (e) { if (root.console) console.warn('[power-tower] onEvent', e); } }
      var nm = 'on' + ev.kind.charAt(0).toUpperCase() + ev.kind.slice(1);
      if (typeof O[nm] === 'function') { try { O[nm](ev); } catch (e2) { } }
    }
    function load(level) {
      lv = clone(level); levelId = String(lv.id); var P = prep(lv, O); T = P.T; L = layoutTower(lv, T); rooms = L.rooms;
      shieldPop = null; cleared = {}; hero = { n: num(lv.hero, 1), shield: num(lv.shield, 0), at: -1, x: L.start.x, y: L.start.y, pose: 'idle' };
      shownN = hero.n; countFrom = hero.n; countT = 1; phase = 'play'; cause = null; act = null; fx = []; drag = null; cursor = null; order = [];
      quietMs = 0; idleMs = 0; hand = null; bot = null; retryIn = 0; lockShake = {}; unlockFx = {}; hintCache = { sig: '', move: null };
      R = rng(seed + attempt * 101 + (levelId.length * 7));
      if (auto === 'bait' && baitLeft == null) baitLeft = (lv.bait || []).slice();
      emit({ kind: 'level', id: levelId, attempt: attempt, hero: hero.n, rooms: rooms.length });
    }
    function retry(by) { attempt++; var keepBait = baitLeft; load(lv); baitLeft = keepBait && keepBait.length ? keepBait : (auto === 'bait' ? [] : null); emit({ kind: 'retry', by: by || 'player', attempt: attempt }); }
    function roomIndex(id) { for (var i = 0; i < rooms.length; i++) if (rooms[i].id === String(id)) return i; return -1; }
    function openNow(i) { return isOpen(rooms, cleared, i, T); }
    function mask() { var m = 0; for (var i = 0; i < rooms.length; i++) if (cleared[i]) m |= 1 << i; return m; }
    function heroSpot(i) { var r = rooms[i]; return { x: r.heroX, y: r.floorY }; }
    function foeSpot(i) { var r = rooms[i]; return { x: r.foeX, y: r.floorY }; }
    function targets() { var out = []; for (var i = 0; i < rooms.length; i++) if (!cleared[i] && i !== hero.at) out.push(i); return out; }

    // the next move that still wins from here (the level's own solution when it still fits), or null
    function nextMove() {
      var sig = mask() + ':' + hero.n + ':' + hero.shield; if (hintCache.sig === sig) return hintCache.move;
      var mv = null, sol = lv.solution || [], done = order.filter(function (x) { return x.kind !== 'block'; }).map(function (x) { return x.room; });
      var fits = true; for (var a = 0; a < done.length; a++) if (sol[a] !== done[a]) fits = false;
      if (fits && sol[done.length]) { var pr = play(lv, done.concat([sol[done.length]]), O), whole = play(lv, sol, O); if (pr.result !== 'invalid' && pr.result !== 'lose' && whole.result === 'win') mv = sol[done.length]; }
      if (!mv) { var sv = solve(lv, O, { mask: mask(), n: hero.n, shield: hero.shield }); mv = sv.win ? sv.win[0] : null; }
      hintCache = { sig: sig, move: mv }; return mv;
    }

    // commit a move into room i; from = where the hero is drawn now (a drop point or its stand)
    function enter(i, by, from) {
      if (phase !== 'play' || act || i < 0 || i >= rooms.length) return false;
      var o = resolve(rooms, cleared, i, hero, T);
      if (o.kind === 'invalid') {
        if (o.why === 'locked') { lockShake[i] = stepN; lockedPop(i); emit({ kind: 'locked', room: rooms[i].id, by: by }); }
        return false;
      }
      var f = from || { x: hero.x, y: hero.y }, prev = hero.at;
      order.push({ room: rooms[i].id, kind: o.kind });
      emit({ kind: 'enter', room: rooms[i].id, by: by || 'player', result: o.kind, hero: hero.n, foe: rooms[i].src.foe || null, pick: rooms[i].src.pick || null, n: rooms[i].src.n });
      act = { kind: 'hop', t: 0, dur: from ? PRM.dropMs : PRM.hopMs, room: i, from: { x: f.x, y: f.y }, to: heroSpot(i), out: o, prev: prev, prevPos: { x: hero.x, y: hero.y }, by: by, fromScale: from ? 1 : roomScale(prev) };
      if (from) act.prevPos = prev >= 0 ? heroSpot(prev) : { x: L.start.x, y: L.start.y };
      drag = null; cursor = null; hand = null; quietMs = 0;
      return true;
    }
    function startOutcome() {
      var a = act, i = a.room, o = a.out;
      hero.x = a.to.x; hero.y = a.to.y; hero.at = i;
      var kind = o.kind === 'beat' ? 'fight' : o.kind === 'lose' ? 'lose' : o.kind === 'block' ? 'block' : 'pick';
      var dur = kind === 'fight' ? PRM.fightMs : kind === 'lose' ? PRM.loseMs : kind === 'block' ? PRM.blockMs : PRM.pickMs;
      act = { kind: kind, t: 0, dur: dur, room: i, out: o, prev: a.prev, prevPos: a.prevPos, hits: 0 };
    }
    function finishAct() {
      var a = act, i = a.room, o = a.out, r = rooms[i];
      if (a.kind === 'fight') {
        cleared[i] = true; setN(o.n); emit({ kind: 'beat', room: r.id, foe: r.src.foe, gain: o.gain, hero: o.n, boss: !!o.boss });
        checkUnlocks();
        if (o.boss) { act = { kind: 'win', t: 0, dur: PRM.winMs, room: i }; burst('confetti', hero.x, hero.y - L.charH * 0.35, 60); return; }
      } else if (a.kind === 'pick') {
        cleared[i] = true; hero.shield = o.shield; emit({ kind: 'pick', room: r.id, pick: r.src.pick, before: o.before, hero: o.n, shield: o.shield, trap: o.trap }); checkUnlocks();
      } else if (a.kind === 'block') {
        hero.shield = o.shield; hero.at = a.prev; var p = a.prev >= 0 ? heroSpot(a.prev) : { x: L.start.x, y: L.start.y }; hero.x = p.x; hero.y = p.y;
        emit({ kind: 'block', room: r.id, foe: r.src.foe, hero: hero.n, shield: hero.shield });
      } else if (a.kind === 'lose') {
        phase = 'failed'; cause = 'defeat'; emit({ kind: 'fail', cause: 'defeat', room: r.id, foe: r.src.foe, n: r.src.n, hero: hero.n });
        if (auto && autoRetry) retryIn = PRM.retryMs;
      } else if (a.kind === 'win') {
        phase = 'won'; emit({ kind: 'win', hero: hero.n, moves: order.length, attempt: attempt });
      } else if (a.kind === 'return') { hero.x = a.to.x; hero.y = a.to.y; }
      act = null; quietMs = 0;
    }
    function setN(n) { countFrom = shownN; hero.n = n; countT = 0; }
    function checkUnlocks() {
      for (var i = 0; i < rooms.length; i++) if (rooms[i].src.lock && !cleared[i] && unlockFx[i] == null && openNow(i)) { unlockFx[i] = stepN; emit({ kind: 'unlock', room: rooms[i].id }); }
    }

    // ----- effects (all created and advanced in update) -----
    function burst(kind, x, y, n) {
      for (var q = 0; q < n; q++) {
        var a = R() * Math.PI * 2, sp = kind === 'confetti' ? 1.5 + R() * 3.2 : 1 + R() * 2.4;
        fx.push({ kind: kind, x: x + (R() - 0.5) * 20, y: y + (R() - 0.5) * 10, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - (kind === 'confetti' ? 3.5 : 1.2), life: kind === 'confetti' ? 90 + (R() * 40 | 0) : 26 + (R() * 12 | 0), age: 0,
          rot: R() * 6.28, vr: (R() - 0.5) * 0.4, c: ['#f2c94c', '#e2624f', '#5bbf9f', '#8f6fd8', '#ffffff'][q % 5], s: kind === 'confetti' ? 3 + R() * 3 : 2 + R() * 2.5 });
      }
    }
    function lockedPop(i) { var r = rooms[i]; lastLocked = stepN; text('Locked!', r.x + r.w / 2, r.y + r.h * 0.62, '#ffd7a0', 16, 70); }
    function puff(x, y, n, col) { for (var q = 0; q < n; q++) { var a = (q / n) * 6.283 + R() * 0.5; fx.push({ kind: 'puff', x: x, y: y, vx: Math.cos(a) * (0.8 + R()), vy: Math.sin(a) * (0.6 + R() * 0.6) - 0.4, life: 34 + (R() * 10 | 0), age: 0, r: 7 + R() * 7, c: col || '#efe6dc' }); } }
    function text(s, x, y, col, size, life) { fx.push({ kind: 'text', s: s, x: x, y: y, vx: 0, vy: -0.55, life: life || 60, age: 0, c: col, size: size || 18 }); }
    function fly(s, x0, y0, x1, y1, col) { fx.push({ kind: 'fly', s: s, x0: x0, y0: y0, x1: x1, y1: y1, life: 20, age: 0, c: col }); }

    // ----- autoplayer -----
    function botMove() {
      if (auto === 'random') { var t = targets().filter(function (i) { return openNow(i); }); return t.length ? rooms[t[Math.floor(R() * t.length)]].id : null; }
      if (baitLeft && baitLeft.length) return baitLeft[0];
      return nextMove();
    }
    function startBot() {
      var id = botMove(); if (id == null) return; var i = roomIndex(id); if (i < 0) return;
      if (baitLeft && baitLeft.length && baitLeft[0] === id) baitLeft.shift();
      var c = foeSpot(i), r = rooms[i];
      bot = { t: 0, room: i, from: { x: hero.x, y: hero.y - L.charH * 0.55 }, to: { x: r.heroX + 4, y: r.floorY - L.charH * 0.62 } };
    }

    // ----- update (60 Hz steps) -----
    var acc = 0;
    function update(ms) {
      ms = num(ms, STEP); if (ms <= 0) { acc = 0; return; }
      acc += ms; var n = 0; while (acc >= STEP - 1e-6 && n < 240) { acc -= STEP; n++; step(); }
    }
    function step() {
      if (!lv) return; stepN++;
      if (countT < 1) { countT = Math.min(1, countT + STEP / 260); shownN = Math.round(lerp(countFrom, hero.n, easeOut(countT))); } else shownN = hero.n;
      for (var q = fx.length - 1; q >= 0; q--) {
        var p = fx[q]; p.age++;
        if (p.kind === 'confetti') { p.vy += 0.12; p.vx *= 0.985; p.x += p.vx; p.y += p.vy; p.rot += p.vr; }
        else if (p.kind === 'spark') { p.vx *= 0.9; p.vy = p.vy * 0.9 + 0.08; p.x += p.vx; p.y += p.vy; }
        else if (p.kind === 'puff') { p.vx *= 0.92; p.vy *= 0.92; p.x += p.vx; p.y += p.vy; }
        else if (p.kind === 'text' || p.kind === 'star') { p.y += p.vy; p.vy *= 0.97; }
        if (p.age >= p.life) fx.splice(q, 1);
      }
      if (shieldPop) { shieldPop.t += STEP; if (shieldPop.t > 700) shieldPop = null; }
      if (retryIn > 0) { retryIn -= STEP; if (retryIn <= 0) { retryIn = 0; retry('auto'); return; } }
      if (act) {
        act.t += STEP; var a = act, i = a.room;
        if (a.kind === 'hop' || a.kind === 'return') { if (a.t >= a.dur) { if (a.kind === 'hop') startOutcome(); else finishAct(); } }
        else if (a.kind === 'fight') {
          if (a.hits === 0 && a.t >= 260) { a.hits = 1; var fp = foeSpot(i); burst('spark', fp.x - 10, fp.y - L.charH * 0.5, 12); emit({ kind: 'hit', room: rooms[i].id, by: 'hero' }); }
          if (a.hits === 1 && a.t >= 600) { a.hits = 2; var fp2 = foeSpot(i); puff(fp2.x, fp2.y - L.charH * 0.35, 10, '#f3ece2'); fly('+' + a.out.gain, fp2.x, fp2.y - L.charH * foeH(i) - 12, hero.x, hero.y - L.charH - 14, '#ffe9a8'); }
          if (a.t >= a.dur) finishAct();
        } else if (a.kind === 'lose') {
          if (a.hits === 0 && a.t >= 330) { a.hits = 1; var hd = rooms[i].src.foe ? attackFit(i).head : hero.x + 8; burst('spark', hd, hero.y - L.charH * 0.6, 14); emit({ kind: 'hit', room: rooms[i].id, by: 'foe' }); for (var s2 = 0; s2 < 3; s2++) fx.push({ kind: 'orbit', k: s2, x: hero.x, y: hero.y - L.charH * 1.02, life: 9999, age: 0 }); }
          if (a.t >= a.dur) finishAct();
        } else if (a.kind === 'block') {
          if (a.hits === 0 && a.t >= 330) { a.hits = 1; var hd2 = rooms[i].src.foe ? attackFit(i).head : hero.x + 10; burst('spark', hd2, hero.y - L.charH * 0.55, 12); shieldPop = { t: 0, x: hero.x + 6, y: hero.y - L.charH * 0.55 }; emit({ kind: 'hit', room: rooms[i].id, by: 'foe', blocked: true }); }
          if (a.t >= a.dur) finishAct();
        } else if (a.kind === 'pick') {
          if (a.hits === 0 && a.t >= 300) { a.hits = 1; var o = a.out; setN(o.n); var tp = foeSpot(i); puff(tp.x, tp.y - 16, 8, o.trap ? '#9b958e' : '#fff4c9'); burst('spark', hero.x, hero.y - L.charH * 0.45, o.trap ? 4 : 10); var lab = pickLabel(T.picks[rooms[i].src.pick], rooms[i].src); if (lab) fly(lab, tp.x, tp.y - L.charH * 0.6, hero.x, hero.y - L.charH - 14, o.trap ? '#e0d6cc' : '#c8ffe4'); }
          if (a.t >= a.dur) finishAct();
        } else if (a.kind === 'win') { if (a.t >= a.dur) finishAct(); }
        quietMs = 0;
      }
      // input-free time on a quiet board
      var quiet = phase === 'play' && !act && !drag && !bot;
      if (quiet) { quietMs += STEP; idleMs += STEP; } else if (phase === 'play') { quietMs = 0; }
      // autoplayer
      if (auto && phase === 'play' && !act && !drag) {
        if (!bot && quietMs >= PRM.botWaitMs) startBot();
        if (bot) {
          bot.t += STEP; var bt = bot.t, grab = 260, D = PRM.botDragMs;
          if (bt >= grab + D + 120) { var to = bot.to, ri = bot.room; bot = null; enter(ri, 'auto', { x: to.x, y: to.y + L.charH * 0.5 }); }
        }
      }
      hero.pose = poseNow();   // after the bot moved, so the pose matches the position drawn this frame
      // hint hand (tutorial before the first input, idle hint after hintMs on a quiet board)
      hand = null;
      if (!auto && phase === 'play' && !act && !drag && PRM.hints !== 'off') {
        var tut = PRM.tutorial !== 'off' && inputs === 0 && quietMs >= PRM.tutorialMs, idle = idleMs >= PRM.hintMs && quietMs >= PRM.hintMs;
        if (tut || idle) { var mv = nextMove(), mi = mv == null ? -1 : roomIndex(mv); if (mi >= 0) { var period = 1900, ph = ((tut ? quietMs - PRM.tutorialMs : quietMs - PRM.hintMs) % period) / period; hand = { room: mi, ph: ph, kind: tut ? 'tutorial' : 'idle' }; } }
      }
    }
    function poseNow() {
      if (phase === 'failed') return 'dazed';
      if (phase === 'won') return 'cheer';
      if (drag || bot && bot.t > 260) return 'lift';
      if (!act) return 'idle';
      var a = act;
      if (a.kind === 'hop' || a.kind === 'return') return 'lift';
      if (a.kind === 'fight') return a.t >= 110 && a.t < 420 ? 'punch' : 'idle';
      if (a.kind === 'lose') return a.t >= 330 ? 'dazed' : 'idle';
      if (a.kind === 'block') return a.t >= 600 ? 'lift' : 'idle';
      if (a.kind === 'pick') return a.t >= 300 && a.t < 700 ? (a.out.trap ? 'dazed' : 'cheer') : 'idle';
      if (a.kind === 'win') return 'cheer';
      return 'idle';
    }

    // ----- input (world px) -----
    // narrow cubbies: characters shrink a little so two of them fit between the walls
    function roomScale(i) { if (i == null || i < 0 || !rooms[i]) return 1; return clamp(rooms[i].w / (L.charH * 1.95), 0.72, 1); }
    function heroScale() {
      if (drag || (bot && bot.t > 260)) return 1;
      if (act && act.kind === 'hop') return lerp(act.fromScale == null ? 1 : act.fromScale, roomScale(act.room), ease(act.t / act.dur));
      if (act && act.kind === 'return') return lerp(1, roomScale(hero.at), ease(act.t / act.dur));
      if (act && act.kind === 'block' && act.t >= 600) return lerp(roomScale(act.room), roomScale(act.prev), ease((act.t - 600) / (act.dur - 600)));
      return roomScale(hero.at);
    }
    function heroHit(x, y) { var hx = hero.x, hy = hero.y - L.charH * 0.5; return Math.abs(x - hx) < L.charH * 0.62 + 10 && Math.abs(y - hy) < L.charH * 0.72 + 10; }
    function roomAt(x, y, slop) { slop = slop || 0; for (var i = 0; i < rooms.length; i++) { var r = rooms[i]; if (x >= r.x - slop && x <= r.x + r.w + slop && y >= r.y - slop && y <= r.y + r.h + slop) return i; } return -1; }
    function takeInput() { inputs++; idleMs = 0; quietMs = 0; hand = null; if (auto) { auto = false; bot = null; baitLeft = null; emit({ kind: 'auto', mode: false }); } }
    var downAt = null;
    function pointer(type, x, y) {
      if (!lv) return false;
      if (type === 'down') {
        takeInput(); if (phase !== 'play' || act) return false;
        if (heroHit(x, y)) { drag = { x: x, y: y, ox: hero.x - x, oy: hero.y - y, hover: -1, moved: 0 }; emit({ kind: 'grab', by: 'player' }); return true; }
        downAt = { x: x, y: y, room: roomAt(x, y) }; return downAt.room >= 0;
      }
      if (type === 'move') { if (drag) { drag.moved += Math.abs(x - drag.x) + Math.abs(y - drag.y); drag.x = x; drag.y = y; var ri = roomAt(x, y - L.charH * 0.25, 4); drag.hover = ri >= 0 && !cleared[ri] && ri !== hero.at ? ri : -1; return true; } return false; }
      if (type === 'up' || type === 'cancel') {
        if (drag) {
          var d = drag, i = type === 'cancel' ? -1 : roomAt(d.x, d.y - L.charH * 0.25, 6); drag = null; quietMs = 0;
          var pos = { x: d.x + d.ox * 0.4, y: d.y + L.charH * 0.45 };
          if (i >= 0 && !cleared[i] && i !== hero.at && enter(i, 'player', pos)) return true;
          if (i >= 0 && !cleared[i] && !openNow(i)) { lockShake[i] = stepN; lockedPop(i); emit({ kind: 'locked', room: rooms[i].id, by: 'player' }); }
          act = { kind: 'return', t: 0, dur: 240, from: pos, to: hero.at >= 0 ? heroSpot(hero.at) : { x: L.start.x, y: L.start.y }, room: -1 };
          return true;
        }
        if (downAt && type === 'up') { var r0 = downAt.room, r1 = roomAt(x, y); downAt = null; if (r0 >= 0 && r0 === r1 && !cleared[r0] && r0 !== hero.at) { if (!enter(r0, 'player', null)) return true; return true; } }
        downAt = null; return false;
      }
      return false;
    }
    function press(key) {
      if (!lv) return false; takeInput();
      if (phase !== 'play' || act) return false;
      var open = []; for (var i = 0; i < rooms.length; i++) if (!cleared[i] && i !== hero.at) open.push(i);
      if (!open.length) return false;
      if (key === 'ok') { if (cursor == null) { cursor = open[0]; return true; } var c = cursor; return enter(c, 'player', null) || true; }
      if (cursor == null || open.indexOf(cursor) < 0) { cursor = open[0]; return true; }
      var cr = rooms[cursor], best = -1, bd = 1e9;
      open.forEach(function (j) {
        var r = rooms[j], dx = (r.x + r.w / 2) - (cr.x + cr.w / 2), dy = (r.y + r.h / 2) - (cr.y + cr.h / 2), ok = false;
        if (key === 'left') ok = dx < -4 && Math.abs(dy) < 4; else if (key === 'right') ok = dx > 4 && Math.abs(dy) < 4; else if (key === 'up') ok = dy < -4; else if (key === 'down') ok = dy > 4;
        if (!ok) return; var dd = Math.abs(dx) + Math.abs(dy) * 1.5; if (dd < bd) { bd = dd; best = j; }
      });
      if (best < 0 && (key === 'left' || key === 'right')) { var ix = open.indexOf(cursor); best = open[(ix + (key === 'right' ? 1 : open.length - 1)) % open.length]; }
      if (best >= 0) cursor = best; return true;
    }

    // ----- text state, anchors -----
    function foeH(i) { var d = T.foes[rooms[i].src.foe]; return d ? num(d.h, 1) : 0.6; }
    function heroDrawPos() {
      if (drag) return { x: drag.x + drag.ox * 0.4, y: drag.y + L.charH * 0.45, lift: true };
      if (bot && bot.t > 0) { var g = 260, u = clamp((bot.t - g) / PRM.botDragMs, 0, 1), e = ease(u), mid = { x: (bot.from.x + bot.to.x) / 2 + 18, y: Math.min(bot.from.y, bot.to.y) - 40 };
        var bx = (1 - e) * (1 - e) * bot.from.x + 2 * (1 - e) * e * mid.x + e * e * bot.to.x, by = (1 - e) * (1 - e) * bot.from.y + 2 * (1 - e) * e * mid.y + e * e * bot.to.y;
        if (bot.t < g) return { x: hero.x, y: hero.y, lift: false }; return { x: bx, y: by + L.charH * 0.5, lift: true }; }
      if (act && (act.kind === 'hop' || act.kind === 'return')) { var t = clamp(act.t / act.dur, 0, 1), e2 = act.kind === 'return' ? easeOut(t) : ease(t), hgt = act.kind === 'hop' && !act.by ? 0 : 0;
        var arc = act.kind === 'hop' ? Math.sin(t * Math.PI) * Math.min(60, 20 + Math.abs(act.to.y - act.from.y) * 0.25) : 0;
        return { x: lerp(act.from.x, act.to.x, e2), y: lerp(act.from.y, act.to.y, e2) - arc + hgt, lift: true }; }
      if (act && act.kind === 'block' && act.t >= 600) { var t3 = clamp((act.t - 600) / (act.dur - 600), 0, 1), p = act.prev >= 0 ? heroSpot(act.prev) : { x: L.start.x, y: L.start.y };
        return { x: lerp(hero.x, p.x, ease(t3)), y: lerp(hero.y, p.y, ease(t3)) - Math.sin(t3 * Math.PI) * 30, lift: true }; }
      if ((act && act.kind === 'lose' && act.t >= 330) || (phase === 'failed' && cause === 'defeat')) { var kt = act && act.kind === 'lose' ? clamp((act.t - 330) / 300, 0, 1) : 1, rmk = hero.at >= 0 ? rooms[hero.at] : null, kb = rmk ? Math.min(22, Math.max(0, hero.x - L.charH * roomScale(hero.at) * 0.46 - (rmk.x + 3))) : 22; return { x: hero.x - kb * easeOut(kt), y: hero.y - Math.sin(kt * Math.PI) * 16, lift: false }; }
      if (act && act.kind === 'fight') { var lunge = act.t >= 110 && act.t < 420 ? Math.sin(clamp((act.t - 110) / 310, 0, 1) * Math.PI) * 10 : 0; return { x: hero.x + lunge, y: hero.y, lift: false }; }
      return { x: hero.x, y: hero.y, lift: false };
    }
    // the attack pose's head stops at the hero's face and the whole pose stays inside the room (shifted, then scaled down)
    function attackFit(i) {
      var r = rooms[i], d = T.foes[r.src.foe], ak = (d.art || r.src.foe) + '-attack', m = META[ak], b = META[(d.art || r.src.foe) + '-idle'];
      if (!m || !b) return { dx: 0, s: 1, head: r.heroX + L.charH * 0.2 };
      var h = L.charH * num(d.h, 1) * roomScale(i), sc = h / b.h, w = m.w * sc, cx = m.cx == null ? 0.5 : m.cx, face = r.heroX + L.charH * roomScale(i) * 0.12;
      var left = r.foeX - w * cx, right = r.foeX + w * (1 - cx), dx = 0, s2 = 1;
      if (left < face) dx = face - left;
      if (right + dx > r.x + r.w - 3) dx = Math.max(0, r.x + r.w - 3 - right);
      if (left + dx < face - L.charH * 0.12) { var foot = r.foeX + dx; s2 = clamp((foot - face) / (w * cx), 0.7, 1); }
      return { dx: dx, s: s2, head: r.foeX + dx - w * cx * s2 };
    }
    function foeState(i) {
      var r = rooms[i]; if (!r.src.foe) return null;
      if (cleared[i]) return null;
      var pose = 'idle', dx = 0, sq = 1, alpha = 1;
      if (act && act.room === i) {
        var a = act;
        if (a.kind === 'fight') { if (a.t >= 260) { pose = 'hit'; dx = Math.min(1, (a.t - 260) / 160) * 10; sq = 1 - 0.06 * Math.sin(clamp((a.t - 260) / 200, 0, 1) * Math.PI); } if (a.t >= 600) return null; }
        else if (a.kind === 'lose' || a.kind === 'block') {
          var g = attackFit(i), k = a.t < 120 ? a.t / 120 : a.t < 620 ? 1 : 1 - clamp((a.t - 620) / 150, 0, 1), sk = 1 - (1 - g.s) * ease(k);
          if (a.t >= 120 && a.t < 620) { pose = 'attack'; dx = g.dx - Math.sin(clamp((a.t - 120) / 500, 0, 1) * Math.PI) * 5; return { pose: pose, x: r.foeX + dx, y: r.floorY, sq: sk, sx: sk, alpha: alpha, front: true }; }
          return { pose: pose, x: r.foeX, y: r.floorY, sq: sk, sx: sk, alpha: alpha };
        }
      }
      return { pose: pose, x: r.foeX + dx, y: r.floorY, sq: sq, alpha: alpha };
    }
    function actors() {
      var out = [], hp = heroDrawPos(), tr = act && act.room >= 0 ? act.room : bot ? bot.room : drag && drag.hover >= 0 ? drag.hover : -1;
      if (tr >= 0 && act && act.kind === 'pick' && act.t >= 300) tr = -1;
      var tgt = tr >= 0 ? 'room-' + rooms[tr].id : null;
      out.push({ id: 'hero', x: Math.round(hp.x), y: Math.round(hp.y), facing: 'right', target: tgt, asset: 'hero', pose: hero.pose, n: hero.n, shield: hero.shield });
      for (var i = 0; i < rooms.length; i++) {
        var r = rooms[i];
        if (r.src.pick) { if (!cleared[i] && !(act && act.kind === 'pick' && act.room === i && act.t >= 300)) out.push({ id: 'room-' + r.id, x: Math.round(r.foeX), y: Math.round(r.floorY), noFace: 'a pick-up (an object, no side)', pick: r.src.pick, n: r.src.n == null ? null : r.src.n }); continue; }
        var f = foeState(i); if (!f) continue;
        var vs = hero.at === i || (act && act.room === i) || (bot && bot.room === i), o = { id: 'room-' + r.id, x: Math.round(f.x), y: Math.round(f.y), facing: 'left', target: vs ? 'hero' : null, asset: r.src.foe, pose: f.pose, n: num(r.src.n, 0) };
        if (!vs) o.noFace = 'guards its room facing left, the side the hero enters from (he always lands on its left)';
        out.push(o);
      }
      return out;
    }
    function anchor(id) {
      if (!lv) return null; var hpx;
      if (id === 'hero') { hpx = heroDrawPos(); return { x: hpx.x, y: hpx.y - L.charH * 0.5, top: hpx.y - L.charH, left: hpx.x - L.charH * 0.4, w: L.charH * 0.8, h: L.charH, footY: hpx.y, badgeY: hpx.y - L.charH - 14 }; }
      var key = String(id).replace(/^room-/, ''), i = roomIndex(key); if (i < 0) return null; var r = rooms[i], fh = L.charH * (r.src.foe ? foeH(i) : 0.62);
      return { x: r.foeX, y: r.floorY - fh * 0.5, top: r.floorY - fh, left: r.foeX - fh * 0.4, w: fh * 0.8, h: fh, footY: r.floorY, room: { x: r.x, y: r.y, w: r.w, h: r.h }, cleared: !!cleared[i], open: openNow(i) };
    }
    function tipsNow() { var out = [], seen = {}; for (var i = 0; i < rooms.length; i++) { var p = rooms[i].src.pick; if (!p || cleared[i] || seen[p]) continue; seen[p] = 1; var d = T.picks[p]; if (d && d.tip) out.push(d.tip); } return out; }
    function state() {
      return { level: levelId, phase: phase, cause: cause, attempt: attempt, step: stepN, t: Math.round(stepN * STEP), hero: { n: hero ? hero.n : 0, shown: shownN, shield: hero ? hero.shield : 0, at: hero && hero.at >= 0 ? rooms[hero.at].id : null, pose: hero ? hero.pose : null },
        rooms: rooms.map(function (r, i) { return { id: r.id, floor: r.floor, foe: r.src.foe || null, pick: r.src.pick || null, n: r.src.n == null ? null : r.src.n, lock: !!r.src.lock, open: openNow(i), cleared: !!cleared[i] }; }),
        order: order.map(function (o) { return o.room; }), act: act ? act.kind : null, busy: !!act, drag: !!drag, cursor: cursor == null ? null : rooms[cursor].id, auto: auto, bait: baitLeft ? baitLeft.slice() : null,
        hint: hand ? { room: rooms[hand.room].id, kind: hand.kind } : null, lockedMs: Math.round((stepN - lastLocked) * STEP), tips: act || drag || bot ? [] : tipsNow(), quietMs: Math.round(quietMs), idleMs: Math.round(idleMs), inputs: inputs, retryIn: Math.round(retryIn) };
    }

    // ---------------------------------------------------------------------------------------------------------
    // 6. Drawing (world px; the caller sets the transform with drawWorld(ctx, ox, oy, scale))
    // ---------------------------------------------------------------------------------------------------------
    var IMG = (art && art.images) || {}, META = (art && art.meta) || {}, patCache = {}, drawnBadges = [], lastBadges = [];
    function img(key) { var im = IMG[key]; return im && (im.naturalWidth || im.width) ? im : null; }
    function pattern(ctx, key, scale) {
      var im = img(key); if (!im) return null; var p = patCache[key];
      if (!p || p.ctx !== ctx) { try { p = { ctx: ctx, pat: ctx.createPattern(im, 'repeat') }; patCache[key] = p; } catch (e) { return null; } }
      if (p.pat && p.pat.setTransform && typeof DOMMatrix !== 'undefined') { try { p.pat.setTransform(new DOMMatrix().scale(scale, scale)); } catch (e2) { } }
      return p.pat;
    }
    function rr(ctx, x, y, w, h, r) { r = Math.min(r, w / 2, h / 2); ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
    function sprite(ctx, key, footX, footY, h, sx, sy, alpha, idleKey) {
      var im = img(key), m = META[key] || {}; if (!im) return false;
      var base = META[idleKey || key] || m, ih = base.h || im.height, sc = h / ih, w = (m.w || im.width) * sc, hh = (m.h || im.height) * sc, cx = m.cx == null ? 0.5 : m.cx;
      ctx.save(); if (alpha != null && alpha < 1) ctx.globalAlpha *= alpha;
      ctx.translate(footX, footY - (m.up || 0) * h); ctx.scale(sx || 1, sy || 1);
      ctx.drawImage(im, -w * cx, -hh, w, hh); ctx.restore(); return true;
    }
    function shadow(ctx, x, y, w) { ctx.save(); var g = ctx.createRadialGradient(x, y, 1, x, y, w); g.addColorStop(0, 'rgba(20,12,30,0.42)'); g.addColorStop(1, 'rgba(20,12,30,0)'); ctx.fillStyle = g; ctx.scale(1, 0.28); ctx.beginPath(); ctx.arc(x, y / 0.28, w, 0, 6.283); ctx.fill(); ctx.restore(); }
    function badgeW(ctx, label, big, extra) { var fs = big ? 19 : 16, r = big ? 17 : 14; ctx.save(); ctx.font = '900 ' + fs + 'px ' + FONT; var tw = ctx.measureText(String(label)).width; ctx.restore(); return Math.max(r * 2, tw + (big ? 18 : 14) + (extra ? 22 : 0)) + 4; }
    function badge(ctx, x, y, label, ring, big, extra) {
      label = String(label); var fs = big ? 19 : 16, r = big ? 17 : 14;
      ctx.save(); ctx.font = '900 ' + fs + 'px ' + FONT; var tw = ctx.measureText(label).width, w = Math.max(r * 2, tw + (big ? 18 : 14) + (extra ? 22 : 0)), h = r * 2;
      drawnBadges.push({ x: x - w / 2 - 2, y: y - h / 2 - 2, w: w + 4, h: h + 4, label: label });
      var bx = x - w / 2, by = y - h / 2;
      ctx.shadowColor = 'rgba(15,8,25,0.45)'; ctx.shadowBlur = 5; ctx.shadowOffsetY = 2;
      ctx.fillStyle = '#3a2418'; rr(ctx, bx - 2, by - 2, w + 4, h + 4, r + 2); ctx.fill(); ctx.shadowColor = 'transparent';
      ctx.fillStyle = ring; rr(ctx, bx, by, w, h, r); ctx.fill();
      var g = ctx.createLinearGradient(0, by + 3, 0, by + h - 3); g.addColorStop(0, '#fffaf0'); g.addColorStop(1, '#f1dfbd');
      ctx.fillStyle = g; rr(ctx, bx + 3, by + 3, w - 6, h - 6, r - 3); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.7)'; rr(ctx, bx + 6, by + 4, w - 12, 4, 2); ctx.fill();
      ctx.fillStyle = '#2b1a12'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      var tx = x + (extra ? 10 : 0);
      if (label.charAt(0) === '/') { divGlyph(ctx, tx - tw / 2 + 4, y, fs); ctx.fillText(label.slice(1), tx + 5, y + 1); }
      else ctx.fillText(label, tx, y + 1);
      if (extra === 'shield') { var im = img('pick-shield'); if (im) ctx.drawImage(im, bx + 4, by + 5, h - 10, h - 10); }
      ctx.restore(); return { x: bx, y: by, w: w, h: h };
    }
    function divGlyph(ctx, x, y, fs) { var s = fs * 0.34; ctx.fillRect(x - s, y - 1.2, s * 2, 2.6); ctx.beginPath(); ctx.arc(x, y - s * 0.95, 1.9, 0, 6.283); ctx.arc(x, y + s * 0.95, 1.9, 0, 6.283); ctx.fill(); }

    function drawCabinet(ctx) {
      var C = CAB, x = C.x, w = C.w, top = L.crownY, bot = C.baseY + C.plinth;
      // floor strip in front of the cabinet
      var wp = pattern(ctx, 'wood', 0.32);
      if (O.floor !== false) {
        var fg = ctx.createLinearGradient(0, bot - 6, 0, H); fg.addColorStop(0, '#5b3a2a'); fg.addColorStop(1, '#2e1c18');
        ctx.fillStyle = fg; ctx.fillRect(0, bot - 6, W, H - bot + 6);
        if (wp) { ctx.save(); ctx.globalAlpha = 0.35; ctx.fillStyle = wp; ctx.fillRect(0, bot - 6, W, H - bot + 6); ctx.restore(); }
        ctx.fillStyle = 'rgba(0,0,0,0.28)'; ctx.fillRect(0, bot - 6, W, 4);
      }
      // cabinet shadow on the wall and floor
      ctx.save(); ctx.fillStyle = 'rgba(12,6,24,0.35)'; ctx.filter = 'none'; rr(ctx, x + 8, top + 10, w, bot - top, 18); ctx.fill(); ctx.restore();
      shadow(ctx, W / 2, bot + 4, w * 0.62);
      // carcass in wood
      ctx.save();
      ctx.beginPath(); ctx.moveTo(x, bot); ctx.lineTo(x, top + 22); ctx.quadraticCurveTo(x, top, x + 22, top); ctx.lineTo(W / 2 - 46, top); ctx.quadraticCurveTo(W / 2, top - 26, W / 2 + 46, top); ctx.lineTo(x + w - 22, top); ctx.quadraticCurveTo(x + w, top, x + w, top + 22); ctx.lineTo(x + w, bot); ctx.closePath();
      ctx.fillStyle = '#8a5a34'; ctx.fill(); if (wp) { ctx.fillStyle = wp; ctx.globalAlpha = 0.9; ctx.fill(); ctx.globalAlpha = 1; }
      var sg = ctx.createLinearGradient(x, 0, x + w, 0); sg.addColorStop(0, 'rgba(255,214,150,0.18)'); sg.addColorStop(0.5, 'rgba(0,0,0,0)'); sg.addColorStop(1, 'rgba(20,10,40,0.35)');
      ctx.fillStyle = sg; ctx.fill(); ctx.lineWidth = 2.5; ctx.strokeStyle = '#3a2418'; ctx.stroke();
      ctx.restore();
      // crown trim: a cream band and a moon medallion
      ctx.save(); ctx.fillStyle = 'rgba(30,14,10,0.45)'; rr(ctx, x + 16, L.topY - 14, w - 32, 4, 2); ctx.fill(); ctx.fillStyle = 'rgba(255,226,170,0.4)'; rr(ctx, x + 16, L.topY - 19, w - 32, 3, 1.5); ctx.fill();
      ctx.fillStyle = '#3a2418'; ctx.beginPath(); ctx.arc(W / 2, top - 4, 14, 0, 6.283); ctx.fill(); ctx.fillStyle = '#f3c76a'; ctx.beginPath(); ctx.arc(W / 2, top - 4, 11.5, 0, 6.283); ctx.fill();
      ctx.fillStyle = '#8a5a34'; ctx.beginPath(); ctx.arc(W / 2 + 4.5, top - 6.5, 9.5, 0, 6.283); ctx.fill(); ctx.restore();
      // plinth with feet
      ctx.save(); ctx.fillStyle = '#6b4128'; rr(ctx, x - 4, C.baseY, w + 8, C.plinth, 4); ctx.fill(); if (wp) { ctx.globalAlpha = 0.6; ctx.fillStyle = wp; ctx.fill(); ctx.globalAlpha = 1; }
      ctx.strokeStyle = '#3a2418'; ctx.lineWidth = 2.5; ctx.stroke(); ctx.fillStyle = 'rgba(255,226,170,0.35)'; ctx.fillRect(x - 2, C.baseY + 2, w + 4, 2);
      ctx.fillStyle = '#4a2c1c'; [x + 10, x + w - 34].forEach(function (fx0) { rr(ctx, fx0, bot - 2, 24, 10, 4); ctx.fill(); }); ctx.restore();
    }
    function drawRoom(ctx, i) {
      var r = rooms[i], cub = img('cubby');
      ctx.save(); rr(ctx, r.x, r.y, r.w, r.h, 4); ctx.clip();
      if (cub) { var s = Math.max(r.w / cub.width, r.h / cub.height), dw = cub.width * s, dh = cub.height * s; ctx.drawImage(cub, r.x + (r.w - dw) / 2 + (i % 2 ? 0 : 0), r.y + (r.h - dh), dw, dh); }
      else { ctx.fillStyle = '#2f5a66'; ctx.fillRect(r.x, r.y, r.w, r.h); }
      // depth: shadow under the shelf above and along the posts
      var g = ctx.createLinearGradient(0, r.y, 0, r.y + 18); g.addColorStop(0, 'rgba(18,8,30,0.6)'); g.addColorStop(1, 'rgba(18,8,30,0)'); ctx.fillStyle = g; ctx.fillRect(r.x, r.y, r.w, 18);
      var g2 = ctx.createLinearGradient(r.x, 0, r.x + 12, 0); g2.addColorStop(0, 'rgba(18,8,30,0.45)'); g2.addColorStop(1, 'rgba(18,8,30,0)'); ctx.fillStyle = g2; ctx.fillRect(r.x, r.y, 12, r.h);
      var g3 = ctx.createLinearGradient(r.x + r.w, 0, r.x + r.w - 12, 0); g3.addColorStop(0, 'rgba(18,8,30,0.5)'); g3.addColorStop(1, 'rgba(18,8,30,0)'); ctx.fillStyle = g3; ctx.fillRect(r.x + r.w - 12, r.y, 12, r.h);
      // decoration (data: room.decor = index, or picked by position), behind the characters
      var dk = r.src.decor != null ? r.src.decor : [0, 1, 2, 3, 4, 6, 7][(i * 5 + r.floor * 3) % 7];
      if (dk !== false && dk !== -1 && (r.src.decor != null || (!r.src.pick && r.w >= 110))) { var dkey = 'decor-' + dk, dim = img(dkey); if (dim) {
        var dm = META[dkey] || {}, hang = dm.hang, dh2 = Math.min(r.h * 0.26, 30), dw2 = dh2 * (dim.width / dim.height);
        if (dw2 > r.w * 0.24) { dw2 = r.w * 0.24; dh2 = dw2 * dim.height / dim.width; }
        var dxp = r.x + 10 + dw2 / 2;
        ctx.save(); ctx.globalAlpha = 0.95; if (hang) ctx.drawImage(dim, r.x + r.w * 0.5 - dw2 / 2, r.y + 4, dw2, dh2); else { shadow(ctx, dxp, r.floorY - 1, dw2 * 0.5); ctx.drawImage(dim, dxp - dw2 / 2, r.floorY - dh2 + 2, dw2, dh2); } ctx.restore(); } }
      // floor lip
      ctx.fillStyle = 'rgba(30,14,10,0.35)'; ctx.fillRect(r.x, r.floorY + 2, r.w, r.y + r.h - r.floorY);
      ctx.restore();
      ctx.save(); ctx.strokeStyle = 'rgba(30,16,10,0.85)'; ctx.lineWidth = 2; rr(ctx, r.x, r.y, r.w, r.h, 4); ctx.stroke(); ctx.restore();
    }
    function drawShelves(ctx) {
      var wp = pattern(ctx, 'wood', 0.3);
      L.floors.forEach(function (q, f) {
        if (f === L.floors.length - 1) return; var y = q.y - CAB.shelf;
        ctx.save(); ctx.fillStyle = '#8a5a34'; ctx.fillRect(CAB.x + CAB.post - 2, y, CAB.w - 2 * CAB.post + 4, CAB.shelf);
        if (wp) { ctx.fillStyle = wp; ctx.fillRect(CAB.x + CAB.post - 2, y, CAB.w - 2 * CAB.post + 4, CAB.shelf); }
        ctx.fillStyle = 'rgba(255,226,170,0.45)'; ctx.fillRect(CAB.x + CAB.post, y, CAB.w - 2 * CAB.post, 2);
        ctx.fillStyle = 'rgba(30,14,10,0.6)'; ctx.fillRect(CAB.x + CAB.post, y + CAB.shelf - 2, CAB.w - 2 * CAB.post, 2); ctx.restore();
      });
    }
    function drawLock(ctx, i) {
      var r = rooms[i]; if (!r.src.lock) return;
      var opened = openNow(i), u = unlockFx[i], since = u == null ? -1 : (stepN - u) * STEP;
      if (cleared[i] || (opened && since > 700)) return;
      var a = opened ? clamp(1 - since / 700, 0, 1) : 1;
      ctx.save(); ctx.globalAlpha = a * 0.58; ctx.fillStyle = '#140c26'; rr(ctx, r.x, r.y, r.w, r.h, 4); ctx.fill(); ctx.restore();
      // chains across the opening
      ctx.save(); ctx.globalAlpha = a; var cx0 = r.x + 6, cx1 = r.x + r.w - 6, cy0 = r.y + 9, sag = r.h * 0.28, nL = Math.max(8, Math.round((cx1 - cx0) / 9));
      for (var q = 0; q <= nL; q++) { var u = q / nL, px = lerp(cx0, cx1, u), py = cy0 + 4 * sag * u * (1 - u), ang = Math.atan2(4 * sag * (1 - 2 * u), cx1 - cx0);
        ctx.save(); ctx.translate(px, py); ctx.rotate(ang); ctx.lineWidth = 3.4; ctx.strokeStyle = '#3a2418'; ctx.beginPath(); if (q % 2) ctx.ellipse(0, 0, 5.2, 2.2, 0, 0, 6.283); else ctx.ellipse(0, 0, 5.2, 3.4, 0, 0, 6.283); ctx.stroke();
        ctx.lineWidth = 1.8; ctx.strokeStyle = q % 2 ? '#c9a24f' : '#e2bd62'; ctx.stroke(); ctx.restore(); }
      ctx.restore();
      var sh = lockShake[i] != null ? (stepN - lockShake[i]) * STEP : 9999, wob = sh < 420 ? Math.sin(sh / 28) * 6 * (1 - sh / 420) : 0;
      var lk = opened ? 'lock-open' : 'lock', im = img(lk) || img('lock'), lh = Math.min(30, r.h * 0.34), drop = opened ? easeOut(since / 700) * 20 : 0;
      if (im) { var lw = lh * im.width / im.height; ctx.save(); ctx.globalAlpha = a; ctx.translate(r.x + r.w / 2 + wob, r.y + 9 + r.h * 0.28 + lh * 0.42 + drop); ctx.rotate(wob * 0.03); ctx.drawImage(im, -lw / 2, -lh / 2, lw, lh); ctx.restore(); }
    }
    function drawFoe(ctx, i, under) {
      var r = rooms[i], d = T.foes[r.src.foe], f = foeState(i); if (!d || !f) return;
      var h = L.charH * num(d.h, 1) * roomScale(i), key = (d.art || r.src.foe) + '-' + f.pose, idleKey = (d.art || r.src.foe) + '-idle';
      var breathe = f.pose === 'idle' ? 1 + Math.sin((stepN + i * 17) / 22) * 0.018 : f.sq;
      ctx.save(); ctx.beginPath(); ctx.rect(r.x, r.y - 40, r.w, r.h + 40); ctx.clip();
      shadow(ctx, f.x, f.y + 1, h * 0.42);
      var ok = sprite(ctx, key, f.x, f.y, h, f.sx || 1, breathe, f.alpha, idleKey); ctx.restore();
      if (!ok) { ctx.fillStyle = '#a66'; rr(ctx, f.x - h * 0.35, f.y - h, h * 0.7, h, 12); ctx.fill(); }
      if (act && act.kind === 'fight' && act.room === i && act.t >= 260 && act.t < 330) { ctx.save(); ctx.globalCompositeOperation = 'source-atop'; ctx.restore(); }
    }
    function foeBadgePos(i) {
      var r = rooms[i], f = foeState(i), d = T.foes[r.src.foe]; if (!f || !d) return null;
      var h = L.charH * num(d.h, 1) * roomScale(i); return { x: f.x, y: Math.max(r.y + 17, f.y - h - 14) };
    }
    function foeBadge(ctx, i, pos) {
      var r = rooms[i], d = T.foes[r.src.foe]; if (!pos || !d) return;
      var danger = num(r.src.n, 0) >= hero.n;
      if (pos.faded) { ctx.save(); ctx.globalAlpha *= 0.22; }
      badge(ctx, pos.x, pos.y, String(r.src.n), danger ? (d.ring || '#d46a4f') : '#4f9e6f', !!d.boss, null);
      if (pos.faded) { ctx.restore(); drawnBadges[drawnBadges.length - 1].faded = true; }
    }
    function drawPick(ctx, i) {
      var r = rooms[i], d = T.picks[r.src.pick]; if (!d || cleared[i]) return;
      var t = act && act.room === i && act.kind === 'pick' ? act.t : -1;
      if (t >= 300) return;
      var bob = Math.sin((stepN + i * 13) / 18) * 3, s = L.charH * 0.58, x = r.foeX, y = r.floorY - s * 0.65 + bob;
      if (t >= 0) { var u = clamp(t / 300, 0, 1); x = lerp(x, hero.x, ease(u)); y = lerp(y, hero.y - L.charH * 0.6, ease(u)); s *= 1 - 0.5 * u; }
      // glow under the pick-up
      ctx.save(); var g = ctx.createRadialGradient(x, y, 2, x, y, s * 0.9); g.addColorStop(0, d.trap ? 'rgba(140,130,120,0.35)' : 'rgba(255,240,170,0.55)'); g.addColorStop(1, 'rgba(255,240,170,0)'); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, s * 0.9, 0, 6.283); ctx.fill(); ctx.restore();
      shadow(ctx, r.foeX, r.floorY + 1, s * 0.32);
      var im = img(d.art);
      if (typeof d.draw === 'function') { ctx.save(); ctx.translate(x, y); try { d.draw(ctx, s, r.src); } catch (e) { } ctx.restore(); }
      else if (im) { var w = s * im.width / Math.max(im.width, im.height), hh = s * im.height / Math.max(im.width, im.height); ctx.drawImage(im, x - w / 2, y - hh / 2, w, hh); }
      else { ctx.fillStyle = d.color || '#7fd1b0'; ctx.beginPath(); ctx.arc(x, y, s * 0.4, 0, 6.283); ctx.fill(); ctx.strokeStyle = '#3a2418'; ctx.lineWidth = 2; ctx.stroke(); }
    }
    function pickBadgePos(i) {
      var r = rooms[i], d = T.picks[r.src.pick]; if (!d || cleared[i] || (act && act.room === i)) return null;
      var s = L.charH * 0.58; return { x: r.foeX, y: Math.max(r.y + 17, r.floorY - s * 1.25 - 12) };
    }
    function pickBadge(ctx, i, pos) {
      var r = rooms[i], d = T.picks[r.src.pick]; if (!pos || !d) return;
      var lab = pickLabel(d, r.src); if (!lab) return; if (pos.faded) { ctx.save(); ctx.globalAlpha *= 0.22; }
      badge(ctx, pos.x, pos.y, lab, d.ring || '#3fa98b', false, null);
      if (pos.faded) { ctx.restore(); drawnBadges[drawnBadges.length - 1].faded = true; }
    }
    function drawHero(ctx) {
      var p = heroDrawPos(), hs = heroScale(), h = L.charH * hs, pose = hero.pose, key = 'hero-' + pose, rmi = !p.lift ? (hero.at >= 0 ? hero.at : -1) : -1;
      if (rmi >= 0) { var rc = rooms[rmi]; ctx.save(); ctx.beginPath(); ctx.rect(rc.x, rc.y - 60, rc.w, rc.h + 60); ctx.clip(); }
      var sqz = 1;
      if (!p.lift && pose === 'idle') sqz = 1 + Math.sin(stepN / 20) * 0.02;
      if (act && act.kind === 'hop' && act.t > act.dur - 70) sqz = 0.94;
      if (!p.lift) shadow(ctx, p.x, p.y + 1, h * 0.38); else { var gy = groundBelow(p.x, p.y); shadow(ctx, p.x, gy, h * 0.3 * clamp(1 - (gy - p.y) / 200, 0.4, 1)); }
      var liftY = p.lift && pose === 'lift' ? p.y : p.y;
      if (!sprite(ctx, key, p.x, liftY, h, 1, sqz, 1, 'hero-idle')) { ctx.fillStyle = '#6cc3a8'; rr(ctx, p.x - h * 0.3, liftY - h, h * 0.6, h, 10); ctx.fill(); }
      if (rmi >= 0) ctx.restore();
    }
    function groundBelow(x, y) { var best = CAB.startY; for (var i = 0; i < rooms.length; i++) { var r = rooms[i]; if (x >= r.x && x <= r.x + r.w && r.floorY >= y - 2 && r.floorY < best) best = r.floorY; } return best; }
    function heroBadgePos() {
      var p = heroDrawPos(), h = L.charH * heroScale(), y = p.y - h - 14, rm = hero.at >= 0 && !p.lift ? rooms[hero.at] : null, bx = p.x;
      if (rm) y = Math.max(rm.y + 21, y);
      else if (!p.lift && p.y > CAB.baseY) { bx = p.x + h * 0.55 + 14; y = p.y - h * 0.62; }
      return { x: bx, y: y, room: rm ? hero.at : -1 };
    }
    function heroBadge(ctx, pos) {
      var pop = countT < 1 ? 1 + Math.sin(countT * Math.PI) * 0.22 : 1;
      ctx.save(); ctx.translate(pos.x, pos.y); ctx.scale(pop, pop); badge(ctx, 0, 0, String(shownN), '#d9a441', true, hero.shield > 0 ? 'shield' : null); ctx.restore();
      if (pop !== 1) { var b = drawnBadges[drawnBadges.length - 1]; b.x = pos.x + b.x * pop; b.y = pos.y + b.y * pop; b.w *= pop; b.h *= pop; } else { var b2 = drawnBadges[drawnBadges.length - 1]; b2.x += pos.x; b2.y += pos.y; }
      drawnBadges[drawnBadges.length - 1].hero = true;
    }
    // badges of one room never overlap: the hero's sits left, the foe's right, both kept inside the room
    function layoutBadges(ctx) {
      var out = { foes: {}, hero: heroBadgePos() }, i;
      for (i = 0; i < rooms.length; i++) {
        var fp0 = out.foes[i] = rooms[i].src.foe ? foeBadgePos(i) : pickBadgePos(i); if (!fp0) continue;
        var rq = rooms[i], d0 = rq.src.foe ? T.foes[rq.src.foe] : null, w0 = badgeW(ctx, rq.src.foe ? rq.src.n : pickLabel(T.picks[rq.src.pick], rq.src), !!(d0 && d0.boss), false);
        fp0.x = clamp(fp0.x, rq.x + w0 / 2 + 2, rq.x + rq.w - w0 / 2 - 2);   // every badge stays inside its own room
      }
      var hp = out.hero; if (hp.room >= 0) { var rh = rooms[hp.room], hw0 = badgeW(ctx, shownN, true, hero.shield > 0); hp.x = clamp(hp.x, rh.x + hw0 / 2 + 2, rh.x + rh.w - hw0 / 2 - 2); }
      var hi = hp.room >= 0 ? hp.room : (act && act.room >= 0 && (act.kind === 'fight' || act.kind === 'lose' || act.kind === 'block' || act.kind === 'pick') ? act.room : -1);
      if (hi >= 0 && out.foes[hi]) {
        var r = rooms[hi], fp = out.foes[hi], d = rooms[hi].src.foe ? T.foes[rooms[hi].src.foe] : null;
        var hw = badgeW(ctx, shownN, true, hero.shield > 0), fw = badgeW(ctx, rooms[hi].src.foe ? rooms[hi].src.n : pickLabel(T.picks[rooms[hi].src.pick], rooms[hi].src), !!(d && d.boss), false);
        if (Math.abs(hp.y - fp.y) < 34) {
          var need = (hw + fw) / 2 + 4, gap = fp.x - hp.x;
          if (gap < need) { var mid = (hp.x + fp.x) / 2; hp.x = mid - need / 2; fp.x = mid + need / 2; }
          var lo = r.x + hw / 2 + 2, hiX = r.x + r.w - fw / 2 - 2;
          if (hp.x < lo) { fp.x += lo - hp.x; hp.x = lo; } if (fp.x > hiX) { hp.x -= fp.x - hiX; fp.x = hiX; }
          if (fp.x - hp.x < need) { fp.y = hp.y + 44; }
        }
      }
      if (heroDrawPos().lift) {   // carried: try above his head, then beside it; if every spot touches a room badge, dim that badge
        var hw2 = badgeW(ctx, shownN, true, hero.shield > 0) + 4, hh2 = 42, hp2 = out.hero, p2 = heroDrawPos(), h2 = L.charH;
        var cand = [[hp2.x, hp2.y], [p2.x - h2 * 0.45 - hw2 / 2, p2.y - h2 * 0.8], [p2.x + h2 * 0.45 + hw2 / 2, p2.y - h2 * 0.8]];
        var hits = function (cx2, cy2) { var hl = []; for (var q in out.foes) { var f2 = out.foes[q]; if (!f2) continue; var rq2 = rooms[q], fw2 = badgeW(ctx, rq2.src.foe ? rq2.src.n : pickLabel(T.picks[rq2.src.pick], rq2.src), false, false) + 6;
          if (Math.abs(cx2 - f2.x) < (hw2 + fw2) / 2 && Math.abs(cy2 - f2.y) < (hh2 + 34) / 2) hl.push(q); } return hl; };
        var best = null; for (var c2 = 0; c2 < cand.length && !best; c2++) if (!hits(cand[c2][0], cand[c2][1]).length) best = cand[c2];
        if (best) { hp2.x = best[0]; hp2.y = best[1]; } else hits(hp2.x, hp2.y).forEach(function (q) { out.foes[q].faded = true; });
      }
      return out;
    }
    function drawFx(ctx, orbitOnly) {
      fx.forEach(function (p) {
        if ((p.kind === 'orbit') !== !!orbitOnly) return;
        var a = 1 - p.age / p.life;
        if (p.kind === 'confetti') { ctx.save(); ctx.globalAlpha = Math.min(1, a * 2); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.fillStyle = p.c; ctx.fillRect(-p.s, -p.s * 0.5, p.s * 2, p.s); ctx.restore(); }
        else if (p.kind === 'spark') { ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = '#fff6d0'; ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - p.vx * 3, p.y - p.vy * 3); ctx.stroke(); ctx.restore(); }
        else if (p.kind === 'puff') { ctx.save(); ctx.globalAlpha = a * 0.9; ctx.fillStyle = p.c; ctx.strokeStyle = 'rgba(58,36,24,0.55)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(p.x, p.y, p.r * (0.6 + 0.6 * (1 - a)), 0, 6.283); ctx.fill(); ctx.stroke(); ctx.restore(); }
        else if (p.kind === 'text') { var sc = p.age < 8 ? back(p.age / 8) : 1; ctx.save(); ctx.globalAlpha = Math.min(1, a * 2.5); ctx.translate(p.x, p.y); ctx.scale(sc, sc); ctx.font = '900 ' + p.size + 'px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round'; ctx.lineWidth = 5; ctx.strokeStyle = '#3a2418'; ctx.strokeText(p.s, 0, 0); ctx.fillStyle = p.c; ctx.fillText(p.s, 0, 0); ctx.restore(); }
        else if (p.kind === 'fly') { var u = ease(p.age / p.life), x = lerp(p.x0, p.x1, u), y = lerp(p.y0, p.y1, u) - Math.sin(u * Math.PI) * 26; ctx.save(); ctx.font = '900 17px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round'; ctx.lineWidth = 5; ctx.strokeStyle = '#3a2418'; ctx.strokeText(p.s, x, y); ctx.fillStyle = p.c; ctx.fillText(p.s, x, y); ctx.restore(); }
        else if (p.kind === 'orbit') { var hp = heroDrawPos(), ang = stepN / 9 + p.k * 2.094, ox = Math.cos(ang) * 16, oy = Math.sin(ang) * 5; starGlyph(ctx, hp.x + ox, hp.y - L.charH * 0.8 + oy, 5.5, '#ffe27a'); }
      });
    }
    function drawShieldPop(ctx) {
      if (!shieldPop) return; var im = img('pick-shield'), u = shieldPop.t / 700, x = shieldPop.x + u * 34, y = shieldPop.y - Math.sin(u * Math.PI) * 46 + u * 20, s2 = L.charH * 0.42;
      if (!im) return; ctx.save(); ctx.globalAlpha = 1 - clamp((u - 0.7) / 0.3, 0, 1); ctx.translate(x, y); ctx.rotate(u * 9); ctx.drawImage(im, -s2 / 2, -s2 / 2, s2, s2); ctx.restore();
    }
    function starGlyph(ctx, x, y, r, c) { ctx.save(); ctx.fillStyle = c; ctx.strokeStyle = '#3a2418'; ctx.lineWidth = 1.4; ctx.beginPath(); for (var q = 0; q < 10; q++) { var rr2 = q % 2 ? r * 0.45 : r, a = -Math.PI / 2 + q * Math.PI / 5; ctx.lineTo(x + Math.cos(a) * rr2, y + Math.sin(a) * rr2); } ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore(); }
    function drawTargets(ctx) {
      // while dragging: open rooms glow, the hovered one brighter; the keyboard cursor; locked rooms stay dark
      var hov = drag ? drag.hover : -1, cur = cursor;
      for (var i = 0; i < rooms.length; i++) {
        if (cleared[i] || i === hero.at) continue; var r = rooms[i], open = openNow(i);
        if (!(drag || bot) && i !== cur) continue;
        if (!open) continue;
        var on = i === hov || i === cur || (bot && bot.room === i && bot.t > 260 + PRM.botDragMs * 0.6);
        ctx.save(); ctx.lineWidth = on ? 4 : 2.5; ctx.strokeStyle = on ? 'rgba(255,233,150,0.95)' : 'rgba(255,233,150,0.4)';
        if (i === cur && !drag) ctx.setLineDash([8, 5]);
        ctx.shadowColor = 'rgba(255,220,120,0.8)'; ctx.shadowBlur = on ? 12 : 4; rr(ctx, r.x + 2, r.y + 2, r.w - 4, r.h - 4, 5); ctx.stroke(); ctx.restore();
      }
    }
    function drawHand(ctx) {
      var ph = null, from, to, alpha = 1, press = 0, ring = -1;
      if (bot) {
        var t = bot.t, g = 260, D = PRM.botDragMs, u;
        from = { x: hero.x + 6, y: hero.y - L.charH * 0.45 }; to = { x: bot.to.x + 6, y: bot.to.y + 4 };
        if (t < g) { u = ease(t / g); var px = lerp(from.x + 40, from.x, u), py = lerp(from.y + 40, from.y, u); alpha = u; drawGlove(ctx, px, py, alpha, 0); return; }
        var hp = heroDrawPos(); press = 1; drawGlove(ctx, hp.x + 6, hp.y - L.charH * 0.45, 1, press); return;
      }
      if (!hand) return;
      ph = hand.ph; var r = rooms[hand.room]; ring = hand.room;
      from = { x: hero.x + 6, y: hero.y - L.charH * 0.45 }; to = { x: lerp(r.heroX, r.foeX, 0.3), y: r.floorY - L.charH * 0.45 };
      // pulse the target room
      ctx.save(); var pu = 0.5 + 0.5 * Math.sin(ph * Math.PI * 4); ctx.strokeStyle = 'rgba(255,236,160,' + (0.45 + 0.4 * pu) + ')'; ctx.lineWidth = 3.5; ctx.shadowColor = 'rgba(255,220,120,0.9)'; ctx.shadowBlur = 10; rr(ctx, r.x + 2, r.y + 2, r.w - 4, r.h - 4, 5); ctx.stroke(); ctx.restore();
      // dotted path
      var mid = { x: (from.x + to.x) / 2 + 22, y: Math.min(from.y, to.y) - 36 };
      ctx.save(); ctx.fillStyle = 'rgba(255,246,214,0.85)';
      for (var q = 1; q < 12; q++) { var s = q / 12, bx = (1 - s) * (1 - s) * from.x + 2 * (1 - s) * s * mid.x + s * s * to.x, by = (1 - s) * (1 - s) * from.y + 2 * (1 - s) * s * mid.y + s * s * to.y; ctx.globalAlpha = 0.25 + 0.6 * (s <= ph * 1.3 ? 1 : 0.3); ctx.beginPath(); ctx.arc(bx, by, 2.4, 0, 6.283); ctx.fill(); }
      ctx.restore();
      var e, hx, hy;
      if (ph < 0.14) { e = ease(ph / 0.14); hx = lerp(from.x + 34, from.x, e); hy = lerp(from.y + 34, from.y, e); alpha = e; press = 0; }
      else if (ph < 0.22) { hx = from.x; hy = from.y; press = (ph - 0.14) / 0.08; }
      else if (ph < 0.78) { e = ease((ph - 0.22) / 0.56); hx = (1 - e) * (1 - e) * from.x + 2 * (1 - e) * e * mid.x + e * e * to.x; hy = (1 - e) * (1 - e) * from.y + 2 * (1 - e) * e * mid.y + e * e * to.y; press = 1;
        // a ghost of the hero rides with the hand (outline only)
        ctx.save(); ctx.globalAlpha = 0.0; ctx.restore(); }
      else { hx = to.x; hy = to.y; press = 1 - clamp((ph - 0.78) / 0.08, 0, 1); alpha = 1 - clamp((ph - 0.86) / 0.14, 0, 1); }
      drawGlove(ctx, hx, hy, alpha, press);
    }
    function drawGlove(ctx, x, y, alpha, press) {
      // a cartoon pointing hand (fingertip at x, y), drawn in code
      ctx.save(); ctx.globalAlpha *= alpha; ctx.translate(x, y); var s = 1 - press * 0.12; ctx.scale(s, s); ctx.rotate(-0.35);
      if (press > 0.5) { ctx.save(); ctx.globalAlpha *= 0.6; ctx.strokeStyle = '#fff3c4'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(0, 0, 9 + press * 6, 0, 6.283); ctx.stroke(); ctx.restore(); }
      ctx.lineJoin = 'round'; ctx.lineWidth = 2.6; ctx.strokeStyle = '#3a2418';
      ctx.fillStyle = 'rgba(20,10,30,0.25)'; ctx.beginPath(); ctx.ellipse(6, 30, 14, 6, 0, 0, 6.283); ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); // index finger
      ctx.moveTo(-4, 2); ctx.quadraticCurveTo(-5, -2, 0, -2); ctx.quadraticCurveTo(5, -2, 4.5, 3); ctx.lineTo(5, 16);
      ctx.quadraticCurveTo(12, 12, 15, 16); ctx.quadraticCurveTo(21, 14, 23, 19); ctx.quadraticCurveTo(29, 18, 29, 25); // knuckles
      ctx.quadraticCurveTo(30, 38, 18, 42); ctx.lineTo(2, 42); ctx.quadraticCurveTo(-9, 38, -10, 27); ctx.lineTo(-13, 19); ctx.quadraticCurveTo(-14, 13, -8, 14); ctx.lineTo(-4, 20); ctx.closePath();
      ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(5, 16); ctx.lineTo(5.5, 23); ctx.moveTo(15, 16); ctx.lineTo(15, 23); ctx.moveTo(23, 19); ctx.lineTo(22.5, 25); ctx.stroke();
      ctx.fillStyle = '#e94f6a'; rr(ctx, -1, 42, 22, 7, 2); ctx.fill(); ctx.stroke();
      ctx.restore();
    }
    function drawStart(ctx) { }
    function drawWorld(ctx, ox, oy, scale) {
      if (!lv) return; scale = scale || 1;
      ctx.save(); ctx.translate(ox || 0, oy || 0); ctx.scale(scale, scale);
      ctx.imageSmoothingEnabled = true; try { ctx.imageSmoothingQuality = 'high'; } catch (e) { }
      if (O.backdrop !== false) { var bd = img('backdrop'); if (bd) { var s = Math.max(W / bd.width, H / bd.height); ctx.drawImage(bd, (W - bd.width * s) / 2, (H - bd.height * s) / 2, bd.width * s, bd.height * s); } else { ctx.fillStyle = '#2b2550'; ctx.fillRect(0, 0, W, H); } }
      drawCabinet(ctx);
      for (var i = 0; i < rooms.length; i++) drawRoom(ctx, i);
      drawShelves(ctx);
      drawStart(ctx);
      drawTargets(ctx);
      var front = -1;
      for (i = 0; i < rooms.length; i++) { if (rooms[i].src.pick) drawPick(ctx, i); else { var fs0 = foeState(i); if (fs0 && fs0.front) front = i; else drawFoe(ctx, i); } }
      for (i = 0; i < rooms.length; i++) drawLock(ctx, i);
      var heroOnTop = true;
      if (heroOnTop) drawHero(ctx);
      if (front >= 0) drawFoe(ctx, front);
      drawFx(ctx, true);   // the dazed stars go under the number badges
      drawnBadges = []; var BL = layoutBadges(ctx);
      for (i = 0; i < rooms.length; i++) { if (rooms[i].src.foe) foeBadge(ctx, i, BL.foes[i]); else pickBadge(ctx, i, BL.foes[i]); }
      heroBadge(ctx, BL.hero);
      lastBadges = drawnBadges.slice();
      drawShieldPop(ctx);
      drawFx(ctx);
      if (O.hand !== false) drawHand(ctx);
      ctx.restore();
    }
    function uiRects() { // world px of the number badges (for addons placing their own labels)
      var out = []; if (!lv) return out;
      var p = heroDrawPos(); out.push({ name: 'badge-hero', x: p.x - 26, y: p.y - L.charH - 31, w: 52, h: 34 });
      for (var i = 0; i < rooms.length; i++) { if (cleared[i]) continue; var r = rooms[i]; out.push({ name: 'badge-' + r.id, x: r.foeX - 24, y: r.y + 2, w: 48, h: 32 }); }
      return out;
    }

    if (O.level) load(O.level);
    return {
      version: VERSION, update: update, drawWorld: drawWorld, pointer: pointer, press: press, input: takeInput, load: load, retry: retry,
      enter: function (id, by) { var i = roomIndex(id); if (i < 0) return false; if (by !== 'auto') takeInput(); return enter(i, by || 'player', null); },
      setAuto: function (m) { auto = m || false; bot = null; baitLeft = auto === 'bait' ? (lv && lv.bait || []).slice() : null; quietMs = 0; },
      auto: function () { return auto; }, state: state, actors: actors, anchor: anchor, uiRects: uiRects, level: function () { return lv; }, layout: function () { return L; },
      roomRect: function (id) { var i = roomIndex(id); if (i < 0) return null; var r = rooms[i]; return { x: r.x, y: r.y, w: r.w, h: r.h, floorY: r.floorY }; },
      heroRect: function () { var p = heroDrawPos(); return { x: p.x - L.charH * 0.4, y: p.y - L.charH, w: L.charH * 0.8, h: L.charH }; },
      hint: function () { return hand ? { room: rooms[hand.room].id, kind: hand.kind } : null; }, badgeRects: function () { return lastBadges.slice(); }, nextMove: function () { return lv ? nextMove() : null; },
      events: function () { return evs.slice(); }, tables: function () { return T; }, size: function () { return { w: W, h: H }; }
    };
  }

  // load a bundle {key: dataURI} (+ meta) into images; cb(art) once every image decoded
  function loadArt(bundle, meta, cb) {
    var images = {}, keys = Object.keys(bundle || {}), left = keys.length;
    var done = function () { if (--left <= 0 && cb) cb({ images: images, meta: meta || {} }); };
    if (!left) { if (cb) cb({ images: images, meta: meta || {} }); return; }
    keys.forEach(function (k) { var im = new Image(); im.onload = done; im.onerror = done; im.src = bundle[k]; images[k] = im; });
  }

  var API = { version: VERSION, create: create, solve: solve, check: check, play: play, resolve: resolve, applyPick: applyPick, layoutTower: layoutTower, loadArt: loadArt,
    FOES: FOES, PICKS: PICKS, MAXN: MAXN, WORLD: { w: W, h: H }, STEP: STEP, pickLabel: pickLabel };
  root.GameDNA_PowerTower = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
