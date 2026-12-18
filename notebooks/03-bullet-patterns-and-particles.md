# 03 — Bullet Patterns & Particle Emitter

Interactive lab for **`bullet-patterns`** (data-driven spiral, flower, and ring emitters) and **`modern-particles`** (pooled, seeded emitters). Edit `PATTERN` (`'flower' | 'spiral' | 'ring'`), `PETALS`, or `BULLET_SPEED` and press **▶ Run**.

## 1. Live Bullet-Pattern Emitter

```js live title="Data-Driven Bullet Pattern Lab"
const PATTERN = 'flower'; // try 'spiral' or 'ring'
const PETALS = 6;
const ARMS = 18;
const BULLET_SPEED = 115;

root.innerHTML = `
  <div style="display:flex;gap:8px;align-items:center;margin-bottom:8px">
    <button data-p="flower" style="background:#0284c7;color:#fff;border:0;border-radius:6px;padding:4px 10px;font-weight:700;cursor:pointer">Flower</button>
    <button data-p="spiral" style="background:#1e293b;color:#cbd5e1;border:0;border-radius:6px;padding:4px 10px;font-weight:700;cursor:pointer">Spiral</button>
    <button data-p="ring" style="background:#1e293b;color:#cbd5e1;border:0;border-radius:6px;padding:4px 10px;font-weight:700;cursor:pointer">Ring</button>
    <span id="stat" style="margin-left:auto;font-size:12px;color:#94a3b8;font-family:ui-monospace,Consolas,monospace">Bullets: 0</span>
  </div>
  <canvas id="cv" width="680" height="260" style="width:100%;height:260px;background:#020617;border:1px solid #1e293b;border-radius:10px;display:block"></canvas>
`;

const cv = root.querySelector('#cv');
const ctx = cv.getContext('2d');
const stat = root.querySelector('#stat');
let mode = PATTERN;
let bullets = [];
let emitTimer = 0, phase = 0;

root.querySelectorAll('button[data-p]').forEach((b) => {
  b.onclick = () => {
    mode = b.getAttribute('data-p');
    bullets = [];
    root.querySelectorAll('button[data-p]').forEach((x) => {
      const on = x === b;
      x.style.background = on ? '#0284c7' : '#1e293b';
      x.style.color = on ? '#fff' : '#cbd5e1';
    });
  };
});

let last = performance.now(), rafId = 0;
function loop(now) {
  const dt = Math.min(40, now - last) / 1000;
  last = now;
  emitTimer += dt;
  phase += dt * 1.4;

  const cx = cv.width / 2, cy = cv.height / 2;
  if (emitTimer >= (mode === 'spiral' ? 0.08 : 0.42)) {
    emitTimer = 0;
    if (mode === 'flower') {
      for (let i = 0; i < ARMS; i++) {
        const a = (i / ARMS) * Math.PI * 2 + phase * 0.4;
        const speed = BULLET_SPEED * (0.65 + 0.45 * Math.sin(a * PETALS));
        bullets.push({ x: cx, y: cy, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, c: '#38bdf8' });
      }
    } else if (mode === 'spiral') {
      for (let k = 0; k < 3; k++) {
        const a = phase * 2.2 + (k * Math.PI * 2) / 3;
        bullets.push({ x: cx, y: cy, vx: Math.cos(a) * BULLET_SPEED, vy: Math.sin(a) * BULLET_SPEED, c: '#a78bfa' });
      }
    } else {
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * Math.PI * 2 + phase;
        bullets.push({ x: cx, y: cy, vx: Math.cos(a) * BULLET_SPEED * 1.1, vy: Math.sin(a) * BULLET_SPEED * 1.1, c: '#fbbf24' });
      }
    }
  }

  ctx.fillStyle = 'rgba(2, 6, 23, 0.28)';
  ctx.fillRect(0, 0, cv.width, cv.height);

  // Boss core
  ctx.fillStyle = '#f43f5e';
  ctx.beginPath(); ctx.arc(cx, cy, 8, 0, Math.PI * 2); ctx.fill();

  for (let i = bullets.length - 1; i >= 0; i--) {
    const b = bullets[i];
    b.x += b.vx * dt; b.y += b.vy * dt;
    if (b.x < -10 || b.x > cv.width + 10 || b.y < -10 || b.y > cv.height + 10) {
      bullets.splice(i, 1);
      continue;
    }
    ctx.fillStyle = b.c;
    ctx.beginPath(); ctx.arc(b.x, b.y, 3.5, 0, Math.PI * 2); ctx.fill();
  }
  stat.textContent = 'Pattern: ' + mode + ' · Active bullets: ' + bullets.length;
  rafId = requestAnimationFrame(loop);
}
rafId = requestAnimationFrame(loop);
onCleanup(() => cancelAnimationFrame(rafId));
log('Bullet emitter active in mode:', mode);
```
