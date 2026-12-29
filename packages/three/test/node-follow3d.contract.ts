/** What the types of nodes that draw themselves in space refuse. Checking the types is the test. */
import { Effect, Layer } from "effect"
import * as T from "three"
import { Node, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Draw3D, Three } from "@arcadekit/three"
import { Story } from "arcadekit/testing"
import { Art } from "../../arcadekit/test/fixtures/assets/assets.ts"

class Page extends Node.Service<Page>()("Page", {
  make: Effect.fnUntraced(function*() {
    const x = yield* Node.state(0)
    yield* Draw3D.Box.add("Box", { position: Effect.map(x.get, x => [x, 0, 0] as const), color: 0xff0000 })
    // @ts-expect-error a place in space has three coordinates
    yield* Draw3D.Box.add("Flat", { position: [0, 1] })
    // @ts-expect-error a mesh needs a material
    yield* Draw3D.Mesh.add("Bare", { geometry: new T.BoxGeometry() })
    // @ts-expect-error the node that adds a camera says where it is
    yield* Draw3D.Camera.add("Camera", { position: [0, 0, 5] })
    yield* Draw3D.Camera.add("Eye", { fov: Node.between(x.get) })
    // @ts-expect-error only numbers are mixed without a function that says how
    Node.between(Effect.succeed("a"))
    // @ts-expect-error a camera is a node of its own
    yield* Three.paint(h => h.camera("eye"))
    const pool = { capacity: 9, lifetime: [1, 2], speed: [0, 1], size: [1, 0] } as const
    const flame = yield* Draw3D.Particles.add("Flame", { ...pool, rate: x.get, map: Effect.succeed<T.Texture | undefined>(undefined) })
    yield* flame.burst(3, { x: 0, y: 1, z: 0 })
    // @ts-expect-error a place in space has three coordinates
    void flame.burst(3, { x: 0, y: 1 })
    // @ts-expect-error so has a direction
    yield* Draw3D.Particles.add("Flat", { ...pool, direction: 1 })
    yield* Draw3D.Fog.add("Haze", { color: 0xffffff, density: Node.between(x.get) })
    yield* Draw3D.Fog.add("Bank", { color: 0xffffff, near: 1, far: x.get })
    // @ts-expect-error fog has a density, or a distance where it begins and ends
    yield* Draw3D.Fog.add("Clear", { color: 0xffffff })
    // @ts-expect-error and not both of them
    yield* Draw3D.Fog.add("Both", { color: 0xffffff, density: 1, near: 1, far: 2 })
    // @ts-expect-error fog is a node of its own
    yield* Three.paint(h => h.fog("haze", { color: 0xffffff, density: 1 }))
    // @ts-expect-error a layer is said by a node
    yield* Three.paint(h => h.layer("map"))
    const car = yield* Node.load(Three.gltf("car.glb")), picture = yield* Node.load(Art.car)
    yield* Three.paint(Effect.fnUntraced(function*(h) {
      const model = yield* car, texture = yield* picture
      if (!model || !texture) return null
      // @ts-expect-error a texture is not a parsed model
      h.model("wrong", texture)
      // @ts-expect-error a shape of another renderer
      h.sprite("wrong", texture)
      // @ts-expect-error the game says at which time of the clip it is
      h.model("wrong", model, { clips: [{ name: "Drive" }] })
      return h.group("race", h.model("car", model, { position: [0, 0, -(yield* x.get)] }))
    }))
  })
}) {}
class Loading extends Node.Service<Loading>()("Loading", {
  make: Effect.fnUntraced(function*() {
    const car = yield* Node.load(Three.gltf("car.glb"))
    yield* Draw3D.Model.add("Car", { model: car })
    const joints = Effect.map(car, car => car && Three.joints(car, [{ name: "Drive", time: 0 }]))
    yield* Draw3D.Model.add("Posed", { joints, castShadow: true, morphs: { Dent: 1 } })
    // A component of a game passes on what it gets.
    const wrap = (props: Omit<Draw3D.ModelProps, "model">) => Draw3D.Model.add("Wrapped", { model: car, ...props })
    interface CarProps extends Draw3D.ModelProps { readonly wheels: number }
    yield* wrap({ castShadow: true } satisfies Partial<CarProps>)
    // @ts-expect-error the joints have their model
    yield* Draw3D.Model.add("Both", { model: car, joints })
    // @ts-expect-error and their clips
    yield* Draw3D.Model.add("Both", { joints, clips: [{ name: "Drive", time: 0 }] })
    // @ts-expect-error a place in space is no tuple here
    yield* Draw3D.Model.add("Tuple", { joints: Effect.map(joints, joints => joints?.put({ Wheel: { position: [0, 0, 0] } })) })
    // @ts-expect-error text is no model
    yield* Draw3D.Model.add("Text", { model: yield* Node.load(Asset.text("car.txt")) })
  })
}) {}
const PageView = Browser.surface(Page, { size: "fill" }), LoadingView = Browser.surface(Loading, { size: "fill" })

// What draws and what loads are services like any other, so a page that forgets one does not compile.
export const pages = [
  Effect.runPromise(Effect.scoped(Effect.provide(Story.run(PageView), Layer.merge(Three.layer, Asset.layer())))),
  Effect.runPromise(Effect.scoped(Effect.provide(Story.run(LoadingView), Layer.merge(Three.layer, Asset.layer())))),
  // @ts-expect-error nothing draws it
  Effect.runPromise(Effect.scoped(Story.run(PageView))),
  // @ts-expect-error a canvas has no shapes in space
  Effect.runPromise(Effect.scoped(Effect.provide(Browser.run(PageView, document.body), Canvas.layer))),
  // @ts-expect-error nothing loads the car
  Effect.runPromise(Effect.scoped(Effect.provide(Story.run(LoadingView), Three.layer)))
]

class Mixed extends Node.Service<Mixed>()("Mixed", {
  make: Effect.fnUntraced(function*() {
    yield* Draw3D.layer
    yield* Draw2D.layer
  })
}) {}
// @ts-expect-error the page draws in the plane and in space, and it has only one of the two
export const mixed = Effect.runPromise(Effect.scoped(Effect.provide(Story.run(Browser.surface(Mixed, { size: "fill" })), Three.layer)))

class InGame extends Node.Service<InGame>()("InGame", {
  make: Effect.fnUntraced(function*() { yield* Draw3D.Box.add("Box", {}) })
}) {}
// @ts-expect-error a game draws nothing
export const drawn = Session.run(Session.run(Node.simulation(InGame))).pipe(Effect.provide(Three.layer), Effect.runPromise)
class Waits extends Node.Service<Waits>()("Waits", {
  make: Effect.fnUntraced(function*() { yield* Node.load(Asset.text("a.txt")) })
}) {}
// @ts-expect-error a game loads nothing, because machines would get it at different ticks
export const waits = Session.run(Session.run(Node.simulation(Waits))).pipe(Effect.provide(Asset.layer()), Effect.runPromise)
