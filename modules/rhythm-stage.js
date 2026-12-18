/* GameDNA F-06 rhythm-stage: a one-button call-and-response rhythm stage (module v1.0.0; plain script, one global)
 *
 *   const beat  = GameDNA_BeatJudge.create({ music, params: { perfect: 45, good: 100 } });   // F-04 (required)
 *   const stage = GameDNA_RhythmStage.create({ beat, music, chart, cues, params, onEvent });
 *   stage.start();                           // the song starts on the next downbeat of the beat grid (a count-in bar first)
 *   beat.update(dt); stage.update(dt);       // the fixed step of every scene (the stage reads the F-04 clock)
 *   stage.press(keydownEvent);               // the action key (judged at the event time through F-04)
 *   stage.release(keyupEvent);               // the same key going up (only matters during a hold cue)
 *   stage.drawRail(ctx, {x, y, w, h});       // the call / answer rail (HUD); stage.actors() = poses for your characters
 *
 * An NPC "calls" a pattern in one bar; the player answers it `echo` beats later (one bar by default). Charts are plain
 * data: sections of phrases written as "cue@position" tokens (positions 1..4, 1& = the off-beat, swung in a swing
 * section, 1t2 / 1t3 = triplet thirds, 1e / 1a = sixteenths). Cue types are data too (hits as beat offsets, an
 * optional hold). Every press is judged by F-04 (event time, latency and calibration offset), then rated against the
 * chart note with F-04's own windows. Sounds are scheduled on the beat in AudioContext time, never at the key press.
 * Deterministic: everything derives from the F-04 clock, so ?t= fast-forward and autoplay give the same stills.
 * ASCII only. Never throws from update / draw / press.
 */
