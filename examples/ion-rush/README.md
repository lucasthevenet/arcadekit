# Ion Rush

![Ion Rush over Solstice Canyon](public/cover.webp)

A single-player anti-gravity race against five AI pilots. Three laps of Solstice Canyon take about a minute. Hold the throttle to launch and release it to coast. Cut inside a turn to shorten your line, brake to reduce sideways slip, and fly over blue arrows for a burst of speed and a quarter charge. Scraping a rail cancels the burst and costs speed. Racers can bump each other sideways. Rear-ending a slower rival gives them some of your speed, so line up a clear pass before boosting.

## Play

Run from the repository root with Node 24 and pnpm 11. Use a browser with WebGL 2. Browsers with WebGPU can also render volumetric clouds over HTTPS or localhost.

```sh
pnpm install --frozen-lockfile
pnpm example
```

| Action | Keyboard | Standard gamepad |
| --- | --- | --- |
| Start or resume | Enter | Bottom face button |
| Accelerate | Hold W or up | Hold right trigger |
| Steer | A / D or left / right | Left stick or D-pad |
| Brake | S or down | Left trigger or right face button |
| Boost at full charge while accelerating | Space | Bottom face button |
| Pause or resume | Escape or P | Start |
| Restart | R | Top face button |
| Toggle sound | M | On-screen button |

On a touchscreen, hold **Accelerate** with your right thumb and steer with your left. Tap **Boost** while accelerating or hold **Brake** to slow down. Braking takes priority over the throttle. Use the pause menu to restart or leave.

At the finish, the camera follows your ship from above until you choose **Race again** or **Main menu**. Enter starts another race and Escape returns to the title. The best full race time stays in this browser when storage is available.

## Follow a boost through the game

1. The [key bindings](src/web/keys.ts) map keyboard and gamepad controls to the [pilot actions](src/race/controls.ts). The [HUD](src/web/hud.ts) uses `h.hold` for the same actions on touchscreens. [Pilot](src/race/pilot.ts) spends a full charge on a 90-tick boost. Each tick it reads throttle, steering and braking, then computes velocity, slip, rail contact and distance.
2. Each [rival](src/race/rival.ts) uses the same snapshot of the field to anticipate traffic, choose a passing side and line up for reachable pads. Drivers vary in pace and how early they set up a turn. They save boost for clear road and use the same [battery](src/race/boost.ts) as the player. [Race](src/race/race.ts) collects all six proposed moves and resolves [hull contacts](src/race/contacts.ts) before committing them. The pilot checks boost pads and lap crossings on the corrected path. The [race contract](src/race/craft.ts) exposes the clock, craft positions, active contacts and standings.
3. [Course](src/race/course.ts) samples a closed cubic spline into an arc length table. A craft needs only cumulative distance and a lateral offset. Curvature determines slip and an opponent's approach to a bend. The course and contact solver wrap distances at the lap boundary. Standings use cumulative distance, so a lapped craft stays behind.
4. [Run](src/game/run.ts) holds the local race session. Its modes control which buttons work, when to freeze the race and when to play music and engine audio. Confirmed race events trigger sound effects. [IonRush](src/game/game.ts) switches between the title and a run, starts a fresh session on restart and checks the record at the finish. [Help](src/game/menu.ts) captures menu buttons while the controls are open. [Browser services](src/web/services.ts) save the best time.
5. [World](src/world/world.ts) follows the race. [Each craft](src/world/crafts.ts) has a view that comes and goes with it, and [Chase](src/world/chase.ts) holds the camera. [Track frames](src/world/track.ts) turn a distance into a banked pose, and `Node3D.bind` puts a view there. `Node.between` smooths movement between ticks.
6. [Art](src/world/art.ts) builds the meshes and textures once, for every run, from the [ships](src/world/ship.ts), the [scenery](src/world/canyon.ts) and the [effects](src/world/effects.ts). [Graphics](src/web/graphics.ts) provides the art, render graph and Three.js adapter.
7. [Screen](src/web/screen.ts) puts the game and its controls on one `Browser.surface`. A single `UI.Html` control handles the menus and HUD above the 3D world. Both the HUD and the results read the same race snapshot. The surface stays mounted across restarts. [The entry point](src/web/main.ts) provides the transparent Canvas layer, samples frame intervals for adaptive resolution and manages input and audio resources.

