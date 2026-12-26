import { expect, it } from "@effect/vitest"
import { builder, type Mesh, type Surface } from "../src/world/mesh.ts"
import { standing, upright, type Crowd } from "../src/world/solid.ts"

const surface: Surface = { color: [1, 1, 1] }
function block(size: number): Mesh {
  const mesh = builder()
  mesh.box([0, 0, 0], [size, size, size], surface)
  return mesh.build()
}
// Each level is larger than the one before, so the mesh of a row tells which one it is.
const detail = [{ mesh: block(1), until: 20 }, { mesh: block(2), until: 60 }, { mesh: block(3), until: 100 }]
const crowd = (leafy: boolean): Crowd => ({ label: "blocks", copies: [upright([0, 0, 0])], detail, leafy })

/** The levels that show at some distance, each with where it starts and ends. */
function shown(leafy: boolean) {
  const { rows } = standing([crowd(leafy)])
  return (away: number) => {
    const { plain = [], leaves = [] } = rows([away, 0, 0])
    return [...plain, ...leaves].flatMap(({ shape, from, until }) =>
      shape ? [{ level: Math.max(...shape.position) * 2, from, until }] : [])
  }
}

it("a solid thing has the one model that is made for its distance, and none far away", () => {
  const at = shown(false)
  const levels = [5, 19, 25, 59, 65, 99, 105].map(away => at(away).map(({ level }) => level))
  expect(levels).toEqual([[1], [1], [2], [2], [3], [3], []])
})

it("a plant keeps the next model ready before it melts into it, and never goes missing on the way", () => {
  const at = shown(true)
  for (let away = 0; away < 100; away += 0.5) {
    const now = at(away)
    expect(now.some(({ from, until }) => away >= from && away <= until), `${away} m`).toBe(true)
  }
  expect(at(20).map(({ level }) => level).sort()).toEqual([1, 2])
  expect(at(40).map(({ level }) => level)).toEqual([2])
  expect(at(130)).toEqual([])
})
