/* GameDNA A-25 expedition-crawl (module v1.0.0) - Gothic expedition crawl: a party of four walks right through candle-lit corridors
 * and rooms of a small room graph (choose a path, scout, retreat), meets ambushes, traps and curios, and fights in place: a side-view
 * turn battle in speed order with rank-limited skills. Supplies (torches, food, keys) are bought before leaving; hunger when food runs out.
 *
 * Plain script, no imports, one global: GameDNA_ExpeditionCrawl. Needs the A-24 rank-positions module (GameDNA_RankPositions) loaded
 * first: every "may this unit use this skill from its rank, whom may it hit, where does everyone stand" question goes through it.
 * Classes, skills, enemies, encounter packs, curios, traps and room / corridor events are plain data (CONTENT below); checkContent()
 * validates them and simulate() runs the built-in autoplayer headless (no DOM), so content made by anyone can be checked in CI.
 * ASCII only. API: module/README.md. */
(function (root) {
  'use strict';
  var VERSION = '1.0.0';

  /* ======================= 0. Content (data) =======================
   * Ranks are 1..4, rank 1 at the front (nearest the foe). A skill: from = ranks its user may stand in; hits = enemy ranks it may
   * target (or ally ranks with ally: true; self: true = no target); multi = every unit in those ranks; dmg / heal [min, max];
   * acc (hit chance before the target's dodge), crit (% added), stun (% chance), push / pull (target moves n ranks back / forward),
   * move (the user moves: -n forward, +n back), guard (rounds of half damage), anim (cutout motion: attack | slash | cast | guard | cheer).
   * Enemy skills add w (AI weight). */
  var SKILLS = {
    // Warden (mace and buckler)
    smite:    { name: 'Smite', icon: 'mace', from: [1, 2], hits: [1, 2], dmg: [6, 10], acc: 88, crit: 4, anim: 'attack' },
    bash:     { name: 'Shield Bash', icon: 'shield', from: [1], hits: [1], dmg: [3, 5], acc: 92, stun: 70, push: 1, anim: 'slash' },
    bulwark:  { name: 'Bulwark', icon: 'guard', from: [1, 2, 3], self: true, guard: 1, anim: 'guard' },
    rally:    { name: 'Rally', icon: 'rally', from: [2, 3, 4], ally: true, hits: [1, 2, 3, 4], multi: true, heal: [2, 4], move: -1, anim: 'cheer' },
    // Duelist (sword)
    cut:      { name: 'Cutting Edge', icon: 'sword', from: [1, 2], hits: [1, 2], dmg: [5, 9], acc: 90, crit: 9, anim: 'slash' },
    lunge:    { name: 'Lunge', icon: 'lunge', from: [3, 4], hits: [1, 2], dmg: [7, 11], acc: 85, crit: 6, move: -2, anim: 'slash' },
    feint:    { name: 'Feint', icon: 'feint', from: [1, 2, 3], hits: [1, 2, 3], dmg: [2, 4], acc: 95, pull: 1, anim: 'slash' },
    fallback: { name: 'Fall Back', icon: 'retreat', from: [1, 2], hits: [1], dmg: [3, 6], acc: 90, move: 1, anim: 'slash' },
    // Lancer (spear)
    thrust:   { name: 'Long Thrust', icon: 'spear', from: [2, 3], hits: [1, 2], dmg: [6, 10], acc: 88, crit: 5, anim: 'attack' },
    sweep:    { name: 'Sweep', icon: 'sweep', from: [1, 2], hits: [1, 2], multi: true, dmg: [3, 6], acc: 85, anim: 'attack' },
    hook:     { name: 'Gaff Hook', icon: 'hook', from: [2, 3, 4], hits: [2, 3, 4], dmg: [3, 5], acc: 90, pull: 2, anim: 'attack' },
    pin:      { name: 'Pinning Strike', icon: 'pin', from: [2, 3, 4], hits: [3, 4], dmg: [4, 7], acc: 86, stun: 40, anim: 'attack' },
    // Hexbinder (staff)
    emberhex: { name: 'Ember Hex', icon: 'ember', from: [3, 4], hits: [2, 3, 4], dmg: [6, 10], acc: 90, crit: 6, anim: 'cast' },
    chill:    { name: 'Grave Chill', icon: 'chill', from: [2, 3, 4], hits: [3, 4], multi: true, dmg: [3, 6], acc: 88, anim: 'cast' },
    mend:     { name: 'Mend', icon: 'mend', from: [2, 3, 4], ally: true, hits: [1, 2, 3, 4], heal: [6, 9], anim: 'cast' },
    jab:      { name: 'Staff Jab', icon: 'staff', from: [1, 2], hits: [1], dmg: [2, 5], acc: 90, move: 1, anim: 'attack' },
    // enemies
    rustcut:  { name: 'Bone Arrow', from: [1, 2, 3], hits: [1, 2, 3], dmg: [4, 9], acc: 85, crit: 4, w: 3, anim: 'attack' },
    shove:    { name: 'Bow Bash', from: [1], hits: [1], dmg: [1, 3], acc: 90, push: 1, w: 1, anim: 'attack' },
    bite:     { name: 'Grave Bite', from: [1, 2, 3], hits: [1, 2], dmg: [4, 8], acc: 88, crit: 8, w: 3, anim: 'attack' },
    drag:     { name: 'Drag Down', from: [1, 2], hits: [2, 3], dmg: [2, 3], acc: 85, pull: 1, w: 1, anim: 'attack' },
    hexbolt:  { name: 'Ash Bolt', from: [2, 3, 4], hits: [1, 2, 3, 4], dmg: [4, 8], acc: 85, w: 3, anim: 'cast' },
    unction:  { name: 'Dark Unction', from: [2, 3, 4], ally: true, hits: [1, 2, 3, 4], heal: [4, 6], w: 1, anim: 'cast' },
    spit:     { name: 'Cinder Spit', from: [2, 3, 4], hits: [3, 4], dmg: [3, 7], acc: 88, w: 3, anim: 'cast' },
    scratch:  { name: 'Scratch', from: [1, 2], hits: [1], dmg: [2, 5], acc: 92, w: 2, anim: 'attack' },
    wail:     { name: 'Cold Wail', from: [1, 2, 3, 4], hits: [1, 2, 3, 4], dmg: [3, 6], acc: 85, stun: 25, w: 2, anim: 'cast' },
    toll:     { name: 'Ground Slam', from: [1, 2], hits: [1, 2, 3, 4], multi: true, dmg: [3, 6], acc: 85, w: 2, anim: 'cast' },
    scourge:  { name: 'Crushing Fist', from: [1], hits: [1, 2], dmg: [8, 14], acc: 88, crit: 6, w: 3, anim: 'attack' }
  };
  // Heroes. art = L-10 cut-out character id; h = drawn height in world px; hp, spd (turn order), dodge, prot (damage taken x (1 - prot)), crit %.
  var CLASSES = {
    warden:    { name: 'Warden', art: 'warden', h: 176, hp: 36, spd: 2, dodge: 5, prot: 0.2, crit: 3, skills: ['smite', 'bash', 'bulwark', 'rally'], blurb: 'Mace and buckler. Holds the front.' },
    duelist:   { name: 'Duelist', art: 'sword', h: 172, hp: 28, spd: 5, dodge: 14, prot: 0.05, crit: 6, skills: ['cut', 'lunge', 'feint', 'fallback'], blurb: 'Fast blade. Lunges in from the back.' },
    lancer:    { name: 'Lancer', art: 'spear', h: 178, hp: 30, spd: 4, dodge: 8, prot: 0.1, crit: 4, skills: ['thrust', 'sweep', 'hook', 'pin'], blurb: 'Long reach from the second rank.' },
    hexbinder: { name: 'Hexbinder', art: 'mage', h: 168, hp: 24, spd: 3, dodge: 8, prot: 0, crit: 5, skills: ['emberhex', 'chill', 'mend', 'jab'], blurb: 'Hexes the back ranks and mends wounds.' }
  };
  var PARTY = [{ cls: 'warden', name: 'Brannoc' }, { cls: 'duelist', name: 'Isolde' }, { cls: 'lancer', name: 'Corvin' }, { cls: 'hexbinder', name: 'Maelis' }];
  // Enemies. art = sprite id (painted, drawn facing left in battle); h = drawn height; hover = floats (px).
  var ENEMIES = {
    bones:   { name: 'Bone Archer', art: 'skeleton', h: 176, hp: 15, spd: 3, dodge: 5, prot: 0.25, skills: ['rustcut', 'shove'], gold: 30 },
    hound:   { name: 'Crypt Hound', art: 'wolf', h: 100, hp: 13, spd: 6, dodge: 14, prot: 0, skills: ['bite', 'drag'], gold: 20 },
    cultist: { name: 'Ash Cultist', art: 'cultist', h: 176, hp: 14, spd: 4, dodge: 8, prot: 0.05, skills: ['hexbolt', 'unction'], gold: 40 },
    imp:     { name: 'Cinder Imp', art: 'imp', h: 112, hp: 10, spd: 7, dodge: 18, prot: 0, skills: ['spit', 'scratch'], gold: 25 },
    wisp:    { name: 'Grave Wisp', art: 'wisp', h: 92, hover: 64, hp: 9, spd: 5, dodge: 22, prot: 0, skills: ['wail'], gold: 25 },
    colossus:{ name: 'The Stone Colossus', art: 'golem', h: 236, tint: 'colossus', hp: 104, spd: 3, dodge: 6, prot: 0.2, skills: ['toll', 'scourge'], gold: 400, boss: true }
  };
  // Encounter packs (rank 1 first) by tier; the boss pack is fought in the last room.
  var PACKS = {
    1: [['bones', 'bones'], ['hound', 'hound', 'cultist'], ['bones', 'imp'], ['bones', 'cultist'], ['hound', 'wisp']],
    2: [['bones', 'hound', 'cultist', 'imp'], ['bones', 'bones', 'wisp'], ['hound', 'bones', 'cultist', 'cultist'], ['bones', 'imp', 'wisp']],
    boss: [['colossus', 'cultist', 'wisp']]
  };
  // Curios: things to search. needs = a supply spent to open it; loot = {gold: [a, b], food: [a, b], torch: [a, b], relic: chance};
  // ambush = chance that searching wakes a tier-1 pack.
  var CURIOS = {
    reliquary:   { name: 'Locked Supply Cache', look: 'crates', needs: 'key', loot: { gold: [150, 260], relic: 0.6 } },
    satchel:     { name: 'Glimmering Seam', look: 'crystal', loot: { gold: [40, 90], torch: [0, 1] } },
    larder:      { name: 'Cold Campsite', look: 'campfire', loot: { food: [1, 2], gold: [10, 30] } },
    candelabra:  { name: 'Wayside Lantern', look: 'lamp', loot: { torch: [1, 2] } },
    sarcophagus: { name: 'Grave Cairn', look: 'stone', loot: { gold: [90, 160], relic: 0.25 }, ambush: 0.35 }
  };
  // Traps: dmg to the front rank (or every hero with all: true); disarm = the front hero's chance (+ scouted bonus).
  var TRAPS = {
    spikes: { name: 'Tripwire', look: 'spikes', dmg: [5, 8], disarm: 0.62 },
    censer: { name: 'Gas Vent', look: 'censer', dmg: [2, 4], all: true, disarm: 0.55 }
  };
  // Room and corridor-segment events: weighted tables by depth tier. kind: battle (pack tier) | curio (id) | trap (id) | none.
  var EVENTS = {
    room: [{ kind: 'battle', tier: 1, w: 40 }, { kind: 'curio', curio: 'reliquary', w: 14 }, { kind: 'curio', curio: 'sarcophagus', w: 10 }, { kind: 'curio', curio: 'larder', w: 8 }, { kind: 'none', w: 28 }],
    room2: [{ kind: 'battle', tier: 2, w: 46 }, { kind: 'curio', curio: 'reliquary', w: 16 }, { kind: 'curio', curio: 'sarcophagus', w: 10 }, { kind: 'none', w: 28 }],
    corridor: [{ kind: 'none', w: 44 }, { kind: 'battle', tier: 1, w: 22 }, { kind: 'trap', trap: 'spikes', w: 10 }, { kind: 'trap', trap: 'censer', w: 6 },
      { kind: 'curio', curio: 'satchel', w: 10 }, { kind: 'curio', curio: 'candelabra', w: 8 }, { kind: 'curio', curio: 'larder', w: 6 }],
    corridor2: [{ kind: 'none', w: 40 }, { kind: 'battle', tier: 2, w: 24 }, { kind: 'trap', trap: 'spikes', w: 10 }, { kind: 'trap', trap: 'censer', w: 8 },
      { kind: 'curio', curio: 'satchel', w: 10 }, { kind: 'curio', curio: 'candelabra', w: 8 }, { kind: 'curio', curio: 'larder', w: 6 }]
  };
  // The dungeon: a grid of rooms (columns 0..cols-1; the entrance in column 0, the boss room in the last), corridors of segMin..segMax
  // segments between neighbouring columns. tier2From = first column whose rooms and corridors use the tier-2 tables.
  var DUNGEON = { name: 'The Sunken Abbey', cols: 5, rows: 3, segMin: 2, segMax: 3, tier2From: 3, extraLinks: 0.35, start: 'Gatehouse', boss: 'Sunken Nave',
    rooms: ['Ossuary', 'Chapter House', 'Scriptorium', 'Cloister', 'Undercroft', 'Refectory', 'Charnel Crypt', 'Reliquary Hall', 'Sacristy', 'Drowned Nave', 'Bone Chapel', 'Lantern Hall'] };
  // Supplies: bought in town before leaving.
  var SHOP = { gold: 500, items: { torch: { name: 'Torch', price: 30, max: 12 }, food: { name: 'Food', price: 40, max: 8 }, key: { name: 'Key', price: 90, max: 3 } },
    kit: { torch: 6, food: 4, key: 1 } };
  var DEFAULTS = {
    walkSpeed: 190,        // world px / s
    lightStart: 100,       // 0..100
    lightPerSeg: 9,        // light lost per corridor segment walked (either way)
    torchLight: 32,        // light per torch
    autoTorchBelow: 38,    // the autoplayer lights a torch below this
    mealEvery: 7,          // corridor segments walked between meals (one food each)
    starve: 0.15,          // fraction of max HP each hero loses at a meal with no food
    surprise: 0.22,        // ambush surprise chance at full light ...
    surpriseDark: 0.6,     // ... and at zero light (linear between)
    scout: 0.65,           // chance a room's Scout reveals the next corridors
    flee: 0.7,             // chance to flee a battle
    corpses: 'on',         // fallen enemies leave a corpse that holds their rank
    actMs: 880,            // one action's animation
    autoPickMs: 620,       // the autoplayer shows its pick (skill, reach, target) this long before acting
    speed: 1,              // display speed of battle animations (the result never depends on it)
    numbers: 'on',         // built-in hit numbers ('off' when an addon draws its own)
    touch: false,          // hints for touch screens instead of keys
    light: 'on'            // the built-in torchlight ('off' when an addon owns light: no drain, no darkness, no light modifiers)
  };
  var SEG = 600, ROOM_W = 1300, SP = 118, SPB = 132, GAP = 92;    // world layout: corridor segment, room width, rank spacing, half gap between sides

  /* ======================= 1. Helpers ======================= */
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function num(v, d) { return v == null || v === '' || isNaN(+v) ? d : +v; }
  function copy(o) { return o == null ? o : JSON.parse(JSON.stringify(o)); }
  function mulberry(seed) { var s = (seed >>> 0) || 1; var f = function () { s = (s + 0x6D2B79F5) >>> 0; var t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    f.state = function () { return s; }; return f; }
  function hashStr(str) { var h = 2166136261; str = String(str); for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function pickW(list, r) { var tot = 0, i; for (i = 0; i < list.length; i++) tot += list[i].w || 0; var x = r * tot; for (i = 0; i < list.length; i++) { x -= list[i].w || 0; if (x < 0) return list[i]; } return list[list.length - 1]; }
  function rint(rng, a, b) { return a + Math.floor(rng() * (b - a + 1)); }

  /* Merge user content over the built-in tables (whole entries replace; null removes). */
  function mergeContent(c) {
    c = c || {};
    function m(base, add) { var o = {}, k; for (k in base) o[k] = base[k]; if (add) for (k in add) { if (add[k] === null) delete o[k]; else o[k] = add[k]; } return o; }
    var packs = m(PACKS, c.packs), ev = m(EVENTS, c.events);
    return { skills: m(SKILLS, c.skills), classes: m(CLASSES, c.classes), enemies: m(ENEMIES, c.enemies), packs: packs, curios: m(CURIOS, c.curios), traps: m(TRAPS, c.traps),
      events: ev, dungeon: m(DUNGEON, c.dungeon), shop: c.shop ? m(SHOP, c.shop) : SHOP, party: c.party || PARTY };
  }

  /* ======================= 2. Ranks: the A-24 rank-positions module =======================
   * Every rank question goes through GameDNA_RankPositions (required, loaded before this module). The battle keeps one A-24
   * instance per fight; units are registered with their skills' "use from" and "hits" ranks; A-24 answers usable / targets and
   * performs moves, push / pull, swaps and the close-up or corpse on a fall. See RK_* below. */
  var RK = null;   // set by bindRanks()

  /* ======================= 3. The dungeon (seeded) ======================= */
  function buildDungeon(C, rng) {
    var D = C.dungeon, cols = D.cols, rows = D.rows, mid = Math.floor(rows / 2), rooms = [], edges = [], byCR = {}, c, r, i;
    function add(c, r) { var o = { id: 'r' + rooms.length, c: c, r: r, ev: null, visited: false, scouted: false, done: false }; rooms.push(o); byCR[c + ',' + r] = o; return o; }
    add(0, mid);
    for (c = 1; c < cols - 1; c++) { var rs = []; for (r = 0; r < rows; r++) rs.push(r); var keep = rows === 1 ? 1 : 2 + (rng() < 0.4 ? 1 : 0); keep = Math.min(keep, rows);
      while (rs.length > keep) rs.splice(Math.floor(rng() * rs.length), 1); rs.forEach(function (rr) { add(c, rr); }); }
    add(cols - 1, mid);
    function colRooms(cc) { return rooms.filter(function (o) { return o.c === cc; }); }
    function link(a, b) { for (var k = 0; k < edges.length; k++) if ((edges[k].a === a.id && edges[k].b === b.id) || (edges[k].a === b.id && edges[k].b === a.id)) return; var n = rint(rng, D.segMin, D.segMax), segs = [];
      for (var s = 0; s < n; s++) segs.push({ ev: null, done: false, seen: false }); edges.push({ id: 'e' + edges.length, a: a.id, b: b.id, segs: segs, walked: false }); }
    for (c = 0; c < cols - 1; c++) {
      var A = colRooms(c), B = colRooms(c + 1);
      A.forEach(function (a) { var best = B.slice().sort(function (x, y) { return Math.abs(x.r - a.r) - Math.abs(y.r - a.r) || x.r - y.r; }); link(a, best[0]); if (best[1] && Math.abs(best[1].r - a.r) <= 1 && rng() < D.extraLinks) link(a, best[1]); });
      B.forEach(function (b) { var has = edges.some(function (e) { return e.b === b.id && A.some(function (a) { return a.id === e.a; }); }); if (!has) { var near = A.slice().sort(function (x, y) { return Math.abs(x.r - b.r) - Math.abs(y.r - b.r); })[0]; link(near, b); } });
    }
    var first = rooms[0], boss = rooms[rooms.length - 1], names = (D.rooms || []).slice();
    for (i = names.length - 1; i > 0; i--) { var j = Math.floor(rng() * (i + 1)), tn = names[i]; names[i] = names[j]; names[j] = tn; }
    rooms.forEach(function (o, n) { o.name = o === first ? D.start || 'Entrance' : o === boss ? D.boss || 'Lair' : names[(n - 1) % Math.max(1, names.length)] || 'Hall'; });
    rooms.forEach(function (o) {
      if (o === first) o.ev = { kind: 'none' };
      else if (o === boss) o.ev = { kind: 'battle', tier: 'boss' };
      else o.ev = copy(pickW(o.c >= D.tier2From ? C.events.room2 : C.events.room, rng()));
      if (o.ev.kind === 'battle') o.ev.pack = rollPack(C, o.ev.tier, rng);
    });
    edges.forEach(function (e) { var deep = Math.max(roomById(rooms, e.a).c, roomById(rooms, e.b).c) >= D.tier2From;
      e.segs.forEach(function (s) { s.ev = copy(pickW(deep ? C.events.corridor2 : C.events.corridor, rng())); if (s.ev.kind === 'battle') s.ev.pack = rollPack(C, s.ev.tier, rng); }); });
    first.visited = true; first.done = true;
    return { name: D.name, rooms: rooms, edges: edges, start: first.id, boss: boss.id, cols: cols, rows: rows };
  }
  function rollPack(C, tier, rng) { var list = C.packs[tier] || C.packs[1]; return list[Math.floor(rng() * list.length)].slice(); }
  function roomById(rooms, id) { for (var i = 0; i < rooms.length; i++) if (rooms[i].id === id) return rooms[i]; return null; }
  function exitsOf(dg, roomId) { return dg.edges.filter(function (e) { return e.a === roomId || e.b === roomId; }).map(function (e) { return { edge: e.id, to: e.a === roomId ? e.b : e.a }; }); }
  function pathTo(dg, from, to) {   // BFS over rooms: list of room ids from -> to
    var prev = {}, q = [from], seen = {}; seen[from] = 1;
    while (q.length) { var x = q.shift(); if (x === to) break; exitsOf(dg, x).forEach(function (o) { if (!seen[o.to]) { seen[o.to] = 1; prev[o.to] = x; q.push(o.to); } }); }
    if (!seen[to]) return null; var p = [to]; while (p[0] !== from) p.unshift(prev[p[0]]); return p;
  }

  /* ======================= 4. The expedition instance ======================= */
  var STEP = 1000 / 60;
  function create(options) {
    options = options || {};
    var C = mergeContent(options.content), P = {}, k;
    for (k in DEFAULTS) P[k] = DEFAULTS[k];
    if (options.params) for (k in options.params) if (options.params[k] != null) P[k] = typeof DEFAULTS[k] === 'number' ? num(options.params[k], DEFAULTS[k]) : options.params[k];
    var hooks = options.hooks || {};
    var stats = { cbErrors: 0, drawErrors: 0, actions: 0, illegal: 0 };
    var S = null, events = [], art = null;
    function call(name, a, b, c) { var f = hooks[name] || options[name]; if (typeof f !== 'function') return undefined; try { return f(a, b, c); } catch (e) { stats.cbErrors++; if (root.console && stats.cbErrors < 5) console.error('expedition-crawl hook ' + name + ':', e); return undefined; } }
    function emit(ev) { ev.t = S ? Math.round(S.t) : 0; events.push(ev); if (events.length > 400) events.shift(); call('onEvent', ev); }
    function say(text, kind, ms) { S.banner = { text: text, kind: kind || 'info', t: 0, dur: ms || 1800, id: (S.bannerId = (S.bannerId || 0) + 1) }; }
    function logLine(text) { S.log.push({ text: text, t: S.t }); if (S.log.length > 6) S.log.shift(); }

    /* ---------- start ---------- */
    function start(o) {
      o = o || {};
      var seed = (o.seed == null ? options.seed : o.seed) >>> 0 || 7, rng = mulberry(seed * 2654435761 + 17);
      pops = []; actors = {};
      S = { seed: seed, rng: rng, t: 0, frame: 0, mode: 'room', result: null, log: [], banner: null, prompt: null, battle: null, auto: !!(o.auto != null ? o.auto : options.auto),
        dg: buildDungeon(C, rng), heroes: [], supplies: { torch: 0, food: 0, key: 0 }, gold: 0, relics: 0, loot: 0, light: P.light === 'off' ? 100 : P.lightStart,
        mealAcc: 0, segsWalked: 0, held: { left: false, right: false }, px: 0, vx: 0, face: 1, run: 0, strip: null, room: null, cam: 0, flee: null, fx: [],
        stats: { battles: 0, won: 0, fled: 0, kills: 0, traps: 0, disarmed: 0, curios: 0, torches: 0, meals: 0, starved: 0, surprised: 0, scouts: 0, steps: 0, heroDeaths: 0, actions: 0 } };
      var sup = o.supplies || C.shop.kit; S.supplies = { torch: sup.torch | 0, food: sup.food | 0, key: sup.key | 0 };
      S.gold = o.gold == null ? 0 : o.gold;
      var party = o.party || C.party;
      party.forEach(function (p, i) { var cl = C.classes[p.cls]; if (!cl) { emit({ kind: 'badClass', cls: p.cls }); return; }
        S.heroes.push({ id: 'h' + i, side: 'a', key: p.cls, name: p.name || cl.name, cls: cl.name, hp: cl.hp, max: cl.hp, spd: cl.spd, dodge: cl.dodge, prot: cl.prot, crit: cl.crit || 0,
          skills: cl.skills.slice(), art: cl.art, h: cl.h || 172, alive: true, rank: 0, x: 0, tx: 0, face: 1, stun: 0, guard: 0, act: null, hurt: 0, flash: 0, dead: 0 }); });
      S.heroes.forEach(function (h, i) { h.rank = i + 1; });
      enterRoom(S.dg.start, true);
      S.px = ROOM_W * 0.5 + 1.5 * SP; placeHeroes(true);
      S.cam = camTarget();
      emit({ kind: 'start', seed: seed, rooms: S.dg.rooms.length, edges: S.dg.edges.length, party: S.heroes.map(function (h) { return h.key; }) });
      say(S.dg.name, 'title', 2400);
      openChoose();
      return api;
    }
    function heroAt(rank) { for (var i = 0; i < S.heroes.length; i++) if (S.heroes[i].alive && S.heroes[i].rank === rank) return S.heroes[i]; return null; }
    function living() { return S.heroes.filter(function (h) { return h.alive; }); }
    function placeHeroes(snap) { S.heroes.forEach(function (h) { if (!h.alive) return; h.tx = S.px - (h.rank - 1) * SP; if (snap) h.x = h.tx; }); }

    /* ---------- the strip: [current room][corridor][next room] in world x ---------- */
    function buildStrip(edgeId) {
      var e = edgeId ? edgeById(edgeId) : null, n = e ? e.segs.length : 0, flip = e ? e.b === S.room : false;
      S.strip = { left: S.room, edge: e ? e.id : null, right: e ? (flip ? e.a : e.b) : null, flip: flip, n: n, len: ROOM_W * (e ? 2 : 1) + n * SEG };
    }
    function edgeById(id) { for (var i = 0; i < S.dg.edges.length; i++) if (S.dg.edges[i].id === id) return S.dg.edges[i]; return null; }
    function segAt(i) { var e = edgeById(S.strip.edge); return e ? e.segs[S.strip.flip ? e.segs.length - 1 - i : i] : null; }
    function segX(i) { return ROOM_W + (i + 0.5) * SEG; }
    function rightRoomX() { return ROOM_W + S.strip.n * SEG; }
    function enterRoom(id, first) {
      var r = roomById(S.dg.rooms, id); S.room = id; S.mode = 'room'; r.visited = true;
      buildStrip(null);
      if (!first) emit({ kind: 'room', room: id, ev: r.ev.kind });
    }
    function camTarget() { if (S.battle) return S.battle.bx; return S.px - 1.2 * SP + 140 * S.face; }
    // walking limits: the left wall of the current room, and the right wall of the strip's last room (a closed gate until a path is chosen)
    function minPx() { return 3 * SP + 46; }   // rank 4's back (0.22 h behind its feet) stops just short of the wall face at x = 0
    function maxPx() { return S.strip.edge ? S.strip.len - 96 : ROOM_W - 96; }

    /* ---------- exploration step ---------- */
    function stepExplore(dt) {
      var want = 0;
      if (!S.prompt && !S.flee) { if (S.held.right) want = 1; else if (S.held.left) want = -1; }
      if (S.flee) want = -1.6;
      var v = want * P.walkSpeed, before = S.px;
      S.px = clamp(S.px + v * dt / 1000, minPx(), maxPx());
      var dx = S.px - before; S.vx = dt > 0 ? dx * 1000 / dt : 0;
      if (Math.abs(dx) > 0.01) S.face = dx > 0 ? 1 : -1;
      placeHeroes(true);
      if (Math.abs(dx) > 0) moved(dx);
      // flee run: back into the current room
      if (S.flee && S.px <= ROOM_W * 0.55 + 1.5 * SP) { S.flee = null; S.vx = 0; S.face = 1; openChoose(); return; }
      if (!S.strip.edge) return;
      // corridor events: the front hero reaches a segment's event
      for (var i = 0; i < S.strip.n; i++) {
        var sg = segAt(i), ex = segX(i);
        if (sg.done || dx <= 0) continue;
        if (before < ex - GAP - 30 && S.px >= ex - GAP - 30) { S.px = ex - GAP - 30; placeHeroes(true); triggerSeg(i); return; }
      }
      // arrival in the next room
      var rx = rightRoomX();
      if (dx > 0 && before < rx + 400 && S.px >= rx + 400) { S.px = rx + 400; placeHeroes(true); arrive(); }
    }
    function moved(dx) {
      var inCorr = S.strip.edge && S.px - 1.5 * SP > ROOM_W - 40 && S.px - 1.5 * SP < rightRoomX() + 40, d = Math.abs(dx);
      if (inCorr) {
        if (P.light !== 'off') S.light = clamp(S.light - P.lightPerSeg * d / SEG, 0, 100);
        S.mealAcc += d / SEG; S.segsWalked += d / SEG;
        var e = edgeById(S.strip.edge); if (e) e.walked = true;
        while (S.mealAcc >= P.mealEvery) { S.mealAcc -= P.mealEvery; meal(); }
      }
      call('onStep', { dx: dx, inCorridor: !!inCorr, light: S.light, segs: S.segsWalked }, api);
      if (Math.floor((S.segsWalked + 1e-9) * 4) !== S.stats.steps) { S.stats.steps = Math.floor(S.segsWalked * 4); }
    }
    function meal() {
      if (S.supplies.food > 0) { S.supplies.food--; S.stats.meals++; say('The party eats  (food ' + S.supplies.food + ' left)', 'info', 1600); emit({ kind: 'meal', food: S.supplies.food }); }
      else { S.stats.starved++; say('Starving! No food left', 'bad', 2000); living().forEach(function (h) { var a = Math.max(1, Math.round(h.max * P.starve)); hpChange(h, -Math.min(a, h.hp - 1), 'hunger', null, false); }); emit({ kind: 'starve' }); }
    }
    function useTorch() {
      if (S.supplies.torch <= 0 || S.mode === 'end') return false;
      if (P.light !== 'off' && S.light >= 100) { say('The light is already full', 'info', 1100); return false; }
      S.supplies.torch--; S.stats.torches++;
      if (P.light !== 'off') S.light = clamp(S.light + P.torchLight, 0, 100);
      S.fx.push({ kind: 'torch', t: 0, dur: 700 });
      emit({ kind: 'torch', light: S.light, torches: S.supplies.torch }); logLine('A torch is lit.');
      return true;
    }
    function lightTier() { var l = S.light; return l >= 75 ? 0 : l >= 50 ? 1 : l >= 25 ? 2 : l > 0 ? 3 : 4; }

    function triggerSeg(i) {
      var sg = segAt(i), ev = sg.ev; sg.seen = true;
      if (ev.kind === 'none') { sg.done = true; return; }
      if (ev.kind === 'battle') { startBattle(ev.pack, { where: 'corridor', seg: i, scouted: sg.scouted, ex: segX(i) }); return; }
      if (ev.kind === 'trap') { var tr = C.traps[ev.trap]; if (!tr) { sg.done = true; return; }
        var spotted = sg.scouted || S.rng() < 0.25 + S.light / 200;
        if (spotted) { S.prompt = { kind: 'trap', seg: i, trap: ev.trap, name: tr.name, opts: ['Disarm', 'Walk on'], sel: 0, chance: Math.min(0.95, tr.disarm + (sg.scouted ? 0.2 : 0)) }; emit({ kind: 'trapSpotted', trap: ev.trap }); }
        else springTrap(i, false);
        return; }
      if (ev.kind === 'curio') { var cu = C.curios[ev.curio]; if (!cu) { sg.done = true; return; } S.prompt = { kind: 'curio', seg: i, curio: ev.curio, name: cu.name, opts: [cu.needs ? 'Open (1 ' + cu.needs + ')' : 'Search', 'Leave it'], sel: 0 }; return; }
      sg.done = true;
    }
    function springTrap(i, disarmFail) {
      var sg = segAt(i), tr = C.traps[sg.ev.trap]; sg.done = true; S.stats.traps++;
      say((disarmFail ? 'Disarm failed: ' : 'Trap! ') + tr.name, 'bad', 1800); emit({ kind: 'trap', trap: sg.ev.trap, disarmFail: !!disarmFail });
      var vic = tr.all ? living() : [heroAt(1) || living()[0]];
      vic.forEach(function (h) { if (h) { hpChange(h, -rint(S.rng, tr.dmg[0], tr.dmg[1]), 'trap', null, false); h.hurt = 1; h.flash = 1; } });
      S.fx.push({ kind: 'trap', look: tr.look, x: segX(i), hx: vic.length ? vic.reduce(function (a, h) { return a + (h ? h.x : 0); }, 0) / vic.length : null, t: 0, dur: 1400 });
      checkWipe();
    }
    function resolvePrompt(choice) {
      var pr = S.prompt; if (!pr) return;
      if (pr.kind === 'choose') return chooseOpt(pr.opts[choice]);
      S.prompt = null;
      if (pr.kind === 'trap') {
        if (choice === 0) { if (S.rng() < pr.chance) { segAt(pr.seg).done = true; S.stats.disarmed++; say('Disarmed: ' + pr.name, 'good', 1500); emit({ kind: 'disarm', trap: pr.trap }); S.fx.push({ kind: 'disarm', x: segX(pr.seg), t: 0, dur: 800 }); } else springTrap(pr.seg, true); }
        else springTrap(pr.seg, false);
        return;
      }
      if (pr.kind === 'curio') {
        var target = pr.room ? roomById(S.dg.rooms, pr.room) : segAt(pr.seg);
        if (choice !== 0) { target.done = true; emit({ kind: 'curioLeft', curio: pr.curio }); if (pr.room) openChoose(); return; }
        var cu = C.curios[pr.curio];
        if (cu.needs && S.supplies[cu.needs] <= 0) { S.prompt = pr; say('You need a ' + cu.needs, 'bad', 1400); pr.sel = 1; return; }
        if (cu.needs) S.supplies[cu.needs]--;
        target.done = true; S.stats.curios++;
        loot(cu.loot, cu.name, pr.room ? 'room' : 'curio');
        emit({ kind: 'curio', curio: pr.curio });
        S.fx.push({ kind: 'open', look: cu.look, x: pr.room ? 800 : segX(pr.seg), t: 0, dur: 1000 });
        if (cu.ambush && S.rng() < cu.ambush) { say('Something stirs inside!', 'bad', 1400); startBattle(rollPack(C, 1, S.rng), { where: pr.room ? 'room' : 'corridor', seg: pr.seg, ex: pr.room ? null : segX(pr.seg), fromCurio: true, room: pr.room }); return; }
        if (pr.room) openChoose();
      }
    }
    function loot(L, from, kind) {
      var mult = num(call('modLoot', 1, { from: from, kind: kind, light: S.light, tier: lightTier() }, api), 1), parts = [];
      if (P.light !== 'off') mult *= [1, 1.1, 1.25, 1.4, 1.6][lightTier()];
      if (L.gold) { var g = Math.round(rint(S.rng, L.gold[0], L.gold[1]) * mult); S.gold += g; S.loot += g; parts.push(g + ' gold'); }
      if (L.food) { var f = rint(S.rng, L.food[0], L.food[1]); if (f) { S.supplies.food += f; parts.push(f + ' food'); } }
      if (L.torch) { var tc = rint(S.rng, L.torch[0], L.torch[1]); if (tc) { S.supplies.torch += tc; parts.push(tc + ' torch' + (tc > 1 ? 'es' : '')); } }
      if (L.relic && S.rng() < L.relic) { S.relics++; S.loot += 150; parts.push('a relic'); }
      var txt = parts.length ? parts.join(', ') : 'nothing';
      say(from + ': ' + txt, 'good', 2000); logLine(from + ': ' + txt + '.');
      emit({ kind: 'loot', from: from, what: txt, mult: mult, gold: S.gold });
      call('onLoot', { from: from, what: txt, mult: mult }, api);
    }
    function arrive() {
      var id = S.strip.right, r = roomById(S.dg.rooms, id), shift = ROOM_W + S.strip.n * SEG;
      // the next room becomes the strip's left room (the world shifts; the picture does not move)
      S.px -= shift; S.cam -= shift; S.heroes.forEach(function (h) { h.x -= shift; h.tx -= shift; });
      S.fx.forEach(function (f) { if (f.x != null) f.x -= shift; });
      enterRoom(id, false);
      if (!r.done) {
        if (r.ev.kind === 'battle') { startBattle(r.ev.pack, { where: 'room', room: id, scouted: r.scouted, boss: r.ev.tier === 'boss' }); return; }
        if (r.ev.kind === 'curio') { var cu = C.curios[r.ev.curio]; S.prompt = { kind: 'curio', room: id, curio: r.ev.curio, name: cu.name, opts: [cu.needs ? 'Open (1 ' + cu.needs + ')' : 'Search', 'Leave it'], sel: 0 }; return; }
        r.done = true;
      }
      openChoose();
    }
    function openChoose() {
      if (S.mode === 'end') return;
      var here = S.room, r = roomById(S.dg.rooms, here), opts = [];
      exitsOf(S.dg, here).forEach(function (x) { var to = roomById(S.dg.rooms, x.to); opts.push({ kind: 'path', edge: x.edge, to: x.to, label: pathLabel(r, to) }); });
      if (!r.scoutUsed) opts.push({ kind: 'scout', label: 'Scout ahead' });
      if (here === S.dg.start) opts.push({ kind: 'leave', label: 'Leave the dungeon' });
      S.prompt = { kind: 'choose', opts: opts, sel: 0 };
      S.mode = 'room';
      emit({ kind: 'choose', room: here, exits: opts.length });
    }
    function pathLabel(a, b) {
      var dir = b.c > a.c ? 'East' : 'West', vert = b.r < a.r ? 'north' : b.r > a.r ? 'south' : '';
      var tag = b.id === S.dg.boss ? b.name : b.visited ? b.name + ', ' + (b.done ? 'cleared' : 'visited') : b.scouted ? b.name + ', ' + roomTag(b) : 'unknown room';
      return (vert ? dir + '-' + vert : dir) + ' passage  \u00b7  ' + tag;
    }
    function roomTag(b) { return b.done ? 'cleared' : b.ev.kind === 'battle' ? 'foes' : b.ev.kind === 'curio' ? (C.curios[b.ev.curio] || {}).name || 'a curio' : 'empty'; }
    function chooseOpt(o) {
      if (!o) return;
      if (o.kind === 'scout') {
        var r = roomById(S.dg.rooms, S.room); r.scoutUsed = true; S.stats.scouts++;
        if (S.rng() < P.scout + S.light / 400) {
          exitsOf(S.dg, S.room).forEach(function (x) { var e = edgeById(x.edge); e.segs.forEach(function (s) { s.scouted = true; s.seen = true; }); roomById(S.dg.rooms, x.to).scouted = true; });
          say('Scouting: the passages ahead are revealed', 'good', 1800); emit({ kind: 'scout', ok: true });
        } else { say('Scouting found nothing', 'info', 1500); emit({ kind: 'scout', ok: false }); }
        openChoose(); return;
      }
      if (o.kind === 'leave') { S.prompt = null; endRun('retreat'); return; }
      S.prompt = null; buildStrip(o.edge); S.mode = 'walk';
      emit({ kind: 'path', edge: o.edge, to: o.to });
      say('Hold \u2192 to walk the passage', 'hint', 1600);
    }

    /* ---------- battle ---------- */
    function startBattle(pack, o) {
      var bx = S.px + GAP, b = { id: 'b' + (S.stats.battles + 1), units: {}, foes: [], round: 0, order: [], cur: null, phase: 'intro', timer: 0, where: o.where, seg: o.seg, room: o.room, boss: !!o.boss,
        bx: bx, sel: 0, tsel: 0, surprise: false, picking: false, log: [], ended: null, fromCurio: !!o.fromCurio };
      S.battle = b; S.mode = 'battle'; S.stats.battles++; S.prompt = null; S.met = S.met || {}; pack.forEach(function (k2) { S.met[k2] = 1; });
      pack.forEach(function (key, i) { var d = C.enemies[key]; if (!d) { emit({ kind: 'badEnemy', enemy: key }); return; }
        var u = { id: 'f' + (S.uid = (S.uid || 0) + 1), side: 'b', key: key, name: d.name, hp: d.hp, max: d.hp, spd: d.spd, dodge: d.dodge, prot: d.prot || 0, crit: d.crit || 3,
          skills: d.skills.slice(), art: d.art, h: d.h || 170, hover: d.hover || 0, tint: d.tint || null, boss: !!d.boss, alive: true, corpse: false, rank: i + 1, x: 0, tx: 0, face: -1, stun: 0, guard: 0, act: null, hurt: 0, flash: 0, appear: 0, dead: 0 };
        b.units[u.id] = u; b.foes.push(u); });
      living().forEach(function (h) { b.units[h.id] = h; h.stun = 0; h.guard = 0; });
      b.F = RK.fight(b, P.corpses !== 'off', C.skills);
      var ch = (P.light === 'off' ? P.surprise : P.surprise + (P.surpriseDark - P.surprise) * (1 - S.light / 100));
      ch = num(call('modSurprise', ch, { light: S.light, scouted: !!o.scouted, where: o.where }, api), ch);
      if (o.scouted || o.boss) ch = 0;
      if (S.rng() < ch) { b.surprise = true; S.stats.surprised++; b.F.shuffle('a', S.rng); }
      placeBattle(true); b.foes.forEach(function (u) { u.x = u.tx + 70; });
      emit({ kind: 'battleStart', battle: b.id, pack: pack.slice(), where: o.where, surprise: b.surprise, boss: b.boss });
      say(b.boss ? 'The Stone Colossus' : b.surprise ? 'Ambush! The party is surprised' : o.where === 'corridor' ? 'Ambush!' : 'Foes in the dark', b.boss || b.surprise ? 'bad' : 'warn', 1500);
      call('onBattleStart', b, api);
    }
    function placeBattle(snap) {
      var b = S.battle; if (!b) return;
      // where each unit stands: A-24's place() over our slot points (it glides during push / pull / swap / close-up slides)
      Object.keys(b.units).forEach(function (id) { var u = b.units[id], r = b.F.rankOf(id); if (r) u.rank = r;
        var p = b.F.place(id, function (rr) { return { x: u.side === 'a' ? b.bx - GAP - (rr - 1) * SP : b.bx + GAP + (b.boss ? 44 : 0) + (rr - 1) * (b.boss ? 150 : SPB) + (b.boss && rr > 1 ? 36 : 0), y: 0 }; });
        if (p) { u.tx = p.x; if (snap || b.phase !== 'intro') u.x = p.x; } });
    }
    function unitsAlive(side) { var b = S.battle; return Object.keys(b.units).map(function (id) { return b.units[id]; }).filter(function (u) { return u.side === side && u.alive; }); }
    function buildOrder() {
      var b = S.battle, us = unitsAlive('a').concat(unitsAlive('b'));
      var keyed = us.map(function (u) { return { u: u, v: u.spd + Math.floor(S.rng() * 4) + (b.surprise && b.round === 1 && u.side === 'b' ? 20 : 0) }; });
      keyed.sort(function (x, y) { return y.v - x.v || (x.u.side === y.u.side ? x.u.rank - y.u.rank : x.u.side === 'a' ? -1 : 1); });
      b.order = keyed.map(function (o) { return o.u.id; }); b.roundN = b.order.length;
    }
    function stepBattle(dt) {
      var b = S.battle; b.timer += dt; b.age = (b.age || 0) + dt; b.F.update(dt);
      b.foes.forEach(function (u) { if (u.corpse && !b.F.rankOf(u.id)) { u.corpse = false; u.gone = 0.001; emit({ kind: 'crumble', unit: u.id }); } });
      placeBattle(false);
      b.foes.forEach(function (u) { if (u.appear < 1) u.appear = Math.min(1, u.appear + dt / 700); });
      if (b.phase === 'intro') { if (b.timer >= 1100) { b.phase = 'round'; b.timer = 0; } return; }
      if (b.phase === 'round') { b.round++; buildOrder(); emit({ kind: 'round', battle: b.id, round: b.round, order: b.order.slice() }); b.phase = 'next'; return; }
      if (b.phase === 'next') {
        while (b.order.length && !(b.units[b.order[0]] && b.units[b.order[0]].alive)) b.order.shift();
        if (!b.order.length) { b.phase = 'round'; return; }
        var u = b.units[b.order.shift()]; b.cur = u.id; u.guard = Math.max(0, u.guard - 1);
        emit({ kind: 'turn', battle: b.id, unit: u.id, side: u.side });
        if (u.stun) { u.stun = 0; b.phase = 'post'; b.timer = 0; b.note = { unit: u.id, text: 'Stunned' }; emit({ kind: 'stunned', unit: u.id }); return; }
        if (u.side === 'a') { b.phase = 'pick'; b.picking = true; b.sel = firstUsable(u); b.tsel = 0; b.stage = 'skill'; return; }
        commit(u, u.side === 'a' ? autoHero(u) : enemyAI(u));
        return;
      }
      if (b.phase === 'pick') {
        if (!S.auto) { b.autoPick = null; return; }
        var cu = b.units[b.cur];
        if (!b.autoPick) { b.autoPick = autoHero(cu); b.autoT = 0; showPick(cu, b.autoPick); }
        b.autoT += dt; if (b.autoT >= P.autoPickMs / P.speed) { var ap = b.autoPick; b.autoPick = null; b.picking = false; commit(cu, ap); }
        return; }
      if (b.phase === 'act') { stepAct(dt); return; }
      if (b.phase === 'post') { if (b.timer >= 380 / P.speed) { b.note = null; b.cur = null; if (!checkBattleEnd()) { b.phase = 'next'; b.timer = 0; } } return; }
      if (b.phase === 'outro') { if (b.timer >= 1200) finishBattle(); return; }
    }
    /* An action: {kind: 'skill', skill, target} | {kind: 'move', target (ally id)} | {kind: 'pass'} | {kind: 'flee'} */
    function commit(u, action) {
      var b = S.battle;
      var a2 = call('chooseAction', u, action, { battle: b.id, round: b.round, fight: b.F, api: api });
      if (a2 && typeof a2 === 'object' && a2.kind) action = a2;
      action = action || { kind: 'pass' };
      // the module re-checks rank rules for whatever comes back (an addon may only pick from what A-24 allows)
      if (action.kind === 'skill') {
        var sk = C.skills[action.skill];
        if (!sk || u.skills.indexOf(action.skill) < 0 || !b.F.canUse(u.id, action.skill) || (!sk.self && b.F.targets(u.id, action.skill).indexOf(action.target) < 0)) {
          stats.illegal++; emit({ kind: 'illegal', unit: u.id, skill: action.skill, target: action.target }); action = { kind: 'pass', reason: 'illegal' };
        }
      }
      if (action.kind === 'skill' && C.skills[action.skill].self) action.target = u.id;
      if (action.kind === 'move' && b.F.moveTargets(u.id).indexOf(action.target) < 0) { stats.illegal++; action = { kind: 'pass', reason: 'illegal' }; }
      b.picking = false; b.action = action;
      var tn = action.target && b.units[action.target] ? b.units[action.target].name : '';
      b.lines = (b.lines || []).concat([u.name + ': ' + (action.kind === 'skill' ? C.skills[action.skill].name + (C.skills[action.skill].self || C.skills[action.skill].multi ? '' : ' \u2192 ' + tn) : action.kind === 'move' ? 'moves past ' + tn : action.kind === 'flee' ? 'tries to flee' : 'waits')]).slice(-3); b.phase = 'act'; b.timer = 0; b.applied = false; stats.actions++; S.stats.actions++;
      var anim = action.kind === 'skill' ? (C.skills[action.skill].anim || 'attack') : action.kind === 'move' ? 'walk' : action.kind === 'flee' ? 'walk' : 'guard';
      u.act = { anim: anim, t: 0, dur: P.actMs / P.speed, kind: action.kind };
      emit({ kind: 'action', battle: b.id, unit: u.id, side: u.side, rank: b.F.rankOf(u.id), action: action.kind, skill: action.skill || null, target: action.target || null, reason: action.reason || null });
      call('onAction', { unit: u, action: action, rank: b.F.rankOf(u.id) }, api);
    }
    function stepAct(dt) {
      var b = S.battle, u = b.units[b.cur], a = b.action; u.act.t += dt;
      var k = u.act.t / u.act.dur;
      if (!b.applied && k >= 0.42) { b.applied = true; apply(u, a); }
      if (k >= 1) { u.act = null; b.phase = 'post'; b.timer = 0; }
    }
    function apply(u, a) {
      var b = S.battle, F = b.F;
      if (a.kind === 'pass') { b.note = { unit: u.id, text: a.reason === 'illegal' ? 'Cannot act' : a.reason ? a.reason : 'Waits' }; return; }
      if (a.kind === 'flee') { if (S.rng() < P.flee) { b.ended = 'fled'; b.phase = 'outro'; b.timer = 0; S.stats.fled++; say('The party flees!', 'warn', 1400); emit({ kind: 'flee', ok: true }); } else { b.note = { unit: u.id, text: 'Cannot escape' }; emit({ kind: 'flee', ok: false }); } return; }
      if (a.kind === 'move') { var mr = F.swap(u.id, a.target); if (!mr.ok) { stats.illegal++; b.note = { unit: u.id, text: 'Cannot move' }; return; } emit({ kind: 'swap', a: u.id, b: a.target }); return; }
      // A-24 resolves the reach at this moment (and does the push / pull / swap / self step); the game applies its own effect to r.hit
      var sk = C.skills[a.skill], r = F.act(u.id, a.skill, sk.self ? u.id : a.target);
      if (!r.ok) { stats.illegal++; b.note = { unit: u.id, text: 'Out of reach' }; emit({ kind: 'refused', unit: u.id, skill: a.skill, why: r.why }); return; }
      if (r.moves && r.moves.length) emit({ kind: 'moves', unit: u.id, skill: a.skill, moves: r.moves });
      var targets = r.hit.map(function (id) { return b.units[id]; });
      targets.forEach(function (t) {
        if (!t) return;
        if (sk.guard) { t.guard = sk.guard + 1; b.note = { unit: t.id, text: 'Guarding' }; emit({ kind: 'guard', unit: t.id }); return; }
        if (sk.heal) { var hv = rint(S.rng, sk.heal[0], sk.heal[1]); hpChange(t, Math.min(hv, t.max - t.hp), 'heal', u, false); return; }
        if (!sk.dmg) return;
        var hit = t.corpse ? 1 : clamp((sk.acc || 85) - t.dodge, 5, 97) / 100;
        if (S.rng() >= hit) { t.note = 'Miss'; emit({ kind: 'miss', unit: u.id, target: t.id, skill: a.skill }); call('onHit', { kind: 'miss', target: t.id, source: u.id, skill: a.skill, amount: 0, hpBefore: t.hp, hpAfter: t.hp, crit: false, killed: false }, api); t.hurt = 1; t.missT = 1; return; }
        var cc = (sk.crit || 0) + (u.crit || 0); cc = num(call('modCrit', cc, { attacker: u.id, side: u.side, target: t.id, light: S.light }, api), cc);
        if (P.light !== 'off' && u.side === 'b') cc += [0, 2, 4, 7, 10][lightTier()];
        var crit = !t.corpse && S.rng() * 100 < cc;
        var d = rint(S.rng, sk.dmg[0], sk.dmg[1]) * (crit ? 1.5 : 1) * (1 - (t.prot || 0)) * (t.guard ? 0.5 : 1);
        d = Math.max(1, Math.round(d));
        hpChange(t, -d, a.skill, u, crit);
        if (t.alive && !t.corpse && sk.stun && S.rng() * 100 < sk.stun) { t.stun = 1; emit({ kind: 'stun', unit: t.id }); t.note = 'Stunned'; }
      });
    }
    function hpChange(t, delta, source, by, crit) {
      var before = t.hp; t.hp = clamp(t.hp + delta, 0, t.max); var amount = t.hp - before;
      if (amount < 0) { t.hurt = 1; t.flash = 1; }
      var killed = before > 0 && t.hp <= 0;
      var ev = { kind: amount >= 0 ? 'heal' : 'damage', target: t.id, side: t.side, source: by ? by.id : source, skill: source, amount: Math.abs(amount), hpBefore: before, hpAfter: t.hp, crit: !!crit, killed: killed, corpse: !!t.corpse };
      if (P.numbers !== 'off' && amount !== 0) pops.push({ id: t.id, text: amount < 0 ? String(-amount) : '+' + amount, kind: amount < 0 ? (crit ? 'crit' : 'damage') : 'heal', t: 0, dur: 1100, dx: (pops.length % 3 - 1) * 10 });
      if (killed) fall(t);
      emit(Object.assign({ kind: 'hp' }, ev, { kind: 'hp', change: ev.kind }));
      call('onHit', ev, api);
      return amount;
    }
    function fall(t) {
      var b = S.battle;
      if (t.corpse) { t.corpse = false; t.alive = false; t.gone = 0.001; if (b) b.F.clearCorpse(t.id); emit({ kind: 'corpseGone', unit: t.id }); return; }
      t.alive = false; t.dead = 0.001;
      if (t.side === 'a') { S.stats.heroDeaths++; emit({ kind: 'heroDown', unit: t.id, name: t.name }); logLine(t.name + ' has fallen.'); say(t.name + ' has fallen', 'bad', 1800);
        if (b) b.F.remove(t.id); else rerankHeroes(); }
      else { S.stats.kills++; emit({ kind: 'kill', unit: t.id, enemy: t.key });
        if (b && P.corpses !== 'off' && !t.boss) { t.corpse = true; t.rem = 1; t.alive = false; t.hp = Math.max(2, Math.round(t.max * 0.35)); t.max = t.hp; b.F.fall(t.id); }
        else if (b) b.F.remove(t.id); }
    }
    function rerankHeroes() { var hs = living().sort(function (a, b) { return a.rank - b.rank; }); hs.forEach(function (h, i) { h.rank = i + 1; }); placeHeroes(false); }
    function checkWipe() { if (!living().length) { endRun('defeat'); return true; } return false; }
    function checkBattleEnd() {
      var b = S.battle;
      if (!unitsAlive('a').length) { b.ended = 'lost'; b.phase = 'outro'; b.timer = 0; return true; }
      if (!unitsAlive('b').length) { b.ended = 'won'; b.phase = 'outro'; b.timer = 0; say(b.boss ? 'The Stone Colossus falls' : 'Victory', 'good', 1400); return true; }
      return false;
    }
    function finishBattle() {
      var b = S.battle, won = b.ended === 'won';
      // party ranks after the fight are A-24's final line (closed up)
      var line = b.F.line('a'); S.heroes.forEach(function (h) { if (h.alive) h.rank = line.indexOf(h.id) + 1; h.guard = 0; h.stun = 0; h.act = null; });
      emit({ kind: 'battleEnd', battle: b.id, result: b.ended, round: b.round });
      call('onBattleEnd', { battle: b.id, result: b.ended }, api);
      S.battle = null;
      if (b.ended === 'lost') { endRun('defeat'); return; }
      if (won) {
        S.stats.won++;
        var g = 0; b.foes.forEach(function (f) { g += (C.enemies[f.key] || {}).gold || 0; });
        if (b.where === 'corridor' && !b.fromCurio) segAt(b.seg).done = true;
        if (b.where === 'corridor' && b.fromCurio) segAt(b.seg).done = true;
        if (b.room) roomById(S.dg.rooms, b.room).done = true;
        loot({ gold: [g, g] }, b.boss ? 'The Colossus\'s hoard' : 'Spoils', 'battle');
        S.heroes.forEach(function (h) { h.x = h.tx; });
        if (b.boss) { endRun('victory'); return; }
        S.mode = b.where === 'room' ? 'room' : 'walk';
        placeHeroes(false);
        if (b.where === 'room') openChoose();
        return;
      }
      // fled: the foes stay; the party runs back into the current room
      S.mode = 'walk'; S.flee = { t: 0 }; S.face = -1;
      if (b.room) { // fled from the next room's battle: back to the corridor, the room stays uncleared
        var rr = roomById(S.dg.rooms, b.room); rr.visited = true;
        var e2 = S.dg.edges.filter(function (e) { return (e.a === b.room || e.b === b.room) && e.walked; })[0];
        S.flee = { t: 0 };
        if (e2) { var from = e2.a === b.room ? e2.b : e2.a, n = e2.segs.length, back = ROOM_W + n * SEG;
          S.room = from; buildStrip(e2.id); S.px += back; S.cam += back; S.heroes.forEach(function (h) { h.x += back; h.tx += back; }); }
        else { S.flee = null; openChoose(); }
      }
    }
    function endRun(result) {
      if (S.mode === 'end') return;
      S.mode = 'end'; S.result = result; S.prompt = null; S.battle = null; S.flee = null;
      var survivors = living().length;
      emit({ kind: 'end', result: result, gold: S.gold, loot: S.loot, relics: S.relics, survivors: survivors });
      say(result === 'victory' ? 'Expedition complete' : result === 'defeat' ? 'The party is lost' : 'The party retreats', result === 'victory' ? 'good' : 'bad', 4000);
      call('onEnd', result, { gold: S.gold, loot: S.loot, relics: S.relics, survivors: survivors, stats: copy(S.stats) });
    }

    /* ---------- battle choices: enemies (data weights) and the autoplayer's heroes ---------- */
    function usableSkills(u) { var F = S.battle.F; return u.skills.filter(function (s) { var sk = C.skills[s]; return sk && F.canUse(u.id, s); }); }
    function showPick(u, a) {   // put the autoplayer's choice on the pick UI (the same screen a player sees)
      var b = S.battle, list = u.skills; b.stage = 'target';
      if (a.kind === 'skill') b.sel = list.indexOf(a.skill); else b.sel = ['move', 'pass', 'flee'].indexOf(a.kind) + 4;
      if (b.sel < 0) b.sel = 5;
      b.tlist = a.target ? [a.target] : []; b.tsel = 0;
      if (a.kind === 'pass' || (a.kind === 'skill' && (C.skills[a.skill].self || C.skills[a.skill].multi))) b.stage = 'skill';
    }
    function firstUsable(u) { var list = u.skills, us = usableSkills(u); for (var i = 0; i < list.length; i++) if (us.indexOf(list[i]) >= 0) return i; return 4; }
    function enemyAI(u) {
      var b = S.battle, us = usableSkills(u);
      if (!us.length) { var mt = b.F.moveTargets(u.id).filter(function (id) { return b.units[id].corpse || b.F.rankOf(id) < b.F.rankOf(u.id); }); return mt.length ? { kind: 'move', target: mt[0] } : { kind: 'pass' }; }
      var sId = pickW(us.map(function (s) { return { s: s, w: C.skills[s].w || 1 }; }), S.rng()).s, sk = C.skills[sId];
      if (sk.self || sk.multi) return { kind: 'skill', skill: sId, target: sk.self ? u.id : b.F.targets(u.id, sId)[0] };
      var ts = b.F.targets(u.id, sId).map(function (id) { return b.units[id]; });
      if (sk.heal) { ts.sort(function (x, y) { return x.hp / x.max - y.hp / y.max; }); return { kind: 'skill', skill: sId, target: ts[0].id }; }
      var pick = pickW(ts.map(function (t) { return { t: t, w: 1 + 2 * (1 - t.hp / t.max) + (t.corpse ? -0.7 : 0) }; }), S.rng()).t;
      return { kind: 'skill', skill: sId, target: pick.id };
    }
    function autoHero(u) {
      var b = S.battle, F = b.F, us = usableSkills(u), best = null, bestV = -1;
      function consider(v, act) { if (v > bestV) { bestV = v; best = act; } }
      us.forEach(function (sId) {
        var sk = C.skills[sId];
        if (sk.self) { if (sk.guard) consider(u.hp / u.max < 0.5 && F.rankOf(u.id) === 1 ? 4 : 0.5, { kind: 'skill', skill: sId, target: u.id }); return; }
        var ts = F.targets(u.id, sId).map(function (id) { return b.units[id]; });
        if (!ts.length) return;
        if (sk.heal) { ts.forEach(function (t) { var miss = t.max - t.hp; var v = miss >= (sk.heal[0] + sk.heal[1]) / 2 && t.hp / t.max < 0.55 ? 8 + miss / 4 : sk.multi ? living().reduce(function (a, h) { return a + Math.min(h.max - h.hp, sk.heal[1]); }, 0) / 6 : 0; if (sk.move && F.rankOf(u.id) <= 1) v -= 2; consider(v, { kind: 'skill', skill: sId, target: t.id }); }); return; }
        var avg = (sk.dmg[0] + sk.dmg[1]) / 2;
        ts.forEach(function (t) {
          var hit = t.corpse ? 1 : clamp((sk.acc || 85) - t.dodge, 5, 97) / 100, dmg = avg * (1 - (t.prot || 0));
          var v = sk.multi ? ts.reduce(function (a, x) { return a + (x.corpse ? 0.3 : 1) * dmg * hit; }, 0) : hit * Math.min(dmg, t.hp) * (t.corpse ? 0.3 : 1);
          if (!t.corpse && t.hp <= sk.dmg[1] * (1 - (t.prot || 0))) v += 3;
          if (sk.stun && !t.corpse) v += 2 * sk.stun / 100;
          if (sk.move && sk.move > 0 && F.rankOf(u.id) === 1 && living().length > 1) v -= 1;
          consider(v, { kind: 'skill', skill: sId, target: t.id });
        });
      });
      if (best) return best;
      // nothing usable from here: step toward a rank that has a skill (swap with the neighbour on that side)
      var mt = F.moveTargets(u.id); if (mt.length) { var home = C.party.map(function (p) { return p.cls; }).indexOf(u.key) + 1, r = F.rankOf(u.id), want = home > r ? r + 1 : r - 1;
        var t = mt.filter(function (id) { return F.rankOf(id) === want; })[0] || mt[0]; return { kind: 'move', target: t }; }
      return { kind: 'pass' };
    }

    /* ---------- exploration autoplayer ---------- */
    function autoExplore() {
      if (S.mode === 'end' || S.battle) return;
      if (P.light !== 'off' && S.light < P.autoTorchBelow && S.supplies.torch > 0) useTorch();
      var pr = S.prompt;
      if (pr) {
        if (S.autoWait == null) { S.autoWait = 30; return; }   // half a second so a viewer can read the prompt
        if (--S.autoWait > 0) return; S.autoWait = null;
        if (pr.kind === 'trap') return resolvePrompt(0);
        if (pr.kind === 'curio') { var cu = C.curios[pr.curio]; return resolvePrompt(cu.needs && S.supplies[cu.needs] <= 0 ? 1 : 0); }
        if (pr.kind === 'choose') {
          var idx = autoChoose(pr.opts); pr.sel = idx; return resolvePrompt(idx);
        }
        return;
      }
      if (!S.flee && !S.strip.edge) { openChoose(); return; }   // the path list was closed (X): autoplay reopens it rather than wait
      S.held.right = !S.flee; S.held.left = false;
    }
    function autoChoose(opts) {
      var si = -1, i; for (i = 0; i < opts.length; i++) if (opts[i].kind === 'scout') si = i;
      if (si >= 0) return si;
      var best = -1, bestV = 1e9;
      opts.forEach(function (o, j) {
        if (o.kind !== 'path') return;
        var p = pathTo(S.dg, o.to, S.dg.boss); if (!p) return;
        var r = roomById(S.dg.rooms, o.to), v = p.length * 10 + (r.visited ? 6 : 0);
        if (r.scouted && !r.done && r.ev.kind === 'curio') { var cu = C.curios[r.ev.curio]; if (!cu.needs || S.supplies[cu.needs] > 0) v -= 4; }
        if (v < bestV) { bestV = v; best = j; } });
      return best >= 0 ? best : 0;
    }

    // A-24's aim markers follow the pick UI (set in the step so a ?t= still shows them)
    function syncAim() {
      var b = S.battle; if (!b) return;
      if (b.phase !== 'pick') { b.F.rp.aim(null); return; }
      var cu = b.units[b.cur], acts = pickActs(cu), sel = acts[b.sel], tgt = b.stage === 'target' && b.tlist ? b.tlist[b.tsel] : null;
      if (sel && sel.skill && sel.ok) b.F.rp.aim(cu.id, sel.skill, tgt); else if (sel && sel.id === 'move' && sel.ok) b.F.rp.aim(cu.id, '__move', tgt); else b.F.rp.aim(null);
    }
    /* ---------- update (one fixed step) ---------- */
    function update(dt) {
      if (!S) return;
      dt = dt > 0 ? Math.min(dt, 50) : 0;
      if (dt <= 0) { syncArt(0); return; }
      S.t += dt; S.frame++;
      if (S.banner) { S.banner.t += dt; if (S.banner.t >= S.banner.dur) S.banner = null; }
      S.fx = S.fx.filter(function (f) { f.t += dt; return f.t < f.dur; });
      pops = pops.filter(function (p) { p.t += dt; return p.t < p.dur; });
      if (S.battle && S.battle.deny) { S.battle.deny.t += dt; if (S.battle.deny.t > 1100) S.battle.deny = null; }
      if (S.mode !== 'end') {
        if (S.auto) { if (!S.battle) autoExplore(); }
        if (S.battle) stepBattle(dt); else if (S.mode !== 'end') stepExplore(dt);
      }
      // unit motion (eased slides to their rank slots, hurt recoil, fall), all in the step so ?t= stills equal play
      var all = S.heroes.slice(); if (S.battle) S.battle.foes.forEach(function (f) { all.push(f); });
      all.forEach(function (u) {
        if (u.x !== u.tx) { var d = u.tx - u.x, mv = 520 * dt / 1000; u.x = Math.abs(d) <= mv ? u.tx : u.x + Math.sign(d) * mv; u.sliding = Math.abs(d) > 2; } else u.sliding = false;
        if (u.hurt > 0) u.hurt = Math.max(0, u.hurt - dt / 420);
        if (u.flash > 0) u.flash = Math.max(0, u.flash - dt / 180);
        if (u.missT > 0) u.missT = Math.max(0, u.missT - dt / 700);
        // a fall: 0.65 s sinking into a low dark heap at its own slot; corpses stay as heaps, everyone else then fades out (0.55 s)
        if (!u.alive && u.dead > 0 && u.dead < 1) u.dead = Math.min(1, u.dead + dt / 650);
        if (!u.alive && !u.corpse && u.dead >= 1 && (u.gone || 0) < 1) u.gone = Math.min(1, (u.gone || 0) + dt / 550);
      });
      if (S.battle) { var bb = S.battle; S.heroes.forEach(function (h) { if (h.alive) h.face = 1; }); bb.foes.forEach(function (f) { f.face = -1; }); }
      else S.heroes.forEach(function (h) { h.face = S.face; });
      var ct = camTarget(); S.cam += (ct - S.cam) * Math.min(1, dt / 260);
      syncAim();
      syncArt(dt);
      call('onUpdate', dt, api);
    }

    /* ---------- input ---------- */
    // key: 'left' | 'right' | 'up' | 'down' | 'ok' | 'back' | 'torch' | '1'..'4' | 'move' | 'pass' | 'flee'
    var ACTS = ['s0', 's1', 's2', 's3', 'move', 'pass', 'flee'];
    function press(key) {
      if (!S || S.mode === 'end') return false;
      if (key === 'torch') return useTorch();
      var b = S.battle;
      if (b && b.phase === 'pick' && !S.auto) return pickKey(b, key);
      if (b) return false;
      var pr = S.prompt;
      if (pr) {
        var n = pr.opts.length;
        if (key === 'up' || (key === 'left' && pr.kind !== 'choose')) { pr.sel = (pr.sel + n - 1) % n; return true; }
        if (key === 'down' || (key === 'right' && pr.kind !== 'choose')) { pr.sel = (pr.sel + 1) % n; return true; }
        if (key === 'ok') { resolvePrompt(pr.sel); return true; }
        if (key === 'back' && pr.kind !== 'choose') { resolvePrompt(n - 1); return true; }
        if (key === 'back' && pr.kind === 'choose') { S.prompt = null; return true; }
        if (/^[1-9]$/.test(key) && +key <= n) { pr.sel = +key - 1; resolvePrompt(pr.sel); return true; }
        return false;
      }
      if (key === 'ok' && S.mode === 'room' && inRoomL()) { openChoose(); return true; }
      if (key === 'ok' && S.strip.edge && inRoomL()) { openChoose(); return true; }
      return false;
    }
    function inRoomL() { return S.px - 1.5 * SP < ROOM_W - 120; }
    function pickActs(u) { var b = S.battle, us = usableSkills(u); return ACTS.map(function (a, i) {
      if (i < 4) { var s = u.skills[i]; return { id: a, skill: s, ok: !!s && us.indexOf(s) >= 0 }; }
      if (a === 'move') return { id: a, ok: b.F.moveTargets(u.id).length > 0 };
      if (a === 'flee') return { id: a, ok: !b.boss };
      return { id: a, ok: true }; }); }
    function pickTargets(u, act) { var b = S.battle; if (act.id === 'move') return b.F.moveTargets(u.id); var sk = C.skills[act.skill]; if (sk.self) return [u.id];
      var ts = b.F.targets(u.id, act.skill).slice(); ts.sort(function (x, y) { return b.F.rankOf(x) - b.F.rankOf(y); }); return ts; }
    function deny(b, u, i) {
      var sk = C.skills[u.skills[i]], r = b.F.rankOf(u.id), why = i >= 4 ? (i === 6 ? 'No fleeing from this fight' : 'Nobody to swap with') : sk && sk.from.indexOf(r) < 0 ? 'Rank ' + r + ' cannot use ' + sk.name + ' (from ' + sk.from.join('-') + ')' : (sk ? sk.name : 'It') + ' has nothing in reach';
      b.deny = { i: i, text: why, t: 0 };
    }
    function pickKey(b, key) {
      var u = b.units[b.cur], acts = pickActs(u);
      if (b.stage === 'skill') {
        if (/^[1-4]$/.test(key)) { var i0 = +key - 1; if (!acts[i0].ok) { deny(b, u, i0); return true; } b.sel = i0; key = 'ok'; }
        if (key === 'move' || key === 'pass' || key === 'flee') { b.sel = ACTS.indexOf(key); key = 'ok'; }
        if (key === 'left' || key === 'right') { var d = key === 'left' ? -1 : 1; for (var j = 1; j <= 7; j++) { var c = (b.sel + d * j + 70) % 7; if (acts[c].ok) { b.sel = c; break; } } return true; }
        if (key === 'ok') {
          var a = acts[b.sel]; if (!a || !a.ok) { deny(b, u, b.sel); return true; }
          if (a.id === 'pass') { commit(u, { kind: 'pass' }); return true; }
          if (a.id === 'flee') { commit(u, { kind: 'flee' }); return true; }
          var ts = pickTargets(u, a);
          if (a.id !== 'move' && (C.skills[a.skill].self || C.skills[a.skill].multi)) { commit(u, { kind: 'skill', skill: a.skill, target: ts[0] }); return true; }
          b.stage = 'target'; b.tlist = ts; b.tsel = 0;
          // default target: the weakest legal foe, or the most hurt ally for heals
          var best = 0; ts.forEach(function (id, i) { var t = b.units[id], s = t.hp / t.max - (t.corpse ? 1 : 0) * -0.5; var bs = b.units[ts[best]]; if (s < bs.hp / bs.max) best = i; }); b.tsel = a.id === 'move' ? 0 : best;
          return true;
        }
        return false;
      }
      if (b.stage === 'target') {
        var n = b.tlist.length;
        if (key === 'left' || key === 'up') { b.tsel = (b.tsel + n - 1) % n; return true; }
        if (key === 'right' || key === 'down') { b.tsel = (b.tsel + 1) % n; return true; }
        if (key === 'back') { b.stage = 'skill'; return true; }
        if (key === 'ok') { var a2 = acts[b.sel], tid = b.tlist[b.tsel]; commit(u, a2.id === 'move' ? { kind: 'move', target: tid } : { kind: 'skill', skill: a2.skill, target: tid }); return true; }
        if (/^[1-4]$/.test(key)) { b.stage = 'skill'; return pickKey(b, key); }
        return false;
      }
      return false;
    }
    // a tap / click: zones from the last drawn frame (HUD buttons, units, prompt rows)
    function tap(x, y) {
      if (!S) return false; var zs = S.zones || [];
      for (var i = zs.length - 1; i >= 0; i--) { var z = zs[i]; if (x >= z.x && x <= z.x + z.w && y >= z.y && y <= z.y + z.h) return tapZone(z); }
      return false;
    }
    function tapZone(z) {
      var b = S.battle;
      if (z.kind === 'act' && b && b.phase === 'pick') { if (b.stage === 'target' && b.sel === z.i) return true; b.stage = 'skill'; b.sel = z.i; return pickKey(b, 'ok'); }
      if (z.kind === 'unit' && b && b.phase === 'pick' && b.stage === 'target') { var ti = b.tlist.indexOf(z.id); if (ti < 0) return false; b.tsel = ti; return pickKey(b, 'ok'); }
      if (z.kind === 'opt' && S.prompt) { S.prompt.sel = z.i; resolvePrompt(z.i); return true; }
      if (z.kind === 'torch') return useTorch();
      if (z.kind === 'path' && !b && !S.prompt) { openChoose(); return true; }
      return false;
    }
    function setHeld(o) { if (!S) return; S.held.left = !!o.left; S.held.right = !!o.right; }
    function setAuto(on) { if (!S) return; S.auto = !!on; if (!on) { S.held.right = false; S.held.left = false; S.autoWait = null; } }

    /* ---------- reading the state ---------- */
    function units() { var a = S.heroes.slice(); if (S.battle) a = a.concat(S.battle.foes); return a; }
    function state() {
      if (!S) return null; var b = S.battle;
      return { seed: S.seed, t: Math.round(S.t), frame: S.frame, mode: S.mode, result: S.result, room: S.room, edge: S.strip ? S.strip.edge : null, px: Math.round(S.px), light: Math.round(S.light * 10) / 10,
        lightTier: lightTier(), supplies: copy(S.supplies), gold: S.gold, loot: S.loot, relics: S.relics, auto: S.auto, prompt: S.prompt ? { kind: S.prompt.kind, sel: S.prompt.sel, opts: S.prompt.opts.map(function (o) { return o.label || o; }) } : null,
        heroes: S.heroes.map(function (h) { return { id: h.id, cls: h.key, name: h.name, hp: h.hp, max: h.max, rank: h.alive ? (b ? b.F.rankOf(h.id) : h.rank) : 0, alive: h.alive, x: Math.round(h.x) }; }),
        battle: b ? { id: b.id, phase: b.phase, round: b.round, cur: b.cur, surprise: b.surprise, boss: b.boss, order: b.order.slice(), stage: b.stage || null,
          foes: b.foes.map(function (f) { return { id: f.id, key: f.key, hp: f.hp, max: f.max, rank: (f.alive || f.corpse) ? b.F.rankOf(f.id) : 0, alive: f.alive, corpse: f.corpse, x: Math.round(f.x) }; }),
          lineA: b.F.line('a'), lineB: b.F.line('b') } : null,
        rooms: S.dg.rooms.filter(function (r) { return r.visited; }).length, roomsTotal: S.dg.rooms.length, stats: copy(S.stats) };
    }
    function hash() { var s = JSON.stringify(state()) + '|' + S.rng.state(); return hashStr(s).toString(16); }

    var api = {
      version: VERSION, idle: !!options.idle, start: start, update: update, press: press, tap: tap, setHeld: setHeld, setAuto: setAuto, useTorch: useTorch,
      state: state, hash: hash, events: function () { return events.slice(); }, stats: function () { var o = copy(stats); o.drawErrors = stats.drawErrors; return o; },
      params: function () { return copy(P); }, content: function () { return C; }, raw: function () { return S; },
      units: units, heroes: function () { return S ? S.heroes : []; }, foes: function () { return S && S.battle ? S.battle.foes : []; }, battle: function () { return S ? S.battle : null; },
      fight: function () { return S && S.battle ? S.battle.F : null; }, dungeon: function () { return S ? S.dg : null; },
      mode: function () { return S ? S.mode : null; }, ended: function () { return !!S && S.mode === 'end'; }, result: function () { return S ? S.result : null; },
      pickActs: function () { var b = S && S.battle; return b && b.phase === 'pick' ? pickActs(b.units[b.cur]) : null; },
      autoAction: function (u) { return S.battle ? (u.side === 'a' ? autoHero(u) : enemyAI(u)) : null; },
      setTouch: function (on) { P.touch = !!on; },
      setNumbers: function (on) { P.numbers = on ? 'on' : 'off'; if (!on) pops = []; },
      setHooks: function (h) { for (var kk in h) hooks[kk] = h[kk]; },
      // drawing (section 5)
      attachArt: function (a) { art = a; actors = {}; }, draw: draw, drawWorld: drawWorld, drawDark: drawDark, drawWorldUI: drawWorldUI, drawHUD: drawHUD,
      layout: layoutOf, anchor: anchor, unitRects: unitRects, uiRects: function () { return uiRects.slice(); }, barSlot: barSlot, toScreen: toScreen, view: function () { return lastView; }
    };

    /* ======================= 5. Drawing =======================
     * Screen = the host's canvas in logical px (css px). layoutOf(W, H) splits it into the world VIEW (top) and the HUD (bottom).
     * World units: feet on y = 0, the view shows world y -400..70 and WORLD_W world px across (1280 wide, 1000 on tall screens).
     * Nothing here changes the game state: every moving thing is advanced in update(). */
    var actors = {}, uiRects = [], lastView = null, lastL = null, skin = null, pops = [], cache = {};
    var SERIF = 'Georgia, "Times New Roman", serif';
    function getSkin() { if (skin) return skin; var A = root.GameDNA_Skin; if (A && A.resolve) { try { skin = A.resolve(options.skin || 'gothic'); } catch (e) { skin = null; } } return skin; }
    function layoutOf(W, H) {
      var L;
      if (W / H >= 1.1) {
        var u = Math.min(W / 1280, H / 720), sw = 1280 * u, sh = 720 * u, sx = (W - sw) / 2, sy = (H - sh) / 2;
        L = { mode: 'wide', W: W, H: H, u: u, stage: { x: sx, y: sy, w: sw, h: sh }, view: { x: sx, y: sy, w: sw, h: 470 * u }, worldW: 1280, hud: { x: sx, y: sy + 470 * u, w: sw, h: 250 * u } };
      } else {
        // phones: a tall hall (about 40 % of the screen) seen closer (1000 world px across), the characters drawn 1.15x
        var u2 = clamp(W / 430, 0.82, 1.3), vh = Math.round(clamp(H * 0.4, W * 0.62, W * 0.95)), wv = 1000;
        L = { mode: 'tall', W: W, H: H, u: u2, stage: { x: 0, y: 0, w: W, h: H }, view: { x: 0, y: 0, w: W, h: vh }, worldW: wv, hud: { x: 0, y: vh, w: W, h: H - vh } };
      }
      L.s = L.view.w / L.worldW; L.boost = L.mode === 'tall' ? 1.15 : 1;
      L.top = L.mode === 'tall' ? Math.max(490, L.view.h / L.s - 84) : 400; return L;
    }
    // phones only: a battle's two lines are drawn a little closer together (display only; the world positions never change),
    // eased in over the battle's first 0.5 s and out over its outro, so the whole fight fits the closer view
    function squeeze() {
      var L = lastL, b = S && S.battle; if (!L || L.mode !== 'tall' || !b) return null;
      var lo = b.bx - GAP - 3 * SP - 70, hi = b.bx + GAP + (b.boss ? 44 + 3 * 150 + 36 + 120 : 3 * SPB + 70), mid = (lo + hi) / 2;
      var c = Math.min(1, (L.worldW - 24) / (hi - lo)), e = b.phase === 'outro' ? 1 - clamp(b.timer / 900, 0, 1) : clamp((b.age || 0) / 500, 0, 1);
      e = e * e * (3 - 2 * e); return { mid: b.bx + (mid - b.bx) * e, c: 1 - (1 - c) * e };
    }
    function dispX(x) { var q = squeeze(); return q ? q.mid + (x - q.mid) * q.c : x; }
    function camX() { if (!S) return 0; var q = squeeze(); if (q) return q.mid; var half = lastL ? lastL.worldW / 2 : 640, len = S.strip ? S.strip.len : ROOM_W; return len <= half * 2 ? len / 2 : clamp(S.cam, half - 16, len - half + 16); }
    function toScreen(wx, wy) { var L = lastL; if (!L) return { x: wx, y: wy }; return { x: L.view.x + L.view.w / 2 + (wx - camX()) * L.s, y: L.view.y + (wy + L.top) * L.s }; }
    function devK(ctx) { var m = ctx.getTransform ? ctx.getTransform() : null; return m ? Math.max(1, Math.min(4, Math.round(Math.hypot(m.a, m.b) * 4) / 4)) : 1; }
    function mk(w, h) { var c = typeof OffscreenCanvas !== 'undefined' && !root.document ? new OffscreenCanvas(w, h) : root.document.createElement('canvas'); c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h)); return c; }
    function noise(i, j, s) { var h = Math.imul((i | 0) * 374761393 + (j | 0) * 668265263 + (s | 0) * 2147483647, 1274126177); h ^= h >>> 13; h = Math.imul(h, 1103515245); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
    function flick(seed) { var t = S ? S.t / 1000 : 0; return 0.82 + 0.1 * Math.sin(t * 9.3 + seed) + 0.08 * Math.sin(t * 23.1 + seed * 3.7); }

    /* ---------- art: L-10 heroes and painted foes ---------- */
    function actorOf(u) {
      if (!art || !art.cutout || !u.art) return null;
      var a = actors[u.id]; if (a && a.art === u.art) return a;
      if (!art.cutout.has || !art.cutout.has(u.art)) return null;
      a = art.cutout.actor(u.art, { h: u.h }); a.art = u.art; actors[u.id] = a; return a;
    }
    var ANIM = { attack: 'attack', slash: 'slash', cast: 'cast', guard: 'guard', cheer: 'cast', walk: null };
    function syncArt(dt) {
      if (!S || !art || !art.cutout) return;
      S.heroes.forEach(function (u) {
        var a = actorOf(u); if (!a) return;
        var walking = !S.battle && Math.abs(S.vx) > 1, mv = S.battle ? S.battle.F.moving(u.id) : null;
        if (!u.alive) a.pose('hurt', 0.7);
        else if (u.act && u.act.kind === 'skill' && ANIM[u.act.anim]) a.pose(u.act.anim === 'cheer' && u.art !== 'mage' ? 'guard' : u.art === 'warden' && u.act.anim === 'slash' ? 'attack' : ANIM[u.act.anim], Math.min(1, u.act.t / u.act.dur));   // the warden's big shield: no cross-body slash
        else if (u.act && u.act.kind === 'pass') a.pose('guard', Math.min(1, u.act.t / u.act.dur) * 0.6);
        else if (u.hurt > 0 && !mv) a.pose('hurt', 1 - u.hurt);
        else {
          a.pose(null);
          if (walking) a.loop('walk', { speed: Math.abs(S.vx) / (art.cutout.walkSpeed(u.art) * u.h) });
          else if (mv) a.loop('walk', { speed: 1.1 });
          else a.loop('idle');
        }
        if (u.flash >= 0.99 && u.alive) a.play('hurt', { dur: 420 });
        a.update(dt, { vx: walking ? S.vx : 0, h: u.h, facing: u.face });
      });
    }
    function spriteOf(key, want) {   // painted sprite for want ('left' | 'right'): the painted variant when the art ships one, else a mirror
      var sp = art && art.sprites; if (!sp) return null;
      var meta = (art.meta && art.meta[key]) || { facing: 'right' }, native = sp[key];
      if (!native) return null;
      if (want === meta.facing) return { img: native, flip: false };
      var v = sp[key + '@' + want]; if (v) return { img: v, flip: false };
      return { img: native, flip: true };
    }
    var layer = null, layerG = null;
    function layerFor(w, h) { if (!layer || layer.width < w || layer.height < h) { layer = mk(Math.max(w, layer ? layer.width : 0), Math.max(h, layer ? layer.height : 0)); layerG = layer.getContext('2d'); } return layerG; }
    function drawFoe(ctx, u, L) {
      var s = L.s, p = toScreen(dispX(u.x), 0), sp = spriteOf(u.art, u.face < 0 ? 'left' : 'right');
      var h = u.h * s * L.boost, t = S.t / 1000, k = u.act ? u.act.t / u.act.dur : 0;
      var lunge = u.act && u.act.kind === 'skill' ? Math.sin(Math.PI * clamp((k - 0.15) / 0.55, 0, 1)) * 46 * s : 0;
      var dx = -lunge * (u.face < 0 ? 1 : -1) + u.hurt * u.hurt * 16 * s * (u.face < 0 ? 1 : -1), hov = u.hover ? (u.hover + Math.sin(t * 2.2 + hashStr(u.id) % 7) * 6) * s : 0;
      var breathe = 1 + Math.sin(t * 2.4 + (hashStr(u.id) % 11)) * 0.014, sink = u.alive ? 0 : clamp(u.dead, 0, 1), gone = u.alive ? 0 : clamp(u.gone || 0, 0, 1);
      if (gone >= 1) return;
      var gone0 = gone;
      if (!u.alive) gone = Math.max(gone, clamp((sink - 0.35) / 0.65, 0, 1));
      // a corpse that holds its rank: its painted remains lie across the slot (fading in as the standing body fades out; fading out when the corpse goes)
      if (!u.alive && (u.corpse || u.rem)) {
        var ra = u.corpse ? clamp((sink - 0.35) / 0.65, 0, 1) : 1 - gone0;
        var drew = ra > 0 && drawRemains(ctx, u, L, ra);
        if (!drew && u.corpse && sink >= 1 && !remainsOf(u)) { corpseMark(ctx, p.x, p.y, s, u); return; }   // a foe without painted remains (added content): the old stain and candle
        if (!u.corpse || sink >= 1) return;
      }
      if (!u.alive && gone >= 1) return;
      var x = p.x + dx, y = p.y - hov;
      // contact shadow
      ctx.save(); ctx.globalAlpha = 0.45 * (1 - sink * 0.6); var sh = ctx.createRadialGradient(p.x, p.y, 1, p.x, p.y, h * 0.32); sh.addColorStop(0, 'rgba(0,0,0,0.75)'); sh.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = sh; ctx.beginPath(); ctx.ellipse(p.x, p.y + 2 * s, h * 0.3, h * 0.07, 0, 0, 7); ctx.fill(); ctx.restore();
      if (!sp) { ctx.save(); ctx.fillStyle = '#2a1416'; ctx.beginPath(); ctx.ellipse(x, y - h / 2, h * 0.22, h * 0.48, 0, 0, 7); ctx.fill(); ctx.restore(); return; }
      var img = sp.img, iw = img.width || img.naturalWidth, ih = img.height || img.naturalHeight, sc = h / ih, w = iw * sc;
      // painted action poses (attack, hit; the hit pose is also the falling pose), scaled with the idle sprite and lined up on its body
      var PM = art.meta && art.meta.poses && art.meta.poses[u.art];   // attackEnd: a wind-up pose (the Colossus's raised fists) gives way when the blow lands (k 0.42)
      var pname = !u.alive ? 'hit' : u.act && u.act.kind === 'skill' && k > 0.12 && k < ((PM && PM.attackEnd) || 0.84) ? 'attack' : u.hurt > 0.18 && !(u.missT > 0) ? 'hit' : null;
      var pimg = pname && PM && PM[pname] && u.face < 0 ? art.sprites[u.art + '~' + pname] : null;
      if (pimg && (pimg.width || pimg.naturalWidth)) {
        var bw0 = w, pw = (pimg.width || pimg.naturalWidth) * sc, ph = (pimg.height || pimg.naturalHeight) * sc;
        x += (PM.baseCx - 0.5) * bw0 - (PM[pname].cx - 0.5) * pw; img = pimg; iw = pimg.width || pimg.naturalWidth; ih = pimg.height || pimg.naturalHeight; w = pw; h = ph;
      } else pname = null;
      var dk = devK(ctx), lw = Math.ceil(w * dk) + 4, lh = Math.ceil(h * dk) + 4, g = layerFor(lw, lh);
      g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, Math.min(layer.width, lw + 6), Math.min(layer.height, lh + 6));   // past the used box too: scaled reads sample one px beyond it g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
      g.save(); if (sp.flip) { g.translate(lw, 0); g.scale(-1, 1); } g.imageSmoothingQuality = 'high'; g.drawImage(img, 2, 2, w * dk, h * dk); g.restore();
      g.globalCompositeOperation = 'source-atop';
      if (u.tint) { g.globalAlpha = u.tint === 'colossus' ? 1 : 0.4; g.fillStyle = u.tint === 'colossus' ? 'rgba(30,20,38,0.46)' : u.tint; g.fillRect(0, 0, lw, lh); g.globalAlpha = 1; }
      var dark = Math.max(1 - (u.appear == null ? 1 : u.appear), sink * 0.62);
      if (dark > 0) { g.fillStyle = 'rgba(20,12,18,' + dark.toFixed(3) + ')'; g.fillRect(0, 0, lw, lh); }
      if (u.flash > 0) { g.fillStyle = 'rgba(255,246,228,' + (0.8 * Math.min(1, u.flash * 1.6)).toFixed(3) + ')'; g.fillRect(0, 0, lw, lh); }
      // the warm candle rim on the side facing the party
      g.globalCompositeOperation = 'source-atop'; var rg = g.createLinearGradient(0, 0, lw, 0); rg.addColorStop(0, 'rgba(255,170,90,0.16)'); rg.addColorStop(0.35, 'rgba(255,170,90,0)'); g.fillStyle = rg; g.fillRect(0, 0, lw, lh);
      g.globalCompositeOperation = 'source-over';
      ctx.save();
      var sy = sink > 0 ? 1 : breathe, sxk = 1, dw = lw / dk, dh = lh / dk;   // a falling foe keeps its shape: it recoils, darkens and fades (no squash)
      if (gone > 0) ctx.globalAlpha *= 1 - gone;
      var lean = u.act && u.act.kind === 'skill' ? (k < 0.3 ? -0.07 * k / 0.3 : k < 0.55 ? -0.07 + 0.19 * (k - 0.3) / 0.25 : 0.12 * (1 - (k - 0.55) / 0.45)) : 0;
      if (pname) lean *= 0.3;
      lean -= u.hurt * u.hurt * (pname ? 0.03 : 0.1); lean *= u.face < 0 ? -1 : 1;
      ctx.translate(Math.round((x) * dk) / dk, Math.round((y + sink * 10 * s) * dk) / dk); ctx.rotate(lean * (1 - sink)); ctx.scale(sxk, sy);
      ctx.drawImage(layer, 0, 0, lw, lh, -dw / 2, -dh + 2 / dk, dw, dh);
      ctx.restore();
    }
    // painted remains (generated per foe in round 6, art.meta.remains): same scale as the living foe, at most the foe rank spacing wide
    function remainsOf(u) {
      var R = art && art.meta && art.meta.remains && art.meta.remains[u.art], im = R && art.sprites && art.sprites[u.art + '~fallen'];
      return im && (im.width || im.naturalWidth) ? { R: R, img: im } : null;
    }
    function remainsBox(u, L) {   // screen box of the remains image and of its opaque part
      var r = remainsOf(u); if (!r || !L) return null;
      var s = L.s, q = squeeze(), p = toScreen(dispX(u.x), 0), sc = u.h * s * L.boost / r.R.baseH, bx = r.R.box;
      var iw = (r.img.width || r.img.naturalWidth) * sc, ih = (r.img.height || r.img.naturalHeight) * sc, ow = (bx[2] - bx[0]) * iw, cap = SPB * 1.05 * s * (q ? q.c : 1);
      if (ow > cap) { var f = cap / ow; iw *= f; ih *= f; ow = cap; }
      var x = p.x - ((bx[0] + bx[2]) / 2) * iw, y = p.y + 4 * s - bx[3] * ih;
      return { r: r, x: x, y: y, w: iw, h: ih, ox: x + bx[0] * iw, oy: y + bx[1] * ih, ow: ow, oh: (bx[3] - bx[1]) * ih, foot: p };
    }
    function drawRemains(ctx, u, L, a) {
      var B = remainsBox(u, L); if (!B) return false; var s = L.s, p = B.foot;
      ctx.save(); ctx.globalAlpha *= a;
      var g0 = ctx.createRadialGradient(p.x, p.y, 2, p.x, p.y, B.ow * 0.6); g0.addColorStop(0, 'rgba(10,5,8,0.7)'); g0.addColorStop(1, 'rgba(10,5,8,0)');
      ctx.fillStyle = g0; ctx.beginPath(); ctx.ellipse(p.x, p.y + 3 * s, B.ow * 0.6, 12 * s, 0, 0, 7); ctx.fill();
      if (u.corpse) candle(ctx, B.ox + B.ow * 0.82, B.oy + B.oh * 0.45, s, hashStr(u.id) % 13);   // a votive candle set behind the body
      var dk = devK(ctx), lw = Math.ceil(B.w * dk) + 4, lh = Math.ceil(B.h * dk) + 4, g = layerFor(lw, lh);
      g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, Math.min(layer.width, lw + 6), Math.min(layer.height, lh + 6)); g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
      g.imageSmoothingQuality = 'high'; g.drawImage(B.r.img, 2, 2, B.w * dk, B.h * dk);
      g.globalCompositeOperation = 'source-atop'; g.fillStyle = 'rgba(30,22,30,0.42)'; g.fillRect(0, 0, lw, lh);   // dimmed and cooled: it is dead
      var rg = g.createLinearGradient(0, 0, lw, 0); rg.addColorStop(0, 'rgba(255,170,90,0.12)'); rg.addColorStop(0.4, 'rgba(255,170,90,0)'); g.fillStyle = rg; g.fillRect(0, 0, lw, lh);
      g.globalCompositeOperation = 'source-over';
      ctx.drawImage(layer, 0, 0, lw, lh, Math.round((B.x - 2 / dk) * dk) / dk, Math.round((B.y - 2 / dk) * dk) / dk, lw / dk, lh / dk);
      ctx.restore(); return true;
    }
    // what holds a fallen foe's rank: a dark stain where it fell, a few faint embers of smoke, and a votive candle
    function corpseMark(ctx, x, y, s, u) {
      ctx.save(); var g = ctx.createRadialGradient(x, y, 2, x, y, 58 * s); g.addColorStop(0, 'rgba(10,5,8,0.85)'); g.addColorStop(0.6, 'rgba(14,8,12,0.55)'); g.addColorStop(1, 'rgba(14,8,12,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(x, y + 2 * s, 58 * s, 14 * s, 0, 0, 7); ctx.fill();
      var t = S.t / 1000; for (var j = 0; j < 4; j++) { var k = ((t * 0.35 + j / 4 + (hashStr(u.id) % 7) / 7) % 1), px = x - 14 * s + j * 9 * s + Math.sin(t + j) * 4 * s, py = y - 6 * s - k * 70 * s, r = (6 + 16 * k) * s;
        var sg = ctx.createRadialGradient(px, py, 0, px, py, r); sg.addColorStop(0, 'rgba(70,62,72,' + (0.22 * (1 - k)).toFixed(3) + ')'); sg.addColorStop(1, 'rgba(70,62,72,0)'); ctx.fillStyle = sg; ctx.beginPath(); ctx.arc(px, py, r, 0, 7); ctx.fill(); }
      ctx.restore();
      candle(ctx, x + 22 * s, y + 2 * s, s, hashStr(u.id) % 13);
    }
    // a votive candle beside a corpse that still holds its rank (lit by the module clock)
    function candle(ctx, x, y, s, seed) {
      var cy = y - 16 * s, fl = 0.85 + 0.15 * flick(seed);
      ctx.save(); var sh = ctx.createRadialGradient(x, y, 0, x, y, 10 * s); sh.addColorStop(0, 'rgba(0,0,0,0.55)'); sh.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = sh; ctx.beginPath(); ctx.ellipse(x, y, 10 * s, 3.5 * s, 0, 0, 7); ctx.fill();
      var cg = ctx.createLinearGradient(x - 4 * s, 0, x + 4 * s, 0); cg.addColorStop(0, '#efe2c4'); cg.addColorStop(0.6, '#c9b48e'); cg.addColorStop(1, '#7a6648');
      ctx.fillStyle = cg; ctx.beginPath(); ctx.moveTo(x - 4 * s, y); ctx.lineTo(x - 3.6 * s, cy); ctx.quadraticCurveTo(x, cy - 2.5 * s, x + 3.6 * s, cy); ctx.lineTo(x + 4 * s, y); ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(245,232,205,0.9)'; ctx.beginPath(); ctx.ellipse(x - 1.4 * s, cy + 5 * s, 1.3 * s, 3.6 * s, 0, 0, 7); ctx.fill();
      ctx.fillStyle = '#2a1a10'; ctx.fillRect(x - 0.6 * s, cy - 3.5 * s, 1.2 * s, 3 * s);
      ctx.globalCompositeOperation = 'lighter'; var gl = ctx.createRadialGradient(x, cy - 7 * s, 0, x, cy - 7 * s, 34 * s); gl.addColorStop(0, 'rgba(255,190,100,' + (0.42 * fl).toFixed(3) + ')'); gl.addColorStop(1, 'rgba(255,120,40,0)');
      ctx.fillStyle = gl; ctx.beginPath(); ctx.arc(x, cy - 7 * s, 34 * s, 0, 7); ctx.fill(); ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = '#ffcf70'; ctx.beginPath(); ctx.ellipse(x, cy - 7 * s, 2.6 * s, 5.4 * s * fl, 0, 0, 7); ctx.fill();
      ctx.fillStyle = '#fff4d0'; ctx.beginPath(); ctx.ellipse(x, cy - 6 * s, 1.1 * s, 2.6 * s * fl, 0, 0, 7); ctx.fill();
      ctx.restore();
    }
    function drawHero(ctx, u, L) {
      var s = L.s, p = toScreen(dispX(u.x), 0), a = actorOf(u), k = u.act ? u.act.t / u.act.dur : 0, hb = u.h * s * L.boost;
      var step = u.act && u.act.kind === 'skill' && u.act.anim !== 'cast' && u.act.anim !== 'guard' && u.act.anim !== 'cheer' ? Math.sin(Math.PI * clamp((k - 0.1) / 0.6, 0, 1)) * 40 * s : 0;
      var x = p.x + step * u.face - u.hurt * u.hurt * 14 * s * u.face;
      if (!u.alive) {   // a fallen hero sinks into a dark heap at its own slot, then fades (never stacked, never left under the living)
        var sink = clamp(u.dead, 0, 1), gone = Math.max(clamp(u.gone || 0, 0, 1), clamp((sink - 0.35) / 0.65, 0, 1)); if (gone >= 1 || !a) return;
        ctx.save(); ctx.globalAlpha *= 1 - gone; ctx.translate(p.x, p.y); ctx.scale(1 - 0.35 * sink, 1 - 0.58 * sink); ctx.translate(-p.x, -p.y);
        if ('filter' in ctx) ctx.filter = 'brightness(' + (1 - 0.6 * sink).toFixed(3) + ') saturate(' + (1 - 0.5 * sink).toFixed(3) + ')';
        a.draw(ctx, p.x, p.y, { h: hb, facing: u.face, flash: 0, light: null, shadow: false }); ctx.restore(); return;
      }
      if (a && a.draw(ctx, x, p.y, { h: hb, facing: u.face, flash: 'auto', light: 'auto', swoosh: false, shadowAlpha: 0.5 })) return;
      ctx.save(); ctx.fillStyle = '#3a3240'; ctx.beginPath(); ctx.ellipse(x, p.y - u.h * s / 2, u.h * s * 0.18, u.h * s * 0.48, 0, 0, 7); ctx.fill(); ctx.restore();
    }

    /* ---------- scenery ---------- */
    function brickTex(k, kind) {
      var key = kind + k; if (cache[key]) return cache[key];
      var T = 256, c = mk(T * k, T * k), g = c.getContext('2d'); g.scale(k, k);
      var room = kind === 'room', bh = room ? 42 : 28, bw = room ? 112 : 64, base = room ? [52, 44, 46] : [44, 37, 36];
      g.fillStyle = 'rgb(14,10,10)'; g.fillRect(0, 0, T, T);
      for (var row = 0; row * bh < T; row++) {
        var off = (row % 2) * bw / 2;
        for (var col = -1; col * bw < T + bw; col++) {
          var x = col * bw + off, y = row * bh, n = noise(col + (row % 2) * 31, row, room ? 5 : 3), v = 0.72 + n * 0.45;
          var gr = g.createLinearGradient(x, y, x, y + bh); var c0 = base.map(function (q) { return Math.round(q * v * 1.25); }), c1 = base.map(function (q) { return Math.round(q * v * 0.7); });
          gr.addColorStop(0, 'rgb(' + c0 + ')'); gr.addColorStop(1, 'rgb(' + c1 + ')'); g.fillStyle = gr;
          var ins = 2.2, rr = 3;
          for (var wrap = -1; wrap <= 1; wrap++) { var xx = x + wrap * T; g.beginPath(); g.roundRect ? g.roundRect(xx + ins, y + ins, bw - ins * 2, bh - ins * 2, rr) : g.rect(xx + ins, y + ins, bw - ins * 2, bh - ins * 2); g.fill();
            g.fillStyle = 'rgba(255,230,200,' + (0.05 + n * 0.05) + ')'; g.fillRect(xx + ins + 1, y + ins, bw - ins * 2 - 2, 1.4); g.fillStyle = gr; }
          // pits, cracks and moss
          for (var q = 0; q < 6; q++) { var px = x + noise(col, row, q + 9) * bw, py = y + noise(row, col, q + 17) * bh; g.fillStyle = 'rgba(0,0,0,' + (0.18 + noise(q, col, row) * 0.2) + ')'; g.fillRect(((px % T) + T) % T, py, 1.6, 1.2); }
          if (noise(col, row, 77) < (room ? 0.22 : 0.12)) { g.fillStyle = 'rgba(70,86,48,0.35)'; g.beginPath(); g.ellipse(((x + bw * 0.3) % T + T) % T, y + bh - 3, bw * 0.28, 4, 0, 0, 7); g.fill(); }
          if (noise(col, row, 51) < 0.1) { g.strokeStyle = 'rgba(0,0,0,0.5)'; g.lineWidth = 0.9; g.beginPath(); var cx0 = ((x + bw * noise(row, col, 3)) % T + T) % T; g.moveTo(cx0, y + 3); g.lineTo(cx0 + 4, y + bh * 0.5); g.lineTo(cx0 - 2, y + bh - 3); g.stroke(); }
        }
      }
      cache[key] = c; return c;
    }
    function floorTex(k, kind) {
      var key = 'floor' + kind + k; if (cache[key]) return cache[key];
      var T = 256, H = 110, c = mk(T * k, H * k), g = c.getContext('2d'); g.scale(k, k);
      g.fillStyle = '#0e0a09'; g.fillRect(0, 0, T, H);
      var rows = [[0, 26, 48], [26, 34, 56], [60, 50, 64]];
      rows.forEach(function (R, ri) { var y = R[0], h = R[1], w = kind === 'room' ? R[2] * 1.4 : R[2], off = ri * 19;
        for (var x = -w; x < T + w; x += w) { var n = noise(Math.round((x + off) / w), ri, kind === 'room' ? 8 : 4), v = 0.65 + n * 0.5, xx = x + off;
          var gr = g.createLinearGradient(0, y, 0, y + h), b = kind === 'room' ? [56, 50, 52] : [50, 42, 38];
          gr.addColorStop(0, 'rgb(' + b.map(function (q) { return Math.round(q * v * (0.75 + ri * 0.15)); }) + ')'); gr.addColorStop(1, 'rgb(' + b.map(function (q) { return Math.round(q * v * 0.5); }) + ')');
          g.fillStyle = gr;
          for (var wrap = -1; wrap <= 1; wrap++) { var x2 = xx + wrap * T; g.beginPath(); g.moveTo(x2 + 2, y + 2); g.lineTo(x2 + w - 2, y + 2); g.lineTo(x2 + w - 2 + ri * 2, y + h - 1.5); g.lineTo(x2 + 2 + ri * 2, y + h - 1.5); g.closePath(); g.fill();
            g.fillStyle = 'rgba(255,220,180,0.07)'; g.fillRect(x2 + 3, y + 2, w - 6, 1.2); g.fillStyle = gr; }
        } });
      cache[key] = c; return c;
    }
    function fillTex(ctx, tex, k, x0, y0, w, h, ox, oy, scale) {   // tile `tex` (made at device scale k) into a screen rect, offset by world ox
      var tw = tex.width / k * scale, th = tex.height / k * scale; if (tw < 1 || th < 1) return;
      var sx = x0 - (((ox * scale) % tw) + tw) % tw;
      ctx.save(); ctx.beginPath(); ctx.rect(x0, y0, w, h); ctx.clip();
      for (var y = y0 - (((oy * scale) % th) + th) % th; y < y0 + h; y += th) for (var x = sx; x < x0 + w; x += tw) ctx.drawImage(tex, Math.floor(x * 8) / 8, Math.floor(y * 8) / 8, tw + 0.5, th + 0.5);
      ctx.restore();
    }
    function regionAt(wx) { if (!S.strip) return 'room'; if (wx < ROOM_W) return 'room'; if (!S.strip.edge) return 'void'; if (wx < ROOM_W + S.strip.n * SEG) return 'corr'; if (wx < S.strip.len) return 'room'; return 'void'; }
    function drawScenery(ctx, L) {
      lastL = L; var V = L.view, s = L.s, k = devK(ctx), cam = camX(), wx0 = cam - L.worldW / 2 - 60, wx1 = cam + L.worldW / 2 + 60;
      var Y = function (wy) { return V.y + (wy + L.top) * s; }, X = function (wx) { return V.x + V.w / 2 + (wx - cam) * s; };
      ctx.fillStyle = '#070505'; ctx.fillRect(V.x, V.y, V.w, V.h);
      // spans of rooms and corridor across the visible range
      var spans = [], rx = S.strip.edge ? ROOM_W + S.strip.n * SEG : null;
      spans.push({ kind: 'room', a: 0, b: ROOM_W });
      if (S.strip.edge) { spans.push({ kind: 'corr', a: ROOM_W, b: rx }); spans.push({ kind: 'room', a: rx, b: rx + ROOM_W }); }
      spans.forEach(function (sp) {
        if (sp.b < wx0 || sp.a > wx1) return;
        var a = Math.max(sp.a, wx0), b = Math.min(sp.b, wx1), x0 = X(a), w = X(b) - x0, room = sp.kind === 'room';
        var tall = L.mode === 'tall', vt = -Math.max(400, L.top), top = room || tall ? vt : -330, wallBot = -36, cgEnd = tall ? vt + 320 : room ? -170 : -220;
        fillTex(ctx, brickTex(k, room ? 'room' : 'corr'), k, x0, Y(top), w, Y(wallBot) - Y(top), a, top, s);
        fillTex(ctx, floorTex(k, room ? 'room' : 'corr'), k, x0, Y(wallBot), w, Y(90) - Y(wallBot), a, 0, s);
        // ceiling: vault darkness, and in the corridor a low ceiling band with beams
        var cg = ctx.createLinearGradient(0, Y(vt), 0, Y(cgEnd)); cg.addColorStop(0, 'rgba(4,2,3,1)'); cg.addColorStop(0.55, 'rgba(4,2,3,0.75)'); cg.addColorStop(1, 'rgba(4,2,3,0)');
        ctx.fillStyle = cg; ctx.fillRect(x0, Y(vt), w, Y(cgEnd) - Y(vt));
        if (!room && !tall) { ctx.fillStyle = '#0a0607'; ctx.fillRect(x0, Y(vt), w, Y(-330) - Y(vt)); }
        if (!room && tall) { var bg2 = ctx.createLinearGradient(0, Y(-362), 0, Y(-330)); bg2.addColorStop(0, '#24170f'); bg2.addColorStop(1, '#0a0607'); ctx.fillStyle = bg2; ctx.fillRect(x0, Y(-362), w, Y(-330) - Y(-362)); ctx.fillStyle = 'rgba(255,210,160,0.12)'; ctx.fillRect(x0, Y(-362), w, 1.5 * s); }
        // wall base: a plinth line and the floor's shadow under the wall
        ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillRect(x0, Y(wallBot), w, 10 * s);
        var pl = ctx.createLinearGradient(0, Y(wallBot - 16), 0, Y(wallBot)); pl.addColorStop(0, '#4a3e38'); pl.addColorStop(1, '#1c1513'); ctx.fillStyle = pl; ctx.fillRect(x0, Y(wallBot - 16), w, 16 * s);
        // floor front fade
        var fg = ctx.createLinearGradient(0, Y(30), 0, Y(90)); fg.addColorStop(0, 'rgba(0,0,0,0)'); fg.addColorStop(1, 'rgba(0,0,0,0.75)'); ctx.fillStyle = fg; ctx.fillRect(x0, Y(30), w, Y(90) - Y(30));
      });
      // architecture: corridor pillars and arches; candles; banners; room windows and braziers; door arches; end walls
      var p, i;
      if (L.mode === 'tall') {   // phones see the upper hall: a gallery of dark lancet niches above the beam line
        var n0 = Math.floor(wx0 / 300) - 1; for (i = n0; i <= n0 + Math.ceil((wx1 - wx0) / 300) + 2; i++) { p = i * 300 + 150; if (p > 40 && p < S.strip.len - 40) niche(ctx, X(p), Y, s, L); }
      }
      if (S.strip.edge) {
        for (p = ROOM_W + 150; p < rx - 100; p += 300) if (p > wx0 - 200 && p < wx1 + 200) pillar(ctx, X(p), Y, s, false);
        for (i = 0; i <= S.strip.n; i++) { p = ROOM_W + i * SEG; if (i > 0 && i < S.strip.n && p > wx0 - 100 && p < wx1 + 100) sconce(ctx, X(p), Y(-205), s, i); }
        for (i = 0; i < S.strip.n; i++) { p = segX(i) + 150; if (noise(i, hashStr(S.strip.edge), 2) < 0.55 && p > wx0 - 100 && p < wx1 + 100) banner(ctx, X(p), Y(-318), s, i); }
        if (ROOM_W > wx0 - 300 && ROOM_W < wx1 + 300) doorArch(ctx, X(ROOM_W), Y, s);
        if (rx > wx0 - 300 && rx < wx1 + 300) doorArch(ctx, X(rx), Y, s);
      }
      [0, rx].forEach(function (r0, ri) { if (r0 == null) return; if (r0 + ROOM_W < wx0 - 200 || r0 > wx1 + 200) return;
        var rid = ri === 0 ? S.room : S.strip.right, boss = rid && S.dg && rid === S.dg.boss;
        if (boss) {   // the boss hall: no window; a pair of great banners and candles on both sides of them
          [420, 880].forEach(function (o, j) { banner(ctx, X(r0 + o), Y(-372), s * 1.25, 40 + j); });
          [230, 650, 1090].forEach(function (o, j) { sconce(ctx, X(r0 + o), Y(-215), s, 50 + j); });
        } else {
          windowArch(ctx, X(r0 + ROOM_W * 0.5), Y, s, ri);
          [260, 880].forEach(function (o, j) { sconce(ctx, X(r0 + o), Y(-215), s, 20 + ri * 2 + j); });
        }
        if (r0 + ROOM_W >= S.strip.len - 1) {   // the strip's last room: its exits are a dark archway in the right wall (the passages the map lists)
          var ax = X(r0 + ROOM_W - 190), aw = 150 * s, at = Y(-300), ab = Y(-30);
          var dg = ctx.createLinearGradient(0, at, 0, ab); dg.addColorStop(0, '#020101'); dg.addColorStop(1, '#0c0807');
          ctx.fillStyle = dg; ctx.beginPath(); ctx.moveTo(ax - aw / 2, ab); ctx.lineTo(ax - aw / 2, at + 40 * s); ctx.quadraticCurveTo(ax, at - 50 * s, ax + aw / 2, at + 40 * s); ctx.lineTo(ax + aw / 2, ab); ctx.closePath(); ctx.fill();
          doorArch(ctx, ax, Y, s);
        }   // rooms are lit by wall candles (nothing stands on the party's floor)
      });
      // floor clutter (rubble, a skull, bones) at seeded spots along the back of the floor, and a slow ground mist
      var t = S.t / 1000;
      ctx.save(); for (var m = 0; m < 3; m++) { var mx = ((t * (8 + m * 5) + m * 400) % 900) - 450; for (var q = -2; q <= 2; q++) { var cxm = V.x + V.w / 2 + (mx + q * 900 - ((cam * (0.9 + m * 0.05)) % 900)) * s;
        var mg = ctx.createRadialGradient(cxm, Y(30), 2, cxm, Y(30), 420 * s); mg.addColorStop(0, 'rgba(120,110,120,0.07)'); mg.addColorStop(1, 'rgba(120,110,120,0)'); ctx.fillStyle = mg; ctx.fillRect(cxm - 420 * s, Y(-40), 840 * s, Y(74) - Y(-40)); } } ctx.restore();
      // the walls at both ends of the strip: the party stops at their faces
      endWall(ctx, X(0), Y, s, -1, S.room === S.dg.start);
      endWall(ctx, X(S.strip.len), Y, s, 1, false);
    }
    function niche(ctx, x, Y, s, L) {
      var w = 74 * s, bot = Y(-420), top = Y(-Math.min(660, L.top - 60)), mid = top + (bot - top) * 0.35;
      ctx.save();
      function arch(dx) { ctx.beginPath(); ctx.moveTo(x - w / 2 - dx, bot); ctx.lineTo(x - w / 2 - dx, mid); ctx.quadraticCurveTo(x - w / 2 - dx, top - dx * 0.4, x, top - dx * 1.2); ctx.quadraticCurveTo(x + w / 2 + dx, top - dx * 0.4, x + w / 2 + dx, mid); ctx.lineTo(x + w / 2 + dx, bot); ctx.closePath(); }
      arch(9 * s); ctx.fillStyle = '#2c231f'; ctx.fill(); ctx.strokeStyle = 'rgba(255,215,170,0.10)'; ctx.lineWidth = 1.5 * s; ctx.stroke();
      arch(0); var g = ctx.createLinearGradient(0, top, 0, bot); g.addColorStop(0, '#040203'); g.addColorStop(1, '#0d0807'); ctx.fillStyle = g; ctx.fill();
      ctx.fillStyle = '#3a2f29'; ctx.fillRect(x - w / 2 - 14 * s, bot, w + 28 * s, 9 * s); ctx.fillStyle = 'rgba(255,220,180,0.12)'; ctx.fillRect(x - w / 2 - 14 * s, bot, w + 28 * s, 1.5 * s);
      ctx.restore();
    }
    function clutter(ctx, x, y, s, n) {
      ctx.save(); ctx.translate(x, y); ctx.scale(s, s); ctx.lineJoin = 'round';
      if (n < 0.14) {   // a skull and a bone
        var g = ctx.createRadialGradient(-4, -10, 1, 0, -7, 11); g.addColorStop(0, '#d8ccb0'); g.addColorStop(1, '#5a4e3c'); ctx.fillStyle = g; ctx.strokeStyle = '#120c08'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(0, -8, 8, Math.PI * 0.9, Math.PI * 2.1); ctx.lineTo(5, 0); ctx.lineTo(-5, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#120a08'; ctx.beginPath(); ctx.ellipse(-3, -6, 1.8, 2.2, 0, 0, 7); ctx.ellipse(3, -6, 1.8, 2.2, 0, 0, 7); ctx.fill();
        ctx.strokeStyle = '#8a7c62'; ctx.lineWidth = 3.5; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(12, -1); ctx.lineTo(34, -4); ctx.stroke();
      } else {           // rubble: a few chipped stones
        for (var i = 0; i < 4; i++) { var rx = (i - 1.5) * 11 + noise(i, n * 100, 1) * 6, rr = 4 + noise(i, n * 100, 2) * 6, gr = ctx.createLinearGradient(rx, -rr * 2, rx, 0);
          gr.addColorStop(0, '#6a5e56'); gr.addColorStop(1, '#221a17'); ctx.fillStyle = gr; ctx.strokeStyle = '#0c0807'; ctx.lineWidth = 1.2;
          ctx.beginPath(); ctx.moveTo(rx - rr, 0); ctx.lineTo(rx - rr * 0.6, -rr * 1.2); ctx.lineTo(rx + rr * 0.5, -rr * 1.4); ctx.lineTo(rx + rr, 0); ctx.closePath(); ctx.fill(); ctx.stroke(); }
      }
      ctx.restore();
    }
    function pillar(ctx, x, Y, s) {
      var w = 46 * s, top = Y(-330), bot = Y(-30);
      var g = ctx.createLinearGradient(x - w / 2, 0, x + w / 2, 0); g.addColorStop(0, '#5a4c44'); g.addColorStop(0.35, '#3a2f2b'); g.addColorStop(1, '#130e0d');
      ctx.fillStyle = g; ctx.fillRect(x - w / 2, top, w, bot - top);
      ctx.fillStyle = 'rgba(0,0,0,0.5)'; for (var j = 0; j < 9; j++) ctx.fillRect(x - w / 2, top + (j + 0.5) * (bot - top) / 9, w, 1.4 * s);
      // capital and base
      ctx.fillStyle = '#4c403a'; ctx.fillRect(x - w * 0.7, top, w * 1.4, 10 * s); ctx.fillRect(x - w * 0.68, bot - 14 * s, w * 1.36, 14 * s);
      ctx.fillStyle = 'rgba(255,220,180,0.12)'; ctx.fillRect(x - w * 0.7, top, w * 1.4, 2 * s); ctx.fillRect(x - w * 0.68, bot - 14 * s, w * 1.36, 2 * s);
      ctx.fillStyle = '#0c0808'; ctx.fillRect(x - w * 0.7, top + 10 * s, w * 1.4, 3 * s);
    }
    function sconce(ctx, x, y, s, seed) {
      var f = flick(seed * 1.7), r = 230 * s * f;
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      var g = ctx.createRadialGradient(x, y - 18 * s, 2, x, y - 18 * s, r); g.addColorStop(0, 'rgba(255,170,80,' + (0.30 * f).toFixed(3) + ')'); g.addColorStop(0.35, 'rgba(200,100,40,0.10)'); g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g; ctx.fillRect(x - r, y - r, r * 2, r * 2); ctx.restore();
      // iron bracket and dish
      ctx.strokeStyle = '#120b08'; ctx.lineWidth = 4 * s; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(x, y + 26 * s); ctx.quadraticCurveTo(x + 14 * s, y + 10 * s, x, y); ctx.stroke();
      ctx.strokeStyle = '#5a4a3c'; ctx.lineWidth = 1.6 * s; ctx.stroke();
      ctx.fillStyle = '#2a201a'; ctx.beginPath(); ctx.ellipse(x, y, 12 * s, 4 * s, 0, 0, 7); ctx.fill();
      // candle stub with wax drips, then the flame
      var cg = ctx.createLinearGradient(x - 5 * s, 0, x + 5 * s, 0); cg.addColorStop(0, '#f0e2c0'); cg.addColorStop(1, '#9a8458'); ctx.fillStyle = cg; ctx.fillRect(x - 5 * s, y - 20 * s, 10 * s, 20 * s);
      ctx.fillStyle = '#efe0bc'; ctx.beginPath(); ctx.ellipse(x - 3 * s, y - 8 * s, 2 * s, 5 * s, 0, 0, 7); ctx.fill();
      flame(ctx, x, y - 21 * s, 11 * s * f, seed);
    }
    function flame(ctx, x, y, h, seed) {
      var t = S ? S.t / 1000 : 0, sway = Math.sin(t * 7 + seed) * h * 0.12;
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      var g = ctx.createRadialGradient(x, y - h * 0.4, 0, x, y - h * 0.4, h * 2.4); g.addColorStop(0, 'rgba(255,200,120,0.55)'); g.addColorStop(1, 'rgba(255,120,40,0)'); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y - h * 0.4, h * 2.4, 0, 7); ctx.fill();
      ctx.restore();
      ctx.fillStyle = '#ff9a3c'; ctx.beginPath(); ctx.moveTo(x - h * 0.42, y); ctx.quadraticCurveTo(x - h * 0.4, y - h * 0.7, x + sway, y - h * 1.6); ctx.quadraticCurveTo(x + h * 0.42, y - h * 0.7, x + h * 0.42, y); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#ffe9b0'; ctx.beginPath(); ctx.moveTo(x - h * 0.2, y); ctx.quadraticCurveTo(x - h * 0.2, y - h * 0.5, x + sway * 0.6, y - h); ctx.quadraticCurveTo(x + h * 0.2, y - h * 0.5, x + h * 0.2, y); ctx.closePath(); ctx.fill();
    }
    function banner(ctx, x, y, s, seed) {
      var w = 56 * s, h = 150 * s, t = S.t / 1000, sw = Math.sin(t * 0.9 + seed) * 3 * s;
      ctx.strokeStyle = '#1a120e'; ctx.lineWidth = 4 * s; ctx.beginPath(); ctx.moveTo(x - w * 0.62, y); ctx.lineTo(x + w * 0.62, y); ctx.stroke();
      ctx.fillStyle = '#b08a44'; ctx.beginPath(); ctx.arc(x - w * 0.62, y, 3.5 * s, 0, 7); ctx.arc(x + w * 0.62, y, 3.5 * s, 0, 7); ctx.fill();
      var g = ctx.createLinearGradient(x - w / 2, 0, x + w / 2, 0); g.addColorStop(0, '#5a0c12'); g.addColorStop(0.4, '#3e070b'); g.addColorStop(1, '#170204');
      ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(x - w / 2, y + 2 * s);
      ctx.lineTo(x + w / 2, y + 2 * s); ctx.lineTo(x + w / 2 + sw, y + h); ctx.lineTo(x + w * 0.22 + sw, y + h - 12 * s); ctx.lineTo(x + w * 0.02 + sw, y + h + 6 * s); ctx.lineTo(x - w * 0.24 + sw, y + h - 14 * s); ctx.lineTo(x - w / 2 + sw, y + h - 2 * s); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(201,160,74,0.75)'; ctx.lineWidth = 1.4 * s; ctx.strokeRect(x - w * 0.36, y + 12 * s, w * 0.72, h * 0.62);
      // an original sigil: a chalice under a star
      ctx.fillStyle = 'rgba(214,176,96,0.88)'; ctx.beginPath(); ctx.moveTo(x - 13 * s, y + 40 * s); ctx.quadraticCurveTo(x - 12 * s, y + 66 * s, x, y + 68 * s); ctx.quadraticCurveTo(x + 12 * s, y + 66 * s, x + 13 * s, y + 40 * s); ctx.closePath(); ctx.fill();
      ctx.fillRect(x - 2 * s, y + 67 * s, 4 * s, 16 * s); ctx.beginPath(); ctx.ellipse(x, y + 86 * s, 11 * s, 3.5 * s, 0, 0, 7); ctx.fill();
      ctx.beginPath(); for (var q = 0; q < 10; q++) { var ang = -Math.PI / 2 + q * Math.PI / 5, rr = q % 2 ? 3 * s : 7 * s; ctx.lineTo(x + Math.cos(ang) * rr, y + 28 * s + Math.sin(ang) * rr); } ctx.closePath(); ctx.fill();
    }
    function doorArch(ctx, x, Y, s) {
      var w = 150 * s, top = Y(-330), bot = Y(-30), th = 34 * s;
      ctx.save();
      // the opening is a dim recess (it hides where the room's wall meets the corridor's)
      var rg = ctx.createLinearGradient(0, top - 50 * s, 0, bot); rg.addColorStop(0, 'rgba(6,3,3,0.96)'); rg.addColorStop(1, 'rgba(14,9,8,0.82)'); ctx.fillStyle = rg;
      ctx.beginPath(); ctx.moveTo(x - w / 2, bot); ctx.lineTo(x - w / 2, top + 40 * s); ctx.quadraticCurveTo(x, top - 50 * s, x + w / 2, top + 40 * s); ctx.lineTo(x + w / 2, bot); ctx.closePath(); ctx.fill();
      var g = ctx.createLinearGradient(x - w, 0, x + w, 0); g.addColorStop(0, '#2a211d'); g.addColorStop(0.5, '#5a4a40'); g.addColorStop(1, '#2a211d');
      ctx.fillStyle = g;
      ctx.fillRect(x - w / 2 - th, top, th, bot - top); ctx.fillRect(x + w / 2, top, th, bot - top);
      ctx.beginPath(); ctx.moveTo(x - w / 2 - th, top + 40 * s); ctx.quadraticCurveTo(x, top - 50 * s, x + w / 2 + th, top + 40 * s); ctx.lineTo(x + w / 2 + th, top); ctx.lineTo(x - w / 2 - th, top); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.lineWidth = 1.5 * s; for (var j = 1; j < 8; j++) { var yy = top + j * (bot - top) / 8; ctx.beginPath(); ctx.moveTo(x - w / 2 - th, yy); ctx.lineTo(x - w / 2, yy); ctx.moveTo(x + w / 2, yy); ctx.lineTo(x + w / 2 + th, yy); ctx.stroke(); }
      ctx.fillStyle = 'rgba(255,220,170,0.14)'; ctx.fillRect(x - w / 2 - th, top, 3 * s, bot - top); ctx.fillRect(x + w / 2, top, 3 * s, bot - top);
      // keystone
      ctx.fillStyle = '#6a584c'; ctx.beginPath(); ctx.moveTo(x - 14 * s, top - 4 * s); ctx.lineTo(x + 14 * s, top - 4 * s); ctx.lineTo(x + 10 * s, top + 22 * s); ctx.lineTo(x - 10 * s, top + 22 * s); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    function windowArch(ctx, x, Y, s, seed) {
      var w = 130 * s, top = Y(-360), bot = Y(-150);
      ctx.save();
      ctx.beginPath(); ctx.moveTo(x - w / 2, bot); ctx.lineTo(x - w / 2, top + w * 0.5); ctx.quadraticCurveTo(x - w / 2, top, x, top - w * 0.15); ctx.quadraticCurveTo(x + w / 2, top, x + w / 2, top + w * 0.5); ctx.lineTo(x + w / 2, bot); ctx.closePath();
      ctx.fillStyle = '#16110f'; ctx.fill(); ctx.lineWidth = 10 * s; ctx.strokeStyle = '#3c302a'; ctx.stroke(); ctx.lineWidth = 2 * s; ctx.strokeStyle = 'rgba(255,220,170,0.15)'; ctx.stroke();
      ctx.clip();
      var g = ctx.createLinearGradient(0, top, 0, bot); g.addColorStop(0, '#3e5470'); g.addColorStop(1, '#141c28'); ctx.fillStyle = g; ctx.fillRect(x - w, top - w, w * 2, bot - top + w * 2);
      // glass panes (leaded), a moon glow
      ctx.fillStyle = 'rgba(220,235,255,0.25)'; ctx.beginPath(); ctx.arc(x + w * 0.18, top + w * 0.35, w * 0.16, 0, 7); ctx.fill();
      ctx.strokeStyle = '#0c0a0a'; ctx.lineWidth = 3 * s; ctx.beginPath(); ctx.moveTo(x, top - w); ctx.lineTo(x, bot); for (var j = 1; j < 5; j++) { ctx.moveTo(x - w, top + j * (bot - top) / 5); ctx.lineTo(x + w, top + j * (bot - top) / 5); } ctx.stroke();
      ctx.beginPath(); ctx.arc(x, top + w * 0.42, w * 0.22, 0, 7); ctx.stroke();
      ctx.restore();
      // cold light on the floor under the window
      ctx.save(); ctx.globalCompositeOperation = 'lighter'; var fg = ctx.createRadialGradient(x, Y(10), 2, x, Y(10), w * 1.5); fg.addColorStop(0, 'rgba(90,120,170,0.16)'); fg.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = fg; ctx.fillRect(x - w * 1.6, Y(-40), w * 3.2, Y(70) - Y(-40)); ctx.restore();
    }
    function brazier(ctx, x, y, s, seed) {
      var img = art && art.sprites && art.sprites.brazier, h = 96 * s, f = flick(seed * 2.3 + 1); if (!img) return;
      ctx.save(); ctx.globalCompositeOperation = 'lighter'; var r = 300 * s * f, g = ctx.createRadialGradient(x, y - h, 4, x, y - h, r); g.addColorStop(0, 'rgba(255,150,60,' + (0.34 * f).toFixed(3) + ')'); g.addColorStop(0.4, 'rgba(190,80,30,0.10)'); g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g; ctx.fillRect(x - r, y - h - r, r * 2, r * 2); ctx.restore();
      if (img) { var w = img.width * h / img.height; ctx.save(); ctx.translate(x, y + 4 * s); var sq = 1 + 0.03 * (f - 0.9); ctx.scale(1, 1); ctx.drawImage(img, -w / 2, -h, w, h);
        ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.18 + 0.14 * (f - 0.82) / 0.18; ctx.beginPath(); ctx.rect(-w / 2, -h, w, h * 0.5); ctx.clip(); ctx.drawImage(img, -w / 2, -h * sq, w, h); ctx.restore(); }
    }
    function endWall(ctx, x, Y, s, dir, gateOut) {
      // a solid pier with a sealed iron door: the strip ends here and so does the walking
      var w = 260 * s, x0 = dir < 0 ? x - w : x, top = Y(-Math.max(400, lastL.top)), bot = Y(90), k = devK(ctx);
      ctx.fillStyle = '#0d0909'; ctx.fillRect(x0, top, w, bot - top);
      fillTex(ctx, brickTex(k, 'room'), k, x0, top, w, bot - top, 37, 0, s * 1.15); ctx.fillStyle = 'rgba(8,5,6,0.62)'; ctx.fillRect(x0, top, w, bot - top);
      var face = dir < 0 ? x : x, g = ctx.createLinearGradient(face - dir * 30 * s, 0, face, 0); g.addColorStop(0, '#0d0909'); g.addColorStop(1, '#3a2e29');
      ctx.fillStyle = g; ctx.fillRect(Math.min(face, face - dir * 30 * s), top, 30 * s, bot - top);
      ctx.fillStyle = 'rgba(255,215,170,0.18)'; ctx.fillRect(face - (dir < 0 ? 2 * s : 0), top, 2 * s, bot - top);
      // door in the face
      var dw = 26 * s, dx = dir < 0 ? face - dw - 4 * s : face + 4 * s, dt = Y(-250), db = Y(-36);
      ctx.fillStyle = '#1e1410'; ctx.fillRect(dx, dt, dw, db - dt);
      ctx.strokeStyle = '#5a4636'; ctx.lineWidth = 2 * s; ctx.strokeRect(dx, dt, dw, db - dt);
      ctx.fillStyle = '#8a6a3c'; for (var j = 0; j < 5; j++) { ctx.beginPath(); ctx.arc(dx + dw / 2, dt + (j + 0.5) * (db - dt) / 5, 2.4 * s, 0, 7); ctx.fill(); }
    }
    function drawProps(ctx, L) {
      var s = L.s;
      if (S.strip.edge) for (var i = 0; i < S.strip.n; i++) {
        var sg = segAt(i), ev = sg.ev, x = toScreen(segX(i) + 40, 0);
        if (ev.kind === 'curio') curio(ctx, C.curios[ev.curio], x.x, x.y, s, sg.done);
        if (ev.kind === 'trap' && (sg.seen || sg.scouted) && !S.battle) trap(ctx, C.traps[ev.trap], x.x, x.y, s, sg.done);
      }
      // the next room's curio (and the current room's opened one)
      [[S.room, 700], [S.strip.right, ROOM_W + S.strip.n * SEG + 700]].forEach(function (q) { if (!q[0]) return; var r = roomById(S.dg.rooms, q[0]); if (r.ev.kind !== 'curio') return; if (q[0] === S.room && q[1] === 700 && S.strip.right === q[0]) return;
        var p = toScreen(q[1] + 140, -34); curio(ctx, C.curios[r.ev.curio], p.x, p.y, s * 0.82, r.done); });   // a room's curio stands at the back of the floor
    }
    // curios are painted props (demo-kit and painted-impasto art); a searched one is drawn darker (its glow gone)
    var LOOK = { crates: { id: 'crates', h: 112 }, crystal: { id: 'crystal', h: 104 }, campfire: { id: 'campfire', h: 96 }, lamp: { id: 'lamp', off: 'lamp-off', h: 196 }, stone: { id: 'stone', h: 110 } };
    function curio(ctx, cu, x, y, s, opened) {
      if (!cu || !art || !art.sprites) return; var L = LOOK[cu.look] || LOOK.crates, img = (opened && L.off && art.sprites[L.off]) || art.sprites[L.id]; if (!img) return;
      var h = L.h * s, w = img.width * h / img.height;
      ctx.save(); var sh = ctx.createRadialGradient(x, y, 1, x, y, w * 0.6); sh.addColorStop(0, 'rgba(0,0,0,0.6)'); sh.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = sh; ctx.beginPath(); ctx.ellipse(x, y + 2 * s, w * 0.6, 10 * s, 0, 0, 7); ctx.fill();
      if (opened && !L.off && 'filter' in ctx) ctx.filter = 'brightness(0.55) saturate(0.6)';
      ctx.drawImage(img, x - w / 2, y - h + 3 * s, w, h); ctx.restore();
      if (!opened && cu.look === 'campfire') { ctx.save(); ctx.globalCompositeOperation = 'lighter'; var f = flick(7), g = ctx.createRadialGradient(x, y - h * 0.35, 2, x, y - h * 0.35, 150 * s); g.addColorStop(0, 'rgba(255,150,60,' + (0.3 * f).toFixed(3) + ')'); g.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = g; ctx.fillRect(x - 150 * s, y - h - 150 * s, 300 * s, 300 * s); ctx.restore(); }
      if (!opened && cu.look === 'lamp') { ctx.save(); ctx.globalCompositeOperation = 'lighter'; var f2 = flick(3), g2 = ctx.createRadialGradient(x + w * 0.22, y - h * 0.7, 2, x + w * 0.22, y - h * 0.7, 120 * s); g2.addColorStop(0, 'rgba(255,190,100,' + (0.32 * f2).toFixed(3) + ')'); g2.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = g2; ctx.fillRect(x - 130 * s, y - h - 60 * s, 300 * s, 260 * s); ctx.restore(); }
      if (!opened && cu.needs) {   // a padlock glint on a locked cache
        ctx.save(); ctx.globalCompositeOperation = 'lighter'; var gl = ctx.createRadialGradient(x, y - h * 0.45, 0, x, y - h * 0.45, 18 * s); gl.addColorStop(0, 'rgba(255,220,140,' + (0.35 + 0.2 * Math.sin(S.t / 300)).toFixed(3) + ')'); gl.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = gl; ctx.fillRect(x - 20 * s, y - h * 0.45 - 20 * s, 40 * s, 40 * s); ctx.restore(); }
    }
    // traps are effects, not props: a taut wire glinting across the floor, or gas seeping from a crack
    function trap(ctx, tr, x, y, s, sprung) {
      if (!tr) return; var t = S.t / 1000; ctx.save();
      if (tr.look === 'spikes') {
        if (!sprung) { ctx.strokeStyle = 'rgba(210,200,180,0.55)'; ctx.lineWidth = 1.2 * s; ctx.beginPath(); ctx.moveTo(x - 70 * s, y - 14 * s); ctx.lineTo(x + 70 * s, y - 10 * s); ctx.stroke();
          var gx = x - 70 * s + ((t * 60) % 140) * s; ctx.globalCompositeOperation = 'lighter'; var g = ctx.createRadialGradient(gx, y - 12 * s, 0, gx, y - 12 * s, 7 * s); g.addColorStop(0, 'rgba(255,240,200,0.9)'); g.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = g; ctx.fillRect(gx - 8 * s, y - 20 * s, 16 * s, 16 * s); }
      } else if (!sprung) {
        for (var j = 0; j < 6; j++) { var k = ((t * 0.45 + j / 6) % 1), px = x + Math.sin(j * 2.1 + t * 0.8) * 24 * s, py = y - 4 * s - k * 120 * s, r = (12 + 40 * k) * s;
          var g2 = ctx.createRadialGradient(px, py, 0, px, py, r); g2.addColorStop(0, 'rgba(140,185,90,' + (0.5 * (1 - k)).toFixed(3) + ')'); g2.addColorStop(1, 'rgba(140,185,90,0)'); ctx.fillStyle = g2; ctx.beginPath(); ctx.arc(px, py, r, 0, 7); ctx.fill(); }
      }
      ctx.restore();
    }
    function drawFx(ctx, L) {
      var s = L.s;
      S.fx.forEach(function (f) {
        var k = f.t / f.dur;
        if (f.kind === 'torch') { var hs = S.heroes.filter(function (h) { return h.alive; }); var p = toScreen(hs.length ? hs[0].x : S.px, -120); ctx.save(); ctx.globalCompositeOperation = 'lighter'; var r = (120 + 240 * k) * s, g = ctx.createRadialGradient(p.x, p.y, 2, p.x, p.y, r); g.addColorStop(0, 'rgba(255,190,100,' + (0.45 * (1 - k)).toFixed(3) + ')'); g.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, 7); ctx.fill(); ctx.restore(); }
        if (f.kind === 'open' || f.kind === 'disarm') { var q = toScreen(f.x + 40, -60); ctx.save(); ctx.globalCompositeOperation = 'lighter'; for (var i = 0; i < 10; i++) { var a = i * 0.63 + 0.4, d = (20 + 60 * k) * s; ctx.fillStyle = 'rgba(255,215,130,' + (0.8 * (1 - k)).toFixed(3) + ')'; ctx.beginPath(); ctx.arc(q.x + Math.cos(a) * d, q.y + Math.sin(a) * d * 0.7 - 30 * k * s, (3 - 2 * k) * s + 0.5, 0, 7); ctx.fill(); } ctx.restore(); }
        if (f.kind === 'trap') trapFx(ctx, f, k, s);
      });
    }

    // a sprung trap: iron spikes punch up under the lead hero with a burst of grit, or a gas vent bursts into a choking green cloud
    function trapFx(ctx, f, k, s) {
      var hx = f.hx != null ? f.hx : f.x + 40, p = toScreen(dispX(hx), 0); ctx.save();
      if (f.look === 'spikes') {
        var up = k < 0.12 ? k / 0.12 : k < 0.55 ? 1 : Math.max(0, 1 - (k - 0.55) / 0.3);
        for (var j = -4; j <= 4; j++) { var sx = p.x + j * 13 * s, hh = (46 + (j % 2 ? 10 : 0)) * s * up; if (hh < 1) continue;
          var g = ctx.createLinearGradient(sx - 5 * s, 0, sx + 5 * s, 0); g.addColorStop(0, '#9a948c'); g.addColorStop(0.5, '#4a4642'); g.addColorStop(1, '#1a1816');
          ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(sx - 5 * s, p.y + 4 * s); ctx.lineTo(sx, p.y + 4 * s - hh); ctx.lineTo(sx + 5 * s, p.y + 4 * s); ctx.closePath(); ctx.fill();
          ctx.fillStyle = 'rgba(255,235,200,0.5)'; ctx.fillRect(sx - 0.6 * s, p.y + 4 * s - hh, 1.2 * s, hh * 0.5); }
        for (var q = 0; q < 14; q++) { var a = -Math.PI * (0.1 + 0.8 * noise(q, 3, 7)), d = (20 + 90 * k) * s * (0.6 + noise(q, 5, 1)); ctx.fillStyle = 'rgba(150,130,110,' + (0.8 * (1 - k)).toFixed(3) + ')';
          ctx.beginPath(); ctx.arc(p.x + Math.cos(a) * d, p.y - 6 * s + Math.sin(a) * d * 0.8 + 60 * k * k * s, (2.6 - 1.6 * k) * s, 0, 7); ctx.fill(); }
      } else {
        for (var i = 0; i < 16; i++) { var kk = clamp(k * 1.3 - noise(i, 4, 4) * 0.25, 0, 1), px = p.x + (i - 7.5) * 30 * s + Math.sin(i * 1.7 + k * 4) * 16 * s, py = p.y - 30 * s - kk * (50 + 110 * noise(i, 2, 9)) * s, r = (36 + 80 * kk) * s;
          var g2 = ctx.createRadialGradient(px, py, 0, px, py, r); g2.addColorStop(0, 'rgba(150,200,90,' + (0.7 * Math.sin(Math.PI * Math.min(1, kk * 1.05))).toFixed(3) + ')'); g2.addColorStop(0.6, 'rgba(120,170,70,' + (0.3 * Math.sin(Math.PI * Math.min(1, kk * 1.05))).toFixed(3) + ')'); g2.addColorStop(1, 'rgba(110,150,70,0)');
          ctx.fillStyle = g2; ctx.beginPath(); ctx.arc(px, py, r, 0, 7); ctx.fill(); }
      }
      ctx.restore();
    }
    /* ---------- world pass ---------- */
    function anchor(id) {
      if (!S || !lastL) return null; var u = null, i;
      for (i = 0; i < S.heroes.length; i++) if (S.heroes[i].id === id) u = S.heroes[i];
      if (!u && S.battle) u = S.battle.units[id];
      if (!u) return null; var s = lastL.s, p = toScreen(dispX(u.x), 0), h = u.h * s * lastL.boost, top = p.y - h - (u.hover || 0) * s;
      var RB = !u.alive && u.corpse && clamp(u.dead, 0, 1) >= 1 ? remainsBox(u, lastL) : null;
      if (RB) { h = Math.max(RB.oh + 4 * s, 40 * s); top = p.y - h; var h0 = u.h * s * lastL.boost; return { x: p.x, y: p.y - h / 2, cy: p.y - h / 2, footY: p.y, top: top, left: p.x - h0 * 0.22, w: h0 * 0.44, h: h, dead: false, side: u.side, remains: true }; }   // same width as standing (A-24 sizes its rings from it in update)
      return { x: p.x, y: p.y - h / 2 - (u.hover || 0) * s, cy: p.y - h / 2, footY: p.y, top: top, left: p.x - h * 0.22, w: h * 0.44, h: h, dead: !u.alive && !u.corpse, side: u.side };
    }
    function unitRects() { return units().filter(function (u) { return u.alive; }).map(function (u) { var a = anchor(u.id); return a ? { id: u.id, x: a.left, y: a.top, w: a.w, h: a.footY - a.top, side: u.side } : null; }).filter(Boolean); }
    function drawWorld(ctx, L) {
      if (!S) return; lastL = L; lastView = L.view; uiRects = [];
      ctx.save(); ctx.beginPath(); ctx.rect(L.view.x, L.view.y, L.view.w, L.view.h); ctx.clip();
      try {
        drawScenery(ctx, L); drawProps(ctx, L);
        var b = S.battle;
        if (b) { b.anchorFn = anchor; b.uiRectsFn = function () { return uiRects; }; b.F.rp.set({ ui: rankUi() }); b.F.rp.drawGround(ctx); }
        var list = units();
        // the fallen first (behind the living), then the living
        list.filter(function (u) { return !u.alive && (u.gone || 0) < 1; }).forEach(function (u) { if (u.side === 'b') drawFoe(ctx, u, L); else drawHero(ctx, u, L); });
        list.filter(function (u) { return u.side === 'b' && u.alive; }).forEach(function (u) { drawFoe(ctx, u, L); });
        list.filter(function (u) { return u.side === 'a' && u.alive; }).sort(function (x, y) { return y.rank - x.rank; }).forEach(function (u) { drawHero(ctx, u, L); });
        drawFx(ctx, L);
      } catch (e) { stats.drawErrors++; if (stats.drawErrors < 4 && root.console) console.error('expedition-crawl draw:', e); }
      ctx.restore();
    }
    // the built-in darkness: the torch light around the party (the HUD is never darkened: it is drawn after this)
    function drawDark(ctx, L) {
      if (!S || P.light === 'off') return; L = L || lastL; var V = L.view, l = S.light / 100;
      var c = S.battle ? toScreen(S.battle.bx, -110) : toScreen(S.px - SP * 1.4, -110), r0 = V.w * (0.12 + 0.2 * l), r1 = V.w * (0.42 + 0.5 * l), a = 0.38 + 0.5 * (1 - l);
      ctx.save(); ctx.beginPath(); ctx.rect(V.x, V.y, V.w, V.h); ctx.clip();
      var g = ctx.createRadialGradient(c.x, c.y, r0, c.x, c.y, r1); g.addColorStop(0, 'rgba(3,1,2,0)'); g.addColorStop(1, 'rgba(3,1,2,' + a.toFixed(3) + ')');
      ctx.fillStyle = g; ctx.fillRect(V.x, V.y, V.w, V.h); ctx.restore();
    }

    /* ---------- text and windows (gothic skin when loaded, own drawing otherwise) ---------- */
    function T(ctx, str, x, y, size, o) {   // engraved capitals (skin 'ui' font)
      o = o || {}; var sk = getSkin();
      if (sk && sk.text) return sk.text(ctx, str, x, y, { font: o.font || 'ui', scale: size / 7.5, color: o.color || 'text.main', color2: o.color2, align: o.align, alpha: o.alpha });
      ctx.save(); ctx.font = '700 ' + size + 'px ' + SERIF; ctx.textBaseline = 'top'; ctx.textAlign = o.align || 'left'; ctx.fillStyle = o.color && o.color[0] === '#' ? o.color : '#e6dcc4'; ctx.fillText(String(str).toUpperCase(), x, y); var w = ctx.measureText(String(str).toUpperCase()).width; ctx.restore(); return w;
    }
    function B(ctx, str, x, y, size, col, align, weight) {   // body text (mixed case serif)
      ctx.save(); ctx.font = (weight || 400) + ' ' + size + 'px ' + SERIF; ctx.textBaseline = 'top'; ctx.textAlign = align || 'left';
      ctx.fillStyle = 'rgba(0,0,0,0.85)'; ctx.fillText(str, x, y + Math.max(1, size * 0.08)); ctx.fillStyle = col || '#e6dcc4'; ctx.fillText(str, x, y); var w = ctx.measureText(str).width; ctx.restore(); return w;
    }
    function wrap(ctx, str, size, weight, maxW) { var words = str.split(' '), out = [], cur = ''; words.forEach(function (w) { var t = cur ? cur + ' ' + w : w; if (cur && bw(ctx, t, size, weight) > maxW) { out.push(cur); cur = w; } else cur = t; }); if (cur) out.push(cur); return out; }
    function bw(ctx, str, size, weight) { ctx.save(); ctx.font = (weight || 400) + ' ' + size + 'px ' + SERIF; var w = ctx.measureText(str).width; ctx.restore(); return w; }
    function win(ctx, r, st, u) {   // a gothic window; the skin draws in its native px, so scale by 2u
      var sk = getSkin(), z = 2 * u;
      if (sk && sk.frame) { ctx.save(); ctx.translate(r.x, r.y); ctx.scale(z, z); sk.frame(ctx, { x: 0, y: 0, w: r.w / z, h: r.h / z }, st || {}); ctx.restore(); return; }
      ctx.save(); ctx.fillStyle = '#1a1214'; ctx.fillRect(r.x, r.y, r.w, r.h); ctx.strokeStyle = (st && st.focus) ? '#f2d78e' : '#6e4c1a'; ctx.lineWidth = 2 * u; ctx.strokeRect(r.x + u, r.y + u, r.w - 2 * u, r.h - 2 * u); ctx.restore();
    }
    function bar(ctx, r, frac, kind) {
      var sk = getSkin();
      if (sk && sk.bar) { sk.bar(ctx, r, frac, kind); return; }
      ctx.fillStyle = '#0a0708'; ctx.fillRect(r.x, r.y, r.w, r.h); ctx.fillStyle = kind === 'enemy' ? '#b02a24' : '#7aa05a'; ctx.fillRect(r.x, r.y, r.w * clamp(frac, 0, 1), r.h);
    }
    function zone(z) { (S.zones = S.zones || []).push(z); }

    /* ---------- bars under the feet: one slot per rank, never wider than the rank spacing ----------
     * barSlot(id) -> {hp: {x, y, w, h}, extra: {x, y, w, h}} in screen px: HP, then a second slot an addon (stress) may fill. */
    function barSlot(id) {
      var a = anchor(id), L = lastL; if (!a || !L) return null;
      var q = squeeze(), w = Math.min(SP * (q ? q.c : 1) * L.s * 0.78, 96 * L.u), h = Math.max(4, 6 * L.u * Math.min(1, L.s * 1.6)), y = a.footY + rankUi() * 8 + 3;
      return { hp: { x: a.x - w / 2, y: y, w: w, h: h }, extra: { x: a.x - w / 2, y: y + h + 3 * L.u, w: w, h: Math.max(3, h * 0.6) } };
    }
    function rankUi() { return lastL ? clamp(lastL.s * 2.2, 1.1, 2.4) : 2; }
    function drawBars(ctx) {
      units().forEach(function (u) {
        if (!u.alive || (u.side === 'b' && u.appear < 0.6)) return;
        if (S.battle && S.battle.F.moving(u.id)) return;   // two units sliding past each other: their bars wait until both stand in their ranks
        var sl = barSlot(u.id); if (!sl) return;
        bar(ctx, sl.hp, u.hp / u.max, u.side === 'b' ? 'enemy' : u.hp / u.max < 0.3 ? 'hpLow' : 'hp');
        uiRects.push({ name: 'bar-' + u.id, x: sl.hp.x - 1, y: sl.hp.y - 1, w: sl.hp.w + 2, h: sl.extra.y + sl.extra.h - sl.hp.y + 2, owner: u.id });
        call('drawBar', ctx, { id: u.id, side: u.side, slot: sl.extra, unit: u }, api);
        if (u.stun || u.guard) {   // status chip above the head (never on the rank numeral or the bars)
          var an = anchor(u.id), uu = lastL.u, txt2 = u.stun ? 'STUNNED' : 'GUARD', fsz = 8.5 * uu, tw2 = bw(ctx, txt2, fsz * 1.15, 700) + 14 * uu, cy2 = an.top - 22 * uu;
          ctx.save(); ctx.fillStyle = 'rgba(12,8,9,0.82)'; ctx.strokeStyle = u.stun ? '#e8c060' : '#a9b8cc'; ctx.lineWidth = 1.2 * uu; ctx.beginPath(); ctx.roundRect(an.x - tw2 / 2, cy2 - 2 * uu, tw2, fsz + 8 * uu, 3 * uu); ctx.fill(); ctx.stroke(); ctx.restore();
          T(ctx, txt2, an.x, cy2 + 1.5 * uu, fsz, { align: 'center', color: u.stun ? '#e8c060' : '#c6d2e2' }); }
      });
    }
    /* ---------- the turn strip: who acts in which order this round ---------- */
    function chip(ctx, u, x, y, r, cur) {
      ctx.save();
      ctx.beginPath(); ctx.arc(x, y, r, 0, 7); var g = ctx.createRadialGradient(x - r * 0.3, y - r * 0.3, 1, x, y, r); g.addColorStop(0, u.side === 'a' ? '#3c4658' : '#4a0c10'); g.addColorStop(1, '#0c090a'); ctx.fillStyle = g; ctx.fill();
      ctx.clip();
      if (u.side === 'a' && art && art.cutout && art.cutout.drawHead) art.cutout.drawHead(ctx, u.art, x, y + r * 0.25, r * 0.95, { facing: 1 });
      else { var sp = spriteOf(u.art, 'left'); if (sp) { var img = sp.img, ih = img.height || 1, iw = img.width || 1, sc = (r * 3.2) / ih; ctx.save(); ctx.translate(x, y - r * 0.85); if (sp.flip) ctx.scale(-1, 1); ctx.drawImage(img, -iw * sc / 2, 0, iw * sc, ih * sc); ctx.restore(); } }
      ctx.restore();
      ctx.save(); ctx.lineWidth = cur ? 3 : 2; ctx.strokeStyle = cur ? '#f2d78e' : u.side === 'a' ? '#7d8ea8' : '#8e1c1f'; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.stroke();
      ctx.strokeStyle = 'rgba(0,0,0,0.8)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(x, y, r + 1.5, 0, 7); ctx.stroke(); ctx.restore();
    }
    function drawStrip(ctx, L) {
      var b = S.battle; if (!b || b.phase === 'intro' || b.phase === 'outro') return;
      var ids = (b.cur ? [b.cur] : []).concat(b.order).filter(function (id) { return b.units[id] && b.units[id].alive; });
      if (!ids.length) return;
      var u = L.u, r = Math.max(13, 17 * u * (L.mode === 'tall' ? 0.9 : 1)), gap = r * 2 + 8 * u, n = Math.max(ids.length, b.roundN || 0), w = n * gap + 70 * u, x0 = L.view.x + L.view.w / 2 - w / 2, y0 = L.view.y + 6 * u;
      var rect = { x: x0, y: y0, w: w, h: r * 2 + 12 * u }; win(ctx, rect, { role: 'plate' }, u * 0.8);
      T(ctx, 'R' + b.round, x0 + 12 * u, y0 + rect.h / 2 - 6 * u, 10 * u, { color: 'text.title', color2: 'text.title2' });
      ids.forEach(function (id, i) { chip(ctx, b.units[id], x0 + 56 * u + i * gap + (i ? 6 * u : 0), y0 + rect.h / 2, i === 0 && b.cur ? r * 1.1 : r, i === 0 && !!b.cur); });
      uiRects.push({ name: 'turnStrip', x: rect.x, y: rect.y, w: rect.w, h: rect.h });
    }
    function drawBanner(ctx, L) {
      var bn = S.banner; if (!bn) return;
      var u = L.u, a = Math.min(1, bn.t / 220, (bn.dur - bn.t) / 300); if (a <= 0) return;
      var size = (bn.kind === 'title' ? 20 : 15) * u * (L.mode === 'tall' ? 0.95 : 1), tw = bw(ctx, bn.text, size, 700) + 56 * u, h = size + 20 * u;
      var y = L.view.y + (S.battle && S.battle.phase !== 'intro' ? 60 * u : 14 * u) + (1 - Math.min(1, bn.t / 220)) * -8 * u;
      var x = L.view.x + L.view.w / 2 - tw / 2;
      ctx.save(); ctx.globalAlpha = a;
      win(ctx, { x: x, y: y, w: tw, h: h }, { role: 'banner', alert: bn.kind === 'bad' }, u * 0.8);
      B(ctx, bn.text, x + tw / 2, y + (h - size) / 2 - 1 * u, size, bn.kind === 'bad' ? '#f0b090' : bn.kind === 'good' ? '#f2d78e' : '#e6dcc4', 'center', 700);
      ctx.restore();
      uiRects.push({ name: 'banner', x: x, y: y, w: tw, h: h });
    }
    function drawNotes(ctx, L) {
      var b = S.battle, u = L.u;
      units().forEach(function (t) {
        if (!t.missT || t.missT <= 0) return; var a = anchor(t.id); if (!a) return; var k = 1 - t.missT;
        ctx.save(); ctx.globalAlpha = Math.min(1, t.missT * 3); T(ctx, t.note || 'Miss', a.x, a.top - 26 * u - k * 16 * u, 12 * u, { align: 'center', color: '#d0c8b8' }); ctx.restore();
      });
      if (b && b.note && b.phase === 'post') { var a2 = anchor(b.note.unit); if (a2) T(ctx, b.note.text, a2.x, a2.top - 26 * u, 12 * u, { align: 'center', color: '#e8c060' }); }
      // built-in hit numbers (GAME.flags.builtinNumbers / params.numbers = 'off' turns them off)
      var sk = getSkin();
      pops.forEach(function (p) { var a3 = anchor(p.id); if (!a3) return; var k2 = p.t / p.dur, y = a3.top - 8 * u - Math.sin(Math.min(1, k2 * 2.2) * Math.PI / 2) * 30 * u;
        ctx.save(); ctx.globalAlpha = k2 > 0.75 ? (1 - k2) / 0.25 : 1;
        if (sk && sk.number) { ctx.translate(a3.x + p.dx * u, y); ctx.scale(u * 2.6, u * 2.6); sk.number(ctx, p.text, 0, 0, { kind: p.kind, align: 'center', baseline: 'bottom', age: p.t, life: p.dur }); }
        else B(ctx, p.text, a3.x, y - 20 * u, 20 * u, p.kind === 'heal' ? '#a8d896' : '#f4d27a', 'center', 700);
        ctx.restore(); });
    }
    function drawWorldUI(ctx, L) {
      if (!S) return; L = L || lastL;
      ctx.save(); ctx.beginPath(); ctx.rect(L.view.x, L.view.y, L.view.w, L.view.h); ctx.clip();
      try {
        if (S.battle) S.battle.F.rp.draw(ctx);
        drawBars(ctx); drawNotes(ctx, L); drawStrip(ctx, L); drawBanner(ctx, L);
      } catch (e) { stats.drawErrors++; if (stats.drawErrors < 4 && root.console) console.error('expedition-crawl ui:', e); }
      ctx.restore();
    }

    /* ---------- skill icons, drawn in code (gold line art on an iron medallion) ---------- */
    function icon(ctx, kind, x, y, r, on) {
      ctx.save(); ctx.translate(x, y);
      var g = ctx.createRadialGradient(-r * 0.3, -r * 0.4, 1, 0, 0, r); g.addColorStop(0, on ? '#4a3a30' : '#2a2422'); g.addColorStop(1, '#0c0909');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, r, 0, 7); ctx.fill();
      ctx.lineWidth = Math.max(1.5, r * 0.08); ctx.strokeStyle = on ? '#c9a04a' : '#5a5048'; ctx.stroke();
      var c = on ? '#f2d78e' : '#8a8278', d = r * 0.55; ctx.strokeStyle = c; ctx.fillStyle = c; ctx.lineWidth = Math.max(1.6, r * 0.11); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.beginPath();
      switch (kind) {
        case 'mace': ctx.moveTo(-d, d); ctx.lineTo(d * 0.3, -d * 0.3); ctx.stroke(); ctx.beginPath(); ctx.arc(d * 0.45, -d * 0.45, d * 0.38, 0, 7); ctx.fill(); break;
        case 'shield': ctx.moveTo(0, -d); ctx.lineTo(d * 0.85, -d * 0.6); ctx.lineTo(d * 0.7, d * 0.3); ctx.lineTo(0, d); ctx.lineTo(-d * 0.7, d * 0.3); ctx.lineTo(-d * 0.85, -d * 0.6); ctx.closePath(); ctx.stroke(); break;
        case 'guard': ctx.moveTo(0, -d); ctx.lineTo(d * 0.85, -d * 0.6); ctx.lineTo(d * 0.7, d * 0.3); ctx.lineTo(0, d); ctx.lineTo(-d * 0.7, d * 0.3); ctx.lineTo(-d * 0.85, -d * 0.6); ctx.closePath(); ctx.fill(); break;
        case 'rally': ctx.moveTo(-d * 0.6, d); ctx.lineTo(-d * 0.6, -d); ctx.stroke(); ctx.beginPath(); ctx.moveTo(-d * 0.6, -d); ctx.lineTo(d * 0.8, -d * 0.6); ctx.lineTo(-d * 0.6, -d * 0.1); ctx.fill(); break;
        case 'sword': case 'lunge': ctx.moveTo(-d, d); ctx.lineTo(d, -d); ctx.moveTo(-d * 0.75, d * 0.2); ctx.lineTo(-d * 0.2, d * 0.75); ctx.stroke(); if (kind === 'lunge') { ctx.beginPath(); ctx.moveTo(d * 0.2, d * 0.9); ctx.lineTo(d * 0.9, d * 0.9); ctx.lineTo(d * 0.6, d * 0.6); ctx.stroke(); } break;
        case 'feint': ctx.arc(0, 0, d * 0.8, 0.3, 4.5); ctx.stroke(); ctx.beginPath(); ctx.moveTo(-d * 0.1, -d * 0.95); ctx.lineTo(-d * 0.45, -d * 0.55); ctx.stroke(); break;
        case 'retreat': ctx.moveTo(d, 0); ctx.lineTo(-d, 0); ctx.moveTo(-d * 0.4, -d * 0.6); ctx.lineTo(-d, 0); ctx.lineTo(-d * 0.4, d * 0.6); ctx.stroke(); break;
        case 'spear': case 'pin': ctx.moveTo(-d, d); ctx.lineTo(d * 0.6, -d * 0.6); ctx.stroke(); ctx.beginPath(); ctx.moveTo(d, -d); ctx.lineTo(d * 0.3, -d * 0.75); ctx.lineTo(d * 0.75, -d * 0.3); ctx.closePath(); ctx.fill(); if (kind === 'pin') { ctx.beginPath(); ctx.arc(-d * 0.3, d * 0.3, d * 0.3, 0, 7); ctx.stroke(); } break;
        case 'sweep': ctx.arc(0, d * 0.6, d * 1.1, -2.6, -0.5); ctx.stroke(); break;
        case 'hook': ctx.moveTo(d * 0.2, -d); ctx.lineTo(d * 0.2, d * 0.3); ctx.arc(-d * 0.2, d * 0.3, d * 0.4, 0, Math.PI); ctx.stroke(); break;
        case 'ember': ctx.moveTo(0, d); ctx.quadraticCurveTo(-d, d * 0.2, 0, -d); ctx.quadraticCurveTo(d, d * 0.2, 0, d); ctx.fill(); break;
        case 'chill': for (var i = 0; i < 3; i++) { var a = i * Math.PI / 3; ctx.moveTo(Math.cos(a) * d, Math.sin(a) * d); ctx.lineTo(-Math.cos(a) * d, -Math.sin(a) * d); } ctx.stroke(); break;
        case 'mend': ctx.moveTo(0, -d); ctx.lineTo(0, d); ctx.moveTo(-d, 0); ctx.lineTo(d, 0); ctx.lineWidth *= 1.5; ctx.stroke(); break;
        case 'staff': ctx.moveTo(-d * 0.6, d); ctx.lineTo(d * 0.4, -d * 0.6); ctx.stroke(); ctx.beginPath(); ctx.arc(d * 0.5, -d * 0.7, d * 0.25, 0, 7); ctx.fill(); break;
        case 'move': ctx.moveTo(-d, -d * 0.35); ctx.lineTo(d, -d * 0.35); ctx.lineTo(d * 0.5, -d * 0.8); ctx.moveTo(d, d * 0.35); ctx.lineTo(-d, d * 0.35); ctx.lineTo(-d * 0.5, d * 0.8); ctx.stroke(); break;
        case 'pass': ctx.arc(0, 0, d * 0.75, 0, 7); ctx.stroke(); ctx.beginPath(); ctx.moveTo(0, -d * 0.45); ctx.lineTo(0, 0); ctx.lineTo(d * 0.35, d * 0.2); ctx.stroke(); break;
        case 'flee': ctx.moveTo(d * 0.5, -d); ctx.lineTo(-d * 0.2, -d * 0.1); ctx.lineTo(d * 0.3, d * 0.2); ctx.lineTo(-d * 0.3, d); ctx.stroke(); break;
        case 'torch': ctx.moveTo(0, d); ctx.lineTo(0, -d * 0.1); ctx.stroke(); ctx.beginPath(); ctx.moveTo(-d * 0.35, -d * 0.1); ctx.quadraticCurveTo(-d * 0.4, -d * 0.7, 0, -d * 1.05); ctx.quadraticCurveTo(d * 0.4, -d * 0.7, d * 0.35, -d * 0.1); ctx.fill(); break;
        case 'food': ctx.arc(0, d * 0.1, d * 0.75, 0, Math.PI); ctx.closePath(); ctx.fill(); ctx.beginPath(); ctx.moveTo(-d * 0.3, -d * 0.2); ctx.lineTo(-d * 0.1, -d * 0.9); ctx.moveTo(d * 0.25, -d * 0.2); ctx.lineTo(d * 0.4, -d * 0.8); ctx.stroke(); break;
        case 'key': ctx.arc(-d * 0.45, 0, d * 0.38, 0, 7); ctx.moveTo(-d * 0.07, 0); ctx.lineTo(d, 0); ctx.moveTo(d * 0.75, 0); ctx.lineTo(d * 0.75, d * 0.4); ctx.moveTo(d * 0.45, 0); ctx.lineTo(d * 0.45, d * 0.3); ctx.stroke(); break;
        case 'gold': ctx.arc(-d * 0.25, d * 0.2, d * 0.5, 0, 7); ctx.fill(); ctx.beginPath(); ctx.arc(d * 0.35, -d * 0.2, d * 0.5, 0, 7); ctx.stroke(); break;
        default: ctx.arc(0, 0, d * 0.5, 0, 7); ctx.fill();
      }
      ctx.restore();
    }

    /* ---------- HUD ---------- */
    function hudRect(name, r) { uiRects.push({ name: name, x: r.x, y: r.y, w: r.w, h: r.h }); }
    function drawParty(ctx, r, u, cols) {
      var b = S.battle, hs = S.heroes.slice().sort(function (x, y) { return (y.alive ? 1 : 0) - (x.alive ? 1 : 0) || x.rank - y.rank; });
      var rowsN = Math.ceil(hs.length / cols), rw = r.w / cols, rh = r.h / rowsN;
      hs.forEach(function (h, i) {
        var cx = r.x + (i % cols) * rw, cy = r.y + Math.floor(i / cols) * rh, cur = b && b.cur === h.id, rank = h.alive ? (b ? b.F.rankOf(h.id) : h.rank) : 0;
        if (cur) { ctx.save(); ctx.fillStyle = 'rgba(122,18,24,0.35)'; ctx.fillRect(cx + 2 * u, cy + 2 * u, rw - 4 * u, rh - 4 * u); ctx.strokeStyle = 'rgba(242,215,142,0.7)'; ctx.lineWidth = 1.5 * u; ctx.strokeRect(cx + 2 * u, cy + 2 * u, rw - 4 * u, rh - 4 * u); ctx.restore(); }
        var pr = Math.min(rh * 0.36, 20 * u), px = cx + 10 * u + pr, py = cy + rh / 2;
        chip(ctx, h, px, py, pr, cur);
        if (!h.alive) { ctx.save(); ctx.fillStyle = 'rgba(8,4,4,0.6)'; ctx.beginPath(); ctx.arc(px, py, pr, 0, 7); ctx.fill(); ctx.restore(); }
        var tx = px + pr + 9 * u, tw = cx + rw - 10 * u - tx, fs = Math.max(12, 13 * u);
        B(ctx, h.name, tx, cy + rh * 0.12, fs, h.alive ? '#e6dcc4' : '#6c6256', 'left', 700);
        var nx = tx + bw(ctx, h.name, fs, 700) + 8 * u, room = cx + rw - 8 * u - nx, sub = cols > 1 ? (rank ? 'rank ' + rank : 'fallen') : rank ? h.cls + '  \u00b7  rank ' + rank : h.cls + '  \u00b7  fallen';
        if (bw(ctx, sub, fs * 0.82) > room) sub = rank ? h.cls + ' \u00b7 rank ' + rank : h.cls + ' \u00b7 down';
        if (bw(ctx, sub, fs * 0.82) > room) sub = rank ? 'rank ' + rank : 'fallen';
        if (bw(ctx, sub, fs * 0.82) > room) sub = rank ? 'rank ' + rank : 'down';
        B(ctx, sub, nx, cy + rh * 0.12 + fs * 0.12, fs * 0.82, '#a89a80');
        var by = cy + rh * 0.12 + fs + 6 * u, bh = Math.max(6, 7 * u);
        bar(ctx, { x: tx, y: by, w: tw * 0.66, h: bh }, h.hp / h.max, h.hp / h.max < 0.3 ? 'hpLow' : 'hp');
        B(ctx, h.hp + ' / ' + h.max, tx + tw * 0.66 + 6 * u, by - fs * 0.25, fs * 0.85, '#d8ccae');
        call('drawPartyRow', ctx, { id: h.id, rect: { x: tx, y: by + bh + 4 * u, w: tw * 0.66, h: Math.max(4, 5 * u) }, unit: h }, api);
      });
    }
    function drawActions(ctx, r, u, tall) {
      var b = S.battle, pr = S.prompt;
      if (b && b.phase === 'pick') return drawPick(ctx, r, u, tall);
      if (pr) return drawPrompt(ctx, r, u);
      var fs = Math.max(13, 14 * u), y = r.y + 12 * u;
      if (b) {
        var cu = b.cur ? b.units[b.cur] : null, a = b.action;
        if (cu && b.phase === 'act' && a) {
          T(ctx, cu.name, r.x + 14 * u, y, 11 * u, { color: cu.side === 'a' ? 'text.title' : '#e0a090', color2: cu.side === 'a' ? 'text.title2' : null });
          var what = a.kind === 'skill' ? C.skills[a.skill].name : a.kind === 'move' ? 'Moves' : a.kind === 'flee' ? 'Tries to flee' : 'Waits';
          B(ctx, what + (a.target && a.kind === 'skill' && !C.skills[a.skill].self ? '  \u2192  ' + (b.units[a.target] ? b.units[a.target].name : '') : ''), r.x + 14 * u, y + 24 * u, fs * 1.15, '#e6dcc4', 'left', 700);
        } else if (b.phase === 'intro') B(ctx, b.surprise ? 'Surprised! The ranks are thrown into disorder.' : 'Steel yourselves.', r.x + 14 * u, y + 10 * u, fs, '#b9ab8e');
        else { T(ctx, 'Round ' + Math.max(1, b.round), r.x + 14 * u, y, 11 * u, { color: 'text.title', color2: 'text.title2' });
          (b.lines || []).forEach(function (l, i, arr) { B(ctx, l, r.x + 14 * u, y + 26 * u + i * (fs + 8 * u), fs, i === arr.length - 1 ? '#e6dcc4' : '#8a7c68', 'left', i === arr.length - 1 ? 700 : 400); });
          if (S.auto) B(ctx, 'Autoplay (P to take over)', r.x + 14 * u, r.y + r.h - fs - 8 * u, fs * 0.9, '#c9a04a'); }
        return;
      }
      if (S.mode === 'end') { B(ctx, S.result === 'victory' ? 'The colossus lies in pieces. The expedition is complete.' : S.result === 'defeat' ? 'No one returns from the abbey.' : 'The party leaves the abbey with what it carries.', r.x + 14 * u, y + 8 * u, fs * 1.1, '#e6dcc4', 'left', 700); return; }
      // where the party is: the room or the passage, its segments (what is known of them) and where the party stands
      var here = roomById(S.dg.rooms, S.room), there = S.strip.right ? roomById(S.dg.rooms, S.strip.right) : null, inRoom = inRoomL();
      T(ctx, inRoom || !there ? here.name : 'Passage to the ' + (there.visited || there.scouted || there.id === S.dg.boss ? there.name : 'unknown'), r.x + 14 * u, y, 11 * u, { color: 'text.title', color2: 'text.title2' });
      B(ctx, S.dg.name + '  \u00b7  room ' + (S.dg.rooms.filter(function (q) { return q.visited; }).length) + ' of ' + S.dg.rooms.length, r.x + r.w - 14 * u, y, fs * 0.82, '#a89a80', 'right');
      if (S.strip.edge) {
        var n = S.strip.n, x0 = r.x + 40 * u, x1 = r.x + r.w - 40 * u, ly = y + 52 * u, span = S.strip.len - ROOM_W, ir = Math.min(15 * u, (x1 - x0) / (n + 2) * 0.3);
        ctx.save(); ctx.strokeStyle = 'rgba(201,160,74,0.45)'; ctx.lineWidth = 2 * u; ctx.setLineDash([4 * u, 5 * u]); ctx.beginPath(); ctx.moveTo(x0, ly); ctx.lineTo(x1, ly); ctx.stroke(); ctx.restore();
        var wx = function (w) { return x0 + (x1 - x0) * clamp((w - ROOM_W * 0.5) / (span), 0, 1); };
        icon(ctx, 'guard', x0, ly, ir * 0.9, true); icon(ctx, there && there.id === S.dg.boss ? 'rally' : 'guard', x1, ly, ir * 0.9, !!there && (there.visited || there.scouted));
        for (var i = 0; i < n; i++) { var sg = segAt(i), known = sg.seen || sg.scouted, ev = sg.ev.kind, kind = sg.done ? 'pass' : !known ? null : ev === 'battle' ? 'sword' : ev === 'trap' ? 'pin' : ev === 'curio' ? 'gold' : 'pass';
          var sx = wx(segX(i)); if (kind) icon(ctx, kind, sx, ly, ir, !sg.done); else { ctx.save(); ctx.fillStyle = '#1a1214'; ctx.strokeStyle = '#5a5048'; ctx.lineWidth = 1.5 * u; ctx.beginPath(); ctx.arc(sx, ly, ir, 0, 7); ctx.fill(); ctx.stroke(); ctx.restore(); B(ctx, '?', sx, ly - ir * 0.7, ir * 1.3, '#8a8278', 'center', 700); } }
        var px = wx(S.px - 1.5 * SP); ctx.save(); ctx.fillStyle = '#f2d78e'; ctx.beginPath(); ctx.moveTo(px, ly - ir - 4 * u); ctx.lineTo(px - 6 * u, ly - ir - 14 * u); ctx.lineTo(px + 6 * u, ly - ir - 14 * u); ctx.closePath(); ctx.fill(); ctx.restore();
      } else B(ctx, 'Choose a passage on the map to the right.', r.x + 14 * u, y + 40 * u, fs, '#d8ccae');
      var tc = !!P.touch, lines = S.flee ? ['The party runs back!'] : S.auto ? [tc ? 'Autoplay explores (tap to take over).' : 'Autoplay explores (P to take over).'] : S.strip.edge ? [tc ? 'Hold the right side of the view to walk on, the left to turn back.' : 'Hold \u2192 to walk on, \u2190 to turn back.  T lights a torch.', inRoom ? (tc ? 'Tap the map to choose another passage.' : 'Z: choose another passage.') : (tc ? 'Tap the torch to light one.' : 'Unknown segments may hide foes, traps or curios.')] : [tc ? 'Tap a passage.' : 'Z: choose a path.'];
      var wl = []; lines.forEach(function (l, i) { wrap(ctx, l, fs, i ? 400 : 700, r.w - 28 * u).forEach(function (q) { wl.push([q, i]); }); });
      wl.forEach(function (q, k) { B(ctx, q[0], r.x + 14 * u, r.y + r.h - (wl.length - k) * (fs + 7 * u) - 4 * u, fs, q[1] ? '#b9ab8e' : '#e6dcc4', 'left', q[1] ? 400 : 700); });
    }
    function drawPrompt(ctx, r, u) {
      var pr = S.prompt, fs = Math.max(13, 14 * u), y = r.y + 10 * u;
      var title = pr.kind === 'choose' ? 'Choose a path' : pr.kind === 'trap' ? pr.name + ' spotted' : pr.name;
      T(ctx, title, r.x + 14 * u, y, 11 * u, { color: 'text.title', color2: 'text.title2' });
      if (pr.kind === 'trap') B(ctx, 'Disarm chance ' + Math.round(pr.chance * 100) + '%', r.x + r.w - 14 * u, y, fs * 0.85, '#b9ab8e', 'right');
      var rowH = Math.min(30 * u, (r.h - 34 * u) / Math.max(1, pr.opts.length)), y0 = y + 22 * u;
      pr.opts.forEach(function (o, i) {
        var ry = y0 + i * rowH, rr = { x: r.x + 8 * u, y: ry, w: r.w - 16 * u, h: rowH - 3 * u }, sel = i === pr.sel;
        if (sel) { var sk = getSkin(); if (sk && sk.frame) { ctx.save(); ctx.translate(rr.x, rr.y); ctx.scale(2 * u, 2 * u); sk.frame(ctx, { x: 0, y: 0, w: rr.w / (2 * u), h: rr.h / (2 * u) }, { role: 'row' }); ctx.restore(); } else { ctx.fillStyle = 'rgba(122,18,24,0.55)'; ctx.fillRect(rr.x, rr.y, rr.w, rr.h); } }
        B(ctx, (i + 1) + '.  ' + (o.label || o), rr.x + 10 * u, rr.y + (rr.h - fs) / 2, fs, sel ? '#f8e2a2' : '#d8ccae', 'left', sel ? 700 : 400);
        zone({ kind: 'opt', i: i, x: rr.x, y: rr.y, w: rr.w, h: rr.h });
      });
    }
    function drawPick(ctx, r, u, tall) {
      var b = S.battle, cu = b.units[b.cur], acts = pickActs(cu), fs = Math.max(12, 13 * u), rp = b.F.rp;
      var head = cu.name + ' acts', y = r.y + 8 * u;
      T(ctx, head, r.x + 12 * u, y, 10.5 * u, { color: 'text.title', color2: 'text.title2' });
      var sel = acts[b.sel], tgt = b.stage === 'target' ? b.tlist[b.tsel] : null;
      var tc = !!P.touch, hint = S.auto ? (tc ? 'Autoplay chooses (tap to take over)' : 'Autoplay chooses (P to take over)') : b.stage === 'target' ? (sel.id === 'move' ? 'Pick an ally to swap with' : 'Pick a target') + (tc ? ': tap it' : '  (Z confirm, X back)') : tc ? 'Tap a skill' : '\u2190 \u2192 / 1-4 choose, Z confirm';
      var hs = fs * 0.82, hw = r.w - 24 * u - bw(ctx, head.toUpperCase(), 11 * u, 700) - 20 * u; while (hs > 9 && bw(ctx, hint, hs) > hw) hs -= 0.5;
      B(ctx, hint, r.x + r.w - 12 * u, y, hs, '#a89a80', 'right');
      // aim through A-24 (rings, chevrons, dimmed outsiders)
      var top = y + 22 * u, sw = (r.w - 24 * u) / 4, sh = tall ? 104 * u : 128 * u;
      for (var i = 0; i < 4; i++) {
        var a = acts[i], sk = C.skills[a.skill] || {}, dn = b.deny && b.deny.i === i ? b.deny : null, rr = { x: r.x + 12 * u + i * sw + (dn ? Math.sin(dn.t / 22) * 5 * u * Math.max(0, 1 - dn.t / 400) : 0), y: top, w: sw - 6 * u, h: sh }, on = i === b.sel;
        ctx.save(); if (!a.ok) ctx.globalAlpha = 0.55; win(ctx, rr, { role: 'window', focus: on, disabled: !a.ok, alert: !!dn }, u * 0.8); ctx.restore();
        var ir = Math.min(rr.w * 0.2, 22 * u);
        icon(ctx, sk.icon, rr.x + rr.w / 2, rr.y + 10 * u + ir, ir, a.ok);
        T(ctx, (i + 1) + '', rr.x + 9 * u, rr.y + 7 * u, 9 * u, { color: a.ok ? 'text.gold' : 'text.dim' });
        var nm = sk.name || '', nfs = Math.max(10, Math.min(fs, (rr.w - 10 * u) / Math.max(1, bw(ctx, nm, 10, 700)) * 10));
        B(ctx, nm, rr.x + rr.w / 2, rr.y + 16 * u + ir * 2, nfs, a.ok ? '#e6dcc4' : '#7c705e', 'center', 700);
        var p1 = rp.pipsSize ? rp.pipsSize({ scale: 1 }) : { w: 1, h: 1 }, psc = Math.min(2.8 * u, (rr.w - 14 * u) / Math.max(1, p1.w)), ps = { w: p1.w * psc, h: p1.h * psc };
        if (rp.drawPips) rp.drawPips(ctx, a.skill, rr.x + rr.w / 2 - ps.w / 2, rr.y + rr.h - ps.h - 10 * u, { actor: cu.id, scale: psc });
        zone({ kind: 'act', i: i, x: rr.x, y: rr.y, w: rr.w, h: rr.h });
      }
      // Move / Pass / Flee
      var by = top + sh + 8 * u, bh2 = Math.min(32 * u, r.y + r.h - by - 6 * u), names = ['Move', 'Pass', 'Flee'], ex = (r.w - 24 * u) / 3;
      for (var j = 0; j < 3; j++) {
        var a2 = acts[4 + j], q = { x: r.x + 12 * u + j * ex, y: by, w: ex - 6 * u, h: bh2 }, on2 = b.sel === 4 + j;
        ctx.save(); if (!a2.ok) ctx.globalAlpha = 0.5; win(ctx, q, { role: 'plate', focus: on2 }, u * 0.7); ctx.restore();
        icon(ctx, ['move', 'pass', 'flee'][j], q.x + 16 * u, q.y + q.h / 2, Math.min(11 * u, q.h * 0.36), a2.ok);
        B(ctx, names[j], q.x + 32 * u, q.y + (q.h - fs) / 2, fs, a2.ok ? (on2 ? '#f8e2a2' : '#d8ccae') : '#6c6256', 'left', 700);
        zone({ kind: 'act', i: 4 + j, x: q.x, y: q.y, w: q.w, h: q.h });
      }
      if (b.deny) { ctx.save(); ctx.globalAlpha = Math.min(1, (1100 - b.deny.t) / 250); B(ctx, b.deny.text, r.x + r.w / 2, by + bh2 + 4 * u, fs * 0.9, '#f0a080', 'center', 700); ctx.restore(); }
      // unit zones for tapping a target
      if (b.stage === 'target' && !S.auto) b.tlist.forEach(function (id) { var an = anchor(id); if (an) zone({ kind: 'unit', id: id, x: an.left - 10, y: an.top, w: an.w + 20, h: an.footY - an.top + 10 }); });
    }
    function drawSupplies(ctx, r, u) {
      var items = [['torch', S.supplies.torch, 'Torches'], ['food', S.supplies.food, 'Food'], ['key', S.supplies.key, 'Keys'], ['gold', S.gold, 'Gold']], w = r.w / 4, fs = Math.max(13, 15 * u);
      items.forEach(function (it, i) { var x = r.x + i * w, ir = Math.min(13 * u, r.h * 0.3); icon(ctx, it[0], x + ir + 4 * u, r.y + r.h / 2, ir, true);
        B(ctx, String(it[1]), x + ir * 2 + 10 * u, r.y + r.h / 2 - fs * 0.62, fs, '#f2d78e', 'left', 700);
        if (it[0] === 'torch') zone({ kind: 'torch', x: x, y: r.y, w: w, h: r.h }); });
    }
    function drawLight(ctx, r, u) {
      if (P.light === 'off') return;
      var fs = Math.max(11, 12 * u), names = ['Radiant', 'Dim', 'Shadowy', 'Dark', 'Pitch black'];
      T(ctx, 'Torchlight', r.x, r.y, 9 * u, { color: 'text.label' });
      B(ctx, names[lightTier()], r.x + r.w, r.y - 2 * u, fs, lightTier() >= 3 ? '#e2482e' : '#e8be5c', 'right', 700);
      bar(ctx, { x: r.x, y: r.y + 16 * u, w: r.w, h: Math.max(6, 8 * u) }, S.light / 100, 'charge');
    }
    function drawMap(ctx, r, u) {
      var dg = S.dg, cw = r.w / dg.cols, rh = r.h / dg.rows, rr = Math.min(cw, rh) * 0.24, pr = S.prompt, sel = pr && pr.kind === 'choose' ? pr.opts[pr.sel] : null;
      function P2(room) { return { x: r.x + (room.c + 0.5) * cw, y: r.y + (room.r + 0.5) * rh }; }
      dg.edges.forEach(function (e) { var a = roomById(dg.rooms, e.a), c = roomById(dg.rooms, e.b), pa = P2(a), pc = P2(c), known = a.visited || c.visited || e.walked;
        var hot = (sel && sel.edge === e.id) || S.strip.edge === e.id;
        ctx.save(); ctx.strokeStyle = hot ? '#f2d78e' : known ? 'rgba(201,160,74,0.55)' : 'rgba(120,100,80,0.25)'; ctx.lineWidth = (hot ? 2.6 : 1.6) * u; ctx.setLineDash(known ? [] : [3 * u, 4 * u]);
        ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pc.x, pc.y); ctx.stroke(); ctx.setLineDash([]);
        e.segs.forEach(function (s2, i) { var k = (i + 0.5) / e.segs.length, x = pa.x + (pc.x - pa.x) * k, y = pa.y + (pc.y - pa.y) * k; ctx.fillStyle = s2.done ? 'rgba(201,160,74,0.6)' : s2.seen || s2.scouted ? (s2.ev.kind === 'battle' ? '#c0282a' : s2.ev.kind === 'trap' ? '#e8a040' : s2.ev.kind === 'curio' ? '#f2d78e' : '#6c6256') : 'rgba(90,80,70,0.6)';
          ctx.beginPath(); ctx.arc(x, y, 2.2 * u, 0, 7); ctx.fill(); });
        ctx.restore(); });
      dg.rooms.forEach(function (room) { var p = toPx(P2(room)), here = room.id === S.room, boss = room.id === dg.boss;
        function toPx(q) { return q; }
        ctx.save(); ctx.fillStyle = here ? '#7a1218' : room.visited ? '#3a2e26' : room.scouted ? '#2a2420' : '#141010'; ctx.strokeStyle = boss ? '#e2482e' : here ? '#f2d78e' : room.visited || room.scouted ? '#c9a04a' : '#4a4038';
        ctx.lineWidth = (here ? 2.4 : 1.5) * u; ctx.beginPath(); ctx.rect(p.x - rr, p.y - rr, rr * 2, rr * 2); ctx.fill(); ctx.stroke();
        if (boss) { ctx.fillStyle = '#e2482e'; ctx.beginPath(); ctx.moveTo(p.x, p.y - rr * 0.6); ctx.lineTo(p.x + rr * 0.5, p.y + rr * 0.5); ctx.lineTo(p.x - rr * 0.5, p.y + rr * 0.5); ctx.fill(); }
        else if ((room.visited || room.scouted) && !room.done && room.ev.kind !== 'none') { ctx.fillStyle = room.ev.kind === 'battle' ? '#c0282a' : '#f2d78e'; ctx.beginPath(); ctx.arc(p.x, p.y, rr * 0.35, 0, 7); ctx.fill(); }
        ctx.restore(); });
      zone({ kind: 'path', x: r.x, y: r.y, w: r.w, h: r.h });
    }
    function drawHUD(ctx, L) {
      if (!S) return; L = L || lastL; var H = L.hud, u = L.u; S.zones = [];
      ctx.save();
      var bg = ctx.createLinearGradient(0, H.y, 0, H.y + H.h); bg.addColorStop(0, '#120c0d'); bg.addColorStop(1, '#070506'); ctx.fillStyle = bg; ctx.fillRect(H.x, H.y, H.w, H.h);
      ctx.fillStyle = '#6e4c1a'; ctx.fillRect(H.x, H.y, H.w, Math.max(1, 2 * u)); ctx.fillStyle = 'rgba(242,215,142,0.35)'; ctx.fillRect(H.x, H.y + 2 * u, H.w, 1);
      try {
        var pad = 8 * u, R;
        if (L.mode === 'wide') {
          R = { party: { x: H.x + pad, y: H.y + pad, w: 400 * u, h: H.h - pad * 2 }, act: { x: H.x + 416 * u, y: H.y + pad, w: 500 * u, h: H.h - pad * 2 }, exp: { x: H.x + 924 * u, y: H.y + pad, w: H.w - 932 * u, h: H.h - pad * 2 } };
        } else {
          var y = H.y + pad, ph = 128 * u, ah = 206 * u;
          R = { party: { x: H.x + pad, y: y, w: H.w - pad * 2, h: ph }, act: { x: H.x + pad, y: y + ph + pad, w: H.w - pad * 2, h: ah }, exp: { x: H.x + pad, y: y + ph + ah + pad * 2, w: H.w - pad * 2, h: Math.max(140 * u, H.y + H.h - (y + ph + ah + pad * 2) - pad) } };
        }
        win(ctx, R.party, {}, u * 0.8); win(ctx, R.act, {}, u * 0.8); win(ctx, R.exp, {}, u * 0.8);
        hudRect('party', R.party); hudRect('actions', R.act); hudRect('expedition', R.exp);
        var ins = 8 * u;
        drawParty(ctx, { x: R.party.x + ins, y: R.party.y + ins * 0.6, w: R.party.w - ins * 2, h: R.party.h - ins * 1.2 }, u, L.mode === 'wide' ? 1 : 2);
        drawActions(ctx, { x: R.act.x + 2 * u, y: R.act.y + 4 * u, w: R.act.w - 4 * u, h: R.act.h - 8 * u }, u, L.mode === 'tall');
        var E = R.exp, sh = 40 * u;
        drawSupplies(ctx, { x: E.x + ins, y: E.y + ins, w: E.w - ins * 2, h: sh }, u);
        drawLight(ctx, { x: E.x + ins + 4 * u, y: E.y + ins + sh + 4 * u, w: E.w - ins * 2 - 8 * u, h: 30 * u }, u);
        var my = E.y + ins + sh + (P.light === 'off' ? 8 : 40) * u;
        drawMap(ctx, { x: E.x + ins, y: my, w: E.w - ins * 2, h: E.y + E.h - my - ins }, u);
      } catch (e) { stats.drawErrors++; if (stats.drawErrors < 4 && root.console) console.error('expedition-crawl hud:', e); }
      ctx.restore();
    }
    // everything in the recommended order (hosts with their own layers call the four passes themselves)
    function draw(ctx, L) { drawWorld(ctx, L); drawDark(ctx, L); drawWorldUI(ctx, L); drawHUD(ctx, L); }

    return api;
  }

  /* ======================= 6. Ranks adapter (A-24) ======================= */
  function bindRanks() { if (RK) return RK; var M = root.GameDNA_RankPositions; RK = M ? adaptRanks(M) : null; return RK; }
  // One A-24 instance per fight. Our skill data maps onto A-24's: from -> use, hits, ally / self -> side, multi -> aoe, push, pull,
  // move -> self (+ = back); damaging skills may hit corpses. 'Move' (swap with the ally next to you) is A-24's swap on adjacent ranks.
  function rankSpec(s) { return { use: s.from, hits: s.self ? undefined : s.hits, side: s.self ? 'self' : s.ally ? 'ally' : 'foe', aoe: !!s.multi, push: s.push || 0, pull: s.pull || 0,
    self: s.move || 0, corpse: !!(s.dmg && !s.ally && !s.self), name: s.name }; }
  function adaptRanks(M) {
    return { fight: function (b, corpses, SK) {
      var map = {}, k; for (k in SK) map[k] = rankSpec(SK[k]);
      map.__move = { use: '1234', hits: '1234', side: 'ally', swap: true, name: 'Move' };
      var rp = M.create({ ranks: 4, skills: map, skin: b.skin, anchor: function (id) { return b.anchorFn ? b.anchorFn(id) : null; }, uiRects: function () { return b.uiRectsFn ? b.uiRectsFn() : []; },
        params: { fallen: corpses ? 'corpse' : 'close', corpseActs: 6, plates: 'aim', ui: 2.2, style: 'smooth' } });
      var U = b.units, ids = function (side) { return Object.keys(U).filter(function (id) { return U[id].side === side && U[id].alive; }).sort(function (x, y) { return U[x].rank - U[y].rank; }); };
      rp.line('a', ids('a'), { reset: true }); rp.line('b', ids('b'), { reset: true });
      return { rp: rp, rankOf: function (id) { return rp.rank(id); }, line: function (s) { return rp.order(s); },
        canUse: function (id, s) { return rp.usable(id, s).ok; }, targets: function (id, s) { return rp.targets(id, s); },
        moveTargets: function (id) { var r = rp.rank(id); return rp.targets(id, '__move').filter(function (t) { return Math.abs(rp.rank(t) - r) === 1; }); },
        act: function (id, s, t) { return rp.act(id, s, t); }, swap: function (a, c) { return rp.act(a, '__move', c); },
        fall: function (id) { return rp.fall(id); }, remove: function (id) { return rp.remove(id); }, clearCorpse: function (id) { return rp.clearCorpse(id); }, isCorpse: function (id) { return rp.isCorpse(id); },
        shuffle: function (side, rng) { var l = rp.order(side); for (var i = l.length - 1; i > 0; i--) { var j = Math.floor(rng() * (i + 1)), t = l[i]; l[i] = l[j]; l[j] = t; } rp.line(side, l, { reset: true }); },
        update: function (dt) { rp.update(dt); }, place: function (id, spots) { return rp.place(id, spots); }, moving: function (id) { return rp.moving(id); } };
    } };
  }
  /* ======================= 7. checkContent and simulate (headless, no DOM) ======================= */
  function checkContent(content) {
    var C = mergeContent(content), errs = [], warns = [], k;
    function rankList(l, where) { if (!Array.isArray(l) || !l.length) { errs.push(where + ': empty rank list'); return; } l.forEach(function (r) { if (r !== 1 && r !== 2 && r !== 3 && r !== 4) errs.push(where + ': rank ' + r + ' is not 1-4'); }); }
    for (k in C.skills) { var s = C.skills[k], w = 'skill ' + k;
      rankList(s.from, w + ' from'); if (!s.self) rankList(s.hits, w + ' hits');
      if (!s.self && !s.dmg && !s.heal) errs.push(w + ': no dmg, heal or self effect');
      [s.dmg, s.heal].forEach(function (r) { if (r && !(r.length === 2 && r[0] >= 0 && r[1] >= r[0])) errs.push(w + ': bad range ' + JSON.stringify(r)); });
      if (s.acc != null && (s.acc < 1 || s.acc > 100)) errs.push(w + ': acc out of 1-100');
      if (s.anim && ['attack', 'slash', 'cast', 'guard', 'cheer'].indexOf(s.anim) < 0) errs.push(w + ': unknown anim ' + s.anim); }
    for (k in C.classes) { var c = C.classes[k];
      if (!c.skills || c.skills.length !== 4) errs.push('class ' + k + ': needs exactly 4 skills');
      (c.skills || []).forEach(function (sid) { if (!C.skills[sid]) errs.push('class ' + k + ': unknown skill ' + sid); });
      if (!(c.hp > 0)) errs.push('class ' + k + ': hp');
      // every class has a usable skill from every rank (A-24's rule; a skill is usable when its rank is in "from" and it has a target rank)
      for (var r = 1; r <= 4; r++) if (!(c.skills || []).some(function (sid) { var s2 = C.skills[sid]; return s2 && s2.from && s2.from.indexOf(r) >= 0; })) errs.push('class ' + k + ': no skill usable from rank ' + r); }
    for (k in C.enemies) { var e = C.enemies[k]; (e.skills || []).forEach(function (sid) { if (!C.skills[sid]) errs.push('enemy ' + k + ': unknown skill ' + sid); }); if (!e.skills || !e.skills.length) errs.push('enemy ' + k + ': no skills'); if (!(e.hp > 0)) errs.push('enemy ' + k + ': hp'); }
    for (k in C.packs) C.packs[k].forEach(function (p, i) { if (!p.length || p.length > 4) errs.push('pack ' + k + '[' + i + ']: 1-4 enemies'); p.forEach(function (id) { if (!C.enemies[id]) errs.push('pack ' + k + '[' + i + ']: unknown enemy ' + id); }); });
    for (k in C.events) C.events[k].forEach(function (ev, i) { var w2 = 'event ' + k + '[' + i + ']';
      if (ev.kind === 'battle' && !C.packs[ev.tier]) errs.push(w2 + ': no pack tier ' + ev.tier);
      if (ev.kind === 'curio' && !C.curios[ev.curio]) errs.push(w2 + ': unknown curio ' + ev.curio);
      if (ev.kind === 'trap' && !C.traps[ev.trap]) errs.push(w2 + ': unknown trap ' + ev.trap);
      if (['battle', 'curio', 'trap', 'none'].indexOf(ev.kind) < 0) errs.push(w2 + ': unknown kind ' + ev.kind); });
    for (k in C.curios) { var cu = C.curios[k]; if (cu.needs && !C.shop.items[cu.needs]) errs.push('curio ' + k + ': needs unknown supply ' + cu.needs); }
    (C.party || []).forEach(function (p, i) { if (!C.classes[p.cls]) errs.push('party[' + i + ']: unknown class ' + p.cls); });
    if (!C.packs.boss) errs.push('packs: no boss pack');
    if (C.dungeon.cols < 3) errs.push('dungeon: cols < 3');
    return { ok: !errs.length, errors: errs, warnings: warns };
  }
  // Plays one whole expedition with the autoplayer, headless, in fixed 60 Hz steps (the same code path as the game).
  function simulate(o) {
    o = o || {}; bindRanks();
    var rk = { permErrors: 0, illegal: 0, acts: 0, moves: 0, battles: 0 }, hooks = {}, k;
    if (o.hooks) for (k in o.hooks) hooks[k] = o.hooks[k];
    var userEnd = hooks.onBattleEnd;
    hooks.onBattleEnd = function (info, api2) { var F = inst.fight(); if (F) { var st = F.rp.stats(); rk.permErrors += st.permErrors || 0; rk.illegal += st.illegal || 0; rk.acts += st.acts || 0; rk.moves += st.moves || 0; rk.battles++; } if (userEnd) return userEnd(info, api2); };
    var inst = create({ content: o.content, params: o.params, hooks: hooks, seed: o.seed, auto: true });
    inst.start({ seed: o.seed || 1, auto: true, supplies: o.supplies, party: o.party });
    var limit = o.limitMs || 900000, t = 0;
    while (!inst.ended() && t < limit) { inst.update(STEP); t += STEP; }
    var st = inst.state(), ev = inst.events();
    return { seed: o.seed || 1, result: st.result || 'timeout', timedOut: !inst.ended(), ms: Math.round(t), gold: st.gold, loot: st.loot, survivors: st.heroes.filter(function (h) { return h.alive; }).length,
      stats: st.stats, illegal: inst.stats().illegal, ranks: rk, rooms: st.rooms, flawless: st.result === 'victory' && st.heroes.every(function (h) { return h.alive; }),
      classesUsed: st.heroes.map(function (h) { return h.cls; }), enemiesMet: Object.keys(inst.raw().met || {}) };
  }

  var lib = { version: VERSION, create: function (o) { if (!bindRanks()) throw new Error('expedition-crawl: load the A-24 rank-positions module (GameDNA_RankPositions) first'); return create(o); },
    checkContent: checkContent, simulate: simulate, mergeContent: mergeContent,
    SKILLS: SKILLS, CLASSES: CLASSES, ENEMIES: ENEMIES, PACKS: PACKS, CURIOS: CURIOS, TRAPS: TRAPS, EVENTS: EVENTS, DUNGEON: DUNGEON, SHOP: SHOP, PARTY: PARTY, DEFAULTS: DEFAULTS,
    WORLD: { SEG: SEG, ROOM_W: ROOM_W, SP: SP, GAP: GAP } };
  root.GameDNA_ExpeditionCrawl = lib;
})(typeof window !== 'undefined' ? window : this);
