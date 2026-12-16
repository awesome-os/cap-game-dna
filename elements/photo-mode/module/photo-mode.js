/* GameDNA photo-mode v1.3.0 - photo mode and attract ride for any canvas game. Plain script, one global: GameDNA_PhotoMode.
 *
 *   var photo = GameDNA_PhotoMode.create({
 *     canvas,                                     // the game's canvas (2D, or the three.js renderer's canvas)
 *     view: { w, h },                             // size of one game frame in the units uiRects / drawWorld use (default: canvas.width / height)
 *     title: 'My Game',                           // file name of saved pictures, attract ride title
 *     uiRects: function () { return [...] },      // HUD boxes {x, y, w, h} in those units: every box the HUD can ever show
 *     drawWorld: function (ctx, view) { ... },    // optional (2D): draw the world only, no HUD, camera moved by view.x / view.y
 *     drawHud: function (ctx) { ... },            // optional (2D, with drawWorld): draw the HUD only, for "HUD shown" in a moved view
 *     bounds: function () { return {x, y, w, h} },// optional (2D, with drawWorld): the whole level as a rect on the current screen
 *     rideBounds: function () { ... },            // optional: the part of it the attract ride may show (default: bounds)
 *     three: { camera, renderer, scene, target, render, hud },   // optional (three.js): free camera instead of pan / zoom
 *     canOpen: function () { return true },       // optional: false on screens where photo mode makes no sense
 *     idleScreen: function () { return false },   // optional: true while a title / pause screen waits (attract ride may start)
 *     onOpen, onClose, onSave, onRide,            // optional callbacks
 *     params: { key: 'KeyP', button: 'auto', attractAfter: 0, zoomMax: 4, frame: 'free', look: 'none', hud: 'off', caption: '' }
 *   });
 *   photo.update(STEP_MS);  if (photo.busy()) return;    // FIRST lines of the fixed step: the world waits while open
 *   photo.draw();                                        // LAST call of every render path
 *
 * The picture and the panel are drawn on the module's own overlay canvas (fixed over the page while open), so the game's
 * canvas, state and timers are never touched. Skip flags: with ?auto=1, ?t=<ms>, freeze=1 or ?photo=0 in the URL the
 * instance does nothing (never opens, no button, no ride); skip: false or ?photo=1 forces it on.
 */
