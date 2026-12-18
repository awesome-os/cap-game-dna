/* ad-shell.js - Game DNA P-00 "Ad playable shell" (global GameDNA_AdShell), v1.0.0. ASCII only, no dependencies.
 *
 * Wraps a small game into an interactive (playable) ad. The game keeps its own rules; the shell only shows, pauses and
 * ends: a brand pre-roll, a tutorial hand on the core action, an idle hint after 3 s without input, an optional
 * fail-first attract demo, a session timer, a funny-fail banner with instant retry, an end card with ONE call to action,
 * the MRAID lifecycle (start after ready + viewable, pause when not viewable, CTA through mraid.open) with a mock for
 * demos and checks, and a single-file size budget report.
 *
 *   var ad = GameDNA_AdShell.create({
 *     canvas,                                     // the game's canvas (the shell frames it and draws on its own overlay)
 *     brand: { name, tagline, monogram, colors: { primary, accent, ink, cream, bg: [top, bottom] } },
 *     cta: { label: 'Play the full game', url: 'https://example.com/' },   // ONE call to action, label starts with a verb
 *     hint: () => ({ x, y, gesture: 'tap', text: 'Tap to jump' }),        // the core action, native canvas px
 *     outcome: () => null | 'win' | 'fail',       // the game's own result, polled every step
 *     onStart, onRetry, onDemo(mode), onPause, onResume, onEnd(reason), onSound(name)
 *   });
 *   // first line of the game's fixed step:  if (!ad.update(STEP_MS)) return;
 *   // end of every render path:            ad.draw();
 *
 * Honest by construction: it never draws a close button (the ad network owns close), never calls useCustomClose, never
 * opens the store before a user tap after the first one, and never opens it without a tap on the CTA itself.
 */
