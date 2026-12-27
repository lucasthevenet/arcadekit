/** What is seen through a see-through shape, on a real WebGL surface. */
import { expect, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { Input, Node, Seat } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Draw3D, Three } from "@arcadekit/three"
import { present, presentUntil, services, stage } from "../../../arcadekit/test/surfaces.ts"
import { guard } from "../../../arcadekit/test/browser/guard.ts"

guard()

const Pad = Input.actions("Lake", { Freeze: Input.button() })
const PadKeys = Input.bind(Pad, { Freeze: [Input.key("KeyF")] })

/** Seen from above. The near end of the lake is over the ball, and the middle of the lake is farther away than the ball. */
class Lake extends Node.Service<Lake>()("Lake", {
  make: Effect.gen(function*() {
    const frozen = yield* Node.state(false)
    yield* Node.connect(Seat.anyone.pressed(Pad.Freeze), () => frozen.update(on => !on))
    yield* Draw3D.Camera.add("Camera", { projection: "orthographic", height: 10, near: 0 })
    yield* Draw3D.Plane.add("Water", {
      position: [0, 0, -10], rotation: [0, Math.PI / 4, 0], scale: [12, 10, 1], color: 0x0000ff,
      opacity: Effect.map(frozen.get, frozen => frozen ? 1 : 0.5)
    })
    yield* Draw3D.Sphere.add("Ball", { position: [-3, 0, -9], scale: 2, color: 0xff0000, opacity: 0.5 })
  })
}) {}

it.live("a see-through shape shows a see-through one behind it, and hides it while it is opaque", () => Effect.gen(function*() {
  const element = yield* stage
  let drawn = false
  const { layer } = Three.configure({ preserveDrawingBuffer: true, beforeRender: () => { drawn = true } })
  const handle = yield* Effect.provide(
    Browser.attach(Browser.surface(Lake, { size: [100, 100] }), element).pipe(Effect.provide(Input.layer(PadKeys))),
    Layer.merge(layer, services)
  )
  yield* presentUntil(handle, () => drawn)
  const ball = () => {
    present(handle)
    const gl = element.querySelector("canvas")!.getContext("webgl2")!, pixel = new Uint8Array(4)
    gl.readPixels(20, 50, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
    return { red: pixel[0]! > 0, blue: pixel[2]! > 0 }
  }
  const freeze = Effect.gen(function*() {
    for (const type of ["keydown", "keyup"]) {
      document.dispatchEvent(new KeyboardEvent(type, { code: "KeyF" }))
      yield* handle.tick
    }
  })
  expect(ball()).toEqual({ red: true, blue: true })
  yield* freeze
  expect(ball()).toEqual({ red: false, blue: true })
  yield* freeze
  expect(ball()).toEqual({ red: true, blue: true })
}).pipe(Effect.scoped))
