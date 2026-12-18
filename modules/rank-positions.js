/* GameDNA A-24 . Rank positions & skill reach . module v1 (plain script, no dependencies, one global: GameDNA_RankPositions)
 *
 *   const rp = GameDNA_RankPositions.create({
 *     ranks: 4,                                   // ranks per side (1 = front, nearest the enemy)
 *     skills: { slash: { use: '12', hits: '12' }, shove: { use: '12', hits: '12', push: 1 }, ... },   // or preset names
 *     isAlive: id => <host HP > 0>,               // optional: the module closes the line by itself when a unit falls
 *     anchor: id => ({ x, footY, top, w }),       // screen px of the drawn unit (for the markers); null = skip it
 *     uiRects: () => [{ x, y, w, h }],            // optional: HUD rects the markers must stay off
 *     onMove: m => {},                            // optional: every rank change {id, from, to, kind} (push, pull, swap, shift, self, close, make-way)
 *     params: { fallen: 'close', slideMs: 320, plates: 'always', ui: 1, style: 'auto' },
 *     skin: 'pixel16'                             // optional: drawn through GameDNA_Skin when skin-api.js is loaded
 *   });
 *   rp.line('party', ['knight', 'spear', 'archer', 'mage']);   // front first; again at every battle / wave start
 *   rp.line('foes',  ['ghoul', 'cultist', 'imp', 'wisp']);
 *   rp.usable(actor, skill) -> { ok, why }      rp.targets(actor, skill) -> [ids]      rp.canHit(actor, skill, target)
 *   rp.act(actor, skill, target) -> { ok, why, hit: [ids], moves: [...] }   // at the moment the action resolves
 *   rp.plan(actor, [skills]) -> { skill, target } | { shift: -1 | 1 }      // enemy AI and autopilot
 *   rp.shift(id, dir); rp.swap(a, b); rp.move(id, delta, kind); rp.fall(id); rp.revive(id)
 *   rp.update(dtMs)                             // once per fixed step (slides, falls)
 *   rp.place(id, spots) -> { x, y }             // where to draw the unit: spots[rank - 1] = the host's own slot points
 *   rp.aim(actor, skill, target) / rp.aim(null) // while the player picks a skill or a target
 *   rp.drawGround(ctx) before the units, rp.draw(ctx) after them; rp.drawPips(ctx, skill, x, y, { actor })
 *
 * The module never changes damage, hit chance or turn order: the game keeps its own rules. It decides who may act
 * (the skill's "use" ranks), whom they may hit (its "hits" ranks) and where everyone stands (push, pull, swap, falls).
 * Source is ASCII only.
 */
