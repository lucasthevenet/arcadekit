import { test } from "vitest"
import assert from "node:assert/strict"
import { RenderGraph, Three } from "@arcadekit/three"
import { bloom, detail, glow } from "../examples/lighting/lighting-three.ts"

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

test("distance thresholds are inclusive and ordered", () => {
  assert.equal(detail(9.9), "Full")
  assert.equal(detail(10), "Low")
  assert.throws(() => Three.lod(1, [[0, "a"], [0, "b"]]), RangeError)
  assert.throws(() => Three.lod(1, []), RangeError)
})
