---
title: "Running a game"
description: "Start a game with Driver.run and your platform's runMain. Learn how to run in a page and under Node, tick only when needed, and step an app by hand."
---

**`Driver.run`** runs a game until it is interrupted. Your platform's `runMain` starts it: `Browser.runMain` in a page, and `NodeRuntime.runMain` under Node. A UI that starts, pauses, and stops runs of a game uses **`Driver.start`**, which hands back the run.

## Run a game in a page

```ts
import { App, Driver, Plugin, Seed } from "arcadekit";
import { Browser } from "arcadekit/Browser";

const Game = Plugin.make("game/Game", {});

const canvas = document.querySelector("canvas")!;

Browser.runMain(
  Driver.run(App.define({ plugins: [Game] }), { hz: 60 }).pipe(
    Seed.withSeed(1)
  ),
  { target: canvas, preventDefault: ["Space", "ArrowUp", "ArrowDown"] }
);
```

`Driver.run` makes the app from two things:

- The game, which `App.define` makes from its plugins, systems, and handlers. It is the same every time it is played.
- How this run of it starts: `Seed.withSeed` for a new game, or a `save` to continue one, among its options as `App.make` takes them. With neither, the run draws a fresh seed.

On each repaint, it runs the ticks that are due at `hz`, then the frame stage. It never completes on its own. When it is interrupted, or a tick or a frame fails, it closes the app. Its options:

