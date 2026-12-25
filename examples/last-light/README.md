# Last Light

A downhill longboard race at the end of the day, against one rival, drawn with WebGPU. The hill pulls you along. You steer, you tuck to go faster, and you throw the board sideways to get slow enough for the next bend. A ride down Cape Road takes about fifty seconds.

## Play

Run from the repository root with Node 24 and pnpm 11. Use a browser with WebGPU.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm --filter @arcadekit/last-light dev
```

| Action | Keyboard | Standard gamepad | Touch |
| --- | --- | --- | --- |
| Start, ride on, next ride | Enter or Space | Bottom face button | Buttons |
| Steer | A / D or left / right | Left stick or D-pad | Hold the left or right side |
| Slide | Space, S, down or Shift | Bottom face button or right trigger | Hold the middle |
| Tuck | W or up | Left trigger or D-pad up | Lift all thumbs |
| Pause | Escape or P | Start | Button |
| Same ride again | R | Top face button | Button in the menus |
| Next ride after the finish | N | Right face button | Button |
| Toggle sound | M | On-screen button | Button |

- **The strip on the left** shows the next 210 metres of road. A bend turns orange when you are too fast to roll through it, and red when even a slide will not hold you.
- **Points** come from long slides, from passing close to cars, from rocks and cones you clear, from the clock, and from Remy. Things done soon after each other build a multiplier.
- **Remy** aims for a set time. Until you have a time of your own it is one that a new rider can beat. After that he wants to be a little faster than your best, down to the limit of what the road allows.
- **After a fall** the same ride, with the same traffic, starts again by itself. Press Enter during the fall to go sooner.

Best times stay in this browser when storage is available.

## How it is built

The rules know nothing of the picture, and the picture decides nothing.

1. **Road.** [road.ts](src/road/road.ts) turns a list of straights and bends into a line with a place and a heading for every metre. Everybody on the road is two numbers: metres along it (`s`) and metres to the right of its middle (`u`). [courses.ts](src/road/courses.ts) lists the roads that exist. The rules, the land, the strip in the HUD and the choice on the start screen all read the same list.
2. **Ride.** [ride.ts](src/ride/ride.ts) is one ride as a `Scene.simulation` at 60 ticks a second: [skating](src/ride/skate.ts), [traffic](src/ride/traffic.ts), [rocks and cones](src/ride/works.ts), [contacts](src/ride/contact.ts), [points](src/ride/score.ts) and [Remy](src/ride/rival.ts). It is started with a number, and the same number and the same keys give the same ride. [contract.ts](src/ride/contract.ts) is all the other parts may know of it: its state and the messages it sends.
3. **Game.** [game.ts](src/game/game.ts) holds everything around a ride: the screens, the records, the countdown between two rides and the words over the picture. It runs the ride as a child session, so a pause simply does not advance it, and a new key starts it again. The demo behind the start screen is the same ride with a [pilot](src/ride/pilot.ts) at the keys. [rival.ts](src/game/rival.ts) sets the time Remy aims for.
4. **Screens.** [screen.ts](src/web/screen.ts) and [hud.ts](src/web/hud.ts) are pure functions from the state to HTML and SVG. They only run after a tick. [map.ts](src/web/map.ts) draws the road from above.
5. **World.** [src/world](src/world) is a small WebGPU engine written for this game, with its own shaders and models. Nothing is downloaded but code and one font: the land, the plants, the riders and the textures are made while the game loads.
6. **Sound.** [sound.ts](src/web/sound.ts) makes the wheels, the wind and the cars from noise and oscillators.
7. **Entry.** [main.ts](src/web/main.ts) opens the world and the sound in one scope, attaches the screen and drives the clock. Closing the page closes the scope, and with it the device, the sound and every listener.

## How the renderer plugs into Arcadekit

`Renderer.define` turns any drawing code into a renderer that Arcadekit views can use. It takes a vocabulary, which is what a view may say, and a way to open a canvas. This renderer has a vocabulary of one word:

```ts
const draw = {
  ride: (key: string, state: SceneState) => ({ key, state })
}
const renderer = Renderer.define({
  draw,
  open: canvas => Effect.acquireRelease(
    Effect.try({
      try: () => ({
        present(batches, _foreground, time) {
          const state = batches[0]?.nodes[0]?.state
          if (state) engine.draw(context, state, time / 1000)
        }
      }),
      catch: unavailable
    }),
    () => release(canvas)
  )
})
```

A view then describes the picture with that word. It runs for every frame, between two ticks, and `h.lerp` reads a number at that moment:

```ts
const ride = renderer.scene(RideLogic).make({
  uses: [Game],
  view: (h, m) => h.ride("ride", sceneOf(h.lerp, m, course, rideId))
})
```

- **Placing it.** `h.viewport(picture)` puts the canvas into the HTML view, and Arcadekit opens and closes the renderer with it.
- **One canvas for every ride.** A canvas lives as long as the session its view belongs to. `picture` is therefore a view of the game, which stays, and shows the ride as a child. A restart changes the ride and keeps the canvas.
- **Loading.** A course is far too much to make in the first frame. [world.ts](src/world/world.ts) gives the game a `load` effect besides the renderer, and the game waits for it on the loading screen.
- **A lost device.** The browser may take the device away at any time. The world then builds the course again behind the canvas, and the ride goes on.
- **Slow machines.** The entry hands every frame interval to `Quality.adaptive`, which lowers the resolution of the picture. Text and strip stay sharp, because they are HTML and SVG.

## Test and customize

After the library build, run these independently from the repository root.

```sh
pnpm --filter @arcadekit/last-light test
pnpm --filter @arcadekit/last-light typecheck
pnpm --filter @arcadekit/last-light build
```

[Ride stories](test/ride.test.ts) test the rules. [Game stories](test/game.test.ts) press real keys and test start, pause, falls, restarts, the finish and the records, without a GPU. `node bench/shot.mjs out.png "s=300&v=24"` draws one moment of a ride to a file, which is the quickest way to work on the picture.

To add a road, write its plan next to [coast.ts](src/road/coast.ts) and add it to `courses.ts`. The compiler then asks for the rest: its traffic in [plans.ts](src/ride/plans.ts) and Remy's times in [rival.ts](src/game/rival.ts). As soon as there are two roads, the start screen offers a choice. Change the storage key in [services.ts](src/web/services.ts) when old times are no longer comparable.

Fontsource supplies Archivo under the SIL Open Font License.

Inspired by Low Sun by Brandon Galang (@brandongalang). All code, models, textures and sounds here are original.
