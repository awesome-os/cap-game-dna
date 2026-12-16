# Add sky dome and time of day for a three.js scene to my game

Add the game element below to MY existing game, which you have not seen. It is a finished module file given with this prompt:

- `sky-dome-3d.js` (one global, `GameDNA_SkyDome3D`), API reference `sky-dome-3d.README.md`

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
3. **Integrate one element at a time** (foundations, systems, UI, effects): (1) Sky dome and time of day for a three.js scene [look].
4. **After each element, check the game still runs:** `node --check` each touched script (inline: copy to a temp .js), reload if you have a browser, run its self-check. Then the next.
5. Then the cross-element wiring and the merged checks.

## Prerequisites my game must already have

- **Sky dome and time of day for a three.js scene:** a camera offset; the directional light and the hemisphere / ambient lights to drive (found automatically when not passed); sky.update(stepMs) where game time advances and sky.update(0) right before every renderer.render; the game's own sky objects (dome mesh, sun sprite, cloud props) in `hide`.

## Element 1: Sky dome and time of day for a three.js scene (`sky-dome-3d.js`, `GameDNA_SkyDome3D`)

A gradient sky dome with ground haze, a sun with glow, a moon, stars at night and one layer of soft drifting clouds lit from the sun side, drawn in code behind the scene. Presets dawn / noon / dusk / night and setTime(hours) blend by travelling along the day. The game's directional light (direction, colour, strength), hemisphere / ambient lights, fog colour and clear colour follow the sky; the game's own values are the noon reference and remove() restores them.

**Parameters chosen:** `preset` = noon, `dayLength` = 180, `clouds` = 0.45, `stars` = 1.

**Where it goes** (by role; find these places in my game):

1. *Where the scene, its lights and fog are made (before the first frame, the boot, the `?t=` fast-forward):* Load `three.min.js`, then `sky-dome-3d.js` verbatim. `const sky = GameDNA_SkyDome3D.create({ scene, camera, renderer, sun: <shadow-casting directional light>, ambient: [<hemisphere / ambient / fill lights>], hide: () => [<the game's own sky dome, sun sprite, cloud props>], preset: 'noon', dayLength: 180, clouds: 0.45, stars: 1 })`. Lights that cannot be reached: leave `sun` / `ambient` out, the module finds them.
2. *The fixed step (also fast-forward and autoplay): where game time advances:* `sky.update(stepMs)`.
3. *Every render path of the main scene (play, pause, title / end, frozen stills):* `sky.update(0)` right before `renderer.render` (or before the helper that renders). A game without a fixed step: `sky.update(dtMs)` once per frame, 0 while paused.
4. *The game's old sky (dome or box mesh, sun sprite, cloud meshes), also when rebuilt per level:* Return the objects from `hide` (a function is re-read every update). Do not delete them.
5. *Lamps, lit windows, headlights (optional):* Strength x `sky.night()` (0 by day, 1 at night).
6. *Code that used a fixed sun direction (flares, fake shadows):* Read `sky.lightDirection()`. Code that moves the light with the player (shadow box) stays: the module re-aims the light at render time and keeps its target and distance.

**Common mistakes** (symptom -> fix):

- Two skies, or a flat dome over the new one -> the old sky is not in `hide` (per-level skies: use the function form).
- The sky stands still on the title or pause screen -> that render path has no `sky.update(0)`.
- The day runs during pause, or twice as fast -> `update(dt)` with a non-zero dt is called from more than one place.
- `?t=` stills show another hour than play -> the clock is fed frame time instead of the fixed step.
- Pitch black at night -> raise `ambientNight` (0.55); a scene with one light only needs a hemisphere light passed as `ambient`.
- A new sky every restart or race -> create once per scene; rebuilt levels inside the same scene need nothing.
- A material with its own fog trick looks different -> the module patches fogged mesh materials (sky-matched fog); set `material.userData.skyFog = false` on it, or pass `matchFog: false`.
- Hand-written light or fog colour changes next to the module -> remove them; the module treats a value the game sets as the new noon reference.

## Merged acceptance checks (screenshot if you can; otherwise describe the trace)

- [Sky dome and time of day for a three.js scene] Sky on every frame incl. `?t=&freeze=1`; the old sky is gone; `sky.state()` errors 0, drives.sun true, lightAngleDeg < 1, fog === horizon.
- [Sky dome and time of day for a three.js scene] With a running day: shadows turn, light warms at dusk and goes blue at night, nothing jumps in brightness, far objects fade into the horizon colour.
- [Sky dome and time of day for a three.js scene] `?auto=1` ends exactly as before; no console errors; the HUD and characters stay readable at night.
- [combined] My game's autoplay (if any) still finishes a whole game; a full battle or turn cycle and a restart run with no console errors; at 500 px wide, no horizontal scroll.

## Self-check without a browser (report each)

- Each module file is byte-identical to the one given: `sky-dome-3d.js` sha256 `e9dc52ba47d53c2c...` (`shasum -a 256`).
- No function removed or renamed (compare name lists before/after).
- Every identifier you call exists where called; each instance exists before first use.
- [Sky dome and time of day for a three.js scene] Grep `GameDNA_SkyDome3D.create`: once per scene, after the lights. Grep `sky.update(`: in the step and before every `renderer.render` of that scene.
- [Sky dome and time of day for a three.js scene] No `ShaderMaterial`, light colour or fog colour writes outside the module; nothing of the old sky deleted.
- **Mandatory traces** (write each step: function, values): (1) one full autoplay battle or turn cycle through the new code, from start to the next turn or the end; (2) one enemy phase or enemy action. If my game has no autoplay, trace the same path from player input.
- Say how each caller listed in step 1 still works.
- Report which of my functions you changed for each element, and anything you could not do.
