---
title: "Debugging"
description: "See what a game does as it runs. Learn how to inspect an app's entities, systems and events, and trace every tick, frame and system to any OpenTelemetry collector."
---

**Inspecting** an app copies what it holds now and what it did in its last tick: its entities and their components, its systems and how long each took, and the events of the last tick. **Tracing** records what the app does as it runs, as spans that a tracing tool shows on a timeline.

## Inspect an app

```ts
import { App, Driver, Plugin } from "arcadekit";
import { Browser } from "arcadekit/Browser";
import { Effect } from "effect";

const Game = Plugin.make("game/Game", {});

Browser.runMain(
  Effect.scoped(
    Effect.gen(function* () {
      const run = yield* Driver.start(App.define({ plugins: [Game] }), {
        hz: 60,
      });
      // The console runs no Effect: it is handed one that runs.
      const runSync = Effect.runSyncWith(yield* Effect.context());
      Object.assign(globalThis, {
        inspect: () => runSync(run.app.inspect()),
      });
      return yield* run.join;
    })
  ),
  { target: document.querySelector("canvas")! }
);
```

`yield* app.inspect()` gives what the game holds and what it did last, as plain data. The browser's console runs no Effect, so the page hands it a function that runs `app.inspect()` with `runSync`, made from the program's context, as above. `runSync` returns what `app.inspect()` gives, and throws what it fails with to the console. Then type `inspect()` in the console, or `console.table(inspect().systems)` for the systems. A game's own UI can show the same data, and a test can check it.

| Field | What it holds |
| --- | --- |
| `tick` | The number of ticks run |
| `entities` | Every live entity in order of index, as `{ id, components }`, with each component's fields by component name |
| `singletons` | Each singleton the world holds, by name |
| `stores` | What the game holds beside its entities and singletons, as a save holds it, by store name: the actions queued for the next tick under `Action.INTAKE`, the messages waiting to be read under `Message.STORE`, for each message that has any waiting, and what change queries have yet to visit under `"arcadekit/changes"`. The doc of each constant gives its shape |
| `systems` | Every system, as `{ name, stage, ran, ms }`: the tick's in the order they run, then the hooks, the input stage's and the frame stages'. `ran` is whether its last turn ran it, and `ms` how long that turn took |
| `events` | The events and messages emitted in the last tick, by name, each in the order it was emitted |

- Writing to a value changes nothing in the game, but for the game's own: the value of a `json`, `ref` or `transient` field, and each payload in `events`. `stores` is a copy all the way down.
- `stores` shows each payload in its JSON form, as a save writes it. Under `Action.INTAKE`, `rests: true` says the game asks for no tick: its last tick changed nothing but its time, and no action was dispatched since. `app.settled` says whether it rests. A payload that no save can hold, such as one its schema refuses, shows as `null`, and saving the game fails while it is held.
- `ran` is false for a system whose `System.runIf` condition didn't hold, and for one that hasn't had a turn yet, such as a hook whose state was never entered.
- `ms` includes the system's condition and applying its commands. It is measured on every turn, whether or not you inspect.
- `events` holds what the last tick's actions, hooks and systems emitted, including an `Action.Rejected` message for each refusal and, for a refusal by a handler, the action's own event that `Action.rejected` gives, and what was emitted since the tick before it ended. An event or a message that a refused handler emitted is not there, since a refusal takes it back. An event is listed here and in no store, since the world never holds one.
- `inspect` copies the whole world, so run it when you look rather than every frame. It dies if run from inside a tick or a frame.

## Inspect a tick the game has left

```ts
import { App, Driver, Plugin, Timeline } from "arcadekit";
import { Browser } from "arcadekit/Browser";
import { Effect } from "effect";

const Game = Plugin.make("game/Game", {});

Browser.runMain(
  Effect.scoped(
    Effect.gen(function* () {
      const run = yield* Driver.start(App.define({ plugins: [Game] }), {
        hz: 60,
      });
      const runSync = Effect.runSyncWith(yield* Effect.context());
      const marks: Timeline.Moment[] = [];
      Object.assign(globalThis, {
        mark: () => marks.push(runSync(Timeline.capture(run.app))) - 1,
        held: (mark: number) => Timeline.contents(marks[mark]!),
        between: (from: number, to: number) =>
          Timeline.difference(marks[from]!, marks[to]!),
      });
      return yield* run.join;
    })
  ),
  { target: document.querySelector("canvas")! }
);
```

