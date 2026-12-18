/* call-response.js - Game DNA F-07 "Call-and-response cues" (module v1.0.0)
 *
 * One plain script, no dependencies, no import/export. Defines one global: GameDNA_CallResponse.
 * A cue engine: a caller (an enemy, an NPC, a drum) shows a rhythm pattern on the beat, and the player repeats it a set
 * number of beats later. Every cue has a sound and a visual tell: a tell icon at least one beat before the first call
 * note, a lamp for every call note (each lamp is the tell for its answer, `gap` beats later), and an answer socket with
 * a closing ring for every press that is due. Patterns are plain data: {call: [beats], gap, lead, tell, act, sound}.
 *
 *   const cr = GameDNA_CallResponse.create({ beat, caller: cue => ({x, y}), answerer: cue => ({x, y}),
 *     onResolve: slot => { if (slot.rating === 'miss') hurtHero(); else blockWithGameRule(slot); } });
 *   cr.cue('triple');            // queue a cue: it starts on the next beat
 *   cr.update(stepMs);           // the game's fixed step, every scene (also ?t= loops and autopilot)
 *   cr.press(event);             // the player's answer key; returns null when no answer is due (the game keeps the key)
 *   cr.draw(ctx);                // the call plate over the caller, the answer plate over the answerer
 *
 * The module only says WHEN a cue shows and WHEN a press is due; the game keeps its own damage and rules (onResolve).
 * Beats and the clock come from an F-04 GameDNA_BeatJudge instance when one is passed (`beat`), else from the module's
 * own beat clock: game time from update() until sound runs, then the audio clock. Sounds are scheduled on the beat
 * (AudioContext time), never at the key press. A press is judged at its EVENT time (timeStamp), minus output latency
 * and calibration offset; ratings use F-04's rateDelta when it is loaded. All state advances in update(); draw() only
 * paints, so ?t=<ms>&freeze=1 matches live play. No Math.random, no wall clock in the rules. ASCII only.
 */