(function (root) {
  'use strict';
  var VERSION = '1.0.0';
  var DEFAULTS = {
    echo: null,          // beats between a call and its answer (null = one bar)
    lead: 1,             // beats: the caller's visual tell (hammer raised) before each called cue
    minGap: 150,         // ms: the closest two required player actions may be (checker)
    countIn: 1,          // bars of count-in before the first section
    outro: 1,            // bars after the last answer before the results
    perfect: null,       // ms half-windows; null = F-04's params
    good: null,
    valuePerfect: 1, valueGood: 0.7, strayCost: 0.2,
    strike: 0.32,        // beats a strike pose is held
    react: 1.25,         // beats the caller reacts after a phrase is answered
    lookahead: 240,      // ms of call sounds scheduled ahead on the audio clock
    volume: 0.8, mute: false,
    auto: false          // false | true ('perfect') | 'perfect' | 'random' | 'beat1' | 'late'
  };
  var GRADES = [
    { id: 'superb', name: 'Superb!', min: 0.85 },
    { id: 'ok', name: 'OK', min: 0.6 },
    { id: 'try', name: 'Try again', min: 0 }
  ];
  // cue types: hits = beat offsets from the cue's position (0.5 is swung to 2/3 in a swing section); hold = the first hit
  // is a press held for `hold` beats and released on the beat (a second action); sound = voice of each hit
  var CUES = {
    tap: { name: 'Tap', hits: [0], sound: 'clang', color: '#ffb347' },
    double: { name: 'Double', hits: [0, 0.5], sound: 'clang', color: '#ffd36a' },
    triplet: { name: 'Triplet', hits: [0, 1 / 3, 2 / 3], sound: 'tink', color: '#8fe3ff' },
    heavy: { name: 'Heavy blow', hits: [0], hold: 2, sound: 'heavy', color: '#ff6a3d' }
  };
  var CHART = {
    id: 'warm-up', name: 'Warm-up', bpm: 100, beatsPerBar: 4,
    sections: [
      { id: 'taps', name: 'Taps', tip: 'Copy her taps one bar later, on the same beats.', phrases: ['tap@1 tap@3', 'tap@1 tap@2 tap@3', 'tap@2 tap@4', 'tap@1 tap@2 tap@3 tap@4'] },
      { id: 'mixed', name: 'Doubles and holds', tip: 'Doubles are two quick blows; hold the heavy blow through her glow.', phrases: ['double@1 tap@3', 'heavy@1 tap@4', 'tap@1 double@3', 'triplet@1 tap@3'] }
    ]
  };

  function num(v, d) { return v == null || v === '' || !isFinite(+v) ? d : +v; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function AudioCtor() { return root.AudioContext || root.webkitAudioContext || null; }
  function OfflineCtor() { return root.OfflineAudioContext || root.webkitOfflineAudioContext || null; }
  function judgeMod() { return root.GameDNA_BeatJudge || null; }
  function rateDelta(d, P) {
    var J = judgeMod();
    if (J && typeof J.rateDelta === 'function') return J.rateDelta(d, { perfect: P.perfect, good: P.good });
    var a = Math.abs(d); return a <= P.perfect ? 'perfect' : a <= P.good ? 'good' : 'miss';
  }
  function params(p, base) {
    var P = Object.assign({}, base || DEFAULTS); p = p || {};
    for (var k in p) if (p[k] !== undefined) P[k] = p[k];
    ['lead', 'minGap', 'countIn', 'outro', 'valuePerfect', 'valueGood', 'strayCost', 'strike', 'react', 'lookahead', 'volume'].forEach(function (k) { P[k] = num(P[k], DEFAULTS[k]); });
    P.echo = P.echo == null || P.echo === '' ? null : num(P.echo, null);
    P.perfect = P.perfect == null || P.perfect === '' ? null : num(P.perfect, null);
    P.good = P.good == null || P.good === '' ? null : num(P.good, null);
    P.mute = P.mute === true || P.mute === 'true' || P.mute === 'on';
    return P;
  }
  function mergeCues(extra) {
    var out = {}, k;
    for (k in CUES) out[k] = Object.assign({}, CUES[k], { hits: CUES[k].hits.slice() });
    for (k in (extra || {})) if (extra[k] && Array.isArray(extra[k].hits)) out[k] = Object.assign({ name: k, sound: 'clang', color: '#ffb347' }, extra[k], { hits: extra[k].hits.map(Number) });
    return out;
  }

  /* ---------------- the chart: data -> a timeline in beats from the song start ---------------- */
  // position token: 2, 2& (half; 2/3 when swung), 2t2 / 2t3 (triplet thirds), 2e / 2a (sixteenths)
  function parsePos(s, swing) {
    var m = /^(\d+)(&|t2|t3|e|a)?$/.exec(String(s).trim()); if (!m) return null;
    var b = +m[1] - 1, f = m[2] === '&' ? (swing ? 2 / 3 : 0.5) : m[2] === 't2' ? 1 / 3 : m[2] === 't3' ? 2 / 3 : m[2] === 'e' ? 0.25 : m[2] === 'a' ? 0.75 : 0;
    return b + f;
  }
  function swingOff(h, swing) { return swing && Math.abs(h - 0.5) < 1e-6 ? 2 / 3 : h; }
  function parsePhrase(ph) {
    if (Array.isArray(ph)) return ph.map(function (x) { return typeof x === 'string' ? x : (x.cue + '@' + x.at); });
    return String(ph || '').split(/[\s,]+/).filter(Boolean);
  }
  function compile(chart, cues, P) {
    chart = chart || CHART; cues = cues || CUES; P = P || params({});
    var bpb = Math.max(2, Math.round(num(chart.beatsPerBar, 4))), echo = P.echo == null ? num(chart.echo, bpb) : P.echo;
    var countIn = Math.max(0, Math.round(num(chart.countIn, P.countIn))), outro = Math.max(0, Math.round(num(chart.outro, P.outro)));
    var out = { bpb: bpb, echo: echo, countIn: countIn, bpm: num(chart.bpm, 100), sections: [], events: [], groups: [], phrases: [], problems: [], endB: 0 };
    var bar = countIn, gi = 0, ei = 0, phIdx = 0;
    (chart.sections || []).forEach(function (sec, si) {
      var swing = !!sec.swing, b0 = bar * bpb, secEcho = num(sec.echo, echo), phraseBars = Math.max(2, Math.round(num(sec.phraseBars, 2)));
      (sec.phrases || []).forEach(function (ph, pi) {
        var callB = bar * bpb, toks = parsePhrase(ph), callGroups = [];
        toks.forEach(function (tok, ti) {
          var m = /^([A-Za-z][\w-]*)@(.+)$/.exec(tok);
          if (!m) { out.problems.push({ kind: 'parse', where: sec.id + ' phrase ' + (pi + 1), what: 'bad token "' + tok + '"' }); return; }
          var cue = cues[m[1]], pos = parsePos(m[2], swing);
          if (!cue) { out.problems.push({ kind: 'parse', where: sec.id + ' phrase ' + (pi + 1), what: 'unknown cue "' + m[1] + '"' }); return; }
          if (pos == null || pos >= bpb) { out.problems.push({ kind: 'parse', where: sec.id + ' phrase ' + (pi + 1), what: 'bad position "' + m[2] + '"' }); return; }
          ['call', 'answer'].forEach(function (role) {
            var shift = role === 'call' ? 0 : secEcho, base = callB + pos + shift;
            var g = { id: 'g' + (gi++), sec: si, ph: phIdx, role: role, cue: m[1], b0: base, b1: base, events: [] };
            cue.hits.forEach(function (h, hi) {
              var b = base + swingOff(+h, swing);
              var ev = { id: 'e' + (ei++), g: g.id, sec: si, ph: phIdx, role: role, kind: 'press', cue: m[1], hit: hi, b: b };
              g.events.push(ev); out.events.push(ev);
              if (hi === 0 && cue.hold) {
                var rel = { id: 'e' + (ei++), g: g.id, sec: si, ph: phIdx, role: role, kind: 'release', cue: m[1], hit: hi, b: b + num(cue.hold, 2), of: ev.id };
                ev.rel = rel.id; g.events.push(rel); out.events.push(rel);
              }
            });
            g.b0 = Math.min.apply(null, g.events.map(function (e) { return e.b; }));
            g.b1 = Math.max.apply(null, g.events.map(function (e) { return e.b; }));
            if (role === 'call') callGroups.push(g); else g.callOf = callGroups[callGroups.length - 1] ? callGroups[callGroups.length - 1].id : null;
            out.groups.push(g);
          });
        });
        out.phrases.push({ ph: phIdx, sec: si, callB: callB, answerB: callB + secEcho, endB: callB + phraseBars * bpb });
        phIdx++; bar += phraseBars;
      });
      out.sections.push({ i: si, id: String(sec.id || 'section' + si), name: String(sec.name || sec.id || 'Section'), tip: String(sec.tip || ''), swing: swing, b0: b0, b1: bar * bpb });
    });
    out.endB = (bar + outro) * bpb;
    out.events.sort(function (a, b) { return a.b - b.b || (a.role === 'call' ? -1 : 1); });
    // tells: a called cue's tell is the caller raising the hammer `lead` beats before its first hit; an answer's tell is
    // the call itself (the matching call hit, `echo` beats before)
    out.groups.forEach(function (g) {
      if (g.role === 'call') g.tellB = g.b0 - P.lead;
      else { var cg = null; for (var i = 0; i < out.groups.length; i++) if (out.groups[i].role === 'call' && out.groups[i].ph === g.ph && Math.abs(out.groups[i].b0 + secEchoOf(out, g) - g.b0) < 1e-6) { cg = out.groups[i]; break; } g.tellB = cg ? cg.b0 : g.b0; g.callOf = cg ? cg.id : null; }
    });
    return out;
  }
  function secEchoOf(T, g) { var ph = T.phrases[g.ph]; return ph ? ph.answerB - ph.callB : T.echo; }

  /* ---------------- the checker (headless: node or browser) ---------------- */
  function check(chart, cues, p) {
    var P = params(p || {}), C = mergeCues(cues), T = compile(chart, C, P), probs = T.problems.slice();
    var ms = 60000 / T.bpm, ans = T.events.filter(function (e) { return e.role === 'answer'; }), calls = T.events.filter(function (e) { return e.role === 'call'; });
    var minGapMs = Infinity, minTell = Infinity, minCallTell = Infinity;
    for (var i = 1; i < ans.length; i++) {
      var gap = (ans[i].b - ans[i - 1].b) * ms; minGapMs = Math.min(minGapMs, gap);
      if (gap < P.minGap - 1e-6) probs.push({ kind: 'gap', where: where(T, ans[i]), what: 'two player actions ' + Math.round(gap) + ' ms apart (minimum ' + P.minGap + ')' });
    }
    T.groups.forEach(function (g) {
      if (g.role === 'answer') {
        var lead = g.b0 - g.tellB; minTell = Math.min(minTell, lead);
        if (!g.callOf) probs.push({ kind: 'tell', where: where(T, g), what: 'answer with no matching call' });
        else if (lead < 1 - 1e-6) probs.push({ kind: 'tell', where: where(T, g), what: 'answer tell only ' + lead.toFixed(2) + ' beats ahead (minimum 1)' });
      } else {
        var cl = g.b0 - g.tellB; minCallTell = Math.min(minCallTell, cl);
        if (cl < 1 - 1e-6) probs.push({ kind: 'tell', where: where(T, g), what: 'call tell only ' + cl.toFixed(2) + ' beats ahead (minimum 1)' });
        // the caller must be free when the tell starts (not still striking the previous cue)
        var prev = calls.filter(function (e) { return e.b < g.b0 - 1e-6; }).pop();
        if (prev && g.tellB < prev.b - 1e-6) probs.push({ kind: 'tell', where: where(T, g), what: 'call tell starts ' + (prev.b - g.tellB).toFixed(2) + ' beats before the caller finished the previous cue' });
      }
    });
    // overlapping cues: a call event close to an answer event, or the call and answer windows of different phrases crossing
    calls.forEach(function (c) { ans.forEach(function (a) { if (Math.abs(c.b - a.b) * ms < P.minGap - 1e-6) probs.push({ kind: 'overlap', where: where(T, c), what: 'call and answer actions ' + Math.round(Math.abs(c.b - a.b) * ms) + ' ms apart' }); }); });
    T.phrases.forEach(function (ph) {
      var A = ans.filter(function (e) { return e.ph === ph.ph; }); if (!A.length) return;
      var a0 = A[0].b, a1 = A[A.length - 1].b;
      calls.forEach(function (c) { if (c.ph !== ph.ph && c.b > a0 - 1e-6 && c.b < a1 + 1e-6) probs.push({ kind: 'overlap', where: where(T, c), what: 'a call inside the answer of phrase ' + (ph.ph + 1) }); });
      var K = calls.filter(function (e) { return e.ph === ph.ph; });
      if (K.length && K[K.length - 1].b > a0 - 1e-6) probs.push({ kind: 'overlap', where: 'phrase ' + (ph.ph + 1), what: 'the answer starts before the call ends' });
    });
    var seen = {};
    probs = probs.filter(function (p) { var k = p.kind + '|' + p.where + '|' + p.what; if (seen[k]) return false; seen[k] = 1; return true; });
    return { ok: probs.length === 0, problems: probs, stats: { sections: T.sections.length, phrases: T.phrases.length, answers: ans.length, calls: calls.length, minGapMs: Math.round(minGapMs), minAnswerTellBeats: +minTell.toFixed(3), minCallTellBeats: +minCallTell.toFixed(3), seconds: +(T.endB * ms / 1000).toFixed(2), cues: Object.keys(C).filter(function (k) { return T.events.some(function (e) { return e.cue === k; }); }) } };
  }
  function where(T, x) { var s = T.sections[x.sec]; var ph = T.phrases[x.ph]; return (s ? s.id : '?') + ' phrase ' + (ph ? (ph.ph + 1) : '?') + ' beat ' + (x.b != null ? x.b : x.b0).toFixed(2); }

  /* ---------------- grades ---------------- */
  function grade(stats, grades, P) {
    P = P || params({}); grades = (grades || GRADES).slice().sort(function (a, b) { return b.min - a.min; });
    var n = stats.n || 0, v = stats.perfect * P.valuePerfect + stats.good * P.valueGood - stats.strays * P.strayCost;
    var score = n ? clamp(v / n, 0, 1) : 0, g = grades[grades.length - 1];
    for (var i = 0; i < grades.length; i++) if (score >= grades[i].min - 1e-9) { g = grades[i]; break; }
    return { score: Math.round(score * 1000) / 1000, grade: g.id, name: g.name, rank: grades.indexOf(g), of: grades.length };
  }

  /* ---------------- sound: voices scheduled on the audio clock ---------------- */
  function noiseBuf(ctx) {
    if (ctx.__rsNoise) return ctx.__rsNoise;
    var n = Math.floor(ctx.sampleRate * 0.5), b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0), s = 22222;
    for (var i = 0; i < n; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; d[i] = (s / 0x3fffffff) - 1; }
    try { ctx.__rsNoise = b; } catch (e) { }
    return b;
  }
  function env(ctx, g, at, peak, a, d) { g.gain.setValueAtTime(0.0001, at); g.gain.linearRampToValueAtTime(peak, at + a); g.gain.exponentialRampToValueAtTime(0.0001, at + a + d); }
  function osc(ctx, out, type, f, at, peak, a, d, f2) {
    var o = ctx.createOscillator(), g = ctx.createGain(); o.type = type; o.frequency.setValueAtTime(f, at);
    if (f2) o.frequency.exponentialRampToValueAtTime(f2, at + a + d);
    env(ctx, g, at, peak, a, d); o.connect(g); g.connect(out); o.start(at); o.stop(at + a + d + 0.05);
  }
  function noise(ctx, out, at, peak, d, type, f, q, f2) {
    var s = ctx.createBufferSource(), fl = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noiseBuf(ctx); s.loop = true; fl.type = type; fl.frequency.setValueAtTime(f, at); if (q) fl.Q.value = q;
    if (f2) fl.frequency.exponentialRampToValueAtTime(f2, at + d);
    env(ctx, g, at, peak, 0.003, d); s.connect(fl); fl.connect(g); g.connect(out); s.start(at); s.stop(at + d + 0.05);
  }
  // an anvil strike: inharmonic partials with fast decay + a bright transient
  function clang(ctx, out, at, f, peak, dur) {
    [[1, 1, 1], [2.76, 0.5, 0.55], [5.4, 0.3, 0.3], [8.93, 0.16, 0.16]].forEach(function (p) { osc(ctx, out, 'sine', f * p[0], at, peak * p[1], 0.002, dur * p[2]); });
    noise(ctx, out, at, peak * 0.7, 0.035, 'highpass', 2400);
  }
  var VOICES = {
    clang: function (ctx, out, at, o) { clang(ctx, out, at, o.role === 'call' ? 392 : 523.25, 0.32, 0.9); },
    tink: function (ctx, out, at, o) { clang(ctx, out, at, o.role === 'call' ? 587.3 : 698.5, 0.24, 0.45); },
    heavy: function (ctx, out, at, o) {
      if (o.kind === 'press') { noise(ctx, out, at, 0.16, Math.max(0.3, o.holdSec || 0.9), 'bandpass', 260, 3, 1400); osc(ctx, out, 'triangle', 110, at, 0.08, 0.05, Math.max(0.3, o.holdSec || 0.9), 220); return; }
      clang(ctx, out, at, o.role === 'call' ? 261.6 : 329.6, 0.4, 1.3); osc(ctx, out, 'sine', 95, at, 0.45, 0.003, 0.28, 42);
    },
    chime: function (ctx, out, at) { osc(ctx, out, 'sine', 1568, at, 0.07, 0.004, 0.3); osc(ctx, out, 'sine', 2093, at + 0.05, 0.05, 0.004, 0.3); },
    fizzle: function (ctx, out, at) { osc(ctx, out, 'triangle', 330, at, 0.2, 0.01, 0.36, 105); noise(ctx, out, at, 0.08, 0.25, 'lowpass', 900); },
    swish: function (ctx, out, at) { noise(ctx, out, at, 0.06, 0.08, 'bandpass', 3200, 1.2); },
    tick: function (ctx, out, at, o) { osc(ctx, out, 'sine', o.down ? 1175 : 880, at, 0.16, 0.002, 0.07); }
  };
  function voice(name, cue) { return typeof name === 'function' ? name : VOICES[name] || (cue && VOICES[cue.sound]) || VOICES.clang; }
  // the one decision both live play and the offline render use: an answered hit sounds on its beat (an early press waits
  // for the beat; a late press sounds at the press, the beat already passed)
  function answerSoundAt(noteT, pressT, P) { return P && P._mutant === 'soundAtPress' ? pressT : Math.max(noteT, pressT); }

  /* ---------------- the instance ---------------- */
  function create(options) {
    options = options || {};
    var P = params(options.params || {}), CUE = mergeCues(options.cues), chart = options.chart ? clone(options.chart) : clone(CHART);
    var grades = (options.grades || GRADES).slice();
    var music = options.music && typeof options.music.state === 'function' ? options.music : null;
    var beat = options.beat && typeof options.beat.update === 'function' ? options.beat : null, ownBeat = false;
    var onEvent = typeof options.onEvent === 'function' ? options.onEvent : null;
    var E = { errors: 0, presses: 0, releases: 0, strays: 0, scheduled: 0, calls: 0, judgedByF04: 0, autoPresses: 0 };
    function warn(e) { E.errors++; if (E.errors < 4 && root.console) { try { console.warn('GameDNA_RhythmStage: ' + (e && e.message || e)); } catch (x) { } } }
    if (!beat && judgeMod()) {
      try { beat = judgeMod().create({ music: music, params: { bpm: num(chart.bpm, 100), click: music ? 'auto' : 'off' } }); ownBeat = true; } catch (e) { warn(e); }
    }
    var T = null, S = null, ownClock = 0;
    function win() { var bp = beat && beat.params ? beat.params() : {}; return { perfect: P.perfect != null ? P.perfect : num(bp.perfect, 45), good: P.good != null ? P.good : num(bp.good, 100) }; }
    function clockNow() { if (beat) { try { var c = beat.clock(); if (isFinite(c)) return c; } catch (e) { warn(e); } } return ownClock; }
    function emit(ev) { ev.t = Math.round(ev.t != null ? ev.t : clockNow()); if (onEvent) { try { onEvent(ev); } catch (e) { warn(e); } } S && S.log.push(ev); if (S && S.log.length > 64) S.log.shift(); }

    function rebuild() { T = compile(chart, CUE, P); }
    rebuild();
    function fresh() {
      return { phase: 'idle', T0: 0, ms: 60000 / T.bpm, prev: -Infinity, notes: [], calls: [], res: {}, sched: {}, hold: null, act: null, miss: null,
        pops: [], log: [], stats: null, result: null, auto: null, ai: 0, secSeen: -1, countSeen: -1, callSeen: {}, react: null, started: 0 };
    }
    S = fresh();
    function tOf(b) { return S.T0 + b * S.ms; }
    function bOf(t) { return (t - S.T0) / S.ms; }

    function start(o) {
      try {
        o = o || {}; rebuild();
        var c = clockNow(), keep = { auto: S.auto };
        S = fresh(); S.auto = keep.auto;
        var t0 = null, ms = 60000 / T.bpm;
        if (beat && typeof beat.beats === 'function') {
          var L = beat.beats(c - 1, c + 12000) || [];
          for (var i = 0; i < L.length; i++) if (L[i].down && L[i].t >= c - 1) { t0 = L[i].t; ms = L[i].ms || (L[i + 1] ? L[i + 1].t - L[i].t : ms); break; }
          if (t0 == null && L.length) { t0 = L[0].t; ms = L[0].ms || ms; }
        }
        if (o.at != null && isFinite(o.at)) t0 = +o.at;
        S.T0 = t0 == null ? c : t0; S.ms = ms; S.prev = c; S.phase = 'count'; S.started = c;
        S.notes = T.events.filter(function (e) { return e.role === 'answer'; }).map(function (e) { return { id: e.id, ev: e, t: tOf(e.b), kind: e.kind, cue: e.cue, sec: e.sec, ph: e.ph, g: e.g, res: null }; });
        S.calls = T.events.filter(function (e) { return e.role === 'call'; }).map(function (e) { return { id: e.id, ev: e, t: tOf(e.b), kind: e.kind, cue: e.cue, sec: e.sec, ph: e.ph, g: e.g }; });
        S.stats = T.sections.map(function (s) { return { id: s.id, name: s.name, n: 0, perfect: 0, good: 0, miss: 0, strays: 0 }; });
        S.notes.forEach(function (n) { S.stats[n.sec].n++; });
        if (P.auto) setAuto(P.auto);
        emit({ kind: 'start', chart: chart.id, t0: Math.round(S.T0), beatMs: Math.round(S.ms * 100) / 100, notes: S.notes.length, sections: T.sections.map(function (s) { return s.id; }) });
        return { t0: S.T0, beatMs: S.ms };
      } catch (e) { warn(e); return null; }
    }
    function stop() { S = fresh(); }

    /* ----- autoplay: a script of presses on the clock, played through the same press() path ----- */
    function setAuto(mode, o) {
      o = o || {};
      if (!mode) { S.auto = null; return false; }
      if (mode === true) mode = 'perfect';
      var script = [], seed = Math.max(1, Math.floor(num(o.seed, 7))) >>> 0;
      function rnd() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }
      var c = clockNow();
      if (S.phase === 'idle') { S.auto = { mode: mode, script: [], ai: 0, opts: o }; return mode; }
      if (mode === 'perfect' || mode === 'late') {
        var off = mode === 'late' ? num(o.late, 70) : 0;
        S.notes.forEach(function (n) {
          if (n.kind === 'press') { script.push({ t: n.t + off, up: false, note: n }); var rel = n.ev.rel ? null : 1; if (rel) script.push({ t: n.t + off + Math.min(80, S.ms * 0.2), up: true }); }
          else script.push({ t: n.t + off, up: true, note: n });
        });
      } else if (mode === 'random') {
        var rate = num(o.rate, 3), t = tOf(T.countIn * T.bpb);
        while (t < tOf(T.endB)) { t += -Math.log(1 - rnd()) * 1000 / rate; script.push({ t: t, up: false }); script.push({ t: t + 70, up: true }); }
      } else if (mode === 'beat1') {
        for (var b = T.countIn * T.bpb; b < T.endB; b += T.bpb) { script.push({ t: tOf(b), up: false }); script.push({ t: tOf(b) + 80, up: true }); }
      }
      script.sort(function (a, b) { return a.t - b.t || (a.up ? 1 : -1); });
      var ai = 0; while (ai < script.length && script[ai].t <= c) ai++;
      S.auto = { mode: mode, script: script, ai: ai, opts: o };
      return mode;
    }
    function comp() { try { var st = beat && beat.state ? beat.state() : null; return st ? num(st.latency, 0) + num(st.offset, 0) : 0; } catch (e) { return 0; } }
    function runAuto(c) {
      var A = S.auto; if (!A || !A.script) return;
      var k = null;
      while (A.ai < A.script.length && A.script[A.ai].t <= c + 1e-6) {
        var it = A.script[A.ai++]; if (k == null) k = comp();
        E.autoPresses++;
        if (it.up) release({ clock: it.t + k, auto: true, item: it }); else press({ clock: it.t + k, auto: true, item: it });
      }
    }

    /* ----- judging ----- */
    function judged(ev) {
      // F-04 maps the event to the beat clock (timeStamp, output latency, calibration offset); its own per-beat rating is
      // ignored here: the stage rates against the chart note with the same windows
      if (beat && typeof beat.press === 'function') {
        var r = beat.press(ev || {});
        if (r && r.calibrating) return null;
        if (r && isFinite(r.judged)) { E.judgedByF04++; return { tj: r.judged, t: r.t }; }
      }
      var c = ev && isFinite(ev.clock) ? ev.clock : clockNow();
      return { tj: c, t: c };
    }
    function secOf(c) { var b = bOf(c), s = 0; for (var i = 0; i < T.sections.length; i++) if (b >= T.sections[i].b0) s = i; return s; }
    function resolve(n, rating, delta, at, how) {
      n.res = { rating: rating, delta: delta == null ? null : Math.round(delta * 10) / 10, at: at, how: how || (rating === 'miss' ? 'late' : 'hit') };
      var st = S.stats[n.sec]; if (st) st[rating]++;
      S.pops.push({ rating: rating, t: Math.max(at, n.t), id: n.id, kind: n.kind, early: delta != null && delta < 0, late: delta != null && delta > 0 });
      if (S.pops.length > 12) S.pops.shift();
      if (rating === 'miss') S.miss = { at: Math.max(at, n.t), id: n.id };
      emit({ kind: 'rate', note: n.id, cue: n.cue, action: n.kind, rating: rating, delta: n.res.delta, section: T.sections[n.sec].id, phrase: n.ph, beat: +(n.ev.b).toFixed(3), due: Math.round(n.t), how: n.res.how });
      if (rating === 'miss') emit({ kind: 'miss', note: n.id, cue: n.cue, action: n.kind, how: n.res.how, due: Math.round(n.t) });
      else emit({ kind: 'hit', note: n.id, cue: n.cue, action: n.kind, rating: rating, delta: n.res.delta, due: Math.round(n.t) });
    }
    function press(ev) {
      try {
        if (!S || (S.phase !== 'count' && S.phase !== 'play')) return null;
        var J = judged(ev); if (!J) return null;
        E.presses++;
        var W = win(), best = null;
        for (var i = 0; i < S.notes.length; i++) {
          var n = S.notes[i]; if (n.res || n.kind !== 'press') continue;
          var d = J.tj - n.t; if (Math.abs(d) > W.good) { if (n.t > J.tj + W.good) break; continue; }
          if (!best || Math.abs(d) < Math.abs(J.tj - best.t)) best = n;
        }
        var cNow = Math.max(J.t, J.tj);
        if (!best) {
          E.strays++; var si = secOf(J.tj); if (S.stats[si]) S.stats[si].strays++;
          S.act = { kind: 'stray', at: J.tj };
          sound('swish', null, J.tj, { role: 'answer' });
          emit({ kind: 'stray', t: J.tj });
          return { rating: 'stray', judged: J.tj };
        }
        var delta = J.tj - best.t, rating = rateDelta(delta, W);
        resolve(best, rating, delta, J.tj, 'hit');
        var cue = CUE[best.cue] || {}, sAt = answerSoundAt(best.t, J.tj, P), pre = !!(ev && ev.item && ev.item.snd && ev.item.note === best);
        if (best.ev.rel) {
          var rel = null; for (var k = 0; k < S.notes.length; k++) if (S.notes[k].id === best.ev.rel) rel = S.notes[k];
          S.hold = { note: best, rel: rel, from: J.tj };
          S.act = { kind: 'charge', at: J.tj, until: rel ? rel.t : J.tj + S.ms * 2 };
          if (!pre) sound(cue.sound, cue, sAt, { role: 'answer', kind: 'press', holdSec: rel ? (rel.t - best.t) / 1000 : 1 });
        } else {
          S.act = { kind: 'hit', at: J.tj, rating: rating };
          if (!pre) sound(cue.sound, cue, sAt, { role: 'answer', kind: 'press' });
        }
        if (rating === 'perfect' && !pre) sound('chime', null, sAt, {});
        return { rating: rating, delta: Math.round(delta * 10) / 10, note: best.id, judged: J.tj, soundAt: sAt };
      } catch (e) { warn(e); return null; }
    }
    function release(ev) {
      try {
        if (!S || !S.hold) return null;
        var J = judged(ev); if (!J) return null;
        E.releases++;
        var H = S.hold, rel = H.rel; S.hold = null;
        if (!rel || rel.res) return null;
        var W = win(), delta = J.tj - rel.t, rating = Math.abs(delta) <= W.good ? rateDelta(delta, W) : 'miss';
        resolve(rel, rating, delta, J.tj, rating === 'miss' ? (delta < 0 ? 'early' : 'late') : 'hit');
        var cue = CUE[rel.cue] || {}, sAt = answerSoundAt(rel.t, J.tj, P), pre = !!(ev && ev.item && ev.item.snd && ev.item.note === rel);
        if (rating !== 'miss') { S.act = { kind: 'hit', at: J.tj, rating: rating, heavy: true }; if (!pre) { sound(cue.sound, cue, sAt, { role: 'answer', kind: 'release' }); if (rating === 'perfect') sound('chime', null, sAt, {}); } }
        else { S.act = { kind: 'fumble', at: J.tj }; sound('fizzle', null, J.tj, {}); }
        return { rating: rating, delta: Math.round(delta * 10) / 10, note: rel.id, judged: J.tj };
      } catch (e) { warn(e); return null; }
    }

    /* ----- the step ----- */
    function update(stepMs) {
      try {
        var d = num(stepMs, 0);
        if (ownBeat && beat) beat.update(d);
        if (!beat) ownClock += d > 0 ? d : 0;
        if (!S || S.phase === 'idle') return;
        var c = clockNow(), a = S.prev; if (!(c > a)) { schedule(c); return; }
        S.prev = c;
        if (S.phase === 'done') return;
        runAuto(c);
        var W = win(), bA = bOf(a), bC = bOf(c);
        // count-in ticks and section starts
        for (var k = Math.max(0, Math.floor(bA) + 1); k <= Math.floor(bC); k++) {
          if (k < T.countIn * T.bpb && k > S.countSeen) { S.countSeen = k; emit({ kind: 'count', n: (k % T.bpb) + 1, of: T.bpb, t: tOf(k) }); }
        }
        if (bA < 0 && bC >= 0 && S.countSeen < 0 && T.countIn > 0) { S.countSeen = 0; emit({ kind: 'count', n: 1, of: T.bpb, t: tOf(0) }); }
        for (var si = S.secSeen + 1; si < T.sections.length; si++) {
          if (T.sections[si].b0 <= bC + 1e-9) { S.secSeen = si; emit({ kind: 'section', id: T.sections[si].id, name: T.sections[si].name, index: si, t: tOf(T.sections[si].b0) }); }
          else break;
        }
        if (S.phase === 'count' && bC >= T.countIn * T.bpb) { S.phase = 'play'; emit({ kind: 'go', t: tOf(T.countIn * T.bpb) }); }
        // the caller's tells and hits
        T.groups.forEach(function (g) {
          if (g.role !== 'call') return;
          var tt = tOf(g.tellB); if (tt > a && tt <= c) emit({ kind: 'tell', group: g.id, cue: g.cue, phrase: g.ph, due: Math.round(tOf(g.b0)), t: tt });
        });
        S.calls.forEach(function (e) { if (e.t > a && e.t <= c && !S.callSeen[e.id]) { S.callSeen[e.id] = 1; E.calls++; emit({ kind: 'call', id: e.id, cue: e.cue, action: e.kind, phrase: e.ph, section: T.sections[e.sec].id, t: e.t }); } });
        // misses: an answer note whose window has passed
        S.notes.forEach(function (n) {
          if (n.res) return;
          if (n.kind === 'press' && n.t + W.good < c) {
            resolve(n, 'miss', null, n.t + W.good, 'none');
            if (n.ev.rel) { for (var q = 0; q < S.notes.length; q++) if (S.notes[q].id === n.ev.rel && !S.notes[q].res) resolve(S.notes[q], 'miss', null, n.t + W.good, 'none'); }
            sound('fizzle', null, n.t + W.good, {});
          } else if (n.kind === 'release' && n.t + W.good < c && !(S.hold && S.hold.rel === n)) {
            if (!n.res) { resolve(n, 'miss', null, n.t + W.good, 'none'); }
          } else if (n.kind === 'release' && S.hold && S.hold.rel === n && n.t + W.good < c) {
            S.hold = null; resolve(n, 'miss', null, n.t + W.good, 'held'); S.act = { kind: 'fumble', at: n.t + W.good }; sound('fizzle', null, n.t + W.good, {});
          }
        });
        // phrase reactions: when the last answer of a phrase is resolved
        T.phrases.forEach(function (ph) {
          if (ph.reacted) return;
          var A = S.notes.filter(function (n) { return n.ph === ph.ph; }); if (!A.length) return;
          if (A.every(function (n) { return n.res; })) {
            ph.reacted = true; var ok = A.every(function (n) { return n.res.rating !== 'miss'; });
            var at = Math.max.apply(null, A.map(function (n) { return Math.max(n.t, n.res.at); }));
            S.react = { at: at, ok: ok, ph: ph.ph };
            emit({ kind: 'phrase', phrase: ph.ph, ok: ok, t: at });
          }
        });
        schedule(c);
        if (c >= tOf(T.endB)) finish();
      } catch (e) { warn(e); }
    }
    function finish() {
      if (S.phase === 'done') return;
      S.notes.forEach(function (n) { if (!n.res) resolve(n, 'miss', null, n.t, 'none'); });
      S.phase = 'done'; S.hold = null;
      var tot = { n: 0, perfect: 0, good: 0, miss: 0, strays: 0 };
      S.stats.forEach(function (s) { ['n', 'perfect', 'good', 'miss', 'strays'].forEach(function (k) { tot[k] += s[k]; }); s.score = grade(s, grades, P).score; });
      var G = grade(tot, grades, P), worst = null;
      S.stats.forEach(function (s, i) { if (s.n && (!worst || s.score < worst.score - 1e-9)) worst = Object.assign({ i: i }, s); });
      // the comment: the praise line only for a flawless song; otherwise the weakest part's tip (named on a top grade)
      var flawless = tot.miss === 0 && tot.good === 0 && tot.strays === 0;
      var comment = flawless || !worst ? String(chart.praise || 'Clean work: every blow landed where it was called.') : (G.rank === 0 ? 'Nearly flawless: only the ' + worst.name + ' part slipped (' + Math.round(worst.score * 100) + '%).' : (T.sections[worst.i].tip || ('Practise the ' + worst.name + ' part.')));
      S.result = { grade: G.grade, name: G.name, score: G.score, rank: G.rank, of: G.of, totals: tot, sections: S.stats.map(function (s) { return Object.assign({}, s); }), worst: worst ? worst.id : null, comment: comment };
      emit({ kind: 'end', grade: G.grade, name: G.name, score: G.score, worst: S.result.worst, comment: comment, totals: tot });
    }

    /* ----- audio ----- */
    var bus = null, busCtx = null;
    function actx() {
      var c = null;
      try { if (options.audio && typeof options.audio.context === 'function') c = options.audio.context(); } catch (e) { }
      try { if (!c && music && music.context) c = music.context(); } catch (e) { }
      try { if (!c && beat && beat.context) c = beat.context(); } catch (e) { }
      if (!c || c.state !== 'running') return null;
      if (busCtx !== c) { try { bus = c.createGain(); bus.gain.value = P.mute ? 0 : P.volume; bus.connect(c.destination); busCtx = c; } catch (e) { warn(e); return null; } }
      return c;
    }
    function sound(name, cue, atClock, o) {
      try {
        if (P.mute) return;
        var ctx = actx(); if (!ctx) return;
        var at = ctx.currentTime + (atClock - clockNow()) / 1000;
        if (at < ctx.currentTime) at = ctx.currentTime;
        voice(name, cue)(ctx, bus, at, o || {}); E.scheduled++;
      } catch (e) { warn(e); }
    }
    function schedule(c) {
      if (!S || S.phase === 'idle' || S.phase === 'done') return;
      var ctx = actx(); if (!ctx) return;
      var hi = c + P.lookahead;
      for (var k = 0; k < T.countIn * T.bpb; k++) { var tk = tOf(k), key = 'k' + k; if (tk >= c - 5 && tk <= hi && !S.sched[key]) { S.sched[key] = 1; sound('tick', null, tk, { down: k % T.bpb === 0 }); } }
      // the autoplayer's answers are known ahead: their sounds are scheduled like the calls (on the beat, never late)
      var A = S.auto;
      if (A && A.script) for (var j = A.ai; j < A.script.length && A.script[j].t <= hi; j++) {
        var it = A.script[j], n = it.note; if (!n || it.snd || n.res) continue;
        var W = win(), rt = rateDelta(it.t - n.t, W); if (rt === 'miss') continue;
        it.snd = 1; var cu = CUE[n.cue] || {}, sa = answerSoundAt(n.t, it.t, P), relN = n.ev.rel ? S.notes.filter(function (x) { return x.id === n.ev.rel; })[0] : null;
        sound(cu.sound, cu, sa, { role: 'answer', kind: n.kind, holdSec: relN ? (relN.t - n.t) / 1000 : 1 }); if (rt === 'perfect') sound('chime', null, sa, {});
      }
      for (var i = 0; i < S.calls.length; i++) {
        var e = S.calls[i]; if (e.t > hi) break;
        if (e.t < c - 5 || S.sched[e.id]) continue;
        S.sched[e.id] = 1; var cue = CUE[e.cue] || {};
        var rel = e.ev.rel ? S.calls.filter(function (x) { return x.id === e.ev.rel; })[0] : null;
        sound(cue.sound, cue, e.t, { role: 'call', kind: e.kind, holdSec: rel ? (rel.t - e.t) / 1000 : 1 });
      }
    }

    /* ----- poses for the host's characters (a pure function of the clock and the judged results) ----- */
    function actors(cl) {
      var c = cl == null ? (S ? S.prev : 0) : cl, out = { caller: { pose: 'idle', k: 0, charge: 0 }, player: { pose: 'idle', k: 0, charge: 0 } };
      if (!S || S.phase === 'idle') return out;
      var sb = P.strike * S.ms, Cc = out.caller, Pp = out.player;
      if (S.phase === 'done' && S.result) {
        Cc.pose = S.result.rank === 0 ? 'pleased' : S.result.rank === S.result.of - 1 ? 'dismayed' : 'pleased';
        Pp.pose = S.result.rank === 0 ? 'cheer' : S.result.rank === S.result.of - 1 ? 'oops' : 'idle';
        return out;
      }
      // caller: strike after each call hit, raise from the tell to the hit, charge through a held cue, react after a phrase
      var last = null, A0 = S.act;
      for (var i = 0; i < S.calls.length; i++) { var e = S.calls[i]; if (e.t <= c) last = e; else break; }
      var gNext = null;
      for (var j = 0; j < T.groups.length; j++) { var g = T.groups[j]; if (g.role === 'call' && tOf(g.b0) > c - 1e-6 && tOf(g.tellB) <= c) { gNext = g; break; } }
      var holding = null;
      S.calls.forEach(function (e2) { if (e2.kind === 'press' && e2.ev.rel && e2.t <= c) { var r = S.calls.filter(function (x) { return x.id === e2.ev.rel; })[0]; if (r && r.t > c) holding = { from: e2.t, to: r.t }; } });
      if (holding) { Cc.pose = 'raise'; Cc.charge = clamp((c - holding.from) / (holding.to - holding.from), 0, 1); Cc.k = Cc.charge; }
      else if (last && c - last.t < sb && !(last.kind === 'press' && last.ev.rel)) { Cc.pose = 'strike'; Cc.k = (c - last.t) / sb; Cc.cue = last.cue; }
      else if (gNext) { Cc.pose = 'raise'; Cc.k = clamp((c - tOf(gNext.tellB)) / Math.max(1, tOf(gNext.b0) - tOf(gNext.tellB)), 0, 1); Cc.cue = gNext.cue; }
      else if (S.react && c >= S.react.at && c - S.react.at < P.react * S.ms && !(S.react.ok && S.miss && S.miss.at > S.react.at && S.miss.at <= c) && !(!S.react.ok && A0 && A0.kind === 'hit' && A0.at > S.react.at && A0.at <= c)) { Cc.pose = S.react.ok ? 'pleased' : 'dismayed'; Cc.k = (c - S.react.at) / (P.react * S.ms); }
      // player: from the last action
      var A = S.act, M = S.miss;
      if (S.hold && A && A.kind === 'charge') { Pp.pose = 'raise'; Pp.charge = clamp((c - A.at) / Math.max(1, A.until - A.at), 0, 1); Pp.k = Pp.charge; }
      else if (M && c >= M.at && c - M.at < S.ms && (!A || A.at <= M.at || c - A.at >= sb)) { Pp.pose = 'oops'; Pp.k = (c - M.at) / S.ms; }
      else if (A && A.kind === 'fumble' && c - A.at < S.ms) { Pp.pose = 'oops'; Pp.k = (c - A.at) / S.ms; }
      else if (A && (A.kind === 'hit' || A.kind === 'stray') && c >= A.at - 40 && c - A.at < sb) { Pp.pose = 'strike'; Pp.k = clamp((c - A.at) / sb, 0, 1); Pp.stray = A.kind === 'stray'; Pp.heavy = !!A.heavy; }
      return out;
    }
    function pops(cl) {
      var c = cl == null ? (S ? S.prev : 0) : cl, life = 1.1 * (S ? S.ms : 600);
      return (S ? S.pops : []).filter(function (p) { return c >= p.t && c - p.t < life; }).map(function (p) { return { rating: p.rating, k: (c - p.t) / life, early: p.early, late: p.late, id: p.id, kind: p.kind }; });
    }

    /* ----- the rail: the call bar and the answer bar of the phrase in play (HUD, host px) ----- */
    var drawn = [];
    function rr(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
    var FONT = options.font || '"Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif';
    function curPhrase(c) {
      var b = bOf(c), best = null;
      for (var i = 0; i < T.phrases.length; i++) { var ph = T.phrases[i]; if (b >= ph.callB - Math.max(0.25, P.lead) - 1e-6) best = ph; }   // the next phrase shows when its first tell can start
      return best;
    }
    function drawRail(g, rect, o) {
      drawn = [];
      try {
        o = o || {}; if (!S || S.phase === 'idle') return drawn;
        var c = o.clock != null ? o.clock : S.prev, x = Math.round(rect.x), y = Math.round(rect.y), w = Math.round(rect.w), h = Math.round(rect.h);
        var u = clamp(h / 64, 0.6, 2), pad = Math.round(8 * u), b = bOf(c);
        g.save();
        // the panel: dark oiled leather, a brass rim, a soft ember glow at the top edge
        var grd = g.createLinearGradient(0, y, 0, y + h); grd.addColorStop(0, 'rgba(46,28,18,0.94)'); grd.addColorStop(1, 'rgba(22,13,9,0.94)');
        rr(g, x, y, w, h, 10 * u); g.fillStyle = grd; g.fill();
        g.lineWidth = Math.max(1, 1.5 * u); g.strokeStyle = '#c99a58'; g.stroke();
        rr(g, x + 3 * u, y + 3 * u, w - 6 * u, h - 6 * u, 8 * u); g.strokeStyle = 'rgba(255,200,130,0.16)'; g.lineWidth = 1; g.stroke();
        drawn.push({ kind: 'rail', x: x, y: y, w: w, h: h });
        var ph = curPhrase(c), labH = Math.round(15 * u), boxY = y + pad + labH, boxH = h - pad * 2 - labH, gap = Math.round(10 * u), bw = Math.floor((w - pad * 2 - gap) / 2);
        var boxes = [{ x: x + pad, role: 'call' }, { x: x + pad + bw + gap, role: 'answer' }];
        var inCount = b < T.countIn * T.bpb, secI = secOf(c), sec = T.sections[secI];
        var callB = inCount ? 0 : ph ? ph.callB : 0, ansB = inCount ? T.countIn * T.bpb : ph ? ph.answerB : T.bpb;
        var active = inCount ? 'count' : b >= ansB - 1e-6 ? 'answer' : 'call';
        // labels
        g.textBaseline = 'middle'; g.font = '700 ' + Math.round(11 * u) + 'px ' + FONT;
        var lab = inCount ? 'GET READY' : 'HER CALL', lab2 = inCount ? (sec ? sec.name.toUpperCase() : '') : 'YOUR ANSWER';
        g.fillStyle = active === 'call' || active === 'count' ? '#ffd79a' : 'rgba(255,215,154,0.45)'; g.textAlign = 'left'; g.fillText(lab, boxes[0].x + 2 * u, y + pad + labH / 2 - 1);
        g.fillStyle = active === 'answer' ? '#ffe9c2' : 'rgba(255,233,194,0.45)'; g.fillText(lab2, boxes[1].x + 2 * u, y + pad + labH / 2 - 1);
        if (sec && !inCount && w > 330 * u) { g.textAlign = 'right'; g.fillStyle = 'rgba(255,215,154,0.6)'; g.font = 'italic 600 ' + Math.round(10.5 * u) + 'px ' + FONT; g.fillText(sec.name, x + w - pad, y + pad + labH / 2 - 1); }
        boxes.forEach(function (bx, bi) {
          var B0 = bi === 0 ? callB : ansB, on = (bi === 0 && (active === 'call' || active === 'count')) || (bi === 1 && active === 'answer');
          rr(g, bx.x, boxY, bw, boxH, 6 * u); g.fillStyle = on ? 'rgba(255,150,60,0.13)' : 'rgba(0,0,0,0.28)'; g.fill();
          g.strokeStyle = on ? 'rgba(255,190,110,0.75)' : 'rgba(201,154,88,0.35)'; g.lineWidth = Math.max(1, u); g.stroke();
          var ix = bx.x + 10 * u, iw = bw - 20 * u, my = boxY + boxH / 2;
          for (var k = 0; k < T.bpb; k++) {   // beat ticks
            var tx = Math.round(ix + iw * k / T.bpb) + 0.5;
            g.fillStyle = k === 0 ? 'rgba(255,220,170,0.55)' : 'rgba(255,220,170,0.28)'; g.fillRect(tx - 0.5, my - (k === 0 ? 9 : 6) * u, Math.max(1, u), (k === 0 ? 18 : 12) * u);
            g.fillStyle = 'rgba(255,220,170,0.14)'; g.fillRect(Math.round(ix + iw * (k + 0.5) / T.bpb), my - 2 * u, Math.max(1, u), 4 * u);
          }
          if (inCount && bi === 0) {      // count-in: four numerals light with the beats
            for (var q = 0; q < T.bpb; q++) {
              var lit = b >= q - 1e-6, cx = ix + iw * q / T.bpb, ph2 = clamp((b - q) * 2.5, 0, 1);
              g.font = '700 ' + Math.round((14 + (lit ? 4 * (1 - ph2) : 0)) * u) + 'px ' + FONT; g.textAlign = 'center';
              g.fillStyle = lit ? '#ffe2a8' : 'rgba(255,226,168,0.25)'; g.fillText(String(q + 1), cx, my);
            }
          }
          if (!inCount && ph) {
            var list = (bi === 0 ? S.calls : S.notes).filter(function (n) { return n.ph === ph.ph; });
            // held cues: a capsule from the press to the release
            list.forEach(function (n) {
              if (n.kind !== 'press' || !n.ev.rel) return;
              var r = list.filter(function (m) { return m.id === n.ev.rel; })[0]; if (!r) return;
              var x0 = ix + iw * (n.ev.b - B0) / T.bpb, x1 = ix + iw * (r.ev.b - B0) / T.bpb, show = bi === 0 ? c >= tOf(gTell(n.g)) : c >= tOf(gTell(n.g));
              if (!show) return;
              rr(g, x0, my - 5 * u, Math.max(2, x1 - x0), 10 * u, 5 * u); g.fillStyle = bi === 0 ? 'rgba(255,106,61,' + (c >= n.t ? 0.55 : 0.2) + ')' : 'rgba(255,106,61,0.16)'; g.fill();
              g.strokeStyle = 'rgba(255,160,110,0.6)'; g.lineWidth = Math.max(1, u); g.stroke();
            });
            list.forEach(function (n) {
              var nx = ix + iw * (n.ev.b - B0) / T.bpb, col = (CUE[n.cue] || {}).color || '#ffb347', rad = (n.cue && CUE[n.cue] && CUE[n.cue].hits.length > 2 ? 5 : 6.5) * u;
              if (bi === 0) {
                var tellT = tOf(gTell(n.g));
                if (c < tellT) return;
                if (c < n.t) { ring(g, nx, my, rad, 'rgba(255,214,150,0.55)', Math.max(1, 1.2 * u)); return; }
                var fl = clamp(1 - (c - n.t) / (S.ms * 0.5), 0, 1);
                if (fl > 0) { g.fillStyle = 'rgba(255,200,120,' + (0.35 * fl) + ')'; g.beginPath(); g.arc(nx, my, rad * (1.6 + fl), 0, 6.283); g.fill(); }
                dot(g, nx, my, rad, col);
              } else {
                var callT = n.t - (ph.answerB - ph.callB) * S.ms;
                if (c < callT) return;
                if (!n.res) { ring(g, nx, my, rad, 'rgba(255,240,210,' + (n.t - c < S.ms ? 0.95 : 0.6) + ')', Math.max(1.2, 1.6 * u)); return; }
                if (n.res.rating === 'miss') { cross(g, nx, my, rad * 0.9, '#ff5e4e', Math.max(1.5, 2 * u)); return; }
                dot(g, nx, my, rad, n.res.rating === 'perfect' ? '#ffe066' : '#f3e6d0');
                if (n.res.rating === 'perfect') ring(g, nx, my, rad + 2.5 * u, 'rgba(255,224,102,0.7)', Math.max(1, u));
              }
            });
          }
          // the playhead
          var pb = b - B0;
          if (on && pb >= 0 && pb <= T.bpb) {
            var px = Math.round(ix + iw * pb / T.bpb);
            var pg = g.createLinearGradient(px - 6 * u, 0, px + 1, 0); pg.addColorStop(0, 'rgba(255,190,110,0)'); pg.addColorStop(1, 'rgba(255,190,110,0.35)');
            g.fillStyle = pg; g.fillRect(px - 6 * u, boxY + 3 * u, 6 * u, boxH - 6 * u);
            g.fillStyle = '#ffe6b8'; g.fillRect(px, boxY + 3 * u, Math.max(1.5, 1.5 * u), boxH - 6 * u);
          }
        });
        g.restore();
      } catch (e) { warn(e); try { g.restore(); } catch (x) { } }
      return drawn;
    }
    function gTell(gid) { for (var i = 0; i < T.groups.length; i++) if (T.groups[i].id === gid) return T.groups[i].tellB; return 0; }
    function ring(g, x, y, r, col, lw) { g.beginPath(); g.arc(x, y, r, 0, 6.283); g.strokeStyle = col; g.lineWidth = lw; g.stroke(); }
    function dot(g, x, y, r, col) {
      var gr = g.createRadialGradient(x - r * 0.35, y - r * 0.35, r * 0.1, x, y, r); gr.addColorStop(0, '#fffaf0'); gr.addColorStop(0.45, col); gr.addColorStop(1, shade(col));
      g.beginPath(); g.arc(x, y, r, 0, 6.283); g.fillStyle = gr; g.fill(); g.strokeStyle = 'rgba(40,20,10,0.8)'; g.lineWidth = 1; g.stroke();
    }
    function cross(g, x, y, r, col, lw) { g.save(); g.strokeStyle = col; g.lineWidth = lw; g.lineCap = 'round'; g.beginPath(); g.moveTo(x - r, y - r); g.lineTo(x + r, y + r); g.moveTo(x + r, y - r); g.lineTo(x - r, y + r); g.stroke(); g.restore(); }
    function shade(hex) { var m = /^#?([0-9a-f]{6})$/i.exec(hex || ''); if (!m) return '#7a3a10'; var v = parseInt(m[1], 16); return 'rgb(' + Math.round(((v >> 16) & 255) * 0.45) + ',' + Math.round(((v >> 8) & 255) * 0.4) + ',' + Math.round((v & 255) * 0.35) + ')'; }
    // a rating word rising over a point (host px): PERFECT / GOOD / MISS, with EARLY / LATE under a good
    function drawPops(g, x, y, o) {
      o = o || {}; var s = num(o.scale, 1), out = [];
      try {
        pops(o.clock).forEach(function (p, i, arr) {
          if (i < arr.length - 2) return;
          var k = p.k, a = k < 0.12 ? k / 0.12 : k > 0.7 ? (1 - k) / 0.3 : 1, yy = y - (14 + 26 * Math.min(1, k * 1.6)) * s - (arr.length - 1 - i) * 22 * s;
          var word = p.rating === 'perfect' ? 'PERFECT' : p.rating === 'good' ? 'GOOD' : 'MISS', col = p.rating === 'perfect' ? '#ffe066' : p.rating === 'good' ? '#fff1d8' : '#ffb4a0';
          var sz = Math.round((p.rating === 'perfect' ? 22 : 19) * s * (k < 0.12 ? 0.8 + 1.7 * k : 1));
          g.save(); g.globalAlpha = clamp(a, 0, 1); g.font = '800 ' + sz + 'px ' + FONT; g.textAlign = 'center'; g.textBaseline = 'middle';
          g.lineJoin = 'round'; g.lineWidth = Math.max(3, 4 * s); g.strokeStyle = 'rgba(38,16,8,0.92)'; g.strokeText(word, x, yy); g.fillStyle = col; g.fillText(word, x, yy);
          var tw = g.measureText(word).width;
          if (p.rating === 'good' && (p.early || p.late)) { g.font = '700 ' + Math.round(11 * s) + 'px ' + FONT; g.lineWidth = 3 * s; var sub = p.early ? 'EARLY' : 'LATE'; g.strokeText(sub, x, yy + 16 * s); g.fillStyle = '#ffc98a'; g.fillText(sub, x, yy + 16 * s); }
          out.push({ kind: 'pop', x: x - tw / 2, y: yy - sz / 2, w: tw, h: sz + (p.rating === 'good' ? 18 * s : 0) });
          g.restore();
        });
      } catch (e) { warn(e); }
      return out;
    }

    function state() {
      try {
        var c = S ? S.prev : 0, b = S && S.phase !== 'idle' ? bOf(c) : null, ph = S && S.phase !== 'idle' ? curPhrase(c) : null;
        var cnt = { perfect: 0, good: 0, miss: 0, pending: 0 };
        (S ? S.notes : []).forEach(function (n) { if (!n.res) cnt.pending++; else cnt[n.res.rating]++; });
        return { phase: S ? S.phase : 'idle', clock: Math.round(c), beat: b == null ? null : Math.round(b * 1000) / 1000, bar: b == null ? null : Math.floor(b / T.bpb), beatMs: S ? Math.round(S.ms * 100) / 100 : null,
          section: S && S.phase !== 'idle' ? T.sections[secOf(c)].id : null, phrase: ph ? ph.ph : null, turn: ph ? (b >= ph.answerB ? 'answer' : 'call') : null,
          counts: cnt, strays: E.strays, holding: !!(S && S.hold), auto: S && S.auto ? S.auto.mode : false, result: S && S.result ? Object.assign({}, S.result) : null, actors: actors(c) };
      } catch (e) { warn(e); return null; }
    }
    function safe(f, d) { return function () { try { return f.apply(null, arguments); } catch (e) { warn(e); return d; } }; }
    return {
      version: VERSION,
      start: safe(start, null), stop: safe(stop), update: update, press: press, release: release,
      setAuto: safe(setAuto, false), auto: function () { return S && S.auto ? S.auto.mode : false; },
      actors: safe(actors, null), pops: safe(pops, []), drawRail: drawRail, drawPops: drawPops, lastDrawn: function () { return drawn.slice(); },
      state: state, phase: function () { return S ? S.phase : 'idle'; }, result: function () { return S && S.result ? Object.assign({}, S.result) : null; },
      clock: clockNow, beatOf: function (t) { return bOf(num(t, clockNow())); }, timeOf: function (b) { return tOf(num(b, 0)); }, beatMs: function () { return S ? S.ms : 60000 / T.bpm; },
      timeline: function () { return T.events.map(function (e) { var g = null; for (var i = 0; i < T.groups.length; i++) if (T.groups[i].id === e.g) g = T.groups[i]; return { id: e.id, role: e.role, kind: e.kind, cue: e.cue, section: T.sections[e.sec].id, phrase: e.ph, beat: e.b, t: S && S.phase !== 'idle' ? tOf(e.b) : null, tellBeat: g ? g.tellB : null, tellT: S && S.phase !== 'idle' && g ? tOf(g.tellB) : null }; }); },
      notes: function () { return (S ? S.notes : []).map(function (n) { return { id: n.id, cue: n.cue, action: n.kind, t: n.t, section: T.sections[n.sec].id, phrase: n.ph, res: n.res ? Object.assign({}, n.res) : null }; }); },
      sections: function () { return T.sections.map(function (s) { return Object.assign({}, s); }); },
      chart: function () { return clone(chart); }, cues: function () { return Object.keys(CUE); }, cue: function (id) { return CUE[id] ? Object.assign({}, CUE[id]) : null; },
      setChart: safe(function (ch) { chart = clone(ch); rebuild(); return check(chart, CUE, P); }, null),
      addCue: safe(function (id, def) { var x = {}; x[id] = def; var m = mergeCues(x); CUE[id] = m[id]; rebuild(); return !!CUE[id]; }, false),
      addSection: safe(function (sec, at) { chart.sections = chart.sections || []; if (at == null || at >= chart.sections.length) chart.sections.push(clone(sec)); else chart.sections.splice(Math.max(0, at), 0, clone(sec)); rebuild(); return check(chart, CUE, P); }, null),
      check: function () { return check(chart, CUE, P); },
      setParams: safe(function (p) { P = params(p, P); if (bus) bus.gain.value = P.mute ? 0 : P.volume; return Object.assign({}, P); }, null), params: function () { return Object.assign({}, P); },
      beat: function () { return beat; }, stats: function () { return Object.assign({}, E); },
      destroy: function () { try { if (bus) bus.disconnect(); } catch (e) { } bus = null; busCtx = null; S = fresh(); }
    };
  }

  /* ---------------- offline render (checks): the cue voices for a fixed input script ----------------
   * render({chart, cues, params, presses: [{t, up}] (ms from the song start = beat 0 of the count-in), sampleRate, mutant})
   * -> Promise<{rate, length, left, beatMs, beats: [ms], table: [{beat, role, cue, action, due, press, rating, sound, voice}]}>
   * The decisions come from the same compile(), rateDelta() and answerSoundAt() the live stage uses. */
  function render(spec) {
    try {
      spec = spec || {};
      var P = params(spec.params || {}); if (spec.mutant) P._mutant = spec.mutant;
      if (P.perfect == null) P.perfect = 45; if (P.good == null) P.good = 100;
      var CUE = mergeCues(spec.cues), T = compile(spec.chart || CHART, CUE, P), ms = 60000 / num(spec.bpm, T.bpm), sr = num(spec.sampleRate, 44100);
      var len = (T.endB * ms) / 1000 + 1.5, OC = OfflineCtor(); if (!OC) return Promise.resolve({ error: 'no OfflineAudioContext' });
      var oc = new OC(1, Math.ceil(len * sr), sr), out = oc.createGain(); out.gain.value = 1; out.connect(oc.destination);
      var table = [], snd = [];
      function play(name, cue, at, o, row) { snd.push({ name: name, cue: cue, at: at, o: o }); if (row) { row.sound = Math.round(at * 10) / 10; row.voice = typeof name === 'string' ? name : 'custom'; } }
      for (var k = 0; k < T.countIn * T.bpb; k++) { var r0 = { beat: k, role: 'count', cue: 'tick', action: 'tick', due: Math.round(k * ms * 10) / 10 }; table.push(r0); play('tick', null, k * ms, { down: k % T.bpb === 0 }, r0); }
      T.events.forEach(function (e) {
        if (e.role !== 'call') return; var cue = CUE[e.cue] || {}, row = { beat: +e.b.toFixed(3), role: 'call', cue: e.cue, action: e.kind, due: Math.round(e.b * ms * 10) / 10 };
        var rel = e.rel ? T.events.filter(function (x) { return x.id === e.rel; })[0] : null;
        table.push(row); play(cue.sound, cue, e.b * ms, { role: 'call', kind: e.kind, holdSec: rel ? (rel.b - e.b) * ms / 1000 : 1 }, row);
      });
      var notes = T.events.filter(function (e) { return e.role === 'answer'; }).map(function (e) { return { e: e, t: e.b * ms, res: null }; });
      var presses = (spec.presses || []).slice().sort(function (a, b) { return a.t - b.t; }), hold = null;
      presses.forEach(function (p) {
        if (p.up) {
          if (!hold) return; var rel = hold, d = p.t - rel.t; hold = null; if (rel.res) return;
          var rt = Math.abs(d) <= P.good ? rateDelta(d, P) : 'miss'; rel.res = rt;
          var row = { beat: +rel.e.b.toFixed(3), role: 'answer', cue: rel.e.cue, action: 'release', due: Math.round(rel.t * 10) / 10, press: Math.round(p.t * 10) / 10, rating: rt };
          table.push(row); if (rt !== 'miss') play((CUE[rel.e.cue] || {}).sound, CUE[rel.e.cue], answerSoundAt(rel.t, p.t, P), { role: 'answer', kind: 'release' }, row); else play('fizzle', null, p.t, {}, row);
          return;
        }
        var best = null; notes.forEach(function (n) { if (n.res || n.e.kind !== 'press') return; var d = p.t - n.t; if (Math.abs(d) <= P.good && (!best || Math.abs(d) < Math.abs(p.t - best.t))) best = n; });
        if (!best) { var rs = { beat: +(p.t / ms).toFixed(3), role: 'stray', cue: '-', action: 'press', due: null, press: Math.round(p.t * 10) / 10, rating: 'stray' }; table.push(rs); play('swish', null, p.t, {}, rs); return; }
        var rt2 = rateDelta(p.t - best.t, P); best.res = rt2;
        var row2 = { beat: +best.e.b.toFixed(3), role: 'answer', cue: best.e.cue, action: 'press', due: Math.round(best.t * 10) / 10, press: Math.round(p.t * 10) / 10, rating: rt2 };
        table.push(row2);
        var relN = best.e.rel ? notes.filter(function (n) { return n.e.id === best.e.rel; })[0] : null;
        play((CUE[best.e.cue] || {}).sound, CUE[best.e.cue], answerSoundAt(best.t, p.t, P), { role: 'answer', kind: 'press', holdSec: relN ? (relN.t - best.t) / 1000 : 1 }, row2);
        if (relN) hold = relN;
      });
      notes.forEach(function (n) { if (n.res) return; var row = { beat: +n.e.b.toFixed(3), role: 'answer', cue: n.e.cue, action: n.e.kind, due: Math.round(n.t * 10) / 10, press: null, rating: 'miss' }; table.push(row); if (n.e.kind === 'press') play('fizzle', null, n.t + P.good, {}, row); });
      snd.forEach(function (s) { voice(s.name, s.cue)(oc, out, s.at / 1000, s.o || {}); });
      table.sort(function (a, b) { return (a.due == null ? a.press : a.due) - (b.due == null ? b.press : b.due); });
      var beats = []; for (var bb = 0; bb <= T.endB; bb++) beats.push(Math.round(bb * ms * 10) / 10);
      return oc.startRendering().then(function (buf) { return { rate: sr, length: buf.length, left: buf.getChannelData(0), beatMs: ms, bpb: T.bpb, beats: beats, table: table, endMs: T.endB * ms }; });
    } catch (e) { return Promise.resolve({ error: String(e && e.stack || e) }); }
  }

  root.GameDNA_RhythmStage = {
    version: VERSION, defaults: Object.assign({}, DEFAULTS), grades: clone(GRADES), cues: (function () { var o = {}; for (var k in CUES) o[k] = Object.assign({}, CUES[k], { hits: CUES[k].hits.slice() }); return o; })(), chart: clone(CHART),
    create: create, compile: function (ch, cues, p) { return compile(ch, mergeCues(cues), params(p || {})); }, check: check, grade: function (st, gr, p) { return grade(st, gr, params(p || {})); },
    render: render, parsePos: parsePos, answerSoundAt: answerSoundAt, voices: Object.keys(VOICES)
  };
})(typeof window !== 'undefined' ? window : this);
