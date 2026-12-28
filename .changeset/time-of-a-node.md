---
"arcadekit": minor
---

`Node.timeScale` slows, stops or speeds up a node and all below it. Timers, timelines, tweens, abilities, animations, behavior trees, entity systems, kinematic bodies and `Node.delta` follow. Input, sound, particles, cameras and dynamic bodies go on as before.

```ts
export class Ring extends Node.Service<Ring>()("Ring", {
  make: Effect.gen(function*() {
    const stop = yield* Node.timer("100 millis")
    yield* Node.connect(Input.pressed(Pad.Strike), () => stop.start())
    // A strike stops the fighter for a tenth of a second.
    const pace = Effect.map(stop.left, left => left > 0 ? 0 : 1)
    return yield* Node.box("Stage", Node.timeScale(pace), Fighter.add("Fighter"))
  })
}) {}
```

The scale is a number, or an Effect that is asked once in each tick. Scales in each other multiply. `Node.timeScale` gives the speed that comes out, so a node of the page can follow it.

`Node.process` and `Node.frame` do not run in a node whose time stands still. A process that has to run anyway belongs in a node above.
