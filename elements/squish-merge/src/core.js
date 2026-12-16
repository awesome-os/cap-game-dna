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
  /*@@DRAW@@*/
  root.GameDNA_SquishMerge = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : typeof globalThis !== 'undefined' ? globalThis : this);
