// Basket hint for I-13 photo-mode: how to wire the module into an UNKNOWN game, by role.
// A pause-and-look layer: it never changes game state; the game returns from its step while photo.busy(). It turns itself off
// under ?auto=1 / ?t= / freeze=1, so it combines with any system and any other addon.
export default {
  stage: 'ui',
  does: 'One key (camera button on touch) stops the world and opens a photo screen: move and zoom the view (three.js: orbit, dolly, roll, lens), hide the HUD, frame (free, 1:1, 4:5, 16:9), look (warm, cool, mono, vignette), caption, save a PNG. Optional attract ride over the level after idle time on a waiting screen. Off under the game\'s test flags.',
  params: {
    key: 'create `params.key` (an e.code the game does not use)', button: 'create `params.button`', attractAfter: 'create `params.attractAfter`',
    zoomMax: 'create `params.zoomMax`', frame: 'create `params.frame`', look: 'create `params.look`', hud: 'create `params.hud`'
  },
  steps: [
    ['Once, after the canvas exists',
      '`photo = GameDNA_PhotoMode.create({canvas, view: {w: <logical width>, h: <logical height>}, title: \'<game name>\', uiRects: () => <every HUD box, logical px>, drawWorld: (ctx, view) => { <camera += view.x, view.y; draw the world only; restore the camera> }, drawHud: (ctx) => { <draw the HUD only> }, bounds: () => ({x: -camX, y: -camY, w: <level w>, h: <level h>}), canOpen: () => <true during play>, idleScreen: () => <true on title / pause>, params: {key: \'{{key}}\', button: \'{{button}}\', attractAfter: {{attractAfter}}, zoomMax: {{zoomMax}}, frame: \'{{frame}}\', look: \'{{look}}\', hud: \'{{hud}}\'}})`. `drawWorld` / `drawHud` / `bounds` are optional (frozen copy without them); three.js: `three: {camera, renderer, scene, target}` instead.'],
    ['First lines of the fixed step function (the loop, the ?t= replay and autoplay all call it)',
      '`photo.update(STEP_MS); if (photo.busy()) { <clear queued key taps>; return; }` so the world waits while the photo screen or the ride is on.'],
    ['Every render path, last (title, play, results, before each early return)', '`photo.draw()`.'],
    ['Anything on the frame clock (wall-time timers, tweens)', 'must not advance while `photo.busy()`.']
  ],
  gotchas: [
    'Pause opens together with photo mode, or the key does nothing -> the game already uses that key; pick a free `e.code`.',
    'The world keeps moving behind the photo screen -> the `busy()` return is missing in the step, or sits in the frame callback instead of the step.',
    'The HUD is in the picture with HUD off -> `drawWorld` calls the HUD drawing, or a HUD box is missing from `uiRects()`.',
    'HUD shown looks patched when the view is moved -> pass `drawHud` (the game draws its HUD fresh).',
    'HUD boxes land in the wrong place, the button sits on the HUD -> `view` is missing (canvas backing size differs from the logical size).',
    'Panning shows black beyond the screen -> `bounds()` is passed but `drawWorld` does not add `view.x` / `view.y` to the camera.',
    'A key pressed just before opening fires on closing -> clear the queued taps while `busy()`.',
    '`?auto=1` or stills changed -> `skip` was passed or the autopilot calls `open()`; leave the flags alone.',
    'three.js: the camera snaps back while orbiting -> the game writes its camera in the render path; that is fine (the module re-applies and renders), but do not gate `photo.draw()`.'
  ],
  checks: [
    'The photo key during play opens the photo screen; enemies, timers and animations stand still; the game\'s keys do nothing.',
    'Drag moves the view, wheel zooms; HUD off shows no HUD box; each frame and look changes the picture; Save downloads a PNG of the framed picture.',
    'Esc closes; play continues from the same state.',
    '`?auto=1` ends exactly as before, `?t=&freeze=1` stills identical; with `attractAfter` > 0 the ride starts only on a waiting screen and stops on the first input.'
  ],
  selfcheck: [
    'The photo key is in none of the game\'s key tables.',
    '`photo.update` then the `busy()` return are the first statements of the step; every caller of the step passes through them.',
    '`photo.draw()` is reached on every path through render.',
    '`drawWorld` calls no HUD function, changes no state and restores the camera.'
  ],
  offers: {
    'pause': { title: 'world gate', text: '`photo.busy()` is true while the photo screen or the attract ride is on; other modules that animate on their own clock should stand still then.' },
    'ui-rects': { title: 'camera button', text: '`photo.state().button` is the camera button (page px) or null; `photo.lastDrawn()` gives it in logical px.' }
  },
  wants: {
    'ui-rects': { title: 'HUD rects', text: 'Add the other element\'s on-screen boxes (minimap, toasts, boss bars, key hints, dashboard) to `uiRects()`: they are hidden with the HUD and the camera button stays off them.', check: 'With HUD off none of the other element\'s boxes is in the picture.' },
    'title-menu': { title: 'menu entry', text: 'With a pause or title menu: add a "Photo mode" row that calls `photo.open()`; return true from `idleScreen()` while the title is up.', check: 'The menu row opens the photo screen; the ride starts only on the title.' }
  }
};
