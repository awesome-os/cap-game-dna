# Sky dome and time of day for a three.js game

Defaults: start at = {{preset}} (noon), seconds per day = {{dayLength}} (180; 0 = the clock stands still), cloud cover = {{clouds}} (0.45), stars = {{stars}} (1).

Give my three.js game a living sky and a clock: sun, moon, stars and drifting clouds, with the game's own light, ambient light and fog following the hour. Do not change its rules, models, materials or timing.

## Use the module, do not rewrite it

The folder has `sky-dome-3d.js` (global `GameDNA_SkyDome3D`) and its README. Load it with `<script src>` right after `three.min.js`, unchanged.

## Integration points

1. Where the scene, its lights and fog exist, before the first frame is drawn (so `?t=` stills and autoplay have the sky):

```js
const sky = GameDNA_SkyDome3D.create({ scene, camera, renderer,
  sun: <the directional light that casts the shadows>,
  ambient: [<hemisphere / ambient / fill lights>],
  hide: () => [<the game's own sky dome, sun glow sprite, cloud props>],
  preset: '{{preset}}', dayLength: {{dayLength}}, clouds: {{clouds}}, stars: {{stars}} });
```

   Leave `sun` / `ambient` out only if you cannot reach the lights (the module then finds them). Keep the game's lights, fog and materials: the module only writes direction, colour and strength.
2. The old sky. Find what the game draws as sky (dome or box mesh, sun sprite, cloud meshes, a background texture) and return those objects from `hide`. It is re-read on every update, so skies rebuilt per level are covered; expose them from their builder if they are local variables. Do not delete them.
3. The clock. Where game time advances (the fixed step, also in fast-forward and autoplay): `sky.update(stepMs)`. Right before EVERY `renderer.render` of the scene (play, pause, title, end, frozen stills): `sky.update(0)`. A game without a fixed step calls `sky.update(dtMs)` once per frame before render, with 0 while paused.
4. The sun direction. The module re-aims the light when the scene renders and keeps its target and distance, so code that moves the light with the player (shadow box) stays. Anything else that used a fixed sun direction (flare, fake shadows) reads `sky.lightDirection()`.
5. Lamps (optional): `sky.night()` is 0 by day and 1 at night; use it for lamp strength or lit windows.

## Rules

- Unlit (Basic) materials and point lights are untouched; that is expected. Fogged mesh materials get a small fog patch so far objects fade into the sky behind them (opt out: `material.userData.skyFog = false`).
- Keep every caller working: autoplay, restart, level rebuilds, URL parameters, shortcuts, camera controls, HUD.
- The game must stay readable at night: if not, raise `ambientNight` (0.55); do not edit materials.
- If WebGL or three.js is missing, keep the game's existing fallback.

## Self-check without a browser

- `GameDNA_SkyDome3D.create` appears once per scene, after the lights and fog are made.
- `sky.update(` is called from the step with the step time and right before every `renderer.render` with 0.
- Every old sky object is returned by `hide`; nothing was deleted or renamed.
- No sky shader, light colour or fog colour code of your own.

## Acceptance checks

- No console errors; `?auto=1` plays to the same end as before; `?t=<ms>&freeze=1` shows the sky.
- The old sky is gone; sun or moon, clouds and (at night) stars show; far objects fade into the horizon colour.
- With a running day the shadows turn with the sun and nothing jumps in brightness.
- `sky.state()` shows `errors` 0, `drives.sun` true, `lightAngleDeg` below 1 and `fog` equal to `horizon`.
- CHANGES.md lists where `create` and `update` were added and which objects are hidden.
