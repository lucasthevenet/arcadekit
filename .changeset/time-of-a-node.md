---
"arcadekit": minor
"@arcadekit/rapier": minor
---

A node can slow, stop or speed up time for itself and everything below it. `Node.timeScale` takes an Effect that gives the speed. 1 is full speed, and at 0 the node stands still.

```ts
const speed = yield* Node.state(1)
yield* Node.box("World", Node.timeScale(speed.get), Arena.add("Arena"))
```

`Node.delta`, timers, timelines, tweens, abilities, behaviors, animations, entity worlds and bodies follow it. Presses, messages and signals are still heard, and `Node.tick` keeps counting. The scale is asked at the start of every tick and when the node joins, scales multiply, and a checkpoint keeps where each one stands.

A definition of clips takes how many ticks go by as the third argument of `step`. A row of `Physics2D.Rows` and `Physics3D.Rows` can have a `rate`.
