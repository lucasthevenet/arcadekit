/** `Draw3D.reach` in space, by the same rules as in the plane. */
import { Effect } from "effect"
import { expect, it } from "vitest"
import { Input, Node, Node3D } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { Draw3D, Three } from "@arcadekit/three"

const names = (nodes: readonly Three.Node[]): readonly string[] => nodes.flatMap(node =>
  node._tag === "Group" ? names(node.children) : [node._tag === "Billboards" ? `Billboards ${node.count}` : node._tag])

it("leaves out what no camera in space sees, and brings its particles back as they would be", () => Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  let z = 0
  class Orb extends Node.Service<Orb>()("Orb", {
    make: Effect.gen(function*() {
      yield* Node3D.bind(Effect.sync(() => ({ x: 0, y: 0, z })))
      const inView = yield* Draw3D.reach(1)
      yield* Draw3D.Sphere.add("Body", { scale: 2 })
      yield* Draw3D.PointLight.add("Glow", {})
      yield* Draw3D.Particles.add("Sparks", { capacity: 50, rate: 1, lifetime: [10, 10], speed: [0.1, 0.1], size: [0.1, 0.1] })
      return { inView }
    })
  }) {}
  class Page extends Node.Service<Page>()("Page", {
    make: Effect.gen(function*() {
      yield* Orb.add("Orb")
      yield* Draw3D.Camera.add("Camera", { fov: 60, near: 0.1, far: 100 })
    })
  }) {}
  const view = Browser.surface(Page, { size: [400, 300] }), story = yield* Story.run(view)
  const paint = () => names(story.paint(view) as readonly Three.Node[])
  z = -10
  yield* story.tick(30)
  expect(new Set(paint())).toEqual(new Set(["Camera", "Sphere", "Point", "Billboards 10"]))
  // Behind the camera, further than its sparks go.
  z = 3
  yield* story.tick(1)
  // The old sparks are still in the picture.
  expect(paint().filter(name => name !== "Camera")).toEqual(["Point", "Billboards 10"])
  for (let i = 0; i < 12; i++) {
    yield* story.tick(1)
    paint()
  }
  expect(paint()).toEqual(["Camera", "Point"])
  expect(yield* story.look(Orb, orb => orb.inView)).toBe(false)
  yield* story.tick(500)
  z = -99
  expect(paint()).toContain("Billboards 10")
  z = -102
  yield* story.tick(1)
  expect(paint()).not.toContain("Sphere")
}).pipe(Effect.provide([Three.layer, Input.layer()]))) as Effect.Effect<void>))

it.each([false, true])("says for its own dimension alone whether it is in view, with something drawn in the plane too: %s", hud => Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  class Orb extends Node.Service<Orb>()("Orb", {
    make: Effect.gen(function*() {
      const place = yield* Node3D.place({ x: 0, y: 0, z: 50 }), inView = yield* Draw3D.reach(1)
      yield* Draw3D.Sphere.add("Body", { scale: 2 })
      if (hud) yield* Draw2D.Rect.add("Label", { x: 0, y: 0, width: 10, height: 10, fill: "red" })
      return { inView, come: place.set({ x: 0, y: 0, z: -10, rotation: { x: 0, y: 0, z: 0, w: 1 } }) }
    })
  }) {}
  class Page extends Node.Service<Page>()("Page", {
    make: Effect.gen(function*() {
      yield* Orb.add("Orb")
      yield* Draw3D.Camera.add("Camera", { fov: 60, near: 0.1, far: 100 })
      if (hud) yield* Draw2D.Rect.add("Bar", { x: 0, y: 0, width: 10, height: 10, fill: "red" })
    })
  }) {}
  const view = Browser.surface(Page, { size: [400, 300] }), story = yield* Story.run(view)
  yield* story.tick()
  story.paint(view)
  expect(yield* story.look(Orb, orb => orb.inView)).toBe(false)
  yield* story.click(Orb, orb => orb.come)
  yield* story.tick()
  story.paint(view)
  expect(yield* story.look(Orb, orb => orb.inView)).toBe(true)
}).pipe(Effect.provide([Three.layer, Canvas.layer, Input.layer()]))) as Effect.Effect<void>))

