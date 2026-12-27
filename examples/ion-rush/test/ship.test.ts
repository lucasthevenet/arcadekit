import { expect, it } from "@effect/vitest"
import { grid } from "../src/race/rival.ts"
import { finishCount } from "../src/world/ship-panels.ts"
import { fleet } from "../src/world/ship.ts"

const ships = fleet()

it("gives every grid slot its own hull within 10 cm of the shared contact dimensions", () => {
  expect(ships).toHaveLength(grid.length + 1)
  for (const [slot, { hull }] of ships.entries()) {
    hull.geometry.computeBoundingBox()
    const { min, max } = hull.geometry.boundingBox!
    for (const x of [-min.x, max.x]) expect(Math.abs(x - 2)).toBeLessThan(0.1)
    for (const z of [-min.z, max.z]) expect(Math.abs(z - 2.7)).toBeLessThan(0.1)

    // Recolouring the same mesh would leave the vertex positions unchanged.
    const points = hull.geometry.getAttribute("position").array
    for (const other of ships.slice(0, slot)) {
      const previous = other.hull.geometry.getAttribute("position").array
      expect(points.length !== previous.length || points.some((x, i) => x !== previous[i])).toBe(true)
    }
  }
})

it("keeps the entire starting grid within three geometry batches per ship and 61k triangles", () => {
  let triangles = 0
  for (const ship of ships) {
    expect(Object.keys(ship)).toHaveLength(3)
    for (const { geometry } of Object.values(ship)) {
      expect(geometry.getAttribute("position").array.every(Number.isFinite)).toBe(true)
      triangles += geometry.index!.count / 3
    }
  }
  expect(triangles).toBeLessThan(61_000)
})

it("shares a compact finish atlas across rivals and keeps each triangle within its material strip", () => {
  const finish = ships[1]!.hull.material.roughnessMap
  expect(finish).not.toBeNull()
  for (const { hull } of ships.slice(1)) expect(hull.material.roughnessMap).toBe(finish)
  expect(ships[0]!.hull.material.roughnessMap).not.toBe(finish)
  for (const { hull } of ships) {
    const uv = hull.geometry.getAttribute("uv")
    const triangles = hull.geometry.index!.array
    expect(uv.array.every(Number.isFinite)).toBe(true)
    const strip = (i: number) => Math.floor(uv.getX(triangles[i]!) * finishCount)
    for (let i = 0; i < triangles.length; i += 3) {
      expect(strip(i + 1)).toBe(strip(i))
      expect(strip(i + 2)).toBe(strip(i))
    }
  }
})
