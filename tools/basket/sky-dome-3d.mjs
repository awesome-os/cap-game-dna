// Basket hint for N-11 sky-dome-3d: give an existing three.js game a sky and a clock with one module call, and let the
// game's own light, ambient light and fog follow the hour. Needs three.js 0.149.0 (window.THREE). View only: no rules change.
export default {
  stage: 'look',
  does: 'A gradient sky dome with ground haze, a sun with glow, a moon, stars at night and one layer of soft drifting clouds lit from the sun side, drawn in code behind the scene. Presets dawn / noon / dusk / night and setTime(hours) blend by travelling along the day. The game\'s directional light (direction, colour, strength), hemisphere / ambient lights, fog colour and clear colour follow the sky; the game\'s own values are the noon reference and remove() restores them.',
  params: { preset: 'create `preset`', dayLength: 'create `dayLength`', clouds: 'create `clouds`', stars: 'create `stars`' },
  steps: [
    ['Where the scene, its lights and fog are made (before the first frame, the boot, the `?t=` fast-forward)',
      'Load `three.min.js`, then `sky-dome-3d.js` verbatim. `const sky = GameDNA_SkyDome3D.create({ scene, camera, renderer, sun: <shadow-casting directional light>, ambient: [<hemisphere / ambient / fill lights>], hide: () => [<the game\'s own sky dome, sun sprite, cloud props>], preset: \'{{preset}}\', dayLength: {{dayLength}}, clouds: {{clouds}}, stars: {{stars}} })`. Lights that cannot be reached: leave `sun` / `ambient` out, the module finds them.'],
    ['The fixed step (also fast-forward and autoplay): where game time advances',
      '`sky.update(stepMs)`.'],
    ['Every render path of the main scene (play, pause, title / end, frozen stills)',
      '`sky.update(0)` right before `renderer.render` (or before the helper that renders). A game without a fixed step: `sky.update(dtMs)` once per frame, 0 while paused.'],
    ['The game\'s old sky (dome or box mesh, sun sprite, cloud meshes), also when rebuilt per level',
      'Return the objects from `hide` (a function is re-read every update). Do not delete them.'],
    ['Lamps, lit windows, headlights (optional)',
      'Strength x `sky.night()` (0 by day, 1 at night).'],
    ['Code that used a fixed sun direction (flares, fake shadows)',
      'Read `sky.lightDirection()`. Code that moves the light with the player (shadow box) stays: the module re-aims the light at render time and keeps its target and distance.']
  ],
  gotchas: [
    'Two skies, or a flat dome over the new one -> the old sky is not in `hide` (per-level skies: use the function form).',
    'The sky stands still on the title or pause screen -> that render path has no `sky.update(0)`.',
    'The day runs during pause, or twice as fast -> `update(dt)` with a non-zero dt is called from more than one place.',
    '`?t=` stills show another hour than play -> the clock is fed frame time instead of the fixed step.',
    'Pitch black at night -> raise `ambientNight` (0.55); a scene with one light only needs a hemisphere light passed as `ambient`.',
    'A new sky every restart or race -> create once per scene; rebuilt levels inside the same scene need nothing.',
    'A material with its own fog trick looks different -> the module patches fogged mesh materials (sky-matched fog); set `material.userData.skyFog = false` on it, or pass `matchFog: false`.',
    'Hand-written light or fog colour changes next to the module -> remove them; the module treats a value the game sets as the new noon reference.'
  ],
  checks: [
    'Sky on every frame incl. `?t=&freeze=1`; the old sky is gone; `sky.state()` errors 0, drives.sun true, lightAngleDeg < 1, fog === horizon.',
    'With a running day: shadows turn, light warms at dusk and goes blue at night, nothing jumps in brightness, far objects fade into the horizon colour.',
    '`?auto=1` ends exactly as before; no console errors; the HUD and characters stay readable at night.'
  ],
  selfcheck: [
    'Grep `GameDNA_SkyDome3D.create`: once per scene, after the lights. Grep `sky.update(`: in the step and before every `renderer.render` of that scene.',
    'No `ShaderMaterial`, light colour or fog colour writes outside the module; nothing of the old sky deleted.'
  ],
  offers: {},
  wants: {}
};
