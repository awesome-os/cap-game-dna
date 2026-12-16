# GameDNA_SquishMerge (module/squish-merge.js)

A soft-body merge mini-game in one dependency-free script (one global, ASCII, about 75 KB; also loads in Node with
`require`). It owns the soft bodies, the merge rules, an autoplayer, a headless proof and all drawing (code only, no
image files). Your game keeps its own loop, input and screens.

## The soft body

Every creature is a closed **ring of points** (12-28 by size). Each fixed step (1 / 120 s) moves the points by their
velocity plus gravity, then solves, three times over:

| constraint | what it does | softness field |
|---|---|---|
| shape | pulls each point toward the rest circle, rotated to fit the body (shape matching) | `shape` |
| spine | no point closer to the centre than `spine` x r (0.45; small kinds 0.52-0.62): squashed, never crushed flat | per tier `spine` |
| distance | every rim edge keeps its rest length | `edge` |
| bend | each point is pulled to where its two neighbours say the rim should be | `bend` |
| pressure | the enclosed area is pushed back to the rest area along the area gradient | `pressure` |
| contact | a point inside another ring (or within 4 px of its rim) is pushed out, the edge it hit is pushed back; two bodies never sink deeper than 0.6 of their radii | `friction` (grip) |
| vessel | the bowl is convex, stored as half-planes: a point is always put back inside, however fast it was | `friction` |

Speed is capped at 3.6 px per step. Contact points lose their speed across the contact and a share along it; a landed
body whose centre has not moved for 0.4 s holds no speed (a settled pile is still to the eye: what is left is a
sub-pixel quiver, at most about half a pixel in a full runny pile). Everything that changes the result
happens inside the step, and `update(dtMs)` counts whole microseconds, so the same seed and inputs give the same game at
30, 60 and 120 fps. The simulation uses only `+ - * /` and `Math.sqrt` (its own sine and cosine), so node and every
browser agree bit for bit.

## Use

```js
const V = GameDNA_SquishMerge.create({
  softness: 'soft',                 // 'firm' | 'soft' | 'runny' | {shape, pressure, edge, bend, friction, damp}
  seed: 7, auto: false,             // auto: true (the autoplayer) | 'random' | false
  onEvent: ev => { if (ev.kind === 'merge') addScorePop(ev); if (ev.kind === 'end') showCard(ev); }
});
// every frame of your loop (and of every fast-forward):
V.update(1000 / 60);                               // steps the 120 Hz simulation
GameDNA_SquishMerge.drawBackdrop(ctx, w, h, frame); // optional: the deep-water scene
V.drawWorld(ctx, x, y, s);                          // the vessel is 360 x 640 world px, drawn at (x, y) scaled by s
// input: world x = (pointerX - x) / s
V.aim(worldX);  V.drop();  V.stir();  V.setSoftness('runny');
```

## API

| call | |
|---|---|
| `create(options)` | `tiers`, `specials`, `vessel`, `presets`, `softness`, `seed`, `auto`, `params`, `onEvent(ev)`. Everything is optional. |
| `update(dtMs)` / `step(n)` | advance by time (fixed 120 Hz steps inside) or by n steps. Never call from a wall clock in a fast-forward. |
| `aim(x)`, `drop()`, `stir()`, `setSoftness(nameOrObject)`, `setAuto(mode)` | inputs; they take effect on the next step |
| `state()` | `{frame, ms, phase ('ready' / 'play' / 'over'), reason ('overflow' / 'time'), score, best (tier index), bestId, drops, merges, count, aimX, hold, next, ready, over (0..1), warn, stirs, timeLeft, softness, auto, made, seen}` |
| `bodies()`, `body(id)`, `anchor(id)` | creatures as `{id, kind, tier, def, x, y, r, top, landed, age}`; `anchor` gives `{x, y, top, left, w, h, footY}` in world px |
| `neighbours(id, margin)`, `pop(id)`, `spawn(defId, x, y)`, `addScore(n)`, `poke(x, y, fx, fy, radius)` | for specials and effects |
| `drawWorld(ctx, x, y, s, {points, guide, pops, dropper})` | vessel, creatures, dropper, guide, merge rings and score pops. `points: true` shows the rings. |
| `hash()`, `speed()`, `areas()`, `escaped()`, `stats()` | for checks: state hash, rms point speed (px / s), min / max area ratio, points outside the vessel, callback errors |
| `GameDNA_SquishMerge.drawCreature(ctx, def, x, y, r, {frame, happy})` | one creature at rest (icons, a "next" preview) |
| `GameDNA_SquishMerge.drawBackdrop(ctx, w, h, frame)` | the backdrop |
| `GameDNA_SquishMerge.checkContent({tiers, specials, vessel, presets})` | `{ok, problems}`: the data rules below |
| `GameDNA_SquishMerge.selfTest({tiers, specials, vessel, presets, seeds, reach})` | the headless proof: autoplayed rounds; `{ok, problems, rows}` |
| `GameDNA_SquishMerge.pacingTest({seconds, seeds})` | the same rounds at 30 / 60 / 120 fps pacing must give one hash |

