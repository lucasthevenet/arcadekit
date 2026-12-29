import { Effect } from "effect"
import { expect, it, vi } from "vitest"
import { Node } from "arcadekit"
import { Vec3 } from "arcadekit/math"
import { Body, Body3D, Shape } from "arcadekit/physics/3d"
import { Story } from "arcadekit/testing"
import { run } from "./solids.ts"

/** The memory of each WASM module that this file loads. */
const memories = vi.hoisted(() => {
  const found: WebAssembly.Memory[] = [], instantiate = WebAssembly.instantiate
  WebAssembly.instantiate = (async (...args: Parameters<typeof instantiate>) => {
    const result = await instantiate(...args) as WebAssembly.WebAssemblyInstantiatedSource | WebAssembly.Instance
    found.push(("instance" in result ? result.instance : result).exports["memory"] as WebAssembly.Memory)
    return result
  }) as typeof instantiate
  return found
})

class Moon extends Node.Service<Moon>()("Moon", {
  make: () => Effect.asVoid(Body3D.make(Body.dynamic({ shape: Shape.compound([{ shape: Shape.sphere(0.4) }]) }), Vec3.zero))
}) {}
it("does not fill its memory in a world that goes on from its bytes, without a pause for the garbage collector", () => run(Effect.gen(function*() {
  const story = yield* Story.simulate(Node.simulation(Moon))
  const size = () => memories.reduce((sum, memory) => sum + memory.buffer.byteLength, 0)
  story.tick(100)
  const before = size()
  expect(before).toBeGreaterThan(0)
  story.tick(1000)
  // Two objects for each tick are 2 MB.
  expect(size() - before).toBeLessThan(2 ** 19)
}).pipe(Effect.scoped)))