(function (root) {
  'use strict';
  var VERSION = '1.0.0';
  var DEFAULTS = { ranks: 4, fallen: 'close', corpseActs: 6, slideMs: 320, retarget: 'nearest', plates: 'always', ui: 1, style: 'auto',
    pulse: 'on', arrows: 'on' };
  var PRESETS = {
    melee:   { use: '12',   hits: '12',   name: 'Strike' },
    reach:   { use: '123',  hits: '123',  name: 'Thrust' },
    lunge:   { use: '34',   hits: '12',   self: -2, name: 'Lunge' },
    ranged:  { use: '234',  hits: '1234', name: 'Shoot' },
    magic:   { use: '1234', hits: '1234', name: 'Cast' },
    blast:   { use: '34',   hits: '12',   aoe: true, name: 'Blast' },
    sweep:   { use: '1234', hits: '1234', aoe: true, name: 'Sweep' },
    shove:   { use: '12',   hits: '12',   push: 1, name: 'Shove' },
    hook:    { use: '234',  hits: '234',  pull: 1, name: 'Hook' },
    heal:    { use: '1234', hits: '1234', side: 'ally', name: 'Heal' },
    guard:   { use: '1234', side: 'self', name: 'Guard' },
    rally:   { use: '1234', hits: '1234', side: 'ally', swap: true, name: 'Rally' },
    retreat: { use: '12',   hits: '12',   self: 1, name: 'Strike back' },
    shift:   { use: '1234', side: 'self', shift: true, name: 'Shift' }
  };

  /* ---------- small helpers ---------- */
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function num(v, d) { return v == null || v === '' || isNaN(+v) ? d : +v; }
  function ease(u) { u = clamp(u, 0, 1); return u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2; }
  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  // '12', '1-3', '1,2', [1, 2], 'any' / '*' / 'all' -> sorted unique ranks inside 1..n (out-of-range entries are reported by lint)
  function parseRanks(v, n, out) {
    var r = [], bad = [], i, s;
    if (v == null || v === '') return { ranks: r, bad: bad };
    if (v === 'any' || v === '*' || v === 'all' || v === true) { for (i = 1; i <= n; i++) r.push(i); return { ranks: r, bad: bad }; }
    var items = [];
    if (Array.isArray(v)) items = v.slice();
    else if (typeof v === 'number') items = [v];
    else {
      s = String(v).replace(/\s+/g, '');
      var m = s.match(/^(\d)-(\d)$/);
      if (m) { for (i = +m[1]; i <= +m[2]; i++) items.push(i); }
      else if (s.indexOf(',') >= 0) items = s.split(',');
      else items = s.split('');
    }
    for (i = 0; i < items.length; i++) {
      var k = +items[i];
      if (!(k >= 1 && k <= n && Math.floor(k) === k)) { bad.push(items[i]); continue; }
      if (r.indexOf(k) < 0) r.push(k);
    }
    r.sort(function (a, b) { return a - b; });
    return { ranks: r, bad: bad };
  }
  // normalise one skill spec (object or preset name) -> {id, name, use, hits, side, aoe, push, pull, self, swap, shift, corpse}
  function normSkill(id, spec, n) {
    var s = spec, base = null, problems = [];
    if (typeof s === 'string') { base = PRESETS[s]; s = {}; if (!base) problems.push('unknown preset "' + spec + '"'); }
    else if (s && s.preset) { base = PRESETS[s.preset]; if (!base) problems.push('unknown preset "' + s.preset + '"'); }
    s = s || {};
    var src = {}, k;
    if (base) for (k in base) src[k] = base[k];
    for (k in s) if (k !== 'preset') src[k] = s[k];
    var side = src.side === 'ally' || src.side === 'self' ? src.side : 'foe';
    if (src.side != null && src.side !== 'foe' && src.side !== 'ally' && src.side !== 'self' && src.side !== 'enemy') problems.push('side must be foe, ally or self');
    var U = parseRanks(src.use == null ? 'any' : src.use, n), Hh = parseRanks(side === 'self' ? null : src.hits == null ? 'any' : src.hits, n);
    if (U.bad.length) problems.push('use has ranks outside 1..' + n + ': ' + U.bad.join(','));
    if (Hh.bad.length) problems.push('hits has ranks outside 1..' + n + ': ' + Hh.bad.join(','));
    if (!U.ranks.length) problems.push('use is empty');
    if (side !== 'self' && !Hh.ranks.length) problems.push('hits is empty');
    var push = Math.max(0, Math.round(num(src.push, 0))), pull = Math.max(0, Math.round(num(src.pull, 0))), self = Math.round(num(src.self, 0));
    if (push && pull) problems.push('push and pull together');
    if (src.swap && side !== 'ally') problems.push('swap needs side ally');
    return { id: String(id), name: src.name != null ? String(src.name) : String(id), use: U.ranks, hits: side === 'self' ? [] : Hh.ranks, side: side,
      aoe: !!src.aoe, push: push, pull: pull, self: self, swap: !!src.swap, shift: !!src.shift, corpse: !!src.corpse, problems: problems };
  }
  // lint({skills, ranks}) -> [problem strings]; also used by the data checker
  function lint(skills, n) {
    n = Math.max(1, Math.round(num(n, 4)));
    var out = [], k;
    if (!skills || typeof skills !== 'object') return ['skills must be an object {id: spec}'];
    for (k in skills) if (has(skills, k)) { var s = normSkill(k, skills[k], n); s.problems.forEach(function (p) { out.push(k + ': ' + p); }); }
    return out;
  }

  /* ---------- 3x5 pixel font (digits, caps, a few marks) ---------- */
  var GL = { '0': '75557', '1': '26227', '2': '61247', '3': '61216', '4': '55711', '5': '74616', '6': '34757', '7': '71222', '8': '75757', '9': '75716',
    A: '25755', B: '65656', C: '34443', D: '65556', E: '74647', F: '74644', G: '34553', H: '55755', I: '72227', K: '55655', L: '44447', M: '57555',
    N: '65555', O: '25552', P: '65644', R: '65655', S: '34216', T: '72222', U: '55557', V: '55552', W: '55575', X: '55255', Y: '55222',
    '+': '02720', '-': '00700', '!': '22202', ' ': '00000' };

  /* ---------- the instance ---------- */
  function create(o) {
    o = o || {};
    var API = root.GameDNA_Skin || null, SK = null;
    if (o.skin !== false && API && API.resolve) { try { SK = API.resolve(o.skin); } catch (e) { SK = null; } }
    var P = {}, k;
    for (k in DEFAULTS) P[k] = DEFAULTS[k];
    if (o.ranks != null) P.ranks = o.ranks;
    if (o.params) for (k in o.params) if (has(DEFAULTS, k) && o.params[k] != null && o.params[k] !== '') P[k] = o.params[k];
    function normP() {
      P.ranks = clamp(Math.round(num(P.ranks, 4)), 1, 8);
      P.fallen = P.fallen === 'corpse' ? 'corpse' : 'close';
      P.corpseActs = clamp(Math.round(num(P.corpseActs, 6)), 1, 99);
      P.slideMs = clamp(num(P.slideMs, 320), 0, 2000);
      P.retarget = P.retarget === 'off' ? 'off' : 'nearest';
      P.plates = P.plates === 'aim' || P.plates === 'off' ? P.plates : 'always';
      P.ui = clamp(num(P.ui, 1), 0.25, 8);
      P.style = P.style === 'pixel' || P.style === 'smooth' ? P.style : 'auto';
    }
    normP();
    var N = P.ranks, SKILLS = {}, LINES = {}, SIDES = [], warned = {}, clock = 0, AIM = null, drawnRects = [], groundDrawnAt = -1, updates = 0;
    var GONE = {};                       // id -> {side, place: {x, y}, rank} of units that left a line (closed up), so the host can still draw the body
    var SL = {};                         // id -> active slide {from, to, t, dur, kind}
    var RX = {};                         // id -> ring radius at rest (kept while its line slides)
    var LASTP = {};                      // id -> last place() result
    var ST = { lines: 0, acts: 0, legal: 0, illegal: 0, illegalRank: 0, illegalTarget: 0, illegalDead: 0, unknownSkill: 0, retargets: 0,
      moves: 0, pushes: 0, pulls: 0, shifts: 0, swaps: 0, selfMoves: 0, closes: 0, corpses: 0, crumbles: 0, revives: 0, falls: 0,
      permErrors: 0, plans: 0, planShifts: 0, usableCalls: 0, targetCalls: 0, updates: 0, draws: 0, errors: 0, warnings: 0 };

    function dbg(e) { if (typeof o.debug === 'function') { try { o.debug(e); } catch (x) { } } }
    function warnOnce(key, msg) { if (warned[key]) return; warned[key] = 1; ST.warnings++; try { if (root.console) console.warn('GameDNA_RankPositions: ' + msg); } catch (e) { } }
    function emit(moves) { if (moves.length && typeof o.onMove === 'function') for (var i = 0; i < moves.length; i++) call(o.onMove, moves[i]); return moves; }
    function call(fn, a, b) { if (typeof fn === 'function') { try { return fn(a, b); } catch (x) { ST.errors++; warnOnce('cb', 'a host callback threw: ' + x); } } return undefined; }

    /* ----- skills ----- */
    function addSkills(map) {
      if (!map) return;
      var list = Array.isArray(map) ? map : null, id;
      if (list) { list.forEach(function (s) { if (s && s.id != null) SKILLS[String(s.id)] = normSkill(s.id, s, N); }); return; }
      for (id in map) if (has(map, id)) {
        var s = normSkill(id, map[id], N); SKILLS[id] = s;
        if (s.problems.length) warnOnce('lint:' + id, 'skill ' + id + ': ' + s.problems.join('; '));
      }
    }
    addSkills(o.skills);
    function skillOf(sk) {
      if (sk == null) return null;
      if (typeof sk === 'object') { if (sk.id != null && SKILLS[sk.id]) return SKILLS[sk.id]; var t = normSkill(sk.id != null ? sk.id : 'inline', sk, N); return t; }
      var id = String(sk);
      if (SKILLS[id]) return SKILLS[id];
      if (PRESETS[id]) { SKILLS[id] = normSkill(id, id, N); return SKILLS[id]; }
      ST.unknownSkill++; warnOnce('sk:' + id, 'unknown skill "' + id + '": register it in skills (use / hits ranks); it is refused');
      return null;
    }

    /* ----- lines ----- */
    function entryOf(id) {
      for (var i = 0; i < SIDES.length; i++) { var L = LINES[SIDES[i]]; for (var j = 0; j < L.length; j++) if (L[j].id === id) return { side: SIDES[i], i: j, e: L[j] }; }
      return null;
    }
    function foeSide(side) { for (var i = 0; i < SIDES.length; i++) if (SIDES[i] !== side) return SIDES[i]; return null; }
    function checkPerm(side) {
      var L = LINES[side]; if (!L) return true;
      var seen = {}, ok = L.length <= N;
      for (var i = 0; i < L.length; i++) { if (seen[L[i].id]) ok = false; seen[L[i].id] = 1; }
      if (!ok) { ST.permErrors++; warnOnce('perm', 'line ' + side + ' is not a permutation of ranks 1..' + L.length); }
      return ok;
    }
    // line(side, ids, {reset}): front first. Known ids keep their relative order (a wave or a revive does not reshuffle the
    // party); new ids join at the back in the given order; ids missing from the list leave. reset: true takes the list as given.
    function line(side, ids, opt) {
      side = String(side); ids = (ids || []).filter(function (x) { return x != null; }).map(String);
      var old = LINES[side] || [], keep = [], i, seenIds = {};
      ids = ids.filter(function (x) { if (seenIds[x]) return false; seenIds[x] = 1; return true; });
      if (ids.length > N) { warnOnce('over:' + side, 'line ' + side + ' has ' + ids.length + ' units for ' + N + ' ranks; the extra units are left out'); ids = ids.slice(0, N); }
      if (opt && opt.reset) keep = ids.slice();
      else {
        for (i = 0; i < old.length; i++) if (ids.indexOf(old[i].id) >= 0) keep.push(old[i].id);
        for (i = 0; i < ids.length; i++) if (keep.indexOf(ids[i]) < 0) keep.push(ids[i]);
      }
      LINES[side] = keep.map(function (id) { return { id: id, corpse: false, ttl: 0, dead: false }; });
      if (SIDES.indexOf(side) < 0) SIDES.push(side);
      keep.forEach(function (id) { delete GONE[id]; delete SL[id]; delete RX[id]; });
      ST.lines++; checkPerm(side);
      dbg({ event: 'line', side: side, order: keep.slice() });
      return keep.slice();
    }
    function order(side) { return (LINES[side] || []).map(function (e) { return e.id; }); }
    function rank(id) { var f = entryOf(String(id)); return f ? f.i + 1 : 0; }
    function sideOf(id) { var f = entryOf(String(id)); return f ? f.side : (GONE[id] ? GONE[id].side : null); }
    function at(side, r) { var L = LINES[side]; var e = L && L[r - 1]; return e ? e.id : null; }
    function isCorpse(id) { var f = entryOf(String(id)); return !!(f && f.e.corpse); }
    function aliveId(id) {
      var f = entryOf(String(id)); if (!f || f.e.corpse || f.e.dead) return false;
      if (typeof o.isAlive === 'function') { var a = call(o.isAlive, id); if (a === false) return false; }
      return true;
    }

    /* ----- moves ----- */
    function startSlide(id, from, to, kind) {
      if (from === to) return;
      var cur = SL[id], start = from;
      if (cur) start = cur.from + (cur.to - cur.from) * ease(cur.t / Math.max(1, cur.dur));   // re-target a slide in progress
      var d = Math.abs(to - start);
      SL[id] = { from: start, to: to, t: 0, dur: P.slideMs * (0.75 + 0.25 * Math.min(3, d)), kind: kind };
    }
    // move(id, delta, kind): delta > 0 toward the back. The units passed slide one rank the other way. Returns the moves.
    function move(id, delta, kind) {
      id = String(id); var f = entryOf(id), moves = [];
      if (!f) return moves;
      var L = LINES[f.side], from = f.i, to = clamp(from + Math.round(delta || 0), 0, L.length - 1);
      if (to === from) return moves;
      var before = L.map(function (e) { return e.id; });
      L.splice(from, 1); L.splice(to, 0, f.e);
      for (var j = 0; j < L.length; j++) {
        var was = before.indexOf(L[j].id);
        if (was !== j) { moves.push({ id: L[j].id, from: was + 1, to: j + 1, kind: L[j].id === id ? (kind || 'move') : 'make-way' }); startSlide(L[j].id, was + 1, j + 1, L[j].id === id ? (kind || 'move') : 'make-way'); }
      }
      ST.moves++;
      if (kind === 'push') ST.pushes++; else if (kind === 'pull') ST.pulls++; else if (kind === 'shift') ST.shifts++; else if (kind === 'self') ST.selfMoves++;
      checkPerm(f.side);
      dbg({ event: 'move', id: id, kind: kind || 'move', from: from + 1, to: to + 1, side: f.side, order: order(f.side) });
      return emit(moves);
    }
    function swap(a, b) {
      a = String(a); b = String(b); var A = entryOf(a), B = entryOf(b), moves = [];
      if (!A || !B || A.side !== B.side || a === b) return moves;
      var L = LINES[A.side]; L[A.i] = B.e; L[B.i] = A.e;
      moves.push({ id: a, from: A.i + 1, to: B.i + 1, kind: 'swap' }, { id: b, from: B.i + 1, to: A.i + 1, kind: 'swap' });
      startSlide(a, A.i + 1, B.i + 1, 'swap'); startSlide(b, B.i + 1, A.i + 1, 'swap');
      ST.moves++; ST.swaps++; checkPerm(A.side);
      dbg({ event: 'move', id: a, kind: 'swap', from: A.i + 1, to: B.i + 1, with: b, side: A.side, order: order(A.side) });
      return emit(moves);
    }
    function shift(id, dir) { return move(id, dir < 0 ? -1 : 1, 'shift'); }
    // a unit fell: leave a corpse that holds the rank, or close up (the units behind slide forward)
    function fall(id) {
      id = String(id); var f = entryOf(id); if (!f || f.e.corpse || f.e.dead) return [];
      ST.falls++;
      if (P.fallen === 'corpse') { f.e.corpse = true; f.e.ttl = P.corpseActs; ST.corpses++; dbg({ event: 'corpse', id: id, rank: f.i + 1, side: f.side }); return []; }
      return removeEntry(f, 'close');
    }
    function removeEntry(f, why) {
      var L = LINES[f.side], before = L.map(function (e) { return e.id; }), moves = [];
      GONE[f.e.id] = { side: f.side, rank: f.i + 1, place: LASTP[f.e.id] || null };
      L.splice(f.i, 1); delete SL[f.e.id];
      for (var j = f.i; j < L.length; j++) { var was = before.indexOf(L[j].id); moves.push({ id: L[j].id, from: was + 1, to: j + 1, kind: 'close' }); startSlide(L[j].id, was + 1, j + 1, 'close'); }
      if (why === 'crumble') ST.crumbles++; else ST.closes++;
      checkPerm(f.side);
      dbg({ event: why, id: f.e.id, side: f.side, order: order(f.side) });
      return emit(moves);
    }
    function clearCorpse(id) { var f = entryOf(String(id)); if (f && f.e.corpse) return removeEntry(f, 'crumble'); return []; }
    function revive(id) {
      id = String(id); var f = entryOf(id);
      if (f) { if (f.e.corpse || f.e.dead) { f.e.corpse = false; f.e.dead = false; f.e.ttl = 0; ST.revives++; } return rank(id); }
      var g = GONE[id]; if (!g) return 0;
      var L = LINES[g.side]; if (L.length >= N) return 0;
      L.push({ id: id, corpse: false, ttl: 0, dead: false }); delete GONE[id]; ST.revives++; checkPerm(g.side);
      return L.length;
    }
    function remove(id) { var f = entryOf(String(id)); if (f) return removeEntry(f, 'close'); return []; }

    /* ----- rules ----- */
    function usable(actor, sk) {
      ST.usableCalls++;
      actor = String(actor); var s = skillOf(sk), f = entryOf(actor);
      if (!s) return { ok: false, why: 'unknown-skill' };
      if (!f) return { ok: false, why: 'not-in-line' };
      if (!aliveId(actor)) return { ok: false, why: 'dead' };
      var r = f.i + 1;
      if (s.use.indexOf(r) < 0) return { ok: false, why: 'rank', rank: r, use: s.use.slice() };
      if (s.side !== 'self' && !s.shift && !rawTargets(actor, s).length) return { ok: false, why: 'no-target', rank: r };
      return { ok: true, why: '', rank: r };
    }
    function rawTargets(actor, s) {
      var f = entryOf(actor); if (!f || !s) return [];
      if (s.side === 'self' || s.shift) return [actor];
      var side = s.side === 'ally' ? f.side : foeSide(f.side), L = LINES[side] || [], out = [];
      for (var i = 0; i < L.length; i++) {
        if (s.hits.indexOf(i + 1) < 0) continue;
        if (L[i].corpse) { if (s.corpse) out.push(L[i].id); continue; }
        if (!aliveId(L[i].id)) continue;
        if (s.swap && L[i].id === actor) continue;
        out.push(L[i].id);
      }
      return out;
    }
    function targets(actor, sk) {
      ST.targetCalls++;
      actor = String(actor); var s = skillOf(sk); if (!s) return [];
      var u = usable(actor, s); if (!u.ok) return [];
      return rawTargets(actor, s);
    }
    function canHit(actor, sk, target) { return target != null && targets(actor, sk).indexOf(String(target)) >= 0; }
    function skillsFor(actor, list) { return (list || []).map(function (sk) { var s = skillOf(sk), u = usable(actor, sk); return { id: s ? s.id : String(sk), name: s ? s.name : String(sk), ok: u.ok, why: u.why }; }); }
    // the legal target nearest the old one's rank (same side), or null
    function retarget(actor, sk, target) {
      var list = targets(actor, sk); if (!list.length) return null;
      if (target != null && list.indexOf(String(target)) >= 0) return String(target);
      var want = rank(target) || (GONE[target] && GONE[target].rank) || 1, best = list[0], bd = 99;
      list.forEach(function (id) { var d = Math.abs(rank(id) - want); if (d < bd) { bd = d; best = id; } });
      return best;
    }
    // act(actor, skill, target): the action resolves now. Refused actions move nobody; the host must skip them.
    function act(actor, sk, target, opt) {
      actor = String(actor); ST.acts++;
      var s = skillOf(sk), res = { ok: false, why: '', skill: s ? s.id : String(sk), actor: actor, target: target == null ? null : String(target), hit: [], moves: [], retargeted: false };
      if (!s) { res.why = 'unknown-skill'; ST.illegal++; dbg({ event: 'act', res: res }); return res; }
      var u = usable(actor, s);
      if (!u.ok) {
        res.why = u.why; ST.illegal++;
        if (u.why === 'rank') ST.illegalRank++; else if (u.why === 'dead' || u.why === 'not-in-line') ST.illegalDead++; else ST.illegalTarget++;
        dbg({ event: 'act', res: res }); return res;
      }
      var list = rawTargets(actor, s);
      if (s.side === 'self' || s.shift) { res.hit = [actor]; res.target = actor; }
      else if (s.aoe) res.hit = list.slice();
      else {
        var t = res.target;
        if (t == null || list.indexOf(t) < 0) {
          var nt = P.retarget === 'nearest' && t != null ? retarget(actor, s, t) : null;
          if (t == null && P.retarget === 'nearest') nt = list[0];
          if (!nt) { res.why = 'target'; ST.illegal++; ST.illegalTarget++; dbg({ event: 'act', res: res }); return res; }
          res.retargeted = t != null; if (t != null) ST.retargets++; res.target = nt; t = nt;
        }
        res.hit = [t];
      }
      res.ok = true; ST.legal++;
      res.skillSpec = s; res.shiftDir = s.shift ? (num(target, 0) < 0 || target === 'forward' ? -1 : 1) : 0;
      if (opt && opt.defer) { res.pending = true; dbg({ event: 'act', res: res }); return res; }
      res.moves = applyMoves(res);
      tickCorpses();
      dbg({ event: 'act', res: res });
      return res;
    }
    // commit(res, alive?): apply the moves of an act(..., {defer: true}) after the game applied its damage. Units that
    // fell meanwhile (alive(id) false, or the isAlive callback) are not pushed or pulled; the actor's own step still happens.
    function commit(res, alive) {
      if (!res || !res.ok || !res.pending) return [];
      res.pending = false;
      var gone = function (id) { if (typeof alive === 'function') return call(alive, id) === false; return !aliveId(id); };
      res.moves = applyMoves(res, gone);
      tickCorpses();
      dbg({ event: 'commit', res: res });
      return res.moves;
    }
    function applyMoves(res, gone) {
      var s = res.skillSpec, actor = res.actor, target = res.target;
      gone = gone || function () { return false; };
      // movement: the target first (push / pull / swap), then the actor's own step
      var tt = res.target == null || gone(res.target) ? null : res.target, m = [];
      if (s.swap && tt && tt !== actor) m = m.concat(swap(actor, tt));
      else if (s.push && tt && tt !== actor && !s.aoe) m = m.concat(move(tt, s.push, 'push'));
      else if (s.pull && tt && tt !== actor && !s.aoe) m = m.concat(move(tt, -s.pull, 'pull'));
      else if (s.aoe && (s.push || s.pull)) res.hit.slice().reverse().forEach(function (h) { if (!gone(h)) m = m.concat(move(h, s.push || -s.pull, s.push ? 'push' : 'pull')); });
      if (s.self && !gone(actor)) m = m.concat(move(actor, s.self, 'self'));
      if (s.shift) m = m.concat(move(actor, res.shiftDir, 'shift'));
      return m;
    }
    function tickCorpses() {
      for (var i = 0; i < SIDES.length; i++) {
        var L = LINES[SIDES[i]];
        for (var j = L.length - 1; j >= 0; j--) if (L[j].corpse && --L[j].ttl <= 0) removeEntry({ side: SIDES[i], i: j, e: L[j] }, 'crumble');
      }
    }
    // plan(actor, skills, {pick}): the first usable skill (in the given order) and a target; with none usable, a shift
    // toward the nearest rank where one is. pick(list, skill) may choose among the legal targets (default: the front one).
    function plan(actor, list, opt) {
      ST.plans++; actor = String(actor); list = list || [];
      var r = rank(actor), i;
      for (i = 0; i < list.length; i++) {
        var s = skillOf(list[i]); if (!s || s.shift) continue;
        var tl = targets(actor, s); if (!tl.length) continue;
        var t = s.side === 'self' ? actor : opt && typeof opt.pick === 'function' ? call(opt.pick, tl, s) : tl[0];
        if (t == null || tl.indexOf(String(t)) < 0) t = tl[0];
        return { skill: s.id, target: String(t), targets: tl };
      }
      if (!r) return { skill: null };
      var best = 0, bd = 99;
      for (i = 0; i < list.length; i++) { var q = skillOf(list[i]); if (!q || q.shift) continue; q.use.forEach(function (u) { var d = Math.abs(u - r); if (d && d < bd) { bd = d; best = u; } }); }
      var L = LINES[sideOf(actor)] || [];
      if (!best || best > L.length) return { skill: null };
      ST.planShifts++;
      return { skill: null, shift: best < r ? -1 : 1 };
    }

    /* ----- clock ----- */
    function update(dt) {
      dt = num(dt, 1000 / 60); if (dt < 0) dt = 0;
      clock += dt; updates++; ST.updates++;
      try {
        if (typeof o.isAlive === 'function') for (var i = 0; i < SIDES.length; i++) {
          var ids = order(SIDES[i]);
          for (var j = 0; j < ids.length; j++) {
            var f = entryOf(ids[j]); if (!f || f.e.corpse || f.e.dead || call(o.isAlive, ids[j]) !== false) continue;
            fall(ids[j]); f = entryOf(ids[j]); if (f && !f.e.corpse) f.e.dead = true;
          }
        }
        for (var id in SL) if (has(SL, id)) { SL[id].t += dt; if (SL[id].t >= SL[id].dur) delete SL[id]; }
        cacheRings();
      } catch (x) { ST.errors++; warnOnce('upd', 'update error: ' + x); }
    }
    // ring radii are measured in update() while a line stands still (never in a draw), so ?t=&freeze=1 matches play and a
    // ring keeps its size while any unit of its line slides
    function cacheRings() {
      if (typeof o.anchor !== 'function') return;
      var u = P.ui;
      for (var i = 0; i < SIDES.length; i++) {
        var L = LINES[SIDES[i]], moving = false, j, k;
        for (j = 0; j < L.length; j++) if (SL[L[j].id]) moving = true;
        if (moving) continue;
        var an = L.map(function (e) { return anchorOf(e.id); });
        for (j = 0; j < L.length; j++) {
          if (!an[j]) continue;
          var rx = Math.max(6 * u, (an[j].w ? an[j].w : 16 * u) * 0.55);
          for (k = 0; k < L.length; k++) if (k !== j && an[k]) rx = Math.min(rx, Math.abs(an[k].x - an[j].x) / 2 - 3 * u);
          rx = Math.max(4 * u, rx);
          RX[L[j].id] = RX[L[j].id] != null ? Math.min(RX[L[j].id], rx) : rx;   // a line that thins out never grows its rings (line() resets them)
        }
      }
    }
    function pos(id) {
      id = String(id); var r = rank(id);
      if (!r) return GONE[id] ? GONE[id].rank : 0;
      var s = SL[id]; if (!s) return r;
      return s.from + (s.to - s.from) * ease(s.t / Math.max(1, s.dur));
    }
    function moving(id) { var s = SL[String(id)]; return s ? { from: s.from, to: s.to, k: clamp(s.t / Math.max(1, s.dur), 0, 1), kind: s.kind, dir: s.to > s.from ? 1 : -1 } : null; }
    // place(id, spots): spots = [{x, y}, ...] indexed by rank - 1 (the host's own slot points) or a function(rank) -> {x, y}
    function place(id, spots) {
      id = String(id);
      var p = pos(id), get = typeof spots === 'function' ? spots : function (r) { return spots && spots[clamp(r, 1, spots.length) - 1]; };
      if (!p) return LASTP[id] || null;
      var a = Math.floor(p), b = Math.ceil(p), A = get(a), B = get(b), q = p - a;
      if (!A || !B) return LASTP[id] || null;
      var out = { x: A.x + (B.x - A.x) * q, y: A.y + (B.y - A.y) * q, rank: rank(id) || p, moving: !!SL[id] };
      if (rank(id)) LASTP[id] = out;
      return out;
    }

    /* ----- drawing ----- */
    function colors() {
      var pal = SK && SK.palette ? SK.palette : null, tok = function (p, d) { try { var v = SK && SK.token ? SK.token(p) : null; return v && v !== p ? v : d; } catch (e) { return d; } };
      return {
        ink: pal ? tok('ink', '#120a10') : '#120a10',
        a: tok('team.aLight', tok('team.a', '#7aa8e8')), b: tok('team.bLight', tok('team.b', '#e05a4a')),
        foe: tok('overlay.attack.edge', '#ff6a4a'), ally: tok('fx.heal', '#8af0a0'), gold: tok('text.accent', '#ffd36a'),
        text: tok('text.main', '#f4ecdc'), dim: tok('text.dim', '#6a6270'), move: tok('overlay.move.edge', '#9fd0ff')
      };
    }
    function pixelMode(ctx) {
      if (P.style === 'pixel') return true; if (P.style === 'smooth') return false;
      if (SK) return !!SK.pixel;
      return !(ctx && ctx.imageSmoothingEnabled !== false && ctx.canvas && ctx.canvas.width > 480);
    }
    function glyphs(ctx, str, x, y, s, col) {
      ctx.fillStyle = col; str = String(str).toUpperCase();
      for (var i = 0; i < str.length; i++) {
        var g = GL[str[i]];
        if (g) for (var r = 0; r < 5; r++) { var bits = g.charCodeAt(r) - 48; for (var c = 0; c < 3; c++) if (bits & (4 >> c)) ctx.fillRect(x + c * s, y + r * s, s, s); }
        x += 4 * s;
      }
    }
    // smooth canvases: a serif numeral (cap height about 5 * s) with a dark outline, centred on cx, top at y
    function smoothNum(ctx, str, cx, y, s, col, ink) {
      var fam = SK && SK.fonts && SK.fonts.ui && SK.fonts.ui.family ? SK.fonts.ui.family : 'Georgia, "Times New Roman", serif';
      ctx.font = '700 ' + (7.2 * s).toFixed(2) + 'px ' + fam; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      ctx.lineJoin = 'round'; ctx.lineWidth = Math.max(1.5, 1.2 * s); ctx.strokeStyle = ink; ctx.strokeText(str, cx, y - 0.6 * s);
      ctx.fillStyle = col; ctx.fillText(str, cx, y - 0.6 * s);
    }
    function textW(str, s) { return String(str).length * 4 * s - s; }
    function hitsRect(r) {
      var rs = call(o.uiRects) || [];
      for (var i = 0; i < rs.length; i++) { var u = rs[i]; if (u && r.x < u.x + u.w && r.x + r.w > u.x && r.y < u.y + u.h && r.y + r.h > u.y) return true; }
      return false;
    }
    function anchorOf(id) { var a = call(o.anchor, id); if (!a || !isFinite(+a.x) || !isFinite(+(a.footY != null ? a.footY : a.y))) return null; return { x: +a.x, footY: +(a.footY != null ? a.footY : a.y), top: a.top != null ? +a.top : null, w: a.w != null ? +a.w : null }; }
    // which screen direction is "back" for a side (from the anchors of its first and last unit)
    function backDir(side) {
      var L = LINES[side] || []; if (L.length < 2) { var fs = foeSide(side), A0 = L[0] && anchorOf(L[0].id), F0 = fs && LINES[fs][0] && anchorOf(LINES[fs][0].id); return A0 && F0 ? (A0.x > F0.x ? 1 : -1) : 1; }
      var a = anchorOf(L[0].id), b = anchorOf(L[L.length - 1].id);
      return a && b && b.x < a.x ? -1 : 1;
    }
    function aimState() {
      if (!AIM) return null;
      var s = skillOf(AIM.skill), list = s ? targets(AIM.actor, s) : [];
      return { actor: AIM.actor, skill: s, list: list, target: AIM.target, ok: s ? usable(AIM.actor, s).ok : false };
    }
    // a unit sliding past another hides its marks mid-slide (1 at both ends, 0 in the middle), so two numerals never overlap
    function slideFade(id) { var m = SL[id]; if (!m) return 1; var k = clamp(m.t / Math.max(1, m.dur), 0, 1); return clamp(Math.abs(2 * k - 1) * 1.6 - 0.6, 0, 1); }
    function ellipse(ctx, x, y, rx, ry, px) {
      if (!px) { ctx.beginPath(); ctx.ellipse(x, y, Math.max(0.5, rx), Math.max(0.5, ry), 0, 0, Math.PI * 2); return; }
      ctx.beginPath();
      for (var yy = -ry; yy <= ry; yy += px) { var hw = Math.round(rx * Math.sqrt(Math.max(0, 1 - (yy * yy) / (ry * ry))) / px) * px; ctx.rect(Math.round(x - hw), Math.round(y + yy), hw * 2, px); }
    }
    function ring(ctx, x, y, rx, ry, col, alpha, px, width) {
      ctx.save(); ctx.globalAlpha *= alpha;
      if (px) {
        ctx.fillStyle = col;
        for (var a = 0; a < 64; a++) { var t = a / 64 * Math.PI * 2; ctx.fillRect(Math.round(x + Math.cos(t) * rx - px / 2), Math.round(y + Math.sin(t) * ry - px / 2), px, px); }
      } else { ctx.strokeStyle = col; ctx.lineWidth = width; ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); ctx.stroke(); }
      ctx.restore();
    }
    // ground pass: rank plates and target rings under the feet
    function drawGround(ctx) {
      if (!ctx) return; groundDrawnAt = updates; ST.draws++;
      try { ctx.save(); groundPass(ctx); } catch (x) { ST.errors++; warnOnce('dg', 'drawGround error: ' + x); } finally { try { ctx.restore(); } catch (e) { } }
    }
    function groundPass(ctx) {
      drawnRects = drawnRects.filter(function (r) { return r.pass !== 'ground'; });
      var GA = ctx.globalAlpha, C = colors(), u = P.ui, px = pixelMode(ctx) ? Math.max(1, Math.round(u)) : 0, A = aimState(), pulse = P.pulse === 'on' ? 0.5 + 0.5 * Math.sin(clock / 160) : 1;
      for (var i = 0; i < SIDES.length; i++) {
        var side = SIDES[i], L = LINES[side], lineMoving = L.some(function (q) { return !!SL[q.id]; });
        for (var j = 0; j < L.length; j++) {
          var e = L[j], an = anchorOf(e.id); if (!an) continue;
          // never wider than half the gap to the nearest other unit of the line, measured where they are drawn; while any
          // unit of the line slides, every ring keeps the size it had at rest (no ring grows or tangles mid-move)
          var rx = RX[e.id];
          if (rx == null) {
            var w = an.w ? an.w : 16 * u; rx = Math.max(6 * u, w * 0.55);
            for (var nb = 0; nb < L.length; nb++) { if (nb === j) continue; var na = anchorOf(L[nb].id); if (na) rx = Math.min(rx, Math.abs(na.x - an.x) / 2 - 3 * u); }
            rx = Math.max(4 * u, rx);
          }
          var ry = Math.max(2 * u, rx * 0.28);
          if (px) { rx = Math.round(rx / px) * px; ry = Math.max(px * 2, Math.round(ry / px) * px); }
          var x = px ? Math.round(an.x) : an.x, y = px ? Math.round(an.footY) : an.footY;
          var role = 'idle';
          if (A) {
            if (e.id === A.actor) role = 'actor';
            else if (A.list.indexOf(e.id) >= 0) role = A.skill && A.skill.side === 'ally' ? 'ally' : 'foe';
            else if (A.skill && ((A.skill.side === 'ally' && side === sideOf(A.actor)) || (A.skill.side === 'foe' && side !== sideOf(A.actor)))) role = 'out';
          }
          var rect = { x: x - rx - 2 * u, y: y - ry - 2 * u, w: rx * 2 + 4 * u, h: ry * 2 + 4 * u }, fade = slideFade(e.id);
          // a ring fades out while another unit of its line stands too close to share the floor (two rings never touch)
          for (var nb3 = 0; nb3 < L.length; nb3++) { if (nb3 === j) continue; var o3 = anchorOf(L[nb3].id), r3 = RX[L[nb3].id] || rx; if (o3) fade = Math.min(fade, clamp((Math.abs(o3.x - an.x) - rx - r3 - 2 * u) / (2 * u), 0, 1)); }
          // an arrow along the ground while a unit is pushed or pulled
          var m = SL[e.id];
          if (P.arrows === 'on' && m && (m.kind === 'push' || m.kind === 'pull') && m.t < m.dur) {
            var dir = (m.to > m.from ? 1 : -1) * backDir(side), k = clamp(m.t / m.dur, 0, 1), al = k < 0.8 ? 1 : (1 - k) / 0.2, ay = Math.round(an.footY + 1 * u), len = 14 * u;
            ctx.save(); ctx.globalAlpha *= al;
            arrow(ctx, an.x - dir * len * 0.9, ay, dir, len, m.kind === 'push' ? C.foe : C.move, C.ink, !!px, Math.max(1, px || u));
            ctx.restore();
            drawnRects.push({ kind: 'arrow', pass: 'ground', id: e.id, x: an.x - len, y: ay - 3 * u, w: len * 2, h: 6 * u });
          }
          if (hitsRect(rect) || fade <= 0) continue;
          ctx.globalAlpha = GA * fade;
          if (e.corpse) { ctx.save(); ctx.globalAlpha *= 0.5; ctx.fillStyle = C.ink; ellipse(ctx, x, y, rx, ry, px); ctx.fill(); ctx.restore(); continue; }
          if (role === 'foe' || role === 'ally') {
            var col = role === 'foe' ? C.foe : C.ally;
            ctx.save(); ctx.globalAlpha *= 0.28 + 0.22 * pulse; ctx.fillStyle = col; ellipse(ctx, x, y, rx, ry, px); ctx.fill(); ctx.restore();
            ring(ctx, x, y, rx, ry, col, 0.95, px, Math.max(1, 1.5 * u));
            if (A.target === e.id) ring(ctx, x, y, rx + 2 * u, ry + 1 * u, '#ffffff', 0.8 + 0.2 * pulse, px, Math.max(1, u));
          } else if (role === 'actor') {
            ctx.save(); ctx.globalAlpha *= 0.3; ctx.fillStyle = C.gold; ellipse(ctx, x, y, rx, ry, px); ctx.fill(); ctx.restore();
            ring(ctx, x, y, rx, ry, C.gold, 1, px, Math.max(1, 1.5 * u));
          } else if (P.plates === 'always' || (P.plates === 'aim' && A)) {
            ring(ctx, x, y, rx, ry, side === SIDES[0] ? C.a : C.b, role === 'out' ? 0.25 : 0.55, px, Math.max(1, u));
          }
          drawnRects.push({ kind: 'ring', pass: 'ground', id: e.id, x: x - rx, y: y - ry, w: rx * 2, h: ry * 2 });
          ctx.globalAlpha = GA;

        }
      }
    }
    // over pass: rank numerals at the feet, target chevrons over heads, arrows on forced moves
    function draw(ctx) {
      if (!ctx) return;
      if (groundDrawnAt !== updates) drawGround(ctx);
      ST.draws++;
      try { ctx.save(); overPass(ctx); } catch (x) { ST.errors++; warnOnce('dw', 'draw error: ' + x); } finally { try { ctx.restore(); } catch (e) { } }
    }
    function overPass(ctx) {
      drawnRects = drawnRects.filter(function (r) { return r.pass !== 'over'; });
      var C = colors(), u = P.ui, pxm = pixelMode(ctx), s = pxm ? Math.max(1, Math.round(u)) : u, A = aimState(), bob = Math.round(Math.sin(clock / 140) * 1.5 * u);
      for (var i = 0; i < SIDES.length; i++) {
        var side = SIDES[i], L = LINES[side], bd = backDir(side);
        for (var j = 0; j < L.length; j++) {
          var e = L[j], an = anchorOf(e.id); if (!an) continue;
          var role = 'idle';
          if (A) { if (e.id === A.actor) role = 'actor'; else if (A.list.indexOf(e.id) >= 0) role = 'target'; else if (A.skill && A.skill.side !== 'self' && (A.skill.side === 'ally') === (side === sideOf(A.actor))) role = 'out'; }
          // rank numeral just under the feet
          var fade2 = slideFade(e.id);
          // and while another unit of the line stands closer than two numeral widths (passing by)
          for (var nb2 = 0; nb2 < L.length; nb2++) { if (nb2 === j) continue; var o2 = anchorOf(L[nb2].id); if (o2) fade2 = Math.min(fade2, clamp((Math.abs(o2.x - an.x) - 12 * u) / (6 * u), 0, 1)); }
          if (P.plates !== 'off' && (P.plates === 'always' || A) && fade2 > 0) {
            var sl = SL[e.id], shown = sl && sl.t / Math.max(1, sl.dur) < 0.5 ? Math.round(sl.from) : j + 1;
            var str = String(shown), tw = pxm ? textW(str, s) : 4 * s, nx = Math.round(an.x - tw / 2), ny = Math.round(an.footY + 3 * u), r = { x: nx - s, y: ny - s, w: tw + 2 * s, h: 7 * s };
            if (!hitsRect(r)) {
              var col = e.corpse ? C.dim : role === 'actor' ? C.gold : role === 'target' ? (A.skill && A.skill.side === 'ally' ? C.ally : C.foe) : role === 'out' ? C.dim : (side === SIDES[0] ? C.a : C.b);
              ctx.save(); ctx.globalAlpha *= (role === 'out' ? 0.7 : 1) * fade2;
              if (pxm) { glyphs(ctx, str, nx + s, ny + s, s, C.ink); glyphs(ctx, str, nx, ny, s, col); }
              else smoothNum(ctx, str, an.x, ny, s, col, C.ink);
              ctx.restore();
              drawnRects.push({ kind: 'rank', pass: 'over', id: e.id, x: r.x, y: r.y, w: r.w, h: r.h });
            }
          }
          // chevron over a legal target's head
          if (role === 'target' && an.top != null) {
            var sel = A.target === e.id, cs = (sel ? 4 : 3) * s, cy = Math.round(an.top - 4 * u - cs + (sel ? bob : 0)), cx = Math.round(an.x);
            var cr = { x: cx - cs - s, y: cy - s, w: cs * 2 + 2 * s, h: cs + 2 * s };
            if (!hitsRect(cr)) {
              var cc = A.skill && A.skill.side === 'ally' ? C.ally : C.foe;
              chevron(ctx, cx, cy, cs, C.ink, pxm, s, 1); chevron(ctx, cx, cy - s, cs, sel ? '#ffffff' : cc, pxm, s, 0);
              drawnRects.push({ kind: 'chevron', pass: 'over', id: e.id, x: cr.x, y: cr.y, w: cr.w, h: cr.h });
            }
          }
        }
      }
    }
    function chevron(ctx, cx, cy, size, col, pxm, s, out) {
      ctx.fillStyle = col;
      if (pxm) { for (var r = 0; r <= size; r += s) { var hw = size - r + out * s; ctx.fillRect(cx - hw, cy + r + out * s, hw * 2, s); } return; }
      ctx.beginPath(); ctx.moveTo(cx - size - out * s, cy + out * s); ctx.lineTo(cx + size + out * s, cy + out * s); ctx.lineTo(cx, cy + size + 2 * out * s); ctx.closePath(); ctx.fill();
    }
    function arrow(ctx, x, y, dir, len, col, ink, pxm, s) {
      var h = 3 * s;
      for (var pass = 0; pass < 2; pass++) {
        ctx.fillStyle = pass ? col : ink; var o2 = pass ? 0 : s;
        if (pxm) {
          var x0 = Math.round(x), xe = Math.round(x + dir * len);
          ctx.fillRect(Math.min(x0, xe - dir * h) - (pass ? 0 : s), Math.round(y) - s + o2 - (pass ? 0 : s), Math.abs(xe - dir * h - x0) + (pass ? 0 : 2 * s), 2 * s + (pass ? 0 : 2 * s));
          for (var i = 0; i <= h; i += s) ctx.fillRect(xe - dir * (h - i) - (dir > 0 ? s : 0) - (pass ? 0 : s), Math.round(y) - (h - i) - (pass ? 0 : s), s + (pass ? 0 : 2 * s), (h - i) * 2 + s + (pass ? 0 : 2 * s));
        } else {
          ctx.beginPath(); ctx.moveTo(x, y - s - o2); ctx.lineTo(x + dir * (len - h * 1.5), y - s - o2); ctx.lineTo(x + dir * (len - h * 1.5), y - h - s - o2);
          ctx.lineTo(x + dir * (len + o2), y); ctx.lineTo(x + dir * (len - h * 1.5), y + h + s + o2); ctx.lineTo(x + dir * (len - h * 1.5), y + s + o2); ctx.lineTo(x, y + s + o2); ctx.closePath(); ctx.fill();
        }
      }
    }
    // the reach icon: four "use" pips (ranks 4..1, rank 1 next to the divider) | four "hits" pips (ranks 1..4)
    function pipsSize(opt) { var s = num(opt && opt.scale, P.ui), d = 4 * s, g = 1 * s; return { w: N * 2 * (d + g) + 3 * s, h: d }; }
    function drawPips(ctx, sk, x, y, opt) {
      if (!ctx) return null; opt = opt || {};
      var s0 = skillOf(sk); if (!s0) return null;
      var C = colors(), pxm = pixelMode(ctx), sc = num(opt.scale, P.ui), d = pxm ? Math.max(3, Math.round(4 * sc)) : 4 * sc, g = pxm ? Math.max(1, Math.round(sc)) : sc;
      var actorRank = opt.actor != null ? rank(opt.actor) : 0, usableNow = opt.actor != null ? usable(opt.actor, s0).ok : true, dim = opt.dim != null ? !!opt.dim : !usableNow;
      var i, cx = x, cols = { use: C.gold, foe: C.foe, ally: C.ally, empty: '#3a3040' };
      ctx.save(); if (dim) ctx.globalAlpha *= 0.45;
      function pip(px0, filled, col, mark) {
        ctx.fillStyle = C.ink; if (pxm) ctx.fillRect(px0 - g, y - g, d + 2 * g, d + 2 * g); else { ctx.beginPath(); ctx.arc(px0 + d / 2, y + d / 2, d / 2 + g * 0.8, 0, Math.PI * 2); ctx.fill(); }
        ctx.fillStyle = filled ? col : cols.empty;
        if (pxm) ctx.fillRect(px0, y, d, d); else { ctx.beginPath(); ctx.arc(px0 + d / 2, y + d / 2, d / 2, 0, Math.PI * 2); ctx.fill(); }
        if (mark) { ctx.fillStyle = '#ffffff'; if (pxm) { ctx.fillRect(px0 + (d >> 1) - (g >> 1), y + (d >> 1) - (g >> 1), Math.max(1, g), Math.max(1, g)); } else { ctx.beginPath(); ctx.arc(px0 + d / 2, y + d / 2, d / 5, 0, Math.PI * 2); ctx.fill(); } }
      }
      for (i = N; i >= 1; i--) { pip(cx, s0.use.indexOf(i) >= 0, cols.use, actorRank === i); cx += d + g; }
      cx += g * 2;
      ctx.fillStyle = C.dim; ctx.fillRect(Math.round(cx - g * 2), y - g, Math.max(1, g), d + 2 * g); cx += g;
      if (s0.side === 'self' || s0.shift) { pip(cx, true, cols.use, false); }
      else for (i = 1; i <= N; i++) { pip(cx, s0.hits.indexOf(i) >= 0, s0.side === 'ally' ? cols.ally : cols.foe, false); if (s0.aoe && i < N && s0.hits.indexOf(i) >= 0 && s0.hits.indexOf(i + 1) >= 0) { ctx.fillStyle = s0.side === 'ally' ? cols.ally : cols.foe; ctx.fillRect(cx + d, y + (d >> 1) - (g >> 1), g, Math.max(1, g)); } cx += d + g; }
      ctx.restore();
      var r = { x: x - g, y: y - g, w: cx - x + g, h: d + 2 * g };
      drawnRects.push({ kind: 'pips', pass: 'ui', id: s0.id, x: r.x, y: r.y, w: r.w, h: r.h });
      return r;
    }
    function aim(actor, sk, target) {
      if (actor == null) { AIM = null; return; }
      AIM = { actor: String(actor), skill: sk == null ? null : (typeof sk === 'object' && sk.id != null ? sk.id : sk), target: target == null ? null : String(target) };
    }
    function state() {
      var out = { ranks: N, lines: {}, aim: AIM ? { actor: AIM.actor, skill: AIM.skill, target: AIM.target } : null, moving: [] };
      SIDES.forEach(function (sd) { out.lines[sd] = LINES[sd].map(function (e, i) { return { id: e.id, rank: i + 1, corpse: e.corpse }; }); });
      for (var id in SL) if (has(SL, id)) out.moving.push({ id: id, kind: SL[id].kind, from: SL[id].from, to: SL[id].to });
      return out;
    }
    function stats() { var c = {}; for (var k2 in ST) c[k2] = ST[k2]; return c; }
    function reset() { LINES = {}; SIDES = []; SL = {}; RX = {}; GONE = {}; LASTP = {}; AIM = null; drawnRects = []; }
    function set(p) { if (!p) return; for (var k2 in p) if (has(DEFAULTS, k2) && p[k2] != null && p[k2] !== '') P[k2] = p[k2]; var n0 = N; normP(); N = P.ranks; if (N !== n0) { var old = SKILLS, id; SKILLS = {}; for (id in old) SKILLS[id] = normSkill(id, o.skills && o.skills[id] != null ? o.skills[id] : id, N); } }

    return {
      version: VERSION,
      line: line, order: order, rank: rank, side: sideOf, at: at, isCorpse: isCorpse, sides: function () { return SIDES.slice(); },
      skill: function (sk) { var s = skillOf(sk); return s ? { id: s.id, name: s.name, use: s.use.slice(), hits: s.hits.slice(), side: s.side, aoe: s.aoe, push: s.push, pull: s.pull, self: s.self, swap: s.swap, shift: s.shift } : null; },
      addSkills: addSkills,
      usable: usable, targets: targets, canHit: canHit, skillsFor: skillsFor, retarget: retarget, act: act, commit: commit, plan: plan,
      move: move, swap: swap, shift: shift, fall: fall, revive: revive, remove: remove, clearCorpse: clearCorpse,
      update: update, pos: pos, place: place, moving: moving,
      aim: aim, drawGround: drawGround, draw: draw, drawPips: drawPips, pipsSize: pipsSize,
      state: state, stats: stats, lastDrawn: function () { return drawnRects.slice(); }, params: function () { var c = {}; for (var k2 in P) c[k2] = P[k2]; return c; },
      set: set, reset: reset
    };
  }

  root.GameDNA_RankPositions = { version: VERSION, create: create, presets: PRESETS, defaults: DEFAULTS, lint: lint, parseRanks: function (v, n) { return parseRanks(v, n || 4).ranks; }, normSkill: function (id, s, n) { return normSkill(id, s, n || 4); } };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.GameDNA_RankPositions;
})(typeof window !== 'undefined' ? window : typeof globalThis !== 'undefined' ? globalThis : this);
