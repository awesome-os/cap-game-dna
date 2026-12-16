# P-07 Squish merge

## What it is

A one-screen mini-game about soft bodies. The player aims a dropper over a hanging glass bell and drops soft, glowing
creatures. Two of the same kind that touch merge into the next, bigger kind at the place they touched. The creatures
are really soft: they squash where they land, bulge sideways under weight, wobble, and settle into the gaps of the
pile. The round ends when the pile stays above the tide line (or when the round clock runs out).

The soft body is the core of the element and ships as a module (`GameDNA_SquishMerge`), with a complete starter game
("Glimmer Bell") built on it. Each creature is a closed ring of points. A fixed 120 Hz step moves the points and then
solves position constraints: a pull to the rotated rest shape, rim edge lengths (distance), rim smoothness (bend), the
enclosed area (pressure), contacts between rings, and the vessel. The vessel is a convex bowl stored as half-planes, so
nothing can tunnel through it at any speed. The step is deterministic and independent of the frame rate: the same seed
and inputs give the same state hash at 30, 60 and 120 fps, and (because the simulation uses only plain arithmetic and
square roots, never the engine's sine or cosine) in node and in every browser.

Three softness settings change how it plays, not only how it looks: **firm** creatures stay round, bounce and roll off
each other; **soft** ones squash and wedge into gaps; **runny** ones slump flat and ooze into every corner, so the
pile sits lower but nothing rolls. One limited action, **stir** (twice per round), swirls and lifts the pile.

**Art direction (original).** Lantern-lit deep water. A glass bell with a riveted brass hoop hangs on chains in dark
teal water with light shafts, kelp and drifting motes. The creatures are invented deep-water glowlings: jelly bodies
with a soft inner light, a dark rim in their own hue, two glossy eyes and one mark per kind. Nine kinds: Pip (a tuft), Dewlet
(a lure), Budkin (freckles), Puffnub (nubs), Glowpot (a glowing belly), Frillow (a frill), Starmop (star marks and
fins), Moonbel (rings and tendrils), Deep King (a crown of lures). Brass plaques for the HUD. Everything is drawn in
code; there are no image files. It uses no fruit, no jar or box, and no bright pastel field.

## Default parameters

| key | default | range | meaning |
|---|---|---|---|
| softness | soft | firm / soft / runny | the preset: shape hold, pressure, edge, bend, grip, damping |
| roundSec | 80 | 0-180 | the tide clock; 0 = no clock, only the tide line ends a round |
| overSec | 2.2 | 1-5 | seconds the pile may stay above the tide line |
| stirs | 2 | 0-5 | stirs per round |
| cooldown | 0.5 | 0.25-1.2 | seconds between drops |
| bagTiers | 5 | 2-6 | how many of the smallest kinds the dropper gives |

Softness presets (per solver iteration): firm `shape 0.42, pressure 0.60, edge 0.80, bend 0.50, friction 0.30, damp
0.994`; soft `0.12, 0.60, 0.60, 0.35, 0.45, 0.990`; runny `0.014, 0.55, 0.45, 0.12, 0.12, 0.985`. Physics constants:
step 1 / 120 s, 3 solver iterations, gravity 1500 px/s2, speed cap 3.6 px per step, contact skin 4 px, ring size
`clamp(round(2 pi r / 7.5), 12, 28)` points, mass `r^1.5`, spine 0.45 r (Pip 0.62, Dewlet 0.58, Budkin 0.52: the
small kinds are squashed but never slivers).

## Variants

- **Soft (default)**: the balanced game.
- **Firm and bouncy**: rolling and bouncing matter; piles are loose and tall.
- **Runny**: creatures flow into gaps; the pile is dense and low.
- **Endless**: `roundSec: 0`; only the tide line ends a round.
- **Quick round**: `roundSec: 45, cooldown: 0.4`.
- The soft body alone: create with `auto: false`, `roundSec: 0`, a huge `overSec`, and use `spawn(defId, x, y)` and
  `poke(...)`: a pile of jelly without the merge game.

## Interface (needs, provides)

Needs: a loop that calls `update(dtMs)` every frame (and in every fast-forward); a canvas area (the world is 360 x 640
px at any scale); an aim position, a drop and a stir from the host's input; a place to go on `end`.

Provides: `create(options)` -> `update`, `aim`, `drop`, `stir`, `setSoftness`, `setAuto`, `state`, `bodies`,
`anchor`, `neighbours`, `pop`, `spawn`, `drawWorld`, `hash`; events `start`, `hold`, `drop`, `land`, `merge`, `pop`,
`stir`, `warn`, `softness`, `end`; statics `drawBackdrop`, `drawCreature`, `checkContent`, `selfTest`, `pacingTest`.
Content as data: tiers (`id, name, r, soft, score, drop, color, deep, glow, look`), specials (with `onLand`), the
vessel (`wall`, `line`, `dropY`), softness presets. Full API: `module/README.md`; starter extension points:
`starter/README.md`.

## Screen rules (exact numbers)

- World 360 x 640 px; the starter's field is 360 x 700 (a 52 px strip below for the Stir button and the ladder of
  kinds). The field is scaled as a whole, `s = min(w / 360, h / 700)`; on a 390 px phone `s` is 1.08, so HUD text is
  at CSS size (labels 10-11 px, numbers 18 px, card text 12.5 px or more).
