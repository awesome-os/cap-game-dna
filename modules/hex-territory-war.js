/* GameDNA_HexTerritoryWar v1.0.0 - B-17 Hex territory war (Game DNA library, system element).
 * One plain script, no dependencies, no import / export. One global: GameDNA_HexTerritoryWar. Source is ASCII only.
 *
 * A turn-based territory war on a pointy-top hex map. A seeded generator grows a fictional archipelago (2-4 islands:
 * deep sea, shallows, beach, plains, grassland, forest, hills, mountains, lakes, rivers), splits the land into regions
 * (seeded flood fill), joins the islands with sea links and hands the regions to 3-6 factions. Each turn a faction gets
 * reinforcements on its frontline, then attacks adjacent enemy regions; a battle is fought in rounds with a seeded RNG and
 * a defender edge that grows with the region's terrain; the attacker moves in on capture, leaving one behind. Computer
 * factions act in a fixed order with a capped number of attacks, best odds first. The rules resolve at once into an event
 * stream (turnStart, reinforce, attack, round, capture, hold, turnEnd, eliminated, end); the screen plays the stream back
 * (attack arcs, troop counts ticking down, +N pills, capture flash, turn banner), and a playback hook lets an add-on set
 * the duration of every event. Same seed + same inputs = same game.
 *
 *   var war = GameDNA_HexTerritoryWar.create({view, seed, params, factions, terrains, onEvent, onShow, onHit, onEnd});
 *   war.start({seed})        a new map and a new war
 *   war.update(stepMs)       every fixed step (0 while frozen): playback, camera, computer turns
 *   war.drawScene(ctx)       sea, hexes, faction tint, borders, sea links, arcs, troop pills, names
 *   war.drawUI(ctx)          turn banner, faction panel, region card, buttons, help line
 *   war.key(k) / war.pointer(type, x, y, id) / war.wheel(dy, x, y)   input in the host's logical px
 *   API in module/README.md.
 *
 * Some code below is adapted from MIT-licensed projects (the hex grid and pixel picking, region adjacency over hex
 * neighbours, sea routes joining island groups, battle rounds with a defender edge, frontline reinforcement, the computer's
 * best-odds attack order and the playback speeds):
 *
 *   Copyright (c) 2026 Andrej Karpathy (usaciv)
 *   Copyright (c) 2026 EarthCiv contributors (EarthCiv, https://github.com/earthciv/earthciv)
 *   Copyright (c) 2026 taiwanciv contributors (Taiwan edition and Traditional Chinese interface)
 *
 *   Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
 *   documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
 *   rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
 *   persons to whom the Software is furnished to do so, subject to the following conditions:
 *
 *   The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
 *   Software.
 *
 *   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
 *   WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
 *   COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
 *   OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 */
