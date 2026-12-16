# Add a special body and a new kind to the Glimmer Bell starter

`index.html` is a complete squish-merge mini-game (soft creatures dropped into a glass bell; two of a kind that touch
merge into the next kind); build on it. `index.README.md` documents its extension points (read "Extension points", item 9
"Content"; ignore its worked example, make your own); `squish-merge.README.md` documents the module inside `index.html`:
the soft body, the events and the content format ("Content is data"). `squish-merge.js` is a reference copy of that
module (already inline in `index.html`: do not load or edit it) and `physics.mjs` is the headless checker, so you can
prove your content in node.

Add, through the documented extension points only (do not edit the module or the game script above the ADDONS SLOT):

1. **One special body** with an id, a name and a look of your own (its own colours and `marks`, so a player can tell
   it from the nine kinds at a glance): it is dropped now and then like the others, it never merges, and **when it
   lands it pops its neighbours** (the creatures touching it or within a few pixels) and then itself. Give the popped
   creatures a few points each.
2. **One new kind (tier)** with an id, a name and a look of your own, placed in the chain where rounds really reach
   it (for example between two of the first five kinds), with a radius and a score between its neighbours'. Two of
   the kind below it must now merge into yours, and two of yours into the kind above.

Keep `?auto=1` (the computer still plays a round to its result card within 30-90 s, with your kind and your special
in it), `?t=&freeze=1`, `?soft=`, `?seed=`, aiming and dropping by mouse, touch and keys, Stir, the chips.

Every new name is original (no real game, character, place or brand names; no fruit).

## Rules

1. **Extension points only:** register both in the ADDONS SLOT `<script>` of `index.html` with `GAME.addTier(def, {after})`
   and `GAME.addSpecial(def)`. Outside the ADDONS SLOT the file is unchanged.
2. **Data, not hacks:** the kind is plain data in the README's format; the special's `onLand(api, me)` only uses the
   round's API (`api.neighbours(me.id, margin)`, `api.pop(id)`, `api.addScore(n)`); `marks(ctx, r, frame)` only draws.
   No `Math.random`, wall clock or DOM in either.
3. **Fair:** the round still ends by itself and the autoplayer still reaches the fifth kind or beyond.
4. **Keep everything working:** `?auto=1`, `?t=<ms>&freeze=1`, `?soft=`, `?seed=`, the keys (arrows / A D, Space / Down
   / Z / Enter, C, K, R, Esc / X, P), mouse and touch.

## Checks

- `?auto=1` still plays a round to the result card with no console errors; your kind appears in the pile and in the
  ladder strip (ten kinds); your special falls now and then and creatures next to its landing spot pop.
- `?t=<ms>&freeze=1` at a moment of your choosing shows your kind in the bell, readable at a glance; another shows
  your special.
- `GAME.check()` in the console gives `ok: true`.
- In node: `node physics.mjs index.html --seeds 6` exits 0 (no creature leaves the bell, the merge rule holds with
  ten kinds, rounds end in 30-90 s) and lists your ids under `newTiers` / `newSpecials` and in `seen`.

## Self-check without a browser

- `node --check` your ADDONS SLOT script (copy it to a temp .js). Diff `index.html` against the original: only the
  ADDONS SLOT changed.
- Run the node check above and paste its `rounds` line and `seen`.
- Walk the chain by hand: which kind now merges into yours, what two of yours make; radius and score grow along
  the whole chain.
- Walk one landing of your special: `land` -> `onLand` -> which creatures `neighbours` returns -> `pop` for each
  -> the special pops itself.
- Say how a player can see each feature (colours, marks, when it shows up).
