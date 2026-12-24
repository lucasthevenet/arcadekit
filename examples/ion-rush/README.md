# Ion Rush

![Ion Rush over Solstice Canyon](public/cover.webp)

A single-player anti-gravity race against five AI pilots. Three laps of Solstice Canyon take about a minute. The craft accelerates automatically. Cut inside a turn to shorten your line, brake to reduce sideways slip, and fly over blue arrows for a burst of speed and a quarter charge. Scraping a rail cancels the burst and costs speed. Racers can bump each other sideways. Rear-ending a slower rival gives them some of your speed, so line up a clear pass before boosting.

## Play

Run from the repository root with Node 24 and pnpm 11. Use a browser with WebGL 2. Browsers with WebGPU can also render volumetric clouds over HTTPS or localhost.

```sh
pnpm install --frozen-lockfile
pnpm example
```

| Action | Keyboard | Standard gamepad |
| --- | --- | --- |
| Start or resume | Enter | Bottom face button |
| Steer | A / D or left / right | Left stick or D-pad |
| Brake | S or down | Left trigger or right face button |
| Boost at full charge | Space | Bottom face button |
| Pause or resume | Escape or P | Start |
| Restart | R | Top face button |
| Toggle sound | M | On-screen button |

On a touchscreen the four zones across the lower half of the race are left, right, brake and boost. Hold one to steer and tap another to boost. Use the pause menu to restart or leave. The best full race time stays in this browser when storage is available.

## Follow a boost through the game

1. [Controls](src/race/controls.ts) map keys, pad buttons and touch regions to the same action. [RaceLogic](src/race/race.ts) accepts the press once at full charge, spends it and sets a 90-tick timer. The fixed 60 Hz step moves all six racers, resolves [hull contacts](src/race/contacts.ts) and then checks pads and lap crossings. Each hull is a capsule in track coordinates. A collision transfers speed along the contact normal and leaves the pilots in control of steering.
2. [Course](src/race/course.ts) samples a closed cubic spline into an arc length table. A pilot needs only cumulative distance and a lateral offset. Curvature determines slip and an opponent's approach to a bend. The course lookup and collision checks wrap distance. Standings use total progress, so a lapped pilot stays behind.
3. [Game](src/game/game.ts) opens a keyed local session. It freezes that session on pause and changes its key to restart. Confirmed countdown, boost and impact messages drive audio cues. The finish message triggers a record check. [Browser services](src/web/services.ts) implement sound and persistence outside the race.
4. [The HUD](src/web/hud.ts) draws the committed charge and position. Its viewport places [the Three.js view](src/world/view.ts) on that same scene. Interpolation smooths movement between commits. [Track frames](src/world/track.ts) translate distance to a banked pose for the camera, [ships](src/world/ship.ts) and [scenery](src/world/canyon.ts).
5. [The entry](src/web/main.ts) attaches one browser host, samples frame intervals for adaptive resolution and scopes graphics, input and audio resources. The menu and timing displays stay at the browser's native resolution.

## From the grid to the tunnel

The [camera](src/world/camera.ts) arcs around the player during the countdown. It settles into chase position before the race begins. Reduced motion skips the arc, steering roll and impact shake. The [flyover](src/world/flyover.ts) samples a closed flight path by distance. Each contrail follows earlier wingtip positions, so the formation stays in sync through pauses.

Each [ship](src/world/ship.ts) takes three draws for the hull, lights and exhaust. [Panel geometry](src/world/ship-panels.ts) packs the polished glass, carbon, alloy and painted surfaces into one hull with a shared roughness and metalness map. Rivals use fewer triangles. The [tunnel](src/world/tunnel.ts) follows the same banked frames as the deck. As the pilot enters, the environment light fades and a blue light pulses in time with the overhead ribs.

## How the sky uses WebGPU

The Three.js adapter renders the race in WebGL 2. When `Quality.probe` detects WebGPU, the [cloud layer](src/world/clouds.ts) requests a separate device while the menu opens. A [compute shader](src/world/clouds.wgsl) marches each viewing ray through a 3D noise field. From each dense sample it traces a second ray towards the sun to estimate how much light reaches the cloud.

The shader writes a 1536 × 256 panorama. The game reads that buffer once, releases the device and samples the result over the [painted sky](src/world/sky.ts) for every lap. The game can start immediately. If WebGPU is unavailable or the bake fails, the painting and planetary rings remain visible.

## How the track reflects a passing ship

The [world view](src/world/view.ts) draws one panel. Its colour and depth feed a [render graph](src/world/optics.ts) with three stages.

1. The [road material](src/world/track.ts) writes depth and colour with blending disabled. Its low alpha marks the road for [screen-space ray tracing](src/world/reflections.glsl). At half resolution, the shader reconstructs the banked surface from depth, reflects the view ray and follows it until it crosses another surface. It refines the crossing to pick up narrow lights. Only visible geometry can reflect this way. Hits fade near the edges of the picture, leaving the material's own shading.
2. A quarter-resolution pass extracts bright lights. [Scattering](src/world/scattering.glsl) blurs them and samples depth towards the sun so gates and cliffs interrupt the glow.
3. The [composite](src/world/composite.glsl) smooths diagonal edges, softens the road reflections, adds bloom and stretches the edges of the picture during boost. The browser draws the HUD separately, keeping text sharp.

[Lighting](src/world/lighting.ts) keeps a moving shadow map centred ahead of the pilot. The reflection pass also samples neighbouring depths for ambient occlusion under wings and in recesses. At the lowest quality tier the renderer skips those samples and reduces the shadow map and the ray step budget. On WebGL 2 devices without floating-point render targets, the graph uses 8-bit colour and a stronger fill light in place of the filtered environment map.

[Drawing size](src/world/resolution.ts) follows the canvas dimensions and device pixel ratio. Both axes use the same scale, including after rotation. Adaptive quality budgets between 2.07 and 3.69 million pixels per frame, preserving native detail up to 1080p even at the lowest setting.

## Test and customize

After the library build, run these independently from the repository root.

```sh
pnpm --filter @arcadekit/ion-rush test
pnpm --filter @arcadekit/ion-rush typecheck
pnpm --filter @arcadekit/ion-rush build
pnpm --filter @arcadekit/ion-rush preview
```

[Race stories](test/race.test.ts) cover the countdown, boost and pad boundaries, checkpoint restoration, impacts and a winning run. [Contact tests](test/contacts.test.ts) cover side impacts, overtaking, the lap boundary and contact against a rail. [Menu stories](test/game.test.ts) test real key bindings, pause, restart and record tracking. The [browser test](../../test/ion-rush.e2e.mjs) builds the package and exercises the gallery URL with Chromium. Run it from the root with `pnpm exec vitest run --project e2e test/ion-rush.e2e.mjs`.

To change the level, start with the waypoints and pad lines in the course module. The road, minimap and AI share them. Check clearances against the tower positions in the scenery module after changing the route. Bump the storage key when times are no longer comparable.

The soundtrack and turbine use separate `Audio.music` controllers in [browser services](src/web/services.ts). Each loop starts as soon as it decodes. Pausing fades both buses to silence while the song keeps advancing. Finishing or leaving stops both loops. The speaker button and **M** mute the whole mix, including the countdown, boost and impact cues.

The cover and sky panorama are original generated artwork. The instrumental drum-and-bass soundtrack and four sound effects were generated with Sound. The course, vehicle meshes, signage and materials are built in code. The title badge uses the [Arcadekit logo](../../apps/docs/public/mark.svg) and the docs’ Jersey 10 typeface. Fontsource supplies Jersey 10 and Archivo under the SIL Open Font License.
