/* GameDNA_SquishMerge 1.0.0: soft-body merge mini-game (one global, no dependencies, ASCII only).
 *
 * The soft body: every creature is a closed ring of points held together by three position constraints per fixed step
 * (1 / 120 s): edge length (distance), enclosed area (pressure) and a pull toward its rotated rest shape (softness).
 * Points collide with the other rings' edges and with the vessel, a convex bowl given as half-planes, so nothing can
 * tunnel through a wall. Rules on top: drop a creature, two of the same kind that touch merge into the next kind at
 * the contact point, the round ends when the pile stays above the tide line (or when the round clock runs out).
 * Everything that changes the result happens inside step(): the same seed and inputs give the same game at any frame
 * pacing. API: module/README.md.
 */
(function (root) {
  'use strict';
  var VERSION = '1.0.0';
  var HZ = 120, H = 1 / HZ, STEP_US = 8333;      // fixed step; update() counts whole microseconds
  var RHO = 4;                                    // collision skin of a ring point (world px)
  var ITER = 3, GRIP = 0.7, DEAD = 0.25, REST = 0.02;

  // Own sine and cosine (plain arithmetic only): engines differ in the last bit of Math.sin / Math.cos / Math.atan2, and a
  // last bit is enough to make two machines disagree after a minute. The simulation uses only + - * / and Math.sqrt.
  var PI = 3.141592653589793;
  function dsin(x) { x = x - 2 * PI * Math.round(x / (2 * PI)); if (x > PI / 2) x = PI - x; else if (x < -PI / 2) x = -PI - x; var x2 = x * x, t = x, s = x, k; for (k = 1; k <= 10; k++) { t = -t * x2 / ((2 * k) * (2 * k + 1)); s += t; } return s; }
  function dcos(x) { return dsin(x + PI / 2); }

  // ---------- content (plain data) ----------
  // Tiers, smallest first. r = rest radius (world px), soft = softness multiplier (1 = the preset as is; bigger = wobblier),
  // spine = the share of r no rim point may come closer to the centre than (default 0.45; small kinds more, so they are never slivers),
  // score = points when it is MADE by a merge, drop = weight in the dropper's bag (0 = never dropped), look = how it is drawn.
  var TIERS = [
    { id: 'pip',      name: 'Pip',        r: 16, soft: 0.4,  spine: 0.62, score: 0, drop: 5, color: '#59e0e6', deep: '#1c8fa6', glow: '#b8fbff', look: 'tuft' },
    { id: 'dewlet',   name: 'Dewlet',     r: 22, soft: 0.55, spine: 0.58, score: 4, drop: 4, color: '#7af0b0', deep: '#249a72', glow: '#d2ffe6', look: 'lure' },
    { id: 'budkin',   name: 'Budkin',     r: 29, soft: 0.75, spine: 0.52, score: 10, drop: 3, color: '#ff9fc2', deep: '#c24d86', glow: '#ffe0ee', look: 'freckles' },
    { id: 'puffnub',  name: 'Puffnub',    r: 37, soft: 1.0,  score: 24,   drop: 2, color: '#ffd76a', deep: '#cf8a2a', glow: '#fff3c4', look: 'nubs' },
    { id: 'glowpot',  name: 'Glowpot',    r: 46, soft: 1.0,  score: 56,   drop: 1, color: '#ff9a5c', deep: '#c4532f', glow: '#ffe2b8', look: 'belly' },
    { id: 'frillow',  name: 'Frillow',    r: 57, soft: 1.1,  score: 130,  drop: 0, color: '#c79bff', deep: '#7650c8', glow: '#eedcff', look: 'frill' },
    { id: 'starmop',  name: 'Starmop',    r: 69, soft: 1.15, score: 300,  drop: 0, color: '#58d4c0', deep: '#1f7f86', glow: '#c9fff2', look: 'stars' },
    { id: 'moonbel',  name: 'Moonbel',    r: 82, soft: 1.2,  score: 700,  drop: 0, color: '#a8c8ff', deep: '#4a6fcf', glow: '#eaf2ff', look: 'rings' },
    { id: 'deepking', name: 'Deep King',  r: 96, soft: 1.25, score: 1600, drop: 0, color: '#6f7cf2', deep: '#2b2f96', glow: '#ffe9a6', look: 'crown' }
  ];
  // The vessel: a convex bowl. wall = the inside outline from the top of the left wall, down, round the bottom and up to
  // the top of the right wall (the top is open). line = the tide line; dropY = where the dropper holds a creature.
  function bowl(cx, top, midY, bottomY, halfTop, halfMid, n) {
    var pts = [[cx - halfTop, top]], i;
    for (i = 0; i <= n; i++) { var a = PI - PI * i / n; pts.push([Math.round((cx + halfMid * dcos(a)) * 10) / 10, Math.round((midY + (bottomY - midY) * dsin(a)) * 10) / 10]); }
    pts.push([cx + halfTop, top]);
    return pts;
  }
  var VESSEL = { id: 'bell', name: 'The Glass Bell', w: 360, h: 640, wall: bowl(180, 96, 420, 606, 140, 150, 26), line: 228, dropY: 158, swirl: [180, 430] };
  // Softness presets. shape = pull toward the rest shape (0..1 per iteration), pressure = area restore, edge = edge length
  // restore, bend = how hard the rim stays a smooth curve, friction = grip on contact, damp = velocity kept per step, grow = seconds a merged creature takes to swell.
  var SOFTNESS = {
    firm:  { name: 'Firm',  shape: 0.42, pressure: 0.60, edge: 0.80, bend: 0.5, friction: 0.30, damp: 0.994, note: 'Round and bouncy: they roll off each other.' },
    soft:  { name: 'Soft',  shape: 0.12, pressure: 0.60, edge: 0.60, bend: 0.35, friction: 0.45, damp: 0.990, note: 'They squash, bulge and settle into gaps.' },
    runny: { name: 'Runny', shape: 0.014, pressure: 0.55, edge: 0.45, bend: 0.12, friction: 0.12, damp: 0.985, note: 'They slump flat and ooze into every corner.' }
  };
  var PARAMS = { gravity: 1500, maxSpeed: 3.6, cooldown: 0.5, overSec: 2.2, roundSec: 80, stirs: 2, stirSec: 0.7, aimSpeed: 460, growSec: 0.22, bagTiers: 5, startDelay: 0.4 };

  // ---------- helpers ----------
  function rng(seed) { var a = (seed >>> 0) || 1; return function () { a = (a + 0x6D2B79F5) >>> 0; var t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  function num(v, d) { return v == null || v === '' || isNaN(+v) ? d : +v; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function merge(a, b) { var o = {}, k; for (k in a) o[k] = a[k]; if (b) for (k in b) if (b[k] != null) o[k] = b[k]; return o; }

  // A convex outline -> half-planes with inward normals. Returns {planes, problems}.
  function compileVessel(v) {
    var w = v.wall, planes = [], problems = [], i, cx = 0, cy = 0;
    if (!w || w.length < 4) return { planes: [], problems: ['vessel.wall needs at least 4 points'] };
    for (i = 0; i < w.length; i++) { cx += w[i][0]; cy += w[i][1]; } cx /= w.length; cy /= w.length;
    for (i = 0; i + 1 < w.length; i++) {
      var ax = w[i][0], ay = w[i][1], bx = w[i + 1][0], by = w[i + 1][1], dx = bx - ax, dy = by - ay, L = Math.sqrt(dx * dx + dy * dy);
      if (L < 1e-6) { problems.push('vessel.wall has a zero-length edge at ' + i); continue; }
      var nx = -dy / L, ny = dx / L; if ((cx - ax) * nx + (cy - ay) * ny < 0) { nx = -nx; ny = -ny; }
      planes.push({ ax: ax, ay: ay, bx: bx, by: by, nx: nx, ny: ny });
    }
    for (i = 0; i < planes.length; i++) for (var j = 0; j < w.length; j++) {   // convex: every wall point is on the inside of every plane
      var p = planes[i]; if ((w[j][0] - p.ax) * p.nx + (w[j][1] - p.ay) * p.ny < -0.01) { problems.push('vessel.wall is not convex (point ' + j + ' is outside edge ' + i + ')'); i = planes.length; break; }
    }
    if (!(v.line > w[0][1]) || !(v.line > w[w.length - 1][1])) problems.push('vessel.line must be below the top of both walls');
    if (!(v.dropY < v.line)) problems.push('vessel.dropY must be above the tide line');
    return { planes: planes, problems: problems };
  }
  // the horizontal span inside the vessel at height y for a circle of radius r (null when it does not fit)
  function spanAt(planes, y, r) {
    var lo = -1e9, hi = 1e9;
    for (var i = 0; i < planes.length; i++) { var p = planes[i], c = r - (y - p.ay) * p.ny + p.ax * p.nx;   // x * nx >= c
      if (Math.abs(p.nx) < 1e-9) { if ((y - p.ay) * p.ny < r) return null; continue; }
      if (p.nx > 0) lo = Math.max(lo, c / p.nx); else hi = Math.min(hi, c / p.nx); }
    return lo <= hi ? [lo, hi] : null;
  }
  // the lowest y a circle of radius r centred at x can reach
  function floorAt(planes, x, r) {
    var best = 1e9;
    for (var i = 0; i < planes.length; i++) { var p = planes[i]; if (p.ny >= -1e-9) continue;   // y * ny >= c -> y <= c / ny
      var c = r - (x - p.ax) * p.nx + p.ay * p.ny; best = Math.min(best, c / p.ny); }
    return best;
  }

  function checkContent(c) {
    c = c || {}; var tiers = c.tiers || TIERS, vessel = c.vessel || VESSEL, presets = c.presets || SOFTNESS, problems = [], i, ids = {};
    if (!tiers.length || tiers.length < 3) problems.push('at least 3 tiers');
    var drops = 0;
    for (i = 0; i < tiers.length; i++) { var t = tiers[i] || {};
      if (!t.id || ids[t.id]) problems.push('tier ' + i + ': missing or repeated id'); ids[t.id] = 1;
      if (!(t.r >= 8 && t.r <= 110)) problems.push('tier ' + t.id + ': r must be 8..110');
      if (i && !(t.r > tiers[i - 1].r)) problems.push('tier ' + t.id + ': r must grow with the tier');
      if (i && !(t.score > tiers[i - 1].score)) problems.push('tier ' + t.id + ': score must grow with the tier');
      if (!(num(t.soft, 1) >= 0.3 && num(t.soft, 1) <= 2)) problems.push('tier ' + t.id + ': soft must be 0.3..2');
      if (t.spine != null && !(t.spine >= 0.3 && t.spine <= 0.8)) problems.push('tier ' + t.id + ': spine must be 0.3..0.8');
      if (!/^#[0-9a-fA-F]{6}$/.test(t.color || '')) problems.push('tier ' + t.id + ': color must be #rrggbb');
      if (t.drop > 0) drops++; }
    if (!drops) problems.push('no tier has a drop weight');
    var cv = compileVessel(vessel); problems = problems.concat(cv.problems);
    if (!cv.problems.length) { var big = tiers[tiers.length - 1], sp = spanAt(cv.planes, vessel.line + (big ? big.r : 0), big ? big.r : 0);
      if (!sp) problems.push('the biggest tier does not fit under the tide line');
      for (i = 0; i < tiers.length; i++) if (tiers[i].drop > 0 && !spanAt(cv.planes, vessel.dropY, tiers[i].r)) problems.push('tier ' + tiers[i].id + ' does not fit at dropY'); }
    for (var k in presets) { var s = presets[k];
      if (!(s.shape > 0 && s.shape <= 0.6)) problems.push('preset ' + k + ': shape must be in (0, 0.6]');
      if (!(s.pressure > 0 && s.pressure <= 0.9)) problems.push('preset ' + k + ': pressure must be in (0, 0.9]');
      if (!(s.edge > 0 && s.edge <= 1)) problems.push('preset ' + k + ': edge must be in (0, 1]');
      if (s.bend != null && !(s.bend >= 0 && s.bend <= 0.8)) problems.push('preset ' + k + ': bend must be 0..0.8');
      if (!(s.damp > 0.9 && s.damp <= 1)) problems.push('preset ' + k + ': damp must be in (0.9, 1]');
      if (!(s.friction >= 0 && s.friction <= 1)) problems.push('preset ' + k + ': friction must be 0..1'); }
    if (c.specials) for (i = 0; i < c.specials.length; i++) { var sdef = c.specials[i];
      if (!sdef.id || ids[sdef.id]) problems.push('special ' + i + ': missing or repeated id'); ids[sdef.id] = 1;
      if (!(sdef.r >= 8 && sdef.r <= 60)) problems.push('special ' + sdef.id + ': r must be 8..60');
      if (!(sdef.drop > 0)) problems.push('special ' + sdef.id + ': needs a drop weight'); }
    return { ok: !problems.length, problems: problems };
  }

  // ---------- instance ----------
  function create(opts) {
    opts = opts || {};
    var P = merge(PARAMS, opts.params), tiers = (opts.tiers || TIERS).slice(), specials = (opts.specials || []).slice(), vessel = opts.vessel || VESSEL;
    var presets = opts.presets || SOFTNESS, softName = presets[opts.softness] ? opts.softness : (typeof opts.softness === 'string' ? 'soft' : 'soft');
    var soft = typeof opts.softness === 'object' && opts.softness ? merge(SOFTNESS.soft, opts.softness) : presets[softName];
    var cv = compileVessel(vessel), planes = cv.planes, onEvent = typeof opts.onEvent === 'function' ? opts.onEvent : null;
    var rand = rng(num(opts.seed, 7)), stats = { cbErrors: 0, drawErrors: 0, steps: 0, nan: 0 };
    var S = { frame: 0, accUs: 0, bodies: [], nextId: 1, score: 0, best: -1, drops: 0, merges: 0, chain: 0, chainFrame: -999, phase: 'ready', reason: null,
      aimX: vessel.w / 2, hold: null, next: null, cool: Math.round(P.startDelay * HZ), over: 0, stirs: P.stirs | 0, stirLeft: 0, stirDir: 1, fx: [], auto: opts.auto || false,
      autoT: null, autoWait: 0, queue: [], made: {}, popped: 0, lastDrop: -999, warn: false, timeLeft: P.roundSec > 0 ? Math.round(P.roundSec * HZ) : -1, seen: {} };
    var self;

    function emit(ev) { ev.frame = S.frame; if (onEvent) { try { onEvent(ev); } catch (e) { stats.cbErrors++; } } }
    function defOf(kind, idx) { return kind === 'tier' ? tiers[idx] : specials[idx]; }
    function pick() {   // the dropper's bag: tiers and specials by drop weight (tiers only from the first bagTiers until bigger ones were made)
      var bag = [], total = 0, i;
      for (i = 0; i < tiers.length; i++) { var w = num(tiers[i].drop, 0); if (w > 0 && (i < P.bagTiers || tiers[i].always)) { bag.push(['tier', i, w]); total += w; } }
      if (S.drops >= 3) for (i = 0; i < specials.length; i++) { var ws = num(specials[i].drop, 0); if (ws > 0) { bag.push(['special', i, ws]); total += ws; } }
      if (!bag.length) return { kind: 'tier', idx: 0 };
      var r = rand() * total; for (i = 0; i < bag.length; i++) { r -= bag[i][2]; if (r < 0) return { kind: bag[i][0], idx: bag[i][1] }; }
      return { kind: bag[0][0], idx: bag[0][1] };
    }
    function makeBody(kind, idx, x, y, sc) {
      var d = defOf(kind, idx), r = d.r, n = clamp(Math.round(2 * PI * r / 7.5), 12, 28), b, i;
      b = { id: S.nextId++, kind: kind, idx: idx, def: d, n: n, r: r, sc: sc == null ? 1 : sc, px: new Float64Array(n), py: new Float64Array(n), ox: new Float64Array(n), oy: new Float64Array(n),
        qx: new Float64Array(n), qy: new Float64Array(n), ct: new Uint8Array(n), nx: new Float64Array(n), ny: new Float64Array(n), vx: new Float64Array(n), vy: new Float64Array(n), cx: x, cy: y, R: r, mass: r * Math.sqrt(r), soft: num(d.soft, 1), born: S.frame, landed: false, landFrame: -1, dead: false, m: [sc == null ? 1 : sc, 0, 0, sc == null ? 1 : sc], spine: clamp(num(d.spine, 0.45), 0.3, 0.8), top: y - r, mergedAt: -999, still: 0, hx: x, hy: y };
      for (i = 0; i < n; i++) { var a = 2 * PI * i / n; b.qx[i] = dcos(a) * r; b.qy[i] = dsin(a) * r; b.px[i] = b.ox[i] = x + b.qx[i] * b.sc; b.py[i] = b.oy[i] = y + b.qy[i] * b.sc; }
      b.L0 = 2 * r * dsin(PI / n); b.A0 = 0.5 * n * r * r * dsin(2 * PI / n); b.h0 = r * (1 - dcos(2 * PI / n));
      return b;
    }
    function clampAim(x, r) { var sp = spanAt(planes, vessel.dropY, r + RHO); return sp ? clamp(x, sp[0], sp[1]) : vessel.w / 2; }
    function refill() { if (!S.next) S.next = pick(); S.hold = S.next; S.next = pick(); S.aimX = clampAim(S.aimX, defOf(S.hold.kind, S.hold.idx).r); emit({ kind: 'hold', what: S.hold.kind, id: defOf(S.hold.kind, S.hold.idx).id }); }

    // ---- one fixed step ----
    function centroid(b) { var x = 0, y = 0, n = b.n, i; for (i = 0; i < n; i++) { x += b.px[i]; y += b.py[i]; } b.cx = x / n; b.cy = y / n; }
    function solveBody(b) {
      var n = b.n, px = b.px, py = b.py, qx = b.qx, qy = b.qy, i, j, sc = b.sc, ks = clamp(soft.shape / b.soft, 0.01, 0.6), ke = soft.edge * 0.5, kp = soft.pressure;
      centroid(b);
      var a = 0, c = 0; for (i = 0; i < n; i++) { var rx = px[i] - b.cx, ry = py[i] - b.cy; a += qx[i] * rx + qy[i] * ry; c += qx[i] * ry - qy[i] * rx; }
      var hl = Math.sqrt(a * a + c * c), co = hl > 1e-12 ? a / hl : 1, si = hl > 1e-12 ? c / hl : 0;   // the best-fit rotation, without any trigonometry
      for (i = 0; i < n; i++) { var gx = b.cx + (co * qx[i] - si * qy[i]) * sc, gy = b.cy + (si * qx[i] + co * qy[i]) * sc; px[i] += (gx - px[i]) * ks; py[i] += (gy - py[i]) * ks; }
      // spine: no point comes closer to the centre than spine x r (0.45 by default), so a creature under a heavy pile is squashed, never crushed flat
      var rmin = b.spine * b.r * sc; for (i = 0; i < n; i++) { var sx = px[i] - b.cx, sy = py[i] - b.cy, sd = Math.sqrt(sx * sx + sy * sy); if (sd < rmin) { if (sd < 1e-6) { sx = co * qx[i] - si * qy[i]; sy = si * qx[i] + co * qy[i]; sd = b.r; } px[i] = b.cx + sx / sd * rmin; py[i] = b.cy + sy / sd * rmin; } }
      var L = b.L0 * sc;
      for (i = 0; i < n; i++) { j = i + 1 === n ? 0 : i + 1; var dx = px[j] - px[i], dy = py[j] - py[i], d = Math.sqrt(dx * dx + dy * dy); if (d < 1e-9) continue; var f = (d - L) / d * ke; px[i] += dx * f; py[i] += dy * f; px[j] -= dx * f; py[j] -= dy * f; }
      // bend: every point is pulled toward where its two neighbours say the rim should be (keeps the outline a smooth curve)
      var kb = clamp(soft.bend == null ? 0.25 : soft.bend, 0, 0.8), h0 = b.h0 * sc;
      if (kb > 0) for (i = 0; i < n; i++) { var pi = i === 0 ? n - 1 : i - 1; j = i + 1 === n ? 0 : i + 1; var bx = px[j] - px[pi], by = py[j] - py[pi], bl = Math.sqrt(bx * bx + by * by) || 1;
        var mx = (px[pi] + px[j]) * 0.5, my = (py[pi] + py[j]) * 0.5, wx = px[i] - mx, wy = py[i] - my, sag = (wx * by - wy * bx) / bl, wl = Math.sqrt(wx * wx + wy * wy), ux, uy;
        if (sag > 0.05 && wl > 1e-9) { ux = wx / wl * (h0 - wl); uy = wy / wl * (h0 - wl); }   // along the line from the neighbours' middle to the point: no torque, so a deformed body never starts to roll by itself
        else { ux = mx + by / bl * h0 - px[i]; uy = my - bx / bl * h0 - py[i]; }           // the rim is dented inward: push it back out
        ux *= kb; uy *= kb;
        px[i] += ux * 0.5; py[i] += uy * 0.5; px[pi] -= ux * 0.25; py[pi] -= uy * 0.25; px[j] -= ux * 0.25; py[j] -= uy * 0.25; }
      var A = 0, per = 0; for (i = 0; i < n; i++) { j = i + 1 === n ? 0 : i + 1; A += px[i] * py[j] - px[j] * py[i]; var ex = px[j] - px[i], ey = py[j] - py[i]; per += Math.sqrt(ex * ex + ey * ey); }
      A *= 0.5;
      // pressure: move every point along the gradient of the area (it sums to zero, so the body gains no momentum)
      var gxs = b._nx || (b._nx = new Float64Array(n)), gys = b._ny || (b._ny = new Float64Array(n)), g2 = 0;
      for (i = 0; i < n; i++) { var p = i === 0 ? n - 1 : i - 1; j = i + 1 === n ? 0 : i + 1; gxs[i] = 0.5 * (py[j] - py[p]); gys[i] = -0.5 * (px[j] - px[p]); g2 += gxs[i] * gxs[i] + gys[i] * gys[i]; }
      var lam = kp * (b.A0 * sc * sc - A) / (g2 + 1e-9), cap = 2.5 / (0.5 * per / n + 1e-9); lam = clamp(lam, -cap, cap);
      for (i = 0; i < n; i++) { px[i] += gxs[i] * lam; py[i] += gys[i] * lam; }
    }
    var contact = { n: 0, x: 0, y: 0 };
    function pointsVs(A, B) {   // ring points of A against the edges of B
      var n = A.n, m = B.n, bx = B.px, by = B.py, lim = (B.R + RHO) * (B.R + RHO), hit = 0, i, j, k;
      var pm = A.mass / n, em = B.mass / m, wP = em / (pm + em), wE = pm / (pm + em);
      for (i = 0; i < n; i++) {
        var x = A.px[i], y = A.py[i], ddx = x - B.cx, ddy = y - B.cy; if (ddx * ddx + ddy * ddy > lim) continue;
        var inside = false, best = 1e18, qx = 0, qy = 0, bj = 0, bt = 0;
        for (j = 0, k = m - 1; j < m; k = j++) {
          var x1 = bx[k], y1 = by[k], x2 = bx[j], y2 = by[j];
          if ((y1 > y) !== (y2 > y) && x < (x2 - x1) * (y - y1) / (y2 - y1) + x1) inside = !inside;
          var ex = x2 - x1, ey = y2 - y1, t = ((x - x1) * ex + (y - y1) * ey) / (ex * ex + ey * ey + 1e-12); t = t < 0 ? 0 : t > 1 ? 1 : t;
          var cxp = x1 + ex * t, cyp = y1 + ey * t, d2 = (x - cxp) * (x - cxp) + (y - cyp) * (y - cyp);
          if (d2 < best) { best = d2; qx = cxp; qy = cyp; bj = k; bt = t; }
        }
        var d = Math.sqrt(best); if (!inside && d >= RHO) continue;
        var nx, ny;
        if (d > 1e-6) { nx = (x - qx) / d; ny = (y - qy) / d; if (inside) { nx = -nx; ny = -ny; } }
        else { nx = qx - B.cx; ny = qy - B.cy; var nl = Math.sqrt(nx * nx + ny * ny) || 1; nx /= nl; ny /= nl; }
        var depth = inside ? d + RHO : RHO - d, cxm = nx * depth, cym = ny * depth, j2 = bj + 1 === m ? 0 : bj + 1;
        A.px[i] += cxm * wP; A.py[i] += cym * wP; A.ct[i] = 1; A.nx[i] = nx; A.ny[i] = ny; B.ct[bj] = 1; B.nx[bj] = nx; B.ny[bj] = ny; B.ct[j2] = 1; B.nx[j2] = nx; B.ny[j2] = ny;
        bx[bj] -= cxm * wE * (1 - bt); by[bj] -= cym * wE * (1 - bt); bx[j2] -= cxm * wE * bt; by[j2] -= cym * wE * bt;
        hit++; contact.n++; contact.x += qx; contact.y += qy;
      }
      return hit;
    }
    function collide(A, B, touching) {
      var dx = B.cx - A.cx, dy = B.cy - A.cy, rr = A.R + B.R + RHO; if (dx * dx + dy * dy > rr * rr) return;
      contact.n = 0; contact.x = 0; contact.y = 0;
      var h = pointsVs(A, B) + pointsVs(B, A);
      // core guard: two bodies can never sink deep into each other
      var d = Math.sqrt(dx * dx + dy * dy), min = 0.6 * (A.r * A.sc + B.r * B.sc);
      if (d < min) { var ux = d > 1e-6 ? dx / d : 0, uy = d > 1e-6 ? dy / d : 1, push = (min - d), wa = B.mass / (A.mass + B.mass), wb = 1 - wa, i;
        for (i = 0; i < A.n; i++) { A.px[i] -= ux * push * wa; A.py[i] -= uy * push * wa; } for (i = 0; i < B.n; i++) { B.px[i] += ux * push * wb; B.py[i] += uy * push * wb; }
        h++; contact.n++; contact.x += (A.cx + B.cx) / 2; contact.y += (A.cy + B.cy) / 2; }
      if (h) touching.push([A, B, contact.x / contact.n, contact.y / contact.n]);
    }
    function walls(b) {
      var n = b.n, px = b.px, py = b.py, i, k, hit = false;
      for (i = 0; i < n; i++) for (k = 0; k < planes.length; k++) { var p = planes[k], d = (px[i] - p.ax) * p.nx + (py[i] - p.ay) * p.ny - RHO;
        if (d < 0) {
          px[i] -= p.nx * d; py[i] -= p.ny * d; b.ct[i] = 1; b.nx[i] = p.nx; b.ny[i] = p.ny; hit = true; } }
      return hit;
    }
    function land(b) { if (b.landed) return; b.landed = true; b.landFrame = S.frame; emit({ kind: 'land', id: b.id, what: b.kind, tier: b.kind === 'tier' ? b.idx : -1, def: b.def.id, x: b.cx, y: b.cy });
      if (b.kind === 'special' && typeof b.def.onLand === 'function') { try { b.def.onLand(self, info(b)); } catch (e) { stats.cbErrors++; } } }
    function info(b) { return { id: b.id, kind: b.kind, tier: b.kind === 'tier' ? b.idx : -1, def: b.def.id, x: b.cx, y: b.cy, r: b.r * b.sc, top: b.top, landed: b.landed, age: S.frame - b.born }; }
    function addFx(o) { o.t = 0;
      if (o.kind === 'merge' && o.pts > 0) for (var i = S.fx.length - 1; i >= 0; i--) { var e = S.fx[i];   // score pops close in time and place join into one (never two texts on top of each other)
        if (e.kind === 'merge' && e.pts > 0 && e.t < HZ * 0.95 && Math.abs(e.x - o.x) < 150 && Math.abs(e.y - o.y) < 100) { e.pts += o.pts; e.chain = Math.max(e.chain, o.chain); if (o.target != null) e.target = o.target; e.t = Math.min(e.t, Math.round(HZ * 0.14)); o.pts = 0; break; } }
      S.fx.push(o); if (S.fx.length > 120) S.fx.shift(); }
    function doMerge(A, B, x, y) {
      if (A.dead || B.dead || A.kind !== 'tier' || B.kind !== 'tier' || A.idx !== B.idx) return;
      var k = A.idx, made = [], i;
      A.dead = B.dead = true;
      // what the two looked like, so the screen can show them being drawn into the new one (drawing only)
      [A, B].forEach(function (g) { S.fx.push({ kind: 'gone', t: 0, n: g.n, xs: Array.prototype.slice.call(g.px), ys: Array.prototype.slice.call(g.py), def: g.def, cx: g.cx, cy: g.cy, m: g.m.slice(), r: g.r, id: g.id, tx: x, ty: y }); });
      if (S.frame - S.chainFrame < HZ * 1.2) S.chain++; else S.chain = 1; S.chainFrame = S.frame;
      if (k + 1 < tiers.length) {
        // the new one starts as small as the free room at the contact point (0.3..0.62 of its size) and swells: neighbours are eased aside, never thrown
        var d = tiers[k + 1], room = 1e9, j, q, nb;
        for (i = 0; i < S.bodies.length; i++) { q = S.bodies[i]; if (q === A || q === B || q.dead) continue; var qdx = q.cx - x, qdy = q.cy - y; if (qdx * qdx + qdy * qdy > (q.R + d.r) * (q.R + d.r)) continue;
          for (j = 0; j < q.n; j++) { var pdx = q.px[j] - x, pdy = q.py[j] - y, pd = Math.sqrt(pdx * pdx + pdy * pdy) - RHO; if (pd < room) room = pd; } }
        for (i = 0; i < planes.length; i++) { var wp = planes[i], wd = (x - wp.ax) * wp.nx + (y - wp.ay) * wp.ny - RHO; if (wd < room) room = wd; }
        var sc0 = clamp(room / d.r, 0.3, 0.62), sp = spanAt(planes, y, d.r * sc0 + RHO);
        if (sp) x = clamp(x, sp[0], sp[1]); y = Math.min(y, floorAt(planes, x, d.r * sc0 + RHO));
        nb = makeBody('tier', k + 1, x, y, sc0); nb.landed = true; nb.landFrame = S.frame; nb.mergedAt = S.frame;
        var vx = 0, vy = 0; for (i = 0; i < A.n; i++) { vx += A.px[i] - A.ox[i]; vy += A.py[i] - A.oy[i]; } for (i = 0; i < B.n; i++) { vx += B.px[i] - B.ox[i]; vy += B.py[i] - B.oy[i]; }
        vx /= (A.n + B.n); vy /= (A.n + B.n); for (i = 0; i < nb.n; i++) { nb.ox[i] = nb.px[i] - vx; nb.oy[i] = nb.py[i] - vy; }
        S.bodies.push(nb); made.push(nb);
        if (k + 1 > S.best) S.best = k + 1; S.made[d.id] = (S.made[d.id] || 0) + 1;
      }
      var pts = (k + 1 < tiers.length ? num(tiers[k + 1].score, 0) : num(tiers[k].score, 0) * 2) * Math.min(S.chain, 5);
      S.score += pts; S.merges++;
      for (i = 0; i < S.fx.length; i++) { var o2 = S.fx[i]; if (o2.kind === 'merge' && o2.t < HZ * 0.3 && Math.abs(o2.x - x) < 90 && Math.abs(o2.y - y) < 90) o2.quiet = true; }   // one ring per place: the newest
      addFx({ kind: 'merge', x: x, y: y, r: A.r, color: (tiers[k + 1] || tiers[k]).glow, pts: pts, chain: S.chain, target: made.length ? made[0].id : null });
      emit({ kind: 'merge', a: { id: A.id, tier: k, x: A.cx, y: A.cy, r: A.R }, b: { id: B.id, tier: k, x: B.cx, y: B.cy, r: B.R }, made: made.map(function (m) { return { id: m.id, tier: m.idx, def: m.def.id, x: m.cx, y: m.cy }; }), tier: k + 1 < tiers.length ? k + 1 : -1,
        def: k + 1 < tiers.length ? tiers[k + 1].id : null, x: x, y: y, points: pts, chain: S.chain, score: S.score, target: made.length ? made[0].id : null });
    }
    function integrate(b) {
      var n = b.n, i, g = P.gravity * H * H, vm = P.maxSpeed, damp = soft.damp;
      for (i = 0; i < n; i++) { var vx = (b.px[i] - b.ox[i]) * damp, vy = (b.py[i] - b.oy[i]) * damp + g, v2 = vx * vx + vy * vy;
        if (v2 > vm * vm) { var s = vm / Math.sqrt(v2); vx *= s; vy *= s; }
        b.ox[i] = b.px[i]; b.oy[i] = b.py[i]; b.px[i] += vx; b.py[i] += vy; }
    }
    function finish(b) {
      var n = b.n, i, R = 0, top = 1e9, a = 0, bq = 0, c = 0, d = 0; centroid(b);
      var rmin = b.spine * b.r * b.sc, moved = false; for (i = 0; i < n; i++) { var sx = b.px[i] - b.cx, sy = b.py[i] - b.cy, sd = Math.sqrt(sx * sx + sy * sy); if (sd < rmin && sd > 1e-6) { b.px[i] = b.cx + sx / sd * rmin; b.py[i] = b.cy + sy / sd * rmin; moved = true; } }   // the spine once more, after the contacts
      if (moved) { walls(b); centroid(b); }   // and the vessel last of all: it always wins
      for (i = 0; i < n; i++) { var rx = b.px[i] - b.cx, ry = b.py[i] - b.cy, r2 = rx * rx + ry * ry; if (r2 > R) R = r2; if (b.py[i] < top) top = b.py[i];
        a += rx * b.qx[i]; bq += rx * b.qy[i]; c += ry * b.qx[i]; d += ry * b.qy[i]; if (rx !== rx) stats.nan++; }
      var k = 2 / (n * b.r * b.r); b.m[0] = a * k; b.m[1] = c * k; b.m[2] = bq * k; b.m[3] = d * k;   // best-fit affine map rest -> now (for the face and the marks)
      b.R = Math.sqrt(R); b.top = top - RHO;
      // rest: a landed body that barely moves stops (no shimmer in a settled pile)
      var cd = 1 - clamp(soft.friction, 0, 1) * GRIP;   // points in contact lose a share of their speed each step (grip): a pile settles instead of trembling
      for (i = 0; i < n; i++) if (b.ct[i]) { b.ct[i] = 0; var wx = b.px[i] - b.ox[i], wy = b.py[i] - b.oy[i], vn = wx * b.nx[i] + wy * b.ny[i], tx2 = wx - vn * b.nx[i], ty2 = wy - vn * b.ny[i];   // along the contact: grip; across it: almost dead (no buzz)
        b.ox[i] = b.px[i] - (tx2 * cd + b.nx[i] * vn * DEAD); b.oy[i] = b.py[i] - (ty2 * cd + b.ny[i] * vn * DEAD); }
      // a two-step average of each point's velocity: steady motion passes, a point that flips direction every step (buzz) cancels out
      if (b.landed) for (i = 0; i < n; i++) { var ux = b.px[i] - b.ox[i], uy = b.py[i] - b.oy[i]; b.ox[i] = b.px[i] - 0.5 * (ux + b.vx[i]); b.oy[i] = b.py[i] - 0.5 * (uy + b.vy[i]); b.vx[i] = ux; b.vy[i] = uy; }
      // a body whose centre has stopped lets its rim quiver die out fast
      if (b.landed) { var mvx = 0, mvy = 0; for (i = 0; i < n; i++) { mvx += b.px[i] - b.ox[i]; mvy += b.py[i] - b.oy[i]; } mvx /= n; mvy /= n;
        if (mvx * mvx + mvy * mvy < 0.012 * 0.012) for (i = 0; i < n; i++) { b.ox[i] = b.px[i] - (b.px[i] - b.ox[i]) * 0.8; b.oy[i] = b.py[i] - (b.py[i] - b.oy[i]) * 0.8; } }
      // sleep: a landed body whose centre has not moved a quarter pixel for 0.4 s holds no speed until something moves it
      if (b.landed && (S.frame - b.born) % 24 === 0) { var hx = b.cx - b.hx, hy = b.cy - b.hy; b.still = hx * hx + hy * hy < 0.0625 ? b.still + 1 : 0; b.hx = b.cx; b.hy = b.cy; }
      if (b.still >= 2) for (i = 0; i < n; i++) { b.ox[i] = b.px[i]; b.oy[i] = b.py[i]; }
      if (b.landed) { var e = 0; for (i = 0; i < n; i++) { var vx = b.px[i] - b.ox[i], vy = b.py[i] - b.oy[i]; e += vx * vx + vy * vy; }
        if (e / n < REST * REST) { b.calm = Math.min(60, (b.calm || 0) + 1); if (b.calm > 12) for (i = 0; i < n; i++) { b.ox[i] = b.px[i]; b.oy[i] = b.py[i]; } } else b.calm = 0; }
    }
    function autoplay() {
      if (S.phase !== 'play' || !S.hold) return;
      if (S.over > P.overSec * HZ * 0.45 && S.stirs > 0 && S.stirLeft <= 0) { stirNow('auto'); }
      if (S.cool > 0) { S.autoT = null; return; }
      var d = defOf(S.hold.kind, S.hold.idx), r = d.r;
      if (S.autoT == null) {
        if (S.auto === 'random') S.autoT = clampAim(vessel.w * rand(), r);
        else { var sp = spanAt(planes, vessel.dropY, r + RHO), best = -1e18, bx = S.aimX, x, i;
          for (x = sp[0]; x <= sp[1] + 0.01; x += 6) {
            var ly = floorAt(planes, x, r + RHO), sup = null;
            for (i = 0; i < S.bodies.length; i++) { var b = S.bodies[i], dx = x - b.cx, rr = b.R + r; if (Math.abs(dx) < rr) { var y = b.cy - Math.sqrt(rr * rr - dx * dx); if (y < ly) { ly = y; sup = b; } } }
            var sc = ly;   // lower is better
            if (sup && S.hold.kind === 'tier' && sup.kind === 'tier' && sup.idx === S.hold.idx) sc += 900 - Math.abs(x - sup.cx);
            else if (S.hold.kind === 'tier') { for (i = 0; i < S.bodies.length; i++) { var q = S.bodies[i]; if (q.kind === 'tier' && q.idx === S.hold.idx) { var ddx = x - q.cx, ddy = ly - q.cy; if (Math.sqrt(ddx * ddx + ddy * ddy) < q.R + r + 10) { sc += 420; break; } } }
              if (sup && sup.kind === 'tier' && sup.idx < S.hold.idx) sc -= 60; }
            if (ly - r < vessel.line + 8) sc -= 500;
            sc -= Math.abs(x - S.aimX) * 0.02;
            if (sc > best) { best = sc; bx = x; }
          }
          S.autoT = bx; }
        S.autoWait = Math.round(0.1 * HZ);
      }
      var stepX = P.aimSpeed * H;
      if (Math.abs(S.aimX - S.autoT) > stepX) S.aimX += S.aimX < S.autoT ? stepX : -stepX;
      else { S.aimX = S.autoT; if (S.autoWait-- <= 0) { dropNow('auto'); S.autoT = null; } }
    }
    function dropNow(how) {
      if (S.phase !== 'play' || !S.hold || S.cool > 0) return false;
      var d = defOf(S.hold.kind, S.hold.idx), x = clampAim(S.aimX, d.r), b = makeBody(S.hold.kind, S.hold.idx, x, vessel.dropY, 1);
      S.bodies.push(b); S.drops++; S.lastDrop = S.frame; S.cool = Math.round(P.cooldown * HZ); S.hold = null; S.seen[d.id] = (S.seen[d.id] || 0) + 1;
      emit({ kind: 'drop', id: b.id, what: b.kind, tier: b.kind === 'tier' ? b.idx : -1, def: d.id, x: x, y: vessel.dropY, how: how || 'player' });
      return true;
    }
    function stirNow(how) {
      if (S.phase !== 'play' || S.stirs <= 0 || S.stirLeft > 0) return false;
      S.stirs--; S.stirLeft = Math.round(P.stirSec * HZ); S.stirDir = -S.stirDir; addFx({ kind: 'stir', x: vessel.swirl[0], y: vessel.swirl[1], dir: S.stirDir });
      emit({ kind: 'stir', left: S.stirs, how: how || 'player' }); return true;
    }
    function end(reason) { if (S.phase === 'over') return; S.phase = 'over'; S.reason = reason; S.hold = null;
      emit({ kind: 'end', reason: reason, result: reason === 'time' ? 'win' : 'lose', score: S.score, best: S.best, bestId: S.best >= 0 ? tiers[S.best].id : null, drops: S.drops, merges: S.merges }); }

    function step() {
      var B = S.bodies, i, j, it, b;
      S.frame++; stats.steps++;
      // queued inputs land on a step boundary
      while (S.queue.length) { var q = S.queue.shift(); if (q[0] === 'aim') { if (S.hold) S.aimX = clampAim(q[1], defOf(S.hold.kind, S.hold.idx).r); else S.aimX = q[1]; } else if (q[0] === 'drop') dropNow('player'); else if (q[0] === 'stir') stirNow('player'); else if (q[0] === 'soft') setSoft(q[1]); }
      if (S.phase === 'ready') { S.phase = 'play'; emit({ kind: 'start', softness: softName, tiers: tiers.map(function (t) { return t.id; }), specials: specials.map(function (t) { return t.id; }) }); }
      if (S.phase === 'play') {
        if (S.cool > 0) S.cool--;
        if (!S.hold && S.cool <= Math.round(P.cooldown * HZ * 0.45)) refill();
        if (S.auto) autoplay();
        if (S.timeLeft > 0 && --S.timeLeft === 0) end('time');
      }
      // stir: a swirl round the bowl plus a lift, as a change of velocity
      if (S.stirLeft > 0) { S.stirLeft--; var k = dsin(PI * S.stirLeft / (P.stirSec * HZ)), sx = vessel.swirl[0], sy = vessel.swirl[1];
        for (i = 0; i < B.length; i++) { b = B[i]; var rx = b.cx - sx, ry = b.cy - sy, rl = Math.sqrt(rx * rx + ry * ry) || 1, ax = -ry / rl * S.stirDir * 0.2 * k, ay = rx / rl * S.stirDir * 0.2 * k - 0.13 * k;
          for (j = 0; j < b.n; j++) { b.ox[j] -= ax; b.oy[j] -= ay; } } }
      for (i = 0; i < B.length; i++) { b = B[i]; if (b.sc < 1) b.sc = Math.min(1, b.sc + (1 - 0.62) / (P.growSec * HZ)); integrate(b); }
      var touching = [];
      for (it = 0; it < ITER; it++) {
        for (i = 0; i < B.length; i++) solveBody(B[i]);
        for (i = 0; i < B.length; i++) { centroid(B[i]); }
        touching.length = 0;
        for (i = 0; i < B.length; i++) for (j = i + 1; j < B.length; j++) collide(B[i], B[j], touching);
        for (i = 0; i < B.length; i++) if (walls(B[i])) B[i]._wall = true;
      }
      for (i = 0; i < B.length; i++) { b = B[i]; finish(b); if (b._wall) { b._wall = false; if (!b.landed) land(b); } }
      for (i = 0; i < touching.length; i++) { var t = touching[i]; if (!t[0].landed && (t[1].landed || t[1].born !== t[0].born)) land(t[0]); if (!t[1].landed) land(t[1]); }
      for (i = 0; i < touching.length; i++) { var m = touching[i]; if (m[0].kind === 'tier' && m[1].kind === 'tier' && m[0].idx === m[1].idx && !m[0].dead && !m[1].dead && S.phase !== 'over') doMerge(m[0], m[1], m[2], m[3]); }
      if (B.some(function (x) { return x.dead; })) S.bodies = B = B.filter(function (x) { return !x.dead; });
      // the tide line
      var above = false; for (i = 0; i < B.length; i++) { b = B[i]; if (b.landed && S.frame - b.landFrame > HZ * 0.8 && b.top < vessel.line) { above = true; break; } }
      if (S.phase === 'play') { if (above) S.over++; else S.over = Math.max(0, S.over - 3);
        var w = S.over > HZ * 0.25; if (w !== S.warn) { S.warn = w; emit({ kind: 'warn', on: w }); }
        if (S.over >= P.overSec * HZ) end('overflow'); }
      for (i = S.fx.length - 1; i >= 0; i--) { if (++S.fx[i].t > HZ * 1.1) S.fx.splice(i, 1); }
    }
    function setSoft(name) { if (typeof name === 'object' && name) { soft = merge(soft, name); softName = 'custom'; } else if (presets[name]) { soft = presets[name]; softName = name; } emit({ kind: 'softness', softness: softName }); }

    self = {
      version: VERSION,
      update: function (dtMs) { dtMs = num(dtMs, 0); if (!(dtMs > 0)) return 0; S.accUs += Math.round(dtMs * 1000); var n = 0; while (S.accUs >= STEP_US && n < 24) { S.accUs -= STEP_US; step(); n++; } if (n === 24) S.accUs = 0; return n; },
      step: function (n) { n = n == null ? 1 : n; for (var i = 0; i < n; i++) step(); },
      aim: function (x) { S.queue.push(['aim', +x]); if (S.queue.length > 64) S.queue.splice(0, 32); }, drop: function () { S.queue.push(['drop']); }, stir: function () { S.queue.push(['stir']); },
      setSoftness: function (s) { S.queue.push(['soft', s]); }, softness: function () { return softName; }, softParams: function () { return merge(soft); },
      setAuto: function (a) { S.auto = a || false; S.autoT = null; }, auto: function () { return S.auto; },
      pop: function (id) { for (var i = 0; i < S.bodies.length; i++) { var b = S.bodies[i]; if (b.id === id && !b.dead) { b.dead = true; S.popped++; addFx({ kind: 'pop', x: b.cx, y: b.cy, r: b.r, color: b.def.glow || b.def.color || '#ffffff' }); emit({ kind: 'pop', id: id, what: b.kind, def: b.def.id, x: b.cx, y: b.cy }); return true; } } return false; },
      neighbours: function (id, margin) { var me = null, out = [], i; for (i = 0; i < S.bodies.length; i++) if (S.bodies[i].id === id) me = S.bodies[i]; if (!me) return out; margin = num(margin, 8);
        for (i = 0; i < S.bodies.length; i++) { var b = S.bodies[i]; if (b === me || b.dead) continue; var dx = b.cx - me.cx, dy = b.cy - me.cy; if (Math.sqrt(dx * dx + dy * dy) < b.R + me.R + margin) out.push(info(b)); } return out; },
      addScore: function (n) { S.score += Math.round(num(n, 0)); },
      bodies: function () { return S.bodies.map(info); }, raw: function () { return S.bodies; },
      body: function (id) { for (var i = 0; i < S.bodies.length; i++) if (S.bodies[i].id === id) return info(S.bodies[i]); return null; },
      anchor: function (id) { var b = null, i; for (i = 0; i < S.bodies.length; i++) if (S.bodies[i].id === id) b = S.bodies[i]; if (!b) return null; return { x: b.cx, y: b.cy, top: b.top, left: b.cx - b.R, w: 2 * b.R, h: b.cy + b.R - b.top, footY: b.cy + b.R }; },
      state: function () { var h = S.hold ? defOf(S.hold.kind, S.hold.idx) : null, nx = S.next ? defOf(S.next.kind, S.next.idx) : null;
        return { frame: S.frame, ms: Math.round(S.frame * 1000 / HZ), phase: S.phase, reason: S.reason, score: S.score, best: S.best, bestId: S.best >= 0 ? tiers[S.best].id : null, drops: S.drops, merges: S.merges,
          count: S.bodies.length, aimX: S.aimX, hold: h ? h.id : null, next: nx ? nx.id : null, cool: S.cool, ready: S.phase === 'play' && !!S.hold && S.cool <= 0, over: S.over / (P.overSec * HZ), warn: S.warn, stirs: S.stirs, stirring: S.stirLeft > 0,
          timeLeft: S.timeLeft < 0 ? null : S.timeLeft / HZ, softness: softName, auto: S.auto, chain: S.chain, made: merge(S.made), seen: merge(S.seen), popped: S.popped }; },
      hash: function () { var h = 2166136261 >>> 0, i, j; function mix(v) { v = Math.round(v * 1000) | 0; h ^= v & 0xffff; h = Math.imul(h, 16777619) >>> 0; h ^= (v >>> 16) & 0xffff; h = Math.imul(h, 16777619) >>> 0; }
        mix(S.frame); mix(S.score); mix(S.bodies.length); for (i = 0; i < S.bodies.length; i++) { var b = S.bodies[i]; mix(b.id); mix(b.idx); for (j = 0; j < b.n; j++) { mix(b.px[j]); mix(b.py[j]); } } return ('00000000' + h.toString(16)).slice(-8); },
      energy: function () { var e = 0, i, j; for (i = 0; i < S.bodies.length; i++) { var b = S.bodies[i], pm = b.mass / b.n; for (j = 0; j < b.n; j++) { var vx = b.px[j] - b.ox[j], vy = b.py[j] - b.oy[j]; e += pm * (vx * vx + vy * vy); } } return e; },
      escaped: function () { var n = 0, i, j, k; for (i = 0; i < S.bodies.length; i++) { var b = S.bodies[i]; for (j = 0; j < b.n; j++) { if (b.px[j] !== b.px[j] || b.py[j] !== b.py[j]) { n++; continue; } for (k = 0; k < planes.length; k++) { var p = planes[k]; if ((b.px[j] - p.ax) * p.nx + (b.py[j] - p.ay) * p.ny < RHO - 0.75) { n++; break; } } } } return n; },
      areas: function () { var lo = 9, hi = 0, i, j; for (i = 0; i < S.bodies.length; i++) { var b = S.bodies[i], a = 0; for (j = 0; j < b.n; j++) { var j2 = j + 1 === b.n ? 0 : j + 1; a += b.px[j] * b.py[j2] - b.px[j2] * b.py[j]; } a = 0.5 * a / (b.A0 * b.sc * b.sc); if (a < lo) lo = a; if (a > hi) hi = a; } return S.bodies.length ? [lo, hi] : [1, 1]; },
      speed: function () { var e = 0, n = 0, i, j; for (i = 0; i < S.bodies.length; i++) { var b = S.bodies[i]; for (j = 0; j < b.n; j++) { var vx = b.px[j] - b.ox[j], vy = b.py[j] - b.oy[j]; e += vx * vx + vy * vy; n++; } } return n ? Math.sqrt(e / n) * HZ : 0; },
      stats: function () { return merge(stats); }, tiers: tiers, specials: specials, vessel: vessel, params: P, planes: planes, fx: function () { return S.fx; },
      spanAt: function (y, r) { return spanAt(planes, y, r); }, floorAt: function (x, r) { return floorAt(planes, x, r); }, clampAim: clampAim,
      spawn: function (what, x, y) { var k = 'tier', idx = -1, i; for (i = 0; i < tiers.length; i++) if (tiers[i].id === what) idx = i; if (idx < 0) { k = 'special'; for (i = 0; i < specials.length; i++) if (specials[i].id === what) idx = i; } if (idx < 0) return null;
        var d = defOf(k, idx), sp = spanAt(planes, y, d.r + RHO); if (sp) x = clamp(x, sp[0], sp[1]); var b = makeBody(k, idx, x, y, 1); S.bodies.push(b); S.seen[d.id] = (S.seen[d.id] || 0) + 1; return b.id; },
      poke: function (x, y, fx, fy, rad) { rad = num(rad, 60); for (var i = 0; i < S.bodies.length; i++) { var b = S.bodies[i]; for (var j = 0; j < b.n; j++) { var dx = b.px[j] - x, dy = b.py[j] - y, d = Math.sqrt(dx * dx + dy * dy); if (d < rad) { var w = 1 - d / rad; b.ox[j] -= fx * w; b.oy[j] -= fy * w; } } } },
      _S: S
    };
    if (API.attachDraw) API.attachDraw(self);
    return self;
  }

  // The headless proof (node or a browser console): autoplayed rounds over several seeds and every softness preset.
  // Every round must keep these promises: no point outside the vessel, no NaN, every body's area within 0.2..1.6 of its
  // rest area, the pile at rest within 10 quiet seconds, every merge = two of tier k -> exactly one of k + 1 at the contact
  // point (two of the top tier -> none), the autoplayer reaches tier `reach` (default 5) and the round ends in 30-90 s.
  function selfTest(o) {
    o = o || {}; var seeds = o.seeds || 20, seconds = o.seconds || 60, presets = o.presets || SOFTNESS, names = o.softness ? [o.softness] : Object.keys(presets), rows = [], problems = [], reach = o.reach == null ? 5 : o.reach;
    var tiers = o.tiers || TIERS, cc = checkContent({ tiers: tiers, specials: o.specials, vessel: o.vessel, presets: presets }); if (!cc.ok) return { ok: false, problems: cc.problems, rows: [] };
    for (var si = 0; si < seeds; si++) {
      var soft = names[si % names.length], seed = (o.seed0 || 1) + si, endEv = null, bad = [], merges = 0, row = { seed: seed, softness: soft }, seen = {};
      var g = create({ tiers: tiers, specials: o.specials, vessel: o.vessel, presets: presets, softness: soft, seed: seed, auto: o.auto || true, params: o.params, onEvent: function (ev) {
        if (ev.kind === 'end') endEv = ev;
        if (ev.kind === 'drop' || ev.kind === 'land') seen[ev.def] = 1;
        if (ev.kind === 'merge') { merges++; var k = ev.a.tier, top = k === tiers.length - 1;
          if (ev.a.tier !== ev.b.tier) bad.push('merge of two different tiers');
          if (top ? ev.made.length !== 0 : (ev.made.length !== 1 || ev.made[0].tier !== k + 1)) bad.push('merge of two tier ' + k + ' made ' + ev.made.map(function (m) { return m.tier; }).join('+'));
          var da = Math.sqrt((ev.x - ev.a.x) * (ev.x - ev.a.x) + (ev.y - ev.a.y) * (ev.y - ev.a.y)), db = Math.sqrt((ev.x - ev.b.x) * (ev.x - ev.b.x) + (ev.y - ev.b.y) * (ev.y - ev.b.y));
          var slack = top ? 0 : tiers[k + 1].r; if (da > ev.a.r + ev.b.r + RHO + slack || db > ev.a.r + ev.b.r + RHO + slack) bad.push('merge point away from the two bodies');
          if (ev.made.length && Math.sqrt((ev.made[0].x - ev.x) * (ev.made[0].x - ev.x) + (ev.made[0].y - ev.y) * (ev.made[0].y - ev.y)) > ev.a.r + ev.b.r) bad.push('merged body not at the contact point'); } } });
      var before = 0, esc = 0, lo = 9, hi = 0, sum = 0, n = 0, f, lim = Math.round((o.maxSeconds || 100) * HZ), counts = 0;
      for (f = 0; f < lim && !endEv; f++) { var c0 = g._S.bodies.length, d0 = g._S.drops, m0 = merges; g.step(); var st = g._S;
        if (st.bodies.length - c0 !== (st.drops - d0) - (merges - m0) - 0 && !(o.specials && o.specials.length)) counts++;
        if (f % 4 === 0) { esc += g.escaped(); var a = g.areas(); if (a[0] < lo) lo = a[0]; if (a[1] > hi) hi = a[1]; sum += g.speed(); n++; } }
      var s2 = g.state(); row.end = endEv ? endEv.reason : null; row.sec = Math.round(s2.ms / 100) / 10; row.best = s2.best + 1; row.score = s2.score; row.drops = s2.drops; row.merges = merges; row.bodies = s2.count;
      for (var sec = 1; sec <= 10; sec++) { for (f = 0; f < HZ; f++) { g.step(); if (f % 4 === 0) esc += g.escaped(); } row.settle = sec; if (sec >= 5 && g.speed() < 8) break; }   // the quiet time after the round: at rest within 5-10 s
      row.rest = Math.round(g.speed() * 100) / 100; row.escaped = esc; row.nan = g.stats().nan; row.area = [Math.round(lo * 100) / 100, Math.round(hi * 100) / 100]; row.meanSpeed = Math.round(sum / Math.max(1, n)); row.hash = g.hash(); row.seen = Object.keys(seen);
      if (esc) bad.push(esc + ' points outside the vessel'); if (row.nan) bad.push('NaN positions');
      if (lo < 0.2 || hi > 1.6) bad.push('a body area left 0.2..1.6 of rest (' + row.area.join('..') + ')');
      if (row.rest > 8) bad.push('the pile does not come to rest (' + row.rest + ' px/s after 10 s)');
      if (counts) bad.push('body count changed without a drop or a merge');
      if (!endEv) bad.push('the round did not end'); else if (row.sec < (o.minSeconds || 30) || row.sec > (o.maxSecondsEnd || 90)) bad.push('round length ' + row.sec + ' s is outside 30-90 s');
      if (reach && row.best < reach) bad.push('autoplayer reached only tier ' + row.best);
      row.problems = bad; rows.push(row); for (var b2 = 0; b2 < bad.length; b2++) problems.push('seed ' + seed + ' ' + soft + ': ' + bad[b2]);
    }
    return { ok: !problems.length, problems: problems, rows: rows };
  }
  // The same inputs at 30, 60 and 120 fps frame pacing must give the same state hash.
  function pacingTest(o) { o = o || {}; var seconds = o.seconds || 60, out = { ok: true, rows: [] }, seeds = o.seeds || [1, 2, 3], names = Object.keys(o.presets || SOFTNESS);
    for (var i = 0; i < seeds.length; i++) { var hs = [], soft = names[i % names.length]; [30, 60, 120].forEach(function (fps) { var g = create({ tiers: o.tiers, specials: o.specials, vessel: o.vessel, presets: o.presets, softness: soft, seed: seeds[i], auto: true, params: merge(o.params, { roundSec: 0, overSec: 1e6 }) });
        for (var f = 0; f < seconds * fps; f++) g.update(1000 / fps); hs.push(g.state().frame + ':' + g.hash()); });
      var same = hs[0] === hs[1] && hs[1] === hs[2]; if (!same) out.ok = false; out.rows.push({ seed: seeds[i], softness: soft, hashes: hs, same: same }); }
    return out; }

  var API = { version: VERSION, create: create, TIERS: TIERS, VESSEL: VESSEL, SOFTNESS: SOFTNESS, PARAMS: PARAMS, HZ: HZ, RHO: RHO, checkContent: checkContent, selfTest: selfTest, pacingTest: pacingTest, compileVessel: compileVessel, bowl: bowl, rng: rng };
  // ---------- drawing (code only; art direction: lantern-lit deep water, brass and glass, glowing soft creatures) ----------
  var TAU = Math.PI * 2;
  function hexA(hex, a) { var v = parseInt(hex.slice(1), 16); return 'rgba(' + (v >> 16 & 255) + ',' + (v >> 8 & 255) + ',' + (v & 255) + ',' + a + ')'; }
  function mix(h1, h2, t) { var a = parseInt(h1.slice(1), 16), b = parseInt(h2.slice(1), 16), r = Math.round((a >> 16 & 255) * (1 - t) + (b >> 16 & 255) * t), g = Math.round((a >> 8 & 255) * (1 - t) + (b >> 8 & 255) * t), bl = Math.round((a & 255) * (1 - t) + (b & 255) * t);
    return '#' + ('000000' + ((r << 16) | (g << 8) | bl).toString(16)).slice(-6); }
  function smoothPath(ctx, xs, ys, n) {
    ctx.beginPath(); ctx.moveTo((xs[n - 1] + xs[0]) / 2, (ys[n - 1] + ys[0]) / 2);
    for (var i = 0; i < n; i++) { var j = i + 1 === n ? 0 : i + 1; ctx.quadraticCurveTo(xs[i], ys[i], (xs[i] + xs[j]) / 2, (ys[i] + ys[j]) / 2); }
    ctx.closePath();
  }
  function star4(ctx, x, y, r) { ctx.beginPath(); for (var i = 0; i < 8; i++) { var a = i * Math.PI / 4, rr = i % 2 ? r * 0.38 : r; if (i) ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); else ctx.moveTo(x + rr, y); } ctx.closePath(); }
  var SCR = { x: new Float64Array(64), y: new Float64Array(64) };

  // One creature. xs / ys: its outline in world px (n points), (cx, cy): centre, m: affine map from rest space (radius r) to now.
  function paintCreature(ctx, d, xs, ys, n, cx, cy, m, r, o) {
    o = o || {}; var look = d.look || 'plain', col = d.color || '#8fd0ff', deep = d.deep || mix(col, '#102040', 0.55), glow = d.glow || mix(col, '#ffffff', 0.6), f = o.frame || 0, id = o.id || 0, i, a;
    function rest() { ctx.save(); ctx.transform(m[0], m[1], m[2], m[3], cx, cy); }
    var pass = o.pass || 'all';
    if (pass !== 'body') {
    // halo behind (bigger kinds glow)
    if (o.halo !== false && (d.halo || r >= 44)) { rest(); var hg = ctx.createRadialGradient(0, 0, r * 0.7, 0, 0, r * 1.5); hg.addColorStop(0, hexA(glow, 0.28)); hg.addColorStop(1, hexA(glow, 0)); ctx.fillStyle = hg; ctx.beginPath(); ctx.arc(0, 0, r * 1.5, 0, TAU); ctx.fill(); ctx.restore(); }
    // parts behind the body
    rest(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    var sway = Math.sin(f * 0.035 + id * 1.7) * 0.12;
    if (look === 'lure' || look === 'crown') {
      var stalks = look === 'crown' ? [-0.5, 0, 0.5] : [0.15];
      for (i = 0; i < stalks.length; i++) { var sa = -Math.PI / 2 + stalks[i] + sway * 0.6, bx0 = Math.cos(sa) * r * 0.9, by0 = Math.sin(sa) * r * 0.9, len = look === 'crown' ? r * (i === 1 ? 0.5 : 0.36) : r * 0.62,
          tx = Math.cos(sa + sway) * (r * 0.9 + len), ty = Math.sin(sa + sway) * (r * 0.9 + len);
        ctx.strokeStyle = deep; ctx.lineWidth = Math.max(2, r * 0.09); ctx.beginPath(); ctx.moveTo(bx0, by0); ctx.quadraticCurveTo(bx0 * 1.15 + sway * r * 0.4, by0 * 1.3, tx, ty); ctx.stroke();
        var bulb = look === 'crown' ? '#ffd76a' : glow, br = Math.max(3, r * (look === 'crown' ? 0.11 : 0.2));
        var bg = ctx.createRadialGradient(tx, ty, 0, tx, ty, br * 2.6); bg.addColorStop(0, hexA(bulb, 0.55)); bg.addColorStop(1, hexA(bulb, 0)); ctx.fillStyle = bg; ctx.beginPath(); ctx.arc(tx, ty, br * 2.6, 0, TAU); ctx.fill();
        ctx.fillStyle = bulb; ctx.beginPath(); ctx.arc(tx, ty, br, 0, TAU); ctx.fill(); ctx.strokeStyle = deep; ctx.lineWidth = 1.2; ctx.stroke();
        ctx.fillStyle = 'rgba(255,255,255,0.8)'; ctx.beginPath(); ctx.arc(tx - br * 0.3, ty - br * 0.3, br * 0.3, 0, TAU); ctx.fill(); }
    }
    if (look === 'tuft') { ctx.fillStyle = mix(col, '#ffffff', 0.25); ctx.strokeStyle = deep; ctx.lineWidth = 1.3; ctx.beginPath(); ctx.moveTo(-r * 0.22, -r * 0.86); ctx.quadraticCurveTo(-r * 0.05 + sway * r, -r * 1.42, r * 0.2 + sway * r * 1.6, -r * 1.3); ctx.quadraticCurveTo(r * 0.12, -r * 1.08, r * 0.24, -r * 0.86); ctx.closePath(); ctx.fill(); ctx.stroke(); }
    if (look === 'nubs') { ctx.fillStyle = mix(col, deep, 0.35); ctx.strokeStyle = deep; ctx.lineWidth = 1.4;
      for (i = 0; i < 9; i++) { a = -Math.PI * 0.95 + i * Math.PI * 0.9 / 8 * 2.1; ctx.beginPath(); ctx.arc(Math.cos(a) * r * 0.99, Math.sin(a) * r * 0.99, r * 0.13, 0, TAU); ctx.fill(); ctx.stroke(); } }
    if (look === 'frill') { for (i = 0; i < 9; i++) { a = Math.PI * 0.08 + i * Math.PI * 0.84 / 8; var fx0 = Math.cos(a) * r * 0.96, fy0 = Math.sin(a) * r * 0.96, w = Math.sin(f * 0.05 + i * 0.9 + id) * 0.06;
        ctx.fillStyle = i % 2 ? mix(col, '#ffffff', 0.35) : mix(col, deep, 0.25); ctx.strokeStyle = deep; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.ellipse(fx0 * (1.06 + w), fy0 * (1.06 + w), r * 0.19, r * 0.13, a + Math.PI / 2, 0, TAU); ctx.fill(); ctx.stroke(); } }
    if (look === 'stars') { for (i = -1; i <= 1; i += 2) { ctx.fillStyle = mix(col, deep, 0.3); ctx.strokeStyle = deep; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(i * r * 0.9, -r * 0.1); ctx.quadraticCurveTo(i * r * (1.34 + sway * i), -r * 0.3, i * r * 1.26, r * 0.2); ctx.quadraticCurveTo(i * r * 1.05, r * 0.16, i * r * 0.9, r * 0.3); ctx.closePath(); ctx.fill(); ctx.stroke(); } }
    if (look === 'rings') { ctx.strokeStyle = hexA(glow, 0.8); ctx.lineWidth = Math.max(2, r * 0.05);
      for (i = 0; i < 5; i++) { var tx0 = (i - 2) * r * 0.3, wv = Math.sin(f * 0.04 + i * 1.3 + id) * r * 0.08; ctx.beginPath(); ctx.moveTo(tx0, r * 0.86); ctx.quadraticCurveTo(tx0 + wv, r * 1.06, tx0 - wv * 0.6, r * 1.2); ctx.stroke(); } }
    ctx.restore();
    }
    if (pass === 'back') return;
    // the body: the real outline, filled in rest space
    smoothPath(ctx, xs, ys, n);
    ctx.save(); ctx.fillStyle = col; ctx.fill(); ctx.clip();
    ctx.transform(m[0], m[1], m[2], m[3], cx, cy);
    var g = ctx.createRadialGradient(-r * 0.3, -r * 0.4, r * 0.1, 0, 0, r * 1.25); g.addColorStop(0, glow); g.addColorStop(0.42, col); g.addColorStop(1, deep);
    ctx.fillStyle = g; ctx.fillRect(-r * 1.6, -r * 1.6, r * 3.2, r * 3.2);
    // marks
    if (look === 'freckles') { ctx.fillStyle = hexA(deep, 0.55); var fr = [[-0.52, 0.3, 0.07], [-0.38, 0.44, 0.05], [0.52, 0.3, 0.07], [0.38, 0.44, 0.05], [0, -0.62, 0.08], [-0.2, -0.56, 0.05], [0.2, -0.56, 0.05]];
      for (i = 0; i < fr.length; i++) { ctx.beginPath(); ctx.arc(fr[i][0] * r, fr[i][1] * r, fr[i][2] * r, 0, TAU); ctx.fill(); } }
    if (look === 'tuft') { ctx.fillStyle = hexA('#ffffff', 0.55); ctx.beginPath(); ctx.arc(r * 0.46, -r * 0.42, r * 0.11, 0, TAU); ctx.arc(r * 0.6, -r * 0.14, r * 0.065, 0, TAU); ctx.fill(); }
    if (look === 'belly') { var pul = 0.8 + 0.2 * Math.sin(f * 0.05 + id);   // a lantern pane low on the belly: a pale edged oval with a bright four-point spark
      ctx.fillStyle = hexA('#fff1b8', 0.96); ctx.strokeStyle = hexA(deep, 0.6); ctx.lineWidth = Math.max(1.2, r * 0.035); ctx.beginPath(); ctx.ellipse(0, r * 0.6, r * 0.4, r * 0.22, 0, 0, TAU); ctx.fill(); ctx.stroke();
      var bgr = ctx.createRadialGradient(0, r * 0.6, 0, 0, r * 0.6, r * 0.38); bgr.addColorStop(0, hexA('#ffffff', 0.95 * pul)); bgr.addColorStop(1, hexA('#ffc24a', 0)); ctx.fillStyle = bgr; ctx.beginPath(); ctx.ellipse(0, r * 0.6, r * 0.38, r * 0.2, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = hexA('#ff9a3c', 0.95); star4(ctx, 0, r * 0.6, r * 0.15 * (0.9 + 0.1 * pul)); ctx.fill(); ctx.fillStyle = '#ffffff'; star4(ctx, 0, r * 0.6, r * 0.07); ctx.fill(); }
    if (look === 'stars') { ctx.fillStyle = hexA(glow, 0.85); var st = [[-0.5, -0.5, 0.13], [0.45, -0.58, 0.1], [0.62, 0.42, 0.12], [-0.6, 0.45, 0.1], [0.02, 0.66, 0.11], [0.05, -0.78, 0.08]];
      for (i = 0; i < st.length; i++) { star4(ctx, st[i][0] * r, st[i][1] * r, st[i][2] * r); ctx.fill(); } }
    if (look === 'rings') { ctx.strokeStyle = hexA('#ffffff', 0.38); ctx.lineWidth = r * 0.06; ctx.beginPath(); ctx.arc(0, -r * 0.05, r * 0.72, Math.PI * 1.08, Math.PI * 1.92); ctx.stroke(); ctx.beginPath(); ctx.arc(0, -r * 0.05, r * 0.52, Math.PI * 1.12, Math.PI * 1.88); ctx.stroke();
      ctx.fillStyle = hexA('#ffffff', 0.28); for (i = 0; i < 4; i++) { ctx.beginPath(); ctx.ellipse((i - 1.5) * r * 0.3, r * 0.62, r * 0.1, r * 0.13, 0, 0, TAU); ctx.fill(); } }
    if (look === 'crown') { ctx.fillStyle = hexA('#ffd76a', 0.9); for (i = 0; i < 7; i++) { a = Math.PI * 1.2 + i * Math.PI * 0.6 / 6; star4(ctx, Math.cos(a) * r * 0.74, Math.sin(a) * r * 0.74, r * (i % 2 ? 0.06 : 0.09)); ctx.fill(); }
      ctx.strokeStyle = hexA('#ffd76a', 0.5); ctx.lineWidth = r * 0.035; ctx.beginPath(); ctx.arc(0, 0, r * 0.74, Math.PI * 1.18, Math.PI * 1.82); ctx.stroke(); }
    if (typeof d.marks === 'function') { try { d.marks(ctx, r, f); } catch (e) { } }
    // underside shade and a soft top light
    var sh = ctx.createLinearGradient(0, r * 0.2, 0, r * 1.05); sh.addColorStop(0, hexA(deep, 0)); sh.addColorStop(1, hexA(deep, 0.5)); ctx.fillStyle = sh; ctx.fillRect(-r * 1.6, r * 0.2, r * 3.2, r * 1.4);
    ctx.fillStyle = 'rgba(255,255,255,0.5)'; ctx.beginPath(); ctx.ellipse(-r * 0.4, -r * 0.56, r * 0.26, r * 0.13, -0.6, 0, TAU); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.75)'; ctx.beginPath(); ctx.arc(-r * 0.62, -r * 0.3, r * 0.05, 0, TAU); ctx.fill();
    // the face
    if (d.face !== false) {
      var es = Math.max(0.085, 0.13 - r * 0.0004) * r, ex = r * 0.3, ey = -r * 0.04, blink = ((f + id * 53 + 200) % 400) < 9, happy = o.happy, wide = o.wide;
      ctx.fillStyle = 'rgba(255,120,150,0.32)'; ctx.beginPath(); ctx.ellipse(-ex - es * 1.2, ey + es * 1.5, es * 1.1, es * 0.7, 0, 0, TAU); ctx.ellipse(ex + es * 1.2, ey + es * 1.5, es * 1.1, es * 0.7, 0, 0, TAU); ctx.fill();
      ctx.strokeStyle = '#14233f'; ctx.fillStyle = '#14233f'; ctx.lineWidth = Math.max(1.6, es * 0.42); ctx.lineCap = 'round';
      for (i = -1; i <= 1; i += 2) {
        if (happy) { ctx.beginPath(); ctx.arc(i * ex, ey + es * 0.3, es * 0.9, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke(); }
        else if (blink) { ctx.beginPath(); ctx.moveTo(i * ex - es * 0.8, ey); ctx.lineTo(i * ex + es * 0.8, ey); ctx.stroke(); }
        else { ctx.beginPath(); ctx.ellipse(i * ex, ey, es * (wide ? 0.95 : 0.8), es * (wide ? 1.2 : 1.05), 0, 0, TAU); ctx.fill();
          ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(i * ex - es * 0.25, ey - es * 0.38, es * 0.36, 0, TAU); ctx.fill(); ctx.fillStyle = '#14233f'; }
      }
      ctx.lineWidth = Math.max(1.4, es * 0.34); ctx.beginPath();
      if (wide) { ctx.ellipse(0, ey + es * 1.9, es * 0.5, es * 0.62, 0, 0, TAU); ctx.fill(); }
      else if (happy) { ctx.arc(0, ey + es * 1.2, es * 0.95, Math.PI * 0.12, Math.PI * 0.88); ctx.stroke(); }
      else { ctx.arc(0, ey + es * 1.25, es * 0.7, Math.PI * 0.18, Math.PI * 0.82); ctx.stroke(); }
    }
    ctx.restore();
    // outline
    smoothPath(ctx, xs, ys, n); ctx.lineJoin = 'round'; ctx.strokeStyle = deep; ctx.lineWidth = o.line || 2; ctx.stroke();
  }
  // A creature at rest (HUD icons, previews): a perfect circle of radius r at (x, y).
  function drawCreature(ctx, d, x, y, r, o) {
    var n = 24, i, base = d.r || r; for (i = 0; i < n; i++) { var a = TAU * i / n; SCR.x[i] = x + Math.cos(a) * r; SCR.y[i] = y + Math.sin(a) * r; }
    var k = r / base; paintCreature(ctx, d, SCR.x, SCR.y, n, x, y, [k, 0, 0, k], base, o);
  }

  // The deep-water scene behind everything (screen px). frame drives the slow motion.
  function drawBackdrop(ctx, w, h, frame) {
    var f = frame || 0, i, g = ctx.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#0e3a52'); g.addColorStop(0.45, '#0a2740'); g.addColorStop(1, '#06121f');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    // light shafts from the surface
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    for (i = 0; i < 5; i++) { var x0 = w * (0.08 + i * 0.2) + Math.sin(f * 0.004 + i * 2.1) * w * 0.02, wd = w * (0.05 + (i % 3) * 0.025), lg = ctx.createLinearGradient(0, 0, 0, h * 0.85);
      lg.addColorStop(0, 'rgba(120,220,230,0.13)'); lg.addColorStop(1, 'rgba(120,220,230,0)'); ctx.fillStyle = lg; ctx.beginPath(); ctx.moveTo(x0, 0); ctx.lineTo(x0 + wd, 0); ctx.lineTo(x0 + wd * 2.6 + h * 0.22, h * 0.85); ctx.lineTo(x0 + h * 0.22 - wd * 0.6, h * 0.85); ctx.closePath(); ctx.fill(); }
    ctx.restore();
    // far reef silhouettes, two layers
    function reef(base, amp, col, ph, step) { ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(0, h); for (var x = 0; x <= w + step; x += step) { var y = base - amp * (0.5 + 0.5 * Math.sin(x * 0.011 + ph)) - amp * 0.45 * Math.abs(Math.sin(x * 0.027 + ph * 2.3)); ctx.lineTo(x, y); } ctx.lineTo(w, h); ctx.closePath(); ctx.fill(); }
    reef(h * 0.84, h * 0.13, '#0b2c40', 0.6, 14); reef(h * 0.93, h * 0.1, '#082030', 2.9, 12);
    // kelp ribbons at both sides
    for (i = 0; i < 8; i++) { var side = i % 2 ? 1 : -1, kx = side < 0 ? w * (0.02 + (i >> 1) * 0.045) : w * (0.98 - (i >> 1) * 0.045), kh = h * (0.3 + ((i * 37) % 23) / 100), sw = Math.sin(f * 0.012 + i) * 10;
      ctx.strokeStyle = i % 3 ? '#0f4a4a' : '#12585a'; ctx.lineWidth = 7 + (i % 3) * 2; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(kx, h); ctx.bezierCurveTo(kx + sw, h - kh * 0.35, kx - sw * 1.4, h - kh * 0.7, kx + sw * 1.8, h - kh); ctx.stroke(); }
    // drifting motes
    for (i = 0; i < 46; i++) { var px = ((i * 197.3 + f * (0.05 + (i % 5) * 0.012)) % (w + 40)) - 20, py = (i * 113.7 + Math.sin(f * 0.01 + i) * 14 + f * 0.03 * ((i % 3) - 1)) % h; if (py < 0) py += h; var pr = 0.8 + (i % 4) * 0.5;
      ctx.fillStyle = 'rgba(190,240,255,' + (0.1 + (i % 5) * 0.045) + ')'; ctx.beginPath(); ctx.arc(px, py, pr, 0, TAU); ctx.fill(); }
    // a soft pool of lantern light where the bell hangs
    var lg2 = ctx.createRadialGradient(w / 2, h * 0.55, 10, w / 2, h * 0.55, Math.max(w, h) * 0.55); lg2.addColorStop(0, 'rgba(90,200,210,0.16)'); lg2.addColorStop(1, 'rgba(90,200,210,0)'); ctx.fillStyle = lg2; ctx.fillRect(0, 0, w, h);
  }

  // the wall as one smooth curve through the middles of its segments (the physics uses the straight segments)
  function wallPath(ctx, wall) { var n = wall.length, i; ctx.beginPath(); ctx.moveTo(wall[0][0], wall[0][1]); ctx.lineTo((wall[0][0] + wall[1][0]) / 2, (wall[0][1] + wall[1][1]) / 2);
    for (i = 1; i < n - 1; i++) ctx.quadraticCurveTo(wall[i][0], wall[i][1], (wall[i][0] + wall[i + 1][0]) / 2, (wall[i][1] + wall[i + 1][1]) / 2);
    ctx.lineTo(wall[n - 1][0], wall[n - 1][1]); }
  function brass(ctx, x0, y0, x1, y1) { var g = ctx.createLinearGradient(x0, y0, x1, y1); g.addColorStop(0, '#7a4f1e'); g.addColorStop(0.3, '#e8b85a'); g.addColorStop(0.5, '#fff0b0'); g.addColorStop(0.72, '#c98a33'); g.addColorStop(1, '#6b4218'); return g; }
  function chain(ctx, x, y0, y1) { for (var y = y0, k = 0; y < y1; y += 11, k++) { ctx.strokeStyle = k % 2 ? '#c98a33' : '#8a5a22'; ctx.lineWidth = 2.6; ctx.beginPath(); if (k % 2) ctx.ellipse(x, y + 6, 3.2, 7, 0, 0, TAU); else ctx.ellipse(x, y + 6, 1.4, 7, 0, 0, TAU); ctx.stroke(); } }

  function attachDraw(self, tiersOf) {
    var S = self._S, vessel = self.vessel, wall = vessel.wall, top = wall[0][1], lx = wall[0][0], rx = wall[wall.length - 1][0], mcx = (lx + rx) / 2, hoop = (rx - lx) / 2 + 9;
    function vesselBack(ctx) {
      // chains and the back half of the brass hoop
      chain(ctx, lx - 4, -20, top - 6); chain(ctx, rx + 4, -20, top - 6);
      ctx.strokeStyle = '#5d3a15'; ctx.lineWidth = 9; ctx.beginPath(); ctx.ellipse(mcx, top, hoop, 13, 0, Math.PI, TAU); ctx.stroke();
      ctx.strokeStyle = '#a8742b'; ctx.lineWidth = 5; ctx.beginPath(); ctx.ellipse(mcx, top, hoop, 13, 0, Math.PI, TAU); ctx.stroke();
      // the glass: a faint tint so the bowl reads as a volume
      wallPath(ctx, wall); ctx.closePath(); var g = ctx.createLinearGradient(lx, 0, rx, 0); g.addColorStop(0, 'rgba(150,235,245,0.20)'); g.addColorStop(0.2, 'rgba(120,210,230,0.07)'); g.addColorStop(0.8, 'rgba(120,210,230,0.06)'); g.addColorStop(1, 'rgba(150,235,245,0.16)');
      ctx.fillStyle = g; ctx.fill();
      var bg = ctx.createLinearGradient(0, vessel.line, 0, vessel.h); bg.addColorStop(0, 'rgba(4,16,30,0)'); bg.addColorStop(1, 'rgba(4,16,30,0.42)'); ctx.fillStyle = bg; ctx.fill();
    }
    function vesselFront(ctx, warn, f) {
      // glass wall: a dark edge, the glass body, a bright inner line
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      wallPath(ctx, wall); ctx.strokeStyle = 'rgba(6,24,40,0.55)'; ctx.lineWidth = 12; ctx.stroke();
      wallPath(ctx, wall); ctx.strokeStyle = 'rgba(160,232,244,0.42)'; ctx.lineWidth = 8; ctx.stroke();
      wallPath(ctx, wall); ctx.strokeStyle = 'rgba(235,255,255,0.75)'; ctx.lineWidth = 1.6; ctx.stroke();
      // long highlights on the glass
      ctx.strokeStyle = 'rgba(255,255,255,0.34)'; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(lx + 16, top + 40); ctx.quadraticCurveTo(lx + 8, top + 190, lx + 22, top + 330); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.22)'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(lx + 30, top + 70); ctx.quadraticCurveTo(lx + 24, top + 150, lx + 31, top + 230); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.16)'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(rx - 18, top + 120); ctx.quadraticCurveTo(rx - 10, top + 240, rx - 26, top + 360); ctx.stroke();
      // the tide line
      var sp = spanAt(self.planes, vessel.line, 0) || [lx, rx], pulse = 0.5 + 0.5 * Math.sin(f * 0.16);
      if (warn > 0) { ctx.fillStyle = 'rgba(255,90,90,' + (0.05 + 0.08 * pulse) + ')'; ctx.fillRect(sp[0], top, sp[1] - sp[0], vessel.line - top); }
      ctx.setLineDash([10, 8]); ctx.lineDashOffset = -f * 0.08; ctx.lineWidth = warn > 0 ? 3 : 2; ctx.strokeStyle = warn > 0 ? 'rgba(255,' + Math.round(110 + 60 * pulse) + ',110,0.95)' : 'rgba(170,240,255,0.55)';
      ctx.beginPath(); ctx.moveTo(sp[0] + 4, vessel.line); ctx.lineTo(sp[1] - 4, vessel.line); ctx.stroke(); ctx.setLineDash([]);
      for (var s = -1; s <= 1; s += 2) { var mx = s < 0 ? sp[0] : sp[1]; ctx.fillStyle = brass(ctx, mx - 8, 0, mx + 8, 0); ctx.strokeStyle = '#4a2d10'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(mx - s * 2, vessel.line); ctx.lineTo(mx + s * 9, vessel.line - 7); ctx.lineTo(mx + s * 9, vessel.line + 7); ctx.closePath(); ctx.fill(); ctx.stroke(); }
      // front half of the hoop, rivets, the bottom cap
      ctx.strokeStyle = '#4a2d10'; ctx.lineWidth = 12; ctx.beginPath(); ctx.ellipse(mcx, top, hoop, 13, 0, 0, Math.PI); ctx.stroke();
      ctx.strokeStyle = brass(ctx, lx - 10, 0, rx + 10, 0); ctx.lineWidth = 9; ctx.beginPath(); ctx.ellipse(mcx, top, hoop, 13, 0, 0, Math.PI); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,245,200,0.7)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.ellipse(mcx, top - 2.5, hoop, 13, 0, 0.25, Math.PI - 0.25); ctx.stroke();
      for (var i = 0; i < 9; i++) { var a = Math.PI * (0.08 + i * 0.105), qx = mcx + Math.cos(a) * hoop, qy = top + Math.sin(a) * 13; ctx.fillStyle = '#6b4218'; ctx.beginPath(); ctx.arc(qx, qy, 2.1, 0, TAU); ctx.fill(); ctx.fillStyle = '#ffe9a6'; ctx.beginPath(); ctx.arc(qx - 0.6, qy - 0.6, 0.9, 0, TAU); ctx.fill(); }
      var bot = wall[Math.floor(wall.length / 2)], by = bot[1];
      ctx.fillStyle = brass(ctx, mcx - 26, 0, mcx + 26, 0); ctx.strokeStyle = '#4a2d10'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(mcx - 30, by + 2); ctx.quadraticCurveTo(mcx, by + 16, mcx + 30, by + 2); ctx.quadraticCurveTo(mcx, by + 30, mcx - 30, by + 2); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.arc(mcx, by + 26, 6, 0, TAU); ctx.fill(); ctx.stroke();
    }
    function landingY(x, r) { var ly = floorAt(self.planes, x, r + RHO), B = S.bodies; for (var i = 0; i < B.length; i++) { var b = B[i], dx = x - b.cx, rr = b.R + r; if (b.landed && Math.abs(dx) < rr) { var y = b.cy - Math.sqrt(rr * rr - dx * dx); if (y < ly) ly = y; } } return ly; }
    function dropper(ctx, f, o) {
      var railY = top - 44, hold = S.hold ? (S.hold.kind === 'tier' ? self.tiers[S.hold.idx] : self.specials[S.hold.idx]) : null, x = S.aimX;
      // rail and carriage
      ctx.fillStyle = '#3d2610'; ctx.fillRect(lx - 10, railY - 4, rx - lx + 20, 8); ctx.fillStyle = brass(ctx, 0, railY - 3, 0, railY + 3); ctx.fillRect(lx - 10, railY - 3, rx - lx + 20, 6);
      ctx.fillStyle = '#4a2d10'; ctx.beginPath(); ctx.arc(lx - 10, railY, 6, 0, TAU); ctx.arc(rx + 10, railY, 6, 0, TAU); ctx.fill();
      ctx.fillStyle = brass(ctx, x - 14, 0, x + 14, 0); ctx.strokeStyle = '#4a2d10'; ctx.lineWidth = 1.5; ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(x - 14, railY - 9, 28, 18, 5); else ctx.rect(x - 14, railY - 9, 28, 18); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#4a2d10'; ctx.beginPath(); ctx.arc(x - 7, railY, 2.2, 0, TAU); ctx.arc(x + 7, railY, 2.2, 0, TAU); ctx.fill();
      if (!hold || S.phase !== 'play') { ctx.strokeStyle = '#c98a33'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x, railY + 9); ctx.lineTo(x, railY + 22); ctx.stroke(); ctx.beginPath(); ctx.arc(x, railY + 27, 5, 0.3, Math.PI - 0.3, true); ctx.stroke(); return; }
      var k = S.cool > 0 ? 1 - S.cool / (self.params.cooldown * HZ * 0.45) : 1; k = clamp(k, 0, 1); var r = hold.r, bob = Math.sin(f * 0.06) * 1.5, cy = vessel.dropY + bob - (1 - k) * 14;
      ctx.strokeStyle = '#c98a33'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x, railY + 9); ctx.lineTo(x, cy - r * k + 2); ctx.stroke();
      // the guide: dots down to where it will land
      if (o.guide !== false && k >= 1) { var ly = landingY(x, r); ctx.fillStyle = 'rgba(200,245,255,0.5)'; for (var y = cy + r + 10; y < ly - r * 0.2; y += 14) { ctx.beginPath(); ctx.arc(x, y, 1.8, 0, TAU); ctx.fill(); }
        ctx.strokeStyle = 'rgba(200,245,255,0.45)'; ctx.lineWidth = 1.5; ctx.setLineDash([4, 5]); ctx.beginPath(); ctx.arc(x, ly, r, 0, TAU); ctx.stroke(); ctx.setLineDash([]); }
      ctx.save(); ctx.globalAlpha = 1; drawCreature(ctx, hold, x, cy, r * (0.4 + 0.6 * k), { frame: f, id: 900 + S.drops, halo: false }); ctx.restore();
    }
    function effects(ctx, o) {
      var F = S.fx, i, j;
      for (i = 0; i < F.length; i++) { var e = F[i], t = e.t / HZ;
        if (e.kind === 'merge') { var k = clamp(t / 0.45, 0, 1), a = e.quiet ? 0 : 1 - k;
          if (a > 0) { ctx.strokeStyle = hexA(e.color, 0.9 * a); ctx.lineWidth = 5 * a + 1; ctx.beginPath(); ctx.arc(e.x, e.y, e.r * (0.9 + 1.3 * k), 0, TAU); ctx.stroke();
            ctx.fillStyle = hexA('#ffffff', 0.95 * a); for (j = 0; j < 10; j++) { var an = j * TAU / 10 + e.x * 0.1, d = e.r * (0.8 + 1.7 * k); star4(ctx, e.x + Math.cos(an) * d, e.y + Math.sin(an) * d - 20 * k * k, 4.5 * a + 1.5); ctx.fill(); } }
          if (o.pops !== false && e.pts > 0 && t < 0.95) { var px0 = e.x, py0 = e.y - e.r - 12, tb = null;
            if (e.target != null) for (j = 0; j < S.bodies.length; j++) if (S.bodies[j].id === e.target) tb = S.bodies[j];
            if (tb) { px0 = tb.cx; py0 = tb.top - 10; e.lx = px0; e.ly = py0; } else if (e.lx != null) { px0 = e.lx; py0 = e.ly; }   // the text rides just above the creature it belongs to
            var ta = t < 0.12 ? t / 0.12 : t > 0.7 ? 1 - (t - 0.7) / 0.25 : 1, ty = Math.max(top + 30, py0 - 14 * Math.min(1, t / 0.4)), sz = Math.round(15 + Math.min(e.chain, 5) * 2);
            ctx.globalAlpha = clamp(ta, 0, 1); ctx.font = '800 ' + sz + 'px "Trebuchet MS", "Avenir Next", "Segoe UI", sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineWidth = 4; ctx.strokeStyle = '#0a2030'; ctx.lineJoin = 'round';
            var tx = clamp(px0, 62, vessel.w - 62), txt = '+' + e.pts + (e.chain > 1 ? '  x' + Math.min(e.chain, 5) : ''); ctx.strokeText(txt, tx, ty); ctx.fillStyle = e.chain > 1 ? '#ffe9a6' : '#eaffff'; ctx.fillText(txt, tx, ty); ctx.globalAlpha = 1; } }
        else if (e.kind === 'pop') { var kp2 = clamp(t / 0.4, 0, 1); if (kp2 < 1) { ctx.strokeStyle = hexA(e.color, 1 - kp2); ctx.lineWidth = 2.5; for (j = 0; j < 8; j++) { var ap = j * TAU / 8, dp = e.r * (0.5 + 1.3 * kp2); ctx.beginPath(); ctx.arc(e.x + Math.cos(ap) * dp, e.y + Math.sin(ap) * dp, 4 * (1 - kp2) + 1.5, 0, TAU); ctx.stroke(); } } }
        else if (e.kind === 'stir') { var ks = clamp(t / 0.8, 0, 1); if (ks < 1) { ctx.lineCap = 'round'; for (j = 0; j < 5; j++) { var rr = 50 + j * 26, a0 = e.dir * (t * 7 + j * 1.2); ctx.strokeStyle = 'rgba(200,250,255,' + (0.5 * (1 - ks)) + ')'; ctx.lineWidth = 4 - j * 0.4; ctx.beginPath(); ctx.arc(e.x, e.y - 40, rr, a0, a0 + e.dir * 1.3, e.dir < 0); ctx.stroke(); } } }
      }
    }
    // The whole board: vessel, creatures, dropper, effects. World is vessel.w x vessel.h px, drawn at (x, y) scaled by s.
    self.drawWorld = function (ctx, x, y, s, o) {
      o = o || {};
      try {
        ctx.save(); ctx.translate(x || 0, y || 0); ctx.scale(s || 1, s || 1);
        var f = S.frame, B = S.bodies, i, j, warn = S.phase === 'play' && S.warn ? S.over / (self.params.overSec * HZ) : 0;
        vesselBack(ctx);
        var order = B.slice().sort(function (p, q) { return q.r - p.r || p.id - q.id; });   // big ones first: a small creature is never hidden behind a big one
        // everything inside the glass is clipped to the glass (lures, fins and tendrils never poke through the wall)
        ctx.save(); wallPath(ctx, wall); ctx.lineTo(wall[wall.length - 1][0], -200); ctx.lineTo(wall[0][0], -200); ctx.closePath(); ctx.clip();
        // the two that just merged shrink into the place they touched, under the new one (0.15 s)
        var F0 = S.fx, GONE = 18;
        for (i = 0; i < F0.length; i++) { var ge = F0[i]; if (ge.kind !== 'gone' || ge.t >= GONE) continue; var gk = ge.t / GONE, gs = 1 - 0.72 * gk * gk, gx = new Float64Array(ge.n), gy = new Float64Array(ge.n);
          for (j = 0; j < ge.n; j++) { gx[j] = ge.tx + (ge.xs[j] - ge.tx) * gs; gy[j] = ge.ty + (ge.ys[j] - ge.ty) * gs; }
          paintCreature(ctx, ge.def, gx, gy, ge.n, ge.tx + (ge.cx - ge.tx) * gs, ge.ty + (ge.cy - ge.ty) * gs, [ge.m[0] * gs, ge.m[1] * gs, ge.m[2] * gs, ge.m[3] * gs], ge.r, { pass: 'body', frame: f, id: ge.id, happy: true }); }
        var outs = [], pass;
        for (pass = 0; pass < 2; pass++) for (i = 0; i < order.length; i++) { var b = order[i], n = b.n, xs, ys;
          if (pass === 0) { xs = new Float64Array(n); ys = new Float64Array(n); outs.push([xs, ys]);
            for (j = 0; j < n; j++) { var dx = b.px[j] - b.cx, dy = b.py[j] - b.cy, dl = Math.sqrt(dx * dx + dy * dy) || 1; xs[j] = b.px[j] + dx / dl * RHO * 0.5; ys[j] = b.py[j] + dy / dl * RHO * 0.5; } }   /* half the contact skin: neighbours touch, never overlap */
          else { xs = outs[i][0]; ys = outs[i][1]; }
          var det = b.m[0] * b.m[3] - b.m[1] * b.m[2], sq = b.kind === 'tier' ? clamp(1 - det / (b.sc * b.sc), 0, 1) : 0;
          // pass 0: halos and the parts behind every body; pass 1: the bodies. A frill or a fin never lies on a neighbour.
          paintCreature(ctx, b.def, xs, ys, n, b.cx, b.cy, b.m, b.r, { pass: pass ? 'body' : 'back', frame: f, id: b.id, happy: f - b.mergedAt < HZ * 0.6, wide: !b.landed || sq > 0.16 || (warn > 0 && b.top < vessel.line) });
          if (pass && o.points) { ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 0.8; ctx.beginPath(); for (j = 0; j < n; j++) { if (j) ctx.lineTo(b.px[j], b.py[j]); else ctx.moveTo(b.px[j], b.py[j]); } ctx.closePath(); ctx.stroke();
            ctx.fillStyle = '#ffe9a6'; for (j = 0; j < n; j++) { ctx.beginPath(); ctx.arc(b.px[j], b.py[j], 1.6, 0, TAU); ctx.fill(); } }
        }
        ctx.restore();
        vesselFront(ctx, warn, f);
        if (o.dropper !== false) dropper(ctx, f, o);
        effects(ctx, o);
        ctx.restore();
      } catch (e) { self._drawError = String(e && e.stack || e); try { ctx.restore(); } catch (e2) { } }
    };
    self.landingY = landingY;
  }
  API.drawBackdrop = drawBackdrop; API.drawCreature = drawCreature; API.paintCreature = paintCreature; API.attachDraw = attachDraw; API.hexA = hexA; API.brass = brass;
  root.GameDNA_SquishMerge = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : typeof globalThis !== 'undefined' ? globalThis : this);
