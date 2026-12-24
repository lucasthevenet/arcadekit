---
"arcadekit": minor
---

Turn a stick by the camera before a session gets it. `Input.map` changes the axes of a group, and `Session.local`, `Session.online` and `Session.replica` take the result as the live option `input`.

```ts
children: ({ model: { yaw } }) => ({
  race: Session.online(RaceLogic, {
    room: "practice",
    input: Input.map(Pad, ({ MoveX, MoveY }) => {
      const { x, y } = Vec2.rotate(Vec2.make(MoveX, MoveY), yaw)
      return { MoveX: x, MoveY: y }
    })
  })
})
```

The other machines, a recording and a rollback hold the turned stick, so nobody else has to know where the camera points. [The input guide](https://arcadekit.dev/guides/input/#turn-a-stick-by-the-camera) shows a whole page, and when to send the angle instead.
