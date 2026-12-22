/**
 * A configured Three graph on a kernel scene's own surface, in a real browser.
 *
 * The rules that need a caller-driven device or a detached, resizable preview still live in
 * `test/browser/legacy-lighting.test.ts`, which phase 6 deletes with the old renderer surface; its header says which
 * rules those are and why they have no kernel form yet.
 */
import { Effect, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { expect, it, vi } from "@effect/vitest"
import { Actions, Scene, Session } from "arcadekit"
import { Screen } from "arcadekit/browser"
import { RenderGraph, Three } from "@arcadekit/three"

const memory = Layer.provide(Actions.layerBindings({ key: "lighting" }), KeyValueStore.layerMemory)
const size = [64, 64] as const
const until = (check: () => void) => Effect.promise(() => vi.waitFor(check, { timeout: 8000, interval: 16 }))

const Tile = Scene.simulation({ name: "Tile" })
const TileLogic = Tile.logic({})
const Table = Scene.local({ name: "Table" })
const TableLogic = Table.logic({ children: () => ({ tile: Session.local(TileLogic) }) })

function pixel(canvas: HTMLCanvasElement, x: number, y: number) {
  const gl = canvas.getContext("webgl2")!
  const p = new Uint8Array(4)
  gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, p)
  expect(gl.getError()).toBe(gl.NO_ERROR)
  return Array.from(p.slice(0, 3))
}

it.live("surface tint samples the configured background in linear color", () =>
  Effect.scoped(Effect.gen(function*() {
    const graph = RenderGraph.shader({
      uniforms: { picture: RenderGraph.surface(), tint: [1, 0, 1] },
      fragment: "vec4 shade(vec2 uv) { return texture2D(picture, uv) * vec4(tint, 1.); }"
    })
    const Empty = Three.configure({ graph, background: 0x808080, preserveDrawingBuffer: true })
      .scene(TileLogic).make({ size, view: () => null })
    const Inner = Screen.scene(TileLogic).make({ view: h => h.div(h.viewport(Empty)) })
    const Shell = Screen.scene(TableLogic).make({ view: h => h.main.children(h.children.tile(Inner)) })
    const element = document.body.appendChild(document.createElement("div"))
    yield* Effect.addFinalizer(() => Effect.sync(() => element.remove()))
    yield* Effect.forkScoped(Effect.provide(Screen.run(Shell, element), memory))
    yield* until(() => expect(element.querySelector("canvas")).not.toBeNull())
    const canvas = element.querySelector("canvas")!
    // The whole surface is the configured grey, sampled in linear colour and tinted to magenta by the graph.
    yield* until(() => {
      const [r, g, b] = pixel(canvas, 32, 32)
      expect(g).toBe(0)
      expect(r).toBeCloseTo(128, -1)
      expect(b).toBeCloseTo(128, -1)
    })
  })), 20_000)
