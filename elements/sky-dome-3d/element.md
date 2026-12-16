# N-11 Sky dome and time of day (three.js addon)

## What it is

One call gives an existing three.js scene a sky and a clock. The sky is a gradient dome (deep zenith, pale horizon,
ground haze below it) with a sun disc and its glow, a moon with a lit side, stars that fade in at night and one layer
of drifting clouds drawn in code. The clock runs from 0 to 24 hours; four presets (dawn, noon, dusk, night) and
`setTime(hours)` blend by travelling along the day. The part that makes it more than a backdrop: the game's own
directional light, its hemisphere or ambient light, its fog and its clear colour follow the sky, so shadows turn with
the sun, the scene goes warm at dusk and blue under the moon, and far objects always fade into the colour of the horizon
behind them.

What makes it right rather than "a sky box":
- **The scene follows the sky.** Light direction = the sun (the moon at night), exactly; light colour and strength,
  ambient strength and tint by the hour; fog and clear colour = the dome's horizon colour in the camera's heading; and
  fogged mesh materials fade toward the dome's colour behind each pixel (sky-matched fog), so a far peak that stands
  above the horizon fades into the sky that is really behind it.
- **It never replaces what the game owns.** Lights, fog object and materials stay; only values are written, the
  game's own values are the noon reference, and `remove()` restores every one.
- **No pops.** The palette is interpolated smoothly between its keys, the light fades through zero where it hands
  over from sun to moon, the clouds' lighting does the same, and blends travel along the day (never faster than
  200 ms per game hour).
- **Clouds that read as clouds.** Layered value noise with a domain warp, a soft density edge, light sampled toward
  the sun for a lit side and a shaded side, darker bases, a silver lining near the sun, haze at the horizon.
- **Robust wiring.** The light is re-aimed and the fog set when the scene renders, so a game that re-places its light
  or moves its camera after `update()` still gets the right frame.

Art direction of the demo: an original low-poly vale seen from a lookout (a lake with a pier and a cottage, a windmill
on the east ridge, a beacon tower on the west crag, pine woods, snow peaks to the north), flat-shaded with soft shadows.
Lamps, lit windows and fireflies come on with `sky.night()`. No characters. Nothing is traced or taken from an existing
game; everything is procedural geometry and code-drawn shading.

## Default parameters

| key | default | meaning |
|---|---|---|
| preset | noon | start hour: dawn 6.6, noon 12.25, dusk 18.0, night 23.5 |
| dayLength | 180 | seconds for 24 hours; 0 = the clock stands still (module default 0) |
| clouds | 0.45 | cloud cover, 0 clear .. 1 overcast |
| stars | 1 | star brightness (0 = none) |

More options in the module README: `cloudSpeed`, `cloudScale`, `wind`, `moon`, `moonPhase`, `latitude`, `heading`,
`moonLight` (0.24), `ambientNight` (0.55), `driveLights`, `fog`, `background`, `matchFog`, `quality`, `seed`.

## Variants

- Living day (default): the clock runs, 180 s per day.
- Still golden dusk: `preset: 'dusk'`, `dayLength: 0`, more clouds.
- Clear starry night: `preset: 'night'`, few clouds, brighter stars.
- Overcast morning: `preset: 'dawn'`, cover 0.85.

## Interface

Needs: a three.js 0.149.0 scene (camera and renderer recommended); the lights to drive (`sun`, `ambient`; found in the
scene when left out); `sky.update(stepMs)` where game time advances and `sky.update(0)` right before every render; the
game's own sky objects in `hide`.

Provides: `create`, `update`, `setTime`, `setPreset`, `play`, `pause`, `set`, `hide`, `setEnabled`, `remove`,
`hours()`, `preset()`, `night()`, `sunDirection()`, `moonDirection()`, `lightDirection()`, `colorAt(dir)`,
`horizonColor(camera)`, `state()`.

## Screen rules (exact numbers)

- Sun path: direction = (-sin a, cos a cos L, cos a sin L), a = (hours - 12.25) / 24 x 2 pi, L = latitude (35 deg):
  rises 06:15 at +X, 55 deg high at 12:15, sets 18:15; `heading` turns it about +Y. Moon: the same form, highest at
  00:45, 27 deg high.
- Light: s = smoothstep(-0.02, 0.22, sunY), m = smoothstep(-0.02, 0.25, moonY) x moonLight; strength = |s - m| x the
  game's value; body = sun when s >= m, else moon; the light sits at target + direction x its own distance. Angle
  between light and body < 1 deg in every rendered frame.
