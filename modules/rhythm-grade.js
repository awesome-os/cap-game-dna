/* GameDNA_RhythmGrade (C-18 rhythm-grade) v1.0.0 - "barely" tier, on-beat rating sounds, a results card with three
 * grades and a comment picked from the worst section, an optional perfect challenge and one hidden skill-star beat.
 *
 *   const beat  = GameDNA_BeatJudge.create({ params: { labels: false }, onRate: r => grade.rate(r) });   // F-04 judges
 *   const grade = GameDNA_RhythmGrade.create({ judge: beat, anchor: () => ({ x: hero.x, y: hero.top - 6 }) });
 *   grade.section('Verse');               // optional: name the part of the song the next ratings belong to
 *   grade.update(stepMs);                 // the game's fixed step, every scene
 *   grade.draw(ctx, { bounds });          // the tier pops at the anchor, the challenge badge, the results card
 *   const res = grade.finish();           // song over: grade, comment, sections, star; the card opens
 *
 * F-04 stays the judge: this module only re-reads its ratings. A 'good' whose |delta| is in the outer part of the Good
 * window becomes 'barely'. Every rating gets its own sound, scheduled on the rated beat in AudioContext time (or at
 * once when the beat has already passed), and its own small animation. Grades, weights, the barely edge and the
 * comment rules are plain data (`rules`). One classic script, no dependencies, ASCII only, never throws.
 */
