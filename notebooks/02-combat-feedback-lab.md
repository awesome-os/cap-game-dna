# 02 — Combat Feedback Lab (Damage Numbers + Hit-Stop + Sparks)

Combine three classic **Effects & feel** Game DNA elements (`damage-numbers`, `hit-stop-shake`, and `hit-sparks`) in a live Canvas2D sandbox. Tweak `HITSTOP_MS`, `BOUNCE_PX`, or `CRIT_CHANCE` and click the target (or press **▶ Run**).

## 1. Live Combat Feel Sandbox

Click anywhere on the arena — or press **Strike** / **Critical** — to feel hit-stop freeze frames, decaying pixel screen shake, hit sparks, and staggered bouncing damage digits:

```js live title="Combat Feedback Canvas2D Lab"
const HITSTOP_MS = 65;
const BOUNCE_PX = 28;
const CRIT_CHANCE = 0.28;

root.innerHTML = `
  <div style="display:flex;gap:8px;align-items:center;margin-bottom:8px;flex-wrap:wrap">
    <button id="hit" style="background:#0284c7;color:#fff;border:0;border-radius:6px;padding:5px 12px;font-weight:700;cursor:pointer">Strike</button>
    <button id="crit" style="background:#f59e0b;color:#0f172a;border:0;border-radius:6px;padding:5px 12px;font-weight:700;cursor:pointer">Critical Hit!</button>
    <button id="heal" style="background:#10b981;color:#0f172a;border:0;border-radius:6px;padding:5px 12px;font-weight:700;cursor:pointer">Heal</button>
    <span id="hud" style="font-size:12px;color:#94a3b8;font-family:ui-monospace,Consolas,monospace;margin-left:auto">HP: 1000 / 1000</span>
  </div>
  <canvas id="cv" width="680" height="240" style="width:100%;height:240px;background:#020617;border:1px solid #1e293b;border-radius:10px;cursor:crosshair;display:block"></canvas>
`;

const cv = root.querySelector('#cv');
const ctx = cv.getContext('2d');
const hud = root.querySelector('#hud');

let hp = 1000, maxHp = 1000, drainHp = 1000;
let hitstop = 0, shake = 0, flash = 0;
const pops = [];
const sparks = [];

function trigger(kind, x = 340, y = 128) {
  const isCrit = kind === 'crit' || (kind === 'hit' && Math.random() < CRIT_CHANCE);
  const amount = kind === 'heal' ? Math.floor(80 + Math.random() * 90)
    : isCrit ? Math.floor(180 + Math.random() * 140)
    : Math.floor(42 + Math.random() * 65);

  if (kind === 'heal') {
    hp = Math.min(maxHp, hp + amount);
    drainHp = Math.max(drainHp, hp);
  } else {
    hp = Math.max(0, hp - amount);
    if (hp === 0) { hp = maxHp; drainHp = maxHp; }
    hitstop = isCrit ? HITSTOP_MS * 1.4 : HITSTOP_MS;
    shake = isCrit ? 11 : 5;
    flash = isCrit ? 120 : 60;
    for (let i = 0; i < (isCrit ? 18 : 10); i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 90 + Math.random() * (isCrit ? 220 : 130);
      sparks.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 260, max: 260, color: isCrit ? '#fbbf24' : '#38bdf8' });
    }
  }
  pops.push({
    x: x + (Math.random() - 0.5) * 28,
    y: y - 34,
    text: kind === 'heal' ? '+' + amount : (isCrit ? amount + '!' : String(amount)),
    color: kind === 'heal' ? '#34d399' : isCrit ? '#fbbf24' : '#f8fafc',
    scale: isCrit ? 1.45 : 1.0,
    age: 0,
    duration: 950,
  });
  hud.textContent = 'HP: ' + hp + ' / ' + maxHp + (isCrit ? ' · CRIT!' : '');
}

root.querySelector('#hit').onclick = () => trigger('hit');
root.querySelector('#crit').onclick = () => trigger('crit');
root.querySelector('#heal').onclick = () => trigger('heal');
cv.addEventListener('pointerdown', (e) => {
  const r = cv.getBoundingClientRect();
  trigger('hit', (e.clientX - r.left) * (cv.width / r.width), (e.clientY - r.top) * (cv.height / r.height));
});

let last = performance.now();
let rafId = 0;
function frame(now) {
  const rawDt = Math.min(40, now - last);
  last = now;
  const dt = hitstop > 0 ? 0 : rawDt;
  if (hitstop > 0) hitstop = Math.max(0, hitstop - rawDt);
  if (flash > 0) flash = Math.max(0, flash - rawDt);
  shake *= Math.pow(0.82, rawDt / 16);
  drainHp += (hp - drainHp) * Math.min(1, rawDt * 0.006);

  ctx.save();
  ctx.clearRect(0, 0, cv.width, cv.height);
  if (shake > 0.3) ctx.translate((Math.random() - 0.5) * shake * 2, (Math.random() - 0.5) * shake * 2);

  // Arena floor & target dummy
  ctx.strokeStyle = '#1e293b';
  ctx.beginPath(); ctx.moveTo(40, 186); ctx.lineTo(640, 186); ctx.stroke();
  ctx.fillStyle = flash > 0 ? '#ffffff' : '#1e293b';
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.roundRect(310, 102, 60, 82, 10); ctx.fill(); ctx.stroke();

  // Draining HP bar
  const bw = 180, bx = 250, by = 198;
  ctx.fillStyle = '#0f172a'; ctx.fillRect(bx, by, bw, 10);
  ctx.fillStyle = '#fde68a'; ctx.fillRect(bx, by, bw * (drainHp / maxHp), 10);
  ctx.fillStyle = '#ef4444'; ctx.fillRect(bx, by, bw * (hp / maxHp), 10);

  // Hit sparks
  for (let i = sparks.length - 1; i >= 0; i--) {
    const s = sparks[i];
    s.life -= dt;
    if (s.life <= 0) { sparks.splice(i, 1); continue; }
    s.x += s.vx * (dt / 1000);
    s.y += s.vy * (dt / 1000);
    s.vy += 320 * (dt / 1000);
    ctx.globalAlpha = s.life / s.max;
    ctx.fillStyle = s.color;
    ctx.fillRect(s.x - 2, s.y - 2, 4, 4);
  }
  ctx.globalAlpha = 1;

  // Bouncing damage numbers
  for (let i = pops.length - 1; i >= 0; i--) {
    const p = pops[i];
    p.age += dt;
    if (p.age >= p.duration) { pops.splice(i, 1); continue; }
    const t = p.age / p.duration;
    const bounce = Math.abs(Math.sin(Math.min(1, t * 2.4) * Math.PI)) * BOUNCE_PX * (1 - t * 0.5);
    ctx.globalAlpha = t > 0.7 ? (1 - t) / 0.3 : 1;
    ctx.font = '800 ' + Math.round(22 * p.scale) + 'px ui-monospace, Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.strokeStyle = '#020617';
    ctx.lineWidth = 4;
    ctx.strokeText(p.text, p.x, p.y - bounce);
    ctx.fillStyle = p.color;
    ctx.fillText(p.text, p.x, p.y - bounce);
  }
  ctx.restore();
  rafId = requestAnimationFrame(frame);
}
rafId = requestAnimationFrame(frame);
onCleanup(() => cancelAnimationFrame(rafId));
trigger('crit');
log('Combat feedback lab running: damage-numbers + hit-stop-shake + hit-sparks + draining-hp-bar.');
```
