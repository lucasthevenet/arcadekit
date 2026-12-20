import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { freeze } from "arcadekit/Utils"

it("freeze preserves shared references and freezes nested scene data in place", () => {
  const position = { x: 1, y: 2 }
  const state = { spawn: position, path: [position] }
  const result = freeze(state)
  assert.equal(result, state)
  assert.equal(result.path[0], position)
  assert.ok(Object.isFrozen(state) && Object.isFrozen(state.path) && Object.isFrozen(position))
  assert.equal(freeze(result), result)
})

it("freeze follows cycles and descends through shallow-frozen objects", () => {
  const leaf = { x: 1 }
  const cycle: unknown[] = []
  const root = Object.freeze({ cycle, leaf })
  cycle.push(root)
  assert.equal(freeze(root), root)
  assert.ok(Object.isFrozen(cycle) && Object.isFrozen(leaf))
})

it("freeze rejects mutable containers nested in scene data on every attempt", () => {
  for (const value of [new Map(), new Set(), new Date(), new Uint8Array(4)]) {
    const state = { values: [value] }
    assert.throws(() => freeze(state), /Mutable containers/)
    assert.throws(() => freeze(state), /Mutable containers/)
  }
})
