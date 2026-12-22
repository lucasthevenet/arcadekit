import { Effect, Fiber, Schema } from "effect"
import { Actions, Scene } from "arcadekit"
import { Canvas, Screen } from "arcadekit/browser"

export const Pad = Actions.actions("rink", {
  steer: Actions.axis([Actions.keys("ArrowLeft", "ArrowRight")])
})

export const Rink = Scene.simulation({
  name: "Rink",
  input: { steer: Pad.steer },
  model: Schema.Struct({ x: Schema.Finite })
})

export const RinkLogic = Rink.logic({
  init: () => ({ x: 160 }),
  step: $ => $.evolve({
    x: x => Math.max(8, Math.min(312, x + $.input.steer * 120 * $.dt))
  })
})

export const RinkView = Canvas.scene(RinkLogic).make({
  size: [320, 180],
  view: h => h.circle("skater", { x: h.lerp(m => m.x), y: 90, radius: 8, fill: "#137c72" })
})

/** Play under an element. Call the result to stop and release everything. */
export function mount(element: HTMLElement) {
  const fiber = Effect.runFork(Effect.scoped(Screen.run(Screen.game(RinkView), element, { actions: [Pad] })))
  return () => Effect.runPromise(Fiber.interrupt(fiber))
}
