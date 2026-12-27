# Ion Rush

![Ion Rush over Solstice Canyon](public/cover.webp)

A single-player anti-gravity race against five AI pilots. Three laps of Solstice Canyon take about a minute. The craft accelerates automatically. Cut inside a turn to shorten your line, brake to reduce sideways slip, and fly over blue arrows for a burst of speed and a quarter charge. Scraping a rail cancels the burst and costs speed. Opponents try to give you room and can pass through you.

## Play

Run from the repository root with Node 24 and pnpm 11. Use a browser with WebGL 2.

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

On a touchscreen the four buttons along the bottom are left, right, brake and boost. Hold one to steer and tap another to boost. Use the pause menu to restart or leave. The best full race time stays in this browser when storage is available.

## Follow a boost through the game

1. [Controls](src/race/controls.ts) are the actions of a pilot. [Keys](src/web/keys.ts) says which keys and pad buttons drive them, and the buttons of the [HUD](src/web/hud.ts) hold the same ones for a thumb. [Pilot](src/race/pilot.ts) is the node of the player's craft. It accepts the press once at full charge, spends it and sets a 90-tick timer. Its process runs at a fixed 60 Hz and integrates velocity, slip, rail contact and distance before it checks lap crossings.
2. [Rival](src/race/rival.ts) is one opponent. It asks the race where the pilot is, and aims for the next bend with room for a pass. [Race](src/race/race.ts) puts five rivals and one pilot on the grid, keeps the clock and knows the pilot's place. The crafts know only the [contract](src/race/craft.ts) of the race they fly in.
3. [Course](src/race/course.ts) samples a closed cubic spline into an arc length table. A craft needs only cumulative distance and a lateral offset. Curvature determines slip and an opponent's approach to a bend. Only the course lookup wraps distance, so a lapped craft stays behind in the standings.
4. [Run](src/game/run.ts) is one attempt. It holds the local session of the race, freezes it on pause, plays the turbine and the music while the race runs, and has a sound for each confirmed countdown, boost, impact and finish. Race, pause and results are its modes, so each hears only its own buttons. [IonRush](src/game/game.ts) is the root of the page, with a mode for the title and one for a run. A restart enters that mode again, which makes a new run. The finish signal of a run triggers the record check. [Help](src/game/menu.ts) is the controls panel that each menu adds. While it is open it captures the buttons of the menu behind it. [Browser services](src/web/services.ts) keep the best time and provide it as an Effect service.
5. [The HUD](src/web/hud.ts) draws the committed charge and position. The road and everything on it are nodes too. [World](src/world/world.ts) is one node of the run, and follows the race. [Each craft](src/world/crafts.ts) has a view that comes and goes with it, and [Chase](src/world/chase.ts) holds the camera. The race knows only distances, so [track frames](src/world/track.ts) turn one into a banked pose, and `Node3D.bind` puts a view there. `Node.between` smooths movement between commits.
6. [Art](src/world/art.ts) builds the meshes and textures once, for every run, from the [ships](src/world/ship.ts), the [scenery](src/world/canyon.ts) and the [effects](src/world/effects.ts). [Graphics](src/web/graphics.ts) is the layer with that and Three.js.
7. [The entry](src/web/main.ts) attaches one browser host, samples frame intervals for adaptive resolution and scopes graphics, input and audio resources. The menu and timing displays stay at the browser's native resolution.

## Test and customize

After the library build, run these independently from the repository root.

```sh
pnpm --filter @arcadekit/ion-rush test
pnpm --filter @arcadekit/ion-rush typecheck
pnpm --filter @arcadekit/ion-rush build
pnpm --filter @arcadekit/ion-rush preview
```

[Race stories](test/race.test.ts) cover the countdown, boost and pad boundaries, checkpoint restoration, impacts and a winning run. [Menu stories](test/game.test.ts) test real key bindings, pause, restart and record tracking. [World stories](test/world.test.ts) check without a graphics card what is drawn and where. The [browser test](../../test/ion-rush.e2e.mjs) builds the package and exercises the gallery URL with Chromium. Run it from the root with `pnpm exec vitest run --project e2e test/ion-rush.e2e.mjs`.

To change the level, start with the waypoints and pad lines in the course module. The road, minimap and AI share them. Check clearances against the tower positions in the scenery module after changing the route. Bump the storage key when times are no longer comparable.

The soundtrack and the turbine are two `Audio.Sound` nodes of a [run](src/game/run.ts). Each starts as soon as its [clip](src/game/clips.ts) is decoded. They play while the race does, so a pause fades them out and holds their place, and the results and the title are quiet. The speaker button and **M** mute the master with an `Audio.mix` in [IonRush](src/game/game.ts), which mutes the countdown, boost and impact as well.

The cover and sky panorama are original generated artwork. The instrumental drum-and-bass soundtrack and four sound effects were generated with Sound. The course, vehicle meshes, signage and materials are built in code. The title badge uses the [Arcadekit logo](../../apps/docs/public/mark.svg) and the docs’ Jersey 10 typeface. Fontsource supplies Jersey 10 and Archivo under the SIL Open Font License.
