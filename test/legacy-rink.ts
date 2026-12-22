/** The skater on the old runtime, for the tests of that runtime. Both go in phase 6. */
import { Effect, Layer, Schema } from "effect"
import { Input, Scene, Tick } from "arcadekit"
import { BrowserHost, Canvas } from "arcadekit/browser"

export const Rink = Scene.define({
  name: "Rink",
  model: Schema.Struct({ x: Schema.Finite }),
  input: Input.layout({ steer: Input.axis() }),
  clock: Tick.fixed(60)
}).logic({
  init: () => ({ x: 160 }),
  step: ($) => $.evolve({
    x: x => Math.max(8, Math.min(312,
      x + $.input.steer * 120 * $.dt))
  })
})

export const Screen = Canvas.scene(Rink).make({
  size: [320, 180],
  profiles: [{ name: "Controls", bindings: { steer: Input.keys("ArrowLeft", "ArrowRight") } }],
  view: h => h.circle("skater", {
    x: h.lerp(m => m.x), y: 90, radius: 8, fill: "#137c72"
  })
})

export function mount(canvas: HTMLCanvasElement) {
  return Layer.launch(BrowserHost.mount(Screen, {}, canvas)).pipe(Effect.runFork)
}