- Ambient: 1 by day, about 0.8 at 06:18 and 0.75 at 18:30, `ambientNight` (0.55) at night, tinted (#8ca6ff at night).
- Gradient: colour = mix(horizon, zenith, 1 - (1 - y)^3.2) above the horizon, mix(horizon, ground, 1 - (1 + y)^5)
  below, then the sun-side glow through a soft knee: c = 1 - (1 - c) exp(-1.3 glow (0.72 mu^3 + 0.28 mu^30) exp(-4 |y|)),
  mu = cos of the angle to the sun (no channel clips, so the sunset band stays gold instead of going yellow). Fog colour and clear
  colour = this at y = 0 in the camera's heading (same formula in the shader and in `horizonColor`; pixels within 3 / 255).
- Sky-matched fog: patched mesh materials mix toward the same gradient at the pixel's own direction (elevation
  clamped to 0 for ground below the horizon) instead of one colour; a wall far beyond the fog distance equals the sky
  beside it within 3 / 255 at 12 to 30 deg elevation, in every heading (check `ridge`).
- Sun: disc radius 1.55 deg (2.4 deg at the horizon), white-hot; near the horizon a near-white core with a warm limb over
  a glow that is kept below it (disc at least 12 / 255 brighter than the sky beside it at 06:30, 06:36, 18:00: check
  `sunReads`); its halo is added
  through a soft knee (1 - (1 - c) exp(-halo)), so it cannot clip one colour channel before the others. Moon 2.1 deg;
  2400 stars from sunY < -0.05, full below -0.24.
- Clouds: plane projection uv = dir.xz / (dir.y + 0.11), finer overhead; 6 octaves (4 with `quality: 'low'`); density =
  smoothstep(thr, thr + 0.10, n), thr from 0.74 (clear) to 0.17 (overcast); lit = 0.5 + 7 x (n - n toward the light)
  x lit amount, and the lit amount is 0 at sunY = -0.14, where the light side changes from sun to moon; alpha fades
  below 7 deg elevation. Cover above 0.6 dims the direct light (x 0.45 at cover 1) and the ambient light (x 0.88).
- Blends: `setTime(h, {blend: true})` takes 450 ms per game hour, at least 0.8 s, at most 6 s, never under 200 ms
  per hour. Largest light step: about 3 % of the daytime strength per frame in a 20 s day at 60 Hz, about 7.5 % per
  frame in the longest blend (noon to night).
- The layers draw first (render order -10000 .. -9998), at the far plane, without fog, depth write, shadows or ray casts.

## Common mistakes (symptom -> fix)

- Two skies, or a grey dome over the new one -> the game's old sky is not in `hide`.
- The sky stands still on the title or pause screen -> that render path does not call `sky.update(0)`.
- The clock runs during pause or twice as fast -> `update(dt)` is called from the frame callback as well as the step;
  pass the step time once, 0 elsewhere.
- Stills (`?t=`) show a different hour than play -> the clock is advanced by frame time instead of the fixed step.
- Shadows do not turn -> the light passed as `sun` is not the shadow caster, or the game replaced the light object.
- The level is too dark at night -> raise `ambientNight` (0.55), or the game has only one light: pass it as `sun` and
  add a hemisphere light for `ambient`.
- Far hills end in a hard colour edge -> the scene has no fog, or `fog: false` was passed.
- A far peak is one flat colour against a different sky -> its material is a custom shader or `matchFog: false`:
  only built-in fogged mesh materials get the sky-matched fog.
- The sky is missing behind a skybox texture -> `scene.background` is a texture: remove it (`state().backgroundKept`).
- Lamps stay off -> read `sky.night()` each step.

## Acceptance moments (what to screenshot, what must be visible)

1. `?t=1500&freeze=1&preset=noon`: blue gradient, white clouds with a lit and a shaded side, short shadows, the lake
   takes the sky's colour, far peaks fade into the horizon colour.
2. `?t=1500&freeze=1&time=8.3`: the sun disc with its halo above the mill ridge, shadows pointing away from it.
3. `?t=1500&freeze=1&preset=dusk`: sun on the horizon behind the beacon crag, orange glow on the sun side, purple
   zenith, clouds lit from below, warm dim light, fog in the glow colour.
4. `?t=1500&freeze=1&preset=night`: moon with a lit side, stars, moonlit clouds, blue ambient, lamps and windows on,
   fireflies.
5. `?t=1500&freeze=1&time=19.1&clouds=0.7`: twilight: the light near zero, first stars, the moon rising.
6. `?run=1&time=5&t=9000&freeze=1`: the 20 s day at 15:48: same state as live play at that step.
