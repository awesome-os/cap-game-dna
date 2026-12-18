# 04 — Stealth Vision Cones & OsmiumCamera Map

Interactive lab for **`vision-cones`** (ray-cast visibility polygons clipped by wall segments) paired with **Osmium's `ViewportCamera`**. Move your pointer across the tactical map to steer the guard's sight cone.

## 1. Ray-Cast Stealth Vision Cone

```js live title="Ray-Cast Visibility Polygon (vision-cones)"
const RAYS = 64;
const FOV_DEG = 72;
const RANGE = 230;

root.innerHTML = `<canvas id="cv" width="680" height="260" style="width:100%;height:260px;background:#020617;border:1px solid #1e293b;border-radius:10px;cursor:crosshair;display:block"></canvas>`;
const cv = root.querySelector('#cv');
const ctx = cv.getContext('2d');

const guard = { x: 140, y: 130, angle: 0 };
const target = { x: 460, y: 130 };
const walls = [
  { x1: 270, y1: 45, x2: 270, y2: 115 },
  { x1: 370, y1: 145, x2: 370, y2: 225 },
  { x1: 480, y1: 55, x2: 560, y2: 95 },
];

function raySeg(ox, oy, dx, dy, w) {
  const vx = w.x2 - w.x1, vy = w.y2 - w.y1;
  const den = dx * vy - dy * vx;
  if (Math.abs(den) < 1e-6) return null;
  const t = ((w.x1 - ox) * vy - (w.y1 - oy) * vx) / den;
  const u = ((w.x1 - ox) * dy - (w.y1 - oy) * dx) / den;
  return t >= 0 && u >= 0 && u <= 1 ? t : null;
}

function draw() {
  ctx.clearRect(0, 0, cv.width, cv.height);
  const half = (FOV_DEG * Math.PI) / 360;

  // Build ray-cast visibility polygon
  const pts = [{ x: guard.x, y: guard.y }];
  for (let i = 0; i <= RAYS; i++) {
    const a = guard.angle - half + (i / RAYS) * half * 2;
    const dx = Math.cos(a), dy = Math.sin(a);
    let best = RANGE;
    for (const w of walls) {
      const t = raySeg(guard.x, guard.y, dx, dy, w);
      if (t !== null && t < best) best = t;
    }
    pts.push({ x: guard.x + dx * best, y: guard.y + dy * best });
  }

  // Check if target is spotted
  const tdx = target.x - guard.x, tdy = target.y - guard.y;
  const dist = Math.hypot(tdx, tdy);
  let da = Math.atan2(tdy, tdx) - guard.angle;
  while (da > Math.PI) da -= Math.PI * 2;
  while (da < -Math.PI) da += Math.PI * 2;
  let occluded = false;
  for (const w of walls) {
    const t = raySeg(guard.x, guard.y, tdx / dist, tdy / dist, w);
    if (t !== null && t < dist) occluded = true;
  }
  const spotted = dist <= RANGE && Math.abs(da) <= half && !occluded;

  ctx.fillStyle = spotted ? 'rgba(244, 63, 94, 0.28)' : 'rgba(56, 189, 248, 0.22)';
  ctx.strokeStyle = spotted ? '#fb7185' : '#38bdf8';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  pts.forEach((p, idx) => idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y));
  ctx.closePath(); ctx.fill(); ctx.stroke();

  // Walls
  ctx.strokeStyle = '#94a3b8'; ctx.lineWidth = 5; ctx.lineCap = 'round';
  for (const w of walls) { ctx.beginPath(); ctx.moveTo(w.x1, w.y1); ctx.lineTo(w.x2, w.y2); ctx.stroke(); }

  // Guard & Target
  ctx.fillStyle = '#38bdf8'; ctx.beginPath(); ctx.arc(guard.x, guard.y, 9, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = spotted ? '#f43f5e' : '#34d399';
  ctx.beginPath(); ctx.arc(target.x, target.y, 8, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#e2e8f0'; ctx.font = '12px ui-monospace, Consolas, monospace';
  ctx.fillText(spotted ? 'STATUS: SPOTTED!' : 'STATUS: HIDDEN (move pointer to aim)', 14, 22);
}

cv.addEventListener('pointermove', (e) => {
  const r = cv.getBoundingClientRect();
  const mx = (e.clientX - r.left) * (cv.width / r.width);
  const my = (e.clientY - r.top) * (cv.height / r.height);
  guard.angle = Math.atan2(my - guard.y, mx - guard.x);
  draw();
});
draw();
log('Vision cone lab ready: move cursor over canvas to sweep guard sight.');
```
