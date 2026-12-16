# I-13 Photo mode & attract ride

## 1. What it is

A finishing layer for any canvas game. One key (default `P`; a camera button on touch devices) stops the world and opens a **photo screen**: the picture fills the top of the page, a panel sits under it. The player moves and zooms the view, hides the HUD, picks a frame and a look, writes a one-line caption and saves a PNG. Esc closes it and the game goes on from the same instant.

A second feature, off by default: an **attract ride**. After N idle seconds on a screen the game calls waiting (title, pause) a slow camera ride over the level plays with the game's title, until the first key, click or tap. That input only stops the ride.

One module, three picture sources:

- **world** (2D, the game passes `drawWorld(ctx, view)`): the game draws its world again without HUD at the chosen pan and zoom; sharp at every zoom, and with `bounds()` the camera leaves the screen and roams the whole level.
- **frozen** (2D, nothing passed): the last frame is copied once, then panned and zoomed. The view slides and zooms just enough that no `uiRects()` box is inside the frame; the picture is always HUD-free and no HUD switch is offered.
- **three** (the game passes `{camera, renderer, scene}`): a free camera on the game's own camera object (orbit, dolly, roll, field of view). On close the camera gets back the exact position, rotation, up vector, fov and zoom.

The world is really paused: the game returns from its fixed step while `busy()`, so nothing advances; every `keydown` is kept from the game while the screen is open; pointer and touch input lands on the module's overlay. The module never reads or writes game state.

Art direction of the panel: a quiet dark "darkroom" (near-black backdrop, slate panel, one amber accent for the chosen chip and the Save button, small caps group labels). It is meant to disappear next to the picture. With a skin, its window, text and accent colours and its pixel flag are used (square chips, monospace face); without one the built-in look is drawn. The demo's 2D scene is a painted dusk road (demo-kit backdrop and cast: a wayfarer on patrol, a mage and a wolf at a campfire, a herbalist, a wisp by the standing stones); the 3D scene is a code-built low-poly windmill islet with a sailing boat.

## 2. Default parameters

| key | default | meaning |
|---|---|---|
| `key` | `KeyP` | `e.code` that opens / closes photo mode; must be unused by the game |
| `button` | `auto` | camera button on the canvas: auto (touch devices), on, off |
| `attractAfter` | `0` | idle seconds on a waiting screen before the ride; 0 = off |
| `zoomMax` | `4` | most zoom in 2D (least is 1) |
| `frame` | `free` | frame it opens with: free, 1:1, 4:5, 16:9 |
| `look` | `none` | look it opens with: none, warm, cool, mono, vignette |
| `hud` | `off` | HUD in the picture when it opens |

Module-only params: `corner` (button corner, auto), `caption`, `saveWidth` (1280), `download` (true).

## 3. Variants

- **Photo key only**: defaults.
- **Arcade cabinet**: `attractAfter: 20` and `idleScreen: () => scene === 'title'`.
- **Square for sharing**: `frame: '1:1'`, `look: 'vignette'`.
- **Screenshot with HUD**: `hud: 'on'`.
- **Phone first**: `button: 'on'`.

## 4. Interface

Needs: the canvas; `view {w, h}` (logical frame size); `uiRects()`; `update(stepMs)` first in the step and a return while `busy()`; `draw()` last on every render path. Optional: `drawWorld(ctx, view)`, `bounds()`, `drawHud(ctx)`; or `three {camera, renderer, scene, target, render, hud}`; `canOpen()`, `idleScreen()`, callbacks.

Provides: `busy()`, `open / close / toggle`, `startRide / stopRide`, `set()`, `capture()`, `save()`, `state()`, `lastDrawn()`; skip flags `?auto=1`, `?t=`, `freeze=1`, `?photo=0`.

`drawWorld(ctx, view)`: `ctx` is the game canvas's own 2D context with the transform already set (logical units, zoom about the screen centre). `view = {x, y, zoom, w, h}`; the game adds `view.x`, `view.y` to its camera (0, 0 without `bounds`) and restores it.

