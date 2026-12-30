/** What is out of view is left out, and every pixel is the same, also where it throws a shadow into the picture. */
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Node, Node3D, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Quat, Vec3 } from "arcadekit/math"
import { Draw3D, Three } from "@arcadekit/three"
import { present, presentUntil, services, stage } from "../../../arcadekit/test/surfaces.ts"
import { guard } from "../../../arcadekit/test/browser/guard.ts"
import { dancer, puppet } from "../fixtures/puppet.ts"

guard()

const [width, height] = [240, 160]
const kinds = ["box", "sphere", "plane", "puppet", "dancer", "off"] as const
/** The same numbers each time, spread from -1 to 1. */
const spread = (i: number, k: number) => {
  let n = Math.imul(i * 8 + k, 0x9e3779b1)
  n = Math.imul(n ^ n >>> 15, 0x85ebca6b)
  return ((n ^ n >>> 13) >>> 0) / 2 ** 31 - 1
}

class Thing extends Node.Service<Thing>()("Thing", {
  make: Effect.fnUntraced(function*({ i }: { readonly i: number }) {
    const turn = spread(i, 1), axis = Vec3.normalize(Vec3.make(turn, 1, 0.3))
    const place = yield* Node3D.place({
      x: 60 * spread(i, 2), y: 4 + 3.5 * spread(i, 3), z: 60 * spread(i, 4), rotation: Quat.fromAxisAngle(axis, turn * 6)
    })
    yield* Node.process(place.update(at => ({
      ...at, x: at.x + turn / 60, rotation: Quat.multiply(at.rotation, Quat.fromAxisAngle(Vec3.unitY, 1 / 60))
    })))
    return { kind: kinds[i % kinds.length]!, size: 1.2 + 0.8 * spread(i, 5) }
  })
}) {}
class Field extends Node.Service<Field>()("Field", {
  make: Effect.gen(function*() {
    const things = yield* Node.group("Things", Thing)
    for (let i = 0; i < 300; i++) yield* things.spawn({ i })
  })
}) {}
class ThingView extends Node.Service<ThingView>()("ThingView", {
  make: Effect.fnUntraced(function*({ kind, size }: Node.Observed<typeof Thing>) {
    const props = { scale: [size, size * 2, size / 2] as const, color: 0x4488ff, lit: true, castShadow: true, receiveShadow: true }
    if (kind === "box") yield* Draw3D.Box.add("It", props)
    if (kind === "sphere") yield* Draw3D.Sphere.add("It", props)
    if (kind === "plane") yield* Draw3D.Plane.add("It", { ...props, castShadow: false })
    if (kind === "off") yield* Draw3D.Box.add("It", { ...props, position: [3, 0, 1], rotation: [1, 2, 0] })
    if (kind === "puppet" || kind === "dancer") yield* Draw3D.Model.add("It", {
      model: yield* Node.load(kind === "puppet" ? puppet : dancer), castShadow: true, scale: size,
      clips: Effect.map(Node.tick, tick => [{ name: ["Reach", "Lift", "Tilt"][tick % 3]!, time: tick % 7 / 7 }])
    })
  })
}) {}

it.live("draws the same picture as when nothing is left out", () => Effect.gen(function*() {
  let look = 0, loaded = false
  const sight = Effect.sync(() => ({
    x: 30 * Math.sin(look / 3), y: 5, z: 20 * Math.cos(look / 2), rotation: Quat.fromAxisAngle(Vec3.unitY, look)
  }))
  const show = (everything: boolean) => Effect.gen(function*() {
    class Page extends Node.Service<Page>()("Page", {
      make: Effect.gen(function*() {
        if (everything) yield* Draw3D.bounds("everywhere")
        const models = yield* Effect.all([Node.load(puppet), Node.load(dancer)])
        yield* Node.frame(() => Effect.map(Effect.all(models), models => { loaded = models.every(model => model !== undefined) }))
        yield* Draw3D.AmbientLight.add("Sky", { intensity: 0.5 })
        yield* Draw3D.Plane.add("Ground", { rotation: [-Math.PI / 2, 0, 0], scale: 200, color: 0xccbb99, lit: true, receiveShadow: true })
        yield* Node.follow(Thing, ThingView, { in: yield* Session.add("Match", Node.simulation(Field), { frozen: Effect.succeed(true) }) })
        yield* Node.box("Eye", Node3D.bind(sight), Effect.all([
          Draw3D.Camera.add("Camera", { fov: 60, far: 60 }),
          Draw3D.DirectionalLight.add("Sun", { from: [2, 1, 1], intensity: 2, shadow: { reach: 15, mapSize: 512 } }),
          // It is behind the camera, so what is between them throws shadows into the picture.
          Draw3D.PointLight.add("Lamp", { position: [6, 6, 14], reach: 30, intensity: 900, color: 0xffcc88, shadow: {} })
        ]))
      })
    }) {}
    let shown = 0, drawn = false
    const element = yield* stage
    const { layer } = Three.configure({
      preserveDrawingBuffer: true, background: 0x223344,
      beforeRender(scene) {
        drawn = true
        shown = 0
        scene.traverse(({ type }) => { if (type === "Mesh" || type === "SkinnedMesh") shown++ })
      }
    })
    const handle = yield* Effect.provide(Browser.attach(Browser.surface(Page, { size: [width, height] }), element), layer)
    // Every model is there a moment after the first one, because all come from one file.
    yield* presentUntil(handle, () => drawn && loaded)
    yield* Effect.sleep("200 millis")
    return () => {
      present(handle)
      const gl = element.querySelector("canvas")!.getContext("webgl2")!, pixels = new Uint8Array(width * height * 4)
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
      return { shown, pixels }
    }
  })
  const [all, some] = yield* Effect.all([show(true), show(false)])
  let left = 0
  const colors = new Set<number>()
  for (let i = 0; i < 40; i++) {
    look = i * 0.16
    const whole = all(), seen = some()
    expect(whole.shown).toBeGreaterThan(300)
    const wrong = whole.pixels.reduce((n, value, p) => n + (value === seen.pixels[p] ? 0 : 1), 0)
    expect(wrong, `the bytes that differ in view ${i}`).toBe(0)
    for (let p = 0; p < whole.pixels.length; p += 4) colors.add(whole.pixels[p]! << 8 | whole.pixels[p + 1]!)
    left += whole.shown - seen.shown
  }
  expect(colors.size).toBeGreaterThan(100)
  expect(left).toBeGreaterThan(40 * 120)
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("shows no fog that is out of range, not even once", () => Effect.gen(function*() {
  const fogs: boolean[] = []
  class Page extends Node.Service<Page>()("Page", {
    make: () => Effect.all([
      Draw3D.Camera.add("Camera"), Draw3D.Box.add("Box", { position: [0, 0, -5] }),
      Node.box("Mist", Effect.andThen(Node3D.place({ x: 0, y: 0, z: -50 }), Draw3D.range({ to: 10 })),
        Node.box("Low", Effect.void, Draw3D.Fog.add("Fog", { color: 0xffffff, near: 1, far: 9 })))
    ], { discard: true })
  }) {}
  const element = yield* stage, { layer } = Three.configure({ beforeRender: scene => { fogs.push(scene.fog !== null) } })
  const handle = yield* Effect.provide(Browser.attach(Browser.surface(Page, { size: [width, height] }), element), layer)
  yield* presentUntil(handle, () => fogs.length > 3)
  expect(new Set(fogs)).toEqual(new Set([false]))
}).pipe(Effect.scoped, Effect.provide(services)))
