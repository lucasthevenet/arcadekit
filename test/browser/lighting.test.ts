/** A configured Three graph and the lights of a glTF model on a scene's own surface, in a real browser. */
import { Effect, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { expect, it, vi } from "@effect/vitest"
import * as T from "three"
import { Input, Scene, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { RenderGraph, Three } from "@arcadekit/three"
import { present, presentUntil, services, stage } from "../surfaces.ts"
import { model } from "../triangle.ts"

const memory = Layer.provide(Input.layerBindings({ key: "lighting" }), KeyValueStore.layerMemory)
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
    const Inner = Browser.scene(TileLogic).make({ view: h => h.div(h.viewport(Empty)) })
    const Shell = Browser.scene(TableLogic).make({ view: h => h.main.children(h.children.tile(Inner)) })
    const element = document.body.appendChild(document.createElement("div"))
    yield* Effect.addFinalizer(() => Effect.sync(() => element.remove()))
    yield* Effect.forkScoped(Effect.provide(Browser.run(Shell, element), memory))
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

const lit = (name: string, light: number, children?: readonly number[]) =>
  ({ name, children, extensions: { KHR_lights_punctual: { light } } })

/** A lamp post. All lights hang two units up, and shine along -z as every glTF light does. */
const lamp = model({
  asset: { version: "2.0" }, extensionsUsed: ["KHR_lights_punctual"],
  extensions: { KHR_lights_punctual: { lights: [
    { type: "spot", spot: {} }, { type: "directional" }, { type: "spot", spot: {} }, { type: "directional" }
  ] } },
  scene: 0, scenes: [{ nodes: [0] }],
  nodes: [
    { name: "Post", translation: [0, 2, 0], children: [1, 2, 3, 4, 5, 6] },
    lit("Spot", 0), lit("Sun", 1),
    // Two nodes share one light. One of them carries another node as well.
    lit("LeftSpot", 2), lit("RightSpot", 2, [7]), lit("LeftSun", 3), lit("RightSun", 3, [8]),
    { translation: [0, 1, 0] }, { translation: [0, 1, 0] }
  ]
})

it.live("the lights of a glTF model turn and move with each copy", () => Effect.gen(function*() {
  let copies: Readonly<Record<string, Three.ModelProps>> = {}
  let scene: T.Scene | undefined
  const View = Three.configure({ beforeRender: next => { scene = next } }).scene(TileLogic).withAssets({ lamp }).make({
    size,
    view: h => h.group("stage", ...Object.entries(copies).map(([key, props]) => h.model(key, h.assets.lamp, props)))
  })
  const handle = yield* Browser.attach(Browser.game(View), yield* stage)
  yield* presentUntil(handle, () => scene !== undefined)
  const shines = (copy: string, from: Three.Vec3, along: Three.Vec3) => {
    for (const name of ["Spot", "Sun", "LeftSpot", "RightSpot", "LeftSun", "RightSun"]) {
      const light = scene?.getObjectByName(copy)?.getObjectByName(name)
      if (!(light instanceof T.SpotLight || light instanceof T.DirectionalLight)) throw new Error(`No ${name} in ${copy}`)
      // The renderer aims a light with these two matrices, as the last frame left them.
      const position = new T.Vector3().setFromMatrixPosition(light.matrixWorld)
      const direction = new T.Vector3().setFromMatrixPosition(light.target.matrixWorld).sub(position)
      position.toArray().forEach((value, i) => expect(value, `${name} of ${copy}`).toBeCloseTo(from[i]!, 5))
      direction.toArray().forEach((value, i) => expect(value, `${name} of ${copy}`).toBeCloseTo(along[i]!, 5))
    }
  }
  copies = { still: {}, turned: { rotation: [0, Math.PI / 2, 0] }, moved: { position: [5, 0, 0] } }
  present(handle)
  shines("still", [0, 2, 0], [0, 0, -1])
  shines("turned", [0, 2, 0], [-1, 0, 0])
  shines("moved", [5, 2, 0], [0, 0, -1])
  // A copy that is already in the scene takes its lights along as well.
  copies = { still: { position: [0, 0, 3], rotation: [-Math.PI / 2, 0, 0] } }
  present(handle)
  shines("still", [0, 0, 1], [0, -1, 0])
}).pipe(Effect.scoped, Effect.provide(services)))
