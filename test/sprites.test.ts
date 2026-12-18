import { test } from "vitest"
import assert from "node:assert/strict"
import { Canvas } from "arcadekit/browser"
import { Bounds2, Vec2 } from "arcadekit/math"
import { rails, stars, sheet, start, advance } from "../examples/sprites/sprites.ts"

const image = {} as HTMLCanvasElement
const h = Canvas.draw
function capture() {
  const calls: number[][] = []
  const ctx = { drawImage(_: unknown, ...args: number[]) { calls.push(args) } } as CanvasRenderingContext2D
  return { ctx, calls }
}

test("tile culling respects negative origins and exact right and bottom edges", () => {
  const { ctx, calls } = capture()
  const grid = { ...rails, origin: Vec2.make(-32, -64) }
  const visible = Bounds2.make(Vec2.make(-4, -2), Vec2.make(48, 64))
  Canvas.drawNodes(ctx, [h.tilemap("grid", { image, grid, visible, region: id => sheet.frame(id - 1) })])
  assert.deepEqual(calls.map(c => c[4]), [-16, 0, 16, 32])
})
test("nine-slice keeps corners intact and fits tiny boxes", () => {
  const { ctx, calls } = capture()
  const panel = (width: number) => h.nineSlice("box", { image, region: sheet.frame(3),
    x: 0, y: 0, width, height: 12, insets: [3, 4, 3, 4] })
  Canvas.drawNodes(ctx, [panel(100)])
  assert.equal(calls.length, 9)
  assert.deepEqual(calls[8], [60, 13, 4, 3, 96, 9, 4, 3])
  calls.length = 0
  Canvas.drawNodes(ctx, [panel(4)])
  assert.equal(calls.length, 6)
  assert.ok(calls.every(c => c[6]! === 2))
  assert.throws(() => Canvas.drawNodes(ctx, [panel(-1)]), RangeError)
})
test("bitmap metrics iterate Unicode scalars and reset on line breaks", () => {
  const { ctx, calls } = capture()
  Canvas.drawNodes(ctx, [h.bitmapText("star", {
    image, glyphs: { "🌟": sheet.frame(2) }, value: "🌟?🌟\n🌟", lineHeight: 18, scale: 2, tracking: 1, x: 3, y: 2
  })])
  assert.deepEqual(calls.map(c => c.slice(4, 6)), [[3, 2], [37, 2], [3, 38]])
})
test("groups restore the context if a child throws", () => {
  let depth = 0
  const ctx = { save() { depth++ }, restore() { depth-- } } as CanvasRenderingContext2D
  const empty = h.batch("key", { image, sprites: [] })
  assert.throws(() => Canvas.drawNodes(ctx, [h.group("x", {}, empty, empty)]), /Duplicate/)
  assert.equal(depth, 0)
})
test("all twenty stars are reachable before the track ends", () => {
  const run = start()
  do {
    const star = stars.find(s => s.x === run.distance + 48)
    if (star) run.y = star.y
  } while (!advance(run))
  assert.equal(run.score, 20)
})
