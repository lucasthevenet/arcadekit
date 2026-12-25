import { expect, it } from "@effect/vitest"
import { random } from "../src/world/noise.ts"
import { join, patches, upright } from "../src/world/solid.ts"

const luck = random(5)
const copies = Array.from({ length: 400 }, () => upright([luck() * 240, 0, luck() * 240]))
const { list } = patches(copies, 1, 24)

function joined(shown: readonly (typeof list)[number][]) {
  const run: number[] = []
  for (const { first, count } of shown) join(run, first, count)
  return run
}

it("patches that follow each other are one draw", () => {
  expect(joined(list)).toEqual([0, copies.length])
})

it("joined draws show each copy of the patches once, and none of a patch that was left out", () => {
  for (let i = 0; i < 50; i++) {
    const shown = list.filter(() => luck() < 0.6)
    const run = joined(shown)
    const drawn = run.flatMap((first, k) => (k % 2 ? [] : Array.from({ length: run[k + 1]! }, (_, n) => first + n)))
    expect(drawn).toEqual(shown.flatMap(({ first, count }) => Array.from({ length: count }, (_, n) => first + n)))
    expect(run.length / 2).toBe(shown.filter(patch => !shown.includes(list[list.indexOf(patch) - 1]!)).length)
  }
})
