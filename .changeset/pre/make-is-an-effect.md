---
"arcadekit": minor
---

The `make` of a node without props can be an Effect, as in Effect's own `Context.Service`:

```ts
class Lamp extends Node.Service<Lamp>()("Lamp", {
  make: Effect.gen(function*() {
    const lit = yield* Node.state(false)
    return { lit: lit.get, light: lit.set(true) }
  })
}) {}
```

A function still works. The guides now write one with props as `Effect.fn(function*(props) { ... })`, and handlers and methods with `Effect.fn` too.
