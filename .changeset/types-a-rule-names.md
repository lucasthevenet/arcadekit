---
"arcadekit": minor
---

A rule written as plain functions names what a system hands it: `Query.ViewOf<typeof Moving>` is the view `yield* Query.View(Moving)` gives, `Component.ColumnsOf<typeof Health>` the columns `eachChunk` hands out for a component the query writes, and `Event.PayloadOf<typeof Hit>` an event's payload.

`System.TickServices` is what the tick may require. A helper bounds an Effect by it and hands it on as a plugin's `setup`, which takes requirements that are a type parameter:

```ts
const staged = <R extends System.TickServices>(
  stage: Effect.Effect<void, never, R>
) => Plugin.make("test/Staged", { setup: stage });
```

Nothing breaks. A `setup` that requires another service still doesn't compile, and the error now also names the services it may require.
