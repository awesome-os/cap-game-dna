// Squish merge demo: the module alone in a lab. URL: ?t=<ms>&freeze=1 (deterministic still, autoplay on), ?soft=firm|soft|runny,
// ?seed=n, ?points=1, ?auto=0|1, ?shape= ?pressure= ?bend= ?friction= (override the preset).
(function () {
  'use strict';
  var M = window.GameDNA_SquishMerge, qs = new URLSearchParams(location.search), STEP = 1000 / 60;
  var FREEZE = qs.get('freeze') === '1', HAS_T = qs.has('t'), T = +qs.get('t') || 0;
  var st = { soft: M.SOFTNESS[qs.get('soft')] ? qs.get('soft') : 'soft', auto: qs.has('auto') ? qs.get('auto') === '1' : true, points: qs.get('points') === '1', kind: 2, seed: +qs.get('seed') || 11, frame: 0, custom: {} };
  var KEYS = ['shape', 'pressure', 'bend', 'friction'];
  KEYS.forEach(function (k) { if (qs.has(k)) st.custom[k] = +qs.get(k); });
  var canvas = document.getElementById('screen'), g = canvas.getContext('2d'), V, lay = { w: 360, h: 640, s: 1, dpr: 1 };
  function make() { V = M.create({ seed: st.seed, softness: st.soft, auto: st.auto, params: { roundSec: 0, overSec: 1e6, stirs: 99 } }); if (Object.keys(st.custom).length) V.setSoftness(st.custom); }
  function $(id) { return document.getElementById(id); }
  function fit() {
    var wide = innerWidth > 820, h = wide ? Math.max(420, Math.min(innerHeight - 32, 760)) : Math.min(innerHeight * 0.52, (innerWidth - 20) * 640 / 360), s = h / 640, w = Math.round(360 * s), dpr = Math.min(3, devicePixelRatio || 1);
    h = Math.round(h); canvas.style.width = w + 'px'; canvas.style.height = h + 'px'; canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); lay = { w: w, h: h, s: s, dpr: dpr };
    if (FREEZE && V) render();
  }
  function render() {
    g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#06121f'; g.fillRect(0, 0, canvas.width, canvas.height); g.setTransform(lay.dpr, 0, 0, lay.dpr, 0, 0);
    M.drawBackdrop(g, lay.w, lay.h, st.frame);
    V.drawWorld(g, 0, 0, lay.s, { points: st.points, guide: true });
    var s = V.state(); $('rBodies').textContent = s.count; var pts = 0; V.raw().forEach(function (b) { pts += b.n; }); $('rPoints').textContent = pts; $('rSpeed').textContent = Math.round(V.speed()); $('rScore').textContent = s.score;
  }
  function tick() { st.frame++; V.update(STEP); }
  function ui() {
    var P = $('presets'); P.innerHTML = ''; Object.keys(M.SOFTNESS).forEach(function (k) { var b = document.createElement('button'); b.textContent = M.SOFTNESS[k].name; b.className = st.soft === k && !Object.keys(st.custom).length ? 'on' : ''; b.onclick = function () { st.soft = k; st.custom = {}; V.setSoftness(k); ui(); }; P.appendChild(b); });
    var sp = Object.assign({}, M.SOFTNESS[st.soft], st.custom); $('note').textContent = Object.keys(st.custom).length ? 'Custom: your own mix of the four numbers.' : M.SOFTNESS[st.soft].note;
    KEYS.forEach(function (k) { var el = $(k); el.value = sp[k]; $(k + 'V').textContent = (+sp[k]).toFixed(k === 'shape' ? 3 : 2); el.oninput = function () { st.custom = Object.assign({}, M.SOFTNESS[st.soft], st.custom); KEYS.forEach(function (q) { st.custom[q] = +$(q).value; }); var o = {}; KEYS.forEach(function (q) { o[q] = st.custom[q]; }); st.custom = o; V.setSoftness(o); ui(); }; });
    var K = $('kinds'); if (!K.children.length) M.TIERS.forEach(function (t, i) { var b = document.createElement('button'); b.className = 'kind'; b.title = t.name; b.setAttribute('aria-label', t.name); var c = document.createElement('canvas'); c.width = c.height = 72; c.style.width = c.style.height = '36px'; var x = c.getContext('2d'); x.scale(2, 2); M.drawCreature(x, t, 18, 19, Math.min(14, 7 + i), { halo: false, line: 1.3 }); b.appendChild(c); b.onclick = function () { st.kind = i; ui(); }; K.appendChild(b); });
    Array.prototype.forEach.call(K.children, function (b, i) { b.className = 'kind' + (i === st.kind ? ' on' : ''); });
    $('auto').className = st.auto ? 'on' : ''; $('points').className = st.points ? 'on' : '';
  }
  $('auto').onclick = function () { st.auto = !st.auto; V.setAuto(st.auto); ui(); };
  $('stir').onclick = function () { V.stir(); };
  $('points').onclick = function () { st.points = !st.points; ui(); if (FREEZE) render(); };
  $('reset').onclick = function () { st.seed++; make(); ui(); };
  canvas.addEventListener('pointerdown', function (e) { var r = canvas.getBoundingClientRect(), x = (e.clientX - r.left) / lay.s, y = (e.clientY - r.top) / lay.s; if (st.auto) { st.auto = false; V.setAuto(false); ui(); } V.spawn(M.TIERS[st.kind].id, x, Math.max(120, Math.min(y, V.landingY(x, M.TIERS[st.kind].r) - 4))); e.preventDefault(); });
  addEventListener('resize', fit);
  window.__state = function () { var s = V.state(); return { t: Math.round(st.frame * STEP), softness: s.softness, soft: V.softParams(), run: s, points: st.points, actors: [] }; };
  window.DEMO = { V: function () { return V; }, st: st };
  make(); fit(); ui();
  if (HAS_T) { var n = Math.round(T / STEP); for (var i = 0; i < n; i++) tick(); }
  if (FREEZE) { render(); window.__frozen = true; return; }
  var last = null, acc = 0;
  requestAnimationFrame(function loop(now) { if (last == null) last = now; acc += Math.min(100, now - last); last = now; var k = 0; while (acc >= STEP - 1e-6 && k < 6) { tick(); acc -= STEP; k++; } if (k === 6) acc = 0; render(); requestAnimationFrame(loop); });
})();