Events (`onEvent(ev)`, each with `frame`): `start`, `hold`, `drop {id, tier, def, x}`, `land {id, tier, def, x, y}`,
`merge {a, b, made: [{id, tier, def}], tier, def, x, y, points, chain, score, target}`, `pop`, `stir {left}`,
`warn {on}`, `softness`, `end {reason, result, score, best, bestId, drops, merges}`.

## Content is data

```js
// a tier (smallest first; two of tier k that touch make one of k + 1; two of the last tier vanish for double points)
{ id: 'budkin', name: 'Budkin', r: 29, soft: 0.9, score: 10, drop: 3, color: '#ff9fc2', deep: '#c24d86', glow: '#ffe0ee', look: 'freckles' }
//   r 8..110 and growing, score growing, soft 0.3..2 (1 = the preset; bigger = wobblier), spine 0.3..0.8 (optional), drop = weight in the dropper's
//   bag (only the first `params.bagTiers` tiers are dropped unless the tier says `always: true`),
//   look: tuft | lure | freckles | nubs | belly | frill | stars | rings | crown, or your own marks(ctx, r, frame)
// a special (never merges; dropped by weight after the third drop)
{ id: 'my-special', name: '...', r: 20, drop: 1, color: '#fff', deep: '#888', glow: '#fff', face: false,
  marks(ctx, r, frame) { /* paint inside the body, rest space, radius r */ },
  onLand(api, me) { /* api = the instance: api.neighbours(me.id, 10), api.pop(id), api.addScore(n) */ } }
// the vessel: a CONVEX bowl, open at the top
{ w: 360, h: 640, wall: [[40, 96], ... , [320, 96]], line: 228, dropY: 158, swirl: [180, 430] }
// a softness preset
{ name: 'Soft', shape: 0.12, pressure: 0.6, edge: 0.6, bend: 0.35, friction: 0.45, damp: 0.99, note: '...' }
```

`params`: `gravity` 1500, `maxSpeed` 3.6 (px per step), `cooldown` 0.5 s, `overSec` 2.2 (seconds above the tide line
before the round ends), `roundSec` 80 (0 = no clock), `stirs` 2, `stirSec` 0.7, `aimSpeed` 460, `growSec` 0.22,
`bagTiers` 5.

## Integration example (any game, by role)

```js
// where the mini-game opens
const V = GameDNA_SquishMerge.create({ softness: settings.softness || 'soft', seed: runSeed, onEvent: onSquish });
function onSquish(ev) {
  if (ev.kind === 'merge') { score.add(ev.points); sfx('pop'); }
  if (ev.kind === 'end') openResult({ score: ev.score, biggest: ev.bestId, spilled: ev.reason === 'overflow' });
}
// your fixed step
function step() { if (!paused) V.update(STEP_MS); }
// your draw
function draw() { const s = Math.min(areaW / 360, areaH / 640); V.drawWorld(ctx, areaX, areaY, s); drawYourHud(V.state()); }
// your input
onPointerMove(p => V.aim((p.x - areaX) / s));  onPointerUp(() => V.drop());  onKey('stir', () => V.stir());
```

Rules: `update` in every loop that advances the game (also `?t=` style fast-forwards); never gate it on an animation;
one instance per round (`create` again to restart); HUD from `state()`, never from your own copy of the score.
