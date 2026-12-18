# 05 — Verlet Cloth & Spring Water Surface

Interactive physics lab for **`verlet-cloth`** (capes, scarves, banners with wind) and **`water-surface`** (1D Hooke's-law spring waves with splash propagation). Move your pointer through the cloth or click the water surface to drop a stone.

## 1. Live Verlet Rope / Cape & Spring Water

```js live title="Verlet Cloth + Spring Water Physics Lab"
const WIND = 0.22;
const GRAVITY = 0.42;

root.innerHTML = `<canvas id="cv" width="680" height="250" style="width:100%;height:250px;background:#020617;border:1px solid #1e293b;border-radius:10px;cursor:pointer;display:block"></canvas>`;
const cv = root.querySelector('#cv');
const ctx = cv.getContext('2d');

// Verlet ribbon (left side)
const N = 12, SEG = 11;
const nodes = Array.from({ length: N }, (_, i) => ({
  x: 150 + i * 2, y: 36 + i * SEG, ox: 150 + i * 2, oy: 36 + i * SEG, pinned: i === 0,
}));

// Spring water surface (bottom)
const WCOLS = 52;
const waterY = 185;
const springs = Array.from({ length: WCOLS }, () => ({ h: 0, v: 0 }));

function splash(idx, impulse) {
  if (idx >= 0 && idx < WCOLS) springs[idx].v += impulse;
}

cv.addEventListener('pointerdown', (e) => {
  const r = cv.getBoundingClientRect();
  const mx = (e.clientX - r.left) * (cv.width / r.width);
  const idx = Math.floor((mx / cv.width) * WCOLS);
  splash(idx, 24);
  splash(idx - 1, 12);
  splash(idx + 1, 12);
});
cv.addEventListener('pointermove', (e) => {
  const r = cv.getBoundingClientRect();
  nodes[0].x = Math.max(40, Math.min(cv.width - 40, (e.clientX - r.left) * (cv.width / r.width)));
});

let t = 0, rafId = 0;
function step() {
  t += 0.04;
  // Integrate Verlet nodes
  for (const n of nodes) {
    if (n.pinned) continue;
    const vx = (n.x - n.ox) * 0.985;
    const vy = (n.y - n.oy) * 0.985;
    n.ox = n.x; n.oy = n.y;
    n.x += vx + WIND * (0.6 + 0.6 * Math.sin(t + n.y * 0.03));
    n.y += vy + GRAVITY;
  }
  for (let iter = 0; iter < 5; iter++) {
    for (let i = 0; i < N - 1; i++) {
      const a = nodes[i], b = nodes[i + 1];
      const dx = b.x - a.x, dy = b.y - a.y;
      const d = Math.hypot(dx, dy) || 1;
      const diff = (d - SEG) / d;
      if (!a.pinned) { a.x += dx * diff * 0.5; a.y += dy * diff * 0.5; }
      if (!b.pinned) { b.x -= dx * diff * (a.pinned ? 1 : 0.5); b.y -= dy * diff * (a.pinned ? 1 : 0.5); }
    }
  }

  // Integrate water springs
  for (const s of springs) {
    s.v += -0.045 * s.h - 0.04 * s.v;
    s.h += s.v;
  }
  const lD = new Float32Array(WCOLS), rD = new Float32Array(WCOLS);
  for (let i = 0; i < WCOLS; i++) {
    if (i > 0) lD[i] = 0.22 * (springs[i].h - springs[i - 1].h);
    if (i < WCOLS - 1) rD[i] = 0.22 * (springs[i].h - springs[i + 1].h);
  }
  for (let i = 0; i < WCOLS; i++) {
    if (i > 0) springs[i - 1].v += lD[i];
    if (i < WCOLS - 1) springs[i + 1].v += rD[i];
  }

  ctx.clearRect(0, 0, cv.width, cv.height);

  // Draw water
  ctx.fillStyle = 'rgba(14, 165, 233, 0.35)';
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, cv.height);
  for (let i = 0; i < WCOLS; i++) {
    const x = (i / (WCOLS - 1)) * cv.width;
    ctx.lineTo(x, waterY + springs[i].h);
  }
  ctx.lineTo(cv.width, cv.height);
  ctx.closePath(); ctx.fill(); ctx.stroke();

  // Draw Verlet cloth ribbon
  ctx.strokeStyle = '#f43f5e';
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  nodes.forEach((n, i) => i === 0 ? ctx.moveTo(n.x, n.y) : ctx.lineTo(n.x, n.y));
  ctx.stroke();

  ctx.fillStyle = '#94a3b8';
  ctx.font = '11.5px ui-monospace, Consolas, monospace';
  ctx.fillText('Move pointer to swing Verlet cape · Click to splash spring water', 14, 22);

  rafId = requestAnimationFrame(step);
}
splash(Math.floor(WCOLS / 2), 20);
rafId = requestAnimationFrame(step);
onCleanup(() => cancelAnimationFrame(rafId));
log('Verlet cloth + spring water physics running.');
```
