# Add Squish merge to my game

Add the game element below to MY existing game, which you have not seen. It is a finished module file given with this prompt:

- `squish-merge.js` (one global, `GameDNA_SquishMerge`), API reference `squish-merge.README.md`

README example names are placeholders.

## Shared premises

1. **Include each module file verbatim; never edit it.** Load it with its own `<script src>` before the game's script, or paste it unchanged into its own `<script>` tag. If a module seems to need a change, adapt my game around it and tell me.
2. **Resolution:** keep my game's native resolution and integer scaling as they are. Call module draw functions on my 2D context inside the same transform as my sprites (one module pixel = one game pixel), and keep my game's own image-smoothing setting (off for pixel art, on for smooth or HD games; never switch it).
3. **Time:** drive every module from one fixed 60 Hz step (1000 / 60 ms). If my loop uses variable delta time, accumulate it and run whole steps (at most 250 ms per frame).
4. **Coordinates:** native screen pixels (world minus camera) unless a section says tiles.
5. **Art and names:** anything new you draw or name is original (no real game, character, place or brand names); English UI text; do not restyle my game.
6. **Hook, don't replace:** add calls or change bodies; never delete or rename a function.
7. **Keep every other caller working.** Find every caller and reader of what you change (turn order, input, moves, menus, HUD): autopilot/AI, test hooks, URL parameters such as `?auto=1`, `?t=` and `?freeze=1`, keyboard shortcuts, end-turn buttons. Update each one. My game's own autoplay must still finish a whole game. Keep existing HUD info (HP bars, max HP) and existing commands.

## Order of work

1. **Read the game first.** Write down (file, function) where these live: loop/update step; draw pass and its order (background, actors, effects, HUD); input; where damage/HP changes are applied; where turns, actions or selections are chosen and played; HUD windows and their rects; camera; battle/scene start and end; and every caller from premise 7.
2. **Check the prerequisites** below against those notes. If one is missing, add the smallest working version and tell me.
3. **Integrate one element at a time** (foundations, systems, UI, effects): (1) Squish merge [systems].
4. **After each element, check the game still runs:** `node --check` each touched script (inline: copy to a temp .js), reload if you have a browser, run its self-check. Then the next.
5. Then the cross-element wiring and the merged checks.

## Prerequisites my game must already have

- **Squish merge:** a fixed update step (the module steps itself at 120 Hz inside update(dtMs)); a canvas area for the vessel (360 x 640 world px, drawn at any scale); pointer or key input: an aim position, a drop, a stir; a place to go when the round ends (onEvent end).

## Element 1: Squish merge (`squish-merge.js`, `GameDNA_SquishMerge`)

Adds a squish-merge mini-game: the player aims a dropper over a glass bell and drops soft creatures (rings of points with distance, bend and pressure constraints, fixed 120 Hz steps, deterministic at any frame rate); two of a kind that touch merge into the next kind at the contact point; the round ends when the pile stays above the tide line or the round clock runs out. Three softness presets (firm, soft, runny) change how it plays; one limited stir. Tiers, vessel and softness are data with a headless proof.

**Parameters chosen:** `softness` = soft, `roundSec` = 80, `overSec` = 2.2, `stirs` = 2, `cooldown` = 0.5, `bagTiers` = 5.

**Where it goes** (by role; find these places in my game):

1. *Where the mini-game opens (a new round = a new create):* `V = GameDNA_SquishMerge.create({softness: 'soft', seed: <your seed>, auto: <your autoplay flag>, params: {roundSec: 80, overSec: 2.2, stirs: 2, cooldown: 0.5, bagTiers: 5}, onEvent: ev => <your feedback; ev.kind 'end' closes the round>})`.
2. *Your fixed step (every loop that advances the game, fast-forwards included):* `V.update(stepMs)` once per step while the mini-game is open; the module takes its own 1 / 120 s steps inside. Never behind an animation check, never from a wall clock.
3. *Where the mini-game is drawn:* `s = Math.min(areaW / 360, areaH / 640)`; optional `GameDNA_SquishMerge.drawBackdrop(ctx, w, h, frame)`; `V.drawWorld(ctx, areaX, areaY, s)`; then your HUD from `V.state()` (`score`, `next`, `timeLeft`, `stirs`, `warn`, `over`).
4. *Your input (only while the mini-game is open):* pointer move or drag -> `V.aim((px - areaX) / s)`; release or your confirm key -> `V.drop()`; held left / right -> `V.aim(V.state().aimX -/+ 5)` each step; a key or button -> `V.stir()`; optional `V.setSoftness(name)`.
5. *Where the round ends:* On `ev.kind === 'end'` (`ev.reason`: overflow or time; `ev.score`, `ev.bestId`): show your result once, about 0.8 s later, then return to your game or create a new round.

**Common mistakes** (symptom -> fix):

- The pile trembles or explodes -> something steps the module with a changing dt or edits its constants: only call `V.update(stepMs)`.
- Stills differ from play -> a fast-forward loop skipped `V.update`, or a wall clock drove it.
- Aim is off on phones -> pointer px must become world px: subtract the area origin and divide by `s`.
- Your numbers and the built-in `+points` overlap -> `V.drawWorld(ctx, x, y, s, {pops: false})`.

## Merged acceptance checks (screenshot if you can; otherwise describe the trace)

- [Squish merge] Dropped creatures squash where they land, wobble and settle still; none leaves the bell.
- [Squish merge] Two of a kind merge where they touch into one of the next kind, with a ring and `+points`.
- [Squish merge] A pile above the tide line turns it red and ends the round after 2.2 s; your autoplay ends a round by itself; no console errors.
- [combined] My game's autoplay (if any) still finishes a whole game; a full battle or turn cycle and a restart run with no console errors; at 500 px wide, no horizontal scroll.

## Self-check without a browser (report each)

- Each module file is byte-identical to the one given: `squish-merge.js` sha256 `f531d2726aa27560...` (`shasum -a 256`).
- No function removed or renamed (compare name lists before/after).
- Every identifier you call exists where called; each instance exists before first use.
- [Squish merge] In node: `require('./squish-merge.js').selfTest({seeds: 3}).ok` is true (the module is unchanged).
- [Squish merge] Trace one drop: pointer up -> V.drop() -> next V.update -> event drop -> land -> merge (made.length === 1) -> your feedback -> event end -> your result.
- **Mandatory traces** (write each step: function, values): (1) one full autoplay battle or turn cycle through the new code, from start to the next turn or the end; (2) one enemy phase or enemy action. If my game has no autoplay, trace the same path from player input.
- Say how each caller listed in step 1 still works.
- Report which of my functions you changed for each element, and anything you could not do.
