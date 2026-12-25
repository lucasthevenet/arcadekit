---
title: "Commands and subscriptions"
topics: [commands]
---

A page often has to wait: for a file, a server or a stream of events. The rules of a game cannot do that, because every machine must be able to run them again and get the same result. A node of the page can. It starts the work with `Node.fork` and goes on.

This guide shows how to load something in a node, what to do when requests overlap, and how to run such work without a page.

## Ask for something

The radio below asks for a forecast when the player tunes in, and listens to a station as long as it exists.

```ts
import { Context, Effect, Schema, Stream } from "effect"
import { Input, Node } from "arcadekit"

class Forecast extends Context.Service<Forecast, {
  readonly of: (route: string) => Effect.Effect<string, "Offline">
}>()("lookout/Forecast") {}

const Dial = Input.actions("Dial", { Tune: Input.choice({ route: Schema.String }) })

/** One request. It ends when the answer is there, and it is interrupted when somebody ends it before. */
class Lookup extends Node.Service<Lookup>()("Lookup", {
  make: Effect.fnUntraced(function*({ route }: { readonly route: string }) {
    const answered = yield* Node.signal<string>()
    yield* Node.fork(Effect.gen(function*() {
      const forecast = yield* Forecast
      const weather = yield* forecast.of(route).pipe(Effect.catch(reason => Effect.succeed(reason)))
      yield* answered.emit(weather)
    }))
    return { answered }
  })
}) {}

class Radio extends Node.Service<Radio>()("Radio", {
  make: Effect.fnUntraced(function*() {
    const weather = yield* Node.state(""), beats = yield* Node.state(0)

    const lookups = yield* Node.group("Lookups", Lookup, ({ answered }) => Node.connect(answered, weather.set))
    yield* Node.connect(Node.pressed(Dial.Tune), Effect.fnUntraced(function*({ data }) {
      yield* lookups.free(() => true)
      yield* weather.set("Tuning…")
      yield* lookups.spawn({ route: data.route })
    }))

    yield* Node.fork(Stream.runForEach(Stream.tick(400), () => beats.update(n => n + 1)))
    return { weather: weather.get, beats: beats.get }
  })
}) {}
```

- `Node.fork` runs an Effect beside the page. It has the services of the program and every node above, and it changes state like any handler.
- It is interrupted when its node ends. A closed radio leaves no request and no open stream behind.
- An Effect that fails is logged, and the page goes on. Turn a failure the player should see into a value, as `Effect.catch` does here.
- To listen to a stream, run it in `Node.fork` with `Stream.runForEach`.

The program provides the service. Give `Browser.run` a layer with `Effect.provide`, and give a test another one.

```ts
import { Layer } from "effect"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"

const RadioView = Browser.node(Radio, Effect.fnUntraced(function*(h, radio) {
  return h.output(yield* radio.weather)
}))
const Sunny = Layer.succeed(Forecast)({ of: route => Effect.succeed(`${route}: clear skies`) })

const tuned = Effect.gen(function*() {
  const story = yield* Story.run(RadioView, { actions: [Dial] })
  yield* story.press(0, Dial.Tune({ route: "Ridge" }))
  yield* story.tick()
  return yield* story.read(radio => radio.weather)
}).pipe(Effect.scoped, Effect.provide(Sunny))
Effect.runPromise(tuned).then(console.log) // Ridge: clear skies
```

## Decide what overlapping requests do

A player can tune again before the first answer is there. A request that is a node of its own makes the rule a matter of who is in the group.

| Rule | What the handler does |
| --- | --- |
| The newest wins | `lookups.free(() => true)`, then `spawn`. A slow old answer can never overwrite a fast new one |
| Ignore a new one while one runs | Look at `lookups.all` first, and `spawn` only when it is empty |
| Let them all run | Only `spawn` |
| One per thing | `lookups.free(it => it.route === route)`, then `spawn` |

A request that never overlaps needs no node. Call `Node.fork` in the handler.

A replay starts none of this, because a recording holds only the game. When the rules themselves need an answer, use [a policy](/guides/messages/#ask-a-service).

## Own work outside a page

A custom overlay or a tool may need the same rules without any nodes. `Command.open` gives it an owner that runs requests and hands each result to a function.

```ts
import { Command } from "arcadekit/commands"

class Load extends Command.Service<Load>()("menu/Load", {
  args: { id: Schema.String }, success: Schema.String, error: Schema.Literal("Offline")
}) {}
const live = Load.toLayer(({ id }) => Effect.succeed("Loaded " + id))

export const menu = Effect.gen(function*() {
  const owner = yield* Command.open<string>(message => console.log(message))
  yield* owner.run(Load.make({ id: "orchard" }).pipe(
    Command.latest("selection"),
    Command.match({ onSuccess: title => title, onFailure: reason => reason })
  ))
  yield* Effect.never
}).pipe(Effect.scoped, Effect.provide(live))
```

`Command.Service` checks the arguments and the answer against their schemas. `Command.make(name, effect)` handles inline work. Map typed failures with `Command.match` before you run the request. Use `onDefect` to report unexpected defects. Keep the layer alive as long as the owner.

Requests with the same key follow one rule. `latest` drops the older request and its answer. `serial` runs one after the other. `dropWhileBusy` returns `"dropped"` while a request runs. `parallel(key, { limit })` bounds how many run at once. The owner refuses more than its `capacity`, 256 by default, with `Command.Full`.

`cancel(key)` ends queued and running requests. `owner.subscriptions([Subscription.make(key, stream)])` takes the complete list of streams that should be open. A key that stays in the list keeps its stream, so put what changes into the key. Closing the scope interrupts everything, and nothing is delivered after that.

To change a game that you drive yourself with `Session.run`, press a control for a player with `session.press`.

Run `pnpm run test:commands` for interactive races and `pnpm run bench:commands` for dispatch throughput.