- The bell: inner wall from (40, 96) down a half-ellipse (centre (180, 420), 150 x 186) to (320, 96). Tide line at
  y = 228 (dashed, 2 px, brass markers on both walls). Dropper rail at y = 52, the held creature's centre at y = 158.
- A creature is drawn 2 px outside its ring (half the 4 px contact skin), so neighbours touch with no gap and no
  overlap; big kinds are drawn first, so a small creature is never hidden behind a big one. Parts outside a body (lures, fins,
  frills, tendrils, crown) are drawn in a first pass under every body and everything inside the bell is clipped to
  the glass: nothing pokes through the wall and no frill lies on a neighbour.
- Faces: eyes 0.3 r either side, 0.09-0.13 r tall; a blink of 9 frames every 400; wide eyes and a round mouth while
  falling, when squashed by more than 16 % of its area, or when above a red tide line; happy closed eyes for 0.6 s
  after it is made by a merge.
- Merge: the two merging creatures shrink into the contact point over 0.15 s (drawn under the new one); the new
  creature starts at 0.3-0.62 of its size (as much as the free room there allows) and swells at the same rate, so
  neighbours are eased aside; a ring from 0.9 r to 2.2 r and ten sparkles over 0.45 s (one ring per place); one `+points` text (15-25 px, 4 px dark outline) that rides just above the new creature and lasts 0.95 s. Pops
  closer than 150 x 100 px while one is still showing join into one text: two texts never overlap.
- Warning: when a landed creature has been above the line for 0.25 s the line turns red (3 px) and pulses, the zone
  above it is tinted, and the starter's clock plaque becomes a "SPILLING!" meter; the round ends at 2.2 s.
- The guide: dots from the held creature down to a dashed circle where it will land.
- Nothing jumps: the dropper glides, the next creature slides down its tether in 0.22 s, cards ease in over 14 frames.
- The same seed gives the same round at any window size (the simulation never reads the layout).

## Common mistakes (symptom -> fix)

- The pile visibly trembles -> you stepped with a variable dt or changed the constants per frame: call
  `update(dtMs)` and let the module take its own 1 / 120 s steps.
- Stills differ from play -> something advanced the round outside `update` (a wall clock, a skipped fast-forward).
- Creatures explode or shrink to nothing with your own softness -> keep `pressure` in (0, 0.9], `shape` in (0, 0.6];
  run `checkContent`.
- A creature slips through your own vessel -> the wall is not convex; `checkContent` says which point.
- Two of a kind sit side by side without merging -> the round is over (`phase: 'over'`), or one is a special.
- A new top tier never appears -> play rarely reaches the top: insert it lower (`addTier(def, {after})`) or give it a
  `drop` weight with `always: true`.
- Score pops on top of your own numbers -> `drawWorld(..., {pops: false})` (starter: `GAME.flags.builtinPops = false`).
- Different result on a phone -> you fed pointer px as world px: divide by the scale, subtract the area's origin.

## Acceptance moments

Starter `starter/index.html`, autoplay, seed 7 (`checks/state.json` has the same list with tests):

1. `?t=600&freeze=1`: the title card over an attract round; softness chips, Play.
2. `?t=9000&freeze=1`: early pile; a creature hangs from the dropper, the guide dots reach the pile.
3. `?t=56520&freeze=1`: a chain of merges ends in the first Deep King: the two Moonbels shrink into it, the ring, sparkles
   and a `+points` pop; the new creature has happy eyes.
4. `?t=30000&freeze=1&soft=runny`: the same game, runny: slumped creatures filling the bowl's curve.
5. `?t=30000&freeze=1&soft=firm`: firm: round creatures, gaps between them.
6. `?t=79300&freeze=1`: the tide line red, the SPILLING meter filling, wide-eyed creatures above the line.
7. `?t=82400&freeze=1`: the result card ("Spilled over!", score, biggest kind, softness chips, Play again).

Demo `demo/index.html`: `?t=20000&freeze=1&points=1` (the rings shown), `?t=20000&freeze=1&soft=runny`.
