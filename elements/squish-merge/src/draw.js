  // ---------- drawing (code only; art direction: lantern-lit deep water, brass and glass, glowing soft creatures) ----------
  var TAU = Math.PI * 2;
  function hexA(hex, a) { var v = parseInt(hex.slice(1), 16); return 'rgba(' + (v >> 16 & 255) + ',' + (v >> 8 & 255) + ',' + (v & 255) + ',' + a + ')'; }
  function mix(h1, h2, t) { var a = parseInt(h1.slice(1), 16), b = parseInt(h2.slice(1), 16), r = Math.round((a >> 16 & 255) * (1 - t) + (b >> 16 & 255) * t), g = Math.round((a >> 8 & 255) * (1 - t) + (b >> 8 & 255) * t), bl = Math.round((a & 255) * (1 - t) + (b & 255) * t);
    return '#' + ('000000' + ((r << 16) | (g << 8) | bl).toString(16)).slice(-6); }
  function smoothPath(ctx, xs, ys, n) {
    ctx.beginPath(); ctx.moveTo((xs[n - 1] + xs[0]) / 2, (ys[n - 1] + ys[0]) / 2);
    for (var i = 0; i < n; i++) { var j = i + 1 === n ? 0 : i + 1; ctx.quadraticCurveTo(xs[i], ys[i], (xs[i] + xs[j]) / 2, (ys[i] + ys[j]) / 2); }
    ctx.closePath();
  }
  function star4(ctx, x, y, r) { ctx.beginPath(); for (var i = 0; i < 8; i++) { var a = i * Math.PI / 4, rr = i % 2 ? r * 0.38 : r; if (i) ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); else ctx.moveTo(x + rr, y); } ctx.closePath(); }
  var SCR = { x: new Float64Array(64), y: new Float64Array(64) };

  // One creature. xs / ys: its outline in world px (n points), (cx, cy): centre, m: affine map from rest space (radius r) to now.
  function paintCreature(ctx, d, xs, ys, n, cx, cy, m, r, o) {
    o = o || {}; var look = d.look || 'plain', col = d.color || '#8fd0ff', deep = d.deep || mix(col, '#102040', 0.55), glow = d.glow || mix(col, '#ffffff', 0.6), f = o.frame || 0, id = o.id || 0, i, a;
    function rest() { ctx.save(); ctx.transform(m[0], m[1], m[2], m[3], cx, cy); }
    var pass = o.pass || 'all';
    if (pass !== 'body') {
    // halo behind (bigger kinds glow)
    if (o.halo !== false && (d.halo || r >= 44)) { rest(); var hg = ctx.createRadialGradient(0, 0, r * 0.7, 0, 0, r * 1.5); hg.addColorStop(0, hexA(glow, 0.28)); hg.addColorStop(1, hexA(glow, 0)); ctx.fillStyle = hg; ctx.beginPath(); ctx.arc(0, 0, r * 1.5, 0, TAU); ctx.fill(); ctx.restore(); }
    // parts behind the body
    rest(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    var sway = Math.sin(f * 0.035 + id * 1.7) * 0.12;
    if (look === 'lure' || look === 'crown') {
      var stalks = look === 'crown' ? [-0.5, 0, 0.5] : [0.15];
      for (i = 0; i < stalks.length; i++) { var sa = -Math.PI / 2 + stalks[i] + sway * 0.6, bx0 = Math.cos(sa) * r * 0.9, by0 = Math.sin(sa) * r * 0.9, len = look === 'crown' ? r * (i === 1 ? 0.5 : 0.36) : r * 0.62,
          tx = Math.cos(sa + sway) * (r * 0.9 + len), ty = Math.sin(sa + sway) * (r * 0.9 + len);
        ctx.strokeStyle = deep; ctx.lineWidth = Math.max(2, r * 0.09); ctx.beginPath(); ctx.moveTo(bx0, by0); ctx.quadraticCurveTo(bx0 * 1.15 + sway * r * 0.4, by0 * 1.3, tx, ty); ctx.stroke();
        var bulb = look === 'crown' ? '#ffd76a' : glow, br = Math.max(3, r * (look === 'crown' ? 0.11 : 0.2));
        var bg = ctx.createRadialGradient(tx, ty, 0, tx, ty, br * 2.6); bg.addColorStop(0, hexA(bulb, 0.55)); bg.addColorStop(1, hexA(bulb, 0)); ctx.fillStyle = bg; ctx.beginPath(); ctx.arc(tx, ty, br * 2.6, 0, TAU); ctx.fill();
        ctx.fillStyle = bulb; ctx.beginPath(); ctx.arc(tx, ty, br, 0, TAU); ctx.fill(); ctx.strokeStyle = deep; ctx.lineWidth = 1.2; ctx.stroke();
        ctx.fillStyle = 'rgba(255,255,255,0.8)'; ctx.beginPath(); ctx.arc(tx - br * 0.3, ty - br * 0.3, br * 0.3, 0, TAU); ctx.fill(); }
    }
    if (look === 'tuft') { ctx.fillStyle = mix(col, '#ffffff', 0.25); ctx.strokeStyle = deep; ctx.lineWidth = 1.3; ctx.beginPath(); ctx.moveTo(-r * 0.22, -r * 0.86); ctx.quadraticCurveTo(-r * 0.05 + sway * r, -r * 1.42, r * 0.2 + sway * r * 1.6, -r * 1.3); ctx.quadraticCurveTo(r * 0.12, -r * 1.08, r * 0.24, -r * 0.86); ctx.closePath(); ctx.fill(); ctx.stroke(); }
    if (look === 'nubs') { ctx.fillStyle = mix(col, deep, 0.35); ctx.strokeStyle = deep; ctx.lineWidth = 1.4;
      for (i = 0; i < 9; i++) { a = -Math.PI * 0.95 + i * Math.PI * 0.9 / 8 * 2.1; ctx.beginPath(); ctx.arc(Math.cos(a) * r * 0.99, Math.sin(a) * r * 0.99, r * 0.13, 0, TAU); ctx.fill(); ctx.stroke(); } }
    if (look === 'frill') { for (i = 0; i < 9; i++) { a = Math.PI * 0.08 + i * Math.PI * 0.84 / 8; var fx0 = Math.cos(a) * r * 0.96, fy0 = Math.sin(a) * r * 0.96, w = Math.sin(f * 0.05 + i * 0.9 + id) * 0.06;
        ctx.fillStyle = i % 2 ? mix(col, '#ffffff', 0.35) : mix(col, deep, 0.25); ctx.strokeStyle = deep; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.ellipse(fx0 * (1.06 + w), fy0 * (1.06 + w), r * 0.19, r * 0.13, a + Math.PI / 2, 0, TAU); ctx.fill(); ctx.stroke(); } }
    if (look === 'stars') { for (i = -1; i <= 1; i += 2) { ctx.fillStyle = mix(col, deep, 0.3); ctx.strokeStyle = deep; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(i * r * 0.9, -r * 0.1); ctx.quadraticCurveTo(i * r * (1.34 + sway * i), -r * 0.3, i * r * 1.26, r * 0.2); ctx.quadraticCurveTo(i * r * 1.05, r * 0.16, i * r * 0.9, r * 0.3); ctx.closePath(); ctx.fill(); ctx.stroke(); } }
    if (look === 'rings') { ctx.strokeStyle = hexA(glow, 0.8); ctx.lineWidth = Math.max(2, r * 0.05);
      for (i = 0; i < 5; i++) { var tx0 = (i - 2) * r * 0.3, wv = Math.sin(f * 0.04 + i * 1.3 + id) * r * 0.08; ctx.beginPath(); ctx.moveTo(tx0, r * 0.86); ctx.quadraticCurveTo(tx0 + wv, r * 1.06, tx0 - wv * 0.6, r * 1.2); ctx.stroke(); } }
    ctx.restore();
    }
    if (pass === 'back') return;
    // the body: the real outline, filled in rest space
    smoothPath(ctx, xs, ys, n);
    ctx.save(); ctx.fillStyle = col; ctx.fill(); ctx.clip();
    ctx.transform(m[0], m[1], m[2], m[3], cx, cy);
    var g = ctx.createRadialGradient(-r * 0.3, -r * 0.4, r * 0.1, 0, 0, r * 1.25); g.addColorStop(0, glow); g.addColorStop(0.42, col); g.addColorStop(1, deep);
    ctx.fillStyle = g; ctx.fillRect(-r * 1.6, -r * 1.6, r * 3.2, r * 3.2);
    // marks
    if (look === 'freckles') { ctx.fillStyle = hexA(deep, 0.55); var fr = [[-0.52, 0.3, 0.07], [-0.38, 0.44, 0.05], [0.52, 0.3, 0.07], [0.38, 0.44, 0.05], [0, -0.62, 0.08], [-0.2, -0.56, 0.05], [0.2, -0.56, 0.05]];
      for (i = 0; i < fr.length; i++) { ctx.beginPath(); ctx.arc(fr[i][0] * r, fr[i][1] * r, fr[i][2] * r, 0, TAU); ctx.fill(); } }
    if (look === 'tuft') { ctx.fillStyle = hexA('#ffffff', 0.55); ctx.beginPath(); ctx.arc(r * 0.46, -r * 0.42, r * 0.11, 0, TAU); ctx.arc(r * 0.6, -r * 0.14, r * 0.065, 0, TAU); ctx.fill(); }
    if (look === 'belly') { var pul = 0.8 + 0.2 * Math.sin(f * 0.05 + id);   // a lantern pane low on the belly: a pale edged oval with a bright four-point spark
      ctx.fillStyle = hexA('#fff1b8', 0.96); ctx.strokeStyle = hexA(deep, 0.6); ctx.lineWidth = Math.max(1.2, r * 0.035); ctx.beginPath(); ctx.ellipse(0, r * 0.6, r * 0.4, r * 0.22, 0, 0, TAU); ctx.fill(); ctx.stroke();
      var bgr = ctx.createRadialGradient(0, r * 0.6, 0, 0, r * 0.6, r * 0.38); bgr.addColorStop(0, hexA('#ffffff', 0.95 * pul)); bgr.addColorStop(1, hexA('#ffc24a', 0)); ctx.fillStyle = bgr; ctx.beginPath(); ctx.ellipse(0, r * 0.6, r * 0.38, r * 0.2, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = hexA('#ff9a3c', 0.95); star4(ctx, 0, r * 0.6, r * 0.15 * (0.9 + 0.1 * pul)); ctx.fill(); ctx.fillStyle = '#ffffff'; star4(ctx, 0, r * 0.6, r * 0.07); ctx.fill(); }
    if (look === 'stars') { ctx.fillStyle = hexA(glow, 0.85); var st = [[-0.5, -0.5, 0.13], [0.45, -0.58, 0.1], [0.62, 0.42, 0.12], [-0.6, 0.45, 0.1], [0.02, 0.66, 0.11], [0.05, -0.78, 0.08]];
      for (i = 0; i < st.length; i++) { star4(ctx, st[i][0] * r, st[i][1] * r, st[i][2] * r); ctx.fill(); } }
    if (look === 'rings') { ctx.strokeStyle = hexA('#ffffff', 0.38); ctx.lineWidth = r * 0.06; ctx.beginPath(); ctx.arc(0, -r * 0.05, r * 0.72, Math.PI * 1.08, Math.PI * 1.92); ctx.stroke(); ctx.beginPath(); ctx.arc(0, -r * 0.05, r * 0.52, Math.PI * 1.12, Math.PI * 1.88); ctx.stroke();
      ctx.fillStyle = hexA('#ffffff', 0.28); for (i = 0; i < 4; i++) { ctx.beginPath(); ctx.ellipse((i - 1.5) * r * 0.3, r * 0.62, r * 0.1, r * 0.13, 0, 0, TAU); ctx.fill(); } }
    if (look === 'crown') { ctx.fillStyle = hexA('#ffd76a', 0.9); for (i = 0; i < 7; i++) { a = Math.PI * 1.2 + i * Math.PI * 0.6 / 6; star4(ctx, Math.cos(a) * r * 0.74, Math.sin(a) * r * 0.74, r * (i % 2 ? 0.06 : 0.09)); ctx.fill(); }
      ctx.strokeStyle = hexA('#ffd76a', 0.5); ctx.lineWidth = r * 0.035; ctx.beginPath(); ctx.arc(0, 0, r * 0.74, Math.PI * 1.18, Math.PI * 1.82); ctx.stroke(); }
    if (typeof d.marks === 'function') { try { d.marks(ctx, r, f); } catch (e) { } }
    // underside shade and a soft top light
    var sh = ctx.createLinearGradient(0, r * 0.2, 0, r * 1.05); sh.addColorStop(0, hexA(deep, 0)); sh.addColorStop(1, hexA(deep, 0.5)); ctx.fillStyle = sh; ctx.fillRect(-r * 1.6, r * 0.2, r * 3.2, r * 1.4);
    ctx.fillStyle = 'rgba(255,255,255,0.5)'; ctx.beginPath(); ctx.ellipse(-r * 0.4, -r * 0.56, r * 0.26, r * 0.13, -0.6, 0, TAU); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.75)'; ctx.beginPath(); ctx.arc(-r * 0.62, -r * 0.3, r * 0.05, 0, TAU); ctx.fill();
    // the face
    if (d.face !== false) {
      var es = Math.max(0.085, 0.13 - r * 0.0004) * r, ex = r * 0.3, ey = -r * 0.04, blink = ((f + id * 53 + 200) % 400) < 9, happy = o.happy, wide = o.wide;
      ctx.fillStyle = 'rgba(255,120,150,0.32)'; ctx.beginPath(); ctx.ellipse(-ex - es * 1.2, ey + es * 1.5, es * 1.1, es * 0.7, 0, 0, TAU); ctx.ellipse(ex + es * 1.2, ey + es * 1.5, es * 1.1, es * 0.7, 0, 0, TAU); ctx.fill();
      ctx.strokeStyle = '#14233f'; ctx.fillStyle = '#14233f'; ctx.lineWidth = Math.max(1.6, es * 0.42); ctx.lineCap = 'round';
      for (i = -1; i <= 1; i += 2) {
        if (happy) { ctx.beginPath(); ctx.arc(i * ex, ey + es * 0.3, es * 0.9, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke(); }
        else if (blink) { ctx.beginPath(); ctx.moveTo(i * ex - es * 0.8, ey); ctx.lineTo(i * ex + es * 0.8, ey); ctx.stroke(); }
        else { ctx.beginPath(); ctx.ellipse(i * ex, ey, es * (wide ? 0.95 : 0.8), es * (wide ? 1.2 : 1.05), 0, 0, TAU); ctx.fill();
          ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(i * ex - es * 0.25, ey - es * 0.38, es * 0.36, 0, TAU); ctx.fill(); ctx.fillStyle = '#14233f'; }
      }
      ctx.lineWidth = Math.max(1.4, es * 0.34); ctx.beginPath();
      if (wide) { ctx.ellipse(0, ey + es * 1.9, es * 0.5, es * 0.62, 0, 0, TAU); ctx.fill(); }
      else if (happy) { ctx.arc(0, ey + es * 1.2, es * 0.95, Math.PI * 0.12, Math.PI * 0.88); ctx.stroke(); }
      else { ctx.arc(0, ey + es * 1.25, es * 0.7, Math.PI * 0.18, Math.PI * 0.82); ctx.stroke(); }
    }
    ctx.restore();
    // outline
    smoothPath(ctx, xs, ys, n); ctx.lineJoin = 'round'; ctx.strokeStyle = deep; ctx.lineWidth = o.line || 2; ctx.stroke();
  }
  // A creature at rest (HUD icons, previews): a perfect circle of radius r at (x, y).
  function drawCreature(ctx, d, x, y, r, o) {
    var n = 24, i, base = d.r || r; for (i = 0; i < n; i++) { var a = TAU * i / n; SCR.x[i] = x + Math.cos(a) * r; SCR.y[i] = y + Math.sin(a) * r; }
    var k = r / base; paintCreature(ctx, d, SCR.x, SCR.y, n, x, y, [k, 0, 0, k], base, o);
  }

  // The deep-water scene behind everything (screen px). frame drives the slow motion.
  function drawBackdrop(ctx, w, h, frame) {
    var f = frame || 0, i, g = ctx.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#0e3a52'); g.addColorStop(0.45, '#0a2740'); g.addColorStop(1, '#06121f');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    // light shafts from the surface
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    for (i = 0; i < 5; i++) { var x0 = w * (0.08 + i * 0.2) + Math.sin(f * 0.004 + i * 2.1) * w * 0.02, wd = w * (0.05 + (i % 3) * 0.025), lg = ctx.createLinearGradient(0, 0, 0, h * 0.85);
      lg.addColorStop(0, 'rgba(120,220,230,0.13)'); lg.addColorStop(1, 'rgba(120,220,230,0)'); ctx.fillStyle = lg; ctx.beginPath(); ctx.moveTo(x0, 0); ctx.lineTo(x0 + wd, 0); ctx.lineTo(x0 + wd * 2.6 + h * 0.22, h * 0.85); ctx.lineTo(x0 + h * 0.22 - wd * 0.6, h * 0.85); ctx.closePath(); ctx.fill(); }
    ctx.restore();
    // far reef silhouettes, two layers
    function reef(base, amp, col, ph, step) { ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(0, h); for (var x = 0; x <= w + step; x += step) { var y = base - amp * (0.5 + 0.5 * Math.sin(x * 0.011 + ph)) - amp * 0.45 * Math.abs(Math.sin(x * 0.027 + ph * 2.3)); ctx.lineTo(x, y); } ctx.lineTo(w, h); ctx.closePath(); ctx.fill(); }
    reef(h * 0.84, h * 0.13, '#0b2c40', 0.6, 14); reef(h * 0.93, h * 0.1, '#082030', 2.9, 12);
    // kelp ribbons at both sides
    for (i = 0; i < 8; i++) { var side = i % 2 ? 1 : -1, kx = side < 0 ? w * (0.02 + (i >> 1) * 0.045) : w * (0.98 - (i >> 1) * 0.045), kh = h * (0.3 + ((i * 37) % 23) / 100), sw = Math.sin(f * 0.012 + i) * 10;
      ctx.strokeStyle = i % 3 ? '#0f4a4a' : '#12585a'; ctx.lineWidth = 7 + (i % 3) * 2; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(kx, h); ctx.bezierCurveTo(kx + sw, h - kh * 0.35, kx - sw * 1.4, h - kh * 0.7, kx + sw * 1.8, h - kh); ctx.stroke(); }
    // drifting motes
    for (i = 0; i < 46; i++) { var px = ((i * 197.3 + f * (0.05 + (i % 5) * 0.012)) % (w + 40)) - 20, py = (i * 113.7 + Math.sin(f * 0.01 + i) * 14 + f * 0.03 * ((i % 3) - 1)) % h; if (py < 0) py += h; var pr = 0.8 + (i % 4) * 0.5;
      ctx.fillStyle = 'rgba(190,240,255,' + (0.1 + (i % 5) * 0.045) + ')'; ctx.beginPath(); ctx.arc(px, py, pr, 0, TAU); ctx.fill(); }
    // a soft pool of lantern light where the bell hangs
    var lg2 = ctx.createRadialGradient(w / 2, h * 0.55, 10, w / 2, h * 0.55, Math.max(w, h) * 0.55); lg2.addColorStop(0, 'rgba(90,200,210,0.16)'); lg2.addColorStop(1, 'rgba(90,200,210,0)'); ctx.fillStyle = lg2; ctx.fillRect(0, 0, w, h);
  }

  // the wall as one smooth curve through the middles of its segments (the physics uses the straight segments)
  function wallPath(ctx, wall) { var n = wall.length, i; ctx.beginPath(); ctx.moveTo(wall[0][0], wall[0][1]); ctx.lineTo((wall[0][0] + wall[1][0]) / 2, (wall[0][1] + wall[1][1]) / 2);
    for (i = 1; i < n - 1; i++) ctx.quadraticCurveTo(wall[i][0], wall[i][1], (wall[i][0] + wall[i + 1][0]) / 2, (wall[i][1] + wall[i + 1][1]) / 2);
    ctx.lineTo(wall[n - 1][0], wall[n - 1][1]); }
  function brass(ctx, x0, y0, x1, y1) { var g = ctx.createLinearGradient(x0, y0, x1, y1); g.addColorStop(0, '#7a4f1e'); g.addColorStop(0.3, '#e8b85a'); g.addColorStop(0.5, '#fff0b0'); g.addColorStop(0.72, '#c98a33'); g.addColorStop(1, '#6b4218'); return g; }
  function chain(ctx, x, y0, y1) { for (var y = y0, k = 0; y < y1; y += 11, k++) { ctx.strokeStyle = k % 2 ? '#c98a33' : '#8a5a22'; ctx.lineWidth = 2.6; ctx.beginPath(); if (k % 2) ctx.ellipse(x, y + 6, 3.2, 7, 0, 0, TAU); else ctx.ellipse(x, y + 6, 1.4, 7, 0, 0, TAU); ctx.stroke(); } }

  function attachDraw(self, tiersOf) {
    var S = self._S, vessel = self.vessel, wall = vessel.wall, top = wall[0][1], lx = wall[0][0], rx = wall[wall.length - 1][0], mcx = (lx + rx) / 2, hoop = (rx - lx) / 2 + 9;
    function vesselBack(ctx) {
      // chains and the back half of the brass hoop
      chain(ctx, lx - 4, -20, top - 6); chain(ctx, rx + 4, -20, top - 6);
      ctx.strokeStyle = '#5d3a15'; ctx.lineWidth = 9; ctx.beginPath(); ctx.ellipse(mcx, top, hoop, 13, 0, Math.PI, TAU); ctx.stroke();
      ctx.strokeStyle = '#a8742b'; ctx.lineWidth = 5; ctx.beginPath(); ctx.ellipse(mcx, top, hoop, 13, 0, Math.PI, TAU); ctx.stroke();
      // the glass: a faint tint so the bowl reads as a volume
      wallPath(ctx, wall); ctx.closePath(); var g = ctx.createLinearGradient(lx, 0, rx, 0); g.addColorStop(0, 'rgba(150,235,245,0.20)'); g.addColorStop(0.2, 'rgba(120,210,230,0.07)'); g.addColorStop(0.8, 'rgba(120,210,230,0.06)'); g.addColorStop(1, 'rgba(150,235,245,0.16)');
      ctx.fillStyle = g; ctx.fill();
      var bg = ctx.createLinearGradient(0, vessel.line, 0, vessel.h); bg.addColorStop(0, 'rgba(4,16,30,0)'); bg.addColorStop(1, 'rgba(4,16,30,0.42)'); ctx.fillStyle = bg; ctx.fill();
    }
    function vesselFront(ctx, warn, f) {
      // glass wall: a dark edge, the glass body, a bright inner line
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      wallPath(ctx, wall); ctx.strokeStyle = 'rgba(6,24,40,0.55)'; ctx.lineWidth = 12; ctx.stroke();
      wallPath(ctx, wall); ctx.strokeStyle = 'rgba(160,232,244,0.42)'; ctx.lineWidth = 8; ctx.stroke();
      wallPath(ctx, wall); ctx.strokeStyle = 'rgba(235,255,255,0.75)'; ctx.lineWidth = 1.6; ctx.stroke();
      // long highlights on the glass
      ctx.strokeStyle = 'rgba(255,255,255,0.34)'; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(lx + 16, top + 40); ctx.quadraticCurveTo(lx + 8, top + 190, lx + 22, top + 330); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.22)'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(lx + 30, top + 70); ctx.quadraticCurveTo(lx + 24, top + 150, lx + 31, top + 230); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.16)'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(rx - 18, top + 120); ctx.quadraticCurveTo(rx - 10, top + 240, rx - 26, top + 360); ctx.stroke();
      // the tide line
      var sp = spanAt(self.planes, vessel.line, 0) || [lx, rx], pulse = 0.5 + 0.5 * Math.sin(f * 0.16);
      if (warn > 0) { ctx.fillStyle = 'rgba(255,90,90,' + (0.05 + 0.08 * pulse) + ')'; ctx.fillRect(sp[0], top, sp[1] - sp[0], vessel.line - top); }
      ctx.setLineDash([10, 8]); ctx.lineDashOffset = -f * 0.08; ctx.lineWidth = warn > 0 ? 3 : 2; ctx.strokeStyle = warn > 0 ? 'rgba(255,' + Math.round(110 + 60 * pulse) + ',110,0.95)' : 'rgba(170,240,255,0.55)';
      ctx.beginPath(); ctx.moveTo(sp[0] + 4, vessel.line); ctx.lineTo(sp[1] - 4, vessel.line); ctx.stroke(); ctx.setLineDash([]);
      for (var s = -1; s <= 1; s += 2) { var mx = s < 0 ? sp[0] : sp[1]; ctx.fillStyle = brass(ctx, mx - 8, 0, mx + 8, 0); ctx.strokeStyle = '#4a2d10'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(mx - s * 2, vessel.line); ctx.lineTo(mx + s * 9, vessel.line - 7); ctx.lineTo(mx + s * 9, vessel.line + 7); ctx.closePath(); ctx.fill(); ctx.stroke(); }
      // front half of the hoop, rivets, the bottom cap
      ctx.strokeStyle = '#4a2d10'; ctx.lineWidth = 12; ctx.beginPath(); ctx.ellipse(mcx, top, hoop, 13, 0, 0, Math.PI); ctx.stroke();
      ctx.strokeStyle = brass(ctx, lx - 10, 0, rx + 10, 0); ctx.lineWidth = 9; ctx.beginPath(); ctx.ellipse(mcx, top, hoop, 13, 0, 0, Math.PI); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,245,200,0.7)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.ellipse(mcx, top - 2.5, hoop, 13, 0, 0.25, Math.PI - 0.25); ctx.stroke();
      for (var i = 0; i < 9; i++) { var a = Math.PI * (0.08 + i * 0.105), qx = mcx + Math.cos(a) * hoop, qy = top + Math.sin(a) * 13; ctx.fillStyle = '#6b4218'; ctx.beginPath(); ctx.arc(qx, qy, 2.1, 0, TAU); ctx.fill(); ctx.fillStyle = '#ffe9a6'; ctx.beginPath(); ctx.arc(qx - 0.6, qy - 0.6, 0.9, 0, TAU); ctx.fill(); }
      var bot = wall[Math.floor(wall.length / 2)], by = bot[1];
      ctx.fillStyle = brass(ctx, mcx - 26, 0, mcx + 26, 0); ctx.strokeStyle = '#4a2d10'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(mcx - 30, by + 2); ctx.quadraticCurveTo(mcx, by + 16, mcx + 30, by + 2); ctx.quadraticCurveTo(mcx, by + 30, mcx - 30, by + 2); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.arc(mcx, by + 26, 6, 0, TAU); ctx.fill(); ctx.stroke();
    }
    function landingY(x, r) { var ly = floorAt(self.planes, x, r + RHO), B = S.bodies; for (var i = 0; i < B.length; i++) { var b = B[i], dx = x - b.cx, rr = b.R + r; if (b.landed && Math.abs(dx) < rr) { var y = b.cy - Math.sqrt(rr * rr - dx * dx); if (y < ly) ly = y; } } return ly; }
    function dropper(ctx, f, o) {
      var railY = top - 44, hold = S.hold ? (S.hold.kind === 'tier' ? self.tiers[S.hold.idx] : self.specials[S.hold.idx]) : null, x = S.aimX;
      // rail and carriage
      ctx.fillStyle = '#3d2610'; ctx.fillRect(lx - 10, railY - 4, rx - lx + 20, 8); ctx.fillStyle = brass(ctx, 0, railY - 3, 0, railY + 3); ctx.fillRect(lx - 10, railY - 3, rx - lx + 20, 6);
      ctx.fillStyle = '#4a2d10'; ctx.beginPath(); ctx.arc(lx - 10, railY, 6, 0, TAU); ctx.arc(rx + 10, railY, 6, 0, TAU); ctx.fill();
      ctx.fillStyle = brass(ctx, x - 14, 0, x + 14, 0); ctx.strokeStyle = '#4a2d10'; ctx.lineWidth = 1.5; ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(x - 14, railY - 9, 28, 18, 5); else ctx.rect(x - 14, railY - 9, 28, 18); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#4a2d10'; ctx.beginPath(); ctx.arc(x - 7, railY, 2.2, 0, TAU); ctx.arc(x + 7, railY, 2.2, 0, TAU); ctx.fill();
      if (!hold || S.phase !== 'play') { ctx.strokeStyle = '#c98a33'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x, railY + 9); ctx.lineTo(x, railY + 22); ctx.stroke(); ctx.beginPath(); ctx.arc(x, railY + 27, 5, 0.3, Math.PI - 0.3, true); ctx.stroke(); return; }
      var k = S.cool > 0 ? 1 - S.cool / (self.params.cooldown * HZ * 0.45) : 1; k = clamp(k, 0, 1); var r = hold.r, bob = Math.sin(f * 0.06) * 1.5, cy = vessel.dropY + bob - (1 - k) * 14;
      ctx.strokeStyle = '#c98a33'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x, railY + 9); ctx.lineTo(x, cy - r * k + 2); ctx.stroke();
      // the guide: dots down to where it will land
      if (o.guide !== false && k >= 1) { var ly = landingY(x, r); ctx.fillStyle = 'rgba(200,245,255,0.5)'; for (var y = cy + r + 10; y < ly - r * 0.2; y += 14) { ctx.beginPath(); ctx.arc(x, y, 1.8, 0, TAU); ctx.fill(); }
        ctx.strokeStyle = 'rgba(200,245,255,0.45)'; ctx.lineWidth = 1.5; ctx.setLineDash([4, 5]); ctx.beginPath(); ctx.arc(x, ly, r, 0, TAU); ctx.stroke(); ctx.setLineDash([]); }
      ctx.save(); ctx.globalAlpha = 1; drawCreature(ctx, hold, x, cy, r * (0.4 + 0.6 * k), { frame: f, id: 900 + S.drops, halo: false }); ctx.restore();
    }
    function effects(ctx, o) {
      var F = S.fx, i, j;
      for (i = 0; i < F.length; i++) { var e = F[i], t = e.t / HZ;
        if (e.kind === 'merge') { var k = clamp(t / 0.45, 0, 1), a = e.quiet ? 0 : 1 - k;
          if (a > 0) { ctx.strokeStyle = hexA(e.color, 0.9 * a); ctx.lineWidth = 5 * a + 1; ctx.beginPath(); ctx.arc(e.x, e.y, e.r * (0.9 + 1.3 * k), 0, TAU); ctx.stroke();
            ctx.fillStyle = hexA('#ffffff', 0.95 * a); for (j = 0; j < 10; j++) { var an = j * TAU / 10 + e.x * 0.1, d = e.r * (0.8 + 1.7 * k); star4(ctx, e.x + Math.cos(an) * d, e.y + Math.sin(an) * d - 20 * k * k, 4.5 * a + 1.5); ctx.fill(); } }
          if (o.pops !== false && e.pts > 0 && t < 0.95) { var px0 = e.x, py0 = e.y - e.r - 12, tb = null;
            if (e.target != null) for (j = 0; j < S.bodies.length; j++) if (S.bodies[j].id === e.target) tb = S.bodies[j];
            if (tb) { px0 = tb.cx; py0 = tb.top - 10; e.lx = px0; e.ly = py0; } else if (e.lx != null) { px0 = e.lx; py0 = e.ly; }   // the text rides just above the creature it belongs to
            var ta = t < 0.12 ? t / 0.12 : t > 0.7 ? 1 - (t - 0.7) / 0.25 : 1, ty = Math.max(top + 30, py0 - 14 * Math.min(1, t / 0.4)), sz = Math.round(15 + Math.min(e.chain, 5) * 2);
            ctx.globalAlpha = clamp(ta, 0, 1); ctx.font = '800 ' + sz + 'px "Trebuchet MS", "Avenir Next", "Segoe UI", sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineWidth = 4; ctx.strokeStyle = '#0a2030'; ctx.lineJoin = 'round';
            var tx = clamp(px0, 62, vessel.w - 62), txt = '+' + e.pts + (e.chain > 1 ? '  x' + Math.min(e.chain, 5) : ''); ctx.strokeText(txt, tx, ty); ctx.fillStyle = e.chain > 1 ? '#ffe9a6' : '#eaffff'; ctx.fillText(txt, tx, ty); ctx.globalAlpha = 1; } }
        else if (e.kind === 'pop') { var kp2 = clamp(t / 0.4, 0, 1); if (kp2 < 1) { ctx.strokeStyle = hexA(e.color, 1 - kp2); ctx.lineWidth = 2.5; for (j = 0; j < 8; j++) { var ap = j * TAU / 8, dp = e.r * (0.5 + 1.3 * kp2); ctx.beginPath(); ctx.arc(e.x + Math.cos(ap) * dp, e.y + Math.sin(ap) * dp, 4 * (1 - kp2) + 1.5, 0, TAU); ctx.stroke(); } } }
        else if (e.kind === 'stir') { var ks = clamp(t / 0.8, 0, 1); if (ks < 1) { ctx.lineCap = 'round'; for (j = 0; j < 5; j++) { var rr = 50 + j * 26, a0 = e.dir * (t * 7 + j * 1.2); ctx.strokeStyle = 'rgba(200,250,255,' + (0.5 * (1 - ks)) + ')'; ctx.lineWidth = 4 - j * 0.4; ctx.beginPath(); ctx.arc(e.x, e.y - 40, rr, a0, a0 + e.dir * 1.3, e.dir < 0); ctx.stroke(); } } }
      }
    }
    // The whole board: vessel, creatures, dropper, effects. World is vessel.w x vessel.h px, drawn at (x, y) scaled by s.
    self.drawWorld = function (ctx, x, y, s, o) {
      o = o || {};
      try {
        ctx.save(); ctx.translate(x || 0, y || 0); ctx.scale(s || 1, s || 1);
        var f = S.frame, B = S.bodies, i, j, warn = S.phase === 'play' && S.warn ? S.over / (self.params.overSec * HZ) : 0;
        vesselBack(ctx);
        var order = B.slice().sort(function (p, q) { return q.r - p.r || p.id - q.id; });   // big ones first: a small creature is never hidden behind a big one
        // everything inside the glass is clipped to the glass (lures, fins and tendrils never poke through the wall)
        ctx.save(); wallPath(ctx, wall); ctx.lineTo(wall[wall.length - 1][0], -200); ctx.lineTo(wall[0][0], -200); ctx.closePath(); ctx.clip();
        // the two that just merged shrink into the place they touched, under the new one (0.15 s)
        var F0 = S.fx, GONE = 18;
        for (i = 0; i < F0.length; i++) { var ge = F0[i]; if (ge.kind !== 'gone' || ge.t >= GONE) continue; var gk = ge.t / GONE, gs = 1 - 0.72 * gk * gk, gx = new Float64Array(ge.n), gy = new Float64Array(ge.n);
          for (j = 0; j < ge.n; j++) { gx[j] = ge.tx + (ge.xs[j] - ge.tx) * gs; gy[j] = ge.ty + (ge.ys[j] - ge.ty) * gs; }
          paintCreature(ctx, ge.def, gx, gy, ge.n, ge.tx + (ge.cx - ge.tx) * gs, ge.ty + (ge.cy - ge.ty) * gs, [ge.m[0] * gs, ge.m[1] * gs, ge.m[2] * gs, ge.m[3] * gs], ge.r, { pass: 'body', frame: f, id: ge.id, happy: true }); }
        var outs = [], pass;
        for (pass = 0; pass < 2; pass++) for (i = 0; i < order.length; i++) { var b = order[i], n = b.n, xs, ys;
          if (pass === 0) { xs = new Float64Array(n); ys = new Float64Array(n); outs.push([xs, ys]);
            for (j = 0; j < n; j++) { var dx = b.px[j] - b.cx, dy = b.py[j] - b.cy, dl = Math.sqrt(dx * dx + dy * dy) || 1; xs[j] = b.px[j] + dx / dl * RHO * 0.5; ys[j] = b.py[j] + dy / dl * RHO * 0.5; } }   /* half the contact skin: neighbours touch, never overlap */
          else { xs = outs[i][0]; ys = outs[i][1]; }
          var det = b.m[0] * b.m[3] - b.m[1] * b.m[2], sq = b.kind === 'tier' ? clamp(1 - det / (b.sc * b.sc), 0, 1) : 0;
          // pass 0: halos and the parts behind every body; pass 1: the bodies. A frill or a fin never lies on a neighbour.
          paintCreature(ctx, b.def, xs, ys, n, b.cx, b.cy, b.m, b.r, { pass: pass ? 'body' : 'back', frame: f, id: b.id, happy: f - b.mergedAt < HZ * 0.6, wide: !b.landed || sq > 0.16 || (warn > 0 && b.top < vessel.line) });
          if (pass && o.points) { ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 0.8; ctx.beginPath(); for (j = 0; j < n; j++) { if (j) ctx.lineTo(b.px[j], b.py[j]); else ctx.moveTo(b.px[j], b.py[j]); } ctx.closePath(); ctx.stroke();
            ctx.fillStyle = '#ffe9a6'; for (j = 0; j < n; j++) { ctx.beginPath(); ctx.arc(b.px[j], b.py[j], 1.6, 0, TAU); ctx.fill(); } }
        }
        ctx.restore();
        vesselFront(ctx, warn, f);
        if (o.dropper !== false) dropper(ctx, f, o);
        effects(ctx, o);
        ctx.restore();
      } catch (e) { self._drawError = String(e && e.stack || e); try { ctx.restore(); } catch (e2) { } }
    };
    self.landingY = landingY;
  }
  API.drawBackdrop = drawBackdrop; API.drawCreature = drawCreature; API.paintCreature = paintCreature; API.attachDraw = attachDraw; API.hexA = hexA; API.brass = brass;
