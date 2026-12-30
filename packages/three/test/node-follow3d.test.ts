/** Nodes of a page that draw themselves in Three.js, as far as it can be seen without a graphics card. */
import { Effect, Layer } from "effect"
import * as T from "three"
import { describe, expect, it, vi } from "vitest"
import { Input, Node, Node3D, Seat } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Browser } from "arcadekit/browser"
import { Quat, Vec3 } from "arcadekit/math"
import type { Three } from "@arcadekit/three"
import { Story } from "arcadekit/testing"
import { Stick, StickKeys } from "./fixtures/drones/drones.ts"
import { DroneView, layer, Page, PageView } from "./fixtures/drones/view.ts"

interface Found { readonly shape: Three.Node; readonly at: T.Matrix4; readonly path: string; readonly layer: string | undefined }
/** Every shape with where it is in its picture, as Three.js works it out. */
function flat(nodes: readonly Three.Node[], above = new T.Matrix4(), path = "", layer?: string): readonly Found[] {
  return nodes.flatMap(node => {
    const here = `${path}/${node.key}`
    if (node._tag === "Layer") return flat(node.children, new T.Matrix4(), here, node.key)
    if (node._tag === "Fog") return []
    const { position = [0, 0, 0], quaternion = [0, 0, 0, 1] }: Three.Transform = node._tag === "Ambient" || node._tag === "Directional" ? {} : node.props
    const at = above.clone().multiply(new T.Matrix4().compose(
      new T.Vector3(...position), new T.Quaternion(...quaternion), new T.Vector3(1, 1, 1)))
    return node._tag === "Group" ? flat(node.children, at, here, layer) : [{ shape: node, at, path: here, layer }]
  })
}
const spot = ({ at }: Found) => new T.Vector3().setFromMatrixPosition(at).toArray()
const near = (expected: readonly number[]) => expected.map(n => expect.closeTo(n, 4))
const props = ({ shape }: Found) => (shape as Extract<Three.Node, { readonly props: unknown }>).props as Three.Shape & Three.Camera & Three.PointLight

describe("drones", () => {
  type Local = Story.Local<any>
  const inPage = (test: (story: Local, shapes: (tag: Three.Node["_tag"], alpha?: number) => readonly Found[]) => Effect.Effect<unknown, any, any>) =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(PageView).pipe(Effect.provide(Input.layer(StickKeys)))
      yield* story.tick()
      yield* test(story as never, (tag, alpha = 1) =>
        flat(story.paint(PageView as never, { alpha }) as readonly Three.Node[]).filter(({ shape }) => shape._tag === tag))
    })).pipe(Effect.provide(Layer.merge(layer, Asset.layer()))) as Effect.Effect<void>)

  it("draws each part where the game has it, and lets the chase camera ride along", () => inPage((story, shapes) => Effect.gen(function*() {
    yield* story.tick(20)
    const hulls = shapes("Box"), blades = shapes("Mesh"), [eye] = shapes("Camera")
    expect(hulls).toHaveLength(3)
    expect(blades).toHaveLength(6)
    const [x, y, z] = spot(hulls[0]!)
    expect(Math.hypot(x, z)).toBeCloseTo(6, 4)
    expect(y).toBeCloseTo(1, 4)
    // A rotor is beside its drone and over it, however far the drone has turned.
    const local = (of: Found) => new T.Vector3(...spot(of)).applyMatrix4(hulls[0]!.at.clone().invert()).toArray()
    expect(local(blades[0]!)).toEqual(near([-0.7, 0.3, 0]))
    expect(local(blades[1]!)).toEqual(near([0.7, 0.3, 0]))
    expect(local(eye!)).toEqual(near([0, 2.2, 5]))
    // It looks along -z of its place, a little down.
    const look = new T.Vector3(0, 0, -1).transformDirection(hulls[0]!.at.clone().invert().multiply(eye!.at)).toArray()
    expect(look).toEqual(near([0, -Math.sin(0.3), -Math.cos(0.3)]))
  })))

  it("moves everything with the display between two ticks, also a number of the game", () => inPage((_, shapes) => Effect.sync(() => {
    // The first tick took the speed from 0 to 1/8.
    const fov = (alpha: number) => props(shapes("Camera", alpha)[0]!).fov
    expect([0.25, 0.5, 1].map(fov)).toEqual(near([0.25, 0.5, 1].map(alpha => 50 + 20 * alpha / 8)))
    const [from, half, to] = [0.0001, 0.5, 1].map(alpha => spot(shapes("Box", alpha)[0]!)) as unknown as [number[], number[], number[]]
    expect(half).toEqual(from.map((n, i) => expect.closeTo((n + to[i]!) / 2, 3)))
    expect(from).not.toEqual(to)
  })))

  it("draws a model once it is there, and keeps every other shape as it was", () => inPage((story, shapes) => Effect.gen(function*() {
    const before = shapes("Box").map(({ path }) => path)
    for (let i = 0; i < 200 && shapes("Model").length === 0; i++) yield* Effect.sleep("5 millis")
    expect(shapes("Model")).toHaveLength(3)
    // Three nodes asked for it, and it was loaded once.
    expect(new Set(shapes("Model").map(({ shape }) => shape._tag === "Model" && shape.model)).size).toBe(1)
    yield* story.tick(5)
    expect(shapes("Box").map(({ path }) => path)).toEqual(before)
  })))

  it("draws the small map in a picture of its own, over the other one", () => inPage((story, shapes) => Effect.gen(function*() {
    yield* story.tick(3)
    const dots = shapes("Sphere").filter(({ layer }) => layer), cameras = shapes("Camera")
    // The dots are where the drones are in their game.
    expect(dots.map(spot)).toEqual(shapes("Box").map(box => near(spot(box))))
    expect(cameras.map(({ layer }) => layer !== undefined)).toEqual([false, true])
    expect(spot(cameras[1]!)).toEqual(near([30, 10, 12]))
    const drawn = story.paint(PageView as never) as readonly Three.Node[]
    // Its node was added first, and it is over the rest all the same.
    expect(drawn.map(({ _tag }) => _tag === "Layer")).toEqual([...drawn.slice(1).map(() => false), true])
  })))

  it("flashes on a shot, plays the end of a drone and hands its camera on", () => inPage((story, shapes) => Effect.gen(function*() {
    yield* story.press(0, Stick.Fire)
    expect(yield* story.look(DroneView, drone => drone.flash)).toBe(1)
    yield* story.display(1 / 8)
    expect(shapes("Point").map(it => props(it).intensity)).toEqual([10, 0, 0])
    const [first] = shapes("Camera")
    yield* story.press(0, Stick.Drop)
    expect(shapes("Box").map(it => props(it).visible)).toEqual([false, true, true])
    // The camera waits where the drone was until the blast is over.
    expect(shapes("Camera")[0]!.path).toBe(first!.path)
    yield* Effect.sleep("400 millis")
    yield* story.tick()
    expect(shapes("Box")).toHaveLength(2)
    expect(shapes("Camera")[0]!.path).not.toBe(first!.path)
  })))
  it("is a page like any other", () => { expect(Page.key).toBe("Page") })
})