## 5. Screen rules (exact numbers)

- The overlay is one fixed canvas over the whole viewport (z-index 2147483000), opaque while the photo screen or the ride is on, input-transparent otherwise.
- Top bar 46 px: camera icon, "PHOTO MODE", key hints (dropped when they do not fit), Close chip at the right.
- Short screens (width >= 560 px and height < 520 px: a phone held sideways, a small window): when it leaves the picture more room, the panel becomes two rows of 40 px chips with no top bar: tabs Frame, Look, Show, Zoom (3D: Camera) with Save and Close at the right, then the chips of the open tab and its values. The picture then gets at least 55 % of the width and 60 % of the height (checked at 568x320, 640x360, 667x375, 640x480, 560x480, 844x390).
- Panel at the bottom: groups FRAME, LOOK, SHOW (HUD, Caption, Edit), ZOOM with its value (2D) or ROLL / LENS / ZOOM with their values (3D), then Save photo at the right end. Minus is always left of plus; a held minus / plus repeats after 0.38 s every 0.11 s; a button at its limit is dimmed. Chips are 32 px tall with a mouse and 40 px (at least 44 px wide) on touch or under 520 px width; 6 px between chips, 16 px between groups, rows wrap, a group wider than the screen wraps chip by chip. No chip leaves the screen from 320 px to 1920 px width.
- The picture keeps the game's aspect and is scaled so that the frame fills the free area between the bars (12 px margins); with a narrow frame on a narrow screen the dimmed rest of the view runs off the sides. The frame never touches a bar. A frame of the game's own shape gets no chip (it equals Free).
- The frame is a centred crop of the picture; outside it the picture is darkened by 82 % and a 1 px white line marks the crop. Looks, HUD and caption apply inside the frame only. The saved PNG is exactly the frame, at least 1280 px wide (1:1 and 4:5: 1080 px) whatever the canvas size on the page.
- HUD shown: only HUD boxes that lie whole inside the frame appear; a box the frame would cut is left out. With `drawHud` the HUD is drawn fresh over the moved world; without it the HUD is cut out of the opening frame.
- 2D zoom 1 to `zoomMax`; the visible rectangle never leaves the screen (or `bounds()`); view changes ease with an 85 ms time constant inside `update()`.
- Frozen source: the frame never overlaps a `uiRects()` box (slide first, then zoom in steps of 6 %). Only when no such view exists up to `zoomMax` are the boxes smeared with the strip beside them (`state().leak`).
- 3D: opening does not turn or move the camera (it orbits the point straight ahead); pitch 0.03 to 1.45 rad above the horizon, distance 0.35x to 2.5x of the opening distance (or `minDistance` / `maxDistance`), roll +-0.6 rad, lens 20 to 90 degrees.
- Caption: bottom left of the frame, height 5 % of the frame height (at least 11 px), white with a soft shadow on a dark fade, shrunk to fit, 48 characters at most; with the HUD shown it steps above any HUD box it would touch. While typing, an amber caret stands at the insertion point and a hint pill says how to finish.
- Camera button: 34 to 46 px (7.5 % of the canvas width; at least 44 px on touch), 8 px from the corner; the corner is chosen once (top-right, bottom-right, bottom-left, top-left: the first that touches no `uiRects()` box) and never changes during play.
- The tap or click that closes the screen or stops the ride never reaches the page under the finger: for 0.45 s after closing, the rest of that gesture (touchend, the click made from it) is kept from the game.
- For 1.5 s after a caption is typed the photo key does not close the screen (it is a letter; Esc and Close still do).
- HUD on with a frame that cuts every HUD box: a toast says "The HUD does not fit this frame".
- Save: white flash over the frame fading in 220 ms, a toast "Saved <name>" for 1.8 s. Pixel-art canvases are saved enlarged by a whole number to at least 1280 px, unsmoothed.
- Ride: fades in over 0.9 s, bars of 8.5 % top and bottom; the title (left) and "Press any key" (touch: "Tap to play", pulsing, right) sit inside the lower bar, nothing is printed over the picture; the 2D path stays inside `rideBounds()` so nobody in the picture is cut by a bar (figures still enter and leave at the sides as the camera pans) (default `bounds()`), at most 3 logical px per step; 3D orbit 0.11 rad/s.

