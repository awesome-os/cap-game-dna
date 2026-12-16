# Add a photo mode and an attract ride to my game

Defaults (change before pasting):
`{{key}}` = KeyP · `{{button}}` = auto · `{{attractAfter}}` = 0 · `{{zoomMax}}` = 4 · `{{frame}}` = free · `{{look}}` = none · `{{hud}}` = off

---

You are given `photo-mode.js` (finished module, global `GameDNA_PhotoMode`) and its `README.md`. **Include the module verbatim** (`<script src>` before my game script, or pasted unchanged). Read its API first.

Player gets: one key (camera button on touch) that stops the world and opens a photo screen: move and zoom the view, hide the HUD, pick a frame and a look, caption, save a PNG. Optional attract ride after idle time on a waiting screen.

Add code only; never delete or rename my code.

**First, map my game**: every key; the fixed step and all its callers (loop, `?t=` fast-forward, autopilot); the render function and each early `return`; where world and HUD are drawn; the camera variables; logical frame size versus `canvas.width`; the waiting screens (title, pause).

**Integration points**

1. **Key.** If my game uses `{{key}}`, choose a free `e.code` and say which.
2. **Create one instance** after the canvas exists:
```js
const photo = GameDNA_PhotoMode.create({
  canvas, view: { w: <logical width>, h: <logical height> }, title: '<my game name>',
  uiRects: () => [<every HUD box {x, y, w, h}, logical px, also ones shown only sometimes>],
  drawWorld: (ctx, view) => { <shift my camera by view.x, view.y; draw the world only, no HUD; put the camera back> },
  drawHud: (ctx) => { <draw my HUD only> },
  bounds: () => ({ x: -<camX>, y: -<camY>, w: <level width>, h: <level height> }),
  canOpen: () => <true only during play>,
  idleScreen: () => <true on the title or pause screen>,
  params: { key: '{{key}}', button: '{{button}}', attractAfter: {{attractAfter}}, zoomMax: {{zoomMax}}, frame: '{{frame}}', look: '{{look}}', hud: '{{hud}}' }
});
```
`drawWorld`, `drawHud`, `bounds` are optional (without them: a frozen copy of the last frame, HUD boxes kept out); pass them when my world and HUD drawing can be called as functions. three.js: pass `three: { camera, renderer, scene, target: () => <what to orbit> }` instead.
3. **Step**: first lines of the fixed step function: `photo.update(STEP_MS); if (photo.busy()) { <clear queued key taps>; return; }`.
4. **Render**: `photo.draw()` last in the render function and before every early `return`.
5. **Timers**: nothing on the frame clock advances while `photo.busy()`.

**Keep every caller working.** Do not change my key listeners. Under `?auto=1`, `?t=<ms>` and `freeze=1` the module turns itself off: autoplay must end as before, stills stay identical; never pass `skip`, never call `open()` or `startRide()` from the autopilot.

**Self-check without a browser**
- The photo key is in none of my key tables.
- Every call of the step passes the `update` / `busy()` gate.
- `photo.draw()` runs on every render path.
- `uiRects()` and `view` use the units of my HUD drawing.
- `drawWorld` draws no HUD, changes no state, restores the camera.

**Acceptance checks**
1. The key opens the photo screen during play; enemies, timers and animations stand still; my game's keys do nothing while open.
2. Drag moves the view, the wheel zooms; HUD off: no HUD in the picture; HUD on shows it.
3. Each frame and look changes the picture; Save downloads a PNG of exactly the framed picture.
4. Esc closes it; play continues from the same state.
5. With `attractAfter` > 0 the ride starts only on a waiting screen after that idle time and stops on the first input.
6. `?auto=1` and `?t=&freeze=1` behave as before; no console errors.
