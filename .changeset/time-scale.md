---
"arcadekit": minor
"@arcadekit/rapier": minor
---

`Node.timeScale` slows, stops or speeds up a node and everything below it:

```ts
const time = yield* Node.timeScale()
yield* Node.connect(Input.pressed(Moves.Focus), () => time.set(0.5))
yield* Node.connect(body.entered, () => time.hold(0, "100 millis"))
yield* Node.connect(time.over, () => body.push({ x: 4 }))
```

- Timers, timelines, tweens, abilities, animations, behavior trees, `Node.delta`, physics bodies and ECS worlds all go by it. Presses, messages and signals still reach a node that stands still.
- `hold` takes a scale for a while and goes back to what was `set`. `over` tells when it came to its end, and `left` how long it still lasts.
- Scales multiply, those of the nodes above and several on one node.
- The scale is part of the match. It is saved in checkpoints, rolled back and replayed.
- What must go on, such as the score or the camera, belongs beside the node and not below it.

**Breaking:** `Node.delta` is refused in `make`, because it can be another number on each tick. Ask for it in the handler that uses it.

**Breaking:** Timers, timelines, tweens, abilities, animations and behavior trees keep their moments in another form. A checkpoint or recording of an earlier version is refused when the game has one of them.

**Breaking:** A solver of your own has to follow the new `speed` of a row, which says how much of the step passes for that body. `Physics2D.Rows` and `Physics3D.Rows` no longer have `chunks`. The clips of `Animation.sprites` and `Animation.model` take the ticks that pass as the third argument of `step`, and `faded` can be a fraction.
