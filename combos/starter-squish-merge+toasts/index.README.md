# P-07 starter: Glimmer Bell (squish merge)

`index.html` is a complete one-screen mini-game. Soft, glowing creatures hang from a brass dropper over a glass bell.
Move to aim, release to drop. Two of a kind that touch merge into the next, bigger kind (nine kinds, Pip to Deep King);
they squash, bulge and settle into the gaps. The round ends when the pile stays above the tide line for 2.2 s
("Spilled over!") or when the 80 s tide clock runs out ("Tide's out!"); then a result card and an instant "Play again".
Three softness settings change how it plays: **Firm** (round and bouncy), **Soft** (squashy), **Runny** (slumps and
oozes into corners). One limited action: **Stir** (twice per round) swirls the pile. English UI, no image files.
The field is 360 x 700 logical px (the 360 x 640 vessel world plus a strip below); a wide screen adds a "how to play"
card and the ladder of kinds beside it.

It is the system element of a basket: build your game from this file and plug add-ons and new content into the
extension points below instead of editing the game.

## Run

| URL / key | Effect |
|---|---|
| `?auto=1` | the computer plays: the title for 1.5 s, a round to its result card (30-90 s), 6 s on the card, then the title and the next round |
| `?t=<ms>&freeze=1` | fast-forward the deterministic 60 Hz loop (autoplay on unless `&auto=0`), draw one frame; `window.__frozen` is then true |
| `?soft=firm|soft|runny`, `?seed=n`, `?speed=0.25..4`, `?reduced=1`, `?hints=0` | softness, run seed (default 7), playback speed, no shake, no hints |
| mouse move / touch drag | aim the dropper |
| click / lift the finger | drop |
| Left / Right (A / D) | aim |
| Space / Down / S / Z / Enter | drop (Z / Enter also: start, play again) |
| C / Up, or the Stir button | stir |
| K, or the chips on the title and the card | firm / soft / runny (K also works mid-round) |
| R | restart the round |
| Esc / X | pause (on the card: back to the title) |
| P | toggle autoplay (a drop, stir or aim key, or a touch in the bell, takes over) |

Under `?auto=1` (seed 7, soft) the round starts at 1.5 s, the first Deep King is made at about 56.4 s, the tide line turns red at about 76.4 s, the round ends on it at about 80.4 s and the card shows 0.8 s later. The simulation uses only plain arithmetic, so node and every browser give this same round.

## Structure

Script blocks, in order: `GameDNA_SquishMerge` (`module/squish-merge.js`, unchanged); the game (defines `window.GAME`,
boots on `DOMContentLoaded`); the **ADDONS SLOT**.

| # | Section | What is there |
|---|---|---|
| 1 | Config and content | URL flags, card and title timings |
| 2 | Game object | `game` (= `window.GAME`): the public surface and the extension points |
| 3 | Run setup | `makeInstance()` (one `GameDNA_SquishMerge.create(...)` per round, with `GAME.tiers`, `GAME.specials`, `GAME.vessel`, `GAME.presets`, `GAME.params`), `newRun()`, `toTitle()` (an attract round plays behind the title, created with `scenery: true`) |
| 4 | Hit site | `hitSite(ev)`: every module event of the round; forwards to the add-ons |
| 5 | Scenes and keys | title, play (the round and its card), pause; `sceneKey()` |
| 6 | Main tick | `tick()`: key queue through the add-ons' `onKey` -> scene keys -> `V.update()` -> hints -> add-ons' `update` |
| 7 | Drawing | `render()`: backdrop -> `V.drawWorld` -> `draw(g, 'fx')` -> HUD -> hint -> card / title / pause -> side cards -> `draw(g, 'overlay')` -> `drawUI(g)` |
| 8 | Input | key map, pointer -> world px |
| 9 | Boot | `fit()` (layout), `maybeBoot()` (waits for `GAME.holdBoot()` releases): `?t` fast-forward or the main loop; `GAME.step(n)`, `GAME.render()`, `GAME.press(key)`; `window.__state()` |

`V.update()` runs on every tick of a round. Never gate it on a menu or an animation (pause with `GAME.pause(true)`).

## Extension points

**Where add-ons and content go: the ADDONS SLOT.** Paste each add-on's module and its `GAME.addons.push(...)`, and
every `GAME.addTier` / `GAME.addSpecial`, into the marked `<script>` block (or put `<script src>` tags right above it).
The slot runs after `window.GAME` exists and **before the game boots**, so they are there for the first round and
every `?t=&freeze=1` frame.

```js
GAME.addons.push({
  name: 'my-addon',
  onMerge(ev, game) {},            // two of a kind became one: ev = {a, b, made: [{id, tier, def}], tier, def, x, y (WORLD px), points, chain, score, target}
  onHit(hit, game) {},             // the same merge as a hit: {kind: 'merge', target (the new creature's id), amount (points), crit (chain > 1), x, y (logical canvas px), tier, def}
  onDrop(ev, game) {}, onLand(ev, game) {}, onPop(ev, game) {}, onStir(ev, game) {}, onWarn(ev, game) {},
  onEvent(ev, game) {},            // every module event (start, hold, drop, land, merge, pop, stir, warn, softness, end)
  onKey(key, game) { return false; },   // 'left' | 'right' | 'drop' | 'ok' | 'stir' | 'soft' | 'auto' | 'restart' | 'pause'; true consumes it
  update(game, info) {},           // every 60 Hz tick, every scene; info = {dt, frozen, paused, scene}
  draw(g, layer, game) {},         // 'fx': after the world, before the HUD; 'overlay': after everything
  drawUI(g, game) {},              // top UI hook: last
  onRunStart(game) {}, onRunEnd(result, ev, game) {}, onScene(scene, game) {}, onWindow({id, open}, game) {}, onNewGame(game) {}
});
```

