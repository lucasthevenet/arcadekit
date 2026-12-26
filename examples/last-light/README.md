# Last Light

A downhill longboard race at the end of the day, against one rival, drawn with WebGPU. The hill pulls you along. You steer, you tuck to go faster, and you throw the board sideways to get slow enough for the next bend. There are three roads, and a ride down one takes about fifty seconds: Cape Road above the sea, Red Cut through walls of red rock, and Old Grove between giant trees.

## Play

Run from the repository root with Node 24 and pnpm 11. Use a browser with WebGPU.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm --filter @arcadekit/last-light dev
```

| Action | Keyboard | Standard gamepad | Touch |
| --- | --- | --- | --- |
| Pick a road | A / D or left / right | Left stick or D-pad | Tap it |
| Start, ride on, next ride | Enter or Space | Bottom face button | Buttons |
| Steer | A / D or left / right | Left stick or D-pad | Hold the left or right side |
| Slide | Space, S, down or Shift | Bottom face button or right trigger | Hold the middle |
| Tuck | W or up | Left trigger or D-pad up | Lift all thumbs |
| Pause | Escape or P | Start | Button |
| Same ride again | R | Top face button | Button in the menus |
| Next ride after the finish | N | Right face button | Button |
| Toggle sound | M | On-screen button | Button |

- **The start screen** draws each road from above, with its length, your best time and Remy's. The line of the road you picked fills while it is being made. Start may be pressed before that, and the ride opens when the road is ready.
- **The strip on the left** shows the next 210 metres of road. A bend turns orange when you are too fast to roll through it, and red when even a slide will not hold you.
- **Points** come from long slides, from passing close to cars, from rocks and cones you clear, from the clock, and from Remy. Things done soon after each other build a multiplier.
- **Remy** aims for a set time. Until you have a time of your own it is one that a new rider can beat. After that he wants to be a little faster than your best, down to the limit of what the road allows.
- **After a fall** one line says what threw you: the edge, a rock, Remy, or a car, and then whether you met it head-on, from behind or at its side. Until you have a time on that road it also says what would have helped at the edge or with a car. The same ride, with the same traffic, starts again by itself. Press Enter during the fall to go sooner.

Best times and the last road stay in this browser when storage is available. Without WebGPU, when the graphics card cannot be started, or when part of the game did not arrive, the start screen says which of them it is and what to try.

## How it is built

The rules know nothing of the picture, and the picture decides nothing.

1. **Road.** [road.ts](src/road/road.ts) turns a list of straights and bends into a line with a place and a heading for every metre. Everybody on the road is two numbers: metres along it (`s`) and metres to the right of its middle (`u`). [courses.ts](src/road/courses.ts) lists the roads that exist. The rules, the land, the strip in the HUD and the choice on the start screen all read the same list.
2. **Ride.** [ride.ts](src/ride/ride.ts) is one ride as a tree of nodes at 60 ticks a second. [Works](src/ride/works.ts) are the rocks and cones, [Traffic](src/ride/traffic.ts) adds a node for every driver, and [Duel](src/ride/duel.ts) holds the [player](src/ride/player.ts) and [Remy](src/ride/rival.ts) and lets them meet each other, the cars and the edge of the road. [Score](src/ride/score.ts) counts points and [Coach](src/ride/coach.ts) warns of bends. They run in this order, so the score always counts what came of the same tick. How a board moves and how a body falls are plain functions in [skate.ts](src/ride/skate.ts) and [crash.ts](src/ride/crash.ts). A ride is started with a number, and the same number and the same keys give the same ride. [contract.ts](src/ride/contract.ts) is all the other parts may know of it: what the ride offers and the messages it sends.
3. **Page.** [game.ts](src/game/game.ts) is the root node of the page: the screens, the records and the countdown between two rides. Its child [Roads](src/game/roads.ts) picks and loads a road. Its child [Run](src/game/run.ts) is one ride with its words and its sounds. It opens the ride as a session of its own, so a pause simply does not advance it, and a new key frees the old run and adds the next. The demo behind the start screen is the same ride with a [pilot](src/ride/pilot.ts) at the keys. [rival.ts](src/game/rival.ts) sets the time Remy aims for. What the page needs of the browser is one service, [Platform](src/game/platform.ts), so the stories run without one.
4. **Screens.** [screen.ts](src/web/screen.ts) and [hud.ts](src/web/hud.ts) are views of the page and of the run. They read the nodes and give HTML and SVG, and decide nothing. They only run after a tick. [map.ts](src/web/map.ts) draws the road from above.
5. **World.** [src/world](src/world) says with [`@arcadekit/gpu`](../../packages/gpu/README.md) what there is, who looks at it and what it looks like, with its own shaders and models. Nothing is downloaded but code, one font and [rider.bin](src/world/rider/rider.bin) (0.5 MB), the bodies and clothes of the two skaters: the land, the plants and the textures are made while the game loads. [tools/README.md](tools/README.md) tells how that file is made. What a road looks like is its [theme](src/world/themes.ts): the shader of its soil, its plants, its grass, what stands beside it and whether it has a sea. A theme gives data and functions, and the engine draws them.
6. **Sound.** Every sound is made from noise and oscillators while the start screen is already there. [graph.ts](src/web/sound/graph.ts) keeps the wheels, the wind, Remy and three cars playing and moves them with the ride. [places.ts](src/web/sound/places.ts) says what each road adds: sea and gulls at the cape, a singing wind and the echo of both walls in the cut, birds and muffled air in the grove, and gravel or needles under wheels at the edge. [seams.ts](src/web/sound/seams.ts) finds the cracks that the shader paints, so a tick is heard where one is passed. [falls.ts](src/web/sound/falls.ts) is the score of every kind of fall: first the hollow bonnet, the dull tailgate, the rattling door or the board, louder the faster he met it, and then the body at the moment it comes down in the picture, on asphalt or beside it. Remy's falls are heard from where he is. The tyres of a car that brakes as hard as it can are heard too. [sound.ts](src/web/sound.ts) plays the short cues on Arcadekit's mixer.
7. **Entry.** [main.ts](src/web/main.ts) opens the world and the audio device in one scope, attaches the screen with the `Platform` of the browser, and only then makes the sounds and drives the clock. Closing the page closes the scope, and with it the device, the sound and every listener.

## How the picture is made

`@arcadekit/gpu` draws everything on the screen. Each course shares one compiled picture across runs. Rendering nodes supply the eyes and moving objects, and the course supplies the terrain and shader tables.

- **What it is given.** [given.ts](src/world/given.ts) names all that a picture is drawn from: six eyes, the lists of what stands and moves, the tables and the painted surfaces. A shader reads them by these names, as in `frame.wind` or `tables.dither`.
- **Who looks.** `camera` sees the solid world. `clear` sees what one looks through, such as wires, smoke and halos, and its image is laid over the other one. Four suns see what throws shade: `body` around the rider, `near` and `wide` around the road ahead, and `still` over the whole course.
- **What it looks like.** Each part of the world has a file that returns its things: [land.ts](src/world/land.ts), [solid.ts](src/world/solid.ts), [grass.ts](src/world/grass.ts), [riders.ts](src/world/riders.ts), [cars.ts](src/world/cars.ts), [sea.ts](src/world/sea.ts), [wires.ts](src/world/wires.ts) and [dust.ts](src/world/dust.ts). [post.ts](src/world/post.ts) is the chain of paints from what the camera saw to the finished picture: air, sun shafts, a memory of earlier pictures against jagged edges, motion blur, glow and exposure.
- **Shaders.** They are `.wgsl` files. [code.ts](src/world/code.ts) turns one into a piece of code for the package and gives it only the names that its text reads.
- **One moment.** [engine.ts](src/world/engine.ts) builds a course once. Its `step` advances both bodies together so that one can fall against the other. The chase camera, cloth, smoke and shadows all use that same moment.

The surfaces and the sky are painted once while a course loads, on a graphics device of their own ([bake.ts](src/world/bake.ts)). The package then gets them as finished images.

## How it plugs into the page

[Page](src/web/page.ts) adds the game and keeps a `Scenery` node for the active road with `Node.each`. Within it, a second `Node.each` uses the identity of the run. Restarting the same ride replaces its followers while keeping the canvas, the compiled picture and its GPU buffers.

```ts
const picture = Browser.surface(Page, { size: "fill" })
h.viewport(picture, { label })
```

- **Following the ride.** `Seat` follows the session with `Node.follow(Ride, RideView, { in: match })`. The ride view follows the player, Remy, roadworks and each driver. A car enters with its driver and takes its suspension, wheels, glass and lamps with it when it leaves.
- **Drawing the world.** [picture.ts](src/world/picture.ts) gives `Gpu.show` a mix of fixed data, readings and `Gpu.fromNodes`. The chase camera and four sun maps use `Gpu.look`. The [riders](src/world/riders.ts), [cars](src/world/cars.ts) and sea use `Node3D.bind` and `Gpu.row`. The terrain, vegetation, particles and bone transforms stay in batches.
- **Between ticks.** `Node.frame` samples the display clock. When the surface draws, `Node.between` blends each follower’s observations and `Browser.screen` supplies the aspect ratio. The first reading steps the shared physics once for that draw. The [benchmark](bench/bench.ts) supplies a scripted ride and clock to the same rendering nodes.
- **Loading.** A course is far too much to make in the first frame. [world.ts](src/world/world.ts) gives the game a `load` effect. Another road is loaded while the old one stays in the picture, and is let go when the first ride on the new one is there.
- **A lost device.** The browser may take the graphics device away at any time. The package loads the picture again, and the ride goes on.
- **Slow machines.** The entry hands every frame interval to [pixels.ts](src/world/pixels.ts), which draws fewer pixels when pictures come late, and tries more again after a long smooth stretch. Text and strip stay sharp, because they are HTML and SVG.

## Test and customize

After the library build, run these independently from the repository root.

```sh
pnpm --filter @arcadekit/last-light test
pnpm --filter @arcadekit/last-light typecheck
pnpm --filter @arcadekit/last-light build
```

[Rendering stories](test/picture.test.ts) check the camera and rows between ticks, follow cars as they enter and leave, and verify which nodes survive a restart or road change. [Ride stories](test/ride.test.ts) test the rules. [Road tests](test/road.test.ts) measure every road and send the autopilot and Remy down each of them twenty times. [Game stories](test/game.test.ts) press real keys and test the choice of a road, start, pause, falls, restarts, the finish and the records, without a GPU. [Fall stories](test/fall.test.ts) throw riders off their boards at rails, poles, stones and cars, [tests of what stands beside the road](test/beside.test.ts) see that a body stops where the picture shows something, and [pose tests](test/pose.test.ts) look for limbs inside each other and inside cars. [Rider tests](test/riders.test.ts) move both bodies as the game does, without a graphics card. [Grass tests](test/grass.test.ts) follow the trail that a body leaves. [Sound tests](test/sound.test.ts) check levels, loops and seams as numbers. `pnpm exec vitest run --project e2e test/last-light.e2e.mjs` builds the game, rides it in Chromium with a software renderer, and checks what a browser without WebGPU is told. `node bench/shot.mjs out.png "s=300&v=24"` draws one moment of a ride to a file, which is the quickest way to work on the picture. `course=canyon` or `course=forest` picks another road.

To add a road, write its course next to [coast.ts](src/road/coast.ts) and add its name to `courses.ts`. The compiler then asks for the rest: its traffic in [plans.ts](src/ride/plans.ts), Remy's times in [rival.ts](src/game/rival.ts), its look in [themes.ts](src/world/themes.ts) and its sound in [places.ts](src/web/sound/places.ts). The start screen offers it by itself. Change the storage key in [services.ts](src/web/services.ts) when old times are no longer comparable.

Fontsource supplies Archivo under the SIL Open Font License.

Inspired by Low Sun by Brandon Galang (@brandongalang). The bodies of the skaters are shaped from the MakeHuman base body (CC0 1.0). All other models and all code, textures and sounds here are original.
