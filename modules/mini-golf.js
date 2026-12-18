/* GameDNA_MiniGolf (G-12 mini golf with par holes), v1.0.0. One global, no dependencies, no import/export, ASCII only.
   Top-down mini golf: drag back from the ball to aim and set the power (a dotted preview shows the first part of the
   path), the ball rebounds off walls, slopes push it, sand slows it, water costs a stroke, a turning windmill blocks the
   gap it guards, bumpers kick it back. A round of holes with par and a score card. Holes are plain JSON data; obstacle
   types are a small registry (windmill and bumper built in, more through types). Physics is circle vs. segments and
   circles in fixed 60 Hz frames with speed-based substeps, written here, deterministic (no Math.random, no wall clock):
   the same shot at the same hole frame always ends in the same place, which is what the shot search (solve) relies on
   to prove a hole can be holed within par. Everything is drawn in code. See README.md. */
(function (root) {
  'use strict';
  var VERSION = '1.0.0';
  var STEP = 1000 / 60, FPS = 60, TAU = Math.PI * 2;
  var BALL_R = 4.5, CUP_R = 7.5, WALL_T = 3.5, MAX_FRAMES = 900, WATER_DELAY = 54, WATER_IN = 10;   // the ball splashes 10 units past a pond's edge (the rim is 3.2 wide)
  // Parameters (README "Parameters"). Physics in world units (a hole is up to about 360 x 220 units) and seconds.
  var DEFAULTS = {
    greenSpeed: 1,     // x: higher = faster green (less rolling friction)
    bounce: 0.78,      // wall restitution
    sandDrag: 1,       // x sand friction
    slopeForce: 1,     // x every slope's push
    millSpeed: 1,      // x windmill turn rate
    maxPower: 430,     // ball speed at full power, units / s
    cupSpeed: 200,     // faster than this the ball skips over the cup
    preview: 1,        // dotted preview length: 0 off, 1 normal, 2 long
    maxStrokes: 7,     // strokes before the hole is picked up (scored as this many)
    intro: 72,         // frames of the hole banner before the first shot
    gap: 54,           // frames between the ball resting and the next shot (settle + aim)
    holes: 0,          // play the first N holes of the course (0 = all)
    ui: 1              // UI scale
  };
  function num(v, d) { return v == null || v === '' || isNaN(+v) ? d : +v; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function hashStr(s) { s = String(s); var h = 2166136261; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function mkRng(seed) { var s = (seed >>> 0) || 1; return function () { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
  function h2(x, y, k) { var h = Math.imul((x | 0) * 374761393 + (y | 0) * 668265263 + (k | 0) * 2147483647, 1274126177) >>> 0; h ^= h >>> 13; h = Math.imul(h, 1274126177) >>> 0; return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function ease(t) { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); }
  function easeOut(t) { t = clamp(t, 0, 1); return 1 - (1 - t) * (1 - t) * (1 - t); }
  function copy(o) { return JSON.parse(JSON.stringify(o)); }
  var TRUNC = { n: 0, list: [] };

  /* ---------- geometry ---------- */
  function inPoly(poly, x, y) {
    var c = false;
    for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      var xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
    }
    return c;
  }
  function bboxOf(pts) {
    var b = { x0: 1e9, y0: 1e9, x1: -1e9, y1: -1e9 };
    for (var i = 0; i < pts.length; i++) { var p = pts[i]; if (p[0] < b.x0) b.x0 = p[0]; if (p[1] < b.y0) b.y0 = p[1]; if (p[0] > b.x1) b.x1 = p[0]; if (p[1] > b.y1) b.y1 = p[1]; }
    return b;
  }
  function segDist(x1, y1, x2, y2, px, py) {
    var dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy, u = l2 > 0 ? ((px - x1) * dx + (py - y1) * dy) / l2 : 0;
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    var qx = x1 + dx * u - px, qy = y1 + dy * u - py; return Math.sqrt(qx * qx + qy * qy);
  }
  function closedSegs(poly, t, out, kind, owner, e) {
    for (var i = 0; i < poly.length; i++) { var a = poly[i], b = poly[(i + 1) % poly.length]; out.push([a[0], a[1], b[0], b[1], t, kind, owner, e]); }
  }
  function openSegs(line, t, out, kind, owner, e) {
    for (var i = 0; i + 1 < line.length; i++) { var a = line[i], b = line[i + 1]; out.push([a[0], a[1], b[0], b[1], t, kind, owner, e]); }
  }

  /* ---------- obstacle types (a registry: built-ins here, more through options.types / GAME.addObstacle) ----------
     A type is plain functions of the obstacle's data o and the hole time t (frames since the hole started, fractional
     inside a frame). Everything must be a pure function of (o, t): no Math.random, no clock, no state.
       solid(o)        -> {segs: [[x1, y1, x2, y2, halfThickness]], circles: [[x, y, r]]}   shapes that never move
       moving(o, t, P) -> {segs: [...], circles: [...]}   shapes at time t (P = live parameters, e.g. P.millSpeed)
       ground(o, x, y) -> null | {decel, ax, ay, water}   optional ground effect at a point (units / s^2)
       bounce (0.2..1.3, default 0.78), kick (extra units / s along the normal on every hit, default 0)
       draw(ctx, o, t, info) under the ball, drawTop(ctx, o, t, info) over it (world units; info.hit = frames since the
       ball last hit it, info.P, info.shadow = a colour for cast shadows); box(o) -> {x, y, w, h} for anchors.
     The module computes a moving shape's surface velocity itself (finite difference over a quarter frame). */
  function millAngle(o, t, P) {
    var period = Math.max(0.6, num(o.period, 3.2)), dir = o.dir === -1 ? -1 : 1;
    return num(o.phase, 0) * TAU + dir * (t / FPS) * TAU / period * num(P && P.millSpeed, 1);
  }
  var TYPES = {
    windmill: {
      name: 'Windmill',
      solid: function (o) {
        var hs = o.house || [o.x - 17, o.y - 40, 34, 42], x = hs[0], y = hs[1], w = hs[2], h = hs[3], segs = [];
        closedSegs([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], 1.2, segs);
        return { segs: segs.map(function (s) { return [s[0], s[1], s[2], s[3], s[4]]; }), circles: [[o.x, o.y, 5]] };
      },
      moving: function (o, t, P) {
        var n = Math.max(2, Math.min(6, o.sails | 0 || 4)), L = num(o.r, 44), a0 = millAngle(o, t, P), segs = [];
        for (var i = 0; i < n; i++) { var a = a0 + i * TAU / n, c = Math.cos(a), s = Math.sin(a); segs.push([o.x + c * 6, o.y + s * 6, o.x + c * L, o.y + s * L, 3]); }
        return { segs: segs, circles: [] };
      },
      bounce: 0.62,
      box: function (o) { var L = num(o.r, 44); return { x: o.x - L, y: o.y - L, w: L * 2, h: L * 2 }; }
    },
    bumper: {
      name: 'Bumper',
      solid: function (o) { return { segs: [], circles: [[o.x, o.y, num(o.r, 8)]] }; },
      bounce: 0.95, kick: 70,
      box: function (o) { var r = num(o.r, 8); return { x: o.x - r, y: o.y - r, w: r * 2, h: r * 2 }; }
    }
  };

  /* ---------- the course: plain JSON, one object per hole (README "Holes are data") ---------- */
  var COURSE = [
    {"id": "garden-gate", "name": "Garden Gate", "par": 2, "outline": [[40, 60], [320, 60], [340, 80], [340, 140], [320, 160], [40, 160], [20, 140], [20, 80]], "blocks": [[[176, 90], [196, 110], [176, 130], [156, 110]]], "tee": [60, 110], "cup": [292, 110]},
    {"id": "hedge-bend", "name": "Hedge Bend", "par": 2, "outline": [[20, 40], [262, 40], [300, 78], [300, 200], [230, 200], [230, 110], [20, 110]], "tee": [55, 75], "cup": [265, 172]},
    {"id": "bunker-run", "name": "Bunker Run", "par": 3, "outline": [[20, 40], [270, 40], [340, 72], [340, 148], [270, 180], [20, 180]], "blocks": [[[150, 92], [192, 92], [192, 128], [150, 128]]], "zones": [{"type": "sand", "poly": [[232, 62], [262, 56], [284, 74], [282, 104], [270, 130], [244, 140], [222, 122], [218, 88]]}], "tee": [50, 140], "cup": [305, 92]},
    {"id": "tilted-green", "name": "Tilted Green", "par": 2, "outline": [[20, 60], [290, 40], [340, 56], [340, 160], [70, 180], [20, 164]], "zones": [{"type": "slope", "poly": [[110, 40], [250, 40], [250, 180], [110, 180]], "dir": [0, 1], "force": 1.35}], "obstacles": [{"type": "bumper", "x": 180, "y": 92, "r": 8}], "tee": [50, 140], "cup": [300, 74]},
    {"id": "mill-lane", "name": "Mill Lane", "par": 3, "outline": [[40, 50], [320, 50], [340, 70], [340, 150], [320, 170], [40, 170], [20, 150], [20, 70]], "walls": [[[180, 50], [180, 98]], [[180, 128], [180, 170]]], "obstacles": [{"type": "windmill", "x": 180, "y": 86, "r": 34, "sails": 4, "period": 3.2, "dir": -1, "house": [163, 50, 34, 38]}], "tee": [50, 113], "cup": [292, 113]},
    {"id": "bumper-garden", "name": "Bumper Garden", "par": 3, "outline": [[20, 30], [310, 30], [340, 60], [340, 190], [50, 190], [20, 160]], "blocks": [[[88, 58], [114, 58], [114, 104], [88, 104]]], "obstacles": [{"type": "bumper", "x": 150, "y": 128, "r": 9}, {"type": "bumper", "x": 186, "y": 84, "r": 9}, {"type": "bumper", "x": 222, "y": 140, "r": 9}, {"type": "bumper", "x": 256, "y": 96, "r": 9}, {"type": "bumper", "x": 160, "y": 52, "r": 8}, {"type": "bumper", "x": 274, "y": 46, "r": 7}], "tee": [50, 160], "cup": [300, 64]},
    {"id": "lily-pond", "name": "Lily Pond", "par": 3, "outline": [[20, 30], [340, 30], [340, 190], [20, 190]], "zones": [{"type": "water", "poly": [[126, 30], [236, 30], [236, 72], [218, 92], [144, 92], [126, 76]]}, {"type": "water", "poly": [[144, 128], [218, 128], [236, 146], [236, 190], [126, 190], [126, 144]]}], "tee": [50, 160], "cup": [300, 62]},
    {"id": "switchback", "name": "Switchback", "par": 3, "outline": [[20, 20], [320, 20], [340, 40], [340, 200], [40, 200], [20, 180]], "walls": [[[20, 80], [255, 80]], [[105, 140], [340, 140]]], "zones": [{"type": "slope", "poly": [[110, 84], [250, 84], [250, 136], [110, 136]], "dir": [-1, 0], "force": 1.0}], "tee": [50, 50], "cup": [300, 172]},
    {"id": "old-mill", "name": "The Old Mill", "par": 3, "outline": [[40, 20], [320, 20], [340, 40], [340, 200], [40, 200], [20, 180], [20, 40]], "walls": [[[200, 20], [200, 96]], [[200, 126], [200, 200]]], "blocks": [[[70, 96], [122, 96], [122, 124], [70, 124]]], "zones": [{"type": "sand", "poly": [[96, 34], [150, 30], [172, 52], [160, 80], [118, 84], [92, 62]]}, {"type": "slope", "poly": [[204, 20], [340, 20], [340, 200], [204, 200]], "dir": [0, 1], "force": 0.9}], "obstacles": [{"type": "windmill", "x": 200, "y": 84, "r": 34, "sails": 4, "period": 3.2, "phase": 0.1, "dir": -1, "house": [183, 44, 34, 40]}, {"type": "bumper", "x": 140, "y": 160, "r": 9}, {"type": "bumper", "x": 262, "y": 112, "r": 9}, {"type": "bumper", "x": 300, "y": 152, "r": 8}], "tee": [45, 175], "cup": [300, 55]}
  ];

  // Problems with a hole definition (empty list = fine). types = the obstacle registry the hole will be played with.
  function validate(hole, types) {
    var P = [], T = types || TYPES;
    function fin(v) { return typeof v === 'number' && isFinite(v); }
    function pt(p) { return p && p.length >= 2 && fin(p[0]) && fin(p[1]); }
    if (!hole || typeof hole !== 'object') return ['not an object'];
    if (!hole.id || typeof hole.id !== 'string') P.push('id missing');
    if (!hole.name) P.push('name missing');
    if (!(hole.par >= 1 && hole.par <= 9 && (hole.par | 0) === hole.par)) P.push('par must be an integer 1-9');
    if (!hole.outline || hole.outline.length < 3 || !hole.outline.every(pt)) { P.push('outline needs 3+ points'); return P; }
    if (!pt(hole.tee)) P.push('tee missing'); if (!pt(hole.cup)) P.push('cup missing');
    var bb = bboxOf(hole.outline);
    if (bb.x1 - bb.x0 > 520 || bb.y1 - bb.y0 > 400) P.push('outline larger than 520 x 400 units');
    (hole.walls || []).forEach(function (w, i) { if (!w || w.length < 2 || !w.every(pt)) P.push('walls[' + i + '] needs 2+ points'); });
    (hole.blocks || []).forEach(function (w, i) { if (!w || w.length < 3 || !w.every(pt)) P.push('blocks[' + i + '] needs 3+ points'); });
    (hole.zones || []).forEach(function (z, i) {
      if (!z || ['sand', 'slope', 'water'].indexOf(z.type) < 0) P.push('zones[' + i + '].type must be sand, slope or water');
      else if (!z.poly || z.poly.length < 3 || !z.poly.every(pt)) P.push('zones[' + i + '].poly needs 3+ points');
      else if (z.type === 'slope' && !pt(z.dir)) P.push('zones[' + i + '].dir missing');
    });
    (hole.obstacles || []).forEach(function (o, i) { if (!o || !T[o.type]) P.push('obstacles[' + i + ']: unknown type ' + (o && o.type)); else if (!fin(o.x) || !fin(o.y)) P.push('obstacles[' + i + ']: x, y missing'); });
    ['tee', 'cup'].forEach(function (k) {
      var p = hole[k]; if (!pt(p)) return;
      if (!inPoly(hole.outline, p[0], p[1])) P.push(k + ' outside the outline');
      (hole.blocks || []).forEach(function (b) { if (b && b.length > 2 && inPoly(b, p[0], p[1])) P.push(k + ' inside a block'); });
      (hole.zones || []).forEach(function (z) { if (z && z.type === 'water' && z.poly && inPoly(z.poly, p[0], p[1])) P.push(k + ' in water'); });
    });
    return P;
  }

  /* ---------- physics: circle vs. segments and circles, fixed 60 Hz frames, speed-based substeps ----------
     A hole is compiled once per (hole, types, parameters). The ball state is {x, y, vx, vy}. stepFrame() advances one
     60 Hz frame at hole time f (frames since the hole started); moving shapes are evaluated at f + s / n inside it. The
     same function drives live play, the preview, the shot search and the checks, so they always agree. */
  function compile(hole, types, P) {
    var T = types || TYPES, raw = [], circles = [], movers = [], groundObs = [], obs = [];
    closedSegs(hole.outline, WALL_T, raw, 'wall', 'wall', null);
    (hole.walls || []).forEach(function (w) { openSegs(w, WALL_T, raw, 'wall', 'wall', null); });
    (hole.blocks || []).forEach(function (b) { closedSegs(b, WALL_T, raw, 'wall', 'block', null); });
    (hole.obstacles || []).forEach(function (o, i) {
      var def = T[o.type]; if (!def) return;
      var id = o.id || (o.type + '-' + i), e = num(def.bounce, 0.78), kick = num(def.kick, 0);
      obs.push({ id: id, o: o, def: def, hit: -999 });
      var s = null; try { s = def.solid ? def.solid(o) : null; } catch (x) { s = null; }
      if (s) {
        (s.segs || []).forEach(function (q) { raw.push([q[0], q[1], q[2], q[3], num(q[4], 2), 'obstacle', id, e, kick]); });
        (s.circles || []).forEach(function (c) { circles.push({ x: c[0], y: c[1], r: c[2], owner: id, e: e, kick: kick }); });
      }
      if (def.moving) { var bx = null; try { bx = def.box ? def.box(o) : null; } catch (x) { bx = null; } movers.push({ id: id, o: o, def: def, e: e, kick: kick, box: bx }); }
      if (def.ground) groundObs.push({ id: id, o: o, def: def });
    });
    var segs = raw.map(function (q) {
      var dx = q[2] - q[0], dy = q[3] - q[1];
      return { x1: q[0], y1: q[1], x2: q[2], y2: q[3], dx: dx, dy: dy, l2: dx * dx + dy * dy, t: q[4], kind: q[5], owner: q[6], e: q[7] == null ? null : q[7], kick: q[8] || 0 };
    });
    var bb = bboxOf(hole.outline);
    var zones = (hole.zones || []).map(function (z, i) {
      var d = z.dir || [0, 0], l = Math.sqrt(d[0] * d[0] + d[1] * d[1]) || 1, f = num(z.force, 1) * 80 * num(P.slopeForce, 1);
      return { type: z.type, id: z.id || z.type + '-' + i, poly: z.poly, bb: bboxOf(z.poly), ax: z.type === 'slope' ? d[0] / l * f : 0, ay: z.type === 'slope' ? d[1] / l * f : 0 };
    });
    // broadphase: a uniform grid of 20-unit cells, each listing the static segments within reach of a ball centre in it
    var CS = 20, gx0 = bb.x0 - 30, gy0 = bb.y0 - 30, gnx = Math.ceil((bb.x1 - bb.x0 + 60) / CS) + 1, gny = Math.ceil((bb.y1 - bb.y0 + 60) / CS) + 1, cells = [];
    for (var c = 0; c < gnx * gny; c++) cells.push([]);
    segs.forEach(function (s, k) {
      var m = s.t + BALL_R + 2, i0 = Math.max(0, Math.floor((Math.min(s.x1, s.x2) - m - gx0) / CS)), i1 = Math.min(gnx - 1, Math.floor((Math.max(s.x1, s.x2) + m - gx0) / CS));
      var j0 = Math.max(0, Math.floor((Math.min(s.y1, s.y2) - m - gy0) / CS)), j1 = Math.min(gny - 1, Math.floor((Math.max(s.y1, s.y2) + m - gy0) / CS));
      for (var j = j0; j <= j1; j++) for (var i = i0; i <= i1; i++) if (segDist(s.x1, s.y1, s.x2, s.y2, gx0 + (i + 0.5) * CS, gy0 + (j + 0.5) * CS) < m + CS * 0.71) cells[j * gnx + i].push(k);
    });
    return {
      def: hole, id: hole.id, name: hole.name, par: hole.par, tee: hole.tee, cup: hole.cup, outline: hole.outline, blocks: hole.blocks || [],
      segs: segs, circles: circles, movers: movers, groundObs: groundObs, obs: obs, zones: zones, bb: bb, P: P,
      grid: { cs: CS, x0: gx0, y0: gy0, nx: gnx, ny: gny, cells: cells },
      decel: 115 / Math.max(0.2, num(P.greenSpeed, 1)), sandDecel: 620 * num(P.sandDrag, 1), wallE: num(P.bounce, 0.78), field: null
    };
  }

  function polyEdgeDist(poly, x, y) { var d = 1e9; for (var i = 0; i < poly.length; i++) { var a = poly[i], b = poly[(i + 1) % poly.length], q = segDist(a[0], a[1], b[0], b[1], x, y); if (q < d) d = q; } return d; }
  // ground under a point: friction (units / s^2), slope push, water
  function ground(H, x, y) {
    var g = { decel: H.decel, ax: 0, ay: 0, water: false, sand: false, slope: false };
    for (var i = 0; i < H.zones.length; i++) {
      var z = H.zones[i], b = z.bb;
      if (x < b.x0 || x > b.x1 || y < b.y0 || y > b.y1 || !inPoly(z.poly, x, y)) continue;
      if (z.type === 'sand') { g.decel = H.sandDecel; g.sand = true; }
      else if (z.type === 'slope') { g.ax += z.ax; g.ay += z.ay; g.slope = true; }
      else if (z.type === 'water') { if (polyEdgeDist(z.poly, x, y) >= WATER_IN) g.water = true; }   // past the stone rim: the ball is over the water
    }
    for (var k = 0; k < H.groundObs.length; k++) {
      var o = H.groundObs[k], r = null; try { r = o.def.ground(o.o, x, y); } catch (e) { r = null; }
      if (!r) continue;
      if (r.decel != null) g.decel = num(r.decel, g.decel); g.ax += num(r.ax, 0); g.ay += num(r.ay, 0); if (r.water) g.water = true;
    }
    return g;
  }

  function hitSeg(H, b, x1, y1, x2, y2, th, e, vsx, vsy, kick, owner, kind, out) {
    var dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy, u = l2 > 0 ? ((b.x - x1) * dx + (b.y - y1) * dy) / l2 : 0;
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    var qx = x1 + dx * u, qy = y1 + dy * u, nx = b.x - qx, ny = b.y - qy, d2 = nx * nx + ny * ny, R = BALL_R + th;
    if (d2 >= R * R) return -1;
    var d = Math.sqrt(d2);
    if (d < 1e-7) { nx = -dy; ny = dx; d = Math.sqrt(l2) || 1; if (nx * b.vx + ny * b.vy > 0) { nx = -nx; ny = -ny; } }
    nx /= d; ny /= d;
    b.x = qx + nx * R; b.y = qy + ny * R;
    var rvx = b.vx - vsx, rvy = b.vy - vsy, vn = rvx * nx + rvy * ny;
    if (vn < 0) {
      var tx = rvx - vn * nx, ty = rvy - vn * ny, vn2 = -vn * (e == null ? H.wallE : e) + (kick && -vn > 20 ? kick : 0);
      b.vx = nx * vn2 + tx * 0.97 + vsx; b.vy = ny * vn2 + ty * 0.97 + vsy;
      if (out && out.bumps && -vn > 18) out.bumps.push({ owner: owner, kind: kind, x: qx, y: qy, nx: nx, ny: ny, speed: -vn });
    }
    return u;
  }

  function collide(H, b, t, out) {
    var G = H.grid, i = Math.floor((b.x - G.x0) / G.cs), j = Math.floor((b.y - G.y0) / G.cs), k, s;
    for (var pass = 0; pass < 2; pass++) {
      if (i >= 0 && j >= 0 && i < G.nx && j < G.ny) {
        var list = G.cells[j * G.nx + i];
        for (k = 0; k < list.length; k++) { s = H.segs[list[k]]; hitSeg(H, b, s.x1, s.y1, s.x2, s.y2, s.t, s.e, 0, 0, s.kick, s.owner, s.kind, pass ? null : out); }
      }
      for (k = 0; k < H.circles.length; k++) {
        var c = H.circles[k], dx = b.x - c.x, dy = b.y - c.y, R = BALL_R + c.r, d2 = dx * dx + dy * dy;
        if (d2 >= R * R) continue;
        var d = Math.sqrt(d2) || 1e-6, nx = dx / d, ny = dy / d; b.x = c.x + nx * R; b.y = c.y + ny * R;
        var vn = b.vx * nx + b.vy * ny;
        if (vn < 0) {
          var tx = b.vx - vn * nx, ty = b.vy - vn * ny, vn2 = -vn * c.e + (c.kick && -vn > 20 ? c.kick : 0);
          b.vx = nx * vn2 + tx * 0.97; b.vy = ny * vn2 + ty * 0.97;
          if (out && out.bumps && !pass && -vn > 18) out.bumps.push({ owner: c.owner, kind: 'obstacle', x: c.x + nx * c.r, y: c.y + ny * c.r, nx: nx, ny: ny, speed: -vn });
        }
      }
      for (k = 0; k < H.movers.length; k++) {
        var m = H.movers[k], bx = m.box;
        if (bx && (b.x < bx.x - 12 || b.y < bx.y - 12 || b.x > bx.x + bx.w + 12 || b.y > bx.y + bx.h + 12)) continue;
        var A = null, B = null; try { A = m.def.moving(m.o, t, H.P); B = m.def.moving(m.o, t + 0.25, H.P); } catch (e) { A = null; }
        if (!A) continue;
        var sa = A.segs || [], sb = (B && B.segs) || sa, ca = A.circles || [], cb = (B && B.circles) || ca, q;
        for (q = 0; q < sa.length; q++) {
          var g = sa[q], g2 = sb[q] || g, th = num(g[4], 2);
          // surface velocity at the contact: the same point of the shape a quarter frame later
          var dx2 = g[2] - g[0], dy2 = g[3] - g[1], l2 = dx2 * dx2 + dy2 * dy2, u = l2 > 0 ? clamp(((b.x - g[0]) * dx2 + (b.y - g[1]) * dy2) / l2, 0, 1) : 0;
          var px = g[0] + dx2 * u, py = g[1] + dy2 * u, p2x = g2[0] + (g2[2] - g2[0]) * u, p2y = g2[1] + (g2[3] - g2[1]) * u;
          var vsx = (p2x - px) * 4 * FPS, vsy = (p2y - py) * 4 * FPS;
          hitSeg(H, b, g[0], g[1], g[2], g[3], th, m.e, vsx, vsy, m.kick, m.id, 'obstacle', pass ? null : out);
        }
        for (q = 0; q < ca.length; q++) {
          var cc = ca[q], cc2 = cb[q] || cc;
          hitSeg(H, b, cc[0], cc[1], cc[0], cc[1], cc[2], m.e, (cc2[0] - cc[0]) * 4 * FPS, (cc2[1] - cc[1]) * 4 * FPS, m.kick, m.id, 'obstacle', pass ? null : out);
        }
      }
      i = Math.floor((b.x - G.x0) / G.cs); j = Math.floor((b.y - G.y0) / G.cs);
    }
  }

  function newBall(x, y, vx, vy) { return { x: x, y: y, vx: vx || 0, vy: vy || 0, still: 0, ax0: x, ay0: y, sand: false, slope: false }; }

  // One 60 Hz frame at hole time f. Returns null (rolling), 'rest', 'holed' or 'water'. out.bumps (if an array) collects contacts.
  function stepFrame(H, b, f, out) {
    var P = H.P, sp = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
    var n = Math.max(1, Math.min(16, Math.ceil(sp / FPS / (BALL_R * 0.4)))), h = 1 / FPS / n, g = null, cx, cy, cd, v;
    for (var s = 0; s < n; s++) {
      var t = f + s / n;
      g = ground(H, b.x, b.y);
      if (g.water) return 'water';
      b.sand = g.sand; b.slope = g.slope;
      b.vx += g.ax * h; b.vy += g.ay * h;
      cx = H.cup[0] - b.x; cy = H.cup[1] - b.y; cd = Math.sqrt(cx * cx + cy * cy);
      if (cd < CUP_R + 2 && cd > 1e-6) { var pull = 360 * (1 - cd / (CUP_R + 2)); b.vx += cx / cd * pull * h; b.vy += cy / cd * pull * h; }
      v = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
      var dv = g.decel * h;
      if (v <= dv) { b.vx = 0; b.vy = 0; } else { var k = (v - dv) / v; b.vx *= k; b.vy *= k; }
      b.x += b.vx * h; b.y += b.vy * h;
      collide(H, b, t, out);
      cx = H.cup[0] - b.x; cy = H.cup[1] - b.y; cd = Math.sqrt(cx * cx + cy * cy); v = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
      if (cd < CUP_R - 2 && v < num(P.cupSpeed, 200)) return 'holed';
    }
    v = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
    var push = g ? Math.sqrt(g.ax * g.ax + g.ay * g.ay) : 0;
    if (push < (g ? g.decel : H.decel) * 0.95) { if (v < 4) { b.vx = 0; b.vy = 0; return 'rest'; } b.still = 0; return null; }
    // a slope steeper than friction: rest when the ball has stayed within 1.2 units for 24 frames (pinned in a corner)
    var mx = b.x - b.ax0, my = b.y - b.ay0;
    if (mx * mx + my * my > 1.44) { b.ax0 = b.x; b.ay0 = b.y; b.still = 0; } else if (++b.still > 24) { b.vx = 0; b.vy = 0; return 'rest'; }
    return null;
  }

  // shot = [angle in half degrees (0 = +x, 180 = +y), power 1-100 (% of maxPower), wait frames]; from = {x, y, frame}
  // -> {x, y, frame, holed, water, timeout, path?, bumps?}. A water ball returns to `from` WATER_DELAY frames later.
  function shotVel(H, shot) { var a = (shot[0] | 0) * Math.PI / 360, p = clamp(shot[1] | 0, 1, 100) / 100 * num(H.P.maxPower, 430); return [Math.cos(a) * p, Math.sin(a) * p]; }
  function simulate(H, from, shot, opts) {
    opts = opts || {};
    var v = shotVel(H, shot), f = from.frame + (shot[2] | 0), b = newBall(from.x, from.y, v[0], v[1]);
    var path = opts.path ? [from.x, from.y] : null, out = { bumps: opts.bumps ? [] : null }, maxF = opts.maxFrames || MAX_FRAMES;
    for (var i = 0; i < maxF; i++) {
      var r = stepFrame(H, b, f, out);
      if (path) path.push(b.x, b.y);
      if (r === 'holed') return { holed: true, x: H.cup[0], y: H.cup[1], frame: f, path: path, bumps: out.bumps, shotFrame: from.frame + (shot[2] | 0) };
      if (r === 'water') return { water: true, x: from.x, y: from.y, wx: b.x, wy: b.y, frame: f + WATER_DELAY, path: path, bumps: out.bumps, shotFrame: from.frame + (shot[2] | 0) };
      if (r === 'rest') return { x: b.x, y: b.y, frame: f, path: path, bumps: out.bumps, shotFrame: from.frame + (shot[2] | 0) };
      if (opts.untilBumps && out.bumps && out.bumps.length >= opts.untilBumps) return { x: b.x, y: b.y, frame: f, path: path, bumps: out.bumps, cut: true };
      f++;
    }
    return { x: b.x, y: b.y, frame: f, timeout: !opts.maxFrames, cut: !!opts.maxFrames, path: path, bumps: out.bumps };
  }

  /* ---------- the shot search: proves a hole can be holed within par ----------
     A distance field (Dijkstra over 4-unit cells around walls, blocks and water; sand costs 3x) ranks resting balls.
     Breadth by strokes: from each kept position try every shot of a grid (3 degree steps x 12 powers) plus a fine fan
     toward the cup (1 degree x 24 powers), at a few waits when the hole has moving obstacles; keep the best `beam`
     distinct positions; the first holed shot ends the search (fewest strokes the search can find). Deterministic. */
  function heapPush(h, k, v) { h.push([k, v]); var i = h.length - 1; while (i > 0) { var p = (i - 1) >> 1; if (h[p][0] <= h[i][0]) break; var t = h[p]; h[p] = h[i]; h[i] = t; i = p; } }
  function heapPop(h) { var top = h[0], last = h.pop(); if (h.length) { h[0] = last; var i = 0; for (;;) { var l = i * 2 + 1, r = l + 1, m = i; if (l < h.length && h[l][0] < h[m][0]) m = l; if (r < h.length && h[r][0] < h[m][0]) m = r; if (m === i) break; var t = h[m]; h[m] = h[i]; h[i] = t; i = m; } } return top; }
  function field(H) {
    if (H.field) return H.field;
    var cs = 4, bb = H.bb, x0 = bb.x0, y0 = bb.y0, nx = Math.ceil((bb.x1 - x0) / cs) + 1, ny = Math.ceil((bb.y1 - y0) / cs) + 1, N = nx * ny;
    var cost = new Float64Array(N), dist = new Float64Array(N), i, j, k;
    for (j = 0; j < ny; j++) for (i = 0; i < nx; i++) {
      var x = x0 + i * cs, y = y0 + j * cs, c = 1;
      if (!inPoly(H.outline, x, y)) c = 0;
      for (k = 0; c && k < H.blocks.length; k++) if (inPoly(H.blocks[k], x, y)) c = 0;
      for (k = 0; c && k < H.segs.length; k++) { var s = H.segs[k]; if (segDist(s.x1, s.y1, s.x2, s.y2, x, y) < BALL_R + s.t - 0.5) c = 0; }
      for (k = 0; c && k < H.circles.length; k++) { var q = H.circles[k]; if (Math.sqrt((x - q.x) * (x - q.x) + (y - q.y) * (y - q.y)) < BALL_R + q.r - 0.5) c = 0; }
      if (c) { var g = ground(H, x, y); if (g.water) c = 0; else if (g.sand) c = 3; }
      cost[j * nx + i] = c; dist[j * nx + i] = 1e9;
    }
    var ci = clamp(Math.round((H.cup[0] - x0) / cs), 0, nx - 1), cj = clamp(Math.round((H.cup[1] - y0) / cs), 0, ny - 1), hp = [];
    dist[cj * nx + ci] = 0; heapPush(hp, 0, cj * nx + ci);
    var D = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.4142], [1, -1, 1.4142], [-1, 1, 1.4142], [-1, -1, 1.4142]];
    while (hp.length) {
      var top = heapPop(hp), d = top[0], id = top[1]; if (d > dist[id]) continue;
      var ii = id % nx, jj = (id - ii) / nx;
      for (k = 0; k < 8; k++) {
        var a = ii + D[k][0], bj = jj + D[k][1]; if (a < 0 || bj < 0 || a >= nx || bj >= ny) continue;
        var n2 = bj * nx + a; if (!cost[n2]) continue;
        var nd = d + D[k][2] * cs * (cost[n2] + cost[id]) / 2; if (nd < dist[n2]) { dist[n2] = nd; heapPush(hp, nd, n2); }
      }
    }
    H.field = { cs: cs, x0: x0, y0: y0, nx: nx, ny: ny, dist: dist, cost: cost };
    return H.field;
  }
  function fieldAt(F, x, y) {
    var i = Math.round((x - F.x0) / F.cs), j = Math.round((y - F.y0) / F.cs), best = 1e9;
    for (var r = 0; r <= 3 && best >= 1e9; r++) for (var dj = -r; dj <= r; dj++) for (var di = -r; di <= r; di++) {
      var a = i + di, b = j + dj; if (a < 0 || b < 0 || a >= F.nx || b >= F.ny) continue;
      var d = F.dist[b * F.nx + a] + (Math.abs(di) + Math.abs(dj)) * F.cs; if (d < best) best = d;
    }
    return best;
  }
  var GRID_POWERS = [8, 14, 20, 27, 34, 42, 50, 59, 68, 78, 89, 100];
  function shotList(H, node, waits) {
    var list = [], seen = {}, w, a, p, k;
    var ta = Math.round(Math.atan2(H.cup[1] - node.y, H.cup[0] - node.x) * 360 / Math.PI);
    for (k = 0; k < waits.length; k++) {
      w = waits[k];
      for (a = -20; a <= 20; a += 2) for (p = 6; p <= 100; p += 4) add(((ta + a) % 720 + 720) % 720, p, w);
      for (a = 0; a < 720; a += 6) for (p = 0; p < GRID_POWERS.length; p++) add(a, GRID_POWERS[p], w);
    }
    function add(a, p, w) { var key = a * 1000 + p + w * 100000; if (seen[key]) return; seen[key] = 1; list.push([a, p, w]); }
    return list;
  }
  function solve(H, opts) {
    opts = opts || {};
    var maxS = opts.maxStrokes || H.par, minS = opts.minStrokes || 1, K = opts.beam || 5, F = field(H), sims = 0, P = H.P;
    var waits = opts.waits || (H.movers.length ? [0, 12, 24, 36] : [0]);
    var start = opts.from ? { x: opts.from.x, y: opts.from.y, frame: opts.from.frame, plan: [], trace: [] } : { x: H.tee[0], y: H.tee[1], frame: num(P.intro, 72), plan: [], trace: [] };
    var frontier = [start], budget = opts.budget || 400000, best = { d: fieldAt(F, start.x, start.y), node: start };
    for (var depth = 1; depth <= maxS; depth++) {
      var cands = [];
      for (var n = 0; n < frontier.length; n++) {
        var node = frontier[n], shots = shotList(H, node, waits);
        for (var s = 0; s < shots.length; s++) {
          if (sims >= budget) return { ok: false, strokes: null, plan: null, sims: sims, best: best.d, budget: true };
          var r = simulate(H, node, shots[s]); sims++;
          if (r.holed && depth < minS) continue;
          if (r.holed) {
            var plan = node.plan.concat([shots[s]]);
            return { ok: plan.length <= H.par, strokes: plan.length, plan: plan, trace: node.trace.concat([[r.x, r.y, r.frame]]), sims: sims };
          }
          if (r.water || r.timeout) continue;
          var d = fieldAt(F, r.x, r.y);
          cands.push({ x: r.x, y: r.y, frame: r.frame + num(P.gap, 54), plan: node.plan.concat([shots[s]]), trace: node.trace.concat([[r.x, r.y, r.frame]]), d: d });
        }
      }
      var buckets = {}, keep = [];
      cands.sort(function (a, b) { return a.d - b.d; });
      for (var c = 0; c < cands.length && keep.length < K; c++) { var key = Math.floor(cands[c].x / 14) + ',' + Math.floor(cands[c].y / 14); if (buckets[key]) continue; buckets[key] = 1; keep.push(cands[c]); }
      if (!keep.length) break;
      if (keep[0].d < best.d) best = { d: keep[0].d, node: keep[0] };
      frontier = keep;
    }
    return { ok: false, strokes: null, plan: null, sims: sims, best: best.d };
  }
  // replay a stored plan: -> {holed, strokes, rests}
  function replay(H, plan) {
    var node = { x: H.tee[0], y: H.tee[1], frame: num(H.P.intro, 72) }, rests = [];
    for (var i = 0; i < plan.length; i++) {
      var r = simulate(H, node, plan[i]); rests.push([r.x, r.y, r.frame, r.water ? 'water' : r.holed ? 'holed' : '']);
      if (r.holed) return { holed: true, strokes: i + 1, rests: rests };
      node = { x: r.x, y: r.y, frame: r.frame + num(H.P.gap, 54) };
    }
    return { holed: false, strokes: plan.length, rests: rests };
  }

  /* ---------- drawing: text and shapes (screen space) ---------- */
  var FONT = '"Trebuchet MS", "Segoe UI", system-ui, -apple-system, sans-serif', SERIF = 'Georgia, "Palatino Linotype", "Book Antiqua", serif';
  function rr(g, x, y, w, h, r) { r = Math.max(0, Math.min(r, w / 2, h / 2)); g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
  function fontOf(o, size) { return (o.italic ? 'italic ' : '') + (o.weight || 700) + ' ' + size.toFixed(2) + 'px ' + (o.font || FONT); }
  // text(g, s, x, y, {size, weight, align, color, ow (outline px), oc, maxW, alpha, font, base}) -> drawn width.
  // A string wider than maxW first shrinks (down to 75%), then is cut with an ellipsis and counted in _truncated().
  function text(g, s, x, y, o) {
    o = o || {}; s = String(s); var size = o.size || 12; g.font = fontOf(o, size);
    var w = g.measureText(s).width;
    if (o.maxW && w > o.maxW) {
      var k = Math.max(0.75, o.maxW / w); size *= k; g.font = fontOf(o, size); w = g.measureText(s).width;
      if (w > o.maxW + 0.5) { TRUNC.n++; if (TRUNC.list.length < 20 && TRUNC.list.indexOf(s) < 0) TRUNC.list.push(s); while (s.length > 1 && g.measureText(s + '\u2026').width > o.maxW) s = s.slice(0, -1); s += '\u2026'; w = g.measureText(s).width; }
    }
    g.textAlign = o.align || 'left'; g.textBaseline = o.base || 'middle';
    var a = g.globalAlpha; if (o.alpha != null) g.globalAlpha = a * o.alpha;
    if (o.ow) { g.lineJoin = 'round'; g.lineWidth = o.ow; g.strokeStyle = o.oc || 'rgba(10,18,12,0.85)'; g.strokeText(s, x, y); }
    g.fillStyle = o.color || '#f6efd9'; g.fillText(s, x, y);
    g.globalAlpha = a; return w;
  }
  function panel(g, x, y, w, h, o) {
    o = o || {};
    g.save(); g.shadowColor = 'rgba(0,0,0,0.38)'; g.shadowBlur = o.blur == null ? 10 : o.blur; g.shadowOffsetY = 3;
    rr(g, x, y, w, h, o.r || 10);
    var gr = g.createLinearGradient(0, y, 0, y + h); gr.addColorStop(0, o.top || '#23382a'); gr.addColorStop(1, o.bottom || '#142219'); g.fillStyle = gr; g.fill();
    g.shadowColor = 'transparent'; g.lineWidth = 1.5; g.strokeStyle = o.line || 'rgba(232,201,120,0.9)'; g.stroke();
    rr(g, x + 3, y + 3, w - 6, h - 6, Math.max(2, (o.r || 10) - 3)); g.lineWidth = 1; g.strokeStyle = 'rgba(255,240,200,0.12)'; g.stroke();
    g.restore();
  }
  function button(g, b, label, o) {
    o = o || {}; var hot = o.hot;
    g.save(); g.shadowColor = 'rgba(0,0,0,0.35)'; g.shadowBlur = 6; g.shadowOffsetY = 2;
    rr(g, b.x, b.y, b.w, b.h, 8);
    var gr = g.createLinearGradient(0, b.y, 0, b.y + b.h); gr.addColorStop(0, hot ? '#f4cf6a' : o.top || '#3c6b45'); gr.addColorStop(1, hot ? '#c8932f' : o.bottom || '#244a2e'); g.fillStyle = gr; g.fill();
    g.shadowColor = 'transparent'; g.lineWidth = 1.4; g.strokeStyle = hot ? '#fff0c0' : 'rgba(232,201,120,0.85)'; g.stroke(); g.restore();
    text(g, label, b.x + b.w / 2, b.y + b.h / 2 + 0.5, { size: o.size || 12.5, weight: 800, align: 'center', color: hot ? '#2a1a06' : '#f8efd6', maxW: b.w - 10 });
  }

  /* ---------- world painting (world units; the camera transform is applied by the caller) ---------- */
  function polyPath(g, poly) { g.beginPath(); g.moveTo(poly[0][0], poly[0][1]); for (var i = 1; i < poly.length; i++) g.lineTo(poly[i][0], poly[i][1]); g.closePath(); }
  function linePath(g, line, closed) { g.beginPath(); g.moveTo(line[0][0], line[0][1]); for (var i = 1; i < line.length; i++) g.lineTo(line[i][0], line[i][1]); if (closed) g.closePath(); }
  function blob(g, x, y, r, col) { g.fillStyle = col; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); }
  function distToOutline(H, x, y) {
    var d = 1e9, o = H.outline;
    for (var i = 0; i < o.length; i++) { var a = o[i], b = o[(i + 1) % o.length]; d = Math.min(d, segDist(a[0], a[1], b[0], b[1], x, y)); }
    return inPoly(o, x, y) ? -d : d;
  }
  // Garden around the course: hedges, trees, flower beds, stepping stones. World-anchored (cells of 26 units hashed with
  // the hole id), so every window size shows the same garden.
  function decorations(H, wr) {
    var out = [], k = hashStr(H.id) % 9973, cs = 26;
    for (var cy = Math.floor(wr.y0 / cs) - 1; cy <= Math.ceil(wr.y1 / cs) + 1; cy++) for (var cx = Math.floor(wr.x0 / cs) - 1; cx <= Math.ceil(wr.x1 / cs) + 1; cx++) {
      var r1 = h2(cx, cy, k), r2 = h2(cx, cy, k + 1), r3 = h2(cx, cy, k + 2), x = (cx + 0.15 + r2 * 0.7) * cs, y = (cy + 0.15 + r3 * 0.7) * cs, d = distToOutline(H, x, y);
      if (d < 12) continue;
      if (r1 < 0.16 && d > 34) out.push({ t: 'tree', x: x, y: y, r: 15 + h2(cx, cy, k + 3) * 9, s: h2(cx, cy, k + 4) });
      else if (r1 < 0.33 && d > 20) out.push({ t: 'hedge', x: x, y: y, r: 8 + h2(cx, cy, k + 3) * 4, s: h2(cx, cy, k + 4) });
      else if (r1 < 0.58) out.push({ t: 'flowers', x: x, y: y, r: 5 + h2(cx, cy, k + 3) * 4, s: h2(cx, cy, k + 4) });
      else if (r1 < 0.66 && d > 16) out.push({ t: 'stone', x: x, y: y, r: 4 + h2(cx, cy, k + 3) * 3, s: h2(cx, cy, k + 4) });
      else out.push({ t: 'tuft', x: x, y: y, r: 3, s: h2(cx, cy, k + 4) });
    }
    out.sort(function (a, b) { var o = { stone: 0, tuft: 1, flowers: 2, hedge: 3, tree: 4 }; return o[a.t] - o[b.t] || a.y - b.y || a.x - b.x; });
    return out;
  }
  var FLOWER = ['#f49ab8', '#f7d65e', '#fbf6ec', '#b89cf2', '#ff8a66'];
  function drawDecor(g, d) {
    var i, a, s = d.s;
    if (d.t === 'tuft') { g.strokeStyle = 'rgba(40,90,30,0.55)'; g.lineWidth = 0.7; for (i = 0; i < 4; i++) { a = -1.9 + i * 0.35 + s; g.beginPath(); g.moveTo(d.x + i - 1.5, d.y + 1.5); g.lineTo(d.x + i - 1.5 + Math.cos(a) * 3.5, d.y + 1.5 + Math.sin(a) * 3.5); g.stroke(); } return; }
    if (d.t === 'stone') {
      g.fillStyle = 'rgba(30,50,20,0.25)'; g.beginPath(); g.ellipse(d.x + 0.8, d.y + 1.2, d.r * 1.15, d.r * 0.8, s, 0, TAU); g.fill();
      g.fillStyle = '#cdc5b3'; g.beginPath(); g.ellipse(d.x, d.y, d.r * 1.15, d.r * 0.8, s, 0, TAU); g.fill();
      g.fillStyle = '#e6dfcf'; g.beginPath(); g.ellipse(d.x - d.r * 0.2, d.y - d.r * 0.2, d.r * 0.7, d.r * 0.45, s, 0, TAU); g.fill();
      g.strokeStyle = 'rgba(90,80,62,0.6)'; g.lineWidth = 0.5; g.beginPath(); g.ellipse(d.x, d.y, d.r * 1.15, d.r * 0.8, s, 0, TAU); g.stroke(); return;
    }
    if (d.t === 'flowers') {
      g.fillStyle = 'rgba(52,110,40,0.55)'; g.beginPath(); g.ellipse(d.x, d.y + 1, d.r * 1.3, d.r, 0, 0, TAU); g.fill();
      var n = 4 + Math.floor(s * 4), col = FLOWER[Math.floor(s * 5) % 5];
      for (i = 0; i < n; i++) {
        var fx = d.x + Math.cos(i * 2.4 + s * 6) * d.r * (0.3 + 0.6 * ((i * 37 % 10) / 10)), fy = d.y + Math.sin(i * 2.4 + s * 6) * d.r * 0.7 * (0.3 + 0.6 * ((i * 53 % 10) / 10));
        for (var p = 0; p < 5; p++) { a = p * TAU / 5 + i; blob(g, fx + Math.cos(a) * 1.05, fy + Math.sin(a) * 1.05, 0.9, col); }
        blob(g, fx, fy, 0.6, '#f2b632');
      }
      return;
    }
    if (d.t === 'hedge') {
      g.fillStyle = 'rgba(20,45,15,0.32)'; g.beginPath(); g.ellipse(d.x + 2.2, d.y + 3, d.r * 1.25, d.r * 0.95, 0, 0, TAU); g.fill();
      for (i = 0; i < 7; i++) { a = i * 0.9 + s * 3; var q = 0.55 + 0.45 * h2(i, s * 1e4, 3); blob(g, d.x + Math.cos(a) * d.r * 0.55 * q, d.y + Math.sin(a) * d.r * 0.42 * q, d.r * (0.45 + 0.25 * h2(i, s * 1e4, 4)), '#2f6b2b'); }
      for (i = 0; i < 6; i++) { a = i * 1.1 + s * 5; var q2 = 0.4 + 0.5 * h2(i, s * 1e4, 5); blob(g, d.x + Math.cos(a) * d.r * 0.4 * q2 - 1, d.y + Math.sin(a) * d.r * 0.32 * q2 - 1.2, d.r * (0.32 + 0.18 * h2(i, s * 1e4, 6)), '#3f8a36'); }
      for (i = 0; i < 4; i++) { a = i * 1.7 + s * 7; blob(g, d.x + Math.cos(a) * d.r * 0.3 - d.r * 0.25, d.y + Math.sin(a) * d.r * 0.22 - d.r * 0.3, d.r * (0.12 + 0.1 * h2(i, s * 1e4, 7)), '#5eab47'); }
      return;
    }
    // tree: cast shadow, layered canopy, light from the upper left
    g.fillStyle = 'rgba(18,40,14,0.30)'; g.beginPath(); g.ellipse(d.x + d.r * 0.45, d.y + d.r * 0.55, d.r * 1.05, d.r * 0.9, 0.3, 0, TAU); g.fill();
    for (i = 0; i < 7; i++) { a = i * TAU / 7 + s * 2; blob(g, d.x + Math.cos(a) * d.r * 0.5, d.y + Math.sin(a) * d.r * 0.5, d.r * 0.55, '#245a24'); }
    blob(g, d.x, d.y, d.r * 0.7, '#2c6a2a');
    for (i = 0; i < 6; i++) { a = i * TAU / 6 + s * 4; blob(g, d.x + Math.cos(a) * d.r * 0.38 - d.r * 0.12, d.y + Math.sin(a) * d.r * 0.38 - d.r * 0.14, d.r * 0.36, '#3a8434'); }
    for (i = 0; i < 4; i++) { a = i * TAU / 4 + s * 6; blob(g, d.x + Math.cos(a) * d.r * 0.22 - d.r * 0.25, d.y + Math.sin(a) * d.r * 0.22 - d.r * 0.28, d.r * 0.2, '#5aa646'); }
    blob(g, d.x - d.r * 0.32, d.y - d.r * 0.36, d.r * 0.1, '#86c95e');
  }
  function railPath(g, line, closed, w, col, dx, dy) {
    g.save(); g.translate(dx || 0, dy || 0); linePath(g, line, closed); g.lineWidth = w; g.strokeStyle = col; g.lineJoin = 'round'; g.lineCap = 'round'; g.stroke(); g.restore();
  }
  function rails(H) {
    var R = [{ line: H.outline, closed: true }];
    (H.def.walls || []).forEach(function (w) { R.push({ line: w, closed: false }); });
    (H.def.blocks || []).forEach(function (b) { R.push({ line: b, closed: true, block: true }); });
    return R;
  }
  function drawRails(g, H) {
    var R = rails(H);
    R.forEach(function (r) { railPath(g, r.line, r.closed, 8.4, 'rgba(18,38,12,0.38)', 1.6, 2.4); });
    R.forEach(function (r) { railPath(g, r.line, r.closed, 7.6, '#6f4322'); });
    R.forEach(function (r) { railPath(g, r.line, r.closed, 5.6, '#b97a42'); });
    R.forEach(function (r) { railPath(g, r.line, r.closed, 3.2, '#d39a5c', -0.5, -0.6); });
    R.forEach(function (r) { railPath(g, r.line, r.closed, 0.9, 'rgba(255,226,170,0.85)', -1.2, -1.5); });
    R.forEach(function (r) {   // posts at the corners and every 40 units
      var L = r.line, n = L.length, pts = [];
      for (var i = 0; i < (r.closed ? n : n - 1); i++) {
        var a = L[i], b = L[(i + 1) % n], len = Math.sqrt((b[0] - a[0]) * (b[0] - a[0]) + (b[1] - a[1]) * (b[1] - a[1])), m = Math.max(1, Math.round(len / 40));
        for (var k = 0; k < m; k++) pts.push([a[0] + (b[0] - a[0]) * k / m, a[1] + (b[1] - a[1]) * k / m]);
      }
      if (!r.closed) pts.push(L[n - 1]);
      pts.forEach(function (p) { blob(g, p[0], p[1], 3.3, '#5a3519'); blob(g, p[0] - 0.4, p[1] - 0.5, 2.5, '#a86a36'); blob(g, p[0] - 0.9, p[1] - 1.0, 0.9, '#e7b47a'); });
    });
  }
  function drawPlanter(g, b, seed) {
    g.save(); polyPath(g, b); g.clip();
    var bb = bboxOf(b); g.fillStyle = '#5b3d26'; g.fillRect(bb.x0, bb.y0, bb.x1 - bb.x0, bb.y1 - bb.y0);
    for (var i = 0; i < 40; i++) { var x = bb.x0 + h2(i, seed, 7) * (bb.x1 - bb.x0), y = bb.y0 + h2(i, seed, 8) * (bb.y1 - bb.y0); blob(g, x, y, 0.6, h2(i, seed, 9) < 0.5 ? '#4a301c' : '#73513a'); }
    var n = Math.max(2, Math.round((bb.x1 - bb.x0) * (bb.y1 - bb.y0) / 260));
    for (i = 0; i < n; i++) {
      var px = bb.x0 + 6 + h2(i, seed, 1) * (bb.x1 - bb.x0 - 12), py = bb.y0 + 6 + h2(i, seed, 2) * (bb.y1 - bb.y0 - 12), r = 5 + h2(i, seed, 3) * 4;
      drawDecor(g, { t: h2(i, seed, 4) < 0.55 ? 'hedge' : 'flowers', x: px, y: py, r: r, s: h2(i, seed, 5) });
    }
    g.restore();
  }
  function drawSand(g, z, seed) {
    var bb = z.bb;
    g.save(); polyPath(g, z.poly); g.fillStyle = '#e6cf93'; g.fill(); g.clip();
    var gr = g.createRadialGradient((bb.x0 + bb.x1) / 2 - 6, (bb.y0 + bb.y1) / 2 - 6, 2, (bb.x0 + bb.x1) / 2, (bb.y0 + bb.y1) / 2, Math.max(bb.x1 - bb.x0, bb.y1 - bb.y0) * 0.7);
    gr.addColorStop(0, 'rgba(255,246,214,0.55)'); gr.addColorStop(1, 'rgba(176,138,72,0.35)'); g.fillStyle = gr; g.fillRect(bb.x0, bb.y0, bb.x1 - bb.x0, bb.y1 - bb.y0);
    g.strokeStyle = 'rgba(166,128,66,0.28)'; g.lineWidth = 0.8;
    for (var r = 6; r < 60; r += 4.5) { g.beginPath(); g.arc((bb.x0 + bb.x1) / 2 + 30, (bb.y0 + bb.y1) / 2 + 40, r + 30, -2.6, -1.2); g.stroke(); }
    for (var i = 0; i < 140; i++) { var x = bb.x0 + h2(i, seed, 11) * (bb.x1 - bb.x0), y = bb.y0 + h2(i, seed, 12) * (bb.y1 - bb.y0); blob(g, x, y, 0.35, h2(i, seed, 13) < 0.5 ? 'rgba(150,112,58,0.55)' : 'rgba(255,250,232,0.7)'); }
    polyPath(g, z.poly); g.lineWidth = 5; g.strokeStyle = 'rgba(140,104,50,0.30)'; g.stroke();
    g.restore();
    polyPath(g, z.poly); g.lineWidth = 1.1; g.strokeStyle = '#a7834c'; g.lineJoin = 'round'; g.stroke();
  }
  function drawWaterBase(g, z, seed) {
    var bb = z.bb;
    g.save(); polyPath(g, z.poly); g.clip();
    var gr = g.createLinearGradient(bb.x0, bb.y0, bb.x1, bb.y1); gr.addColorStop(0, '#3d9ad6'); gr.addColorStop(1, '#22629f'); g.fillStyle = gr; g.fillRect(bb.x0, bb.y0, bb.x1 - bb.x0, bb.y1 - bb.y0);
    polyPath(g, z.poly); g.lineWidth = 9; g.strokeStyle = 'rgba(120,200,240,0.35)'; g.stroke();
    polyPath(g, z.poly); g.lineWidth = 4; g.strokeStyle = 'rgba(14,50,90,0.45)'; g.stroke();
    var n = Math.max(2, Math.round((bb.x1 - bb.x0) * (bb.y1 - bb.y0) / 1500));
    for (var i = 0; i < n; i++) {   // lily pads
      var x = bb.x0 + 10 + h2(i, seed, 21) * (bb.x1 - bb.x0 - 20), y = bb.y0 + 10 + h2(i, seed, 22) * (bb.y1 - bb.y0 - 20), r = 4 + h2(i, seed, 23) * 3, a = h2(i, seed, 24) * TAU;
      if (!inPoly(z.poly, x, y)) continue;
      g.fillStyle = 'rgba(10,40,70,0.35)'; g.beginPath(); g.arc(x + 0.8, y + 1, r, 0, TAU); g.fill();
      g.fillStyle = '#4e9a3c'; g.beginPath(); g.moveTo(x, y); g.arc(x, y, r, a + 0.2, a + TAU - 0.2); g.closePath(); g.fill();
      g.fillStyle = '#6fbf52'; g.beginPath(); g.moveTo(x, y); g.arc(x - 0.5, y - 0.6, r * 0.7, a + 0.3, a + TAU - 0.3); g.closePath(); g.fill();
      if (h2(i, seed, 25) < 0.4) { for (var p = 0; p < 6; p++) blob(g, x + Math.cos(p) * 1.3 + 1, y + Math.sin(p) * 1.3 - 1, 1, '#f7c2d6'); blob(g, x + 1, y - 1, 0.7, '#f5d24e'); }
    }
    g.restore();
    polyPath(g, z.poly); g.lineWidth = 3.2; g.strokeStyle = '#a99f8b'; g.lineJoin = 'round'; g.stroke();
    polyPath(g, z.poly); g.lineWidth = 1.6; g.strokeStyle = '#d8d0bf'; g.stroke();
  }
  function drawSlopeBase(g, z) {
    var bb = z.bb, l = Math.sqrt(z.ax * z.ax + z.ay * z.ay) || 1, ux = z.ax / l, uy = z.ay / l, cx = (bb.x0 + bb.x1) / 2, cy = (bb.y0 + bb.y1) / 2, ext = Math.abs(ux) * (bb.x1 - bb.x0) / 2 + Math.abs(uy) * (bb.y1 - bb.y0) / 2;
    g.save(); polyPath(g, z.poly); g.clip();
    var gr = g.createLinearGradient(cx - ux * ext, cy - uy * ext, cx + ux * ext, cy + uy * ext);
    gr.addColorStop(0, 'rgba(255,255,220,0.16)'); gr.addColorStop(0.5, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(10,50,10,0.22)');
    g.fillStyle = gr; g.fillRect(bb.x0, bb.y0, bb.x1 - bb.x0, bb.y1 - bb.y0); g.restore();
  }
  function drawFelt(g, H, seed) {
    var bb = H.bb;
    // paving kerb around the rails
    linePath(g, H.outline, true); g.lineWidth = 19; g.lineJoin = 'round'; g.strokeStyle = '#b5ab95'; g.stroke();
    linePath(g, H.outline, true); g.lineWidth = 16; g.strokeStyle = '#d8cfba'; g.stroke();
    g.save(); linePath(g, H.outline, true); g.lineWidth = 16; g.setLineDash([0.8, 7.2]); g.strokeStyle = 'rgba(120,108,88,0.55)'; g.stroke(); g.restore();
    g.save(); polyPath(g, H.outline); g.clip();
    g.fillStyle = '#46ad4c'; g.fillRect(bb.x0 - 10, bb.y0 - 10, bb.x1 - bb.x0 + 20, bb.y1 - bb.y0 + 20);
    for (var y = bb.y0 - 20, k = 0; y < bb.y1 + 20; y += 12, k++) if (k % 2) { g.fillStyle = 'rgba(120,214,110,0.20)'; g.fillRect(bb.x0 - 10, y, bb.x1 - bb.x0 + 20, 12); }
    for (var i = 0; i < 900; i++) { var x = bb.x0 + h2(i, seed, 31) * (bb.x1 - bb.x0), yy = bb.y0 + h2(i, seed, 32) * (bb.y1 - bb.y0); blob(g, x, yy, 0.32, h2(i, seed, 33) < 0.5 ? 'rgba(20,90,30,0.35)' : 'rgba(190,255,170,0.25)'); }
    polyPath(g, H.outline); g.lineWidth = 16; g.strokeStyle = 'rgba(10,60,20,0.22)'; g.stroke();
    polyPath(g, H.outline); g.lineWidth = 8; g.strokeStyle = 'rgba(10,60,20,0.18)'; g.stroke();
    g.restore();
  }
  function drawTee(g, H) {
    var t = H.tee, a = Math.atan2(H.cup[1] - t[1], H.cup[0] - t[0]);
    g.save(); g.translate(t[0], t[1]); g.rotate(Math.round(a / (Math.PI / 2)) * Math.PI / 2);
    rr(g, -10.5, -8.5, 21, 17, 3); g.fillStyle = 'rgba(10,40,12,0.35)'; g.fill();
    rr(g, -11, -9, 21, 17, 3); g.fillStyle = '#2b7a39'; g.fill(); g.lineWidth = 0.8; g.strokeStyle = '#1d5427'; g.stroke();
    g.strokeStyle = 'rgba(160,230,150,0.25)'; g.lineWidth = 0.5; for (var x = -9; x < 9; x += 2) { g.beginPath(); g.moveTo(x, -7.5); g.lineTo(x, 6.5); g.stroke(); }
    blob(g, -0.5, -0.5, 1.6, 'rgba(255,255,255,0.8)');
    g.restore();
  }
  function drawCupHole(g, H) {
    var c = H.cup;
    blob(g, c[0], c[1], CUP_R + 1.6, '#eef0e6'); blob(g, c[0] + 0.3, c[1] + 0.3, CUP_R + 0.4, '#b9bdb0');
    var gr = g.createRadialGradient(c[0] + 1.6, c[1] + 2, 0.5, c[0], c[1], CUP_R); gr.addColorStop(0, '#2b402b'); gr.addColorStop(0.7, '#122012'); gr.addColorStop(1, '#070d07');
    g.fillStyle = gr; g.beginPath(); g.arc(c[0], c[1], CUP_R, 0, TAU); g.fill();
    g.fillStyle = 'rgba(0,0,0,0.55)'; g.beginPath(); g.arc(c[0], c[1], CUP_R, Math.PI * 1.05, Math.PI * 1.95); g.arc(c[0] + 1.2, c[1] + 1.6, CUP_R - 0.6, Math.PI * 1.95, Math.PI * 1.05, true); g.fill();
  }
  // the static picture of a hole (cached at device resolution by the instance)
  function paintStatic(g, H, wr, types) {
    var seed = hashStr(H.id) % 997;
    g.fillStyle = '#5d9e46'; g.fillRect(wr.x0, wr.y0, wr.x1 - wr.x0, wr.y1 - wr.y0);
    g.save(); g.translate((wr.x0 + wr.x1) / 2, (wr.y0 + wr.y1) / 2); g.rotate(-0.5);
    var big = Math.max(wr.x1 - wr.x0, wr.y1 - wr.y0);
    for (var k = -Math.ceil(big / 22); k <= Math.ceil(big / 22); k++) if (k % 2) { g.fillStyle = 'rgba(140,200,90,0.16)'; g.fillRect(-big, k * 22, big * 2, 22); }
    g.restore();
    decorations(H, wr).forEach(function (d) { drawDecor(g, d); });
    drawFelt(g, H, seed);
    g.save(); polyPath(g, H.outline); g.clip();   // ground zones never spill over the rails, kerb or garden
    H.zones.forEach(function (z, i) { if (z.type === 'slope') drawSlopeBase(g, z); });
    H.zones.forEach(function (z, i) { if (z.type === 'sand') drawSand(g, z, seed + i * 17); else if (z.type === 'water') drawWaterBase(g, z, seed + i * 13); });
    g.restore();
    (H.def.blocks || []).forEach(function (b, i) { drawPlanter(g, b, seed + i * 7); });
    drawTee(g, H); drawCupHole(g, H);
    drawRails(g, H);
  }

  /* ---------- obstacles ---------- */
  function drawMillHouse(g, o) {
    var hs = o.house || [o.x - 17, o.y - 40, 34, 42], x = hs[0], y = hs[1], w = hs[2], h = hs[3], vert = h >= w;
    // a stone plinth the mill stands on, then the house: plaster walls, a tiled roof in two planes, the ridge, a vent
    rr(g, x - 3.5, y - 3.5, w + 9.5, h + 10, 3); g.fillStyle = 'rgba(14,34,10,0.35)'; g.fill();
    rr(g, x - 5, y - 5, w + 10, h + 10, 3); g.fillStyle = '#a79d88'; g.fill(); g.lineWidth = 0.8; g.strokeStyle = '#6e6553'; g.stroke();
    g.save(); rr(g, x - 5, y - 5, w + 10, h + 10, 3); g.clip(); g.strokeStyle = 'rgba(90,80,62,0.55)'; g.lineWidth = 0.5;
    for (var sy = y - 5; sy < y + h + 5; sy += 4) { g.beginPath(); g.moveTo(x - 5, sy); g.lineTo(x + w + 5, sy); g.stroke(); for (var sx = x - 5 + ((sy - y) / 4 % 2 ? 3 : 0); sx < x + w + 5; sx += 6) { g.beginPath(); g.moveTo(sx, sy); g.lineTo(sx, sy + 4); g.stroke(); } }
    g.fillStyle = 'rgba(255,250,235,0.25)'; g.fillRect(x - 5, y - 5, w + 10, 1.4); g.restore();
    rr(g, x + 2.4, y + 3.4, w, h, 2); g.fillStyle = 'rgba(14,34,10,0.4)'; g.fill();
    rr(g, x - 1, y - 1, w + 2, h + 2, 2.5); g.fillStyle = '#efe3c6'; g.fill(); g.lineWidth = 0.8; g.strokeStyle = '#8f7e5c'; g.stroke();
    g.save(); rr(g, x + 1.5, y + 1.5, w - 3, h - 3, 1.5); g.clip();
    var mid = vert ? x + w / 2 : y + h / 2;
    g.fillStyle = '#cf5d42'; if (vert) g.fillRect(x, y, w / 2, h); else g.fillRect(x, y, w, h / 2);
    g.fillStyle = '#9d3a28'; if (vert) g.fillRect(mid, y, w / 2, h); else g.fillRect(x, mid, w, h / 2);
    g.strokeStyle = 'rgba(80,22,14,0.55)'; g.lineWidth = 0.6;
    for (var k = 1; k < 24; k++) { var p = (vert ? y : x) + k * 3.4; g.beginPath(); if (vert) { g.moveTo(x, p); g.lineTo(x + w, p); } else { g.moveTo(p, y); g.lineTo(p, y + h); } g.stroke(); }
    g.strokeStyle = 'rgba(255,200,170,0.35)'; for (k = 1; k < 24; k++) { p = (vert ? y : x) + k * 3.4 + 0.7; g.beginPath(); if (vert) { g.moveTo(x, p); g.lineTo(mid - 1, p); } else { g.moveTo(p, y); g.lineTo(p, mid - 1); } g.stroke(); }
    g.restore();
    g.lineWidth = 2.2; g.strokeStyle = '#e9d8b4'; g.beginPath(); if (vert) { g.moveTo(mid, y + 1.5); g.lineTo(mid, y + h - 1.5); } else { g.moveTo(x + 1.5, mid); g.lineTo(x + w - 1.5, mid); } g.stroke();
    g.lineWidth = 0.7; g.strokeStyle = '#8e7a55'; g.stroke();
    var vx = vert ? mid + w * 0.18 : x + w * 0.3, vy = vert ? y + h * 0.3 : mid - h * 0.18;
    rr(g, vx - 2.2 + 0.8, vy - 2.2 + 1, 4.4, 4.4, 0.8); g.fillStyle = 'rgba(40,10,5,0.4)'; g.fill(); rr(g, vx - 2.2, vy - 2.2, 4.4, 4.4, 0.8); g.fillStyle = '#7d6a55'; g.fill(); g.fillStyle = '#4a3a2c'; g.fillRect(vx - 1.2, vy - 1.2, 2.4, 2.4);
  }
  function sailShape(g, o, a, L, dx, dy) {
    var c = Math.cos(a), s = Math.sin(a), px = -s, py = c, x0 = o.x + c * 8 + dx, y0 = o.y + s * 8 + dy, x1 = o.x + c * L + dx, y1 = o.y + s * L + dy;
    g.beginPath(); g.moveTo(x0 + px * 2.2, y0 + py * 2.2); g.lineTo(x1 + px * 3.2, y1 + py * 3.2); g.lineTo(x1 - px * 3.2, y1 - py * 3.2); g.lineTo(x0 - px * 2.2, y0 - py * 2.2); g.closePath();
    return { c: c, s: s, px: px, py: py };
  }
  TYPES.windmill.draw = function (g, o, t, info) {
    drawMillHouse(g, o);
    var n = Math.max(2, Math.min(6, o.sails | 0 || 4)), L = num(o.r, 44), a0 = millAngle(o, t, info.P);
    g.fillStyle = 'rgba(14,34,10,0.28)';
    for (var i = 0; i < n; i++) { sailShape(g, o, a0 + i * TAU / n, L, 4, 5.5); g.fill(); }
  };
  TYPES.windmill.drawTop = function (g, o, t, info) {
    var n = Math.max(2, Math.min(6, o.sails | 0 || 4)), L = num(o.r, 44), a0 = millAngle(o, t, info.P), flash = info.hit < 12 ? 1 - info.hit / 12 : 0;
    for (var i = 0; i < n; i++) {
      var a = a0 + i * TAU / n, f = sailShape(g, o, a, L, 0, 0);
      g.fillStyle = flash ? 'rgb(' + Math.round(244 + 11 * flash) + ',' + Math.round(232 + 23 * flash) + ',' + Math.round(204 + 51 * flash) + ')' : '#f2e5c4'; g.fill();
      g.lineWidth = 0.9; g.strokeStyle = '#6b4a26'; g.stroke();
      g.strokeStyle = 'rgba(120,88,48,0.75)'; g.lineWidth = 0.55;
      for (var k = 12; k < L - 1; k += 5) { g.beginPath(); g.moveTo(o.x + f.c * k + f.px * 2.9, o.y + f.s * k + f.py * 2.9); g.lineTo(o.x + f.c * k - f.px * 2.9, o.y + f.s * k - f.py * 2.9); g.stroke(); }
      g.lineWidth = 1.6; g.strokeStyle = '#5b3b1c'; g.beginPath(); g.moveTo(o.x + f.c * 5, o.y + f.s * 5); g.lineTo(o.x + f.c * (L + 1), o.y + f.s * (L + 1)); g.stroke();
      g.lineWidth = 0.6; g.strokeStyle = 'rgba(255,220,160,0.7)'; g.beginPath(); g.moveTo(o.x + f.c * 6 - 0.4, o.y + f.s * 6 - 0.5); g.lineTo(o.x + f.c * L - 0.4, o.y + f.s * L - 0.5); g.stroke();
    }
    blob(g, o.x + 0.8, o.y + 1, 5.6, 'rgba(0,0,0,0.3)'); blob(g, o.x, o.y, 5.4, '#5a3a1d'); blob(g, o.x - 0.5, o.y - 0.6, 4, '#8d5d2f'); blob(g, o.x, o.y, 1.6, '#3a2410'); blob(g, o.x - 1.2, o.y - 1.4, 0.9, '#e2b27a');
  };
  TYPES.bumper.draw = function (g, o, t, info) {
    var r = num(o.r, 8), f = info.hit < 14 ? 1 - info.hit / 14 : 0, k = 1 + 0.16 * f * f;
    blob(g, o.x + 1.6, o.y + 2.2, r * 1.02, 'rgba(14,34,10,0.35)');
    g.save(); g.translate(o.x, o.y); g.scale(k, k);
    blob(g, 0, 0, r + 1.2, '#5d6166'); blob(g, -0.2, -0.3, r + 0.6, '#b9bec4');
    for (var bi = 0; bi < 6; bi++) { var ba = bi * TAU / 6 + 0.3; blob(g, Math.cos(ba) * (r + 0.4), Math.sin(ba) * (r + 0.4), 0.55, '#3f4347'); }
    blob(g, 0.4, 0.6, r * 0.9, '#7c1a12'); blob(g, -0.3, -0.4, r * 0.86, '#e2463a');
    g.lineWidth = r * 0.16; g.strokeStyle = '#fff3e6'; g.beginPath(); g.arc(-0.3, -0.4, r * 0.66, 0, TAU); g.stroke();
    var gr = g.createRadialGradient(-r * 0.35, -r * 0.4, 0.3, 0, 0, r * 0.55); gr.addColorStop(0, '#ffb39f'); gr.addColorStop(1, '#d23a2c'); g.fillStyle = gr; g.beginPath(); g.arc(-0.3, -0.4, r * 0.5, 0, TAU); g.fill();
    blob(g, -r * 0.42, -r * 0.46, r * 0.14, 'rgba(255,255,255,0.85)');
    if (f > 0) { g.globalAlpha = f; g.lineWidth = 1.4; g.strokeStyle = '#fff6c8'; g.beginPath(); g.arc(0, 0, r + 2 + (1 - f) * 5, 0, TAU); g.stroke(); g.globalAlpha = 1; }
    g.restore();
  };
  // an obstacle type without draw functions: its shapes as painted timber (static) and brass-capped bars (moving)
  function drawGeneric(g, ob, t, info, top) {
    var def = ob.def, o = ob.o, sh = null;
    try { sh = top ? (def.moving ? def.moving(o, t, info.P) : null) : (def.solid ? def.solid(o) : null); } catch (e) { sh = null; }
    if (!sh) return;
    (sh.segs || []).forEach(function (q) {
      var th = num(q[4], 2) * 2;
      g.lineCap = 'round'; g.strokeStyle = 'rgba(14,34,10,0.35)'; g.lineWidth = th + 1; g.beginPath(); g.moveTo(q[0] + 1.6, q[1] + 2.2); g.lineTo(q[2] + 1.6, q[3] + 2.2); g.stroke();
      g.strokeStyle = top ? '#3c5f8c' : '#6f4322'; g.lineWidth = th + 1; g.beginPath(); g.moveTo(q[0], q[1]); g.lineTo(q[2], q[3]); g.stroke();
      g.strokeStyle = top ? '#6f9fd6' : '#c48649'; g.lineWidth = th - 0.6; g.stroke();
      g.strokeStyle = top ? 'rgba(220,240,255,0.8)' : 'rgba(255,226,170,0.8)'; g.lineWidth = 0.7; g.beginPath(); g.moveTo(q[0] - 0.5, q[1] - 0.6); g.lineTo(q[2] - 0.5, q[3] - 0.6); g.stroke();
    });
    (sh.circles || []).forEach(function (c) { blob(g, c[0] + 1.4, c[1] + 2, c[2], 'rgba(14,34,10,0.35)'); blob(g, c[0], c[1], c[2], top ? '#2f4f78' : '#6f4322'); blob(g, c[0] - 0.4, c[1] - 0.5, c[2] * 0.8, top ? '#6f9fd6' : '#c48649'); blob(g, c[0] - c[2] * 0.35, c[1] - c[2] * 0.4, c[2] * 0.2, 'rgba(255,255,255,0.7)'); });
  }

  /* ---------- the ball, flag and effects ---------- */
  function drawBall(g, x, y, k, alpha) {
    k = k == null ? 1 : k; var r = BALL_R * k;
    g.save(); if (alpha != null) g.globalAlpha = alpha;
    g.fillStyle = 'rgba(8,30,8,0.38)'; g.beginPath(); g.ellipse(x + 1.3 * k, y + 1.8 * k, r * 1.02, r * 0.88, 0.5, 0, TAU); g.fill();
    var gr = g.createRadialGradient(x - r * 0.38, y - r * 0.42, r * 0.1, x, y, r); gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.55, '#f1f2ec'); gr.addColorStop(1, '#b7bcb0');
    g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
    g.lineWidth = 0.45; g.strokeStyle = 'rgba(40,50,40,0.55)'; g.stroke();
    g.fillStyle = 'rgba(150,158,146,0.45)';
    for (var i = 0; i < 5; i++) { var a = i * 1.26 + 0.4; g.beginPath(); g.arc(x + Math.cos(a) * r * 0.5, y + Math.sin(a) * r * 0.5, r * 0.09, 0, TAU); g.fill(); }
    blob(g, x - r * 0.4, y - r * 0.45, r * 0.18, 'rgba(255,255,255,0.95)');
    g.restore();
  }
  // the flag at a screen point (always upright on screen, whatever the camera turn); s = px per world unit
  function drawFlag(g, x, y, s, t, lift) {
    var hgt = 30 * s * (1 - (lift || 0) * 0.15), top = y - hgt;
    g.save();
    g.strokeStyle = 'rgba(10,40,10,0.3)'; g.lineWidth = Math.max(1, 1.2 * s); g.beginPath(); g.moveTo(x, y); g.lineTo(x + hgt * 0.55, y + hgt * 0.32); g.stroke();
    g.strokeStyle = '#3c3c38'; g.lineWidth = Math.max(1.2, 1.5 * s); g.beginPath(); g.moveTo(x, y); g.lineTo(x, top); g.stroke();
    g.strokeStyle = '#f4f4ee'; g.lineWidth = Math.max(0.8, 0.9 * s); g.beginPath(); g.moveTo(x - 0.25 * s, y - 1); g.lineTo(x - 0.25 * s, top); g.stroke();
    var fw = 15 * s, fh = 9.5 * s, wv = Math.sin(t * 5.2) * 1.6 * s, wv2 = Math.sin(t * 5.2 + 1.3) * 1.2 * s;
    g.fillStyle = '#c2271f'; g.beginPath(); g.moveTo(x, top); g.quadraticCurveTo(x + fw * 0.5, top + wv + fh * 0.12, x + fw, top + fh * 0.5 + wv2); g.quadraticCurveTo(x + fw * 0.5, top + fh * 0.62 - wv, x, top + fh); g.closePath(); g.fill();
    g.fillStyle = '#ec4a3c'; g.beginPath(); g.moveTo(x, top); g.quadraticCurveTo(x + fw * 0.5, top + wv + fh * 0.12, x + fw, top + fh * 0.5 + wv2); g.quadraticCurveTo(x + fw * 0.45, top + fh * 0.4 - wv * 0.5, x, top + fh * 0.55); g.closePath(); g.fill();
    g.fillStyle = '#ffd34d'; g.beginPath(); g.arc(x, top - 0.6 * s, Math.max(1.2, 1.4 * s), 0, TAU); g.fill();
    g.restore();
  }
  function scoreWord(d, par, strokes) {
    if (strokes === 1) return 'HOLE IN ONE!';
    return d <= -3 ? 'ALBATROSS!' : d === -2 ? 'EAGLE!' : d === -1 ? 'BIRDIE!' : d === 0 ? 'PAR' : d === 1 ? 'BOGEY' : d === 2 ? 'DOUBLE BOGEY' : '+' + d;
  }
  function toParStr(d) { return d === 0 ? 'E' : d > 0 ? '+' + d : String(d); }

  /* ---------- the instance: a round of holes, input, autoplay, playback, UI ---------- */
  var SETTLE = 12, SINK = 26, RESULT = 84, CARD_AUTO = 150;
  function create(opt) {
    opt = opt || {};
    var P = {}, k;
    for (k in DEFAULTS) P[k] = DEFAULTS[k];
    var po = opt.params || {};
    for (k in po) if (k in DEFAULTS && po[k] != null && po[k] !== '') P[k] = num(po[k], DEFAULTS[k]);
    P.maxStrokes = clamp(Math.round(P.maxStrokes), 2, 12); P.gap = Math.max(SETTLE + 6, Math.round(P.gap)); P.intro = Math.max(10, Math.round(P.intro)); P.ui = clamp(P.ui, 0.6, 2);
    var SK = null; try { SK = root.GameDNA_Skin && opt.skin != null && opt.skin !== false ? root.GameDNA_Skin.resolve(opt.skin) : null; } catch (e) { SK = null; }
    var FX = { bumps: !(opt.effects === false || (opt.effects && opt.effects.bumps === false)) };
    var types = {}; for (k in TYPES) types[k] = TYPES[k];
    var xt = opt.types || {}; for (k in xt) if (xt[k]) types[k] = xt[k];
    var I = {
      P: P, SK: SK, view: { x: 0, y: 0, w: 640, h: 360 }, L: null, cam: null, course: [], hi: -1, H: null, hf: 0, frame: 0, phase: 'idle', phaseAt: 0,
      ball: null, from: null, strokes: 0, penalties: 0, scores: [], trail: [], parts: [], pops: [], hitT: {}, rng: mkRng(1), seed: (opt.seed >>> 0) || 1,
      aim: { a: 0, p: 40 }, aimShown: false, drag: null, held: {}, pending: null, bot: null, auto: !!opt.auto, ended: null, cardOpen: false, cardAt: 0,
      preview: null, previewKey: '', cache: null, cacheKey: '', events: [], seq: 0, lastBump: null, shots: [], audit: { outside: 0, checks: 0 }, cardRowsDrawn: [], hot: null, result: null, msg: null
    };
    function setCourse(c) { I.course = (c && c.length ? c : COURSE).slice(); if (P.holes > 0) I.course = I.course.slice(0, P.holes); }
    setCourse(opt.course);
    function call(fn, a, b) { if (typeof fn !== 'function') return; try { return fn(a, b); } catch (e) { if (root.console) console.error('mini-golf callback: ' + e.message); } }
    function emit(ev) { ev.seq = ++I.seq; ev.hole = I.hi; ev.holeId = I.H ? I.H.id : null; ev.frame = I.hf; I.events.push(ev); if (I.events.length > 400) I.events.shift(); call(opt.onEvent, ev, api); return ev; }

    /* layout (logical px) */
    function layout() {
      var v = I.view, W = v.w, Hh = v.h, u = P.ui, L = { narrow: W < 620 }, auto = typeof opt.onAuto === 'function';
      if (!L.narrow) {
        var top = Math.round(66 * u), bot = Math.round(34 * u), pw = Math.min(Math.round(228 * u), Math.round(W * 0.3));
        L.holePanel = { x: v.x + 8, y: v.y + 8, w: pw, h: top - 14 };
        L.scorePanel = { x: v.x + W - 8 - pw, y: v.y + 8, w: pw, h: top - 14 };
        var bx = L.holePanel.x + L.holePanel.w + 10, bw = Math.min(Math.round(400 * u), L.scorePanel.x - 10 - bx);
        L.banner = { x: v.x + W / 2 - bw / 2, y: v.y + 6, w: bw, h: top - 10 };
        var bh = bot - 8, bwid = Math.round(112 * u);
        L.btnCard = { x: v.x + W - 8 - bwid, y: v.y + Hh - bot + 4, w: bwid, h: bh };
        if (auto) L.btnAuto = { x: L.btnCard.x - 8 - bwid, y: L.btnCard.y, w: bwid, h: bh };
        L.help = { x: v.x + 8, y: v.y + Hh - bot + 4, w: (L.btnAuto || L.btnCard).x - 16 - v.x, h: bh };
        L.field = { x: v.x + 6, y: v.y + top, w: W - 12, h: Hh - top - bot };
      } else {
        var st = Math.round(58 * u), sb = Math.round(58 * u);
        L.strip = { x: v.x, y: v.y, w: W, h: st }; L.bar = { x: v.x, y: v.y + Hh - sb, w: W, h: sb };
        L.banner = { x: v.x + 4, y: v.y + 3, w: W - 8, h: st - 6 };
        var nb = auto ? 2 : 1, bw2 = Math.round(Math.min(92 * u, (W - 24) / 4));
        L.btnCard = { x: v.x + W - 6 - bw2, y: L.bar.y + 9, w: bw2, h: sb - 18 };
        if (auto) L.btnAuto = { x: L.btnCard.x - 6 - bw2, y: L.btnCard.y, w: bw2, h: sb - 18 };
        L.help = { x: v.x + 8, y: L.bar.y + 6, w: (L.btnAuto || L.btnCard).x - 14 - v.x, h: sb - 12 };
        L.field = { x: v.x + 4, y: v.y + st + 2, w: W - 8, h: Hh - st - sb - 4 };
        L.nb = nb;
      }
      I.L = L; fitCam();
    }
    function fitCam() {
      if (!I.H || !I.L) return;
      var f = I.L.field, bb = I.H.bb, pad = 14, bw = bb.x1 - bb.x0 + pad * 2, bh = bb.y1 - bb.y0 + pad * 2, rot = f.h > f.w * 1.15;
      var s = rot ? Math.min(f.w / bh, f.h / bw) : Math.min(f.w / bw, f.h / bh), cx = (bb.x0 + bb.x1) / 2, cy = (bb.y0 + bb.y1) / 2, fx = f.x + f.w / 2, fy = f.y + f.h / 2;
      I.cam = rot ? { a: 0, b: s, c: -s, d: 0, e: fx + s * cy, f: fy - s * cx, s: s, rot: true } : { a: s, b: 0, c: 0, d: s, e: fx - s * cx, f: fy - s * cy, s: s, rot: false };
    }
    function toScreen(x, y) { var c = I.cam; return c ? [c.a * x + c.c * y + c.e, c.b * x + c.d * y + c.f] : [x, y]; }
    function toWorld(x, y) { var c = I.cam, det = c.a * c.d - c.b * c.c; x -= c.e; y -= c.f; return [(c.d * x - c.c * y) / det, (-c.b * x + c.a * y) / det]; }
    function dirToWorld(dx, dy) { var c = I.cam, det = c.a * c.d - c.b * c.c; return [(c.d * dx - c.c * dy) / det, (-c.b * dx + c.a * dy) / det]; }
    function setView(v) { v = v || {}; I.view = { x: num(v.x, 0), y: num(v.y, 0), w: Math.max(200, num(v.w, 640)), h: Math.max(150, num(v.h, 360)) }; layout(); }
    setView(opt.view);

    /* holes */
    function loadHole(i) {
      I.hi = i; var def = I.course[i];
      I.H = compile(def, types, P); I.hf = 0; I.strokes = 0; I.penalties = 0; I.trail = []; I.parts = []; I.pops = []; I.hitT = {}; I.shots = [];
      I.ball = newBall(def.tee[0], def.tee[1]); I.from = { x: def.tee[0], y: def.tee[1] }; I.rng = mkRng(I.seed * 31 + i * 977 + 7);
      I.aim = { a: Math.round(Math.atan2(def.cup[1] - def.tee[1], def.cup[0] - def.tee[0]) * 360 / Math.PI), p: 40 }; I.aimShown = false; I.drag = null; I.pending = null; I.bot = null; I.result = null; I.msg = null;
      I.cardOpen = false; I.preview = null; I.previewKey = ''; I.cacheKey = ''; I.scriptK = 0; fitCam();
      setPhase('intro'); emit({ kind: 'holeStart', par: def.par, name: def.name, id: def.id, of: I.course.length });
      call(opt.onHoleStart, { hole: i, id: def.id, name: def.name, par: def.par }, api);
    }
    function setPhase(p) { I.phase = p; I.phaseAt = I.hf; }
    function start(o) {
      o = o || {}; if (o.course) setCourse(o.course); if (o.seed != null) I.seed = (o.seed >>> 0) || 1;
      I.scores = []; I.ended = null; I.seq = 0; I.events = []; I.audit = { outside: 0, checks: 0 };
      loadHole(clamp(o.hole | 0, 0, I.course.length - 1));
    }

    /* shooting */
    function shoot(a, p) {
      a = ((Math.round(a) % 720) + 720) % 720; p = clamp(Math.round(p), 1, 100);
      var v = shotVel(I.H, [a, p, 0]);
      I.from = { x: I.ball.x, y: I.ball.y, frame: I.hf }; I.ball = newBall(I.ball.x, I.ball.y, v[0], v[1]); I.strokes++; I.trail = []; I.drag = null; I.aim = { a: a, p: p };
      I.shots.push({ a: a, p: p, frame: I.hf, x: I.from.x, y: I.from.y, stroke: I.strokes });
      setPhase('roll'); I.preview = null;
      emit({ kind: 'shot', stroke: I.strokes, a: a, p: p, x: I.from.x, y: I.from.y, auto: !!I.bot && I.auto });
    }
    // autoplay: a plan from the stored solution or the shot search, then the aim animated toward each planned shot
    function botPlan() {
      var H = I.H, node = { x: I.ball.x, y: I.ball.y, frame: Math.max(I.hf, (I.phase === 'aim' ? I.phaseAt : I.hf)) + Math.max(0, P.gap - SETTLE) };
      var sc = opt.plans && opt.plans[H.id];
      if (sc && (I.scriptK || 0) < sc.length) { I.bot = { plan: sc.slice(I.scriptK || 0), k: 0, at: node.frame, src: 'script', script: true }; return; }
      if (I.strokes === 0 && I.H.def.solution && I.hf <= P.intro) {
        var rp = replay(H, I.H.def.solution);
        if (rp.holed && rp.strokes <= H.par) { I.bot = { plan: I.H.def.solution.slice(), k: 0, at: P.intro, rests: rp.rests, src: 'stored' }; return; }
      }
      var left = Math.max(1, P.maxStrokes - I.strokes), r = solve(H, { from: node, maxStrokes: Math.min(left, H.par + 2 - I.strokes > 0 ? H.par + 2 - I.strokes : left), minStrokes: Math.max(1, H.par - (hashStr(H.id + ':' + I.seed) % 5 < 2 ? 1 : 0) - I.strokes), budget: 160000 });
      if (!r.plan) r = solve(H, { from: node, maxStrokes: Math.min(left, H.par + 2 - I.strokes > 0 ? H.par + 2 - I.strokes : left), budget: 160000 });
      if (r.plan) { I.bot = { plan: r.plan, k: 0, at: node.frame, src: 'search' }; return; }
      // nothing holes out: the best-ranked single shot
      var F = field(H), best = null, shots = shotList(H, node, [0]);
      for (var s = 0; s < shots.length; s++) { var q = simulate(H, node, shots[s]); if (q.water || q.timeout) continue; var d = fieldAt(F, q.x, q.y); if (!best || d < best.d) best = { d: d, shot: shots[s] }; }
      I.bot = { plan: [best ? best.shot : [I.aim.a, 50, 0]], k: 0, at: node.frame, src: 'fallback' };
    }
    function botTick() {
      if (!I.bot) botPlan();
      var b = I.bot, sh = b.plan[b.k]; if (!sh) { I.bot = null; return; }
      var at = b.at + (sh[2] | 0);
      if (I.hf > at) { I.bot = null; botPlan(); b = I.bot; sh = b.plan[b.k]; at = b.at + (sh[2] | 0); }
      var t0 = I.phaseAt, span = Math.max(1, at - t0), u = (I.hf - t0) / span;
      if (b.k0 !== b.k) { b.k0 = b.k; b.fromA = I.aim.a; }
      var da = ((sh[0] - b.fromA) % 720 + 1080) % 720 - 360;
      I.aim.a = b.fromA + da * ease(u / 0.55); I.aim.p = sh[1] * ease((u - 0.3) / 0.5); I.aimShown = true;
      if (I.hf >= at) {
        b.k++; if (b.script) I.scriptK = (I.scriptK || 0) + 1; shoot(sh[0], sh[1]);
        // the next shot of the plan fires `gap` frames after the ball rests (set when it rests)
      }
    }

    /* the 60 Hz tick */
    var acc = 0;
    function update(dt) {
      dt = num(dt, 0); if (!(dt > 0) || !I.H) return;
      acc += dt; var n = 0;
      while (acc >= STEP - 1e-6 && n < 8) { acc -= STEP; tick(); n++; }
      if (n >= 8) acc = 0;
    }
    function tick() {
      I.frame++;
      var H = I.H, ph = I.phase;
      if (ph === 'intro' && I.hf >= P.intro) { setPhase('aim'); ph = 'aim'; if (!I.auto) I.aimShown = true; }
      if (ph === 'aim' && !I.cardOpen) {
        if (I.auto) botTick();
        else {
          var hk = I.held, rate = 1 + Math.min(4, (I.hf - (I.holdAt || 0)) / 30);
          if (hk.left) { I.aim.a -= rate; I.aimShown = true; } if (hk.right) { I.aim.a += rate; I.aimShown = true; }
          if (hk.up) { I.aim.p = clamp(I.aim.p + 1, 0, 100); I.aimShown = true; } if (hk.down) { I.aim.p = clamp(I.aim.p - 1, 0, 100); I.aimShown = true; }
          if (I.pending) { var q = I.pending; I.pending = null; if (q.p >= 4) shoot(q.a, q.p); }
        }
      }
      if (I.phase === 'roll') roll();
      else if (I.phase === 'settle' && I.hf >= I.phaseAt + SETTLE) {
        if (I.strokes >= P.maxStrokes) { finishHole(false); }
        else { setPhase('aim'); if (I.bot) I.bot.at = I.phaseAt - SETTLE + P.gap; I.aim.p = I.auto ? 0 : I.aim.p; if (!I.auto) I.aimShown = true; }
      }
      else if (I.phase === 'splash' && I.hf >= I.phaseAt + WATER_DELAY) {
        I.ball = newBall(I.from.x, I.from.y); I.strokes++; I.penalties++;
        emit({ kind: 'penalty', strokes: I.strokes, x: I.from.x, y: I.from.y });
        setPhase('settle'); I.phaseAt = I.hf - SETTLE + 1; if (I.bot) I.bot = null;
      }
      else if (I.phase === 'sink' && I.hf >= I.phaseAt + SINK) { setPhase('result'); }
      else if (I.phase === 'result' && I.hf >= I.phaseAt + RESULT) { setPhase('card'); I.cardAt = I.hf; emit({ kind: 'card', rows: I.scores.length }); }
      else if (I.phase === 'card' && I.auto && I.hf >= I.phaseAt + CARD_AUTO) next();
      // effects (world units)
      for (var i = I.parts.length - 1; i >= 0; i--) {
        var p = I.parts[i]; p.t++; p.x += p.vx / FPS; p.y += p.vy / FPS; p.vx *= p.drag; p.vy *= p.drag; p.vy += p.gy / FPS; if (p.z != null) { p.z += p.vz / FPS; p.vz -= 260 / FPS; if (p.z < 0) { p.z = 0; p.vz *= -0.3; } }
        if (p.t >= p.life) I.parts.splice(i, 1);
      }
      for (i = I.pops.length - 1; i >= 0; i--) if (++I.pops[i].t >= I.pops[i].life) I.pops.splice(i, 1);
      for (k in I.hitT) I.hitT[k]++;
      if (I.phase === 'aim' && I.aimShown) computePreview();
      I.hf++;
      if (I.ended) return;
    }
    function roll() {
      var H = I.H, b = I.ball, wasSand = b.sand, out = { bumps: [] };
      var r = stepFrame(H, b, I.hf, out);
      out.bumps.forEach(function (bp) {
        var strong = clamp(bp.speed / 300, 0, 1), sp = toScreen(bp.x, bp.y);
        I.hitT[bp.owner] = 0; I.lastBump = bp;
        if (FX.bumps) puff(bp.x, bp.y, bp.nx, bp.ny, bp.kind === 'obstacle' ? (bp.owner.indexOf('bumper') === 0 ? 'bumper' : 'sail') : 'wall', strong);
        var ev = emit({ kind: 'bump', target: bp.owner, what: bp.kind, x: sp[0], y: sp[1], wx: bp.x, wy: bp.y, nx: bp.nx, ny: bp.ny, speed: Math.round(bp.speed), power: strong });
        call(opt.onHit, ev, api);
      });
      if (b.sand && !wasSand) { sandPuff(b.x, b.y); emit({ kind: 'sand', x: b.x, y: b.y }); }
      I.trail.push([b.x, b.y]); if (I.trail.length > 16) I.trail.shift();
      // audit: the ball centre must stay inside the outline and out of blocks (a tunnel otherwise)
      I.audit.checks++;
      var inside = inPoly(H.outline, b.x, b.y); for (var q = 0; inside && q < H.blocks.length; q++) if (inPoly(H.blocks[q], b.x, b.y)) inside = false;
      if (!inside) { I.audit.outside++; }
      if (r === 'holed') {
        I.ball.x = H.cup[0]; I.ball.y = H.cup[1];
        emit({ kind: 'holed', strokes: I.strokes, par: H.par, x: H.cup[0], y: H.cup[1] }); setPhase('sink'); finishHole(true);
      } else if (r === 'water') {
        splash(b.x, b.y); emit({ kind: 'water', x: b.x, y: b.y }); I.splashAt = [b.x, b.y]; setPhase('splash');
      } else if (r === 'rest') {
        emit({ kind: 'rest', x: b.x, y: b.y, strokes: I.strokes }); setPhase('settle'); I.trail = [];
      } else if (I.hf - I.from.frame > MAX_FRAMES) { b.vx = 0; b.vy = 0; emit({ kind: 'rest', x: b.x, y: b.y, strokes: I.strokes, timeout: true }); setPhase('settle'); }
    }
    function finishHole(holed) {
      var H = I.H, s = holed ? I.strokes : P.maxStrokes, d = s - H.par;
      I.scores[I.hi] = s;
      I.result = { hole: I.hi, id: H.id, strokes: s, par: H.par, diff: d, word: holed ? scoreWord(d, H.par, s) : 'PICKED UP', holed: holed, penalties: I.penalties };
      if (holed) { confetti(H.cup[0], H.cup[1], s === 1 ? 80 : d < 0 ? 54 : d === 0 ? 32 : 14); I.pops.push({ word: I.result.word, t: 0, life: SINK + RESULT, good: d < 0 || s === 1, x: H.cup[0], y: H.cup[1] }); }
      else { setPhase('result'); I.pops.push({ word: 'PICKED UP', t: 0, life: RESULT, good: false, x: I.ball.x, y: I.ball.y }); }
      emit({ kind: 'holeEnd', strokes: s, par: H.par, diff: d, holed: holed, word: I.result.word });
      call(opt.onHole, I.result, api);
    }
    function next() {
      if (I.phase !== 'card') return;
      if (I.hi + 1 < I.course.length) { loadHole(I.hi + 1); return; }
      if (!I.ended) {
        var tot = 0, par = 0; I.course.forEach(function (h, i) { tot += I.scores[i] || 0; par += h.par; });
        I.ended = { total: tot, par: par, toPar: tot - par, scores: I.scores.slice(), holes: I.course.length };
        setPhase('final'); emit({ kind: 'roundEnd', total: tot, par: par, toPar: tot - par });
        call(opt.onEnd, I.ended, api);
      }
    }
    /* effects */
    function part(o) { o.t = 0; o.drag = o.drag == null ? 0.9 : o.drag; o.gy = o.gy || 0; I.parts.push(o); if (I.parts.length > 260) I.parts.shift(); }
    function puff(x, y, nx, ny, kind, strong) {
      var R = I.rng, n = kind === 'wall' ? 5 + Math.round(strong * 5) : 8, cols = kind === 'wall' ? ['#f3d9a8', '#ffffff', '#d6a466'] : kind === 'bumper' ? ['#fff6c8', '#ffd34d', '#ffffff'] : ['#fff3dc', '#e8d4a8', '#ffffff'];
      for (var i = 0; i < n; i++) { var a = Math.atan2(ny, nx) + (R() - 0.5) * 2.2, v = 40 + R() * 90 * (0.5 + strong); part({ x: x, y: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 14 + R() * 10, size: 0.7 + R() * 0.9, color: cols[i % 3], kind: 'spark' }); }
      part({ x: x, y: y, vx: 0, vy: 0, life: 14, size: 2 + strong * 3, color: kind === 'bumper' ? '#fff3b0' : '#ffffff', kind: 'ring', drag: 1 });
    }
    function sandPuff(x, y) { var R = I.rng; for (var i = 0; i < 22; i++) { var a = R() * TAU, v = 30 + R() * 70; part({ x: x, y: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, z: 0, vz: 40 + R() * 60, life: 26 + R() * 16, size: 0.8 + R() * 1.1, color: R() < 0.5 ? '#c9a35e' : '#f6e6b8', kind: 'dust', drag: 0.9 }); }
      part({ x: x, y: y, vx: 0, vy: 0, life: 26, size: 3, color: '#e9d39a', kind: 'ring', drag: 1, wide: 1.6 }); }
    function splash(x, y) {
      var R = I.rng; for (var i = 0; i < 30; i++) { var a = R() * TAU, v = 25 + R() * 70; part({ x: x, y: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, z: 0, vz: 80 + R() * 110, life: 34 + R() * 16, size: 0.8 + R() * 1.1, color: R() < 0.5 ? '#ffffff' : '#a8e0ff', kind: 'drop', drag: 0.95 }); }
      part({ x: x, y: y, vx: 0, vy: 0, life: 20, size: 3.5, color: '#0d3a63', kind: 'ring', drag: 1, wide: 2.2 });
      part({ x: x, y: y, vx: 0, vy: 0, life: 40, size: 3, color: '#ffffff', kind: 'ring', drag: 1, wide: 1.4 }); part({ x: x, y: y, vx: 0, vy: 0, life: 48, size: 2, color: '#d6f1ff', kind: 'ring', drag: 1, delay: 8 }); part({ x: x, y: y, vx: 0, vy: 0, life: 54, size: 1, color: '#bfe8ff', kind: 'ring', drag: 1, delay: 16 });
    }
    function confetti(x, y, n) { var R = I.rng, cols = ['#ffd34d', '#ff6b5a', '#5fd1ff', '#9bf06a', '#ffffff', '#c98bff']; for (var i = 0; i < n; i++) { var a = R() * TAU, v = 30 + R() * 110; part({ x: x, y: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, z: 0, vz: 90 + R() * 120, life: 60 + R() * 40, size: 1 + R() * 0.9, color: cols[i % 6], kind: 'confetti', drag: 0.96, spin: R() * TAU }); } }

    /* preview: the first part of the path the shot will really take (simulated, so it matches the shot) */
    function computePreview() {
      if (!P.preview || I.aim.p < 2) { I.preview = null; return; }
      var a = Math.round(I.aim.a), p = Math.round(I.aim.p), key = a + ':' + p + ':' + (I.H.movers.length ? I.hf : 0) + ':' + I.ball.x.toFixed(3) + ':' + I.ball.y.toFixed(3);
      if (key === I.previewKey) return; I.previewKey = key;
      var r = simulate(I.H, { x: I.ball.x, y: I.ball.y, frame: I.hf }, [((a % 720) + 720) % 720, clamp(p, 1, 100), 0], { path: true, maxFrames: Math.round(48 * P.preview), untilBumps: Math.round(2 * P.preview) });
      var dots = [], pa = r.path, step = 6.5, next = step, run = 0;
      for (var i = 2; i < pa.length; i += 2) {
        var dx = pa[i] - pa[i - 2], dy = pa[i + 1] - pa[i - 1], seg = Math.sqrt(dx * dx + dy * dy);
        while (seg > 0 && run + seg >= next) { var u = (next - run) / seg; dots.push([pa[i - 2] + dx * u, pa[i - 1] + dy * u, next]); next += step; }
        run += seg;
      }
      I.preview = { dots: dots.slice(0, Math.round(34 * P.preview)), holed: !!r.holed, water: !!r.water };
    }

    /* input */
    function overBtn(x, y) { var L = I.L, b; if ((b = L.btnCard) && x >= b.x && y >= b.y && x <= b.x + b.w && y <= b.y + b.h) return 'card'; if ((b = L.btnAuto) && x >= b.x && y >= b.y && x <= b.x + b.w && y <= b.y + b.h) return 'auto'; return null; }
    function maxDrag() { return clamp(Math.min(I.view.w, I.view.h) * 0.32, 90, 190); }
    function key(kname) {
      if (!I.H) return false;
      if (kname === 'card') { if (I.phase === 'card' || I.phase === 'final') return true; I.cardOpen = !I.cardOpen; return true; }
      if (I.cardOpen) { if (kname === 'ok' || kname === 'back') I.cardOpen = false; return true; }
      if (I.phase === 'card') { if (kname === 'ok') next(); return true; }
      if (I.phase !== 'aim') return false;
      if (kname === 'left' || kname === 'right') { I.aim.a += kname === 'left' ? -2 : 2; I.aimShown = true; return true; }
      if (kname === 'up' || kname === 'down') { I.aim.p = clamp(I.aim.p + (kname === 'up' ? 5 : -5), 0, 100); I.aimShown = true; return true; }
      if (kname === 'ok') { if (!I.aimShown) { I.aimShown = true; return true; } I.pending = { a: I.aim.a, p: I.aim.p }; return true; }
      if (kname === 'back') { I.drag = null; I.aim.p = 0; return true; }
      return false;
    }
    function hold(kname, on) { I.held[kname] = !!on; if (on) I.holdAt = I.hf; }
    function pointer(type, x, y, id) {
      if (!I.H) return false; x = num(x, 0); y = num(y, 0);
      if (type === 'down') {
        var b = overBtn(x, y);
        if (b === 'card') { key('card'); return true; }
        if (b === 'auto') { call(opt.onAuto, !I.auto, api); return true; }
        if (I.cardOpen) { I.cardOpen = false; return true; }
        if (I.phase === 'card') { next(); return true; }
        if (I.phase === 'aim' && !I.auto) { I.drag = { x0: x, y0: y, x: x, y: y, id: id }; return true; }
        return false;
      }
      if (type === 'move') { I.hot = overBtn(x, y); if (I.drag && (id == null || I.drag.id == null || id === I.drag.id)) { I.drag.x = x; I.drag.y = y; dragAim(); } return !!I.drag; }
      if (type === 'up' || type === 'cancel') {
        if (!I.drag) return false; I.drag.x = x; I.drag.y = y; dragAim(); var d = I.drag; I.drag = null;
        if (type === 'up' && I.phase === 'aim' && d.p >= 4) I.pending = { a: I.aim.a, p: I.aim.p };
        return true;
      }
      return false;
    }
    function dragAim() {
      var d = I.drag, dx = d.x0 - d.x, dy = d.y0 - d.y, len = Math.sqrt(dx * dx + dy * dy);
      d.p = clamp(Math.round(len / maxDrag() * 100), 0, 100);
      if (len > 3) { var w = dirToWorld(dx, dy); I.aim.a = Math.round(Math.atan2(w[1], w[0]) * 360 / Math.PI); }
      I.aim.p = d.p; I.aimShown = true;
    }

    /* drawing */
    function visibleWorld() {
      var v = I.view, c = [toWorld(v.x, v.y), toWorld(v.x + v.w, v.y), toWorld(v.x, v.y + v.h), toWorld(v.x + v.w, v.y + v.h)];
      return { x0: Math.min(c[0][0], c[1][0], c[2][0], c[3][0]) - 4, y0: Math.min(c[0][1], c[1][1], c[2][1], c[3][1]) - 4, x1: Math.max(c[0][0], c[1][0], c[2][0], c[3][0]) + 4, y1: Math.max(c[0][1], c[1][1], c[2][1], c[3][1]) + 4 };
    }
    function applyCam(g) { var c = I.cam; g.transform(c.a, c.b, c.c, c.d, c.e, c.f); }
    function devScale(g) { var t = g.getTransform ? g.getTransform() : null; return t ? Math.sqrt(t.a * t.a + t.b * t.b) || 1 : 1; }
    function staticLayer(g) {
      var v = I.view, ks = devScale(g), key = I.H.id + ':' + I.hi + ':' + v.x + ',' + v.y + ',' + v.w + ',' + v.h + ':' + ks.toFixed(4) + ':' + I.cam.rot + ':' + I.cam.s.toFixed(5);
      if (key !== I.cacheKey || !I.cache) {
        I.cacheKey = key;
        var doc = root.document, cv = I.cache && I.cache.canvas;
        if (!cv && doc && doc.createElement) cv = doc.createElement('canvas');
        if (!cv) { I.cache = null; return false; }
        cv.width = Math.max(1, Math.ceil(v.w * ks)); cv.height = Math.max(1, Math.ceil(v.h * ks));
        var cg = cv.getContext('2d'); cg.setTransform(ks, 0, 0, ks, -v.x * ks, -v.y * ks); cg.clearRect(v.x, v.y, v.w, v.h);
        cg.save(); applyCam(cg); paintStatic(cg, I.H, visibleWorld(), types);
        I.H.obs.forEach(function (ob) { if (ob.def.drawStatic) try { ob.def.drawStatic(cg, ob.o, { P: P }); } catch (e) { } });
        cg.restore();
        I.cache = { canvas: cv, k: ks };
      }
      g.drawImage(I.cache.canvas, v.x, v.y, v.w, v.h);
      return true;
    }
    function drawScene(g) {
      if (!I.H || !g) return;
      try {
        var v = I.view, t = I.frame / FPS, H = I.H;
        g.save(); g.beginPath(); g.rect(v.x, v.y, v.w, v.h); g.clip();
        if (!staticLayer(g)) { g.save(); applyCam(g); paintStatic(g, H, visibleWorld(), types); g.restore(); }
        g.save(); applyCam(g);
        drawLive(g, t);
        g.restore();
        drawScreenFx(g, t);
        g.restore();
      } catch (e) { if (root.console) console.error('mini-golf drawScene: ' + e.message); }
    }
    function drawLive(g, t) {
      var H = I.H, i, ft = I.hf;
      g.save(); polyPath(g, H.outline); g.clip();
      H.zones.forEach(function (z) {
        if (z.type === 'slope') {
          var l = Math.sqrt(z.ax * z.ax + z.ay * z.ay) || 1, ux = z.ax / l, uy = z.ay / l, bb = z.bb, cx = (bb.x0 + bb.x1) / 2, cy = (bb.y0 + bb.y1) / 2, R = Math.max(bb.x1 - bb.x0, bb.y1 - bb.y0) * 0.75, off = (I.frame * 0.35) % 18;
          g.save(); polyPath(g, z.poly); g.clip(); g.translate(cx, cy); g.rotate(Math.atan2(uy, ux));
          g.strokeStyle = 'rgba(235,255,220,0.5)'; g.lineWidth = 1.05; g.lineCap = 'round'; g.lineJoin = 'round';
          for (var yy = -R, row = 0; yy < R; yy += 17, row++) for (var xx = -R - 20 + off + (row % 2) * 10; xx < R; xx += 20) { var a = 0.18 + 0.32 * (0.5 + 0.5 * Math.sin(xx * 0.05 + row * 1.7)); g.globalAlpha = a; g.beginPath(); g.moveTo(xx - 2.2, yy - 3.2); g.lineTo(xx + 1.6, yy); g.lineTo(xx - 2.2, yy + 3.2); g.stroke(); }
          g.globalAlpha = 1; g.restore();
        } else if (z.type === 'water') {
          g.save(); polyPath(g, z.poly); g.clip(); var bb2 = z.bb, sd = hashStr(z.id) % 97;
          for (i = 0; i < 7; i++) { var px = bb2.x0 + h2(i, sd, 41) * (bb2.x1 - bb2.x0), py = bb2.y0 + h2(i, sd, 42) * (bb2.y1 - bb2.y0), ph = ((I.frame / 90 + h2(i, sd, 43)) % 1);
            g.globalAlpha = 0.45 * (1 - ph); g.strokeStyle = '#d6f1ff'; g.lineWidth = 0.7; g.beginPath(); g.ellipse(px, py, 2 + ph * 9, 1 + ph * 4.5, 0, 0, TAU); g.stroke(); }
          for (i = 0; i < 10; i++) { var sx = bb2.x0 + ((h2(i, sd, 44) * (bb2.x1 - bb2.x0) + I.frame * 0.12) % (bb2.x1 - bb2.x0)), sy = bb2.y0 + h2(i, sd, 45) * (bb2.y1 - bb2.y0);
            g.globalAlpha = 0.35 + 0.35 * Math.sin(I.frame * 0.08 + i); g.strokeStyle = '#ffffff'; g.lineWidth = 0.6; g.beginPath(); g.moveTo(sx - 2.5, sy); g.lineTo(sx + 2.5, sy); g.stroke(); }
          g.globalAlpha = 1; g.restore();
        }
      });
      g.restore();
      H.obs.forEach(function (ob) { var info = { P: P, hit: I.hitT[ob.id] == null ? 999 : I.hitT[ob.id], shadow: 'rgba(14,34,10,0.3)' }; try { if (ob.def.draw) ob.def.draw(g, ob.o, ft, info); else drawGeneric(g, ob, ft, info, false); } catch (e) { } });
      // aim preview dots (under the ball)
      if (I.phase === 'aim' && I.preview && I.aimShown && !I.cardOpen) {
        var D = I.preview.dots, n = D.length, skip = (BALL_R * I.cam.s + 7 + 22 + 58 * I.aim.p / 100 + 16) / I.cam.s;
        for (i = 0; i < n; i++) {
          if (D[i][2] < skip && Math.sqrt((D[i][0] - I.ball.x) * (D[i][0] - I.ball.x) + (D[i][1] - I.ball.y) * (D[i][1] - I.ball.y)) < skip) continue; var al = 1 - i / Math.max(1, n), r = 1.25 * (1 - i / n * 0.45);
          g.globalAlpha = 0.95 * al; blob(g, D[i][0] + 0.35, D[i][1] + 0.45, r + 0.35, 'rgba(10,40,10,0.55)'); blob(g, D[i][0], D[i][1], r, I.preview.water && i > n * 0.6 ? '#9fd8ff' : '#ffffff'); }
        g.globalAlpha = 1;
      }
      // trail
      if (I.trail.length > 2 && I.phase === 'roll') {
        for (i = 1; i < I.trail.length; i++) { g.globalAlpha = i / I.trail.length * 0.4; g.strokeStyle = '#ffffff'; g.lineWidth = BALL_R * 1.5 * i / I.trail.length; g.lineCap = 'round'; g.beginPath(); g.moveTo(I.trail[i - 1][0], I.trail[i - 1][1]); g.lineTo(I.trail[i][0], I.trail[i][1]); g.stroke(); }
        g.globalAlpha = 1;
      }
      // ball
      var b = I.ball;
      if (I.phase === 'sink') { var u = (I.hf - I.phaseAt) / SINK; if (u < 0.6) drawBall(g, lerp(b.x, H.cup[0], u / 0.6), lerp(b.y, H.cup[1], u / 0.6), 1 - 0.45 * u / 0.6, 1); }
      else if (I.phase === 'result' || I.phase === 'card' || I.phase === 'final') { if (I.result && !I.result.holed) drawBall(g, b.x, b.y, 1); }
      else if (I.phase === 'splash') { var w = (I.hf - I.phaseAt) / 14; if (w < 1) drawBall(g, I.splashAt[0], I.splashAt[1], 1 - 0.5 * w, 1 - w); }
      else drawBall(g, b.x, b.y, 1);
      // particles
      for (i = 0; i < I.parts.length; i++) {
        var p = I.parts[i]; if (p.delay && p.t < p.delay) continue; var life = 1 - p.t / p.life;
        if (p.kind === 'ring') { var rr2 = p.size + (p.t / p.life) * 12; g.globalAlpha = life * 0.85; g.strokeStyle = p.color; g.lineWidth = p.wide || 0.9; g.beginPath(); g.arc(p.x, p.y, rr2, 0, TAU); g.stroke(); }
        else if (p.kind === 'confetti') { g.globalAlpha = Math.min(1, life * 2); g.save(); g.translate(p.x, p.y - (p.z || 0)); g.rotate((p.spin || 0) + p.t * 0.25); g.fillStyle = p.color; g.fillRect(-p.size, -p.size * 0.45, p.size * 2, p.size * 0.9); g.restore(); }
        else { g.globalAlpha = Math.min(1, life * 1.6); blob(g, p.x, p.y - (p.z || 0), p.size, p.color); }
      }
      g.globalAlpha = 1;
      H.obs.forEach(function (ob) { var info = { P: P, hit: I.hitT[ob.id] == null ? 999 : I.hitT[ob.id], shadow: 'rgba(14,34,10,0.3)' }; try { if (ob.def.drawTop) ob.def.drawTop(g, ob.o, ft, info); else if (!ob.def.draw && ob.def.moving) drawGeneric(g, ob, ft, info, true); } catch (e) { } });
    }
    function drawScreenFx(g, t) {
      var H = I.H, s = I.cam.s, cs = toScreen(H.cup[0], H.cup[1]), f = I.L.field;
      // flag: pulled out while the ball sinks; faded when the ball is near the cup
      var b = I.ball, dx = b.x - H.cup[0], dy = b.y - H.cup[1], near = Math.sqrt(dx * dx + dy * dy) < 40 && (I.phase === 'aim' || I.phase === 'roll' || I.phase === 'settle');
      var lift = I.phase === 'sink' || I.phase === 'result' || I.phase === 'card' || I.phase === 'final' ? 1 : 0, sf = Math.min(s, 2.1) * Math.min(1, Math.max(0.35, (cs[1] - f.y - 6) / (34 * Math.min(s, 2.1))));
      if (!lift) { g.save(); g.globalAlpha = near ? 0.35 : 1; drawFlag(g, cs[0], cs[1], sf, t, 0); g.restore(); }
      // aim: pull line and power ring (screen px)
      if (I.phase === 'aim' && I.aimShown && I.aim.p > 0 && !I.cardOpen) {
        var bs = toScreen(b.x, b.y), a = I.aim.a * Math.PI / 360, wdx = Math.cos(a), wdy = Math.sin(a), c = I.cam, sx = (c.a * wdx + c.c * wdy) / c.s, sy = (c.b * wdx + c.d * wdy) / c.s, pw = I.aim.p / 100;   // unit vector on screen
        var col = pw < 0.5 ? 'rgb(' + Math.round(110 + 290 * pw) + ',225,90)' : 'rgb(255,' + Math.round(225 - 250 * (pw - 0.5)) + ',' + Math.round(90 - 60 * (pw - 0.5)) + ')';
        var br = BALL_R * s, L1 = br + 7, L2 = br + 7 + 22 + 58 * pw;
        g.save(); g.lineCap = 'round';
        g.strokeStyle = 'rgba(0,0,0,0.35)'; g.lineWidth = 5; g.beginPath(); g.moveTo(bs[0] + sx * L1, bs[1] + sy * L1 + 1); g.lineTo(bs[0] + sx * L2, bs[1] + sy * L2 + 1); g.stroke();
        g.strokeStyle = col; g.lineWidth = 3.2; g.beginPath(); g.moveTo(bs[0] + sx * L1, bs[1] + sy * L1); g.lineTo(bs[0] + sx * L2, bs[1] + sy * L2); g.stroke();
        g.fillStyle = col; g.beginPath(); var hx = bs[0] + sx * (L2 + 7), hy = bs[1] + sy * (L2 + 7); g.moveTo(hx, hy); g.lineTo(hx - sx * 11 - sy * 6.5, hy - sy * 11 + sx * 6.5); g.lineTo(hx - sx * 11 + sy * 6.5, hy - sy * 11 - sx * 6.5); g.closePath(); g.fill();
        g.strokeStyle = 'rgba(0,0,0,0.45)'; g.lineWidth = 1; g.stroke();
        // power ring around the ball
        var R = br + 3.5; g.lineWidth = 3; g.strokeStyle = 'rgba(0,0,0,0.35)'; g.beginPath(); g.arc(bs[0], bs[1], R, 0, TAU); g.stroke();
        g.strokeStyle = col; g.lineWidth = 2.4; g.beginPath(); g.arc(bs[0], bs[1], R, -Math.PI / 2, -Math.PI / 2 + TAU * pw); g.stroke();
        if (I.drag) { g.save(); g.beginPath(); g.rect(f.x, f.y, f.w, f.h); g.clip(); var dl = Math.min(maxDrag(), Math.hypot(I.drag.x0 - I.drag.x, I.drag.y0 - I.drag.y)) * 0.6; g.setLineDash([4, 4]); g.strokeStyle = 'rgba(255,255,255,0.55)'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(bs[0], bs[1]); g.lineTo(bs[0] - sx * (R + dl), bs[1] - sy * (R + dl)); g.stroke(); g.setLineDash([]); g.restore(); }
        var tx = bs[0] + R + 16, ty = bs[1] - R - 10;
        tx = clamp(tx, f.x + 18, f.x + f.w - 18); ty = clamp(ty, f.y + 10, f.y + f.h - 10);
        text(g, Math.round(I.aim.p) + '%', tx, ty, { size: 12, weight: 900, align: 'center', color: '#ffffff', ow: 3.5 });
        g.restore();
      }
      // score word pops over the cup
      I.pops.forEach(function (p) {
        var ps = toScreen(p.x, p.y), u = p.t / p.life, k = p.t < 10 ? easeOut(p.t / 10) * 1.12 : 1.12 - 0.12 * Math.min(1, (p.t - 10) / 10), al = u > 0.82 ? (1 - u) / 0.18 : 1;
        var sz = p.word.length > 9 ? 28 : 34, lift = Math.max(52, CUP_R * I.cam.s + 34);
        var y = clamp(ps[1] - lift - 12 * ease(u * 3), f.y + sz * 0.7 + 4, f.y + f.h - sz * 0.7), x = clamp(ps[0], f.x + 130, f.x + f.w - 130);
        if (ps[1] - lift < f.y + sz) y = clamp(ps[1] + lift, f.y + sz, f.y + f.h - sz * 0.7);
        g.save(); g.translate(x, y); g.scale(k, k); try { g.letterSpacing = '1.5px'; } catch (e) { }
        text(g, p.word, 0, 0, { size: sz, weight: 900, align: 'center', color: p.good ? '#ffe36b' : '#fff6dc', ow: 7, oc: p.good ? '#6b3a06' : '#1e2a20', font: SERIF, alpha: al });
        try { g.letterSpacing = '0px'; } catch (e) { }
        g.restore(); I.popRect = { name: 'scorePop', x: x - 130, y: y - sz * 0.7, w: 260, h: sz * 1.4 };
      });
      if (!I.pops.length) I.popRect = null;
    }
    function drawUI(g) {
      if (!I.H || !g) return;
      try {
        var L = I.L, H = I.H, v = I.view, u = P.ui, tot = 0, par = 0, played = 0;
        I.course.forEach(function (h, i) { if (I.scores[i] != null) { tot += I.scores[i]; par += h.par; played++; } });
        var stroke = I.phase === 'card' || I.phase === 'final' || I.phase === 'result' || I.phase === 'sink' ? (I.result ? I.result.strokes : I.strokes) : I.strokes;
        var intro = I.phase === 'intro' ? (I.hf / P.intro) : -1;
        if (!L.narrow) {
          var hp = L.holePanel; panel(g, hp.x, hp.y, hp.w, hp.h);
          text(g, 'HOLE', hp.x + 14, hp.y + 15, { size: 10.5 * u, weight: 800, color: '#e8c978' });
          var nw = text(g, String(I.hi + 1), hp.x + 14, hp.y + 34, { size: 24 * u, weight: 900, color: '#fff6dc', font: SERIF });
          var sw = text(g, '/' + I.course.length, hp.x + 16 + nw, hp.y + 38, { size: 12 * u, weight: 800, color: '#bfb69a' }), cx0 = hp.x + Math.max(62 * u, 26 + nw + sw);
          text(g, H.name, cx0, hp.y + 17, { size: 14 * u, weight: 800, color: '#fff6dc', maxW: hp.x + hp.w - 10 - cx0, font: SERIF });
          var pw2 = text(g, 'PAR ' + H.par, cx0, hp.y + 37, { size: 12 * u, weight: 900, color: '#9fe08a' });
          text(g, 'STROKE ' + stroke, cx0 + pw2 + 12 * u, hp.y + 37, { size: 12 * u, weight: 900, color: '#f6efd9', maxW: hp.x + hp.w - 10 - (cx0 + pw2 + 12 * u) });
          var sp = L.scorePanel; panel(g, sp.x, sp.y, sp.w, sp.h);
          text(g, 'TOTAL', sp.x + 14, sp.y + 15, { size: 10.5 * u, weight: 800, color: '#e8c978' });
          text(g, String(tot), sp.x + 14, sp.y + 35, { size: 22 * u, weight: 900, color: '#fff6dc', font: SERIF });
          text(g, played ? toParStr(tot - par) : 'E', sp.x + 62 * u, sp.y + 35, { size: 16 * u, weight: 900, color: tot - par < 0 ? '#9fe08a' : tot - par > 0 ? '#ffb38a' : '#f6efd9' });
          // the last holes' scores as chips
          var done = []; for (var q2 = 0; q2 <= I.hi; q2++) if (I.scores[q2] != null || q2 === I.hi) done.push(q2);
          var cx = sp.x + 100 * u, avail = sp.w - 104 * u, nchip = Math.max(0, Math.min(done.length, Math.floor(avail / (20 * u)))), list = done.slice(done.length - nchip);
          for (var ci = 0; ci < list.length; ci++) { var c = list[ci];
            var cr = { x: cx + ci * 20 * u, y: sp.y + 22 * u, w: 18 * u, h: 22 * u }, s2 = I.scores[c], d2 = s2 == null ? null : s2 - I.course[c].par;
            rr(g, cr.x, cr.y, cr.w, cr.h, 4); g.fillStyle = d2 == null ? 'rgba(255,255,255,0.08)' : d2 < 0 ? '#3f8f3a' : d2 > 0 ? '#9a4a2e' : '#4a5a4c'; g.fill();
            if (d2 == null) { g.lineWidth = 1; g.strokeStyle = 'rgba(232,201,120,0.8)'; g.stroke(); }
            text(g, String(c + 1), cr.x + cr.w / 2, cr.y - 6, { size: 8.5 * u, weight: 800, align: 'center', color: '#bfb69a' });
            text(g, s2 == null ? String(stroke) : String(s2), cr.x + cr.w / 2, cr.y + cr.h / 2 + 0.5, { size: 11.5 * u, weight: 900, align: 'center', color: '#fff6dc' });
          }
          drawHelp(g, L.help, false);
        } else {
          var st = L.strip; g.fillStyle = 'rgba(14,26,18,0.92)'; g.fillRect(st.x, st.y, st.w, st.h); g.fillStyle = 'rgba(232,201,120,0.75)'; g.fillRect(st.x, st.y + st.h - 1.5, st.w, 1.5);
          text(g, 'HOLE ' + (I.hi + 1) + '/' + I.course.length, st.x + 10, st.y + 17, { size: 12 * u, weight: 900, color: '#e8c978' });
          text(g, H.name, st.x + 10, st.y + 38, { size: 15 * u, weight: 800, color: '#fff6dc', font: SERIF, maxW: st.w * 0.46 });
          text(g, 'PAR ' + H.par + '   STROKE ' + stroke, st.x + st.w - 10, st.y + 17, { size: 12 * u, weight: 900, align: 'right', color: '#9fe08a' });
          text(g, 'TOTAL ' + tot + '  ' + (played ? toParStr(tot - par) : 'E'), st.x + st.w - 10, st.y + 38, { size: 13.5 * u, weight: 900, align: 'right', color: '#fff6dc' });
          var br = L.bar; g.fillStyle = 'rgba(14,26,18,0.92)'; g.fillRect(br.x, br.y, br.w, br.h); g.fillStyle = 'rgba(232,201,120,0.75)'; g.fillRect(br.x, br.y, br.w, 1.5);
          drawHelp(g, L.help, true);
        }
        button(g, L.btnCard, I.cardOpen ? 'Close card' : 'Score card', { hot: I.hot === 'card', size: 12 * u });
        if (L.btnAuto) button(g, L.btnAuto, I.auto ? 'Stop auto' : 'Autoplay', { hot: I.hot === 'auto', size: 12 * u, top: I.auto ? '#7a4a2a' : null, bottom: I.auto ? '#4e2c16' : null });
        if (intro >= 0) drawBanner(g, intro);
        if (I.phase === 'card' || I.phase === 'final' || I.cardOpen) drawCard(g);
      } catch (e) { if (root.console) console.error('mini-golf drawUI: ' + e.message); }
    }
    function helpText(narrow) {
      if (I.auto) return narrow ? ['Autoplay is putting for you.', 'Tap Stop auto to play.'] : 'Autoplay is putting for you. Press any key or Stop auto to play yourself.';
      if (I.phase === 'card') return narrow ? ['Tap the card', 'for the next hole'] : 'Z or tap the card: next hole.';
      return narrow ? ['Drag back from anywhere and', 'let go to putt'] : 'Drag back and let go to putt  \u00b7  Left / Right aim, Up / Down power, Z putts  \u00b7  C score card';
    }
    function drawHelp(g, r, narrow) {
      var h = helpText(narrow);
      if (narrow) { text(g, h[0], r.x, r.y + r.h * 0.3, { size: 12 * P.ui, weight: 700, color: '#e9e1c8', maxW: r.w }); text(g, h[1], r.x, r.y + r.h * 0.72, { size: 12 * P.ui, weight: 700, color: '#bfb69a', maxW: r.w }); }
      else { rr(g, r.x, r.y, r.w, r.h, 8); g.fillStyle = 'rgba(12,22,16,0.72)'; g.fill(); text(g, h, r.x + 12, r.y + r.h / 2 + 0.5, { size: 12 * P.ui, weight: 700, color: '#e9e1c8', maxW: r.w - 22 }); }
    }
    function drawBanner(g, u) {
      var L = I.L, b = L.banner, H = I.H, a = u < 0.15 ? u / 0.15 : u > 0.85 ? (1 - u) / 0.15 : 1, dy = (1 - easeOut(Math.min(1, u / 0.15))) * -10;
      g.save(); g.globalAlpha = clamp(a, 0, 1); g.translate(0, dy);
      if (L.narrow) { g.fillStyle = '#153222'; g.fillRect(b.x - 4, b.y - 3, b.w + 8, b.h + 6); }
      panel(g, b.x, b.y, b.w, b.h, { top: '#2e5a37', bottom: '#183522', blur: 12 });
      var sm = b.w < 300;
      text(g, 'HOLE ' + (I.hi + 1), b.x + 16, b.y + b.h / 2, { size: sm ? 15 : 18, weight: 900, color: '#ffe08a', font: SERIF });
      text(g, H.name, b.x + b.w / 2 + (sm ? 8 : 4), b.y + b.h / 2, { size: sm ? 16 : 21, weight: 700, align: 'center', color: '#fff6dc', font: SERIF, maxW: b.w - (sm ? 150 : 200) });
      rr(g, b.x + b.w - (sm ? 62 : 74), b.y + b.h / 2 - 12, sm ? 50 : 60, 24, 12); g.fillStyle = '#9fe08a'; g.fill();
      text(g, 'PAR ' + H.par, b.x + b.w - (sm ? 37 : 44), b.y + b.h / 2 + 0.5, { size: sm ? 11.5 : 13, weight: 900, align: 'center', color: '#173b1c' });
      g.restore();
    }
    function cardRect() {
      var v = I.view, n = I.course.length, W = Math.min(480 * P.ui, v.w - 20), avail = v.h - 20, rowH = clamp((avail - 96) / (n + 2), 13, 24), h = 96 + (n + 2) * rowH;
      return { x: v.x + (v.w - W) / 2, y: v.y + Math.max(10, (v.h - h) / 2), w: W, h: h, rowH: rowH };
    }
    function drawCard(g) {
      var r = cardRect(), v = I.view, n = I.course.length, final = I.phase === 'final', rh = r.rowH, fs = clamp(rh * 0.56, 9.5, 13.5);
      g.save(); g.fillStyle = 'rgba(6,14,8,0.55)'; g.fillRect(v.x, v.y, v.w, v.h);
      g.shadowColor = 'rgba(0,0,0,0.5)'; g.shadowBlur = 18; g.shadowOffsetY = 4; rr(g, r.x, r.y, r.w, r.h, 10); g.fillStyle = '#f5edd5'; g.fill(); g.shadowColor = 'transparent';
      g.lineWidth = 1.2; g.strokeStyle = '#b9a879'; g.stroke();
      g.save(); rr(g, r.x, r.y, r.w, r.h, 10); g.clip(); g.fillStyle = '#2f6b3a'; g.fillRect(r.x, r.y, r.w, 40); g.fillStyle = '#e8c978'; g.fillRect(r.x, r.y + 40, r.w, 2); g.restore();
      text(g, final ? 'ROUND COMPLETE' : 'SCORE CARD', r.x + 16, r.y + 20, { size: 17, weight: 900, color: '#fff6dc', font: SERIF, maxW: r.w * 0.55 });
      text(g, opt.courseName || 'Fernbrook Green', r.x + r.w - 16, r.y + 21, { size: 12, weight: 700, align: 'right', color: '#cfe8c4', maxW: r.w * 0.38, italic: true, font: SERIF });
      var cols = [{ k: 'HOLE', x: 0.08, a: 'center' }, { k: 'NAME', x: 0.16, a: 'left' }, { k: 'PAR', x: 0.66, a: 'center' }, { k: 'SCORE', x: 0.79, a: 'center' }, { k: '+/-', x: 0.92, a: 'center' }];
      var y0 = r.y + 52;
      cols.forEach(function (c) { text(g, c.k, r.x + r.w * c.x, y0 + rh / 2 - 2, { size: 10, weight: 900, align: c.a, color: '#7a6a44' }); });
      var tot = 0, par = 0; I.cardRowsDrawn = [];
      for (var i = 0; i < n; i++) {
        var h = I.course[i], y = y0 + rh * (i + 1), s = I.scores[i], cur = i === I.hi && !final, fresh = cur && (I.phase === 'card') && s != null;
        if (cur) { g.fillStyle = 'rgba(232,201,120,0.38)'; g.fillRect(r.x + 8, y, r.w - 16, rh); } else if (i % 2) { g.fillStyle = 'rgba(120,100,60,0.08)'; g.fillRect(r.x + 8, y, r.w - 16, rh); }
        g.fillStyle = 'rgba(120,100,60,0.25)'; g.fillRect(r.x + 8, y + rh - 1, r.w - 16, 1);
        var cy = y + rh / 2 + 0.5;
        text(g, String(i + 1), r.x + r.w * 0.08, cy, { size: fs, weight: 900, align: 'center', color: '#3b3322' });
        text(g, h.name, r.x + r.w * 0.16, cy, { size: fs, weight: 700, color: '#3b3322', maxW: r.w * 0.44, font: SERIF });
        text(g, String(h.par), r.x + r.w * 0.66, cy, { size: fs, weight: 800, align: 'center', color: '#3b3322' });
        if (s != null) {
          tot += s; par += h.par; var d = s - h.par, pk = fresh ? 1 + 0.35 * Math.max(0, 1 - (I.hf - I.cardAt) / 16) : 1;
          g.save(); g.translate(r.x + r.w * 0.79, cy); g.scale(pk, pk);
          if (d < 0 || s === 1) { g.strokeStyle = '#2f7d34'; g.lineWidth = 1.4; g.beginPath(); g.arc(0, 0, rh * 0.38, 0, TAU); g.stroke(); }
          else if (d > 0) { g.strokeStyle = '#a2472a'; g.lineWidth = 1.3; g.strokeRect(-rh * 0.36, -rh * 0.36, rh * 0.72, rh * 0.72); }
          text(g, String(s), 0, 0, { size: fs * 1.1, weight: 900, align: 'center', color: '#1d3f8a', italic: true, font: SERIF });
          g.restore();
          text(g, toParStr(d), r.x + r.w * 0.92, cy, { size: fs, weight: 900, align: 'center', color: d < 0 ? '#2f7d34' : d > 0 ? '#a2472a' : '#5a5040' });
        } else text(g, '\u2013', r.x + r.w * 0.79, cy, { size: fs, weight: 700, align: 'center', color: '#b0a280' });
        I.cardRowsDrawn.push(h.id);
      }
      var yt = y0 + rh * (n + 1) + 4;
      g.fillStyle = '#2f6b3a'; g.fillRect(r.x + 8, yt, r.w - 16, rh + 2);
      text(g, 'TOTAL', r.x + r.w * 0.16, yt + rh / 2 + 1, { size: fs, weight: 900, color: '#fff6dc' });
      var allPar = 0; I.course.forEach(function (h) { allPar += h.par; });
      text(g, String(allPar), r.x + r.w * 0.66, yt + rh / 2 + 1, { size: fs, weight: 900, align: 'center', color: '#fff6dc' });
      text(g, String(tot), r.x + r.w * 0.79, yt + rh / 2 + 1, { size: fs * 1.1, weight: 900, align: 'center', color: '#ffe08a' });
      text(g, tot ? toParStr(tot - par) : 'E', r.x + r.w * 0.92, yt + rh / 2 + 1, { size: fs, weight: 900, align: 'center', color: '#ffe08a' });
      var msg = final ? (opt.finalHint || 'Well played!') : I.auto ? 'Next hole in a moment\u2026' : 'Z or tap: next hole', cardHot = I.phase === 'card' || final;
      if (I.cardOpen && !cardHot) msg = 'Z, X or tap: back to the hole';
      text(g, msg, r.x + r.w / 2, r.y + r.h - 18, { size: 12, weight: 800, align: 'center', color: '#6b5a34', maxW: r.w - 30 });
      g.restore();
    }

    /* reading */
    function anchor(id) {
      if (!I.H) return null; var s = I.cam.s, p, w;
      if (id === 'ball') { p = toScreen(I.ball.x, I.ball.y); w = BALL_R * 2 * s; return { x: p[0], y: p[1], cy: p[1], left: p[0] - w / 2, top: p[1] - w / 2, w: w, h: w, footY: p[1] + w / 2, visible: true, id: 'ball' }; }
      if (id === 'cup') { p = toScreen(I.H.cup[0], I.H.cup[1]); w = CUP_R * 2 * s; return { x: p[0], y: p[1], cy: p[1], left: p[0] - w / 2, top: p[1] - w / 2, w: w, h: w, footY: p[1] + w / 2, visible: true, id: 'cup' }; }
      for (var i = 0; i < I.H.obs.length; i++) {
        var ob = I.H.obs[i]; if (ob.id !== id) continue;
        var bx = ob.def.box ? ob.def.box(ob.o) : { x: ob.o.x - 8, y: ob.o.y - 8, w: 16, h: 16 }, a = toScreen(bx.x, bx.y), b = toScreen(bx.x + bx.w, bx.y + bx.h);
        var l = Math.min(a[0], b[0]), t2 = Math.min(a[1], b[1]), ww = Math.abs(b[0] - a[0]), hh = Math.abs(b[1] - a[1]); p = toScreen(ob.o.x, ob.o.y);
        return { x: p[0], y: p[1], cy: p[1], left: l, top: t2, w: ww, h: hh, footY: t2 + hh, visible: true, id: id };
      }
      return null;
    }
    function unitRects() {
      if (!I.H) return [];
      var out = [], a = anchor('ball'), c = anchor('cup');
      out.push({ id: 'ball', x: a.left, y: a.top, w: a.w, h: a.h });
      var fh = 30 * Math.min(I.cam.s, 2.1); out.push({ id: 'cup', x: c.left, y: c.top - fh, w: Math.max(c.w, 16 * Math.min(I.cam.s, 2.1)), h: c.h + fh });
      I.H.obs.forEach(function (ob) { var r = anchor(ob.id); if (r) out.push({ id: ob.id, x: r.left, y: r.top, w: r.w, h: r.h }); });
      return out;
    }
    function uiRects() {
      if (!I.L) return [];
      var L = I.L, out = [];
      function add(name, r) { if (r) out.push({ name: name, x: r.x, y: r.y, w: r.w, h: r.h }); }
      if (L.narrow) { add('top', L.strip); add('bottom', L.bar); } else { add('holePanel', L.holePanel); add('scorePanel', L.scorePanel); add('help', L.help); }
      add('cardButton', L.btnCard); add('autoButton', L.btnAuto);
      if (I.phase === 'intro') add('banner', L.banner);
      if (I.phase === 'card' || I.phase === 'final' || I.cardOpen) add('card', cardRect());
      if (I.popRect) out.push(I.popRect);
      return out;
    }
    function state() {
      var tot = 0, par = 0; I.course.forEach(function (h, i) { if (I.scores[i] != null) { tot += I.scores[i]; par += h.par; } });
      return { hole: I.hi, holes: I.course.length, holeId: I.H ? I.H.id : null, name: I.H ? I.H.name : null, par: I.H ? I.H.par : 0, strokes: I.strokes, penalties: I.penalties, phase: I.phase, frame: I.hf,
        ball: I.ball ? { x: +I.ball.x.toFixed(3), y: +I.ball.y.toFixed(3), moving: I.phase === 'roll' } : null, aim: { a: Math.round(I.aim.a), p: Math.round(I.aim.p) },
        total: tot, toPar: tot - par, scores: I.course.map(function (h, i) { return I.scores[i] == null ? null : I.scores[i]; }), card: I.phase === 'card' || I.phase === 'final' || I.cardOpen,
        auto: I.auto, ended: I.ended ? { total: I.ended.total, toPar: I.ended.toPar } : null, result: I.result ? I.result.word : null, plan: I.bot ? I.bot.src : null, rotated: I.cam ? I.cam.rot : false };
    }
    function actors() {
      if (!I.H) return [];
      var a = anchor('ball'), c = anchor('cup'), out = [{ id: 'ball', x: Math.round(a.x), y: Math.round(a.y), noFace: true, vx: I.phase === 'roll' ? Math.round(I.ball.vx) : 0, note: I.phase }, { id: 'cup', x: Math.round(c.x), y: Math.round(c.y), noFace: true }];
      I.H.obs.forEach(function (ob) { var r = anchor(ob.id); if (r) out.push({ id: ob.id, x: Math.round(r.x), y: Math.round(r.y), noFace: true }); });
      return out;
    }

    var api = {
      version: VERSION, start: start, update: update, drawScene: drawScene, drawUI: drawUI, draw: function (g) { drawScene(g); drawUI(g); },
      key: key, hold: hold, pointer: pointer, setView: setView, setAuto: function (on) { I.auto = !!on; I.bot = null; if (!on) I.aim.p = Math.max(I.aim.p, 0); },
      auto: function () { return I.auto; }, shoot: function (a, p) { if (I.phase === 'aim') I.pending = { a: a, p: p }; else return false; return true; },
      next: next, setEffects: function (o) { if (o && 'bumps' in o) FX.bumps = !!o.bumps; }, openCard: function (on) { I.cardOpen = on == null ? !I.cardOpen : !!on; },
      anchor: anchor, unitRects: unitRects, uiRects: uiRects, fieldRect: function () { var f = I.L.field; return { x: f.x, y: f.y, w: f.w, h: f.h }; },
      toScreen: toScreen, toWorld: toWorld, camera: function () { var c = I.cam; return { s: c.s, rot: c.rot, a: c.a, b: c.b, c: c.c, d: c.d, e: c.e, f: c.f }; },
      state: state, actors: actors, events: function () { return I.events.slice(); }, shots: function () { return I.shots.slice(); },
      hole: function () { return I.H ? I.H.def : null; }, holeIndex: function () { return I.hi; }, course: function () { return I.course.slice(); }, scores: function () { return I.scores.slice(); },
      types: function () { return types; }, params: function () { var o = {}; for (var q in P) o[q] = P[q]; return o; },
      setParams: function (o) { for (var q in o) if (q in DEFAULTS) P[q] = num(o[q], P[q]); if (I.H) { var hi = I.hi; I.H = compile(I.course[hi], types, P); I.cacheKey = ''; I.bot = null; I.previewKey = ''; } layout(); },
      cardRows: function () { return I.cardRowsDrawn.slice(); }, audit: function () { return { outside: I.audit.outside, checks: I.audit.checks }; },
      // the shot search and the physics for this instance's types and parameters
      solve: function (hole, o) { var def = typeof hole === 'number' ? I.course[hole] : hole || (I.H && I.H.def); return solve(compile(def, types, P), o); },
      simulate: function (from, shot, o) { return simulate(I.H, from, shot, o); },
      phase: function () { return I.phase; }, frame: function () { return I.hf; },
      _internal: I
    };
    return api;
  }

  // check(hole, {types, params, maxStrokes, budget}) -> {ok, problems, strokes, plan, sims}: the data is valid AND the
  // shot search holes it within par (the check a level jam or CI runs on every new hole).
  function allTypes(extra) { var T = {}, k; for (k in TYPES) T[k] = TYPES[k]; for (k in (extra || {})) if (extra[k]) T[k] = extra[k]; return T; }
  function params(o) { var P = {}, k; for (k in DEFAULTS) P[k] = DEFAULTS[k]; for (k in (o || {})) if (k in DEFAULTS) P[k] = num(o[k], DEFAULTS[k]); return P; }
  function check(hole, o) {
    o = o || {}; var T = allTypes(o.types), problems = validate(hole, T);
    if (problems.length) return { ok: false, problems: problems, strokes: null, plan: null, sims: 0 };
    var H = compile(hole, T, params(o.params)), r = solve(H, { maxStrokes: o.maxStrokes || hole.par, budget: o.budget });
    if (!r.ok) problems.push(r.plan ? 'holed in ' + r.strokes + ', over par ' + hole.par : 'not holed within par ' + hole.par + ' (closest ' + Math.round(r.best) + ' units, ' + r.sims + ' shots tried)');
    return { ok: r.ok, problems: problems, strokes: r.strokes, plan: r.plan, sims: r.sims, trace: r.trace };
  }
  root.GameDNA_MiniGolf = {
    version: VERSION, create: create, COURSE: COURSE, TYPES: TYPES, DEFAULTS: DEFAULTS,
    BALL_R: BALL_R, CUP_R: CUP_R, WALL_T: WALL_T, STEP: STEP, WATER_DELAY: WATER_DELAY,
    validate: function (hole, types) { return validate(hole, allTypes(types)); },
    compile: function (hole, types, p) { return compile(hole, allTypes(types), params(p)); },
    simulate: simulate, stepFrame: stepFrame, newBall: newBall, replay: replay,
    solve: function (hole, o) { o = o || {}; var H = hole && hole.segs ? hole : compile(hole, allTypes(o.types), params(o.params)); return solve(H, o); },
    check: check,
    text: function (g, s, x, y, o) { return text(g, s, x, y, o); },
    drawBall: function (g, x, y, k) { drawBall(g, x, y, k); },
    drawFlag: function (g, x, y, s, t) { drawFlag(g, x, y, s, t || 0, 0); },
    scoreWord: function (strokes, par) { return scoreWord(strokes - par, par, strokes); },
    _truncated: function () { return { n: TRUNC.n, list: TRUNC.list.slice() }; }
  };
})(typeof window !== 'undefined' ? window : globalThis);