Type `mark()` in the console to capture the game as it is, and `held(0)` later to see what it held at that mark, while it plays on. `Timeline.contents` gives a moment's `tick`, `entities`, `singletons` and `stores`, as `app.inspect()` gave them then, less each `Field.transient` field. It holds no `systems` and no `events`, which tell what the last tick ran and emitted. The events still waiting to be read are under `stores`. See [capturing and rewinding](capturing-and-rewinding.md#read-a-moment-without-going-back).

Type `between(0, 1)` to see what changed from one mark to the next. `Timeline.difference` gives the `tick` of each mark, the entities `added` and `removed`, each with its components, the entities `changed`, each with the components that differ as `{ before, after }`, and the `singletons` and `stores` that differ. See [capturing and rewinding](capturing-and-rewinding.md#see-what-changed-between-two-moments).

- A mark costs what changed since the last capture, not the size of the world. It keeps its copies in memory for as long as `marks` holds it.
- `between` costs what changed between its two marks, with one exception that [performance](performance.md#hashing-snapshots-and-rewinds) gives.
- Reading a mark doesn't move the game: its hash and its next ticks are the same.

## Trace an app

```ts
import { App, Driver, System } from "arcadekit";
import { Browser } from "arcadekit/Browser";
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { OtlpSerialization, OtlpTracer } from "effect/observability";

const Move = System.tick("game/Move", function* () {});
const Draw = System.frame("game/Draw", function* () {});

const Tracing = OtlpTracer.layer({
  url: "http://localhost:4318/v1/traces",
  resource: { serviceName: "my-game" },
}).pipe(
  Layer.provide(OtlpSerialization.layerJson),
  Layer.provide(FetchHttpClient.layer)
);

Browser.runMain(
  Driver.run(App.define({ systems: [Move, Draw] }), { hz: 60 }).pipe(
    Effect.provide(Tracing)
  ),
  { target: document.querySelector("canvas")! }
);
```

Provide a tracer to the program, and the app traces itself. `OtlpTracer.layer`, from Effect, sends spans to an [OpenTelemetry](https://opentelemetry.io) collector, such as a local [Jaeger](https://www.jaegertracing.io) or Grafana. The spans are Effect's, so any tracer you provide to the program receives them.

An app made where a tracer is provided makes these spans, at the "Debug" level:

| Span | When | Inside it |
| --- | --- | --- |
| `arcadekit/tick` | Each tick, with its number as `arcadekit.tick` | A span for each action applied at its start, `action:<name>`, then one for each system, named after the system |
| `arcadekit/frame` | Each run of the frame stage, with its number as `arcadekit.frame` | A span for each system of the frame stages |
| `arcadekit/input` | Each run of the input stage | A span for each system of the input stage |

- Each of the three starts a trace of its own, so a tracing tool lists the ticks and frames one by one.
- A system's span holds its condition and whichever of its run or `System.otherwise` follows. A system whose condition doesn't hold still has a span, a short one.
- A hook, run when a state is entered or left, has a span inside the tick it runs in.
- A span that failed carries its error, and so does the tick or frame it was in.
- An action applied with `app.dispatch`, between ticks, has a span of its own, `action:<name>`.

Tracing doesn't change what the game does. A span reads the real clock, and its ids are drawn from `Math.random`, never from the game's `Random`. A traced game plays the same as one that isn't, and its replays and peers agree with it.

## Turn tracing off

```ts sketch
import { Tracer } from "effect";

Driver.run(App.define({ plugins: [Game] }), { hz: 60 }).pipe(
  Effect.provideService(Tracer.MinimumTraceLevel, "Info"),
  Effect.provide(Tracing)
);
```

An app makes its spans at the "Debug" level, and makes none, at no cost, when:

- the program provides no tracer;
- it runs under `Effect.withTracerEnabled(false)`, which turns off every span, the program's own too;
- or the program's `Tracer.MinimumTraceLevel` is above "Debug", as above.

A span costs about 3 µs, so a traced tick of 10 systems takes about 30 µs more, and a tracer receives a span for every system on every tick. A program that provides a tracer for spans of its own, such as a game's server, and doesn't want the game's, raises the minimum level. Its own spans are at "Info" unless it says otherwise, so they still go to the tracer.

The app chooses once, when it is made, from what the program provides there.

## Read more

- [Testing](testing.md), to step an app by hand and check what it does.
- [Performance](performance.md), for the cost of the parts of a tick.
- Effect's [example of tracing with OTLP](https://github.com/Effect-TS/effect/blob/main/ai-docs/src/08_observability/20_otlp-tracing.ts), for the layers it provides.
