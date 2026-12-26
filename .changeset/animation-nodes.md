---
"arcadekit": minor
---

`Animation.add` adds a node that plays an animation, so a game no longer steps one by hand:

```ts
const body = yield* Animation.add("Body", Pip)
yield* Node.connect(body.marked, () => caught.update(n => n + 1))
yield* Node.connect(body.finished, clip => clip === "Faint" ? Node.free : Effect.void)
yield* body.play("Leap")
```

`marked` tells each marker it passes, and `finished` tells the clip that came to its end. A clip that loops does not say `finished`. A view reads `body.state` and gives it to `Pip.sample`.

**Breaking:** the schema of the names in `on` is `event` and no longer `signal`, because a signal is now something that nodes connect to. Write `Pip.event` for `Pip.signal`. `initial`, `play`, `send`, `step` and `sample` of a definition stay as they are.
