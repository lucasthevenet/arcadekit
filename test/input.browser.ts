import { Effect, Exit, Scope } from "effect"
import { Input } from "arcadekit"
import { BrowserInput } from "arcadekit/browser"

const scope = Scope.makeUnsafe()
const canvas = document.querySelector("canvas")!
const zone = { x: 0, y: 0, width: 0.5, height: 1 }
const reader = Effect.runSync(BrowserInput.open(canvas, {
  steer: Input.axis(), x: Input.axis(), y: Input.axis(), zoom: Input.axis(), drag: Input.button(),
  left: Input.axis(), right: Input.axis(), walk: Input.axis()
}, {
  bindings: {
    steer: Input.keys("KeyA", "KeyD"), drag: Input.mouse(),
    x: Input.pointer("x"), y: Input.pointer("y"), zoom: Input.wheel(),
    left: Input.touchAxis("x", zone), right: Input.touchAxis("x", { ...zone, x: 0.5 }),
    walk: Input.gamepadAxis("LeftX")
  },
  triggers: [
    Input.press(Input.mouse(), "down"), Input.release(Input.mouse(), "up"),
    Input.press(Input.touch(zone), "tap"), Input.press(Input.gamepad("South"), "pad")
  ]
}).pipe(Scope.provide(scope)))

export const sample = () => Effect.runSync(reader.sample)
export const close = () => Effect.runPromise(Scope.close(scope, Exit.void))
