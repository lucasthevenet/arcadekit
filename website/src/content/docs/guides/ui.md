---
title: "A UI"
description: "Build menus and HUDs with Effect UI. A canvas hosts the game's runs, the game publishes views and emits events, and the UI reads them as messages and sends actions through Commands."
---

A game's menus and heads-up display are built with [Effect UI](https://github.com/Effect-TS/ui). The game publishes the values that the UI may see and emits the facts it hears once, and the UI acts by sending actions. `@arcadekit/effect-ui` connects them: a canvas that a component draws hosts the game's runs, the run's views and events reach the component as messages, and its actions are Commands.

```sh
npm install @arcadekit/effect-ui https://pkg.pr.new/Effect-TS/ui/@effect/ui@9a74c82
```

arcadekit itself depends on no UI library. Under the binding, a run hands its UI a **bridge** of Streams and Effects, which [a UI of another library](#the-bridge) reads as well.

## Define the protocol

Put the views, events and actions that the UI and the game share in one module. The UI imports nothing else from the game, but the canvas it plays on.

```ts title="protocol.ts"
import { Action, Event, View } from "arcadekit";
import { Schema } from "effect";

export const Hud = View.define("game/Hud", { score: 0, lives: 3 });
export const Ended = Event.define(
  "game/Ended",
  Schema.Struct({ score: Schema.Int })
);
export const NewGame = Action.define("game/NewGame");
```

A **view** has a name and an initial value. The UI sees the initial value until the game first publishes, and the initial value sets the view's type. A view's value is plain data: strings, numbers, booleans, and arrays and objects of them.

When the initial value says less than the type, give the type: an empty list of entities, a phase that starts at one of several values.

```ts
import { View } from "arcadekit";
import type { Entity } from "arcadekit";

type Phase = "title" | "playing" | "paused";

export const Party = View.define<readonly Entity[]>("game/Party", []);
export const Menu = View.define<{ readonly phase: Phase }>("game/Menu", {
  phase: "title",
});
```

Like an action, a view is a key and not part of the game. The game never reads a view, because a view is what the UI sees, not game state.

## Publish views

`View.publish` makes a frame-stage system. Each frame that the UI watches the view, it computes the value and publishes it only if it differs from what the UI has.

```ts title="game.ts"
import { Field, Plugin, Singleton, View, Action } from "arcadekit";

import { Hud, NewGame } from "./protocol.ts";

const Score = Singleton.define(
  "game/Score",
  { points: Field.i32, lives: Field.i32 },
  { points: 0, lives: 3 }
);

const ShowHud = View.publish(Hud, function* () {
  const score = yield* Singleton.Read(Score);
  return { score: score.points, lives: score.lives };
});

const newGame = Action.handler(NewGame, function* () {
  const score = yield* Singleton.Write(Score);
  score.points = 0;
  score.lives = 3;
});

export const Game = Plugin.make("game/Game", {
  plugins: [View.plugin],
  systems: [ShowHud],
  handlers: [newGame],
});
```

The system compares values field by field, at any depth. The body can return a new object every frame, and the UI is notified only when something in it changed. An unchanged value costs the UI nothing, not even a call.

- The body can read anything a frame system can: singletons, states, queries, events, signals and assets. It can't change the game.
- Several ticks within one frame produce one publication, of the latest value.
- The body runs only while the UI watches the view: while a Subscription or a Stream reads it, and in the frame after the UI reads it with `get`. When no UI is attached, as on a server, in a replay, or in most tests, no body runs at all.
- While the UI watches a view, the system computes and compares the whole value every frame. For a view that is costly to compute, give `View.publish` a `when`, as [below](#compute-a-costly-view-only-when-its-inputs-change).
- A frame system of your own publishes through `(yield* View.Port).publish(view, value)`, which reports whether the value was new. It refuses a singleton read whole, as `View.publish` does. `(yield* View.Port).watched(view)` says whether the UI watches the view. A system of the tick or the input stage that requires `View.Port` doesn't compile.

## Put the runs on a canvas

A run of the game plays on a canvas that a component draws. `Arcade.Canvas`, from `@arcadekit/effect-ui`, makes the service of that canvas: the game each run plays, what a run starts with, and what the canvas gives every run on it, such as its renderer.

```ts title="screen.ts"
import { Arcade } from "@arcadekit/effect-ui";
import { App } from "arcadekit";
import { Schema } from "effect";

import { Game } from "./game.ts";

const Arcadia = App.define({ plugins: [Game] });

export class Screen extends Arcade.Canvas<Screen>()("game/Screen", {
  game: Arcadia,
  args: Schema.Struct({ seed: Schema.Number }),
  options: ({ seed }) => ({ hz: 60, seed }),
}) {}
```

- `args` is what a run starts with. Another value starts another run.
- `options` makes a run's options from its args: `hz`, `save`, and a `seed` the canvas gives the run with `Seed.withSeed`. With no seed, the run draws a fresh one.
- `layer(canvas)`, if given, is made once when the canvas mounts and kept until it goes, such as `Three.layerWebGL({ canvas })`. Every run on the canvas shares it, so a new run compiles no shader again.
- `devices(canvas)` is the devices a run listens to, the canvas by default. A run follows the page's display, loads through its files and plays through its sound, from around the UI.
- `backdrop`, if given, is a game and its options, which plays on the canvas while no run does, such as a title screen's sky. The UI reads nothing of it.

The component that owns the canvas provides its service once per instance, and mounts it on its canvas with the run its Model names:

```ts title="match.ts"
import { Component, Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Cause, Schema } from "effect";

import { Ended, Hud, NewGame } from "./protocol.ts";
import { Screen } from "./screen.ts";

const Run = Schema.NullOr(Schema.Struct({ seed: Schema.Number }));

export const MatchMessage = UiSchema.TaggedEnum({
  ClickedPlay: {},
  ClickedPause: {},
  ClickedNewGame: {},
  ChangedHud: { score: Schema.Number, lives: Schema.Number },
  Ended: { score: Schema.Number },
  FailedRun: { reason: Schema.String },
});

const MatchView = Html.component({
  name: "Match",
  model: Schema.Struct({
    run: Run,
    runs: Schema.Number,
    paused: Schema.Boolean,
    score: Schema.Number,
    best: Schema.Number,
  }),
  message: MatchMessage,
}).make({
  init: () => ({ run: null, runs: 0, paused: false, score: 0, best: 0 }),
  update: {
    ClickedPlay: ($) =>
      $.evolve({ run: { seed: $.model.runs + 1 }, runs: (n) => n + 1 }),
    ClickedPause: ($) => $.evolve({ paused: (paused) => !paused }),
    ClickedNewGame: ($) => $.run(Screen.send(NewGame)),
    ChangedHud: ($, { score }) => $.evolve({ score }),
    Ended: ($, { score }) =>
      $.evolve({ best: (best) => Math.max(best, score) }),
    FailedRun: ($) => $.evolve({ run: null }),
  },
  subscriptions: () => [
    Screen.view("hud", Hud, (hud) => MatchMessage.ChangedHud(hud), {
      every: "100 millis",
    }),
    Screen.events("ended", Ended, ({ score }) => MatchMessage.Ended({ score })),
  ],
  view: (h, model) =>
    h.main.children(
      h.canvas
        .attr("width", "480")
        .attr("height", "320")
        .onMount(
          Screen.mount({ run: model.run, paused: model.paused }).pipe(
            Mount.map((cause) =>
              MatchMessage.FailedRun({ reason: Cause.pretty(cause) })
            )
          )
        ),
      h.p.children(`Score ${model.score}, best ${model.best}`),
      h.button.on("click", MatchMessage.ClickedPlay()).children("Play"),
      h.button.on("click", MatchMessage.ClickedPause()).children("Pause"),
      h.button.on("click", MatchMessage.ClickedNewGame()).children("New game")
    ),
});

export const Match = Component.provide(MatchView, Screen.layer, {
  local: true,
});
```

The Model says which run plays and whether it is paused, and the canvas follows it:

- With `run` null, no run plays, or the backdrop does. Given a run, the canvas starts it. Given another, it stops the run, closes its app, and starts the next on the same canvas, with the same layer. Play here starts a new run with a seed of its own.
- While `paused`, the run's ticks stop and its frame stage goes on drawing, as [`Driver.start`'s pause](running-a-game.md#start-pause-and-stop-a-run) does. A pause menu goes over the canvas, which goes on drawing behind it.
- When the canvas goes, its run stops, and so does what its layer made.
- A run that fails ends, and its cause reaches the view through `Mount.map`. The canvas hosts the next run.

The page runs the UI with `Browser.runMain`, which provides the page's display, devices and sound around it. Closing the page unmounts the UI, which stops the run:

```ts title="main.ts"
import { BrowserHost } from "@effect/ui/html";
import { Browser } from "arcadekit/Browser";
import { Layer } from "effect";

import { Match } from "./match.ts";

const Main = BrowserHost.mount(Match, {}, document.querySelector("#app")!);

Browser.runMain(Layer.launch(Main));
```

## Read views, hear events, and send actions

A component reads the run through its `subscriptions`, and acts on it in its `update`, as `match.ts` above does:

- `Screen.view(name, view, f)` is a Subscription: the view's value now, then each new value, as messages. It follows the canvas from one run to the next, and a new run's view starts at its initial value. With `every`, it hands at most one value a period, the latest. A HUD that changes every frame is read a few times a second: a page shows on the canvas what changes every frame.
- `Screen.events(name, event, f)` is a Subscription of the run's events, each once, in the frame after the tick that emitted it, as [below](#hear-the-games-events).
- `Screen.send(action, payload)` is a Command that sends an action to the run, which `$.run` issues. It waits for a run. Its args are the action's name and payload, so the message log and a story read them. It dies on a payload that the action's schema refuses: the type checks its shape, and the UI checks the rest, such as an integer, before it sends.
- `Screen.run` is the run, for a `Command.Service` of the game's own, such as one that [rebinds a control](input.md#keep-the-players-keys-from-a-settings-menu).

A view is watched while a Subscription reads it, and only then. While no run plays, the Subscriptions send nothing.

## The bridge

Under these, a run's **bridge** connects it to its UI. `Driver.start` hands it back as `run.ui`, and `Test.make` as `game.ui`. A UI of your own, built with another library, reads the game through it:

- `ui.changes(view)` is a Stream of the view's value now, then each new value, for as long as the Stream runs. A reader that falls behind the frames gets the latest value, and none of those it missed.
- `ui.events(event)` is a Stream of each event of the kind, once. It takes a signal as well.
- `ui.send(action, payload)` is an Effect that requests an action, issued by `View.plugin` in the input stage before the next tick, logged, and applied or refused by its handler as one an input system issues for a key. A replay therefore needs no UI. It fails with `Action.InvalidPayload` for a payload that the action's schema doesn't take, and nothing is issued.
- `ui.get(view)` reads the value last published. It returns the same object until the value changes. A view that nothing reads is computed in the frame after `get` reads it, so `get` returns it a frame late.

A bridge sends the actions of the game it was made for, and no other: one that the game has no handler for doesn't compile. Once `send` has taken an action, the UI isn't told its outcome. A refusal by the handler is a signal, which a frame system reads with `Signal.Reader(Action.rejected(action))`, typed, and publishes as a view. See [read the refusals of an action](events-and-actions.md#read-the-refusals-of-an-action). A bridge refuses two different views with the same name.

A game without `View.plugin` has no bridge: its `run.ui` is `undefined`, and its type says so. Without a UI, as on a server, in a replay, and in most tests, nothing is published and no view is computed. Given the same actions, a game with a UI and the same game without one have the same hash, log, and saved world.

## Hear the game's events

A view shows how the game is. A fact of the run that the UI reacts to once, such as an offer opened, a relic granted or the run ended, is an [event](events-and-actions.md#emit-and-read-an-event) of the game, which it emits as any other, from a system of the tick or a handler. One that no rule reads can be a [signal](events-and-actions.md#emit-and-hear-a-signal), which the world never holds. It lists nothing for the UI: `View.plugin` hands each event and signal to whoever reads it, `Screen.events` or `ui.events`.

- Each event is handed once, in the frame after the tick that emitted it, however many ticks ran since the frame before, oldest first. Nothing is handed when the reading starts, since an event has no value to start from.
- Reading that starts between two frames hears what the ticks since the frame before emitted. An event of an earlier frame never reaches it.
- While nothing reads an event, the bridge reads none of it, and keeps none for a reader to come.
- The events are handed at the end of the frame stage, once the frame's views are published, so a view the UI reads already shows the frame an event is of.
- Every event is kept until its reader takes it, so a reader that is behind loses none.

## Compute a costly view only when its inputs change

Give `View.publish` a `when` before the body. `when` reads the few cheap values the view is computed from, such as a state or a singleton, and returns them. The body runs again only when they differ from what they were the last time it ran, compared as data:

```ts title="game.ts"
const Rank = View.define("game/Rank", { title: "novice" });

export const ShowRank = View.publish(
  Rank,
  {
    when: function* () {
      return (yield* Singleton.Read(Score)).points;
    },
  },
  function* () {
    const { points } = yield* Singleton.Read(Score);
    return { title: points >= 1000 ? "master" : "novice" };
  }
);
```

The body runs again only when what `when` returns changes. Anything else it reads shows as it was when the body last ran. `when` and the body return data, such as `(yield* Singleton.Read(Score)).points` or `{ ...(yield* Singleton.Read(Score)) }`. A singleton read whole, `yield* Singleton.Read(Score)` or `(yield* World).singleton(Score)`, doesn't compile as either, even inside arrays and objects up to 32 levels deep: it is the world's own object, the same every frame, so it would never differ.

## Show a view in one part of the game

`View.publish` accepts `System.runIf` like any system. A view that isn't published keeps its last value. For a view that belongs to one part of the game and shouldn't show elsewhere, give `View.reset` to `System.otherwise`. The view returns to its initial value while its system doesn't run:

```ts title="game.ts"
import { State, System } from "arcadekit";

const Phase = State.define("game/Phase", ["menu", "playing"]);

export const ShowHudWhilePlaying = ShowHud.pipe(
  System.runIf(State.is(Phase, "playing")),
  System.otherwise(View.reset(Hud))
);
```

## Show views under rollback

In a multiplayer game played with [rollback](sessions.md), a tick can run again. The frame stage hears its events once, but it has already shown what it showed of the prediction. The UI can show a score that is later rolled back. A view that must show only final results checks `session.confirmed`.

A Stream of `ui.events` hands each event once too. An event that a tick run again emits again isn't heard twice, and one of a tick given up before a frame drew it is never heard. One that a frame drew was heard, and stays heard after the rollback.

## Read more

- [`View`](/reference/arcadekit/View) in the API reference.
- [`examples/page`](../../../../../examples/page) builds its page with Effect UI: a canvas that hosts its runs (`stage.ts`) and a component that starts, holds and replaces them (`page.ts`). The page imports nothing from the game but `protocol.ts` and the canvas.
- [`Arcade`](/reference/effect-ui/Arcade) in the API reference.
- [Testing](testing.md#act-as-the-ui) a game through its bridge.
