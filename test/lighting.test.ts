import { test } from "vitest"
import assert from "node:assert/strict"
import * as T from "three"
import { RenderGraph, Three } from "@arcadekit/three"
import { detail, glow } from "../examples/lighting-three.ts"

test("passes sort and share targets, even with forward references", () => {
  assert.deepEqual(glow.order, ["world", "blur", "display"])
  assert.ok(Object.isFrozen(glow.passes["display"]))
  const frag = (id: string): RenderGraph.Pass => ({ kind: "shader", inputs: { x: id }, fragment: "" })
  const plan = (p: Record<string, RenderGraph.Pass>) => RenderGraph.define(p, "a")
  assert.throws(() => plan({ a: frag("b"), b: frag("a") }), /Cyclic/)
  assert.throws(() => plan({ a: frag("b") }), /Unknown/)
  assert.throws(() => plan({ a: { kind: "scene" }, b: { kind: "scene" } }), /Unreachable/)
  assert.throws(() => plan({ a: { kind: "scene", scale: .5 } }), /Invalid/)
})
test("target lifetime, resizing and renderer restoration after failure", () => {
  const graph = RenderGraph.open(glow)
  let current: T.WebGLRenderTarget | null = null
  const calls: string[] = []
  let size = 128
  const renderer = {
    autoClear: true, clear() {}, getDrawingBufferSize(v: T.Vector2) { return v.set(size, size) },
    getRenderTarget: () => current, setRenderTarget: (t: T.WebGLRenderTarget | null) => { current = t },
    render: () => { calls.push(current?.texture.name ?? "canvas") }
  } as unknown as T.WebGLRenderer
  const scene = () => calls.push(current!.texture.name)
  graph.render(renderer, scene, 0)
  assert.deepEqual(calls, ["world", "blur", "canvas"])
  const quarter = graph.target("blur")!
  assert.equal(quarter.width, 32)
  size = 320
  graph.render(renderer, scene, 1)
  assert.equal(quarter.width, 80)
  assert.throws(() => graph.render(renderer, () => { throw new Error("bad scene") }, 2), /bad scene/)
  assert.equal(current, null)
  assert.equal(renderer.autoClear, true)
  let disposed = 0
  quarter.addEventListener("dispose", () => disposed++)
  graph.dispose()
  graph.dispose()
  assert.equal(disposed, 1)
  assert.throws(() => graph.render(renderer, scene, 3), /disposed/)
})
test("distance thresholds are inclusive and ordered", () => {
  assert.equal(detail(9.9), "Full")
  assert.equal(detail(10), "Low")
  assert.throws(() => Three.lod(1, [[0, "a"], [0, "b"]]), RangeError)
  assert.throws(() => Three.lod(1, []), RangeError)
})
