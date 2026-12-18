/* GameDNA_MarbleMaze3D v1.0.0 (N-07 marble-maze-3d), Game DNA library.
   A tilting marble maze for three.js 0.149.0 (classic build, window.THREE). One global, no other dependencies, ASCII only.
   Works from file:// and http. The rules, physics, level checker and autoplay route need no THREE (they run in Node).

   What it owns: levels as text maps (walls, floor, holes, open sky, start, checkpoints, gems, the goal cup) plus moving
   platforms as data; the board tilt (eased toward the player's stick, capped); the marble physics in fixed 60 Hz steps
   (a rolling sphere on the tilted plane: gravity along the board, rolling drag, wall bounces, tipping over hole rims and
   edges, falling, respawning at the last checkpoint, riding platforms); gems, the goal that opens when every gem is
   taken, the level clock; an autoplay route (grid search over the map and the platforms, then a steering controller);
   a level checker (static rules + the autoplay run headless). The view part builds the board, the marble, the sky,
   lights, a camera that leans slightly with the board, particles, a 2D HUD helper, anchors and a text state.
   What the game owns: menus, the level list, input devices, the main loop.

   Contact rule: the marble's centre is always at the height of its support: r above the floor or a platform, or
   sqrt(r^2 - e^2) above a rim edge it is tipping over (e = how far the centre has left the support). A check measures the
   gap in world space from the drawn meshes. Determinism: everything that moves is stepped at a fixed 60 Hz; render() only
   draws. API: see module/README.md. */