(function (root) {
  'use strict';
  var VERSION = '1.3.0';
  var FRAMES = [{ id: 'free', label: 'Free', a: 0 }, { id: '1:1', label: '1:1', a: 1 }, { id: '4:5', label: '4:5', a: 4 / 5 }, { id: '16:9', label: '16:9', a: 16 / 9 }];
  var LOOKS = [{ id: 'none', label: 'None' }, { id: 'warm', label: 'Warm' }, { id: 'cool', label: 'Cool' }, { id: 'mono', label: 'Mono' }, { id: 'vignette', label: 'Vignette' }];
  var DEFAULTS = { key: 'KeyP', button: 'auto', corner: 'auto', attractAfter: 0, zoomMax: 4, zoomMin: 1, frame: 'free', look: 'none', hud: 'off', caption: '', download: true, saveWidth: 1280, captionMax: 48 };

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function num(v, d) { return v == null || v === '' || isNaN(+v) ? d : +v; }
  function pick(list, id, d) { for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i]; return pick(list, d); }
  function hit(r, x, y) { return !!r && x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h; }
  function overlap(a, b) { return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y; }
  function isHex(c) { return typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c); }
  function slug(s) { s = String(s || 'game').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''); return s || 'game'; }
  function rr(g, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2); g.beginPath();
    if (r <= 0) { g.rect(x, y, w, h); return; }
    g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
  }
  /* The frame crop (centred, aspect a; a = 0 keeps the box) inside a box. */
  function frameIn(box, a) {
    if (!a) return { x: box.x, y: box.y, w: box.w, h: box.h };
    var w = box.w, h = w / a; if (h > box.h) { h = box.h; w = h * a; }
    return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w: w, h: h };
  }
  /* Pure: a 2D view {cx, cy, zoom} that keeps its visible rect inside `lim` and, when `keep` lists HUD boxes, keeps the
     frame crop (aspect a) off every one of them: slide first, zoom in when sliding is not enough. Returns {cx, cy, zoom, leak}. */
  function constrain(v, W, H, lim, keep, a, zMin, zMax) {
    var z = clamp(v.zoom, zMin, zMax), out = null, tries = 0;
    function fit(z, cx, cy) {
      var vw = W / z, vh = H / z;
      if (vw >= lim.w) cx = lim.x + lim.w / 2; else cx = clamp(cx, lim.x + vw / 2, lim.x + lim.w - vw / 2);
      if (vh >= lim.h) cy = lim.y + lim.h / 2; else cy = clamp(cy, lim.y + vh / 2, lim.y + lim.h - vh / 2);
      return { cx: cx, cy: cy, zoom: z };
    }
    function crop(c) { return frameIn({ x: c.cx - W / c.zoom / 2, y: c.cy - H / c.zoom / 2, w: W / c.zoom, h: H / c.zoom }, a); }
    function clear(c) { var f = crop(c); for (var i = 0; i < keep.length; i++) if (overlap(f, keep[i])) return false; return true; }
    if (!keep || !keep.length) { out = fit(z, v.cx, v.cy); out.leak = false; return out; }
    while (tries++ < 40) {
      var c0 = fit(z, v.cx, v.cy);
      if (clear(c0)) { c0.leak = false; return c0; }
      var f = crop(c0), best = null, bd = 1e18;
      for (var i = 0; i < keep.length; i++) {
        var k = keep[i];
        var cand = [[k.x + k.w - f.x + 0.5, 0], [k.x - (f.x + f.w) - 0.5, 0], [0, k.y + k.h - f.y + 0.5], [0, k.y - (f.y + f.h) - 0.5]];
        for (var j = 0; j < 4; j++) {
          var c = fit(z, c0.cx + cand[j][0], c0.cy + cand[j][1]);
          if (!clear(c)) continue;
          var d = (c.cx - v.cx) * (c.cx - v.cx) + (c.cy - v.cy) * (c.cy - v.cy);
          if (d < bd) { bd = d; best = c; }
        }
      }
      if (best) { best.leak = false; return best; }
      if (z >= zMax) { c0.leak = true; return c0; }
      z = Math.min(zMax, z * 1.06);
    }
    out = fit(z, v.cx, v.cy); out.leak = !clear(out); return out;
  }
  /* Pure: the attract ride's 2D view at ride time t (s). `lim` = the rect it may show (the level, or one screen). */
  function ridePath(t, W, H, lim) {
    var roam = lim.w > W * 1.05 || lim.h > H * 1.05;
    var z = roam ? 1.22 + 0.1 * Math.sin(t * 0.21) : 1.3 + 0.14 * Math.sin(t * 0.19 - 1.2);
    var vw = W / z, vh = H / z, rx = Math.max(0, (lim.w - vw) / 2), ry = Math.max(0, (lim.h - vh) / 2);
    return { cx: lim.x + lim.w / 2 + rx * 0.92 * Math.sin(t * (roam ? 0.11 : 0.23) - 1.35), cy: lim.y + lim.h / 2 + ry * 0.8 * Math.sin(t * (roam ? 0.17 : 0.31) + 0.4), zoom: z };
  }
  /* Pure: the panel layout in CSS px for a viewport. groups = [{label, chips: [{id, label, w}]}]. */
  function layout(vw, vh, groups, o) {
    var pad = o.pad, ch = o.chipH, gap = 6, lab = 15, x = pad, y = 0, rowH = lab + ch, rows = 1, out = [];
    for (var i = 0; i < groups.length; i++) {
      var G = groups[i], w = 0;
      for (var j = 0; j < G.chips.length; j++) w += G.chips[j].w + (j ? gap : 0);
      if (x > pad && x + w > vw - pad) { x = pad; y += rowH + 8; rows++; }
      var cx = x;
      for (j = 0; j < G.chips.length; j++) {
        var c = G.chips[j];
        if (cx > pad && cx + c.w > vw - pad) { cx = pad; y += rowH + 8; rows++; }      /* a group wider than the screen wraps chip by chip */
        out.push({ id: c.id, label: c.label, icon: c.icon || null, off: !!c.off, group: G.label, first: j === 0, x: cx, y: y + lab, w: c.w, h: ch, primary: !!c.primary }); cx += c.w + gap;
      }
      x = cx - gap + 16;
    }
    var last = out[out.length - 1];
    if (last && last.primary && last.x + last.w < vw - pad) last.x = vw - pad - last.w;      /* Save sits at the right end of its row */
    var ph = y + rowH + pad * 2, py = vh - ph;
    for (i = 0; i < out.length; i++) out[i].y += py + pad;
    return { chips: out, panel: { x: 0, y: py, w: vw, h: ph }, rows: rows };
  }
  /* Pure: the compact panel for short screens (a phone held sideways): one row of tabs with Save and Close at the right, one row with
     the chips of the open tab. tabs = [{key, tab, w, chips: [{id, label, w}]}], save / close = {id, label, w}. */
  function compact(vw, vh, tabs, cur, save, close, o) {
    var pad = o.pad, ch = o.chipH, gap = 4, py = vh - (pad * 2 + ch * 2 + 6), ya = py + pad, yb = ya + ch + 6, x = pad, out = [], i, act = null;
    for (i = 0; i < tabs.length; i++) { out.push({ id: 'tab:' + tabs[i].key, label: tabs[i].tab, x: x, y: ya, w: tabs[i].w, h: ch, tab: true }); x += tabs[i].w + gap; if (tabs[i].key === cur) act = tabs[i]; }
    var cl = { id: close.id, label: close.label, x: vw - pad - close.w, y: ya, w: close.w, h: ch };
    out.push({ id: save.id, label: save.label, x: cl.x - gap - save.w, y: ya, w: save.w, h: ch, primary: true });
    var fits = x - gap + 12 <= cl.x - gap - save.w;
    if (!act) act = tabs[0];
    x = pad;
    for (i = 0; i < act.chips.length; i++) { var c = act.chips[i]; out.push({ id: c.id, label: c.label, icon: c.icon || null, off: !!c.off, x: x, y: yb, w: c.w, h: ch }); x += c.w + gap; }
    if (x - gap > vw - pad) fits = false;
    return { chips: out, close: cl, panel: { x: 0, y: py, w: vw, h: vh - py }, fits: fits, readout: { x: x + 8, y: yb + ch / 2, text: act.label }, tabKey: act.key };
  }

  function create(o) {
    o = o || {};
    var canvas = o.canvas || null, P = {}, k;
    for (k in DEFAULTS) P[k] = DEFAULTS[k];
    if (o.params) for (k in o.params) if (o.params[k] != null) P[k] = o.params[k];
    var q = null;
    try { q = new URLSearchParams((root.location && root.location.search) || ''); } catch (e) { q = null; }
    var SKIP = o.skip != null ? !!o.skip : !!(q && q.get('photo') !== '1' && (q.get('auto') === '1' || q.has('t') || q.get('freeze') === '1' || q.get('photo') === '0'));
    var SK = null;
    try { SK = (o.skin == null || o.skin === false || !root.GameDNA_Skin) ? null : root.GameDNA_Skin.resolve(o.skin); } catch (e) { SK = null; }
    var ui = SK && SK.palette && SK.palette.ui ? SK.palette.ui : {}, tx = SK && SK.palette && SK.palette.text ? SK.palette.text : {};
    var PIX = o.pixel != null ? !!o.pixel : !!(SK && SK.pixel);
    var C = {
      back: '#0b0e15', panel: isHex(ui.fill) ? ui.fill : '#151a27', edge: isHex(ui.edge) ? ui.edge : '#2d3550', chip: '#1e2538', chipHi: '#2a3350',
      text: isHex(tx.main) ? tx.main : '#eef2fb', dim: '#8f99b8', accent: isHex(o.accent) ? o.accent : (isHex(tx.accent) ? tx.accent : '#ffd166'), ink: '#141821'
    };
    var FONT = PIX ? 'ui-monospace, Menlo, Consolas, "Courier New", monospace' : 'system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
    var three = o.three && o.three.camera && o.three.renderer ? o.three : null;
    var MODE = three ? 'three' : (typeof o.drawWorld === 'function' ? 'world' : 'frozen');
    var doc = root.document || null, warnings = [], errors = 0;

    var S = {
      open: false, riding: false, T: 0, openT: 0, rideT: 0, idleMs: 0, updates: 0, updatesOpen: 0, draws: 0, opens: 0, closes: 0, rides: 0, rideStops: 0, saves: 0,
      frame: pick(FRAMES, P.frame, 'free').id, look: pick(LOOKS, P.look, 'none').id, hud: P.hud === 'on', captionOn: !!P.caption, caption: String(P.caption || '').slice(0, P.captionMax),
      editing: false, editEndT: -1e9, guardUntil: 0, guarded: 0, tab: 'frame', v: { cx: 0, cy: 0, zoom: 1 }, vt: { cx: 0, cy: 0, zoom: 1 }, leak: false,
      cam: null, camT: null, cam0: null, saved: null, hold: null, capBox: null, toast: null, toastT: -1e9, flashT: -1e9, hover: null, swallowed: 0, blockedKeys: 0, lastInputT: -1e9, corner: null, touch: false, lastPhoto: null
    };
    var overlay = null, g = null, work = null, wg = null, snap = null, matte = null, matteTried = false, input = null, listeners = [], dirty = true, srcDirty = true, L = null, drawn = [], lastVP = '';
    var pointers = {}, drag = null, coarse = false;
    try { coarse = !!(root.matchMedia && root.matchMedia('(pointer: coarse)').matches); } catch (e) { coarse = false; }

    function warn(m) { if (warnings.length < 8 && warnings.indexOf(m) < 0) warnings.push(m); }
    function cb(name) {
      var f = o[name]; if (typeof f !== 'function') return undefined;
      try { return f.apply(null, [].slice.call(arguments, 1)); } catch (e) { errors++; warn(name + ': ' + (e && e.message)); return undefined; }
    }
    function VW() { var v = typeof o.view === 'function' ? cb('view') : o.view; return num(v && v.w, canvas ? canvas.width : 320) || 320; }
    function VH() { var v = typeof o.view === 'function' ? cb('view') : o.view; return num(v && v.h, canvas ? canvas.height : 180) || 180; }
    function rects() {
      var r = cb('uiRects'), out = [];
      if (r && r.length) for (var i = 0; i < r.length; i++) { var b = r[i]; if (b && isFinite(b.x) && isFinite(b.y) && b.w > 0 && b.h > 0) out.push({ x: +b.x, y: +b.y, w: +b.w, h: +b.h }); }
      return out;
    }
    function pixelated() {
      if (o.pixelated != null) return !!o.pixelated;
      if (PIX) return true;
      try { var ir = root.getComputedStyle(canvas).imageRendering; if (ir === 'pixelated' || ir === 'crisp-edges') return true; } catch (e) { }
      return !!canvas && canvas.width <= 480 && !three;
    }
    /* The HUD can be shown in the picture when the game draws the world itself (or passes a HUD canvas in three.js). A frozen frame
       has the HUD baked in at one place and size, so there the picture is always HUD-free. */
    function hudAvailable() { return MODE === 'three' ? !!three.hud : (MODE === 'world' && rects().length > 0); }
    function sameShape(F) { var a = VW() / VH(); return !!F.a && Math.abs(F.a - a) / a < 0.012; }      /* a frame of the game's own shape is Free */
    function limits() {
      var W = VW(), H = VH();
      if (MODE === 'world') { var b = cb('bounds'); if (b && b.w > 0 && b.h > 0) return { x: +b.x, y: +b.y, w: +b.w, h: +b.h, roam: true }; }
      return { x: 0, y: 0, w: W, h: H, roam: false };
    }
    /* What the ride may show: rideBounds() or the level, plus the strip its two bars cover (so the bars sit outside the level's top
       and bottom when the camera is there, instead of cutting into it). */
    function rideLimits() {
      var l = limits(); if (!l.roam) return l;
      var b = cb('rideBounds'); if (b && b.w > 0 && b.h > 0) l = { x: +b.x, y: +b.y, w: +b.w, h: +b.h, roam: true };
      var e = 0.085 * VH() / 1.45;
      return { x: l.x, y: l.y - e, w: l.w, h: l.h + e * 2, roam: true };
    }
    function aspect() { return pick(FRAMES, S.frame, 'free').a; }
    /* HUD boxes that lie whole inside the frame (screen units): only those are shown with "HUD"; a box the frame cuts is left out. */
    function hudBoxes() {
      var f = frameIn({ x: 0, y: 0, w: VW(), h: VH() }, aspect()), R = rects(), out = [];
      for (var i = 0; i < R.length; i++) { var b = R[i]; if (b.x >= f.x - 0.5 && b.y >= f.y - 0.5 && b.x + b.w <= f.x + f.w + 0.5 && b.y + b.h <= f.y + f.h + 0.5) out.push(b); }
      return out;
    }
    function fix(v) {
      var keep = (MODE === 'frozen' && !S.riding) ? rects() : null;
      return constrain(v, VW(), VH(), limits(), keep, aspect(), num(P.zoomMin, 1), Math.max(1, num(P.zoomMax, 4)));
    }
    function touchDirty() { dirty = true; }

    /* ----- three.js camera ----- */
    function camTarget() {
      var t = three.target; if (typeof t === 'function') { try { t = t(); } catch (e) { t = null; } }
      if (t && isFinite(t.x) && isFinite(t.y) && isFinite(t.z)) return { x: +t.x, y: +t.y, z: +t.z };
      var c = three.camera, d = c.position.clone(); c.getWorldDirection(d); var dist = num(three.distance, 8);
      return { x: c.position.x + d.x * dist, y: c.position.y + d.y * dist, z: c.position.z + d.z * dist };
    }
    function camSave() {
      var c = three.camera;
      S.saved = { p: c.position.clone(), q: c.quaternion.clone(), u: c.up.clone(), fov: c.fov, zoom: c.zoom };     /* aspect is the game's (it may resize while open) */
      var t0 = camTarget(), ex = c.position.x - t0.x, ey = c.position.y - t0.y, ez = c.position.z - t0.z, r = Math.sqrt(ex * ex + ey * ey + ez * ez) || 1;
      /* orbit the point at that distance straight ahead, so opening does not turn the camera at all */
      var f = c.position.clone(); c.getWorldDirection(f);
      var t = { x: c.position.x + f.x * r, y: c.position.y + f.y * r, z: c.position.z + f.z * r }, dx = -f.x * r, dy = -f.y * r, dz = -f.z * r;
      S.cam = { yaw: Math.atan2(dx, dz), pitch: Math.asin(clamp(dy / r, -1, 1)), dist: r, roll: 0, fov: num(c.fov, 50), t: t, r0: r, fov0: num(c.fov, 50) };
      S.camT = { yaw: S.cam.yaw, pitch: S.cam.pitch, dist: r, roll: 0, fov: S.cam.fov };
      S.cam0 = { yaw: S.cam.yaw, pitch: S.cam.pitch, dist: r, roll: 0, fov: S.cam.fov };
    }
    function camFix(c) {
      var lo = num(three.minPitch, 0.03), hi = num(three.maxPitch, 1.45);
      c.pitch = clamp(c.pitch, lo, hi); c.dist = clamp(c.dist, num(three.minDistance, S.cam.r0 * 0.35), num(three.maxDistance, S.cam.r0 * 2.5)); c.roll = clamp(c.roll, -0.6, 0.6); c.fov = clamp(c.fov, 20, 90);
    }
    function camApply() {
      var c = three.camera, m = S.cam, t = m.t, cp = Math.cos(m.pitch);
      c.position.set(t.x + m.dist * cp * Math.sin(m.yaw), t.y + m.dist * Math.sin(m.pitch), t.z + m.dist * cp * Math.cos(m.yaw));
      c.up.set(0, 1, 0); c.lookAt(t.x, t.y, t.z); if (m.roll) c.rotateZ(m.roll);
      if (c.isPerspectiveCamera || c.fov != null) { c.fov = m.fov; }
      if (c.updateProjectionMatrix) c.updateProjectionMatrix();
      c.updateMatrixWorld(true);
    }
    function camRestore() {
      if (!S.saved || !three) return;
      var c = three.camera, s = S.saved;
      c.position.copy(s.p); c.quaternion.copy(s.q); c.up.copy(s.u); c.fov = s.fov; c.zoom = s.zoom;
      if (c.updateProjectionMatrix) c.updateProjectionMatrix();
      c.updateMatrixWorld(true);
      S.saved = null;
      try { if (typeof three.render === 'function') three.render(); else three.renderer.render(three.scene, c); } catch (e) { errors++; }
    }

    /* ----- open / close / ride ----- */
    function begin() {
      S.T0 = S.T; S.openT = 0; S.leak = false; S.editing = false; S.hold = null; S.capBox = null; snap = null; matte = null; matteTried = false; srcDirty = true; dirty = true; drag = null; pointers = {};
      var W = VW(), H = VH();
      S.vt = { cx: W / 2, cy: H / 2, zoom: 1 }; S.v = { cx: W / 2, cy: H / 2, zoom: 1 };
      if (MODE === 'frozen') S.hud = false;
      else if (!hudAvailable()) S.hud = false;
      if (MODE === 'frozen' && !S.riding) { var f0 = fix(S.vt); if (f0.zoom > 1.02 && !f0.leak) { S.toast = 'Zoomed in to keep the HUD out'; S.toastT = S.T; } }
      if (MODE === 'three') { try { camSave(); } catch (e) { errors++; warn('three camera: ' + (e && e.message)); } }
    }
    function open() {
      if (SKIP || S.open || !canvas) return false;
      if (S.riding) stopRide('open');
      if (cb('canOpen') === false) return false;
      S.open = true; S.opens++; begin(); cb('onOpen');
      return true;
    }
    function close() {
      if (!S.open) return false;
      S.open = false; S.closes++; endEdit(); if (MODE === 'three') camRestore(); guard();
      hideOverlay(); cb('onClose'); dirty = true;
      return true;
    }
    function startRide() {
      if (SKIP || S.open || S.riding || !canvas) return false;
      S.riding = true; S.rides++; S.rideT = 0; begin(); cb('onRide', 'start');
      return true;
    }
    function stopRide(why) {
      if (!S.riding) return false;
      S.riding = false; S.rideStops++; S.idleMs = 0; if (MODE === 'three') camRestore(); guard();
      hideOverlay(); cb('onRide', 'stop', why); dirty = true;
      return true;
    }
    function busy() { return S.open || S.riding; }
    /* For a moment after closing or stopping, the rest of that same tap (touchend, the click the browser makes from it) is kept
       from the page: the overlay is already gone, so it would press whatever lies under the finger. Real time: input only. */
    function guard() { S.guardUntil = Date.now() + 450; }
    function onTail(e) { if (S.guardUntil && Date.now() < S.guardUntil) { S.guarded++; swallow(e); } }

    /* ----- settings ----- */
    function set(p) {
      if (!p) return api;
      if (p.frame != null) { S.frame = pick(FRAMES, p.frame, S.frame).id; if (sameShape(pick(FRAMES, S.frame, 'free'))) S.frame = 'free'; }
      if (p.look != null) S.look = pick(LOOKS, p.look, S.look).id;
      if (p.hud != null) S.hud = (p.hud === true || p.hud === 'on') && hudAvailable();
      if (p.caption != null) { S.caption = String(p.caption).slice(0, P.captionMax); S.captionOn = !!S.caption; }
      if (p.captionOn != null) S.captionOn = !!p.captionOn;
      if (MODE === 'three' && S.camT) {
        var kk = ['yaw', 'pitch', 'dist', 'roll', 'fov']; for (var i = 0; i < kk.length; i++) if (p[kk[i]] != null) S.camT[kk[i]] = +p[kk[i]];
        camFix(S.camT); if (p.snap) { for (i = 0; i < kk.length; i++) S.cam[kk[i]] = S.camT[kk[i]]; }
      } else {
        if (p.zoom != null) S.vt.zoom = +p.zoom; if (p.x != null) S.vt.cx = +p.x; if (p.y != null) S.vt.cy = +p.y;
        if (busy() && !S.riding) { var f = fix(S.vt); S.vt = { cx: f.cx, cy: f.cy, zoom: f.zoom }; S.leak = f.leak; if (p.snap) S.v = { cx: f.cx, cy: f.cy, zoom: f.zoom }; }
      }
      if ((p.hud != null || p.frame != null) && S.hud && S.open && rects().length && !hudBoxes().length) { S.toast = 'The HUD does not fit this frame'; S.toastT = S.T; }
      srcDirty = true; dirty = true;
      return api;
    }
    function cycle(list, cur, d) { for (var i = 0; i < list.length; i++) if (list[i].id === cur) return list[(i + d + list.length) % list.length].id; return list[0].id; }
    function frameList() { var out = []; for (var i = 0; i < FRAMES.length; i++) if (!sameShape(FRAMES[i])) out.push(FRAMES[i]); return out; }
    function reset() {
      if (MODE === 'three' && S.cam0) { S.camT = { yaw: S.cam0.yaw, pitch: S.cam0.pitch, dist: S.cam0.dist, roll: 0, fov: S.cam0.fov }; srcDirty = true; }
      else set({ zoom: 1, x: VW() / 2, y: VH() / 2 });
      dirty = true;
    }
    function act(id) {
      S.lastInputT = S.T; id = String(id);
      if (!S.camT && /^(roll|fov|dolly)/.test(id)) return;
      if (id.indexOf('tab:') === 0) { S.tab = id.slice(4); dirty = true; }
      else if (id.indexOf('frame:') === 0) set({ frame: id.slice(6) });
      else if (id.indexOf('look:') === 0) set({ look: id.slice(5) });
      else if (id === 'hud') set({ hud: !S.hud });
      else if (id === 'caption') { if (!S.caption) startEdit(); else { S.captionOn = !S.captionOn; dirty = true; } }
      else if (id === 'edit') { if (S.editing) endEdit(); else startEdit(); }
      else if (id === 'zoom-') set({ zoom: S.vt.zoom / 1.25 });
      else if (id === 'zoom+') set({ zoom: S.vt.zoom * 1.25 });
      else if (id === 'roll-') set({ roll: S.camT.roll - 0.0873 });
      else if (id === 'roll+') set({ roll: S.camT.roll + 0.0873 });
      else if (id === 'fov-') set({ fov: S.camT.fov - 5 });
      else if (id === 'fov+') set({ fov: S.camT.fov + 5 });
      else if (id === 'dolly-') set({ dist: S.camT.dist * 1.15 });
      else if (id === 'dolly+') set({ dist: S.camT.dist / 1.15 });
      else if (id === 'reset') reset();
      else if (id === 'save') save();
      else if (id === 'close') close();
    }

    /* ----- caption editing (a hidden text field, so phones show their keyboard) ----- */
    function startEdit() {
      if (!doc || S.editing) return;
      S.editing = true; S.captionOn = true; dirty = true;
      if (!input) {
        input = doc.createElement('input'); input.type = 'text'; input.setAttribute('data-gamedna', 'photo-caption'); input.setAttribute('aria-label', 'Photo caption');
        input.maxLength = P.captionMax; input.autocomplete = 'off';
        var st = input.style; st.position = 'fixed'; st.left = '0'; st.bottom = '0'; st.width = '10px'; st.height = '10px'; st.opacity = '0'; st.border = '0'; st.padding = '0'; st.fontSize = '16px'; st.zIndex = '2147483002'; st.pointerEvents = 'none';
        input.addEventListener('input', function () { S.caption = String(input.value).slice(0, P.captionMax); dirty = true; });
        input.addEventListener('blur', function () { if (S.editing) endEdit(); });
        (doc.body || doc.documentElement).appendChild(input);
      }
      input.value = S.caption;
      try { input.focus({ preventScroll: true }); } catch (e) { try { input.focus(); } catch (e2) { } }
    }
    function endEdit() {
      if (!S.editing) return;
      S.editing = false; S.editEndT = S.T; S.captionOn = !!S.caption; dirty = true;
      if (input && doc.activeElement === input) { try { input.blur(); } catch (e) { } }
    }

    /* ----- the source picture: what the camera sees now, as a canvas + crop ----- */
    function ensure(cv, w, h) { if (!cv) cv = doc.createElement('canvas'); if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; } return cv; }
    function takeSnap() {
      try { snap = ensure(snap, canvas.width, canvas.height); var sg = snap.getContext('2d'); sg.clearRect(0, 0, snap.width, snap.height); sg.drawImage(canvas, 0, 0); }
      catch (e) { snap = null; errors++; warn('snapshot: ' + (e && e.message)); }
    }
    function source() {
      /* returns {img, sx, sy, sw, sh}: the full current view in backing px */
      if (!snap) takeSnap();
      var W = VW(), H = VH(), v = S.v;
      if (MODE === 'frozen' || !snap) {
        if (!snap) return null;
        var kx = snap.width / W, ky = snap.height / H;
        return { img: snap, sx: (v.cx - W / v.zoom / 2) * kx, sy: (v.cy - H / v.zoom / 2) * ky, sw: W / v.zoom * kx, sh: H / v.zoom * ky };
      }
      if (srcDirty || !work) {
        srcDirty = false;
        try {
          if (MODE === 'three') {
            camApply();
            if (typeof three.render === 'function') three.render(); else three.renderer.render(three.scene, three.camera);
          } else {
            if (S.hud && !S.riding && typeof o.drawHud !== 'function' && !matteTried) buildMatte();
            worldTo(v, S.hud && !S.riding);
          }
          work = ensure(work, canvas.width, canvas.height); wg = work.getContext('2d'); wg.clearRect(0, 0, work.width, work.height); wg.drawImage(canvas, 0, 0);
        } catch (e) {
          errors++; warn('drawWorld: ' + (e && e.message));
          if (MODE === 'world') { MODE = 'frozen'; return source(); }
        }
      }
      return work ? { img: work, sx: 0, sy: 0, sw: work.width, sh: work.height } : null;
    }

    /* The game draws its world (and, when asked, its HUD) on its own canvas for the view v. */
    function worldTo(v, withHud) {
      var W = VW(), H = VH(), ctx = canvas.getContext('2d'), lim = limits(), sx = canvas.width / W, sy = canvas.height / H;
      var view = { x: lim.roam ? v.cx - W / 2 : 0, y: lim.roam ? v.cy - H / 2 : 0, zoom: v.zoom, w: W, h: H };
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; ctx.imageSmoothingEnabled = !pixelated();
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      var px = lim.roam ? 0 : v.cx - W / 2, py = lim.roam ? 0 : v.cy - H / 2;
      ctx.setTransform(sx * v.zoom, 0, 0, sy * v.zoom, sx * (W / 2 - v.zoom * (W / 2 + px)), sy * (H / 2 - v.zoom * (H / 2 + py)));
      try {
        o.drawWorld(ctx, view);
        if (withHud && typeof o.drawHud === 'function') {
          var hb = hudBoxes();
          if (hb.length) {
            ctx.setTransform(sx, 0, 0, sy, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
            ctx.beginPath(); for (var i = 0; i < hb.length; i++) ctx.rect(hb[i].x - 1, hb[i].y - 1, hb[i].w + 2, hb[i].h + 2); ctx.clip();
            o.drawHud(ctx);
          }
        }
      } finally { ctx.restore(); }
    }
    /* No drawHud from the game: cut the HUD out of the frame photo mode opened on. A pixel belongs to the HUD when it differs
       from the same pixel of the world drawn alone (same view, same instant). Solid HUD art comes out clean; see-through panels
       keep the background they had. A canvas that cannot be read (tainted) falls back to copying the boxes whole. */
    function buildMatte() {
      matteTried = true; matte = null;
      if (!snap) return;
      try {
        var W = VW(), H = VH(), kx = snap.width / W, ky = snap.height / H, R = rects(), sg = snap.getContext('2d'), cg = canvas.getContext('2d');
        if (canvas.width !== snap.width || canvas.height !== snap.height) return;
        worldTo({ cx: W / 2, cy: H / 2, zoom: 1 }, false);
        var m = doc.createElement('canvas'); m.width = snap.width; m.height = snap.height; var mg = m.getContext('2d');
        for (var i = 0; i < R.length; i++) {
          var x = Math.max(0, Math.floor(R[i].x * kx)), y = Math.max(0, Math.floor(R[i].y * ky)), w = Math.min(snap.width - x, Math.ceil(R[i].w * kx)), h = Math.min(snap.height - y, Math.ceil(R[i].h * ky));
          if (w < 1 || h < 1) continue;
          var a = sg.getImageData(x, y, w, h), b = cg.getImageData(x, y, w, h).data, d = a.data;
          for (var j = 0; j < d.length; j += 4) { if (Math.abs(d[j] - b[j]) + Math.abs(d[j + 1] - b[j + 1]) + Math.abs(d[j + 2] - b[j + 2]) < 10) d[j + 3] = 0; }
          mg.putImageData(a, x, y);
        }
        matte = m;
      } catch (e) { matte = null; warn('HUD cut-out: ' + (e && e.message)); }
      srcDirty = true;
    }

    /* ----- painting the picture (screen preview and saved file share this) ----- */
    function clipFrame(c, f, holes) {      /* the frame, minus the HUD boxes shown in it: looks and fades never dim the HUD */
      c.beginPath(); c.rect(f.x, f.y, f.w, f.h);
      for (var i = 0; holes && i < holes.length; i++) c.rect(holes[i].x, holes[i].y, holes[i].w, holes[i].h);
      c.clip('evenodd');
    }
    function applyLook(c, f, look, holes) {
      if (look === 'none') return;
      c.save(); clipFrame(c, f, holes);
      if (look === 'warm') {
        c.globalCompositeOperation = 'soft-light'; c.fillStyle = 'rgba(255,160,70,0.42)'; c.fillRect(f.x, f.y, f.w, f.h);
        c.globalCompositeOperation = 'multiply'; c.fillStyle = 'rgb(255,244,230)'; c.fillRect(f.x, f.y, f.w, f.h);
      } else if (look === 'cool') {
        c.globalCompositeOperation = 'soft-light'; c.fillStyle = 'rgba(70,150,255,0.42)'; c.fillRect(f.x, f.y, f.w, f.h);
        c.globalCompositeOperation = 'multiply'; c.fillStyle = 'rgb(232,241,255)'; c.fillRect(f.x, f.y, f.w, f.h);
      } else if (look === 'mono') {
        c.globalCompositeOperation = 'saturation'; c.fillStyle = '#808080'; c.fillRect(f.x, f.y, f.w, f.h);
        c.globalCompositeOperation = 'soft-light'; c.fillStyle = 'rgba(40,40,40,0.25)'; c.fillRect(f.x, f.y, f.w, f.h);
      }
      if (look === 'vignette' || look === 'mono') {
        c.globalCompositeOperation = 'source-over';
        var cx = f.x + f.w / 2, cy = f.y + f.h / 2, r = Math.sqrt(f.w * f.w + f.h * f.h) / 2, gr = c.createRadialGradient(cx, cy, r * 0.45, cx, cy, r);
        var a = look === 'mono' ? 0.4 : 0.72;
        gr.addColorStop(0, 'rgba(8,6,14,0)'); gr.addColorStop(0.7, 'rgba(8,6,14,' + (a * 0.45) + ')'); gr.addColorStop(1, 'rgba(8,6,14,' + a + ')');
        c.fillStyle = gr; c.fillRect(f.x, f.y, f.w, f.h);
      }
      c.restore();
    }
    function paintCaption(c, f, caret, pr, holes) {
      var txt = S.caption; S.capBox = null; if (!txt && !caret) return;
      var fs = Math.max(11, Math.round(f.h * 0.05)), pad = fs * 0.9, i;
      c.save(); c.beginPath(); c.rect(f.x, f.y, f.w, f.h); c.clip();
      c.font = (PIX ? 'bold ' : '600 ') + fs + 'px ' + FONT; c.textBaseline = 'alphabetic'; c.textAlign = 'left';
      var mw = c.measureText(txt).width, sc = Math.min(1, (f.w - pad * 2) / Math.max(1, mw)), by = f.y + f.h - pad, k = pr.w / VW();
      var box = { x: f.x + pad - 2, y: by - fs * sc * 1.05, w: mw * sc + 4, h: fs * sc * 1.4 }, lifted = false;
      if (S.hud && !S.riding) {      /* stay clear of every HUD box shown in the picture: step above it */
        var hb = hudBoxes(), guard = 0;
        for (i = 0; i < hb.length && guard < 8; i++) {
          var u = { x: pr.x + hb[i].x * k, y: pr.y + hb[i].y * k, w: hb[i].w * k, h: hb[i].h * k };
          if (overlap(box, u)) { by = u.y - pad * 0.7; box.y = by - fs * sc * 1.05; i = -1; guard++; lifted = true; }
        }
      }
      S.capBox = { x: (box.x - pr.x) / k, y: (box.y - pr.y) / k, w: box.w / k, h: box.h / k };
      var top = by - fs * 3, end = lifted ? by + fs * 0.55 : f.y + f.h, gr = c.createLinearGradient(0, top, 0, end);
      gr.addColorStop(0, 'rgba(6,8,14,0)'); gr.addColorStop(lifted ? 0.6 : 1, 'rgba(6,8,14,' + (lifted ? 0.42 : 0.6) + ')'); if (lifted) gr.addColorStop(1, 'rgba(6,8,14,0)');
      c.save(); clipFrame(c, f, holes); c.fillStyle = gr; c.fillRect(f.x, top, f.w, end - top); c.restore();
      c.translate(f.x + pad, by); c.scale(sc, sc);
      c.shadowColor = 'rgba(0,0,0,0.7)'; c.shadowBlur = fs * 0.32 * sc; c.shadowOffsetY = Math.max(1, fs * 0.05 * sc);
      c.fillStyle = '#ffffff'; if (txt) c.fillText(txt, 0, 0);
      if (caret) {
        var at = txt.length; try { if (input && input.selectionStart != null) at = Math.min(txt.length, input.selectionStart); } catch (e) { }
        var cx = c.measureText(txt.slice(0, at)).width; c.shadowColor = 'rgba(0,0,0,0)'; c.fillStyle = C.accent; c.fillRect(cx + 1, -fs * 0.86, Math.max(2, fs * 0.08), fs * 1.06);
      }
      c.restore();
    }
    /* pr = where the whole view lands, fr = the frame crop inside it (both in the target's px). */
    function paint(c, pr, fr, forSave) {
      var src = source(); if (!src) return false;
      c.save(); c.beginPath(); c.rect(forSave ? fr.x : pr.x, forSave ? fr.y : pr.y, forSave ? fr.w : pr.w, forSave ? fr.h : pr.h); c.clip();
      c.imageSmoothingEnabled = !pixelated(); if (c.imageSmoothingEnabled) c.imageSmoothingQuality = 'high';
      c.fillStyle = '#000'; c.fillRect(pr.x, pr.y, pr.w, pr.h);
      try { c.drawImage(src.img, src.sx, src.sy, src.sw, src.sh, pr.x, pr.y, pr.w, pr.h); } catch (e) { errors++; }
      if (S.leak && MODE === 'frozen' && !S.riding) {      /* no HUD-free crop exists: smear each box with the strip beside it */
        var R = rects(), W = VW(), H = VH(), kx = snap.width / W, ky = snap.height / H, v = S.v, z = pr.w / (W / v.zoom), ox = v.cx - W / v.zoom / 2, oy = v.cy - H / v.zoom / 2;
        for (var i = 0; i < R.length; i++) {
          var b = R[i], below = b.y + b.h + 3 < H, sy = below ? b.y + b.h + 1 : b.y - 3;
          try { c.drawImage(snap, b.x * kx, sy * ky, b.w * kx, 2 * ky, pr.x + (b.x - ox) * z - 1, pr.y + (b.y - oy) * z - 1, b.w * z + 2, b.h * z + 2); } catch (e) { }
        }
      }
      c.restore();
      var holes = [];
      /* (looks and the caption fade cover the HUD too: cutting box-shaped holes into them shows as squares around rounded panels) */
      if (!S.riding) applyLook(c, fr, S.look, holes);
      if (S.hud && !S.riding) {
        c.save(); c.beginPath(); c.rect(fr.x, fr.y, fr.w, fr.h); c.clip(); c.imageSmoothingEnabled = !pixelated();
        if (MODE === 'world' && typeof o.drawHud === 'function') { /* drawn into the source by the game */ }
        else if (MODE === 'world' && snap) {
          var U = hudBoxes(), hs = matte || snap, ux = hs.width / VW(), uy = hs.height / VH(), s = pr.w / VW();
          for (var j = 0; j < U.length; j++) { var u = U[j]; try { c.drawImage(hs, u.x * ux, u.y * uy, u.w * ux, u.h * uy, pr.x + u.x * s, pr.y + u.y * s, u.w * s, u.h * s); } catch (e) { } }
        } else if (MODE === 'three' && three.hud) {
          var U3 = hudBoxes(), hx = three.hud.width / VW(), hy = three.hud.height / VH(), s3 = pr.w / VW();
          if (!rects().length) { try { c.drawImage(three.hud, pr.x, pr.y, pr.w, pr.h); } catch (e) { } }
          for (var j3 = 0; j3 < U3.length; j3++) { var u3 = U3[j3]; try { c.drawImage(three.hud, u3.x * hx, u3.y * hy, u3.w * hx, u3.h * hy, pr.x + u3.x * s3, pr.y + u3.y * s3, u3.w * s3, u3.h * s3); } catch (e) { } }
        }
        c.restore();
      }
      if ((S.captionOn || S.editing) && !S.riding) paintCaption(c, fr, !forSave && S.editing && Math.floor(S.T / 480) % 2 === 0, pr, holes); else S.capBox = null;
      return true;
    }

    /* ----- saving ----- */
    /* Run fn with the game's drawing surface enlarged by s (world: the canvas backing store; three: the renderer's pixel ratio),
       then put it back. The overlay covers the game canvas meanwhile; the game repaints it on its next frame. */
    function enlarged(s, fn) {
      if (s <= 1.02) return fn();
      if (MODE === 'world') {
        var ow = canvas.width, oh = canvas.height;
        try { canvas.width = Math.round(ow * s); canvas.height = Math.round(oh * s); srcDirty = true; return fn(); }
        finally { canvas.width = ow; canvas.height = oh; srcDirty = true; dirty = true; }
      }
      if (MODE === 'three' && three.renderer.getPixelRatio && three.renderer.setPixelRatio) {
        var r = three.renderer, pr = r.getPixelRatio();
        try { r.setPixelRatio(pr * s); srcDirty = true; return fn(); }
        finally { r.setPixelRatio(pr); srcDirty = true; dirty = true; }
      }
      return fn();
    }
    function capture() {
      if (!busy() || !doc) return null;
      var W = VW(), H = VH(), full = { x: 0, y: 0, w: W, h: H }, a = aspect(), f = frameIn(full, a);
      var bk = (canvas.width / W) || 1, cw = f.w * bk, want = (a && a < 1.2) ? Math.min(1080, num(P.saveWidth, 1280)) : num(P.saveWidth, 1280), s = 1, k;
      if (pixelated()) k = Math.max(1, Math.ceil(want / cw)) * bk;                       /* hard pixels, whole-number enlargement */
      else {
        s = clamp(want / cw, 1, Math.max(1, Math.min(4, 4096 / Math.max(canvas.width, canvas.height))));      /* small canvas (a phone): draw it again larger */
        k = bk * s * Math.min(1, 2560 / (cw * s));
        if (MODE === 'frozen' || MODE === 'three' && !(three.renderer.getPixelRatio && three.renderer.setPixelRatio)) s = 1;      /* a frozen frame can only be enlarged */
      }
      var out = doc.createElement('canvas'); out.width = Math.max(1, Math.round(f.w * k)); out.height = Math.max(1, Math.round(f.h * k));
      var c = out.getContext('2d'), ok = false;
      try { ok = enlarged(s, function () { return paint(c, { x: -f.x * k, y: -f.y * k, w: W * k, h: H * k }, { x: 0, y: 0, w: out.width, h: out.height }, true); }); }
      catch (e) { errors++; warn('capture: ' + (e && e.message)); ok = false; }
      if (!ok) return null;
      return { canvas: out, w: out.width, h: out.height, frame: S.frame, look: S.look, hud: S.hud, caption: S.captionOn ? S.caption : '', mode: MODE, leak: S.leak };
    }
    function save() {
      var p = capture(); if (!p) return null;
      S.saves++; p.name = slug(o.title) + '-photo-' + ('00' + S.saves).slice(-3) + '.png'; S.lastPhoto = p; S.flashT = S.T; S.toast = 'Saved ' + p.name; S.toastT = S.T; dirty = true;
      var done = function (blob) {
        p.bytes = blob ? blob.size : 0; p.blob = blob || null;
        if (!blob) { S.toast = 'This page cannot save pictures'; S.toastT = S.T; dirty = true; }
        if (blob && P.download !== false && P.download !== 'off') {
          try {
            var url = URL.createObjectURL(blob), a = doc.createElement('a'); a.href = url; a.download = p.name; a.style.display = 'none';
            (doc.body || doc.documentElement).appendChild(a); a.click(); a.parentNode.removeChild(a);
            root.setTimeout(function () { try { URL.revokeObjectURL(url); } catch (e) { } }, 4000);
          } catch (e) { errors++; }
        }
        cb('onSave', p);
      };
      try { p.canvas.toBlob(done, 'image/png'); } catch (e) { warn('save: ' + (e && e.message)); done(null); }
      return p;
    }

    /* ----- overlay ----- */
    function ensureOverlay() {
      if (overlay || !doc) return overlay;
      overlay = doc.createElement('canvas'); overlay.setAttribute('data-gamedna', 'photo-mode'); overlay.setAttribute('aria-hidden', 'true');
      var st = overlay.style; st.position = 'fixed'; st.left = '0'; st.top = '0'; st.width = '100vw'; st.height = '100vh'; st.margin = '0'; st.padding = '0'; st.border = '0';
      st.zIndex = '2147483000'; st.pointerEvents = 'none'; st.touchAction = 'none'; st.display = 'none';
      (doc.body || doc.documentElement).appendChild(overlay); g = overlay.getContext('2d');
      on(overlay, 'pointerdown', onPointerDown); on(overlay, 'pointermove', onPointerMove); on(overlay, 'pointerup', onPointerUp); on(overlay, 'pointercancel', onPointerUp);
      on(overlay, 'wheel', onWheel, { passive: false }); on(overlay, 'contextmenu', function (e) { e.preventDefault(); });
      var quiet = ['touchstart', 'touchmove', 'touchend', 'mousedown', 'mouseup', 'click', 'dblclick'];   /* nothing reaches the game's own listeners */
      for (var i = 0; i < quiet.length; i++) on(overlay, quiet[i], function (e) { if (busy()) { if (e.cancelable && e.type.indexOf('touch') === 0) e.preventDefault(); e.stopPropagation(); } }, { passive: false });
      return overlay;
    }
    function hideOverlay() { if (overlay) { overlay.style.pointerEvents = 'none'; } dirty = true; }
    function vp() { return { w: root.innerWidth || 800, h: root.innerHeight || 600, dpr: root.devicePixelRatio || 1 }; }
    function canvasBox() { try { var r = canvas.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; } catch (e) { return null; } }
    function buttonWanted() {
      if (SKIP || busy() || P.button === 'off') return false;
      if (P.button !== 'on' && !(coarse || S.touch)) return false;
      return cb('canOpen') !== false;
    }
    function buttonRect() {
      var b = canvasBox(); if (!b || b.w < 60) return null;
      var s = clamp(Math.round(b.w * 0.075), (coarse || S.touch) ? 44 : 34, 46), m = 8, W = VW(), k = b.w / W;
      var spots = { tr: [b.x + b.w - s - m, b.y + m], br: [b.x + b.w - s - m, b.y + b.h - s - m], bl: [b.x + m, b.y + b.h - s - m], tl: [b.x + m, b.y + m] };
      if (!S.corner) {
        var want = P.corner, R = rects(), order = ['tr', 'br', 'bl', 'tl'];
        if (spots[want]) S.corner = want;
        else {
          for (var i = 0; i < order.length && !S.corner; i++) {
            var p = spots[order[i]], nr = { x: (p[0] - b.x) / k - 2, y: (p[1] - b.y) / k - 2, w: s / k + 4, h: s / k + 4 }, free = true;
            for (var j = 0; j < R.length; j++) if (overlap(nr, R[j])) free = false;
            if (free) S.corner = order[i];
          }
          if (!S.corner) S.corner = 'br';
        }
      }
      var q2 = spots[S.corner];
      return { x: q2[0], y: q2[1], w: s, h: s, corner: S.corner, native: { x: (q2[0] - b.x) / k, y: (q2[1] - b.y) / k, w: s / k, h: s / k } };
    }
    function cameraIcon(c, x, y, s, col) {
      var w = s * 0.56, h = s * 0.38, bx = x + (s - w) / 2, by = y + (s - h) / 2 + s * 0.04;
      c.fillStyle = col; rr(c, bx, by, w, h, PIX ? 0 : s * 0.07); c.fill();
      c.fillRect(bx + w * 0.3, by - s * 0.08, w * 0.4, s * 0.09);
      c.fillStyle = 'rgba(16,20,30,0.95)'; c.beginPath(); c.arc(bx + w / 2, by + h / 2, h * 0.34, 0, 6.2832); c.fill();
      c.fillStyle = col; c.beginPath(); c.arc(bx + w / 2, by + h / 2, h * 0.16, 0, 6.2832); c.fill();
    }
    function chipW(c, label, minW, padX) { c.font = (PIX ? 'bold 12px ' : '600 13px ') + FONT; return Math.max(minW, Math.ceil(c.measureText(PIX ? label.toUpperCase() : label).width) + (padX || 22)); }
    function buildGroups(mw, cp) {
      var G = [], i, FL = frameList(), fr = [], lk = [];
      for (i = 0; i < FL.length; i++) fr.push({ id: 'frame:' + FL[i].id, label: FL[i].label, w: chipW(g, FL[i].label, mw, cp) });
      for (i = 0; i < LOOKS.length; i++) lk.push({ id: 'look:' + LOOKS[i].id, label: LOOKS[i].label, w: chipW(g, LOOKS[i].label, mw, cp) });
      G.push({ key: 'frame', tab: 'Frame', label: 'FRAME', chips: fr }); G.push({ key: 'look', tab: 'Look', label: 'LOOK', chips: lk });
      var show = [];
      if (hudAvailable()) show.push({ id: 'hud', label: 'HUD', w: chipW(g, 'HUD', mw, cp) });
      show.push({ id: 'caption', label: 'Caption', w: chipW(g, 'Caption', mw, cp) }); show.push({ id: 'edit', label: 'Edit', w: chipW(g, 'Edit', mw, cp) });
      G.push({ key: 'show', tab: 'Show', label: 'SHOW', chips: show });
      if (MODE === 'three') {
        var ct = S.camT || { roll: 0, fov: 50, dist: 1 }, r0 = S.cam ? S.cam.r0 : 1, lo = num(three.minDistance, r0 * 0.35), hi = num(three.maxDistance, r0 * 2.5);
        G.push({ key: 'roll', label: 'ROLL ' + Math.round(ct.roll * 57.2958) + '\u00b0', chips: [{ id: 'roll-', label: 'Roll left', icon: 'rollL', w: mw, off: ct.roll <= -0.599 }, { id: 'roll+', label: 'Roll right', icon: 'rollR', w: mw, off: ct.roll >= 0.599 }] });
        G.push({ key: 'lens', label: 'LENS ' + Math.round(ct.fov) + '\u00b0', chips: [{ id: 'fov+', label: 'Wide', w: chipW(g, 'Wide', mw, cp), off: ct.fov >= 89.9 }, { id: 'fov-', label: 'Tele', w: chipW(g, 'Tele', mw, cp), off: ct.fov <= 20.1 }] });
        G.push({ key: 'zoom', tab: 'Camera', label: 'ZOOM ' + (r0 / ct.dist).toFixed(1) + 'x', chips: [{ id: 'dolly-', label: 'Farther', icon: 'minus', w: mw, off: ct.dist >= hi - 1e-3 }, { id: 'dolly+', label: 'Closer', icon: 'plus', w: mw, off: ct.dist <= lo + 1e-3 }, { id: 'reset', label: 'Reset', w: chipW(g, 'Reset', mw, cp) }] });
      } else {
        var zmin = fix({ cx: S.vt.cx, cy: S.vt.cy, zoom: num(P.zoomMin, 1) }).zoom, zmax = Math.max(1, num(P.zoomMax, 4));
        G.push({ key: 'zoom', tab: 'Zoom', label: 'ZOOM ' + S.vt.zoom.toFixed(1) + 'x', chips: [{ id: 'zoom-', label: 'Zoom out', icon: 'minus', w: mw, off: S.vt.zoom <= zmin + 0.004 }, { id: 'zoom+', label: 'Zoom in', icon: 'plus', w: mw, off: S.vt.zoom >= zmax - 0.004 }, { id: 'reset', label: 'Reset', w: chipW(g, 'Reset', mw, cp) }] });
      }
      return G;
    }
    /* The picture: the game's view scaled so that the FRAME fills the free area; with a narrow frame on a narrow screen the dimmed
       rest of the view runs off the sides. */
    function place(Lo, stage) {
      var W = VW(), H = VH(), f = frameIn({ x: 0, y: 0, w: W, h: H }, aspect()), k = Math.max(0.05, Math.min(stage.w / f.w, stage.h / f.h));
      Lo.stage = stage;
      Lo.pic = { x: Math.round(stage.x + stage.w / 2 - W * k / 2), y: Math.round(stage.y + stage.h / 2 - H * k / 2), w: Math.round(W * k), h: Math.round(H * k) };
      Lo.frame = frameIn(Lo.pic, aspect());
      return Lo;
    }
    function buildLayout(w, h) {
      var big = coarse || S.touch || w < 520, ch = big ? 40 : 32, mw = big ? 44 : 36, G = buildGroups(mw, 22), i;
      var full = layout(w, h, G.concat([{ label: '', chips: [{ id: 'save', label: 'Save photo', w: chipW(g, 'Save photo', 96) + 26, primary: true }] }]), { pad: 12, chipH: ch });
      var cw = chipW(g, 'Close', mw) + 22;
      full.top = { x: 0, y: 0, w: w, h: 46 }; full.close = { id: 'close', label: 'Close', x: w - 12 - cw, y: (46 - ch) / 2 > 4 ? (46 - ch) / 2 : 3, w: cw, h: Math.min(ch, 40) };
      full.big = big; full.compact = false;
      place(full, { x: 12, y: 54, w: w - 24, h: full.panel.y - 62 });
      if (w >= 560 && h < 520) {        /* a short screen: tabs instead of every group at once, no top bar */
        var Gc = buildGroups(44, 16), tabs = [], cam = null;
        for (i = 0; i < Gc.length; i++) {
          var q = Gc[i];
          if (q.key === 'roll') { cam = { key: 'zoom', tab: 'Camera', label: '', chips: q.chips.slice() }; continue; }
          if (q.key === 'lens') { cam.chips = cam.chips.concat(q.chips); continue; }
          if (q.key === 'zoom' && cam) { cam.chips = cam.chips.concat(q.chips); cam.label = Gc[i - 2].label + '   ' + Gc[i - 1].label + '   ' + q.label; q = cam; }
          q.w = chipW(g, q.tab, 44, 20); tabs.push(q);
        }
        var cp = compact(w, h, tabs, S.tab, { id: 'save', label: 'Save', w: chipW(g, 'Save', 60) + 28 }, { id: 'close', label: 'Close', w: cw }, { pad: 8, chipH: 40 });
        if (cp.fits && cp.panel.y - 16 > full.stage.h) {
          cp.top = { x: 0, y: 0, w: w, h: 0 }; cp.big = true; cp.compact = true;
          return place(cp, { x: 8, y: 8, w: w - 16, h: cp.panel.y - 16 });
        }
      }
      return full;
    }
    function chipOn(id) {
      if (id.indexOf('tab:') === 0) return L && L.tabKey === id.slice(4);
      if (id.indexOf('frame:') === 0) return S.frame === id.slice(6);
      if (id.indexOf('look:') === 0) return S.look === id.slice(5);
      if (id === 'hud') return S.hud; if (id === 'caption') return S.captionOn && !!S.caption; if (id === 'edit') return S.editing;
      return false;
    }
    function drawChip(c, ch) {
      var onn = chipOn(ch.id), hov = S.hover === ch.id && !ch.off, r = PIX ? 0 : 8;
      if (ch.tab) {        /* a tab: text with an accent underline when open */
        if (hov && !onn) { rr(c, ch.x, ch.y, ch.w, ch.h, r); c.fillStyle = C.chip; c.fill(); }
        c.font = (PIX ? 'bold 12px ' : '700 13px ') + FONT; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = onn ? C.text : C.dim;
        c.fillText(PIX ? ch.label.toUpperCase() : ch.label, ch.x + ch.w / 2, ch.y + ch.h / 2 + 0.5);
        if (onn) { c.fillStyle = C.accent; c.fillRect(ch.x + 8, ch.y + ch.h - 5, ch.w - 16, 3); }
        return;
      }
      if (ch.off) c.globalAlpha = 0.38;
      rr(c, ch.x, ch.y, ch.w, ch.h, r);
      c.fillStyle = ch.primary ? C.accent : onn ? C.accent : hov ? C.chipHi : C.chip; c.fill();
      if (!onn && !ch.primary) { c.strokeStyle = hov ? '#55618a' : C.edge; c.lineWidth = 1; rr(c, ch.x + 0.5, ch.y + 0.5, ch.w - 1, ch.h - 1, r); c.stroke(); }
      if (ch.primary && hov) { c.fillStyle = 'rgba(255,255,255,0.22)'; rr(c, ch.x, ch.y, ch.w, ch.h, r); c.fill(); }
      c.font = (PIX ? 'bold 12px ' : '600 13px ') + FONT; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillStyle = (onn || ch.primary) ? C.ink : C.text;
      var lx = ch.x + ch.w / 2;
      if (ch.id === 'save') { cameraIcon(c, ch.x + 8, ch.y + (ch.h - 26) / 2, 26, C.ink); lx += 12; }
      if (ch.id === 'close') {
        var xx = ch.x + 15, yy = ch.y + ch.h / 2; c.strokeStyle = C.text; c.lineWidth = 2; c.beginPath(); c.moveTo(xx - 4, yy - 4); c.lineTo(xx + 4, yy + 4); c.moveTo(xx + 4, yy - 4); c.lineTo(xx - 4, yy + 4); c.stroke(); lx += 9;
      }
      if (ch.icon) glyph(c, ch.icon, ch.x + ch.w / 2, ch.y + ch.h / 2, (onn || ch.primary) ? C.ink : C.text);
      else c.fillText(PIX ? ch.label.toUpperCase() : ch.label, lx, ch.y + ch.h / 2 + 0.5);
      c.globalAlpha = 1;
    }
    function glyph(c, kind, x, y, col) {
      c.save(); c.strokeStyle = col; c.fillStyle = col; c.lineWidth = 2; c.lineCap = PIX ? 'butt' : 'round'; c.beginPath();
      if (kind === 'minus' || kind === 'plus') { c.moveTo(x - 6, y); c.lineTo(x + 6, y); if (kind === 'plus') { c.moveTo(x, y - 6); c.lineTo(x, y + 6); } c.stroke(); }
      else {        /* a three-quarter turn arrow */
        var d = kind === 'rollL' ? -1 : 1, a0 = -Math.PI / 2 - d * 2.2, a1 = -Math.PI / 2 + d * 1.1;
        c.arc(x, y + 1, 6.5, a0, a1, d < 0); c.stroke();
        var ex = x + 6.5 * Math.cos(a1), ey = y + 1 + 6.5 * Math.sin(a1), ta = a1 + d * Math.PI / 2;
        c.beginPath(); c.moveTo(ex + 5 * Math.cos(ta), ey + 5 * Math.sin(ta)); c.lineTo(ex + 4 * Math.cos(ta + 2.4), ey + 4 * Math.sin(ta + 2.4)); c.lineTo(ex + 4 * Math.cos(ta - 2.4), ey + 4 * Math.sin(ta - 2.4)); c.closePath(); c.fill();
      }
      c.restore();
    }
    function pill(c, text, alpha, y) {
      c.save(); c.font = (PIX ? 'bold 12px ' : '600 13px ') + FONT; var mw = c.measureText(text).width + 28, x = Math.round(L.pic.x + L.pic.w / 2 - mw / 2);
      x = clamp(x, 4, Math.max(4, vp().w - mw - 4)); y = Math.max(y, 6);
      c.globalAlpha = alpha; rr(c, x, y, mw, 32, PIX ? 0 : 16); c.fillStyle = 'rgba(14,18,28,0.92)'; c.fill(); c.strokeStyle = C.accent; c.lineWidth = 1; c.stroke();
      c.fillStyle = C.text; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(text, x + mw / 2, y + 16.5); c.restore();
    }
    function hints(w) {
      var H = MODE === 'three' ? [['Drag', 'orbit'], ['Wheel', 'closer'], ['Q', 'E', 'roll']] : [['Drag', 'move'], ['Wheel', 'zoom']];
      if (w > 900) H = H.concat([['Enter', 'save'], ['Esc', 'close']]);
      return H;
    }
    /* key caps + a word each, left to right from x; returns false (and draws nothing) when they do not fit before xMax */
    function drawHints(c, x, y, xMax) {
      var H = hints(vp().w), i, j, wsum = 0, parts = [];
      c.font = (PIX ? 'bold 11px ' : '600 11px ') + FONT;
      for (i = 0; i < H.length; i++) { var it = { keys: [], word: H[i][H[i].length - 1] }; for (j = 0; j < H[i].length - 1; j++) it.keys.push({ t: H[i][j], w: Math.ceil(c.measureText(H[i][j]).width) + 12 }); it.ww = Math.ceil(c.measureText(it.word).width); parts.push(it); wsum += it.ww + 6 + 16; for (j = 0; j < it.keys.length; j++) wsum += it.keys[j].w + 3; }
      if (x + wsum > xMax) return false;
      c.textBaseline = 'middle';
      for (i = 0; i < parts.length; i++) {
        for (j = 0; j < parts[i].keys.length; j++) {
          var k = parts[i].keys[j]; rr(c, x + 0.5, y - 9.5, k.w, 19, PIX ? 0 : 4); c.fillStyle = C.chip; c.fill(); c.strokeStyle = '#46507a'; c.lineWidth = 1; c.stroke();
          c.fillStyle = C.text; c.textAlign = 'center'; c.fillText(k.t, x + 0.5 + k.w / 2, y + 0.5); x += k.w + 3;
        }
        c.fillStyle = C.dim; c.textAlign = 'left'; c.fillText(parts[i].word, x + 3, y + 0.5); x += parts[i].ww + 6 + 16;
      }
      return true;
    }
    function render() {
      var V = vp(), bw = Math.round(V.w * V.dpr), bh = Math.round(V.h * V.dpr), key = bw + 'x' + bh + ':' + (canvas ? canvas.width + 'x' + canvas.height : '');
      var btn = buttonWanted() ? buttonRect() : null;
      drawn = [];
      if (!busy() && !btn) { if (overlay && overlay.style.display !== 'none') { overlay.style.display = 'none'; } S.button = null; return; }
      ensureOverlay(); if (!overlay) return;
      if (key !== lastVP) { lastVP = key; dirty = true; srcDirty = true; }
      if (overlay.width !== bw || overlay.height !== bh) { overlay.width = bw; overlay.height = bh; dirty = true; }
      if (overlay.style.display !== 'block') { overlay.style.display = 'block'; dirty = true; }
      overlay.style.pointerEvents = busy() ? 'auto' : 'none';
      var bkey = btn ? btn.x + ',' + btn.y + ',' + btn.w : '';
      if (bkey !== S.btnKey) { S.btnKey = bkey; dirty = true; }
      if (!dirty) { if (btn) drawn.push(btn.native); return; }
      dirty = false;
      g.setTransform(V.dpr, 0, 0, V.dpr, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; g.clearRect(0, 0, V.w, V.h);
      if (!busy()) {
        S.button = btn; drawn.push(btn.native);
        g.globalAlpha = 0.9; rr(g, btn.x, btn.y, btn.w, btn.h, PIX ? 0 : 10); g.fillStyle = 'rgba(16,20,30,0.78)'; g.fill();
        g.strokeStyle = 'rgba(255,255,255,0.55)'; g.lineWidth = 1.5; rr(g, btn.x + 0.75, btn.y + 0.75, btn.w - 1.5, btn.h - 1.5, PIX ? 0 : 10); g.stroke();
        g.globalAlpha = 1; cameraIcon(g, btn.x, btn.y, btn.w, '#ffffff');
        return;
      }
      S.button = null;
      if (S.riding) { renderRide(V); return; }
      L = buildLayout(V.w, V.h);
      var fade = clamp(S.openT / 140, 0, 1);
      g.fillStyle = C.back; g.fillRect(0, 0, V.w, V.h);
      /* picture */
      paint(g, L.pic, L.frame, false);
      g.fillStyle = 'rgba(8,10,16,0.82)';
      if (L.frame.w < L.pic.w - 0.5) { g.fillRect(L.pic.x, L.pic.y, L.frame.x - L.pic.x, L.pic.h); g.fillRect(L.frame.x + L.frame.w, L.pic.y, L.pic.x + L.pic.w - L.frame.x - L.frame.w, L.pic.h); }
      if (L.frame.h < L.pic.h - 0.5) { g.fillRect(L.pic.x, L.pic.y, L.pic.w, L.frame.y - L.pic.y); g.fillRect(L.pic.x, L.frame.y + L.frame.h, L.pic.w, L.pic.y + L.pic.h - L.frame.y - L.frame.h); }
      g.strokeStyle = 'rgba(255,255,255,0.85)'; g.lineWidth = 1; g.strokeRect(Math.round(L.frame.x) + 0.5, Math.round(L.frame.y) + 0.5, Math.round(L.frame.w) - 1, Math.round(L.frame.h) - 1);
      var fl = clamp(1 - (S.T - S.flashT) / 220, 0, 1);
      if (fl > 0) { g.fillStyle = 'rgba(255,255,255,' + (fl * 0.85) + ')'; g.fillRect(L.frame.x, L.frame.y, L.frame.w, L.frame.h); }
      /* bars: top bar + bottom panel; on a short screen only the two-row panel */
      var tt = 'PHOTO MODE';
      g.textBaseline = 'middle'; g.textAlign = 'left';
      g.fillStyle = C.panel; g.fillRect(0, L.panel.y, V.w, L.panel.h); g.fillStyle = C.edge; g.fillRect(0, L.panel.y, V.w, 1);
      if (!L.compact) {
        g.fillStyle = C.panel; g.fillRect(0, 0, V.w, L.top.h); g.fillStyle = C.edge; g.fillRect(0, L.top.h - 1, V.w, 1);
        cameraIcon(g, 8, 8, 30, C.accent);
        g.font = (PIX ? 'bold 13px ' : '700 14px ') + FONT; g.fillStyle = C.text; g.fillText(tt, 44, L.top.h / 2 + 0.5); var tw = g.measureText(tt).width;
        drawHints(g, 44 + tw + 20, L.top.h / 2, L.close.x - 12);
      } else if (L.readout && L.readout.text) {
        g.font = (PIX ? 'bold 10px ' : '700 10px ') + FONT; g.fillStyle = C.dim;
        if (L.readout.x + g.measureText(L.readout.text).width < V.w - 8) g.fillText(L.readout.text, L.readout.x, L.readout.y + 0.5);
      }
      drawChip(g, L.close);
      for (var i = 0; i < L.chips.length; i++) {
        var ch = L.chips[i];
        if (ch.first && ch.group && !L.compact) { g.font = (PIX ? 'bold 10px ' : '700 10px ') + FONT; g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.fillStyle = C.dim; g.fillText(ch.group, ch.x + 1, ch.y - 5); }
        drawChip(g, ch);
      }
      /* toast, or the typing hint while the caption is edited */
      var ta = clamp(1 - (S.T - S.toastT - 1500) / 300, 0, 1), tyy = L.frame.y - 40 >= L.top.h + 6 ? Math.round(L.frame.y - 40) : Math.round(Math.max(L.top.h + 10, L.frame.y + 12));
      if (S.editing) pill(g, ((coarse || S.touch) ? 'Type, then tap the picture' : 'Type a caption, Enter to finish'), 1, tyy);
      else if (S.toast && ta > 0 && S.T - S.toastT < 1800) pill(g, S.toast, ta, tyy);
      if (fade < 1) { g.fillStyle = 'rgba(11,14,21,' + (1 - fade) * 0.6 + ')'; g.fillRect(0, 0, V.w, V.h); }
    }
    function renderRide(V) {
      var a = VW() / VH(), pw = V.w, ph = pw / a; if (ph > V.h) { ph = V.h; pw = ph * a; }
      var pr = { x: Math.round((V.w - pw) / 2), y: Math.round((V.h - ph) / 2), w: Math.round(pw), h: Math.round(ph) };
      L = { pic: pr, frame: pr, chips: [], ride: true };
      g.fillStyle = '#05070b'; g.fillRect(0, 0, V.w, V.h);
      paint(g, pr, pr, false);
      var bar = Math.round(pr.h * 0.085); g.fillStyle = '#05070b'; g.fillRect(pr.x, pr.y, pr.w, bar); g.fillRect(pr.x, pr.y + pr.h - bar, pr.w, bar);
      /* title and prompt live inside the lower bar: nothing is ever printed over the picture */
      var fs = clamp(Math.round(bar * 0.44), 12, 30), tl = String(o.title || ''), mx = Math.round(bar * 0.5), by = pr.y + pr.h - bar / 2 + 0.5;
      var blink = 0.55 + 0.45 * Math.sin(S.rideT / 420), msg = (coarse || S.touch) ? 'Tap to play' : 'Press any key';
      g.textBaseline = 'middle'; g.font = (PIX ? 'bold ' : '600 ') + Math.max(11, Math.round(fs * 0.72)) + 'px ' + FONT; g.textAlign = 'right';
      var mw2 = g.measureText(msg).width;
      g.globalAlpha = blink; g.fillStyle = '#ffffff'; g.fillText(msg, pr.x + pr.w - mx, by); g.globalAlpha = 1;
      if (tl) {
        g.font = (PIX ? 'bold ' : '600 ') + fs + 'px ' + FONT; g.textAlign = 'left'; g.fillStyle = '#ffffff';
        var room = pr.w - mx * 3 - mw2, tw2 = g.measureText(tl).width, sc = Math.min(1, room / Math.max(1, tw2));
        g.save(); g.translate(pr.x + mx, by); g.scale(sc, sc); g.fillText(tl, 0, 0); g.restore();
      }
      var fade = clamp(S.rideT / 900, 0, 1);
      if (fade < 1) { g.fillStyle = 'rgba(5,7,11,' + (1 - fade) + ')'; g.fillRect(0, 0, V.w, V.h); }
    }

    /* ----- input ----- */
    function on(target, type, fn, opt) { if (!target || !target.addEventListener) return; target.addEventListener(type, fn, opt === undefined ? false : opt); listeners.push([target, type, fn, opt === undefined ? false : opt]); }
    function swallow(e) { S.swallowed++; if (e.cancelable) e.preventDefault(); e.stopPropagation(); if (e.stopImmediatePropagation) e.stopImmediatePropagation(); }
    function noteInput() { S.idleMs = 0; S.lastInputT = S.T; }
    function onKeyDown(e) {
      if (SKIP) return;
      noteInput();
      if (S.riding) { stopRide('key'); swallow(e); return; }
      if (!S.open) {
        var tg = e.target, tn = tg && tg.tagName;      /* typing in a text field of the page is not the photo key */
        if (tg && (tn === 'TEXTAREA' || tg.isContentEditable || (tn === 'INPUT' && !/^(range|checkbox|radio|button|submit)$/i.test(tg.type || '')))) return;
        if (e.code === P.key && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) { if (open()) swallow(e); }
        return;
      }
      if (e.ctrlKey || e.metaKey) return;
      var c = e.code;
      if (S.editing) {
        if (c === 'Enter' || c === 'Escape' || c === 'NumpadEnter') { endEdit(); swallow(e); }
        else { S.blockedKeys++; e.stopPropagation(); if (e.stopImmediatePropagation) e.stopImmediatePropagation(); }   /* typing reaches the field, not the game */
        return;
      }
      swallow(e); S.blockedKeys++;
      if (c === P.key && S.T - S.editEndT < 1500) return;      /* still typing the caption? a letter must not close the screen */
      if (c === P.key || c === 'Escape') { if (!e.repeat) close(); return; }
      var three3 = MODE === 'three' && S.camT, st = e.shiftKey ? 3 : 1;
      if (c === 'ArrowLeft' || c === 'KeyA') three3 ? set({ yaw: S.camT.yaw - 0.09 * st }) : set({ x: S.vt.cx - VW() * 0.06 * st / S.vt.zoom });
      else if (c === 'ArrowRight' || c === 'KeyD') three3 ? set({ yaw: S.camT.yaw + 0.09 * st }) : set({ x: S.vt.cx + VW() * 0.06 * st / S.vt.zoom });
      else if (c === 'ArrowUp' || c === 'KeyW') three3 ? set({ pitch: S.camT.pitch + 0.06 * st }) : set({ y: S.vt.cy - VW() * 0.06 * st / S.vt.zoom });
      else if (c === 'ArrowDown' || c === 'KeyS') three3 ? set({ pitch: S.camT.pitch - 0.06 * st }) : set({ y: S.vt.cy + VW() * 0.06 * st / S.vt.zoom });
      else if (c === 'Equal' || c === 'NumpadAdd') act(three3 ? 'dolly+' : 'zoom+');
      else if (c === 'Minus' || c === 'NumpadSubtract') act(three3 ? 'dolly-' : 'zoom-');
      else if (c === 'KeyQ' && three3) act('roll-');
      else if (c === 'KeyE' && three3) act('roll+');
      else if (c === 'BracketLeft' && three3) act('fov+');
      else if (c === 'BracketRight' && three3) act('fov-');
      else if (e.repeat) return;
      else if (c === 'KeyF') set({ frame: cycle(frameList(), S.frame, e.shiftKey ? -1 : 1) });
      else if (c === 'KeyL') set({ look: cycle(LOOKS, S.look, e.shiftKey ? -1 : 1) });
      else if (c === 'KeyH' && hudAvailable()) act('hud');
      else if (c === 'KeyC') act('edit');
      else if (c === 'KeyR') act('reset');
      else if (c === 'Enter' || c === 'NumpadEnter') act('save');
    }
    function onWinPointerDown(e) {
      if (SKIP) return;
      if (S.guardUntil && Date.now() < S.guardUntil && !busy()) { S.guarded++; swallow(e); return; }
      if (e.pointerType === 'touch' && !S.touch) { S.touch = true; dirty = true; }
      noteInput();
      if (S.riding) { stopRide('pointer'); swallow(e); return; }
      if (S.open) return;
      if (S.button && hit(S.button, e.clientX, e.clientY)) { swallow(e); open(); }
    }
    function onWinMove() { if (!SKIP && !busy()) noteInput(); }
    function chipAt(x, y) {
      if (!L || !L.chips) return null;
      if (L.close && hit(L.close, x, y)) return L.close;
      for (var i = 0; i < L.chips.length; i++) if (hit(L.chips[i], x, y)) return L.chips[i];
      return null;
    }
    function onPointerDown(e) {
      if (!S.open) return;
      e.preventDefault(); e.stopPropagation(); noteInput();
      var x = e.clientX, y = e.clientY, ch = chipAt(x, y);
      if (ch) { var keepEdit = ch.id === 'edit' || ch.id === 'caption'; if (S.editing && !keepEdit) endEdit(); act(ch.id); if (/^(zoom|roll|fov|dolly)/.test(ch.id)) S.hold = { id: ch.id, t0: S.T, next: S.T + 380 }; return; }
      if (S.editing) endEdit();
      if (!hit(L.pic, x, y) || !L.stage || y < L.stage.y - 8 || y > L.stage.y + L.stage.h + 8) return;
      pointers[e.pointerId] = { x: x, y: y };
      try { overlay.setPointerCapture(e.pointerId); } catch (er) { }
      var ids = Object.keys(pointers);
      if (ids.length === 2) { var a = pointers[ids[0]], b = pointers[ids[1]]; drag = { pinch: Math.hypot(a.x - b.x, a.y - b.y) || 1 }; }
      else drag = { x: x, y: y };
    }
    function onPointerMove(e) {
      if (!S.open) return;
      var x = e.clientX, y = e.clientY, p = pointers[e.pointerId];
      if (!p) { var ch = chipAt(x, y), id = ch ? ch.id : null; if (id !== S.hover) { S.hover = id; dirty = true; } overlay.style.cursor = id ? 'pointer' : (L && hit(L.pic, x, y) ? 'grab' : 'default'); return; }
      overlay.style.cursor = 'grabbing';
      e.preventDefault();
      var dx = x - p.x, dy = y - p.y; p.x = x; p.y = y;
      var ids = Object.keys(pointers), three3 = MODE === 'three' && S.camT;
      if (ids.length >= 2 && drag && drag.pinch) {
        var a = pointers[ids[0]], b = pointers[ids[1]], d = Math.hypot(a.x - b.x, a.y - b.y) || 1, r = d / drag.pinch; drag.pinch = d;
        if (three3) set({ dist: S.camT.dist / r }); else set({ zoom: S.vt.zoom * r });
      } else if (ids.length === 1) {
        if (three3) set({ yaw: S.camT.yaw - dx * 0.0065, pitch: S.camT.pitch + dy * 0.005 });
        else { var k = VW() / L.pic.w / S.vt.zoom; set({ x: S.vt.cx - dx * k, y: S.vt.cy - dy * k }); }
      }
    }
    function onPointerUp(e) {
      S.hold = null; if (overlay) overlay.style.cursor = 'default';
      delete pointers[e.pointerId];
      var ids = Object.keys(pointers);
      drag = ids.length === 1 ? { x: pointers[ids[0]].x, y: pointers[ids[0]].y } : null;
    }
    function onWheel(e) {
      if (!S.open) return;
      e.preventDefault(); e.stopPropagation(); noteInput();
      var f = Math.exp(-clamp(e.deltaY, -240, 240) * 0.0022);
      if (MODE === 'three' && S.camT) { set({ dist: S.camT.dist / f }); return; }
      if (!hit(L.pic, e.clientX, e.clientY)) { set({ zoom: S.vt.zoom * f }); return; }
      /* keep the point under the pointer where it is */
      var W = VW(), H = VH(), u = (e.clientX - L.pic.x) / L.pic.w - 0.5, w = (e.clientY - L.pic.y) / L.pic.h - 0.5, z0 = S.vt.zoom, z1 = clamp(z0 * f, num(P.zoomMin, 1), num(P.zoomMax, 4));
      set({ zoom: z1, x: S.vt.cx + u * W * (1 / z0 - 1 / z1), y: S.vt.cy + w * H * (1 / z0 - 1 / z1) });
    }
    if (!SKIP && root.addEventListener) {
      on(root, 'keydown', onKeyDown, true); on(root, 'pointerdown', onWinPointerDown, true); on(root, 'pointermove', onWinMove, true);
      on(root, 'wheel', function () { if (!busy()) noteInput(); }, { capture: true, passive: true });
      on(root, 'touchstart', function (e) { if (S.riding) { stopRide('touch'); swallow(e); } else noteInput(); }, { capture: true, passive: false });
      var tail = ['click', 'mouseup', 'mousedown', 'touchend', 'pointerup', 'dblclick'];
      for (var ti = 0; ti < tail.length; ti++) on(root, tail[ti], onTail, { capture: true, passive: false });
      on(root, 'resize', touchDirty); on(root, 'scroll', touchDirty, true);
    }

    /* ----- the two calls the game makes ----- */
    function update(dtMs) {
      if (SKIP) return;
      var dt = num(dtMs, 1000 / 60); S.T += dt; S.updates++;
      if (S.open) {
        S.updatesOpen++; S.openT += dt;
        if (S.hold && S.T >= S.hold.next) { S.hold.next = S.T + 110; act(S.hold.id); }      /* a held - / + keeps going */
        var kq = 1 - Math.exp(-dt / 85), moved = false, i;
        if (MODE === 'three' && S.camT) {
          var kk = ['yaw', 'pitch', 'dist', 'roll', 'fov'];
          for (i = 0; i < kk.length; i++) { var d = S.camT[kk[i]] - S.cam[kk[i]]; if (Math.abs(d) > 1e-4) { S.cam[kk[i]] += d * kq; moved = true; } else if (d) { S.cam[kk[i]] = S.camT[kk[i]]; moved = true; } }
        } else {
          var f = fix(S.vt); S.leak = f.leak; S.vt = { cx: f.cx, cy: f.cy, zoom: f.zoom };
          var vv = ['cx', 'cy', 'zoom'];
          for (i = 0; i < vv.length; i++) { var dd = S.vt[vv[i]] - S.v[vv[i]]; if (Math.abs(dd) > (vv[i] === 'zoom' ? 5e-4 : 0.02)) { S.v[vv[i]] += dd * kq; moved = true; } else if (dd) { S.v[vv[i]] = S.vt[vv[i]]; moved = true; } }
        }
        if (moved) { srcDirty = true; dirty = true; }
        if (S.openT < 180 || S.T - S.flashT < 260 || (S.toast && S.T - S.toastT < 1900) || S.editing) dirty = true;
        return;
      }
      if (S.riding) {
        S.rideT += dt; var t = S.rideT / 1000;
        if (MODE === 'three' && S.cam) {
          S.cam.yaw += dt / 1000 * 0.11; S.cam.pitch = clamp(0.36 + 0.12 * Math.sin(t * 0.23), num(three.minPitch, 0.03), 1.3); S.cam.dist = S.cam.r0 * (1.12 + 0.14 * Math.sin(t * 0.17 + 1));
        } else { var rl = rideLimits(), r = ridePath(t, VW(), VH(), rl), c = constrain(r, VW(), VH(), rl, null, 0, 1, 4); S.v = { cx: c.cx, cy: c.cy, zoom: c.zoom }; S.vt = S.v; }
        srcDirty = true; dirty = true;
        return;
      }
      var after = num(P.attractAfter, 0);
      if (after > 0 && cb('idleScreen') === true) { S.idleMs += dt; if (S.idleMs >= after * 1000) startRide(); }
      else S.idleMs = 0;
    }
    function draw() {
      if (SKIP || !canvas || !doc) return;
      S.draws++;
      try { render(); } catch (e) { errors++; warn('draw: ' + (e && e.message)); }
    }
    function state() {
      var W = VW(), H = VH(), f = frameIn({ x: S.v.cx - W / S.v.zoom / 2, y: S.v.cy - H / S.v.zoom / 2, w: W / S.v.zoom, h: H / S.v.zoom }, aspect());
      return {
        version: VERSION, mode: MODE, skipped: SKIP, open: S.open, riding: S.riding, busy: busy(), frame: S.frame, look: S.look, hud: S.hud, hudAvailable: hudAvailable(),
        caption: S.caption, captionOn: S.captionOn, editing: S.editing, captionBox: S.capBox, hudBoxes: S.hud ? hudBoxes() : [], view: { cx: S.v.cx, cy: S.v.cy, zoom: S.v.zoom }, crop: f, leak: S.leak,
        cam: S.cam ? { yaw: S.cam.yaw, pitch: S.cam.pitch, dist: S.cam.dist, roll: S.cam.roll, fov: S.cam.fov } : null,
        opens: S.opens, closes: S.closes, rides: S.rides, rideStops: S.rideStops, saves: S.saves, updates: S.updates, updatesOpen: S.updatesOpen, draws: S.draws,
        idleMs: S.idleMs, attractAfter: num(P.attractAfter, 0), key: P.key, button: S.button ? { x: S.button.x, y: S.button.y, w: S.button.w, h: S.button.h, corner: S.button.corner } : null,
        swallowed: S.swallowed, blockedKeys: S.blockedKeys, guarded: S.guarded, errors: errors, warnings: warnings.slice(),
        layout: L && busy() ? { pic: L.pic, frame: L.frame, panel: L.panel || null, compact: !!L.compact, stage: L.stage || null, tab: L.tabKey || null, chips: (L.chips || []).map(function (c) { return { id: c.id, x: c.x, y: c.y, w: c.w, h: c.h, off: !!c.off }; }).concat(L.close ? [{ id: 'close', x: L.close.x, y: L.close.y, w: L.close.w, h: L.close.h }] : []) } : null
      };
    }
    function destroy() {
      if (S.open) close(); if (S.riding) stopRide('destroy');
      for (var i = 0; i < listeners.length; i++) { try { listeners[i][0].removeEventListener(listeners[i][1], listeners[i][2], listeners[i][3]); } catch (e) { } }
      listeners = [];
      if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay); overlay = null;
      if (input && input.parentNode) input.parentNode.removeChild(input); input = null;
    }
    var api = {
      version: VERSION, update: update, draw: draw, busy: busy, isOpen: function () { return S.open; }, riding: function () { return S.riding; },
      open: open, close: close, toggle: function () { return S.open ? close() : open(); }, startRide: startRide, stopRide: function () { return stopRide('call'); },
      set: set, press: act, state: state, capture: capture, save: save, lastPhoto: function () { return S.lastPhoto; },
      lastDrawn: function () { return drawn.slice(); }, param: function (key, v) { if (arguments.length > 1) { P[key] = v; if (key === 'corner') S.corner = null; dirty = true; } return P[key]; },
      skipped: function () { return SKIP; }, mode: function () { return MODE; }, destroy: destroy
    };
    return api;
  }

  root.GameDNA_PhotoMode = { version: VERSION, create: create, frames: FRAMES, looks: LOOKS, defaults: DEFAULTS, _constrain: constrain, _frameIn: frameIn, _ridePath: ridePath, _layout: layout, _compact: compact };
})(typeof window !== 'undefined' ? window : this);
