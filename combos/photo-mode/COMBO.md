# Add photo mode & attract ride to my game

Add the game element below to MY existing game, which you have not seen. It is a finished module file given with this prompt:

- `photo-mode.js` (one global, `GameDNA_PhotoMode`), API reference `photo-mode.README.md`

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
3. **Integrate one element at a time** (foundations, systems, UI, effects): (1) Photo mode & attract ride [ui].
4. **After each element, check the game still runs:** `node --check` each touched script (inline: copy to a temp .js), reload if you have a browser, run its self-check. Then the next.
5. Then the cross-element wiring and the merged checks.

## Prerequisites my game must already have

- **Photo mode & attract ride:** the game's canvas and the logical frame size (view); a fixed 60 Hz update step; uiRects(): every HUD box in logical px; a camera offset (optional); optional canOpen(), idleScreen() (waiting screens for the attract ride).

## Element 1: Photo mode & attract ride (`photo-mode.js`, `GameDNA_PhotoMode`)

One key (camera button on touch) stops the world and opens a photo screen: move and zoom the view (three.js: orbit, dolly, roll, lens), hide the HUD, frame (free, 1:1, 4:5, 16:9), look (warm, cool, mono, vignette), caption, save a PNG. Optional attract ride over the level after idle time on a waiting screen. Off under the game's test flags.

**Parameters chosen:** `button` = auto, `attractAfter` = 0, `zoomMax` = 4, `frame` = free, `look` = none, `hud` = off.

**Where it goes** (by role; find these places in my game):

1. *Once, after the canvas exists:* `photo = GameDNA_PhotoMode.create({canvas, view: {w: <logical width>, h: <logical height>}, title: '<game name>', uiRects: () => <every HUD box, logical px>, drawWorld: (ctx, view) => { <camera += view.x, view.y; draw the world only; restore the camera> }, drawHud: (ctx) => { <draw the HUD only> }, bounds: () => ({x: -camX, y: -camY, w: <level w>, h: <level h>}), canOpen: () => <true during play>, idleScreen: () => <true on title / pause>, params: {key: 'KeyP', button: 'auto', attractAfter: 0, zoomMax: 4, frame: 'free', look: 'none', hud: 'off'}})`. `drawWorld` / `drawHud` / `bounds` are optional (frozen copy without them); three.js: `three: {camera, renderer, scene, target}` instead.
2. *First lines of the fixed step function (the loop, the ?t= replay and autoplay all call it):* `photo.update(STEP_MS); if (photo.busy()) { <clear queued key taps>; return; }` so the world waits while the photo screen or the ride is on.
3. *Every render path, last (title, play, results, before each early return):* `photo.draw()`.
4. *Anything on the frame clock (wall-time timers, tweens):* must not advance while `photo.busy()`.

**Common mistakes** (symptom -> fix):

- Pause opens together with photo mode, or the key does nothing -> the game already uses that key; pick a free `e.code`.
- The world keeps moving behind the photo screen -> the `busy()` return is missing in the step, or sits in the frame callback instead of the step.
- The HUD is in the picture with HUD off -> `drawWorld` calls the HUD drawing, or a HUD box is missing from `uiRects()`.
- HUD shown looks patched when the view is moved -> pass `drawHud` (the game draws its HUD fresh).
- HUD boxes land in the wrong place, the button sits on the HUD -> `view` is missing (canvas backing size differs from the logical size).
- Panning shows black beyond the screen -> `bounds()` is passed but `drawWorld` does not add `view.x` / `view.y` to the camera.
- A key pressed just before opening fires on closing -> clear the queued taps while `busy()`.
- `?auto=1` or stills changed -> `skip` was passed or the autopilot calls `open()`; leave the flags alone.
- three.js: the camera snaps back while orbiting -> the game writes its camera in the render path; that is fine (the module re-applies and renders), but do not gate `photo.draw()`.

## Merged acceptance checks (screenshot if you can; otherwise describe the trace)

- [Photo mode & attract ride] The photo key during play opens the photo screen; enemies, timers and animations stand still; the game's keys do nothing.
- [Photo mode & attract ride] Drag moves the view, wheel zooms; HUD off shows no HUD box; each frame and look changes the picture; Save downloads a PNG of the framed picture.
- [Photo mode & attract ride] Esc closes; play continues from the same state.
- [Photo mode & attract ride] `?auto=1` ends exactly as before, `?t=&freeze=1` stills identical; with `attractAfter` > 0 the ride starts only on a waiting screen and stops on the first input.
- [combined] My game's autoplay (if any) still finishes a whole game; a full battle or turn cycle and a restart run with no console errors; at 500 px wide, no horizontal scroll.

## Self-check without a browser (report each)

- Each module file is byte-identical to the one given: `photo-mode.js` sha256 `6c873407a98b03de...` (`shasum -a 256`).
- No function removed or renamed (compare name lists before/after).
- Every identifier you call exists where called; each instance exists before first use.
- [Photo mode & attract ride] The photo key is in none of the game's key tables.
- [Photo mode & attract ride] `photo.update` then the `busy()` return are the first statements of the step; every caller of the step passes through them.
- [Photo mode & attract ride] `photo.draw()` is reached on every path through render.
- [Photo mode & attract ride] `drawWorld` calls no HUD function, changes no state and restores the camera.
- **Mandatory traces** (write each step: function, values): (1) one full autoplay battle or turn cycle through the new code, from start to the next turn or the end; (2) one enemy phase or enemy action. If my game has no autoplay, trace the same path from player input.
- Say how each caller listed in step 1 still works.
- Report which of my functions you changed for each element, and anything you could not do.
