/** Particles in space, on a real WebGL surface. */
import { expect, it, vi } from "@effect/vitest"
import { Effect, Layer } from "effect"
import * as T from "three"
import { Node, Node3D } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Quat, Vec3 } from "arcadekit/math"
import { Draw3D, Three } from "@arcadekit/three"
import { present, presentUntil, services, stage } from "../../../arcadekit/test/surfaces.ts"
import { guard } from "../../../arcadekit/test/browser/guard.ts"

guard()

const still = { capacity: 200, lifetime: [100, 100], speed: [0, 0], size: [2, 2], opacity: [1, 1] } as const

/** A particle that is somewhere, on a node that looks to the side. */
class Spot extends Node.Service<Spot>()("Spot", {
  make: Effect.fnUntraced(function*({ at, ...props }: Partial<Draw3D.ParticlesProps> & { readonly at: Vec3.Vec3 }) {
    yield* Node3D.place({ ...at, rotation: Quat.fromAxisAngle(Vec3.unitY, Math.PI / 2) })
    const dots = yield* Draw3D.Particles.add("Dots", { ...still, ...props })
    yield* dots.burst(1)
  })
}) {}

/** Show a node with a camera that sees ten units, with the origin in the middle. */
const shown = Effect.fnUntraced(function*(make: Effect.Effect<void, never, any>) {
  class Page extends Node.Service<Page>()("Page", {
    make: Effect.fnUntraced(function*() {
      yield* Draw3D.Camera.add("Camera", { projection: "orthographic", height: 10, near: 0 })
      yield* make as Effect.Effect<void>
    })
  }) {}
  const element = yield* stage, scenes: T.Scene[] = []
  const { layer } = Three.configure({ preserveDrawingBuffer: true, beforeRender: scene => { scenes[0] = scene } })
  const handle = yield* Effect.provide(Browser.attach(Browser.surface(Page, { size: [100, 100] }), element), Layer.merge(layer, services))
  for (let i = 0; i < 3; i++) yield* handle.tick
  yield* presentUntil(handle, () => scenes.length > 0)
  present(handle)
  const clouds = () => {
    const found: T.Mesh[] = []
    scenes[0]!.traverse(one => { if (one instanceof T.Mesh && one.material instanceof T.ShaderMaterial) found.push(one) })
    return found
  }
  return {
    handle, clouds,
    color(x: number, y: number) {
      const gl = element.querySelector("canvas")!.getContext("webgl2")!, pixel = new Uint8Array(4)
      gl.readPixels(50 + x * 10, 50 + y * 10, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
      return [...pixel.slice(0, 3)]
    }
  }
})
const close = (...rgb: readonly number[]) => rgb.map(n => expect.toSatisfy((m: number) => Math.abs(m - n) <= 2, `about ${n}`))

it.live("face the camera with the colour they were given, also as light, behind what is nearer and in fog", () => Effect.gen(function*() {
  const { color } = yield* shown(Effect.gen(function*() {
    yield* Draw3D.Plane.add("Wall", { position: [0, 0, -50], scale: 20, color: 0x000080 })
    yield* Draw3D.Fog.add("Fog", { color: 0x00ff00, near: 60, far: 70 })
    yield* Spot.add("Plain", { at: { x: -3, y: 3, z: 0 }, colors: [0x804020] })
    yield* Spot.add("Clear", { at: { x: 0, y: 3, z: 0 }, colors: [0xff0000], opacity: [0.5, 0.5] })
    yield* Spot.add("Light", { at: { x: 3, y: 3, z: 0 }, colors: [0x802000], blend: "add" })
    yield* Spot.add("Behind", { at: { x: -3, y: -3, z: -51 }, colors: [0xffffff] })
    // One in front of another that is drawn first does not cut a hole into it.
    yield* Spot.add("Near", { at: { x: 0, y: -3, z: 2 }, colors: [0xff0000], opacity: [0, 0] })
    yield* Spot.add("Far", { at: { x: 0, y: -3, z: 0 }, colors: [0xffffff] })
  }))
  expect(color(-3, 3)).toEqual(close(0x80, 0x40, 0x20))
  // It is two units wide, whichever way its node looks.
  expect(color(-3.9, 3)).toEqual(close(0x80, 0x40, 0x20))
  expect(color(-4.2, 3)).toEqual(close(0, 0, 0x80))
  expect(color(0, 3)).toEqual(close(0x80, 0, 0x40))
  expect(color(3, 3)).toEqual(close(0x80, 0x20, 0x80))
  expect(color(-3, -3)).toEqual(close(0, 0, 0x80))
  expect(color(0, -3)).toEqual(close(0xff, 0xff, 0xff))
}).pipe(Effect.scoped))

it.live("lose their light in fog, or take on its colour", () => Effect.gen(function*() {
  const { color } = yield* shown(Effect.gen(function*() {
    yield* Draw3D.Fog.add("Fog", { color: 0x00ff00, near: 0, far: 10 })
    yield* Spot.add("Plain", { at: { x: -3, y: 0, z: -20 }, colors: [0xff0000] })
    yield* Spot.add("Light", { at: { x: 3, y: 0, z: -20 }, colors: [0xff0000], blend: "add" })
  }))
  expect(color(-3, 0)).toEqual(close(0, 0xff, 0))
  expect(color(3, 0)).toEqual(close(0, 0, 0))
}).pipe(Effect.scoped))

it.live("show a picture that is tinted, once it is there", () => Effect.gen(function*() {
  // Clear all around its middle, so it looks the same however a particle is turned.
  const picture = new T.DataTexture(new Uint8Array(4 * 9).fill(0xff, 16, 20), 3, 3)
  picture.image.data![16] = 0x80
  picture.colorSpace = T.SRGBColorSpace
  picture.needsUpdate = true
  let map: T.Texture | undefined
  const { color, handle } = yield* shown(Effect.gen(function*() {
    yield* Draw3D.Particles.add("Dots", {
      ...still, size: [6, 6], capacity: 1, rate: 1, map: Effect.sync(() => map), colors: [0xff8000]
    })
  }))
  expect(color(0, 0)).toEqual([0, 0, 0])
  map = picture
  present(handle)
  expect(color(0, 0)).toEqual(close(0x80, 0x80, 0))
  expect(color(0, 0.8)).toEqual(close(0x80, 0x80, 0))
  expect(color(0, 1.8)).toEqual([0, 0, 0])
  picture.dispose()
}).pipe(Effect.scoped))

it.live("are one object for as long as their node is there, however many there are", () => Effect.gen(function*() {
  let rate = 0
  const { handle, clouds, color } = yield* shown(Effect.gen(function*() {
    yield* Draw3D.Particles.add("Dots", { ...still, rate: Effect.sync(() => rate), colors: [0xff0000] })
  }))
  // It is there before the first one, so that a burst does not wait until its shader is ready.
  const [cloud] = clouds(), disposed = vi.fn()
  ;(cloud!.material as T.Material).addEventListener("dispose", disposed)
  expect(color(0, 0)).toEqual([0, 0, 0])
  for (const [each, count] of [[10, 10], [90, 100], [100, 200]] as const) {
    rate = each
    yield* handle.tick
    present(handle)
    expect(clouds()).toEqual([cloud])
    expect((cloud!.geometry as T.InstancedBufferGeometry).instanceCount).toBe(count)
    expect(color(0, 0)).toEqual([255, 0, 0])
  }
  expect(disposed).not.toHaveBeenCalled()
}).pipe(Effect.scoped))