1. **Hit site.** The module resolves a merge, then the starter's `hitSite` shakes on big merges
   (`GAME.flags.builtinShake`) and calls `onMerge`, `onHit` and `onEvent`. Read-only: change outcomes through content.
   The built-in `+points` pops are the module's (`GAME.flags.builtinPops = false` when an add-on shows numbers).
   Helpers: `GAME.shake(px, frames)`, `GAME.hitStop(frames)` (at most 12; it only delays the round).
2. **Draw-effects slot.** `draw(g, 'fx', game)` runs on the logical canvas (CSS px, already scaled for the backing
   store), after the vessel, creatures and merge effects and before the HUD. Convert world px with
   `GAME.worldToScreen(x, y)`. `draw(g, 'overlay', game)` runs after everything in every scene.
3. **UI rects: `GAME.uiRects()`.** `[{name, x, y, w, h}]` in logical px of the last frame: `score`, `timer`, `next`,
   `stir`, `ladder`; when shown `hint`, `card`, `again`, `soft-firm` / `soft-soft` / `soft-runny`, `title`, `play`,
   `pause`, `resume`; on wide screens `sideLeft`, `sideRight`. `GAME.fieldRect()` is the field (it moves with the
   window: read it every frame). `GAME.view()` is the whole canvas.
4. **Anchor: `GAME.anchor(id)`** -> `{x, y, cy, top, left, w, h, footY}` in logical px where it is drawn this frame:
   a creature id (from `ev.target`, `ev.id`) or `'dropper'`. `GAME.unitRects()` lists every creature.
5. **Input chain.** Keys are queued; each tick every key goes to the add-ons' `onKey` in array order; the first that
   returns `true` consumes it. Pointer: buttons first (rects with a key), then the bell (aim, release to drop).
6. **Autoplay.** `GAME.autoplay.on` (`?auto=1`, P). The autoplayer is the module's (`GAME.V.setAuto`).
7. **World clock.** `GAME.clock = {frame, runFrame, paused}`. `GAME.pause(true)` stops the round; add-ons' `update`
   runs every tick with `info.dt` = 16.67 ms, or 0 while paused or in hit-stop.
8. **Round events.** `onRunStart`; `onRunEnd(result, ev)` once per round (`'win'` on the clock, `'lose'` on the tide
   line; `ev.score`, `ev.best`, `ev.bestId`).
9. **Content.** In the ADDONS SLOT:
   - `GAME.addTier(def, {after: '<tier id>'})`: a new kind in the chain (without `after` it goes on top, where play
     rarely reaches it; put it where rounds get to, for example `{after: 'budkin'}`, or give it a `drop` weight and
     `always: true`). `def = {id, name, r, soft, score, drop, color, deep, glow, look | marks(ctx, r, frame)}`; `r` and
     `score` must grow along the chain, so re-number yours between its neighbours.
   - `GAME.addSpecial(def)`: a body that never merges, dropped by weight: `{id, name, r, drop, color, deep, glow,
     marks(ctx, r, frame), onLand(api, me)}`; `api` is the round (`api.neighbours(me.id, margin)`, `api.pop(id)`,
     `api.addScore(n)`), `me = {id, x, y, r}`.
   - `GAME.vessel`, `GAME.presets`, `GAME.params` are the data the next round is created with.
   - `GAME.shipped = {tiers, specials, softness}` lists the ids this file ships with. `GAME.check()` runs the content
     rules; the full proof: `GameDNA_SquishMerge.selfTest({tiers: GAME.tiers, specials: GAME.specials})` in the
     console, or `node physics.mjs index.html` (the checker shipped with the element).
   - If something loads asynchronously, take `const release = GAME.holdBoot()` and call `release()` when ready.

`GAME.V` (the module instance of the round, API in `../module/README.md`), `GAME.scene` (`title` / `play`),
`GAME.results`, `GAME.layout`, `GAME.state()` are readable.

## Adding a kind and a special

```js
GAME.addTier({ id: 'mossbob', name: 'Mossbob', r: 33, soft: 1, score: 16, drop: 0, color: '#9bd36a', deep: '#4c8a2e', glow: '#e4ffc0', look: 'freckles' }, { after: 'budkin' });
GAME.addSpecial({ id: 'sinker', name: 'Sinker', r: 18, drop: 1, color: '#c9d2dc', deep: '#5b6672', glow: '#ffffff',
  onLand(api, me) { api.addScore(5); } });
```

## Adding toasts or damage numbers

```js
const dp = GameDNA_DamagePop.create({ bounds: () => GAME.fieldRect(), getAnchor: id => GAME.anchor(id), getObstacles: () => GAME.uiRects() });
GAME.flags.builtinPops = false;
GAME.addons.push({ name: 'damage-pop', onHit(hit) { dp.spawn(hit.target, hit.amount, hit.crit ? 'crit' : 'damage'); },
  update(game, info) { dp.update(info.dt); }, draw(g, layer) { if (layer === 'fx') dp.draw(g); }, onRunStart() { dp.clear(); } });
```

Merges come in bursts (chains): show one message per chain, not one per merge (`ev.chain` counts up inside a chain;
`ev.tier` is the new kind's index: announce a kind the first time it is made).
