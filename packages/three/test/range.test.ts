/** A node in space that is only drawn between two distances from the camera. */
import { Effect } from "effect"
import * as T from "three"
import { describe, expect, it } from "vitest"
import { Node, Node3D } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Bounds3, Vec3 } from "arcadekit/math"
import { Story } from "arcadekit/testing"
import { Draw3D, Three } from "@arcadekit/three"

/** For each shape, whether it is only kept. */
function split(nodes: readonly Three.Node[], hidden = false): readonly boolean[] {
  return nodes.flatMap(node => {
    const off = hidden || node.hidden === true
    return "children" in node ? split(node.children, off) : node._tag === "Camera" ? [] : [off]
  })
}
const run = <A>(test: Effect.Effect<A, unknown, any>) =>
  Effect.runPromise(test.pipe(Effect.provide(Three.layer), Effect.scoped) as Effect.Effect<A>)
/** A page with a camera at `z`, which looks at the origin, and what it shows of the boxes that `holds` adds there. */
const seen = (holds: (box: (name: string) => Effect.Effect<void, never, any>) => Effect.Effect<unknown, never, any>, camera = true) =>
  Effect.gen(function*() {
    let z = 10
    const asked: Record<string, number> = {}
    const box = (name: string) => Effect.asVoid(Draw3D.Box.add(name, {
      color: Effect.sync(() => { asked[name] = (asked[name] ?? 0) + 1; return 0xff0000 })
    }))
    class Page extends Node.Service<Page>()("Page", {
      make: () => Effect.all([
        Effect.asVoid(holds(box)),
        ...camera ? [Node.box("Eye", Node3D.bind(Effect.sync(() => ({ x: 0, y: 0, z }))), Draw3D.Camera.add("Camera", { far: 500 }))] : []
      ], { discard: true })
    }) {}
    const view = Browser.surface(Page, { size: [320, 180] }), story = yield* Story.run(view)
    return {
      asked,
      at(to: number) {
        z = to
        for (const name in asked) asked[name] = 0
        const all = split(story.paint(view) as readonly Three.Node[])
        return { drawn: all.filter(off => !off).length, kept: all.filter(off => off).length }
      }
    }
  })
const pair = (box: (name: string) => Effect.Effect<void, never, any>) => Effect.all([
  Node.box("Near", Draw3D.range({ to: 40 }), box("Fine")), Node.box("Far", Draw3D.range({ from: 40, to: 400 }), box("Rough"))
])

describe("what is behind the camera", () => {
  /** What a page shows of what `holds` adds behind the camera, frame by frame. */
  const behind = (holds: Effect.Effect<unknown, never, any>, more: Effect.Effect<unknown, never, any> = Effect.void) => Effect.gen(function*() {
    class Page extends Node.Service<Page>()("Page", {
      make: () => Effect.all([
        Node.box("Eye", Node3D.place({ x: 0, y: 0, z: 10 }), Draw3D.Camera.add("Camera", { far: 500 })),
        Node.box("Back", Node3D.place({ x: 14, y: 8, z: 0 }), holds), more
      ], { discard: true })
    }) {}
    const view = Browser.surface(Page, { size: [320, 180] }), story = yield* Story.run(view)
    return () => split(story.paint(view) as readonly Three.Node[]).filter(off => !off).length
  })
  const casts = Draw3D.Box.add("Box", { castShadow: true })
  const sun = (h: Three.Painting) => h.directionalLight("sun", { from: [1, 1, 0], shadow: { reach: 30 } })

  it("is there for its shadow when a light is painted by hand", () => run(Effect.gen(function*() {
    let on = false
    // It comes after what is behind the camera, which was left out by then.
    class Lamps extends Node.Service<Lamps>()("Lamps", { make: Three.paint(h => on ? [h.group("lamps", sun(h))] : []) }) {}
    const paint = yield* behind(casts, Lamps.add("Lamps"))
    // It is drawn once in any case.
    expect([paint(), paint()]).toEqual([1, 0])
    on = true
    // Already in the first frame of that light.
    expect([paint(), paint()]).toEqual([2, 2])
    on = false
    paint()
    expect(paint()).toBe(0)
  })))

  it("is shown when the points of its mesh get into the view", () => run(Effect.gen(function*() {
    const geometry = new T.BoxGeometry().translate(0.1, 0, 0), material = new T.MeshBasicMaterial()
    const paint = yield* behind(Draw3D.Mesh.add("Mesh", { geometry, material }))
    paint()
    expect(paint()).toBe(0)
    geometry.scale(60, 1, 1)
    expect([paint(), paint()]).toEqual([1, 1])
  })))
})

describe("a range of distances", () => {
  it("shows one of two that meet, and keeps the other one", () => run(Effect.gen(function*() {
    const { at, asked } = yield* seen(pair)
    // Each is asked once, also the one that is too far, so that it is there when it is needed.
    expect(at(10)).toEqual({ drawn: 1, kept: 1 })
    expect(asked).toEqual({ Fine: 1, Rough: 1 })
    // The frame in which one goes away still asks it.
    const shown = (z: number) => { at(z); at(z); return { ...asked } }
    expect(shown(39.9)).toEqual({ Fine: 1, Rough: 0 })
    expect(shown(40)).toEqual({ Fine: 0, Rough: 1 })
    expect(shown(399)).toEqual({ Fine: 0, Rough: 1 })
    expect(shown(400)).toEqual({ Fine: 0, Rough: 0 })
    expect(at(400)).toEqual({ drawn: 0, kept: 2 })
    expect(shown(10)).toEqual({ Fine: 1, Rough: 0 })
  })))

  it("goes by where the node is, also when bounds or a node around it are in view", () => run(Effect.gen(function*() {
    const { at } = yield* seen(box => Effect.all([
      Draw3D.bounds(Bounds3.make(Vec3.make(-60, -60, -60), Vec3.make(60, 60, 60))),
      Node.box("Back", Effect.andThen(Node3D.place({ x: 0, y: 0, z: -35 }), Draw3D.range({ to: 40 })), box("Fine"))
    ]))
    expect(at(4).drawn).toBe(1)
    expect(at(6).drawn).toBe(0)
  })))

  it("counts for a picture with a camera only", () => run(Effect.gen(function*() {
    expect((yield* seen(pair, false)).at(10)).toEqual({ drawn: 2, kept: 0 })
  })))

  it("is refused when it is empty", () => {
    expect(() => Draw3D.range({ from: 40, to: 40 })).toThrow("Invalid range from 40 to 40")
    expect(() => Draw3D.range({ from: Number.NaN })).toThrow(RangeError)
  })
})
