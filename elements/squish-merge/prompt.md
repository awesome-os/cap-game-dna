# Add a squish-merge mini-game (soft bodies that merge) to your game

Parameters (defaults): softness `{{softness}}` (soft), roundSec `{{roundSec}}` (80), overSec `{{overSec}}` (2.2),
stirs `{{stirs}}` (2), cooldown `{{cooldown}}` (0.5), bagTiers `{{bagTiers}}` (5).

You get `squish-merge.js` (global `GameDNA_SquishMerge`) and its README. **Include the file unchanged** (`<script src>`
before your game script, or pasted whole into a `<script>`). Do not rewrite or trim it: it owns the soft-body
physics, the merge rules, the autoplayer and all drawing. Your game keeps its loop, input, menus and score screens.

## What to build

A one-screen mini-game inside your game (a bonus room or its own mode): the player aims a dropper over a glass bell
and drops soft creatures; two of a kind that touch merge into the next kind; the round ends when the pile stays above
the tide line for {{overSec}} s or after {{roundSec}} s. Leaving it returns to your game.

## Integration points

1. **Open.** Where the mini-game starts:
   `V = GameDNA_SquishMerge.create({softness: '{{softness}}', seed: <your seed>, auto: <your autoplay flag>,
   params: {roundSec: {{roundSec}}, overSec: {{overSec}}, stirs: {{stirs}}, cooldown: {{cooldown}}, bagTiers: {{bagTiers}}},
   onEvent: ev => {...}})`. A new round is a new `create`.
2. **Step.** In your fixed step, and in EVERY loop that advances time (fast-forward, `?t=` stills, replays):
   `V.update(<step ms>)` while the mini-game is open; the rest of your world waits. Never drive it from a wall
   clock; never skip it during an animation.
3. **Draw.** Give it an area: `s = Math.min(areaW / 360, areaH / 640)`, then
   `GameDNA_SquishMerge.drawBackdrop(ctx, w, h, frame)` (optional) and `V.drawWorld(ctx, areaX, areaY, s)`. Draw your
   own HUD from `V.state()`: `score`, `next` (id of the next kind; `GameDNA_SquishMerge.drawCreature` paints it),
   `timeLeft`, `stirs`, `warn`, `over` (0..1, the spill meter).
4. **Input.** Pointer move or drag: `V.aim((pointerX - areaX) / s)`; release or your confirm key: `V.drop()`; left /
   right keys: `V.aim(V.state().aimX -/+ 5)` each step while held; a button or key: `V.stir()`; optional:
   `V.setSoftness('firm' | 'soft' | 'runny')`. Route input here only while the mini-game is open; your other keys
   keep working.
5. **End.** On `ev.kind === 'end'` (`ev.reason` is `'overflow'` or `'time'`, `ev.score`, `ev.bestId`): show your
   result once, about 0.8 s later, then return to your game. `ev.kind === 'merge'` (`ev.points`, `ev.chain`, `ev.x`,
   `ev.y` in world px) is for feedback.
6. **Autoplay.** If your game has an auto or demo mode, pass `auto: true`: the module's own player plays and the
   round ends by itself.

## Keep working

Find every caller of the code you touch: autoplay, fast-forward, restart, pause, resize. A resize only changes
`areaX`, `areaY` and `s`, never the simulation.

## Self-check without a browser

- `GameDNA_SquishMerge` is loaded before your script; every identifier you use exists at load time.
- Trace one drop: pointer up -> `V.drop()` -> next `V.update` -> event `drop` -> `land` -> (two of a kind touch)
  `merge` with `made.length === 1` -> your score feedback.
- Trace the end: `end` -> your result -> your game resumes; input no longer reaches `V`.
- In node: `const M = require('./squish-merge.js'); console.log(M.selfTest({seeds: 3}).ok, M.pacingTest({seconds: 20}).ok)`
  prints `true true`.

## Acceptance checks

- Dropped creatures squash, wobble and settle still; none leaves the bell; no console errors.
- Two of a kind merge where they touch into ONE of the next kind, with a ring and `+points`.
- Firm, soft and runny feel different (bouncy; squashy; slumping into corners).
- A pile above the tide line turns it red and ends the round after {{overSec}} s; the clock ends it at 0.
- With your autoplay on, a round ends by itself within 30-90 s.
