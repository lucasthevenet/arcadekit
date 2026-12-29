/** What is seen where shapes are at the same place, on a real WebGL surface. */
import { expect, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { Node } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Quat, Vec3 } from "arcadekit/math"
import { Draw3D, Three } from "@arcadekit/three"
import { present, presentUntil, services, stage } from "../../../arcadekit/test/surfaces.ts"
import { guard } from "../../../arcadekit/test/browser/guard.ts"
import { shapeMaterial } from "../../src/materials.ts"

guard()

const [width, height] = [240, 160]
interface Sheet { readonly at: Vec3.Vec3; readonly turn: Quat.Quat; readonly size: readonly [number, number] }
type View = readonly [ground: readonly Sheet[], stripes: readonly Sheet[], stains: readonly Sheet[]]
const up = Quat.normalize({ x: -1, y: 0, z: 0, w: 1 })
/** Three sheets in one plane before the camera, each with other corners, so each comes to depths of its own. */
function sheets(turn: Quat.Quat, away: number): View {
  const wide = away * 0.8, sheet = (x: number, y: number, w: number, h: number): Sheet => ({
    at: Vec3.add(Vec3.make(0, 0, -away), Quat.rotate(turn, Vec3.make(x * wide, y * wide, 0))), turn, size: [w * wide, h * wide]
  })
  return [[sheet(0, 0, 1.7, 1.3)], [sheet(0.1, 0.07, 0.8, 0.6)], [sheet(0.03, 0.09, 0.3, 0.4)]]
}
const flat = (x: number, z: number, w: number, h: number): Sheet => ({ at: Vec3.make(x, -1.7, z), turn: up, size: [w, h] })
const views: readonly View[] = [
  [
    Array.from({ length: 600 }, (_, i) => flat((i % 20 - 10) * 20, 20 - 20 * Math.floor(i / 20), 20, 20)),
    Array.from({ length: 60 }, (_, i) => flat(i % 3 - 1, -3 - 9 * Math.floor(i / 3), 0.3, 4.1)),
    Array.from({ length: 40 }, (_, i) => flat(i % 2 - 0.4, -4.3 - 13 * Math.floor(i / 2), 1.3, 2.7))
  ],
  // Straight on, from the side, and along the sheets.
  ...[0, 0.3, 1.4].flatMap(side => [5, 300, 1000].map(away =>
    sheets(Quat.normalize({ x: 0.05, y: Math.sin(side / 2), z: 0.1, w: Math.cos(side / 2) }), away)))
]

const show = (props: readonly [Three.Shape, Three.Shape, Three.Shape]) => Effect.gen(function*() {
  const element = yield* stage
  let drawn = false, view: readonly (readonly Sheet[])[] = views[0]!
  class Street extends Node.Service<Street>()("Street", {
    make: () => Effect.gen(function*() {
      yield* Draw3D.Camera.add("Camera", { fov: 57 })
      yield* Three.paint(h => view.flatMap((sheets, k) => sheets.map(({ at, turn, size }, i) => h.plane(`${k} ${i}`, {
        position: [at.x, at.y, at.z], quaternion: [turn.x, turn.y, turn.z, turn.w], scale: [...size, 1], ...props[k]
      }))))
    })
  }) {}
  const { layer } = Three.configure({ preserveDrawingBuffer: true, beforeRender: () => { drawn = true } })
  const handle = yield* Effect.provide(Browser.attach(Browser.surface(Street, { size: [width, height] }), element), Layer.merge(layer, services))
  yield* presentUntil(handle, () => drawn)
  /** How many pixels are mostly red, green and blue. */
  return (next: typeof view) => {
    view = next
    present(handle)
    const gl = element.querySelector("canvas")!.getContext("webgl2")!, pixels = new Uint8Array(width * height * 4), sums = [0, 0, 0]
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
    for (let i = 0; i < pixels.length; i += 4) for (const k of [0, 1, 2]) if (pixels[i + k]! > 127) sums[k]!++
    return sums
  }
})

it.live("a shape shows what lies on it at the same place by its steps", () => Effect.gen(function*() {
  const count = yield* show([{ color: 0xff0000 }, { color: 0x00ff00, above: 1 }, { color: 0x0000ff, above: 2 }])
  for (const [i, [ground, stripes, stains]] of views.entries()) {
    const all = count([ground, stripes, stains])
    expect(all[2], `the stains of view ${i}`).toBe(count([[], [], stains])[2])
    expect(all[1], `the stripes of view ${i}`).toBe(count([[], stripes, stains])[1])
    expect(Math.min(...all)).toBeGreaterThan(20)
  }
}).pipe(Effect.scoped))

it("steps are whole numbers from 0 to 8", () => {
  const { update } = shapeMaterial(false)
  for (const above of [0.01, -1, 9, Infinity, NaN]) expect(() => update({ above }, undefined)).toThrow("a whole number from 0 to 8")
})