## 6. Common mistakes (symptom -> fix)

- The pause menu opens with photo mode, or nothing happens -> the game already uses the key; choose a free `e.code`.
- The world keeps moving behind the photo screen -> the `busy()` return is missing in the step or sits in the frame callback only.
- Timers jump after closing -> something reads wall-clock time; advance it only inside the step.
- HUD in the picture with HUD off -> `drawWorld` draws the HUD, or a box is missing from `uiRects()`.
- HUD shown, but a see-through panel shows the old background when the view is moved -> pass `drawHud`.
- The saved picture is small or blurred -> `drawWorld` uses a cached canvas size; read `canvas.width` each time.
- HUD boxes or the camera button in the wrong place -> pass `view` (logical size) when the canvas is scaled by device pixels.
- Black areas when panning -> `bounds()` given but `view.x` / `view.y` not added to the camera.
- A press from before opening fires on closing -> clear queued taps while `busy()`.
- Stale photo screen on the title or game-over screen -> an early `return` in render skips `photo.draw()`.
- `?auto=1` ends differently, stills changed -> `skip` passed, or `open()` / `startRide()` called from the autopilot.
- three.js: the picture does not show post-processing -> pass `three.render` (your composer's render call).
- "This page cannot save pictures" -> the canvas is tainted (art loaded from another origin or from `file://`); serve the game over http or inline the art.
- The ride shows sky or cuts the cast at the knees -> pass `rideBounds()` with the part of the level worth showing.
- No HUD chip -> the frozen source cannot show the HUD; pass `drawWorld` (and `drawHud`).
- The ride starts in the middle of play -> `idleScreen()` returns true during play; return true only on waiting screens.

## 7. Acceptance moments

Demo tour (`?t=<ms>&freeze=1`, add `&tab=3d` for the three.js scene; `checks/moments.json` lists each with the state that must hold, `checks/demo-check.py` verifies them):

| t | what must be visible |
|---|---|
| 1500 | the game before: HUD on, the hero walking |
| 3600 | photo screen open, zoomed in on the campfire, no HUD in the picture (3D: the camera behind the mill) |
| 5000 | the 1:1 frame as dark bars left and right |
| 6400 | warm look inside the frame (3D: rolled horizon, long lens) |
| 7900 | 4:5 frame, black and white, the view moved to the old tree |
| 9400 | whole view, vignette, the caption; 2D shows the far end of the level the game camera never reaches |
| 10300 | "Saved ..." toast; the picture is listed under Saved photos |
| 11800 | HUD switched back on in a zoomed view: panels drawn fresh, caption still clear of them |
| 13000 | closed: the game exactly where it stopped |
| 17000 | the attract ride with title and "Press any key" |

Checks (each with mutants that must fail): `node checks/core.mjs [--mutants]` (view limits, HUD keep-out, frame crops, panel layout 320-1920 px, ride path); `checks/demo-check.py [--mutants]` (world stopped and same state after closing in all three sources, the 3D camera not turned on opening and restored on closing, the game's own key kept out, HUD pixels out of / in the saved picture, HUD shown in a zoomed view with and without `drawHud`, caption clear of the HUD, PNG saved per frame, saved size on a 390 px phone, skip flags, attract rules, freeze equals live, layout at 390 / 1280 / 320 and six short screens with the least picture area, frozen frame never showing the HUD, the 2D ride never cutting anyone with a bar, the closing tap not clicking through on touch, camera button off the HUD on both tabs, touch taps, 3D boat facing); `checks/host-run.py RUN` (the same rules on a game that integrated the module).
