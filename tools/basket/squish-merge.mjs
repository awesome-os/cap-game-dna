// Basket hint for P-07 squish-merge: how to wire the module into an UNKNOWN game, by role, and the starter's extension points.
// Never name a host's functions here. {{key}} = parameter value chosen for this combo.
// (Identical to elements/squish-merge/basket-hint.mjs.)
export default {
  stage: 'systems',
  does: 'Adds a squish-merge mini-game: the player aims a dropper over a glass bell and drops soft creatures (rings of points with distance, bend and pressure constraints, fixed 120 Hz steps, deterministic at any frame rate); two of a kind that touch merge into the next kind at the contact point; the round ends when the pile stays above the tide line or the round clock runs out. Three softness presets (firm, soft, runny) change how it plays; one limited stir. Tiers, vessel and softness are data with a headless proof.',
  params: {
    softness: 'create `softness`', roundSec: 'create `params.roundSec`', overSec: 'create `params.overSec`', stirs: 'create `params.stirs`', cooldown: 'create `params.cooldown`', bagTiers: 'create `params.bagTiers`'
  },
  steps: [
    ['Where the mini-game opens (a new round = a new create)',
      '`V = GameDNA_SquishMerge.create({softness: \'{{softness}}\', seed: <your seed>, auto: <your autoplay flag>, params: {roundSec: {{roundSec}}, overSec: {{overSec}}, stirs: {{stirs}}, cooldown: {{cooldown}}, bagTiers: {{bagTiers}}}, onEvent: ev => <your feedback; ev.kind \'end\' closes the round>})`.'],
    ['Your fixed step (every loop that advances the game, fast-forwards included)',
      '`V.update(stepMs)` once per step while the mini-game is open; the module takes its own 1 / 120 s steps inside. Never behind an animation check, never from a wall clock.'],
    ['Where the mini-game is drawn',
      '`s = Math.min(areaW / 360, areaH / 640)`; optional `GameDNA_SquishMerge.drawBackdrop(ctx, w, h, frame)`; `V.drawWorld(ctx, areaX, areaY, s)`; then your HUD from `V.state()` (`score`, `next`, `timeLeft`, `stirs`, `warn`, `over`).'],
    ['Your input (only while the mini-game is open)',
      'pointer move or drag -> `V.aim((px - areaX) / s)`; release or your confirm key -> `V.drop()`; held left / right -> `V.aim(V.state().aimX -/+ 5)` each step; a key or button -> `V.stir()`; optional `V.setSoftness(name)`.'],
    ['Where the round ends',
      'On `ev.kind === \'end\'` (`ev.reason`: overflow or time; `ev.score`, `ev.bestId`): show your result once, about 0.8 s later, then return to your game or create a new round.']
  ],
  gotchas: [
    'The pile trembles or explodes -> something steps the module with a changing dt or edits its constants: only call `V.update(stepMs)`.',
    'Stills differ from play -> a fast-forward loop skipped `V.update`, or a wall clock drove it.',
    'Aim is off on phones -> pointer px must become world px: subtract the area origin and divide by `s`.',
    'Your numbers and the built-in `+points` overlap -> `V.drawWorld(ctx, x, y, s, {pops: false})`.'
  ],
  checks: [
    'Dropped creatures squash where they land, wobble and settle still; none leaves the bell.',
    'Two of a kind merge where they touch into one of the next kind, with a ring and `+points`.',
    'A pile above the tide line turns it red and ends the round after {{overSec}} s; your autoplay ends a round by itself; no console errors.'
  ],
  selfcheck: [
    'In node: `require(\'./squish-merge.js\').selfTest({seeds: 3}).ok` is true (the module is unchanged).',
    'Trace one drop: pointer up -> V.drop() -> next V.update -> event drop -> land -> merge (made.length === 1) -> your feedback -> event end -> your result.'
  ],
  // Starter basket (FORMAT v1.2): the documented extension points of starter/index.html (see starter/README.md).
  starter: {
    name: 'Glimmer Bell',
    modules: 'in the ADDONS SLOT `<script>` (pasted unchanged) or as `<script src>` tags right above it',
    register: 'push it onto `GAME.addons` in the ADDONS SLOT `<script>` of `index.html` (it runs before the game boots, so addons see the title, every round and every `?t=` frame) (hooks: `onEvent(ev, game)`, `onDrop`, `onLand`, `onMerge`, `onPop`, `onStir`, `onWarn`, `onHit(hit, game)`, `onKey(key, game)`, `update(game, info)`, `draw(g, layer, game)` with layers `fx | overlay`, `drawUI(g, game)`, `onWindow({id, open}, game)`, `onScene`, `onRunStart`, `onRunEnd(result, ev, game)`, `onNewGame`). New kinds and specials go in the same slot: `GAME.addTier(def, {after})`, `GAME.addSpecial(def)`; check with `GAME.check()`. **Positions:** anything placed on a creature uses the live `GAME.anchor(id)` (logical px) and stays outside `GAME.uiRects()`',
    hit: '`onHit(hit, game)` runs on every merge: `hit = {kind: \'merge\', target (the new creature\'s id, or null when two of the last kind vanish), amount (points), crit (chain > 1), x, y (logical px, the contact point), tier, def, t}`; `onMerge(ev)` has the full event (`ev.a`, `ev.b`, `ev.made`, `ev.chain`, world px). Feedback helpers: `GAME.shake(px, frames)`, `GAME.hitStop(frames)`',
    draw: '`draw(g, layer, game)` with `layer === \'fx\'`: logical px, after the bell, creatures and merge effects, before the HUD; `\'overlay\'`: last, every scene. Convert world px with `GAME.worldToScreen(x, y)`',
    rects: '`GAME.uiRects()` (logical px: `score`, `timer`, `next`, `stir`, `ladder`; while shown `hint`, `card`, `again`, `soft-*`, `title`, `play`, `pause`; wide screens `sideLeft`, `sideRight`) and `GAME.unitRects()` (every creature)',
    field: '`GAME.fieldRect()` (the 360 x 700 field in logical px, with its scale `s`; it changes with the window: read it every frame, never hard-code it)',
    anchor: '`GAME.anchor(<creature id> | \'dropper\')` -> `{x, y, cy, top, left, w, h, footY}` in logical px, live; `GAME.worldToScreen(x, y)`',
    clock: '`update(game, info)` runs every 60 Hz tick of every scene; `info.dt` is 16.67 ms, or 0 while paused or in hit-stop; the round only moves inside `GAME.V.update`',
    reset: '`onRunStart(game)` (a round starts) or `onNewGame(game)`',
    builtins: { pops: 'set `GAME.flags.builtinPops = false` (the `+points` texts of merges)', hud: 'set `GAME.flags.builtinHud = false` (plaques, Stir button, ladder)', hint: 'set `GAME.flags.builtinHint = false` (the hint row and hand)' },
    keep: '`?auto=1`, `?t=<ms>&freeze=1`, `?soft=`, `?seed=`, aiming by mouse move or touch drag, release to drop, keys arrows / A D, Space / Down / Z / Enter, C, K, R, Esc / X, P, the chips and buttons',
    traceFrom: 'the event site (`hitSite` during an autoplay round: the first `drop`, its `land`, the first `merge` with its `made` creature and `points`, a chain with `ev.chain` 2 or more, the `warn` and the `end`)',
    autoCheck: '`?auto=1` still plays a round to its result card within 30-90 s (seed 7, soft: the tide line ends it at about 80.4 s), returns to the title after 6 s and starts the next round',
    comboRules: [{ when: ['toasts'], text: '**Toasts on merges:** merges come in chains, several per second; push a toast only for the first time a kind is made in a round (`ev.tier` from `onMerge`, one key per kind), for a chain of 3 or more (one key per chain), and for the round end; never one per merge.' }]
  },
  offers: {
    'hit-site': 'Every merge goes through `onEvent` with `kind: \'merge\'` (`points`, `chain`, `x`, `y` in world px, `target` = the new creature\'s id).',
    'freeze': '`V.update(0)` (or not calling it) freezes the round, the autoplayer and the effects.',
    'ui-rects': 'The module draws no HUD of its own; the host lists its own HUD rects.',
    'anchor': '`V.anchor(<creature id>)` -> `{x, y, top, left, w, h, footY}` in world px (360 x 640).',
    'battle-start': 'A round starts at `create(...)` (an `onEvent` with `kind: \'start\'` on its first step).'
  }
};
