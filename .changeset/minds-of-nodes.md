---
"arcadekit": minor
---

A behavior tree is part of a node now, and its tasks are Effects. A task moves the body of its node, changes its state and asks for the nodes above, so the `board` and the `input` of a tree are gone.

```ts
class Guard extends Node.Service<Guard>()("Guard", {
  make: Effect.gen(function*() {
    const alarmed = yield* Node.state(false)
    const mind = yield* Behavior.make(Behavior.priority(
      Behavior.when(alarmed.get, Behavior.action("Hide", hide)),
      Behavior.sequence(Behavior.action("Walk", walk), Behavior.wait("Look", "2 seconds"))
    ))
    return { doing: mind.active, alarm: alarmed.set(true) }
  })
}) {}
```

The node goes through its tree on every tick by itself, and `{ while: awake.get }` lets it stand still. `Behavior.ensuring` runs an Effect when a task is over, also when it was interrupted. Times are durations in place of ticks. `Behavior.tree` and `invert` are gone, and behavior trees no longer run in the systems of an ECS world. [The upgrade guide](https://arcadekit.dev/guides/migration/#behavior-trees) lists each old name beside its replacement.
