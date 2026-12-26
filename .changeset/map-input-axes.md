---
"arcadekit": minor
---

Turn a stick by the camera before a match gets it. `Input.map` in the branch of a seat changes the axes of a group:

```ts
class HeroCamera extends Node.Service<HeroCamera>()("HeroCamera", {
  make: Effect.gen(function*() {
    const yaw = yield* Node.state(0)
    yield* Input.map(Pad, ({ MoveX, MoveY }) => Effect.map(yaw.get, yaw => {
      const { x, y } = Vec2.rotate(Vec2.make(MoveX, MoveY), yaw)
      return { MoveX: x, MoveY: y }
    }))
    return { yaw: yaw.get, turn: yaw.set }
  })
}) {}

yield* Seat.each("Cameras", HeroCamera, { in: match })
```

The other machines, a recording and a rollback hold the turned stick, so nobody else has to know where the camera points. [The input guide](https://arcadekit.dev/guides/input/#turn-a-stick-by-the-camera) shows a whole page, and when to send the angle instead.
