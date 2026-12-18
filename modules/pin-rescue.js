/* GameDNA_PinRescue v1.2.2 - P-01 pull-the-pin rescue (system element of the Game DNA library).
 * A cut-away tower of chambers; brass pins hold back sand, water, lava, sunstones (treasure) and foes. Tapping a pin slides
 * it out; materials fall and mix by fixed-step cell rules (water + lava = stone, lava burns foes and the hero, sand piles,
 * the hero collects the treasure that reaches her). Win: the hero is alive, has the treasure she needs and nothing moves.
 * One plain script, no dependencies, ASCII only. Deterministic: only the level, the pulls and update(dt) move it (no
 * Math.random, no Date). The same rules run the game, the bot, simulate(), solve() and check() (headless in node).
 * v1.1.0: bodies are solid to grains (grains slide off her head, grains that slide in from the side are tucked under her
 * and she rides up on them; sand piled on an imp buries it for good), water may wade round a body but a living head under
 * water drowns (cause 'water').
 * v1.2.0: cooled stone slumps into a low even heap (no peaks, no notch round her); the floors hold only the water the lava
 * needs, so a pool settles at most at her knees (4 of 12 rows, checks/bodies.mjs); a wading body stays opaque: a light tint
 * over its wet rows and the pool's surface line across it (checks/wade.py).
 * v1.2.1: a falling mass parts round her head (a grain over her head moves to the first open cell beside her shoulders)
 * and, walled in, she climbs through it a row per step, so no slot or lintel ever stands round her (checks/bodies.mjs).
 * v1.2.2: the idle-hint clock runs only while the board is quiet (the bot's condition), so obeying the hand the moment it
 * shows always wins (checks/hints.mjs); collected sunstones fly sideways first, then down beside her, never across her.
 * API: module/README.md. */
