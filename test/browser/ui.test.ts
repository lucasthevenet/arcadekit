/** Controls with the fonts of a real browser. */
import { expect, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { Node, Node2D } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { UI } from "arcadekit/ui"
import { shown, size } from "../draw2d-scenes.ts"

it.live("gives a text the room that it is drawn in", () => Effect.gen(function*() {
  // Letters that go as far up, down and to the side as letters do.
  class Page extends Node.Service<Page>()("Page", {
    make: () => Effect.andThen(
      Node.box("At", Node2D.place({ x: 20, y: 30 }), UI.Label.add("Name", { text: "HÅgjy|M", style: { font: "italic 32px serif", color: "white" } })),
      Node.box("Wrapped", Node2D.place({ x: 20, y: 90 }), UI.Label.add("Two", {
        text: "Hold the line", wrap: true, maxWidth: 100, style: { font: "20px sans-serif", color: "white" }
      }))
    )
  }) {}
  const view = Browser.surface(Page, { size }), story = yield* Story.run(view)
  const { rect } = yield* story.ui(view).find("text", "HÅgjy|M"), two = (yield* story.ui(view).find("text", "Hold the line")).rect
  const pen = document.createElement("canvas").getContext("2d")!
  pen.font = "italic 32px serif"
  expect(rect).toMatchObject({ x: 20, y: 30, width: pen.measureText("HÅgjy|M").width })
  expect(two.width).toBe(100)
  expect(two.height).toBeGreaterThan(40)
  const { at } = yield* shown(Page, Canvas.layer)
  const lit: { x: number; y: number }[] = []
  for (let y = 0; y < size[1]; y++) for (let x = 0; x < size[0]; x++) if (at(x, y)[0]! > 60) lit.push({ x, y })
  const inside = ({ x, y, width, height }: UI.Rect, all: typeof lit) =>
    all.every(at => at.x >= x - 3 && at.x <= x + width + 3 && at.y >= y - 1 && at.y <= y + height + 1)
  const first = lit.filter(({ y }) => y < 85), second = lit.filter(({ y }) => y >= 85)
  expect(first.length).toBeGreaterThan(200)
  expect(second.length).toBeGreaterThan(200)
  expect(inside(rect, first)).toBe(true)
  expect(inside(two, second)).toBe(true)
  // It has two lines, so something is written in its lower half.
  expect(second.some(({ y }) => y > two.y + two.height / 2 + 4)).toBe(true)
}).pipe(Effect.provide(Layer.mergeAll(Canvas.layer)), Effect.scoped))

it.live("lays a text out again once its font is there", () => Effect.gen(function*() {
  class Page extends Node.Service<Page>()("Page", {
    make: () => UI.Label.add("Name", { text: "wide or narrow", style: { font: "20px Late, monospace" }, align: { x: "start" } })
  }) {}
  const view = Browser.surface(Page, { size }), story = yield* Story.run(view)
  const width = Effect.map(story.ui(view).find("text", "wide or narrow"), found => found.rect.width)
  const before = yield* width
  const face = new FontFace("Late", "local('DejaVu Serif'), local('Liberation Serif'), local('Times New Roman')")
  document.fonts.add(yield* Effect.promise(() => face.load()))
  yield* Effect.addFinalizer(() => Effect.sync(() => document.fonts.delete(face)))
  expect(yield* width).not.toBe(before)
}).pipe(Effect.provide(Canvas.layer), Effect.scoped))
