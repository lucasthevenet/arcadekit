---
title: "A UI"
description: "Build menus and HUDs with Effect UI. The game publishes views and emits events, a bridge made of what the UI and the game share reads them as messages and sends actions through Commands, and a canvas plays whatever run its start makes."
---

A game's menus and heads-up display are built with [Effect UI](https://github.com/Effect-TS/ui). The game publishes the values that the UI may see and emits the facts it hears once, and the UI acts by sending actions. `@arcadekit/effect-ui` connects them: a bridge made of what they share hands the run's views and events to a component as messages and sends its actions as Commands, and a canvas that the component draws plays the runs. A run of a game alone, a session with other machines, and a test's game are read the same way.

```sh
npm install @arcadekit/effect-ui https://pkg.pr.new/Effect-TS/ui/@effect/ui@9a74c82
```

arcadekit itself depends on no UI library. Under the binding, a run hands its UI a bridge of its own, `run.ui`, of Streams and Effects, which [a UI of another library](#the-runs-bridge) reads as well.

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

## Make the bridge

```ts title="play.ts"
import { Bridge } from "@arcadekit/effect-ui";

import { Ended, Hud, NewGame } from "./protocol.ts";

export const Play = Bridge.make("game/Play", { Hud, Ended, NewGame });
```

`Bridge.make(key, protocol)` makes the bridge of the protocol: a member for each entry, by the name the UI calls it, `Play.Hud`, `Play.Ended` and `Play.NewGame`. A component [reads and acts](#read-views-hear-events-and-send-actions) through them.

- The bridge names no game and no run. A component that reads it reads whatever run plays on its stage, from one run to the next.
- An entry is a view, an event, a signal or an action, and the bridge tells them apart.
- `layer` and `layerOf` are the bridge's own members. An entry named either doesn't compile.

## Put the runs on a canvas

A run plays on a canvas that a component draws. `Canvas.make` makes the mount of that canvas: the bridge its runs are read through, what a run starts with, how it starts, and what the canvas gives every run on it, such as its renderer.

```ts title="screen.ts"
import { Canvas } from "@arcadekit/effect-ui";
import { App, Driver, Seed } from "arcadekit";
import { Schema } from "effect";

import { Game } from "./game.ts";
import { Play } from "./play.ts";

export const Arcadia = App.define({ plugins: [Game] });

export const Screen = Canvas.make("game/Screen", {
  bridge: Play,
  args: Schema.Struct({ seed: Schema.Number }),
  start: ({ seed }) =>
    Driver.start(Arcadia, { hz: 60 }).pipe(Seed.withSeed(seed)),
});
```

- `args` is what a run starts with. Another value starts another run.
- `start(args)` makes the run: any Effect that hands back one, as `Driver.start` does. It gives the run its seed with `Seed.withSeed`, or a save to go on from, and does what the run needs before its first tick. An action it sends with `run.ui.send` is applied on the first tick, and `Save.autosave(run.app)` keeps the saves the rules ask for, for as long as the run lasts.
- The run's bridge takes every action of the protocol: a game with no handler for one doesn't compile at `start`. A run whose game lists no `View.plugin` has no bridge, and ends at once with a defect that names the canvas.
- `layer(canvas)`, if given, is made once when the canvas mounts and kept until it goes, such as `Three.layerWebGL({ canvas })`. Every run on the canvas shares it, so a new run compiles no shader again.
- `devices(canvas)` is the devices a run listens to, the canvas by default. They are made first, and the layer is made with them, so a layer that wraps `Input.Source` wraps the canvas's. A run follows the page's display, loads through its files and plays through its sound, from around the UI, unless `start` provides its own.
- `backdrop`, if given, is an Effect that makes a run, as `start` does, which plays while no run does, such as a title screen's sky. The UI reads nothing of it.
- What `start` and `backdrop` need, beside what the layer gives, the mount needs, and the component or the page provides it around the UI: a `Save.Store`, a `Setting.Store`, a network.

The component that owns the canvas provides the bridge's stage once per instance, and mounts the canvas with the run its Model names:

```ts title="match.ts"
import { Component, Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Cause, Schema } from "effect";

import { Play } from "./play.ts";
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

export const MatchView = Html.component({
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
    ClickedNewGame: ($) => $.run(Play.NewGame.make()),
    ChangedHud: ($, { score }) => $.evolve({ score }),
    Ended: ($, { score }) =>
      $.evolve({ best: (best) => Math.max(best, score) }),
    FailedRun: ($) => $.evolve({ run: null }),
  },
  subscriptions: () => [
    Play.Hud.watch((hud) => MatchMessage.ChangedHud(hud), {
      every: "100 millis",
    }),
    Play.Ended.on(({ score }) => MatchMessage.Ended({ score })),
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

export const Match = Component.provide(MatchView, Play.layer, {
  local: true,
});
```

The Model says which run plays and whether it is paused, and the canvas follows it:

- With `run` null, no run plays, or the backdrop does. Given a run, the canvas starts it. Given another, it stops the run, closes its app, and starts the next on the same canvas, with the same layer. Play here starts a new run with a seed of its own.
- While `paused`, the run's ticks stop and its frame stage goes on drawing, as [`Driver.start`'s pause](running-a-game.md#start-pause-and-stop-a-run) does. A pause menu goes over the canvas, which goes on drawing behind it.
- When the canvas goes, its run stops, and so does what its layer made.
- A run that fails or can't start ends, and its cause reaches the view through `Mount.map`, typed by what `start` and the run fail with. A run that ends on its own hands an empty cause. The canvas plays the next run.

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

A component reads the run through its `subscriptions`, and acts on it in its `update`, as `match.ts` above does. Each follows the stage from one run to the next:

- `Play.Hud.watch(f)` is a Subscription: the view's value now, then each new value, as messages. A new run's view starts at its initial value. With `{ every }`, it hands at most one value a period, the latest. A HUD that changes every frame is read a few times a second: a page shows on the canvas what changes every frame.
- `Play.Hud.query()` is an entry of the component's `queries`: its view reads the value, and its Model keeps none of it, as [below](#show-a-view-without-keeping-it-in-the-model).
- `Play.Ended.on(f)` is a Subscription of each event, once, in the frame after the tick that emitted it, as [below](#hear-the-games-events). A signal is heard the same way.
- `Play.NewGame.make(payload)` is a Command that sends the action to the run, which `$.run` issues. It waits for a run. Its args are the action's name and payload, so the message log and a story read them. It sends nothing back, and dies on a payload that the action's schema refuses: the type checks its shape, and the UI checks the rest, such as an integer, before it sends.
- `Play.NewGame.rejected(f)` is a Subscription of each refusal of the action by its handler: its payload, its error, typed, and who sent it, as a message. See [read the refusals of an action](events-and-actions.md#read-the-refusals-of-an-action).
- `Screen.follow(name, (run) => stream, f)` is a Subscription of what is the run's and not its game's, such as the peers [a session](#play-a-session-on-the-canvas) waits for. `run` is what `start` hands back.
- `Screen.run` is the run that plays now, for a `Command.Service` of the game's own, such as one that [rebinds a control](input.md#keep-the-players-keys-from-a-settings-menu). It waits for a run.

A Subscription's key is the bridge's key and the entry's name, such as `game/Play/Hud`, and `game/Play/NewGame/rejected` for the refusals. A view is watched while a Subscription or a query reads it, and only then. While no run plays, the Subscriptions send nothing.

What a run does from its first tick, `start` does as it makes the run, such as sending its first action: `Driver.start(Arcadia, { hz: 60 }).pipe(Effect.tap((run) => run.ui.send(NewGame)))`.

## Show a view without keeping it in the Model

A component that only shows a view lists it in its `queries`, and reads it in its view. No message carries the value, and the Model keeps none of it:

```ts title="score.ts"
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";

import { Play } from "./play.ts";

export const Score = Html.component({
  name: "Score",
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: { hud: Play.Hud.query({ every: "100 millis" }) },
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    h.p.children(
      AsyncResult.match(h.queries.hud, {
        onInitial: () => "",
        onFailure: () => "",
        onSuccess: ({ value }) => `Score ${value.score}, ${value.lives} lives`,
      })
    ),
});
```

- `Play.Hud.query(options)` is the entry: a stream query of Effect UI and its args. `h.queries.hud` is its `AsyncResult`, typed as the view's value, and the component renders again when it changes.
- The value follows the stage, as a Subscription does: a new run's view starts at its initial value. While no run plays, it is the view's initial value.
- With `{ every }`, it hands at most one value a period, the latest, as `watch` does.
- The component reads the stage of the component above it that provides `Play.layer`, so `Score` goes anywhere under `Match`, as `Score(h, {})`.
- The game computes the view while a component reads it, and stops when the last one goes.

Watch a view when its value changes what the component does, such as a menu's phase that picks the screen: `update` gets a message, and the message log shows it. Query a view that the component only shows.

**Gotchas**

- A view's query is one entry of the cache of a mounted root, for each `every`. Two stages of one bridge that are mounted side by side in one root read the same entry, the stage of the component that read it first. `watch` reads each component's own stage.

## Play a session on the canvas

A co-op game plays on the same canvas as a game alone. In place of `screen.ts`'s, the canvas's `start` makes either, by what the run is:

```ts title="coop.ts"
import { Canvas } from "@arcadekit/effect-ui";
import { Relay, Session, Transport } from "@arcadekit/net";
import { App, Driver, Seed } from "arcadekit";
import { Browser } from "arcadekit/Browser";
import { Effect, Schema } from "effect";

import { Game } from "./game.ts";
import { Play } from "./play.ts";

export const Arcadia = App.define({ plugins: [Game] });

const Run = Schema.Union([
  Schema.TaggedStruct("Solo", { seed: Schema.Number }),
  Schema.TaggedStruct("Coop", {
    room: Schema.String,
    me: Schema.String,
    others: Schema.Array(Schema.String),
    seed: Schema.Number,
  }),
]);

export const Screen = Canvas.make("game/Screen", {
  bridge: Play,
  args: Run,
  start: (run) => {
    switch (run._tag) {
      case "Solo":
        return Driver.start(Arcadia, { hz: 60 }).pipe(Seed.withSeed(run.seed));
      case "Coop":
        return Driver.start(
          Effect.gen(function* () {
            const session = yield* Session.make(Arcadia, {
              me: run.me,
              others: run.others,
              hz: 60,
            }).pipe(Seed.withSeed(run.seed));
            return yield* Transport.connect(session);
          }).pipe(
            Effect.provide(
              Transport.layerWebSocket(
                Relay.address("wss://relay.example.com/rooms", {
                  room: run.room,
                  peer: run.me,
                })
              )
            )
          )
        ).pipe(Effect.provide(Browser.layerDisplay({ whenHidden: "play" })));
      default:
        return run satisfies never;
    }
  },
});
```

- The [session](sessions.md), connected to its transport, is what `Driver.start` takes in a game's place. Its bridge is the game's, so the component reads and sends through `Play` as it does for a game alone. An action from one peer's page is applied on every peer.
- `Browser.layerDisplay({ whenHidden: "play" })` gives the session the page's display alone: it plays on while its tab is hidden, as [a background tab](sessions.md#keep-playing-in-a-background-tab) does, and a run alone on the same canvas pauses with the page. It keeps the canvas's devices and the page's sound.
- What ends the game reaches the view as the mount's cause: `TransportLeft`, `TransportClosed`, `DriftDrifted`, `DriftUnlike` and `SaveRefused`, beside what a run alone fails with. `Cause.findErrorOption(cause)` gives the error, and its `_tag` says which.
- `paused` pauses this peer's driver too. Its peers then see it as away: they wait for it, and list it in `waitingFor`, until it goes on. A pause of a co-op game is an action of the rules, which every peer applies on the same tick.
- `Screen.follow` reads what is the connection's, such as who the room waits for:

```ts sketch
Screen.follow(
  "game/Screen/waiting",
  ({ app }) =>
    "waitingFor" in app
      ? Stream.tick("250 millis").pipe(
          Stream.map(() => app.waitingFor.join(", ")),
          Stream.changes
        )
      : Stream.empty,
  (names) => MatchMessage.ChangedWaiting({ names })
);
```

## Test a page over a game of the test

`Play.layerOf(game.ui)` puts the bridge of a game that a test steps on the stage, in `Play.layer`'s place. The page's own component runs over it, its canvas's mount among it:

```ts title="match.test.ts"
// @vitest-environment happy-dom
import { Component } from "@effect/ui";
import { BrowserHost } from "@effect/ui/html";
import { it } from "@effect/vitest";
import { Seed, Test } from "arcadekit";
import { Effect } from "effect";

import { MatchMessage, MatchView } from "./match.ts";
import { Play } from "./play.ts";
import { Arcadia } from "./screen.ts";

it.live("plays the page over a game the test steps", () =>
  Effect.gen(function* () {
    const game = yield* Test.make(Arcadia).pipe(Seed.withSeed(1));
    const Tested = Component.provide(MatchView, Play.layerOf(game.ui), {
      local: true,
    });
    const root = yield* BrowserHost.mountEffect(Tested, {}, document.body);
    root.send(MatchMessage.ClickedPlay());
    yield* game.step();
    // The HUD that the step's frame published reaches `root.model()`.
  }).pipe(Effect.scoped)
);
```

- The canvas plays nothing on a stage of `layerOf`: it makes no layer and no run. The test's game is the run, and the test steps it.
- Each step's frame publishes the views and hands the events, which reach the model as messages. A Command's action is applied on the next step.
- Effect UI runs the Subscriptions and Commands as it runs a page's, so the test is `it.live`, and waits for the model to show what it expects.

A Scene of Effect UI's tests a component without running its mounts and Commands: it checks what the component asked for, `expectMount(Screen.mount({ run, paused: true }))` after a click on Pause, and `resolve(Play.NewGame.make(), Component.noop)` for a send. A view or an event reaches it as `subscription("game/Play/Hud", message)`. See [testing](testing.md#act-as-the-ui).

## The run's bridge

Under `Bridge.make`, a run's own bridge connects it to its UI. `Driver.start` hands it back as `run.ui`, and `Test.make` as `game.ui`. A UI of your own, built with another library, reads the game through it:

- `ui.changes(view)` is a Stream of the view's value now, then each new value, for as long as the Stream runs. A reader that falls behind the frames gets the latest value, and none of those it missed.
- `ui.events(event)` is a Stream of each event of the kind, once. It takes a signal as well.
- `ui.send(action, payload)` is an Effect that requests an action, issued by `View.plugin` in the input stage before the next tick, logged, and applied or refused by its handler as one an input system issues for a key. A replay therefore needs no UI. It fails with `Action.InvalidPayload` for a payload that the action's schema doesn't take, and nothing is issued.
- `ui.get(view)` reads the value last published. It returns the same object until the value changes. A view that nothing reads is computed in the frame after `get` reads it, so `get` returns it a frame late.

A run's bridge sends the actions of the game it was made for, and no other: one that the game has no handler for doesn't compile. Once `send` has taken an action, the UI isn't told its outcome. A refusal by the handler is a signal, which a frame system reads with `Signal.Reader(Action.rejected(action))`, typed, and publishes as a view. See [read the refusals of an action](events-and-actions.md#read-the-refusals-of-an-action). A bridge refuses two different views with the same name.

A game without `View.plugin` has no bridge: its `run.ui` is `undefined`, and its type says so. Without a UI, as on a server, in a replay, and in most tests, nothing is published and no view is computed. Given the same actions, a game with a UI and the same game without one have the same hash, log, and saved world.

## Hear the game's events

A view shows how the game is. A fact of the run that the UI reacts to once, such as an offer opened, a relic granted or the run ended, is an [event](events-and-actions.md#emit-and-read-an-event) of the game, which it emits as any other, from a system of the tick or a handler. One that no rule reads can be a [signal](events-and-actions.md#emit-and-hear-a-signal), which the world never holds. It lists nothing for the UI: `View.plugin` hands each event and signal to whoever reads it, a bridge's `on` or `ui.events`.

- Each event is handed once, in the frame after the tick that emitted it, however many ticks ran since the frame before, oldest first. Nothing is handed when the reading starts, since an event has no value to start from.
- Reading that starts between two frames hears what the ticks since the frame before emitted. An event of an earlier frame never reaches it.
- While nothing reads an event, the run's bridge reads none of it, and keeps none for a reader to come.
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
- [`examples/page`](../../../../../examples/page) builds its page with Effect UI: a bridge made of its protocol (`play.ts`), a canvas that plays its runs (`stage.ts`), and a component that starts, holds and replaces them (`page.ts`). The page imports nothing from the game but `protocol.ts`, the bridge and the canvas.
- [`Bridge`](/reference/effect-ui/Bridge) and [`Canvas`](/reference/effect-ui/Canvas) in the API reference.
- [Testing](testing.md#act-as-the-ui) a game through its bridge.
