/** What PixiJS is told to draw for the nodes of a page, without a browser. */
import { Effect } from "effect"
import { expect, it } from "vitest"
import { Node, Node2D } from "arcadekit"
import { Bounds2, Vec2 } from "arcadekit/math"
import { Browser, Draw2D, Retained } from "arcadekit/browser"
import { Pixi } from "@arcadekit/pixi"
import { Story } from "arcadekit/testing"

const size = [320, 180] as const

class Eye extends Node.Service<Eye>()("Eye", {
  make: Effect.fnUntraced(function*({ x, closes }: { readonly x: number; readonly closes: boolean }) {
    yield* Node2D.place({ x, y: 0, angle: 1 })
    yield* Draw2D.Camera.add("Camera", { zoom: 2 })
    if (closes) yield* Node.after("100 millis", Node.free)
  })
}) {}
class Scene extends Node.Service<Scene>()("Scene", {
  make: Effect.fnUntraced(function*() {
    yield* Draw2D.Circle.add("Dot", { x: 1, y: 2, radius: 3, fill: "red", opacity: 0.5 })
    yield* Eye.add("First", { x: 10, closes: true })
    yield* Eye.add("Second", { x: 50, closes: false })
  })
}) {}

it("keeps the objects of a picture when the next camera takes over", () => Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  const SceneView = Browser.surface(Scene, { size })
  const story = yield* Story.run(SceneView), paint = () => story.paint(SceneView) as readonly Pixi.Node[]
  const [first, ...none] = paint()
  expect(none).toEqual([])
  expect(first).toMatchObject({
    _tag: "Container", props: { x: 160 - 20, y: 90, scale: 2 },
    children: [{ _tag: "Circle", props: { x: 1, y: 2, radius: 3, fill: "red", alpha: 0.5 } }]
  })
  yield* story.tick(12)
  const [second] = paint()
  expect(second).toMatchObject({ key: first!.key, props: { x: 160 - 100, scale: 2 }, children: (first as { children: unknown }).children })
})).pipe(Effect.provide(Pixi.layer))))

it("keeps the object of a shape that fades, however many things fade it", () => Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  let opacity = 1
  class Mist extends Node.Service<Mist>()("Mist", {
    make: Effect.fnUntraced(function*() {
      yield* Draw2D.item({ opacity: Effect.sync(() => opacity) })
      yield* Draw2D.Circle.add("Dot", { x: 0, y: 0, radius: 1, fill: "red", opacity: Effect.sync(() => opacity) })
    })
  }) {}
  const MistView = Browser.surface(Mist, { size }), story = yield* Story.run(MistView)
  const [clear] = story.paint(MistView) as readonly Pixi.Node[]
  opacity = 0.5
  const [faded] = story.paint(MistView) as readonly Pixi.Node[]
  expect(faded).toMatchObject({ _tag: "Circle", key: clear!.key, props: { alpha: 0.25 } })
})).pipe(Effect.provide(Pixi.layer))))

it("refuses an opacity that is no part of one", () => Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  class Ghost extends Node.Service<Ghost>()("Ghost", {
    make: () => Draw2D.Circle.add("Dot", { x: 0, y: 0, radius: 1, fill: "red", opacity: 1.5 })
  }) {}
  const GhostView = Browser.surface(Ghost, { size }), story = yield* Story.run(GhostView)
  expect(() => story.paint(GhostView)).toThrow("Invalid opacity 1.5")
})).pipe(Effect.provide(Pixi.layer))))

it.each(["before", "after"])("cuts a viewport to its box when its page paints by hand %s it", order => Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  const part = { x: 0, y: 0, width: 50, height: 50 }
  const hand = Pixi.paint(h => h.circle("hand", { x: 1, y: 1, radius: 1, fill: "red" }))
  const map = Node.box("Map", Draw2D.viewport(part), Draw2D.Circle.add("Dot", { x: 0, y: 0, radius: 1, fill: "blue" }))
  class Page extends Node.Service<Page>()("Page", {
    make: () => Effect.all(order === "before" ? [hand, map] : [map, hand], { discard: true })
  }) {}
  const PageView = Browser.surface(Page, { size }), story = yield* Story.run(PageView)
  expect(story.paint(PageView)).toMatchObject([
    { _tag: "Container", children: [{ _tag: "Circle", props: { fill: "red" } }] },
    { children: [{ _tag: "Container", clip: part, children: [{ children: [{ _tag: "Circle", props: { fill: "blue" } }] }] }] }
  ])
})).pipe(Effect.provide(Pixi.layer))))

it("keeps the objects of what is out of view, and has them before it is first seen", () => Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  let x = 0
  class Buoy extends Node.Service<Buoy>()("Buoy", {
    make: Effect.fnUntraced(function*({ at }: { readonly at: number }) {
      yield* Node2D.place({ x: at, y: 10 })
      yield* Draw2D.bounds(Bounds2.make(Vec2.make(-30, -10), Vec2.make(30, 10)))
      yield* Draw2D.Circle.add("Dot", { x: 0, y: 0, radius: 1, fill: "red" })
      yield* Draw2D.Text.add("Name", { value: "Buoy", x: 0, y: 0, font: "12px serif", fill: "white" })
    })
  }) {}
  class Sea extends Node.Service<Sea>()("Sea", {
    make: Effect.gen(function*() {
      for (const at of [0, 1000]) yield* Buoy.add(`${at}`, { at })
      yield* Node.box("Eye", Node2D.bind(Effect.sync(() => ({ x, y: 0, angle: 0 }))), Draw2D.Camera.add("Camera"))
    })
  }) {}
  const SeaView = Browser.surface(Sea, { size }), story = yield* Story.run(SeaView)
  interface Host { readonly name: string; readonly children: Host[] }
  const root: Host = { name: "root", children: [] }, told: string[] = []
  const tree = Retained.tree<Pixi.Node, Host>(root, ({ key, _tag }) => ({
    object: { name: _tag, children: [] },
    update: () => { told.push(key) }, destroy: () => { told.push(`end ${key}`) }
  }), (parent, child, index) => { if (parent.children[index] !== child) parent.children.splice(index, 0, child) }, child => {
    const drop = (from: Host) => {
      if (from.children.includes(child)) from.children.splice(from.children.indexOf(child), 1)
      else from.children.forEach(drop)
    }
    drop(root)
  })
  const look = (to: number) => {
    x = to
    told.length = 0
    tree.update(story.paint(SeaView) as readonly Pixi.Node[])
    return root.children[0]!.children
  }
  const both = [...look(0)]
  expect(both).toHaveLength(2)
  expect(look(0)).toEqual([both[0]])
  look(0)
  // The camera and what is in view, and nothing of the other one.
  expect(told).toHaveLength(4)
  look(1000)
  expect(look(1000)).toHaveLength(1)
  expect(look(1000)[0]).toBe(both[1])
  look(500)
  expect(look(500)).toEqual([])
  expect(look(0)[0]).toBe(both[0])
  expect(told.filter(what => what.startsWith("end"))).toEqual([])
})).pipe(Effect.provide(Pixi.layer))))