(function (root) {
  'use strict';
  var VERSION = '1.0.0';
  var STEP = 1000 / 60;
  var TAU = Math.PI * 2, SQRT3 = Math.sqrt(3);

  /* ---------- small helpers ---------- */
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function num(v, d) { return v == null || v === '' || isNaN(+v) ? d : +v; }
  function ease(u) { u = clamp(u, 0, 1); return u * u * (3 - 2 * u); }
  function easeOut(u) { u = clamp(u, 0, 1); return 1 - (1 - u) * (1 - u) * (1 - u); }
  function backOut(u) { u = clamp(u, 0, 1); var c = 1.7; return 1 + (c + 1) * Math.pow(u - 1, 3) + c * Math.pow(u - 1, 2); }
  function copy(o) { return o == null ? o : JSON.parse(JSON.stringify(o)); }
  function rng(seed) {   // mulberry32; state() / set() let the rules save and restore the stream
    var a = seed >>> 0 || 1;
    var f = function () { a = (a + 0x6D2B79F5) >>> 0; var t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    f.state = function () { return a; }; f.set = function (s) { a = s >>> 0; };
    return f;
  }
  // cheap deterministic per-cell value in [0, 1)
  function hash01(i, salt) {
    var h = (Math.imul(i | 0, 374761393) + Math.imul((salt | 0) + 1, 668265263)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }
  // smooth value noise on a lattice, then fractal sum
  function vnoise(x, y, salt) {
    var xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    var h = function (a, b) { return hash01(Math.imul(a, 7919) ^ Math.imul(b, 104729), salt); };
    var u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    return lerp(lerp(h(xi, yi), h(xi + 1, yi), u), lerp(h(xi, yi + 1), h(xi + 1, yi + 1), u), v);
  }
  function fbm(x, y, salt) { var s = 0, a = 0.5, f = 1, n = 0; for (var o = 0; o < 4; o++) { s += a * vnoise(x * f, y * f, salt + o * 31); n += a; a *= 0.5; f *= 2.03; } return s / n; }
  var RGBC = {};
  function rgb(h) {
    var v = RGBC[h]; if (v) return v;
    if (h.charAt(0) === '#') { var s = h.slice(1); if (s.length === 3) s = s.charAt(0) + s.charAt(0) + s.charAt(1) + s.charAt(1) + s.charAt(2) + s.charAt(2); var n = parseInt(s, 16); v = [n >> 16, (n >> 8) & 255, n & 255]; }
    else { var m = h.match(/[\d.]+/g) || [0, 0, 0]; v = [+m[0], +m[1], +m[2]]; }
    return (RGBC[h] = v);
  }
  function mix(a, b, t) { var x = rgb(a), y = rgb(b); return 'rgb(' + Math.round(lerp(x[0], y[0], t)) + ',' + Math.round(lerp(x[1], y[1], t)) + ',' + Math.round(lerp(x[2], y[2], t)) + ')'; }
  function rgba(h, a) { var x = rgb(h); return 'rgba(' + x[0] + ',' + x[1] + ',' + x[2] + ',' + a + ')'; }
  function shade(h, k) { return k >= 0 ? mix(h, '#ffffff', k) : mix(h, '#000000', -k); }
  var warned = {};
  function warn(label, e) { var k = label + ':' + (e && e.message); if (warned[k]) return; warned[k] = 1; if (typeof console !== 'undefined') console.warn('GameDNA_HexTerritoryWar ' + label + ': ' + (e && e.message)); }
  function safe(fn, args, label) { if (typeof fn !== 'function') return undefined; try { return fn.apply(null, args); } catch (e) { warn(label || 'callback', e); return undefined; } }

  /* =====================================================================================================
     Hex grid: pointy-top, "odd-r" offset rows (odd rows shifted half a hex right). World px, y down.
     Directions: 0 E, 1 SE, 2 SW, 3 W, 4 NW, 5 NE. Edge d runs from corner d to corner d + 1. */
  var NB = [
    [[1, 0], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1]],   // even rows
    [[1, 0], [1, 1], [0, 1], [-1, 0], [0, -1], [1, -1]]      // odd rows
  ];
  function makeGrid(cols, rows, R) {
    var W = SQRT3 * R, H = 1.5 * R, ox = W / 2 + 2, oy = R + 2, corners = [];
    for (var k = 0; k < 6; k++) { var a = (60 * k - 30) * Math.PI / 180; corners.push([R * Math.cos(a), R * Math.sin(a)]); }
    return {
      R: R, W: W, H: H, cols: cols, rows: rows, size: cols * rows, corners: corners, ox: ox, oy: oy,
      worldW: W * (cols + 0.5) + 4, worldH: H * (rows - 1) + 2 * R + 4,
      cx: function (i) { var r = (i / cols) | 0; return ox + W * ((i % cols) + 0.5 * (r & 1)); },
      cy: function (i) { return oy + H * ((i / cols) | 0); },
      col: function (i) { return i % cols; }, row: function (i) { return (i / cols) | 0; },
      neighbour: function (i, d) {
        var c = i % cols, r = (i / cols) | 0, s = NB[r & 1][d], nc = c + s[0], nr = r + s[1];
        return nc < 0 || nr < 0 || nc >= cols || nr >= rows ? -1 : nr * cols + nc;
      },
      // pixel -> hex: axial fractional coordinates, cube rounding, back to odd-r offset
      cellAt: function (x, y) {
        x -= ox; y -= oy;
        var q = (SQRT3 / 3 * x - y / 3) / R, r = (2 / 3 * y) / R;
        var rx = Math.round(q), rz = Math.round(r), ry = Math.round(-q - r);
        var dx = Math.abs(rx - q), dy = Math.abs(ry - (-q - r)), dz = Math.abs(rz - r);
        if (dx > dy && dx > dz) rx = -ry - rz; else if (dy <= dz) rz = -rx - ry;
        var row = rz, col = rx + ((row - (row & 1)) >> 1);
        return col < 0 || row < 0 || col >= cols || row >= rows ? -1 : row * cols + col;
      }
    };
  }

  /* =====================================================================================================
     Terrain table. Land terrains carry a placement rule checked in `order` (lowest first; the first match wins, plains is
     the fallback): elevMin / elevMax / moistMin / moistMax are percentiles (0..1) among the land cells, coast true = only
     cells touching the sea, false = only inland cells. defense multiplies the defender edge of a region whose main terrain
     it is; cost slows the region flood fill (borders follow ridges and woods). A custom terrain may give draw(ctx, x, y,
     r, info) for its glyph; info = {cell, t, seed, terrain}. */
  var TERRAINS = {
    deep: { name: 'Deep sea', water: true, color: '#1b4566' },
    shallow: { name: 'Shallows', water: true, color: '#2c7898' },
    lake: { name: 'Lake', water: true, color: '#3a87ac' },
    mountain: { name: 'Mountains', color: '#8f8579', defense: 1.55, cost: 2.6, glyph: 'mountain', order: 30, rule: { elevMin: 0.88 } },
    hills: { name: 'Hills', color: '#b59c66', defense: 1.3, cost: 1.5, glyph: 'hills', order: 40, rule: { elevMin: 0.68 } },
    beach: { name: 'Beach', color: '#e2cf96', defense: 0.95, cost: 1, glyph: 'beach', order: 60, rule: { coast: true, elevMax: 0.3, moistMax: 0.6 } },
    forest: { name: 'Forest', color: '#5d8c44', defense: 1.15, cost: 1.3, glyph: 'forest', order: 70, rule: { moistMin: 0.62 } },
    grass: { name: 'Grassland', color: '#94b862', defense: 1, cost: 1, glyph: 'grass', order: 80, rule: { moistMin: 0.36 } },
    plains: { name: 'Plains', color: '#c7c07c', defense: 1, cost: 1, glyph: 'plains', order: 99, rule: {} }
  };

  // a small binary heap of [priority, value]
  function Heap() { this.a = []; }
  Heap.prototype.push = function (p, v) { var a = this.a; a.push([p, v]); var i = a.length - 1; while (i > 0) { var j = (i - 1) >> 1; if (a[j][0] <= a[i][0]) break; var t = a[i]; a[i] = a[j]; a[j] = t; i = j; } };
  Heap.prototype.pop = function () {
    var a = this.a, top = a[0], last = a.pop();
    if (a.length) { a[0] = last; var i = 0; for (;;) { var l = 2 * i + 1, r = l + 1, m = i; if (l < a.length && a[l][0] < a[m][0]) m = l; if (r < a.length && a[r][0] < a[m][0]) m = r; if (m === i) break; var t = a[i]; a[i] = a[m]; a[m] = t; i = m; } }
    return top;
  };
  Heap.prototype.size = function () { return this.a.length; };

  /* ---------- names: invented syllables (checked against nothing real; regenerate with another seed if one clashes) ---------- */
  var SYL_A = ['Ash', 'Bryn', 'Cael', 'Dor', 'Eld', 'Fen', 'Gal', 'Hal', 'Isk', 'Kel', 'Lor', 'Mar', 'Nor', 'Orm', 'Pel', 'Quel', 'Ros', 'Sel', 'Tor', 'Ul', 'Ver', 'Wyn', 'Yar', 'Zel', 'Thal', 'Brae', 'Cor', 'Dra', 'Esk', 'Fal'];
  var SYL_B = ['', '', 'a', 'e', 'i', 'o', 'an', 'en', 'ar', 'il', 'or', 'ul'];
  var SUF = {
    mountain: ['crag', 'fell', 'spire', 'peak', 'horn'], hills: ['tor', 'knoll', 'rise', 'down', 'brae'], forest: ['holt', 'wood', 'grove', 'thorn', 'shaw'],
    beach: ['strand', 'haven', 'cove', 'sands', 'point'], grass: ['mead', 'vale', 'field', 'lea', 'dale'], plains: ['reach', 'stead', 'moor', 'flat', 'run'],
    other: ['mark', 'hold', 'gate', 'ward', 'end']
  };
  function regionName(seed, k, terrain, used) {
    for (var tries = 0; tries < 40; tries++) {
      var h = function (s) { return hash01(k * 131 + tries * 977, seed + s); };
      var suf = SUF[terrain] || SUF.other;
      var pre = SYL_A[(h(1) * SYL_A.length) | 0], sx = suf[(h(3) * suf.length) | 0];
      if (pre.toLowerCase() === sx) continue;
      var n = pre + SYL_B[(h(2) * SYL_B.length) | 0] + sx;
      var low = n.toLowerCase();
      if (!used[n] && n.length <= 11 && n.length >= 5 && low.slice(0, 3) !== low.slice(-3) && !/(.)\1\1/.test(low) && !/[aeiou]{3}/.test(low) && !/([aeiou])\1/.test(pre.toLowerCase().slice(-1) + n.slice(pre.length, pre.length + 1))) { used[n] = 1; return n; }
    }
    var f = 'Region ' + (k + 1); used[f] = 1; return f;
  }

  /* =====================================================================================================
     The generator. o = {seed, cols (46), rows (34), R (10), islands (0 = 2-4 by seed), land (560, 300-900),
     regions (0 = land / 14, kept in 24-60)}. Returns the map, or the best try with ok false (never throws). */
  function generate(o, terrains) {
    o = o || {}; terrains = terrains || TERRAINS;
    var seed = (num(o.seed, 1) >>> 0) || 1, last = null;
    for (var attempt = 0; attempt < 12; attempt++) {
      var m = tryGenerate(o, terrains, (seed + attempt * 7919) >>> 0);
      if (m) { m.seed = seed; m.attempt = attempt; if (m.ok) return m; last = m; }
    }
    return last;
  }
  function tryGenerate(o, terrains, seed) {
    var cols = clamp(num(o.cols, 46) | 0, 16, 120), rows = clamp(num(o.rows, 34) | 0, 12, 90), R = num(o.R, 10);
    var G = makeGrid(cols, rows, R), N = G.size, r = rng(seed);
    var nIs = o.islands ? clamp(o.islands | 0, 2, 4) : 2 + Math.floor(r() * 3);
    var L = clamp(num(o.land, 560) | 0, 300, 900);
    // island shares: one main island, the others smaller
    var shares = [0.42 + r() * 0.16], rest = 1 - shares[0], raw = [], sum = 0, i, j, k;
    for (i = 1; i < nIs; i++) { raw.push(0.6 + r()); sum += raw[i - 1]; }
    for (i = 1; i < nIs; i++) shares.push(rest * raw[i - 1] / sum);
    var hexArea = 2.598 * R * R, centres = [], rads = [];
    for (i = 0; i < nIs; i++) {
      var rad = Math.sqrt(shares[i] * L * hexArea / Math.PI), placed = false;
      for (var tries = 0; tries < 300 && !placed; tries++) {
        var x = rad * 0.8 + 3 * G.W + r() * Math.max(1, G.worldW - 2 * (rad * 0.8 + 3 * G.W));
        var y = rad * 0.8 + 3 * G.H + r() * Math.max(1, G.worldH - 2 * (rad * 0.8 + 3 * G.H));
        var okp = true;
        for (j = 0; j < centres.length; j++) { var dx = x - centres[j][0], dy = y - centres[j][1]; if (Math.sqrt(dx * dx + dy * dy) < (rad + rads[j]) * 0.82 + 2.6 * G.W) { okp = false; break; } }
        if (okp) { centres.push([x, y]); rads.push(rad); placed = true; }
      }
      if (!placed) return null;
    }
    // grow each island best-first from its centre (organic coast from noise), keeping a sea gap of 2 hexes and a margin
    var isl = new Int16Array(N).fill(-1), landCount = 0, isSize = [];
    function nearOther(c, id) {
      for (var d = 0; d < 6; d++) { var a = G.neighbour(c, d); if (a < 0) return true; if (isl[a] >= 0 && isl[a] !== id) return true;
        for (var e = 0; e < 6; e++) { var b = G.neighbour(a, e); if (b < 0) return true; if (isl[b] >= 0 && isl[b] !== id) return true; } }
      return false;
    }
    for (i = 0; i < nIs; i++) {
      var target = Math.round(shares[i] * L), cx0 = centres[i][0], cy0 = centres[i][1], c0 = G.cellAt(cx0, cy0);
      if (c0 < 0) return null;
      var heap = new Heap(), seen = {}, got = 0, salt = (seed % 9973) + i * 101;
      var score = function (c) {
        var x = G.cx(c), y = G.cy(c), dx = x - cx0, dy = y - cy0, d = Math.sqrt(dx * dx + dy * dy) / (rads[i] * 1.7);
        return d - 0.62 * (fbm(x / 70, y / 70, salt) - 0.5) - 0.3 * (fbm(x / 24, y / 24, salt + 7) - 0.5);
      };
      heap.push(score(c0), c0); seen[c0] = 1;
      while (heap.size() && got < target) {
        var c = heap.pop()[1];
        if (isl[c] >= 0 || nearOther(c, i)) continue;
        isl[c] = i; got++;
        for (var d = 0; d < 6; d++) { var nb = G.neighbour(c, d); if (nb >= 0 && !seen[nb]) { seen[nb] = 1; heap.push(score(nb), nb); } }
      }
      isSize.push(got); landCount += got;
    }
    // fill enclosed sea pockets (they become lakes below if small, or land if a single hex)
    var outer = new Uint8Array(N), stack = [];
    for (i = 0; i < N; i++) { var cc = i % cols, rr = (i / cols) | 0; if ((cc === 0 || rr === 0 || cc === cols - 1 || rr === rows - 1) && isl[i] < 0) { outer[i] = 1; stack.push(i); } }
    while (stack.length) { var s0 = stack.pop(); for (k = 0; k < 6; k++) { var t0 = G.neighbour(s0, k); if (t0 >= 0 && !outer[t0] && isl[t0] < 0) { outer[t0] = 1; stack.push(t0); } } }
    var terrain = new Array(N), lake = new Uint8Array(N);
    for (i = 0; i < N; i++) if (isl[i] < 0 && !outer[i]) {
      var owner = -1; for (k = 0; k < 6; k++) { var q0 = G.neighbour(i, k); if (q0 >= 0 && isl[q0] >= 0) owner = isl[q0]; }
      lake[i] = 1; isl[i] = -2 - Math.max(0, owner);   // lake cells: not land, not open sea
    }
    // distance to open sea (land) and to land (water), by BFS
    var dSea = new Int16Array(N).fill(-1), dLand = new Int16Array(N).fill(-1), q = [];
    for (i = 0; i < N; i++) if (isl[i] === -1) { for (k = 0; k < 6; k++) { var n1 = G.neighbour(i, k); if (n1 >= 0 && isl[n1] >= 0) { dLand[i] = 1; q.push(i); break; } } }
    for (var qi = 0; qi < q.length; qi++) { var a1 = q[qi]; for (k = 0; k < 6; k++) { var b1 = G.neighbour(a1, k); if (b1 >= 0 && isl[b1] === -1 && dLand[b1] < 0) { dLand[b1] = dLand[a1] + 1; q.push(b1); } } }
    q = [];
    for (i = 0; i < N; i++) if (isl[i] >= 0) { for (k = 0; k < 6; k++) { var n2 = G.neighbour(i, k); if (n2 < 0 || isl[n2] === -1) { dSea[i] = 1; q.push(i); break; } } }
    for (qi = 0; qi < q.length; qi++) { var a2 = q[qi]; for (k = 0; k < 6; k++) { var b2 = G.neighbour(a2, k); if (b2 >= 0 && isl[b2] >= 0 && dSea[b2] < 0) { dSea[b2] = dSea[a2] + 1; q.push(b2); } } }
    // a planned lake on each big island: an inland hex and one or two neighbours, only if the island stays in one piece
    var lakesMade = 0;
    for (i = 0; i < nIs && lakesMade < 2; i++) {
      if (isSize[i] < 110) continue;
      var cand = []; for (j = 0; j < N; j++) if (isl[j] === i && dSea[j] >= 4) cand.push(j);
      if (!cand.length) continue;
      var lc = cand[Math.floor(r() * cand.length)], cells = [lc];
      for (k = 0; k < 6 && cells.length < 1 + (r() < 0.6 ? 2 : 1); k++) { var nb2 = G.neighbour(lc, (k + Math.floor(r() * 6)) % 6); if (nb2 >= 0 && isl[nb2] === i && dSea[nb2] >= 3 && cells.indexOf(nb2) < 0) cells.push(nb2); }
      cells.forEach(function (c) { isl[c] = -2 - i; lake[c] = 1; });
      if (!islandWhole(G, isl, i)) { cells.forEach(function (c) { isl[c] = i; lake[c] = 0; }); continue; }
      lakesMade++; isSize[i] -= cells.length; landCount -= cells.length;
    }
    // elevation and moisture as percentiles among land cells
    var land = []; for (i = 0; i < N; i++) if (isl[i] >= 0) land.push(i);
    var eraw = new Float32Array(N), mraw = new Float32Array(N), elev = new Float32Array(N), moist = new Float32Array(N);
    land.forEach(function (c) {
      var x = G.cx(c), y = G.cy(c);
      eraw[c] = dSea[c] * 0.55 + 2.4 * fbm(x / 46, y / 46, seed % 7919 + 3) + 0.5 * fbm(x / 15, y / 15, seed % 7919 + 9);
      var nearLake = 0; for (var d = 0; d < 6; d++) { var nb = G.neighbour(c, d); if (nb >= 0 && lake[nb]) nearLake = 1; }
      mraw[c] = fbm(x / 64, y / 64, seed % 7919 + 5) + 0.25 * nearLake + (dSea[c] === 1 ? 0.04 : 0);
    });
    rankInto(land, eraw, elev); rankInto(land, mraw, moist);
    // rivers: from a high hex downhill to the sea or a lake (visual, and they make their banks greener)
    var rivers = [], river = new Uint8Array(N), tops = land.filter(function (c) { return elev[c] > 0.8 && dSea[c] >= 3; });
    for (i = 0; i < 4 && tops.length; i++) {
      var st = tops[Math.floor(r() * tops.length)], path = [st], cur = st, guard = 0;
      if (river[st]) continue;
      while (guard++ < 60) {
        var best = -1, bv = 1e9, end = -1;
        for (k = 0; k < 6; k++) { var nb3 = G.neighbour(cur, k); if (nb3 < 0) continue; if (isl[nb3] < 0) { end = nb3; break; } var v = dSea[nb3] * 10 + eraw[nb3]; if (v < bv && path.indexOf(nb3) < 0) { bv = v; best = nb3; } }
        if (end >= 0) { path.push(end); break; }
        if (best < 0 || (dSea[best] * 10 + eraw[best]) > dSea[cur] * 10 + eraw[cur] + 2) { path = null; break; }
        path.push(best); cur = best;
      }
      if (path && path.length >= 5 && isl[path[path.length - 1]] < 0) { rivers.push(path); path.forEach(function (c, n) { if (n < path.length - 1) { river[c] = 1; moist[c] = Math.min(1, moist[c] + 0.25); } }); }
    }
    // terrain: water first, then each land hex takes the first rule that matches
    var rules = Object.keys(terrains).filter(function (id) { return !terrains[id].water && terrains[id].rule; })
      .sort(function (a, b) { return num(terrains[a].order, 10) - num(terrains[b].order, 10) || (a < b ? -1 : 1); });
    for (i = 0; i < N; i++) {
      if (lake[i]) { terrain[i] = 'lake'; continue; }
      if (isl[i] === -1) { terrain[i] = dLand[i] > 0 && dLand[i] <= 2 ? 'shallow' : 'deep'; continue; }
      var coast = dSea[i] === 1, pick = 'plains';
      for (k = 0; k < rules.length; k++) {
        var ru = terrains[rules[k]].rule;
        if (ru.elevMin != null && elev[i] < ru.elevMin) continue; if (ru.elevMax != null && elev[i] > ru.elevMax) continue;
        if (ru.moistMin != null && moist[i] < ru.moistMin) continue; if (ru.moistMax != null && moist[i] > ru.moistMax) continue;
        if (ru.coast === true && !coast) continue; if (ru.coast === false && coast) continue;
        if (river[i] && (rules[k] === 'mountain')) continue;
        pick = rules[k]; break;
      }
      terrain[i] = pick;
    }
    // regions: seeds by farthest point per island, two relaxation rounds, then a weighted flood fill (Dijkstra)
    var nReg = o.regions ? clamp(o.regions | 0, 24, 60) : clamp(Math.round(landCount / 14), 24, 60), alloc = [], tot = 0;
    for (i = 0; i < nIs; i++) { alloc.push(Math.max(1, Math.round(nReg * isSize[i] / landCount))); tot += alloc[i]; }
    while (tot > nReg) { var big = alloc.indexOf(Math.max.apply(null, alloc)); alloc[big]--; tot--; }
    while (tot < nReg) { var bi = 0; for (i = 1; i < nIs; i++) if (isSize[i] / alloc[i] > isSize[bi] / alloc[bi]) bi = i; alloc[bi]++; tot++; }
    var seeds = [];
    for (i = 0; i < nIs; i++) {
      var cells2 = land.filter(function (c) { return isl[c] === i; });
      if (!cells2.length) return null;
      var sd = [cells2[Math.floor(r() * cells2.length)]];
      while (sd.length < alloc[i]) {
        var bc = -1, bd = -1;
        cells2.forEach(function (c) { var md = 1e9; sd.forEach(function (s) { var dx = G.cx(c) - G.cx(s), dy = G.cy(c) - G.cy(s), dd = dx * dx + dy * dy; if (dd < md) md = dd; }); md *= dSea[c] > 1 ? 1 : 0.55; if (md > bd) { bd = md; bc = c; } });
        sd.push(bc);
      }
      seeds = seeds.concat(sd);
    }
    var cost = function (c) { var t = terrains[terrain[c]] || {}; return num(t.cost, 1) * (0.8 + 0.4 * hash01(c, seed)); };
    var region = null;
    for (var pass = 0; pass < 3; pass++) {
      region = flood(G, isl, seeds, cost);
      if (pass < 2) seeds = seeds.map(function (s, n) {   // move each seed to the hex nearest its region's centroid
        var mx = 0, my = 0, cnt = 0; for (var c = 0; c < N; c++) if (region[c] === n) { mx += G.cx(c); my += G.cy(c); cnt++; }
        if (!cnt) return s; mx /= cnt; my /= cnt; var b = s, bd2 = 1e18;
        for (c = 0; c < N; c++) if (region[c] === n) { var dx = G.cx(c) - mx, dy = G.cy(c) - my, dd = dx * dx + dy * dy; if (dd < bd2) { bd2 = dd; b = c; } }
        return b;
      });
    }
    var regions = [], used = {};
    for (k = 0; k < seeds.length; k++) regions.push({ i: k, id: 'r' + k, cells: [], island: isl[seeds[k]], adj: [], sea: [], counts: {} });
    for (i = 0; i < N; i++) if (region[i] >= 0) { var R0 = regions[region[i]]; R0.cells.push(i); R0.counts[terrain[i]] = (R0.counts[terrain[i]] || 0) + 1; }
    regions = regions.filter(function (g) { return g.cells.length; });
    if (regions.length !== seeds.length) return null;
    regions.forEach(function (g) {
      var mx = 0, my = 0; g.cells.forEach(function (c) { mx += G.cx(c); my += G.cy(c); }); mx /= g.cells.length; my /= g.cells.length;
      var b = g.cells[0], bd3 = 1e18; g.cells.forEach(function (c) { var dx = G.cx(c) - mx, dy = G.cy(c) - my, dd = dx * dx + dy * dy; if (dd < bd3) { bd3 = dd; b = c; } });
      g.anchor = b; g.ax = G.cx(b); g.ay = G.cy(b); g.mx = mx; g.my = my;
      var dom = 'plains', dn = -1; Object.keys(g.counts).sort(function (a, b2) { return num((terrains[a] || {}).order, 10) - num((terrains[b2] || {}).order, 10); })
        .forEach(function (t) { if (g.counts[t] > dn) { dn = g.counts[t]; dom = t; } });
      g.terrain = dom; g.defense = num((terrains[dom] || {}).defense, 1);
      g.coast = g.cells.some(function (c) { return dSea[c] === 1; });
      g.name = regionName(seed, g.i, dom, used);
      g.size = g.cells.length;
    });
    // adjacency over hex neighbours (symmetric by construction)
    var adjSet = regions.map(function () { return {}; });
    for (i = 0; i < N; i++) { var ra = region[i]; if (ra < 0) continue;
      for (k = 0; k < 6; k++) { var nb4 = G.neighbour(i, k); if (nb4 < 0) continue; var rb = region[nb4]; if (rb >= 0 && rb !== ra) { adjSet[ra][rb] = 1; adjSet[rb][ra] = 1; } } }
    // sea links: join every island group to the nearest region of the groups already joined (largest first); big groups get a second
    var comp = groupsOf(regions.length, adjSet), groups = comp.groups.slice().sort(function (a, b) { return b.length - a.length || a[0] - b[0]; });
    var links = [], joined = groups[0].slice();
    var coastCells = regions.map(function (g) { return g.cells.filter(function (c) { return dSea[c] === 1; }); });
    function bestPair(grp, avoid) {
      var best = null;
      grp.forEach(function (a) { joined.forEach(function (b) {
        if (avoid && (avoid.a === a || avoid.b === b)) return;
        coastCells[a].forEach(function (ca) { coastCells[b].forEach(function (cb) {
          var dx = G.cx(ca) - G.cx(cb), dy = G.cy(ca) - G.cy(cb), d = Math.sqrt(dx * dx + dy * dy);
          if (avoid) { var ex = G.cx(ca) - G.cx(avoid.ca), ey = G.cy(ca) - G.cy(avoid.ca); if (Math.sqrt(ex * ex + ey * ey) < 7 * G.W) return; }
          if (!best || d < best.d - 1e-9) best = { a: a, b: b, ca: ca, cb: cb, d: d };
        }); });
      }); });
      return best;
    }
    for (k = 1; k < groups.length; k++) {
      var p = bestPair(groups[k], null); if (!p) return null;
      links.push(p);
      if (groups[k].length >= 5) { var p2 = bestPair(groups[k], p); if (p2 && p2.d < p.d * 1.7 + 4 * G.W) links.push(p2); }
      joined = joined.concat(groups[k]);
    }
    links.forEach(function (l) { adjSet[l.a][l.b] = 2; adjSet[l.b][l.a] = 2; });
    regions.forEach(function (g, n) {
      g.adj = Object.keys(adjSet[n]).map(Number).sort(function (a, b) { return a - b; });
      g.sea = g.adj.filter(function (b) { return adjSet[n][b] === 2; });
    });
    var water = 0; for (i = 0; i < N; i++) if (isl[i] < 0) water++;
    var map = {
      grid: G, cols: cols, rows: rows, R: R, seed0: seed, terrain: terrain, island: isl, region: region, elev: elev, moist: moist, dSea: dSea, dLand: dLand,
      river: river, rivers: rivers, regions: regions, links: links, islands: nIs, islandSizes: isSize, land: landCount, lakes: lakesMade
    };
    var reach = groupsOf(regions.length, adjSet).groups.length === 1;
    map.ok = reach && landCount >= 300 && landCount <= 900 && regions.length >= 24 && regions.length <= 60 && nIs >= 2 && nIs <= 4 && isSize.every(function (s) { return s >= 14; });
    return map;
  }
  function rankInto(cells, raw, out) {
    var s = cells.slice().sort(function (a, b) { return raw[a] - raw[b] || a - b; }), n = Math.max(1, s.length - 1);
    s.forEach(function (c, k) { out[c] = k / n; });
  }
  function islandWhole(G, isl, id) {
    var cells = []; for (var i = 0; i < G.size; i++) if (isl[i] === id) cells.push(i);
    if (!cells.length) return true;
    var seen = {}, st = [cells[0]], n = 0; seen[cells[0]] = 1;
    while (st.length) { var c = st.pop(); n++; for (var d = 0; d < 6; d++) { var b = G.neighbour(c, d); if (b >= 0 && isl[b] === id && !seen[b]) { seen[b] = 1; st.push(b); } } }
    return n === cells.length;
  }
  function flood(G, isl, seeds, cost) {
    var N = G.size, reg = new Int16Array(N).fill(-1), dist = new Float64Array(N).fill(Infinity), h = new Heap();
    seeds.forEach(function (s, n) { dist[s] = 0; h.push(n * 1e-9, [s, n]); });
    while (h.size()) {
      var e = h.pop(), d0 = e[0], c = e[1][0], n = e[1][1];
      if (reg[c] >= 0) continue;
      reg[c] = n;
      for (var d = 0; d < 6; d++) { var b = G.neighbour(c, d); if (b < 0 || isl[b] < 0 || reg[b] >= 0) continue; var nd = d0 + cost(b); if (nd < dist[b] - 1e-12) { dist[b] = nd; h.push(nd + n * 1e-9, [b, n]); } }
    }
    return reg;
  }
  function groupsOf(n, adjSet) {
    var comp = new Int16Array(n).fill(-1), groups = [];
    for (var i = 0; i < n; i++) {
      if (comp[i] >= 0) continue;
      var g = [], st = [i]; comp[i] = groups.length;
      while (st.length) { var x = st.pop(); g.push(x); Object.keys(adjSet[x]).forEach(function (y) { y = +y; if (comp[y] < 0) { comp[y] = groups.length; st.push(y); } }); }
      groups.push(g.sort(function (a, b) { return a - b; }));
    }
    return { comp: comp, groups: groups };
  }

  /* =====================================================================================================
     Factions and rules. Invented names; muted colours chosen to read apart on the terrain and to suggest no real party or
     country. A faction entry: {id, name, color, crest ('sun' | 'wave' | 'leaf' | 'star' | 'tower' | 'moon' | custom draw)}. */
  var FACTIONS = [
    { id: 'amber', name: 'Amber Court', color: '#d6a23c', crest: 'sun' },
    { id: 'tide', name: 'Tidewardens', color: '#3d9e98', crest: 'wave' },
    { id: 'plum', name: 'Plum Concord', color: '#9a6cc0', crest: 'star' },
    { id: 'rose', name: 'Rosehold', color: '#c8607a', crest: 'leaf' },
    { id: 'moss', name: 'Mossguard', color: '#7f9a46', crest: 'tower' },
    { id: 'slate', name: 'Slate Pact', color: '#6c82b0', crest: 'moon' }
  ];
  var DEFAULTS = {
    factions: 4,         // 3-6 factions in play (the first n of the list)
    player: 0,           // index of the player's faction (it moves first every turn)
    edge: 1.2,           // defender weight in every battle round, times the region's terrain defense
    reinfMin: 3,         // reinforcements per turn: max(reinfMin, ceil(regions held / reinfDiv))
    reinfDiv: 3,
    aiAttacks: 4,        // attacks per computer turn (best odds first)
    autoAttacks: 6,      // attacks when the computer plays the player's turn (autoplay)
    turns: 30,           // turn limit: then factions rank by regions held
    startTroops: 3,      // average troops per region at the start
    maxTroops: 99,       // a region holds at most this many
    islands: 0, land: 560, regions: 0,   // map: 0 = by seed
    speed: 1,            // playback speed multiplier (0 = instant)
    follow: 'on',        // camera glides to a computer battle that is off screen
    labels: 'auto'       // region names: 'auto' (by zoom), 'on', 'off'
  };

  /* The rules state. Pure: no drawing, no clock. Every change is also an event in S.out (drained by the instance). */
  function newWar(map, factions, P, seed) {
    var nR = map.regions.length, nF = factions.length;
    var S = { map: map, F: factions, P: P, owner: new Array(nR), troops: new Array(nR), turn: 1, cur: P.player, player: P.player,
      rand: rng((seed >>> 0) * 2654435761 >>> 0 || 7), over: null, out: [], seq: 0, attacksThisTurn: 0, battles: 0, captures: 0 };
    var r = S.rand, adj = map.regions.map(function (g) { return g.adj; });
    // capitals far apart on the region graph, then each faction in turn claims the next free region next to its land
    var hop = function (a) { var d = new Array(nR).fill(1e9), q = [a]; d[a] = 0; for (var k = 0; k < q.length; k++) adj[q[k]].forEach(function (b) { if (d[b] > d[q[k]] + 1) { d[b] = d[q[k]] + 1; q.push(b); } }); return d; };
    var caps = [Math.floor(r() * nR)], hops = [hop(caps[0])];
    while (caps.length < nF) {
      var best = -1, bd = -1;
      for (var i = 0; i < nR; i++) { var md = 1e9; hops.forEach(function (h) { md = Math.min(md, h[i]); }); if (md > bd) { bd = md; best = i; } }
      caps.push(best); hops.push(hop(best));
    }
    for (i = 0; i < nR; i++) S.owner[i] = -1;
    var quota = factions.map(function (f, k) { return Math.floor(nR / nF) + (k < nR % nF ? 1 : 0); }), have = factions.map(function () { return 1; });
    caps.forEach(function (c, f) { S.owner[c] = f; });
    var left = nR - nF, guard = 0;
    while (left > 0 && guard++ < 10000) {
      for (var f = 0; f < nF && left > 0; f++) {
        if (have[f] >= quota[f]) continue;
        var pick = -1, pd = 1e9;
        for (i = 0; i < nR; i++) {
          if (S.owner[i] >= 0) continue;
          var touch = adj[i].some(function (b) { return S.owner[b] === f; }), d = hops[f][i] + (touch ? 0 : 1000);
          if (d < pd) { pd = d; pick = i; }
        }
        if (pick < 0) continue;
        S.owner[pick] = f; have[f]++; left--;
      }
    }
    for (i = 0; i < nR; i++) if (S.owner[i] < 0) S.owner[i] = i % nF;
    // troops: 2 per region, then the rest of each faction's budget one at a time on random regions of its own
    for (i = 0; i < nR; i++) S.troops[i] = 2;
    for (f = 0; f < nF; f++) {
      var mine = []; for (i = 0; i < nR; i++) if (S.owner[i] === f) mine.push(i);
      var extra = Math.max(0, Math.round(mine.length * (P.startTroops - 2)));
      for (var x = 0; x < extra && mine.length; x++) S.troops[mine[Math.floor(r() * mine.length)]]++;
    }
    S.start = { owner: S.owner.slice(), troops: S.troops.slice() };
    return S;
  }
  function emit(S, ev) { ev.seq = ++S.seq; ev.turn = ev.turn == null ? S.turn : ev.turn; S.out.push(ev); return ev; }
  function regionsOf(S, f) { var a = []; for (var i = 0; i < S.owner.length; i++) if (S.owner[i] === f) a.push(i); return a; }
  function adjacent(S, a, b) { return S.map.regions[a] && S.map.regions[a].adj.indexOf(b) >= 0; }
  function edgeOf(S, to) { return S.P.edge * num(S.map.regions[to].defense, 1); }
  function enemyAdj(S, i) { var f = S.owner[i]; return S.map.regions[i].adj.filter(function (b) { return S.owner[b] !== f; }); }
  function reinforceCount(S, f) { var n = regionsOf(S, f).length; return n ? Math.max(S.P.reinfMin, Math.ceil(n / S.P.reinfDiv)) : 0; }
  function reinforce(S, f) {
    var mine = regionsOf(S, f); if (!mine.length) return 0;
    var n = reinforceCount(S, f), front = mine.filter(function (i) { return enemyAdj(S, i).length; }), tgt = (front.length ? front : mine).slice();
    tgt.sort(function (a, b) { return S.troops[a] - S.troops[b] || a - b; });
    var add = {}, given = 0;
    for (var x = 0, tries = 0; x < n && tries < n * tgt.length + 1; tries++) {
      var i = tgt[tries % tgt.length]; if (S.troops[i] >= S.P.maxTroops) continue;
      S.troops[i]++; add[i] = (add[i] || 0) + 1; x++; given++;
    }
    var adds = Object.keys(add).map(Number).sort(function (a, b) { return a - b; }).map(function (i) { return { region: i, n: add[i], troops: S.troops[i] }; });
    emit(S, { kind: 'reinforce', faction: f, total: given, rule: n, adds: adds });
    return given;
  }
  function canAttack(S, f, from, to) {
    var R = S.map.regions;
    if (S.over || from == null || to == null || !R[from] || !R[to]) return 'no region';
    if (S.owner[from] !== f) return 'not yours';
    if (S.owner[to] === f) return 'own region';
    if (S.troops[from] < 2) return 'needs 2 troops';
    if (!adjacent(S, from, to)) return 'not adjacent';
    return null;
  }
  function battle(S, from, to) {
    var f = S.owner[from], why = canAttack(S, f, from, to);
    if (why) return null;
    var def = S.owner[to], a = S.troops[from] - 1, d = S.troops[to], a0 = a, d0 = d, edge = edgeOf(S, to), sea = S.map.regions[from].sea.indexOf(to) >= 0;
    var atkEv = emit(S, { kind: 'attack', faction: f, from: from, to: to, atk: f, def: def, a0: a0, d0: d0, edge: edge, sea: sea, terrain: S.map.regions[to].terrain });
    var n = 0;
    while (a > 0 && d > 0) {
      var lost = S.rand() < a / (a + d * edge) ? 'def' : 'atk';
      if (lost === 'def') d--; else a--;
      emit(S, { kind: 'round', faction: f, from: from, to: to, i: n++, a: a, d: d, lost: lost });
    }
    atkEv.rounds = n;
    var won = d === 0 && a > 0;
    S.troops[from] = 1;
    if (won) { S.owner[to] = f; S.troops[to] = Math.min(S.P.maxTroops, a); emit(S, { kind: 'capture', faction: f, from: from, to: to, prev: def, troops: S.troops[to], left: 1, rounds: n }); S.captures++; }
    else { S.troops[to] = d; emit(S, { kind: 'hold', faction: def, attacker: f, from: from, to: to, troops: d, left: 1, rounds: n }); }
    S.battles++; S.attacksThisTurn++;
    if (won && !regionsOf(S, def).length) emit(S, { kind: 'eliminated', faction: def, by: f });
    checkOver(S);
    return { won: won, a: a, d: d, rounds: n };
  }
  function bestAttack(S, f) {
    var best = null;
    for (var i = 0; i < S.owner.length; i++) {
      if (S.owner[i] !== f || S.troops[i] < 2) continue;
      var t = enemyAdj(S, i);
      for (var k = 0; k < t.length; k++) {
        var u = t[k], m = S.troops[i] - 1 - S.troops[u] * edgeOf(S, u);
        if (m > 0 && (!best || m > best.margin + 1e-9)) best = { from: i, to: u, margin: m };
      }
    }
    return best;
  }
  function ranking(S) {
    return S.F.map(function (fd, f) { var mine = regionsOf(S, f), tr = 0; mine.forEach(function (i) { tr += S.troops[i]; }); return { faction: f, id: fd.id, regions: mine.length, troops: tr }; })
      .sort(function (a, b) { return b.regions - a.regions || b.troops - a.troops || a.faction - b.faction; });
  }
  function checkOver(S) {
    if (S.over) return S.over;
    var mine = regionsOf(S, S.player).length, nR = S.owner.length, rank = null;
    var lead = -1; for (var f = 0; f < S.F.length; f++) if (regionsOf(S, f).length === nR) lead = f;
    if (!mine && !S.spectate) S.over = { result: 'lose', reason: 'eliminated' };   // under autoplay the war goes on without the player
    else if (mine === nR) S.over = { result: 'win', reason: 'conquest' };
    else if (lead >= 0) S.over = { result: 'lose', reason: 'conquered', winner: lead };
    else if (S.turn > S.P.turns) { rank = ranking(S); var pos = 0; rank.forEach(function (x, k) { if (x.faction === S.player) pos = k + 1; }); S.over = { result: pos === 1 ? 'win' : 'lose', reason: 'turns', place: pos }; }
    if (S.over) { S.over.ranking = rank || ranking(S); S.over.turn = Math.min(S.turn, S.P.turns); emit(S, { kind: 'end', faction: S.player, result: S.over.result, reason: S.over.reason, winner: S.over.winner == null ? (S.over.ranking || [])[0] && S.over.ranking[0].faction : S.over.winner, place: S.over.place || (S.over.result === 'win' ? 1 : 0), ranking: S.over.ranking }); }
    return S.over;
  }
  function beginTurn(S, f) {
    S.cur = f; S.attacksThisTurn = 0;
    emit(S, { kind: 'turnStart', faction: f, mine: f === S.player });
    reinforce(S, f);
  }
  function endTurn(S) {
    if (S.over) return;
    emit(S, { kind: 'turnEnd', faction: S.cur, attacks: S.attacksThisTurn });
    var nF = S.F.length, f = S.cur;
    for (var k = 1; k <= nF; k++) {
      var nf = (f + k) % nF;
      if (nf === S.player) { S.turn++; if (checkOver(S)) return; }
      if (regionsOf(S, nf).length) { beginTurn(S, nf); return; }
    }
  }
  // the computer plays faction f's turn: up to `cap` attacks, best odds first, then ends the turn
  function aiTurn(S, cap) {
    for (var n = 0; n < cap && !S.over; n++) { var b = bestAttack(S, S.cur); if (!b) break; battle(S, b.from, b.to); }
    endTurn(S);
  }

  /* =====================================================================================================
     Drawing. World px are map px (hex radius R); the camera maps them into the map area of the view. Widths of lines and
     sizes of pills and text are in screen px (divide by the zoom when drawing in world space). Nothing here reads a clock:
     every animation is a function of I.now, which only update() advances. */
  var FONT = '"Trebuchet MS", "Segoe UI", system-ui, -apple-system, sans-serif';
  var SERIF = 'Georgia, "Palatino Linotype", "Book Antiqua", serif';
  var INK = '#14110d';
  var TRUNC = { n: 0, list: [] };   // strings that did not fit even at 75% size (a layout check reads this; must stay 0)
  // word-wrapped text in a box: up to maxLines lines of maxW, shrinking the font (down to 75%) before it ever cuts a word
  function textBox(g, s, x, y, o) {
    var size = o.size || 12, lines = null, lh;
    for (var sz = size; sz >= size * 0.75 - 1e-9; sz -= 0.5) {
      g.save(); g.font = (o.weight || 700) + ' ' + sz + 'px ' + (o.font || FONT);
      var words = String(s).split(' '), cur = '', out = [], fits = true;
      words.forEach(function (w) { var t = cur ? cur + ' ' + w : w; if (g.measureText(t).width <= o.maxW || !cur) cur = t; else { out.push(cur); cur = w; } });
      if (cur) out.push(cur);
      out.forEach(function (l) { if (g.measureText(l).width > o.maxW) fits = false; });
      g.restore();
      if (fits && out.length <= (o.maxLines || 2)) { lines = out; size = sz; break; }
    }
    if (!lines) { lines = [String(s)]; }
    lh = o.lh || size * 1.32;
    var y0 = o.base === 'top' ? y : y - (lines.length - 1) * lh / 2;
    lines.forEach(function (l, k) { var oo = {}; for (var q in o) oo[q] = o[q]; oo.size = size; delete oo.base; text(g, l, x, y0 + k * lh, oo); });
    return lines.length;
  }
  function text(g, s, x, y, o) {
    o = o || {}; s = String(s);
    g.save();
    g.font = (o.weight || 700) + ' ' + (o.size || 12) + 'px ' + (o.font || FONT);
    g.textAlign = o.align || 'left'; g.textBaseline = o.base || 'middle';
    if (o.alpha != null) g.globalAlpha *= o.alpha;
    if (o.maxW && g.measureText(s).width > o.maxW) {   // shrink to fit (down to 75%); an ellipsis is the last resort and is counted
      var sz = o.size || 12, min = sz * 0.75;
      while (sz > min && g.measureText(s).width > o.maxW) { sz -= 0.5; g.font = (o.weight || 700) + ' ' + sz + 'px ' + (o.font || FONT); }
      if (g.measureText(s).width > o.maxW) { TRUNC.n++; if (TRUNC.list.length < 20 && TRUNC.list.indexOf(s) < 0) TRUNC.list.push(s); while (s.length > 3 && g.measureText(s).width > o.maxW) s = s.slice(0, -2) + '\u2026'; }
    }
    if (o.ow) { g.lineJoin = 'round'; g.miterLimit = 2; g.lineWidth = o.ow; g.strokeStyle = o.oc || 'rgba(10,8,6,0.88)'; g.strokeText(s, x, y); }
    if (o.shadow) { g.fillStyle = o.shadow; g.fillText(s, x + 0.8, y + 1.2); }
    g.fillStyle = o.color || '#f6efe0'; g.fillText(s, x, y);
    g.restore();
  }
  function measure(g, s, size, weight, font) { g.save(); g.font = (weight || 700) + ' ' + size + 'px ' + (font || FONT); var w = g.measureText(String(s)).width; g.restore(); return w; }
  function rr(g, x, y, w, h, r) { g.beginPath(); r = Math.min(r, w / 2, h / 2); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
  function hexPath(g, G, i, grow) {
    var x = G.cx(i), y = G.cy(i), k = (G.R + (grow || 0)) / G.R, c = G.corners;
    g.moveTo(x + c[0][0] * k, y + c[0][1] * k); for (var d = 1; d < 6; d++) g.lineTo(x + c[d][0] * k, y + c[d][1] * k); g.closePath();
  }
  // a panel: dark slate glass with a brass rim
  function panel(g, x, y, w, h, o) {
    o = o || {};
    g.save();
    g.shadowColor = 'rgba(0,0,0,0.45)'; g.shadowBlur = 10; g.shadowOffsetY = 3;
    rr(g, x, y, w, h, o.r || 9);
    var gr = g.createLinearGradient(0, y, 0, y + h); gr.addColorStop(0, o.top || 'rgba(40,46,58,0.94)'); gr.addColorStop(1, o.bottom || 'rgba(20,23,31,0.95)');
    g.fillStyle = gr; g.fill(); g.shadowColor = 'transparent';
    g.lineWidth = 1.4; g.strokeStyle = o.edge || 'rgba(214,180,112,0.85)'; g.stroke();
    rr(g, x + 2.5, y + 2.5, w - 5, h - 5, Math.max(2, (o.r || 9) - 2)); g.lineWidth = 1; g.strokeStyle = 'rgba(255,240,210,0.08)'; g.stroke();
    g.restore();
  }
  function button(g, b, o) {
    o = o || {};
    var on = o.on, hot = o.hot, col = o.color || '#c99a45';
    g.save();
    rr(g, b.x, b.y, b.w, b.h, 8);
    var gr = g.createLinearGradient(0, b.y, 0, b.y + b.h);
    if (o.dis) { gr.addColorStop(0, '#3a3c44'); gr.addColorStop(1, '#25262d'); }
    else { gr.addColorStop(0, shade(col, hot ? 0.28 : 0.12)); gr.addColorStop(0.55, col); gr.addColorStop(1, shade(col, -0.35)); }
    g.fillStyle = gr; g.fill();
    g.lineWidth = 1.4; g.strokeStyle = o.dis ? 'rgba(150,150,160,0.5)' : on ? '#fff2c8' : 'rgba(30,20,8,0.9)'; g.stroke();
    if (!o.dis) { g.beginPath(); g.moveTo(b.x + 8, b.y + 1.8); g.lineTo(b.x + b.w - 8, b.y + 1.8); g.strokeStyle = 'rgba(255,255,255,0.35)'; g.lineWidth = 1; g.stroke(); }
    g.restore();
    text(g, o.label, b.x + b.w / 2, b.y + b.h / 2 + 0.5, { size: o.size || 13, weight: 800, align: 'center', maxW: b.w - 12, color: o.dis ? '#9a9aa4' : '#fffaf0', ow: o.dis ? 0 : 3, oc: 'rgba(40,24,8,0.75)' });
    if (o.key) text(g, o.key, b.x + b.w - 6, b.y + 7, { size: 8.5, weight: 800, align: 'right', color: o.dis ? '#8a8a92' : 'rgba(255,245,220,0.85)' });
  }

  /* ---------- faction crests (a small emblem in a disc) ---------- */
  function crest(g, fd, x, y, r, o) {
    o = o || {};
    g.save();
    var col = fd.color || '#888';
    var gr = g.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
    gr.addColorStop(0, shade(col, 0.35)); gr.addColorStop(0.7, col); gr.addColorStop(1, shade(col, -0.35));
    g.beginPath(); g.arc(x, y, r, 0, TAU); g.fillStyle = o.dead ? '#4a4a50' : gr; g.fill();
    g.lineWidth = Math.max(1, r * 0.16); g.strokeStyle = 'rgba(20,14,8,0.9)'; g.stroke();
    g.beginPath(); g.arc(x, y, r * 0.78, 0, TAU); g.lineWidth = Math.max(0.6, r * 0.07); g.strokeStyle = 'rgba(255,246,220,0.45)'; g.stroke();
    g.fillStyle = 'rgba(255,250,236,0.95)'; g.strokeStyle = 'rgba(255,250,236,0.95)'; g.lineWidth = Math.max(0.8, r * 0.14); g.lineCap = 'round';
    var s = r * 0.5, k;
    if (typeof fd.drawCrest === 'function') { try { fd.drawCrest(g, x, y, r); } catch (e) { warn('drawCrest', e); } }
    else if (fd.crest === 'sun') { g.beginPath(); g.arc(x, y, s * 0.55, 0, TAU); g.fill(); for (k = 0; k < 8; k++) { var a = k * TAU / 8; g.beginPath(); g.moveTo(x + Math.cos(a) * s * 0.8, y + Math.sin(a) * s * 0.8); g.lineTo(x + Math.cos(a) * s * 1.15, y + Math.sin(a) * s * 1.15); g.stroke(); } }
    else if (fd.crest === 'wave') { for (k = 0; k < 2; k++) { g.beginPath(); var yy = y - s * 0.3 + k * s * 0.65; g.moveTo(x - s, yy); g.quadraticCurveTo(x - s * 0.5, yy - s * 0.5, x, yy); g.quadraticCurveTo(x + s * 0.5, yy + s * 0.5, x + s, yy); g.stroke(); } }
    else if (fd.crest === 'star') { g.beginPath(); for (k = 0; k < 10; k++) { var a2 = -Math.PI / 2 + k * Math.PI / 5, q = k % 2 ? s * 0.45 : s * 1.05; if (k) g.lineTo(x + Math.cos(a2) * q, y + Math.sin(a2) * q); else g.moveTo(x + Math.cos(a2) * q, y + Math.sin(a2) * q); } g.closePath(); g.fill(); }
    else if (fd.crest === 'leaf') { g.beginPath(); g.moveTo(x - s * 0.9, y + s * 0.6); g.quadraticCurveTo(x - s * 0.8, y - s * 0.9, x + s * 0.9, y - s * 0.8); g.quadraticCurveTo(x + s * 0.7, y + s * 0.8, x - s * 0.9, y + s * 0.6); g.fill(); g.strokeStyle = shade(col, -0.2); g.lineWidth = Math.max(0.6, r * 0.08); g.beginPath(); g.moveTo(x - s * 0.7, y + s * 0.45); g.lineTo(x + s * 0.6, y - s * 0.55); g.stroke(); }
    else if (fd.crest === 'tower') { g.fillRect(x - s * 0.55, y - s * 0.4, s * 1.1, s * 1.3); for (k = 0; k < 3; k++) g.fillRect(x - s * 0.55 + k * s * 0.42, y - s * 0.8, s * 0.26, s * 0.42); g.fillStyle = shade(col, -0.3); g.fillRect(x - s * 0.15, y + s * 0.35, s * 0.3, s * 0.55); }
    else if (fd.crest === 'moon') { g.beginPath(); g.arc(x, y, s * 0.85, 0, TAU); g.fill(); g.globalCompositeOperation = 'destination-out'; g.beginPath(); g.arc(x + s * 0.42, y - s * 0.22, s * 0.72, 0, TAU); g.fill(); g.globalCompositeOperation = 'source-over'; }
    else { g.beginPath(); g.arc(x, y, s * 0.5, 0, TAU); g.fill(); }
    g.restore();
  }

  /* ---------- terrain: one hex, drawn in world px (used for the cache and for close zoom) ---------- */
  function drawCell(g, I, i) {
    var M = I.map, G = M.grid, T = I.T, t = M.terrain[i], d = T[t] || T.plains, x = G.cx(i), y = G.cy(i), R = G.R, h = hash01(i, M.seed0);
    if (d.water) {
      if (t === 'deep') return;   // the sea itself is the background
      var wc = t === 'lake' ? d.color : M.dLand[i] <= 1 ? '#3b90ad' : d.color;
      g.beginPath(); hexPath(g, G, i, 0.55); g.fillStyle = mix(wc, h > 0.5 ? '#ffffff' : '#0a2030', 0.03 + 0.03 * h); g.fill();
      if (t === 'lake') { g.beginPath(); hexPath(g, G, i, -2.4); g.strokeStyle = 'rgba(200,236,250,0.35)'; g.lineWidth = 1; g.stroke(); }
      return;
    }
    var base = d.color || '#c7c07c', e = M.elev[i] || 0;
    var col = shade(base, (e - 0.5) * 0.16 + (h - 0.5) * 0.06);
    g.beginPath(); hexPath(g, G, i, 0.55); g.fillStyle = col; g.fill();
    // relief bevel: light on the upper-left edges, shade on the lower-right ones
    var c = G.corners, ins = 0.8 / R, k0 = 1 - ins;
    g.lineWidth = 1.3; g.lineCap = 'round';
    for (var e2 = 0; e2 < 6; e2++) {
      var a = c[e2], b = c[(e2 + 1) % 6];
      g.beginPath(); g.moveTo(x + a[0] * k0, y + a[1] * k0); g.lineTo(x + b[0] * k0, y + b[1] * k0);
      g.strokeStyle = e2 >= 3 ? 'rgba(255,248,225,' + (0.16 + e * 0.12) + ')' : 'rgba(30,22,10,' + (0.14 + e * 0.12) + ')'; g.stroke();
    }
    var info = { cell: i, seed: M.seed0, terrain: t, elev: e, hash: h };
    if (typeof d.draw === 'function') { try { g.save(); d.draw(g, x, y, R, info); g.restore(); } catch (ex) { warn('terrain draw ' + t, ex); } return; }
    glyph(g, d.glyph || t, x, y, R, h, e, i, M.seed0);
  }
  function glyph(g, kind, x, y, R, h, e, i, seed) {
    var h2 = hash01(i, seed + 17), h3 = hash01(i, seed + 29);
    g.save(); g.lineCap = 'round'; g.lineJoin = 'round';
    if (kind === 'forest') {
      var n = 3, pts = [[-0.38, 0.12], [0.3, 0.2], [-0.02, -0.28], [0.36, -0.3], [-0.42, -0.36]];
      for (var k = 0; k < n + (h > 0.6 ? 1 : 0); k++) {
        var px = x + (pts[k][0] + (h2 - 0.5) * 0.12) * R, py = y + (pts[k][1] + (h3 - 0.5) * 0.1) * R, s = R * (0.27 + 0.05 * ((k + h * 3) % 2));
        g.fillStyle = 'rgba(16,30,10,0.35)'; g.beginPath(); g.ellipse(px + s * 0.25, py + s * 0.85, s * 0.8, s * 0.32, 0, 0, TAU); g.fill();
        if ((k + Math.floor(h * 4)) % 3 === 0) {   // a conifer
          g.fillStyle = '#5a3c22'; g.fillRect(px - s * 0.1, py + s * 0.3, s * 0.2, s * 0.5);
          g.beginPath(); g.moveTo(px, py - s * 1.15); g.lineTo(px + s * 0.72, py + s * 0.45); g.lineTo(px - s * 0.72, py + s * 0.45); g.closePath(); g.fillStyle = '#2f5a2c'; g.fill();
          g.beginPath(); g.moveTo(px, py - s * 1.15); g.lineTo(px - s * 0.72, py + s * 0.45); g.lineTo(px - s * 0.05, py + s * 0.45); g.closePath(); g.fillStyle = '#4b7d3c'; g.fill();
          g.strokeStyle = 'rgba(12,24,8,0.7)'; g.lineWidth = 0.7; g.beginPath(); g.moveTo(px, py - s * 1.15); g.lineTo(px + s * 0.72, py + s * 0.45); g.lineTo(px - s * 0.72, py + s * 0.45); g.closePath(); g.stroke();
        } else {                                   // a broadleaf
          g.fillStyle = '#5a3c22'; g.fillRect(px - s * 0.1, py + s * 0.2, s * 0.2, s * 0.6);
          g.beginPath(); g.arc(px, py - s * 0.1, s * 0.72, 0, TAU); g.fillStyle = '#356a2e'; g.fill();
          g.beginPath(); g.arc(px - s * 0.22, py - s * 0.32, s * 0.42, 0, TAU); g.fillStyle = '#5c9445'; g.fill();
          g.beginPath(); g.arc(px - s * 0.3, py - s * 0.42, s * 0.16, 0, TAU); g.fillStyle = 'rgba(200,230,140,0.55)'; g.fill();
          g.beginPath(); g.arc(px, py - s * 0.1, s * 0.72, 0, TAU); g.strokeStyle = 'rgba(12,24,8,0.7)'; g.lineWidth = 0.7; g.stroke();
        }
      }
    } else if (kind === 'mountain') {
      var peaks = h > 0.45 ? [[-0.3, 0.15, 0.7], [0.22, 0.05, 0.95]] : [[0, 0.1, 1]];
      peaks.forEach(function (p) {
        var bx = x + p[0] * R, by = y + (p[1] + 0.38) * R, w = R * 0.62 * p[2], ht = R * 0.95 * p[2], tx = bx + (h2 - 0.5) * R * 0.12, ty = by - ht;
        g.fillStyle = 'rgba(20,14,8,0.3)'; g.beginPath(); g.ellipse(bx + w * 0.2, by + 1, w * 1.05, R * 0.14, 0, 0, TAU); g.fill();
        g.beginPath(); g.moveTo(bx - w, by); g.lineTo(tx, ty); g.lineTo(bx + w, by); g.closePath(); g.fillStyle = '#6e655b'; g.fill();
        g.beginPath(); g.moveTo(bx - w, by); g.lineTo(tx, ty); g.lineTo(tx + w * 0.12, by); g.closePath(); g.fillStyle = '#a89e90'; g.fill();
        if (e > 0.9 || p[2] > 0.9) { g.beginPath(); g.moveTo(tx - w * 0.36, ty + ht * 0.36); g.lineTo(tx, ty); g.lineTo(tx + w * 0.36, ty + ht * 0.36); g.lineTo(tx + w * 0.12, ty + ht * 0.3); g.lineTo(tx - w * 0.05, ty + ht * 0.42); g.lineTo(tx - w * 0.2, ty + ht * 0.3); g.closePath(); g.fillStyle = '#f4f2ec'; g.fill(); }
        g.beginPath(); g.moveTo(bx - w, by); g.lineTo(tx, ty); g.lineTo(bx + w, by); g.strokeStyle = 'rgba(28,20,14,0.85)'; g.lineWidth = 0.9; g.stroke();
      });
    } else if (kind === 'hills') {
      g.strokeStyle = 'rgba(70,90,30,0.45)'; g.lineWidth = 0.7;
      for (var ht = 0; ht < 2; ht++) { var hx = x + (hash01(i * 3 + ht, seed + 15) - 0.5) * R, hy = y + R * 0.45; g.beginPath(); g.moveTo(hx - 1.2, hy); g.lineTo(hx - 0.4, hy - 2); g.moveTo(hx + 0.6, hy); g.lineTo(hx + 0.6, hy - 2.2); g.stroke(); }
      [[-0.32, 0.2, 0.85], [0.28, 0.02, 0.7], [0.05, -0.32, 0.55]].forEach(function (p, k) {
        if (k === 2 && h < 0.5) return;
        var bx = x + p[0] * R, by = y + (p[1] + 0.25) * R, w = R * 0.45 * p[2];
        g.beginPath(); g.moveTo(bx - w, by); g.quadraticCurveTo(bx - w * 0.2, by - w * 1.25, bx + w, by); g.closePath(); g.fillStyle = '#9a8150'; g.fill();
        g.beginPath(); g.moveTo(bx - w, by); g.quadraticCurveTo(bx - w * 0.5, by - w * 1.1, bx - w * 0.05, by - w * 0.55); g.quadraticCurveTo(bx - w * 0.3, by - w * 0.2, bx - w * 0.2, by); g.closePath(); g.fillStyle = 'rgba(255,236,190,0.35)'; g.fill();
        g.beginPath(); g.moveTo(bx - w, by); g.quadraticCurveTo(bx - w * 0.2, by - w * 1.25, bx + w, by); g.strokeStyle = 'rgba(50,36,16,0.8)'; g.lineWidth = 0.9; g.stroke();
      });
    } else if (kind === 'grass') {
      g.strokeStyle = 'rgba(50,90,30,0.55)'; g.lineWidth = 0.8;
      for (var t2 = 0; t2 < 4; t2++) { var gx = x + (hash01(i * 3 + t2, seed + 5) - 0.5) * R * 1.1, gy = y + (hash01(i * 3 + t2, seed + 6) - 0.5) * R * 0.9; g.beginPath(); g.moveTo(gx - 1.6, gy); g.lineTo(gx - 0.6, gy - 2.6); g.moveTo(gx, gy); g.lineTo(gx + 0.2, gy - 3.2); g.moveTo(gx + 1.6, gy); g.lineTo(gx + 1.1, gy - 2.4); g.stroke(); }
    } else if (kind === 'plains') {
      // ploughed strips (alternating light and dark) and a few wheat tufts
      var ang = (h - 0.5) * 0.5;
      g.save(); g.translate(x, y); g.rotate(ang);
      for (var f = -2; f <= 2; f++) { g.strokeStyle = f % 2 ? 'rgba(120,96,36,0.26)' : 'rgba(255,240,170,0.22)'; g.lineWidth = R * 0.13; g.beginPath(); g.moveTo(-R * 0.55, f * R * 0.2); g.lineTo(R * 0.55, f * R * 0.2); g.stroke(); }
      g.restore();
      g.strokeStyle = 'rgba(150,120,40,0.6)'; g.lineWidth = 0.7;
      for (var wq = 0; wq < 2; wq++) { var wx = x + (hash01(i * 7 + wq, seed + 11) - 0.5) * R * 0.9, wy = y + (hash01(i * 7 + wq, seed + 12) - 0.5) * R * 0.7; g.beginPath(); g.moveTo(wx, wy + 1.6); g.lineTo(wx, wy - 1.8); g.moveTo(wx - 1.1, wy - 0.6); g.lineTo(wx, wy - 1.8); g.lineTo(wx + 1.1, wy - 0.6); g.stroke(); }
    } else if (kind === 'beach') {
      g.fillStyle = 'rgba(150,120,70,0.4)'; for (var b = 0; b < 8; b++) { g.beginPath(); g.arc(x + (hash01(i * 9 + b, seed + 8) - 0.5) * R * 1.2, y + (hash01(i * 9 + b, seed + 9) - 0.5) * R, 0.55 + 0.4 * hash01(b, i), 0, TAU); g.fill(); }
      g.strokeStyle = 'rgba(255,250,230,0.5)'; g.lineWidth = 0.7; g.beginPath(); g.arc(x - R * 0.15, y + R * 0.1, R * 0.5, 0.2, 1.3); g.stroke();
      if (h > 0.6) { g.fillStyle = '#f3e9d6'; g.beginPath(); g.arc(x + R * 0.25, y - R * 0.2, 1.1, 0, TAU); g.fill(); g.strokeStyle = 'rgba(120,90,50,0.6)'; g.lineWidth = 0.4; g.stroke(); }
    }
    g.restore();
  }
  // coast foam, shore line and rivers over the cells
  function drawShores(g, I, cells) {
    var M = I.map, G = M.grid, c = G.corners, isLand = function (j) { return j >= 0 && M.island[j] >= 0; };
    g.save(); g.lineCap = 'round';
    var p1 = [];
    cells.forEach(function (i) {
      if (!isLand(i)) return;
      var x = G.cx(i), y = G.cy(i);
      for (var d = 0; d < 6; d++) {
        var j = G.neighbour(i, d); if (isLand(j)) continue;
        var a = c[d], b = c[(d + 1) % 6], nx = (a[0] + b[0]) / 2 / G.R, ny = (a[1] + b[1]) / 2 / G.R;
        p1.push([x + a[0], y + a[1], x + b[0], y + b[1], nx, ny]);
      }
    });
    // wet sand line, then two foam lines offset into the water
    g.strokeStyle = 'rgba(70,56,30,0.55)'; g.lineWidth = 1.2; g.beginPath(); p1.forEach(function (s) { g.moveTo(s[0] - s[4] * 0.6, s[1] - s[5] * 0.6); g.lineTo(s[2] - s[4] * 0.6, s[3] - s[5] * 0.6); }); g.stroke();
    g.strokeStyle = 'rgba(236,250,255,0.85)'; g.lineWidth = 1.5; g.beginPath(); p1.forEach(function (s) { g.moveTo(s[0] + s[4] * 0.9, s[1] + s[5] * 0.9); g.lineTo(s[2] + s[4] * 0.9, s[3] + s[5] * 0.9); }); g.stroke();
    g.strokeStyle = 'rgba(220,244,255,0.35)'; g.lineWidth = 1.1; g.setLineDash([3, 2.5]); g.beginPath(); p1.forEach(function (s) { g.moveTo(s[0] + s[4] * 3.4, s[1] + s[5] * 3.4); g.lineTo(s[2] + s[4] * 3.4, s[3] + s[5] * 3.4); }); g.stroke(); g.setLineDash([]);
    // rivers: smooth curves through the hex centres, widening downstream
    M.rivers.forEach(function (rv) {
      var pts = rv.map(function (j) { return [G.cx(j), G.cy(j)]; }), last = pts[pts.length - 1], prev = pts[pts.length - 2];
      pts[pts.length - 1] = [prev[0] + (last[0] - prev[0]) * 0.54, prev[1] + (last[1] - prev[1]) * 0.54];
      for (var pass = 0; pass < 2; pass++) {
        for (var k = 1; k < pts.length; k++) {
          var w = 1.2 + 2.2 * k / pts.length;
          g.beginPath();
          var m0 = k === 1 ? pts[0] : [(pts[k - 2][0] + pts[k - 1][0]) / 2, (pts[k - 2][1] + pts[k - 1][1]) / 2], m1 = [(pts[k - 1][0] + pts[k][0]) / 2, (pts[k - 1][1] + pts[k][1]) / 2];
          if (k === pts.length - 1) m1 = pts[k];
          g.moveTo(m0[0], m0[1]); g.quadraticCurveTo(pts[k - 1][0], pts[k - 1][1], m1[0], m1[1]);
          g.strokeStyle = pass ? '#5fb0d4' : 'rgba(46,70,40,0.75)'; g.lineWidth = pass ? w : w + 1.8; g.stroke();
          if (pass) { g.strokeStyle = 'rgba(210,240,255,0.45)'; g.lineWidth = Math.max(0.5, w * 0.3); g.stroke(); }
        }
      }
      var mth = pts[pts.length - 1], mg = g.createRadialGradient(mth[0], mth[1], 0, mth[0], mth[1], 6); mg.addColorStop(0, 'rgba(95,176,212,0.85)'); mg.addColorStop(1, 'rgba(95,176,212,0)');
      g.fillStyle = mg; g.beginPath(); g.arc(mth[0], mth[1], 6, 0, TAU); g.fill();
    });
    g.restore();
  }
  function buildCache(I) {
    var M = I.map, G = M.grid;
    if (typeof document === 'undefined') return null;
    var CS = I.cacheScale, cv = document.createElement('canvas');
    cv.width = Math.ceil(G.worldW * CS); cv.height = Math.ceil(G.worldH * CS);
    var g = cv.getContext('2d'); g.setTransform(CS, 0, 0, CS, 0, 0);
    var all = []; for (var i = 0; i < G.size; i++) all.push(i);
    paintTerrain(g, I, all);
    return cv;
  }
  function paintTerrain(g, I, cells) {
    var M = I.map;
    cells.forEach(function (i) { if (M.terrain[i] !== 'deep' && (I.T[M.terrain[i]] || {}).water) drawCell(g, I, i); });
    cells.forEach(function (i) { if (M.island[i] >= 0) drawCell(g, I, i); });
    drawShores(g, I, cells);
  }

  /* ---------- region outlines (built once per map) ---------- */
  function buildOutlines(I) {
    var M = I.map, G = M.grid, c = G.corners, nR = M.regions.length;
    I.edges = [];     // [regionA, regionB (-1 = water), x0, y0, x1, y1]
    I.fills = [];
    if (typeof Path2D === 'undefined') return;
    M.regions.forEach(function (rg) {
      var p = new Path2D();
      rg.cells.forEach(function (i) { var x = G.cx(i), y = G.cy(i), k = (G.R + 0.5) / G.R; p.moveTo(x + c[0][0] * k, y + c[0][1] * k); for (var d = 1; d < 6; d++) p.lineTo(x + c[d][0] * k, y + c[d][1] * k); p.closePath(); });
      I.fills.push(p);
    });
    for (var i = 0; i < G.size; i++) {
      var a = M.region[i]; if (a < 0) continue;
      var x = G.cx(i), y = G.cy(i);
      for (var d = 0; d < 6; d++) {
        var j = G.neighbour(i, d), b = j >= 0 ? M.region[j] : -1;
        if (b === a || (b >= 0 && b < a)) continue;     // each shared edge once
        I.edges.push([a, b, x + c[d][0], y + c[d][1], x + c[(d + 1) % 6][0], y + c[(d + 1) % 6][1]]);
      }
    }
    I.regionEdges = M.regions.map(function () { return []; });
    I.edges.forEach(function (e, k) { I.regionEdges[e[0]].push(k); if (e[1] >= 0) I.regionEdges[e[1]].push(k); });
    void nR;
  }

  /* ---------- the scene ---------- */
  function drawSceneImpl(g, I) {
    var v = I.view, M = I.map, G = M.grid, z = I.cam.z, now = I.now;
    g.save();
    g.beginPath(); g.rect(v.x, v.y, v.w, v.h); g.clip();
    // the open sea
    var sg = g.createLinearGradient(v.x, v.y, v.x + v.w * 0.3, v.y + v.h);
    sg.addColorStop(0, '#20506f'); sg.addColorStop(1, '#173d58'); g.fillStyle = sg; g.fillRect(v.x, v.y, v.w, v.h);
    var tr = g.getTransform ? g.getTransform() : { a: 1 }, dev = Math.abs(tr.a || 1) * z;
    var o = I.w2s(0, 0);
    g.save(); g.translate(o.x, o.y); g.scale(z, z);
    // sea texture: long soft swell lines (world space, slow drift)
    g.strokeStyle = 'rgba(160,210,235,0.07)'; g.lineWidth = 1.2 / z * 1.4;
    for (var k = 0; k < 26; k++) {
      var wy = (k + 0.5) * G.worldH / 26, ph = now / 2600 + k * 1.7;
      g.beginPath(); for (var wx = -40; wx <= G.worldW + 40; wx += 20) { var yy = wy + Math.sin(wx / 46 + ph) * 3 + Math.sin(wx / 17 + k) * 1.2; if (wx === -40) g.moveTo(wx, yy); else g.lineTo(wx, yy); } g.stroke();
    }
    // terrain: cached bitmap, or cells drawn directly when zoomed in beyond the cache resolution
    var vis = I.visibleCells();
    if (dev > I.cacheScale * 1.3 || !I.cache) { paintTerrain(g, I, vis); }
    else g.drawImage(I.cache, 0, 0, G.worldW, G.worldH);
    // glints on the deep water near the coast (animated from I.now)
    for (k = 0; k < I.glints.length; k++) {
      var gi = I.glints[k], ga = 0.5 + 0.5 * Math.sin(now / 700 + gi[2] * 9);
      if (ga < 0.55) continue;
      g.strokeStyle = 'rgba(220,245,255,' + ((ga - 0.55) * 0.9).toFixed(3) + ')'; g.lineWidth = 1 / Math.max(0.6, z) * 1.2;
      g.beginPath(); g.moveTo(gi[0] - 3, gi[1]); g.quadraticCurveTo(gi[0], gi[1] - 2, gi[0] + 3, gi[1]); g.stroke();
    }
    // faction tint and inner glow along faction borders
    var V = I.V, nR = M.regions.length, i;
    if (I.fills.length) {
      for (i = 0; i < nR; i++) {
        var fo = V.owner[i], fd = I.F[fo]; if (!fd) continue;
        var rc = I.recolor[i], a = 0.3;
        if (rc && now - rc.t0 < rc.dur) {
          var u = ease((now - rc.t0) / rc.dur), pf = I.F[rc.from];
          if (pf) { g.globalAlpha = a * (1 - u); g.fillStyle = pf.color; g.fill(I.fills[i]); }
          g.globalAlpha = a * u; g.fillStyle = fd.color; g.fill(I.fills[i]);
        } else { g.globalAlpha = a; g.fillStyle = fd.color; g.fill(I.fills[i]); }
      }
      g.globalAlpha = 1;
      // inner glow band: each region strokes its outer edges (other faction or water) clipped to itself
      for (i = 0; i < nR; i++) {
        var f1 = I.F[V.owner[i]]; if (!f1) continue;
        g.save(); g.clip(I.fills[i]);
        g.beginPath();
        I.regionEdges[i].forEach(function (k2) { var e = I.edges[k2], other = e[0] === i ? e[1] : e[0]; if (other >= 0 && V.owner[other] === V.owner[i]) return; g.moveTo(e[2], e[3]); g.lineTo(e[4], e[5]); });
        g.strokeStyle = rgba(f1.color, 0.55); g.lineWidth = 7 / z; g.lineCap = 'round'; g.stroke();
        g.strokeStyle = rgba(shade(f1.color, 0.25), 0.8); g.lineWidth = 2.2 / z; g.stroke();
        g.restore();
      }
      // borders: thin dashed between regions of one faction, thick dark between factions
      g.lineCap = 'round';
      g.beginPath();
      I.edges.forEach(function (e) { if (e[1] >= 0 && V.owner[e[0]] === V.owner[e[1]]) { g.moveTo(e[2], e[3]); g.lineTo(e[4], e[5]); } });
      g.strokeStyle = 'rgba(30,22,12,0.42)'; g.lineWidth = 1.1 / z; g.setLineDash([2.4 / z, 2.2 / z]); g.stroke(); g.setLineDash([]);
      g.beginPath();
      I.edges.forEach(function (e) { if (e[1] >= 0 && V.owner[e[0]] !== V.owner[e[1]]) { g.moveTo(e[2], e[3]); g.lineTo(e[4], e[5]); } });
      g.strokeStyle = 'rgba(18,12,8,0.92)'; g.lineWidth = 2.6 / z; g.stroke();
      g.strokeStyle = 'rgba(255,240,210,0.22)'; g.lineWidth = 0.8 / z; g.stroke();
    }
    // highlight: capture flashes, valid targets, hover, selection
    I.flashes.forEach(function (fl) {
      var u = (now - fl.t0) / fl.dur; if (u < 0 || u > 1 || !I.fills[fl.region]) return;
      g.globalAlpha = (1 - u) * 0.55; g.fillStyle = fl.color || '#ffffff'; g.fill(I.fills[fl.region]); g.globalAlpha = 1;
    });
    var pulse = 0.5 + 0.5 * Math.sin(now / 180);
    if (I.sel != null && I.canAct()) {
      M.regions[I.sel].adj.forEach(function (b) {
        if (V.owner[b] === V.owner[I.sel]) return;
        g.globalAlpha = 0.14 + 0.14 * pulse; g.fillStyle = '#ff3b2f'; g.fill(I.fills[b]); g.globalAlpha = 1;
        outline(g, I, b, 'rgba(255,90,70,' + (0.65 + 0.35 * pulse).toFixed(3) + ')', 2.4 / z, [5 / z, 3.5 / z], -now / 60 / z);
      });
    }
    if (I.hover != null && I.hover !== I.sel) outline(g, I, I.hover, 'rgba(255,250,230,0.75)', 2 / z);
    if (I.cursor != null && I.keyboard && I.cursor !== I.sel) outline(g, I, I.cursor, 'rgba(255,255,255,' + (0.6 + 0.4 * pulse).toFixed(3) + ')', 2.2 / z, [4 / z, 3 / z], now / 80 / z);
    if (I.sel != null) { outline(g, I, I.sel, 'rgba(255,226,120,0.35)', 7 / z); outline(g, I, I.sel, '#ffe27a', 2.6 / z); }
    g.restore();
    // sea links (screen px widths)
    drawLinks(g, I);
    // attack arcs, impacts, pills, labels, floats
    drawArcs(g, I, false);
    drawPills(g, I);
    drawArcs(g, I, true);
    drawFloats(g, I);
    // vignette
    var vg = g.createRadialGradient(v.x + v.w / 2, v.y + v.h / 2, Math.min(v.w, v.h) * 0.45, v.x + v.w / 2, v.y + v.h / 2, Math.max(v.w, v.h) * 0.75);
    vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(4,10,18,0.38)'); g.fillStyle = vg; g.fillRect(v.x, v.y, v.w, v.h);
    g.restore();
    void dev;
  }
  function outline(g, I, r, color, lw, dash, off) {
    g.save(); g.beginPath();
    I.regionEdges[r].forEach(function (k) { var e = I.edges[k]; if (e[1] === e[0]) return; g.moveTo(e[2], e[3]); g.lineTo(e[4], e[5]); });
    g.strokeStyle = color; g.lineWidth = lw; g.lineCap = 'round'; if (dash) { g.setLineDash(dash); g.lineDashOffset = off || 0; } g.stroke(); g.restore();
  }
  function linkCurve(I, l) {
    var G = I.map.grid, a = I.w2s(G.cx(l.ca), G.cy(l.ca)), b = I.w2s(G.cx(l.cb), G.cy(l.cb)), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, dx = b.x - a.x, dy = b.y - a.y, d = Math.sqrt(dx * dx + dy * dy) || 1;
    var bend = 0.18 * d * (hash01(l.a * 61 + l.b, 3) > 0.5 ? 1 : -1);
    return { a: a, b: b, c: { x: mx - dy / d * bend, y: my + dx / d * bend } };
  }
  function drawLinks(g, I) {
    var V = I.V, now = I.now;
    I.map.links.forEach(function (l) {
      var q = linkCurve(I, l), hot = V.owner[l.a] !== V.owner[l.b], used = I.arcs.some(function (A) { return (A.from === l.a && A.to === l.b) || (A.from === l.b && A.to === l.a); });
      g.save(); g.lineCap = 'round'; if (used) g.globalAlpha = 0.35;
      g.beginPath(); g.moveTo(q.a.x, q.a.y); g.quadraticCurveTo(q.c.x, q.c.y, q.b.x, q.b.y);
      g.strokeStyle = 'rgba(8,20,30,0.55)'; g.lineWidth = 4.2; g.stroke();
      g.setLineDash([7, 5]); g.lineDashOffset = -now / 90;
      g.strokeStyle = hot ? 'rgba(255,232,180,0.95)' : 'rgba(225,240,250,0.8)'; g.lineWidth = 2; g.stroke(); g.setLineDash([]);
      [q.a, q.b].forEach(function (p) { g.beginPath(); g.arc(p.x, p.y, 3.4, 0, TAU); g.fillStyle = '#f4ead2'; g.fill(); g.lineWidth = 1.3; g.strokeStyle = 'rgba(20,14,8,0.9)'; g.stroke(); });
      // a small boat glyph at the middle
      var bx = 0.25 * q.a.x + 0.5 * q.c.x + 0.25 * q.b.x, by = 0.25 * q.a.y + 0.5 * q.c.y + 0.25 * q.b.y + Math.sin(now / 500 + l.a) * 1.2;
      g.beginPath(); g.moveTo(bx - 6, by); g.lineTo(bx + 6, by); g.lineTo(bx + 4, by + 3.2); g.lineTo(bx - 4, by + 3.2); g.closePath(); g.fillStyle = '#7a5532'; g.fill(); g.strokeStyle = 'rgba(20,12,6,0.9)'; g.lineWidth = 1; g.stroke();
      g.beginPath(); g.moveTo(bx, by - 0.5); g.lineTo(bx, by - 9); g.lineTo(bx + 5, by - 2); g.closePath(); g.fillStyle = '#f2ead8'; g.fill(); g.stroke();
      g.restore();
    });
  }
  // quadratic arc between two screen points, bulging upward
  function arcPts(a, b) {
    var dx = b.x - a.x, dy = b.y - a.y, d = Math.sqrt(dx * dx + dy * dy) || 1, ux = dx / d, uy = dy / d, nx = uy, ny = -ux;
    if (ny > 0 || (Math.abs(ny) < 0.2 && nx < 0)) { nx = -nx; ny = -ny; }          // bulge upward, or to the right on a vertical line
    var h = clamp(0.3 * d + 8, 22, 90), s0 = d > 50 ? 12 : 0, s1 = d > 50 ? 15 : 0;
    var A = { x: a.x + ux * s0, y: a.y + uy * s0 }, Bp = { x: b.x - ux * s1, y: b.y - uy * s1 };
    return { a: A, b: Bp, c: { x: (A.x + Bp.x) / 2 + nx * h, y: (A.y + Bp.y) / 2 + ny * h }, d: d };
  }
  function qAt(q, u) { var m = 1 - u; return { x: m * m * q.a.x + 2 * m * u * q.c.x + u * u * q.b.x, y: m * m * q.a.y + 2 * m * u * q.c.y + u * u * q.b.y }; }
  function drawArcs(g, I, top) {
    var now = I.now;
    I.arcs.forEach(function (A) {
      var fd = I.F[A.faction] || { color: '#fff' }, a = I.pillPos(A.from), b = I.pillPos(A.to), q = arcPts(a, b);
      var grow = easeOut((now - A.t0) / Math.max(1, A.grow)), fade = A.tEnd != null ? 1 - clamp((now - A.tEnd) / 380, 0, 1) : 1;
      if (fade <= 0) return;
      if (!top) {
        g.save(); g.globalAlpha = fade; g.lineCap = 'round';
        var n = 28, end = Math.max(1, Math.round(n * grow));
        var path = function () { g.beginPath(); for (var k = 0; k <= end; k++) { var p = qAt(q, k / n); if (k) g.lineTo(p.x, p.y); else g.moveTo(p.x, p.y); } };
        path(); g.strokeStyle = 'rgba(10,6,4,0.55)'; g.lineWidth = 7; g.stroke();
        path(); g.strokeStyle = shade(fd.color, -0.15); g.lineWidth = 4.6; g.stroke();
        path(); g.setLineDash([9, 7]); g.lineDashOffset = -now / 22; g.strokeStyle = 'rgba(255,248,226,0.95)'; g.lineWidth = 2; g.stroke(); g.setLineDash([]);
        // arrow head at the leading end
        var tip = qAt(q, end / n), pre = qAt(q, Math.max(0, end / n - 0.04)), ang = Math.atan2(tip.y - pre.y, tip.x - pre.x);
        g.save(); g.translate(tip.x, tip.y); g.rotate(ang);
        g.beginPath(); g.moveTo(5, 0); g.lineTo(-7, -6.5); g.lineTo(-4, 0); g.lineTo(-7, 6.5); g.closePath(); g.fillStyle = shade(fd.color, 0.3); g.fill(); g.lineWidth = 1.6; g.strokeStyle = INK; g.stroke();
        g.restore();
        g.restore();
      } else {
        // the travelling marker: a small banner disc riding the arc, then planted on the target while rounds are fought
        var u = grow, p = qAt(q, Math.min(1, u * 0.98 + 0.02)), clash = A.rounds > 0 && grow >= 1;
        g.save(); g.globalAlpha = fade;
        if (!clash && u < 0.85) { g.beginPath(); g.arc(p.x, p.y, 9, 0, TAU); g.fillStyle = 'rgba(10,6,4,0.5)'; g.fill(); crest(g, fd, p.x, p.y, 7.5); }
        else if (clash && A.tEnd == null) {   // crossed blades over the target while the battle runs
          var sw = Math.sin(now / 70) * 0.25;
          g.save(); g.translate(b.x, b.y - 21); g.beginPath(); g.arc(0, -3, 10, 0, TAU); g.fillStyle = rgba(shade(fd.color, -0.4), 0.85); g.fill(); g.lineWidth = 1.2; g.strokeStyle = shade(fd.color, 0.4); g.stroke();
          [-1, 1].forEach(function (s) { g.save(); g.rotate(s * (0.7 + sw)); g.fillStyle = '#e8e6e0'; g.strokeStyle = INK; g.lineWidth = 1.1; g.beginPath(); g.moveTo(-1.4, -9); g.lineTo(0, -12); g.lineTo(1.4, -9); g.lineTo(1.4, 4); g.lineTo(-1.4, 4); g.closePath(); g.fill(); g.stroke(); g.fillStyle = '#b8862e'; g.fillRect(-4, 4, 8, 2); g.strokeRect(-4, 4, 8, 2); g.fillRect(-1, 6, 2, 4); g.restore(); });
          g.restore();
        }
        g.restore();
      }
    });
    if (!top) {   // impact: a ring around the pill that lost a troop and sparks flying out (under the pills: the count stays clear)
      I.sparks.forEach(function (sp) {
        var u = (now - sp.t0) / sp.dur; if (u < 0 || u > 1) return;
        var p = I.pillPos(sp.region), col = sp.color, z = pillSize(I.V.troops[sp.region], I.compact), rx = z.w * I.pillScale / 2 + 3, ry = z.h * I.pillScale / 2 + 3;
        g.save(); g.globalAlpha = 1 - u;
        g.beginPath(); g.ellipse(p.x, p.y, rx + u * 12, ry + u * 9, 0, 0, TAU); g.strokeStyle = col; g.lineWidth = 2.6 * (1 - u) + 0.6; g.stroke();
        for (var k = 0; k < 8; k++) { var an = k * TAU / 8 + sp.seed, r0 = 1 + u * 0.5, r1 = r0 + 0.35 * (1 - u); g.beginPath(); g.moveTo(p.x + Math.cos(an) * rx * r0, p.y + Math.sin(an) * ry * r0); g.lineTo(p.x + Math.cos(an) * rx * r1, p.y + Math.sin(an) * ry * r1); g.strokeStyle = '#fff3c8'; g.lineWidth = 1.6; g.stroke(); }
        g.restore();
      });
      return;
    }
    // capture rings
    I.rings.forEach(function (rg) {
      var u = (now - rg.t0) / rg.dur; if (u < 0 || u > 1) return;
      var p = I.pillPos(rg.region);
      g.save(); g.globalAlpha = (1 - u) * 0.9; g.beginPath(); g.arc(p.x, p.y, 12 + easeOut(u) * 22, 0, TAU); g.strokeStyle = '#fffbe8'; g.lineWidth = 3 * (1 - u) + 0.6; g.stroke();
      g.beginPath(); g.arc(p.x, p.y, 8 + easeOut(u) * 16, 0, TAU); g.strokeStyle = rg.color; g.lineWidth = 2.5 * (1 - u) + 0.5; g.stroke(); g.restore();
    });
  }
  function pillSize(n, compact) { var s = String(n); return compact ? { w: 9 + s.length * 7, h: 16 } : { w: 22 + s.length * 7.2, h: 18 }; }
  function drawPills(g, I) {
    var M = I.map, V = I.V, now = I.now, sc = I.pillScale;
    // names first (under the pills), then pills
    var nameSize = 11 * sc;
    M.regions.forEach(function (rg, i) {
      var la = I.labelA[i]; if (la <= 0.02) return;
      var p = I.pillPos(i);
      text(g, rg.name, p.x, p.y + 17 * sc, { size: nameSize, weight: 700, align: 'center', color: '#fff8e8', ow: 3.2, oc: 'rgba(16,12,8,0.85)', alpha: la, font: SERIF });
    });
    M.regions.forEach(function (rg, i) {
      var p = I.pillPos(i), fd = I.F[V.owner[i]] || { color: '#777' }, n = V.troops[i], sz = pillSize(n, I.compact), w = sz.w * sc, h = sz.h * sc;
      var pt = I.pop[i], s = 1;
      if (pt != null && now - pt < 260) s = 1 + 0.22 * Math.sin(clamp((now - pt) / 260, 0, 1) * Math.PI);
      var x = p.x - w / 2 * s, y = p.y - h / 2 * s, ww = w * s, hh = h * s;
      if (x > I.view.x + I.view.w + 40 || x + ww < I.view.x - 40 || y > I.view.y + I.view.h + 40 || y + hh < I.view.y - 40) return;
      g.save();
      g.shadowColor = 'rgba(0,0,0,0.45)'; g.shadowBlur = 4; g.shadowOffsetY = 1.5;
      rr(g, x, y, ww, hh, hh / 2);
      var gr = g.createLinearGradient(0, y, 0, y + hh); gr.addColorStop(0, shade(fd.color, 0.22)); gr.addColorStop(1, shade(fd.color, -0.3));
      g.fillStyle = gr; g.fill(); g.shadowColor = 'transparent';
      g.lineWidth = 1.5; g.strokeStyle = i === I.sel ? '#fff2a8' : 'rgba(16,10,6,0.95)'; g.stroke();
      g.restore();
      if (!I.compact) crest(g, fd, x + hh / 2, y + hh / 2, hh / 2 - 1.2);
      text(g, n, I.compact ? x + ww / 2 : x + hh + (ww - hh) / 2 - 1, y + hh / 2 + 0.5, { size: 12.5 * sc * s, weight: 900, align: 'center', color: '#ffffff', ow: 2.6, oc: 'rgba(20,12,6,0.85)' });
    });
  }
  function drawFloats(g, I) {
    var now = I.now;
    I.floats.forEach(function (f) {
      var u = (now - f.t0) / f.dur; if (u < 0 || u > 1) return;
      var p0 = I.pillPos(f.region), mr = I.layout().map, p = { x: p0.x + (f.ox || 0), y: p0.y }, a = u < 0.15 ? u / 0.15 : u > 0.75 ? (1 - u) / 0.25 : 1, y = p0.y + (f.oy == null ? -24 : f.oy) - easeOut(u) * 18;
      var s = String(f.text), w = measure(g, s, 12, 900) + 14;
      p.x = clamp(p.x, mr.x + w / 2 + 4, mr.x + mr.w - w / 2 - 4); y = Math.max(y, mr.y + 12);
      g.save(); g.globalAlpha = a;
      rr(g, p.x - w / 2, y - 9, w, 18, 9); g.fillStyle = f.bg || 'rgba(44,92,40,0.95)'; g.fill(); g.lineWidth = 1.4; g.strokeStyle = f.edge || '#d9f7a8'; g.stroke();
      g.restore();
      text(g, s, p.x, y + 0.5, { size: 12, weight: 900, align: 'center', color: f.color || '#f4ffe0', ow: 2.4, alpha: a });
    });
  }

  /* =====================================================================================================
     The instance: map + rules + display state + playback queue + camera + input + UI. */
  var BASE_MS = { turnStart: 950, reinforce: 820, attack: 520, capture: 640, hold: 480, eliminated: 1100, turnEnd: 160, end: 500 };
  function create(opt) {
    opt = opt || {};
    var P = {}, k;
    for (k in DEFAULTS) P[k] = DEFAULTS[k];
    var po = opt.params || {};
    for (k in po) if (po[k] != null && po[k] !== '') P[k] = typeof DEFAULTS[k] === 'number' ? num(po[k], DEFAULTS[k]) : po[k];
    P.factions = clamp(Math.round(P.factions), 3, 6); P.edge = clamp(P.edge, 0.5, 3); P.turns = clamp(Math.round(P.turns), 1, 999);
    P.reinfMin = clamp(Math.round(P.reinfMin), 0, 50); P.reinfDiv = clamp(P.reinfDiv, 1, 20); P.aiAttacks = clamp(Math.round(P.aiAttacks), 0, 50);
    P.autoSpeed = num(po.autoSpeed, 2.6); P.ui = clamp(num(po.ui, 1), 0.6, 2);
    var SK = null; try { SK = root.GameDNA_Skin && opt.skin != null && opt.skin !== false ? root.GameDNA_Skin.resolve(opt.skin) : null; } catch (e) { SK = null; }
    var I = {
      opt: opt, P: P, SK: SK, T: {}, F: [], map: null, S: null, V: null, now: 0, Q: [], show: null, hook: opt.playback || null,
      cam: { x: 0, y: 0, z: 1, tx: 0, ty: 0, tz: 1, fit: 1 }, view: { x: 0, y: 0, w: 640, h: 360 },
      arcs: [], floats: [], flashes: [], sparks: [], rings: [], recolor: {}, pop: {}, labelA: [], banner: null, toast: null,
      sel: null, hover: null, cursor: null, keyboard: false, msg: null, auto: !!opt.auto, ended: null, ptrs: {}, pinch: null,
      cache: null, cacheScale: 3, fills: [], edges: [], regionEdges: [], glints: [], uiScale: P.ui, pillScale: P.ui, skipping: false, lastDrag: -1e9,
      hot: null, counts: { shown: 0, skipped: 0 }
    };
    var allTerr = {}; for (k in TERRAINS) allTerr[k] = TERRAINS[k];
    var extraT = opt.terrains || {}; for (k in extraT) if (extraT[k]) allTerr[k] = extraT[k];
    I.T = allTerr;
    function setView(v) { v = v || {}; I.view = { x: num(v.x, 0), y: num(v.y, 0), w: Math.max(120, num(v.w, 640)), h: Math.max(90, num(v.h, 360)) }; }
    setView(opt.view);
    function factionList() {
      var list = (opt.factions && opt.factions.length ? opt.factions : FACTIONS).slice();
      return list.slice(0, Math.max(3, Math.min(list.length, opt.factions && opt.factions.length ? list.length : P.factions)));
    }

    /* ---------- layout (a pure function of the view) ---------- */
    function layout() {
      var v = I.view, u = I.uiScale, L = { wide: v.w >= 620 };
      if (L.wide) {
        var PW = Math.round(Math.min(210, Math.max(170, v.w * 0.2)) * u), px = v.x + v.w - PW - 10, nF = I.F.length;
        L.panel = { x: px, y: v.y + 10, w: PW, h: Math.round((34 + nF * 36 + 6) * u) };
        L.endBtn = { x: px, y: v.y + v.h - 10 - Math.round(42 * u), w: PW, h: Math.round(42 * u) };
        L.skipBtn = { x: px, y: L.endBtn.y - Math.round(34 * u) - 8, w: PW, h: Math.round(34 * u) };
        L.card = { x: px, y: L.panel.y + L.panel.h + 8, w: PW, h: Math.round(112 * u) };
        var nT = landTerrains().length, LH = Math.round((28 + nT * 19) * u);
        L.legend = { x: px, y: L.skipBtn.y - 8 - LH, w: PW, h: LH };
        if (L.legend.y < L.card.y + L.card.h + 8) L.legend = null;
        if (L.card.y + L.card.h > L.skipBtn.y - 8) L.card.h = Math.max(0, L.skipBtn.y - 8 - L.card.y);
        L.map = { x: v.x, y: v.y, w: px - 10 - v.x, h: v.h };
        L.help = { x: v.x + 10, y: v.y + v.h - 10 - Math.round(24 * u), w: Math.max(80, L.map.w - 20 - Math.round(76 * u)), h: Math.round(24 * u) };
        L.zoomIn = { x: L.map.x + L.map.w - Math.round(34 * u), y: L.help.y - 2 - Math.round(64 * u), w: Math.round(30 * u), h: Math.round(30 * u) };
        L.zoomOut = { x: L.zoomIn.x, y: L.zoomIn.y + L.zoomIn.h + 4, w: L.zoomIn.w, h: L.zoomIn.h };
        L.zoomIn.x = L.help.x + L.help.w + 8; L.zoomOut.x = L.zoomIn.x + L.zoomIn.w + 6; L.zoomIn.y = L.zoomOut.y = L.help.y - 3;
      } else {
        var th = Math.round(48 * u), bh = Math.round(58 * u);
        L.top = { x: v.x + 6, y: v.y + 6, w: v.w - 12, h: th };
        L.bottom = { x: v.x + 6, y: v.y + v.h - 6 - bh, w: v.w - 12, h: bh };
        L.endBtn = { x: L.bottom.x + L.bottom.w - Math.round(100 * u) - 6, y: L.bottom.y + 8, w: Math.round(100 * u), h: bh - 16 };
        L.skipBtn = { x: L.endBtn.x - Math.round(62 * u) - 6, y: L.endBtn.y, w: Math.round(62 * u), h: L.endBtn.h };
        L.help = { x: L.bottom.x + 8, y: L.bottom.y + 6, w: L.skipBtn.x - L.bottom.x - 14, h: bh - 12 };
        L.card = { x: v.x + 6, y: L.bottom.y - Math.round(70 * u) - 6, w: v.w - 12, h: Math.round(70 * u) };
        L.map = { x: v.x, y: L.top.y + L.top.h, w: v.w, h: L.bottom.y - (L.top.y + L.top.h) };
        L.zoomIn = L.zoomOut = null;   // phones zoom with two fingers
      }
      L.banner = { w: Math.min(Math.round(380 * u), L.map.w - 20), h: Math.round(54 * u) };
      L.banner.x = L.map.x + (L.map.w - L.banner.w) / 2; L.banner.y = L.map.y + (L.wide ? 12 : 8);
      return L;
    }
    I.layout = layout;
    function landTerrains() { return Object.keys(I.T).filter(function (id) { return !I.T[id].water; }).sort(function (a, b) { return num(I.T[b].defense, 1) - num(I.T[a].defense, 1) || num(I.T[a].order, 10) - num(I.T[b].order, 10); }); }
    function drawLegend(g, lg) {
      var u = I.uiScale, ids = landTerrains();
      panel(g, lg.x, lg.y, lg.w, lg.h);
      text(g, 'TERRAIN', lg.x + 12, lg.y + 14 * u, { size: 10.5 * u, weight: 800, color: '#c8b98e' });
      text(g, 'defender edge', lg.x + lg.w - 12, lg.y + 14 * u, { size: 10 * u, weight: 700, align: 'right', color: '#9d968a' });
      ids.forEach(function (id, n) {
        var d = I.T[id], y = lg.y + (34 + n * 19) * u, x = lg.x + 22 * u, R = 8 * u;
        g.save(); g.beginPath(); for (var k = 0; k < 6; k++) { var a = (60 * k - 30) * Math.PI / 180; g.lineTo(x + Math.cos(a) * R, y + Math.sin(a) * R); } g.closePath();
        g.fillStyle = d.color || '#999'; g.fill(); g.lineWidth = 1; g.strokeStyle = 'rgba(10,8,6,0.8)'; g.stroke(); g.clip();
        if (typeof d.draw === 'function') { try { d.draw(g, x, y, R, { cell: n, seed: 1, terrain: id, elev: 0.6, hash: 0.7 }); } catch (e) { warn('terrain draw ' + id, e); } }
        else glyph(g, d.glyph || id, x, y, R, 0.7, 0.6, n, 1);
        g.restore();
        text(g, d.name || id, lg.x + 38 * u, y, { size: 11.5 * u, weight: 700, color: '#efe6d2', maxW: lg.w - 38 * u - 54 * u });
        text(g, 'x' + (P.edge * num(d.defense, 1)).toFixed(2), lg.x + lg.w - 12, y, { size: 11.5 * u, weight: 800, align: 'right', color: num(d.defense, 1) > 1 ? '#ffd58a' : '#d8d0bc' });
      });
    }

    /* ---------- camera ---------- */
    function fitZoom() { var L = layout(), B = I.bbox; return Math.min(L.map.w / (B.x1 - B.x0), L.map.h / (B.y1 - B.y0)) * 0.97; }
    I.w2s = function (wx, wy) { var m = layout().map; return { x: m.x + m.w / 2 + (wx - I.cam.x) * I.cam.z, y: m.y + m.h / 2 + (wy - I.cam.y) * I.cam.z }; };
    I.s2w = function (sx, sy) { var m = layout().map; return { x: (sx - m.x - m.w / 2) / I.cam.z + I.cam.x, y: (sy - m.y - m.h / 2) / I.cam.z + I.cam.y }; };
    function zMax() { return I.cam.fit * 3.5; }
    function zMin() { return I.cam.fit * (layout().wide ? 0.8 : 1); }   // phones: never smaller than the whole land
    // keep the view on the land: when the view is smaller than the land box it stays inside it, else it is centred on it
    function clampCam(c) {
      var B = I.bbox, m = layout().map, z = c.z || 1, hw = m.w / 2 / z, hh = m.h / 2 / z;
      c.x = B.x1 - B.x0 > 2 * hw ? clamp(c.x, B.x0 + hw, B.x1 - hw) : (B.x0 + B.x1) / 2;
      c.y = B.y1 - B.y0 > 2 * hh ? clamp(c.y, B.y0 + hh, B.y1 - hh) : (B.y0 + B.y1) / 2;
    }
    function zoomTo(z, sx, sy, instant) {
      var c = I.cam; z = clamp(z, zMin(), zMax());
      var m = layout().map; if (sx == null) { sx = m.x + m.w / 2; sy = m.y + m.h / 2; }
      var w = I.s2w(sx, sy);
      c.tz = z; c.tx = w.x - (sx - m.x - m.w / 2) / z; c.ty = w.y - (sy - m.y - m.h / 2) / z;
      var t = { x: c.tx, y: c.ty, z: z }; clampCam(t); c.tx = t.x; c.ty = t.y;
      if (instant) { c.z = c.tz; c.x = c.tx; c.y = c.ty; }
    }
    function resetCamera() {
      var B = I.bbox, f = fitZoom(), L = layout(), z = f, x = (B.x0 + B.x1) / 2, y = (B.y0 + B.y1) / 2;
      if (!L.wide) {   // phones: closer than the whole map, centred on the player's land (pan and pinch for the rest)
        z = Math.max(f, Math.min(f * 2.6, L.map.h / (B.y1 - B.y0) * 0.98));
        var n = 0, mx = 0, my = 0; I.S.owner.forEach(function (o, i) { if (o === I.S.player) { mx += I.map.regions[i].ax; my += I.map.regions[i].ay; n++; } });
        if (n) { x = mx / n; y = my / n; }
      }
      I.cam = { x: x, y: y, z: z, tx: x, ty: y, tz: z, fit: f }; clampCam(I.cam); I.cam.tx = I.cam.x; I.cam.ty = I.cam.y;
    }
    // keep a world point inside the map area (glide); used for computer battles off screen
    function keepVisible(wx, wy, pad) {
      var m = layout().map, p = I.w2s(wx, wy), c = I.cam; pad = pad || 70;
      var dx = p.x < m.x + pad ? p.x - (m.x + pad) : p.x > m.x + m.w - pad ? p.x - (m.x + m.w - pad) : 0;
      var dy = p.y < m.y + pad ? p.y - (m.y + pad) : p.y > m.y + m.h - pad ? p.y - (m.y + m.h - pad) : 0;
      if (dx || dy) { c.tx = c.x + dx / c.z; c.ty = c.y + dy / c.z; var t = { x: c.tx, y: c.ty, z: c.tz }; clampCam(t); c.tx = t.x; c.ty = t.y; }
    }
    I.pillPos = function (i) { var g = I.map.regions[i]; return g ? I.w2s(g.ax, g.ay) : { x: -999, y: -999 }; };
    I.visibleCells = function () {
      var G = I.map.grid, m = layout().map, a = I.s2w(m.x, m.y), b = I.s2w(m.x + m.w, m.y + m.h), out = [];
      var r0 = Math.max(0, Math.floor((a.y - G.oy) / G.H) - 1), r1 = Math.min(G.rows - 1, Math.ceil((b.y - G.oy) / G.H) + 1);
      var c0 = Math.max(0, Math.floor((a.x - G.ox) / G.W) - 1), c1 = Math.min(G.cols - 1, Math.ceil((b.x - G.ox) / G.W) + 1);
      for (var r = r0; r <= r1; r++) for (var c = c0; c <= c1; c++) out.push(r * G.cols + c);
      return out;
    };
    I.canAct = function () { return !!(I.S && !I.S.over && !I.auto && I.S.cur === I.S.player && !I.Q.length && !I.show && I.ended == null); };

    /* ---------- start a war ---------- */
    function start(o) {
      o = o || {};
      var seed = (num(o.seed, opt.seed == null ? 1 : opt.seed) >>> 0) || 1;
      I.F = factionList();
      I.map = o.map || generate({ seed: seed, islands: P.islands, land: P.land, regions: P.regions, cols: o.cols, rows: o.rows }, I.T);
      I.S = newWar(I.map, I.F, P, seed); I.S.spectate = I.auto;
      I.V = { owner: I.S.owner.slice(), troops: I.S.troops.slice(), turn: 1, cur: P.player };
      I.Q = []; I.show = null; I.arcs = []; I.floats = []; I.flashes = []; I.sparks = []; I.rings = []; I.recolor = {}; I.pop = {}; I.banner = null; I.toast = null;
      I.sel = null; I.hover = null; I.cursor = null; I.msg = null; I.ended = null; I.ptrs = {}; I.pinch = null; I.now = 0;
      I.labelA = I.map.regions.map(function () { return 0; });
      I.cache = null; buildOutlines(I);
      var GG = I.map.grid, bx0 = 1e9, by0 = 1e9, bx1 = -1e9, by1 = -1e9;
      for (var c0 = 0; c0 < GG.size; c0++) if (I.map.island[c0] !== -1) { bx0 = Math.min(bx0, GG.cx(c0)); bx1 = Math.max(bx1, GG.cx(c0)); by0 = Math.min(by0, GG.cy(c0)); by1 = Math.max(by1, GG.cy(c0)); }
      I.bbox = { x0: Math.max(0, bx0 - 3 * GG.R), y0: Math.max(0, by0 - 3 * GG.R), x1: Math.min(GG.worldW, bx1 + 3 * GG.R), y1: Math.min(GG.worldH, by1 + 3 * GG.R) };
      I.glints = []; var G = I.map.grid;
      for (var i = 0; i < G.size; i++) if (I.map.terrain[i] === 'deep' && I.map.dLand[i] >= 3 && I.map.dLand[i] <= 6 && hash01(i, I.map.seed0 + 41) < 0.14) I.glints.push([G.cx(i) + (hash01(i, 3) - 0.5) * 8, G.cy(i), hash01(i, 4)]);
      resetCamera();
      beginTurn(I.S, I.S.player);
      drain();
      updateLabels(0);
      return api;
    }
    // move rules events into the display queue (onEvent fires here, at rules time)
    function drain() {
      var out = I.S.out; I.S.out = [];
      out.forEach(function (ev) { I.Q.push(ev); safe(opt.onEvent, [ev, api], 'onEvent'); });
    }

    /* ---------- playback ---------- */
    function speedNow() { return I.auto ? P.speed * P.autoSpeed : P.speed; }
    function baseDur(ev) {
      var mine = ev.faction === I.S.player && !I.auto;
      if (ev.kind === 'round') return clamp((mine ? 700 : 1000) / Math.max(1, I.curRounds || 1), 36, 150);
      var b = BASE_MS[ev.kind]; if (b == null) b = 200;
      if (mine && (ev.kind === 'attack' || ev.kind === 'capture' || ev.kind === 'hold')) b *= 0.8;
      return b;
    }
    function durOf(ev) {
      var base = baseDur(ev), sp = speedNow();
      if (I.skipping) return 0;
      if (I.hook && typeof I.hook.duration === 'function') { var d = safe(I.hook.duration, [ev, base], 'playback.duration'); if (d != null && !isNaN(+d)) return Math.max(0, +d); }
      return sp > 0 ? base / sp : 0;
    }
    function paused() { return !!(I.hook && typeof I.hook.paused === 'function' && safe(I.hook.paused, [], 'playback.paused')); }
    // a floating tag starts beside its region's pill where it touches no other pill: above, below, then left or right
    function placeFloat(f) {
      var sc = I.pillScale, p = I.pillPos(f.region), w = String(f.text).length * 7.4 + 16, h = 18, rise = 18;
      var rects = uiRectsList(true).concat(I.map.regions.map(function (g, i) { var q = I.pillPos(i), z = pillSize(I.V.troops[i], I.compact); return { x: q.x - z.w * sc / 2 - 3, y: q.y - z.h * sc / 2 - 3, w: z.w * sc + 6, h: z.h * sc + 6 }; }));
      var ph = pillSize(I.V.troops[f.region], I.compact), pw = ph.w * sc;
      var cand = [[0, -(h / 2 + ph.h * sc / 2 + 4)], [0, h / 2 + ph.h * sc / 2 + 4 + rise], [-(pw / 2 + w / 2 + 6), 0], [pw / 2 + w / 2 + 6, 0]];
      f.ox = cand[0][0]; f.oy = cand[0][1];
      for (var k = 0; k < cand.length; k++) {
        var r = { x: p.x + cand[k][0] - w / 2, y: p.y + cand[k][1] - h / 2 - rise, w: w, h: h + rise }, hit = false;
        for (var j = 0; j < rects.length && !hit; j++) { var q = rects[j]; if (r.x < q.x + q.w && r.x + r.w > q.x && r.y < q.y + q.h && r.y + r.h > q.y) hit = true; }
        if (!hit) { f.ox = cand[k][0]; f.oy = cand[k][1]; break; }
      }
      return f;
    }
    function startShow(ev) {
      var V = I.V, now = I.now, dur = durOf(ev), fx = dur > 0, fd = I.F[ev.faction] || {};
      I.show = { ev: ev, t0: now, dur: dur };
      var follow = P.follow !== 'off' && fx && (ev.faction !== I.S.player || I.auto) && now - I.lastDrag > 2500;
      if (ev.kind === 'turnStart') {
        V.turn = ev.turn; V.cur = ev.faction; I.arcs = [];
        if (fx) I.banner = { ev: ev, t0: now, dur: Math.max(900, dur + 450), reinf: reinforceCount(I.S, ev.faction) };
      } else if (ev.kind === 'reinforce') {
        ev.adds.forEach(function (a, n) { V.troops[a.region] = a.troops; if (fx) { I.pop[a.region] = now + n * 45; I.floats.push(placeFloat({ region: a.region, text: '+' + a.n, t0: now + n * 45, dur: 1150 })); } });
        if (I.banner && I.banner.ev.faction === ev.faction) I.banner.reinf = ev.total;
      } else if (ev.kind === 'attack') {
        I.curRounds = ev.rounds || 1; V.troops[ev.from] = ev.a0 + 1;
        I.arcs = I.arcs.filter(function (A) { return A.tEnd == null || now - A.tEnd < 380; });
        if (fx) I.arcs.push({ from: ev.from, to: ev.to, faction: ev.faction, t0: now, grow: Math.max(1, dur), rounds: 0, seq: ev.seq });
        if (follow) { var ra = I.map.regions[ev.from], rb = I.map.regions[ev.to]; keepVisible(ra.ax, ra.ay); keepVisible(rb.ax, rb.ay); }
      } else if (ev.kind === 'round') {
        V.troops[ev.from] = ev.a + 1; if (ev.d > 0) V.troops[ev.to] = ev.d;
        var loser = ev.lost === 'def' ? ev.to : ev.from, before = ev.lost === 'def' ? ev.d + 1 : ev.a + 2, after = before - 1;
        if (fx) { I.pop[loser] = now; I.sparks.push({ region: loser, t0: now, dur: 360, color: ev.lost === 'def' ? '#ffd27a' : '#ff8a7a', seed: ev.i * 0.7 }); }
        var A = I.arcs[I.arcs.length - 1]; if (A && A.seq < ev.seq) A.rounds++;
        var pp = I.pillPos(loser);
        safe(opt.onHit, [{ kind: 'round', target: 'r' + loser, region: loser, side: ev.lost, amount: 1, hpBefore: before, hpAfter: after, from: 'r' + ev.from, to: 'r' + ev.to, attacker: ev.faction, round: ev.i, x: pp.x, y: pp.y, seq: ev.seq }, api], 'onHit');
      } else if (ev.kind === 'capture' || ev.kind === 'hold') {
        var cap = ev.kind === 'capture';
        if (cap) { I.recolor[ev.to] = { from: V.owner[ev.to], t0: now, dur: fx ? Math.max(300, dur * 0.8) : 0 }; V.owner[ev.to] = ev.faction; }
        V.troops[ev.to] = ev.troops; V.troops[ev.from] = 1;
        if (fx) {
          I.pop[ev.to] = now; I.pop[ev.from] = now;
          if (cap) { I.flashes.push({ region: ev.to, t0: now, dur: Math.max(380, dur), color: '#fffbe6' }); I.rings.push({ region: ev.to, t0: now, dur: Math.max(420, dur), color: fd.color }); }
          var ff = I.F[ev.faction] || fd;
          I.floats.push(placeFloat({ region: ev.to, text: cap ? 'Captured' : 'Held', t0: now, dur: Math.max(900, dur + 400), bg: rgba(shade(ff.color || '#777', -0.35), 0.96), edge: shade(ff.color || '#999', 0.45), color: '#fffaf0' }));
        }
        I.arcs.forEach(function (A2) { if (A2.tEnd == null) A2.tEnd = now + (fx ? dur * 0.5 : 0); });
        I.lastBattle = { from: ev.from, to: ev.to, faction: cap ? ev.faction : ev.attacker, def: cap ? ev.prev : ev.faction, won: cap, troops: ev.troops, turn: ev.turn, rounds: ev.rounds };
      } else if (ev.kind === 'eliminated') {
        if (fx) I.toast = { text: (I.F[ev.faction] || {}).name + ' has been driven from the isles', t0: now, dur: Math.max(1400, dur + 700), color: (I.F[ev.faction] || {}).color };
      } else if (ev.kind === 'turnEnd') {
        I.arcs = I.arcs.filter(function (A3) { return A3.tEnd != null && now - A3.tEnd < 380; });
      }
      I.counts.shown++;
      safe(opt.onShow, [ev, api], 'onShow');
    }
    function finishShow() {
      var ev = I.show.ev; I.show = null;
      safe(opt.onShown, [ev, api], 'onShown');
      if (ev.kind === 'end') { I.ended = ev; I.endT = I.now; I.sel = null; safe(opt.onEnd, [ev.result, { reason: ev.reason, place: ev.place, ranking: ev.ranking, turn: ev.turn, player: I.F[I.S.player].id }, api], 'onEnd'); }
    }
    function pump() {
      for (var guard = 0; guard < 20000; guard++) {
        if (!I.show) { if (I.Q.length && (I.skipping || !paused())) startShow(I.Q.shift()); else break; }
        if (I.show && I.now - I.show.t0 >= I.show.dur) finishShow(); else break;
      }
    }
    function skip(toMine) {
      if (!I.S) return 0;
      var n = 0; I.skipping = true;
      if (I.show) { finishShow(); n++; }
      while (I.Q.length) { var ev = I.Q[0]; if (toMine && ev.kind === 'turnStart' && ev.faction === I.S.player) break; startShow(I.Q.shift()); finishShow(); n++; }
      I.skipping = false; I.counts.skipped += n;
      if (n) { I.arcs = []; I.sparks = []; I.rings = []; I.flashes = []; I.floats = I.floats.filter(function (f) { return I.now - f.t0 < 0; }); }
      return n;
    }

    /* ---------- update: the only place time moves ---------- */
    function updateLabels(dt) {
      var M = I.map, z = I.cam.z, sc = I.pillScale, placed = [], pills = [], order = M.regions.map(function (g, i) { return i; }).sort(function (a, b) { return M.regions[b].size - M.regions[a].size || a - b; });
      M.regions.forEach(function (g, i) { var p = I.pillPos(i), s = pillSize(I.V.troops[i], I.compact); pills.push({ x: p.x - s.w * sc / 2 - 2, y: p.y - s.h * sc / 2 - 2, w: s.w * sc + 4, h: s.h * sc + 4 }); });
      var hit = function (r, list, skip) { for (var k = 0; k < list.length; k++) { if (k === skip) continue; var q = list[k]; if (r.x < q.x + q.w && r.x + r.w > q.x && r.y < q.y + q.h && r.y + r.h > q.y) return true; } return false; };
      var ui = uiRectsList(true), show = {};
      order.forEach(function (i) {
        var g = M.regions[i], rs = Math.sqrt(g.size) * M.grid.R * 0.9 * z, want = P.labels === 'on' || (P.labels !== 'off' && rs > 34 * I.uiScale);
        if (!want) return;
        var p = I.pillPos(i), w = g.name.length * 7.2 * sc + 18, r = { x: p.x - w / 2, y: p.y + 17 * sc - 8, w: w, h: 16 }, mr = layout().map;
        if (r.x < mr.x + 2 || r.x + r.w > mr.x + mr.w - 2 || r.y + r.h > mr.y + mr.h) return;
        if (hit(r, placed, -1) || hit(r, pills, i) || hit(r, ui, -1)) return;
        placed.push(r); show[i] = 1;
      });
      var kf = dt > 0 ? Math.min(1, dt / 140) : 1;
      I.labelA = M.regions.map(function (g, i) { var a = I.labelA[i] || 0, t = show[i] ? 1 : 0; return dt > 0 ? a + (t - a) * kf : t; });
    }
    function update(dt) {
      if (!I.S) return;
      dt = num(dt, STEP); if (!(dt > 0)) return;
      I.now += dt;
      var c = I.cam, kk = 1 - Math.exp(-dt / 140);
      c.x += (c.tx - c.x) * kk; c.y += (c.ty - c.y) * kk; c.z += (c.tz - c.z) * kk;
      I.compact = I.cam.z * I.map.grid.R < 7.5;
      I.pillScale = P.ui * clamp(0.92 + 0.3 * (I.cam.z / I.cam.fit - 1), 0.85, layout().wide ? 1.45 : 1.08);   // phones start close: keep pills compact
      pump();
      // computer turns resolve when the screen has caught up: under autoplay one faction at a time
      if (!I.Q.length && !I.show && !I.S.over && I.ended == null && (I.auto || I.S.cur !== I.S.player)) {
        aiTurn(I.S, I.S.cur === I.S.player ? P.autoAttacks : P.aiAttacks); drain(); pump();
        if (I.auto) I.sel = null;
      }
      var now = I.now;
      I.floats = I.floats.filter(function (f) { return now - f.t0 < f.dur; });
      I.sparks = I.sparks.filter(function (f) { return now - f.t0 < f.dur; });
      I.rings = I.rings.filter(function (f) { return now - f.t0 < f.dur; });
      I.flashes = I.flashes.filter(function (f) { return now - f.t0 < f.dur; });
      I.arcs = I.arcs.filter(function (A) { return A.tEnd == null || now - A.tEnd < 400; });
      if (I.banner && now - I.banner.t0 > I.banner.dur) I.banner = null;
      if (I.toast && now - I.toast.t0 > I.toast.dur) I.toast = null;
      if (I.msg && now - I.msg.t0 > 2200) I.msg = null;
      for (var r in I.recolor) if (now - I.recolor[r].t0 > I.recolor[r].dur) delete I.recolor[r];
      updateLabels(dt);
    }

    /* ---------- player commands ---------- */
    function say(t) { I.msg = { text: t, t0: I.now }; }
    function attack(from, to) {
      if (!I.canAct()) return false;
      var why = canAttack(I.S, I.S.player, from, to);
      if (why) { say(why === 'not adjacent' ? 'Only neighbours or regions across a sea route can be attacked.' : why === 'needs 2 troops' ? 'A region needs 2+ troops to attack.' : 'Pick your region first, then a red neighbour.'); return false; }
      var res = battle(I.S, from, to); drain();
      I.sel = res && res.won && I.S.troops[to] > 1 ? to : (I.S.troops[from] > 1 ? from : null);
      return res;
    }
    function endTurn() {
      if (!I.canAct()) return false;
      I.sel = null; endTurnRules(I.S);
      while (!I.S.over && I.S.cur !== I.S.player) aiTurn(I.S, P.aiAttacks);
      drain(); return true;
    }
    function regionAt(sx, sy) { var m = layout().map; if (sx < m.x || sy < m.y || sx > m.x + m.w || sy > m.y + m.h) return null; var w = I.s2w(sx, sy), c = I.map.grid.cellAt(w.x, w.y); if (c < 0) return null; var r = I.map.region[c]; return r >= 0 ? r : null; }
    function pickRegion(r) {
      I.inspect = null;
      if (r == null) { I.sel = null; return; }
      var S = I.S, mine = I.V.owner[r] === S.player;
      I.cursor = r;
      if (!I.canAct()) { I.inspect = r; return; }
      if (I.sel == null) {
        if (mine && S.troops[r] > 1) I.sel = r;
        else if (mine) say('This region has only 1 troop: it cannot attack.');
        else { I.inspect = r; say('Pick your region first, then a red neighbour.'); }
        return;
      }
      if (r === I.sel) { I.sel = null; return; }
      if (mine) { if (S.troops[r] > 1) I.sel = r; else { I.sel = null; say('This region has only 1 troop: it cannot attack.'); } return; }
      attack(I.sel, r);
    }
    function inRect(b, x, y) { return b && x >= b.x && y >= b.y && x <= b.x + b.w && y <= b.y + b.h; }
    function tap(x, y) {
      var L = layout();
      if (L.zoomIn && inRect(L.zoomIn, x, y)) { zoomTo(I.cam.tz * 1.35); return 'zoom'; }
      if (L.zoomOut && inRect(L.zoomOut, x, y)) { zoomTo(I.cam.tz / 1.35); return 'zoom'; }
      if (inRect(L.endBtn, x, y)) {
        if (I.ended) { safe(opt.onNewWar, [api], 'onNewWar'); return 'new'; }
        if (I.auto) { api.setAuto(false); safe(opt.onAuto, [false, api], 'onAuto'); return 'auto'; }
        endTurn(); return 'end';
      }
      if (I.ended) return 'ended';
      if (inRect(L.skipBtn, x, y)) { skip(); return 'skip'; }
      var ui = uiRectsList(false); for (var k = 0; k < ui.length; k++) if (inRect(ui[k], x, y)) return 'ui';
      I.keyboard = false; pickRegion(regionAt(x, y)); return 'map';
    }
    function moveCursor(dir) {
      var M = I.map, from = I.cursor != null ? I.cursor : I.sel != null ? I.sel : null;
      if (from == null) { for (var i = 0; i < M.regions.length; i++) if (I.V.owner[i] === I.S.player) { from = i; break; } I.cursor = from; return; }
      var ang = { right: 0, down: Math.PI / 2, left: Math.PI, up: -Math.PI / 2 }[dir], a = M.regions[from], best = null, bs = 1e18;
      M.regions.forEach(function (b, j) {
        if (j === from) return; var dx = b.ax - a.ax, dy = b.ay - a.ay, d = Math.sqrt(dx * dx + dy * dy); if (d < 1) return;
        var da = Math.abs(Math.atan2(Math.sin(Math.atan2(dy, dx) - ang), Math.cos(Math.atan2(dy, dx) - ang))); if (da > 1.2) return;
        var s = d * (1 + da * 1.6) * (a.adj.indexOf(j) >= 0 ? 0.6 : 1); if (s < bs) { bs = s; best = j; }
      });
      if (best != null) { I.cursor = best; keepVisible(M.regions[best].ax, M.regions[best].ay, 90); }
    }
    function key(k) {
      if (!I.S) return false;
      if (k === 'skip') { skip(); return true; }
      if (k === 'zoomin') { zoomTo(I.cam.tz * 1.35); return true; }
      if (k === 'zoomout') { zoomTo(I.cam.tz / 1.35); return true; }
      if (k === 'home') { var f = fitZoom(); I.cam.tz = f; I.cam.tx = (I.bbox.x0 + I.bbox.x1) / 2; I.cam.ty = (I.bbox.y0 + I.bbox.y1) / 2; return true; }
      if (k === 'left' || k === 'right' || k === 'up' || k === 'down') { I.keyboard = true; moveCursor(k); return true; }
      if (k === 'ok') { I.keyboard = true; if (I.cursor == null) { moveCursor('right'); return true; } pickRegion(I.cursor); return true; }
      if (k === 'back') { I.sel = null; return true; }
      if (k === 'end') { return endTurn(); }
      return false;
    }
    function pointer(type, x, y, id) {
      if (!I.S) return;
      id = id == null ? 0 : id; var c = I.cam;
      if (type === 'down') {
        I.ptrs[id] = { x: x, y: y, sx: x, sy: y, moved: false };
        var ids = Object.keys(I.ptrs);
        if (ids.length === 2) { var a = I.ptrs[ids[0]], b = I.ptrs[ids[1]], mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2; I.pinch = { d0: Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)), z0: c.z, w: I.s2w(mx, my) }; a.moved = b.moved = true; }
      } else if (type === 'move') {
        var p = I.ptrs[id];
        if (!p) { var h = regionAt(x, y); I.hover = h; if (h != null) I.keyboard = false; return; }
        if (I.pinch) {
          p.x = x; p.y = y; var ks = Object.keys(I.ptrs); if (ks.length < 2) return;
          var A = I.ptrs[ks[0]], B = I.ptrs[ks[1]], d = Math.max(10, Math.hypot(A.x - B.x, A.y - B.y)), mx2 = (A.x + B.x) / 2, my2 = (A.y + B.y) / 2, m = layout().map;
          var z = clamp(I.pinch.z0 * d / I.pinch.d0, zMin(), zMax());
          c.z = c.tz = z; c.x = c.tx = I.pinch.w.x - (mx2 - m.x - m.w / 2) / z; c.y = c.ty = I.pinch.w.y - (my2 - m.y - m.h / 2) / z; clampCam(c); c.tx = c.x; c.ty = c.y; I.lastDrag = I.now;
          return;
        }
        if (!p.moved && Math.hypot(x - p.sx, y - p.sy) > 7) p.moved = true;
        if (p.moved) { c.x -= (x - p.x) / c.z; c.y -= (y - p.y) / c.z; clampCam(c); c.tx = c.x; c.ty = c.y; c.tz = c.z; I.lastDrag = I.now; }
        p.x = x; p.y = y;
      } else if (type === 'up' || type === 'cancel') {
        var q = I.ptrs[id]; delete I.ptrs[id];
        if (Object.keys(I.ptrs).length < 2) { if (I.pinch) Object.keys(I.ptrs).forEach(function (k2) { I.ptrs[k2].moved = true; }); I.pinch = null; }
        if (q && !q.moved && type === 'up') return tap(x, y);
      }
    }
    function wheel(dy, x, y) { if (!I.S) return; zoomTo(I.cam.tz * Math.exp(-clamp(dy, -300, 300) * 0.0016), x, y); I.lastDrag = I.now; }

    /* ---------- UI ---------- */
    function uiRectsList(forLabels) {
      var L = layout(), out = [];
      if (L.wide) { out.push({ name: 'factions', x: L.panel.x, y: L.panel.y, w: L.panel.w, h: L.panel.h }); if (L.card.h > 40) out.push({ name: 'card', x: L.card.x, y: L.card.y, w: L.card.w, h: L.card.h }); out.push({ name: 'help', x: L.help.x, y: L.help.y, w: L.help.w, h: L.help.h }); if (L.legend) out.push({ name: 'legend', x: L.legend.x, y: L.legend.y, w: L.legend.w, h: L.legend.h }); }
      else { out.push({ name: 'top', x: L.top.x, y: L.top.y, w: L.top.w, h: L.top.h }); out.push({ name: 'bottom', x: L.bottom.x, y: L.bottom.y, w: L.bottom.w, h: L.bottom.h }); if (cardRegion() != null) out.push({ name: 'card', x: L.card.x, y: L.card.y, w: L.card.w, h: L.card.h }); }
      out.push({ name: 'endTurn', x: L.endBtn.x, y: L.endBtn.y, w: L.endBtn.w, h: L.endBtn.h });
      if (!I.ended) out.push({ name: 'skip', x: L.skipBtn.x, y: L.skipBtn.y, w: L.skipBtn.w, h: L.skipBtn.h });
      if (L.zoomIn) out.push({ name: 'zoomIn', x: L.zoomIn.x, y: L.zoomIn.y, w: L.zoomIn.w, h: L.zoomIn.h }, { name: 'zoomOut', x: L.zoomOut.x, y: L.zoomOut.y, w: L.zoomOut.w, h: L.zoomOut.h });
      if (I.banner) out.push({ name: 'banner', x: L.banner.x, y: L.banner.y, w: L.banner.w, h: L.banner.h });
      if (!forLabels && I.ended) { var rc = resultRect(L); out.push({ name: 'result', x: rc.x, y: rc.y, w: rc.w, h: rc.h }); }
      if (I.toast || I.msg) { var tr = toastRect(L); out.push({ name: 'toast', x: tr.x, y: tr.y, w: tr.w, h: tr.h }); }
      return out;
    }
    function cardRegion() { return I.sel != null ? I.sel : I.hover != null ? I.hover : I.keyboard && I.cursor != null ? I.cursor : I.inspect != null ? I.inspect : null; }
    function toastRect(L) { var w = Math.min(Math.round(420 * I.uiScale), L.map.w - 24), h = Math.round(40 * I.uiScale); return { x: L.map.x + (L.map.w - w) / 2, y: L.wide ? L.help.y - h - 10 : L.map.y + L.map.h - h - 8 - (cardRegion() != null ? L.card.h + 6 : 0), w: w, h: h }; }
    function resultRect(L) { var n = I.F.length, w = Math.min(Math.round(330 * I.uiScale), L.map.w - 24), h = Math.round((102 + n * 26) * I.uiScale); return { x: L.map.x + (L.map.w - w) / 2, y: L.map.y + Math.max(10, (L.map.h - h) / 2), w: w, h: h }; }
    function factionStats(owner, troops) {
      var out = I.F.map(function () { return { regions: 0, troops: 0 }; });
      for (var i = 0; i < owner.length; i++) { var o = out[owner[i]]; if (o) { o.regions++; o.troops += troops[i]; } }
      return out;
    }
    function drawUIImpl(g) {
      if (!I.S) return;
      var L = layout(), u = I.uiScale, now = I.now, V = I.V, st = factionStats(V.owner, V.troops), nR = I.map.regions.length;
      var curF = I.F[V.cur] || I.F[0], mineTurn = V.cur === I.S.player && !I.auto;
      g.save();
      if (L.wide) {
        // faction panel
        var pn = L.panel; panel(g, pn.x, pn.y, pn.w, pn.h);
        text(g, 'TURN ' + Math.min(V.turn, P.turns) + ' / ' + P.turns, pn.x + 12, pn.y + 17 * u, { size: 13 * u, weight: 700, font: SERIF, color: '#f3dfae', ow: 0 });
        text(g, nR + ' regions', pn.x + pn.w - 12, pn.y + 17 * u, { size: 10.5 * u, weight: 700, align: 'right', color: '#b9b2a2' });
        I.F.forEach(function (fd, f) {
          var y = pn.y + (30 + f * 36) * u, h = 34 * u, s = st[f], dead = !s.regions, cur = f === V.cur && !I.ended;
          if (cur) { g.save(); rr(g, pn.x + 5, y, pn.w - 10, h - 2, 7); g.fillStyle = rgba(fd.color, 0.22 + 0.08 * Math.sin(now / 260)); g.fill(); g.strokeStyle = rgba(shade(fd.color, 0.4), 0.9); g.lineWidth = 1.2; g.stroke(); g.restore(); }
          crest(g, fd, pn.x + 22 * u, y + h / 2 - 1, 11 * u, { dead: dead });
          text(g, fd.name + (f === I.S.player ? ' (you)' : ''), pn.x + 39 * u, y + 11 * u, { size: 12 * u, weight: 800, color: dead ? '#8a8a90' : '#fbf3e2', maxW: pn.w - 39 * u - 46 * u });
          // share bar
          var bw = pn.w - 39 * u - 50 * u, bx = pn.x + 39 * u, by = y + 21 * u;
          g.fillStyle = 'rgba(0,0,0,0.45)'; rr(g, bx, by, bw, 5 * u, 2.5 * u); g.fill();
          if (s.regions) { g.fillStyle = fd.color; rr(g, bx, by, Math.max(4, bw * s.regions / nR), 5 * u, 2.5 * u); g.fill(); }
          text(g, dead ? '-' : s.regions, pn.x + pn.w - 12, y + 10 * u, { size: 14 * u, weight: 900, align: 'right', color: dead ? '#7a7a80' : '#ffffff', ow: 2.5 });
          text(g, dead ? 'gone' : s.troops + ' troops', pn.x + pn.w - 12, y + 24 * u, { size: 9.5 * u, weight: 700, align: 'right', color: '#c9c0ac' });
          if (dead) { g.strokeStyle = 'rgba(200,200,205,0.5)'; g.lineWidth = 1; g.beginPath(); g.moveTo(pn.x + 39 * u, y + 11 * u); g.lineTo(pn.x + 39 * u + measure(g, fd.name, 12 * u, 800), y + 11 * u); g.stroke(); }
        });
        drawCard(g, L, L.card);
        if (L.legend) drawLegend(g, L.legend);
        // help line
        var hp = L.help; g.save(); rr(g, hp.x, hp.y, hp.w, hp.h, hp.h / 2); g.fillStyle = 'rgba(14,18,26,0.72)'; g.fill(); g.restore();
        text(g, helpText(true), hp.x + 12, hp.y + hp.h / 2 + 0.5, { size: 11.5 * u, weight: 700, color: '#efe6d2', maxW: hp.w - 22 });
      } else {
        // phone: top strip with the turn and one chip per faction
        var tp = L.top; panel(g, tp.x, tp.y, tp.w, tp.h, { r: 10 });
        text(g, 'TURN', tp.x + 10, tp.y + 15 * u, { size: 9.5 * u, weight: 800, color: '#c8b98e' });
        text(g, Math.min(V.turn, P.turns) + '/' + P.turns, tp.x + 10, tp.y + 32 * u, { size: 14 * u, weight: 900, color: '#ffe9b8', font: SERIF });
        var cx0 = tp.x + 58 * u, cw = (tp.w - 58 * u - 6) / I.F.length;
        I.F.forEach(function (fd, f) {
          var x = cx0 + f * cw, s = st[f], cur = f === V.cur && !I.ended;
          if (cur) { g.save(); rr(g, x + 1, tp.y + 5, cw - 2, tp.h - 10, 7); g.fillStyle = rgba(fd.color, 0.3); g.fill(); g.strokeStyle = shade(fd.color, 0.4); g.lineWidth = 1.2; g.stroke(); g.restore(); }
          crest(g, fd, x + 14 * u, tp.y + tp.h / 2, 9.5 * u, { dead: !s.regions });
          text(g, s.regions ? s.regions : '-', x + 27 * u, tp.y + tp.h / 2 - 5 * u, { size: 13 * u, weight: 900, color: '#fff', ow: 2.4 });
          text(g, f === I.S.player ? 'you' : s.troops + 't', x + 27 * u, tp.y + tp.h / 2 + 9 * u, { size: 9.5 * u, weight: 700, color: '#d8ceb8' });
        });
        var bt = L.bottom; panel(g, bt.x, bt.y, bt.w, bt.h, { r: 10 });
        var lines = helpText(false).split('\n');
        lines.forEach(function (ln, n) { text(g, ln, L.help.x + 4, L.help.y + 12 * u + n * 16 * u, { size: 12 * u, weight: 700, color: n ? '#cfc6b2' : '#f6eedc', maxW: L.help.w - 6 }); });
        if (cardRegion() != null) drawCard(g, L, L.card);
      }
      // buttons
      var busy = !!(I.Q.length || I.show);
      if (I.ended) button(g, L.endBtn, { label: opt.onNewWar ? 'New war' : 'War over', dis: !opt.onNewWar, color: '#3f8a52', key: L.wide && opt.onNewWar ? 'Z' : null, size: 14 * u });
      else if (I.auto) button(g, L.endBtn, { label: 'Stop autoplay', color: '#7a5a8c', key: L.wide ? 'P' : null, size: 13 * u });
      else button(g, L.endBtn, { label: 'End turn', dis: !I.canAct(), color: '#b8812f', key: L.wide ? 'E' : null, size: 14 * u });
      if (!I.ended) button(g, L.skipBtn, { label: L.wide ? 'Skip animation' : 'Skip', dis: !busy, color: '#4f6f8c', key: L.wide ? 'Space' : null, size: 12 * u });
      if (L.zoomIn) { button(g, L.zoomIn, { label: '+', color: '#4b5568', size: 17 * u }); button(g, L.zoomOut, { label: '\u2212', color: '#4b5568', size: 17 * u }); }
      // turn banner
      if (I.banner) {
        var bn = I.banner, b = L.banner, ub = (now - bn.t0) / bn.dur, a = ub < 0.18 ? ease(ub / 0.18) : ub > 0.8 ? 1 - ease((ub - 0.8) / 0.2) : 1, fdb = I.F[bn.ev.faction] || curF, yo = (1 - a) * -14;
        g.save(); g.globalAlpha = a;
        panel(g, b.x, b.y + yo, b.w, b.h, { top: 'rgba(30,34,44,0.95)', bottom: 'rgba(16,18,26,0.96)', edge: shade(fdb.color, 0.3) });
        g.save(); rr(g, b.x, b.y + yo, 8, b.h, 4); g.fillStyle = fdb.color; g.fill(); g.restore();
        crest(g, fdb, b.x + 34 * u, b.y + yo + b.h / 2, 17 * u);
        var mine2 = bn.ev.faction === I.S.player;
        text(g, 'TURN ' + bn.ev.turn + (mine2 && !I.auto ? ' \u00b7 YOUR MOVE' : ''), b.x + 60 * u, b.y + yo + 16 * u, { size: 10.5 * u, weight: 800, color: '#cdbf98' });
        text(g, fdb.name, b.x + 60 * u, b.y + yo + 35 * u, { size: 19 * u, weight: 700, font: SERIF, color: '#fff6e2', ow: 3, maxW: b.w - 60 * u - 96 * u });
        rr(g, b.x + b.w - 84 * u, b.y + yo + b.h / 2 - 12 * u, 72 * u, 24 * u, 12 * u); g.fillStyle = 'rgba(64,112,52,0.95)'; g.fill(); g.strokeStyle = '#d9f7a8'; g.lineWidth = 1.3; g.stroke();
        text(g, '+' + bn.reinf + ' troops', b.x + b.w - 48 * u, b.y + yo + b.h / 2 + 0.5, { size: 11 * u, weight: 900, align: 'center', color: '#f4ffe0', ow: 2 });
        g.restore();
      }
      // toast (eliminations, rule hints)
      var tt = I.toast || (I.msg ? { text: I.msg.text, t0: I.msg.t0, dur: 2200 } : null);
      if (tt) {
        var trc = toastRect(L), ut = (now - tt.t0) / tt.dur, at = ut < 0.12 ? ut / 0.12 : ut > 0.82 ? (1 - ut) / 0.18 : 1;
        g.save(); g.globalAlpha = clamp(at, 0, 1); rr(g, trc.x, trc.y, trc.w, trc.h, trc.h / 2); g.fillStyle = 'rgba(18,14,10,0.9)'; g.fill(); g.strokeStyle = tt.color || 'rgba(230,200,140,0.8)'; g.lineWidth = 1.4; g.stroke(); g.restore();
        textBox(g, tt.text, trc.x + trc.w / 2, trc.y + trc.h / 2 + 0.5, { size: 12 * u, weight: 800, align: 'center', color: '#fff1d6', maxW: trc.w - 28, maxLines: 2, alpha: clamp(at, 0, 1) });
      }
      if (I.ended) drawResult(g, L);
      g.restore();
    }
    function helpText(wide) {
      if (I.ended) return wide ? 'The war is over.' : 'The war is over.\n ';
      var mine = I.V.cur === I.S.player && !I.auto, busy = !!(I.Q.length || I.show), cf = I.F[I.V.cur] || {};
      if (I.auto) return wide ? 'Autoplay: the computer plays every faction. Drag to pan, wheel or pinch to zoom.' : 'Autoplay is on.\nDrag pans, pinch zooms.';
      if (mine && busy) return wide ? 'Battle under way: troops fall one round at a time. Space skips the animation.' : 'Battle under way.\nSkip shows the result.';
      if (!mine || busy) return wide ? cf.name + ' is moving. Space skips the animation. Drag to pan, wheel to zoom.' : cf.name + ' is moving.\nSkip jumps ahead.';
      if (I.sel != null) return wide ? 'Tap a red neighbour to attack from ' + I.map.regions[I.sel].name + '. X or tap it again to cancel.' : 'Tap a red neighbour.\nTap again to cancel.';
      return wide ? 'Your move: tap one of your regions (2+ troops), then a red neighbour. E ends the turn.' : 'Tap your region,\nthen a red neighbour.';
    }
    function drawCard(g, L, cd) {
      var r = cardRegion(); if (cd.h < 40) return;
      if (r == null) { if (L.wide) drawInfoCard(g, cd); return; }
      var rg = I.map.regions[r], u = I.uiScale, V = I.V, fd = I.F[V.owner[r]] || {}, T = I.T[rg.terrain] || {}, me = V.owner[r] === I.S.player;
      panel(g, cd.x, cd.y, cd.w, cd.h);
      crest(g, fd, cd.x + 20 * u, cd.y + 20 * u, 11 * u);
      text(g, rg.name, cd.x + 38 * u, cd.y + 14 * u, { size: 14 * u, weight: 700, font: SERIF, color: '#fff3d6', maxW: cd.w - 46 * u });
      text(g, (fd.name || '?') + (me ? ' (you)' : ''), cd.x + 38 * u, cd.y + 29 * u, { size: 10.5 * u, weight: 800, color: shade(fd.color || '#aaa', 0.45), maxW: cd.w - 46 * u });
      var wide = L.wide, y2 = cd.y + (wide ? 50 : 48) * u;
      var line1 = (T.name || rg.terrain) + ': defender x' + (P.edge * rg.defense).toFixed(2), line2 = V.troops[r] + (V.troops[r] === 1 ? ' troop' : ' troops') + ' \u00b7 ' + rg.adj.length + (rg.adj.length === 1 ? ' neighbour' : ' neighbours') + (rg.sea.length ? ' (' + rg.sea.length + ' by sea)' : '');
      if (wide) {
        text(g, line1, cd.x + 12, y2, { size: 11.5 * u, weight: 700, color: '#e9dfc8', maxW: cd.w - 22 });
        text(g, line2, cd.x + 12, y2 + 17 * u, { size: 11.5 * u, weight: 700, color: '#e9dfc8', maxW: cd.w - 22 });
        if (cd.h > 92 * u) {
          var hint = I.sel != null && r !== I.sel && I.map.regions[I.sel].adj.indexOf(r) >= 0 && V.owner[r] !== I.S.player ? 'Attack: ' + (V.troops[I.sel] - 1) + ' vs ' + V.troops[r] + ' (odds ' + odds(V.troops[I.sel] - 1, V.troops[r], P.edge * rg.defense) + '%)' : me ? (V.troops[r] > 1 ? 'Can attack its enemy neighbours.' : 'Too few troops to attack.') : 'Enemy region.';
          text(g, hint, cd.x + 12, y2 + 36 * u, { size: 11 * u, weight: 800, color: '#ffd58a', maxW: cd.w - 22 });
        }
      } else {
        text(g, line1 + '  \u00b7  ' + line2, cd.x + 12, y2, { size: 11.5 * u, weight: 700, color: '#e9dfc8', maxW: cd.w - 22 });
      }
    }
    // the card when no region is picked: the last battle shown, or how to play
    function drawInfoCard(g, cd) {
      var u = I.uiScale, B = I.lastBattle; panel(g, cd.x, cd.y, cd.w, cd.h);
      if (!B) {
        text(g, 'HOW TO PLAY', cd.x + 12, cd.y + 15 * u, { size: 10.5 * u, weight: 800, color: '#c8b98e' });
        textBox(g, 'Pick one of your regions with 2+ troops, then a red neighbour. Fresh troops land on your border each turn.', cd.x + 12, cd.y + 26 * u, { size: 11.5 * u, weight: 700, color: '#e9dfc8', maxW: cd.w - 24, maxLines: 4, base: 'top', lh: 15 * u });
        return;
      }
      var fa = I.F[B.faction] || {}, fd = I.F[B.def] || {}, M = I.map.regions;
      text(g, 'LAST BATTLE \u00b7 TURN ' + B.turn, cd.x + 12, cd.y + 15 * u, { size: 10.5 * u, weight: 800, color: '#c8b98e', maxW: cd.w - 24 });
      crest(g, fa, cd.x + 21 * u, cd.y + 39 * u, 9 * u); crest(g, fd, cd.x + 21 * u, cd.y + 64 * u, 9 * u);
      text(g, M[B.from].name + ' attacked', cd.x + 36 * u, cd.y + 39 * u, { size: 12 * u, weight: 800, color: '#fbf3e2', maxW: cd.w - 46 * u });
      text(g, M[B.to].name + (B.won ? ' fell' : ' held'), cd.x + 36 * u, cd.y + 64 * u, { size: 12 * u, weight: 800, color: B.won ? '#ffd58a' : '#bfe3a8', maxW: cd.w - 46 * u });
      text(g, B.rounds + (B.rounds === 1 ? ' round' : ' rounds') + ' \u00b7 ' + B.troops + (B.troops === 1 ? ' troop' : ' troops') + ' left in it', cd.x + 12, cd.y + 88 * u, { size: 11 * u, weight: 700, color: '#d8ceb6', maxW: cd.w - 24 });
    }
    // chance that a attackers beat d defenders with the edge (exact, small table), as a whole percent
    function odds(a, d, e) {
      if (a < 1) return 0; if (d < 1) return 100;
      a = Math.min(a, 60); d = Math.min(d, 60);
      var prev = []; for (var x = 0; x <= a; x++) { prev[x] = []; for (var y = 0; y <= d; y++) prev[x][y] = y === 0 && x > 0 ? 1 : 0; }
      for (x = 1; x <= a; x++) for (y = 1; y <= d; y++) { var p = x / (x + y * e); prev[x][y] = p * prev[x][y - 1] + (1 - p) * prev[x - 1][y]; }
      return Math.round(prev[a][d] * 100);
    }
    function drawResult(g, L) {
      var ev = I.ended, rc = resultRect(L), u = I.uiScale, a = clamp((I.now - (I.endT || 0)) / 400, 0, 1);
      g.save(); g.globalAlpha = 0.5 * a; g.fillStyle = '#05080c'; g.fillRect(L.map.x, L.map.y, L.map.w, L.map.h); g.restore();
      g.save(); g.globalAlpha = a;
      panel(g, rc.x, rc.y, rc.w, rc.h, { edge: ev.result === 'win' ? '#ffd56a' : '#e0786a' });
      var title = ev.result === 'win' ? (ev.reason === 'conquest' ? 'THE ISLES ARE YOURS' : 'VICTORY') : ev.reason === 'eliminated' ? 'DRIVEN FROM THE ISLES' : 'DEFEAT';
      text(g, title, rc.x + rc.w / 2, rc.y + 30 * u, { size: 22 * u, weight: 700, font: SERIF, align: 'center', color: ev.result === 'win' ? '#ffe08a' : '#ff9a8a', ow: 4, maxW: rc.w - 20 });
      var sub = ev.reason === 'turns' ? 'Turn limit: ranked by regions held (you placed ' + ev.place + ')' : ev.reason === 'conquest' ? 'Every region flies your banner (turn ' + ev.turn + ')' : 'Your last region fell on turn ' + ev.turn;
      text(g, sub, rc.x + rc.w / 2, rc.y + 56 * u, { size: 11.5 * u, weight: 700, align: 'center', color: '#e6dcc6', maxW: rc.w - 20 });
      (ev.ranking || []).forEach(function (row, n) {
        var y = rc.y + (80 + n * 26) * u, fd = I.F[row.faction] || {};
        g.save(); rr(g, rc.x + 14, y - 11 * u, rc.w - 28, 22 * u, 6); g.fillStyle = row.faction === I.S.player ? 'rgba(255,220,140,0.16)' : 'rgba(0,0,0,0.25)'; g.fill(); g.restore();
        text(g, (n + 1) + '.', rc.x + 24, y, { size: 12 * u, weight: 900, color: '#d9cba4' });
        crest(g, fd, rc.x + 50 * u, y, 8.5 * u, { dead: !row.regions });
        text(g, fd.name + (row.faction === I.S.player ? ' (you)' : ''), rc.x + 64 * u, y, { size: 12 * u, weight: 800, color: '#fff4dc', maxW: rc.w - 64 * u - 96 * u });
        text(g, row.regions + ' reg \u00b7 ' + row.troops + ' tr', rc.x + rc.w - 24, y, { size: 11 * u, weight: 700, align: 'right', color: '#d8ceb6' });
      });
      g.restore();
    }

    /* ---------- the public instance ---------- */
    var api = {
      version: VERSION,
      start: start,
      update: update,
      drawScene: function (ctx) { if (!I.S || !ctx) return; try { var tr = ctx.getTransform ? ctx.getTransform() : null; if (!I.cache && tr) { I.cacheScale = clamp(Math.ceil(Math.abs(tr.a) * I.cam.fit * 1.6), 2, 4); I.cache = buildCache(I); } drawSceneImpl(ctx, I); } catch (e) { warn('drawScene', e); } },
      drawUI: function (ctx) { if (!ctx) return; try { drawUIImpl(ctx); } catch (e) { warn('drawUI', e); } },
      draw: function (ctx) { api.drawScene(ctx); api.drawUI(ctx); },
      key: key, pointer: pointer, wheel: wheel, tap: tap,
      attack: attack, endTurn: endTurn, skip: skip, canAct: function () { return I.canAct(); },
      setAuto: function (on) { I.auto = !!on; if (I.auto) I.sel = null; if (I.S) { I.S.spectate = I.auto; if (!I.auto && !I.S.over && !regionsOf(I.S, I.S.player).length) { checkOver(I.S); drain(); } } }, auto: function () { return I.auto; },
      setSpeed: function (s) { P.speed = Math.max(0, num(s, 1)); }, speed: function () { return speedNow(); },
      setPlayback: function (h) { I.hook = h || null; }, playback: function () { return I.hook; },
      setView: function (v) { setView(v); if (I.map) { var f = fitZoom(), r = f / (I.cam.fit || f); I.cam.fit = f; I.cam.z *= r; I.cam.tz *= r; } },
      focus: function (t) {
        if (!I.map) return; var ids = [];
        if (t != null && typeof t === 'object') { ['from', 'to', 'region'].forEach(function (k2) { if (t[k2] != null) ids.push(+String(t[k2]).replace('r', '')); }); if (t.adds) t.adds.forEach(function (a) { ids.push(a.region); }); }
        else if (t != null) ids.push(+String(t).replace('r', ''));
        ids = ids.filter(function (i) { return I.map.regions[i]; }); if (!ids.length) return;
        var x = 0, y = 0; ids.forEach(function (i) { x += I.map.regions[i].ax; y += I.map.regions[i].ay; });
        I.cam.tx = x / ids.length; I.cam.ty = y / ids.length; I.cam.tz = Math.max(I.cam.tz, I.cam.fit * 1.6); I.lastDrag = I.now;
      },
      select: function (r) { r = r == null ? null : +String(r).replace('r', ''); pickRegion(r); },
      // reads
      map: function () { return I.map; }, rules: function () { return I.S; }, factions: function () { return I.F; }, terrains: function () { return I.T; },
      params: function () { return P; }, now: function () { return I.now; }, camera: function () { return { x: I.cam.x, y: I.cam.y, z: I.cam.z, fit: I.cam.fit }; },
      pending: function () { return I.Q.slice(); }, showing: function () { return I.show ? I.show.ev : null; },
      shown: function () { return { owner: I.V.owner.slice(), troops: I.V.troops.slice(), turn: I.V.turn, current: I.V.cur }; },
      selected: function () { return I.sel; }, ended: function () { return I.ended; },
      canAttack: function (from, to) { return I.S ? canAttack(I.S, I.S.owner[from], from, to) : 'no war'; },
      reinforceCount: function (f) { return I.S ? reinforceCount(I.S, f == null ? I.S.player : f) : 0; },
      odds: odds,
      fieldRect: function () { var m = layout().map; return { x: m.x, y: m.y, w: m.w, h: m.h }; },
      uiRects: function () { return uiRectsList(false); },
      anchor: function (id) {
        var i = +String(id).replace('r', ''); if (!I.map || !I.map.regions[i]) return null;
        var p = I.pillPos(i), s = pillSize(I.V.troops[i], I.compact), w = s.w * I.pillScale, h = s.h * I.pillScale, m = layout().map;
        return { x: p.x, y: p.y, cy: p.y, left: p.x - w / 2, top: p.y - h / 2, w: w, h: h, footY: p.y + h / 2, visible: p.x >= m.x && p.y >= m.y && p.x <= m.x + m.w && p.y <= m.y + m.h, owner: (I.F[I.V.owner[i]] || {}).id, troops: I.V.troops[i], dead: false };
      },
      unitRects: function () { if (!I.map) return []; return I.map.regions.map(function (g, i) { var a = api.anchor(i); return { id: g.id, kind: 'region', x: a.left, y: a.top, w: a.w, h: a.h }; }); },
      regionAt: regionAt,
      actors: function () {
        if (!I.map) return [];
        return I.map.regions.map(function (g, i) { var a = api.anchor(i); return { id: g.id, kind: 'region', x: Math.round(a.x), y: Math.round(a.y), facing: 'right', noFace: true, owner: a.owner, troops: a.troops, name: g.name }; });
      },
      state: function () {
        if (!I.S) return null;
        var S = I.S, rs = factionStats(S.owner, S.troops), vs = factionStats(I.V.owner, I.V.troops), o = {}, ov = {}, tr = {};
        I.F.forEach(function (fd, f) { o[fd.id] = rs[f].regions; ov[fd.id] = vs[f].regions; tr[fd.id] = vs[f].troops; });
        return { turn: S.turn, shownTurn: I.V.turn, current: (I.F[I.V.cur] || {}).id, rulesCurrent: (I.F[S.cur] || {}).id, player: (I.F[S.player] || {}).id,
          regions: o, shownRegions: ov, troops: tr, pending: I.Q.length + (I.show ? 1 : 0), showing: I.show ? I.show.ev.kind : null,
          over: S.over ? S.over.result + ':' + S.over.reason : null, ended: I.ended ? I.ended.result : null, selected: I.sel == null ? null : 'r' + I.sel,
          battles: S.battles, captures: S.captures, seq: S.seq, auto: I.auto, seed: I.map.seed, regionsTotal: I.map.regions.length, zoom: +(I.cam.z / I.cam.fit).toFixed(3) };
      },
      _internal: I
    };
    return api;
  }
  // endTurn in the rules is called endTurnRules inside the instance (the instance has its own endTurn command)
  var endTurnRules = endTurn;

  /* ---------- the global ---------- */
  var API = {
    version: VERSION, create: create, generate: function (o, terrains) { var t = {}, k; for (k in TERRAINS) t[k] = TERRAINS[k]; for (k in (terrains || {})) t[k] = terrains[k]; return generate(o, t); },
    TERRAINS: TERRAINS, FACTIONS: FACTIONS, DEFAULTS: DEFAULTS,
    crest: function (g, fd, x, y, r) { crest(g, fd, x, y, r); }, text: text, textBox: textBox,
    _truncated: function () { return { n: TRUNC.n, list: TRUNC.list.slice() }; },
    // the pure rules for checks (node): no drawing, no clock
    _rules: { newWar: newWar, beginTurn: beginTurn, endTurn: endTurn, aiTurn: aiTurn, battle: battle, canAttack: canAttack, reinforce: reinforce, reinforceCount: reinforceCount, bestAttack: bestAttack, checkOver: checkOver, ranking: ranking, makeGrid: makeGrid, regionsOf: regionsOf }
  };
  root.GameDNA_HexTerritoryWar = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : typeof globalThis !== 'undefined' ? globalThis : this);
