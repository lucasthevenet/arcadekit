import assert from "node:assert/strict"
import { Canvas } from "arcadekit/browser"
import { Bounds2, Vec2 } from "arcadekit/math"
import { rails, sheet } from "../packages/arcadekit/test/fixtures/sprites/sprites.ts"
const grid = { ...rails, width: 1024, height: 1024, data: new Array<number>(1024 ** 2).fill(1) }
let draws = 0
const ctx = { drawImage() { draws++ } } as unknown as CanvasRenderingContext2D
const region = sheet.frame(0)
const start = performance.now()
for (let i = 0; i < 1000; i++) {
  const x = i * 8
  Canvas.drawNodes(ctx, [Canvas.draw.tilemap("map", {
    grid, image: {} as HTMLCanvasElement, region: () => region,
    visible: Bounds2.make(Vec2.make(x, 0), Vec2.make(x + 320, 160))
  })])
}
assert.equal(draws, 205_000)
console.log({ frames: 1000, cells: grid.data.length, draws, dispatchMs: performance.now() - start })