const Keys = Input.actions("Words", {
  Add: Input.button(), Break: Input.button(), End: Input.button()
})
const DefaultKeys = Input.bind(Keys, { Add: [Input.key("KeyA")], Break: [Input.key("KeyB")], End: [Input.key("KeyE")] })
class Word extends Node.Service<Word>()("Word", {
  make: Effect.fnUntraced(function*({ url }: { readonly url: string }) { return { text: yield* Node.load(Asset.text(url)) } })
}) {}
class Words extends Node.Service<Words>()("Words", {
  make: Effect.fnUntraced(function*() {
    const all = yield* Node.group("All", Word)
    yield* Node.connect(Seat.anyone.pressed(Keys.Add), () => all.spawn({ url: "data:text/plain,hello" }))
    yield* Node.connect(Seat.anyone.pressed(Keys.Break), () => all.spawn({ url: "data:broken" }))
    yield* Node.connect(Seat.anyone.pressed(Keys.End), () => all.free(() => true))
    return { texts: Effect.flatMap(all.all, all => Effect.forEach(all, one => one.text)) }
  })
}) {}

it("gives back what a node loaded when the node ends, and says why something could not be loaded", () => Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  const story = yield* Story.run(Browser.node(Words, h => h.div())).pipe(Effect.provide(Input.layer(DefaultKeys)))
  const leases = Effect.map(Asset.stats, ({ leases }) => leases), texts = story.read(words => words.texts)
  yield* story.press(0, Keys.Add)
  yield* Effect.promise(() => vi.waitFor(async () => expect(await Effect.runPromise(texts)).toEqual(["hello"])))
  expect(yield* leases).toBe(1)
  yield* story.press(0, Keys.End)
  yield* story.tick()
  expect(yield* leases).toBe(0)
  yield* story.press(0, Keys.Break)
  expect(yield* texts).toEqual([undefined])
  yield* Effect.promise(() => vi.waitFor(() => expect(Effect.runPromise(texts)).rejects.toThrow(/Asset fetch failed for data:broken/)))
})).pipe(Effect.provide(Asset.layer()))))

it("takes a pose apart again", () => {
  const above = { x: 1, y: 2, z: 3, rotation: Quat.fromAxisAngle(Vec3.make(1, 2, 3), 0.7) }
  const own = { x: -4, y: 0.5, z: 2, rotation: Quat.fromAxisAngle(Vec3.unitZ, -1.1) }
  const back = Node3D.relative(above, Node3D.compose(above, own))
  expect([back.x, back.y, back.z, ...Quat.toTuple(back.rotation)]).toEqual(near([own.x, own.y, own.z, ...Quat.toTuple(own.rotation)]))
})