(function (root) {
  'use strict';
  var VERSION = '1.0.0';
  var TAU = Math.PI * 2, DT = 1 / 60, SUB = 2;

  var DEFAULTS = {
    maxTilt: 14, tiltRate: 90, gravity: 18, drag: 0.35, maxSpeed: 6, bounce: 0.35, radius: 0.3, holeRadius: 0.4,
    fallMs: 950, spawnDrop: 1.3, gemsToOpen: 'all', camLean: 0.2, camDist: 4.0, camHeight: 7.4, fov: 50, palette: 'garden',
    marble: 'glass', shadows: 'soft', maxDpr: 2, botMistake: 'off', botSpeed: 2.6
  };

  // Map characters. '_' and ' ' are open sky (the marble falls), '#' a wall block, 'o' a hole in a floor tile.
  var CH = { wall: '#', floor: '.', hole: 'o', start: 'S', check: 'C', gem: '*', goal: 'G', sky: '_' };
  function floorLike(ch) { return ch === '.' || ch === 'S' || ch === 'C' || ch === '*' || ch === 'G' || ch === 'o'; }

  // ------------------------------------------------------------------ small helpers
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function num(v, d) { return v == null || v === '' || isNaN(+v) ? d : +v; }
  function smooth(f) { f = clamp(f, 0, 1); return f * f * (3 - 2 * f); }
  function copy(o) { return JSON.parse(JSON.stringify(o)); }
  function mergeParams(p) {
    var o = {}, k; for (k in DEFAULTS) o[k] = DEFAULTS[k];
    if (p) for (k in p) if (p[k] != null && p[k] !== '') o[k] = typeof DEFAULTS[k] === 'number' ? num(p[k], DEFAULTS[k]) : p[k];
    return o;
  }
  // quaternion helpers ([x, y, z, w]); the marble's spin is integrated in the step, so ?t= stills match play
  function qmul(a, b) {
    return [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
      a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
  }
  function qnorm(q) { var l = Math.hypot(q[0], q[1], q[2], q[3]) || 1; return [q[0] / l, q[1] / l, q[2] / l, q[3] / l]; }

  // ------------------------------------------------------------------ levels: text map + data -> compiled level
  // def = {id, name, map: [rows], movers: [{path: [[c, r], [c, r]], size: [w, h], period, pause, phase}], palette, par}
  function compile(def) {
    var rows = (def && def.map) || [], H = rows.length, W = 0, r, c;
    for (r = 0; r < H; r++) W = Math.max(W, rows[r].length);
    var g = [], gems = [], checks = [], holes = [], start = null, goal = null, floors = 0;
    for (r = 0; r < H; r++) {
      g.push([]);
      for (c = 0; c < W; c++) {
        var ch = rows[r].charAt(c) || '_'; if (ch === ' ') ch = '_';
        g[r].push(ch);
        if (floorLike(ch)) floors++;
        if (ch === 'S') start = [c, r]; else if (ch === 'G') goal = [c, r]; else if (ch === '*') gems.push([c, r]);
        else if (ch === 'C') checks.push([c, r]); else if (ch === 'o') holes.push([c, r]);
      }
    }
    var L = { def: def, id: def && def.id, name: (def && def.name) || 'Level', W: W, H: H, g: g, gems: gems, checks: checks, holes: holes,
      start: start, goal: goal, floors: floors, movers: [] };
    L.X = function (cc) { return cc + 0.5 - W / 2; };
    L.Z = function (rr) { return rr + 0.5 - H / 2; };
    L.cellOf = function (x, z) { return [Math.floor(x + W / 2), Math.floor(z + H / 2)]; };
    L.at = function (cc, rr) { return rr >= 0 && rr < H && cc >= 0 && cc < W ? g[rr][cc] : '_'; };
    ((def && def.movers) || []).forEach(function (m, i) {
      var p = m.path || [], A = p[0] || [0, 0], B = p[1] || A, sz = m.size || [1, 1];
      var T = Math.max(1, num(m.period, 6)), pause = clamp(num(m.pause, 1.4), 0, T / 2 - 0.2);
      L.movers.push({ i: i, id: m.id || 'mover' + i, A: [L.X(A[0]), L.Z(A[1])], B: [L.X(B[0]), L.Z(B[1])], cA: A.slice(), cB: B.slice(),
        w: num(sz[0], 1), h: num(sz[1], 1), T: T, pause: pause, phase: num(m.phase, 0) });
    });
    return L;
  }
  // a platform's centre and velocity at level time t (s): wait at A, glide to B (smoothstep), wait at B, glide back
  function moverAt(m, t) {
    var T = m.T, tt = (T - 2 * m.pause) / 2, u = ((t + m.phase * T) % T + T) % T, f, df = 0, from = m.A, to = m.B;
    if (u < m.pause) f = 0;
    else if (u < m.pause + tt) { var k = (u - m.pause) / tt; f = smooth(k); df = 6 * k * (1 - k) / tt; }
    else if (u < 2 * m.pause + tt) f = 1;
    else { var k2 = (u - 2 * m.pause - tt) / tt; f = 1 - smooth(k2); df = -6 * k2 * (1 - k2) / tt; }
    var dx = to[0] - from[0], dz = to[1] - from[1];
    return { x: from[0] + dx * f, z: from[1] + dz * f, vx: dx * df, vz: dz * df, f: f, still: df === 0, atA: f === 0, atB: f === 1 };
  }

  // ------------------------------------------------------------------ support: what holds the marble up at (x, z)
  // returns {e, nx, nz, kind, mover, hole}: e = how far the centre has left the supporting surface (0 = fully on it),
  // n = the direction it tips toward (away from the support); kind floor | mover | rim | none
  function rectDist(x, z, cx, cz, hw, hh) {
    var dx = Math.max(Math.abs(x - cx) - hw, 0), dz = Math.max(Math.abs(z - cz) - hh, 0);
    var qx = clamp(x, cx - hw, cx + hw), qz = clamp(z, cz - hh, cz + hh);
    return { d: Math.hypot(dx, dz), qx: qx, qz: qz };
  }
  function supportAt(S, x, z) {
    var L = S.L, P = S.P, i, best = null;
    for (i = 0; i < L.movers.length; i++) {
      var m = L.movers[i], mp = S.mp[i], hw = m.w / 2 - 0.02, hh = m.h / 2 - 0.02;
      var rd = rectDist(x, z, mp.x, mp.z, hw, hh);
      if (rd.d === 0) return { e: 0, kind: 'mover', mover: i, nx: 0, nz: 0, sx: mp.x, sz: mp.z };
      if (!best || rd.d < best.e) best = { e: rd.d, nx: (x - rd.qx) / (rd.d || 1), nz: (z - rd.qz) / (rd.d || 1), kind: 'rim', mover: i, edge: 'mover' };
    }
    var cl = L.cellOf(x, z), ch = L.at(cl[0], cl[1]);
    if (floorLike(ch)) {
      var isGoalOpen = ch === 'G' && S.goalOpen, R = ch === 'G' ? P.holeRadius : P.holeRadius;
      if (ch === 'o' || isGoalOpen) {
        var hx = L.X(cl[0]), hz = L.Z(cl[1]), d = Math.hypot(x - hx, z - hz);
        if (d >= R) return { e: 0, kind: 'floor', nx: 0, nz: 0 };
        var nx = d > 1e-6 ? (hx - x) / d : 1, nz = d > 1e-6 ? (hz - z) / d : 0;
        return { e: R - d, kind: 'rim', nx: nx, nz: nz, hole: ch === 'G' ? 'goal' : cl[0] + ',' + cl[1], hx: hx, hz: hz, R: R, edge: 'hole' };
      }
      return { e: 0, kind: 'floor', nx: 0, nz: 0 };
    }
    // over open sky (or a wall, which collisions keep the marble out of): nearest floor tile or platform edge
    for (var dr = -1; dr <= 1; dr++) for (var dc = -1; dc <= 1; dc++) {
      var c2 = cl[0] + dc, r2 = cl[1] + dr; if (!floorLike(L.at(c2, r2))) continue;
      var rd2 = rectDist(x, z, L.X(c2), L.Z(r2), 0.5, 0.5);
      if (!best || rd2.d < best.e) best = { e: rd2.d, nx: (x - rd2.qx) / (rd2.d || 1), nz: (z - rd2.qz) / (rd2.d || 1), kind: 'rim', edge: 'tile', qx: rd2.qx, qz: rd2.qz };
    }
    return best || { e: 9, kind: 'none', nx: 0, nz: 0 };
  }

  // ------------------------------------------------------------------ the simulation state of one level
  function makeSim(def, params) {
    var P = mergeParams(params), L = compile(def), S = { P: P, L: L };
    S.reset = function () {
      S.t = 0; S.vt = 0; S.frame = 0; S.phase = 'play'; S.gemsGot = []; S.goalOpen = P.gemsToOpen === 'none' || !L.gems.length; S.falls = 0; S.bumps = 0;
      S.tilt = [0, 0]; S.target = [0, 0]; S.cp = L.start ? [L.X(L.start[0]), L.Z(L.start[1])] : [0, 0]; S.cpCell = L.start ? L.start.slice() : [0, 0]; S.cpIds = {};
      S.m = { x: S.cp[0], z: S.cp[1], y: P.radius, vx: 0, vz: 0, vy: 0, mode: 'roll', q: [0, 0, 0, 1], on: 'floor', mover: -1, e: 0, modeT: 0, spin: 0 };
      S.mp = L.movers.map(function (m) { return moverAt(m, 0); });
      S.events = []; S.rides = 0; S.rideMs = 0; S.clearAt = null; S.goalAt = null; S.tunnel = 0; S.maxGap = 0;
    };
    S.reset();
    return S;
  }
  function emit(S, ev) { ev.t = Math.round(S.t * 1000); ev.frame = S.frame; S.events.push(ev); }

  // one fixed step: stick = {x, y} in -1..1 (x: roll right, y: roll toward the camera) or null
  function stepSim(S, stick, dt) {
    dt = dt || DT; var P = S.P, L = S.L, m = S.m, r = P.radius, h = dt / SUB, k;
    var maxT = P.maxTilt * Math.PI / 180, rate = P.tiltRate * Math.PI / 180;
    S.frame++;
    var live = m.mode === 'roll' && S.phase === 'play';
    var sx = live && stick ? clamp(+stick.x || 0, -1, 1) : 0, sy = live && stick ? clamp(+stick.y || 0, -1, 1) : 0;
    var sl = Math.hypot(sx, sy); if (sl > 1) { sx /= sl; sy /= sl; }
    S.target = [sy * maxT, -sx * maxT];            // [about X (pitch), about Z (roll)]
    for (var sub = 0; sub < SUB; sub++) {
      for (k = 0; k < 2; k++) S.tilt[k] += clamp(S.target[k] - S.tilt[k], -rate * h, rate * h);
      S.vt += h;
      if (S.phase === 'ready') continue;
      if (S.phase !== 'clear') S.t += h;
      for (k = 0; k < L.movers.length; k++) S.mp[k] = moverAt(L.movers[k], S.t);
      if (m.mode === 'roll') rollStep(S, h);
      else if (m.mode === 'fall') fallStep(S, h);
      else if (m.mode === 'spawn') spawnStep(S, h);
      else if (m.mode === 'goal') goalStep(S, h);
    }
    if (m.mode === 'roll' && m.on === 'mover') S.rideMs += dt * 1000;
    if (S.phase === 'goal' && S.t - S.goalAt > 1.1) { S.phase = 'clear'; S.clearAt = S.t; S.clearVt = S.vt; emit(S, { type: 'clear', ms: Math.round(S.goalAt * 1000), gems: S.gemsGot.length, falls: S.falls }); }
  }
  function gLocal(S) {   // gravity in board coordinates (board rotation = Rx(pitch) * Rz(roll))
    var g = S.P.gravity, ax = S.tilt[0], az = S.tilt[1];
    return [-g * Math.cos(ax) * Math.sin(az), g * Math.sin(ax)];
  }
  function rollStep(S, h) {
    var P = S.P, L = S.L, m = S.m, r = P.radius, gl = gLocal(S), K = 5 / 7;
    // support before moving: carry on a platform
    var sp = supportAt(S, m.x, m.z);
    if (sp.kind === 'mover') { var mv = S.mp[sp.mover]; m.x += mv.vx * h; m.z += mv.vz * h; }
    var ax = K * gl[0], az = K * gl[1];
    if (sp.kind === 'rim') { var tip = K * P.gravity * (sp.e / r); ax += sp.nx * tip; az += sp.nz * tip; }
    m.vx += ax * h; m.vz += az * h;
    var dr = Math.max(0, 1 - P.drag * h); m.vx *= dr; m.vz *= dr;
    var sp2 = Math.hypot(m.vx, m.vz); if (sp2 > P.maxSpeed) { m.vx *= P.maxSpeed / sp2; m.vz *= P.maxSpeed / sp2; }
    var ox = m.x, oz = m.z;
    m.x += m.vx * h; m.z += m.vz * h;
    collideWalls(S);
    if (m.on === 'mover' && m.mover >= 0) collideDeck(S, m.mover);
    // spin: roll without slipping relative to the support (axis = up x velocity)
    var ddx = m.x - ox, ddz = m.z - oz, dl = Math.hypot(ddx, ddz);
    if (dl > 1e-7) { var ang = dl / r, s = Math.sin(ang / 2) / dl; m.q = qnorm(qmul([ddz * s, 0, -ddx * s, Math.cos(ang / 2)], m.q)); m.spin += ang; }
    // new support: height, transitions, falling
    var s3 = supportAt(S, m.x, m.z), was = m.on;
    m.e = s3.e;
    if (s3.kind === 'mover' || s3.kind === 'floor') { m.y = r; m.on = s3.kind; m.mover = s3.kind === 'mover' ? s3.mover : -1; }
    else if (s3.e < 0.72 * r) { m.y = Math.sqrt(r * r - s3.e * s3.e); m.on = 'rim'; m.rim = s3; }
    else {
      if (s3.hole === 'goal') { enterGoal(S, s3); return; }
      var fsp = Math.hypot(m.vx, m.vz); m.fallSpin = fsp > 1e-4 ? [m.vz / fsp, -m.vx / fsp, fsp / r] : [1, 0, 0];   // keep rolling the way it went
      m.mode = 'fall'; m.modeT = 0; m.vy = 0; m.fallInto = s3.edge === 'hole' ? [s3.hx, s3.hz] : null; m.fallN = [s3.nx, s3.nz]; m.on = 'air';
      S.falls++; emit(S, { type: 'fall', into: s3.edge === 'hole' ? 'hole' : 'edge', hole: s3.hole || null, x: m.x, z: m.z });
      return;
    }
    if (s3.kind === 'rim' && s3.hole === 'goal' && s3.e > 0.42 * r) { enterGoal(S, s3); return; }
    // velocity relative to the support: hop on / off a platform keeps the ground speed
    if (was !== m.on) {
      if (m.on === 'mover' && was !== 'mover') { var a = S.mp[m.mover]; S.rides++; emit(S, { type: 'board', mover: L.movers[m.mover].id }); m.vx -= a.vx; m.vz -= a.vz; m.lastMover = m.mover; }
      else if (was === 'mover' && m.on !== 'mover') { var b = S.mp[m.lastMover] || { vx: 0, vz: 0 }; emit(S, { type: 'alight', mover: L.movers[m.lastMover].id }); m.vx += b.vx; m.vz += b.vz; }
    }
    // pickups
    L.gems.forEach(function (gm, i) {
      if (S.gemsGot.indexOf(i) >= 0) return;
      if (Math.hypot(m.x - L.X(gm[0]), m.z - L.Z(gm[1])) < r + 0.22) {
        S.gemsGot.push(i); emit(S, { type: 'gem', gem: i, got: S.gemsGot.length, total: L.gems.length });
        if (!S.goalOpen && (P.gemsToOpen !== 'all' || S.gemsGot.length === L.gems.length)) { S.goalOpen = true; emit(S, { type: 'open' }); }
      }
    });
    L.checks.forEach(function (cp, i) {
      if (S.cpIds[i]) return;
      if (Math.hypot(m.x - L.X(cp[0]), m.z - L.Z(cp[1])) < 0.45) { S.cpIds[i] = 1; S.cp = [L.X(cp[0]), L.Z(cp[1])]; S.cpCell = cp.slice(); emit(S, { type: 'checkpoint', check: i }); }
    });
  }
  function collideWalls(S) {
    var L = S.L, m = S.m, r = S.P.radius, cl = L.cellOf(m.x, m.z), hit = 0;
    for (var it = 0; it < 2; it++) for (var dr = -1; dr <= 1; dr++) for (var dc = -1; dc <= 1; dc++) {
      var c = cl[0] + dc, rr = cl[1] + dr; if (L.at(c, rr) !== '#') continue;
      var cx = L.X(c), cz = L.Z(rr), qx = clamp(m.x, cx - 0.5, cx + 0.5), qz = clamp(m.z, cz - 0.5, cz + 0.5);
      var dx = m.x - qx, dz = m.z - qz, d = Math.hypot(dx, dz);
      if (d >= r) continue;
      var nx, nz;
      if (d < 1e-9) { var px = m.x - cx, pz = m.z - cz; if (Math.abs(px) > Math.abs(pz)) { nx = px > 0 ? 1 : -1; nz = 0; } else { nx = 0; nz = pz > 0 ? 1 : -1; } d = 0; S.tunnel++; }
      else { nx = dx / d; nz = dz / d; }
      m.x += nx * (r - d); m.z += nz * (r - d);
      var vn = m.vx * nx + m.vz * nz;
      if (vn < 0) { m.vx -= (1 + S.P.bounce) * vn * nx; m.vz -= (1 + S.P.bounce) * vn * nz; if (-vn > hit) hit = -vn; }
    }
    if (hit > 0.6) { S.bumps++; emit(S, { type: 'bump', speed: +hit.toFixed(2), x: m.x, z: m.z }); }
  }
  // a platform deck has a low brass rim on every side; the gate facing the dock opens while it waits at that stop
  function deckGates(L, mv, mp) {
    var ax = mv.B[0] - mv.A[0], az = mv.B[1] - mv.A[1], al = Math.hypot(ax, az) || 1; ax /= al; az /= al;
    var open = mp.still && mp.atA ? [-ax, -az] : mp.still && mp.atB ? [ax, az] : null;
    return { open: open, ax: ax, az: az };
  }
  function collideDeck(S, i) {
    var L = S.L, m = S.m, mv = L.movers[i], mp = S.mp[i], gt = deckGates(L, mv, mp), lim = [mv.w / 2 - 0.2, mv.h / 2 - 0.2];
    var dx = m.x - mp.x, dz = m.z - mp.z, hit = 0;
    [[1, 0, 0], [-1, 0, 0], [0, 1, 1], [0, -1, 1]].forEach(function (sd) {
      if (gt.open && Math.abs(gt.open[0] - sd[0]) < 0.01 && Math.abs(gt.open[1] - sd[1]) < 0.01) return;
      var d = sd[0] ? dx * sd[0] : dz * sd[1], lm = lim[sd[2]];
      if (d <= lm) return;
      if (sd[0]) { m.x -= sd[0] * (d - lm); dx = m.x - mp.x; } else { m.z -= sd[1] * (d - lm); dz = m.z - mp.z; }
      var vn = sd[0] ? m.vx * sd[0] : m.vz * sd[1];
      if (vn > 0) { if (sd[0]) m.vx -= (1 + S.P.bounce) * vn * sd[0]; else m.vz -= (1 + S.P.bounce) * vn * sd[1]; hit = Math.max(hit, vn); }
    });
    if (hit > 0.6) { S.bumps++; emit(S, { type: 'bump', speed: +hit.toFixed(2), x: m.x, z: m.z, deck: mv.id }); }
  }
  function fallStep(S, h) {
    var m = S.m, P = S.P; m.modeT += h; m.vy -= P.gravity * 0.8 * h; m.y += m.vy * h;
    if (m.fallSpin && m.fallSpin[2] > 0) { var ang = m.fallSpin[2] * h, sn = Math.sin(ang / 2); m.q = qnorm(qmul([m.fallSpin[0] * sn, 0, m.fallSpin[1] * sn, Math.cos(ang / 2)], m.q)); m.spin += ang; m.fallSpin[2] *= 0.985; }
    if (m.fallInto) { var k = Math.min(1, 14 * h); m.x += (m.fallInto[0] - m.x) * k; m.z += (m.fallInto[1] - m.z) * k; m.vx *= 0.9; m.vz *= 0.9; }
    else { m.x += (m.vx + m.fallN[0] * 0.8) * h; m.z += (m.vz + m.fallN[1] * 0.8) * h; }
    if (m.modeT * 1000 >= P.fallMs) respawn(S);
  }
  function respawn(S) {
    var m = S.m, P = S.P;
    m.x = S.cp[0]; m.z = S.cp[1]; m.vx = m.vz = 0; m.vy = 0; m.y = P.radius + P.spawnDrop; m.mode = 'spawn'; m.modeT = 0; m.on = 'air'; m.mover = -1;
    S.tilt = [0, 0]; emit(S, { type: 'respawn', x: m.x, z: m.z, check: S.cpCell.slice() });
  }
  function spawnStep(S, h) {
    var m = S.m, P = S.P, r = P.radius; m.modeT += h; m.vy -= P.gravity * 0.8 * h; m.y += m.vy * h;
    if (m.y <= r) { m.y = r; if (m.vy < -1.2) { m.vy = -m.vy * 0.32; emit(S, { type: 'land', speed: +(-m.vy).toFixed(2) }); } else { m.vy = 0; m.mode = 'roll'; m.on = 'floor'; } }
  }
  function enterGoal(S, sp) {
    var m = S.m; m.mode = 'goal'; m.modeT = 0; m.on = 'air'; m.gx = sp.hx; m.gz = sp.hz; m.vy = 0; S.phase = 'goal'; S.goalAt = S.t;
    emit(S, { type: 'goal', ms: Math.round(S.t * 1000), gems: S.gemsGot.length, total: S.L.gems.length, falls: S.falls });
  }
  function goalStep(S, h) {
    var m = S.m, P = S.P, r = P.radius, k = Math.min(1, 10 * h), floorY = -0.42 + r;
    m.modeT += h; m.x += (m.gx - m.x) * k; m.z += (m.gz - m.z) * k;
    if (m.y > floorY) { m.vy -= P.gravity * 0.7 * h; m.y = Math.max(floorY, m.y + m.vy * h); if (m.y === floorY) m.vy = 0; }
  }

  // ------------------------------------------------------------------ the autoplay route: plan on the grid, then steer
  // Nodes: floor cells (holes excluded) and each platform's two stops. Edges: 4-neighbour floor steps; a dock edge from a floor
  // cell next to a stop onto the stop; a ride edge between the two stops of one platform.
  function graph(L) {
    var N = {}, key = function (c, r) { return c + ',' + r; };
    for (var r = 0; r < L.H; r++) for (var c = 0; c < L.W; c++) {
      var ch = L.g[r][c]; if (!floorLike(ch) || ch === 'o') continue;
      var k = key(c, r), adj = [];
      [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (d) { var c2 = c + d[0], r2 = r + d[1], ch2 = L.at(c2, r2); if (floorLike(ch2) && ch2 !== 'o') adj.push({ to: key(c2, r2), cost: 1 }); });
      N[k] = { c: c, r: r, adj: adj };
    }
    L.movers.forEach(function (m, i) {
      [['A', m.cA, m.cB], ['B', m.cB, m.cA]].forEach(function (s) {
        var k = 'm' + i + s[0]; N[k] = { c: s[1][0], r: s[1][1], adj: [{ to: 'm' + i + (s[0] === 'A' ? 'B' : 'A'), cost: 3, ride: i }], stop: s[0], mover: i };
      });
    });
    L.movers.forEach(function (m, i) {
      [['A', m.cA], ['B', m.cB]].forEach(function (s) {
        var hw = Math.floor(m.w / 2) + 1, hh = Math.floor(m.h / 2) + 1;
        [[hw, 0], [-hw, 0], [0, hh], [0, -hh]].forEach(function (d) {
          var c2 = s[1][0] + d[0], r2 = s[1][1] + d[1], k2 = key(c2, r2); if (!N[k2]) return;
          // the dock must face the platform across open sky or touch it directly
          N[k2].adj.push({ to: 'm' + i + s[0], cost: 2, dock: i }); N['m' + i + s[0]].adj.push({ to: k2, cost: 2, undock: i });
        });
      });
    });
    return N;
  }
  function bfs(N, from) {   // Dijkstra on small integer costs
    var dist = {}, prev = {}, open = [from]; dist[from] = 0;
    while (open.length) {
      var bi = 0; for (var i = 1; i < open.length; i++) if (dist[open[i]] < dist[open[bi]]) bi = i;
      var u = open.splice(bi, 1)[0];
      (N[u] ? N[u].adj : []).forEach(function (e) { var nd = dist[u] + e.cost; if (dist[e.to] == null || nd < dist[e.to]) { dist[e.to] = nd; prev[e.to] = u; open.push(e.to); } });
    }
    return { dist: dist, prev: prev };
  }
  function pathTo(res, to) { if (res.dist[to] == null) return null; var p = [to]; while (res.prev[p[0]] != null) p.unshift(res.prev[p[0]]); return p; }
  // gems in the order that makes the whole route shortest (all orders up to 6 gems), then the goal
  function planRoute(L, fromCell, gemsLeft) {
    var N = graph(L), key = function (c) { return c[0] + ',' + c[1]; }, from = key(fromCell);
    if (!N[from]) return { ok: false, why: 'the start is not on a floor tile' };
    var stops = gemsLeft.map(function (i) { return key(L.gems[i]); }), goal = L.goal ? key(L.goal) : null;
    if (!goal) return { ok: false, why: 'no goal' };
    var memo = {}, D = function (a) { return memo[a] || (memo[a] = bfs(N, a)); };
    var bestCost = Infinity, best = null;
    function perm(cur, left, cost, order) {
      if (cost >= bestCost) return;
      if (!left.length) { var dg = D(cur).dist[goal]; if (dg != null && cost + dg < bestCost) { bestCost = cost + dg; best = order.slice(); } return; }
      for (var i = 0; i < left.length; i++) { var d = D(cur).dist[left[i]]; if (d == null) continue; order.push(left[i]); perm(left[i], left.slice(0, i).concat(left.slice(i + 1)), cost + d, order); order.pop(); }
    }
    if (stops.length > 6) { // greedy beyond 6 gems
      var cur = from, left = stops.slice(), order = [], cost = 0;
      while (left.length) { var bj = -1; for (var j = 0; j < left.length; j++) { var dj = D(cur).dist[left[j]]; if (dj != null && (bj < 0 || dj < D(cur).dist[left[bj]])) bj = j; } if (bj < 0) break; cost += D(cur).dist[left[bj]]; cur = left[bj]; order.push(cur); left.splice(bj, 1); }
      if (!left.length && D(cur).dist[goal] != null) { best = order; bestCost = cost + D(cur).dist[goal]; }
    } else perm(from, stops, 0, []);
    if (!best) {
      var unreachable = stops.filter(function (s) { return D(from).dist[s] == null; });
      return { ok: false, why: unreachable.length ? 'gem at ' + unreachable[0] + ' cannot be reached' : 'the goal cannot be reached' };
    }
    var legs = [], at = from;
    best.concat([goal]).forEach(function (tgt) {
      var p = pathTo(D(at), tgt); legs.push(p); at = tgt;
    });
    // flatten into steps: {kind: 'move', cells: [...]}, {kind: 'board', mover}, {kind: 'ride', mover}, ...
    var steps = [], run = [];
    legs.forEach(function (p, li) {
      for (var i = 0; i < p.length; i++) {
        var n = N[p[i]];
        if (n.mover != null) {
          if (run.length) { steps.push({ kind: 'move', cells: run }); run = []; }
          var nxt = N[p[i + 1]];
          if (nxt && nxt.mover === n.mover) { steps.push({ kind: 'board', mover: n.mover, stop: n.stop }); steps.push({ kind: 'ride', mover: n.mover, to: nxt.stop }); i++; }
          continue;
        }
        if (!run.length || run[run.length - 1][0] !== n.c || run[run.length - 1][1] !== n.r) run.push([n.c, n.r]);
      }
      if (run.length) { steps.push({ kind: 'move', cells: run, stopAtEnd: true }); run = [run[run.length - 1]]; }
    });
    steps = steps.filter(function (s) { return s.kind !== 'move' || s.cells.length > 1 || s.stopAtEnd; });
    return { ok: true, cost: bestCost, order: best, steps: steps };
  }
  // corners of a cell path (keep the cells where the direction changes)
  function corners(cells) {
    if (cells.length < 3) return cells.slice();
    var out = [cells[0]];
    for (var i = 1; i < cells.length - 1; i++) {
      var a = cells[i - 1], b = cells[i], c = cells[i + 1];
      if ((b[0] - a[0]) !== (c[0] - b[0]) || (b[1] - a[1]) !== (c[1] - b[1])) out.push(b);
    }
    out.push(cells[cells.length - 1]); return out;
  }
  function makeBot(S) { return { plan: null, si: 0, wi: 0, wait: 0, mistake: S.P.botMistake === 'on' ? 'armed' : 'off', replans: 0 }; }
  function botReplan(S, B) {
    var L = S.L, cell = L.cellOf(S.m.x, S.m.z), left = [];
    for (var i = 0; i < L.gems.length; i++) if (S.gemsGot.indexOf(i) < 0) left.push(i);
    if (S.m.on === 'mover' && S.m.mover >= 0) {   // riding: plan from a floor cell next to the stop the platform waits at
      var mv = L.movers[S.m.mover], mp = S.mp[S.m.mover], st = mp.atA ? mv.cA : mv.cB, best = null;
      [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (d) { var c = st[0] + d[0] * (Math.floor(mv.w / 2) + 1), r = st[1] + d[1] * (Math.floor(mv.h / 2) + 1), ch = L.at(c, r); if (!best && floorLike(ch) && ch !== 'o') best = [c, r]; });
      if (best) cell = best;
    }
    if (!floorLike(L.at(cell[0], cell[1])) || L.at(cell[0], cell[1]) === 'o') cell = S.cpCell.slice();
    B.plan = planRoute(L, cell, left); B.si = 0; B.wi = 0; B.replans++;
    if (B.plan.ok) B.plan.steps.forEach(function (s) { if (s.kind === 'move') s.pts = corners(s.cells).map(function (c) { return [L.X(c[0]), L.Z(c[1])]; }); });
  }
  // steer toward point (tx, tz) and arrive there at speed vEnd; returns the stick
  function steer(S, tx, tz, vEnd, vmax, base) {
    var P = S.P, m = S.m, amax = 5 / 7 * P.gravity * Math.sin(P.maxTilt * Math.PI / 180);
    var dx = tx - m.x, dz = tz - m.z, d = Math.hypot(dx, dz), ux = d > 1e-6 ? dx / d : 0, uz = d > 1e-6 ? dz / d : 0;
    var bvx = base ? base[0] : 0, bvz = base ? base[1] : 0;
    var vd = Math.min(vmax, Math.sqrt(vEnd * vEnd + 2 * 0.55 * amax * d)); if (d < 0.04) vd = vEnd * d / 0.04;
    var wx = ux * vd + bvx, wz = uz * vd + bvz;
    var ax = 3.2 * (wx - m.vx), az = 3.2 * (wz - m.vz);
    return { x: clamp(ax / amax, -1, 1), y: clamp(az / amax, -1, 1), d: d };
  }
  function botInput(S, B) {
    var L = S.L, m = S.m, P = S.P;
    if (S.phase !== 'play') return { x: 0, y: 0 };
    if (m.mode !== 'roll') { B.plan = null; return { x: 0, y: 0 }; }
    if (!B.plan || B.dirty) {
      if (m.on === 'mover' && m.mover >= 0 && !S.mp[m.mover].still) return steer(S, S.mp[m.mover].x, S.mp[m.mover].z, 0, 0.8);   // ride to the next stop first
      B.dirty = false; botReplan(S, B);
    }
    if (!B.plan.ok) return { x: 0, y: 0 };
    if (B.gems !== S.gemsGot.length) { B.gems = S.gemsGot.length; }
    // the demo's deliberate slip: after the first gem, roll into the nearest hole once (then the route resumes from the checkpoint)
    if (B.mistake === 'armed' && S.gemsGot.length >= 1 && L.holes.length) {
      var bh = null, bd = 1e9; L.holes.forEach(function (hc) { var d = Math.hypot(L.X(hc[0]) - m.x, L.Z(hc[1]) - m.z); if (d < bd) { bd = d; bh = hc; } });
      if (bd < 3.2) { B.mistake = 'going'; B.hole = bh; }
    }
    if (B.mistake === 'going') { if (S.falls > 0) { B.mistake = 'done'; B.dirty = true; } else return steer(S, L.X(B.hole[0]), L.Z(B.hole[1]), 2.0, 2.6); }
    var st = B.plan.steps[B.si];
    if (!st) return steer(S, L.X(L.goal[0]), L.Z(L.goal[1]), 0, 1.2);
    var vmax = P.botSpeed;
    if (st.kind === 'move') {
      var pts = st.pts, last = pts.length - 1;
      if (B.wi === 0) B.wi = Math.min(1, last);
      var p = pts[B.wi], prev = pts[B.wi - 1] || pts[0];
      var isEnd = B.wi === last, vEnd = isEnd ? (st.stopAtEnd && B.si === B.plan.steps.length - 1 ? 0.6 : (B.plan.steps[B.si + 1] && B.plan.steps[B.si + 1].kind !== 'move' ? 0 : 0.5)) : 0.85;
      // cross-track: aim at the line from prev to p
      var lx = p[0] - prev[0], lz = p[1] - prev[1], ll = Math.hypot(lx, lz) || 1; lx /= ll; lz /= ll;
      var ex = m.x - prev[0], ez = m.z - prev[1], along = ex * lx + ez * lz, cross = ex * -lz + ez * lx;
      var aim = Math.min(ll, along + 0.6), tx = prev[0] + lx * aim, tz = prev[1] + lz * aim;
      var dEnd = Math.hypot(p[0] - m.x, p[1] - m.z);
      var o = steer(S, p[0], p[1], vEnd, vmax);
      // blend in cross-track correction
      var amax = 5 / 7 * P.gravity * Math.sin(P.maxTilt * Math.PI / 180), cv = -cross * 2.6 - (m.vx * -lz + m.vz * lx) * 1.4;
      o.x = clamp(o.x + (-lz * cv) / amax * 1.2, -1, 1); o.y = clamp(o.y + (lx * cv) / amax * 1.2, -1, 1);
      var reach = isEnd ? (vEnd === 0 ? 0.12 : 0.3) : 0.28;
      if (dEnd < reach && (!isEnd || vEnd > 0 || Math.hypot(m.vx, m.vz) < 0.35)) { if (isEnd) { B.si++; B.wi = 0; } else B.wi++; }
      void tx; void tz;
      return o;
    }
    var mv = L.movers[st.mover], mp = S.mp[st.mover];
    if (st.kind === 'board') {
      var stopX = st.stop === 'A' ? mv.A : mv.B, here = Math.hypot(mp.x - stopX[0], mp.z - stopX[1]) < 0.03 && mp.still;
      if (m.on === 'mover' && m.mover === st.mover) { B.si++; return steer(S, mp.x, mp.z, 0, 1.0); }
      if (!here) { B.boarding = false; var dock = B.plan.steps[B.si - 1]; var dp = dock && dock.pts ? dock.pts[dock.pts.length - 1] : [m.x, m.z]; return steer(S, dp[0], dp[1], 0, 1.0); }
      // the platform waits at this stop: roll on only if enough of its pause is left
      var u = ((S.t + mv.phase * mv.T) % mv.T + mv.T) % mv.T, tt = (mv.T - 2 * mv.pause) / 2, left = st.stop === 'A' ? mv.pause - u : (2 * mv.pause + tt) - u;
      if (!B.boarding && left < 0.75) { var dk = B.plan.steps[B.si - 1]; var dq = dk && dk.pts ? dk.pts[dk.pts.length - 1] : [m.x, m.z]; return steer(S, dq[0], dq[1], 0, 1.0); }
      B.boarding = true;
      return steer(S, mp.x, mp.z, 0, 1.8);
    }
    if (st.kind === 'ride') {
      var endX = st.to === 'A' ? mv.A : mv.B, arrived = Math.hypot(mp.x - endX[0], mp.z - endX[1]) < 0.03 && mp.still;
      if (m.on !== 'mover') { B.dirty = true; return { x: 0, y: 0 }; }
      if (arrived) { B.si++; B.wi = 0; return steer(S, mp.x, mp.z, 0, 1.0); }
      // hold the centre of the platform (relative velocity 0)
      var o2 = steer(S, mp.x, mp.z, 0, 0.8); return o2;
    }
    return { x: 0, y: 0 };
  }

  // ------------------------------------------------------------------ level checker (static rules + the autoplay run)
  function checkLevel(def, opts) {
    opts = opts || {}; var problems = [], L = compile(def), out = { id: def && def.id, name: def && def.name, problems: problems };
    if (!def || !def.map || !def.map.length) { problems.push('no map'); out.ok = false; return out; }
    var starts = 0, goals = 0; L.g.forEach(function (row) { row.forEach(function (ch) { if (ch === 'S') starts++; if (ch === 'G') goals++; if ('#.oSC*G_'.indexOf(ch) < 0) problems.push('unknown map character "' + ch + '"'); }); });
    if (starts !== 1) problems.push('needs exactly one start S (found ' + starts + ')');
    if (goals !== 1) problems.push('needs exactly one goal G (found ' + goals + ')');
    if (L.W > 24 || L.H > 24) problems.push('map larger than 24 x 24');
    L.movers.forEach(function (m) {
      var span = Math.abs(m.cA[0] - m.cB[0]) + Math.abs(m.cA[1] - m.cB[1]);
      if (m.cA[0] !== m.cB[0] && m.cA[1] !== m.cB[1]) problems.push(m.id + ': a platform moves along one row or one column');
      if (span < 1) problems.push(m.id + ': its two stops are the same cell');
      // the lane it travels must be open sky (a platform never passes through walls or floor)
      var steps = Math.max(1, span), bad = 0;
      for (var s = 0; s <= steps; s++) { var c = Math.round(m.cA[0] + (m.cB[0] - m.cA[0]) * s / steps), r = Math.round(m.cA[1] + (m.cB[1] - m.cA[1]) * s / steps); if (L.at(c, r) !== '_') bad++; }
      if (bad) problems.push(m.id + ': its lane crosses ' + bad + ' cell(s) that are not open sky');
      if ((m.T - 2 * m.pause) / 2 < 0.8) problems.push(m.id + ': too fast (less than 0.8 s per glide)');
    });
    if (!problems.length) {
      var plan = planRoute(L, L.start, L.gems.map(function (g, i) { return i; }));
      out.route = plan.ok ? { cost: plan.cost, gemOrder: plan.order, rides: plan.steps.filter(function (s) { return s.kind === 'ride'; }).length } : null;
      if (!plan.ok) problems.push('route: ' + plan.why);
      else {
        var r1 = simulate(def, { params: opts.params, maxSec: opts.maxSec || 150 }), r2 = simulate(def, { params: opts.params, maxSec: opts.maxSec || 150 });
        out.auto = { finished: r1.finished, ms: r1.ms, falls: r1.falls, gems: r1.gems, total: r1.total, rides: r1.rides, rideMs: r1.rideMs, bumps: r1.bumps, tunnel: r1.tunnel, maxGapMm: r1.maxGapMm, hash: r1.hash };
        if (!r1.finished) problems.push('autoplay did not reach the goal in ' + (opts.maxSec || 150) + ' s (gems ' + r1.gems + '/' + r1.total + ', falls ' + r1.falls + ')');
        if (r1.finished && r1.gems !== r1.total) problems.push('autoplay finished without every gem');
        if (r1.tunnel) problems.push('the marble went inside a wall ' + r1.tunnel + ' time(s)');
        if (r1.maxGapMm > 1) problems.push('the marble left its support by ' + r1.maxGapMm + ' mm');
        if (r1.hash !== r2.hash) problems.push('two runs ended differently (not deterministic)');
        if (opts.maxFalls != null && r1.falls > opts.maxFalls) problems.push('autoplay fell ' + r1.falls + ' times (allowed ' + opts.maxFalls + ')');
        if (def.par != null && r1.finished && r1.ms > def.par * 1000) problems.push('autoplay took ' + (r1.ms / 1000).toFixed(1) + ' s, over the par time ' + def.par + ' s');
      }
    }
    out.ok = !problems.length; return out;
  }
  // headless run of a level under the autoplay route
  function simulate(def, opts) {
    opts = opts || {}; var S = makeSim(def, opts.params), B = makeBot(S), maxF = Math.round((opts.maxSec || 150) * 60), f = 0, trace = opts.trace ? [] : null;
    for (; f < maxF && S.phase !== 'clear'; f++) {
      var inp = botInput(S, B); stepSim(S, inp, DT);
      var g = supportGap(S); if (g > S.maxGap) S.maxGap = g;
      if (trace && f % (opts.trace | 0 || 6) === 0) trace.push([+S.m.x.toFixed(3), +S.m.z.toFixed(3), S.m.mode, S.m.on]);
    }
    var h = 2166136261, str = [S.m.x, S.m.z, S.m.y, S.m.vx, S.m.vz, S.t, S.falls, S.gemsGot.join('.'), S.m.q.join(',')].join('|');
    for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return { finished: S.phase === 'clear', ms: S.goalAt != null ? Math.round(S.goalAt * 1000) : null, frames: f, falls: S.falls, gems: S.gemsGot.length, total: S.L.gems.length,
      rides: S.rides, rideMs: Math.round(S.rideMs), bumps: S.bumps, tunnel: S.tunnel, maxGapMm: +(S.maxGap * 1000).toFixed(3), hash: (h >>> 0).toString(16), events: opts.events ? S.events : undefined,
      replans: B.replans, trace: trace, plan: B.plan && B.plan.ok ? B.plan.order : null };
  }
  // gap between the marble and what holds it up, from the rule's geometry (the browser check measures the drawn meshes)
  function supportGap(S) {
    var m = S.m, r = S.P.radius; if (m.mode !== 'roll') return 0;
    var sp = supportAt(S, m.x, m.z);
    if (sp.kind === 'floor' || sp.kind === 'mover') return Math.abs(m.y - r);
    if (sp.kind === 'rim') return Math.abs(Math.hypot(sp.e, m.y) - r);
    return 0;
  }

  // ------------------------------------------------------------------ look: palettes (all colours are CSS hex)
  var PALETTES = {
    garden: { skyTop: '#2f74d0', skyMid: '#86c2ee', horizon: '#f4ead4', below: '#8fc0ec', nadir: '#4b86d2', fog: '#d3e3ee', sun: '#fff0d4', sunI: 1.35, hemiSky: '#e2f0ff', hemiGround: '#8a7a5a', hemiI: 0.55,
      tileA: '#eadfc4', tileB: '#ddcfae', grout: '#a3906f', tileEdge: '#f7efdc', grass: ['#76ad45', '#8cc152', '#5f9338'], soil: ['#b8895c', '#93693f', '#6f4c2e', '#563a24'],
      wallTop: '#d8ccae', wallSide: ['#b9a885', '#a8966f', '#c6b692'], mortar: '#7f6e52', moss: '#6e9a3a', rock: ['#9a8a74', '#857661', '#a99a82'],
      cloud: '#ffffff', cloudShade: '#dbe6f2', isle: ['#7fb04a', '#9a8467'], hedge: ['#3f7d34', '#4f9440', '#5fa84a', '#2f6328'], gem: ['#29d9c9', '#ff5d9e', '#ffc93c', '#8d7bff'], accent: '#ffc94a', rune: '#6fe3ff', wood: ['#c08a50', '#a4703c', '#d29c5e'], brass: '#e0b552' },
    dusk: { skyTop: '#1d1f55', skyMid: '#6b4a8e', horizon: '#f2a27a', below: '#a27fb6', nadir: '#4a3a86', fog: '#b68aa0', sun: '#ffc08a', sunI: 1.15, hemiSky: '#c9b6ff', hemiGround: '#5a4058', hemiI: 0.6,
      tileA: '#c9bcd6', tileB: '#b8aac8', grout: '#6c5d80', tileEdge: '#e4daf0', grass: ['#5f8f6a', '#6fa178', '#4b7656'], soil: ['#8a6a7a', '#6e5264', '#56404f', '#43313e'],
      wallTop: '#c2b2d2', wallSide: ['#9a88b0', '#8a789f', '#a896bc'], mortar: '#5a4a6e', moss: '#5f8f6a', rock: ['#7a6a86', '#6a5a76', '#8a7a96'],
      cloud: '#ffe2ec', cloudShade: '#c8a6c4', isle: ['#5f8f6a', '#7a6a86'], gem: ['#3ff0e0', '#ff6ab4', '#ffd35a', '#a993ff'], accent: '#ffcf6a', rune: '#8fe9ff', wood: ['#a8744e', '#8e5e3c', '#b8845a'], brass: '#e8b860' },
    frost: { skyTop: '#2a5fa8', skyMid: '#9cc8ea', horizon: '#eef6fb', below: '#a9d0f0', nadir: '#5a92d6', fog: '#dbe9f4', sun: '#f4f8ff', sunI: 1.25, hemiSky: '#eaf4ff', hemiGround: '#7e8ca0', hemiI: 0.62,
      tileA: '#f2f7fb', tileB: '#e3ecf3', grout: '#9fb2c6', tileEdge: '#f8fcff', grass: ['#e9f3fa', '#ffffff', '#cfdfec'], soil: ['#8ea0b4', '#74879c', '#5d6f84', '#4a5a6c'],
      snow: true, wallTop: '#7ea2c6', wallSide: ['#4f76a2', '#43699a', '#5d82ac'], mortar: '#2c4566', moss: '#bcd8e8', rock: ['#8496aa', '#71839a', '#96a8ba'],
      cloud: '#ffffff', cloudShade: '#dde8f2', isle: ['#eef6fb', '#8496aa'], gem: ['#2fd6e6', '#ff5f8e', '#ffc23a', '#8c7cff'], accent: '#ffcf55', rune: '#5fd8ff', wood: ['#b08a68', '#987252', '#c49a76'], brass: '#d9b25a' }
  };
  var MARBLES = {
    glass: { base: '#2a6fd8', band: '#ffffff', stripe: '#ffd25a', metal: 0, rough: 0.08, clear: 1 },
    ember: { base: '#e2542a', band: '#fff2d8', stripe: '#3a1e14', metal: 0, rough: 0.1, clear: 1 },
    steel: { base: '#c9d2dc', band: '#7d8896', stripe: '#f2f6fa', metal: 0.85, rough: 0.22, clear: 0.6 }
  };

  function rng(seed) { var a = (seed >>> 0) || 1; return function () { a = (a + 0x6D2B79F5) | 0; var t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  function hasWebGL() { try { var c = document.createElement('canvas'); return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl'))); } catch (e) { return false; } }
  function shade(hex, f) {   // f < 0 darker, > 0 lighter
    var n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
    function m(c) { return Math.round(f < 0 ? c * (1 + f) : c + (255 - c) * f); }
    return 'rgb(' + m(r) + ',' + m(g) + ',' + m(b) + ')';
  }
  function fmtTime(ms) { if (ms == null || !isFinite(ms)) return '--:--.--'; var cs = Math.round(Math.max(0, ms) / 10), m = Math.floor(cs / 6000), r = cs % 6000, s = Math.floor(r / 100), c = r % 100; return m + ':' + (s < 10 ? '0' : '') + s + '.' + (c < 10 ? '0' : '') + c; }

  // ------------------------------------------------------------------ the instance (renderer + sim + view)
  function create(opts) {
    opts = opts || {};
    var THREE = opts.THREE || root.THREE, canvas = opts.canvas, params = mergeParams(opts.params);
    var onEvent = typeof opts.onEvent === 'function' ? opts.onEvent : null;
    var I = { ok: false, params: params, VERSION: VERSION, auto: false, sim: null, level: null, why: null };
    function fallback(why) {
      I.ok = false; I.why = why;
      I.drawFallback = function () {
        try {
          if (!canvas) return; var g = canvas.getContext('2d'); if (!g) return; var w = canvas.width, h = canvas.height;
          var gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#2f74d0'); gr.addColorStop(1, '#d3e3ee'); g.fillStyle = gr; g.fillRect(0, 0, w, h);
          g.fillStyle = '#10203a'; g.textAlign = 'center'; g.font = 'bold ' + Math.max(16, w / 40 | 0) + 'px sans-serif';
          g.fillText('The 3D marble maze needs WebGL', w / 2, h / 2 - 12); g.font = Math.max(13, w / 60 | 0) + 'px sans-serif'; g.fillText(why, w / 2, h / 2 + 18);
        } catch (e) { }
      };
      ['load', 'step', 'render', 'resize', 'drawHud', 'setAuto'].forEach(function (k) { I[k] = function () { return k === 'drawHud' ? [] : null; }; });
      I.state = function () { return { ok: false, why: why, t: 0, actors: [] }; };
      I.anchor = function () { return null; }; I.project = function () { return { x: 0, y: 0, visible: false }; }; I.hudRects = function () { return []; };
      return I;
    }
    if (!THREE) return fallback('three.js (window.THREE) is missing');
    if (!canvas) return fallback('no canvas given');
    if (!hasWebGL()) return fallback('WebGL is not available');
    var gl = null;
    try { gl = canvas.getContext('webgl2', { antialias: true, preserveDrawingBuffer: !!opts.preserve }) || canvas.getContext('webgl', { antialias: true, preserveDrawingBuffer: !!opts.preserve }); } catch (e) { gl = null; }
    if (!gl) return fallback('WebGL context could not be created');
    var renderer;
    try { renderer = new THREE.WebGLRenderer({ canvas: canvas, context: gl, antialias: true, preserveDrawingBuffer: !!opts.preserve }); } catch (e) { return fallback('WebGL renderer failed'); }
    I.ok = true; I.THREE = THREE; I.renderer = renderer;
    renderer.outputEncoding = THREE.sRGBEncoding; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
    renderer.shadowMap.enabled = params.shadows !== 'off'; renderer.shadowMap.type = params.shadows === 'hard' ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
    var scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(params.fov, 16 / 9, 0.1, 600);
    I.scene = scene; I.camera = camera;
    var size = { w: 640, h: 360 };
    I.resize = function (w, h) {
      size.w = Math.max(1, w | 0); size.h = Math.max(1, h | 0);
      renderer.setPixelRatio(Math.min(root.devicePixelRatio || 1, params.maxDpr)); renderer.setSize(size.w, size.h, false);
      camera.aspect = size.w / size.h; camera.updateProjectionMatrix();
    };
    I.size = function () { return { w: size.w, h: size.h }; };
    function col(c) { return new THREE.Color(c).convertSRGBToLinear(); }
    function canvasTex(w, h, draw, rep) {
      var c = document.createElement('canvas'); c.width = w; c.height = h; var g = c.getContext('2d'); draw(g, w, h);
      var t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; t.anisotropy = 4;
      if (rep) t.wrapS = t.wrapT = THREE.RepeatWrapping;
      return t;
    }
    // ---------------------------------------------------------------- lights
    var hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 0.6); scene.add(hemi);
    var sun = new THREE.DirectionalLight(0xffffff, 1.2); sun.castShadow = params.shadows !== 'off';
    sun.shadow.mapSize.set(2048, 2048); var SC = sun.shadow.camera; SC.left = -9; SC.right = 9; SC.top = 9; SC.bottom = -9; SC.near = 0.5; SC.far = 60;
    sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02; sun.shadow.radius = 3; scene.add(sun); scene.add(sun.target);
    var SUN_DIR = new THREE.Vector3(-0.42, 1, 0.5).normalize();
    var fill = new THREE.DirectionalLight(0xbcd4ff, 0.25); fill.position.set(0.6, 0.4, -0.8); scene.add(fill);

    // ---------------------------------------------------------------- shared textures
    var TEX = {};
    TEX.glow = canvasTex(64, 64, function (g) { var r = g.createRadialGradient(32, 32, 0, 32, 32, 32); r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.3, 'rgba(255,255,255,0.55)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, 64, 64); });
    TEX.star = canvasTex(64, 64, function (g) {
      var r = g.createRadialGradient(32, 32, 0, 32, 32, 14); r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, 64, 64);
      g.fillStyle = 'rgba(255,255,255,0.95)'; g.beginPath(); g.moveTo(32, 2); g.lineTo(35, 29); g.lineTo(62, 32); g.lineTo(35, 35); g.lineTo(32, 62); g.lineTo(29, 35); g.lineTo(2, 32); g.lineTo(29, 29); g.closePath(); g.fill();
    });
    TEX.puff = canvasTex(64, 64, function (g) { var r = g.createRadialGradient(32, 32, 4, 32, 32, 31); r.addColorStop(0, 'rgba(255,255,255,0.95)'); r.addColorStop(0.6, 'rgba(255,255,255,0.5)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, 64, 64); });
    TEX.contact = canvasTex(64, 64, function (g) { var r = g.createRadialGradient(32, 32, 0, 32, 32, 32); r.addColorStop(0, 'rgba(0,0,0,0.55)'); r.addColorStop(0.45, 'rgba(0,0,0,0.25)'); r.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = r; g.fillRect(0, 0, 64, 64); });
    TEX.contact.encoding = THREE.LinearEncoding;
    TEX.chip = canvasTex(32, 32, function (g) { g.fillStyle = '#ffffff'; g.fillRect(4, 13, 24, 6); g.fillStyle = 'rgba(0,0,0,0.2)'; g.fillRect(4, 17, 24, 2); });
    TEX.shaft = canvasTex(8, 64, function (g) { var r = g.createLinearGradient(0, 0, 0, 64); r.addColorStop(0, '#ffffff'); r.addColorStop(0.15, '#a08a70'); r.addColorStop(1, '#000000'); g.fillStyle = r; g.fillRect(0, 0, 8, 64); });
    TEX.throat = canvasTex(64, 64, function (g) { var r = g.createRadialGradient(32, 32, 0, 32, 32, 32); r.addColorStop(0, 'rgb(6,5,4)'); r.addColorStop(0.7, 'rgb(16,12,9)'); r.addColorStop(1, 'rgb(30,22,15)'); g.fillStyle = r; g.fillRect(0, 0, 64, 64); });
    TEX.beam = canvasTex(16, 128, function (g) { var r = g.createLinearGradient(0, 128, 0, 0); r.addColorStop(0, 'rgba(255,255,255,0.9)'); r.addColorStop(0.35, 'rgba(255,255,255,0.35)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, 16, 128); });

    // the environment the marble and gems reflect: a small gradient sky rendered once into a PMREM
    var envTex = null;
    function buildEnv(P) {
      try {
        var es = new THREE.Scene(), sg = new THREE.SphereGeometry(10, 24, 12), cols = [], pos = sg.attributes.position;
        var top = col(P.skyTop), mid = col(P.skyMid), hor = col(P.horizon), low = col(P.soil[2]);
        for (var i = 0; i < pos.count; i++) { var y = pos.getY(i) / 10, c = y > 0.25 ? mid.clone().lerp(top, (y - 0.25) / 0.75) : y > 0 ? hor.clone().lerp(mid, y / 0.25) : hor.clone().lerp(low, Math.min(1, -y * 1.6)); cols.push(c.r, c.g, c.b); }
        sg.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
        es.add(new THREE.Mesh(sg, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
        var sunM = new THREE.Mesh(new THREE.SphereGeometry(1.1, 12, 8), new THREE.MeshBasicMaterial({ color: col('#ffffff').multiplyScalar(6) })); sunM.position.copy(SUN_DIR).multiplyScalar(8.5); es.add(sunM);
        var pm = new THREE.PMREMGenerator(renderer); var rt = pm.fromScene(es, 0.02); pm.dispose();
        if (envTex) envTex.dispose(); envTex = rt.texture; sg.dispose();
      } catch (e) { envTex = null; }
    }

    // ---------------------------------------------------------------- merged geometry helper (positions, normals, uvs, colours)
    function Geo() { this.p = []; this.n = []; this.u = []; this.c = []; }
    Geo.prototype.quad = function (a, b, c2, d, nrm, uv, cl) {   // a b c d counter-clockwise seen from the normal side
      var P = [a, b, c2, a, c2, d], U = [[uv[0], uv[1]], [uv[2], uv[1]], [uv[2], uv[3]], [uv[0], uv[1]], [uv[2], uv[3]], [uv[0], uv[3]]];
      for (var i = 0; i < 6; i++) { this.p.push(P[i][0], P[i][1], P[i][2]); this.n.push(nrm[0], nrm[1], nrm[2]); this.u.push(U[i][0], U[i][1]); this.c.push(cl.r, cl.g, cl.b); }
    };
    Geo.prototype.add = function (geom, mtx, cl) {
      var g2 = geom.index ? geom.toNonIndexed() : geom.clone(); g2.applyMatrix4(mtx);
      var p = g2.attributes.position, n = g2.attributes.normal, u = g2.attributes.uv;
      for (var i = 0; i < p.count; i++) { this.p.push(p.getX(i), p.getY(i), p.getZ(i)); this.n.push(n.getX(i), n.getY(i), n.getZ(i)); this.u.push(u ? u.getX(i) : 0, u ? u.getY(i) : 0); this.c.push(cl.r, cl.g, cl.b); }
      g2.dispose();
    };
    Geo.prototype.build = function () {
      var g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
      if (this.p.length) g.computeBoundingSphere(); else g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 0.001); return g;
    };

    // ---------------------------------------------------------------- per-level world
    var world = null, SLAB = 0.42, WALL_H = 0.5;
    var BOARD = new THREE.Group(); BOARD.rotation.order = 'XZY'; scene.add(BOARD); I.board = BOARD;
    var SKY = new THREE.Group(); scene.add(SKY);
    function disposeTree(o) { o.traverse(function (x) { if (x.geometry) x.geometry.dispose(); if (x.material) { (Array.isArray(x.material) ? x.material : [x.material]).forEach(function (m) { if (m.map && m.map !== TEX.glow && m.map !== TEX.star && m.map !== TEX.puff && m.map !== TEX.contact && m.map !== TEX.beam) m.map.dispose(); m.dispose(); }); } }); }
    function clearGroup(gp) { while (gp.children.length) { var c = gp.children.pop(); disposeTree(c); } }

    // tile atlas: 4 x 2 cells of 128 px: 0 plain, 1 plain variant, 2 start rune, 3 checkpoint pad, 4 goal plate, 5 hole plate, 6 gem pad
    function atlasTex(P, seed) {
      var R = rng(seed);
      return canvasTex(512, 256, function (g) {
        for (var k = 0; k < 8; k++) {
          var ox = (k % 4) * 128, oy = Math.floor(k / 4) * 128;
          g.save(); g.translate(ox, oy); g.beginPath(); g.rect(0, 0, 128, 128); g.clip();
          // flagstones: 2 x 2 slabs with grout, chips and speckle
          g.fillStyle = P.grout; g.fillRect(0, 0, 128, 128);
          var base = k === 1 ? P.tileB : P.tileA;
          [[3, 3, 59, 59], [66, 3, 59, 59], [3, 66, 59, 59], [66, 66, 59, 59]].forEach(function (s, i) {
            var f = (R() - 0.5) * 0.08; g.fillStyle = f < 0 ? shade(base, f) : shade(base, f); g.beginPath(); if (g.roundRect) g.roundRect(s[0], s[1], s[2], s[3], 5); else g.rect(s[0], s[1], s[2], s[3]); g.fill();
            var hl = g.createLinearGradient(s[0], s[1], s[0] + s[2], s[1] + s[3]); hl.addColorStop(0, 'rgba(255,255,255,0.22)'); hl.addColorStop(0.5, 'rgba(255,255,255,0)'); hl.addColorStop(1, 'rgba(0,0,0,0.12)'); g.fillStyle = hl; g.fill();
            for (var j = 0; j < 26; j++) { g.fillStyle = R() < 0.5 ? 'rgba(0,0,0,0.06)' : 'rgba(255,255,255,0.09)'; g.fillRect(s[0] + R() * s[2], s[1] + R() * s[3], 1 + R() * 2.5, 1 + R() * 2.5); }
            if (R() < 0.35) { g.strokeStyle = 'rgba(70,50,30,0.22)'; g.lineWidth = 1; g.beginPath(); var cx = s[0] + R() * s[2], cy = s[1] + R() * s[3]; g.moveTo(cx, cy); g.lineTo(cx + (R() - 0.5) * 22, cy + (R() - 0.5) * 22); g.stroke(); }
          });
          // a soft bevel at the tile's outer border so each cell reads as one tile
          g.strokeStyle = 'rgba(255,255,255,0.28)'; g.lineWidth = 2; g.strokeRect(1, 1, 126, 126); g.strokeStyle = 'rgba(0,0,0,0.12)'; g.strokeRect(0, 0, 128, 128);
          if (k === 2 || k === 3 || k === 6) {   // inlaid rune rings
            var c1 = k === 2 ? P.rune : k === 3 ? P.accent : P.gem[0];
            g.lineWidth = 7; g.strokeStyle = 'rgba(40,30,20,0.35)'; g.beginPath(); g.arc(64, 64, 42, 0, TAU); g.stroke();
            g.lineWidth = 4; g.strokeStyle = c1; g.beginPath(); g.arc(64, 64, 42, 0, TAU); g.stroke();
            g.lineWidth = 2; g.beginPath(); g.arc(64, 64, 30, 0, TAU); g.stroke();
            for (var q = 0; q < 8; q++) { var a = q * TAU / 8; g.beginPath(); g.moveTo(64 + Math.cos(a) * 31, 64 + Math.sin(a) * 31); g.lineTo(64 + Math.cos(a) * 41, 64 + Math.sin(a) * 41); g.stroke(); }
            if (k === 3) { g.fillStyle = c1; g.beginPath(); g.moveTo(54, 80); g.lineTo(54, 44); g.lineTo(78, 52); g.lineTo(58, 60); g.lineTo(58, 80); g.closePath(); g.fill(); }
            if (k === 2) { g.fillStyle = c1; g.font = 'bold 26px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('S', 64, 66); }
          }
          if (k === 4) {   // the goal plate: a brass ring round the cup
            g.fillStyle = 'rgba(30,20,10,0.25)'; g.beginPath(); g.arc(64, 64, 62, 0, TAU); g.fill();
            var br = g.createRadialGradient(64, 58, 40, 64, 64, 62); br.addColorStop(0, shade(P.brass, 0.35)); br.addColorStop(0.6, P.brass); br.addColorStop(1, shade(P.brass, -0.35));
            g.fillStyle = br; g.beginPath(); g.arc(64, 64, 60, 0, TAU); g.fill();
            g.fillStyle = 'rgba(0,0,0,0.25)'; for (var q2 = 0; q2 < 12; q2++) { var a2 = q2 * TAU / 12; g.beginPath(); g.arc(64 + Math.cos(a2) * 55, 64 + Math.sin(a2) * 55, 2.2, 0, TAU); g.fill(); }
          }
          if (k === 5) {   // a hole plate: a soft shade round the opening and a pale worn lip
            var hr = g.createRadialGradient(64, 64, 50, 64, 64, 66); hr.addColorStop(0, 'rgba(30,22,14,0.45)'); hr.addColorStop(1, 'rgba(30,22,14,0)'); g.fillStyle = hr; g.fillRect(0, 0, 128, 128);
            g.strokeStyle = 'rgba(255,250,235,0.75)'; g.lineWidth = 3; g.beginPath(); g.arc(64, 64, 53, Math.PI * 0.95, Math.PI * 1.85); g.stroke();
            g.strokeStyle = 'rgba(40,28,18,0.6)'; g.lineWidth = 3; g.beginPath(); g.arc(64, 64, 53, Math.PI * 1.95, Math.PI * 0.85); g.stroke();
          }
          g.restore();
        }
      });
    }
    function sideTex(P, seed) {   // slab sides: a grass lip over layered soil and stone
      var R = rng(seed);
      return canvasTex(128, 64, function (g) {
        var gr = g.createLinearGradient(0, 0, 0, 64); gr.addColorStop(0, P.soil[0]); gr.addColorStop(0.45, P.soil[1]); gr.addColorStop(1, P.soil[3]); g.fillStyle = gr; g.fillRect(0, 0, 128, 64);
        for (var i = 0; i < 90; i++) { g.fillStyle = R() < 0.5 ? 'rgba(0,0,0,0.12)' : 'rgba(255,255,255,0.08)'; var y = 12 + R() * 50; g.fillRect(R() * 128, y, 2 + R() * 9, 1 + R() * 3); }
        for (var j = 0; j < 9; j++) { g.fillStyle = shade(P.rock[j % 3], (R() - 0.5) * 0.2); g.beginPath(); g.ellipse(R() * 128, 24 + R() * 36, 4 + R() * 7, 3 + R() * 4, 0, 0, TAU); g.fill(); }
        g.fillStyle = P.grass[2]; g.fillRect(0, 0, 128, 9);
        for (var k = 0; k < 128; k += 3) { g.fillStyle = P.grass[k % 2]; var hh = 6 + R() * 8; g.fillRect(k, 0, 3, hh); }
        g.fillStyle = 'rgba(255,255,255,0.25)'; g.fillRect(0, 0, 128, 2);
      }, true);
    }
    function wallTex(P, seed) {   // stone blocks with mortar and a little moss at the foot
      var R = rng(seed);
      return canvasTex(128, 64, function (g) {
        g.fillStyle = P.mortar; g.fillRect(0, 0, 128, 64);
        for (var row = 0; row < 3; row++) {
          var off = row % 2 ? -21 : 0;
          for (var x = off; x < 128; x += 42) {
            var c = P.wallSide[Math.floor(R() * 3)]; g.fillStyle = shade(c, (R() - 0.5) * 0.12);
            g.beginPath(); if (g.roundRect) g.roundRect(x + 2, row * 21 + 2, 38, 18, 3); else g.rect(x + 2, row * 21 + 2, 38, 18); g.fill();
            g.fillStyle = 'rgba(255,255,255,0.16)'; g.fillRect(x + 3, row * 21 + 3, 36, 3);
            g.fillStyle = 'rgba(0,0,0,0.14)'; g.fillRect(x + 3, row * 21 + 16, 36, 3);
          }
        }
        for (var m = 0; m < 22; m++) { g.fillStyle = shade(P.moss, (R() - 0.5) * 0.3); g.beginPath(); g.arc(R() * 128, 58 + R() * 8, 2 + R() * 5, 0, TAU); g.fill(); }
      }, true);
    }
    function hedgeTex(P, seed, top) {   // clipped hedge: dense leaves, darker toward the foot (sides) or a lit leafy top
      var R = rng(seed);
      return canvasTex(128, top ? 128 : 64, function (g, w, h) {
        var gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, P.hedge[top ? 2 : 1]); gr.addColorStop(1, P.hedge[top ? 1 : 3]); g.fillStyle = gr; g.fillRect(0, 0, w, h);
        for (var i = 0; i < (top ? 900 : 520); i++) {
          var x = R() * w, y = R() * h, k = R(), c = k < 0.4 ? P.hedge[3] : k < 0.75 ? P.hedge[1] : P.hedge[2], ra = 2 + R() * 3.5, rb = 1.5 + R() * 2.5, rot = R() * Math.PI;
          g.fillStyle = shade(c, (R() - 0.5) * 0.25 + (top ? 0.08 : -0.05 * (y / h)));
          [-w, 0, w].forEach(function (ox) { (top ? [-h, 0, h] : [0]).forEach(function (oy) { g.beginPath(); g.ellipse(x + ox, y + oy, ra, rb, rot, 0, TAU); g.fill(); }); });   // wrapped: the texture tiles with no seam
        }
        for (var j = 0; j < 70; j++) { g.fillStyle = 'rgba(255,255,230,' + (0.18 + R() * 0.2) + ')'; g.fillRect(R() * w, R() * h * (top ? 1 : 0.6), 2, 1.5); }
        if (!top) { var sh = g.createLinearGradient(0, h * 0.6, 0, h); sh.addColorStop(0, 'rgba(0,0,0,0)'); sh.addColorStop(1, 'rgba(10,30,10,0.35)'); g.fillStyle = sh; g.fillRect(0, 0, w, h); }

      }, true);
    }
    function capTex(P, seed) {
      var R = rng(seed);
      return canvasTex(64, 64, function (g) {
        g.fillStyle = shade(P.wallTop, -0.18); g.fillRect(0, 0, 64, 64);
        g.fillStyle = P.wallTop; g.beginPath(); if (g.roundRect) g.roundRect(3, 3, 58, 58, 6); else g.rect(3, 3, 58, 58); g.fill();
        var hl = g.createLinearGradient(0, 0, 64, 64); hl.addColorStop(0, 'rgba(255,255,255,0.3)'); hl.addColorStop(1, 'rgba(0,0,0,0.1)'); g.fillStyle = hl; g.fill();
        for (var i = 0; i < 30; i++) { g.fillStyle = R() < 0.5 ? 'rgba(0,0,0,0.07)' : 'rgba(255,255,255,0.1)'; g.fillRect(R() * 64, R() * 64, 1 + R() * 2, 1 + R() * 2); }
        if (P.snow) {   // soft drifts banked against one edge, not stamped dots
          var dr = g.createLinearGradient(0, 0, 0, 64); dr.addColorStop(0, 'rgba(255,255,255,0.85)'); dr.addColorStop(0.35, 'rgba(255,255,255,0.25)'); dr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = dr;
          g.beginPath(); g.moveTo(0, 0); for (var sx = 0; sx <= 64; sx += 8) g.lineTo(sx, 10 + R() * 14); g.lineTo(64, 0); g.closePath(); g.fill();
        } else for (var m = 0; m < 6; m++) { g.fillStyle = shade(P.moss, (R() - 0.5) * 0.3); g.beginPath(); g.arc(R() < 0.5 ? 4 + R() * 6 : 54 + R() * 6, R() * 64, 2 + R() * 3, 0, TAU); g.fill(); }
      }, true);
    }
    function plankTex(P) {
      return canvasTex(128, 128, function (g) {
        for (var i = 0; i < 4; i++) {
          var c = P.wood[i % 3]; g.fillStyle = c; g.fillRect(0, i * 32, 128, 32);
          g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(0, i * 32 + 30, 128, 2); g.fillStyle = 'rgba(255,255,255,0.18)'; g.fillRect(0, i * 32, 128, 2);
          g.strokeStyle = 'rgba(60,30,10,0.18)'; g.lineWidth = 1; for (var k = 0; k < 4; k++) { g.beginPath(); g.moveTo(0, i * 32 + 6 + k * 6); g.bezierCurveTo(40, i * 32 + 4 + k * 6, 80, i * 32 + 10 + k * 6, 128, i * 32 + 6 + k * 6); g.stroke(); }
        }
        g.strokeStyle = P.brass; g.lineWidth = 8; g.strokeRect(4, 4, 120, 120);
        g.fillStyle = shade(P.brass, -0.3); [[10, 10], [118, 10], [10, 118], [118, 118]].forEach(function (b) { g.beginPath(); g.arc(b[0], b[1], 4, 0, TAU); g.fill(); });
        g.strokeStyle = P.rune; g.lineWidth = 3; g.globalAlpha = 0.85; g.beginPath(); g.moveTo(48, 64); g.lineTo(64, 48); g.lineTo(80, 64); g.moveTo(48, 80); g.lineTo(64, 64); g.lineTo(80, 80); g.stroke(); g.globalAlpha = 1;
      });
    }
    function marbleTex(M) {
      return canvasTex(512, 256, function (g) {
        var gr = g.createLinearGradient(0, 0, 0, 256); gr.addColorStop(0, shade(M.base, 0.15)); gr.addColorStop(0.5, M.base); gr.addColorStop(1, shade(M.base, -0.25)); g.fillStyle = gr; g.fillRect(0, 0, 512, 256);
        // a swirl band around the equator and two thin stripes: they make the spin readable
        g.fillStyle = M.band; g.beginPath(); for (var x = 0; x <= 512; x += 8) { var y = 128 + Math.sin(x / 512 * TAU * 2) * 34 - 16; if (!x) g.moveTo(x, y); else g.lineTo(x, y); } for (x = 512; x >= 0; x -= 8) g.lineTo(x, 128 + Math.sin(x / 512 * TAU * 2) * 34 + 16); g.closePath(); g.fill();
        g.strokeStyle = M.stripe; g.lineWidth = 9; g.beginPath(); for (x = 0; x <= 512; x += 8) { var y2 = 128 + Math.sin(x / 512 * TAU * 2 + 1.4) * 70; if (!x) g.moveTo(x, y2); else g.lineTo(x, y2); } g.stroke();
        g.fillStyle = M.stripe; g.fillRect(0, 22, 512, 7); g.fillRect(0, 227, 512, 7);
      });
    }

    function buildSky(P, seed) {
      clearGroup(SKY); var R = rng(seed);
      // dome with a vertical gradient (vertex colours), no lighting
      var dg = new THREE.SphereGeometry(300, 32, 20), pos = dg.attributes.position, cols = [], top = col(P.skyTop), mid = col(P.skyMid), hor = col(P.horizon), low = col(P.below), nad = col(P.nadir);
      for (var i = 0; i < pos.count; i++) { var y = pos.getY(i) / 300, c = y > 0.2 ? mid.clone().lerp(top, Math.min(1, (y - 0.2) / 0.6)) : y > -0.02 ? hor.clone().lerp(mid, (y + 0.02) / 0.22) : y > -0.3 ? hor.clone().lerp(low, (-y - 0.02) / 0.28) : low.clone().lerp(nad, Math.min(1, (-y - 0.3) / 0.6)); cols.push(c.r, c.g, c.b); }
      dg.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
      var dome = new THREE.Mesh(dg, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false })); dome.renderOrder = -10; SKY.add(dome);
      var sunS = new THREE.Sprite(new THREE.SpriteMaterial({ map: TEX.glow, color: col(P.sun), fog: false, depthWrite: false, transparent: true, blending: THREE.AdditiveBlending }));
      sunS.position.copy(SUN_DIR).multiplyScalar(260); sunS.scale.set(90, 90, 1); SKY.add(sunS);
      // a sea of clouds below the board and a few far islets
      var cloudTex = canvasTex(128, 96, function (g) {   // a soft puff: lit top, shaded belly, no hard edge
        [[64, 54, 40], [40, 60, 28], [88, 60, 30], [56, 40, 26], [78, 42, 24]].forEach(function (c) {
          var r = g.createRadialGradient(c[0], c[1] - c[2] * 0.35, 2, c[0], c[1], c[2]); r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.55, 'rgba(255,255,255,0.9)'); r.addColorStop(1, 'rgba(255,255,255,0)');
          g.fillStyle = r; g.beginPath(); g.arc(c[0], c[1], c[2], 0, TAU); g.fill(); });
        var sh = g.createLinearGradient(0, 40, 0, 92); sh.addColorStop(0, 'rgba(0,0,0,0)'); sh.addColorStop(1, 'rgba(60,80,120,0.28)'); g.globalCompositeOperation = 'source-atop'; g.fillStyle = sh; g.fillRect(0, 0, 128, 96);
      });
      for (var k = 0; k < 60; k++) {
        var a = R() * TAU, d = 10 + R() * 90, cx = Math.cos(a) * d, cz = Math.sin(a) * d - 6, cy = -22 - R() * 14, n = 2 + Math.floor(R() * 3), sc = 6 + R() * 7;
        for (var j = 0; j < n; j++) {
          var sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: cloudTex, color: col(j % 2 ? P.cloud : P.cloudShade).lerp(col(P.cloud), 0.6), transparent: true, depthWrite: false, opacity: 0.95 }));
          var w2 = sc * (0.7 + R() * 0.5); sp.scale.set(w2, w2 * 0.6, 1); sp.position.set(cx + (j - n / 2) * sc * 0.45, cy + R() * 0.8, cz + (R() - 0.5) * sc * 0.4); SKY.add(sp);
        }
      }
      var mtx = new THREE.Matrix4(), ig = new Geo(), rockC = col(P.rock[1]), grassC = col(P.isle[0]);
      for (var q = 0; q < 7; q++) {
        var a3 = -Math.PI * 0.95 + q * 0.32 + R() * 0.15, d3 = 30 + R() * 24, x3 = Math.cos(a3) * d3, z3 = Math.sin(a3) * d3 - 8, y3 = -3 + R() * 7, s3 = 1.4 + R() * 2.2;
        var cone = new THREE.ConeGeometry(1, 2.2, 7, 1); mtx.makeRotationX(Math.PI); mtx.premultiply(new THREE.Matrix4().makeScale(s3, s3, s3)); mtx.setPosition(x3, y3 - s3 * 1.1, z3); ig.add(cone, mtx, rockC); cone.dispose();
        var cap = new THREE.CylinderGeometry(1.05, 1, 0.35, 9, 1); mtx.makeScale(s3, s3, s3).setPosition(x3, y3 + s3 * 0.17, z3); ig.add(cap, mtx, grassC); cap.dispose();
        for (var tq = 0; tq < 2; tq++) { var tr = new THREE.ConeGeometry(0.35, 1.1, 6, 1); mtx.makeScale(s3, s3, s3).setPosition(x3 + (tq - 0.5) * s3 * 0.9, y3 + s3 * 0.9, z3 + (R() - 0.5) * s3); ig.add(tr, mtx, col(P.grass[2])); tr.dispose(); }
      }
      var isles = new THREE.Mesh(ig.build(), new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true })); SKY.add(isles);
      scene.fog = new THREE.Fog(col(P.below), 30, 120); scene.background = col(P.below);
    }

    function buildBoard(S, P) {
      clearGroup(BOARD); var L = S.L, R = rng(7 + (L.W * 31 + L.H * 17)), W2 = {};
      var hedge = !!P.hedge, atlas = atlasTex(P, 11), side = sideTex(P, 12), wtex = hedge ? hedgeTex(P, 13, false) : wallTex(P, 13), cap = hedge ? hedgeTex(P, 14, true) : capTex(P, 14);
      var fg = new Geo(), sg = new Geo(), wg = new Geo(), cg = new Geo(), rg = new Geo(), fol = new Geo(), white = new THREE.Color(1, 1, 1);
      function slabCell(ch) { return floorLike(ch) || ch === '#'; }
      function auv(k) { var u0 = (k % 4) / 4, v1 = 1 - Math.floor(k / 4) / 2; return [u0 + 0.004, v1 - 0.004, u0 + 0.246, v1 - 0.496]; }   // [u0, v0, u1, v1] with v flipped
      var holeShapes = [];
      for (var r = 0; r < L.H; r++) for (var c = 0; c < L.W; c++) {
        var ch = L.g[r][c]; if (!slabCell(ch)) continue;
        var x0 = L.X(c) - 0.5, x1 = x0 + 1, z0 = L.Z(r) - 0.5, z1 = z0 + 1, tint = new THREE.Color(1, 1, 1).multiplyScalar(0.94 + R() * 0.08);
        if (ch !== '#' && ch !== 'o' && ch !== 'G') {
          var k = ch === 'S' ? 2 : ch === 'C' ? 3 : ch === '*' ? 6 : ((c + r) % 2 ? 1 : 0), uv = auv(k);
          fg.quad([x0, 0, z1], [x1, 0, z1], [x1, 0, z0], [x0, 0, z0], [0, 1, 0], [uv[0], uv[3], uv[2], uv[1]], tint);
        }
        if (ch === 'o' || ch === 'G') holeShapes.push([c, r, ch]);
        // sides where the neighbour is open sky, and the underside
        [[0, -1], [1, 0], [0, 1], [-1, 0]].forEach(function (d) {
          if (slabCell(L.at(c + d[0], r + d[1]))) return;
          var ax, az, bx, bz, n;
          if (d[1] === -1) { ax = x1; az = z0; bx = x0; bz = z0; n = [0, 0, -1]; } else if (d[0] === 1) { ax = x1; az = z1; bx = x1; bz = z0; n = [1, 0, 0]; }
          else if (d[1] === 1) { ax = x0; az = z1; bx = x1; bz = z1; n = [0, 0, 1]; } else { ax = x0; az = z0; bx = x0; bz = z1; n = [-1, 0, 0]; }
          var top = 0, u0 = ((c * 3 + r * 5) % 4) / 4;
          sg.quad([ax, -SLAB, az], [bx, -SLAB, bz], [bx, top, bz], [ax, top, az], n, [u0, 0, u0 + 0.25, top > 0 ? 1 : 1], tint);
        });
        sg.quad([x0, -SLAB, z0], [x1, -SLAB, z0], [x1, -SLAB, z1], [x0, -SLAB, z1], [0, -1, 0], [0, 0, 0.1, 0.1], tint.clone().multiplyScalar(0.55));
        // hanging rocks under edge cells: the board reads as a floating island
        var edge = !slabCell(L.at(c, r + 1)) || !slabCell(L.at(c + 1, r)) || !slabCell(L.at(c - 1, r));
        var nearHole = false; for (var hr2 = -1; hr2 <= 1; hr2++) for (var hc2 = -1; hc2 <= 1; hc2++) { var hch = L.at(c + hc2, r + hr2); if (hch === 'o' || hch === 'G') nearHole = true; }
        if (!nearHole && R() < (edge ? 0.5 : 0.22)) {   // a hanging clump of 4-7 jittered rock lumps, two tones, plus a root
          var lumps = 4 + Math.floor(R() * 4), cx0 = L.X(c) + (R() - 0.5) * 0.3, cz0 = L.Z(r) + (R() - 0.5) * 0.3, depth = 0.5 + R() * 1.0;
          for (var q = 0; q < lumps; q++) {
            var f = q / lumps, rad = (0.42 - f * 0.3) * (0.8 + R() * 0.4), ico = new THREE.IcosahedronGeometry(1, 0), pa = ico.attributes.position;
            for (var vi = 0; vi < pa.count; vi++) { var jk = 0.78 + R() * 0.4; pa.setXYZ(vi, pa.getX(vi) * jk, pa.getY(vi) * jk, pa.getZ(vi) * jk); }
            ico.computeVertexNormals();
            var mx = new THREE.Matrix4().makeScale(rad, rad * 0.9, rad).premultiply(new THREE.Matrix4().makeRotationY(R() * TAU));
            mx.setPosition(cx0 + (R() - 0.5) * 0.35 * (1 - f), -SLAB - 0.05 - f * depth, cz0 + (R() - 0.5) * 0.35 * (1 - f));
            rg.add(ico, mx, col(P.rock[(q + Math.floor(R() * 2)) % 3])); ico.dispose();
          }
          if (R() < 0.6) { var root = new THREE.CylinderGeometry(0.012, 0.02, 0.5 + R() * 0.6, 4, 1); var mr = new THREE.Matrix4().makeRotationZ((R() - 0.5) * 0.5); mr.setPosition(cx0 + 0.3, -SLAB - 0.35, cz0 + 0.2); rg.add(root, mr, col(P.grass[2])); root.dispose(); }
        }
        if (ch === '#') {   // a wall block: stone sides, a capped top
          var t2 = tint, wv = [0, 0, 1, 1];
          var cu = R() * 0.5, cv = R() * 0.5; wv = [cu, cv, cu + 0.5, cv + 0.5];   // a different patch of the cap texture per block
          if (hedge) {   // a rounded, lumpy foliage crown: 3 jittered leaf clumps per cell, kept inside the cell
            wv = [c * 0.5, r * 0.5, c * 0.5 + 0.5, r * 0.5 + 0.5];
            var wl = function (dc, dr) { return L.at(c + dc, r + dr) === '#'; }, kx0 = wl(-1, 0) ? 0 : 0.06, kx1 = wl(1, 0) ? 0 : 0.06, kz0 = wl(0, -1) ? 0 : 0.06, kz1 = wl(0, 1) ? 0 : 0.06;
            cg.quad([x0 + kx0, WALL_H, z1 - kz1], [x1 - kx1, WALL_H, z1 - kz1], [x1 - kx1, WALL_H, z0 + kz0], [x0 + kx0, WALL_H, z0 + kz0], [0, 1, 0], wv, t2.clone().multiplyScalar(0.8));
            for (var bq = 0; bq < 4; bq++) {
              var blob = new THREE.IcosahedronGeometry(1, 2), bp = blob.attributes.position;
              for (var bv = 0; bv < bp.count; bv++) { var bk = 0.86 + 0.14 * Math.sin(bp.getX(bv) * 7 + bq * 2.1 + c) * Math.cos(bp.getZ(bv) * 6 + r); bp.setXYZ(bv, bp.getX(bv) * bk, bp.getY(bv) * bk, bp.getZ(bv) * bk); }
              blob.computeVertexNormals();
              var br = 0.3 + R() * 0.03, bmx = new THREE.Matrix4().makeScale(br, br * 0.55, br).premultiply(new THREE.Matrix4().makeRotationY(R() * TAU));   // 4 overlapping clumps reach 0.02 m past the cell: one continuous crown along a run
              var bsx = bq % 2 ? 1 : -1, bsz = bq > 1 ? 1 : -1;   // clumps lean into wall neighbours so a run reads as one hedge
              bmx.setPosition(L.X(c) + bsx * (wl(bsx, 0) ? 0.3 : 0.2) + (R() - 0.5) * 0.04, WALL_H - 0.03 + R() * 0.03, L.Z(r) + bsz * (wl(0, bsz) ? 0.3 : 0.2) + (R() - 0.5) * 0.04);
              fol.add(blob, bmx, t2.clone().multiplyScalar(0.92 + R() * 0.16)); blob.dispose();
            }
          } else cg.quad([x0 + 0.06, WALL_H + 0.05, z1 - 0.06], [x1 - 0.06, WALL_H + 0.05, z1 - 0.06], [x1 - 0.06, WALL_H + 0.05, z0 + 0.06], [x0 + 0.06, WALL_H + 0.05, z0 + 0.06], [0, 1, 0], wv, t2.clone().multiplyScalar(1.08));
          [[0, -1], [1, 0], [0, 1], [-1, 0]].forEach(function (d) {
            var nb = L.at(c + d[0], r + d[1]); if (nb === '#') return;
            var ax, az, bx, bz, n;
            if (d[1] === -1) { ax = x1; az = z0; bx = x0; bz = z0; n = [0, 0, -1]; } else if (d[0] === 1) { ax = x1; az = z1; bx = x1; bz = z0; n = [1, 0, 0]; }
            else if (d[1] === 1) { ax = x0; az = z1; bx = x1; bz = z1; n = [0, 0, 1]; } else { ax = x0; az = z0; bx = x0; bz = z1; n = [-1, 0, 0]; }
            var u0 = hedge ? (d[0] ? r : c) * 0.5 : ((c * 5 + r * 3) % 2) / 2, ub = hedge ? 0.92 : 0.78;   // hedges: world-continuous along a run
            var lit = hedge ? 1 : 0.78 + 0.3 * Math.max(0, n[0] * SUN_DIR.x + n[2] * SUN_DIR.z) + (R() - 0.5) * 0.08;
            wg.quad([ax, 0, az], [bx, 0, bz], [bx, WALL_H, bz], [ax, WALL_H, az], n, [u0, 0, u0 + 0.5, ub], t2.clone().multiplyScalar(lit));
            if (!hedge) {   // stone: a chamfered lip catches the light on each exposed edge
              var ix = -n[0] * 0.06, iz = -n[2] * 0.06;
              cg.quad([ax, WALL_H, az], [bx, WALL_H, bz], [bx + ix, WALL_H + 0.05, bz + iz], [ax + ix, WALL_H + 0.05, az + iz], [n[0] * 0.7, 0.7, n[2] * 0.7], [0, 0.9, 1, 1], t2.clone().multiplyScalar(1.12));
            }
          });
        }
      }
      function mesh(geo, mat, cast, recv) { var m = new THREE.Mesh(geo, mat); m.castShadow = !!cast; m.receiveShadow = !!recv; BOARD.add(m); return m; }
      var floorMat = new THREE.MeshStandardMaterial({ map: atlas, vertexColors: true, roughness: 0.82, metalness: 0 });
      W2.floor = mesh(fg.build(), floorMat, false, true); W2.floor.name = 'floor';
      W2.side = mesh(sg.build(), new THREE.MeshStandardMaterial({ map: side, vertexColors: true, roughness: 0.95 }), true, true);
      W2.walls = mesh(wg.build(), new THREE.MeshStandardMaterial({ map: wtex, vertexColors: true, roughness: 0.9 }), true, true);
      W2.caps = mesh(cg.build(), new THREE.MeshStandardMaterial({ map: cap, vertexColors: true, roughness: 0.85 }), true, true);
      if (fol.p.length) W2.foliage = mesh(fol.build(), new THREE.MeshStandardMaterial({ map: cap, vertexColors: true, roughness: 0.95 }), true, true);
      W2.rocks = mesh(rg.build(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true }), true, false);
      W2.supports = [W2.floor];
      // hole and goal tiles: a flagstone with a round opening, a dark shaft through the slab
      W2.holes = []; W2.lid = null;
      holeShapes.forEach(function (h) {
        var c = h[0], r = h[1], isGoal = h[2] === 'G', Rr = params.holeRadius, cx = L.X(c), cz = L.Z(r);
        var sh = new THREE.Shape(); sh.moveTo(-0.5, -0.5); sh.lineTo(0.5, -0.5); sh.lineTo(0.5, 0.5); sh.lineTo(-0.5, 0.5); sh.lineTo(-0.5, -0.5);
        var hp = new THREE.Path(); hp.absarc(0, 0, Rr, 0, TAU, true); sh.holes.push(hp);
        var geo = new THREE.ShapeGeometry(sh, 32), uvA = geo.attributes.uv, pA = geo.attributes.position, uv = auv(isGoal ? 4 : 5);
        for (var i = 0; i < uvA.count; i++) { var px = pA.getX(i), py = pA.getY(i); uvA.setXY(i, uv[0] + (px + 0.5) * (uv[2] - uv[0]), uv[3] + (py + 0.5) * (uv[1] - uv[3])); }
        geo.rotateX(-Math.PI / 2); geo.translate(cx, 0, cz);
        var cl = []; for (i = 0; i < pA.count; i++) cl.push(1, 1, 1); geo.setAttribute('color', new THREE.Float32BufferAttribute(cl, 3));
        var tile = mesh(geo, floorMat, false, true); tile.name = isGoal ? 'goalTile' : 'holeTile'; W2.supports.push(tile);
        var shaft = new THREE.Mesh(new THREE.CylinderGeometry(Rr, Rr, isGoal ? 0.42 : SLAB, 32, 1, true), new THREE.MeshStandardMaterial({ map: isGoal ? null : TEX.shaft, color: isGoal ? col(shade(P.brass, -0.55)) : col(shade(P.soil[1], -0.2)), roughness: 0.9, side: THREE.BackSide }));
        shaft.position.set(cx, -(isGoal ? 0.42 : SLAB) / 2, cz); shaft.receiveShadow = true; BOARD.add(shaft);
        if (!isGoal) {   // a dark throat under the hole: it reads as a hole from above and swallows a falling marble
          var throat = new THREE.Mesh(new THREE.CircleGeometry(Rr, 32), new THREE.MeshBasicMaterial({ map: TEX.contact, color: col('#ffffff'), transparent: true, opacity: 1, depthWrite: true }));
          throat.material = new THREE.MeshBasicMaterial({ map: TEX.throat, color: col('#ffffff') }); throat.rotation.x = -Math.PI / 2; throat.position.set(cx, -SLAB + 0.005, cz); BOARD.add(throat);
        }
        if (isGoal) {
          var cupB = new THREE.Mesh(new THREE.CircleGeometry(Rr, 32), new THREE.MeshStandardMaterial({ color: col(shade(P.brass, -0.4)), roughness: 0.6, metalness: 0.4 }));
          cupB.rotation.x = -Math.PI / 2; cupB.position.set(cx, -0.42, cz); cupB.receiveShadow = true; BOARD.add(cupB);
          var lidT = canvasTex(128, 128, function () { });
          var lid = new THREE.Mesh(new THREE.CircleGeometry(Rr, 40), new THREE.MeshStandardMaterial({ map: lidT, roughness: 0.4, metalness: 0.3, emissive: col('#ffffff'), emissiveMap: lidT, emissiveIntensity: 0.6, polygonOffset: true, polygonOffsetFactor: -1 }));
          lid.rotation.x = -Math.PI / 2; lid.position.set(cx, 0, cz); lid.receiveShadow = true; lid.name = 'goalLid'; BOARD.add(lid);
          W2.lid = lid; W2.lidT = lidT; W2.supports.push(lid);
          var beam = new THREE.Mesh(new THREE.CylinderGeometry(Rr * 0.95, Rr * 0.95, 3.2, 24, 1, true), new THREE.MeshBasicMaterial({ map: TEX.beam, color: col(P.accent), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
          beam.position.set(cx, 1.6 - 0.42, cz); beam.visible = false; BOARD.add(beam); W2.beam = beam;
          W2.goal = [cx, cz];
        }
      });
      // gems: faceted crystals hovering over their pads
      W2.gems = L.gems.map(function (gm, i) {
        var c2 = P.gem[i % P.gem.length], geo = new THREE.OctahedronGeometry(0.2, 0); geo.scale(1, 1.5, 1); geo.rotateZ(0.32);
        var m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: col(c2), emissive: col(c2), emissiveIntensity: 0.35, roughness: 0.12, metalness: 0.2, flatShading: true, envMap: envTex, envMapIntensity: 1.4 }));
        m.castShadow = false; m.position.set(L.X(gm[0]), 0.45, L.Z(gm[1])); BOARD.add(m);
        var halo = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.9), new THREE.MeshBasicMaterial({ map: TEX.glow, color: col(c2), transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
        halo.rotation.x = -Math.PI / 2; halo.position.set(L.X(gm[0]), 0, L.Z(gm[1])); BOARD.add(halo);
        var spark = new THREE.Sprite(new THREE.SpriteMaterial({ map: TEX.star, color: col('#ffffff'), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })); BOARD.add(spark);
        return { mesh: m, halo: halo, spark: spark, color: c2, x: L.X(gm[0]), z: L.Z(gm[1]) };
      });
      // checkpoint lanterns: a crystal hovering over the pad, dim until reached
      W2.checks = L.checks.map(function (cp) {   // a hovering brass lantern: cap, glass, base; lit when reached
        var gp = new THREE.Group(), brass = new THREE.MeshStandardMaterial({ color: col(P.brass), roughness: 0.35, metalness: 0.7, envMap: envTex });
        var glass = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.26, 4, 1), new THREE.MeshStandardMaterial({ color: col('#cfd8e0'), emissive: col(P.accent), emissiveIntensity: 0.05, roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.85, flatShading: true }));
        var cap = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.13, 4, 1), brass); cap.position.y = 0.195; glass.rotation.y = Math.PI / 4;
        var ring = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.012, 6, 16), brass); ring.position.y = 0.29;
        var base = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.1, 0.05, 4, 1), brass); base.position.y = -0.15; base.rotation.y = Math.PI / 4;
        var tip = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.1, 4, 1), brass); tip.rotation.x = Math.PI; tip.position.y = -0.22;
        [-1, 1].forEach(function (sx) { [-1, 1].forEach(function (sz) { var bar = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.28, 4), brass); bar.position.set(sx * 0.072, 0.02, sz * 0.072); gp.add(bar); }); });
        [glass, cap, ring, base, tip].forEach(function (o) { gp.add(o); });
        var glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: TEX.glow, color: col(P.accent), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false })); glow.scale.set(0.9, 0.9, 1); gp.add(glow);
        gp.scale.setScalar(1.7); gp.position.set(L.X(cp[0]), 1.15, L.Z(cp[1])); BOARD.add(gp);
        return { group: gp, glass: glass, glow: glow, y: 1.15 };
      });
      // moving platforms: a plank deck with brass trim, a hover crystal under it, and rails along its lane
      var pmat = new THREE.MeshStandardMaterial({ map: plankTex(P), roughness: 0.7 }), psid = new THREE.MeshStandardMaterial({ color: col(P.wood[1]), roughness: 0.8 });
      W2.movers = L.movers.map(function (mv) {
        var gp = new THREE.Group(), w = mv.w - 0.04, h2 = mv.h - 0.04;
        var deck = new THREE.Mesh(new THREE.BoxGeometry(w, 0.22, h2), [psid, psid, pmat, psid, psid, psid]); deck.position.y = -0.11; deck.castShadow = true; deck.receiveShadow = true; deck.name = 'moverDeck'; gp.add(deck);
        var cry = new THREE.Mesh(new THREE.OctahedronGeometry(0.16, 0), new THREE.MeshStandardMaterial({ color: col(P.rune), emissive: col(P.rune), emissiveIntensity: 0.9, flatShading: true })); cry.scale.set(1, 1.6, 1); cry.position.y = -0.4; gp.add(cry);
        var glowS = new THREE.Sprite(new THREE.SpriteMaterial({ map: TEX.glow, color: col(P.rune), transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false })); glowS.scale.set(0.9, 0.9, 1); glowS.position.y = -0.42; gp.add(glowS);
        var rimMat = new THREE.MeshStandardMaterial({ color: col(P.brass), metalness: 0.65, roughness: 0.3, envMap: envTex }), bars = [];
        [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (sd) {   // a low brass rim; the gate facing the dock sinks while the deck waits there
          var len = sd[0] ? h2 : w, bar = new THREE.Mesh(new THREE.BoxGeometry(sd[0] ? 0.05 : len, 0.07, sd[0] ? len : 0.05), rimMat);
          bar.position.set(sd[0] * (w / 2 - 0.025), 0.035, sd[1] * (h2 / 2 - 0.025)); bar.castShadow = true; gp.add(bar); bars.push({ mesh: bar, side: sd });
          [-1, 1].forEach(function (e) { var post = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.1, 8), rimMat); post.position.set(sd[0] ? sd[0] * (w / 2 - 0.025) : e * (w / 2 - 0.025), 0.05, sd[0] ? e * (h2 / 2 - 0.025) : sd[1] * (h2 / 2 - 0.025)); gp.add(post); });
        });
        BOARD.add(gp); W2.supports.push(deck);
        // rails from dock edge to dock edge, under the deck
        var ax = mv.A[0], az = mv.A[1], bx = mv.B[0], bz = mv.B[1], len = Math.hypot(bx - ax, bz - az) + 1, along = Math.abs(bx - ax) > Math.abs(bz - az);
        var railMat = new THREE.MeshStandardMaterial({ color: col(P.brass), metalness: 0.6, roughness: 0.35 });
        [-0.32, 0.32].forEach(function (o) {
          var rail = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, len, 8), railMat); rail.castShadow = true;
          if (along) { rail.rotation.z = Math.PI / 2; rail.position.set((ax + bx) / 2, -0.36, (az + bz) / 2 + o); } else { rail.rotation.x = Math.PI / 2; rail.position.set((ax + bx) / 2 + o, -0.36, (az + bz) / 2); }
          BOARD.add(rail);
        });
        return { group: gp, deck: deck, cry: cry, glow: glowS, bars: bars };
      });
      // the marble, its contact shadow, and the start ring
      var M = MARBLES[params.marble] || MARBLES.glass;
      var mm = new THREE.MeshPhysicalMaterial({ map: marbleTex(M), roughness: M.rough, metalness: M.metal, clearcoat: M.clear, clearcoatRoughness: 0.05, envMap: envTex, envMapIntensity: 1.2 });
      var marble = new THREE.Mesh(new THREE.SphereGeometry(params.radius, 48, 32), mm); marble.castShadow = true; marble.name = 'marble'; BOARD.add(marble); W2.marble = marble;
      var blob = new THREE.Mesh(new THREE.PlaneGeometry(params.radius * 3, params.radius * 3), new THREE.MeshBasicMaterial({ map: TEX.contact, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 }));
      blob.rotation.x = -Math.PI / 2; BOARD.add(blob); W2.blob = blob;
      // particles: one pool of sprites in board space
      W2.sprites = []; for (var s = 0; s < 140; s++) { var sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: TEX.glow, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })); sp.visible = false; BOARD.add(sp); W2.sprites.push(sp); }
      world = W2; drawLid();
    }
    function drawLid() {
      if (!world || !world.lidT) return; var S = I.sim, P = PALETTES[I.paletteName] || PALETTES.garden, cv = world.lidT.image, g = cv.getContext('2d'), n = S.L.gems.length, got = S.gemsGot.length;
      g.clearRect(0, 0, 128, 128);
      var gr = g.createRadialGradient(64, 56, 6, 64, 64, 64); gr.addColorStop(0, S.goalOpen ? '#fff6c8' : '#5a6a88'); gr.addColorStop(1, S.goalOpen ? P.accent : '#262f48'); g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
      g.strokeStyle = 'rgba(255,255,255,0.35)'; g.lineWidth = 3; g.beginPath(); g.arc(64, 64, 52, 0, TAU); g.stroke();
      for (var i = 0; i < n; i++) { var a = -Math.PI / 2 + i * TAU / Math.max(1, n); g.fillStyle = i < got ? P.gem[S.gemsGot[i] % P.gem.length] : 'rgba(10,14,30,0.7)'; g.beginPath(); g.arc(64 + Math.cos(a) * 34, 64 + Math.sin(a) * 34, 11, 0, TAU); g.fill(); g.strokeStyle = 'rgba(255,255,255,0.6)'; g.lineWidth = 2; g.stroke(); }
      world.lidT.needsUpdate = true;
    }

    // ---------------------------------------------------------------- level load / step
    var view = { cam: null, camT: null, parts: [], lidK: 0, flash: 0, R: rng(5) };
    I.load = function (def, o) {
      o = o || {}; if (typeof def === 'string') { var want = def; def = null; (API.LEVELS || []).forEach(function (l) { if (l.id === want) def = JSON.parse(JSON.stringify(l)); }); }
      if (!def || !def.map) { console.error('GameDNA_MarbleMaze3D.load: a level needs a map'); return null; }
      I.level = def; I.sim = makeSim(def, params); I.bot = makeBot(I.sim); I.paletteName = def.palette && PALETTES[def.palette] ? def.palette : params.palette;
      var P = PALETTES[I.paletteName] || PALETTES.garden;
      hemi.color = col(P.hemiSky); hemi.groundColor = col(P.hemiGround); hemi.intensity = P.hemiI; sun.color = col(P.sun); sun.intensity = P.sunI;
      if (I.envFor !== I.paletteName) { buildEnv(P); I.envFor = I.paletteName; }
      buildSky(P, 3); buildBoard(I.sim, P);
      view.parts = []; view.lidK = I.sim.goalOpen ? 1 : 0; view.cam = null; view.R = rng(5); view.hit = 0;
      stepCamera(true); syncView();
      if (o.ready) I.sim.phase = 'ready';
      emitOut({ type: 'level', id: def.id, name: def.name, gems: I.sim.L.gems.length, movers: I.sim.L.movers.length, w: I.sim.L.W, h: I.sim.L.H });
      return I.sim;
    };
    // restart the level in place ({ready: true} = wait for go()); the marble goes back to the start, gems and clock reset
    I.restart = function (o) { if (!I.level) return; I.sim.reset(); if (o && o.ready) I.sim.phase = 'ready'; I.bot = makeBot(I.sim); view.parts = []; view.lidK = I.sim.goalOpen ? 1 : 0; drawLid(); stepCamera(true); syncView(); emitOut({ type: 'restart' }); };
    I.go = function () { if (I.sim && I.sim.phase === 'ready') { I.sim.phase = 'play'; emitOut({ type: 'go', t: 0 }); } };
    function emitOut(ev) { if (onEvent) { try { onEvent(ev); } catch (e) { console.error(e); } } }
    I.setAuto = function (on) { on = !!on; if (on !== I.auto && I.bot) I.bot.dirty = true; I.auto = on; };
    I.autoInput = function () { return I.sim ? botInput(I.sim, I.bot) : { x: 0, y: 0 }; };
    I.step = function (input, dt) { try { stepInner(input, dt); } catch (e) { console.error('GameDNA_MarbleMaze3D.step', e); } };
    function stepInner(input, dt) {
      if (!I.sim) return; var S = I.sim;
      var inp = I.auto ? botInput(S, I.bot) : input;
      S.events = []; stepSim(S, inp, dt || DT);
      for (var i = 0; i < S.events.length; i++) react(S.events[i]);
      for (i = 0; i < S.events.length; i++) emitOut(S.events[i]);
      stepParts(dt || DT); stepCamera(false);
      view.lidK += ((S.goalOpen ? 1 : 0) - view.lidK) * 0.12;
    }
    function burst(n, x, y, z, color, o) {
      o = o || {}; var R = view.R;
      for (var i = 0; i < n; i++) {
        var a = R() * TAU, up = o.up == null ? 1.6 : o.up, sp = (o.speed || 1.6) * (0.4 + R() * 0.6);
        view.parts.push({ x: x, y: y, z: z, vx: Math.cos(a) * sp, vy: up * (0.5 + R()), vz: Math.sin(a) * sp, life: (o.life || 0.8) * (0.6 + R() * 0.6), age: 0, size: (o.size || 0.12) * (0.6 + R() * 0.8), color: color, tex: o.tex || 'star', g: o.g == null ? 3 : o.g, drag: o.drag || 1.5 });
      }
    }
    function react(ev) {
      var S = I.sim, P = PALETTES[I.paletteName] || PALETTES.garden, m = S.m;
      if (ev.type === 'gem') { var gm = world.gems[ev.gem]; burst(40, gm.x, 0.5, gm.z, gm.color, { speed: 3.0, up: 2.4, life: 1.0, size: 0.18 }); burst(6, gm.x, 0.5, gm.z, '#ffffff', { tex: 'glow', speed: 0.3, size: 0.7, life: 0.35, g: 0 }); burst(10, gm.x, 0.5, gm.z, gm.color, { tex: 'glow', speed: 1.6, up: 0.6, size: 0.3, life: 0.6, g: 0 }); drawLid(); }
      else if (ev.type === 'open') { drawLid(); if (world.goal) burst(30, world.goal[0], 0.1, world.goal[1], P.accent, { speed: 1.4, up: 3, life: 1.2 }); }
      else if (ev.type === 'checkpoint') { var cp = S.L.checks[ev.check]; burst(22, S.L.X(cp[0]), 1.0, S.L.Z(cp[1]), P.accent, { speed: 1.4, up: 1.2, life: 1.0 }); }
      else if (ev.type === 'fall') { burst(10, m.x, 0.05, m.z, '#ffffff', { tex: 'puff', speed: 0.9, up: 0.6, size: 0.3, life: 0.7, g: 0.5 }); }
      else if (ev.type === 'respawn') { burst(16, m.x, 0.05, m.z, P.rune, { tex: 'glow', speed: 1.2, up: 0.3, size: 0.18, life: 0.6, g: 0 }); }
      else if (ev.type === 'land') { for (var q = 0; q < 14; q++) { var a = q / 14 * TAU; burst(1, m.x + Math.cos(a) * 0.25, 0.06, m.z + Math.sin(a) * 0.25, '#fffaf0', { tex: 'puff', speed: 1.2, up: 0.5, size: 0.26, life: 0.5, g: -0.6 }); view.parts[view.parts.length - 1].vx = Math.cos(a) * 1.4; view.parts[view.parts.length - 1].vz = Math.sin(a) * 1.4; } }
      else if (ev.type === 'bump') { burst(4 + Math.min(8, ev.speed * 3 | 0), m.x, 0.15, m.z, '#fff6dc', { tex: 'puff', speed: 0.8, up: 0.4, size: 0.14, life: 0.35, g: 0 }); }
      else if (ev.type === 'goal') { if (world.goal) { burst(60, world.goal[0], 0.1, world.goal[1], P.accent, { speed: 2.6, up: 4.2, life: 1.6, size: 0.14 }); P.gem.concat([P.accent, '#ffffff']).forEach(function (c, ci) { for (var q = 0; q < 10; q++) { var a = (q + ci * 0.37) / 10 * TAU; burst(1, world.goal[0] + Math.cos(a) * 0.5, 0.15, world.goal[1] + Math.sin(a) * 0.5, c, { tex: 'chip', speed: 1.8, up: 4.6, life: 2.0, size: 0.12, g: 4.5, drag: 1.0 }); } }); } }
    }
    function stepParts(dt) {
      var keep = [];
      for (var i = 0; i < view.parts.length; i++) { var p = view.parts[i]; p.age += dt; if (p.age >= p.life) continue; p.vy -= p.g * dt; var k = Math.max(0, 1 - p.drag * dt); p.vx *= k; p.vz *= k; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; keep.push(p); }
      view.parts = keep.slice(-140);
    }
    // camera: follows the marble (clamped to the board), leans with the board by camLean; stepped at 60 Hz so stills match play
    var tmpV = new THREE.Vector3(), tmpQ = new THREE.Quaternion(), tmpE = new THREE.Euler(0, 0, 0, 'XZY');
    function stepCamera(snap) {
      var S = I.sim, L = S.L, m = S.m, aspect = size.w / size.h;
      // fit: the board's width (up to 11.5 m) fits across the screen at the target; portrait screens pull back up to 2.4x
      var D = Math.hypot(params.camDist, params.camHeight), hh = Math.tan(params.fov * Math.PI / 360) * Math.min(aspect, 2.2), visW = 2 * D * hh;
      var fit = clamp((aspect < 0.8 ? Math.min(L.W + 1, 9) : Math.min(L.W + 3.5, 14)) / visW, 1, 2.8), halfVis = visW * fit / 2;   // portrait: about 9 m across, the camera follows sideways
      // look ahead along the motion (more when rolling toward the camera), and toward the open cup when it is near
      var sp = Math.hypot(m.vx, m.vz), ax = 0, az = 0;
      if (m.mode === 'roll' && sp > 0.05) { var k = Math.min(2.2, sp * 0.75) / sp; ax = m.vx * k; az = m.vz * k * (m.vz > 0 ? 1.35 : 0.8); }
      if (!view.ahead || snap) view.ahead = [ax, az]; else { view.ahead[0] += (ax - view.ahead[0]) * 0.04; view.ahead[1] += (az - view.ahead[1]) * 0.04; }
      var px = m.x + view.ahead[0], pz = m.z + view.ahead[1];
      var lastGem = -1; if (!S.goalOpen && L.gems.length - S.gemsGot.length === 1) L.gems.forEach(function (gm, gi) { if (S.gemsGot.indexOf(gi) < 0) lastGem = gi; });
      var soon = lastGem >= 0 && Math.hypot(L.X(L.gems[lastGem][0]) - m.x, L.Z(L.gems[lastGem][1]) - m.z) < 1.6;
      var cupW = 0, zoom = 1;
      if ((S.goalOpen || soon) && L.goal) {   // keep the cup and the marble in frame together: look between them, pull back if needed
        var gx = L.X(L.goal[0]), gz = L.Z(L.goal[1]), gd = Math.hypot(gx - m.x, gz - m.z);
        if (gd < 10) { cupW = S.phase !== 'play' ? 0.75 : 0.5; px += (gx - px) * cupW; pz += (gz - pz) * cupW; zoom = clamp(1 + (gd - 2.5) / 8, 1, 1.7); }
      }
      if (!view.zoom || snap) view.zoom = zoom; else view.zoom += (zoom - view.zoom) * 0.08;
      fit *= view.zoom; halfVis = visW * fit / 2;
      var tx = L.W + 1 <= 2 * halfVis ? 0 : clamp(px, -L.W / 2 + halfVis - 0.6, L.W / 2 - halfVis + 0.6), tz = clamp(pz, -L.H / 2 + 1.2, L.H / 2 - 1.2), ty = 0;
      if (L.H < 3) tz = 0;
      if (m.mode === 'fall' && view.camT) { tx = view.camT[0]; tz = view.camT[2]; }
      var want = [tx, ty, tz];
      var ease = cupW > 0 ? 0.12 : 0.07; if (snap || !view.camT) view.camT = want.slice(); else for (var i = 0; i < 3; i++) view.camT[i] += (want[i] - view.camT[i]) * ease;
      var lean = params.camLean, off = new THREE.Vector3(0, params.camHeight * fit, params.camDist * fit);
      tmpE.set(S.tilt[0] * lean, 0, S.tilt[1] * lean, 'XZY'); off.applyEuler(tmpE);
      var up = new THREE.Vector3(0, 1, 0).applyEuler(tmpE);
      view.cam = { p: [view.camT[0] + off.x, view.camT[1] + off.y, view.camT[2] + off.z], up: [up.x, up.y, up.z], look: [view.camT[0], view.camT[1], view.camT[2] - 0.3 + (aspect < 1 ? 2.6 * (1 - aspect) : 0)] };
      view.fit = fit;
    }
    // copy the sim state into the scene graph (used by render and by anchors)
    function syncView() {
      if (!world || !I.sim) return; var S = I.sim, m = S.m, P = PALETTES[I.paletteName] || PALETTES.garden, t = S.vt;
      BOARD.rotation.set(S.tilt[0], 0, S.tilt[1], 'XZY');
      world.marble.position.set(m.x, m.y, m.z); world.marble.quaternion.set(m.q[0], m.q[1], m.q[2], m.q[3]);
      var sc = m.mode === 'goal' ? 1 : 1; world.marble.scale.set(sc, sc, sc);
      world.marble.visible = !(m.mode === 'fall' && m.y < -6);
      var bl = m.mode === 'roll' && (m.on === 'floor' || m.on === 'mover') ? 1 : m.mode === 'spawn' ? clamp(1 - (m.y - params.radius) / params.spawnDrop, 0, 1) * 0.8 : m.on === 'rim' ? 0.5 : 0;
      world.blob.position.set(m.x, m.on === 'mover' || m.mode === 'spawn' || m.mode === 'roll' ? 0 : -9, m.z); world.blob.material.opacity = bl; world.blob.visible = bl > 0.02;
      world.gems.forEach(function (gm, i) { var got = S.gemsGot.indexOf(i) >= 0; gm.mesh.visible = !got; gm.halo.visible = !got; gm.mesh.rotation.y = t * 1.6 + i; gm.mesh.position.y = 0.5 + Math.sin(t * 2.4 + i * 1.7) * 0.06; gm.spark.position.set(gm.x + Math.cos(t * 2 + i) * 0.16, 0.62 + Math.sin(t * 3.1 + i) * 0.1, gm.z + Math.sin(t * 2 + i) * 0.16); var tw = 0.5 + 0.5 * Math.sin(t * 5 + i * 2); gm.spark.scale.set(0.12 + tw * 0.22, 0.12 + tw * 0.22, 1); gm.spark.visible = !got; gm.halo.material.opacity = 0.45 + Math.sin(t * 3 + i) * 0.12; });
      world.checks.forEach(function (c, i) { var on = !!S.cpIds[i]; c.group.rotation.y = t * 0.6 + i; c.group.position.y = c.y + Math.sin(t * 2 + i) * 0.05; c.glass.material.emissiveIntensity = on ? 2.2 : 0.35; c.glass.material.color = col(on ? '#fff0c0' : '#e8d8b0'); c.glow.material.opacity = on ? 0.75 + 0.2 * Math.sin(t * 5 + i) : 0; });
      S.mp.forEach(function (mp, i) { var w = world.movers[i], mv = S.L.movers[i], ad = Math.hypot(mv.B[0] - mv.A[0], mv.B[1] - mv.A[1]) || 1, ux = (mv.B[0] - mv.A[0]) / ad, uz = (mv.B[1] - mv.A[1]) / ad, spd = Math.hypot(mp.vx, mp.vz);
        w.bars.forEach(function (b) { var dock = mp.f < 0.5 ? [-ux, -uz] : [ux, uz], facing = Math.abs(b.side[0] - dock[0]) < 0.01 && Math.abs(b.side[1] - dock[1]) < 0.01, near = Math.min(mp.f, 1 - mp.f) < 0.15, open = facing && near ? clamp(1 - spd / 0.5, 0, 1) : 0; b.mesh.position.y = 0.035 - open * 0.075; });
        w.group.position.set(mp.x, 0, mp.z); w.cry.rotation.y = t * 2; w.glow.material.opacity = 0.55 + 0.25 * Math.sin(t * 4 + i); });
      if (world.lid) { var k = view.lidK; world.lid.scale.setScalar(Math.max(0.001, 1 - k)); world.lid.visible = k < 0.98; }
      if (world.beam) { world.beam.visible = S.goalOpen; world.beam.material.opacity = 0.55 + 0.25 * Math.sin(t * 3.2); world.beam.scale.set(1, S.phase === 'goal' || S.phase === 'clear' ? 1.6 : 1, 1); }
      var sp = world.sprites, n = Math.min(sp.length, view.parts.length);
      for (var i = 0; i < sp.length; i++) {
        var s = sp[i]; if (i >= n) { s.visible = false; continue; }
        var p = view.parts[i], f = p.age / p.life; s.visible = true; s.position.set(p.x, p.y, p.z);
        var z = p.size * (p.tex === 'puff' ? 1 + f * 1.5 : 1 - f * 0.4); s.scale.set(z, z, 1);
        s.material.map = TEX[p.tex] || TEX.star; s.material.color = col(p.color); s.material.opacity = (1 - f) * (p.tex === 'puff' ? 0.8 : 1);
        s.material.blending = p.tex === 'puff' || p.tex === 'chip' ? THREE.NormalBlending : THREE.AdditiveBlending; s.material.rotation = p.tex === 'star' ? f * 2 : p.tex === 'chip' ? p.age * 9 + i : 0; if (p.tex === 'chip') s.material.opacity = Math.min(1, (1 - f) * 3);
      }
      var c = view.cam; camera.position.set(c.p[0], c.p[1], c.p[2]); camera.up.set(c.up[0], c.up[1], c.up[2]); camera.lookAt(c.look[0], c.look[1], c.look[2]);
      // the sun's shadow box follows the camera target
      var wt = new THREE.Vector3(view.camT[0], 0, view.camT[2]); sun.position.copy(wt).addScaledVector(SUN_DIR, 20); sun.target.position.copy(wt); sun.target.updateMatrixWorld();
      SKY.position.set(view.camT[0] * 0.6, 0, view.camT[2] * 0.6);
      scene.updateMatrixWorld(true); camera.updateMatrixWorld(true);
    }
    I.render = function () { if (!world) return; syncView(); try { renderer.render(scene, camera); } catch (e) { console.error(e); } };
    I.precompile = function () { try { if (world) { syncView(); renderer.compile(scene, camera); } } catch (e) { } };

    // ---------------------------------------------------------------- anchors, projection, text state
    var pv = new THREE.Vector3();
    I.project = function (x, y, z) {   // board-local metres -> CSS px of the canvas
      if (!world) return { x: 0, y: 0, visible: false };
      pv.set(x, y, z).applyMatrix4(BOARD.matrixWorld); var d = pv.distanceTo(camera.position); pv.project(camera);
      return { x: (pv.x + 1) / 2 * size.w, y: (1 - pv.y) / 2 * size.h, depth: d, visible: pv.z < 1 && pv.z > -1 };
    };
    I.anchor = function (id) {
      if (!I.sim || !world) return null; syncView(); var S = I.sim, L = S.L, r = params.radius, x, y, z, rad = r;
      if (id === 'marble' || id == null) { x = S.m.x; y = S.m.y; z = S.m.z; }
      else if (id === 'goal') { if (!L.goal) return null; x = L.X(L.goal[0]); y = 0; z = L.Z(L.goal[1]); rad = 0.45; }
      else if (/^gem\d+$/.test(id)) { var gi = +id.slice(3), gm = L.gems[gi]; if (!gm) return null; x = L.X(gm[0]); y = 0.45; z = L.Z(gm[1]); rad = 0.22; }
      else { var mi = -1; L.movers.forEach(function (mv, i) { if (mv.id === id) mi = i; }); if (mi < 0) return null; x = S.mp[mi].x; y = -0.1; z = S.mp[mi].z; rad = 0.5; }
      var c = I.project(x, y, z), top = I.project(x, y + rad, z), bot = I.project(x, y - rad, z), h = Math.max(4, Math.abs(bot.y - top.y));
      return { x: c.x - h / 2, y: c.y - h / 2, w: h, h: h, cx: c.x, cy: c.y, footX: bot.x, footY: bot.y, depth: c.depth, visible: c.visible };
    };
    // the gap between the drawn marble and the drawn support, measured in world space from the meshes (not from the rule)
    var ray = new THREE.Raycaster(), wv = new THREE.Vector3(), wn = new THREE.Vector3();
    I.measureGap = function () {
      if (!world || !I.sim) return null; syncView(); var S = I.sim, m = S.m, r = params.radius * world.marble.scale.x;
      world.marble.getWorldPosition(wv);
      wn.set(0, -1, 0).applyQuaternion(BOARD.quaternion).normalize();   // board "down"
      ray.set(wv, wn); ray.far = 5; var hits = ray.intersectObjects(world.supports, false).filter(function (h) { return h.object.visible !== false; });
      var out = { mode: m.mode, on: m.on, ray: hits.length ? +(hits[0].distance - r).toFixed(5) : null, hit: hits.length ? hits[0].object.name : null };
      if (m.on === 'rim' && m.rim) {   // tipping over an edge: distance from the centre to the rim edge point, in world space
        var sp = m.rim, ex, ez; if (sp.edge === 'hole') { ex = sp.hx - sp.nx * sp.R; ez = sp.hz - sp.nz * sp.R; } else { ex = m.x - sp.nx * sp.e; ez = m.z - sp.nz * sp.e; }
        var ep = new THREE.Vector3(ex, 0, ez).applyMatrix4(BOARD.matrixWorld); out.rim = +(ep.distanceTo(wv) - r).toFixed(5);
      }
      out.gap = m.mode !== 'roll' ? null : m.on === 'rim' ? out.rim : out.ray;
      return out;
    };
    I.state = function () {
      var S = I.sim; if (!S) return { t: 0, phase: 'none', actors: [] };
      var m = S.m, sp = Math.hypot(m.vx, m.vz), deg = 180 / Math.PI;
      var ms = { x: +m.x.toFixed(3), y: +m.y.toFixed(3), z: +m.z.toFixed(3), vx: +m.vx.toFixed(3), vz: +m.vz.toFixed(3), speed: +sp.toFixed(3), mode: m.mode, on: m.on, edge: +m.e.toFixed(3), spin: +m.spin.toFixed(3) };
      return { t: Math.round(S.t * 1000), frame: S.frame, phase: S.phase, level: I.level && I.level.id, name: I.level && I.level.name, marble: ms,
        tilt: [+(S.tilt[0] * deg).toFixed(2), +(S.tilt[1] * deg).toFixed(2)], target: [+(S.target[0] * deg).toFixed(2), +(S.target[1] * deg).toFixed(2)],
        gems: { got: S.gemsGot.length, total: S.L.gems.length, ids: S.gemsGot.slice() }, goalOpen: S.goalOpen, falls: S.falls, bumps: S.bumps, rides: S.rides, rideMs: Math.round(S.rideMs),
        checkpoint: S.cpCell.slice(), movers: S.mp.map(function (p, i) { return { id: S.L.movers[i].id, x: +p.x.toFixed(3), z: +p.z.toFixed(3), f: +p.f.toFixed(3) }; }),
        auto: I.auto, timeMs: Math.round((S.goalAt != null ? S.goalAt : S.t) * 1000),
        actors: [{ id: 'marble', x: +m.x.toFixed(3), z: +m.z.toFixed(3), yaw: null, moveDir: sp > 0.05 ? [+(m.vx / sp).toFixed(3), +(m.vz / sp).toFixed(3)] : [0, 0], facesMove: true, rolls: true, feetY: m.mode === 'roll' ? +(m.on === 'rim' ? Math.hypot(m.e, m.y) - params.radius : m.y - params.radius).toFixed(4) : null, target: S.goalOpen ? 'goal' : 'gem' }] };
    };

    // ---------------------------------------------------------------- 2D HUD (CSS px), returns the rects it drew
    var FONT = "'Trebuchet MS', 'Segoe UI', system-ui, sans-serif", hudR = [];
    I.hudRects = function () { return hudR.slice(); };
    function rr(g, x, y, w, h, r) { g.beginPath(); if (g.roundRect) g.roundRect(x, y, w, h, r); else g.rect(x, y, w, h); }
    function pill(g, x, y, w, h, a) {
      g.save(); g.globalAlpha = a == null ? 1 : a; rr(g, x, y, w, h, h / 2);
      var gr = g.createLinearGradient(0, y, 0, y + h); gr.addColorStop(0, 'rgba(255,252,240,0.96)'); gr.addColorStop(1, 'rgba(236,226,202,0.96)'); g.fillStyle = gr; g.fill();
      g.lineWidth = 2; g.strokeStyle = 'rgba(120,88,40,0.55)'; g.stroke(); g.restore();
    }
    function gemIcon(g, x, y, s, c, on) {
      g.save(); g.translate(x, y); g.beginPath(); g.moveTo(0, -s); g.lineTo(s * 0.72, -s * 0.15); g.lineTo(0, s); g.lineTo(-s * 0.72, -s * 0.15); g.closePath();
      if (on) { var gr = g.createLinearGradient(-s, -s, s, s); gr.addColorStop(0, shade(c, 0.45)); gr.addColorStop(1, shade(c, -0.25)); g.fillStyle = gr; g.fill(); g.lineWidth = 1.5; g.strokeStyle = shade(c, -0.5); g.stroke(); g.fillStyle = 'rgba(255,255,255,0.7)'; g.beginPath(); g.moveTo(-s * 0.3, -s * 0.35); g.lineTo(0, -s * 0.75); g.lineTo(s * 0.12, -s * 0.3); g.closePath(); g.fill(); }
      else { g.fillStyle = 'rgba(90,70,40,0.18)'; g.fill(); g.setLineDash([3, 2]); g.lineWidth = 1.5; g.strokeStyle = 'rgba(90,70,40,0.6)'; g.stroke(); }
      g.restore();
    }
    I.drawHud = function (g, w, h, o) {
      o = o || {}; hudR = []; if (!I.sim) return hudR; var S = I.sim, P = PALETTES[I.paletteName] || PALETTES.garden, phone = w < 560, top = o.top || (phone ? 10 : 16);
      function note(n, x, y, ww, hh) { hudR.push({ name: n, x: x, y: y, w: ww, h: hh }); }
      g.save(); g.textBaseline = 'middle';
      // level pill (top-left)
      var lh = phone ? 34 : 40, label = (o.levelLabel || (I.level.name || '')).toUpperCase();
      g.font = '800 ' + (phone ? 13 : 15) + 'px ' + FONT; var lw = Math.min(phone ? w * 0.5 : 360, g.measureText(label).width + (o.levelNo ? 64 : 30));
      pill(g, 12, top, lw, lh); if (o.levelNo) { g.fillStyle = P.accent; g.beginPath(); g.arc(12 + lh / 2, top + lh / 2, lh / 2 - 4, 0, TAU); g.fill(); g.fillStyle = '#3a2a10'; g.textAlign = 'center'; g.fillText(String(o.levelNo), 12 + lh / 2, top + lh / 2 + 1); }
      g.fillStyle = '#3a2a14'; g.textAlign = 'left'; var lx = 12 + (o.levelNo ? lh + 4 : 14);
      var lab = label; while (g.measureText(lab).width > lw - (lx - 12) - 12 && lab.length > 3) lab = lab.slice(0, -2) + '.';
      g.fillText(lab, lx, top + lh / 2 + 1); note('level', 12, top, lw, lh);
      // gems and falls (top-right)
      var n = S.L.gems.length, gw = (phone ? 22 : 26) * Math.max(1, n) + 16, fw = phone ? 54 : 62, rw = gw + fw, rx = w - 12 - rw;
      pill(g, rx, top, rw, lh);
      for (var i = 0; i < n; i++) { var on = i < S.gemsGot.length; gemIcon(g, rx + 18 + i * (phone ? 22 : 26), top + lh / 2, phone ? 8 : 9.5, P.gem[(on ? S.gemsGot[i] : i) % P.gem.length], on); }
      g.fillStyle = 'rgba(120,88,40,0.35)'; g.fillRect(rx + gw - 2, top + 8, 1.5, lh - 16);
      var mx = rx + gw + 12; var mg = g.createRadialGradient(mx - 2, top + lh / 2 - 3, 1, mx, top + lh / 2, 8); mg.addColorStop(0, '#ffffff'); mg.addColorStop(0.35, '#6fa6ff'); mg.addColorStop(1, '#1e4fa8'); g.fillStyle = mg; g.beginPath(); g.arc(mx, top + lh / 2, 7.5, 0, TAU); g.fill();
      g.fillStyle = '#3a2a14'; g.font = '800 ' + (phone ? 13 : 15) + 'px ' + FONT; g.textAlign = 'left'; g.fillText('x' + S.falls, mx + 11, top + lh / 2 + 1);
      note('gems', rx, top, rw, lh);
      // the clock (top centre, under the pills on a phone)
      var tm = fmtTime((S.goalAt != null ? S.goalAt : S.t) * 1000), tw0 = phone ? 118 : 150, th = phone ? 34 : 44, ty = phone ? top + lh + 8 : top - 2, tx = w / 2 - tw0 / 2;
      if (!phone && (tx < 12 + lw + 8 || tx + tw0 > rx - 8)) { ty = top + lh + 8; }
      pill(g, tx, ty, tw0, th); g.font = '900 ' + (phone ? 18 : 23) + 'px ' + FONT; g.fillStyle = S.phase !== 'play' ? '#2e7d2e' : '#3a2a14'; g.textAlign = 'center'; g.fillText(tm, w / 2, ty + th / 2 + 1);
      note('clock', tx, ty, tw0, th);
      if (o.par) { g.font = '700 ' + (phone ? 12 : 13) + 'px ' + FONT; var pt = 'PAR ' + o.par + ' s', pw = g.measureText(pt).width + 18; pill(g, w / 2 - pw / 2, ty + th + 4, pw, 22, 0.92); g.fillStyle = '#6a5228'; g.fillText(pt, w / 2, ty + th + 15); note('par', w / 2 - pw / 2, ty + th + 4, pw, 22); }
      // tilt gauge (bottom-left): a bubble level showing the board's tilt and where the stick points
      if (o.gauge !== false) {
        var gr = phone ? 30 : 38, gx = 14 + gr, gy = h - 14 - gr - (o.bottomPad || 0);
        g.beginPath(); g.arc(gx, gy, gr + 4, 0, TAU); g.fillStyle = 'rgba(255,250,236,0.92)'; g.fill(); g.lineWidth = 2; g.strokeStyle = 'rgba(120,88,40,0.55)'; g.stroke();
        var bg = g.createRadialGradient(gx, gy - gr * 0.3, 2, gx, gy, gr); bg.addColorStop(0, '#d7f3e6'); bg.addColorStop(1, '#7fc0a8'); g.fillStyle = bg; g.beginPath(); g.arc(gx, gy, gr, 0, TAU); g.fill();
        g.strokeStyle = 'rgba(30,70,60,0.35)'; g.lineWidth = 1; g.beginPath(); g.moveTo(gx - gr, gy); g.lineTo(gx + gr, gy); g.moveTo(gx, gy - gr); g.lineTo(gx, gy + gr); g.stroke(); g.beginPath(); g.arc(gx, gy, gr * 0.5, 0, TAU); g.stroke();
        var mt = params.maxTilt * Math.PI / 180, bx = gx + (-S.tilt[1] / mt) * gr * 0.62, by = gy + (S.tilt[0] / mt) * gr * 0.62;
        var tx2 = gx + (-S.target[1] / mt) * gr * 0.62, ty2 = gy + (S.target[0] / mt) * gr * 0.62;
        g.strokeStyle = 'rgba(255,255,255,0.8)'; g.lineWidth = 2; g.beginPath(); g.arc(tx2, ty2, gr * 0.3, 0, TAU); g.stroke();
        var bub = g.createRadialGradient(bx - 3, by - 3, 1, bx, by, gr * 0.28); bub.addColorStop(0, '#ffffff'); bub.addColorStop(1, 'rgba(255,255,255,0.35)'); g.fillStyle = bub; g.beginPath(); g.arc(bx, by, gr * 0.28, 0, TAU); g.fill();
        g.font = '800 ' + (phone ? 11 : 12) + 'px ' + FONT; var tl = 'TILT', tlw = g.measureText(tl).width + 14; pill(g, gx - tlw / 2, gy - gr - 24, tlw, 18, 0.95); g.fillStyle = '#3a2a14'; g.textAlign = 'center'; g.fillText(tl, gx, gy - gr - 14);
        note('tilt', gx - gr - 4, gy - gr - 24, gr * 2 + 8, gr * 2 + 28);
      }
      g.restore(); return hudR;
    };
    I.fmtTime = fmtTime;
    I.drawFallback = function () { };
    I.dispose = function () { clearGroup(BOARD); clearGroup(SKY); renderer.dispose(); };
    return I;
  }

  // ------------------------------------------------------------------ public surface
  var API = {
    VERSION: VERSION, DT: DT, LEVELS: [{"id":"first-tilt","name":"First Tilt","palette":"garden","par":40,"map":["#########","#S.....*#","#..o....#","#....o..#","#######.#","#*......#","#..o..o.#","#......G#","#########"]},{"id":"hole-garden","name":"Hole Garden","palette":"garden","par":60,"map":["###########","#S..#.....#","#.o.#.o.*.#","#...#...o.#","#.o...o...#","#########C#","#*..o.....#","#..o...o..#","#.....o..G#","###########"]},{"id":"sky-ferry","name":"Sky Ferry","palette":"garden","par":60,"map":["######_____#####","#S...#_____#..*#","#..o.#_____#.o.#","#....._____....#","#*...#_____#...#","######_____#C..#","___________#.o.#","___________#..G#","___________#####"],"movers":[{"id":"ferry","path":[[6,3],[10,3]],"size":[1,1],"period":7,"pause":1.5}]},{"id":"drifting-isles","name":"Drifting Isles","palette":"dusk","par":60,"map":["_____________","_S..o...*.___","_.......o.___","_..o...______","_____________","_____________","_____________","__*....C...__","__.o..o..o.__","__.......G.__","_____________"],"movers":[{"id":"lift","path":[[4,4],[4,6]],"size":[1,1],"period":6,"pause":1.5}]},{"id":"cloud-spiral","name":"Cloud Spiral","palette":"dusk","par":80,"map":["#######_____######","#S.o..#_____#.*..#","#......_____....o#","#*.o..#_____#....#","#######_____##..##","_____________#..#_","_____________.o.._","____________..C.__","____________.o..__","____________...___","______________..__","_____________G.*__","__________________"],"movers":[{"id":"ferry","path":[[7,2],[11,2]],"size":[1,1],"period":7,"pause":1.5}]}], DEFAULTS: DEFAULTS, PALETTES: null, MARBLES: null, CHARS: CH,
    create: function (o) { return create(o); },
    compile: compile, check: checkLevel, simulate: simulate, plan: function (def) { var L = compile(def); return planRoute(L, L.start || [0, 0], L.gems.map(function (g, i) { return i; })); },
    sim: function (def, params) { var S = makeSim(def, params); return { S: S, step: function (stick) { stepSim(S, stick, DT); return S; }, bot: makeBot(S), auto: function () { return botInput(S, this.bot); } }; },
    moverAt: moverAt, fmtTime: function (ms) { if (ms == null || !isFinite(ms)) return '--:--.--'; var cs = Math.round(Math.max(0, ms) / 10), m = Math.floor(cs / 6000), r = cs % 6000, s = Math.floor(r / 100), c = r % 100; return m + ':' + (s < 10 ? '0' : '') + s + '.' + (c < 10 ? '0' : '') + c; }
  };
  try { API.PALETTES = PALETTES; API.MARBLES = MARBLES; } catch (e) { }
  root.GameDNA_MarbleMaze3D = API;
})(typeof window !== 'undefined' ? window : globalThis);
