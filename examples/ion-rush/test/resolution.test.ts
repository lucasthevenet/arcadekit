import { expect, it } from "@effect/vitest"
import { drawingScale } from "../src/world/resolution.ts"

// The adapter rounds both axes to the nearest physical pixel.
function drawingSize(width: number, height: number, dpr: number, quality: number): [number, number] {
  const scale = drawingScale(width, height, dpr, quality)
  return [Math.round(width * scale), Math.round(height * scale)]
}

it("keeps a Full HD race sharp when adaptive quality reaches its lowest tier", () => {
  expect(drawingSize(1920, 1080, 1, 0.5)).toEqual([1920, 1080])
  expect(drawingSize(1360, 768, 1, 0.5)).toEqual([1360, 768])
})

it("uses a phone's physical pixels in both orientations", () => {
  for (const quality of [0.5, 0.7, 1]) {
    expect(drawingSize(390, 844, 2, quality)).toEqual([780, 1688])
    expect(drawingSize(844, 390, 2, quality)).toEqual([1688, 780])
  }
})

it("limits GPU memory on large displays without stretching the picture", () => {
  expect(drawingSize(1920, 1080, 2, 1)).toEqual([2560, 1440])
  expect(drawingSize(1920, 1080, 2, 0.5)).toEqual([1920, 1080])
  const [width, height] = drawingSize(1280, 1024, 2, 1)
  expect(Math.abs(width - height * 1.25)).toBeLessThan(1)
})
