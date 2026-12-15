---
title: "Commands and subscriptions"
topics: [commands]
---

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

Keep the providing Layer alive for the lifetime of the owner. Acquire one owner inside `Scene.resources` for each scene instance or in an overlay scope. Its synchronous receiver handles local messages. Send gameplay changes through the session's recorded actions at the point of acceptance. Replay does not rerun requests. `Command.make(name, effect)` handles inline work. `Command.Service` checks declared argument and response schemas. Map typed failures with `Command.match` before dispatch. Use `onDefect` to report unexpected defects.

Within a key, `latest` invalidates older replies, `serial` waits for prior cleanup, `dropWhileBusy` returns `"dropped"` during an active request and `parallel(key, { limit })` bounds active work. The owner rejects overflow with `Command.Full`. `cancel(key)` invalidates queued and active requests. `owner.subscriptions([Subscription.make(key, stream)])` reconciles a complete list. A retained key preserves its original subscription, so include changing dependencies in the key. Scope closure interrupts the work and prevents late delivery.

Run `pnpm run test:commands` for interactive races and `pnpm run bench:commands` for dispatch throughput.
