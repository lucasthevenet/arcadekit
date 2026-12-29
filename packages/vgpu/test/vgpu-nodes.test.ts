/** What vgpu is told to draw for the nodes of a page, without a browser. */
import { Effect } from "effect"
import { expect, it } from "vitest"
import { Node, Node2D } from "arcadekit"
import { Browser, Draw2D } from "arcadekit/browser"
import { Vgpu } from "@arcadekit/vgpu"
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

it("keeps the keys of a picture when the next camera takes over", () => Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  const SceneView = Browser.surface(Scene, { size })
  const story = yield* Story.run(SceneView), paint = () => story.paint(SceneView) as readonly Vgpu.Node[]
  const [first, ...none] = paint()
  expect(none).toEqual([])
  expect(first).toMatchObject({
    _tag: "Group", at: { x: 160 - 20, y: 90, angle: 0, scale: 2 },
    children: [{ _tag: "Group", opacity: 0.5, children: [{ _tag: "Circle", props: { x: 1, y: 2, radius: 3, fill: "red" } }] }]
  })
  yield* story.tick(12)
  const [second] = paint()
  expect(second).toMatchObject({ key: first!.key, at: { x: 160 - 100, scale: 2 }, children: (first as { children: unknown }).children })
})).pipe(Effect.provide(Vgpu.layer))))

it.each(["before", "after"])("cuts a viewport to its box when its page paints by hand %s it", order => Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  const part = { x: 0, y: 0, width: 50, height: 50 }
  const hand = Vgpu.paint(h => h.circle("hand", { x: 1, y: 1, radius: 1, fill: "red" }))
  const map = Node.box("Map", Draw2D.viewport(part), Draw2D.Circle.add("Dot", { x: 0, y: 0, radius: 1, fill: "blue" }))
  class Page extends Node.Service<Page>()("Page", {
    make: () => Effect.all(order === "before" ? [hand, map] : [map, hand], { discard: true })
  }) {}
  const PageView = Browser.surface(Page, { size }), story = yield* Story.run(PageView)
  expect(story.paint(PageView)).toMatchObject([
    { _tag: "Group", children: [{ _tag: "Circle", props: { fill: "red" } }] },
    { children: [{ _tag: "Group", clip: part, children: [{ children: [{ _tag: "Circle", props: { fill: "blue" } }] }] }] }
  ])
})).pipe(Effect.provide(Vgpu.layer))))