(function (root) {
  'use strict';
  var VERSION = '1.2.2', CELL = 4, GW = 64, GH = 100, STEP = 1000 / 60;
  var HERO_W = 7, HERO_H = 12, FOE_W = 7, FOE_H = 7;
  // characters are solid to grains from above: a grain never enters a head row (on the hero it slides off her shoulders, on an
  // imp it piles up and buries it); grains that slide in from the side are tucked under the body, which rides up on them;
  // water may wade around a body but never over a living head (the hero drowns, an imp is washed out)
  var BODY_SOLID = true, DROWN_STEPS = 12;
  // a falling mass never keeps a body-shaped slot round her: when grains rest on her head and the pile beside her already
  // reaches her head, she climbs through the mass one row per step (the row over her head and the row at her feet swap)
  var CLIMB = true, FLOW_ROUND = true, QUIET_IDLE = true;

  // ---------- materials (data) ----------
  var BUILTIN = {
    sand:  { name: 'Sand', kind: 'powder', density: 3, colors: ['#e9c47c', '#d6a95d', '#f4d99a'], look: 'grain' },
    water: { name: 'Water', kind: 'liquid', density: 1, spread: 16, every: 1, colors: ['#3cb6ee', '#5fcaf6', '#2a98d8'], look: 'liquid',
             react: { lava: { self: null, other: 'stone', fx: 'steam' } } },
    lava:  { name: 'Lava', kind: 'liquid', density: 2, spread: 3, every: 2, colors: ['#ff6a12', '#ffb32e', '#e8420e'], look: 'glow',
             kills: { hero: true, foe: true }, react: { gold: { other: null, fx: 'melt' } } },
    stone: { name: 'Stone', kind: 'powder', density: 4, spread: 3, colors: ['#5b5f78', '#4a4e66', '#70758f'], look: 'rock' },
    gold:  { name: 'Sunstones', kind: 'powder', density: 3, colors: ['#ffb43a', '#ff9c22', '#ffd25a'], look: 'gem', treasure: true }
  };
  var BUILTIN_IDS = ['sand', 'water', 'lava', 'stone', 'gold'];
  var DEFAULTS = { pullMs: 260, hintMs: 3000, settleMs: 400, botWaitMs: 520, botHandMs: 520, retryMs: 1300, foeEvery: 5,
                   hints: 'on', tutorial: 'on', speed: 1, maxMs: 60000, reach: 4, collectPerStep: 3 };

  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function num(v, d) { return v == null || v === '' || isNaN(+v) ? d : +v; }
  function hash(a, b, c) { var h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16; return h >>> 0; }
  function safe(fn, a, b) { try { return fn ? fn(a, b) : undefined; } catch (e) { if (root.console) console.error('[pin-rescue] callback', e); } }

  function matTable(extra) {
    var list = [null], byId = {};
    function add(id, d) { if (byId[id]) { list[byId[id].idx] = Object.assign({}, list[byId[id].idx], d); byId[id] = list[byId[id].idx]; return; }
      var m = Object.assign({ id: id, kind: 'powder', density: 3, colors: ['#cccccc'], look: d && d.kind === 'liquid' ? 'liquid' : 'grain' }, d); m.id = id; m.idx = list.length; list.push(m); byId[id] = m; }
    BUILTIN_IDS.forEach(function (id) { add(id, clone(BUILTIN[id])); });
    if (extra) Object.keys(extra).forEach(function (id) { add(id, extra[id]); });
    list.forEach(function (m) { if (!m) return; m.spread = num(m.spread, m.kind === 'liquid' ? 4 : 0); m.every = Math.max(1, num(m.every, 1)); m.density = num(m.density, 3); });
    return { list: list, byId: byId };
  }

  // ---------- level parsing ----------
  function parseLevel(level, mats) {
    var L = clone(level || {}); var W = L.w || GW, H = L.h || GH;
    var solid = new Uint8Array(W * H), mat = new Uint8Array(W * H), vr = new Uint8Array(W * H);
    (L.walls || []).forEach(function (r) { for (var y = r[1]; y < r[1] + r[3]; y++) for (var x = r[0]; x < r[0] + r[2]; x++) if (x >= 0 && y >= 0 && x < W && y < H) solid[y * W + x] = 1; });
    var problems = [];
    (L.fill || []).forEach(function (f) {
      var m = mats.byId[f.mat]; if (!m) { problems.push('unknown material ' + f.mat); return; }
      var r = f.rect; for (var y = r[1]; y < r[1] + r[3]; y++) for (var x = r[0]; x < r[0] + r[2]; x++) {
        if (x < 0 || y < 0 || x >= W || y >= H) continue; var i = y * W + x; if (solid[i]) continue;
        if (f.every && hash(x, y, 7) % f.every) continue; mat[i] = m.idx; vr[i] = hash(x, y, m.idx) & 255; }
    });
    var pins = (L.pins || []).map(function (p, k) {
      var q = { id: String(p.id != null ? p.id : String.fromCharCode(97 + k)), x: p.x | 0, y: p.y | 0, len: Math.max(2, p.len | 0), axis: p.axis === 'v' ? 'v' : 'h',
                out: p.out || (p.axis === 'v' ? 'up' : 'right'), type: p.type || 'pin', off: 0, state: 'in', idx: k, data: p };
      return q;
    });
    var tower = L.tower;
    if (!tower) { var x0 = W, y0 = H, x1 = 0, y1 = 0; (L.walls || []).forEach(function (r) { x0 = Math.min(x0, r[0]); y0 = Math.min(y0, r[1]); x1 = Math.max(x1, r[0] + r[2]); y1 = Math.max(y1, r[1] + r[3]); }); tower = [x0, y0, x1 - x0, y1 - y0]; }
    return { L: L, W: W, H: H, solid: solid, mat0: mat, vr0: vr, pins: pins, tower: tower, problems: problems };
  }

  // ---------- the simulation (one object, used by instances and by the headless checks) ----------
  function Sim(level, opts) {
    opts = opts || {};
    this.mats = matTable(opts.materials);
    this.P = Object.assign({}, DEFAULTS, opts.params || {});
    var B = parseLevel(level, this.mats);
    this.B = B; this.W = B.W; this.H = B.H; this.level = B.L;
    this.mat = B.mat0.slice(); this.vr = B.vr0.slice(); this.stamp = new Uint32Array(B.W * B.H); this.occ = new Int8Array(B.W * B.H);
    this.pins = B.pins.map(function (p) { return Object.assign({}, p); });
    this.pinCover = new Int8Array(B.W * B.H); this.rebuildPins();
    this.step = 0; this.events = []; this.fx = { steam: [], melt: [], spark: [] };
    var h = B.L.hero || { x: 32, y: 90 };
    this.hero = { id: 'hero', x: h.x | 0, y: h.y | 0, w: HERO_W, h: HERO_H, alive: true, pose: 'idle', cause: null, fall: 0, poseT: 0, worry: 0 };
    this.foes = (B.L.foes || []).map(function (f, k) { return { id: 'imp' + k, x: f.x | 0, y: f.y | 0, w: FOE_W, h: FOE_H, alive: true, dir: f.dir === 'right' ? 1 : -1, moving: 0, moves: 0, hop: 0, pose: 'idle', deadT: 0, by: null, bite: 0, fall: 0 }; });
    this.room = this.flood(this.hero);
    var g = 0, mats = this.mats; for (var i = 0; i < this.mat.length; i++) if (this.mat[i] && mats.list[this.mat[i]].treasure) g++;
    this.gold0 = g; this.collected = 0; this.lost = 0;
    var need = B.L.need == null ? 0.6 : +B.L.need; this.need = need <= 1 ? Math.max(1, Math.ceil(need * g)) : Math.min(g, need | 0);
    this.phase = 'play'; this.cause = null; this.quiet = 0; this.moved = 0; this.pulls = []; this.outcomeStep = -1; this.seen = {};
    this.counts();
  }
  var SP = Sim.prototype;
  SP.idx = function (x, y) { return y * this.W + x; };
  // the hero's room: empty cells reachable from her box without crossing a wall or a closed pin (treasure that enters it is hers)
  SP.flood = function (a) {
    var W = this.W, H = this.H, room = new Uint8Array(W * H), q = [], x0 = a.x - (a.w >> 1);
    for (var y = a.y - a.h + 1; y <= a.y; y++) for (var x = x0; x < x0 + a.w; x++) if (x >= 0 && y >= 0 && x < W && y < H) { var i = y * W + x; if (!room[i]) { room[i] = 1; q.push(i); } }
    while (q.length) { var c = q.pop(), cx = c % W, cy = (c - cx) / W, nb = [cx > 0 ? c - 1 : -1, cx < W - 1 ? c + 1 : -1, cy > 0 ? c - W : -1, cy < H - 1 ? c + W : -1];
      for (var k = 0; k < 4; k++) { var j = nb[k]; if (j < 0 || room[j] || this.B.solid[j] || this.pinCover[j]) continue; room[j] = 1; q.push(j); } }
    return room;
  };
  SP.rebuildPins = function () {
    var W = this.W, pc = this.pinCover; pc.fill(0);
    for (var k = 0; k < this.pins.length; k++) { var p = this.pins[k]; if (p.state === 'out') continue;
      var o = Math.floor(p.off), cells = this.pinCells(p, o);
      for (var j = 0; j < cells.length; j++) pc[cells[j]] = k + 1; }
  };
  // the cells a pin blocks when it has slid `o` cells toward its handle (the part still inside the chamber)
  SP.pinCells = function (p, o) {
    var out = [], W = this.W, H = this.H, a, b, t, x, y;
    if (p.axis === 'h') { if (p.out === 'left') { a = p.x; b = p.x + p.len - 1 - o; } else { a = p.x + o; b = p.x + p.len - 1; }
      for (x = a; x <= b; x++) for (t = 0; t < 2; t++) { y = p.y + t; if (x >= 0 && x < W && y >= 0 && y < H) out.push(y * W + x); } }
    else { if (p.out === 'up') { a = p.y; b = p.y + p.len - 1 - o; } else { a = p.y + o; b = p.y + p.len - 1; }
      for (y = a; y <= b; y++) for (t = 0; t < 2; t++) { x = p.x + t; if (x >= 0 && x < W && y >= 0 && y < H) out.push(y * W + x); } }
    return out;
  };
  SP.blocked = function (i) { return this.B.solid[i] || this.pinCover[i] || this.occ[i]; };
  SP.emit = function (ev) { ev.step = this.step; ev.t = Math.round(this.step * STEP); this.events.push(ev); };
  SP.counts = function () { var c = {}, L = this.mats.list; for (var i = 0; i < this.mat.length; i++) if (this.mat[i]) { var id = L[this.mat[i]].id; c[id] = (c[id] || 0) + 1; this.seen[id] = 1; } this.count = c; return c; };
  SP.canPull = function (id) { var p = this.pinById(id); return !!(p && p.state === 'in' && this.phase === 'play'); };
  SP.pinById = function (id) { for (var k = 0; k < this.pins.length; k++) if (this.pins[k].id === String(id)) return this.pins[k]; return null; };
  SP.pull = function (id, by) {
    var p = this.pinById(id); if (!p || p.state !== 'in' || this.phase !== 'play') return false;
    p.state = 'sliding'; p.off = 0; this.pulls.push(p.id); this.quiet = 0;
    this.emit({ kind: 'pull', pin: p.id, by: by || 'player', order: this.pulls.length, type: p.type });
    return true;
  };
  SP.rebuildOcc = function () {
    var occ = this.occ, W = this.W, H = this.H; occ.fill(0);
    var all = [this.hero].concat(this.foes); if (!this.headRow) this.headRow = new Uint8Array(W * H); var fr = this.headRow; fr.fill(0); this.actorList = all;
    for (var k = 0; k < all.length; k++) { var a = all[k]; if (!a.alive) continue; var x0 = a.x - (a.w >> 1);
      for (var y = a.y - a.h + 1; y <= a.y; y++) for (var x = x0; x < x0 + a.w; x++) if (x >= 0 && y >= 0 && x < W && y < H) { occ[y * W + x] = k + 1; if (y === a.y - a.h + 1) fr[y * W + x] = 1; } }
  };
  SP.tick = function () {
    var s = this.step + 1; this.step = s; var W = this.W, H = this.H, mat = this.mat, vr = this.vr, st = this.stamp, L = this.mats.list, solid = this.B.solid, pc = this.pinCover;
    var moved = 0, pinsMoving = 0;
    // 1. pins slide out toward their handle; freed cells open from the tip
    var pinDelta = Math.max(1e-3, this.P.pullMs / STEP);
    for (var k = 0; k < this.pins.length; k++) { var p = this.pins[k]; if (p.state !== 'sliding') continue; pinsMoving++;
      p.off += (p.len + 4) / pinDelta; if (p.off >= p.len) { p.state = 'out'; p.off = p.len; this.emit({ kind: 'pinOut', pin: p.id }); this.reroom = 1; } }
    if (pinsMoving) this.rebuildPins();
    if (this.reroom) { this.reroom = 0; this.room = this.flood(this.hero); }
    this.rebuildOcc();
    var occ = this.occ;
    function free(i) { return !solid[i] && !pc[i]; }   // liquids flow behind and around a body (a wading line is drawn over her)
    var head = this.headRow, actorsList = this.actorList, rise = [];
    for (var ra = 0; ra < actorsList.length; ra++) rise.push(BODY_SOLID && actorsList[ra].alive && this.roomAbove(actorsList[ra], ra, 2) > 0);
    // grains: a head row is solid; the rest of a body takes a grain from the side only if it can ride up on it
    function pfree(i) { return free(i) && (!BODY_SOLID || !occ[i] || (!head[i] && rise[occ[i] - 1])); }
    // 2. materials, bottom-up, alternating scan direction per row
    for (var y = H - 2; y >= 0; y--) {
      var l2r = ((y + s) & 1) === 0;
      for (var n = 0; n < W; n++) {
        var x = l2r ? n : W - 1 - n, i = y * W + x, m = mat[i]; if (!m || st[i] === s) continue;
        var M = L[m]; if (M.kind === 'static') continue;
        if (M.kind === 'liquid' && M.every > 1 && (s + (vr[i] & 1)) % M.every) continue;
        var d = i + W, to = -1;
        var hh = hash(x, y, s);
        var FR = M.kind === 'liquid' ? free : pfree;
        if (FR(d)) { if (!mat[d]) to = d; else if (L[mat[d]].kind === 'liquid' && L[mat[d]].density < M.density) to = d; }
        // a falling body breaks up: some grains lag a step, a falling liquid widens sideways (no rigid slabs)
        if (to === d && !mat[d] && y + 2 < H && !mat[d + W] && FR(d + W)) {
          if (hh % 4 === 0) { to = -2; }
          else if (M.kind === 'liquid' && hh % 4 === 1) { var sd2 = (hh >> 3) & 1 ? 1 : -1; if (x + sd2 >= 0 && x + sd2 < W && free(d + sd2) && !mat[d + sd2] && free(i + sd2) && !mat[i + sd2]) to = d + sd2; }
        }
        if (to === -2) continue;
        if (to < 0) {
          var dir = (hash(x, y, s) & 1) ? 1 : -1;
          for (var tr = 0; tr < 2 && to < 0; tr++, dir = -dir) {
            var nx = x + dir; if (nx < 0 || nx >= W) continue;
            var side = i + dir, dg = d + dir;
            if (free(side) && FR(dg) && (!mat[side] || L[mat[side]].kind === 'liquid') && (!mat[dg] || (L[mat[dg]].kind === 'liquid' && L[mat[dg]].density < M.density)) && !(M.kind === 'liquid' && mat[dg])) to = dg;
          }
        }
        if (to < 0 && BODY_SOLID && M.kind !== 'liquid' && occ[d] === 1 && head[d]) {
          // a grain resting on a head slides toward the nearer shoulder and drops off beside her
          // (v1.2.1) a grain over her head flows round her: it moves to the first open cell of its row just outside her
          // shoulders, even past other grains resting on her, so a falling mass parts round her head like water round a
          // stone instead of standing on her as a lintel over a body-shaped slot
          var who = actorsList[occ[d] - 1], sdir = x < who.x ? -1 : (x > who.x ? 1 : ((hh >> 5) & 1 ? 1 : -1)), wx0 = who.x - (who.w >> 1), wx1 = wx0 + who.w - 1;
          for (var sl = 0; sl < 2 && to < 0; sl++, sdir = -sdir) {
            for (var kk2 = 1; kk2 <= (FLOW_ROUND ? who.w : 1); kk2++) { var xs = x + sdir * kk2, sj = i + sdir * kk2; if (xs < 0 || xs >= W || !free(sj) || head[sj]) break;
              var inCols = xs >= wx0 && xs <= wx1;
              if (!mat[sj] || L[mat[sj]].kind === 'liquid') { if (!inCols || !FLOW_ROUND) to = sj; if (!inCols || !FLOW_ROUND) break; continue; }
              if (!inCols) break; } }
        }
        if (to < 0 && M.kind !== 'liquid' && M.spread > 0 && FR(d) && mat[d] && L[mat[d]].kind !== 'liquid') {
          // a slumping powder (cooled stone) creeps sideways toward a drop within `spread` cells, so a heap settles to a low,
          // even mound instead of a row of 45-degree peaks; it moves through air or a lighter liquid only
          var pd = (hh >> 7) & 1 ? 1 : -1;
          for (var tr3 = 0; tr3 < 2 && to < 0; tr3++, pd = -pd) {
            for (var k3 = 1; k3 <= M.spread; k3++) { var x3 = x + pd * k3; if (x3 < 0 || x3 >= W) break; var j3 = i + pd * k3;
              if (!FR(j3) || (mat[j3] && !(L[mat[j3]].kind === 'liquid' && L[mat[j3]].density < M.density))) break;
              if (y + 1 < H && FR(j3 + W) && (!mat[j3 + W] || (L[mat[j3 + W]].kind === 'liquid' && L[mat[j3 + W]].density < M.density))) { if (k3 > 1) to = i + pd; break; } }
          }
        }
        if (to < 0 && M.kind === 'liquid' && M.spread > 0) {
          // flow sideways only toward a drop within `spread` cells (so a pool levels and then rests)
          var pref = (vr[i] & 128) ? 1 : -1;
          for (var tr2 = 0; tr2 < 2 && to < 0; tr2++, pref = -pref) {
            for (var kk = 1; kk <= M.spread; kk++) { var xx = x + pref * kk; if (xx < 0 || xx >= W) break; var j = i + pref * kk;
              if (!free(j) || mat[j]) break;
              if (y + 1 < H && free(j + W) && !mat[j + W]) { to = i + pref; break; } }
          }
          if (to >= 0) vr[i] = (vr[i] & 127) | (to > i ? 128 : 0);
        }
        if (to >= 0) { var tm = mat[to], tv = vr[to]; mat[to] = m; vr[to] = vr[i]; mat[i] = tm; vr[i] = tv; st[to] = s; if (tm) st[i] = s; moved++; }
      }
    }
    // 3. reactions (pairs from the table), top-down, each cell once per step
    var rs = s + 0x40000000;
    for (var y2 = 0; y2 < H; y2++) for (var x2 = 0; x2 < W; x2++) {
      var i2 = y2 * W + x2, a = mat[i2]; if (!a || !L[a].react || st[i2] === rs) continue;
      var R = L[a].react;
      var nb = [y2 > 0 ? i2 - W : -1, y2 < H - 1 ? i2 + W : -1, x2 > 0 ? i2 - 1 : -1, x2 < W - 1 ? i2 + 1 : -1];
      for (var q = 0; q < 4; q++) { var j2 = nb[q]; if (j2 < 0) continue; var b = mat[j2]; if (!b || st[j2] === rs) continue; var r = R[L[b].id]; if (!r) continue;
        var wasGold = L[b].treasure;
        if (r.other !== undefined) { mat[j2] = r.other ? this.mats.byId[r.other].idx : 0; st[j2] = rs; }
        if (r.self !== undefined) { mat[i2] = r.self ? this.mats.byId[r.self].idx : 0; st[i2] = rs; }
        if (wasGold && mat[j2] !== b) this.lost++;
        moved++;
        this.emit({ kind: 'react', a: L[a].id, b: L[b].id, x: x2, y: y2, fx: r.fx || null, product: r.other || r.self || null });
        if (r.fx) this.fx[r.fx === 'melt' ? 'melt' : 'steam'].push({ x: x2 * CELL + 2, y: y2 * CELL + 2, s: s, k: hash(x2, y2, s) });
        break; }
    }
    // 4. actors
    this.rebuildOcc(); occ = this.occ;
    var actorsMoving = this.actors(s);
    if (actorsMoving) moved++;
    this.moved = moved + pinsMoving;
    if (this.moved) this.quiet = 0; else this.quiet++;
    // 5. outcome
    if (this.phase === 'play') {
      var hero = this.hero, left = 0; for (var g2 = 0; g2 < mat.length; g2++) if (mat[g2] && L[mat[g2]].treasure) left++;
      this.left = left;
      if (!hero.alive) this.end('fail', hero.cause || 'lava');
      else if (this.collected + left < this.need) this.end('fail', 'lost');
      else if (this.collected >= this.need && this.quiet * STEP >= this.P.settleMs) this.end('win', null);
      else if (this.quiet * STEP >= this.P.settleMs && this.pins.every(function (p) { return p.state === 'out'; })) this.end('fail', 'short');
    }
    // fx lifetimes (step-based, deterministic)
    var keep = function (arr, life) { while (arr.length && s - arr[0].s > life) arr.shift(); if (arr.length > 240) arr.splice(0, arr.length - 240); };
    keep(this.fx.steam, 50); keep(this.fx.melt, 30); keep(this.fx.spark, 40);
  };
  SP.supported = function (a) {
    var W = this.W, H = this.H, y = a.y + 1; if (y >= H) return true; var x0 = a.x - (a.w >> 1);
    for (var x = x0; x < x0 + a.w; x++) { if (x < 0 || x >= W) continue; var i = y * W + x; if (this.B.solid[i] || this.pinCover[i] || (this.mat[i] && this.mats.list[this.mat[i]].kind !== 'liquid')) return true; var o = this.occ[i]; if (o && o - 1 !== this.actorIndex(a)) return true; }
    return false;
  };
  SP.actorIndex = function (a) { return a === this.hero ? 0 : this.foes.indexOf(a) + 1; };
  SP.touching = function (a, test, reach) {   // cells of the ring around the box (reach: extra cells left and right)
    reach = reach || 0;
    var W = this.W, H = this.H, x0 = a.x - (a.w >> 1) - 1 - reach, x1 = a.x - (a.w >> 1) + a.w + reach, y0 = a.y - a.h, y1 = a.y + 1, out = [];
    for (var y = y0; y <= y1; y++) for (var x = x0; x <= x1; x++) { if (x < 0 || y < 0 || x >= W || y >= H) continue;
      var i = y * W + x; if (test(i)) out.push(i); }   // the ring and the box itself (materials may flow into an actor's box)
    return out;
  };
  SP.boxFree = function (a, nx, ny, self) {
    var W = this.W, H = this.H, x0 = nx - (a.w >> 1);
    for (var y = ny - a.h + 1; y <= ny; y++) for (var x = x0; x < x0 + a.w; x++) {
      if (x < 0 || x >= W || y >= H) return false; if (y < 0) continue; var i = y * W + x;
      if (this.B.solid[i] || this.pinCover[i] || (this.mat[i] && this.mats.list[this.mat[i]].kind !== 'liquid')) return false; var o = this.occ[i]; if (o && o - 1 !== self) return false; }   // actors sink through liquids and wade in them
    return true;
  };
  SP.actors = function (s) {
    var self = this, L = this.mats.list, mat = this.mat, hero = this.hero, moving = 0;
    // falling (hero and foes): one cell per step when nothing holds them
    var all = [hero].concat(this.foes);
    for (var k = 0; k < all.length; k++) { var a = all[k]; if (!a.alive) continue;
      if (!this.supported(a) && this.boxFree(a, a.x, a.y + 1, k)) { a.y++; a.fall++; moving++; this.rebuildOcc(); }
      else { if (a.fall > 0 && a === hero) { this.room = this.flood(hero); if (a.fall > 6) this.emit({ kind: 'land', who: a.id, cells: a.fall }); } a.fall = 0; } }
    // hazards and treasure
    if (hero.alive) {
      var kills = this.touching(hero, function (i) { return mat[i] && L[mat[i]].kills && L[mat[i]].kills.hero; });
      if (kills.length) { hero.alive = false; hero.cause = L[mat[kills[0]]].id; hero.pose = 'scorched'; hero.poseT = s; this.emit({ kind: 'heroHit', cause: hero.cause }); }
      var room = this.room, gold = this.touching(hero, function (i) { return mat[i] && L[mat[i]].treasure && !room[i]; }, this.P.reach);
      // treasure in her room streams to her, nearest first, a few per step (so a pour reads as a pour)
      var cand = [], hx0 = hero.x, hy0 = hero.y - (hero.h >> 1);
      for (var gi = 0; gi < mat.length; gi++) if (room[gi] && mat[gi] && L[mat[gi]].treasure && gold.indexOf(gi) < 0) { var gx = gi % this.W, gy = (gi - gx) / this.W; cand.push([(gx - hx0) * (gx - hx0) + (gy - hy0) * (gy - hy0), gi]); }
      cand.sort(function (p1, p2) { return p1[0] - p2[0] || p1[1] - p2[1]; });
      for (var ci = 0; ci < cand.length && ci < this.P.collectPerStep; ci++) gold.push(cand[ci][1]);
      if (BODY_SOLID) this.boxCells(hero, function (i) { if (mat[i] && L[mat[i]].treasure && gold.indexOf(i) < 0) gold.push(i); });   // a sunstone that reaches her body is hers at once
      if (hero.alive && gold.length) { for (var g = 0; g < gold.length; g++) { mat[gold[g]] = 0; if (this.fx.spark.length < 90) this.fx.spark.push({ x: (gold[g] % this.W) * CELL + 2, y: Math.floor(gold[g] / this.W) * CELL + 2, tx: hero.x * CELL + 18, ty: (hero.y + 1) * CELL - 6, s: s, k: hash(gold[g], s, 3), v: this.vr[gold[g]] }); }
        this.collected += gold.length; moving++; this.emit({ kind: 'collect', count: gold.length, total: this.collected, need: this.need }); }
    }
    for (var f = 0; f < this.foes.length; f++) { var e = this.foes[f]; if (!e.alive) { e.deadT++; continue; }
      var burn = this.touching(e, function (i) { return mat[i] && L[mat[i]].kills && L[mat[i]].kills.foe; });
      if (burn.length) { e.alive = false; e.by = L[mat[burn[0]]].id; e.pose = 'charred'; e.deadT = 0; this.rebuildOcc(); moving++; this.emit({ kind: 'foeKill', foe: e.id, by: e.by, x: e.x, y: e.y }); continue; }
      // chase the hero on the same floor
      e.moving = 0;
      var inRoom = this.room[e.y * this.W + e.x], pinned = this.buried(e);
      e.buried = pinned;
      if (pinned && BODY_SOLID) {   // sand piled on its head buries the imp for good (it is gone under the pile, not drawn inside it)
        var bm = this.mat[(e.y - e.h) * this.W + e.x] || this.mat[e.y * this.W + e.x];
        e.alive = false; e.by = bm && L[bm] ? L[bm].id : 'sand'; e.pose = 'buried'; e.deadT = 0; this.rebuildOcc(); moving++; this.emit({ kind: 'foeKill', foe: e.id, by: e.by, x: e.x, y: e.y, buried: true }); continue; }
      if (hero.alive && inRoom && !pinned && hero.y >= e.y - 3) {
        var dir = hero.x < e.x ? -1 : 1; e.dir = dir;
        var gap = Math.abs(hero.x - e.x) - ((hero.w + e.w) >> 1);
        if (gap <= 0) { e.pose = 'bite'; e.bite++; if (e.bite === 1) this.emit({ kind: 'bite', foe: e.id }); if (e.bite >= 14) { hero.alive = false; hero.cause = 'foe'; hero.pose = 'startled'; hero.poseT = s; this.emit({ kind: 'heroHit', cause: 'foe', foe: e.id }); } moving++; continue; }
        if (s % this.P.foeEvery === 0) {
          var ok = false; for (var up = 0; up <= 2 && !ok; up++) if (this.boxFree(e, e.x + dir, e.y - up, f + 1) && (up === 0 || this.boxFree(e, e.x, e.y - up, f + 1))) { e.x += dir; e.y -= up; ok = true; }
          if (ok) { e.moves++; e.moving = 1; this.rebuildOcc(); }
        }
        if (this.canReach(e)) { e.moving = 1; moving++; }
      }
      e.pose = e.alive ? (e.bite && !hero.alive ? 'bite' : (e.moving ? ['crouch', 'hop', 'hop', 'idle'][Math.floor((s % 20) / 5)] : 'idle')) : e.pose;
    }
    if (BODY_SOLID) moving += this.bodies(s);
    // hero mood (visual only; derived from the state of this step)
    if (hero.alive) {
      var near = 0, hx = hero.x, hy = hero.y;
      for (var y = Math.max(0, hy - 26); y <= Math.min(this.H - 1, hy + 2); y++) for (var x = Math.max(0, hx - 14); x <= Math.min(this.W - 1, hx + 14); x++) { var m = mat[y * this.W + x]; if (m && L[m].kills && L[m].kills.hero) { near = 1; break; } }
      for (var f2 = 0; f2 < this.foes.length; f2++) if (this.foes[f2].alive && this.foes[f2].moving && Math.abs(this.foes[f2].y - hy) <= 3) near = 1;
      hero.worry = near; hero.pose = hero.fall > 3 ? 'startled' : (this.phase === 'won' ? 'cheer' : (near ? 'worried' : 'idle'));
    }
    return moving;
  };
  SP.boxCells = function (a, fn) { var W = this.W, H = this.H, x0 = a.x - (a.w >> 1);
    for (var y = a.y - a.h + 1; y <= a.y; y++) for (var x = x0; x < x0 + a.w; x++) if (x >= 0 && y >= 0 && x < W && y < H) fn(y * W + x, x, y); };
  SP.solidIn = function (a) { var n = 0, mat = this.mat, L = this.mats.list; this.boxCells(a, function (i) { if (mat[i] && L[mat[i]].kind !== 'liquid') n++; }); return n; };
  SP.headUnder = function (a) {   // under the surface: the head row is mostly liquid and so is every row down to her feet
    var W = this.W, x0 = a.x - (a.w >> 1), L = this.mats.list; if (a.y - a.h + 1 < 0) return false;
    for (var y = a.y - a.h + 1; y <= a.y; y++) { var n = 0;
      for (var x = x0; x < x0 + a.w; x++) { if (x < 0 || x >= W) continue; var m = this.mat[y * W + x]; if (m && (L[m].kind === 'liquid' || y > a.y - a.h + 1)) n++; }
      if (n * 2 <= a.w) return false; }
    return true;
  };
  // bodies are solid: grains that slid into a body are tucked under it (each column keeps its own grains, packed to the
  // bottom) and the body rides up by the deepest column, if there is room above its head; anything left is pushed out to the
  // nearest free cell of the same room; then a living head under water drowns (the hero fails 'water', an imp is washed out)
  SP.roomAbove = function (a, k, max) {   // free rows above the head (no wall, pin, grain or other body; water is fine)
    var W = this.W, x0 = a.x - (a.w >> 1), top = a.y - a.h + 1, L = this.mats.list, room = 0;
    while (room < max) { var y = top - room - 1; if (y < 0) break;
      for (var x = x0; x < x0 + a.w; x++) { var q = y * W + x, m = this.mat[q]; if (this.B.solid[q] || this.pinCover[q] || (m && L[m].kind !== 'liquid') || (this.occ[q] && this.occ[q] !== k + 1)) return room; }
      room++; }
    return room;
  };
  SP.bodies = function (s) {
    var all = [this.hero].concat(this.foes), moving = 0, W = this.W, H = this.H, mat = this.mat, vr = this.vr, L = this.mats.list, solid = this.B.solid, pc = this.pinCover;
    function grain(i) { return mat[i] && L[mat[i]].kind !== 'liquid'; }
    for (var k = 0; k < all.length; k++) { var a = all[k]; if (!a.alive || !this.solidIn(a)) continue;
      var x0 = a.x - (a.w >> 1), top = a.y - a.h + 1, x, y, j, gsrc = [], self = this;
      this.boxCells(a, function (i) { if (grain(i)) gsrc.push(i); });
      gsrc.sort(function (p, q) { return q - p; });   // lowest first
      var cols = []; for (j = 0; j < a.w; j++) { var o = j >> 1; cols.push(a.x + ((j & 1) ? o + 1 : -o)); }   // centre first, then out
      cols = cols.filter(function (c) { return c >= x0 && c < x0 + a.w && c >= 0 && c < W; });
      var put = function (to) { var from = gsrc.shift(), tm = mat[to], tv = vr[to]; mat[to] = mat[from]; vr[to] = vr[from]; mat[from] = tm; vr[from] = tv; moving++; };
      // 1. tuck: fill the holes right under her feet first (deepest row first, centre out), so she stands on a flat floor
      for (y = Math.min(H - 1, a.y + 2); y > a.y && gsrc.length; y--) for (j = 0; j < cols.length && gsrc.length; j++) { var c = y * W + cols[j];
        if (solid[c] || pc[c] || grain(c) || this.occ[c]) continue; var below = y + 1 >= H ? 1 : (solid[c + W] || pc[c + W] || grain(c + W)); if (below) put(c); }
      // 2. ride up on the rest: lift by whole rows and lay the grains in the rows she leaves (centre out)
      if (gsrc.length) {
        var dy = Math.min(Math.ceil(gsrc.length / a.w), this.roomAbove(a, k, Math.ceil(gsrc.length / a.w)));
        if (dy > 0) { var oldY = a.y; a.y -= dy; this.rebuildOcc();
          for (y = oldY; y > a.y && gsrc.length; y--) for (j = 0; j < cols.length && gsrc.length; j++) { var c2 = y * W + cols[j]; if (!grain(c2)) put(c2); } }
      }
      if (!this.solidIn(a)) continue;
      var out = [];
      this.boxCells(a, function (i) { if (grain(i)) out.push(i); });
      for (var j = 0; j < out.length; j++) {   // breadth-first through the room (never through a wall or a closed pin)
        var seen = {}, qu = [out[j]], best = -1; seen[out[j]] = 1;
        for (var h = 0; h < qu.length && h < 600 && best < 0; h++) { var c3 = qu[h], cx = c3 % W, cy = (c3 - cx) / W;
          var nb = [cx > 0 ? c3 - 1 : -1, cx < W - 1 ? c3 + 1 : -1, cy > 0 ? c3 - W : -1, cy < H - 1 ? c3 + W : -1];
          for (var t = 0; t < 4; t++) { var q = nb[t]; if (q < 0 || seen[q] || solid[q] || pc[q]) continue; seen[q] = 1;
            var qx = q % W, over = qx >= x0 && qx < x0 + a.w && q < top * W;   // never onto her head (it would only slide back)
            if (!this.occ[q] && !grain(q) && !over) { best = q; break; } qu.push(q); } }
        if (best < 0) continue;
        var tm = mat[best], tv = vr[best]; mat[best] = mat[out[j]]; vr[best] = vr[out[j]]; mat[out[j]] = tm; vr[out[j]] = tv; moving++; }
    }
    var hc = this.hero; if (CLIMB && hc.alive) moving += this.climb(hc);
    for (var k2 = 0; k2 < all.length; k2++) { var b = all[k2]; if (!b.alive) continue;
      b.wet = this.headUnder(b) ? (b.wet || 0) + 1 : 0;   // a pour may run over her for a moment; a pool over her head drowns her
      if (b.wet < DROWN_STEPS) continue;
      b.alive = false;
      if (b === this.hero) { b.cause = 'water'; b.pose = 'startled'; b.poseT = s; this.emit({ kind: 'heroHit', cause: 'water' }); }
      else { b.by = 'water'; b.pose = 'charred'; b.deadT = 0; this.emit({ kind: 'foeKill', foe: b.id, by: 'water', x: b.x, y: b.y }); }
      this.rebuildOcc(); moving++; }
    return moving;
  };
  SP.climb = function (a) {   // grains over her head with the pile beside her at head height: she rises one row through them
    var W = this.W, H = this.H, mat = this.mat, vr = this.vr, L = this.mats.list, solid = this.B.solid, pc = this.pinCover, x0 = a.x - (a.w >> 1), top = a.y - a.h + 1, lt = top - 1, n = 0, x;
    if (lt < 0) return 0;
    function grain(i) { return mat[i] && L[mat[i]].kind !== 'liquid'; }
    for (x = x0; x < x0 + a.w; x++) { if (x < 0 || x >= W) return 0; var c = lt * W + x; if (solid[c] || pc[c] || (this.occ[c] && this.occ[c] !== 1)) return 0; if (grain(c)) n++; }
    if (n * 2 < a.w) return 0;
    function walled(x1) { if (x1 < 0 || x1 >= W) return true; var q = top * W + x1; return !!(solid[q] || pc[q] || grain(q)); }
    if (!walled(x0 - 1) && !walled(x0 + a.w)) return 0;   // a free side: the grains slide off her head on their own
    for (x = x0; x < x0 + a.w; x++) { var u = lt * W + x, d = a.y * W + x, tm = mat[u], tv = vr[u]; mat[u] = mat[d]; vr[u] = vr[d]; mat[d] = tm; vr[d] = tv; }
    a.y--; this.rebuildOcc(); return 1;
  };
  SP.buried = function (e) {   // sand (any non-treasure powder) resting on its head holds a foe down
    var W = this.W, y = e.y - e.h, x0 = e.x - (e.w >> 1), L = this.mats.list, n = 0; if (y < 0) return false;
    for (var x = x0; x < x0 + e.w; x++) { var m = this.mat[y * W + x]; if (m && L[m].kind === 'powder' && !L[m].treasure) n++; }
    if (n >= 3) return true;
    var inside = 0; for (var yy = e.y - e.h + 1; yy <= e.y; yy++) for (var xx = x0; xx < x0 + e.w; xx++) { var m2 = this.mat[yy * W + xx]; if (m2 && L[m2].kind === 'powder' && !L[m2].treasure) inside++; }
    return inside >= e.w * e.h * 0.3;
  };
  SP.canReach = function (e) {   // a foe that still has room to walk toward the hero keeps the level "moving"
    var hero = this.hero, dir = hero.x < e.x ? -1 : 1;
    for (var up = 0; up <= 2; up++) if (this.boxFree(e, e.x + dir, e.y - up, this.foes.indexOf(e) + 1) && (up === 0 || this.boxFree(e, e.x, e.y - up, this.foes.indexOf(e) + 1))) return true;
    return false;
  };
  SP.end = function (phase, cause) {
    if (this.phase !== 'play') return; this.phase = phase === 'win' ? 'won' : 'failed'; this.cause = cause; this.outcomeStep = this.step;
    if (phase === 'win') this.hero.pose = 'cheer';
    this.emit({ kind: phase, cause: cause, collected: this.collected, need: this.need, gold: this.gold0, pulls: this.pulls.slice(), steps: this.step });
  };
  SP.snapshot = function () {
    return { phase: this.phase, cause: this.cause, step: this.step, collected: this.collected, need: this.need, gold: this.gold0, left: this.left, lost: this.lost, quiet: this.quiet,
      pins: this.pins.map(function (p) { return { id: p.id, state: p.state, off: +p.off.toFixed(2), type: p.type }; }), pulls: this.pulls.slice(),
      hero: { x: this.hero.x, y: this.hero.y, alive: this.hero.alive, pose: this.hero.pose, cause: this.hero.cause },
      foes: this.foes.map(function (e) { return { id: e.id, x: e.x, y: e.y, alive: e.alive, pose: e.pose, by: e.by }; }), counts: this.counts() };
  };

  // ---------- the bot (also drives simulate()) ----------
  function Bot(sim, mode, order) { this.sim = sim; this.mode = mode || 'solve'; this.order = order || null; this.i = 0; this.wait = 0; this.hand = null; }
  Bot.prototype.next = function () {
    var sim = this.sim, ord = this.order; if (!ord) return null;
    while (this.i < ord.length && !sim.canPull(ord[this.i])) this.i++;
    return this.i < ord.length ? ord[this.i] : null;
  };
  Bot.prototype.tick = function () {   // call once per step BEFORE sim.tick(); returns the pin it pulls, if any
    var sim = this.sim; if (sim.phase !== 'play') { this.hand = null; return null; }
    var id = this.next(); if (id == null) { this.hand = null; return null; }
    var P = sim.P, quietMs = sim.quiet * STEP;
    if (!this.hand) { if (quietMs >= P.botWaitMs) this.hand = { pin: id, t: 0 }; else return null; }
    this.hand.t += STEP;
    if (this.hand.t >= P.botHandMs) { var pin = this.hand.pin; this.hand = null; if (sim.pull(pin, 'bot')) { this.i++; return pin; } }
    return null;
  };

  function orderFor(level, mode, seed) {
    var pins = (level.pins || []).map(function (p, k) { return String(p.id != null ? p.id : String.fromCharCode(97 + k)); });
    if (mode === 'bait' && level.bait) return level.bait.map(String);
    if (mode === 'random') { var a = pins.slice(), h = (seed | 0) + 1; for (var i = a.length - 1; i > 0; i--) { h = hash(h, i, 11); var j = h % (i + 1); var t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
    if (level.solution) return level.solution.map(String);
    var sol = solve(level, {}); return sol.best || pins;
  }

  // headless: play `order` with the bot's timing until the level ends (or maxMs)
  function simulate(level, order, opts) {
    opts = opts || {}; var sim = new Sim(level, opts), bot = new Bot(sim, 'order', (order || []).map(String));
    var max = Math.ceil(num(opts.maxMs, sim.P.maxMs) / STEP);
    while (sim.phase === 'play' && sim.step < max) { bot.tick(); sim.tick(); }
    var r = sim.snapshot(); r.result = sim.phase === 'won' ? 'win' : (sim.phase === 'failed' ? 'fail' : 'timeout'); r.ms = Math.round(sim.step * STEP); r.seen = Object.keys(sim.seen);
    r.events = opts.events ? sim.events : undefined; return r;
  }
  function perms(a) { if (a.length <= 1) return [a.slice()]; var out = []; a.forEach(function (x, i) { perms(a.slice(0, i).concat(a.slice(i + 1))).forEach(function (p) { out.push([x].concat(p)); }); }); return out; }
  function solve(level, opts) {
    opts = opts || {}; var ids = (level.pins || []).map(function (p, k) { return String(p.id != null ? p.id : String.fromCharCode(97 + k)); });
    var all = perms(ids), wins = [], fails = [], causes = {}, best = null, bestMs = 1e9;
    all.forEach(function (o) { var r = simulate(level, o, opts); var used = r.pulls.join(',');
      if (r.result === 'win') { wins.push(o); if (r.ms < bestMs) { bestMs = r.ms; best = r.pulls; } } else { fails.push(o); causes[r.cause || r.result] = (causes[r.cause || r.result] || 0) + 1; } });
    return { orders: all.length, wins: wins.length, fails: fails.length, winOrders: wins, failOrders: fails, causes: causes, best: best, bestMs: best ? bestMs : -1, winRate: all.length ? wins.length / all.length : 0 };
  }
  function check(level, opts) {
    opts = opts || {}; var problems = [], mats = matTable(opts.materials), B = parseLevel(level, mats), L = B.L, W = B.W, H = B.H;
    problems = problems.concat(B.problems);
    if (!L.id) problems.push('no id');
    if (!(L.pins || []).length) problems.push('no pins');
    var ids = {}; B.pins.forEach(function (p) { if (ids[p.id]) problems.push('pin id twice: ' + p.id); ids[p.id] = 1;
      var sim0 = new Sim(level, opts); sim0.pinCells(p, 0).forEach(function (i) { if (B.solid[i]) problems.push('pin ' + p.id + ' overlaps a wall'); });
      if ((L.pins || []).length > 6) problems.push('more than 6 pins (the proof tries every order)'); });
    var sim = new Sim(level, opts);
    if (!sim.gold0) problems.push('no treasure');
    var hb = sim.hero; if (!sim.boxFree(hb, hb.x, hb.y, 0)) problems.push('hero box overlaps a wall, pin or material');
    sim.foes.forEach(function (e, k) { if (!sim.boxFree(e, e.x, e.y, k + 1)) problems.push(e.id + ' box overlaps a wall, pin or material'); });
    // nothing may move before the first pull (a level must wait for the player)
    var idle = new Sim(level, opts); for (var s = 0; s < 120; s++) idle.tick();
    if (idle.phase !== 'play') problems.push('the level ends without a pull (' + idle.phase + ', ' + idle.cause + ')');
    var res = problems.length ? null : solve(level, opts), stats = res ? { orders: res.orders, wins: res.wins, fails: res.fails, winRate: +res.winRate.toFixed(3), causes: res.causes, best: res.best, bestMs: res.bestMs } : null;
    if (res) {
      if (!res.wins) problems.push('unsolvable: no pin order saves the hero');
      if (!res.fails) problems.push('trivial: every pin order wins (a wrong order must fail)');
      if (res.winRate > (opts.maxWinRate || 0.5)) problems.push('too easy: ' + res.wins + '/' + res.orders + ' orders win (max ' + (opts.maxWinRate || 0.5) + ')');
      if (L.solution) { var rs = simulate(level, L.solution, opts); stats.solution = rs.result; stats.solutionMs = rs.ms; if (rs.result !== 'win') problems.push('the solution ' + L.solution.join('') + ' does not win (' + rs.result + ', ' + rs.cause + ')');
        if (rs.ms > 60000 || rs.ms < 1500) problems.push('solution time ' + rs.ms + ' ms outside 1.5-60 s'); }
      if (L.bait) { var rb = simulate(level, L.bait, opts); stats.bait = rb.result + (rb.cause ? ':' + rb.cause : ''); if (rb.result !== 'fail') problems.push('the bait order ' + L.bait.join('') + ' does not fail (' + rb.result + ')'); }
    }
    return { ok: !problems.length, id: L.id, problems: problems, stats: stats };
  }

  // ---------- drawing helpers ----------
  var ART = null;   // resolved images: {keeper: {pose: {img, w, h, ax, foot}}, imp: {...}, props: {...}, backdrop, masonry, interior}
  function loadArt(bundle, cb) {
    var out = { keeper: {}, imp: {}, props: {} }, pending = 0, done = false;
    function img(src, rec, dest, key) { pending++; var im = new Image(); im.onload = im.onerror = function () { pending--; if (!pending && !done) { done = true; cb && cb(out); } }; im.src = src; dest[key] = Object.assign({}, rec, { img: im }); }
    if (!bundle || typeof Image === 'undefined') { cb && cb(null); return null; }
    ['keeper', 'imp', 'props', 'decor'].forEach(function (g) { out[g] = out[g] || {}; var grp = bundle[g] || {}; Object.keys(grp).forEach(function (k) { img(grp[k].src, grp[k], out[g], k); }); });
    ['backdrop', 'masonry', 'interior', 'roomWall'].forEach(function (k) { if (bundle[k]) img(bundle[k].src, bundle[k], out, k); });
    if (!pending) { done = true; cb && cb(out); }
    return out;
  }
  function ready(a) { return a && a.img && a.img.complete && a.img.naturalWidth > 0; }
  function rr(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
  var INK = '#2e1b33';

  // a pointing hand (code-drawn glove), fingertip at (0, 0), pointing up-left
  function drawHand(g, x, y, s, press) {
    g.save(); g.translate(x, y); g.scale(s, s); g.rotate(-0.42);
    var dy = press ? 3 : 0; g.translate(0, dy);
    g.fillStyle = 'rgba(30,14,40,0.28)'; rr(g, -4, 6, 14, 34, 7); g.fill();
    g.lineWidth = 2.2; g.strokeStyle = INK; g.lineJoin = 'round';
    // finger
    g.fillStyle = '#ffffff'; rr(g, -5, -1, 10, 26, 5); g.fill(); g.stroke();
    // palm with curled fingers
    g.beginPath(); g.moveTo(-6, 16); g.quadraticCurveTo(-14, 18, -13, 30); g.quadraticCurveTo(-12, 44, 2, 46); g.quadraticCurveTo(17, 46, 18, 32); g.lineTo(17, 18); g.quadraticCurveTo(16, 12, 10, 13); g.lineTo(5, 14); g.closePath(); g.fill(); g.stroke();
    g.beginPath(); g.moveTo(5, 18); g.quadraticCurveTo(11, 17, 11, 23); g.moveTo(10, 24); g.quadraticCurveTo(17, 23, 17, 29); g.stroke();
    // thumb
    g.beginPath(); g.moveTo(-7, 24); g.quadraticCurveTo(-17, 20, -18, 28); g.quadraticCurveTo(-17, 34, -9, 33); g.closePath(); g.fill(); g.stroke();
    // cuff
    g.fillStyle = '#ffd25a'; rr(g, -9, 42, 26, 9, 3); g.fill(); g.stroke();
    g.fillStyle = 'rgba(255,255,255,0.85)'; g.fillRect(-2, 3, 3, 9);
    g.restore();
  }

  // ---------- instance ----------
  function create(options) {
    options = options || {};
    var params = Object.assign({}, DEFAULTS, options.params || {});
    Object.keys(params).forEach(function (k) { if (typeof DEFAULTS[k] === 'number') params[k] = num(params[k], DEFAULTS[k]); });
    var inst = {}, sim = null, bot = null, level = null, autoMode = options.auto ? (typeof options.auto === 'string' ? options.auto : 'solve') : false;
    var idleMs = 0, busyMs = 0, lastInputStep = 0, attempts = 0, retryT = -1, baitDone = false, art = null, lastCount = '', cache = null, cacheKey = '', layoutCache = null;
    var onEvent = options.onEvent, emitted = 0, tStep = 0, confetti = [], stat = null;
    function artStamp() { var n = 0; if (art) ['backdrop', 'masonry', 'interior', 'roomWall'].forEach(function (k) { if (ready(art[k])) n++; }); if (art && art.decor) Object.keys(art.decor).forEach(function (k) { if (ready(art.decor[k])) n++; }); return n; }
    if (options.art) { art = options.art.keeper && options.art.keeper.idle && options.art.keeper.idle.img ? options.art : loadArt(options.art); }
    function fire(ev) { ev.level = level && level.id; safe(onEvent, ev); var h = options['on' + ev.kind.charAt(0).toUpperCase() + ev.kind.slice(1)]; if (h) safe(h, ev); }
    function flush() { while (emitted < sim.events.length) { var ev = sim.events[emitted++]; if (ev.kind === 'win') { confetti = makeConfetti(sim.step); } fire(ev); } }
    function makeConfetti(s) { var a = []; for (var i = 0; i < 46; i++) { var h = hash(i, s, 99); a.push({ x: (h % 1000) / 1000, vx: ((h >>> 10) % 200 - 100) / 100, vy: -1.4 - ((h >>> 18) % 100) / 60, c: ['#ffd25a', '#ff7a8a', '#5fd0ff', '#9be27a', '#ffffff'][i % 5], s: s, r: (h >>> 5) % 628 / 100 }); } return a; }
    function chooseOrder() {
      if (!autoMode) return null;
      if (autoMode === 'bait' && !baitDone && level.bait) return level.bait.map(String);
      return orderFor(level, autoMode === 'random' ? 'random' : 'solve', attempts);
    }
    function start(lv) {
      level = clone(lv || level || {}); sim = new Sim(level, { materials: options.materials, params: params }); emitted = 0; idleMs = 0; busyMs = 0; lastInputStep = 0; retryT = -1; confetti = [];
      bot = autoMode ? new Bot(sim, autoMode, chooseOrder()) : null;
      cacheKey = ''; layoutCache = null;
      fire({ kind: 'level', id: level.id, name: level.name, pins: sim.pins.length, gold: sim.gold0, need: sim.need, attempt: attempts, materials: Object.keys(sim.counts()) });
    }
    inst.load = function (lv) { attempts = 0; baitDone = false; start(lv); return inst; };
    inst.retry = function (by) { attempts++; if (sim && sim.phase === 'failed' && autoMode === 'bait') baitDone = true; fire({ kind: 'retry', by: by || 'player', attempt: attempts }); start(level); return inst; };
    inst.setAuto = function (m) { autoMode = m ? (typeof m === 'string' ? m : 'solve') : false; bot = autoMode && sim ? new Bot(sim, autoMode, chooseOrder()) : null; if (bot) { bot.i = 0; } return inst; };
    inst.auto = function () { return autoMode; };
    inst.update = function (dt) {
      if (!sim) return; dt = num(dt, STEP); if (dt <= 0) return;
      var n = Math.max(1, Math.round(dt / STEP)) * Math.max(1, Math.round(params.speed));
      for (var k = 0; k < n; k++) {
        tStep++;
        if (bot) bot.tick();
        sim.tick(); flush();
        // the idle clock runs only while the board is quiet (the bot's own condition): a hint never points at a pin while a
        // pour or a reaction is still going, so following the hand the moment it shows is always the floor's solution
        if (sim.phase === 'play') { idleMs = QUIET_IDLE && sim.quiet * STEP < params.botWaitMs ? 0 : idleMs + STEP; busyMs = sim.quiet * STEP < params.botWaitMs ? busyMs + STEP : 0; }
        if (sim.phase !== 'play' && retryT < 0) retryT = 0;
        if (retryT >= 0) { retryT += STEP; if (autoMode && options.autoRetry !== false && sim.phase === 'failed' && retryT >= params.retryMs) inst.retry('bot'); }
      }
    };
    inst.pull = function (id, by) { if (!sim) return false; idleMs = 0; var ok = sim.pull(id, by || 'player'); if (ok && bot && (by || 'player') === 'player') { bot = null; autoMode = false; } flush(); return ok; };
    inst.pinAt = function (wx, wy, slop) {   // world px -> the pin under (or near) the point
      if (!sim) return null; slop = num(slop, 7); var best = null, bd = 1e9;
      sim.pins.forEach(function (p) { if (p.state !== 'in') return; var r = pinRect(p, 0); var cx = Math.max(r.x, Math.min(wx, r.x + r.w)), cy = Math.max(r.y, Math.min(wy, r.y + r.h)); var d = Math.hypot(wx - cx, wy - cy); if (d <= slop && d < bd) { bd = d; best = p.id; } });
      return best;
    };
    inst.tap = function (wx, wy) { var id = inst.pinAt(wx, wy); idleMs = 0; if (id != null) return inst.pull(id, 'player') ? id : null; return null; };
    inst.input = function () { idleMs = 0; };
    function pinRect(p, off) {   // world px rect of the whole pin (rod + handle) at slide offset `off` cells
      var o = (off == null ? p.off : off) * CELL, x = p.x * CELL, y = p.y * CELL, L = p.len * CELL, ring = 13;
      if (p.axis === 'h') { var rx = p.out === 'left' ? x - ring - o : x + o, rw = L + ring; return { x: rx, y: y - 3, w: rw, h: 2 * CELL + 6, axis: 'h' }; }
      var ry = p.out === 'up' ? y - ring - o : y + o; return { x: x - 3, y: ry, w: 2 * CELL + 6, h: L + ring, axis: 'v' };
    }
    inst.pinRect = function (id) { var p = sim && sim.pinById(id); return p ? pinRect(p) : null; };
    inst.hint = function () {   // the pin the hint hand points at, or null
      if (!sim || sim.phase !== 'play' || autoMode) return null;
      var tut = params.tutorial === 'on' && level.tutorial && !sim.pulls.length;
      if (!tut && (params.hints !== 'on' || idleMs < params.hintMs)) return null;
      var ord = (level.solution || []).map(String), done = sim.pulls;
      for (var i = 0; i < ord.length; i++) { if (done.indexOf(ord[i]) >= 0) continue; return sim.canPull(ord[i]) ? ord[i] : null; }
      return null;
    };
    inst.state = function () { var s = sim ? sim.snapshot() : {}; s.level = level && level.id; s.name = level && level.name; s.auto = autoMode; s.attempt = attempts; s.idleMs = Math.round(idleMs); s.busyMs = sim && sim.phase === 'play' && sim.quiet * STEP < params.botWaitMs ? Math.round(busyMs) : 0; s.hint = inst.hint();
      s.hand = bot && bot.hand ? { pin: bot.hand.pin, t: Math.round(bot.hand.t) } : null; s.retryIn = retryT >= 0 ? Math.max(0, Math.round(params.retryMs - retryT)) : -1; s.t = Math.round(tStep * STEP); return s; };
    inst.phase = function () { return sim ? sim.phase : 'none'; };
    inst.sim = function () { return sim; };
    inst.level = function () { return level; };
    inst.size = function () { return { w: (sim ? sim.W : GW) * CELL, h: (sim ? sim.H : GH) * CELL, cols: sim ? sim.W : GW, rows: sim ? sim.H : GH, cell: CELL }; };
    inst.anchor = function (id) {
      if (!sim) return null; var a = id === 'hero' ? sim.hero : null;
      if (!a) for (var k = 0; k < sim.foes.length; k++) if (sim.foes[k].id === id) a = sim.foes[k];
      if (a) { var w = a.w * CELL, h = a.h * CELL, left = (a.x - (a.w >> 1)) * CELL, footY = (a.y + 1) * CELL; return { x: left + w / 2, y: footY - h / 2, top: footY - h, left: left, w: w, h: h, footY: footY, alive: a.alive }; }
      var p = sim.pinById(id); if (p) { var r = pinRect(p); return { x: r.x + r.w / 2, y: r.y + r.h / 2, top: r.y, left: r.x, w: r.w, h: r.h, footY: r.y + r.h, state: p.state }; }
      return null;
    };
    inst.actors = function () {
      if (!sim) return [];
      var h = sim.hero, out = [{ id: 'hero', asset: 'keeper', x: h.x * CELL, y: (h.y + 1) * CELL, facing: 'front', target: null, vx: 0, pose: h.pose, alive: h.alive, noFace: true }];
      sim.foes.forEach(function (e) { out.push({ id: e.id, asset: 'imp', x: e.x * CELL, y: (e.y + 1) * CELL, facing: e.dir < 0 ? 'left' : 'right', target: e.alive && Math.abs(h.y - e.y) <= 3 ? 'hero' : null, vx: e.moving ? e.dir : 0, pose: e.pose, alive: e.alive }); });
      return out;
    };
    inst.events = function () { return sim ? sim.events : []; };

    // ----- drawing (world px; ctx may carry any transform) -----
    function pattern(g, a, worldPx) { if (!ready(a)) return null; var p = g.createPattern(a.img, 'repeat'); if (p && p.setTransform && typeof DOMMatrix !== 'undefined') { var s = worldPx / a.img.naturalWidth; p.setTransform(new DOMMatrix([s, 0, 0, s, 0, 0])); } return p; }
    function drawBackdrop(g) {
      var W = sim.W * CELL, H = sim.H * CELL, A = art;
      if (A && ready(A.backdrop)) { var iw = A.backdrop.img.naturalWidth, ih = A.backdrop.img.naturalHeight, s = Math.max(W / iw, H / ih); g.drawImage(A.backdrop.img, (W - iw * s) / 2, (H - ih * s) / 2, iw * s, ih * s); }
      else { var gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, '#b89be0'); gr.addColorStop(0.55, '#f6a98a'); gr.addColorStop(0.6, '#3a9aa8'); gr.addColorStop(1, '#1d5c70'); g.fillStyle = gr; g.fillRect(0, 0, W, H); }
      var T = sim.B.tower, tx = T[0] * CELL, ty = T[1] * CELL, tw = T[2] * CELL, th = T[3] * CELL;
      var room = A && ready(A.roomWall) ? A.roomWall : (A && A.interior), pi = pattern(g, room, room === (A && A.roomWall) ? 96 : 128);
      g.fillStyle = pi || '#2b5560'; g.fillRect(tx, ty, tw, th);
      // light: warm from the upper left, cooler and darker toward the floor
      var gl = g.createLinearGradient(tx, ty, tx + tw * 0.6, ty + th); gl.addColorStop(0, 'rgba(120,70,110,0.12)'); gl.addColorStop(1, 'rgba(40,20,70,0.48)'); g.fillStyle = gl; g.fillRect(tx, ty, tw, th);
      // wall decorations (floor data `decor`: [{kind, x, y, s}] in cells, centred), lamps cast a warm pool
      (sim.level.decor || []).forEach(function (d) { var rec = A && A.decor && A.decor[d.kind]; if (!ready(rec)) return; var hh = (d.s || 1) * (rec.dh || 30), ww = hh * rec.w / rec.h, cx = d.x * CELL, cy = d.y * CELL;
        if (d.kind === 'lamp') { g.save(); g.globalCompositeOperation = 'lighter'; var lg2 = g.createRadialGradient(cx, cy - hh * 0.15, 2, cx, cy, 64); lg2.addColorStop(0, 'rgba(255,200,110,0.42)'); lg2.addColorStop(1, 'rgba(255,170,80,0)'); g.fillStyle = lg2; g.fillRect(cx - 64, cy - 64, 128, 128); g.restore(); }
        g.drawImage(rec.img, cx - ww / 2, cy - hh / 2, ww, hh); });
    }
    // soft shadow the walls cast into the rooms (a vignette at every room edge)
    function wallShadow(g) {
      var W = sim.W, H = sim.H, solid = sim.B.solid; g.save(); g.shadowColor = 'rgba(30,12,40,0.6)'; g.shadowBlur = 10; g.shadowOffsetX = 2; g.shadowOffsetY = 3; g.fillStyle = '#000'; g.beginPath();
      for (var y = 0; y < H; y++) { var x = 0; while (x < W) { if (!solid[y * W + x]) { x++; continue; } var x0 = x; while (x < W && solid[y * W + x]) x++; g.rect(x0 * CELL, y * CELL, (x - x0) * CELL, CELL); } }
      g.fill(); g.restore();
    }
    function drawWalls(g) {
      var W = sim.W, H = sim.H, solid = sim.B.solid, A = art, pm = pattern(g, A && A.masonry, 72);
      g.save();
      // drop shadow on the interior (down-right)
      g.fillStyle = 'rgba(16,10,30,0.35)'; g.beginPath();
      for (var y = 0; y < H; y++) { var x = 0; while (x < W) { if (!solid[y * W + x]) { x++; continue; } var x0 = x; while (x < W && solid[y * W + x]) x++; g.rect(x0 * CELL + 2, y * CELL + 3, (x - x0) * CELL, CELL); } }
      g.fill();
      g.fillStyle = pm || '#d9a557'; g.beginPath();
      for (y = 0; y < H; y++) { x = 0; while (x < W) { if (!solid[y * W + x]) { x++; continue; } x0 = x; while (x < W && solid[y * W + x]) x++; g.rect(x0 * CELL, y * CELL, (x - x0) * CELL, CELL); } }
      g.fill();
      // edges: light on top faces, dark below, ink outline
      var top = [], bot = [], side = [];
      for (y = 0; y < H; y++) for (x = 0; x < W; x++) { var i = y * W + x; if (!solid[i]) continue;
        if (y > 0 && !solid[i - W]) top.push(x, y); if (y < H - 1 && !solid[i + W]) bot.push(x, y);
        if (x > 0 && !solid[i - 1]) side.push(x, y, 0); if (x < W - 1 && !solid[i + 1]) side.push(x, y, 1); }
      g.fillStyle = 'rgba(255,240,200,0.55)'; for (var k = 0; k < top.length; k += 2) g.fillRect(top[k] * CELL, top[k + 1] * CELL + 0.8, CELL, 1.6);
      g.fillStyle = 'rgba(90,40,20,0.45)'; for (k = 0; k < bot.length; k += 2) g.fillRect(bot[k] * CELL, bot[k + 1] * CELL + CELL - 2.2, CELL, 1.6);
      g.fillStyle = INK; for (k = 0; k < top.length; k += 2) g.fillRect(top[k] * CELL, top[k + 1] * CELL - 0.4, CELL, 1.1);
      for (k = 0; k < bot.length; k += 2) g.fillRect(bot[k] * CELL, bot[k + 1] * CELL + CELL - 0.7, CELL, 1.1);
      for (k = 0; k < side.length; k += 3) g.fillRect(side[k] * CELL + (side[k + 2] ? CELL - 0.7 : -0.4), side[k + 1] * CELL, 1.1, CELL);
      // thick masonry reads as a solid mass: cells deep inside a wall block get darker toward their middle
      var depth = wallDepth(); for (y = 0; y < H; y++) for (x = 0; x < W; x++) { var dd = depth[y * W + x]; if (dd < 3) continue; g.fillStyle = 'rgba(70,32,30,' + Math.min(0.42, 0.1 + (dd - 3) * 0.06).toFixed(3) + ')'; g.fillRect(x * CELL, y * CELL, CELL, CELL); }
      // big inner wall blocks get a carved, recessed panel with a sun medallion and four studs (so they are not one flat slab)
      (sim.level.walls || []).forEach(function (r, ri) { if (r[2] < 10 || r[3] < 10) return;
        var px = (r[0] + 2) * CELL, py = (r[1] + 2) * CELL, pw = (r[2] - 4) * CELL, ph = (r[3] - 4) * CELL;
        if (r[1] <= 4) { py = (r[1] + 3) * CELL; ph = (r[3] - 5) * CELL; }
        g.fillStyle = 'rgba(60,26,34,0.28)'; rr(g, px, py, pw, ph, 5); g.fill();
        g.lineWidth = 1.6; g.strokeStyle = 'rgba(40,16,30,0.55)'; g.beginPath(); g.moveTo(px + 2, py + ph - 2); g.lineTo(px + 2, py + 2); g.lineTo(px + pw - 2, py + 2); g.stroke();
        g.strokeStyle = 'rgba(255,230,180,0.5)'; g.beginPath(); g.moveTo(px + pw - 2, py + 3); g.lineTo(px + pw - 2, py + ph - 2); g.lineTo(px + 3, py + ph - 2); g.stroke();
        g.lineWidth = 1; g.strokeStyle = INK; rr(g, px, py, pw, ph, 5); g.stroke();
        var cx = px + pw / 2, cy = py + ph / 2, mr = Math.min(pw, ph) * 0.26;
        g.save(); g.translate(cx, cy); g.fillStyle = 'rgba(255,214,120,0.85)'; g.strokeStyle = INK; g.lineWidth = 1;
        for (var ray = 0; ray < 12; ray++) { var an = ray * Math.PI / 6 + ri * 0.2; g.beginPath(); g.moveTo(Math.cos(an - 0.12) * mr * 0.95, Math.sin(an - 0.12) * mr * 0.95); g.lineTo(Math.cos(an) * mr * 1.45, Math.sin(an) * mr * 1.45); g.lineTo(Math.cos(an + 0.12) * mr * 0.95, Math.sin(an + 0.12) * mr * 0.95); g.closePath(); g.fill(); g.stroke(); }
        var mg = g.createRadialGradient(-mr * 0.3, -mr * 0.35, mr * 0.1, 0, 0, mr); mg.addColorStop(0, '#fff1b0'); mg.addColorStop(0.5, '#f2b94a'); mg.addColorStop(1, '#a8661f');
        g.fillStyle = mg; g.beginPath(); g.arc(0, 0, mr, 0, 6.283); g.fill(); g.lineWidth = 1.4; g.stroke();
        g.strokeStyle = 'rgba(120,60,20,0.7)'; g.lineWidth = 1; g.beginPath(); g.arc(0, 0, mr * 0.62, 0, 6.283); g.stroke(); g.restore();
        [[px + 6, py + 6], [px + pw - 6, py + 6], [px + 6, py + ph - 6], [px + pw - 6, py + ph - 6]].forEach(function (q) { var sg = g.createRadialGradient(q[0] - 0.8, q[1] - 0.8, 0.3, q[0], q[1], 2.6); sg.addColorStop(0, '#f6e2b0'); sg.addColorStop(1, '#6a4a3a'); g.fillStyle = sg; g.beginPath(); g.arc(q[0], q[1], 2.4, 0, 6.283); g.fill(); g.strokeStyle = INK; g.lineWidth = 0.7; g.stroke(); });
      });
      g.restore();
    }
    var depthCache = null;
    function wallDepth() {   // chessboard distance (cells) from each wall cell to the nearest open cell, inside the tower
      if (depthCache && depthCache.sim === sim) return depthCache.d;
      var W = sim.W, H = sim.H, solid = sim.B.solid, T = sim.B.tower, d = new Int16Array(W * H), q2 = [];
      for (var i = 0; i < W * H; i++) { var x = i % W, y = (i - x) / W, inside = x >= T[0] && y >= T[1] && x < T[0] + T[2] && y < T[1] + T[3]; d[i] = solid[i] && inside ? 999 : 0; if (!d[i]) q2.push(i); }
      while (q2.length) { var nq = []; for (var a = 0; a < q2.length; a++) { var c = q2[a], cx = c % W, cy = (c - cx) / W; for (var oy = -1; oy <= 1; oy++) for (var ox = -1; ox <= 1; ox++) { var nx = cx + ox, ny = cy + oy; if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue; var j = ny * W + nx; if (d[j] > d[c] + 1) { d[j] = d[c] + 1; nq.push(j); } } } q2 = nq; }
      depthCache = { sim: sim, d: d }; return d;
    }
    function matKey() { var m = sim.mat, h = 0; for (var i = 0; i < m.length; i += 1) if (m[i]) h = (Math.imul(h, 31) + i * 7 + m[i]) | 0; return h + ':' + (sim.step >> 2); }
    function drawMaterials(g, k) {
      var W = sim.W, H = sim.H, mat = sim.mat, vr = sim.vr, L = sim.mats.list, A = art;
      var groups = {};
      for (var i = 0; i < mat.length; i++) { var m = mat[i]; if (!m) continue; (groups[m] || (groups[m] = [])).push(i); }
      // liquids first (behind grains), then powders
      var order = Object.keys(groups).map(Number).sort(function (a, b) { var A1 = L[a], B1 = L[b]; return (A1.kind === 'liquid' ? 0 : 1) - (B1.kind === 'liquid' ? 0 : 1) || a - b; });
      order.forEach(function (m) {
        var M = L[m], cells = groups[m], c = M.colors, look = M.look || (M.kind === 'liquid' ? 'liquid' : 'grain');
        if (typeof M.draw === 'function') { safe(function () { M.draw(g, cells.map(function (i) { return { x: (i % W) * CELL, y: Math.floor(i / W) * CELL, v: vr[i], top: i < W || mat[i - W] !== m }; }), { cell: CELL, step: sim.step }); }); return; }
        var j, i2, x, y;
        if (look === 'liquid' || look === 'glow' || look === 'grain' || look === 'rock') { liquid(g, cells, M, look); return; }
        if (look === 'gem') {
          var gems = A && A.props ? [A.props['stone-a'], A.props['stone-b'], A.props['stone-c']] : [];
          var okGem = gems.length && gems.every(ready);
          for (j = 0; j < cells.length; j++) { i2 = cells[j]; x = (i2 % W) * CELL + 2; y = Math.floor(i2 / W) * CELL + 2; var v = vr[i2];
            if (okGem) { var gi = gems[v % 3], sz = 6.4; g.drawImage(gi.img, x - sz / 2, y - sz / 2 * gi.h / gi.w, sz, sz * gi.h / gi.w); }
            else { g.fillStyle = c[v % c.length]; g.beginPath(); g.arc(x, y, 2.6, 0, 6.283); g.fill(); } }
          // glints
          g.fillStyle = '#ffffff'; for (j = 0; j < cells.length; j++) { i2 = cells[j]; if ((vr[i2] + (sim.step >> 2)) % 37) continue; x = (i2 % W) * CELL + 2; y = Math.floor(i2 / W) * CELL + 1; g.fillRect(x - 0.4, y - 2.2, 0.8, 4.4); g.fillRect(x - 2.2, y - 0.4, 4.4, 0.8); }
          return;
        }
        // grains and rock: three shades, an ink rim under the pile
        var rad = look === 'rock' ? 2.9 : 2.6;
        g.fillStyle = look === 'rock' ? '#2a2c3c' : '#8c5a2a'; g.beginPath();
        for (j = 0; j < cells.length; j++) { i2 = cells[j]; x = (i2 % W) * CELL + 2; y = Math.floor(i2 / W) * CELL + 2.6; g.moveTo(x + rad, y); g.arc(x, y, rad, 0, 6.283); } g.fill();
        for (var shade = 0; shade < 3; shade++) { g.fillStyle = c[shade % c.length]; g.beginPath();
          for (j = 0; j < cells.length; j++) { i2 = cells[j]; if (vr[i2] % 3 !== shade) continue; x = (i2 % W) * CELL + 2; y = Math.floor(i2 / W) * CELL + 2; if (look === 'rock') { g.rect(x - 2.4, y - 2.4, 4.8, 4.6); } else { g.moveTo(x + rad, y); g.arc(x, y, rad, 0, 6.283); } } g.fill(); }
        g.fillStyle = look === 'rock' ? 'rgba(200,210,240,0.35)' : 'rgba(255,248,220,0.7)'; g.beginPath();
        for (j = 0; j < cells.length; j++) { i2 = cells[j]; if (i2 >= W && mat[i2 - W]) continue; x = (i2 % W) * CELL + 2; y = Math.floor(i2 / W) * CELL + 1; g.moveTo(x + 1.2, y); g.arc(x, y, 1.2, 0, 6.283); } g.fill();
      });
    }
    // liquids: a smooth metaball surface (cells splatted into a field at 2 px per world px, thresholded), shaded by depth
    var LQ = { q: 2, cv: null, fld: null };
    function vnoise(x, y) {   // smooth value noise 0..1 (deterministic)
      var xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
      var a = (hash(xi, yi, 53) & 1023) / 1023, b = (hash(xi + 1, yi, 53) & 1023) / 1023, c = (hash(xi, yi + 1, 53) & 1023) / 1023, d = (hash(xi + 1, yi + 1, 53) & 1023) / 1023;
      return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
    }
    function hex(c) { c = String(c || '#888').replace('#', ''); if (c.length === 3) c = c[0] + c[0] + c[1] + c[1] + c[2] + c[2]; var n = parseInt(c, 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
    function liquid(g, cells, M, look) {
      // every material body is one smooth surface: cells splatted into a field (2 px per world px), thresholded, then shaded
      // like the painted art: a plum rim, cel light from the upper left (field normal), a crest; per look a texture:
      // liquid = depth tint + ripple streaks, glow (lava) = hot core, dark crust, a bloom halo, rock / grain = rounded cobbles
      if (typeof document === 'undefined') return;
      var q = LQ.q, Wp = sim.W * CELL, Hp = sim.H * CELL, RW = Wp * q, RH = Hp * q, W = sim.W;
      if (!LQ.cv) { LQ.cv = document.createElement('canvas'); }
      if (LQ.cv.width !== RW || LQ.cv.height !== RH) { LQ.cv.width = RW; LQ.cv.height = RH; LQ.fld = new Float32Array(RW * RH); }
      var solidLook = look === 'grain' || look === 'rock', glow = look === 'glow';
      var F = LQ.fld, R = (solidLook ? 1.5 : 2.1) * CELL * q, R2 = R * R, ri = Math.ceil(R), x0 = RW, y0 = RH, x1 = 0, y1 = 0, j, i2;
      for (j = 0; j < cells.length; j++) { i2 = cells[j]; var cx = ((i2 % W) + 0.5) * CELL * q, cy = (Math.floor(i2 / W) + 0.5) * CELL * q;
        var ax = Math.max(0, Math.floor(cx - ri)), bx = Math.min(RW - 1, Math.ceil(cx + ri)), ay = Math.max(0, Math.floor(cy - ri)), by = Math.min(RH - 1, Math.ceil(cy + ri));
        if (ax < x0) x0 = ax; if (bx > x1) x1 = bx; if (ay < y0) y0 = ay; if (by > y1) y1 = by;
        for (var yy = ay; yy <= by; yy++) { var dy = yy + 0.5 - cy, dy2 = dy * dy, row = yy * RW; for (var xx = ax; xx <= bx; xx++) { var dx = xx + 0.5 - cx, d2 = dx * dx + dy2; if (d2 < R2) { var t = 1 - d2 / R2; F[row + xx] += t * t; } } } }
      if (x1 < x0) return;
      if (!solidLook) {   // liquids: a separable box blur (radius 4 px) melts the cell grid and the gaps of a falling body into one smooth flow
        var BR = 6, tmp = LQ.tmp && LQ.tmp.length >= RW ? LQ.tmp : (LQ.tmp = new Float32Array(Math.max(RW, RH)));
        for (var by0 = y0; by0 <= y1; by0++) { var rb = by0 * RW, acc = 0, n0 = 0; for (var bx0 = x0; bx0 <= x1; bx0++) tmp[bx0] = F[rb + bx0];
          for (bx0 = x0; bx0 <= x1; bx0++) { acc = 0; n0 = 0; for (var kx = -BR; kx <= BR; kx++) { var xx2 = bx0 + kx; if (xx2 >= x0 && xx2 <= x1) { acc += tmp[xx2]; } n0++; } F[rb + bx0] = acc / n0; } }
        for (var bx1 = x0; bx1 <= x1; bx1++) { for (var by1 = y0; by1 <= y1; by1++) tmp[by1] = F[by1 * RW + bx1];
          for (by1 = y0; by1 <= y1; by1++) { var acc2 = 0, n1 = 0; for (var ky = -BR; ky <= BR; ky++) { var yy2 = by1 + ky; if (yy2 >= y0 && yy2 <= y1) acc2 += tmp[yy2]; n1++; } F[by1 * RW + bx1] = acc2 / n1; } }
      }
      var bw = x1 - x0 + 1, bh = y1 - y0 + 1, lg = LQ.cv.getContext('2d'), id = lg.createImageData(bw, bh), D = id.data, TH = solidLook ? 0.42 : 0.36;
      var c0 = hex(M.colors[0]), c1 = hex(M.colors[1] || M.colors[0]), c2 = hex(M.colors[2] || M.colors[0]), ink = [46, 27, 51];
      var rim = [Math.round(c2[0] * 0.45 + ink[0] * 0.55), Math.round(c2[1] * 0.45 + ink[1] * 0.55), Math.round(c2[2] * 0.45 + ink[2] * 0.55)];
      var A = glow || solidLook ? 255 : 232, sB = 3 * q, sU = 10 * q, TH2 = solidLook ? 0.42 : 0.6, cob = look === 'rock' ? 11 : 4, tt = (sim.step >> 2) << 2;   // the cache key changes every 4 steps: animate on that clock only
      function mix(a, b, k) { return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]; }
      for (var y = 0; y < bh; y++) { var Y = y + y0, row2 = Y * RW; for (var x = 0; x < bw; x++) { var X = x + x0, f = F[row2 + X], o = (y * bw + x) * 4;
        if (f < (glow ? 0.1 : TH)) continue;
        if (f < TH) { var hk = (f - 0.1) / (TH - 0.1); D[o] = 255; D[o + 1] = 150; D[o + 2] = 60; D[o + 3] = Math.round(110 * hk * hk); continue; }   // lava bloom
        var gx = (X + 2 < RW ? F[row2 + X + 2] : 0) - (X >= 2 ? F[row2 + X - 2] : 0), gy = (Y + 2 < RH ? F[row2 + 2 * RW + X] : 0) - (Y >= 2 ? F[row2 - 2 * RW + X] : 0);
        var gl = Math.sqrt(gx * gx + gy * gy) + 1e-6, lam = (gx * 0.6 + gy * 0.8) / gl * Math.min(1, gl * 1.6);   // normal = -grad; light from the upper left
        var up1 = Y - sB >= 0 ? F[row2 - sB * RW + X] : 0, up2 = Y - sU >= 0 ? F[row2 - sU * RW + X] : 0, col;
        if (f < TH + (solidLook ? 0.1 : 0.05)) col = rim;
        else if (solidLook) {
          // rounded cobbles (rock) or grains (sand) from a jittered grid: dark seams, each stone lit from the upper left
          var gxp = Math.floor(X / cob), gyp = Math.floor(Y / cob), best = 1e9, sec = 1e9, bcx = 0, bcy = 0, bh2 = 0;
          for (var oy = -1; oy <= 1; oy++) for (var ox = -1; ox <= 1; ox++) { var hc = hash(gxp + ox, gyp + oy, look === 'rock' ? 31 : 37);
            var px = (gxp + ox + 0.2 + (hc & 255) / 255 * 0.6) * cob, py = (gyp + oy + 0.2 + ((hc >> 8) & 255) / 255 * 0.6) * cob, dd = (X - px) * (X - px) + (Y - py) * (Y - py);
            if (dd < best) { sec = best; best = dd; bcx = px; bcy = py; bh2 = hc; } else if (dd < sec) sec = dd; }
          var seam = Math.sqrt(sec) - Math.sqrt(best), base = (bh2 >> 16) % 3 === 0 ? c2 : ((bh2 >> 16) % 3 === 1 ? c0 : mix(c0, c1, 0.5));
          var sl = ((bcx - X) * 0.6 + (bcy - Y) * 0.8) / cob;   // >0 on the stone's upper-left side
          col = seam < (look === 'rock' ? 1.6 : 0.7) ? mix(base, rim, look === 'rock' ? 0.75 : 0.3) : (sl > 0.18 ? mix(base, c1, 0.7) : (sl < -0.25 ? mix(base, rim, 0.25) : base));
          if (up1 < TH) col = mix(col, [255, 248, 225], look === 'rock' ? 0.35 : 0.45);
        } else if (glow) {
          var sw = 0.5 + 0.25 * (Math.sin(X * 0.071 + Y * 0.043 + tt * 0.05) + Math.sin(-X * 0.037 + Y * 0.089 - tt * 0.035)), deep = Math.min(1, Math.max(0, (f - 0.9) / 0.6)) * (0.35 + 0.65 * sw), nz = 0.5 + 0.22 * (Math.sin(X * 0.13 - Y * 0.05 + tt * 0.07) + Math.sin(X * 0.045 + Y * 0.12 + 1.7) + 0.6 * Math.sin((X + Y) * 0.21 - tt * 0.05)), crust = deep > 0.3 && nz > 0.8;
          col = up1 < TH ? [255, 236, 150] : (up2 < TH ? c1 : mix(c0, c2, deep * 0.8));
          var vein = Math.abs(Math.sin(X * 0.045 + Math.sin(Y * 0.038 + tt * 0.02) * 2.2 + Math.sin(X * 0.011 - Y * 0.02) * 3)); if (deep > 0.25 && vein < 0.07) col = mix(col, [255, 222, 120], 0.75 * (1 - vein / 0.07)); else if (deep > 0.5 && sw < 0.32) col = mix(col, [150, 40, 24], (0.32 - sw) * 1.6);
          if (lam > 0.4) col = mix(col, [255, 240, 170], 0.35);
        } else {
          var dp = Math.min(1, Math.max(0, (f - 0.9) / 0.6)) * (0.55 + 0.2 * (Math.sin(X * 0.05 + tt * 0.03) + Math.sin(Y * 0.07 - X * 0.02)));
          col = up1 < TH ? [232, 250, 255] : (up2 < TH ? c1 : mix(c0, c2, dp * 0.7));
          var wave = Math.sin((X + tt * 0.6) * 0.09 + Math.sin(Y * 0.05) * 2) ;
          if (up2 >= TH && wave > 0.93 && ((Y >> 2) % 3 === 0)) col = mix(col, [230, 250, 255], 0.45);
          if (lam > 0.45) col = mix(col, [235, 250, 255], 0.3); else if (lam < -0.45) col = mix(col, c2, 0.3);
        }
        D[o] = col[0]; D[o + 1] = col[1]; D[o + 2] = col[2]; D[o + 3] = A; } }
      for (y = y0; y <= y1; y++) F.fill(0, y * RW + x0, y * RW + x1 + 1);
      lg.clearRect(0, 0, RW, RH); lg.putImageData(id, x0, y0);
      g.save(); g.imageSmoothingEnabled = true; g.drawImage(LQ.cv, x0, y0, bw, bh, x0 / q, y0 / q, bw / q, bh / q); g.restore();
      if (glow) { g.fillStyle = 'rgba(255,244,190,0.95)'; for (j = 0; j < cells.length; j++) { i2 = cells[j]; if ((sim.vr[i2] + (sim.step >> 3)) % 29) continue; if (i2 >= W && sim.mat[i2 - W] === M.idx) { var bx2 = (i2 % W) * CELL + 2, by2 = Math.floor(i2 / W) * CELL + 2; g.beginPath(); g.arc(bx2, by2, 1.2, 0, 6.283); g.fill(); } } }
    }
    function drawPin(g, p) {
      var r = pinRect(p), o = p.off * CELL, hl = p.state === 'in' && inst.hint() === p.id;
      g.save();
      var h = p.axis === 'h', len = p.len * CELL, th = 2 * CELL;
      // geometry along the pin axis: tip at a, ring at b
      var x = p.x * CELL, y = p.y * CELL, dirSign = (p.out === 'left' || p.out === 'up') ? -1 : 1;
      if (h) { g.translate(dirSign > 0 ? x + o : x + len - o, y + th / 2); if (dirSign < 0) g.scale(-1, 1); }
      else { g.translate(x + th / 2, dirSign > 0 ? y + o : y + len - o); g.rotate(Math.PI / 2); if (dirSign < 0) g.scale(-1, 1); }
      // now: rod from (0,0) to (len, 0) along +x, ring beyond len. Light: from the screen's top-left whatever the axis
      if (hl) { g.fillStyle = 'rgba(255,240,160,' + (0.35 + 0.25 * Math.sin(sim.step / 5)) + ')'; rr(g, -4, -th / 2 - 4, len + 26, th + 8, 7); g.fill(); }
      g.fillStyle = 'rgba(20,10,30,0.35)'; rr(g, 1.5, -th / 2 + 2.5, len, th, th / 2); g.fill();
      var gr = g.createLinearGradient(0, -th / 2, 0, th / 2); gr.addColorStop(0, '#fff1b0'); gr.addColorStop(0.35, '#f2c14e'); gr.addColorStop(0.75, '#b8792a'); gr.addColorStop(1, '#7a4a1c');
      g.fillStyle = gr; g.strokeStyle = INK; g.lineWidth = 1.1;
      g.beginPath(); g.moveTo(3, -th / 2 + 0.8); g.lineTo(len, -th / 2 + 0.8); g.lineTo(len, th / 2 - 0.8); g.lineTo(3, th / 2 - 0.8); g.quadraticCurveTo(-2, 0, 3, -th / 2 + 0.8); g.closePath(); g.fill(); g.stroke();
      // collar + ring handle
      g.fillStyle = gr; rr(g, len - 1, -th / 2 - 1.2, 4, th + 2.4, 1.2); g.fill(); g.stroke();
      g.lineWidth = 3.2; g.strokeStyle = INK; g.beginPath(); g.arc(len + 9, 0, 5.6, 0, 6.283); g.stroke();
      var rg = g.createLinearGradient(len + 3, -6, len + 15, 6); rg.addColorStop(0, '#fff1b0'); rg.addColorStop(0.5, '#e0a63c'); rg.addColorStop(1, '#8a5420');
      g.lineWidth = 2; g.strokeStyle = rg; g.beginPath(); g.arc(len + 9, 0, 5.6, 0, 6.283); g.stroke();
      g.restore();
    }
    function sprite(g, rec, footX, footY, hPx, flip, alpha, sy) {
      if (!ready(rec)) return false;
      var s = hPx / rec.ref, w = rec.w * s, h = rec.h * s;
      g.save(); g.globalAlpha = alpha == null ? 1 : alpha; g.translate(footX, footY); if (flip) g.scale(-1, 1); if (sy) g.scale(1, sy);
      g.drawImage(rec.img, -rec.ax * s, -rec.foot * s, w, h); g.restore(); return true;
    }
    var drawn = [], WD = null;
    function drawActors(g) {
      var A = art, s = sim.step, L0 = sim.mats.list; drawn = [];
      // foes
      sim.foes.forEach(function (e) {
        if (!e.alive && e.deadT > 70 && e.pose !== 'buried') return;
        if (!e.alive && e.pose === 'buried') {   // under the pile (or washed away): never drawn inside the material, a dust or bubble puff
          var bx = e.x * CELL + 2, byy = (e.y - FOE_H) * CELL;
          if (e.by !== 'water' && A && A.imp && ready(A.imp.idle)) {   // its leaf tip pokes out of the pile (and twitches now and then): buried, not vanished
            var sr = e.y; while (sr > 0 && sim.mat[(sr - 1) * sim.W + e.x] && L0[sim.mat[(sr - 1) * sim.W + e.x]].kind !== 'liquid') sr--;
            if (sr <= e.y - FOE_H + 1) { var tip = 7, wig = (s % 90) < 8 ? Math.sin(s * 1.6) * 1.2 : 0, top = sr * CELL;
              g.save(); g.beginPath(); g.rect(bx - 20, top - tip - 4, 40, tip + 4.5); g.clip(); A.imp.idle.ref = A.imp.idle.h;
              sprite(g, A.imp.idle, bx + wig, top - tip + FOE_H * CELL + 3, FOE_H * CELL + 3, e.dir < 0, 1, 1); g.restore(); } }
          if (e.deadT < 46) { if (e.by === 'water') bubbles(g, bx, byy + 8, s - e.deadT, 5); else for (var dp = 0; dp < 3; dp++) puff(g, bx + (dp - 1) * 7, byy - e.deadT * 0.25 - dp, 3.2 + e.deadT * 0.1, 0.7 * (1 - e.deadT / 46), hash(dp, e.deadT, 9), 2); }
          return; }
        var footX = e.x * CELL + 2, footY = (e.y + 1) * CELL, hop = 0, sy = 1;
        if (e.alive && e.moving) { var ph = (s % 20) / 20; hop = ph > 0.25 && ph < 0.75 ? Math.sin((ph - 0.25) * 2 * Math.PI) * 6 : 0; sy = ph < 0.25 ? 0.92 : 1; }
        g.fillStyle = 'rgba(20,10,30,0.3)'; g.beginPath(); g.ellipse(footX, footY - 0.5, 11 - hop * 0.6, 2.4, 0, 0, 6.283); g.fill();
        var rec = A && A.imp && A.imp[e.pose === 'charred' ? 'charred' : e.pose];
        if (rec) rec.ref = A.imp.idle.h;
        var alpha = e.alive ? 1 : Math.max(0, 1 - Math.max(0, e.deadT - 40) / 30), sink = e.alive ? 0 : Math.min(6, Math.max(0, e.deadT - 40) / 5);
        if (e.alive) drawn.push({ a: e, rec: rec, x: footX, y: footY - hop + sink, h: FOE_H * CELL + 3, flip: e.dir < 0, sy: sy });
        if (!sprite(g, rec, footX, footY - hop + sink, FOE_H * CELL + 3, e.dir < 0, alpha, sy)) { g.fillStyle = e.alive ? '#4f7d32' : '#2b2b2b'; g.beginPath(); g.arc(footX, footY - 12 - hop, 12, 0, 6.283); g.fill(); }
        if (!e.alive && e.deadT < 60) smoke(g, footX, footY - 26, s - e.deadT, 3);
      });
      // hero
      var h = sim.hero, fx = h.x * CELL + 2, fy = (h.y + 1) * CELL;
      g.fillStyle = 'rgba(20,10,30,0.32)'; g.beginPath(); g.ellipse(fx, fy - 0.5, 13, 2.8, 0, 0, 6.283); g.fill();
      if (sim.phase === 'won') {   // a warm burst of rays behind her when she is saved
        var age = s - sim.outcomeStep, a0 = age / 40, rl = Math.min(70, 12 + age * 1.6);
        g.save(); g.translate(fx, fy - 26); g.globalAlpha = Math.min(0.8, age / 24); g.globalCompositeOperation = 'lighter';
        var rg = g.createRadialGradient(0, 0, 2, 0, 0, rl); rg.addColorStop(0, 'rgba(255,230,140,0.9)'); rg.addColorStop(1, 'rgba(255,170,60,0)');
        for (var r = 0; r < 12; r++) { var an = a0 + r * Math.PI / 6; g.fillStyle = rg; g.beginPath(); g.moveTo(0, 0); g.lineTo(Math.cos(an - 0.13) * rl, Math.sin(an - 0.13) * rl); g.lineTo(Math.cos(an + 0.13) * rl, Math.sin(an + 0.13) * rl); g.closePath(); g.fill(); }
        g.restore();
      }
      var pose = h.pose, jump = 0;
      if (sim.phase === 'won') { pose = 'cheer'; var t = (s - sim.outcomeStep) % 36; jump = t < 18 ? Math.sin(t / 18 * Math.PI) * 9 : 0; }
      var breath = pose === 'idle' ? 1 + 0.012 * Math.sin(s / 14) : 1;
      var rec = A && A.keeper && A.keeper[pose]; if (rec) rec.ref = A.keeper.idle.h;
      drawn.push({ a: h, rec: rec, x: fx, y: fy - jump, h: HERO_H * CELL + 4, flip: false, sy: breath });
      if (!sprite(g, rec, fx, fy - jump, HERO_H * CELL + 4, false, 1, breath)) { g.fillStyle = '#f2b733'; rr(g, fx - 10, fy - 46, 20, 46, 8); g.fill(); }
      // her haul: a little mound of sunstones at her feet that grows with what she has collected
      var gems = A && A.props ? [A.props['stone-a'], A.props['stone-b'], A.props['stone-c']] : [], nh = Math.min(14, Math.ceil(sim.collected / Math.max(1, sim.need) * 10));
      if (gems.length && gems.every(ready)) for (var k = 0; k < nh; k++) { var row = k < 6 ? 0 : (k < 10 ? 1 : (k < 13 ? 2 : 3)), col2 = k < 6 ? k : (k < 10 ? k - 6 : (k < 13 ? k - 10 : 0)), nrow = [6, 4, 3, 1][row];
        var gi = gems[k % 3], sz = 6.2, gx = fx + 9 + (col2 - (nrow - 1) / 2) * 4.6, gy = fy - 3.2 - row * 3.6; g.drawImage(gi.img, gx - sz / 2, gy - sz / 2, sz, sz * gi.h / gi.w); }
      if (!h.alive && h.cause === 'water') bubbles(g, fx, fy - 40, sim.outcomeStep, 6);
      else if (!h.alive && h.cause !== 'foe') smoke(g, fx, fy - 52, sim.outcomeStep, 4);
      if (!h.alive && h.cause === 'foe') stars(g, fx, fy - 54, s);
    }
    function wade(g) {   // a body standing in water stays opaque: a light tint over its wet rows and the pool's surface line across it
      if (typeof document === 'undefined' || !g.getTransform) return;
      var W = sim.W, H = sim.H, L = sim.mats.list, tr = g.getTransform(), k = Math.max(1, Math.min(6, Math.hypot(tr.a, tr.b)));
      drawn.forEach(function (d) { var a = d.a; if (!ready(d.rec)) return;
        var x0 = a.x - (a.w >> 1), top = a.y - a.h + 1, wet = [], surf = [], tint = null;
        for (var x = x0; x < x0 + a.w; x++) { if (x < 0 || x >= W) continue; var sy = -1;
          for (var y = Math.max(0, top - 1); y <= Math.min(H - 1, a.y); y++) { var i = y * W + x, m = sim.mat[i];
            if (!m || L[m].kind !== 'liquid' || (L[m].kills && L[m].kills.hero)) continue; wet.push(i); if (sy < 0) sy = y; if (!tint) tint = L[m].colors[1] || L[m].colors[0]; }
          if (sy >= 0) surf.push([x, sy]); }
        if (!wet.length) return;
        var rx = (x0 - 3) * CELL, ry = (top - 4) * CELL, rw = (a.w + 6) * CELL, rh = (a.h + 6) * CELL, cw = Math.ceil(rw * k), ch = Math.ceil(rh * k);
        if (!WD) WD = document.createElement('canvas'); if (WD.width < cw || WD.height < ch) { WD.width = Math.max(WD.width, cw); WD.height = Math.max(WD.height, ch); }
        var wg = WD.getContext('2d');
        function pass(paint, alpha) { wg.setTransform(1, 0, 0, 1, 0, 0); wg.globalCompositeOperation = 'source-over'; wg.clearRect(0, 0, WD.width, WD.height);
          wg.setTransform(k, 0, 0, k, -rx * k, -ry * k); sprite(wg, d.rec, d.x, d.y, d.h, d.flip, 1, d.sy);
          wg.globalCompositeOperation = 'source-in'; paint(wg); wg.globalCompositeOperation = 'source-over';
          g.save(); g.globalAlpha = alpha; g.drawImage(WD, 0, 0, cw, ch, rx, ry, cw / k, ch / k); g.restore(); }
        // 1. tint: only the wet rows, light, so the coat keeps its colour
        pass(function (wg) { wg.fillStyle = tint; wet.forEach(function (i) { var cx = i % W, cy = (i - cx) / W; wg.fillRect(cx * CELL - 0.5, cy * CELL, CELL + 1, CELL + 0.5); }); }, 0.2);
        // 2. the surface line where the pool meets her (a pale crest over a thin blue shadow), rippling on the step clock
        surf.sort(function (p, q) { return p[0] - q[0]; });
        pass(function (wg) { [[1.9, 'rgba(236,250,255,1)', 0.6], [1, 'rgba(42,152,216,1)', 2.2]].forEach(function (st) {
          wg.strokeStyle = st[1]; wg.lineWidth = st[0]; wg.lineCap = 'round'; wg.beginPath();
          for (var n = 0; n < surf.length; n++) { var px = surf[n][0] * CELL, wy = surf[n][1] * CELL + st[2] + 0.7 * Math.sin((surf[n][0] + sim.step * 0.12) * 1.3);
            if (n) wg.lineTo(px, wy); else wg.moveTo(px - 0.5, wy); if (n === surf.length - 1) wg.lineTo(px + CELL + 0.5, wy); else wg.lineTo(px + CELL, wy); }
          wg.stroke(); }); }, 0.9);
      });
    }
    function puff(g, x, y, r, al, k, dark) {   // a painted puff: five soft lobes (radial falloff, no hard edge), warm grey or sand dust, a lit top
      if (al <= 0.01) return; var base = dark === 2 ? [214, 178, 120] : (dark ? [92, 70, 84] : [150, 128, 138]), lit = dark === 2 ? [246, 222, 170] : (dark ? [160, 128, 130] : [226, 206, 200]);
      g.save(); g.globalAlpha = al;
      for (var i = 0; i < 5; i++) { var a = i * 1.257 + (k % 7) * 0.4, d = i ? 0.55 : 0, lr = r * (i ? 0.62 + ((k >> (i * 2)) & 3) * 0.08 : 0.95), lx = x + Math.cos(a) * r * d, ly = y + Math.sin(a) * r * d * 0.7;
        var gr = g.createRadialGradient(lx - lr * 0.3, ly - lr * 0.35, lr * 0.1, lx, ly, lr);
        gr.addColorStop(0, 'rgba(' + lit + ',0.95)'); gr.addColorStop(0.55, 'rgba(' + base + ',0.75)'); gr.addColorStop(1, 'rgba(' + base + ',0)');
        g.fillStyle = gr; g.beginPath(); g.arc(lx, ly, lr, 0, 6.283); g.fill(); }
      g.restore();
    }
    function bubbles(g, x, y, s0, n) {   // a few rising bubbles with a lit rim
      var age = sim.step - s0; g.save(); g.lineWidth = 0.9;
      for (var i = 0; i < n; i++) { var a = (age + i * 11) % 44, k = hash(i, s0, 17), px = x + ((k % 15) - 7) + Math.sin((a + i * 5) / 6) * 1.6, py = y - a * 0.7, r = 1.2 + (k >> 6) % 3 * 0.5;
        g.globalAlpha = 0.85 * (1 - a / 44); g.strokeStyle = '#e8fbff'; g.fillStyle = 'rgba(120,210,245,0.35)'; g.beginPath(); g.arc(px, py, r, 0, 6.283); g.fill(); g.stroke(); }
      g.restore();
    }
    function smoke(g, x, y, s0, n) {
      var age = sim.step - s0; for (var i = 0; i < n; i++) { var a = (age + i * 13) % 52, k = hash(i, s0, 5); var px = x + ((k % 13) - 6) + Math.sin((a + i * 9) / 7) * 3, py = y - a * 0.55, r = 3 + a * 0.09;
        puff(g, px, py, r, 0.75 * (1 - a / 52), k, 0); }
    }
    function stars(g, x, y, s) { for (var i = 0; i < 3; i++) { var a = s / 9 + i * 2.094, px = x + Math.cos(a) * 11, py = y + Math.sin(a) * 3.5; star(g, px, py, 3.2, '#ffe066'); } }
    function star(g, x, y, r, c) { g.fillStyle = c; g.strokeStyle = INK; g.lineWidth = 0.8; g.beginPath(); for (var i = 0; i < 10; i++) { var a = -Math.PI / 2 + i * Math.PI / 5, rr2 = i % 2 ? r * 0.45 : r; g.lineTo(x + Math.cos(a) * rr2, y + Math.sin(a) * rr2); } g.closePath(); g.fill(); g.stroke(); }
    function drawFx(g) {
      var s = sim.step;
      sim.fx.steam.forEach(function (p, n) { if (n % 2) return; var a = s - p.s, t = a / 50;   // steam: soft white clouds that swell as they rise
        for (var i = 0; i < 2; i++) { var px = p.x + ((p.k >> (i * 4)) % 7 - 3) + Math.sin(a / 6 + i) * 2, py = p.y - a * 0.55 - i * 3, r = 3.2 + a * 0.13, al = 0.8 * (1 - t);
          var gr = g.createRadialGradient(px - r * 0.3, py - r * 0.3, r * 0.1, px, py, r); gr.addColorStop(0, 'rgba(255,255,255,' + al.toFixed(3) + ')'); gr.addColorStop(0.6, 'rgba(232,240,250,' + (al * 0.6).toFixed(3) + ')'); gr.addColorStop(1, 'rgba(220,232,246,0)');
          g.fillStyle = gr; g.beginPath(); g.arc(px, py, r, 0, 6.283); g.fill(); } });
      sim.fx.melt.forEach(function (p) { var a = s - p.s, t = a / 30;   // a sunstone sizzles away: an orange flash, a dark puff, sparks
        if (a < 8) { g.fillStyle = 'rgba(255,230,140,' + (0.9 * (1 - a / 8)).toFixed(3) + ')'; g.beginPath(); g.arc(p.x, p.y, 3 + a * 0.5, 0, 6.283); g.fill(); }
        puff(g, p.x + ((p.k % 7) - 3) * 0.5, p.y - 2 - a * 0.5, 2 + a * 0.12, (0.6 * (1 - t)), p.k, 1);
        g.fillStyle = 'rgba(255,200,80,' + (1 - t).toFixed(3) + ')'; for (var q = 0; q < 3; q++) g.fillRect(p.x + (((p.k >> (q * 3)) % 9) - 4) * a * 0.12, p.y - a * (0.3 + q * 0.12), 1.4, 1.4); });
      var gems = art && art.props ? [art.props['stone-a'], art.props['stone-b'], art.props['stone-c']] : [];
      sim.fx.spark.forEach(function (p) { var a = s - p.s, t = Math.min(1, a / 22), ex = 1 - Math.pow(1 - t, 3), ey = t * t * t, arc = Math.sin(t * Math.PI) * -8;
        var x = p.x + (p.tx - p.x) * ex, y = p.y + (p.ty - p.y) * ey + arc;   // sideways first, then down beside her: never across her face
        if (t < 1) { var gi = gems[(p.v || 0) % 3]; if (gi && ready(gi)) { var sz = 6.4 * (1 - 0.4 * t); g.drawImage(gi.img, x - sz / 2, y - sz / 2, sz, sz * gi.h / gi.w); } else star(g, x, y, 2.4, '#ffd25a'); }
        else if (a < 34) { var rr3 = 3 * (1 - (a - 22) / 12) + 0.3, sx3 = p.tx + ((p.k % 11) - 5), sy3 = p.ty - (a - 22) * 0.8; g.fillStyle = '#fff6c0'; g.fillRect(sx3 - rr3, sy3 - 0.4, rr3 * 2, 0.8); g.fillRect(sx3 - 0.4, sy3 - rr3, 0.8, rr3 * 2); } });
      if (confetti.length) { var W = sim.W * CELL, H = sim.H * CELL; confetti.forEach(function (c) { var a = (s - c.s) / 60; if (a > 3) return; var x = c.x * W + c.vx * a * 40, y = H * 0.32 + c.vy * a * 70 + a * a * 60; g.save(); g.translate(x, y); g.rotate(c.r + a * 4); g.fillStyle = c.c; g.fillRect(-2.2, -1.2, 4.4, 2.4); g.restore(); }); }
    }
    inst.drawWorld = function (g, ox, oy, scale) {
      if (!sim) return; ox = num(ox, 0); oy = num(oy, 0); scale = num(scale, 1);
      g.save(); g.translate(ox, oy); g.scale(scale, scale);
      try {
        // the static layer (backdrop, room walls, decor, shadows, masonry) is cached at device resolution per floor
        var t0 = g.getTransform ? g.getTransform() : { a: scale }, k0 = Math.max(1, Math.min(6, Math.abs(t0.a))), Wp0 = sim.W * CELL, Hp0 = sim.H * CELL;
        if (typeof document !== 'undefined') {
          var cw0 = Math.ceil(Wp0 * k0), ch0 = Math.ceil(Hp0 * k0), skey = (sim.level.id || '') + ':' + k0 + ':' + artStamp();
          if (!stat) stat = document.createElement('canvas');
          if (stat.width !== cw0 || stat.height !== ch0 || stat.key !== skey || stat.sim !== sim.B) { stat.width = cw0; stat.height = ch0; var sg = stat.getContext('2d'); sg.setTransform(k0, 0, 0, k0, 0, 0); drawBackdrop(sg); wallShadow(sg); drawWalls(sg); stat.key = skey; stat.sim = sim.B; }
          g.drawImage(stat, 0, 0, cw0, ch0, 0, 0, cw0 / k0, ch0 / k0);
        } else { drawBackdrop(g); drawWalls(g); }
        // materials through a cache at device resolution (redrawn only when a cell changed)
        var t = g.getTransform ? g.getTransform() : { a: scale }, k = Math.max(1, Math.min(6, Math.abs(t.a))), Wp = sim.W * CELL, Hp = sim.H * CELL;
        var cw = Math.ceil(Wp * k), ch = Math.ceil(Hp * k);
        if (typeof document !== 'undefined') {
          if (!cache) cache = document.createElement('canvas');
          if (cache.width !== cw || cache.height !== ch) { cache.width = cw; cache.height = ch; cacheKey = ''; }
          var key = matKey() + ':' + k;
          if (key !== cacheKey) { var cg = cache.getContext('2d'); cg.setTransform(1, 0, 0, 1, 0, 0); cg.clearRect(0, 0, cw + 2, ch + 2); cg.setTransform(k, 0, 0, k, 0, 0); drawMaterials(cg, k); cacheKey = key; }
          g.drawImage(cache, 0, 0, cw, ch, 0, 0, cw / k, ch / k);
        } else drawMaterials(g, 1);
        sim.pins.forEach(function (p) { if (p.state !== 'out') drawPin(g, p); });
        drawActors(g); wade(g); drawFx(g);
        if (options.drawExtra) safe(options.drawExtra, g, inst);
        var hand = bot && bot.hand ? { pin: bot.hand.pin, t: bot.hand.t / params.botHandMs } : (inst.hint() != null ? { pin: inst.hint(), t: 1, loop: true } : null);
        if (hand && options.hand !== false) {
          var r = inst.pinRect(hand.pin); if (r) { var px = r.axis === 'h' ? (sim.pinById(hand.pin).out === 'left' ? r.x + 8 : r.x + r.w - 8) : r.x + r.w / 2, py = r.axis === 'h' ? r.y + r.h / 2 : (sim.pinById(hand.pin).out === 'up' ? r.y + 8 : r.y + r.h - 8);
            var e = Math.min(1, hand.t), sx = px + 46, sy2 = py + 70, ee = e < 1 ? 1 - Math.pow(1 - e, 3) : 1;
            var cyc = hand.loop ? (sim.step % 60) / 60 : e, press = hand.loop ? cyc > 0.6 && cyc < 0.85 : e > 0.8;
            var hx = hand.loop ? px + 4 : sx + (px + 4 - sx) * ee, hy = hand.loop ? py + 6 + (press ? 0 : 3) : sy2 + (py + 6 - sy2) * ee;
            if (press) { g.strokeStyle = 'rgba(255,255,255,0.85)'; g.lineWidth = 1.6; g.beginPath(); g.arc(px, py, 7 + (hand.loop ? (cyc - 0.6) * 30 : (e - 0.8) * 40), 0, 6.283); g.stroke(); }
            drawHand(g, hx, hy, 0.62, press); }
        }
      } catch (err) { if (root.console) console.error('[pin-rescue] draw', err); }
      g.restore();
    };
    // a small HUD at CSS px: treasure meter (left) and retry button (right). view = {w, h}; returns nothing
    inst.layout = function (view) { view = view || { w: 360, h: 640 }; var u = Math.max(1, Math.min(1.4, view.w / 400)); return { meter: { x: 10, y: 10, w: 170 * u, h: 40 * u }, retry: { x: view.w - 10 - 40 * u, y: 10, w: 40 * u, h: 40 * u }, u: u }; };
    inst.uiRects = function (view) { var l = inst.layout(view); return [Object.assign({ name: 'meter' }, l.meter), Object.assign({ name: 'retry' }, l.retry)]; };
    inst.drawUI = function (g, view, o) {
      if (!sim) return; o = o || {}; var l = inst.layout(view), A = art, u = l.u, m = l.meter;
      try {
        g.save(); g.fillStyle = 'rgba(40,22,48,0.78)'; rr(g, m.x, m.y, m.w, m.h, m.h / 2); g.fill(); g.strokeStyle = '#ffd25a'; g.lineWidth = 2; g.stroke();
        var ch = A && A.props && A.props.chest; if (ready(ch)) { var cs = m.h * 1.25; g.drawImage(ch.img, m.x - 4, m.y + m.h / 2 - cs * 0.55, cs * ch.w / ch.h, cs); }
        var bx = m.x + m.h * 1.25, bw = m.w - m.h * 1.25 - 16, by = m.y + m.h * 0.58, f = Math.min(1, sim.collected / sim.need);
        g.fillStyle = '#20122a'; rr(g, bx, by, bw, 8 * u, 4 * u); g.fill();
        if (f > 0) { var gg = g.createLinearGradient(0, by, 0, by + 10 * u); gg.addColorStop(0, '#ffe07a'); gg.addColorStop(1, '#ff9a22'); g.fillStyle = gg; rr(g, bx, by, Math.max(8 * u, bw * f), 8 * u, 4 * u); g.fill(); }
        g.fillStyle = '#fff6dc'; g.font = '700 ' + Math.round(11 * u) + 'px system-ui, sans-serif'; g.textAlign = 'right'; g.textBaseline = 'alphabetic'; g.fillText(sim.collected + ' / ' + sim.need, bx + bw, by - 3 * u);
        var r = l.retry; g.fillStyle = 'rgba(40,22,48,0.78)'; g.beginPath(); g.arc(r.x + r.w / 2, r.y + r.h / 2, r.w / 2, 0, 6.283); g.fill(); g.strokeStyle = '#ffd25a'; g.stroke();
        g.strokeStyle = '#fff6dc'; g.lineWidth = 3 * u; g.lineCap = 'round'; g.beginPath(); g.arc(r.x + r.w / 2, r.y + r.h / 2, r.w * 0.24, -0.4, 4.4); g.stroke();
        var ax = r.x + r.w / 2 + Math.cos(-0.4) * r.w * 0.24, ay = r.y + r.h / 2 + Math.sin(-0.4) * r.w * 0.24; g.fillStyle = '#fff6dc'; g.beginPath(); g.moveTo(ax + 5 * u, ay - 1 * u); g.lineTo(ax - 3 * u, ay - 5 * u); g.lineTo(ax - 1 * u, ay + 4 * u); g.closePath(); g.fill();
        g.restore();
      } catch (e) { if (root.console) console.error('[pin-rescue] drawUI', e); }
    };
    inst.tapUI = function (x, y, view) { var r = inst.layout(view).retry; if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) { inst.retry('player'); return 'retry'; } return null; };
    inst.art = function () { return art; };
    if (options.level) inst.load(options.level);
    return inst;
  }

  var api = { version: VERSION, CELL: CELL, GW: GW, GH: GH, STEP: STEP, HERO: { w: HERO_W, h: HERO_H }, FOE: { w: FOE_W, h: FOE_H },
    MATERIALS: BUILTIN, DEFAULTS: DEFAULTS, create: create, simulate: simulate, solve: solve, check: check, orderFor: orderFor,
    loadArt: loadArt, drawHand: drawHand, Sim: Sim, materials: matTable };
  root.GameDNA_PinRescue = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
