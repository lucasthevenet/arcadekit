---
title: "A first scene"
topics: [core, browser]
---

```ts
import { Schema } from "effect"
import { Input, Scene, Tick } from "arcadekit"

const Rink = Scene.define({
  name: "Rink",
  clock: Tick.fixed(60),
  input: { steer: Input.axis() },
  model: Schema.Struct({ x: Schema.Finite })
}).logic({
  init: () => ({ x: 160 }),
  step: $ => $.evolve({
    x: x => Math.max(8, Math.min(312, x + $.input.steer * 120 * $.dt))
  })
})

const start = Rink.initial({})
const next = Rink.step(start, { input: { steer: 1 } })
console.log(next.state.model.x) // 162
```

A tick samples a complete input state. An omitted axis is zero and an omitted button is false. `$.dt` is the step duration in seconds. Use `$.random()` for seeded draws and keep wall time, I/O and mutable external data out of rules. The engine freezes committed records and arrays. Avoid mutable containers and use synchronous schemas with JSON-compatible encodings.

## Draw the same scene

```ts
import { Effect, Fiber, Layer } from "effect"
import { BrowserHost, Canvas } from "arcadekit/browser"

const screen = Canvas.scene(Rink).make({
  size: [320, 180],
  bindings: { steer: Input.keys("ArrowLeft", "ArrowRight") },
  view: (h, frame) => h.circle("skater", {
    x: frame.lerp(m => m.x), y: 90, radius: 8, fill: "#137c72"
  })
})

export function mount(canvas: HTMLCanvasElement) {
  const fiber = Effect.runFork(Layer.launch(BrowserHost.mount(screen, {}, canvas)))
  return () => Effect.runPromise(Fiber.interrupt(fiber))
}
```

Use `mount` with a canvas in a browser app and click or tab into it to steer. The [complete example](../../../../../../examples/rink.ts) exports the running fiber. The host samples held keys each tick. Map one-shot actions with `onPress` using keyboard codes such as `Space`. Repeats are ignored. Losing focus clears the keys and resets the clock.

The clock rounds absolute timestamps to microseconds. The local default runs up to five ticks per frame, discards any excess elapsed time and reports the dropped count to the view. Use `{ backlog: "retain" }` to catch up across frames. Drawing interpolates between the last two committed states.
