# Afterglow

![A white and orange craft chasing seven rivals along a glowing road above the clouds](../../apps/docs/public/covers/afterglow.jpg)

Eight craft race three laps on a road above a sea of clouds. Everything you see and hear is made by code when the page opens. There is not one image, model or sound file in the package.

```sh
pnpm install && pnpm run build                    # once, at the workspace root
pnpm --filter @arcadekit-examples/afterglow dev
```

| | Keys | Gamepad | Touch |
| --- | --- | --- | --- |
| Steer | ← → or A D | Left stick | Hold a side |
| Burn the reactor for speed | Space, ↑ or W | A or right trigger | Hold both sides |
| Airbrake into a corner | ↓, S or Shift | X or left trigger | |
| Rewind four seconds, three times a race | R | Y | ↺ |
| Pause | Esc or P | Start | II |
| Restart or quit, while paused | T or Q | X or B | On the page |

The reactor fills in a rival's wake and on the green lanes. Fly it empty and it goes out for a while.

## Find your way around

Dependencies point one way, from the top of this list to the bottom. The race knows nothing of pictures, sound or menus.

| Folder | Holds |
| --- | --- |
| [`src/main.ts`](src/main.ts) | The page. It provides every service the game needs, and nothing else does |
| [`src/view/`](src/view) | What you see. [`game.ts`](src/view/game.ts) puts the canvas, the [instruments](src/view/hud.ts) and the [pages](src/view/pages.ts) together, and [`stage/`](src/view/stage) draws the race |
| [`src/game/`](src/game) | The game around the race: which page is up, pause, rewind and records |
| [`src/sound/`](src/sound) | A [synthesizer](src/sound/synth.ts), the [score](src/sound/score.ts) written for it and the [scene](src/sound/sound.ts) that plays it |
| [`src/race/`](src/race) | The rules, as a simulation scene with an ECS world |
| [`src/controls.ts`](src/controls.ts) | Every action with its keys, buttons and touch zones |
| [`src/track/`](src/track) | Courses as short lists of knots, and the road built from them |

Read [`race/race.ts`](src/race/race.ts), [`game/game.ts`](src/game/game.ts) and [`view/stage/stage.ts`](src/view/stage/stage.ts) in that order and you have seen the whole game once.

## How it uses Arcadekit

**The race is data.** [`Race`](src/race/race.ts) is a simulation scene. Its state is a handful of numbers per craft in ECS components, and [systems](src/race/systems) turn one tick into the next. The same seed and the same input always give the same race. The road is far too big to keep in that state, so the state only names it.

**The autopilot flies through the same door as you.** [`pilots.ts`](src/race/systems/pilots.ts) writes a `Helm` for every craft, from your controls or from the racing line. No rule after it can tell which.

**One race, three uses.** [`game.ts`](src/game/game.ts) opens the race with `Session.local`. The title runs it with nobody at the controls. A pause freezes it.

**Rewind is a dozen lines.** While you race, the game keeps a checkpoint of the session every half second. To rewind, it opens a new session that resumes from the oldest one. Nothing in the race had to be written for this.

**Rules announce, others react.** Systems emit messages such as `Struck` and `Lapped`. The [sound scene](src/sound/sound.ts) turns them into cues, the game turns `Finished` into results, and the race knows neither.

**Views read and never decide.** [`Stage`](src/view/stage/stage.ts) turns the world of the race into a Three.js scene. The one thing it writes is the inputs of its hand-made shaders, all in one function. It draws between two ticks with `h.alpha`, so 60 ticks a second look smooth on any display. The canvas belongs to the game and not to a race, so a new race or a rewind keeps the graphics device and its shaders.

**The picture is a graph.** [`lens.ts`](src/view/stage/lens.ts) declares motion blur, bloom, light shafts, tone mapping and antialiasing as passes of a `RenderGraph`. `Quality.adaptive` lowers the resolution when frames run late.

**Records survive.** [`records.ts`](src/game/records.ts) saves the best times through `Save` with a schema. Two tabs that finish at once both keep their better times.

## Change something

- **How it feels:** speed, grip, the reactor and the rails are all numbers in [`handling.ts`](src/race/handling.ts).
- **A new course:** add its knots to [`courses.ts`](src/track/courses.ts) and its light to [`palette.ts`](src/view/stage/palette.ts). The compiler asks for both. The tests check that a craft can fly it.
- **A new rule:** add a system in [`systems/`](src/race/systems) and list it in `Race`.

## Tests

`pnpm test` runs without a browser. [`track.test.ts`](test/track.test.ts) checks the shape of the roads, [`race.test.ts`](test/race.test.ts) flies craft with `Story.simulate`, [`sound.test.ts`](test/sound.test.ts) listens to every sample, and [`game.test.ts`](test/game.test.ts) presses buttons in the whole game from the title to the results. The repository also opens the built page in Chromium in [`afterglow.e2e.mjs`](../../test/afterglow.e2e.mjs).
