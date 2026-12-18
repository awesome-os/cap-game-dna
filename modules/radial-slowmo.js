/* radial-slowmo.js - Game DNA C-13 "Radial menu with slow motion" (module v1.0.0)
 *
 * One plain script, no dependencies, no import/export. Defines one global: GameDNA_RadialSlowmo.
 * Hold a key / mouse button / touch button (or long-press the canvas) to open a ring of 4-8 slots around the hero.
 * While the ring is open the world runs slowed (fixed-step hosts: step() returns false on the steps the world must skip),
 * the scene dims and desaturates around the hero, the ring opens and closes with spring motion; pick by direction keys,
 * gamepad stick, mouse angle or touch drag; release confirms, a quick tap does not open (onTap), Escape / a second finger /
 * a click outside the ring cancels.
 *
 * All motion and selection advance in step(); draw() only paints, so ?t=<ms>&freeze=1 matches live play.
 * No Math.random, no wall clock. ASCII only.
 */
(function (root) {
  'use strict';

  var VERSION = '1.0.1';
  var STEP = 1000 / 60;
  var DEF = {
    slots: 6, slowmo: 0.2, holdMs: 180, radius: 'auto', dim: 0.5, desat: 0.85, key: 'q', mouse: 'right',
    touch: 'auto', longpress: 'on', longpressMs: 420, style: 'auto', spring: 'springy', labels: 'on', reduced: 'system'
  };
  var CANCEL_KEYS = { Escape: 1, Backspace: 1 };
  var AIM_KEYS = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0], KeyW: [0, -1], KeyS: [0, 1], KeyA: [-1, 0], KeyD: [1, 0] };

  /* ---------- 5x7 pixel font (uppercase) ---------- */
  var FONT = {
    A: '01110,10001,10001,11111,10001,10001,10001', B: '11110,10001,10001,11110,10001,10001,11110', C: '01110,10001,10000,10000,10000,10001,01110',
    D: '11110,10001,10001,10001,10001,10001,11110', E: '11111,10000,10000,11110,10000,10000,11111', F: '11111,10000,10000,11110,10000,10000,10000',
    G: '01110,10001,10000,10111,10001,10001,01111', H: '10001,10001,10001,11111,10001,10001,10001', I: '01110,00100,00100,00100,00100,00100,01110',
    J: '00111,00010,00010,00010,00010,10010,01100', K: '10001,10010,10100,11000,10100,10010,10001', L: '10000,10000,10000,10000,10000,10000,11111',
    M: '10001,11011,10101,10101,10001,10001,10001', N: '10001,10001,11001,10101,10011,10001,10001', O: '01110,10001,10001,10001,10001,10001,01110',
    P: '11110,10001,10001,11110,10000,10000,10000', Q: '01110,10001,10001,10001,10101,10010,01101', R: '11110,10001,10001,11110,10100,10010,10001',
    S: '01111,10000,10000,01110,00001,00001,11110', T: '11111,00100,00100,00100,00100,00100,00100', U: '10001,10001,10001,10001,10001,10001,01110',
    V: '10001,10001,10001,10001,10001,01010,00100', W: '10001,10001,10001,10101,10101,10101,01010', X: '10001,10001,01010,00100,01010,10001,10001',
    Y: '10001,10001,01010,00100,00100,00100,00100', Z: '11111,00001,00010,00100,01000,10000,11111',
    0: '01110,10001,10011,10101,11001,10001,01110', 1: '00100,01100,00100,00100,00100,00100,01110', 2: '01110,10001,00001,00010,00100,01000,11111',
    3: '11111,00010,00100,00010,00001,10001,01110', 4: '00010,00110,01010,10010,11111,00010,00010', 5: '11111,10000,11110,00001,00001,10001,01110',
    6: '00110,01000,10000,11110,10001,10001,01110', 7: '11111,00001,00010,00100,01000,01000,01000', 8: '01110,10001,10001,01110,10001,10001,01110',
    9: '01110,10001,10001,01111,00001,00010,01100', '/': '00001,00010,00010,00100,01000,01000,10000', '-': '00000,00000,00000,01110,00000,00000,00000',
    '.': '00000,00000,00000,00000,00000,01100,01100', '?': '01110,10001,00001,00010,00100,00000,00100', '+': '00000,00100,00100,11111,00100,00100,00000',
    "'": '00100,00100,01000,00000,00000,00000,00000', ',': '00000,00000,00000,00000,01100,00100,01000', ':': '00000,01100,01100,00000,01100,01100,00000',
    '!': '00100,00100,00100,00100,00100,00000,00100', ' ': '000,000,000,000,000,000,000'
  };
  var GLY = {};
  (function () { for (var k in FONT) { var r = FONT[k].split(','); GLY[k] = { w: r[0].length, rows: r }; } })();
  function ptextW(s) { var w = 0; s = String(s).toUpperCase(); for (var i = 0; i < s.length; i++) { var q = GLY[s.charAt(i)] || GLY['?']; w += q.w + 1; } return Math.max(0, w - 1); }
  function ptext(g, s, x, y, col, shadow) {
    s = String(s).toUpperCase(); x = Math.round(x); y = Math.round(y);
    var pass = function (ox, oy, c) {
      g.fillStyle = c; var xx = x + ox;
      for (var i = 0; i < s.length; i++) {
        var q = GLY[s.charAt(i)] || GLY['?'];
        for (var r = 0; r < 7; r++) for (var j = 0; j < q.w; j++) if (q.rows[r].charAt(j) === '1') g.fillRect(xx + j, y + oy + r, 1, 1);
        xx += q.w + 1;
      }
    };
    if (shadow) pass(1, 1, shadow);
    pass(0, 0, col);
  }
  // 3x5 digits for count badges
  var DIG = { 0: '111,101,101,101,111', 1: '010,110,010,010,111', 2: '111,001,111,100,111', 3: '111,001,011,001,111', 4: '101,101,111,001,001',
    5: '111,100,111,001,111', 6: '111,100,111,101,111', 7: '111,001,010,010,010', 8: '111,101,111,101,111', 9: '111,101,111,001,111', x: '000,101,010,101,000' };
  function pdigits(g, s, x, y, col) {
    s = String(s); g.fillStyle = col;
    for (var i = 0; i < s.length; i++) { var d = DIG[s.charAt(i)]; if (!d) continue; var r = d.split(','); for (var yy = 0; yy < 5; yy++) for (var xx = 0; xx < 3; xx++) if (r[yy].charAt(xx) === '1') g.fillRect(x + i * 4 + xx, y + yy, 1, 1); }
  }

  /* ---------- 12x12 pixel icons (hand-pixelled, 1 px outline) ---------- */
  var IPAL = { o: '#1a1024', w: '#ffffff', s: '#dfe6f2', S: '#9aa6bc', t: '#5c6680', y: '#ffd166', Y: '#c8902a', b: '#c08848', B: '#7a4a24', d: '#4a2a14',
    r: '#ff5a4a', R: '#b02838', p: '#ffb0a0', g: '#7ade5a', G: '#2e8a3e', a: '#9ae4ff', A: '#3a8ad8', c: '#1c4e9a', e: '#ffa040', E: '#e0502a',
    k: '#3a2a48', K: '#5e4c78', v: '#d8c0ff', V: '#8a68d8', u: '#fff4b0' };
  var ICONS = {
    sword: '.........owo,........owSo,.......owSo.,......osSo..,.....osSo...,.o..osSo....,oYoosSo.....,.oysSo......,.obyo.......,oBooYo......,yo..o.......,o...........',
    bow: '....oo..oswo,...oBuo.owso,..obBouoSoo.,.obBoouSo...,obBo.oSo....,obBooSuo....,obBoSouo....,obBSoouo....,.oSBoouo....,oRrbBouo....,.oRoBuo.....,..o.oo......',
    bomb: '........oeuy,........oboe,...oooooboeo,..okkkkSo.o.,.okKkkkko...,okKvKkkkko..,okkKkkkkko..,okkkkkkkko..,okkkkkkkko..,.okkkkkko...,..okkkko....,...oooo.....',
    potion: '....obBo....,....obBo....,....oaAo....,....oaAo....,...oaaAAo...,..oaaaAAAo..,.orrwprrrro.,.orrpprrrro.,.orrrrrrrRo.,..orrrrrRo..,..oRRRRRRo..,...oooooo...',
    fire: '....oeo.....,....oeeo....,...oeEeo..o.,...oeEeeooeo,..oeEEyeeoeo,.oeeEyyEeeo.,.oeEyyuyEeo.,oeEyyuuyEeo.,oeEyuuuyEeo.,oeEyuuuyEeo.,.oeEyyyEeo..,..oeEEEeo...',
    frost: '....owo.....,.oooAaAooo..,owAooaooAwo.,.oaooaooao..,oAoaaaaaaAo.,.oooowoooo..,oAaaaaaaoAo.,owaooaooao..,.oAooaooAwo.,..ooAaAooo..,....owo.....,.....o......',
    shield: '.ooooooooo..,oyyyyyyyyyo.,oyAAAAaaayo.,oyAAAAaaayo.,oyAAAyaaayo.,oyAAyyyaayo.,oyAAAyaaayo.,oycAAAaaAyo.,.oycAAAAyo..,..oycAAyo...,...oyyyo....,....ooo.....',
    boomerang: '............,.ooo........,oyybooo.....,oBBBbbbo....,.oooBBybo...,....oobBo...,.....obBo...,......obBo..,......obBo..,......oyo...,.......o....,............',
    bolt: '.....oyyyo..,....oyyuo...,...oyyuo....,..oyyuooo...,.oyyuyyyyo..,..oooyuYo...,...oyuYo....,..oyuYo.....,.oyuYo......,oyuYo.......,oyYo........,.oo.........',
    lantern: '...oSSSo....,..oSoooSo...,..otSSSto...,.otBBBBBto..,.oByuuuybo..,.oByuwuybo..,.oByuuuybo..,.oByyuyybo..,.otBBBBBto..,..otSSSto...,...ooooo....,............'
  };
  var ALIAS = { blade: 'sword', attack: 'sword', dagger: 'sword', axe: 'sword', arrow: 'bow', arrows: 'bow', crossbow: 'bow', grenade: 'bomb', explosive: 'bomb',
    heal: 'potion', herb: 'potion', tonic: 'potion', elixir: 'potion', item: 'potion', flame: 'fire', fireball: 'fire', spell: 'fire', magic: 'fire',
    ice: 'frost', snow: 'frost', freeze: 'frost', guard: 'shield', block: 'shield', defend: 'shield', ward: 'shield', rang: 'boomerang', throw: 'boomerang',
    lightning: 'bolt', thunder: 'bolt', shock: 'bolt', dash: 'bolt', light: 'lantern', lamp: 'lantern', torch: 'lantern' };
  var ICACHE = {};
  function mkCanvas(w, h) { try { if (typeof document === 'undefined') return null; var c = document.createElement('canvas'); c.width = w; c.height = h; return c; } catch (e) { return null; } }
  function iconKey(k) { k = String(k || '').toLowerCase(); return ICONS[k] ? k : ALIAS[k] || null; }
  function pixelIcon(key, grey) {
    var id = key + (grey ? ':g' : ''); if (ICACHE[id] !== undefined) return ICACHE[id];
    var c = mkCanvas(12, 12); if (!c) return (ICACHE[id] = null);
    var g = c.getContext('2d'), rows = ICONS[key].split(',');
    for (var y = 0; y < 12; y++) for (var x = 0; x < 12; x++) {
      var ch = rows[y].charAt(x); if (ch === '.' || !IPAL[ch]) continue;
      var col = IPAL[ch];
      if (grey && ch !== 'o') { var n = parseInt(col.slice(1), 16), l = Math.round(((n >> 16) * 0.3 + ((n >> 8) & 255) * 0.59 + (n & 255) * 0.11) * 0.55 + 40); col = 'rgb(' + l + ',' + l + ',' + (l + 10) + ')'; }
      g.fillStyle = col; g.fillRect(x, y, 1, 1);
    }
    return (ICACHE[id] = c);
  }

  /* ---------- smooth (HD) vector icons, drawn in a size x size box centred at (cx, cy) ---------- */
  function lg(g, x0, y0, x1, y1, stops) { var q = g.createLinearGradient(x0, y0, x1, y1); for (var i = 0; i < stops.length; i++) q.addColorStop(stops[i][0], stops[i][1]); return q; }
  function vIcon(g, key, cx, cy, s, grey) {
    var u = s / 24, O = '#1a1024';
    g.save(); g.translate(cx, cy); g.scale(u, u); g.lineJoin = 'round'; g.lineCap = 'round';
    if (grey) g.globalAlpha *= 0.55;
    var stroke = function (w) { g.lineWidth = w || 1.6; g.strokeStyle = O; g.stroke(); };
    if (key === 'sword') {
      g.rotate(Math.PI / 4);
      g.beginPath(); g.moveTo(-1.8, 3); g.lineTo(-1.8, -9); g.lineTo(0, -12); g.lineTo(1.8, -9); g.lineTo(1.8, 3); g.closePath();
      g.fillStyle = lg(g, -2, 0, 2, 0, [[0, '#ffffff'], [0.5, '#dfe6f2'], [0.51, '#9aa6bc'], [1, '#7a86a0']]); g.fill(); stroke();
      g.beginPath(); g.rect(-5.5, 3, 11, 2.4); g.fillStyle = lg(g, 0, 3, 0, 5.4, [[0, '#ffe08a'], [1, '#c8902a']]); g.fill(); stroke();
      g.beginPath(); g.rect(-1.2, 5.4, 2.4, 4.6); g.fillStyle = '#7a4a24'; g.fill(); stroke();
      g.beginPath(); g.arc(0, 11.2, 1.8, 0, 6.283); g.fillStyle = '#ffd166'; g.fill(); stroke();
    } else if (key === 'bow') {
      g.beginPath(); g.moveTo(-3, -10); g.quadraticCurveTo(-11, 0, -3, 10); g.lineWidth = 4.6; g.strokeStyle = O; g.stroke(); g.lineWidth = 2.6; g.strokeStyle = lg(g, -9, 0, -3, 0, [[0, '#7a4a24'], [1, '#d09858']]); g.stroke();
      g.beginPath(); g.moveTo(-3, -10); g.lineTo(-3, 10); g.lineWidth = 0.9; g.strokeStyle = '#fff4b0'; g.stroke();
      g.save(); g.rotate(-Math.PI / 4);
      g.beginPath(); g.moveTo(-11, 0); g.lineTo(9, 0); g.lineWidth = 3.4; g.strokeStyle = O; g.stroke(); g.lineWidth = 1.6; g.strokeStyle = '#c8b8a0'; g.stroke();
      g.beginPath(); g.moveTo(12.5, 0); g.lineTo(7.5, -3); g.lineTo(7.5, 3); g.closePath(); g.fillStyle = '#eef2fa'; g.fill(); stroke(1.3);
      g.beginPath(); g.moveTo(-11, 0); g.lineTo(-8, -3); g.lineTo(-6, -3); g.lineTo(-8.5, 0); g.lineTo(-6, 3); g.lineTo(-8, 3); g.closePath(); g.fillStyle = '#ff5a4a'; g.fill(); stroke(1.1);
      g.restore();
    } else if (key === 'bomb') {
      g.beginPath(); g.arc(-1.5, 2.5, 8.6, 0, 6.283); g.fillStyle = (function () { var q = g.createRadialGradient(-4.5, -1, 1, -1.5, 2.5, 9); q.addColorStop(0, '#8a76a8'); q.addColorStop(0.35, '#4a3a60'); q.addColorStop(1, '#221830'); return q; })(); g.fill(); stroke();
      g.beginPath(); g.rect(2.4, -7.2, 4, 3.4); g.fillStyle = '#9aa6bc'; g.fill(); stroke(1.2);
      g.beginPath(); g.moveTo(4.4, -7.2); g.quadraticCurveTo(6, -11, 9, -10.5); g.lineWidth = 2.6; g.strokeStyle = O; g.stroke(); g.lineWidth = 1.2; g.strokeStyle = '#c08848'; g.stroke();
      g.beginPath(); for (var k = 0; k < 8; k++) { var a = k * Math.PI / 4, r = k % 2 ? 1.6 : 3.6; g.lineTo(9.6 + Math.cos(a) * r, -10.8 + Math.sin(a) * r); } g.closePath(); g.fillStyle = '#ffd166'; g.fill();
      g.beginPath(); g.arc(9.6, -10.8, 1.2, 0, 6.283); g.fillStyle = '#fff'; g.fill();
      g.beginPath(); g.ellipse(-5, -1.5, 2.2, 1.3, -0.6, 0, 6.283); g.fillStyle = 'rgba(230,220,255,0.75)'; g.fill();
    } else if (key === 'potion') {
      g.beginPath(); g.moveTo(-2.6, -8); g.lineTo(-2.6, -3.5); g.bezierCurveTo(-10, -1, -9.5, 11, 0, 11); g.bezierCurveTo(9.5, 11, 10, -1, 2.6, -3.5); g.lineTo(2.6, -8); g.closePath();
      g.fillStyle = 'rgba(190,230,255,0.85)'; g.fill();
      g.save(); g.clip(); g.fillStyle = lg(g, 0, 0, 0, 11, [[0, '#ff7a5a'], [1, '#b02838']]); g.fillRect(-12, 1.2, 24, 12); g.fillStyle = '#ffb0a0'; g.fillRect(-12, 1.2, 24, 1.2); g.restore();
      g.beginPath(); g.moveTo(-2.6, -8); g.lineTo(-2.6, -3.5); g.bezierCurveTo(-10, -1, -9.5, 11, 0, 11); g.bezierCurveTo(9.5, 11, 10, -1, 2.6, -3.5); g.lineTo(2.6, -8); stroke();
      g.beginPath(); g.rect(-3.4, -11.5, 6.8, 3.8); g.fillStyle = '#c08848'; g.fill(); stroke(1.3);
      g.beginPath(); g.ellipse(-4.4, 3.6, 1.4, 2.6, 0.3, 0, 6.283); g.fillStyle = 'rgba(255,255,255,0.8)'; g.fill();
    } else if (key === 'fire') {
      var fl = function (sc, col) { g.beginPath(); g.moveTo(0, 11 * sc); g.bezierCurveTo(-9 * sc, 11 * sc, -9 * sc, 1 * sc, -4 * sc, -3 * sc); g.bezierCurveTo(-3 * sc, 0, -1 * sc, 1 * sc, -1 * sc, 1 * sc); g.bezierCurveTo(-3 * sc, -6 * sc, 0, -9 * sc, 1 * sc, -12 * sc); g.bezierCurveTo(3 * sc, -7 * sc, 9 * sc, -3 * sc, 8 * sc, 4 * sc); g.bezierCurveTo(8 * sc, 9 * sc, 4 * sc, 11 * sc, 0, 11 * sc); g.closePath(); g.fillStyle = col; g.fill(); };
      fl(1, '#e0502a'); g.lineWidth = 1.6; g.strokeStyle = O; g.stroke(); g.save(); g.translate(0.5, 3); fl(0.72, '#ffa040'); g.translate(0, 2.5); fl(0.45, '#fff4b0'); g.restore();
    } else if (key === 'frost') {
      for (var i = 0; i < 6; i++) { g.save(); g.rotate(i * Math.PI / 3); g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -11); g.moveTo(0, -6); g.lineTo(-3.4, -9); g.moveTo(0, -6); g.lineTo(3.4, -9); g.lineWidth = 4; g.strokeStyle = O; g.stroke(); g.lineWidth = 2; g.strokeStyle = i % 2 ? '#9ae4ff' : '#d8f4ff'; g.stroke(); g.restore(); }
      g.beginPath(); g.arc(0, 0, 2.4, 0, 6.283); g.fillStyle = '#fff'; g.fill(); stroke(1.2);
    } else if (key === 'shield') {
      g.beginPath(); g.moveTo(-9, -10); g.lineTo(9, -10); g.lineTo(9, -1); g.bezierCurveTo(9, 6, 4, 9, 0, 11.5); g.bezierCurveTo(-4, 9, -9, 6, -9, -1); g.closePath();
      g.fillStyle = '#ffd166'; g.fill(); stroke(1.8);
      g.beginPath(); g.moveTo(-6.8, -7.8); g.lineTo(6.8, -7.8); g.lineTo(6.8, -1); g.bezierCurveTo(6.8, 4.6, 3, 7, 0, 8.8); g.bezierCurveTo(-3, 7, -6.8, 4.6, -6.8, -1); g.closePath();
      g.fillStyle = lg(g, -7, 0, 7, 0, [[0, '#2a64b8'], [0.5, '#3a8ad8'], [0.51, '#7ac8f8'], [1, '#9ae4ff']]); g.fill();
      g.beginPath(); g.arc(0, -1, 2.6, 0, 6.283); g.fillStyle = '#ffd166'; g.fill(); stroke(1.1);
    } else if (key === 'boomerang') {
      g.beginPath(); g.moveTo(-10, -7); g.quadraticCurveTo(6, -9, 8, 9); g.lineTo(3.5, 9.5); g.quadraticCurveTo(2, -2, -10, -2.5); g.closePath();
      g.fillStyle = lg(g, -10, -8, 8, 9, [[0, '#e0a868'], [1, '#7a4a24']]); g.fill(); stroke(1.6);
      g.beginPath(); g.moveTo(-8, -5.5); g.quadraticCurveTo(4, -7, 6, 6); g.lineWidth = 1; g.strokeStyle = 'rgba(255,240,200,0.7)'; g.stroke();
    } else if (key === 'bolt') {
      g.beginPath(); g.moveTo(3, -12); g.lineTo(-7, 2); g.lineTo(-0.5, 2); g.lineTo(-4, 12); g.lineTo(8, -3); g.lineTo(1.5, -3); g.lineTo(6, -12); g.closePath();
      g.fillStyle = lg(g, 0, -12, 0, 12, [[0, '#fff4b0'], [0.5, '#ffd166'], [1, '#e0a020']]); g.fill(); stroke(1.6);
    } else if (key === 'lantern') {
      g.beginPath(); g.arc(0, -10, 3, Math.PI, 0); g.lineWidth = 3; g.strokeStyle = O; g.stroke(); g.lineWidth = 1.4; g.strokeStyle = '#9aa6bc'; g.stroke();
      g.beginPath(); g.rect(-6, -8, 12, 3); g.fillStyle = '#7a4a24'; g.fill(); stroke(1.3);
      g.beginPath(); g.rect(-5, -5, 10, 11); g.fillStyle = (function () { var q = g.createRadialGradient(0, 0.5, 0.5, 0, 0.5, 7); q.addColorStop(0, '#ffffff'); q.addColorStop(0.35, '#fff4b0'); q.addColorStop(1, '#e0a020'); return q; })(); g.fill(); stroke(1.3);
      g.beginPath(); g.moveTo(-2, -5); g.lineTo(-2, 6); g.moveTo(2, -5); g.lineTo(2, 6); g.lineWidth = 1; g.strokeStyle = 'rgba(122,74,36,0.8)'; g.stroke();
      g.beginPath(); g.rect(-6, 6, 12, 3); g.fillStyle = '#7a4a24'; g.fill(); stroke(1.3);
    }
    g.restore();
  }

  /* ---------- helpers ---------- */
  function num(v, d) { return v == null || v === '' || isNaN(+v) ? d : +v; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function safe(fn, ctx, args, stats) { if (typeof fn !== 'function') return undefined; try { return fn.apply(ctx, args || []); } catch (e) { if (stats) stats.errors++; return undefined; } }
  function rectsOverlap(a, b) { return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y; }
  function normRects(v) { var out = []; if (!v) return out; if (!Array.isArray(v)) v = [v]; for (var i = 0; i < v.length; i++) { var r = v[i]; if (r && isFinite(r.x) && isFinite(r.y) && r.w > 0 && r.h > 0) out.push({ x: +r.x, y: +r.y, w: +r.w, h: +r.h }); } return out; }
  // filled pixel disc by scanlines (whole pixels)
  function pdisc(g, cx, cy, r, col) {
    g.fillStyle = col; var R = r + 0.5;
    for (var y = -r; y <= r; y++) { var hw = Math.floor(Math.sqrt(Math.max(0, R * R - y * y))); g.fillRect(cx - hw, cy + y, hw * 2 + 1, 1); }
  }
  function pring(g, cx, cy, r0, r1, col) {   // annulus r0 < d <= r1, whole pixels
    g.fillStyle = col; var A = r1 + 0.5, B = r0 + 0.5;
    for (var y = -r1; y <= r1; y++) {
      var ho = Math.floor(Math.sqrt(Math.max(0, A * A - y * y))), hi = Math.abs(y) <= r0 ? Math.floor(Math.sqrt(Math.max(0, B * B - y * y))) : -1;
      if (hi < 0) g.fillRect(cx - ho, cy + y, ho * 2 + 1, 1);
      else { g.fillRect(cx - ho, cy + y, ho - hi, 1); g.fillRect(cx + hi + 1, cy + y, ho - hi, 1); }
    }
  }

  function create(o) {
    o = o || {};
    var P = {}, k;
    for (k in DEF) P[k] = DEF[k];
    function setParams(p) {
      p = p || {};
      for (var key in p) if (Object.prototype.hasOwnProperty.call(DEF, key) && p[key] != null && p[key] !== '') P[key] = p[key];
      P.slots = clamp(Math.round(num(P.slots, DEF.slots)), 2, 8);
      P.slowmo = clamp(num(P.slowmo, DEF.slowmo), 0.02, 1);
      P.holdMs = clamp(num(P.holdMs, DEF.holdMs), 0, 1000);
      P.dim = clamp(num(P.dim, DEF.dim), 0, 0.9);
      P.desat = clamp(num(P.desat, DEF.desat), 0, 1);
      P.longpressMs = clamp(num(P.longpressMs, DEF.longpressMs), 150, 1500);
      P.key = String(P.key || 'q').toLowerCase();
    }
    setParams(o.params);

    var stats = { opens: 0, selects: 0, cancels: 0, taps: 0, steps: 0, openSteps: 0, runOpen: 0, skipped: 0, swallowed: 0, errors: 0,
      noAnchor: 0, clamped: 0, resent: 0, drawTicks: 0, draws: 0, refused: 0, byMethod: { key: 0, mouse: 0, touch: 0, pad: 0, api: 0 }, lastSelect: null, lastCancel: null };
    var view = { w: 320, h: 180 };
    function readView() {
      var v = o.view || o.bounds;
      if (typeof v === 'function') v = safe(v, null, [], stats);
      if (v && v.w > 0 && v.h > 0) { view.w = +v.w; view.h = +v.h; return; }
      var cv = canvasEl(); if (cv && cv.width > 0) { view.w = cv.width; view.h = cv.height; }
    }
    function canvasEl() { var c = o.canvas; if (typeof c === 'string' && typeof document !== 'undefined') c = document.querySelector(c); return c && c.getBoundingClientRect ? c : null; }
    readView();

    var sysReduced = false, coarse = false;
    try { sysReduced = !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { sysReduced = false; }
    try { coarse = !!(root.matchMedia && root.matchMedia('(pointer: coarse)').matches); } catch (e) { coarse = false; }
    var SK = null;
    try { SK = (o.skin == null || o.skin === false || !root.GameDNA_Skin) ? null : root.GameDNA_Skin.resolve(o.skin); } catch (e) { SK = null; }
    function accent() { try { if (SK && SK.palette && SK.palette.ui && SK.palette.ui.rivet) return SK.palette.ui.rivet; } catch (e) { } return '#ffd166'; }
    function reduced() { return P.reduced === 'on' || (P.reduced === 'system' && sysReduced); }
    function pixelStyle() { return P.style === 'pixel' || (P.style !== 'smooth' && view.h <= 270); }

    /* ---------- state (all advanced in step) ---------- */
    var S = {
      phase: 'idle', method: null, holdT: 0, openAmt: 0, openVel: 0, scale: 1, acc: 0, hi: -1, equipped: num(o.equipped, 0) | 0,
      sel: [], selVel: [], cx: 0, cy: 0, ax: 0, ay: 0, hasAnchor: false, aim: { x: 0, y: 0, src: null }, needRelease: false,
      labelIdx: -1, labelPrev: -1, labelFade: 1, labelDwell: 0, ptr: { x: 0, y: 0, moved: false, ox: 0, oy: 0, seen: false },
      angle: -Math.PI / 2, confirmIdx: -1, confirmT: 0, cancelT: 0, below: true, touchSeen: false, padHeld: false, frame: 0
    };
    var queue = [], keysAim = {}, aimTouch = null, lp = null, heldSwallowed = {}, resending = false;

    function slotList() {
      var s = typeof o.slots === 'function' ? safe(o.slots, null, [], stats) : o.slots;
      if (!Array.isArray(s) || !s.length) s = [{ id: 'sword', label: 'Sword', icon: 'sword' }, { id: 'bow', label: 'Bow', icon: 'bow' }, { id: 'bomb', label: 'Bomb', icon: 'bomb' },
        { id: 'potion', label: 'Potion', icon: 'potion' }, { id: 'fire', label: 'Fire', icon: 'fire' }, { id: 'shield', label: 'Shield', icon: 'shield' },
        { id: 'frost', label: 'Frost', icon: 'frost' }, { id: 'bolt', label: 'Bolt', icon: 'bolt' }];
      var n = Math.min(s.length, typeof o.slots === 'function' || Array.isArray(o.slots) ? 8 : P.slots);
      if (Array.isArray(o.slots) || typeof o.slots === 'function') n = Math.min(s.length, 8);
      var out = [];
      for (var i = 0; i < n; i++) { var q = s[i] || {}; out.push(q); }
      return out;
    }
    function isEmpty(q) { return !q || q.disabled || (q.count != null && +q.count <= 0); }

    function geom() {
      var n = slotList().length || 1, px = pixelStyle(), m = Math.min(view.w, view.h), k = px ? 1 : view.h / 360;
      var slotR = px ? 10 : Math.round(23 * k);
      var R = P.radius === 'auto' || P.radius == null ? Math.round(m * (px ? 0.2 : 0.17)) : Math.round(num(P.radius, 40));
      R = Math.max(R, Math.ceil((2 * slotR + (px ? 3 : 6 * k)) / (2 * Math.sin(Math.PI / Math.max(n, 3)))), px ? 22 : Math.round(44 * k));
      var grow = px ? 2 : Math.round(5 * k), margin = px ? 3 : Math.round(8 * k);
      var plateH = px ? 11 : Math.round(26 * k), gap = px ? 2 : Math.round(6 * k);
      return { n: n, px: px, k: k, R: R, slotR: slotR, grow: grow, E: R + slotR + grow + 1, heroR: px ? 12 : Math.round(30 * k), tether: px ? 10 : Math.round(24 * k), margin: margin, plateH: plateH, gap: gap, btnR: px ? 11 : Math.round(26 * k) };
    }
    function slotAngle(i, n) { return -Math.PI / 2 + i * 2 * Math.PI / n; }

    function readAnchor() {
      var a = safe(o.anchor, null, [], stats);
      if (a && isFinite(a.x) && isFinite(a.y)) { S.ax = +a.x; S.ay = +a.y; S.hasAnchor = true; return true; }
      return S.hasAnchor;
    }
    function uiRects() { return normRects(typeof o.uiRects === 'function' ? safe(o.uiRects, null, [], stats) : o.uiRects); }
    function layoutFor(below, G) {
      var m = G.margin, E = G.E, w = view.w, h = view.h, lab = P.labels !== 'off' ? G.gap + G.plateH : 0;
      var top = below ? E : E + lab, bot = below ? E + lab : E;
      var fitX = function (v) { return 2 * (E + m) > w ? w / 2 : clamp(v, E + m, w - E - m); };
      var fitY = function (v) { return top + bot + 2 * m > h ? (top + (h - bot - top) / 2) : clamp(v, top + m, h - bot - m); };
      var nx = fitX(S.ax), ny = fitY(S.ay), rs = uiRects(), hit = 0;
      for (var pass = 0; pass < 3; pass++) {
        var moved = false;
        for (var i = 0; i < rs.length; i++) {
          var r = rs[i], box = { x: nx - E, y: ny - top, w: 2 * E, h: top + bot };
          if (!rectsOverlap(box, r)) continue;
          var cand = [];
          if (r.y + r.h + top + bot + m <= h) cand.push(r.y + r.h + top + 1);
          if (r.y - top - bot - m >= 0) cand.push(r.y - bot - 1);
          if (!cand.length) { hit++; continue; }
          cand.sort(function (a, b) { return Math.abs(a - ny) - Math.abs(b - ny); });
          ny = fitY(cand[0]); moved = true;
        }
        if (!moved) break;
      }
      // shifted so far that the slots would sit on the hero: move the ring clear of him instead (he stays outside it)
      var d = Math.hypot(nx - S.ax, ny - S.ay), inner = G.R - G.slotR - G.grow - G.heroR, clear = E + G.heroR + G.tether, cover = 0;
      if (d > inner && d < clear) {
        var ux = (nx - S.ax) / (d || 1), uy = (ny - S.ay) / (d || 1); if (!d) { ux = S.ax > w / 2 ? -1 : 1; uy = 0; }
        var dirs = [[ux, uy], [1, 0], [-1, 0], [0, 1], [0, -1], [0.7071, 0.7071], [-0.7071, 0.7071], [0.7071, -0.7071], [-0.7071, -0.7071]], best = null;
        for (var di = 0; di < dirs.length; di++) {
          var cx2 = fitX(S.ax + dirs[di][0] * clear), cy2 = fitY(S.ay + dirs[di][1] * clear), hh = 0;
          for (var i2 = 0; i2 < rs.length; i2++) if (rectsOverlap({ x: cx2 - E, y: cy2 - top, w: 2 * E, h: top + bot }, rs[i2])) hh++;
          var d2 = Math.hypot(cx2 - S.ax, cy2 - S.ay), cv = d2 > inner && d2 < clear - 1 ? 1 : 0, c2 = d2 + hh * 1000 + cv * 500 + di * 0.01;
          if (!best || c2 < best.c) best = { x: cx2, y: cy2, c: c2, hh: hh, cv: cv };
        }
        nx = best.x; ny = best.y; hit += best.hh; cover = best.cv;
      }
      var labC = 0;
      if (P.labels !== 'off') {
        var ly = below ? ny + E + G.gap : ny - E - G.gap - G.plateH, hr = G.heroR;
        if (rectsOverlap({ x: nx - E, y: ly, w: 2 * E, h: G.plateH }, { x: S.ax - hr, y: S.ay - hr, w: 2 * hr, h: 2 * hr })) labC = 1;
      }
      return { x: nx, y: ny, below: below, cost: Math.hypot(nx - S.ax, ny - S.ay) + hit * 1000 + cover * 500 + labC * 300 };
    }
    function targetCenter(G, keep) {
      var a = layoutFor(true, G), b = layoutFor(false, G), pick;
      if (keep === true) pick = (a.cost <= b.cost + 4) ? a : b;
      else if (keep === false) pick = (b.cost <= a.cost + 4) ? b : a;
      else pick = a.cost <= b.cost + 0.5 ? a : b;
      return { x: pick.x, y: pick.y, below: pick.below, clamped: pick.cost > 0.5 };
    }

    /* ---------- input (queued; applied in step) ---------- */
    function push(ev) { queue.push(ev); if (queue.length > 64) queue.shift(); }
    function capturing() { return S.phase === 'open'; }
    function holdKeyMatch(e) {
      var key = P.key, ek = String(e.key || '').toLowerCase(), code = String(e.code || '');
      if (key === 'shift') return ek === 'shift';
      if (key === 'tab') return ek === 'tab';
      if (key === 'space') return code === 'Space';
      return ek === key || code.toLowerCase() === 'key' + key || code.toLowerCase() === 'digit' + key;
    }
    var L = [];
    function on(t, type, fn, opt) { try { t.addEventListener(type, fn, opt); L.push([t, type, fn, opt]); } catch (e) { } }
    var kbOn = o.keyboard !== false && typeof root.addEventListener === 'function';
    if (kbOn) {
      on(root, 'keydown', function (e) {
        if (resending) return;
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        if (holdKeyMatch(e)) { e.preventDefault(); e.stopImmediatePropagation(); stats.swallowed++; if (!e.repeat) push({ t: 'press', m: 'key' }); return; }
        if (S.phase === 'open' || S.phase === 'pending') {
          if (CANCEL_KEYS[e.code] || CANCEL_KEYS[e.key]) { e.preventDefault(); e.stopImmediatePropagation(); stats.swallowed++; push({ t: 'cancel', m: 'key', why: 'cancel-key' }); return; }
        }
        if (S.phase === 'open') {
          if (/^F\d+$/.test(e.key || '') || e.key === 'Tab') return;
          e.preventDefault(); e.stopImmediatePropagation(); stats.swallowed++;
          if (e.code) heldSwallowed[e.code] = { key: e.key, code: e.code, keyCode: e.keyCode | 0 };
          if (AIM_KEYS[e.code]) { keysAim[e.code] = 1; push({ t: 'keys' }); }
          var d = /^Digit([1-8])$/.exec(e.code || ''); if (d) push({ t: 'pick', i: +d[1] - 1, m: 'key' });
        }
      }, true);
      on(root, 'keyup', function (e) {
        if (holdKeyMatch(e)) { e.preventDefault(); e.stopImmediatePropagation(); push({ t: 'release', m: 'key' }); return; }
        if (e.code) delete heldSwallowed[e.code];
        if (AIM_KEYS[e.code] && keysAim[e.code]) { delete keysAim[e.code]; push({ t: 'keys' }); }   // never swallowed: the game must see its key-ups
      }, true);
      on(root, 'blur', function () { keysAim = {}; if (S.phase === 'open' || S.phase === 'pending') push({ t: 'release', m: S.method || 'key', blur: true }); });
    }
    function toLogical(e) {
      var c = canvasEl(); if (!c) return null;
      var r = c.getBoundingClientRect(); if (!r.width || !r.height) return null;
      return { x: (e.clientX - r.left) / r.width * view.w, y: (e.clientY - r.top) / r.height * view.h };
    }
    function buttonVisible() { return P.touch === 'on' || (P.touch === 'auto' && (coarse || S.touchSeen)); }
    function buttonRect() {
      var G = geom(), r = G.btnR, m = G.margin + 1, x = view.w - m - 2 * r, y = view.h - m - 2 * r, rs = uiRects();
      for (var i = 0; i < rs.length; i++) if (rectsOverlap({ x: x, y: y, w: 2 * r, h: 2 * r }, rs[i])) y = Math.min(y, rs[i].y - 2 * r - 2);
      return { x: x, y: Math.max(m, y), w: 2 * r, h: 2 * r };
    }
    if (o.pointer !== false && typeof root.addEventListener === 'function') {
      on(root, 'pointerdown', function (e) {
        var c = canvasEl(); if (!c || e.target !== c) return;
        var p = toLogical(e); if (!p) return;
        if (e.pointerType === 'touch') S.touchSeen = true;
        if (S.phase === 'open') {   // a click picks / cancels, a second finger cancels; nothing reaches the game
          e.preventDefault(); e.stopImmediatePropagation(); stats.swallowed++;
          if (e.pointerType === 'touch') { if (!aimTouch || aimTouch.id !== e.pointerId) push({ t: 'cancel', m: 'touch', why: 'second-touch' }); return; }
          if (e.button === 0) push({ t: 'click', x: p.x, y: p.y, m: 'mouse' });
          return;
        }
        if (e.pointerType !== 'touch' && e.button === 2 && P.mouse === 'right') { e.preventDefault(); e.stopImmediatePropagation(); push({ t: 'ptr', x: p.x, y: p.y, m: 'mouse' }); push({ t: 'press', m: 'mouse' }); return; }
        if (e.pointerType === 'touch') {
          var b = buttonRect();
          if (buttonVisible() && p.x >= b.x - 3 && p.x <= b.x + b.w + 3 && p.y >= b.y - 3 && p.y <= b.y + b.h + 3) {
            e.preventDefault(); e.stopImmediatePropagation(); aimTouch = { id: e.pointerId };
            push({ t: 'tptr', x: p.x, y: p.y, start: true }); push({ t: 'press', m: 'touch' }); return;
          }
          if (P.longpress === 'on' && S.phase !== 'open' && S.phase !== 'pending' && !lp) { lp = { id: e.pointerId, x: p.x, y: p.y, steps: 0, ok: true }; }
        }
      }, true);
      on(root, 'pointermove', function (e) {
        var p = toLogical(e); if (!p) return;
        if (aimTouch && aimTouch.id === e.pointerId) { e.preventDefault(); e.stopImmediatePropagation(); push({ t: 'tptr', x: p.x, y: p.y }); return; }
        if (lp && lp.id === e.pointerId && Math.hypot(p.x - lp.x, p.y - lp.y) > Math.max(6, view.h * 0.04)) lp.ok = false;
        if (e.pointerType !== 'touch') { var c = canvasEl(); if (c && e.target === c) push({ t: 'ptr', x: p.x, y: p.y, m: 'mouse' }); }
      }, true);
      var up = function (e) {
        if (aimTouch && aimTouch.id === e.pointerId) { e.preventDefault(); e.stopImmediatePropagation(); aimTouch = null; push({ t: 'release', m: 'touch' }); return; }
        if (lp && lp.id === e.pointerId) lp = null;
        if (e.pointerType !== 'touch' && e.button === 2 && P.mouse === 'right' && (S.phase === 'open' || S.phase === 'pending')) { e.preventDefault(); e.stopImmediatePropagation(); push({ t: 'release', m: 'mouse' }); }
      };
      on(root, 'pointerup', up, true); on(root, 'pointercancel', up, true);
      on(root, 'contextmenu', function (e) { var c = canvasEl(); if (c && e.target === c && P.mouse === 'right') e.preventDefault(); }, true);
    }

    function pollPad() {
      if (o.gamepad === false) return;
      var pads = null; try { pads = root.navigator && root.navigator.getGamepads ? root.navigator.getGamepads() : null; } catch (e) { pads = null; }
      if (!pads) return;
      for (var i = 0; i < pads.length; i++) {
        var gp = pads[i]; if (!gp || !gp.buttons) continue;
        var held = !!((gp.buttons[4] && gp.buttons[4].pressed) || (gp.buttons[6] && gp.buttons[6].pressed));
        if (held && !S.padHeld) push({ t: 'press', m: 'pad' });
        if (!held && S.padHeld) push({ t: 'release', m: 'pad' });
        S.padHeld = held;
        if (S.phase === 'open') {
          var x = +gp.axes[0] || 0, y = +gp.axes[1] || 0;
          if (Math.hypot(x, y) > 0.45) push({ t: 'stick', x: x, y: y });
          if (gp.buttons[1] && gp.buttons[1].pressed) push({ t: 'cancel', m: 'pad', why: 'pad-b' });
        }
        return;
      }
    }

    /* ---------- core transitions ---------- */
    function canOpen() { var v = safe(o.canOpen, null, [], stats); return v === undefined ? true : !!v; }
    function startPress(m) {
      if (S.needRelease || S.phase === 'open' || S.phase === 'pending') return;
      if (!canOpen()) { stats.refused++; S.needRelease = true; return; }
      if (!readAnchor()) { stats.noAnchor++; S.needRelease = true; return; }
      S.phase = 'pending'; S.method = m; S.holdT = 0;
      if (P.holdMs <= 0) openRing();
    }
    function openRing() {
      var G = geom(), n = G.n;
      S.phase = 'open'; S.hi = -1; S.aim = { x: 0, y: 0, src: null }; S.confirmIdx = -1; S.cancelT = 0;
      S.sel = []; S.selVel = []; for (var i = 0; i < n; i++) { S.sel.push(0); S.selVel.push(0); }
      readAnchor(); var c = targetCenter(G); S.cx = c.x; S.cy = c.y; S.below = c.below; if (c.clamped) stats.clamped++;
      S.ptr.ox = S.ptr.x; S.ptr.oy = S.ptr.y; S.ptr.moved = false;
      S.labelIdx = S.equipped < n ? S.equipped : -1; S.labelPrev = -1; S.labelFade = 1; S.labelDwell = 0;
      S.angle = slotAngle(Math.max(0, S.equipped % n), n);
      stats.opens++; stats.byMethod[S.method] = (stats.byMethod[S.method] || 0) + 1;
      if (reduced()) { S.openAmt = 1; S.openVel = 0; }
      safe(o.onOpen, null, [{ method: S.method }], stats);
    }
    // keys that went down while the ring was open (and are still held) reach the game again when it closes
    function resendHeld() {
      var list = []; for (var c in heldSwallowed) list.push(heldSwallowed[c]); heldSwallowed = {};
      if (!list.length || typeof root.KeyboardEvent !== 'function' || typeof document === 'undefined') return;
      resending = true;
      try { for (var i = 0; i < list.length; i++) { var q = list[i], ev = new root.KeyboardEvent('keydown', { key: q.key, code: q.code, keyCode: q.keyCode, repeat: true, bubbles: true, cancelable: true }); (document.activeElement || document.body || document).dispatchEvent(ev); stats.resent++; } }
      catch (e) { stats.errors++; }
      resending = false;
    }
    function closeRing() { S.phase = 'closing'; S.needRelease = S.needRelease || false; resendHeld(); }
    function confirm(m) {
      var list = slotList(), q = list[S.hi];
      if (S.hi < 0 || !q) return cancel(m, 'no-slot', true);
      if (isEmpty(q)) return cancel(m, 'empty', true);
      S.equipped = S.hi; S.confirmIdx = S.hi; S.confirmT = 1; stats.selects++;
      stats.lastSelect = { index: S.hi, id: q.id, method: m, step: stats.steps };
      closeRing();
      safe(o.onSelect, null, [q, { index: S.hi, id: q.id, method: m }], stats);
    }
    // released: the cancel came from letting go (no slot / empty slot), so the next press opens again;
    // otherwise (Escape, click outside, second finger) the input is still held and its release is swallowed
    function cancel(m, why, released) {
      if (S.phase !== 'open' && S.phase !== 'pending') return;
      var wasOpen = S.phase === 'open';
      stats.cancels++; stats.lastCancel = { why: why, method: m, step: stats.steps };
      S.confirmIdx = -1; S.cancelT = 1;
      if (wasOpen) closeRing(); else S.phase = 'idle';
      S.needRelease = !released;
      safe(o.onCancel, null, [{ why: why, method: m }], stats);
    }
    function release(m) {
      if (S.needRelease) { S.needRelease = false; if (S.phase === 'pending') S.phase = 'idle'; return; }
      if (S.phase === 'pending') {
        S.phase = 'idle'; stats.taps++;
        var list = slotList();
        safe(o.onTap, null, [list[S.equipped] || null, { index: S.equipped, method: m }], stats);
        return;
      }
      if (S.phase === 'open') confirm(m);
    }
    function aimTo(x, y, src) {
      var G = geom(), n = G.n, len = Math.hypot(x, y);
      var positional = src === 'mouse' || src === 'touch', dead = positional ? G.R * 0.42 : 0.3;
      S.aim = { x: x, y: y, src: src };
      if (len <= dead) { if (positional) S.hi = -1; return; }
      var a = Math.atan2(y, x), step = 2 * Math.PI / n, idx = Math.round((a + Math.PI / 2) / step);
      S.hi = ((idx % n) + n) % n;
    }
    function keyAim() {
      var x = 0, y = 0; for (var c in keysAim) { var v = AIM_KEYS[c]; if (v) { x += v[0]; y += v[1]; } }
      if (x || y) aimTo(x, y, 'key');
    }

    function apply(ev) {
      switch (ev.t) {
        case 'press': startPress(ev.m); break;
        case 'release': if (ev.m === S.method || S.phase === 'idle' || S.phase === 'closing' || ev.blur) release(ev.m); break;
        case 'cancel': cancel(ev.m, ev.why || 'cancel'); break;
        case 'keys': if (S.phase === 'open') keyAim(); break;
        case 'pick': if (S.phase === 'open') { var n = slotList().length; if (ev.i < n) { S.hi = ev.i; S.aim = { x: Math.cos(slotAngle(ev.i, n)), y: Math.sin(slotAngle(ev.i, n)), src: 'key' }; } } break;
        case 'stick': if (S.phase === 'open') aimTo(ev.x, ev.y, 'pad'); break;
        case 'aim': if (S.phase === 'open') aimTo(ev.x, ev.y, ev.src || 'api'); break;
        case 'ptr':
          S.ptr.x = ev.x; S.ptr.y = ev.y; S.ptr.seen = true;
          if (S.phase === 'open') {
            if (!S.ptr.moved && Math.hypot(ev.x - S.ptr.ox, ev.y - S.ptr.oy) > 3) S.ptr.moved = true;
            if (S.ptr.moved) aimTo(ev.x - S.cx, ev.y - S.cy, 'mouse');
          }
          break;
        case 'tptr':
          S.ptr.x = ev.x; S.ptr.y = ev.y;
          if (S.phase === 'open') aimTo(ev.x - S.cx, ev.y - S.cy, 'touch');
          break;
        case 'click':
          if (S.phase === 'open') {
            aimTo(ev.x - S.cx, ev.y - S.cy, 'mouse');
            var G = geom();
            if (Math.hypot(ev.x - S.cx, ev.y - S.cy) > G.E + 4 || S.hi < 0) cancel('mouse', 'click-outside'); else confirm('mouse');
          }
          break;
      }
    }

    function spring(x, v, target, f) {
      var K = P.spring === 'snappy' ? 0.3 : 0.2, D = P.spring === 'snappy' ? 0.55 : 0.66;
      for (var i = 0; i < f; i++) { v = (v + (target - x) * K) * D; x += v; }
      return [x, v];
    }

    /* ---------- the fixed step ---------- */
    function step(dtMs) {
      var dt = num(dtMs, STEP); if (!(dt > 0)) dt = STEP;
      var f = Math.max(1, Math.round(dt / STEP));
      stats.steps++; S.frame++; stats.drawTicks = 0;
      readView(); pollPad();
      // long-press on the canvas (touch): counted in steps
      if (lp) { lp.steps += f; if (!lp.ok) lp = null; else if (lp.steps * STEP >= P.longpressMs && S.phase !== 'open' && S.phase !== 'pending') { aimTouch = { id: lp.id }; S.ptr.x = lp.x; S.ptr.y = lp.y; lp = null; startPress('touch'); if (S.phase === 'pending') openRing(); } }
      var q = queue; queue = [];
      for (var i = 0; i < q.length; i++) apply(q[i]);
      if (S.phase === 'pending') { S.holdT += dt; if (S.holdT >= P.holdMs) openRing(); }
      if (S.phase === 'open' || S.phase === 'closing') readAnchor();
      var G = geom(), n = G.n, red = reduced();
      while (S.sel.length < n) { S.sel.push(0); S.selVel.push(0); }
      // open amount (springy), ring centre glides after the anchor
      var tgt = S.phase === 'open' ? 1 : 0;
      if (red) { S.openAmt = tgt; S.openVel = 0; } else if (S.phase === 'closing') { S.openAmt = Math.min(S.openAmt, 1) * Math.pow(0.8, f); S.openVel = 0; } else { var sp = spring(S.openAmt, S.openVel, tgt, f); S.openAmt = sp[0]; S.openVel = sp[1]; }
      if (S.phase === 'closing' && S.openAmt < 0.03 && Math.abs(S.openVel) < 0.03) { S.phase = 'idle'; S.openAmt = 0; S.openVel = 0; S.hi = -1; S.confirmIdx = -1; safe(o.onClose, null, [{}], stats); }
      if (S.phase === 'open' || S.phase === 'closing') { var c = targetCenter(G, S.below); S.below = c.below; var kf = 1 - Math.pow(1 - 0.3, f); S.cx += (c.x - S.cx) * kf; S.cy += (c.y - S.cy) * kf; }
      for (var j = 0; j < n; j++) { var t2 = (j === S.hi && S.phase === 'open') || (j === S.confirmIdx && S.phase === 'closing') ? 1 : 0; if (red) { S.sel[j] = t2; S.selVel[j] = 0; } else { var s2 = spring(S.sel[j], S.selVel[j], t2, f); S.sel[j] = s2[0]; S.selVel[j] = s2[1]; } }
      // pointer angle glides toward the highlighted slot (shortest way)
      if (S.hi >= 0) { var ta = slotAngle(S.hi, n), da = ta - S.angle; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI; S.angle += red ? da : da * (1 - Math.pow(0.6, f)); }
      // label crossfade with a minimum dwell
      var want = S.hi >= 0 ? S.hi : S.labelIdx;
      S.labelDwell += f;
      if (want !== S.labelIdx && S.labelDwell >= 4) { S.labelPrev = S.labelIdx; S.labelIdx = want; S.labelFade = red ? 1 : 0; S.labelDwell = 0; }
      S.labelFade = Math.min(1, S.labelFade + f / 8);
      if (S.confirmT > 0) S.confirmT = Math.max(0, S.confirmT - f / 18);
      if (S.cancelT > 0) S.cancelT = Math.max(0, S.cancelT - f / 14);
      // world time scale: eases to slowmo while open, back to 1 while closing
      var ts = S.phase === 'open' ? P.slowmo : 1;
      if (red) S.scale = ts; else S.scale += (ts - S.scale) * (1 - Math.pow(1 - 0.35, f));
      if (Math.abs(S.scale - ts) < 0.004) S.scale = ts;
      var run;
      if (S.scale >= 0.999) { run = true; S.acc = 0; }
      else { S.acc += S.scale * f; run = S.acc >= 1 - 1e-9; if (run) S.acc -= 1; }
      if (S.phase === 'open') { stats.openSteps++; if (run) stats.runOpen++; }
      if (!run) stats.skipped++;
      return run;
    }

    /* ---------- drawing ---------- */
    var drawn = [];
    function labelText(q) { if (!q) return ''; var t = String(q.label != null ? q.label : q.id != null ? q.id : ''); if (q.count != null) t += ' x' + Math.max(0, Math.floor(+q.count)); return t; }
    function drawIcon(g, q, cx, cy, size, px, grey) {
      if (!q) return;
      if (typeof q.icon === 'function') { var r = safe(q.icon, null, [g, cx - size / 2, cy - size / 2, size, q], stats); if (r !== false) return; }
      if (q.icon && typeof q.icon === 'object' && (q.icon.width || q.icon.naturalWidth)) {
        try { g.save(); if (grey) g.globalAlpha *= 0.5; g.imageSmoothingEnabled = !px; g.drawImage(q.icon, Math.round(cx - size / 2), Math.round(cy - size / 2), size, size); g.restore(); return; } catch (e) { stats.errors++; }
      }
      var key = iconKey(q.icon || q.id);
      if (key) {
        if (px) { var im = pixelIcon(key, grey); if (im) { var sc = Math.max(1, Math.floor(size / 12)); g.drawImage(im, Math.round(cx - 6 * sc), Math.round(cy - 6 * sc), 12 * sc, 12 * sc); } }
        else vIcon(g, key, cx, cy, size, grey);
        return;
      }
      var ch = String(q.label || q.id || '?').charAt(0).toUpperCase();
      if (px) ptext(g, ch, cx - 2, cy - 3, grey ? '#8a809a' : '#fff4dc', '#1a1024');
      else { g.font = '700 ' + Math.round(size * 0.62) + 'px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = grey ? '#9a90aa' : '#fff4dc'; g.fillText(ch, cx, cy + 1); }
    }
    function clipOutsideUi(g) {
      var rs = uiRects(); g.beginPath(); g.rect(0, 0, view.w, view.h);
      for (var i = 0; i < rs.length; i++) g.rect(rs[i].x, rs[i].y, rs[i].w, rs[i].h);
      try { g.clip('evenodd'); } catch (e) { g.clip(); }
    }
    function drawBackdrop(g, G, amt) {
      if (amt <= 0.002) return;
      var hx = G.px ? Math.round(S.ax) : S.ax, hy = G.px ? Math.round(S.ay) : S.ay, r0 = G.px ? 11 : Math.round(26 * G.k);
      g.save(); clipOutsideUi(g);
      if (P.desat > 0) {
        g.globalCompositeOperation = 'saturation';
        var a1 = P.desat * amt;
        if (G.px) {
          for (var s = 0; s < 3; s++) { g.beginPath(); g.rect(0, 0, view.w, view.h); g.moveTo(hx + r0 + s * 3, hy); g.arc(hx, hy, r0 + s * 3, 0, 6.2832, true); g.fillStyle = 'rgba(128,128,128,' + (a1 / 3).toFixed(3) + ')'; g.fill(); }
        } else {
          var gr = g.createRadialGradient(hx, hy, r0 * 0.6, hx, hy, r0 * 2.4); gr.addColorStop(0, 'rgba(128,128,128,0)'); gr.addColorStop(1, 'rgba(128,128,128,' + a1.toFixed(3) + ')');
          g.fillStyle = gr; g.fillRect(0, 0, view.w, view.h);
        }
        g.globalCompositeOperation = 'source-over';
      }
      if (P.dim > 0) {
        var a2 = P.dim * amt;
        if (G.px) {
          for (var s2 = 0; s2 < 3; s2++) { g.beginPath(); g.rect(0, 0, view.w, view.h); g.moveTo(hx + r0 + s2 * 3, hy); g.arc(hx, hy, r0 + s2 * 3, 0, 6.2832, true); g.fillStyle = 'rgba(10,6,22,' + (a2 / 3).toFixed(3) + ')'; g.fill(); }
        } else {
          var gd = g.createRadialGradient(hx, hy, r0 * 0.7, hx, hy, r0 * 2.6); gd.addColorStop(0, 'rgba(10,6,22,0)'); gd.addColorStop(1, 'rgba(10,6,22,' + a2.toFixed(3) + ')');
          g.fillStyle = gd; g.fillRect(0, 0, view.w, view.h);
        }
      }
      g.restore();
    }
    function drawRing(g, G, list) {
      var amt = Math.max(0, S.openAmt), n = G.n, px = G.px, AC = accent();
      var closing = S.phase === 'closing';
      var ringA = closing ? clamp(amt * amt * 2.2, 0, 1) : clamp(amt * 1.8, 0, 1);
      var rs = closing ? 0.9 + 0.1 * clamp(amt, 0, 1) : clamp(0.92 + amt * 0.08, 0.92, 1);                 // radius scale (springs past 1 a little)
      var cx = px ? Math.round(S.cx) : S.cx, cy = px ? Math.round(S.cy) : S.cy, R = G.R * rs;
      g.save(); g.globalAlpha = ringA;
      // track
      if (px) {
        var Rr = Math.round(R);
        pring(g, cx, cy, Rr - 4, Rr + 4, 'rgba(18,10,30,0.72)');
        pring(g, cx, cy, Rr + 4, Rr + 5, 'rgba(255,230,180,0.28)');
        pring(g, cx, cy, Rr - 5, Rr - 4, 'rgba(255,230,180,0.18)');
      } else {
        g.beginPath(); g.arc(cx, cy, R + 7 * G.k, 0, 6.2832); g.arc(cx, cy, Math.max(1, R - 7 * G.k), 0, 6.2832, true);
        g.fillStyle = 'rgba(16,10,28,0.62)'; g.fill();
        g.beginPath(); g.arc(cx, cy, R + 7 * G.k, 0, 6.2832); g.lineWidth = 1.5 * G.k; g.strokeStyle = 'rgba(255,230,180,0.35)'; g.stroke();
      }
      // detached from the hero (edge of the view): a dotted tether from the ring to him
      var tdx = S.ax - cx, tdy = S.ay - cy, td = Math.hypot(tdx, tdy);
      if (td > G.R + G.slotR) {
        var t0 = G.R - G.slotR, t1 = td - (px ? 9 : 22 * G.k), ux2 = tdx / td, uy2 = tdy / td, nd = 0;
        var ts = px ? 3 : 9 * G.k, ph = (S.frame % 16) / 16 * ts;
        for (var dd = t0 + ph; dd < t1; dd += ts) {
          var qx = cx + ux2 * dd, qy = cy + uy2 * dd, under = false;
          for (var si = 0; si < n; si++) { var sa = slotAngle(si, n); if (Math.hypot(qx - (cx + Math.cos(sa) * R), qy - (cy + Math.sin(sa) * R)) < G.slotR + 2) under = true; }
          if (under) continue;
          if (px) { g.fillStyle = 'rgba(16,8,24,0.7)'; g.fillRect(Math.round(qx), Math.round(qy) + 1, 1, 1); g.fillStyle = AC; g.fillRect(Math.round(qx), Math.round(qy), 1, 1); }
          else { g.beginPath(); g.arc(qx, qy, 3.2 * G.k, 0, 6.2832); g.fillStyle = '#1a1024'; g.fill(); g.beginPath(); g.arc(qx, qy, 2.2 * G.k, 0, 6.2832); g.fillStyle = AC; g.fill(); }
          nd++;
        }
        drawn.push({ kind: 'tether', dots: nd, x: Math.min(cx, S.ax), y: Math.min(cy, S.ay), w: 0, h: 0 });
      }
      // mouse / finger aim cue: faint dots from the hub toward the pointer, also inside the dead zone
      if (S.phase === 'open' && (S.aim.src === 'mouse' || S.aim.src === 'touch')) {
        var al = Math.hypot(S.aim.x, S.aim.y);
        if (al > 2) { var aux = S.aim.x / al, auy = S.aim.y / al, lim = Math.min(al, R - G.slotR - G.grow - 2); g.fillStyle = 'rgba(255,240,200,0.7)';
          for (var ad = px ? 4 : 9 * G.k; ad <= lim; ad += px ? 4 : 9 * G.k) { if (px) g.fillRect(Math.round(cx + aux * ad), Math.round(cy + auy * ad), 1, 1); else { g.beginPath(); g.arc(cx + aux * ad, cy + auy * ad, 1.8 * G.k, 0, 6.2832); g.fill(); } } }
      }
      // pointer wedge toward the highlighted slot
      if (S.hi >= 0 && S.phase === 'open') {
        var a = S.angle;
        if (px) {
          for (var d = 0; d < 5; d++) { var rr = Math.round(R) - G.slotR - G.grow - 1 - d, wdt = Math.max(0, 2 - Math.floor(d / 2)); var x0 = Math.round(cx + Math.cos(a) * rr), y0 = Math.round(cy + Math.sin(a) * rr); g.fillStyle = d < 2 ? AC : '#c8902a'; g.fillRect(x0 - wdt, y0 - wdt, wdt * 2 + 1, wdt * 2 + 1); }
        } else {
          var tip = R - G.slotR - G.grow - 2 * G.k, base = tip - 12 * G.k, hw = 6 * G.k;
          g.beginPath(); g.moveTo(cx + Math.cos(a) * tip, cy + Math.sin(a) * tip);
          g.lineTo(cx + Math.cos(a) * base - Math.sin(a) * hw, cy + Math.sin(a) * base + Math.cos(a) * hw);
          g.lineTo(cx + Math.cos(a) * base + Math.sin(a) * hw, cy + Math.sin(a) * base - Math.cos(a) * hw); g.closePath();
          g.fillStyle = AC; g.shadowColor = 'rgba(255,200,90,0.8)'; g.shadowBlur = 8 * G.k; g.fill(); g.shadowBlur = 0;
        }
      }
      // slots
      for (var i = 0; i < n; i++) {
        var q = list[i], ang = slotAngle(i, n), sl = clamp(S.sel[i] || 0, -0.2, 1.3), empty = isEmpty(q);
        // stagger: each slot pops out slightly after the previous one
        var pop = clamp(amt * 1.25 - i * 0.04, 0, 1.2);
        var pr = closing ? 1 : clamp(0.8 + pop * 0.2, 0.8, 1), sx = cx + Math.cos(ang) * R * pr, sy = cy + Math.sin(ang) * R * pr;
        var r = (G.slotR + (px ? Math.round(G.grow * clamp(sl, 0, 1)) : G.grow * clamp(sl, 0, 1.2))) * (closing ? clamp(0.75 + amt * 0.25, 0.75, 1) : clamp(0.3 + pop * 0.7, 0.3, 1.15));
        if (px) { sx = Math.round(sx); sy = Math.round(sy); r = Math.round(r); }
        drawn.push({ kind: 'slot', i: i, x: sx - r, y: sy - r, w: 2 * r, h: 2 * r });
        if (px) {
          var on = i === S.hi && S.phase === 'open';
          pdisc(g, sx, sy + 1, r + 1, 'rgba(8,4,16,0.6)');
          pdisc(g, sx, sy, r + 1, on ? (empty ? '#e04848' : AC) : '#1a1024');
          pdisc(g, sx, sy, r, on ? '#5a3a6e' : '#2e2240');
          pdisc(g, sx - 1, sy - 1, r - 2, on ? '#6e4a86' : '#3a2c52');
          pdisc(g, sx, sy, r - 3, on ? '#4a2e5e' : '#2a1e3c');
          if (i === S.equipped) { var ex = sx - r + 2, ey = sy + r - 4; g.fillStyle = '#1a1024'; g.fillRect(ex - 1, ey - 1, 4, 4); g.fillStyle = AC; g.fillRect(ex, ey, 2, 2); g.fillStyle = '#fff4b0'; g.fillRect(ex, ey, 1, 1); }
          if (r >= 6) drawIcon(g, q, sx, sy, 12, true, empty);
          if (q && q.count != null && r >= G.slotR - 1) { var cs = String(Math.max(0, Math.floor(+q.count))), cw = cs.length * 4 + 1; g.fillStyle = '#1a1024'; g.fillRect(sx + r - cw, sy + r - 5, cw + 1, 7); pdigits(g, cs, sx + r - cw + 1, sy + r - 4, empty ? '#e04848' : '#fff4dc'); }
          if (on && empty) { g.fillStyle = '#ff6a5a'; for (var z = -3; z <= 3; z++) { g.fillRect(sx + z, sy + z, 1, 1); g.fillRect(sx + z, sy - z, 1, 1); } }
          if (i === S.confirmIdx && S.confirmT > 0) { var cr = Math.round(r + 3 + (1 - S.confirmT) * 8); pring(g, sx, sy, cr - 1, cr, 'rgba(255,240,190,' + (S.confirmT * 0.9).toFixed(2) + ')'); }
        } else {
          var hl = i === S.hi && S.phase === 'open', k = G.k;
          g.save();
          g.beginPath(); g.arc(sx, sy + 2 * k, r + 2 * k, 0, 6.2832); g.fillStyle = 'rgba(0,0,0,0.35)'; g.fill();
          if (hl) { g.shadowColor = empty ? 'rgba(255,90,80,0.9)' : 'rgba(255,200,90,0.95)'; g.shadowBlur = 16 * k; }
          g.beginPath(); g.arc(sx, sy, r + 2 * k, 0, 6.2832); g.fillStyle = hl ? (empty ? '#e04848' : AC) : '#20162e'; g.fill(); g.shadowBlur = 0;
          var fill = g.createRadialGradient(sx - r * 0.35, sy - r * 0.45, r * 0.1, sx, sy, r);
          fill.addColorStop(0, hl ? '#7a5694' : '#4a3a62'); fill.addColorStop(1, hl ? '#3a2250' : '#231a34');
          g.beginPath(); g.arc(sx, sy, r, 0, 6.2832); g.fillStyle = fill; g.fill();
          g.beginPath(); g.arc(sx, sy, r - 1.5 * k, Math.PI * 1.05, Math.PI * 1.75); g.lineWidth = 1.6 * k; g.strokeStyle = 'rgba(255,255,255,0.28)'; g.stroke();
          if (i === S.equipped) { g.beginPath(); g.arc(sx - r * 0.7, sy + r * 0.7, 3.2 * k, 0, 6.2832); g.fillStyle = '#1a1024'; g.fill(); g.beginPath(); g.arc(sx - r * 0.7, sy + r * 0.7, 2.2 * k, 0, 6.2832); g.fillStyle = AC; g.fill(); }
          g.restore();
          drawIcon(g, q, sx, sy, r * 1.25, false, empty);
          if (q && q.count != null && r >= G.slotR - 2) {
            var cs2 = String(Math.max(0, Math.floor(+q.count))); g.font = '700 ' + Math.round(11 * k) + 'px system-ui, sans-serif';
            var cw2 = g.measureText(cs2).width + 7 * k, bx = sx + r * 0.72 - cw2 / 2, by = sy + r * 0.62;
            g.beginPath(); if (g.roundRect) g.roundRect(bx, by, cw2, 14 * k, 7 * k); else g.rect(bx, by, cw2, 14 * k); g.fillStyle = '#140c20'; g.fill(); g.lineWidth = 1; g.strokeStyle = 'rgba(255,230,180,0.5)'; g.stroke();
            g.fillStyle = empty ? '#ff7a6a' : '#fff4dc'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(cs2, bx + cw2 / 2, by + 7.5 * k);
          }
          if (hl && empty) { g.beginPath(); g.moveTo(sx - r * 0.5, sy - r * 0.5); g.lineTo(sx + r * 0.5, sy + r * 0.5); g.moveTo(sx + r * 0.5, sy - r * 0.5); g.lineTo(sx - r * 0.5, sy + r * 0.5); g.lineWidth = 3 * k; g.strokeStyle = '#ff6a5a'; g.stroke(); }
          if (i === S.confirmIdx && S.confirmT > 0) { g.beginPath(); g.arc(sx, sy, r + (4 + (1 - S.confirmT) * 14) * k, 0, 6.2832); g.lineWidth = 2.5 * k; g.strokeStyle = 'rgba(255,240,190,' + (S.confirmT * 0.9).toFixed(2) + ')'; g.stroke(); }
        }
      }
      g.restore();
      drawn.push({ kind: 'ring', x: cx - G.E, y: cy - G.E, w: 2 * G.E, h: 2 * G.E });
      // label plate (below the ring if it fits, else above), crossfade
      if (P.labels !== 'off' && S.phase !== 'idle') {
        var showA = closing ? clamp(amt * 2 - 0.6, 0, 1) : clamp(amt * 2 - 0.8, 0, 1), slide = closing ? 0 : Math.round((1 - clamp(amt, 0, 1)) * (px ? 6 : 14 * G.k));
        var below = S.below;
        var py = below ? cy + G.E + G.gap - slide : cy - G.E - G.gap - G.plateH + slide;
        var plates = [[S.labelIdx, S.labelPrev >= 0 ? clamp(S.labelFade * 2 - 1, 0, 1) : S.labelFade], [S.labelPrev, clamp(1 - S.labelFade * 2, 0, 1)]];
        for (var p2 = 0; p2 < plates.length; p2++) {
          var li = plates[p2][0], la = plates[p2][1] * showA; if (li < 0 || la <= 0.02 || !list[li]) continue;
          var txt = labelText(list[li]); if (!txt) continue;
          g.save(); g.globalAlpha = la;
          if (px) {
            var tw = ptextW(txt), w = tw + 8, x = clamp(Math.round(cx - w / 2), G.margin, view.w - G.margin - w), y = Math.round(py);
            g.fillStyle = '#1a1024'; g.fillRect(x - 1, y, w + 2, G.plateH); g.fillRect(x, y - 1, w, G.plateH + 2);
            g.fillStyle = '#2e2240'; g.fillRect(x, y, w, G.plateH); g.fillStyle = '#4a3a62'; g.fillRect(x, y, w, 1);
            ptext(g, txt, x + 4, y + 2, isEmpty(list[li]) ? '#ff8a7a' : li === S.hi ? '#ffe9a8' : '#efe6da', '#0a0612');
            if (p2 === 0) drawn.push({ kind: 'label', x: x - 1, y: y - 1, w: w + 2, h: G.plateH + 2 });
          } else {
            var k2 = G.k; g.font = '700 ' + Math.round(14 * k2) + 'px system-ui, -apple-system, "Segoe UI", sans-serif';
            var tw2 = g.measureText(txt).width, w2 = tw2 + 24 * k2, x2 = clamp(cx - w2 / 2, G.margin, view.w - G.margin - w2);
            g.beginPath(); if (g.roundRect) g.roundRect(x2, py, w2, G.plateH, G.plateH / 2); else g.rect(x2, py, w2, G.plateH);
            g.fillStyle = 'rgba(20,12,32,0.92)'; g.fill(); g.lineWidth = 1.5 * k2; g.strokeStyle = 'rgba(255,220,150,0.55)'; g.stroke();
            g.fillStyle = isEmpty(list[li]) ? '#ff8a7a' : li === S.hi ? '#ffe9a8' : '#f4ecdc'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(txt, x2 + w2 / 2, py + G.plateH / 2 + 0.5);
            if (p2 === 0) drawn.push({ kind: 'label', x: x2, y: py, w: w2, h: G.plateH });
          }
          g.restore();
        }
      }
    }
    function drawButton(g, G, list) {
      if (!buttonVisible()) return;
      var b = buttonRect(), r = G.btnR, cx = b.x + r, cy = b.y + r, pressed = S.method === 'touch' && (S.phase === 'pending' || S.phase === 'open');
      g.save(); g.globalAlpha = S.phase === 'open' || S.phase === 'closing' ? (S.method === 'touch' ? 0.7 : 0.35) : 0.9;
      if (G.px) {
        pdisc(g, cx, cy + 1, r + 1, 'rgba(8,4,16,0.6)'); pdisc(g, cx, cy, r + 1, pressed ? accent() : '#1a1024'); pdisc(g, cx, cy, r, '#2e2240'); pdisc(g, cx, cy, r - 2, '#3a2c52');
        for (var i = 0; i < 6; i++) { var a = i * Math.PI / 3; g.fillStyle = '#c8b8d8'; g.fillRect(Math.round(cx + Math.cos(a) * (r - 1)), Math.round(cy + Math.sin(a) * (r - 1)), 1, 1); }
        drawIcon(g, list[S.equipped], cx, cy, 12, true, false);
      } else {
        g.beginPath(); g.arc(cx, cy, r, 0, 6.2832); g.fillStyle = 'rgba(28,18,44,0.85)'; g.fill(); g.lineWidth = 2 * G.k; g.strokeStyle = pressed ? accent() : 'rgba(255,230,180,0.6)'; g.stroke();
        for (var j = 0; j < 6; j++) { var a2 = j * Math.PI / 3; g.beginPath(); g.arc(cx + Math.cos(a2) * (r - 5 * G.k), cy + Math.sin(a2) * (r - 5 * G.k), 1.6 * G.k, 0, 6.2832); g.fillStyle = 'rgba(255,230,180,0.6)'; g.fill(); }
        drawIcon(g, list[S.equipped], cx, cy, r * 1.05, false, false);
      }
      g.restore();
      drawn.push({ kind: 'button', x: b.x, y: b.y, w: b.w, h: b.h });
    }
    function draw(ctx) {
      drawn = [];
      if (!ctx) return;
      stats.draws++; stats.drawTicks++;
      try {
        readView();
        var G = geom(), list = slotList();
        ctx.save();
        if (o.transform !== 'keep') { var cv = ctx.canvas; if (cv && cv.width) ctx.setTransform(cv.width / view.w, 0, 0, cv.height / view.h, 0, 0); }
        ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; ctx.shadowBlur = 0;
        if (G.px) ctx.imageSmoothingEnabled = false;
        if (S.phase !== 'idle' || S.openAmt > 0.002) drawBackdrop(ctx, G, clamp(S.openAmt, 0, 1));
        drawButton(ctx, G, list);
        if ((S.phase !== 'idle' || S.openAmt > 0.002) && S.phase !== 'pending') drawRing(ctx, G, list);
        ctx.restore();
      } catch (e) { stats.errors++; try { ctx.restore(); } catch (e2) { } }
    }

    function stateObj() {
      var G = geom();
      return { version: VERSION, phase: S.phase, method: S.method, open: Math.round(S.openAmt * 1000) / 1000, scale: Math.round(S.scale * 1000) / 1000,
        highlighted: S.hi, equipped: S.equipped, center: { x: Math.round(S.cx * 10) / 10, y: Math.round(S.cy * 10) / 10 }, anchor: { x: S.ax, y: S.ay },
        radius: G.R, extent: G.E, style: G.px ? 'pixel' : 'smooth', aim: { x: S.aim.x, y: S.aim.y, src: S.aim.src }, n: G.n, capturing: capturing() };
    }

    var inst = {
      version: VERSION,
      step: step,
      draw: draw,
      capturing: capturing,
      isOpen: function () { return S.phase === 'open' || S.phase === 'closing'; },
      phase: function () { return S.phase; },
      scale: function () { return S.scale; },
      timeScale: function () { return S.scale; },
      equipped: function () { return S.equipped; },
      setEquipped: function (i) { S.equipped = Math.max(0, num(i, 0) | 0); },
      press: function (m) { push({ t: 'press', m: m || 'api' }); },
      release: function (m) { push({ t: 'release', m: m || S.method || 'api' }); },
      hold: function (v) { push({ t: v ? 'press' : 'release', m: 'api' }); },
      aim: function (x, y, src) { push({ t: 'aim', x: +x || 0, y: +y || 0, src: src || 'api' }); },
      pointer: function (x, y, src) { push({ t: src === 'touch' ? 'tptr' : 'ptr', x: +x || 0, y: +y || 0, m: src || 'mouse' }); },
      pick: function (i) { push({ t: 'pick', i: num(i, 0) | 0, m: 'api' }); },
      cancel: function (why) { push({ t: 'cancel', m: 'api', why: why || 'api' }); },
      clear: function () { queue = []; keysAim = {}; heldSwallowed = {}; aimTouch = null; lp = null; S.phase = 'idle'; S.openAmt = 0; S.openVel = 0; S.scale = 1; S.acc = 0; S.hi = -1; S.confirmIdx = -1; S.needRelease = false; S.confirmT = 0; S.cancelT = 0; },
      setParams: function (p) { setParams(p); },
      params: function () { var c = {}; for (var kk in P) c[kk] = P[kk]; return c; },
      setSlots: function (s) { o.slots = s; },
      slots: slotList,
      state: stateObj,
      stats: function () { var c = {}; for (var kk in stats) c[kk] = stats[kk]; c.byMethod = {}; for (var mm in stats.byMethod) c.byMethod[mm] = stats.byMethod[mm]; return c; },
      lastDrawn: function () { return drawn.slice(); },
      reduced: reduced,
      destroy: function () { for (var i = 0; i < L.length; i++) { try { L[i][0].removeEventListener(L[i][1], L[i][2], L[i][3]); } catch (e) { } } L = []; }
    };
    return inst;
  }

  root.GameDNA_RadialSlowmo = { create: create, version: VERSION, icons: Object.keys(ICONS), alias: ALIAS, text: ptext, textWidth: ptextW,
    drawIcon: function (g, key, cx, cy, size, style) { var k2 = iconKey(key); if (!k2) return false; if (style === 'smooth') vIcon(g, k2, cx, cy, size, false); else { var im = pixelIcon(k2, false); if (!im) return false; var sc = Math.max(1, Math.floor(size / 12)); g.drawImage(im, Math.round(cx - 6 * sc), Math.round(cy - 6 * sc), 12 * sc, 12 * sc); } return true; } };
})(typeof window !== 'undefined' ? window : globalThis);