it("keeps lights and fog that are below what nobody sees, and lights from where they are", () => Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  class Lamp extends Node.Service<Lamp>()("Lamp", {
    make: Effect.gen(function*() {
      yield* Node3D.place({ x: 0, y: 7, z: 0 })
      yield* Draw3D.PointLight.add("Glow", {})
      yield* Draw3D.SpotLight.add("Beam", {})
      yield* Draw3D.Sphere.add("Bulb", {})
    })
  }) {}
  class Post extends Node.Service<Post>()("Post", {
    make: Effect.gen(function*() {
      yield* Node3D.place({ x: 0, y: 0, z: 50 })
      yield* Draw3D.reach(1)
      yield* Draw3D.AmbientLight.add("Sky", {})
      yield* Draw3D.DirectionalLight.add("Sun", { from: [1, 2, 3] })
      yield* Draw3D.Fog.add("Fog", { color: 0, near: 1, far: 9 })
      yield* Lamp.add("Lamp")
    })
  }) {}
  class Page extends Node.Service<Page>()("Page", {
    make: Effect.gen(function*() {
      yield* Post.add("Post")
      yield* Draw3D.Camera.add("Camera", { fov: 60, near: 0.1, far: 100 })
    })
  }) {}
  const view = Browser.surface(Page, { size: [400, 300] }), story = yield* Story.run(view)
  const nodes = story.paint(view) as readonly Three.Node[]
  expect(new Set(names(nodes))).toEqual(new Set(["Camera", "Ambient", "Directional", "Fog", "Point", "Spot"]))
  const at = (nodes: readonly Three.Node[], y: number, z: number): readonly (readonly number[])[] => nodes.flatMap(node => {
    if (node._tag === "Point") return [[y, z]]
    if (node._tag !== "Group") return []
    const [, up = 0, back = 0] = node.props.position ?? []
    return at(node.children, y + up, z + back)
  })
  expect(at(nodes, 0, 0)).toEqual([[7, 50]])
}).pipe(Effect.provide([Three.layer, Input.layer()]))) as Effect.Effect<void>))

it("leaves out a shape of which the size is certain, and not one that may show more", () => Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  let x = 0
  class Things extends Node.Service<Things>()("Things", {
    make: Effect.gen(function*() {
      yield* Node3D.bind(Effect.sync(() => ({ x, y: 0, z: -10 })))
      yield* Draw3D.Box.add("Plain", { scale: [2, 4, 1], rotation: [0.3, 0.2, 0.1] })
      yield* Draw3D.Plane.add("Back", { position: [3, 0, 0], visible: Effect.succeed(true) })
      // Its shadow can be in the picture, and the size of the other one can change.
      yield* Draw3D.Sphere.add("Tall", { castShadow: true })
      yield* Draw3D.Sphere.add("Grows", { scale: Effect.succeed(1) })
    })
  }) {}
  class Page extends Node.Service<Page>()("Page", {
    make: Effect.andThen(Things.add("Things"), Draw3D.Camera.add("Camera", { fov: 60, near: 0.1, far: 100 })).pipe(Effect.asVoid)
  }) {}
  const view = Browser.surface(Page, { size: [400, 300] }), story = yield* Story.run(view)
  const paint = () => names(story.paint(view) as readonly Three.Node[]).filter(name => name !== "Camera")
  yield* story.tick(1)
  expect(paint()).toEqual(["Box", "Plane", "Sphere", "Sphere"])
  x = 40
  expect(paint()).toEqual(["Sphere", "Sphere"])
  // The box is out on the left, and the plane that is 3 to its right is not.
  x = -12.2
  expect(paint()).toEqual(["Plane", "Sphere", "Sphere"])
}).pipe(Effect.provide([Three.layer, Input.layer()]))) as Effect.Effect<void>))