(function (root) {
  'use strict';
  var VERSION = '1.0.0';
  var MB5 = 5 * 1024 * 1024;
  var DEF = {
    sessionMs: 30000,   // play time before the end card (15-60 s)
    capMs: 60000,       // hard cap from start to end card
    prerollMs: 1400,    // brand frame before play (<= 3000)
    handMs: 600,        // tutorial hand after play starts (preroll + hand <= 5000)
    idleMs: 3000,       // idle hint after this long without input
    maxTries: 3,        // fails before the end card
    winMs: 1200,        // celebration before the end card
    failMs: 1500,       // fail banner before an automatic retry (?auto=1) or the end card after the last try
    retryWaitMs: 6000,  // fail banner waits this long for a tap, then the end card
    ctaDelayMs: 600,    // the end card ignores CTA taps this long after it appears
    turnMs: 900,        // "Your turn!" after the attract demo
    demoMaxMs: 16000,   // the attract demo gives up after this long
    attract: 'on',      // 'on' | 'off': run onDemo('fail') then onDemo('win') before the player's turn (needs onDemo)
    frame: 'fit',       // 'fit': brand frame around the game, game centred | 'off': overlay over the canvas only
    pixel: 'auto',      // 'auto' | 'on' | 'off': pixelated scaling of the game canvas
    budgetBytes: MB5,   // single-file budget for sizeReport()
    replay: 'on'        // a small Replay link under the CTA (not a second CTA: it stays in the ad)
  };
  var VERBS = ['play', 'get', 'try', 'order', 'shop', 'find', 'download', 'install', 'join', 'start', 'discover', 'explore',
    'book', 'visit', 'see', 'learn', 'claim', 'grab', 'build', 'taste', 'sign', 'watch', 'read', 'make', 'save', 'meet', 'plan', 'open', 'enter'];
  var FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

  function num(v, d) { return v == null || v === '' || !isFinite(+v) ? d : +v; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function ease(t) { t = clamp(t, 0, 1); return 1 - Math.pow(1 - t, 3); }
  function spring(t) { t = clamp(t, 0, 1); return 1 - Math.cos(t * 4.6) * Math.exp(-t * 6); }
  function isHex(c) { return typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c); }
  function rgb(h) { var n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
  function rgba(h, a) { var c = rgb(h); return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')'; }
  function mix(a, b, t) { var x = rgb(a), y = rgb(b), o = '#'; for (var i = 0; i < 3; i++) { var v = Math.round(x[i] + (y[i] - x[i]) * t); o += (v < 16 ? '0' : '') + v.toString(16); } return o; }
  function hash(n) { n = (n ^ 61) ^ (n >>> 16); n = n + (n << 3); n = n ^ (n >>> 4); n = Math.imul(n, 0x27d4eb2d); n = n ^ (n >>> 15); return (n >>> 0) / 4294967296; }

  /* ---------------------------------------------------------------- config lint (data rules, also used by checks) */
  function lint(cfg) {
    cfg = cfg || {}; var p = {}, k, probs = [];
    for (k in DEF) p[k] = DEF[k];
    var src = cfg.params || {};
    for (k in src) p[k] = src[k];
    var say = function (rule, msg) { probs.push({ rule: rule, msg: msg }); };
    if (num(p.handMs, -1) < 0 || num(p.handMs, 0) > 5000) say('hand', 'tutorial hand must appear within 5000 ms of play (handMs ' + p.handMs + ')');
    if (num(p.prerollMs, 0) > 3000) say('preroll', 'pre-roll longer than 3000 ms (prerollMs ' + p.prerollMs + '): the core action must be understood in 3-5 s');
    if (num(p.prerollMs, 0) + num(p.handMs, 0) > 5000) say('firstPrompt', 'first prompt later than 5000 ms after start (preroll + hand = ' + (num(p.prerollMs, 0) + num(p.handMs, 0)) + ')');
    if (!(num(p.idleMs, 0) >= 2500 && num(p.idleMs, 0) <= 3500)) say('idle', 'idle hint must come about 3 s after the last input (idleMs ' + p.idleMs + ', allowed 2500-3500)');
    if (!(num(p.sessionMs, 0) >= 15000 && num(p.sessionMs, 0) <= 60000)) say('session', 'session must end in 15-60 s (sessionMs ' + p.sessionMs + ')');
    if (num(p.capMs, 0) > 60000 || num(p.capMs, 0) < num(p.sessionMs, 0)) say('cap', 'hard cap must be >= sessionMs and <= 60000 (capMs ' + p.capMs + ')');
    if (num(p.maxTries, 0) < 1) say('tries', 'maxTries must be >= 1');
    if (num(p.ctaDelayMs, 0) < 300) say('ctaDelay', 'end card must ignore taps for >= 300 ms (ctaDelayMs ' + p.ctaDelayMs + ')');
    if (num(p.budgetBytes, MB5 + 1) > MB5) say('budget', 'size budget above 5 MB (' + p.budgetBytes + ')');
    var cta = cfg.cta;
    if (Array.isArray(cta)) say('oneCta', 'cta must be ONE object, got a list of ' + cta.length);
    else if (!cta || typeof cta !== 'object') say('oneCta', 'cta missing');
    else {
      var lab = String(cta.label || '').trim(), first = lab.split(/\s+/)[0].toLowerCase().replace(/[^a-z]/g, '');
      if (!lab) say('ctaLabel', 'cta.label empty');
      else if (VERBS.indexOf(first) < 0) say('ctaVerb', 'cta.label must start with a verb ("' + lab + '")');
      if (lab.length > 26) say('ctaLabel', 'cta.label longer than 26 characters');
      if (!/^https?:\/\/[^\s]+$/i.test(String(cta.url || ''))) say('ctaUrl', 'cta.url must be an http(s) URL ("' + cta.url + '")');
    }
    if (cfg.ctas || cfg.secondCta) say('oneCta', 'only one call to action is allowed');
    ['useCustomClose', 'hideClose', 'closeDelayMs', 'fakeClose'].forEach(function (x) { if (cfg[x] || src[x]) say('close', x + ' is not allowed: the network owns the close button'); });
    if (p.storeOnFirstTap || src.openOnFirstTap) say('firstTap', 'the store must never open on the first tap');
    return { ok: probs.length === 0, problems: probs, params: p };
  }

  /* ---------------------------------------------------------------- single-file size */
  function measureHtml(html) {
    html = String(html || '');
    var bytes = 0;
    for (var i = 0; i < html.length; i++) { var c = html.charCodeAt(i); bytes += c < 0x80 ? 1 : c < 0x800 ? 2 : (c >= 0xd800 && c < 0xdc00) ? (i++, 4) : 3; }
    var ext = [], re = /\b(?:src|href)\s*=\s*["']([^"']+)["']/gi, m;
    // a src / href that the page would fetch: anything but data:, #anchors, javascript:, mailto: and <a href> links out
    var re2 = /<(script|img|link|source|audio|video|iframe)\b[^>]*?\b(?:src|href)\s*=\s*["']([^"']+)["']/gi;
    while ((m = re2.exec(html))) { var u = m[2]; if (!/^(data:|#|javascript:|mailto:|blob:)/i.test(u)) ext.push(u); }
    var cssUrl = /url\(\s*["']?([^"')]+)["']?\s*\)/gi;
    while ((m = cssUrl.exec(html))) { if (!/^(data:|#)/i.test(m[1])) ext.push(m[1]); }
    var external = ext; void re;
    return { bytes: bytes, external: external, selfContained: external.length === 0 };
  }

  /* ---------------------------------------------------------------- mock MRAID (demos, checks) */
  function mockMraid(o) {
    o = o || {};
    var L = {}, st = o.ready === false || o.readyMs > 0 ? 'loading' : 'default', vis = o.viewable !== false;
    var M = {
      __mock: true, opened: [], customClose: [], closes: 0,
      getVersion: function () { return '3.0'; },
      getState: function () { return st; },
      getPlacementType: function () { return 'interstitial'; },
      isViewable: function () { return vis; },
      addEventListener: function (ev, fn) { (L[ev] = L[ev] || []).push(fn); },
      removeEventListener: function (ev, fn) { L[ev] = (L[ev] || []).filter(function (f) { return f !== fn; }); },
      open: function (url) { M.opened.push(String(url)); if (o.onOpen) try { o.onOpen(url); } catch (e) { } },
      close: function () { M.closes++; st = 'hidden'; fire('stateChange', 'hidden'); },
      useCustomClose: function (b) { M.customClose.push(!!b); },
      expand: function () { }, setOrientationProperties: function () { },
      fireReady: function () { if (st !== 'loading') return; st = 'default'; fire('ready'); },
      setViewable: function (b) { b = !!b; if (b === vis) return; vis = b; fire('viewableChange', b); fire('exposureChange', b ? 100 : 0, null, null); }
    };
    function fire(ev) { var a = [].slice.call(arguments, 1); (L[ev] || []).slice().forEach(function (f) { try { f.apply(null, a); } catch (e) { } }); }
    if (o.readyMs > 0 && typeof setTimeout === 'function') setTimeout(M.fireReady, o.readyMs);
    if (o.install !== false && !root.mraid) root.mraid = M;
    return M;
  }

  /* ---------------------------------------------------------------- MRAID link */
  function link(m, onDebug) {
    var S = { m: m || null, ready: true, viewable: true, hidden: false, version: null };
    if (S.m) {
      try { S.version = S.m.getVersion ? S.m.getVersion() : null; } catch (e) { }
      try { S.ready = S.m.getState ? S.m.getState() !== 'loading' : true; } catch (e) { S.ready = true; }
      try { if (S.m.isViewable) S.viewable = !!S.m.isViewable(); } catch (e) { }
      var on = function (ev, fn) { try { S.m.addEventListener(ev, fn); } catch (e) { } };
      on('ready', function () { S.ready = true; try { if (S.m.isViewable) S.viewable = !!S.m.isViewable(); } catch (e) { } onDebug('mraidReady'); });
      on('viewableChange', function (v) { S.viewable = !!v; });
      on('exposureChange', function (pct) { S.viewable = +pct > 0; });
      on('stateChange', function (s) { S.hidden = s === 'hidden'; });
    }
    if (typeof document !== 'undefined' && document.addEventListener) {
      document.addEventListener('visibilitychange', function () { S.docHidden = document.visibilityState === 'hidden'; });
    }
    S.live = function () { return S.ready && S.viewable && !S.hidden && !S.docHidden; };
    return S;
  }

  /* ---------------------------------------------------------------- create */
  function create(o) {
    o = o || {};
    var q = null;
    try { q = new URLSearchParams((root.location && root.location.search) || ''); } catch (e) { q = null; }
    var qget = function (k) { return q ? q.get(k) : null; };
    var hasT = !!(q && q.has('t'));
    var AUTO = o.auto != null ? !!o.auto : (qget('auto') === '1' || (hasT && qget('auto') !== '0'));
    var SKIP = o.skip != null ? !!o.skip : qget('adshell') === '0';
    var L0 = lint({ params: o.params, cta: o.cta });
    var P = L0.params;
    var brand = o.brand || {};
    var bc = brand.colors || {};
    var SK = null;
    try { SK = (o.skin == null || !root.GameDNA_Skin) ? null : root.GameDNA_Skin.resolve(o.skin); } catch (e) { SK = null; }
    var skp = SK && SK.palette && SK.palette.ui ? SK.palette.ui : {};
    var C = {
      primary: isHex(bc.primary) ? bc.primary : (isHex(skp.accent) ? skp.accent : '#e0546f'),
      accent: isHex(bc.accent) ? bc.accent : '#ffc94a',
      ink: isHex(bc.ink) ? bc.ink : '#3a1f2b',
      cream: isHex(bc.cream) ? bc.cream : '#fff6ea',
      bg: Array.isArray(bc.bg) && isHex(bc.bg[0]) && isHex(bc.bg[1]) ? bc.bg : ['#ffe4d6', '#f6b9b0']
    };
    var TX = {
      preroll: 'Tap to play', watch: 'Watch!', oops: 'Oops!', retry: 'Tap to try again', last: 'One more try!', demoWin: 'Like this!',
      turn: 'Your turn!', win: 'You did it!', fail: 'So close!', time: "Time's up!", sub: brand.tagline || '', paused: 'Paused', replay: 'Replay', adTag: 'Playable ad'
    };
    var t0 = o.texts || {}; for (var tk in t0) if (typeof t0[tk] === 'string') TX[tk] = t0[tk];
    var cta = (o.cta && !Array.isArray(o.cta)) ? { label: String(o.cta.label || 'Play now'), url: String(o.cta.url || '') } : { label: 'Play now', url: '' };
    var dbg = typeof o.debug === 'function' ? o.debug : null;
    var errors = 0, warnings = [];
    function debug(ev, info) { if (dbg) try { dbg({ ev: ev, info: info, t: S.T }); } catch (e) { } }
    function cb(name) {
      var f = o[name]; if (typeof f !== 'function') return undefined;
      try { return f.apply(null, [].slice.call(arguments, 1)); } catch (e) { errors++; if (warnings.length < 6) warnings.push(name + ': ' + (e && e.message)); return undefined; }
    }
    var mr = o.mraid !== undefined ? o.mraid : (root.mraid || null);
    var LK = link(mr, function (ev) { debug(ev); });

    var S = {
      phase: 'wait', sub: null, T: 0, phaseT: 0, playMs: 0, startT: null, started: false, tries: 0, finalFail: false,
      taps: 0, inputs: 0, firstInputT: null, lastInputT: null, playStartT: null, handFirstT: null, handVisible: false, idleHints: 0,
      idleOn: false, endReason: null, endT: null, ctaOpens: 0, blockedOpens: 0, pauses: 0, paused: false, replays: 0,
      demo: { ran: false, order: [], interrupted: false }, pendingTap: false, pendingReplay: false, pendingStart: false,
      blockedSteps: 0, steps: 0, focus: null, ctaFlashT: -1e9, winT: null, failT: null
    };

    function setPhase(p, sub) { S.phase = p; S.sub = sub || null; S.phaseT = 0; debug('phase', p + (sub ? ':' + sub : '')); }
    function startPlay() { setPhase('play'); if (S.playStartT == null) S.playStartT = S.T; S.segStartT = S.T; }
    function endCard(reason) {
      if (S.phase === 'end') return;
      setPhase('end'); S.endReason = reason; S.endT = S.T; S.focus = null;
      cb('onSound', 'card'); cb('onEnd', reason); debug('end', reason);
    }
    function retry(kind) {
      cb('onRetry'); cb('onSound', 'retry');
      S.finalFail = false; startPlay(); S.segStartT = S.T;
      debug('retry', kind || 'tap');
    }
    function hostOutcome() { var r = cb('outcome'); return r === 'win' || r === 'fail' ? r : null; }

    /* ----- update: the gate. Returns true when the game may run this step. */
    function update(dt) {
      if (SKIP) return true;
      S.steps++;
      dt = clamp(num(dt, 16.667), 0, 100);
      if (!LK.ready) { S.blockedSteps++; return false; }
      if (!LK.live()) {
        if (S.started && !S.paused) { S.paused = true; S.pauses++; cb('onPause'); debug('pause'); }
        S.blockedSteps++; return false;
      }
      if (S.paused) { S.paused = false; cb('onResume'); debug('resume'); }
      S.T += dt; S.phaseT += dt;
      var go = true;
      switch (S.phase) {
        case 'wait':
          S.started = true; S.startT = S.T; cb('onStart'); debug('start');
          if (P.prerollMs > 0) setPhase('preroll'); else afterPreroll();
          go = false; break;
        case 'preroll':
          if (S.phaseT >= P.prerollMs || S.pendingTap) { S.pendingTap = false; afterPreroll(); }
          go = false; break;
        case 'demo': go = stepDemo(); break;
        case 'turn': if (S.phaseT >= P.turnMs) startPlay(); go = false; break;
        case 'play': {
          S.playMs += dt;
          var r = hostOutcome();
          if (r === 'win') { setPhase('win'); S.winT = S.T; cb('onSound', 'win'); }
          else if (r === 'fail') {
            S.tries++; S.failT = S.T; S.finalFail = S.tries >= P.maxTries || S.playMs >= P.sessionMs;
            setPhase('fail'); S.pendingTap = false; cb('onSound', 'fail');
          } else if (S.playMs >= P.sessionMs || (S.T - S.startT) >= P.capMs) endCard('time');
          break;
        }
        case 'win': if (S.phaseT >= P.winMs) endCard('win'); break;
        case 'fail':
          if (S.finalFail) { if (S.phaseT >= P.failMs) endCard('fail'); }
          else if (S.pendingTap && S.phaseT >= 350) { S.pendingTap = false; retry('tap'); }
          else if (AUTO && S.phaseT >= P.failMs) retry('auto');
          else if (!AUTO && S.phaseT >= P.retryWaitMs) endCard('fail');
          if ((S.T - S.startT) >= P.capMs && S.phase === 'fail') endCard('fail');
          break;
        case 'end':
          if (S.pendingReplay) {
            S.pendingReplay = false; S.replays++; S.tries = 0; S.playMs = 0; S.startT = S.T; S.endReason = null;
            cb('onRetry'); startPlay(); debug('replay');
          }
          go = AUTO; break;
      }
      // hand visibility: a pure function of the state, so ?t=&freeze=1 matches play
      var hv = false;
      if (S.phase === 'play') {
        if (S.firstInputT == null) hv = (S.T - S.segStartT) >= P.handMs;
        else hv = (S.T - S.lastInputT) >= P.idleMs;
      } else if (S.phase === 'demo') hv = S.phaseT >= P.handMs;
      if (hv && S.handFirstT == null) S.handFirstT = S.T;
      if (S.phase === 'play' && S.firstInputT != null) { if (hv && !S.idleOn) { S.idleHints++; debug('idleHint'); } S.idleOn = hv; } else S.idleOn = false;
      S.handVisible = hv;
      if (!go) S.blockedSteps++;
      return go;
    }

    function afterPreroll() {
      if (P.attract === 'on' && typeof o.onDemo === 'function' && S.firstInputT == null) {
        setPhase('demo', 'fail'); S.demo.ran = true; S.demo.order.push('fail'); S.demo.t = 0; cb('onDemo', 'fail');
      } else startPlay();
    }
    function stopDemo(why) { cb('onDemo', null); S.demo.interrupted = why === 'tap'; cb('onRetry'); debug('demoStop', why); }
    function stepDemo() {
      S.demo.t += 0;
      if (S.pendingTap) { S.pendingTap = false; stopDemo('tap'); startPlay(); return false; }
      if (S.phaseT >= P.demoMaxMs && (S.sub === 'fail' || S.sub === 'win')) { stopDemo('timeout'); if (AUTO) { endCard('time'); return true; } setPhase('turn'); return false; }
      var r = hostOutcome();
      if (S.sub === 'fail') { if (r === 'fail') { S.sub = 'oops'; S.subT = S.phaseT; cb('onSound', 'fail'); } return true; }
      if (S.sub === 'oops') { if (S.phaseT - S.subT >= 1300) { cb('onRetry'); S.sub = 'win'; S.demo.order.push('win'); cb('onDemo', 'win'); } return S.phaseT - S.subT < 900; }
      if (S.sub === 'win') { if (r === 'win') { S.sub = 'yay'; S.subT = S.phaseT; cb('onSound', 'win'); } return true; }
      if (S.sub === 'yay') {
        if (S.phaseT - S.subT >= 1400) {
          cb('onDemo', null);
          if (AUTO) { S.playStartT = S.playStartT == null ? S.T : S.playStartT; setPhase('win'); S.phaseT = P.winMs; endCard('win'); return true; }
          cb('onRetry'); setPhase('turn'); return false;
        }
        return true;
      }
      return true;
    }

    /* ----- input (DOM): counted always, consumed only in the shell's own modal moments */
    var listeners = [];
    function note(kind) {
      S.inputs++; S.taps++;
      if (S.phase === 'play' && S.firstInputT == null) S.firstInputT = S.T;
      if (S.firstInputT == null && (S.phase === 'preroll' || S.phase === 'demo')) S.firstInputT = S.T;
      S.lastInputT = S.T;
      debug('input', kind);
    }
    function modal() { return !SKIP && (S.phase === 'fail' || S.phase === 'demo' || (S.phase === 'end' && !AUTO) || S.phase === 'turn'); }
    function onPointerDown(e) {
      if (SKIP) return;
      note('pointer');
      var pt = cssPoint(e);
      if (S.phase === 'preroll' || S.phase === 'demo' || S.phase === 'fail') S.pendingTap = true;
      if (S.phase === 'end') { S.downOn = hitButton(pt); }
      if (modal()) { e.stopImmediatePropagation(); if (e.cancelable) e.preventDefault(); }
    }
    function onPointerUp(e) {
      if (SKIP) return;
      if (S.phase === 'end') {
        var pt = cssPoint(e), b = hitButton(pt);
        if (b && b === S.downOn) activate(b);
        S.downOn = null;
      }
      if (modal()) { e.stopImmediatePropagation(); if (e.cancelable) e.preventDefault(); }
    }
    function onKeyDown(e) {
      if (SKIP || e.repeat) { if (!SKIP && modal()) { e.stopImmediatePropagation(); } return; }
      note('key');
      if (S.phase === 'preroll' || S.phase === 'demo' || S.phase === 'fail') S.pendingTap = true;
      if (S.phase === 'end' && !AUTO) {
        var k = e.key;
        if (k === 'Tab' || k === 'ArrowDown' || k === 'ArrowUp') S.focus = S.focus === 'cta' ? (P.replay === 'on' ? 'replay' : 'cta') : 'cta';
        else if ((k === 'Enter' || k === ' ') && S.focus) activate(S.focus);
        else if (k === 'r' || k === 'R') activate('replay');
      }
      if (modal()) { e.stopImmediatePropagation(); if (e.cancelable) e.preventDefault(); }
    }
    function activate(which) {
      if (which === 'replay') { if (P.replay === 'on') { S.pendingReplay = true; cb('onSound', 'tap'); } return; }
      if (which === 'cta') openCta();
    }
    function openCta() {
      S.ctaFlashT = S.T;
      if (S.phase !== 'end' || (S.T - S.endT) < P.ctaDelayMs || S.taps < 2) { S.blockedOpens++; debug('ctaBlocked', { taps: S.taps, since: S.T - S.endT }); return false; }
      S.ctaOpens++; cb('onSound', 'cta');
      var m = LK.m, url = cta.url;
      if (m && typeof m.open === 'function') { try { m.open(url); } catch (e) { errors++; } }
      else if (typeof root.open === 'function') { try { root.open(url, '_blank'); } catch (e) { errors++; } }
      cb('onCta', url); debug('cta', url);
      return true;
    }
    function attach() {
      if (SKIP || typeof root.addEventListener !== 'function' || listeners.length) return;
      var add = function (ev, fn) { root.addEventListener(ev, fn, true); listeners.push([ev, fn]); };
      add('pointerdown', onPointerDown); add('pointerup', onPointerUp); add('keydown', onKeyDown);
    }

    /* ----- layout */
    var canvas = o.canvas || null, overlay = null, octx = null, bgEl = null, lastStyle = '', VIEW = null;
    function viewport() {
      if (typeof o.viewport === 'function') { var v = o.viewport(); if (v) return v; }
      return { w: (root.innerWidth || 390), h: (root.innerHeight || 844), dpr: root.devicePixelRatio || 1 };
    }
    function layout() {
      var vp = viewport(), W = vp.w, H = vp.h, cw = (canvas && canvas.width) || 320, ch = (canvas && canvas.height) || 180;
      var portrait = H >= W, framed = P.frame !== 'off';
      var L = { W: W, H: H, dpr: Math.min(3, vp.dpr || 1), portrait: portrait, framed: framed };
      if (framed) {
        var pix = P.pixel === 'on' || (P.pixel === 'auto' && cw <= 480);
        var fit = function (hh, fh) { var aw = W - 16, ah = H - hh - fh - 12, s = Math.min(aw / cw, ah / ch); if (pix && s >= 2) s = Math.floor(s); return { s: s, aw: aw, ah: ah }; };
        L.headH = portrait ? 66 : 6; L.footH = portrait ? 86 : 0;
        var F = fit(L.headH, L.footH);
        if (!portrait && (W - cw * F.s) / 2 < 190) { L.headH = H < 500 ? 48 : 58; F = fit(L.headH, 0); }
        var s = F.s, ah = F.ah;
        var gw = Math.round(cw * s), gh = Math.round(ch * s);
        L.game = { x: Math.round((W - gw) / 2), y: Math.round(L.headH + 6 + (ah - gh) / 2), w: gw, h: gh };
        L.pix = pix; L.side = portrait || L.headH > 6 ? 0 : L.game.x;
      } else {
        var r = canvas && canvas.getBoundingClientRect ? canvas.getBoundingClientRect() : { left: 0, top: 0, width: W, height: H };
        L.game = { x: r.left, y: r.top, w: r.width || W, h: r.height || H }; L.headH = 0; L.footH = 0;
      }
      L.scale = L.game.w / cw; L.cw = cw; L.ch = ch;
      return L;
    }
    function applyFrame(L) {
      if (!L.framed || !canvas || !canvas.style || typeof document === 'undefined') return;
      var key = [L.W, L.H, L.game.x, L.game.y, L.game.w, L.game.h, L.pix].join(',');
      if (key === lastStyle) return; lastStyle = key;
      if (!bgEl) {
        bgEl = document.createElement('div'); bgEl.setAttribute('data-gamedna', 'ad-shell-bg');
        var b = bgEl.style; b.position = 'fixed'; b.left = '0'; b.top = '0'; b.right = '0'; b.bottom = '0'; b.zIndex = '2147482000';
        b.background = 'radial-gradient(circle at 14px 14px, ' + rgba('#ffffff', 0.32) + ' 3px, rgba(255,255,255,0) 4px) 0 0 / 30px 30px, linear-gradient(180deg,' + C.bg[0] + ',' + C.bg[1] + ')';
        (document.body || document.documentElement).appendChild(bgEl);
        try { document.documentElement.style.overflow = 'hidden'; if (document.body) document.body.style.overflow = 'hidden'; } catch (e) { }
      }
      var s = canvas.style;
      s.position = 'fixed'; s.left = L.game.x + 'px'; s.top = L.game.y + 'px'; s.width = L.game.w + 'px'; s.height = L.game.h + 'px';
      s.margin = '0'; s.zIndex = '2147482001'; s.maxWidth = 'none'; s.maxHeight = 'none';
      s.imageRendering = L.pix ? 'pixelated' : 'auto'; s.borderRadius = '14px';
      s.boxShadow = '0 10px 28px ' + rgba(C.ink, 0.28) + ', 0 0 0 3px ' + rgba('#ffffff', 0.85);
    }
    function ensureOverlay(L) {
      if (typeof document === 'undefined') return null;
      if (!overlay) {
        overlay = document.createElement('canvas'); overlay.setAttribute('data-gamedna', 'ad-shell'); overlay.setAttribute('aria-hidden', 'true');
        var st = overlay.style; st.position = 'fixed'; st.left = '0'; st.top = '0'; st.pointerEvents = 'none'; st.zIndex = '2147482002'; st.margin = '0';
        (document.body || document.documentElement).appendChild(overlay); octx = overlay.getContext('2d');
      }
      var bw = Math.round(L.W * L.dpr), bh = Math.round(L.H * L.dpr);
      if (overlay.width !== bw || overlay.height !== bh) { overlay.width = bw; overlay.height = bh; }
      overlay.style.width = L.W + 'px'; overlay.style.height = L.H + 'px';
      return octx;
    }
    function cssPoint(e) { return { x: e && e.clientX != null ? e.clientX : -1, y: e && e.clientY != null ? e.clientY : -1 }; }
    function hitButton(pt) {
      var R = drawnRects; for (var i = 0; i < R.length; i++) { var r = R[i]; if ((r.kind === 'cta' || r.kind === 'replay') && pt.x >= r.x && pt.x <= r.x + r.w && pt.y >= r.y && pt.y <= r.y + r.h) return r.kind; }
      return null;
    }
    function toCss(L, x, y) { return { x: L.game.x + x * L.scale, y: L.game.y + y * L.scale }; }

    /* ----- drawing */
    var drawnRects = [];
    function rec(kind, x, y, w, h, text) { drawnRects.push({ kind: kind, x: x, y: y, w: w, h: h, text: text || null }); }
    function font(sz, w) { return (w || 800) + ' ' + Math.round(sz) + 'px ' + FONT; }
    function rr(g, x, y, w, h, r) { r = Math.min(r, w / 2, h / 2); g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
    function fitText(g, str, sz, maxW, w) { g.font = font(sz, w); while (sz > 9 && g.measureText(str).width > maxW) { sz -= 1; g.font = font(sz, w); } return sz; }
    function label(g, str, x, y, sz, col, align, w, maxW, stroke) {
      sz = fitText(g, str, sz, maxW || 9999, w); g.textAlign = align || 'center'; g.textBaseline = 'middle';
      if (stroke) { g.lineJoin = 'round'; g.lineWidth = Math.max(3, sz * 0.22); g.strokeStyle = stroke; g.strokeText(str, x, y); }
      g.fillStyle = col; g.fillText(str, x, y);
      var tw = g.measureText(str).width, lx = align === 'left' ? x : align === 'right' ? x - tw : x - tw / 2;
      rec('text', lx, y - sz * 0.6, tw, sz * 1.2, str);
      return sz;
    }
    function badge(g, cx, cy, r) {
      g.save();
      g.shadowColor = rgba(C.ink, 0.3); g.shadowBlur = r * 0.35; g.shadowOffsetY = r * 0.12;
      g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fillStyle = '#ffffff'; g.fill();
      g.restore();
      if (brand.logo && brand.logo.complete !== false && brand.logo.width) {
        g.save(); g.beginPath(); g.arc(cx, cy, r * 0.9, 0, Math.PI * 2); g.clip();
        g.drawImage(brand.logo, cx - r * 0.9, cy - r * 0.9, r * 1.8, r * 1.8); g.restore();
      } else {
        var gr = g.createLinearGradient(cx, cy - r, cx, cy + r); gr.addColorStop(0, mix(C.primary, '#ffffff', 0.18)); gr.addColorStop(1, mix(C.primary, C.ink, 0.25));
        g.beginPath(); g.arc(cx, cy, r * 0.86, 0, Math.PI * 2); g.fillStyle = gr; g.fill();
        g.beginPath(); g.arc(cx, cy, r * 0.72, 0, Math.PI * 2); g.lineWidth = Math.max(1, r * 0.05); g.strokeStyle = rgba(C.cream, 0.55); g.stroke();
        g.font = font(r * (String(brand.monogram || 'A').length > 1 ? 0.68 : 0.9), 900); g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillStyle = C.cream; g.fillText(String(brand.monogram || (brand.name || 'A').charAt(0)).slice(0, 2), cx, cy + r * 0.04);
        // a small accent star on the ring
        star(g, cx + r * 0.62, cy - r * 0.62, r * 0.2, C.accent);
      }
      rec('logo', cx - r, cy - r, 2 * r, 2 * r);
    }
    function star(g, x, y, r, col) {
      g.beginPath();
      for (var i = 0; i < 10; i++) { var a = -Math.PI / 2 + i * Math.PI / 5, rr2 = i % 2 ? r * 0.45 : r; g.lineTo(x + Math.cos(a) * rr2, y + Math.sin(a) * rr2); }
      g.closePath(); g.fillStyle = col; g.fill(); g.lineWidth = Math.max(1, r * 0.18); g.strokeStyle = '#ffffff'; g.stroke();
    }
    function hand(g, x, y, s, press, alpha) {
      // a cartoon pointing hand; fingertip at (x, y), hand body below-right; s = size in css px (about 64)
      g.save(); g.globalAlpha = alpha; g.translate(x, y); var k = s / 100 * (1 - press * 0.08); g.scale(k, k); g.rotate(-0.35);
      var path = function () {
        g.beginPath();
        g.moveTo(-9, 4); g.bezierCurveTo(-10, -6, 10, -6, 9, 4);              // fingertip
        g.lineTo(11, 52);                                                         // index finger right side
        g.bezierCurveTo(20, 46, 32, 50, 31, 60);                                  // middle knuckle
        g.bezierCurveTo(40, 55, 51, 60, 49, 70);                                  // ring knuckle
        g.bezierCurveTo(58, 67, 66, 74, 62, 84);                                  // little finger
        g.bezierCurveTo(62, 104, 52, 120, 30, 124);                               // heel of the hand
        g.bezierCurveTo(8, 127, -14, 116, -22, 98);                               // wrist side
        g.bezierCurveTo(-30, 86, -40, 74, -42, 64);                               // thumb outer
        g.bezierCurveTo(-44, 54, -34, 50, -27, 58);                               // thumb tip
        g.bezierCurveTo(-22, 63, -16, 70, -11, 72);                               // thumb inner
        g.lineTo(-9, 4); g.closePath();
      };
      g.save(); g.translate(5, 7); path(); g.fillStyle = rgba(C.ink, 0.28); g.fill(); g.restore();   // drop shadow
      path(); g.lineJoin = 'round'; g.lineWidth = 9; g.strokeStyle = C.ink; g.stroke();
      var gr = g.createLinearGradient(-40, 0, 60, 120); gr.addColorStop(0, '#ffffff'); gr.addColorStop(1, '#e9e2ef');
      path(); g.fillStyle = gr; g.fill();
      g.strokeStyle = rgba(C.ink, 0.55); g.lineWidth = 3.5; g.lineCap = 'round';
      g.beginPath(); g.moveTo(31, 60); g.bezierCurveTo(29, 70, 27, 78, 24, 84); g.stroke();                 // finger creases
      g.beginPath(); g.moveTo(49, 70); g.bezierCurveTo(47, 78, 44, 86, 40, 92); g.stroke();
      g.beginPath(); g.moveTo(-3, 30); g.lineTo(3, 30); g.stroke();                                         // index knuckle line
      g.fillStyle = rgba('#ffffff', 0.9); g.beginPath(); g.ellipse(-2, 10, 3, 6, 0, 0, Math.PI * 2); g.fill();  // nail shine
      g.restore();
    }
    function pill(g, x, y, w, h, fill, edge) { rr(g, x, y, w, h, h / 2); g.fillStyle = fill; g.fill(); if (edge) { g.lineWidth = 2; g.strokeStyle = edge; g.stroke(); } }
    function confetti(g, L, t, seed, n) {
      var cols = [C.primary, C.accent, '#7fd6c2', '#ffffff', '#8fb3ff'];
      for (var i = 0; i < n; i++) {
        var a = hash(seed * 977 + i * 31), b = hash(seed * 131 + i * 7 + 1), c = hash(i * 53 + seed);
        var x = L.W * (0.1 + 0.8 * a) + Math.sin(t * 0.004 + i) * 14, vy = 0.16 + 0.22 * b, y = -20 + (t * vy) % (L.H + 40) - c * 220;
        if (y < -20) continue;
        g.save(); g.translate(x, y); g.rotate(t * 0.006 * (b - 0.5) * 4 + i);
        g.fillStyle = cols[i % cols.length]; g.fillRect(-5, -3, 10, 6); g.restore();
      }
    }

    function drawHeader(g, L) {
      if (!L.framed) return;
      if (L.side) { sideStatus(g, L); return; }
      var h = L.headH, W = L.W;
      var gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, rgba('#ffffff', 0.9)); gr.addColorStop(1, rgba(C.cream, 0.82));
      g.fillStyle = gr; g.fillRect(0, 0, W, h);
      g.fillStyle = rgba(C.primary, 0.9); g.fillRect(0, h - 3, W, 3);
      rec('header', 0, 0, W, h);
      var r = h * 0.3, cx = 14 + r, cy = h / 2 - 1;
      badge(g, cx, cy, r);
      var tx = cx + r + 10, ringR = h * 0.27, ringX = W - 14 - ringR, showT = S.phase === 'play' || S.phase === 'fail' || S.phase === 'win';
      var hx = ringX - ringR - 14 - (P.maxTries - 0.5) * 19, maxW = (showT ? hx - 12 : ringX - ringR - 14) - tx;
      if (showT) {
        var triesLeft = Math.max(0, P.maxTries - S.tries);
        for (var hi = 0; hi < P.maxTries; hi++) heart(g, hx + hi * 19, cy, 7.5, hi < triesLeft ? C.primary : rgba(C.ink, 0.18));
        rec('tries', hx - 10, cy - 9, P.maxTries * 19, 18);
      }
      label(g, brand.name || 'Brand', tx, cy - (TX.sub ? 9 : 0), 17, C.ink, 'left', 800, maxW);
      if (TX.sub) label(g, TX.sub, tx, cy + 11, 12, mix(C.ink, '#ffffff', 0.35), 'left', 600, maxW);
      // session ring
      var left = Math.max(0, P.sessionMs - S.playMs), frac = left / P.sessionMs;
      g.beginPath(); g.arc(ringX, cy, ringR, 0, Math.PI * 2); g.fillStyle = '#ffffff'; g.fill();
      g.lineWidth = 4; g.strokeStyle = rgba(C.ink, 0.12); g.stroke();
      g.beginPath(); g.arc(ringX, cy, ringR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac); g.strokeStyle = frac < 0.2 ? '#e2483d' : C.primary; g.lineCap = 'round'; g.stroke(); g.lineCap = 'butt';
      label(g, String(Math.ceil(left / 1000)), ringX, cy + 1, 14, C.ink, 'center', 800, ringR * 1.6);
      rec('timer', ringX - ringR, cy - ringR, ringR * 2, ringR * 2);
    }
    function sideStatus(g, L) {
      // landscape with side room: session ring and tries on the right panel (no header bar)
      var rx = L.W - L.side / 2, ry = L.headH + (L.H - L.headH) / 2 - 110, ringR = 26;
      var left = Math.max(0, P.sessionMs - S.playMs), frac = left / P.sessionMs;
      g.beginPath(); g.arc(rx, ry, ringR, 0, Math.PI * 2); g.fillStyle = '#ffffff'; g.fill(); g.lineWidth = 5; g.strokeStyle = rgba(C.ink, 0.12); g.stroke();
      g.beginPath(); g.arc(rx, ry, ringR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac); g.strokeStyle = frac < 0.2 ? '#e2483d' : C.primary; g.lineCap = 'round'; g.stroke(); g.lineCap = 'butt';
      label(g, String(Math.ceil(left / 1000)), rx, ry + 1, 17, C.ink, 'center', 800, ringR * 1.6);
      rec('timer', rx - ringR, ry - ringR, ringR * 2, ringR * 2);
      if (S.phase === 'play' || S.phase === 'fail' || S.phase === 'win') {
        var triesLeft = Math.max(0, P.maxTries - S.tries), hx = rx - (P.maxTries - 1) * 11;
        for (var hi = 0; hi < P.maxTries; hi++) heart(g, hx + hi * 22, ry + ringR + 24, 8.5, hi < triesLeft ? C.primary : rgba(C.ink, 0.18));
        rec('tries', hx - 12, ry + ringR + 14, P.maxTries * 22, 20);
      }
    }
    function captionPill(g, cxp, py, maxW, caption) {
      g.font = font(16, 800); var tw = Math.min(maxW, g.measureText(caption).width + 40), ph = 36, px = cxp - tw / 2;
      g.save(); g.shadowColor = rgba(C.ink, 0.22); g.shadowBlur = 10; g.shadowOffsetY = 3; pill(g, px, py, tw, ph, '#ffffff'); g.restore();
      pill(g, px, py, tw, ph, 'rgba(0,0,0,0)', rgba(C.primary, 0.5));
      label(g, caption, cxp, py + ph / 2 + 1, 16, C.ink, 'center', 800, tw - 24);
      rec('caption', px, py, tw, ph, caption);
    }
    function drawFooter(g, L, caption) {
      if (!L.framed) return;
      var W = L.W, H = L.H, G = L.game, tag = TX.adTag + ' \u00b7 ' + (brand.name || '');
      if (L.portrait) {
        if (caption) captionPill(g, W / 2, H - 24 - 36 - (L.footH - 60) / 2, W - 48, caption);
        label(g, tag, W / 2, H - 10, 10, rgba(C.ink, 0.55), 'center', 600, W - 40);
        return;
      }
      if (L.side >= 190) {
        // landscape with room: brand panel on the left, the instruction on the right
        var lx = L.side / 2, my = L.headH + (H - L.headH) / 2;
        badge(g, lx, my - 46, 38);
        label(g, brand.name || '', lx, my + 10, 20, C.ink, 'center', 900, L.side - 36);
        if (TX.sub) label(g, TX.sub, lx, my + 36, 13, mix(C.ink, '#ffffff', 0.3), 'center', 600, L.side - 36);
        label(g, tag, lx, H - 14, 11, rgba(C.ink, 0.55), 'center', 600, L.side - 30);
        if (caption) captionPill(g, W - L.side / 2, my - 18, L.side - 30, caption);
      } else {
        if (caption) captionPill(g, G.x + G.w / 2, G.y + G.h - 50, G.w - 16, caption);
      }
    }
    function heart(g, x, y, r, col) {
      g.beginPath(); g.moveTo(x, y + r * 0.9);
      g.bezierCurveTo(x - r * 1.6, y - r * 0.2, x - r * 0.7, y - r * 1.3, x, y - r * 0.4);
      g.bezierCurveTo(x + r * 0.7, y - r * 1.3, x + r * 1.6, y - r * 0.2, x, y + r * 0.9);
      g.fillStyle = col; g.fill();
    }
    function dim(g, L, a) { var G = L.game; rr(g, G.x, G.y, G.w, G.h, 14); g.fillStyle = rgba(C.ink, a); g.fill(); }
    function bigWord(g, L, word, t, col, wobble) {
      var G = L.game, cx = G.x + G.w / 2, cy = G.y + G.h * 0.3, sz = Math.min(64, G.w * 0.16, L.W * 0.15);
      var sc = spring(t / 420);
      g.save(); g.translate(cx, cy); g.rotate(wobble ? Math.sin(t * 0.012) * 0.06 : -0.04); g.scale(sc, sc);
      g.font = font(sz, 900); g.textAlign = 'center'; g.textBaseline = 'middle';
      g.lineJoin = 'round'; g.lineWidth = sz * 0.28; g.strokeStyle = C.ink; g.strokeText(word, 0, 0);
      g.lineWidth = sz * 0.12; g.strokeStyle = '#ffffff'; g.strokeText(word, 0, 0);
      g.fillStyle = col; g.fillText(word, 0, 0);
      g.restore();
      g.font = font(sz, 900); var tw = g.measureText(word).width;
      rec('banner', cx - tw / 2, cy - sz * 0.7, tw, sz * 1.4, word);
      return cy + sz * 0.8;
    }
    function drawHand(g, L, t) {
      var h = cb('hint'); if (!h || !isFinite(h.x) || !isFinite(h.y)) return null;
      var p = toCss(L, h.x, h.y), G = L.game;
      p.x = clamp(p.x, G.x + 6, G.x + G.w - 6); p.y = clamp(p.y, G.y + 6, G.y + G.h - 6);
      var size = clamp(Math.min(L.W, L.H) * 0.17, 54, 92), cyc = (t % 1200) / 1200, press = 0, ox = 0, oy = 0, ring = -1;
      var gest = h.gesture || 'tap';
      if (gest === 'swipe') {
        var dx = num(h.dx, 60) * L.scale, dy = num(h.dy, 0) * L.scale, m = ease(clamp((cyc - 0.15) / 0.6, 0, 1));
        ox = dx * m; oy = dy * m; press = cyc > 0.1 && cyc < 0.8 ? 1 : 0;
        if (press) { g.save(); g.lineCap = 'round'; g.strokeStyle = rgba('#ffffff', 0.75); g.lineWidth = 10; g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(p.x + ox, p.y + oy); g.stroke(); g.restore(); }
      } else if (gest === 'hold') {
        press = cyc > 0.15 && cyc < 0.85 ? 1 : 0; ring = press ? (cyc - 0.15) / 0.7 : -1;
      } else {
        press = cyc > 0.35 && cyc < 0.55 ? 1 : 0; ring = cyc > 0.35 && cyc < 0.85 ? (cyc - 0.35) / 0.5 : -1;
        oy = cyc < 0.35 ? (1 - ease(cyc / 0.35)) * 18 : 0; ox = oy * 0.5;
      }
      if (ring >= 0) {
        g.save(); g.globalAlpha = 1 - ring; g.lineWidth = 4; g.strokeStyle = '#ffffff';
        g.beginPath(); g.arc(p.x, p.y, 8 + ring * size * 0.45, 0, Math.PI * 2); g.stroke();
        g.lineWidth = 2; g.strokeStyle = C.primary; g.beginPath(); g.arc(p.x, p.y, 4 + ring * size * 0.3, 0, Math.PI * 2); g.stroke(); g.restore();
      }
      var fade = clamp(t / 250, 0, 1);
      hand(g, p.x + ox, p.y + oy, size, press, fade);
      rec('hand', p.x + ox - size * 0.45, p.y + oy - 6, size * 1.1, size * 1.3);
      return h.text || null;
    }
    function drawCard(g, L) {
      var t = S.phaseT, G = L.game, W = L.W, H = L.H;
      // the game, blurred, behind a brand veil
      g.save();
      g.fillStyle = rgba(C.ink, 0.42 * ease(t / 300)); g.fillRect(0, 0, W, H);
      g.restore();
      if (S.endReason === 'win') confetti(g, L, t, 7, 70);
      // the card fits its content and leaves the finished game in view where there is room:
      // landscape with a wide side panel -> in the right panel; tall portrait -> at the top, the game's lower half stays visible
      var full = 92 + 44 + 28 + 32 + 24 + 18 + 22 + 58 + 48 + 18, cw, chh, cx, cy;
      if (L.side >= 300) { cw = Math.min(360, L.side - 28); chh = Math.min(full, H - 32); cx = W - L.side / 2 - cw / 2; cy = (H - chh) / 2; }
      else { cw = Math.min(360, W - 32); chh = Math.min(full, H - 32); cx = (W - cw) / 2; cy = L.portrait && H - chh > 360 ? Math.max(16, L.game.y - 54) : (H - chh) / 2; }
      var CX = cx + cw / 2, compact = chh < full - 10, hb = compact ? 58 : 92, br = compact ? 30 : 44;
      var sc = 0.7 + 0.3 * spring(t / 520), pcx = cx + cw / 2, pcy = cy + chh / 2;
      g.save(); g.translate(pcx, pcy); g.scale(sc, sc); g.translate(-pcx, -pcy); g.globalAlpha = clamp(t / 180, 0, 1);
      g.save(); g.shadowColor = rgba(C.ink, 0.45); g.shadowBlur = 30; g.shadowOffsetY = 10; rr(g, cx, cy, cw, chh, 26); g.fillStyle = C.cream; g.fill(); g.restore();
      var hg = g.createLinearGradient(0, cy, 0, cy + 120); hg.addColorStop(0, mix(C.primary, '#ffffff', 0.15)); hg.addColorStop(1, C.primary);
      g.save(); rr(g, cx, cy, cw, chh, 26); g.clip(); g.fillStyle = hg; g.fillRect(cx, cy, cw, hb);
      g.fillStyle = rgba('#ffffff', 0.12); for (var i = 0; i < 7; i++) { g.beginPath(); g.arc(cx + 30 + i * 52, cy + hb, 26, 0, Math.PI * 2); g.fill(); }
      g.restore();
      rec('card', cx, cy, cw, chh);
      badge(g, CX, cy + hb, br);
      var head = S.endReason === 'win' ? TX.win : S.endReason === 'fail' ? TX.fail : TX.time;
      var bw = cw - 48, bh = compact ? 52 : 58, bx = cx + 24, by = cy + chh - (P.replay === 'on' ? (compact ? 96 : 112) : 84);
      var y = cy + hb + br + (compact ? 24 : 28), room = function (hh) { return y + hh <= by - 8; };
      label(g, head, CX, y, compact ? 26 : 30, C.ink, 'center', 900, cw - 40);
      y += compact ? 28 : 32;
      var sc2 = cb('score');
      if (sc2 && room(12)) { label(g, String(sc2), CX, y, 15, mix(C.ink, '#ffffff', 0.25), 'center', 700, cw - 40); y += 24; }
      if (room(10)) { label(g, brand.name || '', CX, y, 14, C.primary, 'center', 800, cw - 40); y += 18; }
      if (TX.sub && room(8)) label(g, TX.sub, CX, y, 13, mix(C.ink, '#ffffff', 0.35), 'center', 600, cw - 40);
      // the ONE call to action
      var pulse = 1 + 0.035 * Math.sin(t * 0.008), flash = S.T - S.ctaFlashT < 160;
      g.save(); g.translate(bx + bw / 2, by + bh / 2); g.scale(flash ? 0.96 : pulse, flash ? 0.96 : pulse); g.translate(-(bx + bw / 2), -(by + bh / 2));
      g.save(); g.shadowColor = rgba(mix(C.primary, C.ink, 0.4), 0.55); g.shadowBlur = 0; g.shadowOffsetY = 5; rr(g, bx, by, bw, bh, bh / 2);
      var bg2 = g.createLinearGradient(0, by, 0, by + bh); bg2.addColorStop(0, mix(C.accent, '#ffffff', 0.25)); bg2.addColorStop(1, mix(C.accent, C.primary, 0.35));
      g.fillStyle = bg2; g.fill(); g.restore();
      g.save(); rr(g, bx, by, bw, bh, bh / 2); g.clip();
      var sh = ((t * 0.35) % (bw * 2.2)) - bw * 0.6; g.fillStyle = rgba('#ffffff', 0.35);
      g.beginPath(); g.moveTo(bx + sh, by); g.lineTo(bx + sh + 34, by); g.lineTo(bx + sh + 6, by + bh); g.lineTo(bx + sh - 28, by + bh); g.closePath(); g.fill();
      g.fillStyle = rgba('#ffffff', 0.28); g.fillRect(bx, by, bw, bh * 0.42);
      g.restore();
      if (S.focus === 'cta') { rr(g, bx - 5, by - 5, bw + 10, bh + 10, bh / 2 + 5); g.lineWidth = 3; g.strokeStyle = C.ink; g.stroke(); }
      label(g, cta.label, bx + bw / 2 - 12, by + bh / 2 + 1, 21, C.ink, 'center', 900, bw - 70);
      g.fillStyle = C.ink; g.beginPath(); var ax = bx + bw - 34, ay = by + bh / 2; g.moveTo(ax - 7, ay - 9); g.lineTo(ax + 5, ay); g.lineTo(ax - 7, ay + 9); g.lineWidth = 4; g.strokeStyle = C.ink; g.lineCap = 'round'; g.lineJoin = 'round'; g.stroke(); g.lineCap = 'butt';
      g.restore();
      rec('cta', bx, by, bw, bh, cta.label);
      if (P.replay === 'on') {
        var ry = by + bh + (compact ? 24 : 30);
        g.font = font(15, 700); var rw = g.measureText(TX.replay).width + 30;
        g.save(); g.lineWidth = 2.5; g.strokeStyle = mix(C.ink, '#ffffff', 0.3); g.beginPath(); g.arc(CX - rw / 2 + 8, ry, 6.5, -0.4, Math.PI * 1.55); g.stroke();
        g.fillStyle = mix(C.ink, '#ffffff', 0.3); g.beginPath(); g.moveTo(CX - rw / 2 + 13, ry - 9); g.lineTo(CX - rw / 2 + 16, ry - 2); g.lineTo(CX - rw / 2 + 9, ry - 3); g.fill(); g.restore();
        label(g, TX.replay, CX + 10, ry + 1, 15, mix(C.ink, '#ffffff', 0.3), 'center', 700, cw - 60);
        if (S.focus === 'replay') { rr(g, CX - rw / 2 - 8, ry - 16, rw + 16, 32, 16); g.lineWidth = 2; g.strokeStyle = C.ink; g.stroke(); }
        rec('replay', CX - rw / 2 - 8, ry - 18, rw + 16, 36, TX.replay);
      }
      g.restore();
      // card scale affects hit rects: they are recorded unscaled (the card settles at scale 1 within ~0.5 s, before ctaDelayMs ends)
    }

    function draw() {
      if (SKIP) return;
      drawnRects = [];
      var L = layout(); VIEW = L;
      applyFrame(L);
      var g = o.ctx2d || ensureOverlay(L);   // ctx2d: draw into a given context instead (headless checks)
      if (!g) return;
      g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, overlay ? overlay.width : L.W * L.dpr, overlay ? overlay.height : L.H * L.dpr);
      g.setTransform(L.dpr, 0, 0, L.dpr, 0, 0);
      g.save();   // every frame starts from the same context state (line joins, alpha), so ?t=&freeze=1 equals live play
      g.lineJoin = 'miter'; g.lineCap = 'butt'; g.globalAlpha = 1; g.shadowBlur = 0; g.shadowOffsetY = 0;
      try { paint(g, L); } catch (e) { errors++; if (warnings.length < 6) warnings.push('draw: ' + (e && e.message)); }
      g.restore();
    }
    function paint(g, L) {
      var caption = null, G = L.game, t = S.phaseT;
      if (S.phase !== 'end') drawHeader(g, L);
      if (!LK.ready || S.phase === 'wait') {
        dim(g, L, 0.35); caption = null;
      } else if (S.phase === 'preroll') {
        dim(g, L, 0.42 * (1 - clamp((t - P.prerollMs + 300) / 300, 0, 1)));
        var cy = G.y + G.h * 0.22, r = Math.min(56, G.w * 0.16) * spring(t / 500);
        if (r > 2) badge(g, G.x + G.w / 2, cy, r);
        if (t > 200) label(g, brand.name || '', G.x + G.w / 2, cy + Math.min(56, G.w * 0.16) + 24, 24, '#ffffff', 'center', 900, G.w - 30, C.ink);
        caption = TX.preroll;
      } else if (S.phase === 'demo') {
        var word = S.sub === 'oops' ? TX.oops : S.sub === 'yay' ? TX.demoWin : TX.watch;
        if (S.sub === 'oops' || S.sub === 'yay') bigWord(g, L, word, S.phaseT - S.subT, S.sub === 'oops' ? '#ff8a5c' : C.accent, S.sub === 'oops');
        else { g.font = font(15, 800); var ww = g.measureText(word).width + 30; pill(g, G.x + G.w / 2 - ww / 2, G.y + 10, ww, 30, rgba(C.ink, 0.72)); label(g, word, G.x + G.w / 2, G.y + 26, 15, '#ffffff', 'center', 800, ww); }
        if (S.handVisible && S.sub !== 'oops' && S.sub !== 'yay') { var c1 = drawHand(g, L, t - P.handMs); caption = c1 || TX.preroll; }
        else caption = TX.preroll;
      } else if (S.phase === 'turn') {
        dim(g, L, 0.25); bigWord(g, L, TX.turn, t, C.accent, false);
      } else if (S.phase === 'play') {
        if (S.handVisible && !S.paused) {
          var since = S.firstInputT == null ? S.T - S.segStartT - P.handMs : S.T - S.lastInputT - P.idleMs;
          caption = drawHand(g, L, since);
        }
        if (!caption) { var hh = cb('hint'); caption = hh && hh.text ? hh.text : null; }
      } else if (S.phase === 'win') {
        confetti(g, L, t, 3, 46); bigWord(g, L, TX.win, t, C.accent, false);
      } else if (S.phase === 'fail') {
        if (t > 250) {
          dim(g, L, 0.3 * clamp((t - 250) / 200, 0, 1));
          var by = bigWord(g, L, TX.oops, t - 250, '#ff8a5c', true);
          if (!S.finalFail && t > 600) {
            var tx = S.tries === P.maxTries - 1 ? TX.last + ' ' + TX.retry : TX.retry;
            g.font = font(17, 800); var tw = Math.min(G.w - 20, g.measureText(tx).width + 40);
            var pulse = 1 + 0.04 * Math.sin(t * 0.01);
            g.save(); g.translate(G.x + G.w / 2, by + 30); g.scale(pulse, pulse);
            pill(g, -tw / 2, -19, tw, 38, C.primary, '#ffffff'); g.restore();
            label(g, tx, G.x + G.w / 2, by + 31, 17, '#ffffff', 'center', 800, tw - 24);
            rec('retry', G.x + G.w / 2 - tw / 2, by + 11, tw, 38, tx);
          }
        }
        caption = null;   // the banner itself says what to do
      } else if (S.phase === 'end') {
        drawCard(g, L); return;
      }
      if (S.paused) {
        dim(g, L, 0.5);
        var px = G.x + G.w / 2, py = G.y + G.h / 2;
        g.beginPath(); g.arc(px, py, 30, 0, Math.PI * 2); g.fillStyle = rgba('#ffffff', 0.92); g.fill();
        g.fillStyle = C.ink; rr(g, px - 11, py - 13, 8, 26, 3); g.fill(); rr(g, px + 3, py - 13, 8, 26, 3); g.fill();
        label(g, TX.paused, px, py + 48, 16, '#ffffff', 'center', 800, G.w - 20, C.ink);
      }
      drawFooter(g, L, caption);
    }

    function sizeReport() {
      var html = '', res = [];
      try { html = '<!doctype html>' + document.documentElement.outerHTML; } catch (e) { }
      var m = measureHtml(html), extBytes = 0;
      try {
        (root.performance && root.performance.getEntriesByType ? root.performance.getEntriesByType('resource') : []).forEach(function (r) {
          if (/^data:/.test(r.name)) return; res.push(r.name); extBytes += r.decodedBodySize || r.transferSize || 0;
        });
      } catch (e) { }
      var total = m.bytes + extBytes;
      return { bytes: total, inlineBytes: m.bytes, externalBytes: extBytes, budgetBytes: P.budgetBytes, external: m.external.concat(res), ok: total <= P.budgetBytes && m.external.length === 0 && res.length === 0 };
    }

    var inst = {
      version: VERSION,
      update: update,
      draw: draw,
      blocking: function () { return !SKIP && (!LK.live() || S.phase === 'wait' || S.phase === 'preroll' || S.phase === 'turn' || (S.phase === 'end' && !AUTO)); },
      skipped: function () { return SKIP; },
      phase: function () { return S.phase; },
      state: function () {
        return { phase: S.phase, sub: S.sub, T: Math.round(S.T), playMs: Math.round(S.playMs), sessionMs: P.sessionMs, tries: S.tries, maxTries: P.maxTries,
          taps: S.taps, inputs: S.inputs, startT: S.startT, playStartT: S.playStartT, firstInputT: S.firstInputT, lastInputT: S.lastInputT,
          handFirstT: S.handFirstT, handVisible: S.handVisible, idleHints: S.idleHints, endReason: S.endReason, endT: S.endT,
          ctaOpens: S.ctaOpens, blockedOpens: S.blockedOpens, pauses: S.pauses, paused: S.paused, ready: LK.ready, viewable: LK.live(),
          replays: S.replays, demo: { ran: S.demo.ran, order: S.demo.order.slice(), interrupted: S.demo.interrupted }, auto: AUTO,
          blockedSteps: S.blockedSteps, steps: S.steps, mraid: !!LK.m, mraidVersion: LK.version, params: P, cta: cta, version: VERSION };
      },
      lastDrawn: function () { return drawnRects.slice(); },
      view: function () { return VIEW; },
      toNative: function (r) { var L = VIEW; if (!L) return null; return { x: (r.x - L.game.x) / L.scale, y: (r.y - L.game.y) / L.scale, w: r.w / L.scale, h: r.h / L.scale }; },
      tap: function (x, y) { var e = { clientX: x, clientY: y, stopImmediatePropagation: function () { }, cancelable: false, preventDefault: function () { } }; onPointerDown(e); onPointerUp(e); },
      key: function (k) { onKeyDown({ key: k, repeat: false, stopImmediatePropagation: function () { }, cancelable: false, preventDefault: function () { } }); },
      layout: function () { VIEW = layout(); return VIEW; },
      sizeReport: sizeReport,
      lint: function () { return L0; },
      debug: function () { return { errors: errors, warnings: warnings.slice() }; },
      destroy: function () {
        listeners.forEach(function (l) { root.removeEventListener(l[0], l[1], true); }); listeners = [];
        if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay); if (bgEl && bgEl.parentNode) bgEl.parentNode.removeChild(bgEl); overlay = bgEl = null;
      }
    };
    attach();
    return inst;
  }

  root.GameDNA_AdShell = { version: VERSION, create: create, lint: lint, measureHtml: measureHtml, mockMraid: mockMraid, defaults: DEF, verbs: VERBS };
})(typeof window !== 'undefined' ? window : globalThis);
