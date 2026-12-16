# GameDNA_SkyDome3D (N-11 sky-dome-3d) v1.0.0

One plain script, one global `GameDNA_SkyDome3D`, ASCII only, no imports, nothing fetched. Needs three.js **0.149.0**
as `window.THREE` (load `three.min.js` first) or pass `options.THREE`. Without three.js or without a scene it warns once
and returns an instance whose methods are safe no-ops (`ok: false`). It never draws without WebGL: the game's own
fallback stays in charge.

It gives an existing three.js scene a sky and a clock without touching the game's rules, materials or scene graph:

- **The sky.** Three screen-filling layers in one group at the scene root, drawn behind everything at any camera far
  plane, following any camera (also a second or a photo camera): the **dome** (zenith / horizon / ground-haze gradient,
  a warm glow hugging the horizon on the sun side, a white-hot sun disc with halo, a moon with a lit side and earthshine),
  **stars** (2400 seeded points that fade in at night, twinkle and turn with the hour) and one layer of **clouds** drawn
  in code: soft edges, lit from the sun side (the moon side at night), darker bases, fading into the haze at the horizon.
- **The clock.** Hours 0..24. The sun rises at 06:15, stands highest at 12:15 and sets at 18:15; the moon is up at
  night. Presets: dawn 6.6, noon 12.25, dusk 18.0, night 23.5. `setTime(h, {blend: true})` travels along the day, so
  the sun moves and nothing pops; `play(daySeconds)` runs the day. Time only advances in `update(dtMs)`: no wall clock,
  same calls = same sky.