| Option | Default | Description |
| --- | --- | --- |
| `save` | None | A save to continue from. A new game takes its seed from `Seed.withSeed` instead |
| `hz` | Required | The ticks per second, whatever the frame rate |
| `ticks` | `"always"` | `"whenNeeded"` ticks only while the game changes. See [tick only when needed](#tick-only-when-needed) |
| `maxStepsPerCall` | `5` | The most ticks that one frame runs after a freeze. The loop drops the ticks still owed |

`Browser.runMain` is the page's `runMain`. It reports failures, and it provides the page's display and devices to the whole program. The loop follows `requestAnimationFrame`, and the input stage reads the keyboard, the pointer, and the gamepads. Its options:

| Option | Default | Description |
| --- | --- | --- |
| `target` | The window | The element the pointer is pressed on and measured from |
| `pointerLock` | `false` | Whether a press on `target` locks the pointer there, for a camera turned with the mouse. See [mouse look](devices.md#turn-the-camera-with-the-mouse) |
| `preventDefault` | None | The codes of the keys whose default action is prevented, such as the arrows and the space bar, which scroll the page |
| `deadzone` | `0.1` | How far a stick must move to register |
| `sounds` | None | The page's sounds by name, for the page's lifetime. `false` opens no sound at all. See [playing sound in a page](sound-in-a-page.md) |
| `volume` | `1` | The master volume |
| `whenHidden` | `"pause"` | What the game does while the page is hidden. `"play"` keeps a session playing in a background tab. See [keep playing in a background tab](sessions.md#keep-playing-in-a-background-tab) |

When the page closes, `Browser.runMain` interrupts the game. The loop stops requesting frames, `Driver.run` closes the app, and the plugins release their resources.

The loop keeps to these rules:

- The first frame draws the game as it is and runs no tick. The loop counts time from it.
- While the tab is hidden, the loop requests no frames, and the hidden time doesn't count. The input stage runs nothing, and the music waits with the page's audio, which sleeps. When the tab returns, the game resumes where it was: its first frame runs no tick, and the game holds what the devices hold then, with no press and no release. A key pressed while the tab was hidden and still held is held, and was never pressed. A key let go then is up, and was never released. With `whenHidden: "play"`, the loop goes on while the tab is hidden.
- After a freeze while the tab stays visible, the loop runs at most `maxStepsPerCall` ticks and drops the rest.
- If a tick or a frame fails, the loop stops and the program fails with what it failed with: what the game's systems fail with, which a program catches by its tag. A defect, such as a call made where it may not be, kills it.

Given a `save`, the app resumes from it instead of starting fresh. Making it can fail with `Save.LoadRefused`, and `Driver.run` fails with whatever making the app fails with. See [saving and loading](saving-and-loading.md).

Provide the services your game needs to `Driver.run`, as in `Driver.run(...).pipe(Effect.provide(Screen.layer))`. A missing service is a compile error. Provide them to `Driver.run` as a whole, not to a part of it. A layer releases what it acquires when the effect it was provided to ends, so a layer provided to the whole program lasts as long as the game. `Browser.layer` acquires nothing itself. The app opens the page's devices in a scope of its own, and `Sound.plugin` opens the page's sound there too. The app lets go of both when it is closed.

## Use the app while it runs

`Driver.start` starts a run and hands it back, with the app it made. A program that does something with the app while the game plays starts the run, then yields what it does:

```ts
import { Action, App, Driver, Plugin } from "arcadekit";
import { Browser } from "arcadekit/Browser";
import { Effect } from "effect";

const NewGame = Action.define("game/NewGame");
const newGame = Action.handler(NewGame, function* () {});
const Game = Plugin.make("game/Game", { handlers: [newGame] });

Browser.runMain(
  Effect.scoped(
    Effect.gen(function* () {
      const run = yield* Driver.start(App.define({ plugins: [Game] }), {
        hz: 60,
      });
      yield* run.app.enqueue(NewGame);
      return yield* run.join;
    })
  ),
  { target: document.querySelector("canvas")! }
);
```

Each method of an app returns an Effect, which a program and a test yield. The run belongs to the program's scope, and `join` waits for it to end: the program fails with what a tick or a frame fails with.

- A UI doesn't need the app. A game's menus and HUD are built with Effect UI, whose canvas starts, pauses and replaces runs as its Model says, and reads their views and sends their actions. See [a UI](ui.md).
- The page hands the browser's console the app's methods with `runSync`. See [inspect an app](debugging.md#inspect-an-app).

## Start, pause, and stop a run

A title screen starts a run when the player picks Play. A pause menu pauses the run and resumes it, and Quit stops it and goes back to the title, where Play starts another. `Driver.start` starts a run and hands it back, and its `pause`, `resume` and `stop` are Effects:

```ts
import { App, Driver, Plugin, Seed } from "arcadekit";
import { Browser } from "arcadekit/Browser";
import { Effect } from "effect";

const Game = Plugin.make("game/Game", {});
const Catch = App.define({ plugins: [Game] });

Browser.runMain(
  Effect.scoped(
    Effect.gen(function* () {
      const run = yield* Driver.start(Catch, { hz: 60 }).pipe(Seed.withSeed(1));
      // A minute in, the game rests for five seconds.
      yield* Effect.sleep("1 minute");
      yield* run.pause;
      yield* Effect.sleep("5 seconds");
      yield* run.resume;
      return yield* run.join;
    })
  ),
  { target: document.querySelector("canvas")! }
);
```

A UI built with Effect UI calls none of these itself: [its canvas](ui.md#put-the-runs-on-a-canvas) starts a run when its Model names one, pauses it while its Model says, and stops it when the Model names another or none.

`Driver.start` makes the app and runs it as `Driver.run` does, in the background of the scope it is started in. It succeeds with the run once the app is made. It takes the options of `Driver.run`, and fails with what making the app fails with. The run it hands back has these members:

| Member | What it does |
| --- | --- |
| `app` | The app the run made |
| `ui` | The bridge the app hands its UI, for a game with `View.plugin`: its views as `changes`, its events as `events`, and `send`. `undefined` for a game without it |
| `pause` | Pauses the run. No tick runs, and neither does the input stage. The frame stage runs each frame |
| `resume` | Resumes the run. The time it was paused doesn't count |
| `paused` | Whether the run is paused |
| `setAside` | Hides the run's display, for another run to play in its place: the run does what it does while its tab is hidden. See [play a match in a second run](#play-a-match-in-a-second-run) |
| `bringBack` | Shows the run's display again, unless the tab hides it: the run goes on where it stood, as when its tab returns |
| `aside` | Whether the run is set aside |
| `stop` | Stops the loop and closes the app |
| `join` | Waits for the run to end. It fails with what a tick or a frame fails with, and is interrupted when the run is stopped |

- The run belongs to the scope it is started in. Here that is the program's scope, which `Effect.scoped` gives the program, and which `Browser.runMain` closes when the page closes, so a run still playing then is stopped.
- `pause`, `resume`, and `stop` are Effects, as an app's methods are. `pause` and `resume` finish at once. Making an app and closing it can wait on what its plugins acquire and release.
- A paused run runs no tick and no input stage, so the game stands still. Its frame stage runs each frame, with `Frame.time` and `Frame.delta` going on and `Frame.alpha` held, so a sky or a camera that a frame system animates goes on behind a pause menu. The app stays open: it still listens to the devices, and its sound goes on, music included.
- A key pressed while the run is paused reaches the game when it resumes. The first tick after `resume` reads it as pressed.
- The game doesn't catch up on the time it was paused. Ticks are owed again from the first frame after `resume`.
- When a tick or a frame fails, the run closes its app, and only `join` hears of it. Yield `join` where the page handles a run that ended, as the next example does.

## Run two games on one page

A page can run a second game beside the first, such as a lesson's demo. Start both in one scope:

```ts
import { App, Driver, Plugin, Seed } from "arcadekit";
import { Browser } from "arcadekit/Browser";
import { Effect } from "effect";

const Game = Plugin.make("game/Game", {});
const Catch = App.define({ plugins: [Game] });

const lesson = document.querySelector<HTMLElement>("#lesson")!;

Browser.runMain(
  Effect.scoped(
    Effect.gen(function* () {
      const game = yield* Driver.start(Catch, { hz: 60 });
      const demo = yield* Driver.start(Catch, { hz: 60 }).pipe(
        Seed.withSeed(7),
        Effect.provide(
          Browser.layer({
            target: lesson.querySelector("canvas")!,
            window: lesson,
            gamepads: () => [],
            sounds: false,
          })
        )
      );
      return yield* Effect.raceFirst(game.join, demo.join);
    })
  ),
  { target: document.querySelector("#game")! }
);
```

Each run has its own app and its own loop, and pausing or stopping one leaves the other as it is. Both follow the page's display: each asks for its own frame on every repaint, and both wait while the tab is hidden. The program waits on both runs' `join`, so the first failure of either ends the program, which stops the other, and `Browser.runMain` reports it.

The two runs share the page's devices and its sound:

- Each app listens to the devices for itself, from when it is made until it is closed. Under one `Browser.runMain`, a key pressed on the page reaches both games, both read the gamepads, and the pointer is measured from the one `target`.
- To give the demo devices of its own, provide `Browser.layer` to its `Driver.start` with options of its own, as above. A game gets what is provided nearest to it. With its own `window`, the demo hears a key only while the focus is in its element, and the pointer only as it moves over its element. With its own `target`, a press counts only on its canvas, measured from there. `gamepads: () => []` leaves the gamepads to the game.
- Both play through the page's sound, the one that `Browser.runMain` provides: one audio context, which opens with the first app that has `Sound.plugin` and closes with the last. With `sounds: false`, the demo's own layer opens no second one, and the demo plays through the page's sound.
- Pausing a run doesn't quiet the page's sound. Its music goes on until the run resumes and the game changes it, or the run stops.

## Play a match in a second run

A program runs its own game first, such as a menu or free play. Its player then plays a match, in a second run, and comes back after it. A paused run still draws each frame, so a paused menu would draw over the match. Set the program's own run aside instead, and bring it back when the match ends:

```ts
import { App, Driver, Plugin, Seed } from "arcadekit";
import { Browser } from "arcadekit/Browser";
import { Effect } from "effect";

const Game = Plugin.make("game/Game", {});
const FreePlay = App.define({ plugins: [Game] });
const Match = App.define({ plugins: [Game] });

Browser.runMain(
  Effect.scoped(
    Effect.gen(function* () {
      const own = yield* Driver.start(FreePlay, { hz: 60 }).pipe(
        Seed.withSeed(1)
      );
      // A minute in, the player plays a match of five minutes.
      yield* Effect.sleep("1 minute");
      yield* own.setAside;
      const match = yield* Driver.start(Match, { hz: 60 }).pipe(
        Seed.withSeed(2)
      );
      yield* Effect.sleep("5 minutes");
      yield* match.stop;
      yield* own.bringBack;
      return yield* own.join;
    })
  ),
  { target: document.querySelector("canvas")! }
);
```

The match can be a session connected to its peers, which `Driver.start` takes as it takes a game.

A run set aside is a run whose display the program hides, as a hidden tab hides it. It does what a run does [while its tab is hidden](#run-a-game-in-a-page), and `bringBack` shows it again, unless the tab hides it still:

- It asks for no frame, so no tick, no input stage and no frame stage runs, and only the match draws on the canvas. Its app stays open, and its world stays as it was.
- It comes back where it stood, paused if it was. No tick is owed for the time away: its first frame back runs no tick, and `Frame.time` goes on from where it stopped.
- It keeps what stopping it would lose, even with a save: what its plugins' layers acquired, such as a renderer, what its frame stage counts, and the fields that no save holds, made with `Field.transient`.
- When it comes back, the game holds what the devices hold then, with no press and no release. A key pressed during the match and still held is held, and was never pressed. A key let go during the match is up, and was never released.
- Its music falls silent at once, and a cue already sounding plays to its end. The page's audio is awake while the match plays, so the music doesn't wait with it as it does for a hidden tab. From its first frame back, its music plays what the game asks for then, from the top of the track, even after the match played on the same channel and closed. A track that played once isn't played again.
- The page's sound knows which run told a channel last, and drops a silence from a run that didn't. Set aside once the match plays on a channel they share, such as the `"music"` of `Sound.music`, a run leaves the match's music playing. Brought back before the match stops, as a menu that fades in under the match's last second, its music takes the channel over from its first frame back, and plays on when the match stops.
- A plugin of the game's that does something of its own while its run is hidden, such as a renderer that lets go of its canvas, reads `Driver.Display` in its layer. It is the display of the run, hidden while the tab is and while the run is set aside.
- Set aside a run of the program's own, not a session. A session's peers wait for its ticks.
- Once it has stopped, it is no longer aside, and setting it aside does nothing.

## Run a game under a Content Security Policy

arcadekit generates no code from strings. It uses no `eval` and no `new Function`, so a page whose policy omits `'unsafe-eval'` runs a game unchanged.

## Run a game under Node

The same game runs under Node without `arcadekit/Browser`. There, the display is a timer:

```ts
import { NodeRuntime } from "@effect/platform-node";
import { App, Driver, Plugin } from "arcadekit";

const Game = Plugin.make("game/Game", {});

NodeRuntime.runMain(Driver.run(App.define({ plugins: [Game] }), { hz: 60 }));
```

`NodeRuntime.runMain` interrupts the game when the process is told to stop, and `Driver.run` closes the app as it does in a page. A server, a replay, or a test never imports `arcadekit/Browser`, so it needs no `@effect/platform-browser`.

## Tick only when needed

A turn-based game, a puzzle, or a menu has nothing to do between moves. Ticking 60 times a second anyway runs its systems, advances its time, and fills its log with hash checks for nothing. With `ticks: "whenNeeded"`, the loop draws every frame but ticks only while the game changes:

```ts
import { App, Driver, Field, Plugin, Singleton, System, Time } from "arcadekit";
import { Browser } from "arcadekit/Browser";

const Clock = Singleton.define("chess/Clock", { left: Field.f32 }, { left: 0 });

// The game ticks while the clock runs, since each tick changes it.
const Countdown = System.tick("chess/Countdown", function* () {
  const clock = yield* Singleton.Write(Clock);
  if (clock.left > 0) {
    clock.left = Math.max(0, clock.left - (yield* Time).delta);
  }
});

const Chess = Plugin.make("chess/Chess", {
  systems: [Countdown],
});

const board = document.querySelector("canvas")!;

Browser.runMain(
  Driver.run(App.define({ plugins: [Chess] }), { hz: 60, ticks: "whenNeeded" }),
  { target: board }
);
```

- The input stage runs every frame. A key press, a UI button, or a network message is received in the frame it arrives, and the tick it requests runs in that frame.
- The app ticks at `hz` while `app.settled` is false. Then it rests. No tick runs, and game time doesn't advance.
- `app.settled` is false while the last tick changed more than the game's time. It is also false while work is pending: an action to apply, an action dispatched since the last tick, a state to enter, a fiber that is due, or an event that some system hasn't read.
- A running countdown or a body in flight keeps the game ticking for as long as it moves, and the game declares nothing for it. The game rests after the first tick that changes nothing.
- From the first time `app.settled` is read, the app hashes its world after each tick to tell whether the tick changed it. The hash costs about 10 µs for a thousand entities and 0.9 ms for a hundred thousand. A game that ticks in real time never reads `app.settled`, and pays nothing.
- A newly created app isn't settled. It runs one tick, and rests after it if that tick changed nothing.
- A save holds whether the game was at rest. An app made from a save of a game at rest, with `App.make(game, { save })`, is at rest too, and so is one that loads it with `Save.load(app, save)`: it runs no tick before its player's first action, so it goes on tick for tick as the game it was saved from.
- The frame stage runs every frame, at rest too, with a `Frame.alpha` of 1, so interpolated drawing draws the game where it is.
- Resting isn't part of the game. A recording holds the actions, their ticks, and the tick the game had reached. A replay runs them back to back and ends on the same hash.
- A frame of a game at rest, with device input, a state, and a view, costs about 5 µs. It reads the devices, checks the app, and runs the frame stage.
- A system that draws from `Random` every tick changes the world every tick, so the game never rests. Draw only when something happens.
- Game time doesn't advance at rest. A system that waits for a moment of game time by comparing it with `Time`, and writes nothing while it waits, never reaches that moment. Count down in the world instead, as `Countdown` does.

## Step an app by hand

A test, a tool, or a turn-based game can step its app itself:

```ts
import { App, Driver, Plugin } from "arcadekit";
import { Effect } from "effect";

const Game = Plugin.make("game/Game", {});

const program = Effect.gen(function* () {
  const app = yield* Effect.acquireRelease(
    App.make(App.define({ plugins: [Game] })),
    (made) => made.close
  );
  yield* app.input(); // the input stage: reads the devices and the UI
  yield* app.tick(1 / 60); // one tick
  yield* app.frame(1, 1 / 60); // the frame stage: alpha, then real seconds

  const advance = Driver.fixedStep(app, { hz: 60 });
  yield* advance(0.5); // thirty ticks, then the frame stage
}).pipe(Effect.scoped);
```

An app has a scope of its own. It opens the devices, the sound, and what its plugins' layers acquire there, and `app.close` lets go of them. Close an app you step when you are done with it. Held with `Effect.acquireRelease`, as above, it is closed with the program's scope. An app that is never closed holds what it opened until the program ends.

- A tick reads no device. Run `app.input()` before each tick that should receive the devices and the UI, as a driver does. A tool that re-runs a game from its log skips that step, because the log already holds what the devices reported. See [replays](replays.md).
- No driver ticks an app that you step. When its UI sends something, run a tick.

A program that makes its app itself can run `Driver.frames(app, { hz })`, the loop that `Driver.run` uses. `Driver.interval(app, { hz })` steps the same way on a timer. Neither closes the app, which belongs to the program. Each stops when the fiber that runs it is interrupted. One started with `Effect.forkScoped` stops when its scope closes, and leaves no frame requested.

`Driver.frames` reaches the screen through the `Driver.Display` service. In a page it is `Browser.display`. Elsewhere, such as under Node, the default is a timer at 60 frames a second that is never hidden. A test provides a display it advances by hand, `Driver.layer(Driver.makeManualDisplay())`. See [testing](testing.md). The app reads `Driver.Display` as the display of the loop that plays it, so an app no loop plays reads one that is never hidden, and runs its input stage whenever it is asked.

## Read more

- [`Browser`](/reference/arcadekit/Browser/Browser) and [`Driver`](/reference/arcadekit/Driver) in the API reference.
- [`examples/page`](../../../../../examples/page), started with `Browser.runMain` and served by `bun run --cwd examples/page start`, and [`examples/demo`](../../../../../examples/demo), started under Node.
