// ===== Glimmer Bell: the starter game on GameDNA_SquishMerge =====
// Sections: 1 config and content, 2 game object (public surface, extension points), 3 run setup, 4 hit site,
// 5 scenes and keys, 6 main tick, 7 drawing, 8 input, 9 boot.
(function () {
  'use strict';
  var M = window.GameDNA_SquishMerge, qs = new URLSearchParams(location.search);
  // ---------- 1. config and content ----------
  var STEP = 1000 / 60, FW = 360, FH = 700;                       // the field in logical px: the vessel (360 x 640) and a strip below it
  var FREEZE = qs.get('freeze') === '1', FREEZE_T = +qs.get('t') || 0, HAS_T = qs.has('t');
  var CFG = { auto: qs.get('auto') === '1' || (HAS_T && qs.get('auto') !== '0'), seed: +qs.get('seed') || 7, soft: qs.get('soft') || 'soft', speed: Math.max(0.25, Math.min(4, +qs.get('speed') || 1)),
    reduced: qs.get('reduced') === '1', hints: qs.get('hints') !== '0' };
  var CARD_DELAY = 48, CARD_HOLD_AUTO = 360, TITLE_HOLD_AUTO = 90;   // frames
  var SOFT_ORDER = ['firm', 'soft', 'runny'];
  var FONT = '"Trebuchet MS", "Avenir Next", "Segoe UI", sans-serif';

  // ---------- 2. game object ----------
  var game = {
    addons: [], flags: { builtinPops: true, builtinHud: true, builtinHint: true, builtinShake: true },
    tiers: M.TIERS.map(function (t) { return Object.assign({}, t); }), specials: [], vessel: M.VESSEL, presets: M.SOFTNESS, params: {},
    shipped: { tiers: M.TIERS.map(function (t) { return t.id; }), specials: [], softness: SOFT_ORDER.slice() },
    scene: 'title', V: null, bg: null, softness: M.SOFTNESS[CFG.soft] ? CFG.soft : 'soft', seed: CFG.seed, runs: 0, results: [], best: 0, card: null, paused: false,
    clock: { frame: 0, runFrame: 0, paused: false }, autoplay: { on: CFG.auto }, layout: null, lastInput: 0, played: false, hold: 0,
    // content (call these in the ADDONS SLOT, before the game boots)
    addTier: function (def, o) { o = o || {}; var at = game.tiers.length, i; if (o.after != null) { for (i = 0; i < game.tiers.length; i++) if (game.tiers[i].id === o.after || i === o.after) at = i + 1; } else if (o.at != null) at = Math.max(0, Math.min(game.tiers.length, o.at | 0));
      game.tiers.splice(at, 0, Object.assign({ soft: 1, drop: 0 }, def)); return at; },
    addSpecial: function (def) { game.specials.push(Object.assign({ face: false }, def)); return game.specials.length - 1; },
    check: function () { return M.checkContent({ tiers: game.tiers, specials: game.specials, vessel: game.vessel, presets: game.presets }); },
    // feedback helpers
    shake: function (px, frames) { if (CFG.reduced) return; fx.shake = Math.max(fx.shake, px || 4); fx.shakeFrames = Math.max(fx.shakeFrames, frames || 10); },
    hitStop: function (frames) { fx.stop = Math.max(fx.stop, Math.min(12, frames | 0)); },
    pause: function (on) { game.paused = on == null ? !game.paused : !!on; game.clock.paused = game.paused; each('onWindow', { id: 'pause', open: game.paused }); },
    // geometry (logical canvas px; the field moves with the window: read these every frame)
    view: function () { var L = game.layout; return { x: 0, y: 0, w: L.w, h: L.h }; },
    fieldRect: function () { var L = game.layout; return { x: L.fx, y: L.fy, w: FW * L.s, h: FH * L.s, s: L.s }; },
    worldToScreen: function (x, y) { var L = game.layout; return { x: L.fx + x * L.s, y: L.fy + y * L.s }; },
    screenToWorld: function (x, y) { var L = game.layout; return { x: (x - L.fx) / L.s, y: (y - L.fy) / L.s }; },
    anchor: function (id) { var L = game.layout, a = null; if (id === 'dropper') { var st = game.V.state(); a = { x: st.aimX, y: game.vessel.dropY, top: game.vessel.dropY - 20, left: st.aimX - 20, w: 40, h: 40, footY: game.vessel.dropY + 20 }; } else a = game.V && game.V.anchor(+id);
      if (!a) return null; return { x: L.fx + a.x * L.s, y: L.fy + a.y * L.s, cy: L.fy + a.y * L.s, top: L.fy + a.top * L.s, left: L.fx + a.left * L.s, w: a.w * L.s, h: a.h * L.s, footY: L.fy + a.footY * L.s }; },
    unitRects: function () { var L = game.layout; return (game.V ? game.V.bodies() : []).map(function (b) { return { id: b.id, def: b.def, x: L.fx + (b.x - b.r) * L.s, y: L.fy + (b.y - b.r) * L.s, w: 2 * b.r * L.s, h: 2 * b.r * L.s }; }); },
    uiRects: function () { return rects.slice(); },
    state: function () { var v = game.V ? game.V.state() : {}; return { scene: game.scene, frame: game.clock.frame, runFrame: game.clock.runFrame, softness: game.softness, auto: game.autoplay.on, paused: game.paused, runs: game.runs, results: game.results.slice(),
      card: game.card ? { reason: game.card.reason, shown: game.card.shown } : null, phase: game.card && game.card.shown ? 'card' : v.phase, run: v, tiers: game.tiers.map(function (t) { return t.id; }), specials: game.specials.map(function (t) { return t.id; }), hint: hint.show ? hint.kind : null }; },
    holdBoot: function () { game.hold++; var done = false; return function () { if (!done) { done = true; game.hold--; maybeBoot(); } }; },
    press: function (k) { keyQ.push(k); }, step: function (n) { for (var i = 0; i < (n || 1); i++) tick(); }, render: function () { render(); }
  };
  window.GAME = game;
  var fx = { shake: 0, shakeFrames: 0, stop: 0 }, rects = [], keyQ = [], held = {}, hint = { show: false, kind: null }, ptr = { x: 0, y: 0, down: false, startedInField: false };
  function each(name, a, b) { for (var i = 0; i < game.addons.length; i++) { var ad = game.addons[i]; if (ad && typeof ad[name] === 'function') { try { ad[name](a, b === undefined ? game : b, game); } catch (e) { console.error('[addon ' + (ad.name || i) + '] ' + name + ': ' + (e && e.message)); } } } }

  // ---------- 3. run setup ----------
  function makeInstance(scenery) {
    return M.create({ tiers: game.tiers, specials: game.specials, vessel: game.vessel, presets: game.presets, softness: game.softness, seed: scenery ? 3 : game.seed + game.runs, params: scenery ? Object.assign({}, game.params, { roundSec: 0 }) : game.params,
      auto: scenery ? true : (game.autoplay.on ? true : false), scenery: !!scenery, onEvent: scenery ? null : hitSite });
  }
  function newRun() { game.V = makeInstance(false); game.runs++; game.scene = 'play'; game.card = null; game.clock.runFrame = 0; game.paused = false; game.lastInput = game.clock.frame; hint.show = false; each('onRunStart', game); each('onScene', 'play'); }
  function toTitle() { game.scene = 'title'; game.card = null; game.bg = makeInstance(true); game.V = game.bg; game.titleFrame = game.clock.frame; each('onScene', 'title'); }

  // ---------- 4. hit site: every module event of the run passes here ----------
  function hitSite(ev) {
    var k = ev.kind;
    if (k === 'merge') { if (game.flags.builtinShake && ev.tier >= 4) game.shake(Math.min(6, ev.tier), 8);
      var p = game.worldToScreen(ev.x, ev.y); each('onMerge', ev); each('onHit', { kind: 'merge', target: ev.target, from: null, amount: ev.points, crit: ev.chain > 1, x: p.x, y: p.y, tier: ev.tier, def: ev.def, t: game.clock.frame }); }
    else if (k === 'drop') each('onDrop', ev); else if (k === 'land') each('onLand', ev); else if (k === 'pop') each('onPop', ev); else if (k === 'stir') { game.shake(3, 14); each('onStir', ev); }
    else if (k === 'warn') each('onWarn', ev);
    else if (k === 'end') { game.card = { reason: ev.reason, score: ev.score, best: ev.best, at: game.clock.frame, shown: false }; game.results.push(ev.reason === 'time' ? 'w' : 'l'); if (ev.score > game.best) game.best = ev.score; each('onRunEnd', ev.result, ev); }
    each('onEvent', ev);
  }

  // ---------- 5. scenes and keys ----------
  function setSoft(name) { if (!game.presets[name]) return; game.softness = name; if (game.V) game.V.setSoftness(name); if (game.bg && game.bg !== game.V) game.bg.setSoftness(name); }
  function cycleSoft() { var i = SOFT_ORDER.indexOf(game.softness); setSoft(SOFT_ORDER[(i + 1) % SOFT_ORDER.length]); }
  function sceneKey(k) {
    if (k === 'auto') { game.autoplay.on = !game.autoplay.on; if (game.scene === 'play') game.V.setAuto(game.autoplay.on); return; }
    if (k === 'pause') { if (game.scene === 'play' && !(game.card && game.card.shown)) game.pause(); else if (game.card && game.card.shown) toTitle(); return; }
    if (game.paused) { if (k === 'ok') game.pause(false); return; }
    if (game.scene === 'title') { if (k === 'ok' || k === 'drop') newRun(); else if (k === 'soft') cycleSoft(); else if (k === 'soft0' || k === 'soft1' || k === 'soft2') setSoft(SOFT_ORDER[+k.slice(4)]); return; }
    if (game.card && game.card.shown) { if (k === 'ok' || k === 'drop' || k === 'restart') newRun(); else if (k === 'soft') cycleSoft(); else if (k === 'soft0' || k === 'soft1' || k === 'soft2') setSoft(SOFT_ORDER[+k.slice(4)]); return; }
    if (game.card) return;
    if (k === 'restart') { newRun(); return; }
    if (k === 'soft') { cycleSoft(); return; }
    if (game.autoplay.on && (k === 'drop' || k === 'stir' || k === 'left' || k === 'right' || k === 'ok')) { game.autoplay.on = false; game.V.setAuto(false); }
    if (k === 'drop' || k === 'ok') { game.V.drop(); game.played = true; } else if (k === 'stir') game.V.stir();
  }
  function tapAt(x, y) {   // logical canvas px; returns true when a button took it
    for (var i = rects.length - 1; i >= 0; i--) { var r = rects[i]; if (r.key && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) { keyQ.push(r.key); return true; } }
    return false;
  }

  // ---------- 6. main tick (60 Hz) ----------
  function tick() {
    var C = game.clock, i;
    while (keyQ.length) { var k = keyQ.shift(), used = false; for (i = 0; i < game.addons.length && !used; i++) { var ad = game.addons[i]; if (ad && typeof ad.onKey === 'function') { try { used = ad.onKey(k, game) === true; } catch (e) { } } } if (!used) sceneKey(k); game.lastInput = C.frame; }
    C.frame++;
    var frozen = game.paused || fx.stop > 0; if (fx.stop > 0) fx.stop--;
    if (fx.shakeFrames > 0) { if (--fx.shakeFrames === 0) fx.shake = 0; }
    if (game.scene === 'title') { game.bg.update(STEP); if (game.autoplay.on && C.frame - game.titleFrame >= TITLE_HOLD_AUTO) newRun(); }
    else {
      if (!frozen) {
        if (!game.autoplay.on && !game.card) { var st = game.V.state(), mv = (held.left ? -1 : 0) + (held.right ? 1 : 0); if (mv) { game.V.aim(st.aimX + mv * 5.2); game.lastInput = C.frame; } }
        game.V.update(STEP); C.runFrame++;
      }
      if (game.card && !game.card.shown && C.frame - game.card.at >= CARD_DELAY) { game.card.shown = true; game.card.shownAt = C.frame; each('onWindow', { id: 'card', open: true }); }
      if (game.card && game.card.shown && game.autoplay.on && C.frame - game.card.shownAt >= CARD_HOLD_AUTO) toTitle();
    }
    // hints: a hand before the first drop, a nudge after 4 s without input
    var s2 = game.scene === 'play' && !game.card ? game.V.state() : null;
    hint.show = !!(CFG.hints && s2 && !game.autoplay.on && !game.paused && s2.phase === 'play' && ((s2.drops === 0 && C.runFrame > 50) || C.frame - game.lastInput > 240));
    hint.kind = hint.show ? (s2.drops === 0 ? 'tutorial' : 'idle') : null;
    each('update', game, { dt: frozen ? 0 : STEP, frozen: frozen, paused: game.paused, scene: game.scene });
  }

  // ---------- 7. drawing ----------
  var canvas, g;
  function fit() {
    canvas.style.width = '0px'; var box = canvas.parentNode, w = Math.max(280, box.clientWidth), h = Math.max(360, box.clientHeight), dpr = Math.min(3, window.devicePixelRatio || 1);
    canvas.style.width = w + 'px'; canvas.style.height = h + 'px'; canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    var s = Math.min(w / FW, h / FH), fxp = Math.round((w - FW * s) / 2), fyp = Math.round((h - FH * s) / 2), side = (w - FW * s) / 2;
    game.layout = { w: w, h: h, dpr: dpr, s: s, fx: fxp, fy: fyp, side: side >= 236 ? Math.min(300, side - 36) : 0 };
    if (booted && FREEZE) render();
  }
  function panel(x, y, w, h, r, o) {
    o = o || {}; g.save(); g.beginPath(); if (g.roundRect) g.roundRect(x, y, w, h, r); else g.rect(x, y, w, h);
    var gr = g.createLinearGradient(0, y, 0, y + h); gr.addColorStop(0, o.top || 'rgba(18,52,74,0.94)'); gr.addColorStop(1, o.bottom || 'rgba(8,26,42,0.94)'); g.fillStyle = gr; g.fill();
    g.lineWidth = o.lw || 2; g.strokeStyle = o.stroke || M.brass(g, x, y, x + w, y + h); g.stroke();
    g.beginPath(); if (g.roundRect) g.roundRect(x + 3, y + 3, w - 6, h - 6, Math.max(1, r - 3)); g.lineWidth = 1; g.strokeStyle = 'rgba(190,240,255,0.14)'; g.stroke(); g.restore();
  }
  function text(t, x, y, size, color, align, weight) { g.font = (weight || 800) + ' ' + size + 'px ' + FONT; g.textAlign = align || 'left'; g.textBaseline = 'middle'; g.fillStyle = color || '#eaffff'; g.fillText(t, x, y); }
  function button(name, key, label, x, y, w, h, o) {
    o = o || {}; g.save(); g.beginPath(); if (g.roundRect) g.roundRect(x, y, w, h, h / 2); else g.rect(x, y, w, h);
    var gr = g.createLinearGradient(0, y, 0, y + h); if (o.on === false) { gr.addColorStop(0, 'rgba(22,58,80,0.95)'); gr.addColorStop(1, 'rgba(12,34,52,0.95)'); } else { gr.addColorStop(0, '#ffe08a'); gr.addColorStop(0.55, '#f0b24a'); gr.addColorStop(1, '#c47f26'); }
    g.fillStyle = gr; g.fill(); g.lineWidth = 2; g.strokeStyle = o.on === false ? 'rgba(170,230,245,0.45)' : '#5a3812'; g.stroke(); g.restore();
    text(label, x + w / 2, y + h / 2 + 1, o.size || 16, o.on === false ? '#cfefff' : '#3a2208', 'center');
    rects.push({ name: name, key: key, x: x, y: y, w: w, h: h });
  }
  function softChips(cx, y, w) {
    var cw = (w - 16) / 3, i; for (i = 0; i < 3; i++) { var id = SOFT_ORDER[i]; button('soft-' + id, 'soft' + i, game.presets[id].name, cx - w / 2 + i * (cw + 8), y, cw, 34, { on: game.softness === id, size: 15 }); }
  }
  function fmtTime(sec) { sec = Math.max(0, Math.ceil(sec)); return Math.floor(sec / 60) + ':' + ('0' + (sec % 60)).slice(-2); }
  function drawHud(st) {
    var L = game.layout, s = L.s, X = L.fx, Y = L.fy, u = function (v) { return v * s; };
    // top plaques: score, tide clock, next
    panel(X + u(8), Y + u(6), u(108), u(40), u(9)); rects.push({ name: 'score', x: X + u(8), y: Y + u(6), w: u(108), h: u(40) });
    text('SCORE', X + u(18), Y + u(17), u(11), '#8fd8e8'); text(String(st.score), X + u(18), Y + u(33), u(18), '#ffffff');
    var warn = st.warn, cx = X + u(180);
    panel(X + u(126), Y + u(6), u(108), u(40), u(9), warn ? { top: 'rgba(120,30,40,0.96)', bottom: 'rgba(70,14,24,0.96)' } : null); rects.push({ name: 'timer', x: X + u(126), y: Y + u(6), w: u(108), h: u(40) });
    if (warn) { text('SPILLING!', cx, Y + u(18), u(12), '#ffd0c8', 'center'); g.fillStyle = 'rgba(0,0,0,0.4)'; g.fillRect(cx - u(42), Y + u(29), u(84), u(8)); g.fillStyle = '#ff7a6a'; g.fillRect(cx - u(42), Y + u(29), u(84) * Math.min(1, st.over), u(8)); }
    else { text(st.timeLeft == null ? 'DROPS' : 'TIDE TURNS', cx, Y + u(17), u(11), '#8fd8e8', 'center'); text(st.timeLeft == null ? String(st.drops) : fmtTime(st.timeLeft), cx, Y + u(33), u(18), '#ffffff', 'center'); }
    panel(X + u(244), Y + u(6), u(108), u(40), u(9)); rects.push({ name: 'next', x: X + u(244), y: Y + u(6), w: u(108), h: u(40) });
    text('NEXT', X + u(254), Y + u(26), u(12), '#8fd8e8');
    var nd = defById(st.next); if (nd) { g.save(); M.drawCreature(g, nd, X + u(322), Y + u(26), u(Math.min(15, 8 + nd.r * 0.22)), { frame: game.clock.frame, id: 5, halo: false, line: 1.5 }); g.restore(); }
    // bottom strip: the stir button and the ladder of kinds
    var by = Y + u(648), stirOn = st.stirs > 0 && st.phase === 'play';
    panel(X + u(6), by, u(74), u(46), u(12), stirOn ? { top: 'rgba(40,92,110,0.96)', bottom: 'rgba(16,52,70,0.96)' } : null); rects.push({ name: 'stir', key: 'stir', x: X + u(6), y: by, w: u(74), h: u(46) });
    g.save(); g.translate(X + u(28), by + u(23)); g.strokeStyle = stirOn ? '#bff6ff' : 'rgba(150,200,215,0.4)'; g.lineWidth = u(2.6); g.lineCap = 'round'; var a0 = st.stirring ? game.clock.frame * 0.4 : 0.4;
    g.beginPath(); g.arc(0, 0, u(10), a0, a0 + 4.4); g.stroke(); g.beginPath(); g.arc(0, 0, u(4.5), a0 + 3, a0 + 7); g.stroke(); g.restore();
    text('STIR', X + u(44), by + u(15), u(11.5), stirOn ? '#eaffff' : 'rgba(170,215,230,0.55)');
    for (var i = 0; i < Math.max(st.stirs, game.V.params.stirs); i++) { g.beginPath(); g.arc(X + u(49 + i * 11), by + u(31), u(3.6), 0, 6.3); g.fillStyle = i < st.stirs ? '#ffd76a' : 'rgba(150,200,215,0.25)'; g.fill(); }
    var T = game.tiers, n = T.length, lw = u(266), x0 = X + u(88), gap = lw / n;
    panel(x0, by, lw, u(46), u(12)); rects.push({ name: 'ladder', x: x0, y: by, w: lw, h: u(46) });
    for (i = 0; i < n; i++) { var reached = i <= st.best || (st.seen && st.seen[T[i].id]), cxx = x0 + u(6) + (lw - u(14)) / n * (i + 0.5), rr = Math.min(gap * 0.34, u(7 + i * 0.45));
      g.save(); if (!reached) g.globalAlpha = 0.3; M.drawCreature(g, T[i], cxx, by + u(23), rr, { frame: 0, id: 1, halo: false, line: 1.2 }); g.restore();
      if (i === st.best) { g.strokeStyle = '#ffd76a'; g.lineWidth = u(1.6); g.beginPath(); g.arc(cxx, by + u(23), rr + u(3.4), 0, 6.3); g.stroke(); } }
  }
  function defById(id) { var i; for (i = 0; i < game.tiers.length; i++) if (game.tiers[i].id === id) return game.tiers[i]; for (i = 0; i < game.specials.length; i++) if (game.specials[i].id === id) return game.specials[i]; return null; }
  function drawHint(st) {
    var L = game.layout, s = L.s, f = game.clock.frame, y = L.fy + (game.vessel.dropY + 62) * s, sway = Math.sin(f * 0.07) * 34 * s, x = L.fx + st.aimX * s;
    var label = hint.kind === 'tutorial' ? 'Move, then release to drop' : 'Drop one beside its twin', w = 214 * s, px = Math.max(L.fx + 8 * s, Math.min(L.fx + (FW - 8) * s - w, L.fx + FW * s / 2 - w / 2)), py = L.fy + 250 * s;
    var pile = 640, B = game.V.bodies(), i; for (i = 0; i < B.length; i++) if (B[i].landed && B[i].top < pile) pile = B[i].top;
    if (pile > 292) {   // the text row only while the pile is below it: it never covers a creature
      panel(px, py, w, 30 * s, 15 * s, { top: 'rgba(14,44,64,0.9)', bottom: 'rgba(8,28,44,0.9)', lw: 1.5 }); text(label, px + w / 2, py + 15 * s, 13 * s, '#eaffff', 'center', 700); rects.push({ name: 'hint', x: px, y: py, w: w, h: 30 * s }); }
    // a small pointing hand that slides left and right under the dropper
    g.save(); g.translate(x + sway, y); g.scale(s, s); g.fillStyle = '#fff4dc'; g.strokeStyle = '#3a2208'; g.lineWidth = 1.6; g.lineJoin = 'round';
    g.beginPath(); g.moveTo(-3, -16); g.quadraticCurveTo(0, -20, 3, -16); g.lineTo(3, -4); g.quadraticCurveTo(12, -5, 12, 3); g.lineTo(11, 12); g.quadraticCurveTo(4, 18, -6, 12); g.lineTo(-11, 2); g.quadraticCurveTo(-9, -2, -3, 2); g.closePath(); g.fill(); g.stroke(); g.restore();
  }
  function drawCard() {
    var L = game.layout, s = L.s, c = game.card, k = Math.min(1, (game.clock.frame - c.shownAt) / 14), e = 1 - Math.pow(1 - k, 3), w = 300 * s, h = 330 * s, x = L.fx + (FW * s - w) / 2, y = L.fy + 170 * s + (1 - e) * 30 * s;
    g.save(); g.globalAlpha = e; g.fillStyle = 'rgba(3,12,22,0.55)'; g.fillRect(0, 0, L.w, L.h); panel(x, y, w, h, 18 * s, { lw: 3, top: '#12344a', bottom: '#081a2a' }); rects.push({ name: 'card', x: x, y: y, w: w, h: h });
    text(c.reason === 'time' ? "Tide's out!" : 'Spilled over!', x + w / 2, y + 36 * s, 26 * s, c.reason === 'time' ? '#ffe9a6' : '#ffb4a6', 'center');
    text(c.reason === 'time' ? 'The bell held to the turn of the tide.' : 'The pile stayed above the tide line.', x + w / 2, y + 62 * s, 12.5 * s, '#a9dcea', 'center', 600);
    text('SCORE', x + w / 2, y + 90 * s, 11 * s, '#8fd8e8', 'center'); text(String(c.score), x + w / 2, y + 114 * s, 32 * s, '#ffffff', 'center');
    var bd = c.best >= 0 ? game.tiers[c.best] : null; if (bd) { g.save(); M.drawCreature(g, bd, x + w / 2 - 62 * s, y + 166 * s, 24 * s, { frame: game.clock.frame, id: 3, happy: true }); g.restore(); text('BIGGEST', x + w / 2 - 26 * s, y + 156 * s, 11 * s, '#8fd8e8'); text(bd.name, x + w / 2 - 26 * s, y + 176 * s, 19 * s, '#ffffff'); }
    else text('No merges yet', x + w / 2, y + 166 * s, 15 * s, '#cfefff', 'center');
    text('SOFTNESS', x + w / 2, y + 212 * s, 11 * s, '#8fd8e8', 'center'); softChips(x + w / 2, y + 224 * s, w - 40 * s);
    button('again', 'ok', 'Play again', x + 40 * s, y + 272 * s, w - 80 * s, 44 * s, { size: 18 * s });
    g.restore();
  }
  function drawTitle() {
    var L = game.layout, s = L.s, w = 312 * s, h = 300 * s, x = L.fx + (FW * s - w) / 2, y = L.fy + 196 * s, f = game.clock.frame;
    g.fillStyle = 'rgba(3,12,22,0.4)'; g.fillRect(0, 0, L.w, L.h);
    panel(x, y, w, h, 18 * s, { lw: 3, top: '#12344a', bottom: '#081a2a' }); rects.push({ name: 'title', x: x, y: y, w: w, h: h });
    g.save(); for (var i = 0; i < 3; i++) M.drawCreature(g, game.tiers[[1, 4, 2][i] % game.tiers.length], x + w / 2 + (i - 1) * 62 * s, y + 4 * s + Math.sin(f * 0.05 + i * 2) * 3 * s, [17, 25, 19][i] * s, { frame: f, id: i + 1, happy: i === 1 }); g.restore();
    text('GLIMMER BELL', x + w / 2, y + 62 * s, 32 * s, '#ffe9a6', 'center'); text('Drop. Squish. Merge.', x + w / 2, y + 92 * s, 15 * s, '#bfeefa', 'center', 700);
    text('Two of a kind that touch become', x + w / 2, y + 122 * s, 12.5 * s, '#a9dcea', 'center', 600); text('the next, bigger kind. Stay under the tide line.', x + w / 2, y + 139 * s, 12.5 * s, '#a9dcea', 'center', 600);
    text('HOW SOFT?', x + w / 2, y + 168 * s, 11 * s, '#8fd8e8', 'center'); softChips(x + w / 2, y + 180 * s, w - 36 * s);
    text(game.presets[game.softness].note, x + w / 2, y + 228 * s, 12 * s, '#cfefff', 'center', 600);
    button('play', 'ok', 'Play', x + 56 * s, y + 244 * s, w - 112 * s, 44 * s, { size: 19 * s });
  }
  function drawSides() {
    var L = game.layout; if (!L.side) return; var pw = L.side, s = Math.min(1.15, L.s), lx = (L.fx - pw) / 2, rx = L.fx + FW * L.s + (L.fx - pw) / 2, y = Math.max(20, L.h / 2 - 250 * s), f = game.clock.frame, i;
    panel(lx, y, pw, 300 * s, 16); rects.push({ name: 'sideLeft', x: lx, y: y, w: pw, h: 300 * s });
    text('GLIMMER BELL', lx + pw / 2, y + 34 * s, 24 * s, '#ffe9a6', 'center'); text('How to play', lx + 20, y + 72 * s, 15 * s, '#8fd8e8');
    var rows = [['Move the mouse', 'aim the dropper'], ['Click', 'drop the creature'], ['A / D or arrows, Space', 'the same on keys'], ['C or the Stir button', 'swirl the pile (twice)'], ['K', 'firm / soft / runny'], ['Esc', 'pause        P  autoplay']];
    for (i = 0; i < rows.length; i++) { text(rows[i][0], lx + 20, y + (100 + i * 32) * s, 13.5 * s, '#ffffff'); text(rows[i][1], lx + 20, y + (115 + i * 32) * s, 12 * s, '#a9dcea', 'left', 600); }
    var T = game.tiers, rh = Math.min(40 * s, (L.h - 2 * y - 70 * s) / T.length), ph = 60 * s + rh * T.length; panel(rx, y, pw, ph, 16); rects.push({ name: 'sideRight', x: rx, y: y, w: pw, h: ph });
    text('The glow ladder', rx + 20, y + 30 * s, 15 * s, '#8fd8e8'); var st = game.V.state();
    for (i = 0; i < T.length; i++) { var yy = y + 62 * s + i * rh, seen = i <= st.best || (st.seen && st.seen[T[i].id]); g.save(); if (!seen) g.globalAlpha = 0.45; M.drawCreature(g, T[i], rx + 38, yy, Math.min(rh * 0.3, (8 + i * 0.7) * s), { frame: f, id: i + 2, halo: false, line: 1.4 });
      text(T[i].name, rx + 70, yy - 1, 14 * s, '#ffffff'); text(i ? '+' + T[i].score : 'the smallest', rx + pw - 18, yy, 12 * s, '#ffd76a', 'right', 700); g.restore(); }
  }
  function render() {
    var L = game.layout, dpr = L.dpr, f = game.clock.frame;
    g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.fillStyle = '#06121f'; g.fillRect(0, 0, canvas.width, canvas.height); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    rects.length = 0;
    M.drawBackdrop(g, L.w, L.h, f);
    var sx = 0, sy = 0; if (fx.shakeFrames > 0 && !CFG.reduced) { sx = Math.sin(f * 2.3) * fx.shake * 0.5; sy = Math.cos(f * 1.9) * fx.shake * 0.5; }
    var st = game.V.state();
    game.V.drawWorld(g, L.fx + sx, L.fy + sy, L.s, { pops: game.flags.builtinPops, dropper: game.scene === 'play', guide: true });
    each('draw', g, 'fx');
    if (game.scene === 'play') { if (game.flags.builtinHud) drawHud(st); if (hint.show && game.flags.builtinHint) drawHint(st); if (game.card && game.card.shown) drawCard(); }
    else drawTitle();
    if (game.paused) { var w = 220 * L.s, x = L.fx + (FW * L.s - w) / 2, y = L.fy + 280 * L.s; g.fillStyle = 'rgba(3,12,22,0.55)'; g.fillRect(0, 0, L.w, L.h); panel(x, y, w, 110 * L.s, 16 * L.s, { lw: 3, top: '#12344a', bottom: '#081a2a' }); rects.push({ name: 'pause', x: x, y: y, w: w, h: 110 * L.s });
      text('Paused', x + w / 2, y + 34 * L.s, 24 * L.s, '#ffe9a6', 'center'); button('resume', 'pause', 'Resume', x + 30 * L.s, y + 58 * L.s, w - 60 * L.s, 38 * L.s, { size: 16 * L.s }); }
    drawSides();
    each('draw', g, 'overlay'); each('drawUI', g);
  }

  // ---------- 8. input ----------
  var KEYS = { ArrowLeft: 'left', a: 'left', A: 'left', ArrowRight: 'right', d: 'right', D: 'right', ' ': 'drop', ArrowDown: 'drop', s: 'drop', S: 'drop', z: 'ok', Z: 'ok', Enter: 'ok', c: 'stir', C: 'stir', ArrowUp: 'stir',
    k: 'soft', K: 'soft', p: 'auto', P: 'auto', r: 'restart', R: 'restart', Escape: 'pause', x: 'pause', X: 'pause' };
  function onKey(e, down) { var k = KEYS[e.key]; if (!k) return; e.preventDefault(); if (k === 'left' || k === 'right') { held[k] = down; if (down && game.autoplay.on && game.scene === 'play') keyQ.push(k); return; } if (down && !e.repeat) keyQ.push(k); }
  function pos(e) { var r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
  function inBowl(p) { var w = game.screenToWorld(p.x, p.y); return w.x >= 0 && w.x <= FW && w.y > 50 && w.y < 640; }
  function aimTo(p) { if (game.scene !== 'play' || game.card || game.paused) return; if (game.autoplay.on) return; game.V.aim(game.screenToWorld(p.x, p.y).x); game.lastInput = game.clock.frame; }
  function wire() {
    addEventListener('keydown', function (e) { onKey(e, true); }); addEventListener('keyup', function (e) { onKey(e, false); });
    canvas.addEventListener('pointerdown', function (e) { var p = pos(e); ptr.down = true; ptr.startedInField = false; if (tapAt(p.x, p.y)) { ptr.onButton = true; return; } ptr.onButton = false;
      if (game.scene === 'play' && !game.card && !game.paused && inBowl(p)) { ptr.startedInField = true; if (game.autoplay.on) { game.autoplay.on = false; game.V.setAuto(false); } aimTo(p); } e.preventDefault(); });
    canvas.addEventListener('pointermove', function (e) { if (e.pointerType === 'mouse' || ptr.down) { if (!ptr.onButton || !ptr.down) aimTo(pos(e)); } });
    addEventListener('pointerup', function (e) { if (ptr.down && ptr.startedInField && game.scene === 'play' && !game.card && !game.paused) { aimTo(pos(e)); keyQ.push('drop'); } ptr.down = false; ptr.startedInField = false; ptr.onButton = false; });
    addEventListener('resize', fit);
  }

  // ---------- 9. boot ----------
  var booted = false;
  function maybeBoot() {
    if (booted || game.hold > 0 || !canvas) return; booted = true;
    toTitle(); each('onNewGame', game);
    if (HAS_T) { var n = Math.round(FREEZE_T / STEP); for (var i = 0; i < n; i++) tick(); }
    if (FREEZE) { render(); window.__frozen = true; document.documentElement.setAttribute('data-state', JSON.stringify(game.state())); return; }
    var last = null, acc = 0;
    function loop(now) { if (last == null) last = now; acc += Math.min(100, now - last) * CFG.speed; last = now; var n = 0; while (acc >= STEP - 1e-6 && n < 8) { tick(); acc -= STEP; n++; } if (n === 8) acc = 0; render(); requestAnimationFrame(loop); }
    requestAnimationFrame(loop);
  }
  window.__state = function () { var s = game.state(); s.t = Math.round(game.clock.frame * STEP); s.actors = []; return s; };
  function start() { canvas = document.getElementById('screen'); g = canvas.getContext('2d'); fit(); wire(); maybeBoot(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
