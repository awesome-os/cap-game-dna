# photo-mode.js (I-13 module, v1.3.0)

One plain script, no dependencies, no `import` / `export`, ASCII only. It defines one global, `GameDNA_PhotoMode`. Load it with `<script src>` before the game script, or paste it unchanged into its own `<script>` tag. It works with a 2D canvas game and with a three.js game (three.js is not loaded by the module; it only uses the camera, renderer and scene you pass).

What the player gets:

- **Photo mode.** One key (default `P`) or a small camera button on touch devices stops the world and opens a full-screen photo screen: the picture on top, a panel under it (on a short screen, such as a phone held sideways, the panel shrinks to two rows: tabs with Save and Close, then the chips of the open tab, so the picture keeps most of the screen). The picture is scaled so that the chosen frame fills the free area. Move and zoom the view (drag, wheel, pinch, arrows, `+` / `-`); in 3D orbit, move closer, roll and change the lens. Hide or show the HUD, choose a frame (Free, 1:1, 4:5, 16:9; shown as dark bars), a look (None, Warm, Cool, Mono, Vignette), write a one-line caption, save a PNG. Esc or the key again closes it and the game goes on from the same instant.
- **Attract ride** (off by default). After `attractAfter` seconds without input on a screen the game calls idle (title, pause), a slow camera ride over the level plays between two bars (the game's title and "Press any key" sit in the lower bar, never over the picture), until the first key, click or tap. That first input only stops the ride; the game does not get it.

Three sources for the picture, chosen by what you pass:

| you pass | source | what the player can do |
|---|---|---|
| `drawWorld(ctx, view)` | **world**: the module asks the game to draw the world again, without HUD, zoomed | sharp at any zoom; with `bounds()` the camera roams the whole level |
| nothing extra | **frozen**: the last frame is copied once and panned / zoomed | zoom 1x to `zoomMax`; the view slides and zooms just enough to keep every `uiRects()` box out of the frame. The picture is always HUD-free: the HUD is baked into the frame at one place and size, so there is no HUD switch (`hud: 'on'` is ignored) |
| `three: {camera, renderer, scene}` | **three**: a free camera on the game's own camera object | orbit, dolly, roll, field of view; on close the camera gets back the exact position, rotation, up, fov and zoom it had |

**The world really stops.** The module never touches game state. It tells the game when to wait: `busy()` is true while the photo mode or the ride is on, and the game returns from its fixed step. While open, every `keydown` is kept from the game (capture phase), pointer and touch input lands on the module's own overlay, and key releases still reach the game so no key sticks. The tap or click that closes the screen or stops the ride is also kept from the page: for 0.45 s afterwards the rest of that gesture (touchend, the click the browser makes from it) is swallowed, so it cannot press a button or the canvas under the finger.

**Skip flags.** With `?auto=1`, `?t=<ms>`, `freeze=1` or `?photo=0` in the URL the instance does nothing: no listeners, no overlay, no button, no ride; `open()` returns false. Autoplay and `?t=` stills see the old game. `?photo=1` forces it on; `skip: true / false` overrides both (demos only).

**Saving** needs no server: the picture is composed on a canvas, turned into a PNG blob and handed to the browser as a download (`<title>-photo-001.png`). The saved picture is exactly the frame, at least `saveWidth` px wide (1080 px for 1:1 and 4:5) whatever the size of the game canvas on the page: with the world source the game canvas is enlarged for the moment of the capture and the world drawn again (so `drawWorld` must read `canvas.width`, not a cached size), with three.js the renderer's pixel ratio is raised and put back; a frozen frame can only be enlarged. A pixel-art game (canvas 480 px wide or less, or CSS `image-rendering: pixelated`) is saved enlarged by a whole number to at least `saveWidth` px, with hard pixels. A canvas the browser calls tainted (images loaded from another origin or from `file://`) cannot be saved; the player sees "This page cannot save pictures".

## API

`GameDNA_PhotoMode.create(options)` returns an instance.

| option | meaning |
|---|---|
| `canvas` | **Required.** The game's canvas (2D), or the three.js renderer's canvas. |
| `view` | `{w, h}`: the size of one game frame **in the units `uiRects` and `drawWorld` use** (the logical size). Default: `canvas.width` / `canvas.height`. Pass it whenever the canvas backing size differs from the logical size (device-pixel scaling). |
| `title` | The game's name: file name of saved pictures, title on the attract ride. |
| `uiRects()` | Boxes `{x, y, w, h}` of the HUD in `view` units, **also for a three.js game**. List **every box the HUD can ever show** (also a boss bar that appears later): they are what "HUD hidden" keeps out, what "HUD shown" shows (only boxes that lie whole inside the frame; a box the frame would cut is left out), what the caption steps around, and what the camera button avoids (its corner is chosen once). |
| `drawWorld(ctx, view)` | 2D, optional. Draw the world only (no HUD, no windows), exactly as the game does at the start of a frame. `ctx` is the game canvas's own 2D context; the module has already set the transform (logical units, zoomed about the screen centre). `view = {x, y, zoom, w, h}`: **add `view.x`, `view.y` to your camera position** (both are 0 unless you pass `bounds`). Leave the transform as you found it (`save` / `restore`). |
| `drawHud(ctx)` | 2D with `drawWorld`, optional but **pass it whenever the HUD drawing is a function**. Draw the HUD only (logical units, transform already set, clipped to the HUD boxes). Used for "HUD shown": the HUD is drawn fresh over the moved, zoomed world. Without it the module cuts the HUD out of the frame photo mode opened on (a pixel counts as HUD when it differs from the world drawn alone): right for solid HUD art, but a see-through panel keeps the background it had. |
| `bounds()` | 2D with `drawWorld`, optional. The whole level as a rectangle on the current screen, in `view` units: for a camera at `(camX, camY)` that is `{x: -camX, y: -camY, w: levelW, h: levelH}`. With it the photo camera may leave the screen and roam the level; without it the view stays inside the current screen. |
| `three` | `{camera, renderer, scene}` plus optional `target` (a point `{x, y, z}` or a function returning one: the free camera orbits the point straight ahead of the game camera at that point's distance, so opening never turns the camera; default 8 units ahead, `distance` changes that), `minDistance` / `maxDistance` (how close and far the camera may go; default 0.35x and 2.5x of the opening distance), `render()` (your own render call when you use a composer), `hud` (a 2D canvas with your HUD, so "HUD" can show it in the picture), `minPitch` / `maxPitch` (radians above the horizon, default 0.03 / 1.45). |
| `rideBounds()` | 2D with `bounds`, optional. The part of the level the attract ride may show, same units as `bounds()` (default: all of it). Use it to keep the ground and the cast in the picture, e.g. only the lower half of a tall level. The ride's two bars cover a strip outside this rectangle when the camera is at its top or bottom. |
| `canOpen()` | Return false where photo mode makes no sense (title screen, game over). Default: always. |
| `idleScreen()` | Return true while a waiting screen is up (title, pause). The attract ride counts idle time only then. |
| `onOpen()`, `onClose()`, `onSave(photo)`, `onRide('start' \| 'stop')` | Optional callbacks. `photo = {canvas, w, h, name, blob, bytes, frame, look, hud, caption}`. |
| `params` | See below. |
| `skin`, `pixel`, `accent` | Look of the panel: with `skins/skin-api.js` loaded, `skin` (id or object) gives its window colour, text colour and accent, and a `pixel: true` skin gives square chips and a monospace face; `pixel: true` forces that, `accent: '#rrggbb'` sets the highlight colour. Without a skin the built-in dark panel is used. |
| `skip` | Force the skip flags on or off (see above). Leave it out in a game. |

| param | default | meaning |
|---|---|---|
| `key` | `'KeyP'` | `e.code` that opens and closes photo mode. **Must be a key the game does not use.** |
| `button` | `'auto'` | Camera button on the game canvas: `auto` (touch devices), `on`, `off`. |
| `corner` | `'auto'` | Button corner: `auto` (first of top-right, bottom-right, bottom-left, top-left that touches no `uiRects` box), or `tr` / `br` / `bl` / `tl`. |
| `attractAfter` | `0` | Seconds of idle on an `idleScreen()` before the ride starts. 0 = off. |
| `zoomMax` | `4` | Most zoom in 2D. |
| `frame` | `'free'` | Frame photo mode opens with: `free`, `1:1`, `4:5`, `16:9`. A frame with the game's own shape (16:9 on a 16:9 game) is the same as `free` and gets no chip. |
| `look` | `'none'` | Look it opens with: `none`, `warm`, `cool`, `mono`, `vignette`. |
| `hud` | `'off'` | HUD in the picture when it opens: `off` or `on`. |
| `caption` | `''` | Caption it opens with (48 characters at most). |
| `saveWidth` | `1280` | Least width of a saved pixel-art picture. |
| `download` | `true` | false: no download, only `onSave(photo)`. |

| method | |
|---|---|
| `update(dtMs)` | **First line of the fixed step**, every scene. Advances the module's clock (easing, ride path, idle timer). |
| `busy()` | True while photo mode or the ride is on: **return from the step** so nothing in the world moves. |
| `draw()` | **Last call of every render path.** Draws the button, or the photo screen / the ride on the overlay. No arguments. |
| `open()`, `close()`, `toggle()`, `isOpen()` | For a menu entry ("Photo mode"). Never call them from an autopilot. |
| `startRide()`, `stopRide()`, `riding()` | Start or stop the ride yourself. |
| `set({frame, look, hud, caption, zoom, x, y})` | Change settings (3D: `yaw`, `pitch`, `dist`, `roll`, `fov`). `x`, `y` = the view centre on the normal screen, in `view` units. |
| `capture()` | The picture as it would be saved now: `{canvas, w, h, frame, look, hud, caption}` (only while open or riding). |
| `save()` | `capture()` + PNG + download; returns the same object, with `name`, later `blob` and `bytes`. |
| `state()` | `{open, riding, busy, mode, skipped, frame, look, hud, caption, view, crop, cam, opens, closes, rides, saves, updatesOpen, button, layout, errors, warnings, ...}` for tests. |
| `param(key, value)`, `destroy()` | Change a param later; remove listeners and the overlay. |

Keys while open: arrows or WASD move (3D: orbit), `+` / `-` zoom, `F` frame, `L` look, `H` HUD, `C` caption (Enter ends typing), `R` reset, `Enter` save, `Esc` or the photo key close; 3D also `Q` / `E` roll and `[` / `]` lens.

## Integration (15 lines)

```js
const photo = GameDNA_PhotoMode.create({
  canvas: canvas, view: { w: VIEW_W, h: VIEW_H }, title: 'My Game',
  uiRects: () => [{ x: 8, y: 8, w: 180, h: 40 }],                     // every HUD box, logical px
  drawWorld: (ctx, view) => {                                         // optional: sharper, HUD-free, can roam
    const old = cam; cam = { x: old.x + view.x, y: old.y + view.y };
    try { drawWorldOnly(); } finally { cam = old; }                   // your world drawing, no HUD
  },
  bounds: () => ({ x: -cam.x, y: -cam.y, w: LEVEL_W, h: LEVEL_H }),   // optional, with drawWorld
  canOpen: () => scene === 'play',
  idleScreen: () => scene === 'title' || paused,
  params: { key: 'KeyP', attractAfter: 0 }
});
function step() { photo.update(STEP_MS); if (photo.busy()) { dropQueuedPresses(); return; } /* ...the game's step... */ }
function render() { /* ...world, HUD, windows... */ photo.draw(); }   // also before every early return
```

three.js: replace `drawWorld` / `bounds` with `three: { camera, renderer, scene, target: () => player.position }`. Call `photo.update` / `busy` at the top of the game's update and `photo.draw()` after `renderer.render(...)`.

## Keep the rest of the game working

- **Choose a free key.** If the game already uses `P` (pause is common), pick another `e.code` (`KeyC`, `KeyO`, `F2`). The module takes that key's `keydown` away from the game.
- **Every caller of the step.** The gate (`update`, then `if (busy()) return`) goes into the step function itself, so the loop, a `?t=` fast-forward and an autopilot all pass through it. Do not put it in the animation-frame callback only.
- **Queued input.** If the game collects key taps in a set or queue between steps, clear it while `busy()` (keys pressed just before opening would fire on closing).
- **Timers.** Anything that advances with real time (`performance.now()`, `Date.now()`, a `dt` taken from the frame clock) must not advance while `busy()`: read time only inside the step, or skip the accumulation while busy.
- **Every render path.** `photo.draw()` at the end of the render function and before each early `return` in it (title screen, game over). A missed path leaves the overlay stale.
- **`drawWorld` must not draw the HUD** or windows, and must not change game state (no timers, no particles spawned). It may run several times per frame while the view moves, and once on a larger canvas when a picture is saved. `drawHud` draws nothing but the HUD.
- **Canvas size.** If the canvas backing store is scaled (device pixels), pass `view` with the logical size the game draws in.
- **Test flags.** Never pass `skip`, never call `open()` or `startRide()` from autoplay. `?auto=1` must end exactly as before and `?t=&freeze=1` stills must be identical.
- **Other modules.** Create photo-mode after other key-listening modules are set up; give `uiRects` the boxes of other HUD elements (minimap, toasts) too. A pause-style module that also gates the step is fine: put `photo.update` first.

## Self-check without a browser

- The photo key is not in any of the game's key tables or `switch` cases.
- `photo.update(...)` is the first statement of the step and the `busy()` return follows directly; search for every call of the step function: none bypasses it.
- `photo.draw()` is reached on every path through the render function (count the `return`s).
- `view` is the logical size: the numbers in `uiRects()` are in the same units as the `fillRect` calls of the HUD.
- `drawWorld` adds `view.x` / `view.y` to the camera and restores the camera afterwards (`try` / `finally`), and calls no HUD function.
- `idleScreen()` is true only on waiting screens; `canOpen()` is false there.
- Walk it: press the key during play -> the step returns early every tick -> the world's counters stay the same -> Esc -> the next tick runs the game from the same state.
