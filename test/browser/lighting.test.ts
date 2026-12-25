/** The layers, a configured graph and the lights of a glTF model on the surface of a Three view, in a real browser. */
import { Effect, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { expect, it, vi } from "@effect/vitest"
import * as T from "three"
import { Input, Node, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { RenderGraph, Three } from "@arcadekit/three"
import { present, presentUntil, services, stage } from "../surfaces.ts"
import { model } from "../triangle.ts"

const memory = Layer.provide(Input.layerBindings({ key: "lighting" }), KeyValueStore.layerMemory)
const size = [64, 64] as const
const until = (check: () => void) => Effect.promise(() => vi.waitFor(check, { timeout: 8000, interval: 16 }))

class Tile extends Node.Service<Tile>()("Tile", { make: () => Effect.succeed({}) }) {}
const TileGame = Node.simulation(Tile)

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
    const Empty = Three.configure({ graph, background: 0x808080, preserveDrawingBuffer: true }).node(Tile, { size }, () => null)
    const Framed = Browser.node(Tile, h => h.div(h.viewport(Empty)))
    const element = document.body.appendChild(document.createElement("div"))
    yield* Effect.addFinalizer(() => Effect.sync(() => element.remove()))
    yield* Effect.forkScoped(Effect.provide(Browser.run(Browser.game(TileGame, Framed), element), memory))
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

const flat = { projection: "orthographic", height: 64 } as const
const red = [255, 0, 0], green = [0, 255, 0], blue = [0, 0, 255], yellow = [255, 255, 0], cyan = [0, 255, 255], black = [0, 0, 0]
/** Turns every color into its opposite. */
const inverted = <S extends RenderGraph.Scope>(picture: RenderGraph.Color<S>, uniforms: Record<string, RenderGraph.Uniform<S>> = {}) =>
  RenderGraph.shader<S>({
    uniforms: { ...uniforms, picture },
    fragment: "vec4 shade(vec2 uv) { vec4 p = texture2D(picture, uv); return vec4(p.a - p.rgb, p.a); }"
  })

/** Draw a view on a page, and read one of its pixels, counted from the bottom left. */
const painted = (settings: Three.Settings, make: (three: ReturnType<typeof Three.configure>) => Browser.Root) =>
  Effect.gen(function*() {
    let scenes: T.Scene[] = []
    const three = Three.configure({
      ...settings, preserveDrawingBuffer: true, beforeRender: scene => { scenes.push(scene) }
    })
    const element = yield* stage
    const handle = yield* Browser.attach(make(three), element)
    yield* presentUntil(handle, () => scenes.length > 0)
    return {
      /** Draw once more. Gives the scenes that were drawn, from the bottom to the top. */
      draw: () => {
        scenes = []
        present(handle)
        return scenes
      },
      at: (x: number, y: number) => pixel(element.querySelector("canvas")!, x, y)
    }
  })

it.live("a layer lies over the world with a camera, lights and depth of its own", () => Effect.gen(function*() {
  let show = { top: true, hud: true }
  const { draw, at } = yield* painted({}, three => Browser.game(TileGame, three.node(Tile, { size }, h => [
    h.camera("eye", { position: [0, 0, 2] }),
    h.ambientLight("sun", { intensity: 4 }),
    // It fills the view from right before the eye, so nothing that shares its depth could be seen.
    h.plane("wall", { position: [0, 0, 1], scale: 10, color: 0x0000ff, lit: true }),
    show.top ? h.layer("top", h.camera("eye", flat), h.plane("dot", { position: [0, 0, -90], scale: 4, color: 0x00ff00 })) : null,
    show.hud ? h.layer("hud",
      h.camera("eye", flat),
      h.plane("mark", { position: [0, 0, -50], scale: 16, color: 0xff0000 }),
      h.plane("dark", { position: [20, 0, 0], scale: 8, color: 0xffffff, lit: true }),
      h.group("lamp", { position: [-20, 0, 0] }, h.plane("glow", { scale: 8, color: 0x00ffff }))) : null
  ])))
  const first = draw()
  expect(first.map(scene => scene.name)).toEqual(["", "top", "hud"])
  const mark = first[2]!.getObjectByName("mark")
  expect(at(4, 4)).toEqual(blue)
  // The dot is in a layer below the mark, whatever the distance of the two is.
  expect(at(32, 32)).toEqual(red)
  // The sun of the world does not reach into a layer.
  expect(at(52, 32)).toEqual(black)
  expect(at(12, 32)).toEqual(cyan)
  show = { top: false, hud: true }
  expect(draw()[1]!.getObjectByName("mark")).toBe(mark)
  show = { top: true, hud: false }
  expect(draw().map(scene => scene.name)).toEqual(["", "top"])
  expect([at(32, 32), at(26, 32), at(52, 32)]).toEqual([green, blue, blue])
  expect(mark!.parent).toBeNull()
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("a panel gives its effect to the layers whose camera is bound to it, and to no other", () => Effect.gen(function*() {
  const panel = RenderGraph.panel()
  const eyes = new Set<T.Camera>()
  const graph = inverted(panel.color, { depthMap: panel.depth, far: ({ camera }) => { eyes.add(camera); return camera.far } })
  const { draw, at } = yield* painted({ graph, background: 0xff00ff }, three =>
    Browser.game(TileGame, three.node(Tile, { size }, h => [
      h.camera("eye", { ...flat, panel }),
      h.plane("wall", { position: [0, -16, 0], scale: [64, 32, 1], color: 0x0000ff }),
      h.layer("hud", h.camera("eye", flat), h.plane("mark", { scale: 16, color: 0xff0000 })),
      h.layer("mirror", h.camera("eye", { ...flat, panel }), h.plane("mark", { position: [20, 0, 0], scale: 8, color: 0xff0000 }))
    ])))
  draw()
  // The wall and what is in the mirror are turned around. The mark of the HUD is as it was, and so is the background.
  expect([at(4, 4), at(32, 32), at(52, 32), at(4, 60)]).toEqual([yellow, red, cyan, [255, 0, 255]])
  expect(eyes.size).toBe(2)
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("a surface graph reads the world and all layers together", () => Effect.gen(function*() {
  const { draw, at } = yield* painted({ graph: inverted(RenderGraph.surface()) }, three =>
    Browser.game(TileGame, three.node(Tile, { size }, h => [
      h.camera("eye", flat), h.plane("wall", { position: [0, -16, 0], scale: [64, 32, 1], color: 0x0000ff }),
      h.layer("hud", h.camera("eye", flat), h.plane("mark", { scale: 16, color: 0xff0000 }))
    ])))
  draw()
  expect([at(4, 4), at(32, 32), at(4, 60)]).toEqual([yellow, cyan, [255, 255, 255]])
}).pipe(Effect.scoped, Effect.provide(services)))

/** A page around a match, whose own layer lies over those of the match. */
class Booth extends Node.Service<Booth>()("Booth", {
  make: () => Effect.map(Session.add("Tile", Session.local(TileGame)), match => ({ match }))
}) {}

it.live("a page draws a match that has layers, and a layer of its own over them", () => Effect.gen(function*() {
  const { draw, at } = yield* painted({}, three => {
    const World = three.node(Tile, { size }, h => [
      h.camera("eye", flat), h.plane("wall", { scale: 64, color: 0x0000ff }),
      h.layer("weapon", h.camera("eye", flat), h.plane("blade", { scale: 32, color: 0xff0000 }))
    ])
    return three.node(Booth, { size }, (h, { match }) => [
      h.layer("hud", h.camera("eye", flat), h.plane("score", { scale: 8, color: 0x00ff00 })), ...h.session(match, World)
    ])
  })
  // Layers follow the list, and what is in none lies below them all.
  expect(draw().map(scene => scene.name)).toEqual(["", "hud", expect.stringMatching(/\/weapon$/)])
  expect([at(4, 4), at(20, 20), at(32, 32)]).toEqual([blue, red, red])
}).pipe(Effect.scoped, Effect.provide(services)))

class Street extends Node.Service<Street>()("Street", { make: () => Tile.add("Tile") }) {}
const misplaced = Three.node(Tile, h => h.layer("hud", h.camera("eye")))
const nested = /The layer hud is in a group, in another layer or in the view of a placed node/
it.live.each([
  { name: "a layer in a group", view: (h: Three.Draw) => h.group("all", h.layer("hud")), message: nested },
  { name: "a layer in another one", view: (h: Three.Draw) => h.layer("menu", h.layer("hud")), message: nested },
  { name: "two cameras in one layer", view: (h: Three.Draw) => [h.camera("eye"), h.layer("hud", h.camera("a"), h.camera("b"))],
    message: /Expected one camera per layer/ },
  { name: "two layers of one name", view: (h: Three.Draw) => [h.layer("hud"), h.layer("hud")], message: /Duplicate render key hud/ },
  { name: "a layer of a placed node", view: undefined, message: nested }
])("refuses $name", ({ view, message }) => Effect.gen(function*() {
  const page = Three.node(Street, { size }, h => view ? view(h) : h.nodes(misplaced))
  const handle = yield* Browser.attach(page, yield* stage)
  const failed = yield* Effect.promise(() => vi.waitFor(() => {
    const failed = handle.draw({ alpha: 1, dropped: 0, backlog: 0 }, 0)
    expect(failed).toBeDefined()
    return failed
  }, { timeout: 8000, interval: 16 }))
  expect(failed).toMatchObject({ _tag: "PaintFailed", cause: expect.any(TypeError) })
  expect(String((failed as { readonly cause?: unknown }).cause)).toMatch(message)
}).pipe(Effect.scoped, Effect.provide(services)))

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
  const View = Three.configure({ beforeRender: next => { scene = next } }).node(Tile, { size, assets: { lamp } }, h =>
    h.group("stage", ...Object.entries(copies).map(([key, props]) => h.model(key, h.assets.lamp, props))))
  const handle = yield* Browser.attach(Browser.game(TileGame, View), yield* stage)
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
  // A copy that is already there takes its lights along as well.
  copies = { still: { position: [0, 0, 3], rotation: [-Math.PI / 2, 0, 0] } }
  present(handle)
  shines("still", [0, 0, 1], [0, -1, 0])
}).pipe(Effect.scoped, Effect.provide(services)))