(function (root) {
  'use strict';

  var VERSION = '1.0.1';
  var DEF = {
    bpm: 120, beatsPerBar: 4, perfect: 45, good: 100, lead: 1, gap: 'data', minGapMs: 150, rest: 1, align: 'beat',
    volume: 0.6, mute: false, sound: 'on', strike: 'on', autoplay: false, style: 'auto', scale: 0, plates: 'on',
    labels: 'on', textScale: 1, reduced: 'system', latency: 'auto', offset: 0, lookahead: 220
  };
  var GESTURES = ['pointerdown', 'mousedown', 'touchend', 'keydown', 'click'];
  var TELLS = { raise: 1, lamp: 1, wink: 1, count: 1 };
  var SOUNDS = { drum: 1, bell: 1, horn: 1, clap: 1 };

  /* ---------- built-in patterns (plain data; beats are fractions of the host's beat) ----------
   * call:  beat offsets of the call notes from the first one (0 first; 0.5 off-beat, 0.333 / 0.667 triplet or swing)
   * gap:   beats from each call note to its answer (>= 1: the lamp of a call note is the tell for its answer)
   * lead:  beats from the tell icon to the first call note (>= 1)
   * tell:  'raise' (a raised fist), 'lamp' (a lantern), 'wink' (an eye), 'count' (a 3-2-1 count-in)
   * act:   optional per note: 'tap' (default) or 'alt' (a second action, e.g. dodge instead of block)
   * sound: the call voice: 'drum', 'bell', 'horn', 'clap' */
  var PATTERNS = {
    single: { name: 'Single', label: 'ONE', call: [0], gap: 2, lead: 1, tell: 'raise', sound: 'drum' },
    double: { name: 'Double', label: 'TWO', call: [0, 1], gap: 2, lead: 1, tell: 'raise', sound: 'drum' },
    triple: { name: 'Triple', label: 'THREE', call: [0, 1, 2], gap: 4, lead: 1, tell: 'raise', sound: 'drum' },
    offbeat: { name: 'Off-beat', label: 'AND', call: [0, 1.5, 2], gap: 4, lead: 1, tell: 'lamp', sound: 'bell' },
    swing: { name: 'Swing', label: 'SWING', call: [0, 0.667, 1, 1.667], gap: 4, lead: 1, tell: 'wink', sound: 'clap' },
    triplet: { name: 'Triplet', label: 'TRIPLET', call: [0, 0.333, 0.667, 2], gap: 4, lead: 1, tell: 'count', sound: 'horn' },
    feint: { name: 'Feint', label: 'FEINT', call: [0, 1, 2], gap: 4, lead: 1, tell: 'raise', sound: 'drum', act: ['tap', 'tap', 'alt'] },
    countin: { name: 'Count-in', label: 'READY', call: [0, 1, 2, 3], gap: 4, lead: 2, tell: 'count', sound: 'horn' }
  };

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function num(v, d) { return v == null || v === '' || !isFinite(+v) ? d : +v; }
  function bool(v, d) { if (v == null || v === '') return d; if (v === 'off' || v === 'false' || v === '0' || v === 0 || v === false) return false; return true; }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function hit(a, b) { return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h; }
  function AudioCtor() { return root.AudioContext || root.webkitAudioContext || null; }
  function OfflineCtor() { return root.OfflineAudioContext || root.webkitOfflineAudioContext || null; }

  /* ---------- pattern data ---------- */
  function normPattern(src, id) {
    if (typeof src === 'string') src = PATTERNS[src];
    if (!src || typeof src !== 'object') return null;
    var p = {
      id: String(src.id || id || 'cue'), name: String(src.name || src.id || id || 'Cue'), label: String(src.label || src.name || id || 'CUE').toUpperCase().slice(0, 10),
      call: Array.isArray(src.call) ? src.call.map(function (v) { return num(v, 0); }) : [0],
      gap: num(src.gap, 2), lead: num(src.lead, 1), tell: TELLS[src.tell] ? src.tell : 'raise', sound: SOUNDS[src.sound] ? src.sound : 'drum',
      act: null
    };
    if (!p.call.length) p.call = [0];
    p.act = p.call.map(function (_, i) { var a = Array.isArray(src.act) ? src.act[i] : src.act; return a === 'alt' ? 'alt' : 'tap'; });
    return p;
  }
  // lint: everything a chart jam or CI needs to reject a pattern. Times are checked at `bpm` (default 120).
  function lint(src, o) {
    o = o || {};
    var errors = [], warns = [], p = normPattern(src, o.id);
    if (!p) return { ok: false, errors: ['not a pattern'], warnings: [] };
    var bpm = num(o.bpm, 120), ms = 60000 / bpm, minGap = num(o.minGapMs, DEF.minGapMs), minLead = num(o.minLead, 1);
    var c = p.call;
    if (Math.abs(c[0]) > 1e-6) errors.push('call[0] must be 0 (offsets are measured from the first call note)');
    for (var i = 1; i < c.length; i++) if (!(c[i] > c[i - 1])) errors.push('call offsets must rise: call[' + i + '] = ' + c[i]);
    if (c.length > 8) errors.push('at most 8 call notes');
    if (p.lead < minLead - 1e-6) errors.push('tell lead ' + p.lead + ' beat(s) < ' + minLead + ': the tell must show at least one beat before the first call note');
    if (p.gap < minLead - 1e-6) errors.push('gap ' + p.gap + ' beat(s) < ' + minLead + ': each answer needs its call lamp at least one beat earlier');
    var last = c[c.length - 1];
    if (p.gap < last + 0.5 - 1e-6) errors.push('answers overlap the call: the first answer (beat ' + p.gap + ') must come at least half a beat after the last call note (beat ' + last + ')');
    for (var j = 1; j < c.length; j++) if ((c[j] - c[j - 1]) * ms < minGap - 1e-6) errors.push('presses ' + (j - 1) + ' and ' + j + ' are ' + Math.round((c[j] - c[j - 1]) * ms) + ' ms apart (< ' + minGap + ' ms at ' + bpm + ' bpm)');
    if (src && src.tell != null && !TELLS[src.tell]) errors.push('unknown tell kind: ' + src.tell);
    if (src && src.sound != null && !SOUNDS[src.sound]) warns.push('unknown sound ' + src.sound + ': drum used');
    if (p.gap + last > 16) warns.push('a cue longer than 16 beats is hard to remember');
    return { ok: !errors.length, errors: errors, warnings: warns, pattern: p };
  }
  // the beat timeline of a pattern, relative to the tell beat (0): tell, calls, answers, end
  function timeline(src) {
    var p = normPattern(src); if (!p) return null;
    var calls = p.call.map(function (c) { return p.lead + c; });
    return { tell: 0, calls: calls, answers: calls.map(function (c) { return c + p.gap; }), end: calls[calls.length - 1] + p.gap + 0.5, act: p.act.slice() };
  }

  /* ---------- 5x7 pixel font (caps, digits, a few signs) ---------- */
  var GL = {
    A: '.###.,#...#,#...#,#####,#...#,#...#,#...#', B: '####.,#...#,#...#,####.,#...#,#...#,####.', C: '.###.,#...#,#....,#....,#....,#...#,.###.',
    D: '###..,#..#.,#...#,#...#,#...#,#..#.,###..', E: '#####,#....,#....,####.,#....,#....,#####', F: '#####,#....,#....,####.,#....,#....,#....',
    G: '.###.,#...#,#....,#.###,#...#,#...#,.####', H: '#...#,#...#,#...#,#####,#...#,#...#,#...#', I: '###,.#.,.#.,.#.,.#.,.#.,###',
    J: '..###,...#.,...#.,...#.,#..#.,#..#.,.##..', K: '#...#,#..#.,#.#..,##...,#.#..,#..#.,#...#', L: '#...,#...,#...,#...,#...,#...,####',
    M: '#...#,##.##,#.#.#,#.#.#,#...#,#...#,#...#', N: '#...#,##..#,#.#.#,#..##,#...#,#...#,#...#', O: '.###.,#...#,#...#,#...#,#...#,#...#,.###.',
    P: '####.,#...#,#...#,####.,#....,#....,#....', Q: '.###.,#...#,#...#,#...#,#.#.#,#..#.,.##.#', R: '####.,#...#,#...#,####.,#.#..,#..#.,#...#',
    S: '.####,#....,#....,.###.,....#,....#,####.', T: '#####,..#..,..#..,..#..,..#..,..#..,..#..', U: '#...#,#...#,#...#,#...#,#...#,#...#,.###.',
    V: '#...#,#...#,#...#,#...#,#...#,.#.#.,..#..', W: '#...#,#...#,#...#,#.#.#,#.#.#,#.#.#,.#.#.', X: '#...#,#...#,.#.#.,..#..,.#.#.,#...#,#...#',
    Y: '#...#,#...#,.#.#.,..#..,..#..,..#..,..#..', Z: '#####,....#,...#.,..#..,.#...,#....,#####',
    '0': '.###.,#...#,#..##,#.#.#,##..#,#...#,.###.', '1': '..#..,.##..,..#..,..#..,..#..,..#..,.###.', '2': '.###.,#...#,....#,...#.,..#..,.#...,#####',
    '3': '####.,....#,....#,.###.,....#,....#,####.', '4': '...#.,..##.,.#.#.,#..#.,#####,...#.,...#.', '5': '#####,#....,####.,....#,....#,#...#,.###.',
    '6': '..##.,.#...,#....,####.,#...#,#...#,.###.', '7': '#####,....#,...#.,..#..,.#...,.#...,.#...', '8': '.###.,#...#,#...#,.###.,#...#,#...#,.###.',
    '9': '.###.,#...#,#...#,.####,....#,...#.,.##..', '!': '#,#,#,#,#,.,#', '-': '....,....,....,####,....,....,....', '/': '....#,...#.,...#.,..#..,.#...,.#...,#....',
    '+': '.....,..#..,..#..,#####,..#..,..#..,.....', '.': '..,..,..,..,..,##,##', ':': '..,##,##,..,##,##,..', "'": '#,#,.,.,.,.,.'
  };
  var GLY = {};
  (function () { for (var k in GL) { var r = GL[k].split(','); GLY[k] = { w: r[0].length, rows: r }; } })();
  function textW(s, u) { var w = 0; s = String(s); for (var i = 0; i < s.length; i++) { var g = GLY[s.charAt(i)]; w += (g ? g.w : 3) + 1; } return Math.max(0, w - 1) * u; }
  function glyphs(g, s, x, y, u, col) {
    g.fillStyle = col; s = String(s);
    for (var i = 0; i < s.length; i++) {
      var gl = GLY[s.charAt(i)];
      if (gl) for (var r = 0; r < gl.rows.length; r++) for (var c = 0; c < gl.w; c++) if (gl.rows[r].charAt(c) === '#') g.fillRect(x + c * u, y + r * u, u, u);
      x += ((gl ? gl.w : 3) + 1) * u;
    }
  }

  /* ---------- voices (live and offline share them; every voice starts exactly at `at`) ---------- */
  var NOISE = typeof WeakMap === 'function' ? new WeakMap() : null;
  function noiseBuf(ctx) {
    var b = NOISE && NOISE.get(ctx); if (b) return b;
    var n = Math.floor(ctx.sampleRate * 0.25); b = ctx.createBuffer(1, n, ctx.sampleRate);
    var d = b.getChannelData(0), s = 2463534242;
    for (var i = 0; i < n; i++) { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; d[i] = (s / 4294967296) * 2 - 1; }
    if (NOISE) NOISE.set(ctx, b);
    return b;
  }
  function env(ctx, dest, at, peak, dur) {
    var gn = ctx.createGain();
    gn.gain.setValueAtTime(0, at); gn.gain.linearRampToValueAtTime(peak, at + 0.0015); gn.gain.exponentialRampToValueAtTime(0.0008, at + dur);
    gn.connect(dest); return gn;
  }
  function tone(ctx, dest, at, type, f0, f1, peak, dur) {
    var o = ctx.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(f0, at); if (f1 && f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, at + dur * 0.8);
    o.connect(env(ctx, dest, at, peak, dur)); o.start(at); o.stop(at + dur + 0.02);
    return o;
  }
  function noise(ctx, dest, at, kind, freq, peak, dur, q) {
    var n = ctx.createBufferSource(), f = ctx.createBiquadFilter();
    n.buffer = noiseBuf(ctx); f.type = kind; f.frequency.setValueAtTime(freq, at); if (q) f.Q.value = q;
    n.connect(f); f.connect(env(ctx, dest, at, peak, dur)); n.start(at); n.stop(at + dur + 0.02);
    return n;
  }
  var VOICES = {
    drum: function (c, d, t) { tone(c, d, t, 'sine', 170, 72, 0.9, 0.26); noise(c, d, t, 'lowpass', 900, 0.35, 0.05); },
    bell: function (c, d, t) { tone(c, d, t, 'sine', 880, 0, 0.42, 0.42); tone(c, d, t, 'sine', 2430, 0, 0.16, 0.22); },
    horn: function (c, d, t) { tone(c, d, t, 'sawtooth', 233, 228, 0.22, 0.2); tone(c, d, t, 'square', 116.5, 0, 0.12, 0.18); },
    clap: function (c, d, t) { noise(c, d, t, 'bandpass', 1500, 0.8, 0.09, 1.2); noise(c, d, t + 0.012, 'bandpass', 1200, 0.45, 0.07, 1.4); },
    tell: function (c, d, t) { tone(c, d, t, 'triangle', 520, 790, 0.28, 0.11); },
    count: function (c, d, t) { tone(c, d, t, 'square', 660, 0, 0.12, 0.07); },
    swish: function (c, d, t) { noise(c, d, t, 'highpass', 2200, 0.16, 0.12); },
    clang: function (c, d, t, hiq) { tone(c, d, t, 'square', hiq ? 1320 : 1180, 0, 0.18, 0.16); tone(c, d, t, 'sine', hiq ? 2960 : 2640, 0, 0.22, 0.3); noise(c, d, t, 'highpass', 4000, 0.3, 0.04); },
    dodge: function (c, d, t) { noise(c, d, t, 'bandpass', 900, 0.5, 0.14, 0.8); tone(c, d, t, 'triangle', 400, 900, 0.14, 0.12); },
    thud: function (c, d, t) { tone(c, d, t, 'sine', 96, 48, 0.7, 0.24); noise(c, d, t, 'lowpass', 400, 0.3, 0.1); }
  };
  function voice(ctx, dest, name, at, extra) { var v = VOICES[name]; if (v) v(ctx, dest, at, extra); }

  function normParams(p, base) {
    var o = Object.assign({}, base || DEF); p = p || {};
    if (p.bpm != null) o.bpm = clamp(num(p.bpm, o.bpm), 40, 260);
    if (p.beatsPerBar != null) o.beatsPerBar = clamp(Math.round(num(p.beatsPerBar, o.beatsPerBar)), 1, 12);
    if (p.perfect != null) o.perfect = clamp(num(p.perfect, o.perfect), 10, 200);
    if (p.good != null) o.good = clamp(num(p.good, o.good), 20, 300);
    if (o.good < o.perfect + 5) o.good = o.perfect + 5;
    if (p.lead != null) o.lead = clamp(num(p.lead, o.lead), 1, 4);
    if (p.gap != null) o.gap = p.gap === 'data' ? 'data' : clamp(num(p.gap, 2), 1, 8);
    if (p.minGapMs != null) o.minGapMs = clamp(num(p.minGapMs, o.minGapMs), 60, 600);
    if (p.rest != null) o.rest = clamp(num(p.rest, o.rest), 0, 8);
    if (p.align === 'bar' || p.align === 'beat') o.align = p.align;
    if (p.volume != null) o.volume = clamp(num(p.volume, o.volume), 0, 1);
    if (p.mute != null) o.mute = bool(p.mute, o.mute);
    if (p.sound != null) o.sound = bool(p.sound, true) ? 'on' : 'off';
    if (p.strike != null) o.strike = bool(p.strike, true) ? 'on' : 'off';
    if (p.autoplay != null) o.autoplay = bool(p.autoplay, false);
    if (p.style === 'pixel' || p.style === 'smooth' || p.style === 'auto') o.style = p.style;
    if (p.scale != null) o.scale = clamp(num(p.scale, 0), 0, 8);
    if (p.plates != null) o.plates = bool(p.plates, true) ? 'on' : 'off';
    if (p.labels != null) o.labels = bool(p.labels, true) ? 'on' : 'off';
    if (p.textScale != null) o.textScale = clamp(num(p.textScale, 1), 0.75, 2);
    if (p.reduced === 'on' || p.reduced === 'off' || p.reduced === 'system') o.reduced = p.reduced;
    if (p.latency != null) o.latency = p.latency === 'auto' ? 'auto' : clamp(num(p.latency, 0), 0, 500);
    if (p.offset != null) o.offset = clamp(num(p.offset, 0), -400, 400);
    if (p.lookahead != null) o.lookahead = clamp(num(p.lookahead, o.lookahead), 60, 600);
    return o;
  }
  // a press `d` ms from its due time: F-04's pure rating when loaded (same windows), else the same rule here
  function rateDelta(d, P) {
    var BJ = root.GameDNA_BeatJudge;
    if (BJ && typeof BJ.rateDelta === 'function') { try { return BJ.rateDelta(d, { perfect: P.perfect, good: P.good }); } catch (e) { } }
    var a = Math.abs(d); return a <= P.perfect ? 'perfect' : a <= P.good ? 'good' : 'miss';
  }

  function create(o) {
    o = o || {};
    var P = normParams(o.params || {});
    var beat = o.beat && typeof o.beat.clock === 'function' && typeof o.beat.beats === 'function' ? o.beat : null;
    if (beat && typeof beat.params === 'function') { try { var bp = beat.params(); P.perfect = num(bp.perfect, P.perfect); P.good = num(bp.good, P.good); P.beatsPerBar = num(bp.beatsPerBar, P.beatsPerBar); } catch (e) { } }
    var nowFn = typeof o.now === 'function' ? o.now : function () { return root.performance && performance.now ? performance.now() : Date.now(); };
    var lib = {};
    function addPatterns(src) { if (!src) return; if (Array.isArray(src)) src.forEach(function (x) { if (x && x.id) lib[x.id] = x; }); else for (var k in src) lib[k] = src[k]; }
    addPatterns(PATTERNS); addPatterns(o.patterns);

    var S = { updates: 0, cues: 0, tells: 0, calls: 0, slots: 0, presses: 0, ignored: 0, perfect: 0, good: 0, miss: 0, whiffs: 0, strays: 0, wrong: 0, auto: 0, sounds: 0, lintErrors: 0, errors: 0, locked: true };
    var K = { lastBc: -Infinity, clock: 0, lagBuf: [], lag: null, t0: 0, segMs: 60000 / P.bpm, i0: 0 };
    var queue = [], live = [], done = [], seq = 0, last = null, drawn = [], soundLog = [], sched = {}, view = { w: 320, h: 180 };
    var ctx = null, master = null, listening = false, anchorCtx = 0, anchorClock = 0;

    function warn(e) { S.errors++; if (S.errors < 4 && root.console) { try { console.warn('GameDNA_CallResponse: ' + (e && e.message || e)); } catch (x) { } } }
    function call(f, a, b) { if (typeof f !== 'function') return null; try { return f(a, b); } catch (e) { warn(e); return null; } }
    function readView() {
      var v = typeof o.view === 'function' ? call(o.view) : o.view;
      if (v && v.w > 0 && v.h > 0) { view.w = +v.w; view.h = +v.h; return; }
      var c = o.canvas; if (typeof c === 'string' && typeof document !== 'undefined') c = document.querySelector(c);
      if (c && c.width > 0) { view.w = c.width; view.h = c.height; }
    }
    readView();
    var sysReduced = false;
    try { sysReduced = !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { }
    function reduced() { return P.reduced === 'on' || (P.reduced === 'system' && sysReduced); }
    var SK = null;
    try { SK = (o.skin == null || o.skin === false || !root.GameDNA_Skin) ? null : root.GameDNA_Skin.resolve(o.skin); } catch (e) { SK = null; }
    function tok(path, d) { try { if (SK && SK.lookup) { var v = SK.lookup(path); if (typeof v === 'string' && v.charAt(0) === '#') return v; } } catch (e) { } return d; }
    var COL = {
      plate: 'rgba(14,12,26,0.88)', edge: tok('ui.edge', '#4a4372'), hi: 'rgba(255,255,255,0.14)', ink: tok('ink', '#0c0a16'),
      call: tok('fx.hot', '#ffb347'), callDim: '#6a5236', tell: '#ffe27a', socket: '#d8d4f0', ring: '#ffffff',
      perfect: '#ffd84a', good: '#5ee6ff', miss: tok('team.b', '#ff5a6a'), alt: '#c58bff', text: tok('text.main', '#ffffff'), dim: '#a8a2c8'
    };

    /* ----- the clock and the beat grid ----- */
    function audioOn() { return !!(ctx && ctx.state === 'running' && !S.locked); }
    function liveClock() {
      if (beat) { try { var c = beat.clock(); if (isFinite(c)) return c; } catch (e) { } return K.clock; }
      if (audioOn()) return Math.max(K.clock, anchorClock + (ctx.currentTime - anchorCtx) * 1000);
      return K.clock;
    }
    function ownBeats(t0, t1) {
      var out = [], ms = K.segMs;
      for (var k = Math.max(0, Math.ceil((t0 - K.t0) / ms - 1e-9)); ; k++) {
        var t = K.t0 + k * ms; if (t >= t1 - 1e-9) break;
        var i = K.i0 + k; out.push({ t: t, i: i, bar: Math.floor(i / P.beatsPerBar) + 1, beat: (i % P.beatsPerBar) + 1, down: i % P.beatsPerBar === 0 });
        if (out.length > 400) break;
      }
      return out;
    }
    function gridBeats(t0, t1) {
      if (beat) { try { var L = beat.beats(t0, t1) || []; return L.map(function (b) { return { t: +b.t, bar: b.bar, beat: b.beat, down: !!b.down }; }).filter(function (b) { return isFinite(b.t); }); } catch (e) { warn(e); return []; } }
      return ownBeats(t0, t1);
    }
    function beatMs() {
      var L = gridBeats(K.clock - 2500, K.clock + 2500);
      for (var i = 1; i < L.length; i++) if (L[i].t > K.clock - 1) return L[i].t - L[i - 1].t;
      return L.length > 1 ? L[1].t - L[0].t : 60000 / P.bpm;
    }
    // absolute clock times for beat positions (float beats from the first beat B0 of the list)
    function timesFor(L, pos) {
      var k = Math.floor(pos + 1e-9), f = pos - k;
      if (k + 1 < L.length) return L[k].t + f * (L[k + 1].t - L[k].t);
      var ms = L.length > 1 ? L[L.length - 1].t - L[L.length - 2].t : 60000 / P.bpm;
      return L[L.length - 1].t + (pos - (L.length - 1)) * ms;
    }

    /* ----- cues ----- */
    function patternOf(id) {
      var src = typeof id === 'string' ? lib[id] : id;
      if (!src) return null;
      var pt = normPattern(src, typeof id === 'string' ? id : null);
      if (pt && P.gap !== 'data') pt.gap = Math.max(P.gap, pt.call[pt.call.length - 1] + 0.5);
      if (pt) pt.lead = Math.max(pt.lead, P.lead);
      return pt;
    }
    function lastEnd() { var e = -Infinity; live.concat(queue, done).forEach(function (c) { if (c.endT > e) e = c.endT; }); return e; }   // finished cues count too: the rest beats always pass
    function cue(id, opt) {
      try {
        opt = opt || {};
        var pt = patternOf(id);
        if (!pt) { warn('unknown pattern ' + id); return null; }
        var L0 = lint(pt, { bpm: 60000 / beatMs(), minGapMs: P.minGapMs });
        if (!L0.ok) { S.lintErrors++; warn('pattern ' + pt.id + ': ' + L0.errors[0]); return null; }
        var c = { seq: ++seq, id: pt.id, pattern: pt, who: opt.who != null ? opt.who : null, from: opt.from || null, to: opt.to || null, data: opt.data, state: 'queued', placed: null };
        place(c);
        for (var i = 1; i < c.slots.length; i++) if (c.slots[i].due - c.slots[i - 1].due < P.minGapMs - 1e-6) { S.lintErrors++; warn('pattern ' + pt.id + ': presses ' + Math.round(c.slots[i].due - c.slots[i - 1].due) + ' ms apart at this tempo'); seq--; return null; }
        queue.push(c); S.cues++;
        return pub(c);
      } catch (e) { warn(e); return null; }
    }
    // the cue starts (tell beat) on the first grid beat after the clock and after the previous cue's end + rest beats
    function place(c) {
      var pt = c.pattern, after = Math.max(K.clock + 1, lastEnd() + P.rest * beatMs() - 1), bm = beatMs();
      var span = pt.lead + pt.call[pt.call.length - 1] + pt.gap + 2;
      var L = gridBeats(after, after + (span + P.beatsPerBar + 4) * bm * 1.5 + 4000);
      if (P.align === 'bar') { var k = 0; while (k < L.length && !L[k].down) k++; if (k < L.length) L = L.slice(k); }
      if (!L.length) L = [{ t: after }];
      var abs = function (pos) { return timesFor(L, pos); };
      c.tellT = L[0].t;
      c.calls = pt.call.map(function (b, i) { return { i: i, t: abs(pt.lead + b), pos: pt.lead + b, act: pt.act[i], lit: false }; });
      c.slots = pt.call.map(function (b, i) {
        var due = abs(pt.lead + b + pt.gap);
        return { i: i, due: due, pos: pt.lead + b + pt.gap, act: pt.act[i], tellT: c.calls[i].t, lead: due - c.calls[i].t, rating: null, delta: null, auto: false, why: null, at: null, resolved: false, dueFired: false };
      });
      c.startT = c.calls[0].t; c.firstDue = c.slots[0].due; c.lastDue = c.slots[c.slots.length - 1].due;
      c.endT = c.lastDue + Math.max(P.good, 0.5 * (c.slots.length > 1 ? (c.lastDue - c.firstDue) / (c.slots.length - 1) : bm)) + 1;
      c.beatMs = bm; c.span = pt.call[pt.call.length - 1] + pt.gap;
      c.tellLead = c.calls[0].t - c.tellT;
    }

    /* ----- update: everything advances here ----- */
    function trackLag(p) { var d = p - K.clock; K.lagBuf.push(d); if (K.lagBuf.length > 30) K.lagBuf.shift(); var m = Infinity; for (var i = 0; i < K.lagBuf.length; i++) if (K.lagBuf[i] < m) m = K.lagBuf[i]; K.lag = m; }
    function update(stepMs) {
      try {
        var d = num(stepMs, 0); if (!(d > 0)) return; if (d > 250) d = 250;
        S.updates++;
        var prev = K.clock;
        if (beat) {   // the F-04 clock leads; if the game never updates it, ours runs on game time instead
          // never run ahead of the beat clock for long: after a stall (audio start-up) the game time led; when the beat
          // clock moves again the lead melts away at half speed, so plates and judging share one timeline again
          var bc = liveClock(), moved = bc > K.lastBc + 1e-6; K.lastBc = bc;
          if (moved) { still = 0; K.clock = K.clock > bc ? Math.max(bc, K.clock + d * 0.5) : bc; }
          else if (++still >= 3) K.clock += d;
        } else if (audioOn()) {
          // the audio clock leads while it keeps pace with the game; if it stalls or races (a suspended device, a test
          // harness's fake clock) the game time leads and the audio anchor follows it, until both agree again for 1 s
          var ac = anchorClock + (ctx.currentTime - anchorCtx) * 1000, gt = K.clock + d;
          K.wg += d; K.wa += (ctx.currentTime - K.lastCtx) * 1000; K.lastCtx = ctx.currentTime; K.ga += d;
          if (!K.drift && Math.abs(ac - (anchorClock + K.ga)) > 250) { K.drift = true; S.reanchors = (S.reanchors || 0) + 1; K.wg = K.wa = 0; }
          if (K.drift) { K.clock = gt; anchorClock = gt; anchorCtx = ctx.currentTime; if (K.wg >= 1000) { if (Math.abs(K.wa - K.wg) < K.wg * 0.08) { K.drift = false; K.ga = 0; } K.wg = K.wa = 0; } }
          else K.clock = Math.max(K.clock, ac);
        } else K.clock += d;
        trackLag(nowFn());
        advance(prev, K.clock);
        for (var pc = 0; pc < live.length; pc++) placeCue(live[pc]);   // plate sides are chosen here (on the tell beat), never in draw
        logGrid(prev, K.clock);
        if (audioOn() && P.sound === 'on') schedule();
      } catch (e) { warn(e); }
    }
    var still = 0;
    function advance(a, b) {
      var lat = latencyMs().lat;   // a press is judged at (event - latency): its window closes that much later on the clock
      for (var q = 0; q < queue.length; q++) { var c = queue[q]; if (b >= c.tellT) { c.state = 'tell'; live.push(c); queue.splice(q--, 1); S.tells++; call(o.onTell, pub(c)); } }
      for (var i = 0; i < live.length; i++) {
        var cu = live[i];
        for (var j = 0; j < cu.calls.length; j++) { var n = cu.calls[j]; if (!n.lit && b >= n.t) { n.lit = true; S.calls++; if (cu.state === 'tell') cu.state = 'call'; call(o.onCall, { cue: pub(cu), i: n.i, t: r1(n.t), act: n.act, last: j === cu.calls.length - 1 }); } }
        if (cu.state === 'call' && cu.calls[cu.calls.length - 1].lit) cu.state = 'answer';
        for (var k = 0; k < cu.slots.length; k++) {
          var s = cu.slots[k];
          if (P.autoplay && !s.rating && b >= s.due) rateSlot(cu, s, 0, 'perfect', true);
          if (!s.dueFired && b >= s.due) { s.dueFired = true; S.slots++; call(o.onDue, slotPub(cu, s)); }
          if (!s.rating && b >= s.due + P.good + lat) { s.rating = 'miss'; s.why = 'none'; s.at = s.due + P.good; S.miss++; last = slotPub(cu, s); missSound(cu, s); }
          if (s.rating && !s.resolved && b >= Math.min(s.due + P.good + lat, Math.max(s.due, s.at || 0))) { s.resolved = true; call(o.onResolve, slotPub(cu, s)); }
        }
        if (b >= cu.endT && cu.slots.every(function (s) { return s.resolved; })) {
          cu.state = 'done'; live.splice(i--, 1); done.push(cu); if (done.length > 8) done.shift();
          var sum = summary(cu); cu.summary = sum; call(o.onEnd, sum);
        }
      }
    }
    function summary(c) { var n = { perfect: 0, good: 0, miss: 0 }; c.slots.forEach(function (s) { n[s.rating] = (n[s.rating] || 0) + 1; }); return { cue: pub(c), counts: n, clean: !n.miss, all: c.slots.length }; }

    /* ----- input ----- */
    function eventClock(ev) {
      if (ev && typeof ev.clock === 'number' && isFinite(ev.clock)) return ev.clock;
      if (beat && typeof beat.eventClock === 'function' && ev && typeof ev.timeStamp === 'number') { try { var bc = beat.eventClock(ev); if (isFinite(bc)) return bc; } catch (e) { } }
      var p = nowFn(), ts = ev && typeof ev.timeStamp === 'number' && ev.timeStamp > 0 && Math.abs(p - ev.timeStamp) < 2000 ? ev.timeStamp : p;
      if (audioOn() || beat) return liveClock() - (p - ts);
      if (K.lag == null) return K.clock;
      return ts - K.lag;
    }
    function latencyMs() {
      if (beat && typeof beat.state === 'function') { try { var st = beat.state(); return { lat: num(st.latency, 0), off: num(st.offset, 0) }; } catch (e) { } }
      var lat = 0;
      if (P.latency !== 'auto') lat = P.latency; else if (ctx && ctx.state === 'running') lat = clamp(((ctx.outputLatency || 0) || (ctx.baseLatency || 0)) * 1000, 0, 300);
      return { lat: lat, off: P.offset };
    }
    // the answer zone of a cue: from 3/4 of a beat before its first due press to the end of the last window
    function zoneCue(tj) {
      var best = null;
      for (var i = 0; i < live.length; i++) {
        var c = live[i], open = c.slots.some(function (s) { return !s.rating; });
        if (!open || c.state === 'tell') continue;
        if (tj >= c.firstDue - 0.75 * c.beatMs && tj <= c.lastDue + P.good) { best = c; break; }
      }
      return best;
    }
    function press(ev, act) {
      try {
        act = act === 'alt' ? 'alt' : 'tap';
        var L = latencyMs(), tc = eventClock(ev), tj = tc - L.lat - L.off;
        var c = zoneCue(tj);
        if (!c) { S.ignored++; return null; }          // nothing due: the game keeps the key for its own action
        S.presses++;
        var best = null;
        for (var k = 0; k < c.slots.length; k++) { var s = c.slots[k]; if (s.rating) continue; if (!best || Math.abs(tj - s.due) < Math.abs(tj - best.due)) best = s; }
        if (!best) { S.ignored++; return null; }
        var d = tj - best.due, rating = rateDelta(d, P), why = null;
        // a stray press far from every due beat (more than twice the window, and more than 0.4 beat) costs nothing;
        // a near miss costs the nearest press, so mashing never scores
        if (rating === 'miss' && Math.abs(d) > Math.max(2 * P.good, 0.4 * c.beatMs)) { S.strays++; return { cue: c.seq, id: c.id, rating: null, stray: true, delta: Math.round(d) }; }
        if (rating === 'miss') { why = d < 0 ? 'early' : 'late'; S.whiffs++; }
        else if (best.act !== act) { rating = 'miss'; why = 'wrong'; S.wrong++; }
        rateSlot(c, best, d, rating, false, why, tj);   // `at` on the heard-beat timeline, like the plates
        var r = slotPub(c, best); r.press = true;
        call(o.onResult, r);
        return r;
      } catch (e) { warn(e); return null; }
    }
    function rateSlot(c, s, d, rating, auto, why, tc) {
      s.rating = rating; s.delta = Math.round(d * 10) / 10; s.auto = !!auto; s.why = why || null; s.at = tc != null ? tc : s.due + d;
      S[rating]++; if (auto) S.auto++;
      last = slotPub(c, s);
      if (rating === 'miss') missSound(c, s);
      else answerSound(c, s);
    }
    function r1(v) { return Math.round(v * 10) / 10; }
    function slotPub(c, s) {
      return { cue: c.seq, id: c.id, who: c.who, i: s.i, due: r1(s.due), tellT: r1(s.tellT), lead: r1(s.lead), act: s.act, rating: s.rating, delta: s.delta, why: s.why, auto: s.auto,
        last: s.i === c.slots.length - 1, data: c.data };
    }
    function pub(c) {
      return { seq: c.seq, id: c.id, who: c.who, state: c.state, tellT: r1(c.tellT), tellLead: r1(c.tellLead), tell: c.pattern.tell, label: c.pattern.label,
        calls: c.calls.map(function (n) { return r1(n.t); }), due: c.slots.map(function (s) { return r1(s.due); }), act: c.slots.map(function (s) { return s.act; }),
        ratings: c.slots.map(function (s) { return s.rating; }), at: c.slots.map(function (s) { return s.at == null ? null : r1(s.at); }), endT: r1(c.endT), beatMs: r1(c.beatMs), data: c.data };
    }

    /* ----- sound: every sound is scheduled at a grid time on the AudioContext clock ----- */
    function logSound(kind, t, c, s) { soundLog.push({ kind: kind, t: r1(t), cue: c ? c.seq : null, slot: s ? s.i : null, rating: s && s.rating || null }); if (soundLog.length > 400) soundLog.shift(); }
    function at(t) { return ctx.currentTime + (t - liveClock()) / 1000; }
    function play(kind, t, extra, key) {
      if (key) { if (sched[key]) return; sched[key] = t; }
      if (!audioOn() || P.sound !== 'on') return;
      var when = at(t); if (when < ctx.currentTime - 0.02) return;
      try { voice(ctx, master, kind, Math.max(ctx.currentTime, when), extra); S.sounds++; } catch (e) { warn(e); }
    }
    function schedule() {
      var hz = liveClock() + P.lookahead;
      for (var i = 0; i < live.length + queue.length; i++) {
        var c = i < live.length ? live[i] : queue[i - live.length];
        if (c.tellT <= hz && c.tellT >= K.clock - 30) { play('tell', c.tellT, null, 't' + c.seq); }
        if (c.pattern.tell === 'count') for (var b = 1; b < c.pattern.lead; b++) { var tb = timesFor([{ t: c.tellT }, { t: c.calls[0].t }], b / c.pattern.lead); if (tb <= hz && tb >= K.clock - 30) play('count', tb, null, 'k' + c.seq + ':' + b); }
        for (var j = 0; j < c.calls.length; j++) { var n = c.calls[j]; if (n.t <= hz && n.t >= K.clock - 30) play(c.pattern.sound, n.t, null, 'c' + c.seq + ':' + j); }
        for (var k = 0; k < c.slots.length; k++) {
          var s = c.slots[k]; if (!(s.due <= hz && s.due >= K.clock - 30)) continue;
          if (P.strike === 'on') play('swish', s.due, null, 's' + c.seq + ':' + k);
          if (P.autoplay && !s.rating) play(s.act === 'alt' ? 'dodge' : 'clang', s.due, true, 'a' + c.seq + ':' + k);   // autoplay answers land on the beat too
        }
      }
      var cut = K.clock - 8000; for (var key in sched) if (sched[key] < cut) delete sched[key];
    }
    function answerSound(c, s) {
      // early, on time or autoplay: exactly on the due beat; late: at once (still inside the window)
      var t = s.auto ? s.due : Math.max(s.due, K.clock);
      logSound(s.act === 'alt' ? 'dodge' : 'clang', t, c, s);
      play(s.act === 'alt' ? 'dodge' : 'clang', t, s.rating === 'perfect', 'a' + c.seq + ':' + s.i);
    }
    function missSound(c, s) {
      var t = s.due + c.beatMs / 2;               // the miss thud lands half a beat after the due beat (on the grid)
      logSound('thud', t, c, s);
      play('thud', t, null, 'm' + c.seq + ':' + s.i);
    }
    // grid sounds that the scheduler plays are logged as their time passes (same table live, offline and silent)
    var logged = {};
    function logGrid(a, b) {
      for (var i = 0; i < live.length; i++) {
        var c = live[i];
        if (!logged['t' + c.seq] && c.tellT <= b) { logged['t' + c.seq] = 1; logSound('tell', c.tellT, c, null); }
        if (c.pattern.tell === 'count') for (var q = 1; q < c.pattern.lead; q++) { var tq = c.tellT + (c.calls[0].t - c.tellT) * q / c.pattern.lead; if (!logged['k' + c.seq + ':' + q] && tq <= b) { logged['k' + c.seq + ':' + q] = 1; logSound('count', tq, c, null); } }
        for (var j = 0; j < c.calls.length; j++) if (!logged['c' + c.seq + ':' + j] && c.calls[j].t <= b) { logged['c' + c.seq + ':' + j] = 1; logSound(c.pattern.sound, c.calls[j].t, c, { i: j }); }
        if (P.strike === 'on') for (var k = 0; k < c.slots.length; k++) if (!logged['s' + c.seq + ':' + k] && c.slots[k].due <= b) { logged['s' + c.seq + ':' + k] = 1; logSound('swish', c.slots[k].due, c, c.slots[k]); }
      }
    }

    function ensure() {
      if (ctx) return ctx;
      try {
        var given = typeof o.context === 'function' ? call(o.context) : null;
        if (!given && beat && typeof beat.context === 'function') given = beat.context();
        if (!given && o.music && typeof o.music.context === 'function') given = o.music.context();
        if (given) ctx = given;
        else { var AC = AudioCtor(); if (!AC) return null; ctx = new AC({ latencyHint: 'interactive' }); }
        master = ctx.createGain(); master.gain.value = P.mute ? 0 : P.volume; master.connect(ctx.destination);
      } catch (e) { warn(e); ctx = null; master = null; }
      return ctx;
    }
    function startAudio() {
      if (!ctx || ctx.state !== 'running' || !S.locked) return;
      S.locked = false; stopListening();
      anchorCtx = ctx.currentTime; anchorClock = K.clock; K.lastCtx = ctx.currentTime; K.wg = K.wa = K.ga = 0; K.drift = false;
    }
    function unlock() {
      if (P.sound !== 'on' || o.offline) return false;
      if (!ensure()) return false;
      try { if (ctx.state !== 'running' && ctx.resume) { var pr = ctx.resume(); if (pr && pr.then) pr.then(startAudio, function () { }); } } catch (e) { warn(e); }
      startAudio();
      return audioOn();
    }
    function onGesture() {
      try { if (root.navigator && navigator.userActivation && !navigator.userActivation.isActive) return; } catch (e) { }
      try { unlock(); } catch (e) { warn(e); }
    }
    function listen() { if (listening || !root.addEventListener) return; listening = true; GESTURES.forEach(function (n) { root.addEventListener(n, onGesture, { capture: true, passive: true }); }); }
    function stopListening() { if (!listening) return; listening = false; GESTURES.forEach(function (n) { try { root.removeEventListener(n, onGesture, { capture: true }); } catch (e) { } }); }
    function applyGain() { if (master && ctx) { try { master.gain.setTargetAtTime(P.mute ? 0 : P.volume, ctx.currentTime, 0.015); } catch (e) { warn(e); } } }

    /* ----- drawing: the call plate and the answer plate ----- */
    function pixelStyle() { return P.style === 'pixel' || (P.style !== 'smooth' && view.h <= 270); }
    function unit() { return P.scale > 0 ? P.scale : pixelStyle() ? Math.max(1, Math.round(view.h / 224)) : Math.max(1, view.h / 360); }
    function point(f, c) {
      var p = f ? call(f, pub(c)) : null;
      if (!p || !isFinite(+p.x) || !isFinite(+p.y)) return null;
      return { x: +p.x, y: +p.y };
    }
    function avoidRects() { var r = typeof o.uiRects === 'function' ? call(o.uiRects) : null; return Array.isArray(r) ? r.filter(function (x) { return x && x.w > 0 && x.h > 0; }) : []; }
    // geometry of a plate (pixel units u): width from the pattern span, placed once per cue (cached; never jumps)
    function plateSize(c, u, px) {
      // pixels per beat: wide enough that neighbouring sockets and their rings never touch (triplets, swing)
      var pt = c.pattern, span = pt.call[pt.call.length - 1], md = 1;
      for (var i = 1; i < pt.call.length; i++) md = Math.min(md, pt.call[i] - pt.call[i - 1]);
      var ppb = px ? Math.max(13, Math.ceil(12 / md)) : Math.max(22, Math.ceil(22 / md));
      var w = (Math.max(span, 1) * ppb + (px ? 29 : 54)) * u;
      var ts = px ? 1 : P.textScale, extra = P.labels === 'on' ? 9 * (ts - 1) * u : -11 * u;   // a larger caption row (phones); no caption band without labels
      var pxCut = P.labels === 'on' ? 0 : 8 * u;
      var h = (px ? 25 * u - pxCut : 40 * u + extra);
      return { w: Math.round(w), h: Math.round(h), ppb: ppb * u, pad: (px ? 18 : 34) * u, row: (px ? 16 * u - pxCut : 25 * u + extra), ts: ts };
    }
    // chooses both plates of a cue from update() (first on its tell beat, again only while one is still unplaced), so
    // ?t=&freeze=1 and live play pick the same sides; draw() then only follows the anchors with those offsets
    function placeCue(c) {
      if (P.plates !== 'on' || (c.rects && c.rects.call && c.rects.answer)) return;
      readView();
      var px = pixelStyle(), sz = plateSize(c, unit(), px);
      var RA = placeRect(point(c.from || o.caller, c), sz, c, 'call');
      placeRect(point(c.to || o.answerer, c), sz, c, 'answer', RA ? [RA] : null);
    }
    function placeRect(anchor, sz, c, key, others) {
      if (c.rects && c.rects[key]) {   // cached per cue: follow the anchor with the offset chosen first (never jumps sides)
        var R = c.rects[key]; R.w = sz.w; R.h = sz.h;
        if (anchor) { R.x = clamp(anchor.x + R.ox, 2, view.w - sz.w - 2); R.y = clamp(anchor.y + R.oy, 2, view.h - sz.h - 2); }
        return R;
      }
      if (!anchor) return null;
      var gapY = Math.round(sz.h * 0.25), ui = avoidRects(), soft = spriteRects(), others2 = others || [];
      // candidates: above (centred, then slid sideways), beside the head (right, left), below; first fully clear wins,
      // else the first clear of the HUD and the other plate with the least sprite overlap
      var cx = anchor.x - sz.w / 2, yUp = anchor.y - sz.h - gapY, yDn = anchor.y + gapY + Math.round(sz.h * 0.6), ySide = anchor.y - Math.round(sz.h * 0.35);
      var xs = [cx]; ui.concat(soft, others2).forEach(function (r) { xs.push(r.x - sz.w - 3, r.x + r.w + 3); });
      xs = xs.filter(function (v) { return Math.abs(v + sz.w / 2 - anchor.x) <= sz.w * 0.5 + 4; }).sort(function (a, b) { return Math.abs(a - cx) - Math.abs(b - cx); });
      var cand = [];
      xs.forEach(function (x) { cand.push([x, yUp]); });
      cand.push([anchor.x + Math.round(sz.h * 0.5), ySide], [anchor.x - sz.w - Math.round(sz.h * 0.5), ySide]);
      xs.forEach(function (x) { cand.push([x, yDn]); });
      others2.forEach(function (r) { [r.y + r.h + 4, r.y - sz.h - 4].forEach(function (y) { xs.concat([r.x, r.x + r.w - sz.w]).forEach(function (x) { cand.push([x, y]); }); }); });   // stacked under / over the other plate
      var best = null, bestScore = Infinity;
      for (var i = 0; i < cand.length; i++) {
        var q = { x: clamp(cand[i][0], 2, view.w - sz.w - 2), y: clamp(cand[i][1], 2, view.h - sz.h - 2), w: sz.w, h: sz.h };
        if (ui.some(function (r) { return hit(r, q); }) || others2.some(function (r) { return hit(r, q); })) continue;
        var ov = 0; soft.forEach(function (r) { if (hit(r, q)) ov += (Math.min(r.x + r.w, q.x + q.w) - Math.max(r.x, q.x)) * (Math.min(r.y + r.h, q.y + q.h) - Math.max(r.y, q.y)); });
        var score = ov * 1000 + i;
        if (score < bestScore) { bestScore = score; best = q; if (!ov) break; }
      }
      if (!best) best = { x: clamp(cx, 2, view.w - sz.w - 2), y: clamp(yUp, 2, view.h - sz.h - 2), w: sz.w, h: sz.h };
      var R2 = { x: best.x, y: best.y, w: sz.w, h: sz.h, ox: best.x - anchor.x, oy: best.y - anchor.y };
      c.rects = c.rects || {}; c.rects[key] = R2;
      return R2;
    }
    function spriteRects() { var r = typeof o.avoid === 'function' ? call(o.avoid) : null; return Array.isArray(r) ? r.filter(function (x) { return x && x.w > 0 && x.h > 0; }) : []; }
    // the clock the plates and the caller's animation show: the beat as the player hears it (the audio output latency
    // later), so a press made when the ring closes is judged on time (press() subtracts the same latency)
    function viewClock() { return K.clock - latencyMs().lat; }
    function ease(x) { x = clamp(x, 0, 1); return 1 - (1 - x) * (1 - x) * (1 - x); }
    function pop(age, dur) { if (age < 0) return 0; var k = age / dur; return k >= 1 ? 1 : 1 + Math.sin(k * Math.PI) * 0.35; }

    function draw(g, opts) {
      drawn = [];
      try {
        if (!g || P.plates !== 'on') return drawn;
        readView();
        var t = viewClock(), px = pixelStyle(), u = unit();
        g.save();
        for (var i = 0; i < live.length; i++) drawCue(g, live[i], t, px, u);
        for (var j = 0; j < done.length; j++) { var fd = Math.min(240, done[j].beatMs * P.rest * 0.8, done[j].beatMs * 0.4); if (t - done[j].endT < fd) drawCue(g, done[j], t, px, u, clamp(1 - (t - done[j].endT) / fd, 0, 1)); }
        g.restore();
      } catch (e) { warn(e); try { g.restore(); } catch (x) { } }
      return drawn.slice();
    }
    function drawCue(g, c, t, px, u, fadeOut) {
      var sz = plateSize(c, u, px), A = point(c.from || o.caller, c), B = point(c.to || o.answerer, c);
      var fadeIn = ease((t - c.tellT) / Math.min(220, c.tellLead * 0.6)), alpha = (fadeOut == null ? 1 : fadeOut) * fadeIn;
      if (alpha <= 0.01) return;
      var RA = placeRect(A, sz, c, 'call');
      if (RA) { g.globalAlpha = alpha * (t >= c.firstDue - c.beatMs * 0.75 ? 1 - 0.38 * ease((t - c.firstDue + c.beatMs * 0.75) / 200) : 1); plate(g, c, RA, sz, t, px, u, 'call'); drawn.push({ kind: 'call', x: RA.x, y: RA.y, w: RA.w, h: RA.h, cue: c.seq }); }
      if (t >= c.startT - 1) {
        var RB = placeRect(B, sz, c, 'answer', RA ? [RA] : null);
        var aIn = ease((t - c.startT) / 160);
        if (RB) { g.globalAlpha = alpha * aIn; plate(g, c, RB, sz, t, px, u, 'answer'); drawn.push({ kind: 'answer', x: RB.x, y: RB.y, w: RB.w, h: RB.h, cue: c.seq }); }
      }
      g.globalAlpha = 1;
    }
    function rr(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
    function glow(g, x, y, r, rgb, a) { var rg = g.createRadialGradient(x, y, 0, x, y, r); rg.addColorStop(0, 'rgba(' + rgb + ',' + a + ')'); rg.addColorStop(1, 'rgba(' + rgb + ',0)'); g.fillStyle = rg; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); }
    function circ(g, x, y, r) { g.beginPath(); g.arc(x, y, Math.max(0.1, r), 0, Math.PI * 2); }
    function pdisc(g, cx, cy, r, u, col) { g.fillStyle = col; for (var y = -r; y <= r; y++) { var w = Math.floor(Math.sqrt(r * r - y * y + r * 0.6)); g.fillRect(cx - w * u, cy + y * u, (2 * w + 1) * u, u); } }
    function pring(g, cx, cy, r, u, col) {
      g.fillStyle = col; var x = r, y = 0, err = 1 - r;
      while (x >= y) { var P8 = [[x, y], [y, x], [-y, x], [-x, y], [-x, -y], [-y, -x], [y, -x], [x, -y]]; for (var k = 0; k < 8; k++) g.fillRect(cx + P8[k][0] * u, cy + P8[k][1] * u, u, u); y++; if (err < 0) err += 2 * y + 1; else { x--; err += 2 * (y - x) + 1; } }
    }
    function parc(g, cx, cy, r, u, f, col) {   // a pixel ring drawn clockwise from 12 o'clock up to fraction f
      var n = Math.max(8, Math.round(r * 7)), on = Math.round(f * n);
      for (var i = 0; i < n; i++) { var a = -Math.PI / 2 + i / n * Math.PI * 2; g.fillStyle = i < on ? col : 'rgba(10,12,30,0.8)'; g.fillRect(cx + Math.round(Math.cos(a) * r) * u, cy + Math.round(Math.sin(a) * r) * u, u, u); }
    }
    function sayPx(g, s, x, y, u, col, align) {
      var w = textW(s, u); if (align === 'center') x -= Math.round(w / 2); else if (align === 'right') x -= w;
      x = Math.round(x); y = Math.round(y);
      for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) if (dx || dy) glyphs(g, s, x + dx * u, y + dy * u, u, COL.ink);
      glyphs(g, s, x, y, u, col);
    }
    function saySm(g, s, x, y, size, col, align) {
      g.font = '800 ' + Math.round(size) + 'px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
      g.textAlign = align || 'center'; g.textBaseline = 'middle';
      g.lineJoin = 'round'; g.lineWidth = Math.max(2, size * 0.28); g.strokeStyle = COL.ink; g.strokeText(s, x, y);
      g.fillStyle = col; g.fillText(s, x, y);
    }
    function ratingCol(r) { return r === 'perfect' ? COL.perfect : r === 'good' ? COL.good : COL.miss; }

    function plate(g, c, R, sz, t, px, u, kind) {
      var pt = c.pattern, x0 = R.x + sz.pad, cy = R.y + Math.round(sz.row), isCall = kind === 'call';
      var nodes = isCall ? c.calls : c.slots, base = isCall ? c.calls[0].t : c.slots[0].due, endT = isCall ? c.calls[c.calls.length - 1].t : c.lastDue;
      var span = Math.max(pt.call[pt.call.length - 1], 1);
      // body
      if (px) {
        g.fillStyle = COL.ink; g.fillRect(R.x, R.y + u, R.w, R.h - 2 * u); g.fillRect(R.x + u, R.y, R.w - 2 * u, R.h);
        g.fillStyle = isCall ? '#2a1a2e' : '#16203a'; g.fillRect(R.x + u, R.y + u, R.w - 2 * u, R.h - 2 * u);
        g.fillStyle = isCall ? '#3c2640' : '#1f2c4e'; g.fillRect(R.x + u, R.y + u, R.w - 2 * u, Math.round((R.h - 2 * u) / 2));
        g.fillStyle = isCall ? '#8a5a4a' : '#4a6aa8'; g.fillRect(R.x + 2 * u, R.y + u, R.w - 4 * u, u);
      } else {
        g.save();
        g.shadowColor = 'rgba(0,0,0,0.45)'; g.shadowBlur = 8 * u; g.shadowOffsetY = 2 * u;
        rr(g, R.x, R.y, R.w, R.h, 9 * u);
        var gr = g.createLinearGradient(0, R.y, 0, R.y + R.h);
        gr.addColorStop(0, isCall ? 'rgba(58,32,44,0.94)' : 'rgba(26,40,74,0.94)'); gr.addColorStop(1, isCall ? 'rgba(24,14,24,0.94)' : 'rgba(12,16,34,0.94)');
        g.fillStyle = gr; g.fill(); g.restore();
        rr(g, R.x + 0.75 * u, R.y + 0.75 * u, R.w - 1.5 * u, R.h - 1.5 * u, 8.25 * u); g.lineWidth = 1.5 * u; g.strokeStyle = isCall ? 'rgba(255,190,120,0.55)' : 'rgba(130,180,255,0.55)'; g.stroke();
      }
      // beat ruler: a tick per beat of the span, the playhead sweeping in time
      var bms = c.beatMs;
      for (var b = 0; b <= Math.ceil(span); b++) {
        var tx = Math.round(x0 + b * sz.ppb);
        if (px) { g.fillStyle = '#5a5478'; g.fillRect(tx, cy + 5 * u, u, 2 * u); }
        else { g.fillStyle = 'rgba(200,196,230,0.35)'; g.fillRect(tx - 0.5 * u, cy + 9 * u, 1 * u, 3 * u); }
      }
      var ph = (t - base) / bms;
      if (ph > -0.25 && t <= endT + c.beatMs * 0.25) {
        var hx = x0 + clamp(ph, 0, span) * sz.ppb;
        if (px) { g.fillStyle = 'rgba(255,240,210,0.8)'; g.fillRect(Math.round(hx), cy + 5 * u, u, 3 * u); }
        else { g.beginPath(); g.moveTo(hx, cy + 8 * u); g.lineTo(hx, cy + 12.5 * u); g.lineWidth = 1.6 * u; g.lineCap = 'round'; g.strokeStyle = 'rgba(255,240,210,0.85)'; g.stroke(); circ(g, hx, cy + 8 * u, 1.3 * u); g.fillStyle = 'rgba(255,240,210,0.95)'; g.fill(); }
      }
      // caption
      if (P.labels === 'on') {
        var cap = isCall ? (t < c.calls[0].t ? 'READY' : t >= c.firstDue - bms * 0.75 ? '' : 'LISTEN') : (t < c.firstDue - bms * 0.75 ? 'GET SET' : 'ANSWER');
        if (!isCall && lastRated(c, t) >= 0 && wordAge(c, c.slots[lastRated(c, t)], t) < 620) cap = '';   // the rating word takes the caption row
        if (px) sayPx(g, cap, R.x + R.w / 2, R.y + 3 * u, u, isCall ? '#ffd9a8' : '#bfe0ff', 'center');
        else saySm(g, cap, R.x + R.w / 2, R.y + 8 * u * sz.ts, 9 * u * sz.ts, isCall ? '#ffd9a8' : '#bfe0ff');
      }
      // the tell icon (call plate): appears on the tell beat, a ring counts down to the first call note
      if (isCall) tellIcon(g, c, R.x + (px ? 7 : 13) * u, cy, t, px, u);
      else answerIcon(g, c, R.x + (px ? 7 : 13) * u, cy, t, px, u);
      // nodes
      for (var i = 0; i < nodes.length; i++) {
        var nd = nodes[i], pos = pt.call[i], nx = Math.round(x0 + pos * sz.ppb), alt = nd.act === 'alt';
        if (isCall) callNode(g, nx, cy, nd, t, px, u, alt);
        else slotNode(g, c, nx, cy, nd, t, px, u, alt, R.y);
      }
    }
    function shapeAt(g, x, y, r, alt) { if (alt) { g.beginPath(); g.moveTo(x, y - r * 1.2); g.lineTo(x + r * 1.2, y); g.lineTo(x, y + r * 1.2); g.lineTo(x - r * 1.2, y); g.closePath(); } else circ(g, x, y, r); }
    function pdiamond(g, cx, cy, r, u, col) { g.fillStyle = col; for (var y = -r; y <= r; y++) { var w = r - Math.abs(y); g.fillRect(cx - w * u, cy + y * u, (2 * w + 1) * u, u); } }
    function callNode(g, x, y, nd, t, px, u, alt) {
      var age = t - nd.t, lit = age >= 0, k = lit ? pop(age, 160) : 0;
      if (px) {
        var r = 3;
        (alt ? pdiamond : pdisc)(g, x, y, r + 1, u, COL.ink);
        (alt ? pdiamond : pdisc)(g, x, y, r, u, lit ? (alt ? COL.alt : COL.call) : '#3a2c34');
        if (lit) { (alt ? pdiamond : pdisc)(g, x, y - u, 1, u, '#fff3d0'); if (age < 140) pring(g, x, y, r + 2 + Math.floor(age / 50), u, 'rgba(255,230,170,' + (1 - age / 140).toFixed(2) + ')'); }
      } else {
        var rad = 6 * u * (lit ? k : 1);
        if (lit) { glow(g, x, y, rad * 2.4, alt ? '197,139,255' : '255,179,71', 0.5); g.save(); }
        shapeAt(g, x, y, rad + 1.5 * u, alt); g.fillStyle = COL.ink; g.fill();
        shapeAt(g, x, y, rad, alt);
        var gr = g.createRadialGradient(x - rad * 0.3, y - rad * 0.35, 0, x, y, rad);
        if (lit) { gr.addColorStop(0, '#fff6dc'); gr.addColorStop(0.45, alt ? COL.alt : COL.call); gr.addColorStop(1, alt ? '#6a3aa0' : '#b0521a'); }
        else { gr.addColorStop(0, '#5a4650'); gr.addColorStop(1, '#2a1e26'); }
        g.fillStyle = gr; g.fill();
        if (lit) g.restore();
        if (lit && age < 200) { circ(g, x, y, rad + (2 + age / 50) * u); g.lineWidth = 2 * u; g.strokeStyle = 'rgba(255,220,160,' + (1 - age / 200).toFixed(3) + ')'; g.stroke(); }
      }
    }
    function slotNode(g, c, x, y, s, t, px, u, alt, top) {
      var toDue = s.due - t, lead = s.lead, appear = t >= s.tellT;
      if (!appear) return;
      var res = s.rating && (t >= (s.at || s.due) - 1 || s.rating === 'miss' && t >= s.due + P.good - 1);
      var col = res ? ratingCol(s.rating) : null, shake = 0;
      if (res && s.rating === 'miss') { var ma = t - Math.max(s.due, s.at || 0); if (ma < 240 && !reduced()) shake = Math.round(Math.sin(ma / 18) * 2 * (1 - ma / 240)) * u; }
      x += shake;
      if (px) {
        var r = 3;
        (alt ? pdiamond : pdisc)(g, x, y, r + 1, u, COL.ink);
        (alt ? pdiamond : pdisc)(g, x, y, r, u, res ? col : '#222a48');
        if (!res) { (alt ? pdiamond : pdisc)(g, x, y, r - 1, u, '#121830'); }
        if (!res && toDue > -P.good && s === nextOpen(c)) parc(g, x, y, r + 2, u, 1 - clamp(toDue / lead, 0, 1), toDue < c.beatMs * 0.5 ? '#ffffff' : '#9fb4e8');
        if (res && s.rating === 'miss') { g.fillStyle = '#ffffff'; for (var k = -2; k <= 2; k++) { g.fillRect(x + k * u, y + k * u, u, u); g.fillRect(x + k * u, y - k * u, u, u); } }
      } else {
        var rad = 6.5 * u;
        shapeAt(g, x, y, rad + 1.5 * u, alt); g.fillStyle = COL.ink; g.fill();
        shapeAt(g, x, y, rad, alt);
        if (res) {
          var pk = s.rating === 'miss' ? 1 : pop(t - Math.max(s.due, s.at || 0), 180);
          if (s.rating !== 'miss') glow(g, x, y, rad * 2.5, s.rating === 'perfect' ? '255,216,74' : '94,230,255', 0.55); g.save();
          shapeAt(g, x, y, rad * pk, alt);
          var gr = g.createRadialGradient(x - rad * 0.3, y - rad * 0.35, 0, x, y, rad * pk);
          gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.5, col); gr.addColorStop(1, s.rating === 'miss' ? '#7a1424' : s.rating === 'perfect' ? '#a87a10' : '#1a7a9a');
          g.fillStyle = gr; g.fill(); g.restore();
          if (s.rating === 'miss') { g.strokeStyle = '#ffffff'; g.lineWidth = 2 * u; g.lineCap = 'round'; g.beginPath(); g.moveTo(x - 3 * u, y - 3 * u); g.lineTo(x + 3 * u, y + 3 * u); g.moveTo(x + 3 * u, y - 3 * u); g.lineTo(x - 3 * u, y + 3 * u); g.stroke(); }
        } else {
          g.fillStyle = '#141a36'; g.fill();
          shapeAt(g, x, y, rad - 1.5 * u, alt); g.lineWidth = 1.5 * u; g.strokeStyle = alt ? 'rgba(197,139,255,0.8)' : 'rgba(190,210,255,0.75)'; g.stroke();
          if (toDue > -P.good && s === nextOpen(c)) {
            // the approach ring: an arc that sweeps round the socket from its call lamp to its due beat (full = press now)
            var f = 1 - clamp(toDue / lead, 0, 1), close = toDue < c.beatMs * 0.5, ar = rad + (close ? 3.5 + 2 * clamp(toDue / (c.beatMs * 0.5), 0, 1) : 5.5) * u;
            g.beginPath(); g.arc(x, y, ar, 0, Math.PI * 2); g.lineWidth = 2.6 * u; g.strokeStyle = 'rgba(10,12,30,0.75)'; g.stroke();
            g.beginPath(); g.arc(x, y, ar, -Math.PI / 2, -Math.PI / 2 + f * Math.PI * 2); g.lineWidth = (close ? 2.6 : 2) * u; g.lineCap = 'round';
            g.strokeStyle = close ? '#ffffff' : alt ? '#c9a6ff' : '#9fc4ff'; g.stroke();
          }
        }
      }
      // rating word above the node: pops in at the rating, rises and fades over 600 ms
      if (res) {
        var age = wordAge(c, s, t);
        if (age >= 0 && age < 620 && s.i === lastRated(c, t)) {
          var tw = px ? textW('PERFECT', u) / 2 + 2 * u : 30 * u, wx = clamp(x, (c.rects && c.rects.answer ? c.rects.answer.x : x) + tw, (c.rects && c.rects.answer ? c.rects.answer.x + c.rects.answer.w : x) - tw);
          var word = s.rating === 'perfect' ? (s.act === 'alt' ? 'DODGE!' : 'BLOCK!') : s.rating === 'good' ? 'GOOD' : s.why === 'wrong' ? 'WRONG' : s.why === 'early' ? 'EARLY' : s.why === 'late' ? 'LATE' : 'MISS';
          var a = age < 420 ? 1 : 1 - (age - 420) / 200, rise = reduced() ? 0 : Math.round(ease(age / 300) * (px ? 4 : 6) * u);
          g.save(); g.globalAlpha *= clamp(a, 0, 1);
          // in the caption row of the plate, over its own socket (the caption steps aside meanwhile)
          if (px) sayPx(g, word, wx, (P.labels === 'on' ? top + 3 * u : top - 10 * u) - Math.round(rise / 3), u, col, 'center');
          else saySm(g, word, wx, (P.labels === 'on' ? top + 8 * u * P.textScale : top - 7 * u * P.textScale) - rise / 3, 10.5 * u * P.textScale * (age < 120 ? 1 + 0.2 * Math.sin(age / 120 * Math.PI) : 1), col);
          g.restore();
        }
      }
    }
    function nextOpen(c) { for (var i = 0; i < c.slots.length; i++) if (!c.slots[i].rating) return c.slots[i]; return null; }
    function wordAge(c, s, t) { return s.rating === 'miss' && s.why === 'none' ? t - (s.due + P.good) : t - Math.max(s.due, s.at || 0); }
    // only the most recent rating shows its word (no stacked words)
    function lastRated(c, t) { var best = -1, bt = -Infinity; for (var i = 0; i < c.slots.length; i++) { var s = c.slots[i]; if (!s.rating) continue; var rt = s.why === 'none' ? s.due + P.good : Math.max(s.due, s.at || 0); if (rt <= t + 1 && rt >= bt) { bt = rt; best = i; } } return best; }

    function tellIcon(g, c, x, y, t, px, u) {
      var pt = c.pattern, k = clamp((t - c.tellT) / Math.max(1, c.tellLead), 0, 1), started = t >= c.calls[0].t, kind = pt.tell;
      var col = started ? '#a8845a' : COL.tell;
      if (px) {
        pdisc(g, x, y, 5, u, COL.ink); pdisc(g, x, y, 4, u, started ? '#3a2a24' : '#5a3a20');
        if (!started) { var n = Math.round(k * 24); for (var i = 0; i < n; i++) { var a = -Math.PI / 2 + i / 24 * Math.PI * 2; g.fillStyle = COL.tell; g.fillRect(Math.round(x + Math.cos(a) * 5 * u), Math.round(y + Math.sin(a) * 5 * u), u, u); } }
        pixIcon(g, kind, x, y, u, col, c, t);
      } else {
        circ(g, x, y, 9 * u); g.fillStyle = COL.ink; g.fill();
        circ(g, x, y, 7.5 * u); g.fillStyle = started ? '#3a2a26' : '#6a3e1c'; g.fill();
        if (!started) { g.beginPath(); g.arc(x, y, 8.25 * u, -Math.PI / 2, -Math.PI / 2 + k * Math.PI * 2); g.lineWidth = 2 * u; g.strokeStyle = COL.tell; g.lineCap = 'round'; g.stroke(); }
        smIcon(g, kind, x, y, u, col, c, t);
      }
    }
    function answerIcon(g, c, x, y, t, px, u) {
      var col = '#bfe0ff';
      if (px) { pdisc(g, x, y, 5, u, COL.ink); pdisc(g, x, y, 4, u, '#1f2c4e'); pixIcon(g, c.slots.some(function (s) { return s.act === 'alt'; }) ? 'shieldalt' : 'shield', x, y, u, col, c, t); }
      else { circ(g, x, y, 9 * u); g.fillStyle = COL.ink; g.fill(); circ(g, x, y, 7.5 * u); g.fillStyle = '#1f2c4e'; g.fill(); smIcon(g, 'shield', x, y, u, col, c, t); }
    }
    var PIX = {
      raise: ['..#.#.', '.#####', '.#####', '.####.', '..##..', '..##..', '..##..'],
      lamp: ['..##..', '.####.', '#.##.#', '#.##.#', '.####.', '..##..', '.####.'],
      wink: ['......', '.####.', '#....#', '#.##.#', '#....#', '.####.', '......'],
      shield: ['######', '#.##.#', '#.##.#', '######', '.#..#.', '..##..', '......'],
      shieldalt: ['######', '#.##.#', '#.##.#', '######', '.#..#.', '..##..', '......']
    };
    function pixIcon(g, kind, x, y, u, col, c, t) {
      if (kind === 'count') { var left = Math.max(1, Math.ceil((c.calls[0].t - t) / (c.tellLead / Math.max(1, c.pattern.lead)) - 1e-6)); if (t >= c.calls[0].t) left = 0; var s = left > 0 ? String(Math.min(9, left + 0)) : 'GO'; sayPx(g, s === 'GO' ? '!' : s, x + u, y - 3 * u, u, col, 'center'); return; }
      var rows = PIX[kind] || PIX.raise, ox = x - 3 * u, oy = y - 3 * u;
      if (kind === 'wink' && ((t - c.tellT) % 600) > 420) rows = ['......', '......', '......', '######', '......', '......', '......'];
      g.fillStyle = col;
      for (var r = 0; r < rows.length; r++) for (var q = 0; q < rows[r].length; q++) if (rows[r].charAt(q) === '#') g.fillRect(ox + q * u, oy + r * u, u, u);
    }
    function smIcon(g, kind, x, y, u, col, c, t) {
      g.save(); g.fillStyle = col; g.strokeStyle = col; g.lineCap = 'round'; g.lineJoin = 'round';
      if (kind === 'count') {
        var per = c.tellLead / Math.max(1, c.pattern.lead), left = t >= c.calls[0].t ? 0 : Math.max(1, Math.ceil((c.calls[0].t - t) / per - 1e-6));
        g.restore(); saySm(g, left ? String(left) : '!', x, y + 0.5 * u, 11 * u, col); return;
      }
      if (kind === 'raise') {   // a raised fist with a motion arc
        rr(g, x - 3.5 * u, y - 4.5 * u, 7 * u, 5.5 * u, 1.8 * u); g.fill();
        g.fillRect(x - 1.8 * u, y + 0.5 * u, 3.6 * u, 4.5 * u);
        g.strokeStyle = COL.ink; g.lineWidth = 0.8 * u; for (var i = -1; i <= 1; i++) { g.beginPath(); g.moveTo(x + i * 1.6 * u, y - 4.5 * u); g.lineTo(x + i * 1.6 * u, y - 2.4 * u); g.stroke(); }
      } else if (kind === 'lamp') {
        g.lineWidth = 1.2 * u; g.beginPath(); g.moveTo(x - 2.5 * u, y - 4.5 * u); g.lineTo(x + 2.5 * u, y - 4.5 * u); g.stroke();
        g.beginPath(); g.moveTo(x - 3.2 * u, y - 3.4 * u); g.lineTo(x + 3.2 * u, y - 3.4 * u); g.lineTo(x + 2.4 * u, y + 3.5 * u); g.lineTo(x - 2.4 * u, y + 3.5 * u); g.closePath(); g.fill();
        circ(g, x, y, 1.6 * u); g.fillStyle = '#fff8d8'; g.fill();
      } else if (kind === 'wink') {
        var closed = ((t - c.tellT) % 600) > 420;
        g.lineWidth = 1.4 * u;
        if (closed) { g.beginPath(); g.moveTo(x - 4.5 * u, y); g.quadraticCurveTo(x, y + 2.5 * u, x + 4.5 * u, y); g.stroke(); }
        else { g.beginPath(); g.moveTo(x - 5 * u, y); g.quadraticCurveTo(x, y - 5 * u, x + 5 * u, y); g.quadraticCurveTo(x, y + 5 * u, x - 5 * u, y); g.closePath(); g.stroke(); circ(g, x, y, 1.8 * u); g.fill(); }
      } else if (kind === 'shield') {
        g.beginPath(); g.moveTo(x - 4 * u, y - 4.5 * u); g.lineTo(x + 4 * u, y - 4.5 * u); g.lineTo(x + 4 * u, y - 0.5 * u); g.quadraticCurveTo(x + 3.5 * u, y + 3.5 * u, x, y + 5 * u); g.quadraticCurveTo(x - 3.5 * u, y + 3.5 * u, x - 4 * u, y - 0.5 * u); g.closePath(); g.fill();
        g.fillStyle = '#1f2c4e'; g.fillRect(x - 0.6 * u, y - 3.5 * u, 1.2 * u, 7 * u);
      }
      g.restore();
    }

    /* ----- public ----- */
    function state() {
      try {
        var L = gridBeats(K.clock - 2600, K.clock + 2600), prev = null, next = null;
        for (var i = 0; i < L.length; i++) { if (L[i].t <= K.clock) prev = L[i]; else { next = L[i]; break; } }
        return { t: Math.round(K.clock), clock: r1(K.clock), source: beat ? 'beat-judge' : 'own', bpm: Math.round(60000 / beatMs() * 10) / 10,
          bar: prev ? prev.bar : null, beat: prev ? prev.beat : null, phase: prev && next ? Math.round((K.clock - prev.t) / (next.t - prev.t) * 1000) / 1000 : 0,
          queued: queue.map(pub), active: live.map(pub), counts: { perfect: S.perfect, good: S.good, miss: S.miss }, last: last, autoplay: P.autoplay, locked: S.locked, muted: P.mute };
      } catch (e) { warn(e); return null; }
    }
    function due(win) {
      var w = num(win, 1000), out = [];
      live.concat(queue).forEach(function (c) { c.slots.forEach(function (s) { if (!s.rating && s.due <= K.clock + w) out.push(slotPub(c, s)); }); });
      return out;
    }
    function clear() { queue = []; live = []; done = []; last = null; sched = {}; logged = {}; }
    function setParams(p) {
      var old = P; P = normParams(p || {}, P);
      if (!beat && P.bpm !== old.bpm) {   // a tempo change lands on the next beat of the own grid
        var nb = ownBeats(K.clock + 1e-6, K.clock + 4 * K.segMs)[0];
        if (nb) { K.t0 = nb.t; K.i0 = nb.i; K.segMs = 60000 / P.bpm; }
      }
      applyGain();
      return Object.assign({}, P);
    }
    function restartGrid() { if (!beat) { K.t0 = K.clock + 0.001; K.i0 = 0; } }

    if (!o.offline) listen(); else S.locked = true;
    try { if (!o.offline && root.navigator && navigator.userActivation && navigator.userActivation.hasBeenActive) unlock(); } catch (e) { }

    function safe(f, d) { return function () { try { return f.apply(null, arguments); } catch (e) { warn(e); return d; } }; }
    return {
      version: VERSION,
      update: update, press: press, draw: draw, cue: cue,
      clear: safe(clear), restart: safe(function () { clear(); restartGrid(); }),
      pending: function () { return queue.length + live.length > 0; },
      busy: function () { return false; },
      active: safe(function () { return live.map(pub); }, []), queued: safe(function () { return queue.map(pub); }, []), recent: safe(function () { return done.map(function (c) { return c.summary || summary(c); }); }, []),
      due: safe(due, []), state: state, clock: function () { return K.clock; }, viewClock: function () { try { return viewClock(); } catch (e) { return K.clock; } },
      eventClock: safe(eventClock, null),
      patterns: function () { return Object.keys(lib); }, addPattern: safe(function (id, p) { var L0 = lint(p, { bpm: 60000 / beatMs(), minGapMs: P.minGapMs }); if (L0.ok) lib[id] = p; return L0; }, null),
      setParams: safe(setParams, null), params: function () { return Object.assign({}, P); },
      mute: safe(function (on) { return setParams({ mute: on == null ? !P.mute : !!on }).mute; }, false), volume: safe(function (v) { return setParams({ volume: v }).volume; }, 0),
      toggle: safe(function () { if (S.locked) unlock(); else setParams({ mute: !P.mute }); return P.mute; }, false),
      unlock: safe(unlock, false), isUnlocked: function () { return !S.locked; },
      sounds: function () { return soundLog.slice(); },
      lastDrawn: function () { return drawn.slice(); },
      stats: function () { var x = Object.assign({}, S); x.context = ctx ? ctx.state : (AudioCtor() ? 'not-created' : 'unsupported'); return x; },
      context: function () { return ctx; },
      destroy: function () { stopListening(); try { if (ctx && ctx.close && !beat && !o.context && !o.music) ctx.close(); } catch (e) { } ctx = null; master = null; }
    };
  }

  /* ---------- offline render (checks, event table, waveform) ----------
   * render({bpm, ms, script: [{at: ms, cue: id}], presses: 'auto' | [{t, act}], sampleRate, clicks: true})
   *   -> Promise<{rate, length, left, beats: [{t, down}], events: [{t, kind, cue, slot, beat}], cues: [...], ratings: {...}}>
   * Drives a real offline instance on game time (the same update() path as a game), then renders every logged sound with
   * the same voices at its logged time, plus a quiet click on every beat. */
  function render(spec) {
    spec = spec || {};
    var OAC = OfflineCtor(); if (!OAC) return Promise.resolve(null);
    try {
      var sr = spec.sampleRate || 44100, ms = num(spec.ms, 8000), oc = new OAC(1, Math.ceil(ms / 1000 * sr), sr);
      var out = simulate(spec);
      var gn = oc.createGain(); gn.gain.value = num(spec.volume, 0.8); gn.connect(oc.destination);
      out.events.forEach(function (e) { if (e.t < ms) voice(oc, gn, e.kind, e.t / 1000, e.kind === 'clang' ? e.rating === 'perfect' : undefined); });
      if (spec.clicks !== false) out.beats.forEach(function (b) { if (b.t < ms) tone(oc, gn, b.t / 1000, 'triangle', b.down ? 1568 : 1046, 0, 0.12, 0.05); });
      return oc.startRendering().then(function (buf) { out.rate = sr; out.length = buf.length; out.left = buf.getChannelData(0); return out; });
    } catch (e) { return Promise.resolve({ error: String(e && e.stack || e) }); }
  }
  // the same run without audio (Node checks): the event table and ratings of a scripted session
  function simulate(spec) {
    spec = spec || {};
    var ms = num(spec.ms, 8000), step = 1000 / 60, cl = 0, si = 0, pi = 0;
    var ended = [];
    var inst = create({ offline: true, params: Object.assign({ bpm: num(spec.bpm, 120), autoplay: spec.presses === 'auto' }, spec.params || {}), patterns: spec.patterns, onEnd: function (s) { ended.push(s.cue); } });
    var script = (spec.script || []).slice().sort(function (a, b) { return a.at - b.at; }), presses = Array.isArray(spec.presses) ? spec.presses.slice().sort(function (a, b) { return a.t - b.t; }) : [];
    var results = [];
    while (cl < ms) {
      while (si < script.length && script[si].at <= cl) { inst.cue(script[si].cue); si++; }
      inst.update(step); cl += step;
      while (pi < presses.length && presses[pi].t <= cl) { var r = inst.press({ clock: presses[pi].t }, presses[pi].act); results.push({ t: presses[pi].t, r: r }); pi++; }
      if (typeof spec.onStep === 'function') spec.onStep(inst, cl);
    }
    var beats = [], bms = 60000 / num(spec.bpm, 120);
    for (var k = 0; k * bms < ms; k++) beats.push({ t: k * bms, down: k % 4 === 0, i: k });
    var ev = inst.sounds().map(function (e) { return { t: e.t, kind: e.kind, cue: e.cue, slot: e.slot, rating: e.rating || null, beat: Math.round(e.t / bms * 1000) / 1000 }; });
    return { beats: beats, events: ev, presses: results, cues: ended.concat(inst.active()), state: inst.state(), stats: inst.stats(), recent: inst.recent(), active: inst.active() };
  }

  root.GameDNA_CallResponse = { version: VERSION, create: create, lint: lint, timeline: timeline, patterns: clone(PATTERNS), render: render, simulate: simulate, rateDelta: function (d, p) { return rateDelta(d, normParams(p || {})); }, textWidth: textW };
})(typeof window !== 'undefined' ? window : this);
