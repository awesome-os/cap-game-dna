/* GameDNA_BeatPose v1.0.0 (E-21 beat-pose): characters and props that move on the beat.
 * One plain script, no dependencies, ASCII only. Global: GameDNA_BeatPose.
 * Every sprite the game already draws gets a pose that follows the beat phase: an idle bounce, a pre-beat rise and lean
 * (anticipation), a squash exactly on the beat (stronger on the bar's first beat), and a stumble on a missed beat.
 * It is a canvas transform about the sprite's feet (or a prop's pivot) plus pose names for games that have frames.
 * It never reads or writes game state, hit boxes, input or randomness. Beats come from an F-04 beat judge or an F-03
 * chip-music instance when given (source), otherwise from its own bpm clock with a soft woodblock tick.
 * Deterministic: the pose is a pure function of the beat clock and the events, both advanced only in update(). */
(function (root) {
  'use strict';
  var VERSION = '1.0.0';
  var DEFAULTS = {
    bpm: 112, beatsPerBar: 4, amount: 1, squash: 0.1, stretch: 0.05, lean: 0.08, ant: 0.28, decay: 0.2, accent: 1.4,
    hop: 0.05, sway: 0.1, latency: 'auto', sound: 'auto', volume: 0.5, mute: false, snap: 'auto', reduced: 'system',
    moving: 0.5, fade: 140
  };
  /* Groove styles are plain data (a checker validates them: checks/style-check.mjs). Each number scales the global
   * param of the same name; ant / decay override the global window when present (fractions of a beat). */
  var STYLES = {
    bounce: { squash: 1, stretch: 1, lean: 0.5, hop: 0, sway: 0, float: 0, pulse: 0 },
    hop: { squash: 1.05, stretch: 0.7, lean: 0.3, hop: 1, sway: 0, float: 0, pulse: 0 },
    sway: { squash: 0.6, stretch: 0.5, lean: 0, hop: 0, sway: 1, float: 0, pulse: 0 },
    nod: { squash: 0.7, stretch: 0.4, lean: 1.4, hop: 0, sway: 0, float: 0, pulse: 0, ant: 0.3 },
    heavy: { squash: 0.55, stretch: 0.3, lean: 0.3, hop: 0, sway: 0, float: 0, pulse: 0, decay: 0.26 },
    float: { squash: 0.35, stretch: 0.35, lean: 0, hop: 0, sway: 0.4, float: 1, pulse: 0 },
    pulse: { squash: 0, stretch: 0, lean: 0, hop: 0, sway: 0, float: 0, pulse: 1, decay: 0.16 },
    still: { squash: 0, stretch: 0, lean: 0, hop: 0, sway: 0, float: 0, pulse: 0 }
  };
  var STYLE_KEYS = ['squash', 'stretch', 'lean', 'hop', 'sway', 'float', 'pulse'];

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function num(v, d) { return v == null || v === '' || isNaN(+v) ? d : +v; }
  function fin(v) { return typeof v === 'number' && isFinite(v); }
  function soft(d, L) { return L * Math.tanh(d / L); }   // a smooth limit: ~d for small d, never past L
  function sstep(u) { u = clamp(u, 0, 1); return u * u * (3 - 2 * u); }
  function AudioCtor() { return root.AudioContext || root.webkitAudioContext || null; }
  function OfflineCtor() { return root.OfflineAudioContext || root.webkitOfflineAudioContext || null; }

  function normParams(p, base) {
    var o = Object.assign({}, base || DEFAULTS);
    p = p || {};
    if (p.bpm != null) o.bpm = clamp(num(p.bpm, o.bpm), 40, 240);
    if (p.beatsPerBar != null) o.beatsPerBar = clamp(Math.round(num(p.beatsPerBar, o.beatsPerBar)), 1, 12);
    ['amount', 'squash', 'stretch', 'lean', 'hop', 'sway', 'moving'].forEach(function (k) { if (p[k] != null) o[k] = clamp(num(p[k], o[k]), 0, k === 'amount' ? 2 : 1); });
    if (p.ant != null) o.ant = clamp(num(p.ant, o.ant), 0, 0.45);
    if (p.decay != null) o.decay = clamp(num(p.decay, o.decay), 0.05, 0.4);
    if (p.accent != null) o.accent = clamp(num(p.accent, o.accent), 1, 2);
    if (p.fade != null) o.fade = clamp(num(p.fade, o.fade), 20, 1000);
    if (p.latency != null) o.latency = p.latency === 'auto' ? 'auto' : clamp(num(p.latency, 0), 0, 300);
    if (p.sound === 'on' || p.sound === 'off' || p.sound === 'auto') o.sound = p.sound;
    if (p.volume != null) o.volume = clamp(num(p.volume, o.volume), 0, 1);
    if (p.mute != null) o.mute = !!p.mute && p.mute !== 'false';
    if (p.snap === 'auto' || p.snap === 'pixel' || p.snap === 'smooth') o.snap = p.snap;
    if (p.reduced === 'system' || p.reduced === 'on' || p.reduced === 'off') o.reduced = p.reduced;
    return o;
  }

  /* ---------- the pose curve: pure, shared by live play, render() and the checker ----------
   * u = ms since the actor's last beat, T = beat length ms, i = beat index, down = bar's first beat,
   * S = style data, P = params, A = amplitude (amount x actor x envelope). Returns {sy, k, dy, pulse, hit, ready}. */
  function curve(u, T, i, down, S, P, A) {
    var ant = S.ant != null ? S.ant : P.ant, dec = S.decay != null ? S.decay : P.decay;
    var tau = clamp(dec * T, 22, 170), hit = Math.exp(-u / tau) * (down ? P.accent : 1);
    var p = clamp(u / T, 0, 1), ready = ant > 0 ? sstep((p - (1 - ant)) / ant) : 0;
    var sy = 1 - P.squash * S.squash * hit * A + P.stretch * S.stretch * ready * A;
    var k = (-P.lean * S.lean * ready + P.lean * S.lean * 0.6 * hit) * A;
    if (S.sway) { var c = Math.cos(Math.PI * (i + p)); k += P.sway * S.sway * A * (c < 0 ? -1 : 1) * Math.sqrt(Math.abs(c)); }
    var dy = 0;
    if (S.hop) dy -= P.hop * S.hop * A * Math.sin(Math.PI * sstep(p));            // up between beats, lands on the beat
    if (S.float) dy += 0.04 * S.float * A * (hit - 0.7 * ready);                    // flyers dip on the beat
    var pulse = S.pulse ? P.squash * 0.8 * S.pulse * hit * A : 0;
    return { sy: sy, k: k, dy: dy, pulse: pulse, hit: hit, ready: ready };
  }

  /* ---------- sounds (one function for live play and the offline render) ---------- */
  var NOISE = null;
  function noiseBuf(ac) {
    if (NOISE && NOISE.sampleRate === ac.sampleRate) return NOISE;
    var n = Math.floor(ac.sampleRate * 0.05), b = ac.createBuffer(1, n, ac.sampleRate), d = b.getChannelData(0), s = 22222;
    for (var i = 0; i < n; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; d[i] = (s / 0x3fffffff - 1) * (1 - i / n); }
    NOISE = b; return b;
  }
  function env(g, when, peak, attack, len) {
    g.gain.setValueAtTime(0.0001, when); g.gain.linearRampToValueAtTime(peak, when + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, when + len);
  }
  // kind: 'tick' (a beat), 'down' (the bar's first beat), 'stumble' (a missed beat, on the next half-beat line)
  function voice(ac, out, kind, when, vol) {
    try {
      var v = clamp(num(vol, 0.5), 0, 1);
      if (kind === 'stumble') {
        var o = ac.createOscillator(), g = ac.createGain(), lfo = ac.createOscillator(), lg = ac.createGain();
        o.type = 'triangle'; o.frequency.setValueAtTime(430, when); o.frequency.exponentialRampToValueAtTime(130, when + 0.26);
        lfo.frequency.value = 17; lg.gain.value = 28; lfo.connect(lg); lg.connect(o.frequency);
        env(g, when, 0.42 * v, 0.006, 0.3); o.connect(g); g.connect(out);
        o.start(when); lfo.start(when); o.stop(when + 0.32); lfo.stop(when + 0.32);
        return;
      }
      var hi = kind === 'down', b = ac.createOscillator(), bg = ac.createGain(), c = ac.createOscillator(), cg = ac.createGain();
      b.type = 'sine'; b.frequency.setValueAtTime(hi ? 240 : 190, when); b.frequency.exponentialRampToValueAtTime(hi ? 120 : 95, when + 0.09);
      env(bg, when, (hi ? 0.5 : 0.36) * v, 0.002, 0.12); b.connect(bg); bg.connect(out); b.start(when); b.stop(when + 0.14);
      c.type = 'sine'; c.frequency.setValueAtTime(hi ? 1250 : 940, when); c.frequency.exponentialRampToValueAtTime(hi ? 900 : 700, when + 0.03);
      env(cg, when, (hi ? 0.34 : 0.22) * v, 0.001, 0.045); c.connect(cg); cg.connect(out); c.start(when); c.stop(when + 0.06);
      var n = ac.createBufferSource(), f = ac.createBiquadFilter(), ng = ac.createGain();
      n.buffer = noiseBuf(ac); f.type = 'bandpass'; f.frequency.value = hi ? 3200 : 2600; f.Q.value = 1.2;
      env(ng, when, 0.16 * v, 0.001, 0.025); n.connect(f); f.connect(ng); ng.connect(out); n.start(when); n.stop(when + 0.04);
    } catch (e) { /* no sound on a broken context; never throw */ }
  }

  function create(options) {
    options = options || {};
    var P = normParams(options.params || {});
    var styles = Object.assign({}, STYLES);
    if (options.styles) for (var sk in options.styles) styles[sk] = Object.assign({}, STYLES.bounce, options.styles[sk]);
    var src = options.source || null, srcKind = null;
    if (src && typeof src.beats === 'function' && typeof src.clock === 'function') srcKind = 'judge';          // F-04
    else if (src && typeof src.plan === 'function' && typeof src.song === 'function') srcKind = 'music';      // F-03
    else src = null;
    var onBeat = typeof options.onBeat === 'function' ? options.onBeat : null;
    var SK = null;
    if (options.skin !== false && root.GameDNA_Skin) { try { SK = root.GameDNA_Skin.resolve(options.skin); } catch (e) { SK = null; } }
    var S = { updates: 0, beats: 0, ticks: 0, late: 0, stumbles: 0, accents: 0, misses: 0, applies: 0, restores: 0, strayRestores: 0,
      badInput: 0, errors: 0, unknownStyles: 0, locked: true, noUpdateDraws: 0, maxSquash: 0, maxLean: 0 };
    // K.clock: beat clock ms (sampled in update only); K.gt: game time ms (envelopes)
    var K = { clock: 0, gt: 0, segs: [{ t0: 0, i0: 0, ms: 60000 / P.bpm }], running: options.running !== false, env: options.running === false ? 0 : 1, envT: 1, beatSeen: -Infinity };
    var actors = {}, events = [], planned = [], openSaves = [], drawsNoUpdate = 0, reducedSys = false;
    var ac = null, master = null, shared = false, anchorCtx = 0, anchorClock = 0, schedTo = -Infinity, listening = false;
    try { reducedSys = !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { }

    function warn(e) { S.errors++; if (S.errors < 4 && root.console) { try { console.warn('GameDNA_BeatPose: ' + (e && e.message || e)); } catch (x) { } } }
    function reduced() { return P.reduced === 'on' || (P.reduced === 'system' && reducedSys); }

    /* ----- the beat grid ----- */
    function ownBeats(t0, t1) {
      var out = [], segs = K.segs, bpb = P.beatsPerBar;
      for (var s = 0; s < segs.length; s++) {
        var g = segs[s], end = s + 1 < segs.length ? segs[s + 1].t0 : Infinity, a = Math.max(t0, g.t0), b = Math.min(t1, end);
        if (b <= a) continue;
        for (var k = Math.max(0, Math.ceil((a - g.t0) / g.ms - 1e-9)); ; k++) {
          var t = g.t0 + k * g.ms; if (t >= b - 1e-9) break;
          var i = g.i0 + k; out.push({ t: t, i: i, ms: g.ms, bar: Math.floor(i / bpb) + 1, beat: (i % bpb) + 1, down: i % bpb === 0 });
        }
      }
      return out;
    }
    function musicBeats(t0, t1) {   // F-03: beats from its public plan() and song()
      var out = [], plan = src.plan() || [];
      for (var p = 0; p < plan.length; p++) {
        var s = plan[p]; if (s.kind !== 'loop') continue;
        var c = src.song(s.track); if (!c || !c.rpb) continue;
        var a = Math.max(t0, s.c0), b = Math.min(t1, s.cEnd); if (!(b > a)) continue;
        var rpb = c.rpb, bpbR = rpb * (c.bpb || 4), xa = s.r0 + (a - s.c0) / s.rowMs, xb = s.r0 + (b - s.c0) / s.rowMs;
        for (var x = Math.ceil(xa / rpb - 1e-9) * rpb; x < xb - 1e-9; x += rpb) {
          var w = x < c.total || !c.loop ? x : c.loopRow + ((x - c.loopRow) % c.loopRows);
          out.push({ t: s.c0 + (x - s.r0) * s.rowMs, i: Math.round(x / rpb), ms: s.rowMs * rpb, bar: Math.floor(w / bpbR) + 1, beat: Math.floor((w % bpbR) / rpb) + 1, down: w % bpbR === 0 });
        }
      }
      out.sort(function (a, b) { return a.t - b.t; });
      return out;
    }
    function judgeBeats(t0, t1) {
      var L = src.beats(t0, t1) || [], out = [];
      for (var j = 0; j < L.length; j++) { var b = L[j]; if (b && fin(b.t)) out.push({ t: b.t, i: 0, bar: b.bar, beat: b.beat, down: !!b.down, ms: 0 }); }
      for (var q = 0; q < out.length; q++) { out[q].ms = q + 1 < out.length ? out[q + 1].t - out[q].t : (q > 0 ? out[q].t - out[q - 1].t : 500); out[q].i = (out[q].bar - 1) * P.beatsPerBar + (out[q].beat - 1); }
      return out;
    }
    function beats(t0, t1) {
      try { return srcKind === 'judge' ? judgeBeats(t0, t1) : srcKind === 'music' ? musicBeats(t0, t1) : ownBeats(t0, t1); } catch (e) { warn(e); return []; }
    }
    // the beat around clock c: {prev, next, u, T}; null when there is no beat nearby (music stopped, jingle gap)
    function around(c) {
      var L = beats(c - 2600, c + 2600), prev = null, next = null;
      for (var i = 0; i < L.length; i++) { if (L[i].t <= c + 1e-6) prev = L[i]; else { next = L[i]; break; } }
      if (!prev || (!next && (src || c - prev.t > prev.ms * 1.05))) return null;   // with music: no next beat = the music has stopped
      var T = next ? next.t - prev.t : prev.ms;
      if (!(T > 0) || T > 2500 || (next && next.t - prev.t > prev.ms * 1.6)) return null;
      return { prev: prev, next: next, u: c - prev.t, T: T };
    }

    /* ----- the clock ----- */
    function audioOn() { return !!(ac && ac.state === 'running' && !S.locked); }
    function srcClock() { try { if (srcKind === 'judge') return num(src.clock(), K.clock); var st = src.state(); return st && fin(st.clock) ? st.clock : K.clock; } catch (e) { warn(e); return K.clock; } }
    function liveClock() { return src ? srcClock() : audioOn() ? Math.max(K.clock, anchorClock + (ac.currentTime - anchorCtx) * 1000) : K.clock; }
    function latency() {
      if (P.latency !== 'auto') return P.latency;
      try {
        if (srcKind === 'judge') { var st = src.state(); return st && fin(st.latency) ? clamp(st.latency, 0, 300) : 0; }
        var c = srcKind === 'music' && typeof src.context === 'function' ? src.context() : ac;
        if (!c || c.state !== 'running') return 0;
        return clamp(((c.outputLatency || 0) || (c.baseLatency || 0)) * 1000, 0, 300);
      } catch (e) { return 0; }
    }
    function srcRunning() {
      if (!src) return K.running;
      try {
        if (srcKind === 'music') { var st = src.state(); if (!st || st.phase === 'stopped' || st.phase === 'waiting' || st.phase === 'jingle') return false; }
        return !!around(K.clock);
      } catch (e) { return false; }
    }

    function update(stepMs) {
      try {
        var d = num(stepMs, 0); if (!(d > 0)) return; if (d > 250) d = 250;
        S.updates++; drawsNoUpdate = 0;
        var prev = K.clock;
        if (src) { K.clock = Math.max(K.clock, srcClock()); if (audioOn()) { anchorCtx = ac.currentTime; anchorClock = srcClock(); } }
        else if (!K.running) { /* the own clock holds while stopped */ }
        else if (audioOn()) K.clock = Math.max(K.clock, anchorClock + (ac.currentTime - anchorCtx) * 1000);
        else K.clock += d;
        K.gt += d;
        var on = srcRunning();
        // groove envelope: fades in over about one beat, out over `fade` ms; derived here only (freeze-safe)
        var tgt = on ? 1 : 0, rate = on ? d / Math.max(120, 60000 / P.bpm) : d / P.fade;
        K.env = tgt > K.env ? Math.min(1, K.env + rate) : tgt < K.env ? Math.max(0, K.env - rate) : K.env;
        for (var id in actors) {
          var a = actors[id], want = a.air ? 0 : a.moving ? P.moving : 1;
          a.env += (want - a.env) * Math.min(1, d / 90);
        }
        if (on && K.clock > prev) passBeats(prev, K.clock);
        if (!src && K.running && audioOn() && useSound()) schedule();
        if (audioOn()) flushPlanned();
        while (events.length && events[0].t + events[0].dur < K.gt - 3000) events.shift();
        while (planned.length > 64) planned.shift();
      } catch (e) { warn(e); }
    }
    function passBeats(a, b) {
      var L = beats(a, b + 1e-6);
      for (var i = 0; i < L.length; i++) {
        var bt = L[i]; if (bt.t <= a || bt.t > b || bt.t <= K.beatSeen) continue;
        K.beatSeen = bt.t; S.beats++;
        if (onBeat) { try { onBeat({ t: bt.t, bar: bt.bar, beat: bt.beat, down: bt.down }); } catch (e) { warn(e); } }
      }
    }
    function useSound() { return P.sound === 'on' || (P.sound === 'auto' && !src); }

    /* ----- sound: own clock ticks scheduled on the audio clock, a stumble on the next half-beat line ----- */
    function toCtx(t) { return anchorCtx + (t - anchorClock) / 1000; }
    function schedule() {
      var horizon = liveClock() + 130, from = Math.max(schedTo, K.clock - 5);
      var L = ownBeats(from + 1e-6, horizon);
      for (var i = 0; i < L.length; i++) {
        var b = L[i]; if (b.t <= schedTo) continue;
        schedTo = b.t; var when = toCtx(b.t);
        if (when < ac.currentTime - 0.002) S.late++;
        if (!P.mute) voice(ac, master, b.down ? 'down' : 'tick', Math.max(when, ac.currentTime), 1);
        S.ticks++;
      }
    }
    function flushPlanned() {
      for (var i = 0; i < planned.length; i++) {
        var v = planned[i]; if (v.sent) continue;
        v.sent = true; var when = toCtx(v.t);
        if (when < ac.currentTime - 0.002) S.late++;
        if (!P.mute) voice(ac, master, v.kind, Math.max(when, ac.currentTime), 1);
      }
    }
    function voiceTo(kind, when) { voice(ac, master, kind, when, 1); }
    // the next half-beat line at or after clock c (sounds land on the grid, not at the moment of the miss)
    function gridAfter(c) {
      var B = around(c); if (!B) return c;
      var half = B.T / 2, k = Math.ceil((c - B.prev.t) / half - 1e-6);
      return B.prev.t + k * half;
    }
    function ensureCtx() {
      if (ac || options.offline) return ac;
      var C = AudioCtor(); if (!C) return null;
      try {
        var sc = null; try { sc = src && typeof src.context === 'function' ? src.context() : null; } catch (e) { sc = null; }
        ac = (options.context && options.context.createGain) ? options.context : (sc && sc.createGain) ? sc : new C();
        shared = ac === options.context || ac === sc;
        master = ac.createGain(); master.gain.value = P.mute ? 0 : P.volume; master.connect(ac.destination);
      } catch (e) { warn(e); ac = null; }
      return ac;
    }
    function unlock() {
      if (options.offline) return false;
      var c = ensureCtx(); if (!c) return false;
      try { if (c.state !== 'running' && c.resume) c.resume(); } catch (e) { }
      if (S.locked) { S.locked = false; anchorCtx = c.currentTime; anchorClock = K.clock; schedTo = K.clock; }
      stopListening();
      return true;
    }
    function onGesture() { unlock(); }
    function listen() {
      if (listening || !root.addEventListener) return; listening = true;
      root.addEventListener('pointerdown', onGesture, true); root.addEventListener('keydown', onGesture, true);
    }
    function stopListening() {
      if (!listening) return; listening = false;
      try { root.removeEventListener('pointerdown', onGesture, true); root.removeEventListener('keydown', onGesture, true); } catch (e) { }
    }

    /* ----- actors ----- */
    function attach(id, o) {
      try {
        if (id == null) { S.badInput++; return null; }
        o = o || {};
        var a = actors[id] || { id: id, style: 'bounce', amount: 1, w: 0, h: 0, off: 0, dir: 1, moving: false, air: false, env: 1, pivot: 'feet', frames: 'beat' };
        if (o.style != null) { if (styles[o.style]) a.style = o.style; else { S.unknownStyles++; a.style = 'bounce'; } }
        if (o.amount != null) a.amount = clamp(num(o.amount, 1), 0, 2);
        if (o.w != null) a.w = Math.max(0, num(o.w, 0));
        if (o.h != null) a.h = Math.max(0, num(o.h, 0));
        if (o.offset != null) a.off = ((num(o.offset, 0) % 1) + 1) % 1;
        if (o.dir != null) a.dir = num(o.dir, 1) < 0 ? -1 : 1;
        if (o.pivot === 'feet' || o.pivot === 'center') a.pivot = o.pivot;
        if (o.frames === 'beat' || o.frames === 'events') a.frames = o.frames;
        if (a.style === 'pulse' && o.pivot == null && !actors[id]) a.pivot = 'center';
        actors[id] = a; return a;
      } catch (e) { warn(e); return null; }
    }
    function get(id) { return actors[id] || attach(id, {}); }
    function motion(id, vx, vy, ground) {
      try {
        if (vx && typeof vx === 'object') { ground = vx.ground != null ? vx.ground : vx.onGround; vy = vx.vy; vx = vx.vx; }
        var a = get(id); if (!a) return;
        vx = num(vx, 0); vy = num(vy, 0);
        a.moving = Math.abs(vx) > 0.05 || Math.abs(vy) > 0.05;
        a.air = ground === false;
        if (Math.abs(vx) > 0.05) a.dir = vx < 0 ? -1 : 1;
      } catch (e) { warn(e); }
    }
    function accent(id, strength) {
      try {
        var s = strength === 'perfect' ? 1.3 : strength === 'good' ? 0.8 : strength === 'barely' ? 0.5 : clamp(num(strength, 1), 0, 2);
        if (!get(id)) return false;
        for (var i = 0; i < events.length; i++) { var e = events[i]; if (e.id === id && e.kind === 'stumble' && K.gt - e.t < e.dur) e.dur = Math.max(0, K.gt - e.t); }   // a landed beat ends a stumble
        events.push({ id: id, kind: 'accent', t: K.gt, s: s, dir: 0, dur: 420 }); S.accents++; return true;
      } catch (e) { warn(e); return false; }
    }
    function miss(id, dir) {
      try {
        var a = get(id); if (!a) return false;
        var B = around(K.clock), T = B ? B.T : 60000 / P.bpm, d = dir == null ? a.dir : num(dir, 1) < 0 ? -1 : 1;
        events.push({ id: id, kind: 'stumble', t: K.gt, s: 1, dir: d, dur: clamp(T * 1.25, 380, 900), n: S.stumbles }); S.stumbles++; S.misses++;
        var at = gridAfter(Math.max(K.clock, liveClock()) + 4);
        planned.push({ kind: 'stumble', t: at, sent: false, from: K.clock });
        if (audioOn()) flushPlanned();
        return true;
      } catch (e) { warn(e); return false; }
    }
    function rate(id, r) {
      var name = r && typeof r === 'object' ? r.rating : r;
      if (name === 'miss') return miss(id, r && r.dir);
      if (name === 'perfect' || name === 'good' || name === 'barely') return accent(id, name);
      return false;
    }

    /* ----- the pose ----- */
    // accents and stumbles age on game time (K.gt), so they finish even while the beat clock holds (own clock stopped)
    function eventPose(id, c, T, kScale) {
      var o = { sy: 0, k: 0, dx: 0, groove: 1, stumble: 0, accent: 0, accentAge: Infinity };
      for (var i = 0; i < events.length; i++) {
        var e = events[i]; if (e.id !== id) continue;
        var u = c - e.t; if (!(e.dur > 0) || u < 0 || u >= e.dur) continue;   // an event cut to 0 ms (a stumble ended by an accent) is over
        if (e.kind === 'accent') {
          var pk = Math.exp(-u / 70), rb = u > 70 ? Math.exp(-(u - 70) / 110) * (1 - Math.exp(-(u - 70) / 30)) : 0;
          o.sy += -P.squash * 1.5 * e.s * pk + P.stretch * 1.4 * e.s * rb;
          o.accent = Math.max(o.accent, pk * e.s); o.accentAge = Math.min(o.accentAge, u);
        } else {
          var w = u / e.dur, bump = Math.sin(Math.PI * w);
          o.k += kScale * e.dir * (0.3 * bump * (1 - 0.35 * w) + (e.n % 2 ? -0.11 : 0.09) * Math.sin(3 * Math.PI * w) * (1 - w));   // the wobble alternates from miss to miss
          o.sy += -0.13 * Math.sin(Math.PI * Math.min(1, w * 2));
          o.dx += e.dir * 0.07 * bump;
          o.groove = Math.min(o.groove, 1 - 0.85 * bump);
          o.stumble = Math.max(o.stumble, bump);
        }
      }
      return o;
    }
    function compute(id) {
      var a = actors[id];
      var out = { sx: 1, sy: 1, k: 0, dx: 0, dy: 0, s: 1, pivot: a ? a.pivot : 'feet', pose: 'rest', poseK: 0, phase: 0, beat: null, deformed: false };
      if (!a) return out;
      var c = K.clock - latency(), amt = P.amount * a.amount * (reduced() ? 0.5 : 1);
      var B = around(c), st = styles[a.style] || styles.bounce, T = B ? B.T : 60000 / P.bpm;
      var A = amt * K.env * a.env, cu = null, uu = 0;
      if (B) {
        var off = a.off * B.T, u = B.u - off, i = B.prev.i, down = B.prev.down;
        if (u < 0) { u += B.T; i -= 1; down = ((i % P.beatsPerBar) + P.beatsPerBar) % P.beatsPerBar === 0; }
        cu = curve(u, B.T, i, down && a.off === 0, st, P, 1); uu = u;
        out.phase = clamp(u / B.T, 0, 1); out.beat = { bar: B.prev.bar, beat: B.prev.beat, down: B.prev.down };
      }
      var E = eventPose(id, K.gt, T, a.frames === 'events' ? 0.45 : 1), g = A * E.groove;   // a painted stumble frame already lunges: less shear on it
      var sy = 1, k = 0, dy = 0, s = 1;
      if (cu) { sy = 1 + (cu.sy - 1) * g; k = cu.k * g * a.dir; dy = cu.dy * g; s = 1 + cu.pulse * g; }
      if (reduced()) { k *= 0.3; dy = 0; }
      var ev = amt * K.env;   // event poses fade with the beat too: at rest within `fade` ms of the music stopping
      sy += E.sy * ev; k += E.k * ev; var dx = E.dx * ev;
      // soft limits whatever the params: sy within 0.7..1.3, |lean| within 0.35, pulse within +-0.25 (peaks keep their timing)
      sy = 1 + soft(sy - 1, 0.3); k = soft(k, 0.35); s = 1 + soft(s - 1, 0.25); dx = soft(dx, 0.2);
      if (!(fin(sy) && fin(k) && fin(dy) && fin(dx) && fin(s))) { S.errors++; sy = 1; k = 0; dy = 0; dx = 0; s = 1; }   // never hand a non-finite pose to a draw call
      out.sy = sy; out.sx = 1 / sy; out.k = k; out.dy = dy; out.dx = dx; out.s = s;
      // pose names for games with frames: ready (anticipation) / hit (on the beat) / accent / stumble / rest
      // the same windows for every style, so a band changes frames together: hit for 28 % of a beat after it (an accent
      // holds its strike at least max(160 ms, 32 %) and blocks the next tell meanwhile), ready in the last 16 % before it
      var hold = Math.max(160, 0.32 * T), hitWin = Math.max(90, 0.28 * T), readyWin = Math.max(60, 0.16 * T);
      if (K.env < 0.05) { /* stopped: rest */ }
      else if (E.stumble > 0.05) { out.pose = 'stumble'; out.poseK = E.stumble; }
      else if (E.accentAge < hold) { out.pose = 'hit'; out.poseK = clamp(1 - E.accentAge / hold, 0, 1); }
      else if (cu && A > 0.3 && a.frames === 'beat' && uu < hitWin) { out.pose = 'hit'; out.poseK = clamp(1 - uu / hitWin, 0, 1); }
      else if (cu && A > 0.3 && a.frames === 'events' && uu < hitWin && E.stumble <= 0.05 && E.accentAge >= hold + readyWin + hitWin) { out.pose = 'ready'; out.poseK = clamp(1 - uu / hitWin, 0, 1); }   // the player's actor waits in its tell for the press
      else if (cu && A > 0.3 && T - uu < readyWin && !(a.frames === 'events' && E.accentAge < hold + readyWin + hitWin)) { out.pose = 'ready'; out.poseK = clamp(1 - (T - uu) / readyWin, 0, 1); }
      out.deformed = Math.abs(sy - 1) > 1e-4 || Math.abs(k) > 1e-4 || Math.abs(dy) > 1e-4 || Math.abs(dx) > 1e-4 || Math.abs(s - 1) > 1e-4;
      if (1 - sy > S.maxSquash) S.maxSquash = Math.round((1 - sy) * 1000) / 1000;
      if (Math.abs(k) > S.maxLean) S.maxLean = Math.round(Math.abs(k) * 1000) / 1000;
      return out;
    }
    function snapOn(ctx) {
      if (P.snap === 'pixel') return true; if (P.snap === 'smooth') return false;
      if (SK && SK.motion && SK.motion.snap) return true;
      return !!(ctx && ctx.imageSmoothingEnabled === false);
    }
    // the transform in the caller's units: x' = fx + sx*(x-fx) + k*(fy-y)*... (shear about the feet), y' = fy + sy*(y-fy)
    function transform(id, ctx) {
      try {
        var a = actors[id] || get(id), t = compute(id), h = a.h || 0, w = a.w || 0;
        var u = h > 0 ? h : 1, dy = t.dy * u, dx = t.dx * u;
        if (snapOn(ctx)) {
          if (h > 0) { t.sy = Math.max(1, Math.round(h * t.sy)) / h; t.k = Math.round(t.k * h) / h; }
          t.sx = w > 0 ? Math.max(1, Math.round(w / t.sy)) / w : 1 / t.sy;
          if (t.pulse) t.s = Math.max(1, Math.round((w || h || 16) * t.s)) / (w || h || 16);
          dy = Math.round(dy); dx = Math.round(dx);
        }
        t.dyPx = dy; t.dxPx = dx;
        return t;
      } catch (e) { warn(e); return { sx: 1, sy: 1, k: 0, dx: 0, dy: 0, s: 1, dyPx: 0, dxPx: 0, pose: 'rest', poseK: 0, deformed: false }; }
    }
    function apply(ctx, id, footX, footY) {
      if (!ctx || typeof ctx.save !== 'function') { S.badInput++; return false; }
      ctx.save(); openSaves.push(ctx); S.applies++;
      if (++drawsNoUpdate > 40) S.noUpdateDraws = (S.noUpdateDraws || 0) + 1;
      try {
        if (!fin(footX) || !fin(footY)) { S.badInput++; return true; }
        var a = actors[id] || get(id), t = transform(id, ctx);
        if (!t.deformed) return true;
        var px = footX, py = footY;
        if (a && a.pivot === 'center' && a.h > 0) py = footY - a.h / 2;
        ctx.translate(px + t.dxPx, py + t.dyPx);
        if (t.s !== 1) ctx.scale(t.s, t.s);
        ctx.transform(t.sx, 0, -t.k, t.sy, 0, 0);
        ctx.translate(-px, -py);
      } catch (e) { warn(e); }
      return true;
    }
    function restore(ctx) {
      var i = openSaves.lastIndexOf(ctx);
      if (i < 0) { S.strayRestores++; return false; }
      openSaves.splice(i, 1); S.restores++;
      try { ctx.restore(); } catch (e) { warn(e); }
      return true;
    }
    function wrap(ctx, id, footX, footY, fn) {
      var ok = apply(ctx, id, footX, footY);
      try { if (typeof fn === 'function') fn(); }
      finally { if (ok) restore(ctx); }
    }
    function pose(id) { var t = transform(id); return { name: t.pose, k: Math.round(t.poseK * 1000) / 1000, phase: Math.round(t.phase * 1000) / 1000, beat: t.beat }; }
    function level() {   // 0..1 beat pulse (decays after each beat), for lamps and glows; 0 when stopped
      var c = K.clock - latency(), B = around(c); if (!B) return 0;
      var tau = clamp(P.decay * B.T, 22, 170);
      return clamp(Math.exp(-B.u / tau) * (B.prev.down ? 1 : 0.75) * K.env, 0, 1);
    }

    /* ----- optional beat lamps: one lamp per beat of the bar, the current one lit (a silent beat readout) ----- */
    function drawLamps(ctx, x, y, o) {
      try {
        o = o || {};
        var n = P.beatsPerBar, u = Math.max(1, Math.round(num(o.scale, 1))), r = 3 * u, gap = 4 * u, pad = 4 * u;
        var w = pad * 2 + n * r * 2 + (n - 1) * gap, h = pad * 2 + r * 2;
        var c = K.clock - latency(), B = around(c), cur = B ? B.prev.beat : 0, lv = level(), ph = B ? clamp(B.u / B.T, 0, 1) : 0, nxt = cur % n + 1;
        var pal = SK && SK.palette || {}, U = pal.ui || {}, al = o.alpha == null ? 1 : o.alpha;
        var onC = o.color || U.rivet || '#ffd86a', downC = o.downColor || (pal.team && pal.team.b) || '#ff7a4a', offC = o.offColor || U.well || 'rgba(20,16,30,0.55)';
        var pix = o.pixel != null ? !!o.pixel : snapOn(ctx);
        if (SK && SK.frame && o.backing !== false) { try { SK.frame(ctx, { x: x, y: y, w: w, h: h }, { role: 'backing' }); } catch (e) { } }
        else if (o.backing !== false) { ctx.fillStyle = 'rgba(12,10,20,0.72)'; ctx.fillRect(x, y, w, h); }
        ctx.save();
        for (var i = 0; i < n; i++) {
          var cx = x + pad + r + i * (2 * r + gap), cy = y + pad + r, lit = B && K.env > 0.05 && i + 1 === cur, col = i === 0 ? downC : onC;
          // the next lamp fills over the beat: the coming beat is visible a whole beat ahead
          var fill = B && K.env > 0.05 && i + 1 === nxt ? ph : 0;
          if (pix) {
            ctx.globalAlpha = al; ctx.fillStyle = offC; ctx.fillRect(cx - r, cy - r, 2 * r, 2 * r);
            if (fill > 0) { var fh = Math.round(2 * r * fill); ctx.globalAlpha = 0.45 * al; ctx.fillStyle = col; ctx.fillRect(cx - r, cy + r - fh, 2 * r, fh); }
            if (lit) { ctx.globalAlpha = clamp(0.35 + 0.65 * Math.max(lv, 0.25), 0, 1) * al; ctx.fillStyle = col; ctx.fillRect(cx - r, cy - r, 2 * r, 2 * r); ctx.globalAlpha = al; ctx.fillStyle = '#ffffff'; ctx.fillRect(cx - r + u, cy - r + u, u, u); }
            continue;
          }
          ctx.globalAlpha = al; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fillStyle = offC; ctx.fill();
          ctx.lineWidth = Math.max(1, u * 0.5); ctx.strokeStyle = 'rgba(255,240,210,0.18)'; ctx.stroke();
          if (fill > 0) { ctx.beginPath(); ctx.arc(cx, cy, r - ctx.lineWidth, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * fill); ctx.strokeStyle = col; ctx.globalAlpha = 0.75 * al; ctx.lineWidth = Math.max(1.5, u * 0.9); ctx.stroke(); }
          if (lit) {
            var k = clamp(0.35 + 0.65 * Math.max(lv, 0.25), 0, 1), gr = ctx.createRadialGradient(cx, cy, 0, cx, cy, r * 2.4);
            gr.addColorStop(0, col); gr.addColorStop(0.42, col); gr.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.globalAlpha = 0.55 * k * al; ctx.fillStyle = gr; ctx.fillRect(cx - r * 2.4, cy - r * 2.4, r * 4.8, r * 4.8);
            ctx.globalAlpha = (0.55 + 0.45 * k) * al; ctx.beginPath(); ctx.arc(cx, cy, r * 0.82, 0, Math.PI * 2); ctx.fillStyle = col; ctx.fill();
            ctx.globalAlpha = 0.8 * al; ctx.beginPath(); ctx.arc(cx - r * 0.3, cy - r * 0.32, r * 0.24, 0, Math.PI * 2); ctx.fillStyle = '#fffbe8'; ctx.fill();
          }
        }
        ctx.restore();
        return { x: x, y: y, w: w, h: h };
      } catch (e) { warn(e); return null; }
    }

    function setParams(p) {
      try {
        var oldBpm = P.bpm; P = normParams(p, P);
        if (P.bpm !== oldBpm) {   // tempo changes land on the next beat of the own clock
          var B = ownBeats(K.clock + 1e-6, K.clock + 60000 / oldBpm + 1), n = B[0];
          if (n) K.segs.push({ t0: n.t, i0: n.i, ms: 60000 / P.bpm });
          while (K.segs.length > 8) K.segs.shift();
        }
        if (master) master.gain.value = P.mute ? 0 : P.volume;
        return Object.assign({}, P);
      } catch (e) { warn(e); return Object.assign({}, P); }
    }
    function start() { K.running = true; }
    function stop() { K.running = false; }
    function restart() { var i0 = ownBeats(K.clock + 1e-6, K.clock + 60000 / P.bpm + 1)[0]; K.segs = [{ t0: i0 ? i0.t : K.clock, i0: 0, ms: 60000 / P.bpm }]; K.running = true; schedTo = K.clock; }
    function clear(id) { if (id == null) events = []; else events = events.filter(function (e) { return e.id !== id; }); }
    function state() {
      var c = K.clock - latency(), B = around(c);
      return { t: Math.round(K.clock * 10) / 10, source: srcKind || 'own', bpm: B ? Math.round(60000 / B.T * 10) / 10 : P.bpm, running: srcRunning(), env: Math.round(K.env * 1000) / 1000,
        bar: B ? B.prev.bar : null, beat: B ? B.prev.beat : null, phase: B ? Math.round(B.u / B.T * 1000) / 1000 : null, latency: latency(),
        level: Math.round(level() * 1000) / 1000, actors: Object.keys(actors).length, events: events.length, locked: S.locked, muted: P.mute };
    }

    if (!options.offline) listen();
    try { if (!options.offline && root.navigator && navigator.userActivation && navigator.userActivation.hasBeenActive) unlock(); } catch (e) { }

    function safe(f, d) { return function () { try { return f.apply(null, arguments); } catch (e) { warn(e); return d; } }; }
    return {
      version: VERSION,
      attach: attach, detach: function (id) { delete actors[id]; }, motion: motion, accent: accent, miss: miss, rate: rate,
      update: update, apply: apply, restore: restore, wrap: wrap, transform: transform, pose: pose, level: safe(level, 0),
      drawLamps: drawLamps, start: start, stop: stop, restart: safe(restart), clear: clear,
      clock: function () { return K.clock; }, beats: safe(function (t0, t1) { return beats(num(t0, K.clock), num(t1, K.clock + 4000)).map(function (b) { return { t: Math.round(b.t * 10) / 10, bar: b.bar, beat: b.beat, down: b.down }; }); }, []),
      planned: function () { return planned.map(function (v) { return { kind: v.kind, t: v.t, from: v.from }; }); },
      state: safe(state, null), setParams: safe(setParams, null), params: function () { return Object.assign({}, P); }, styles: function () { return Object.keys(styles); },
      mute: safe(function (on) { setParams({ mute: on == null ? !P.mute : on }); return P.mute; }, false),
      volume: safe(function (v) { return setParams({ volume: v }).volume; }, 0),
      toggle: safe(function () { if (S.locked) { unlock(); return P.mute; } setParams({ mute: !P.mute }); return P.mute; }, false),
      unlock: safe(unlock, false), isUnlocked: function () { return !S.locked; }, context: function () { return ac; },
      reduced: reduced, stats: function () { var o = Object.assign({}, S); o.actors = Object.keys(actors).length; o.open = openSaves.length; o.context = ac ? ac.state : (AudioCtor() ? 'not-created' : 'unsupported'); return o; },
      destroy: function () { stopListening(); try { if (ac && ac.close && !shared) ac.close(); } catch (e) { } ac = null; master = null; },
      _voiceTo: voiceTo
    };
  }

  /* ---------------- offline render (checks) ----------------
   * render({bpm, ms, beatsPerBar, misses: [clock ms], style, sampleRate, volume, curveStep}) -> Promise<{rate, length,
   * left, beats: [{t, down}], sounds: [{kind, t, from}], curve: [{t, sy, k, dy, pose}]}>. Drives an offline instance with
   * the game-time clock, sends the misses when the clock passes them, then plays the same voice() at every tick and
   * every planned stumble. curve samples the pose of one actor (style) every curveStep ms. */
  function render(spec) {
    spec = spec || {};
    var OAC = OfflineCtor();
    try {
      var sr = spec.sampleRate || 48000, ms = num(spec.ms, 4000), step = 1000 / 60, cl = 0, mi = 0, cstep = num(spec.curveStep, 4);
      var inst = create({ offline: true, params: { bpm: num(spec.bpm, 112), beatsPerBar: num(spec.beatsPerBar, 4) } });
      inst.attach('probe', { style: spec.style || 'bounce', h: 1 });
      var misses = (spec.misses || []).slice().sort(function (a, b) { return a - b; }), curveOut = [];
      while (cl < ms) {
        inst.update(step); cl += step;
        while (mi < misses.length && misses[mi] <= cl) { inst.miss('probe', 1); mi++; }
        var tr = inst.transform('probe'); curveOut.push({ t: Math.round(inst.clock() * 10) / 10, sy: tr.sy, k: tr.k, dy: tr.dy, pose: tr.pose });
      }
      var bl = inst.beats(0, ms), sounds = inst.planned();
      var all = bl.map(function (b) { return { kind: b.down ? 'down' : 'tick', t: b.t, beat: b }; }).concat(sounds.map(function (s) { return { kind: s.kind, t: s.t, from: s.from }; }));
      if (!OAC) return Promise.resolve({ error: 'no OfflineAudioContext', beats: bl, sounds: all, curve: curveOut });
      var oc = new OAC(1, Math.ceil(ms / 1000 * sr), sr), out = oc.createGain(); out.gain.value = num(spec.volume, 1); out.connect(oc.destination);
      all.forEach(function (v) { if (v.t < ms) voice(oc, out, v.kind, v.t / 1000, 1); });
      return oc.startRendering().then(function (buf) {
        return { rate: sr, length: buf.length, left: buf.getChannelData(0), beats: bl.map(function (b) { return { t: b.t, down: b.down }; }), sounds: all.map(function (v) { return { kind: v.kind, t: v.t, from: v.from }; }), curve: curveOut };
      });
    } catch (e) { return Promise.resolve({ error: String(e && e.stack || e) }); }
  }

  root.GameDNA_BeatPose = { version: VERSION, defaults: Object.assign({}, DEFAULTS), styles: JSON.parse(JSON.stringify(STYLES)), styleKeys: STYLE_KEYS.slice(), create: create, render: render, curve: curve, normParams: normParams, _voice: voice };
})(typeof window !== 'undefined' ? window : this);