## From the grid to the tunnel

The [camera](src/world/camera.ts) arcs around the player during the countdown. It settles into chase position before the race begins. A wall strike or hull contact triggers `Camera.shake` once, even if the player pauses on that tick. Reduced motion skips the arc, steering roll and impact shake. The [flyover](src/world/flyover.ts) samples a closed flight path by distance. Each contrail follows earlier wingtip positions, so the formation stays in sync through pauses.

The [finish sequence](src/world/parade.ts) uses elapsed display time to move the ships while the simulation stays frozen. The camera pulls back above the road and sweeps around the pilot, leaving space for the results. With reduced motion enabled it follows the ship from a steady angle.

The [Peregrine](src/world/peregrine.ts) has a split nose, an exposed power unit and a pair of armored engine pods. The [five rivals](src/world/rival-ships.ts) use different frames, from a twin-hull hydroplane to an asymmetric outrigger. Their [windscreens, radiators and pipes](src/world/ship-parts.ts) share a set of builders. Each engine mount sets the position and size of both the exhaust and its plume.

Each [ship](src/world/ship.ts) takes three draws for the hull, lights and exhaust. [Panel geometry](src/world/ship-panels.ts) packs occlusion, roughness and metalness into a texture atlas. Its seeded pattern places chipped paint along the edges of body panels. The player’s ship uses a finer atlas with bump mapping for close shots. The five rivals share a smaller atlas and one set of materials.

The [tunnel](src/world/tunnel.ts) follows the same banked frames as the deck. As the pilot enters, the environment light fades and a blue light pulses in time with the overhead ribs.

## How the sky uses WebGPU

The Three.js adapter renders the race in WebGL 2. When `Quality.probe` detects WebGPU, the [cloud layer](src/world/clouds.ts) requests a separate device while the menu opens. A [compute shader](src/world/clouds.wgsl) marches each viewing ray through a 3D noise field. From each dense sample it traces a second ray towards the sun to estimate how much light reaches the cloud.

The shader writes a 1536 × 256 panorama. The game reads that buffer once, releases the device and samples the result over the [painted sky](src/world/sky.ts) for every lap. The game can start immediately. If WebGPU is unavailable or the bake fails, the painting and planetary rings remain visible.

## How the track reflects a passing ship

The [chase camera](src/world/chase.ts) draws one panel. Its colour and depth feed a [render graph](src/world/optics.ts) with three stages.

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

[Race stories](test/race.test.ts) cover the countdown, manual throttle, boost and pad boundaries, checkpoint restoration, impacts and two driving strategies. Staying near the middle and boosting whenever possible loses. A pilot who steers for the pads can win with digital controls. [Contact tests](test/contacts.test.ts) cover side impacts, overtaking, the lap boundary and contact against a rail. [Menu stories](test/game.test.ts) test real key bindings, pause, restart and record tracking. [World stories](test/world.test.ts) check without a graphics card what is drawn and where. The [browser test](test/ion-rush.e2e.mjs) builds the package and exercises a nested URL with Chromium. Run it from the root with `pnpm exec vitest run --project e2e examples/ion-rush/test/ion-rush.e2e.mjs`.

To change the level, start with the waypoints and pad lines in the course module. The road, minimap and AI share them. Check clearances against the tower positions in the scenery module after changing the route. Bump the storage key when times are no longer comparable.

The title plays a looping synth theme. If the browser blocks autoplay, press **Play music** or interact with the menu to enable sound. The race soundtrack and turbine are two `Audio.Sound` nodes of a [run](src/game/run.ts). Each starts as soon as its [clip](src/game/clips.ts) is decoded. A pause fades them out and holds their place. The finish brings back the title theme at a lower volume. The speaker button and **M** mute the master with an `Audio.mix` in [IonRush](src/game/game.ts), which mutes the countdown, boost and impact as well.

The cover and sky panorama are original generated artwork. The menu theme, instrumental drum-and-bass race track and four sound effects were generated with Sound. The course, vehicle meshes, signage and materials are built in code. The title badge uses the [Arcadekit logo](../../apps/docs/public/mark.svg) and the docs’ Jersey 10 typeface. Fontsource supplies Jersey 10 and Archivo under the SIL Open Font License.