- **What it drives** (only values, never objects): the **directional light** (direction = toward the sun by day and
  the moon at night, colour tint, strength; it fades through zero at dawn and dusk, where the direction changes from
  one body to the other), **hemisphere / ambient lights** (strength and tint), the **fog colour** and the clear /
  background colour (= the dome's horizon colour in the direction the camera looks). The game's own values are the
  daytime reference: at noon the scene looks the way the game lit it. A value the game changes later (a new palette
  per level) becomes the new reference. `remove()` puts every value back.
- **Sky-matched fog** (`matchFog`, on by default). Stock fog pulls every far pixel toward one colour, so a far peak
  that stands above the horizon would be painted with the horizon's colour against a different sky. The module patches
  the game's fogged **mesh** materials (a chained `onBeforeCompile`, the game's own patch runs first; its own program
  cache key) so they fade toward the dome's gradient in the direction of each pixel: a far ridge at dusk fades into
  the violet behind it, not the orange below it. Materials added later are picked up within 15 updates. Sprites,
  points, lines and custom shader materials keep `scene.fog.color` (the horizon colour in the camera's heading). Opt a
  material out with `material.userData.skyFog = false`; `setEnabled(false)` switches the patch off through a uniform
  (the game's own fog, pixel for pixel) and `remove()` takes it out.
- **Render-time pin.** Many games re-place their light every frame (a shadow box that follows the player). The module
  re-aims the light when the scene renders (`scene.onBeforeRender`, chained), keeping the light's target and
  distance, so that code can stay.

**Not handled:** volumetric clouds, more than one cloud layer, weather, tone mapping. Stars are points behind the
cloud layer: thin cloud edges let them through. Unlit (Basic) materials do not
react to light. A texture or cube `scene.background` is left alone (`state().backgroundKept`): remove it or the sky stays
hidden behind it. Orthographic cameras get the gradient and clouds through a fixed lens and no stars.

## Integration (15 lines)

```js
// after the scene, its lights and its fog exist, before the first frame (so ?t=&freeze=1 stills have the sky)
const sky = GameDNA_SkyDome3D.create({ scene, camera, renderer,
  sun: sunLight,                       // the directional light that casts shadows (found automatically if left out)
  ambient: [hemiLight, fillLight],     // strength and tint follow the hour
  hide: () => [oldSkyDome, oldSunSprite, oldClouds],   // the game's own sky; re-read every update
  preset: 'noon', dayLength: 180, clouds: 0.45 });
function step(stepMs) {                // the fixed step: game time advances here
  stepGame(stepMs);
  sky.update(stepMs);
}
function frame() {                     // EVERY render path: play, pause, title / end screens, frozen stills
  sky.update(0);
  renderer.render(scene, camera);
}
lamp.intensity = 1.4 * sky.night();    // 0 by day, 1 at night
sky.setPreset('dusk');                 // blends there; sky.setTime(21.5), sky.play(120), sky.pause()
```

## API

`GameDNA_SkyDome3D`: `version`, `PRESETS`, `DEFAULTS`, `KEYS` (the palette by hour), `create(options)`, `webglOK()`.

| options | default | meaning |
|---|---|---|
| `scene` | | required |
| `camera`, `renderer` | | recommended: the camera gives the fog its heading before the first render, the renderer the clear colour and star size |
| `sun` | found | the directional light to drive; left out = the shadow-casting (else strongest) directional light in the scene; `null` = none |
| `ambient` | found | a light or an array (hemisphere, ambient, fill directional); left out = every hemisphere / ambient light and the other directional lights; `null` = none |
| `hide` | | array or function returning the game's own sky objects; they are made invisible and restored on `remove()` |
| `time` / `preset` | 12.25 | start hour, or `'dawn' \| 'noon' \| 'dusk' \| 'night'` |
| `dayLength` | 0 | seconds for 24 hours; 0 = the clock stands still |
| `clouds`, `cloudSpeed`, `cloudScale`, `wind` | 0.45, 1, 1, 30 | cover 0..1, drift speed, size (bigger = smaller clouds), drift direction in degrees |
| `stars`, `moon`, `moonPhase` | 1, true, 0.8 | star brightness, moon on / off, 1 full .. 0.15 crescent |
| `latitude`, `heading` | 35, 0 | noon sun stands 90 - latitude degrees high; heading turns sunrise round the compass (0: rises at +X, noon sun leans to +Z) |
| `moonLight`, `ambientNight` | 0.24, 0.55 | night strength of the directional light and of the ambient lights, as a share of their daytime strength |
| `driveLights`, `fog`, `background` | true | switch a driven part off (its values go back to the game's) |
| `matchFog` | true | fogged mesh materials fade into the dome's colour behind each pixel; false = one fog colour, no material is patched |
| `quality` | `'high'` | `'low'` = 4 cloud octaves instead of 6 and a cheaper light sample: for phones and software rendering |
| `seed` | 7 | stars and cloud noise |
| `THREE` | `window.THREE` | |

| instance | |
|---|---|
| `ok`, `error` | false / message when three.js or the scene is missing (all methods are no-ops) |
| `update(dtMs)` | advance the clock and clouds by `dtMs` (0 = only re-apply), write lights, fog, hidden objects. Cheap; call it with the step time where game time advances and with 0 before every render |
| `setTime(hours \| name, {blend, dir})` | jump, or with `blend: true` (or ms) travel there along the day, shortest way unless `dir` is 1 / -1; 450 ms per game hour (0.8 s to 6 s), never faster than 200 ms per game hour |
| `setPreset(name, opts)` | `setTime` to a preset; blends unless `opts` is `false` |
| `play(daySeconds)`, `pause()` | run / hold the clock |
| `set(opts)` | change any option live (`clouds`, `stars`, `dayLength`, `driveLights`, ...) |
| `hide(objs)` | add objects to hide |
| `setEnabled(on)` | off = the game's own sky, lights and fog exactly as before; on again = the sky |
| `remove()` | restore everything and delete the layers |
| `hours()`, `preset()`, `night()` | the hour, the nearest preset name, 0 (day) .. 1 (night) |
| `sunDirection()`, `moonDirection()`, `lightDirection()` | unit vectors `[x, y, z]` from the scene toward the body; `lightDirection` is the one the light uses |
| `colorAt(dir)`, `horizonColor(camera \| dir)` | the dome's colour `[r, g, b]` toward a direction; the horizon colour the fog gets |
| `state()` | `{hours, preset, playing, blending, sunDir, moonDir, lightDir, lightBody, lightFactor, cloudLight, ambientFactor, night, lightAngleDeg, lightIntensity, lightBase, maxLightStep, horizon, fog, fogDriven, fogMaterials, backgroundKept, drives: {sun, ambient, fog, hidden}, clouds, stars, updates, renders, cpuMs, errors, lastError}` |
| `group`, `params` | the sky group (`userData.skyDome`), the live parameters |

`state().lightAngleDeg` is the angle between the light as it is placed and the sun or moon (0 when driven);
`maxLightStep` is the largest change of the light's strength between two updates, as a share of its daytime strength:
about 0.03 per frame for a 20 s day at 60 Hz, up to 0.075 per frame in the longest preset blend (noon to night in 5 s).
Cloud cover above 0.6 dims the direct light (`cloudLight`, down to 0.45 at cover 1) and the ambient light a little,
and turns the dome (and so the fog) toward the clouds' grey.

## Rules for integrators

- Create it once per scene, after the lights and fog exist. A restart that rebuilds the world inside the same scene
  needs nothing; a new scene object needs `remove()` and `create` again.
- Call `update` on **every** render path; a path that skips it shows a sky that stands still.
- Return the game's old sky from `hide` (a function when it is rebuilt per level). Do not delete it: `setEnabled(false)`
  and `remove()` bring it back.
- A material that must keep its exact shader (a special effect that also uses fog): `material.userData.skyFog = false`
  before the first update.
- Do not write light colours, fog colours or the light's direction yourself; read `sky.lightDirection()`,
  `sky.horizonColor(camera)` and `sky.night()` where the game needs them (flares, water tint, lamps).
- Keep every caller working: autoplay, restart, `?t=` stills, camera controls, extra render passes (the layers hide
  themselves in `scene.overrideMaterial` passes and never cast shadows or take ray casts).

## Self-check without a browser

- `GameDNA_SkyDome3D.create` appears once per scene and after the lights are created.
- `sky.update(` appears in the step (with the step time) and before every `renderer.render` (with 0).
- The objects in `hide` are the ones the old sky code created; none was deleted.
- After a few frames `sky.state()` gives `errors` 0, `drives.sun` true, `lightAngleDeg` < 1, `fog === horizon`.
