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

it("freeze rejects mutable containers nested in scene data", () => {
  for (const value of [new Map(), new Set(), new Date(), new Uint8Array(4)]) {
    assert.throws(() => freeze({ values: [value] }), /Mutable containers/)
  }
})
