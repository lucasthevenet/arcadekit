import { Effect, Fiber, Layer, Schema } from "effect"
import { Input, Scene, Tick } from "arcadekit"
import { BrowserHost, Canvas } from "arcadekit/browser"

export const Run = Scene.define({
  name: "Run",
  clock: Tick.fixed(60),
  input: { move: Input.axis() },
  model: Schema.Struct({ x: Schema.Finite })
}).logic({
  init: () => ({ x: 160 }),
  step: $ => $.evolve({
    x: x => Math.max(8, Math.min(312, x + $.input.move * 120 * $.dt))
  })
})

const screen = Canvas.scene(Run).make({
  size: [320, 80],
  bindings: { move: Input.keys("ArrowLeft", "ArrowRight") },
  view: (h, frame) => h.circle("runner", {
    x: frame.lerp(model => model.x), y: 40, radius: 8, fill: "#ffda62"
  })
})

export function mount(canvas: HTMLCanvasElement) {
  const game = Effect.runFork(Layer.launch(BrowserHost.mount(screen, {}, canvas)))
  return () => Effect.runPromise(Fiber.interrupt(game))
}