(function (root) {
  'use strict';
  var VERSION = '1.0.0';
  var TIERS = ['perfect', 'good', 'barely', 'miss'];
  var RULES = {
    weights: { perfect: 1, good: 0.8, barely: 0.4, miss: 0 },
    barely: 0.7,                 // a 'good' with |delta| >= barely x (F-04 Good window) is 'barely'
    grades: [
      { id: 'superb', label: 'SUPERB', min: 0.85 },
      { id: 'ok', label: 'OK', min: 0.6 },
      { id: 'retry', label: 'TRY AGAIN', min: 0 }
    ],
    minSection: 2,               // a section needs this many rated beats to be picked as the worst
    sectionBars: 4,              // without section() calls: one section per this many bars of the beat
    comments: [
      { cause: 'clean', text: 'Not one beat out of place.' },
      { grade: 'superb', cause: 'late', text: 'Superb. {section} leaned a touch late.' },
      { grade: 'superb', cause: 'early', text: 'Superb. {section} leaned a touch early.' },
      { grade: 'superb', cause: 'barely', text: 'Superb, but {section} wobbled.' },
      { grade: 'superb', cause: 'miss', text: 'Superb, apart from one slip in {section}.' },
      { grade: 'superb', cause: 'offbeat', text: 'Superb, apart from a stray swing in {section}.' },
      { cause: 'challenge', text: 'One slip in {section} ended the perfect challenge.' },
      { cause: 'offbeat', text: 'Your strikes in {section} kept missing the beat.' },
      { cause: 'miss', text: '{section} slipped away from you.' },
      { cause: 'late', text: '{section} dragged behind the beat.' },
      { cause: 'early', text: 'You rushed {section}.' },
      { cause: 'barely', text: '{section} only just held together.' }
    ]
  };
  var DEFAULTS = { cardAlign: 'center', popSize: 1.3, challenge: false, sound: true, volume: 0.6, mute: false, render: 'auto', popScale: 0, font: '"Trebuchet MS", "Segoe UI", Verdana, sans-serif', title: 'RESULTS', hint: '', good: 100, perfect: 45, badge: 'top' };
  var COL = { rim: '#e0b060', perfect: '#ffd84a', good: '#5ee6ff', barely: '#ffa040', miss: '#ff5a6a', ink: '#0c0a16', white: '#ffffff', dim: '#a8a2cc', plate: 'rgba(14,11,28,0.94)', edge: '#4a4280', hi: '#d8d2ff', superb: '#ffd84a', ok: '#8ff0ff', retry: '#ff8a5a', star: '#fff2a0' };
  var GESTURES = ['pointerdown', 'mousedown', 'touchend', 'keydown', 'click'];

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function num(v, d) { return v == null || v === '' || !isFinite(+v) ? d : +v; }
  function bool(v, d) { if (v == null || v === '') return d; if (v === 'off' || v === 'false' || v === '0' || v === 0) return false; return !!v; }
  function copy(o) { return JSON.parse(JSON.stringify(o)); }
  function hit(a, b) { return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h; }
  function easeOutBack(k) { var c = 1.9; k = clamp(k, 0, 1) - 1; return 1 + (c + 1) * k * k * k + c * k * k; }
  function easeOut(k) { k = clamp(k, 0, 1); return 1 - (1 - k) * (1 - k); }

  /* ---------------- rules: data + pure functions (the checker and the judge probe use the same ones) ---------------- */
  function normRules(r) {
    var o = copy(RULES); r = r || {};
    if (r.weights) for (var k in r.weights) if (o.weights[k] != null) o.weights[k] = num(r.weights[k], o.weights[k]);
    if (r.barely != null) o.barely = clamp(num(r.barely, o.barely), 0.05, 1);
    if (r.grades && r.grades.length) o.grades = r.grades.map(function (g) { return { id: String(g.id), label: String(g.label || g.id).toUpperCase(), min: num(g.min, 0) }; });
    if (r.minSection != null) o.minSection = Math.max(1, Math.round(num(r.minSection, 2)));
    if (r.sectionBars != null) o.sectionBars = Math.max(1, Math.round(num(r.sectionBars, 4)));
    if (r.comments && r.comments.length) o.comments = r.comments.map(function (c) { return { grade: c.grade || null, cause: c.cause || null, section: c.section || null, text: String(c.text || '') }; });
    else o.comments.forEach(function (c) { c.grade = c.grade || null; c.section = c.section || null; });
    return o;
  }
  // problems with a rules object (a community chart pack ships its own): [] = fine
  function checkRules(r) {
    var p = [], R = normRules(r), w = R.weights;
    if (!(w.perfect >= w.good && w.good >= w.barely && w.barely >= w.miss)) p.push('weights must fall perfect >= good >= barely >= miss');
    if (w.perfect !== 1) p.push('weights.perfect must be 1 (a perfect song scores 1)');
    var gs = R.grades;
    if (gs.length !== 3) p.push('exactly three grades');
    for (var i = 1; i < gs.length; i++) if (!(gs[i - 1].min > gs[i].min)) p.push('grade mins must fall strictly: ' + gs[i - 1].id + ' (' + gs[i - 1].min + ') then ' + gs[i].id + ' (' + gs[i].min + ')');
    if (gs.length && gs[gs.length - 1].min !== 0) p.push('the last grade must have min 0');
    if (gs.length && gs[0].min > 1) p.push('the top grade is unreachable (min > 1)');
    ['clean', 'miss', 'offbeat', 'late', 'early', 'barely'].forEach(function (cause) {
      gs.forEach(function (g) {
        if (cause === 'clean' && g !== gs[0]) return;
        if (!pickRule(R, g.id, cause, 'X')) p.push('no comment for grade ' + g.id + ' / cause ' + cause);
      });
    });
    R.comments.forEach(function (c, i) { if (!c.text) p.push('comment ' + i + ' has no text'); if (c.text.length > 64) p.push('comment ' + i + ' longer than 64 characters'); });
    return p;
  }
  function tierOf(r, goodMs, rules) {
    if (!r || !r.rating) return null;
    if (r.rating === 'perfect') return 'perfect';
    if (r.rating === 'miss') return 'miss';
    var R = rules && rules.barely != null ? rules : normRules(rules);
    var d = r.delta == null ? 0 : Math.abs(r.delta);
    return d >= R.barely * num(goodMs, 100) ? 'barely' : 'good';
  }
  // the score and grade of a list of events [{tier, delta, section}]
  function scoreOf(evs, R) { if (!evs.length) return 0; var s = 0; for (var i = 0; i < evs.length; i++) s += R.weights[evs[i].tier] || 0; return s / evs.length; }
  function gradeFor(score, R) { var gs = R.grades.slice().sort(function (a, b) { return b.min - a.min; }); for (var i = 0; i < gs.length; i++) if (score >= gs[i].min - 1e-9) return gs[i]; return gs[gs.length - 1]; }
  function causeOf(evs) {
    var miss = 0, off = 0, barely = 0, good = 0, late = 0, early = 0;
    evs.forEach(function (e) {
      if (e.tier === 'miss') { if (e.unpressed) miss++; else off++; } else if (e.tier === 'barely') barely++; else if (e.tier === 'good') good++;
      if (e.tier !== 'perfect' && e.tier !== 'miss' && e.delta != null) { if (e.delta > 0) late++; else if (e.delta < 0) early++; }
    });
    var lm = miss * 1, lo = off * 1, lb = barely * 0.6, lg = good * 0.2;
    if (!lm && !lo && !lb && !lg) return 'clean';
    if ((lm || lo) && lm + lo >= lb && lm + lo >= lg) return lo > lm ? 'offbeat' : 'miss';
    if (lb >= lg) return 'barely';
    return late >= early ? 'late' : 'early';
  }
  function pickRule(R, gradeId, cause, section) {
    for (var i = 0; i < R.comments.length; i++) {
      var c = R.comments[i];
      if (c.cause && c.cause !== cause) continue;
      if (c.grade && c.grade !== gradeId) continue;
      if (c.section && c.section !== section) continue;
      return c;
    }
    return null;
  }
  // results of a list of events: everything the card shows, as data
  function evaluate(evs, rules, extra) {
    var R = rules && rules.grades && rules.weights && rules.comments ? rules : normRules(rules);
    extra = extra || {};
    var counts = { perfect: 0, good: 0, barely: 0, miss: 0 }, order = [], by = {};
    evs.forEach(function (e) { counts[e.tier] = (counts[e.tier] || 0) + 1; var s = e.section || 'The song'; if (!by[s]) { by[s] = []; order.push(s); } by[s].push(e); });
    var sections = order.map(function (s, i) { var L = by[s]; return { name: s, index: i, n: L.length, score: Math.round(scoreOf(L, R) * 1000) / 1000, cause: causeOf(L) }; });
    var score = Math.round(scoreOf(evs, R) * 1000) / 1000, g = gradeFor(score, R);
    if (extra.challengeFailed) g = R.grades.slice().sort(function (a, b) { return a.min - b.min; })[0];
    var elig = sections.filter(function (s) { return s.n >= R.minSection; }), worst = null;
    (elig.length ? elig : sections).forEach(function (s) { if (!worst || s.score < worst.score - 1e-9) worst = s; });
    var cause = worst ? worst.cause : 'clean';
    if (causeOf(evs) === 'clean') cause = 'clean';
    var secName = worst ? worst.name : 'the song';
    // a failed perfect challenge: the comment names the section of the miss that ended it (if the rules have one)
    if (extra.challengeFailed && pickRule(R, g.id, 'challenge', '')) { cause = 'challenge'; var lastE = evs[evs.length - 1]; secName = lastE && lastE.section ? lastE.section : secName; }
    var rule = pickRule(R, g.id, cause, worst ? worst.name : '') || pickRule(R, null, cause, '') || pickRule(R, g.id, cause === 'offbeat' ? 'miss' : cause, '') || { text: '' };
    var text = rule.text.replace(/\{section\}/g, secName);
    if (text) text = text.charAt(0).toUpperCase() + text.slice(1);
    return { score: score, grade: g.id, label: g.label, counts: counts, total: evs.length, sections: sections, worst: worst ? worst.name : null, worstIndex: worst ? worst.index : -1, cause: cause, comment: text, rule: R.comments.indexOf(rule) };
  }

  /* ---------------- 5x7 bitmap font for the crisp (pixel) look ---------------- */
  var GL = {
    'A': '.###. #...# #...# ##### #...# #...# #...#', 'B': '####. #...# #...# ####. #...# #...# ####.', 'C': '.###. #...# #.... #.... #.... #...# .###.',
    'D': '###.. #..#. #...# #...# #...# #..#. ###..', 'E': '##### #.... #.... ####. #.... #.... #####', 'F': '##### #.... #.... ####. #.... #.... #....',
    'G': '.###. #...# #.... #.### #...# #...# .####', 'H': '#...# #...# #...# ##### #...# #...# #...#', 'I': '### .#. .#. .#. .#. .#. ###',
    'J': '..### ...#. ...#. ...#. #..#. #..#. .##..', 'K': '#...# #..#. #.#.. ##... #.#.. #..#. #...#', 'L': '#... #... #... #... #... #... ####',
    'M': '#...# ##.## #.#.# #.#.# #...# #...# #...#', 'N': '#...# ##..# #.#.# #..## #...# #...# #...#', 'O': '.###. #...# #...# #...# #...# #...# .###.',
    'P': '####. #...# #...# ####. #.... #.... #....', 'Q': '.###. #...# #...# #...# #.#.# #..#. .##.#', 'R': '####. #...# #...# ####. #.#.. #..#. #...#',
    'S': '.#### #.... #.... .###. ....# ....# ####.', 'T': '##### ..#.. ..#.. ..#.. ..#.. ..#.. ..#..', 'U': '#...# #...# #...# #...# #...# #...# .###.',
    'V': '#...# #...# #...# #...# #...# .#.#. ..#..', 'W': '#...# #...# #...# #.#.# #.#.# #.#.# .#.#.', 'X': '#...# #...# .#.#. ..#.. .#.#. #...# #...#',
    'Y': '#...# #...# .#.#. ..#.. ..#.. ..#.. ..#..', 'Z': '##### ....# ...#. ..#.. .#... #.... #####',
    '0': '.###. #...# #..## #.#.# ##..# #...# .###.', '1': '..#.. .##.. ..#.. ..#.. ..#.. ..#.. .###.', '2': '.###. #...# ....# ...#. ..#.. .#... #####',
    '3': '####. ....# ....# .###. ....# ....# ####.', '4': '...#. ..##. .#.#. #..#. ##### ...#. ...#.', '5': '##### #.... ####. ....# ....# #...# .###.',
    '6': '..##. .#... #.... ####. #...# #...# .###.', '7': '##### ....# ...#. ..#.. .#... .#... .#...', '8': '.###. #...# #...# .###. #...# #...# .###.',
    '9': '.###. #...# #...# .#### ....# ...#. .##..', '+': '..... ..#.. ..#.. ##### ..#.. ..#..', '-': '.... .... .... ####', '.': '. . . . . . #',
    '/': '....# ...#. ...#. ..#.. .#... .#... #....', ':': '. # # . . # #', '!': '# # # # # . #', '?': '.###. #...# ....# ...#. ..#.. ..... ..#..',
    ',': '.. .. .. .. .. .# #.', "'": '# # .', '%': '##... ##..# ...#. ..#.. .#... #..## ...##', '<': '...#. ..#.. .#... #.... .#... ..#.. ...#.'
  };
  var FONT = {};
  Object.keys(GL).forEach(function (k) { var rows = GL[k].split(' '); FONT[k] = { w: rows[0].length, rows: rows }; });

  /* ---------------- voices (live and offline: one function each) ---------------- */
  var NOISE = typeof WeakMap === 'function' ? new WeakMap() : null;
  function noiseBuf(ctx) {
    var b = NOISE && NOISE.get(ctx); if (b) return b;
    var n = Math.floor(ctx.sampleRate * 0.12); b = ctx.createBuffer(1, n, ctx.sampleRate);
    var d = b.getChannelData(0), s = 9871;
    for (var i = 0; i < n; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; d[i] = (s / 0x3fffffff - 1); }
    if (NOISE) NOISE.set(ctx, b);
    return b;
  }
  function tone(ctx, dest, t, type, f0, f1, peak, dur, glide) {
    var o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t); if (f1 && f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + (glide || dur));
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + 0.002); g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    o.connect(g); g.connect(dest); o.start(t); o.stop(t + dur + 0.02);
  }
  function noise(ctx, dest, t, type, freq, peak, dur) {
    var n = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    n.buffer = noiseBuf(ctx); f.type = type; f.frequency.value = freq;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + 0.0015); g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    n.connect(f); f.connect(g); g.connect(dest); n.start(t); n.stop(t + dur + 0.02);
  }
  // each rating has its own voice; all start exactly at t (seconds, context time)
  function voice(ctx, dest, t, tier) {
    if (tier === 'perfect') {        // a bright bell: root + fifth + a shimmer
      tone(ctx, dest, t, 'triangle', 1046.5, 0, 0.34, 0.42); tone(ctx, dest, t, 'sine', 1568, 0, 0.22, 0.34); tone(ctx, dest, t, 'sine', 3136, 0, 0.07, 0.16);
      noise(ctx, dest, t, 'highpass', 6000, 0.08, 0.03);
    } else if (tier === 'good') {    // a clean pluck
      tone(ctx, dest, t, 'square', 880, 860, 0.12, 0.16, 0.16); tone(ctx, dest, t, 'triangle', 880, 0, 0.2, 0.2);
    } else if (tier === 'barely') {  // a wooden tonk, two detuned voices sagging in pitch
      tone(ctx, dest, t, 'triangle', 392, 330, 0.3, 0.2, 0.12); tone(ctx, dest, t, 'triangle', 415, 349, 0.18, 0.18, 0.12);
      noise(ctx, dest, t, 'bandpass', 1400, 0.12, 0.05);
    } else {                         // miss: a dull thud that drops
      tone(ctx, dest, t, 'sine', 150, 55, 0.5, 0.26, 0.2); noise(ctx, dest, t, 'lowpass', 600, 0.22, 0.12);
    }
  }

  function create(options) {
    options = options || {};
    var P = Object.assign({}, DEFAULTS), R = normRules(options.rules);
    setParams(options.params);
    var judge = options.judge && typeof options.judge.press === 'function' ? options.judge : null;
    var SK = null; try { SK = root.GameDNA_Skin && options.skin != null && options.skin !== false ? root.GameDNA_Skin.resolve(options.skin) : null; } catch (e) { SK = null; }
    var S = { rates: 0, errors: 0, sounds: 0, finishes: 0, starTries: 0 };
    var t = 0, evs = [], pops = [], uid = 0, sectionName = null, manualSections = false, results = null, cardAt = -1, drawn = [];
    var chal = { on: !!P.challenge, failed: false, at: null, failT: -1, by: null }, star = { spec: options.star || null, earned: false, at: null, t: -1, key: null, gone: false };
    var ctx = null, master = null, own = false, listening = false, soundLog = [];
    var cardRect = null, lastBounds = null, ownClock = 0;

    function warn(e) { S.errors++; if (S.errors < 4 && root.console) { try { console.warn('GameDNA_RhythmGrade: ' + (e && e.message || e)); } catch (x) { } } }
    function call(f, a, b) { try { return f(a, b); } catch (e) { warn(e); return null; } }
    function setParams(p) {
      p = p || {};
      if (p.challenge != null) P.challenge = bool(p.challenge, P.challenge);
      if (p.sound != null) P.sound = bool(p.sound, P.sound);
      if (p.volume != null) P.volume = clamp(num(p.volume, P.volume), 0, 1);
      if (p.mute != null) P.mute = bool(p.mute, P.mute);
      if (p.render === 'crisp' || p.render === 'smooth' || p.render === 'auto') P.render = p.render;
      if (p.popScale != null) P.popScale = Math.max(0, num(p.popScale, 0));
      if (p.popSize != null) P.popSize = clamp(num(p.popSize, 1.3), 0.5, 3);
      if (p.font) P.font = String(p.font);
      if (p.title != null) P.title = String(p.title).toUpperCase();
      if (p.hint != null) P.hint = String(p.hint).toUpperCase();
      if (p.cardAlign === 'center' || p.cardAlign === 'left' || p.cardAlign === 'right') P.cardAlign = p.cardAlign;
      if (p.good != null) P.good = clamp(num(p.good, 100), 20, 400);
      if (p.perfect != null) P.perfect = clamp(num(p.perfect, 45), 10, 200);
      if (p.badge === 'top' || p.badge === 'none' || p.badge === 'bottom') P.badge = p.badge;
      if (master && ctx) { try { master.gain.setTargetAtTime(P.mute ? 0 : P.volume, ctx.currentTime, 0.015); } catch (e) { } }
      return Object.assign({}, P);
    }
    function goodMs() { var jp = judge && judge.params ? call(judge.params) : null; return jp && jp.good ? jp.good : P.good; }
    function clockNow() { if (judge) { var c = call(judge.clock); if (typeof c === 'number' && isFinite(c)) return c; } return ownClock; }

    /* ----- audio: the judge's context when it has one, else our own after the first gesture ----- */
    function findCtx() {
      if (typeof options.context === 'function') { var c0 = call(options.context); if (c0) return c0; }
      if (judge && typeof judge.context === 'function') { var c1 = call(judge.context); if (c1) return c1; }
      var m = options.music; if (m && typeof m.context === 'function') { var c2 = call(m.context); if (c2) return c2; }
      return null;
    }
    function ensure(allowOwn) {
      try {
        var c = findCtx();
        if (c && c !== ctx) { if (own && ctx && ctx.close) { try { ctx.close(); } catch (e) { } } ctx = c; own = false; master = null; }
        if (!ctx && allowOwn) { var AC = root.AudioContext || root.webkitAudioContext; if (AC) { ctx = new AC({ latencyHint: 'interactive' }); own = true; } }
        if (ctx && !master) { master = ctx.createGain(); master.gain.value = P.mute ? 0 : P.volume; master.connect(ctx.destination); }
        if (ctx && own && ctx.state !== 'running' && ctx.resume) { try { var pr = ctx.resume(); if (pr && pr.catch) pr.catch(function () { }); } catch (e) { } }
      } catch (e) { warn(e); }
      return ctx;
    }
    function activated() { try { return !!(root.navigator && navigator.userActivation && navigator.userActivation.hasBeenActive); } catch (e) { return false; } }
    function onGesture() { try { ensure(true); stopListening(); } catch (e) { warn(e); } }
    function listen() { if (listening || !root.addEventListener || options.offline) return; listening = true; GESTURES.forEach(function (n) { root.addEventListener(n, onGesture, { capture: true, passive: true }); }); }
    function stopListening() { if (!listening) return; listening = false; GESTURES.forEach(function (n) { try { root.removeEventListener(n, onGesture, { capture: true }); } catch (e) { } }); }
    // the sound of a rating, on its beat: beat clock time -> context time; a beat already past plays at once
    // (pressT = the press's own clock time from F-04: a late press sounds at its press, not one frame later)
    function sound(tier, beatT, pressT) {
      var now = clockNow(), from = pressT != null && isFinite(pressT) && pressT <= now + 1 ? pressT : now;
      var target = beatT != null && isFinite(beatT) ? Math.max(beatT, from) : from;
      var rec = { tier: tier, beat: beatT == null ? null : Math.round(beatT * 10) / 10, clock: Math.round(now * 10) / 10, target: Math.round(target * 10) / 10, at: null };
      soundLog.push(rec); if (soundLog.length > 64) soundLog.shift();
      if (!P.sound || options.offline) return rec;
      var c = ensure(activated());
      if (!c || c.state !== 'running' || !master) return rec;
      try { var at = c.currentTime + (target - now) / 1000; if (at < c.currentTime) at = c.currentTime; rec.at = at; voice(c, master, at, tier); S.sounds++; } catch (e) { warn(e); }
      return rec;
    }

    /* ----- rating ----- */
    function autoSection(beat) {
      if (manualSections) return sectionName;
      if (!beat || !beat.bar) return sectionName || null;
      var n = R.sectionBars, b0 = Math.floor((beat.bar - 1) / n) * n + 1;
      return 'Bars ' + b0 + '-' + (b0 + n - 1);
    }
    function isStar(r, o) {
      if (o && o.star) return true;
      var s = star.spec; if (!s || !r || !r.beat) return false;
      if (s.key != null) return r.beat.key === s.key;
      return r.beat.bar === s.bar && r.beat.beat === s.beat;
    }
    function add(tier, r, o) {
      o = o || {};
      var ev = { id: ++uid, tier: tier, rating: r ? r.rating : 'miss', delta: r && r.delta != null ? r.delta : null, early: !!(r && r.early), late: !!(r && r.late),
        beat: r && r.beat ? { key: r.beat.key, t: r.beat.t, bar: r.beat.bar, beat: r.beat.beat } : (o.beat || null), section: o.section || autoSection(r && r.beat), unpressed: !!o.unpressed, star: false, t: t };
      if (results) return ev;          // the song is over: ratings after finish() are ignored
      evs.push(ev); S.rates++;
      var anc = o.anchor || null;
      pops.push({ id: ev.id, tier: tier, t: t, anchor: anc, unpressed: ev.unpressed });
      if (pops.length > 6) pops.shift();
      try { placePops(); } catch (e) { warn(e); }
      ev.sound = sound(tier, ev.beat ? ev.beat.t : null, r && r.t != null && !o.unpressed ? r.t : null);
      if (!star.earned && !star.gone && isStar(r, o)) {
        S.starTries++;
        if (tier === 'perfect') { star.earned = true; star.at = ev.id; star.t = t; ev.star = true; if (options.onStar) call(options.onStar, ev); }
        else star.gone = true;
      }
      if (options.onTier) call(options.onTier, ev);
      if (chal.on && !chal.failed && tier === 'miss') {
        chal.failed = true; chal.at = ev.id; chal.failT = t; chal.by = ev;
        if (options.onChallengeFail) call(options.onChallengeFail, ev);
        finish();
      }
      return ev;
    }
    function rate(r, o) {
      try {
        if (!r || r.calibrating || !r.rating) return null;
        var tier = tierOf(r, goodMs(), R);
        return add(tier, r, o);
      } catch (e) { warn(e); return null; }
    }
    function miss(o) { try { o = o || {}; return add('miss', o.beat ? { rating: 'miss', delta: null, beat: o.beat } : null, { section: o.section, unpressed: true, anchor: o.anchor, beat: o.beat }); } catch (e) { warn(e); return null; } }
    function section(name) {
      if (name == null) return sectionName;
      // the first named section adopts the ratings made before it (a tap during a count-in), so no phantom section appears
      if (!manualSections) for (var i = 0; i < evs.length; i++) evs[i].section = String(name);
      manualSections = true; sectionName = String(name); return sectionName;
    }
    function finish() {
      try {
        if (results) return results;
        if (!evs.length) return { grade: null, total: 0, empty: true };   // nothing was rated (e.g. an autoplay run): no card
        S.finishes++;
        results = evaluate(evs, R, { challengeFailed: chal.failed });
        results.star = { set: !!star.spec, earned: star.earned };
        results.challenge = chal.on ? (chal.failed ? 'failed' : 'cleared') : null;
        results.challengeAt = chal.failed ? chal.at : null;
        cardAt = t;
        if (options.onFinish) call(options.onFinish, results);
        return results;
      } catch (e) { warn(e); return null; }
    }
    function reset(o) {
      o = o || {};
      evs = []; pops = []; results = null; cardAt = -1; sectionName = null; manualSections = false;
      if (o.challenge != null) P.challenge = bool(o.challenge, false);
      chal = { on: !!P.challenge, failed: false, at: null, failT: -1, by: null };
      star = { spec: o.star !== undefined ? o.star : star.spec, earned: false, at: null, t: -1, key: null, gone: false };
    }
    function update(stepMs) {
      try {
        var d = num(stepMs, 0); if (!(d > 0)) return; if (d > 250) d = 250; t += d; ownClock += d; S.updates = (S.updates || 0) + 1;
        while (pops.length && t - pops[0].t > 1400) pops.shift();
        placePops();
      } catch (e) { warn(e); }
    }
    // where each pop sits is decided here, in update(), so ?t=&freeze=1 stills match play: a side is picked when the pop
    // appears (above the anchor, else left, right, below, further left / right) and only changed, with a 120 ms glide,
    // when a character walks into it for 3 steps and another side is free
    function popU() { var B = bounds() || lastBounds || { x: 0, y: 0, w: 256, h: 224 }; lastBounds = lastBounds || B; var u = unitOf(B); return { B: B, u: P.popScale > 0 ? P.popScale : crisp() ? Math.max(1, Math.round(u * P.popSize)) : u * P.popSize }; }
    function placePops() {
      if (!pops.length) return;
      var U = popU(), u = U.u, rects = null;
      for (var i = 0; i < pops.length; i++) {
        var p = pops[i]; if (t - p.t > LIFE[p.tier]) continue;
        var a = anchorPt(p); if (!a) continue;
        var word = p.unpressed ? 'MISSED' : WORD[p.tier], w = tw(word, u), h = 7 * u;
        if (!rects) rects = avoidRects().concat(unitRects());
        if (p.side == null) { p.side = pickSide(a, w, h, u, U.B, rects); p.prevSide = p.side; p.swT = -1e9; p.blocked = 0; continue; }
        var o = inView(sideOffset(p.side, a, w, h, u), w, h, u, U.B), r = { x: o.x, y: o.y, w: w, h: h }, hitN = 0;
        for (var j = 0; j < rects.length; j++) if (hit(r, rects[j])) hitN++;
        p.blocked = hitN ? p.blocked + 1 : 0;
        if (p.blocked >= 3 && t - p.swT > 200) { var ns = pickSide(a, w, h, u, U.B, rects); if (ns !== p.side) { p.prevSide = p.side; p.side = ns; p.swT = t; } p.blocked = 0; }
      }
    }

    /* ----- drawing helpers: crisp (bitmap) or smooth (canvas text), one call shape ----- */
    function crisp() { if (P.render === 'crisp') return true; if (P.render === 'smooth') return false; if (SK) return !!SK.pixel; return (lastBounds ? lastBounds.w : 320) <= 480; }
    function tok(path, d) { if (!SK) return d; try { var v = SK.token(path); return typeof v === 'string' && /^#|^rgb/.test(v) ? v : d; } catch (e) { return d; } }
    function glyphs(g, s, x, y, u, col) {
      g.fillStyle = col;
      for (var i = 0; i < s.length; i++) {
        var gl = FONT[s.charAt(i)];
        if (gl) for (var r = 0; r < gl.rows.length; r++) for (var c = 0; c < gl.w; c++) if (gl.rows[r].charAt(c) === '#') g.fillRect(x + c * u, y + r * u, u, u);
        x += ((gl ? gl.w : 3) + 1) * u;
      }
    }
    function tw(s, u) {
      s = String(s);
      if (crisp()) { var w = 0; for (var i = 0; i < s.length; i++) { var gl = FONT[s.charAt(i)]; w += (gl ? gl.w : 3) + 1; } return Math.max(0, w - 1) * u; }
      var g = mctx(); g.font = 'bold ' + Math.round(u * 10) + 'px ' + P.font; return g.measureText(s).width;
    }
    var MC = null;
    function mctx() { if (!MC) { var c = root.document ? document.createElement('canvas') : null; MC = c ? c.getContext('2d') : { measureText: function (s) { return { width: s.length * 6 }; }, font: '' }; } return MC; }
    // text with a dark outline; (x, y) = top-left of a 7u-tall cap line; returns its rect
    function say(g, s, x, y, u, col, align, alpha) {
      s = String(s).toUpperCase();
      var w = tw(s, u); if (align === 'right') x -= w; else if (align === 'center') x -= w / 2;
      g.save(); if (alpha != null) g.globalAlpha *= clamp(alpha, 0, 1);
      if (crisp()) {
        x = Math.round(x); y = Math.round(y); var ui = Math.max(1, Math.round(u));
        for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) if (dx || dy) glyphs(g, s, x + dx * ui, y + dy * ui, ui, COL.ink);
        glyphs(g, s, x, y, ui, col);
      } else {
        g.font = 'bold ' + Math.round(u * 10) + 'px ' + P.font; g.textBaseline = 'alphabetic'; g.lineJoin = 'round';
        g.lineWidth = Math.max(2, u * 1.6); g.strokeStyle = COL.ink; g.strokeText(s, x, y + 7 * u); g.fillStyle = col; g.fillText(s, x, y + 7 * u);
      }
      g.restore();
      return { x: x - u, y: y - u, w: w + 2 * u, h: 9 * u };
    }
    function box(g, x, y, w, h, u, fill, edge) {
      if (crisp()) {
        var ui = Math.max(1, Math.round(u)); x = Math.round(x); y = Math.round(y); w = Math.round(w); h = Math.round(h);
        g.fillStyle = COL.ink; g.fillRect(x + ui, y, w - 2 * ui, h); g.fillRect(x, y + ui, w, h - 2 * ui);
        g.fillStyle = fill; g.fillRect(x + ui, y + ui, w - 2 * ui, h - 2 * ui);
        if (edge) { g.fillStyle = edge; g.fillRect(x + 2 * ui, y + ui, w - 4 * ui, ui); }
      } else {
        var r = Math.min(6 * u, h / 2);
        g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
        g.fillStyle = fill; g.fill(); if (edge) { g.lineWidth = Math.max(1, u); g.strokeStyle = edge; g.stroke(); }
      }
    }
    function dot(g, x, y, r, col) { g.fillStyle = col; if (crisp()) { g.fillRect(Math.round(x - r), Math.round(y - r), Math.max(1, Math.round(r * 2)), Math.max(1, Math.round(r * 2))); } else { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); } }
    function starShape(g, cx, cy, r, fill, edge, lw) {
      g.beginPath();
      for (var i = 0; i < 10; i++) { var a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * 0.45 : r; if (i) g.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr); else g.moveTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr); }
      g.closePath(); if (fill) { g.fillStyle = fill; g.fill(); } if (edge) { g.lineWidth = lw || 1; g.strokeStyle = edge; g.stroke(); }
    }
    function bounds(o) {
      var b = (o && o.bounds) || options.bounds; if (typeof b === 'function') b = call(b);
      if (!b && typeof options.view === 'function') b = call(options.view);
      if (b && b.w > 0 && b.h > 0) return { x: num(b.x, 0), y: num(b.y, 0), w: +b.w, h: +b.h };
      return null;
    }
    function rectsOf(f) {
      var L = typeof f === 'function' ? call(f) : f, out = [];
      if (L && L.length) for (var i = 0; i < L.length; i++) { var r = L[i]; if (r && r.w > 0 && r.h > 0 && isFinite(+r.x) && isFinite(+r.y)) out.push({ x: +r.x, y: +r.y, w: +r.w, h: +r.h }); }
      return out;
    }
    function avoidRects() { return rectsOf(options.uiRects || options.getObstacles); }
    function unitRects() { return rectsOf(options.units); }
    function unitOf(B) {
      if (P.popScale > 0) return P.popScale;
      if (crisp()) return Math.max(1, Math.floor(Math.min(B.w / 256, B.h / 200)));
      return clamp(Math.min(B.w / 330, B.h / 230), 1, 6);
    }

    /* ----- the tier pops ----- */
    var LIFE = { perfect: 760, good: 680, barely: 900, miss: 820 };
    var WORD = { perfect: 'PERFECT', good: 'GOOD', barely: 'BARELY', miss: 'MISS' };
    function anchorPt(p) {
      var a = p.anchor; if (!a && typeof options.anchor === 'function') a = call(options.anchor, p.tier);
      if (a && isFinite(a.x) && isFinite(a.y)) { p.last = { x: +a.x, y: +a.y }; return p.last; }
      return p.last || null;
    }
    function sideOffset(side, a, w, h, u) {
      if (side === 'left') return { x: a.x - w - 8 * u, y: a.y + 2 * u };
      if (side === 'right') return { x: a.x + 8 * u, y: a.y + 2 * u };
      if (side === 'left2') return { x: a.x - w - 24 * u, y: a.y + 2 * u };
      if (side === 'right2') return { x: a.x + 24 * u, y: a.y + 2 * u };
      if (side === 'below') return { x: a.x - w / 2, y: a.y + 14 * u };
      return { x: a.x - w / 2, y: a.y - h - 3 * u };
    }
    function inView(o, w, h, u, B) { return B ? { x: clamp(o.x, B.x + 3 * u, B.x + B.w - w - 3 * u), y: clamp(o.y, B.y + 3 * u, B.y + B.h - h - 3 * u) } : o; }
    function pickSide(a, w, h, u, B, rects) {
      var sides = ['above', 'left', 'right', 'below', 'left2', 'right2'], best = 'above', bestHits = 1e9;
      for (var i = 0; i < sides.length; i++) {
        var o = inView(sideOffset(sides[i], a, w * 1.45, h * 1.45, u), w * 1.45, h * 1.45, u, B), r = { x: o.x - u, y: o.y - 6 * u, w: w * 1.45 + 2 * u, h: h * 1.45 + 5.5 * u }, n = 0;
        for (var j = 0; j < rects.length; j++) if (hit(r, rects[j])) n++;
        if (n < bestHits) { best = sides[i]; bestHits = n; if (!n) break; }
      }
      return best;
    }
    function drawPops(g, B, u) {
      var obs = avoidRects();
      for (var i = 0; i < pops.length; i++) {
        var p = pops[i], age = t - p.t, life = LIFE[p.tier];
        if (age < 0 || age > life) continue;
        var newer = i < pops.length - 1 ? t - pops[i + 1].t : -1;    // a newer pop: this one fades out over 90 ms while rising
        var fadeOld = newer >= 0 ? clamp(1 - newer / 90, 0, 1) : 1; if (fadeOld <= 0) continue;
        var a = anchorPt(p); if (!a) continue;
        var word = p.unpressed ? 'MISSED' : WORD[p.tier], col = COL[p.tier];
        var k = age / life, alpha = (k < 0.75 ? 1 : 1 - (k - 0.75) / 0.25) * fadeOld, sc = 1, dy = 0, dx = 0;
        if (results && cardAt >= 0) { alpha *= clamp(1 - (t - cardAt) / 100, 0, 1); if (alpha <= 0) continue; }   // the card opens: live pops go
        if (newer >= 0) dy -= newer / 90 * 6 * u;
        if (p.tier === 'perfect') { sc = 1 + 0.45 * (1 - easeOutBack(age / 140)); dy -= 3 * u * easeOut(age / 200); }
        else if (p.tier === 'good') { dy -= 4 * u * easeOut(age / 160) - (age > 160 ? u * easeOut((age - 160) / 200) : 0); }
        else if (p.tier === 'barely') { dx = Math.round(Math.sin(age / 55) * 2.2 * u * Math.max(0, 1 - age / 650)); dy -= 2 * u * easeOut(age / 160); }
        else { dy += age > 180 ? Math.min(2 * u, 0.00006 * (age - 180) * (age - 180) * u) : 0; dy -= age < 120 ? 2 * u * Math.sin(age / 120 * Math.PI) : 0; }
        var su = crisp() ? Math.max(1, Math.round(u * sc)) : u * sc, w = tw(word, su), h = 7 * su;
        // the side is chosen once, when the pop first shows (above the anchor, else left, right, below), so it never jumps
        if (p.side == null) continue;   // placed by the next update()
        var off = sideOffset(p.side, a, w, h, u), gk = clamp((t - p.swT) / 120, 0, 1);
        if (gk < 1) { var o0 = sideOffset(p.prevSide, a, w, h, u), e2 = gk * gk * (3 - 2 * gk); off = { x: o0.x + (off.x - o0.x) * e2, y: o0.y + (off.y - o0.y) * e2 }; }
        var x = off.x + dx, y = off.y + dy;
        if (B) { x = clamp(x, B.x + 3 * u, B.x + B.w - w - 3 * u); y = clamp(y, B.y + 3 * u, B.y + B.h - h - 3 * u); }
        g.save(); g.globalAlpha *= clamp(alpha, 0, 1);
        if (p.tier === 'perfect' && age < 420) {   // a burst ring and eight sparks
          var kk = age / 420, rr2 = (6 + 16 * easeOut(kk)) * u, cx = x + w / 2, cy = y + h / 2;
          for (var s = 0; s < 8; s++) { var an = s * Math.PI / 4 + 0.39, d2 = rr2 * 1.25 + w * 0.32; dot(g, cx + Math.cos(an) * d2, cy + Math.sin(an) * d2 * 0.55, (s % 2 ? 1 : 1.5) * u * (1 - kk * 0.6), s % 2 ? COL.white : COL.perfect); }
        }
        if (p.tier === 'barely') {   // a sweat drop slides off the word
          var sd = Math.min(age, 500) / 500, sx = x + w + (crisp() ? 1 : 2) * u, sy = y + 1 * u + sd * (crisp() ? 3 : 6) * u;
          g.fillStyle = '#8fd8ff';
          if (crisp()) { var ui = Math.max(1, Math.round(u)); g.fillStyle = COL.ink; g.fillRect(Math.round(sx), Math.round(sy - ui), 3 * ui, 5 * ui); g.fillStyle = '#8fd8ff'; g.fillRect(Math.round(sx + ui), Math.round(sy), ui, ui); g.fillRect(Math.round(sx + ui), Math.round(sy + ui), ui, 2 * ui); g.fillStyle = '#e0f6ff'; g.fillRect(Math.round(sx + ui), Math.round(sy + ui), ui, ui); }
          else { g.beginPath(); g.moveTo(sx, sy); g.quadraticCurveTo(sx + 2.4 * u, sy + 3.6 * u, sx, sy + 4.4 * u); g.quadraticCurveTo(sx - 2.4 * u, sy + 3.6 * u, sx, sy); g.fill(); g.lineWidth = Math.max(1, u * 0.6); g.strokeStyle = COL.ink; g.stroke(); }
        }
        if (p.tier === 'miss' && age < 360) {      // a little grey puff where the beat was
          var pk = age / 360, pcx = x + w / 2, pcy = y + h + 2 * u;
          for (var q = 0; q < 5; q++) { var qa = q / 5 * Math.PI * 2 + 0.5; dot(g, pcx + Math.cos(qa) * (4 + 7 * pk) * u, pcy + Math.sin(qa) * (2 + 3 * pk) * u, (2.2 - 1.6 * pk) * u, 'rgba(170,165,190,' + (0.8 * (1 - pk)).toFixed(3) + ')'); }
        }
        var colNow = age < 60 && p.tier !== 'miss' ? COL.white : col;
        if (p.tier === 'barely' && crisp()) {      // letters teeter one by one
          var cx2 = x, s2 = word;
          for (var ci = 0; ci < s2.length; ci++) { var ch = s2.charAt(ci), cw = tw(ch, su); say(g, ch, cx2, y + Math.round(Math.sin(age / 70 + ci * 0.9) * su * Math.max(0, 1 - age / 700)), su, colNow); cx2 += cw + su; }
        } else if (p.tier === 'barely') {
          var cx3 = x;
          for (var cj = 0; cj < word.length; cj++) { var ch2 = word.charAt(cj), cw2 = tw(ch2, su); say(g, ch2, cx3, y + Math.sin(age / 70 + cj * 0.9) * su * 1.2 * Math.max(0, 1 - age / 700), su, colNow); cx3 += cw2 + su * 0.4; }
        } else say(g, word, x, y, su, colNow);
        g.restore();
        drawn.push({ kind: 'pop', tier: p.tier, x: Math.round(x - u), y: Math.round(y - u), w: Math.round(w + 2 * u), h: Math.round(h + 2 * u), owner: null });
      }
    }

    /* ----- the challenge badge ----- */
    function drawBadge(g, B, u) {
      if (!chal.on || P.badge === 'none' || !B) return;
      var failAge = chal.failed ? t - chal.failT : -1;
      if (results && (failAge < 0 || failAge > 900)) return;
      var label = chal.failed ? 'CHALLENGE FAILED' : 'PERFECT CHALLENGE', w = tw(label, u) + 18 * u, h = 13 * u;
      var x = B.x + (B.w - w) / 2, y = P.badge === 'bottom' ? B.y + B.h - h - 4 * u : B.y + 4 * u;
      var obs = avoidRects(); for (var i = 0; i < obs.length; i++) if (hit({ x: x, y: y, w: w, h: h }, obs[i])) { y = P.badge === 'bottom' ? obs[i].y - h - 2 * u : obs[i].y + obs[i].h + 2 * u; }
      var shake = failAge >= 0 && failAge < 240 ? Math.round(Math.sin(failAge / 18) * 2 * u * (1 - failAge / 240)) : 0;
      g.save(); if (failAge > 600) g.globalAlpha *= clamp(1 - (failAge - 600) / 300, 0, 1);
      box(g, x + shake, y, w, h, u, chal.failed ? 'rgba(70,14,24,0.92)' : COL.plate, chal.failed ? COL.miss : COL.edge);
      // a small heart: whole while the challenge lives, split when it fails
      var hx = x + shake + 7 * u, hy = y + h / 2, hc = chal.failed ? '#6a5a70' : COL.miss;
      dot(g, hx - 1.2 * u, hy - 1 * u, 1.6 * u, hc); dot(g, hx + 1.2 * u, hy - 1 * u, 1.6 * u, hc); dot(g, hx, hy + 1 * u, 1.4 * u, hc);
      if (chal.failed) { g.fillStyle = COL.ink; g.fillRect(Math.round(hx), Math.round(hy - 3 * u), Math.max(1, Math.round(u)), Math.round(6 * u)); }
      say(g, label, x + shake + 13 * u, y + 3 * u, u, chal.failed ? COL.miss : COL.hi);
      g.restore();
      drawn.push({ kind: 'badge', x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h), owner: null });
    }

    /* ----- the results card (timeline from finish(): slide in, counts tick, bars, grade stamp, comment) ----- */
    function wrap(s, maxW, u) {
      var words = String(s).toUpperCase().split(' '), lines = [], cur = '';
      for (var i = 0; i < words.length; i++) { var nx = cur ? cur + ' ' + words[i] : words[i]; if (tw(nx, u) <= maxW || !cur) cur = nx; else { lines.push(cur); cur = words[i]; } }
      if (cur) lines.push(cur); return lines;
    }
    function drawCard(g, B, u, o) {
      if (!results || !B) return;
      var age = t - cardAt; if (age < 0) return;
      var res = results, CR = (o && o.cardRect) || options.cardRect, secs = res.sections.slice(0, 6);
      var W = CR ? CR.w : Math.min(B.w - 12 * u, 232 * u), lh = 11 * u;
      var cLines = wrap('"' + (res.comment || '') + '"', W - 20 * u, u);
      var H = CR ? CR.h : (20 + 30 + 12 + 17) * u + secs.length * lh + cLines.length * 10 * u + 14 * u + (res.challenge ? 10 * u : 0) + (P.hint ? 12 * u : 0);
      var x = CR ? CR.x : P.cardAlign === 'right' ? B.x + B.w - W - 6 * u : P.cardAlign === 'left' ? B.x + 6 * u : B.x + (B.w - W) / 2, y0 = CR ? CR.y : B.y + Math.max(4 * u, (B.h - H) / 2);
      var kin = easeOut(age / 260), y = y0 + (1 - kin) * 18 * u;
      if (crisp()) { x = Math.round(x); y = Math.round(y); }
      g.save(); g.globalAlpha *= kin;
      var inner = null;
      if (SK && typeof SK.frame === 'function') { try { inner = SK.frame(g, { x: x, y: y, w: W, h: H }, { role: 'window', team: 'n' }); } catch (e) { inner = null; } }
      if (!inner) {
        box(g, x, y, W, H, u, COL.plate, crisp() ? null : COL.rim);
        if (crisp()) { var ui = Math.max(1, Math.round(u)); g.fillStyle = COL.rim; g.fillRect(x + 2 * ui, y + 2 * ui, W - 4 * ui, ui); g.fillRect(x + 2 * ui, y + H - 3 * ui, W - 4 * ui, ui); g.fillRect(x + 2 * ui, y + 2 * ui, ui, H - 4 * ui); g.fillRect(x + W - 3 * ui, y + 2 * ui, ui, H - 4 * ui); }
        else { g.save(); g.globalAlpha *= 0.35; box(g, x + 3 * u, y + 3 * u, W - 6 * u, H - 6 * u, u, 'rgba(0,0,0,0)', COL.rim); g.restore(); }
        g.fillStyle = 'rgba(255,255,255,0.06)'; g.fillRect(Math.round(x + 4 * u), Math.round(y + 4 * u), Math.round(W - 8 * u), Math.round(14 * u));
      }
      drawn.push({ kind: 'card', x: Math.round(x), y: Math.round(y), w: Math.round(W), h: Math.round(H), owner: null });
      var main = tok('text.main', COL.white), dim = tok('text.dim', COL.dim);
      var px = x + 10 * u, cy = y + 7 * u;
      say(g, P.title, px, cy, u, dim);
      // the skill star (top right): an outline until earned
      var sx = x + W - 12 * u, sy = cy + 3.5 * u, sk = age - 300;
      if (res.star && res.star.set) {
        g.save();
        if (res.star.earned && sk > 0) { var sp = 1 + 0.6 * (1 - easeOutBack(sk / 220)); starShape(g, sx, sy, 5 * u * sp, COL.star, COL.ink, Math.max(1, u)); say(g, 'SKILL STAR', sx - 8 * u, cy, u, COL.star, 'right'); }
        else starShape(g, sx, sy, 5 * u, null, '#5a5480', Math.max(1, u));
        g.restore();
      }
      cy += 12 * u;
      // tier counts tick up 250..850 ms
      var tick = clamp((age - 250) / 600, 0, 1), colW = (W - 20 * u) / 4;
      for (var i = 0; i < 4; i++) {
        var tr = TIERS[i], n = Math.round(res.counts[tr] * tick), cx = px + i * colW;
        dot(g, cx + 2 * u, cy + 3.5 * u, 2 * u, COL[tr]);
        say(g, String(n), cx + 7 * u, cy, u, main);
        say(g, WORD[tr], cx, cy + 9 * u, Math.max(crisp() ? 1 : 0.6, crisp() ? Math.max(1, Math.round(u * 0.5)) : u * 0.6), COL[tr]);
      }
      cy += 22 * u;
      // the sections: one bar each, the worst marked
      for (var si = 0; si < secs.length; si++) {
        var s = secs[si], k = clamp((age - 850 - si * 80) / 300, 0, 1), barX = px + 70 * u, barW = W - 20 * u - 70 * u - 14 * u;
        var nm = s.name; while (tw(nm, u) > 66 * u && nm.length > 3) nm = nm.slice(0, -1);
        var isW = s.index === res.worstIndex;
        say(g, nm, px, cy, u, isW ? COL.retry : dim);
        g.fillStyle = 'rgba(255,255,255,0.08)'; g.fillRect(Math.round(barX), Math.round(cy + 2 * u), Math.round(barW), Math.round(3 * u));
        var bc = s.score >= 0.85 ? COL.perfect : s.score >= 0.6 ? COL.good : COL.barely;
        g.fillStyle = bc; g.fillRect(Math.round(barX), Math.round(cy + 2 * u), Math.round(barW * s.score * k), Math.round(3 * u));
        if (isW && k >= 1) { g.fillStyle = COL.retry; g.beginPath(); g.moveTo(barX + barW + 4 * u, cy + 3.5 * u); g.lineTo(barX + barW + 10 * u, cy); g.lineTo(barX + barW + 10 * u, cy + 7 * u); g.closePath(); g.fill(); }
        cy += lh;
      }
      cy += 4 * u;
      // the grade stamp lands at 1400 ms
      var st = age - 1300, gcol = COL[res.grade] || (res.grade === res.label ? main : COL.ok);
      if (st > 0) {
        var gu = crisp() ? Math.max(1, Math.round(u * 2 * (1 + 0.8 * (1 - easeOutBack(st / 200))))) : u * 2 * (1 + 0.8 * (1 - easeOutBack(st / 200)));
        var shake = st < 160 ? Math.sin(st / 16) * 1.5 * u * (1 - st / 160) : 0;
        say(g, res.label, x + W / 2 + shake, cy + 7 * u - 3.5 * gu, gu, st < 70 ? COL.white : gcol, 'center');
      }
      cy += 22 * u;
      if (st > 160) say(g, 'SCORE ' + Math.round(res.score * 100) + '%', x + W / 2, cy - 2 * u, u, dim, 'center', clamp((st - 160) / 200, 0, 1));
      cy += 11 * u;
      // the comment types out from 1700 ms
      var shown = Math.floor(Math.max(0, age - 1700) / 22);
      for (var li = 0; li < cLines.length; li++) { var L = cLines[li].slice(0, Math.max(0, shown)); shown -= cLines[li].length; if (L) say(g, L, x + W / 2 - tw(cLines[li], u) / 2, cy, u, main); cy += 10 * u; }
      if (res.challenge) { if (age > 1700) say(g, res.challenge === 'failed' ? 'PERFECT CHALLENGE FAILED' : 'PERFECT CHALLENGE CLEARED', x + W / 2, cy + 2 * u, u, res.challenge === 'failed' ? COL.miss : COL.perfect, 'center'); cy += 10 * u; }
      if (P.hint && age > 1900) say(g, P.hint, x + W / 2, cy + 4 * u, u, dim, 'center', 0.6 + 0.4 * Math.abs(Math.sin(age / 400)));
      g.restore();
    }

    function draw(g, o) {
      drawn = [];
      try {
        var B = bounds(o) || (g && g.canvas ? { x: 0, y: 0, w: g.canvas.width, h: g.canvas.height } : null); lastBounds = B;
        var u = unitOf(B || { w: 256, h: 224 });
        g.save(); g.imageSmoothingEnabled = !crisp();
        drawPops(g, B, (o && o.popScale) || popU().u);
        drawBadge(g, B, u);
        drawCard(g, B, (o && o.cardScale) || u, o);
        g.restore();
      } catch (e) { warn(e); }
      return drawn.slice();
    }

    function stateOf() {
      try {
        var sc = evaluate(evs, R, { challengeFailed: chal.failed });
        return { t: Math.round(t), events: evs.length, counts: sc.counts, score: sc.score, grade: sc.grade, section: sectionName, worst: sc.worst,
          challenge: { on: chal.on, failed: chal.failed, at: chal.at }, star: { set: !!star.spec, earned: star.earned, gone: star.gone },
          pops: pops.filter(function (p) { return t - p.t <= LIFE[p.tier]; }).map(function (p) { return { tier: p.tier, age: Math.round(t - p.t), unpressed: p.unpressed }; }),
          card: results ? { open: true, age: Math.round(t - cardAt), grade: results.grade, comment: results.comment } : null, sounds: S.sounds, errors: S.errors };
      } catch (e) { warn(e); return null; }
    }

    listen();
    function safe(f, d) { return function () { try { return f.apply(null, arguments); } catch (e) { warn(e); return d; } }; }
    return {
      version: VERSION,
      rate: rate, miss: miss, section: safe(section, null), update: update, draw: draw, finish: finish,
      results: function () { return results ? copy(results) : null; }, events: function () { return copy(evs); },
      reset: safe(reset), close: safe(function () { results = null; cardAt = -1; }), cardOpen: function () { return !!results; },
      challenge: function () { return { on: chal.on, failed: chal.failed, at: chal.at }; },
      setParams: safe(setParams, null), params: function () { return Object.assign({}, P); }, rules: function () { return copy(R); },
      tierOf: function (r) { return tierOf(r, goodMs(), R); },
      mute: safe(function (on) { setParams({ mute: on == null ? !P.mute : !!on }); return P.mute; }, false),
      volume: safe(function (v) { return setParams({ volume: v }).volume; }, 0),
      unlock: safe(function () { return !!ensure(true); }, false),
      state: stateOf, lastDrawn: function () { return drawn.slice(); }, soundLog: function () { return copy(soundLog); },
      stats: function () { return Object.assign({ context: ctx ? ctx.state : null }, S); },
      destroy: function () { stopListening(); try { if (own && ctx && ctx.close) ctx.close(); } catch (e) { } ctx = null; master = null; }
    };
  }

  /* ---------------- offline render (checks): a fixed input script through F-04 + this module ----------------
   * render({bpm, ms, presses: [{at: clockMs}], rules, sampleRate, clicks: true}) -> Promise<{rate, left, events, beats}>
   * Needs GameDNA_BeatJudge (F-04). Drives offline instances on a 60 Hz game clock, presses at the scripted clock times,
   * then plays every scheduled rating voice (at its target time) and, with clicks, F-04's own click track. */
  function render(spec) {
    spec = spec || {};
    var OAC = root.OfflineAudioContext || root.webkitOfflineAudioContext, BJ = root.GameDNA_BeatJudge;
    if (!OAC || !BJ) return Promise.resolve({ error: 'needs OfflineAudioContext and GameDNA_BeatJudge' });
    try {
      var sr = spec.sampleRate || 48000, ms = num(spec.ms, 8000), bpm = num(spec.bpm, 120);
      var judge = BJ.create({ offline: true, params: { bpm: bpm, perfect: num(spec.perfect, 45), good: num(spec.good, 100) } });
      var grade = create({ offline: true, judge: judge, rules: spec.rules });
      var presses = (spec.presses || []).slice().sort(function (a, b) { return a.at - b.at; }), pi = 0, cl = 0, step = 1000 / 60, out = [];
      while (cl < ms) {
        judge.update(step); grade.update(step); cl += step;
        while (pi < presses.length && presses[pi].at <= cl) {
          var pr = presses[pi++], r = judge.press({ clock: pr.at }), ev = grade.rate(r);
          if (ev) out.push({ press: pr.at, beat: ev.beat ? ev.beat.t : null, bar: ev.beat ? ev.beat.bar : null, n: ev.beat ? ev.beat.beat : null, tier: ev.tier, delta: ev.delta, target: ev.sound ? ev.sound.target : null });
        }
      }
      var oc = new OAC(1, Math.ceil(ms / 1000 * sr), sr), bus = oc.createGain(); bus.gain.value = 0.8; bus.connect(oc.destination);
      out.forEach(function (e) { if (e.target != null) voice(oc, bus, e.target / 1000, e.tier); });
      var beatsL = judge.beats(0, ms);
      return oc.startRendering().then(function (buf) {
        var left = buf.getChannelData(0);
        if (spec.clicks === false) return { rate: sr, left: left, events: out, beats: beatsL };
        return BJ.render({ bpm: bpm, ms: ms, sampleRate: sr, volume: 0.35 }).then(function (cb) {
          var mix = new Float32Array(left.length);
          for (var i = 0; i < left.length; i++) mix[i] = left[i] + (cb && cb.left && i < cb.left.length ? cb.left[i] : 0);
          return { rate: sr, left: mix, voices: left, events: out, beats: beatsL };
        });
      });
    } catch (e) { return Promise.resolve({ error: String(e && e.stack || e) }); }
  }

  root.GameDNA_RhythmGrade = { version: VERSION, create: create, render: render, rules: function () { return copy(RULES); }, normRules: normRules, checkRules: checkRules, tierOf: tierOf, evaluate: evaluate, voice: voice };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.GameDNA_RhythmGrade;
})(typeof window !== 'undefined' ? window : this);
