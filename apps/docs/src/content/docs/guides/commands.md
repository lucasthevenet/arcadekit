---
title: "Commands and subscriptions"
topics: [commands]
---

A local scene can start work that takes time. `$.run` starts an Effect and `$.watch` keeps a stream open. Whatever message they produce comes back to the scene that asked, on a later tick. A simulation has neither, because every machine must be able to run it again and get the same result.

The [radio in the tests](../../../../../../test/fixtures/commands/commands.ts) asks for a forecast when the player tunes in and listens to a station while the radio is on.

```ts
import { Effect, Schema, Stream } from "effect"
import { Input, Message, Scene } from "arcadekit"
import { Command } from "arcadekit/commands"

class Forecast extends Command.Service<Forecast>()("lookout/Forecast", {
  args: { route: Schema.String }, success: Schema.String, error: Schema.Literal("Offline")
}) {}

const Dial = Input.actions("Dial", { Tune: Input.choice({ route: Schema.String }) })
class Report extends Message.make("Report", { weather: Schema.String }) {}
class Pulse extends Message.make("Pulse") {}

const station = Stream.tick(400).pipe(Stream.as(new Pulse()))

const Radio = Scene.local({
  name: "Radio",
  model: Schema.Struct({ weather: Schema.String, listening: Schema.Boolean, pulse: Schema.Int }),
  input: Dial,
  accepts: [Report, Pulse]
})
const RadioLogic = Radio.logic({
  init: () => ({ weather: "", listening: true, pulse: 0 }),
  on: {
    Tune: ($, { route }) => $.evolve({ weather: "Tuning…" }).run(
      Forecast.make({ route }).pipe(
        Command.latest("route"),
        Command.match({
          onSuccess: weather => new Report({ weather }),
          onFailure: reason => new Report({ weather: reason })
        })
      )
    ),
    Report: ($, { weather }) => $.evolve({ weather }),
    Pulse: $ => $.evolve({ pulse: n => n + 1 })
  },
  step: $ => $.model.listening ? $.watch("station", station) : $.unwatch("station")
})
```

- `$.run` takes a plain Effect or a command. An Effect that succeeds with a message the scene accepts delivers it. Any other result is ignored.
- A command can carry a rule for work that overlaps. With `Command.latest("route")` a newer request replaces an older one, so a slow answer never overwrites a fast one. The scene hears nothing more from the older one, even if its answer had already arrived.
- `$.watch(key, stream)` opens a stream under a key and does nothing while that key is already open. `$.unwatch(key)` closes it, and the scene hears nothing more from it.
- Removing the scene interrupts its commands and closes its streams. A plain Effect runs to its end, as the last sound of a level should, and its answer is dropped.
- A replay starts none of this, because a recording holds only the simulation.

The host provides the services. Give `Browser.run` the layer that answers `Forecast` with `Effect.provide`, and give a test another one.

## Own work outside a scene

```ts
import { Command } from "arcadekit/commands"
import { Effect, Schema } from "effect"

class Load extends Command.Service<Load>()("menu/Load", {
  args: { id: Schema.String }, success: Schema.String, error: Schema.Literal("Offline")
}) {}
const live = Load.toLayer(({ id }) => Effect.succeed("Loaded " + id))
const menu = Effect.gen(function*() {
  const owner = yield* Command.open<string>(message => console.log(message))
  yield* owner.run(Load.make({ id: "orchard" }).pipe(
    Command.latest("selection"),
    Command.match({ onSuccess: title => title, onFailure: reason => reason })
  ))
  yield* Effect.never
}).pipe(Effect.scoped, Effect.provide(live))
```

Keep the providing Layer alive for the lifetime of the owner. Use `Command.open` for a custom overlay or host. Its synchronous receiver handles local messages. To change a simulation from there, make a choice for the player with `session.press`. `Command.make(name, effect)` handles inline work. `Command.Service` checks declared argument and response schemas. Map typed failures with `Command.match` before dispatch. Use `onDefect` to report unexpected defects.

Within a key, `latest` invalidates older replies, `serial` waits for prior cleanup, `dropWhileBusy` returns `"dropped"` during an active request and `parallel(key, { limit })` bounds active work. The owner rejects overflow with `Command.Full`. `cancel(key)` invalidates queued and active requests. `owner.subscriptions([Subscription.make(key, stream)])` reconciles a complete list. A retained key preserves its original subscription, so include changing dependencies in the key. Scope closure interrupts the work and prevents late delivery.

Run `pnpm run test:commands` for interactive races and `pnpm run bench:commands` for dispatch throughput.
