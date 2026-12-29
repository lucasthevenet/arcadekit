---
"arcadekit": minor
---

`Node.between` blends the state of a page too. Before, it gave the value of the tick, so what moved with a clock of the page stuttered on a display that is faster than the ticks. It works for `Node.state`, the `left` of a timer, `Node2D.pose` and `Node3D.pose`, and for bodies and ECS worlds that a page holds.

```ts
class Banner extends Node.Service<Banner>()("Banner", {
  make: Effect.gen(function*() {
    const x = yield* Node.state(0)
    yield* Node.process(Effect.flatMap(Node.delta, dt => x.update(x => x + 120 * dt)))
    yield* Draw2D.Text.add("Words", { x: Node.between(x.get), y: 40, value: "Ready", font: "16px sans-serif", fill: "white" })
  })
}) {}
```

A value that a tick puts somewhere else now glides there within that tick, as one of a game does. Read it without `Node.between` to let it jump. What is set between two ticks, as by a click or in `Node.frame`, is there at once.
