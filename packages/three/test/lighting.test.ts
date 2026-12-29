import { test } from "vitest"
import assert from "node:assert/strict"
import { RenderGraph, Three } from "@arcadekit/three"
import { bloom, detail, glow } from "./fixtures/lighting/lighting-three.ts"

test("graphs compose by reference without running uniforms during configuration", () => {
  const world = RenderGraph.panel()
  let draws = 0
  const uniforms = { picture: world.color, gain: () => ++draws }
  const image = RenderGraph.shader({ uniforms, fragment: "" })
  uniforms.picture = RenderGraph.panel().color
  const final = RenderGraph.shader({ uniforms: { image, z: world.depth }, fragment: "" })
  assert.ok([world, world.color, world.depth, image, final].every(Object.isFrozen))
  Three.configure({ graph: final.pipe(bloom) })
  Three.configure({ graph: RenderGraph.surface().pipe(bloom) })
  Three.configure({ graph: glow })
  assert.equal(draws, 0)
})

test("a shader needs one unambiguous source and valid uniform names", () => {
  const a = RenderGraph.panel(), b = RenderGraph.panel()
  const picture = a.color.pipe(bloom)
  const shader = (uniforms: Record<string, RenderGraph.Uniform<"panel">>) =>
    RenderGraph.shader({ uniforms, fragment: "" })
  assert.throws(() => shader({ gain: 1 }), /image/)
  assert.throws(() => shader({ picture, depthMap: b.depth }), /one source/)
  assert.throws(() => RenderGraph.shader({
    uniforms: { picture, surface: RenderGraph.surface() }, fragment: ""
  }), /one source/)
  for (const key of ["time", "resolution", "vUv", "gl_FragCoord", "bad key", "1", "__proto__"]) {
    assert.throws(() => shader({ picture, [key]: 1 }), /uniform/)
  }
})

test("only intermediate images may change scale or use HDR", () => {
  const picture = RenderGraph.surface({ scale: .5, hdr: true })
  const pass = (scale: number, hdr = false) =>
    RenderGraph.shader({ uniforms: { picture }, fragment: "", scale, hdr })
  for (const scale of [0, -1, Infinity, NaN]) {
    assert.throws(() => RenderGraph.panel({ scale }), RangeError)
    assert.throws(() => pass(scale), RangeError)
  }
  for (const graph of [picture, pass(.25), pass(1, true)]) {
    assert.throws(() => Three.configure({ graph }), /output shader/)
  }
  Three.configure({ graph: pass(.25, true).pipe(bloom) })
})

test("a source takes a whole number of samples", () => {
  for (const source of [RenderGraph.panel, RenderGraph.surface]) {
    for (const samples of [0, -4, 2.5, NaN, Infinity]) assert.throws(() => source({ samples }), RangeError)
    for (const options of [{ samples: 1 }, { samples: 4 }, {}]) source(options)
  }
})

test("distance thresholds are inclusive and ordered", () => {
  assert.equal(detail(9.9), "Full")
  assert.equal(detail(10), "Low")
  assert.throws(() => Three.lod(1, [[0, "a"], [0, "b"]]), RangeError)
  assert.throws(() => Three.lod(1, []), RangeError)
})

test("a level of detail stays until the distance is past its threshold by the margin", () => {
  const bands = [[0, "Full"], [10, "Low"], [20, "Dot"]] as const
  const seen = (distances: readonly number[]) => {
    let from: "Full" | "Low" | "Dot" | undefined
    return distances.map(distance => from = Three.lod(distance, bands, { from, margin: 0.5 }))
  }
  assert.deepEqual(seen([9.99, 10.01, 9.99, 10.01]), ["Full", "Full", "Full", "Full"])
  assert.deepEqual(seen([10.01, 9.99, 10.01, 9.99]), ["Low", "Low", "Low", "Low"])
  assert.deepEqual(seen([9, 10.49, 10.5, 9.5, 9.49]), ["Full", "Full", "Low", "Low", "Full"])
  assert.deepEqual(seen([0, 30, 0]), ["Full", "Dot", "Full"])
  for (const margin of [-1, NaN, Infinity]) assert.throws(() => Three.lod(1, bands, { from: "Full", margin }), RangeError)
})
