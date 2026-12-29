/** The layers, a configured graph, lights with their shadows and the lights of a glTF model on a Three surface, in a real browser. */
import { Effect, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { expect, it, vi } from "@effect/vitest"
import * as T from "three"
import { Input, Node, Node3D, Seat, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Quat, Vec3 } from "arcadekit/math"
import { Draw3D, RenderGraph, Three } from "@arcadekit/three"
import { present, presentUntil, services, stage } from "../../../arcadekit/test/surfaces.ts"
import { model, triangle } from "../triangle.ts"

const memory = Layer.provide(Input.layerStore({ key: "lighting" }), KeyValueStore.layerMemory)
const size = [64, 64] as const
const until = (check: () => void) => Effect.promise(() => vi.waitFor(check, { timeout: 8000, interval: 16 }))

const Pad = Input.actions("Room", { Only: Input.button(), Swap: Input.button() })
const PadKeys = Input.bind(Pad, { Only: [Input.key("KeyO")], Swap: [Input.key("KeyS")] })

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
    class Empty extends Node.Service<Empty>()("Empty", { make: () => Three.paint(() => null) }) {}
    const { layer } = Three.configure({ graph, background: 0x808080, preserveDrawingBuffer: true })
    const element = document.body.appendChild(document.createElement("div"))
    yield* Effect.addFinalizer(() => Effect.sync(() => element.remove()))
    yield* Effect.forkScoped(Effect.provide(Browser.run(Browser.surface(Empty, { size }), element), [memory, layer]))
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

/** Draw a node on a page, and read one of its pixels, counted from the bottom left. */
const painted = (settings: Three.Settings, view: Browser.Root<Draw3D.Renderer3D>, look: (renderer: T.WebGLRenderer) => void = () => {}) => Effect.gen(function*() {
  let scenes: T.Scene[] = []
  const { layer } = Three.configure({
    ...settings, preserveDrawingBuffer: true, beforeRender: (scene, _, renderer) => { scenes.push(scene); look(renderer) }
  })
  const element = yield* stage
  const handle = yield* Effect.provide(Browser.attach(view, element).pipe(Effect.provide(Input.layer(PadKeys))), layer)
  yield* presentUntil(handle, () => scenes.length > 0)
  return {
    press: (code: string) => Effect.gen(function*() {
      for (const type of ["keydown", "keyup"]) {
        document.dispatchEvent(new KeyboardEvent(type, { code }))
        yield* handle.tick
      }
    }),
    /** Draw once more. Gives the scenes that were drawn, from the bottom to the top. */
    draw: () => {
      scenes = []
      present(handle)
      return scenes
    },
    at: (x: number, y: number) => pixel(element.querySelector("canvas")!, x, y)
  }
})

class Eye extends Node.Service<Eye>()("Eye", {
  make: Effect.fnUntraced(function*(props: { readonly panel?: RenderGraph.Panel }) {
    yield* Node3D.place({ x: 0, y: 0, z: 50 })
    yield* Draw3D.Camera.add("Camera", { ...flat, ...props })
  })
}) {}

/** A dot that is far away, in a picture of its own. */
class Top extends Node.Service<Top>()("Top", {
  make: Effect.fnUntraced(function*() {
    yield* Draw3D.layer
    yield* Eye.add("Eye")
    yield* Draw3D.Plane.add("Dot", { position: [0, 0, -90], scale: 4, color: 0x00ff00 })
  })
}) {}
class Hud extends Node.Service<Hud>()("Hud", {
  make: Effect.fnUntraced(function*() {
    yield* Draw3D.layer
    yield* Eye.add("Eye")
    yield* Three.paint(h => [
      h.plane("mark", { position: [0, 0, -50], scale: 16, color: 0xff0000 }),
      h.plane("dark", { position: [20, 0, 0], scale: 8, color: 0xffffff, lit: true }),
      h.group("lamp", { position: [-20, 0, 0] }, h.plane("glow", { scale: 8, color: 0x00ffff }))
    ])
  })
}) {}
class Room extends Node.Service<Room>()("Room", {
  make: Effect.fnUntraced(function*() {
    const top = yield* Node.group("Top", Top), hud = yield* Node.group("Hud", Hud)
    yield* Look.add("Look")
    yield* Draw3D.AmbientLight.add("Sun", { intensity: 4 })
    // It fills the view from right before the eye, so nothing that shares its depth could be seen.
    yield* Draw3D.Plane.add("Wall", { position: [0, 0, 1], scale: 10, color: 0x0000ff, lit: true })
    yield* top.spawn()
    yield* hud.spawn()
    yield* Node.connect(Seat.anyone.pressed(Pad.Only), () => top.free())
    yield* Node.connect(Seat.anyone.pressed(Pad.Swap), () => Effect.andThen(hud.free(), top.spawn()))
  })
}) {}
class Look extends Node.Service<Look>()("Look", {
  make: Effect.fnUntraced(function*() {
    yield* Node3D.place({ x: 0, y: 0, z: 2 })
    yield* Draw3D.Camera.add("Camera", {})
  })
}) {}

it.live("a layer lies over the world with a camera, lights and depth of its own", () => Effect.gen(function*() {
  const { draw, at, press } = yield* painted({}, Browser.surface(Room, { size }))
  const first = draw()
  expect(first).toHaveLength(3)
  const mark = first[2]!.getObjectByName("mark")
  expect(at(4, 4)).toEqual(blue)
  // The dot is in a layer below the mark, whatever the distance of the two is.
  expect(at(32, 32)).toEqual(red)
  // The sun of the world does not reach into a layer.
  expect(at(52, 32)).toEqual(black)
  expect(at(12, 32)).toEqual(cyan)
  yield* press("KeyO")
  const [, hud, ...none] = draw()
  expect(none).toEqual([])
  expect(hud!.getObjectByName("mark")).toBe(mark)
  yield* press("KeyS")
  expect(draw()).toHaveLength(2)
  expect([at(32, 32), at(26, 32), at(52, 32)]).toEqual([green, blue, blue])
  expect(mark!.parent).toBeNull()
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("a panel gives its effect to the layers whose camera is bound to it, and to no other", () => Effect.gen(function*() {
  const panel = RenderGraph.panel()
  const eyes = new Set<T.Camera>()
  const graph = inverted(panel.color, { depthMap: panel.depth, far: ({ camera }) => { eyes.add(camera); return camera.far } })
  class Mirror extends Node.Service<Mirror>()("Mirror", {
    make: Effect.fnUntraced(function*() {
      yield* Draw3D.layer
      yield* Eye.add("Eye", { panel })
      yield* Draw3D.Plane.add("Mark", { position: [20, 0, 0], scale: 8, color: 0xff0000 })
    })
  }) {}
  class Hall extends Node.Service<Hall>()("Hall", {
    make: Effect.fnUntraced(function*() {
      yield* Eye.add("Eye", { panel })
      yield* Draw3D.Plane.add("Wall", { position: [0, -16, 0], scale: [64, 32, 1], color: 0x0000ff })
      yield* Sign.add("Sign", { scale: 16, color: 0xff0000 })
      yield* Mirror.add("Mirror")
    })
  }) {}
  const { draw, at } = yield* painted({ graph, background: 0xff00ff }, Browser.surface(Hall, { size }))
  draw()
  // The wall and what is in the mirror are turned around. The sign is as it was, and so is the background.
  expect([at(4, 4), at(32, 32), at(52, 32), at(4, 60)]).toEqual([yellow, red, cyan, [255, 0, 255]])
  expect(eyes.size).toBe(2)
}).pipe(Effect.scoped, Effect.provide(services)))

/** A square in the middle, in a picture of its own. */
class Sign extends Node.Service<Sign>()("Sign", {
  make: Effect.fnUntraced(function*(props: { readonly scale: number; readonly color: number }) {
    yield* Draw3D.layer
    yield* Eye.add("Eye")
    yield* Draw3D.Plane.add("Sign", props)
  })
}) {}

it.live("a surface graph reads the world and all layers together", () => Effect.gen(function*() {
  class Hall extends Node.Service<Hall>()("Hall", {
    make: Effect.fnUntraced(function*() {
      yield* Eye.add("Eye")
      yield* Draw3D.Plane.add("Wall", { position: [0, -16, 0], scale: [64, 32, 1], color: 0x0000ff })
      yield* Sign.add("Sign", { scale: 16, color: 0xff0000 })
    })
  }) {}
  const { draw, at } = yield* painted({ graph: inverted(RenderGraph.surface()) }, Browser.surface(Hall, { size }))
  draw()
  expect([at(4, 4), at(32, 32), at(4, 60)]).toEqual([yellow, cyan, [255, 255, 255]])
}).pipe(Effect.scoped, Effect.provide(services)))

/** What follows a match has a layer, and the page around it has one of its own below that. */
class World extends Node.Service<World>()("World", {
  make: Effect.fnUntraced(function*(_: Node.Observed<typeof Tile>) {
    yield* Eye.add("Eye")
    yield* Draw3D.Plane.add("Wall", { scale: 64, color: 0x0000ff })
    yield* Sign.add("Weapon", { scale: 32, color: 0xff0000 })
  })
}) {}
class Booth extends Node.Service<Booth>()("Booth", {
  make: Effect.fnUntraced(function*() {
    const match = yield* Session.add("Tile", TileGame)
    yield* Sign.add("Score", { scale: 8, color: 0x00ff00 })
    yield* Node.follow(Tile, World, { in: match })
  })
}) {}

it.live("a page draws a match that has layers, and a layer of its own beside them", () => Effect.gen(function*() {
  const { draw, at } = yield* painted({}, Browser.surface(Booth, { size }))
  // Layers follow the order of the nodes, and what is in none lies below them all.
  expect(draw()).toHaveLength(3)
  expect([at(4, 4), at(20, 20), at(32, 32)]).toEqual([blue, red, red])
}).pipe(Effect.scoped, Effect.provide(services)))

const nested = /The layer (hud|menu) is in a group or in another layer/
/** The types of a paint offer no camera and no layer, which are nodes. This is what the renderer says to a program that has no types. */
it.live.each([
  { name: "a layer in a group", paint: (h: Three.Draw) => h.group("all", h.layer("hud")), message: nested },
  { name: "a layer in another one", paint: (h: Three.Draw) => h.layer("menu", h.layer("hud")), message: nested },
  { name: "two cameras in one picture", paint: (h: Three.Draw) => [h.camera("a"), h.camera("b")], message: /Expected one camera per layer/ },
  { name: "two shapes of one name", paint: (h: Three.Draw) => [h.box("crate"), h.sphere("crate")], message: /Duplicate render key crate/ }
])("refuses $name", ({ paint, message }) => Effect.gen(function*() {
  class Street extends Node.Service<Street>()("Street", { make: () => Three.paint(h => paint(h as unknown as Three.Draw)) }) {}
  const handle = yield* Browser.attach(Browser.surface(Street, { size }), yield* stage).pipe(Effect.provide(Three.layer))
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
  class Posts extends Node.Service<Posts>()("Posts", {
    make: Effect.fnUntraced(function*() {
      const post = yield* Node.load(lamp)
      yield* Three.paint(Effect.fnUntraced(function*(h) {
        const model = yield* post
        return h.group("stage", ...model ? Object.entries(copies).map(([key, props]) => h.model(key, model, props)) : [])
      }))
      return { ready: Effect.map(post, one => one !== undefined) }
    })
  }) {}
  const { layer } = Three.configure({ beforeRender: next => { scene = next } })
  const view = Browser.surface(Posts, { size, until: posts => posts.ready })
  const handle = yield* Effect.provide(Browser.attach(view, yield* stage), layer)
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

/** A lamp of every kind that casts a shadow, over a floor that they shine on. */
const lantern = model({
  ...triangle, extensionsUsed: ["KHR_lights_punctual"],
  extensions: { KHR_lights_punctual: { lights: [{ type: "spot", spot: {} }, { type: "directional" }, { type: "point" }] } },
  scenes: [{ nodes: [0, 1, 2, 3] }], nodes: [{ mesh: 0 }, lit("Spot", 0), lit("Sun", 1), lit("Bulb", 2)]
})

it.live("a glTF model takes the shadow maps of its lights with it", () => Effect.gen(function*() {
  let shown = false, device: T.WebGLRenderer | undefined
  class Stand extends Node.Service<Stand>()("Stand", {
    make: Effect.fnUntraced(function*() {
      const lamp = yield* Node.load(lantern)
      yield* Eye.add("Eye")
      yield* Draw3D.Plane.add("Wall", { position: [0, 0, -5], scale: 64, lit: true })
      yield* Three.paint(Effect.fnUntraced(function*(h) {
        const model = yield* lamp
        return shown && model ? h.model("lamp", model, { castShadow: true }) : null
      }))
      return { ready: Effect.map(lamp, one => one !== undefined) }
    })
  }) {}
  const { layer } = Three.configure({
    beforeRender: (scene, _, renderer) => {
      device = renderer
      scene.traverse(it => { if (it instanceof T.Light) it.castShadow = true })
    }
  })
  const handle = yield* Effect.provide(Browser.attach(Browser.surface(Stand, { size, until: it => it.ready }), yield* stage), layer)
  yield* presentUntil(handle, () => device !== undefined)
  const textures = (show: boolean) => {
    shown = show
    present(handle)
    return device!.info.memory.textures
  }
  // The first time also makes what the renderer keeps for good.
  const first = textures(true), empty = textures(false)
  expect(first).toBeGreaterThan(empty)
  for (let i = 0; i < 5; i++) expect([textures(true), textures(false)]).toEqual([first, empty])
}).pipe(Effect.scoped, Effect.provide(services)))

const ground = { position: [0, 0, -0.5], scale: [400, 400, 1], lit: true, receiveShadow: true } as const
const crate = { scale: 4, lit: true, castShadow: true } as const
/** How bright a pixel is. A shadow is near 0, because no scene here has light from everywhere. */
const bright = ([r = 0]: readonly number[]) => r > 60

it.live("a sun shines the same way from any node, and its shadows go where the node is", () => Effect.gen(function*() {
  let x = 0, sun: T.DirectionalLight | undefined
  /** It moves and turns the sun, which lies along the ground to the right of what it lights. */
  class Day extends Node.Service<Day>()("Day", {
    make: Effect.fnUntraced(function*() {
      yield* Node3D.bind(Effect.sync(() => ({ x, y: 0, z: 0, rotation: Quat.fromAxisAngle(Vec3.unitZ, x) })))
      yield* Draw3D.DirectionalLight.add("Sun", { from: [1, 0, 1], intensity: 3, shadow: { reach: 8 } })
    })
  }) {}
  class Yard extends Node.Service<Yard>()("Yard", {
    make: Effect.fnUntraced(function*() {
      yield* Eye.add("Eye")
      yield* Day.add("Day")
      yield* Draw3D.Box.add("Ground", ground)
      yield* Draw3D.Box.add("Near", { ...crate, position: [0, 0, 2] })
      yield* Draw3D.Box.add("Far", { ...crate, position: [20, 0, 2] })
    })
  }) {}
  const { draw, at } = yield* painted({}, Browser.surface(Yard, { size }))
  const frame = (to: number) => {
    x = to
    const [scene] = draw()
    scene!.traverse(it => { if (it instanceof T.DirectionalLight) sun = it })
    const way = new T.Vector3().setFromMatrixPosition(sun!.matrixWorld).sub(new T.Vector3().setFromMatrixPosition(sun!.target.matrixWorld)).normalize()
    way.toArray().forEach((n, i) => expect(n).toBeCloseTo([Math.SQRT1_2, 0, Math.SQRT1_2][i]!, 6))
    // The middle of the map is within half a pixel of the node, which is 0.008 here.
    new T.Vector3().setFromMatrixPosition(sun!.target.matrixWorld).toArray().forEach((n, i) => expect(Math.abs(n - [to, 0, 0][i]!)).toBeLessThan(0.02))
    // Two units to the left of each crate, which is where its shadow falls.
    return [at(28, 32), at(48, 32)].map(bright)
  }
  expect(frame(0)).toEqual([false, true])
  expect(frame(20)).toEqual([true, false])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("a spot light shines along its node or at a point, and as far as it reaches", () => Effect.gen(function*() {
  let turn = 0, lookAt: Three.Vec3 = [16, 0, 0], reach = 60
  class Hand extends Node.Service<Hand>()("Hand", {
    make: Effect.fnUntraced(function*() {
      yield* Node3D.bind(Effect.sync(() => ({ x: 0, y: 0, z: 20, rotation: Quat.fromAxisAngle(Vec3.unitY, turn) })))
      yield* Draw3D.SpotLight.add("Torch", { reach: Effect.sync(() => reach), angle: 0.3, intensity: 3000, shadow: {} })
    })
  }) {}
  class Cellar extends Node.Service<Cellar>()("Cellar", {
    make: Effect.fnUntraced(function*() {
      yield* Eye.add("Eye")
      yield* Hand.add("Hand")
      yield* Draw3D.SpotLight.add("Lamp", { position: [0, -20, 20], lookAt: Effect.sync(() => lookAt), reach: 60, angle: 0.2, intensity: 3000 })
      yield* Draw3D.Box.add("Ground", ground)
      yield* Draw3D.Box.add("Crate", { ...crate, position: [0, 0, 6], scale: 2 })
    })
  }) {}
  const { draw, at } = yield* painted({}, Browser.surface(Cellar, { size }))
  const lit = () => {
    draw()
    // Beside the crate where its shadow does not fall, to the left, and to the right.
    return [at(35, 32), at(12, 32), at(48, 32)].map(bright)
  }
  expect(lit()).toEqual([true, false, true])
  turn = Math.PI / 4
  lookAt = [0, -20, 0]
  expect(lit()).toEqual([false, true, false])
  reach = 19
  expect(lit()).toEqual([false, false, false])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live.each([
  { name: "sun", light: (h: Three.Painting, intensity: number, shadow: Three.Shadow | undefined) =>
    h.directionalLight("lamp", { from: [1, 0, 1], intensity: intensity * 3, shadow: shadow && { reach: 20, ...shadow } }) },
  { name: "spot light", light: (h: Three.Painting, intensity: number, shadow: Three.Shadow | undefined) =>
    h.spotLight("lamp", { position: [20, 0, 20], lookAt: [0, 0, 0], reach: 80, intensity: intensity * 5000, shadow }) },
  { name: "point light", light: (h: Three.Painting, intensity: number, shadow: Three.Shadow | undefined) =>
    h.pointLight("lamp", { position: [20, 0, 20], reach: 80, intensity: intensity * 5000, shadow }) }
])("a $name draws no new map while it is off, and gives it back without a shadow", ({ light }) => Effect.gen(function*() {
  let intensity = 0, shadow: Three.Shadow | undefined = {}, device: T.WebGLRenderer | undefined
  class Shed extends Node.Service<Shed>()("Shed", {
    make: Effect.fnUntraced(function*() {
      yield* Eye.add("Eye")
      yield* Three.paint(h => [light(h, intensity, shadow), h.box("ground", ground), h.box("crate", { ...crate, position: [0, 0, 2] })])
    })
  }) {}
  const { draw, at } = yield* painted({}, Browser.surface(Shed, { size }), renderer => { device = renderer })
  const see = () => {
    const lamp = draw()[0]!.getObjectByName("lamp") as T.DirectionalLight
    return { map: lamp.shadow.map, dark: !bright(at(28, 32)), size: lamp.shadow.mapSize.x, draws: device!.info.render.calls, programs: device!.info.programs!.length }
  }
  const off = see()
  expect(off.dark).toBe(true)
  intensity = 1
  const on = see(), { map, size: usual } = on
  expect(map).not.toBeNull()
  expect(on.draws).toBeGreaterThan(off.draws)
  // Switching it on compiles nothing.
  expect(on.programs).toBe(off.programs)
  // A size that nobody asked for halves where the edge would be grain, and the map stays from frame to frame.
  shadow = { softness: 4 }
  const soft = see()
  expect(soft.size).toBeLessThan(usual)
  expect(see().map).toBe(soft.map)
  shadow = undefined
  expect(see()).toMatchObject({ map: null, dark: false })
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("the shadow of a ball begins at its foot, and a plane that faces the light has one", () => Effect.gen(function*() {
  class Table extends Node.Service<Table>()("Table", {
    make: Effect.fnUntraced(function*() {
      yield* Eye.add("Eye")
      yield* Three.paint(h => [
        // The pixels of so wide a map are large, and so is what holds a surface out of its own shadow.
        h.directionalLight("sun", { from: [1, 0, 1], intensity: 3, shadow: { reach: 200 } }),
        h.box("ground", ground),
        h.sphere("ball", { position: [0, 0, 8], scale: 16, lit: true, castShadow: true }),
        h.plane("sheet", { position: [0, 20, 4], scale: 6, lit: true, castShadow: true })
      ])
    })
  }) {}
  const { draw, at } = yield* painted({}, Browser.surface(Table, { size }))
  // Look through the ball, which hides its foot.
  const ball = draw()[0]!.getObjectByName("ball") as T.Mesh<T.BufferGeometry, T.Material>
  Object.assign(ball.material, { colorWrite: false, depthWrite: false })
  draw()
  expect([at(29, 32), at(32, 32), at(28, 52), at(50, 32)].map(bright)).toEqual([false, false, false, true])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("a surface does not darken itself without normals, from behind, or in a map with large pixels", () => Effect.gen(function*() {
  const hills = new T.PlaneGeometry(24, 24, 24, 24), spots = hills.getAttribute("position")
  for (let i = 0; i < spots.count; i++) spots.setZ(i, Math.sin(spots.getX(i)) / 4)
  hills.deleteAttribute("normal")
  const rough = new T.MeshStandardMaterial({ flatShading: true }), leaf = new T.MeshStandardMaterial({ side: T.DoubleSide })
  const sheet = new T.PlaneGeometry(16, 16)
  yield* Effect.addFinalizer(() => Effect.sync(() => { for (const own of [hills, sheet, rough, leaf]) own.dispose() }))
  let shadow: Three.Shadow | undefined
  class Garden extends Node.Service<Garden>()("Garden", {
    make: Effect.fnUntraced(function*() {
      yield* Eye.add("Eye")
      yield* Three.paint(h => [
        h.directionalLight("sun", { from: [1, 0, 1], intensity: 1, shadow: shadow && { reach: 100, ...shadow } }),
        h.spotLight("spot", { position: [0, 0, 30], reach: 100, angle: 1, intensity: 900, shadow }),
        h.pointLight("bulb", { position: [0, 0, 30], reach: 100, intensity: 900, shadow }),
        h.mesh("hills", hills, rough, { position: [-16, 0, 0], castShadow: true, receiveShadow: true }),
        // It turns its back to the lights, and leans.
        h.mesh("leaf", sheet, leaf, { position: [16, 0, 0], rotation: [0, Math.PI + 0.5, 0], castShadow: true, receiveShadow: true })
      ])
    })
  }) {}
  const { draw, at } = yield* painted({}, Browser.surface(Garden, { size }))
  const see = () => {
    draw()
    return Array.from({ length: 48 }, (_, x) => x + 5).filter(x => x < 28 || x > 43).flatMap(x => [27, 32, 37].map(y => at(x, y)[0]!))
  }
  const bare = see()
  expect(Math.min(...bare)).toBeGreaterThan(20)
  shadow = {}
  see().forEach((red, i) => expect(Math.abs(red - bare[i]!)).toBeLessThan(3))
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("a light that the game adds to the scene draws its map as three does", () => Effect.gen(function*() {
  class Table extends Node.Service<Table>()("Table", {
    make: Effect.fnUntraced(function*() {
      yield* Eye.add("Eye")
      yield* Three.paint(h => [
        h.spotLight("lamp", { position: [200, 0, 10], reach: 20, intensity: 1, shadow: {} }),
        h.sphere("ball", { scale: 40, lit: true, castShadow: true, receiveShadow: true })
      ])
    })
  }) {}
  const { draw, at } = yield* painted({}, Browser.surface(Table, { size }))
  const own = new T.DirectionalLight(0xffffff, 1)
  yield* Effect.addFinalizer(() => Effect.sync(() => own.dispose()))
  own.position.set(40, 0, 60)
  Object.assign(own.shadow.camera, { left: -30, right: 30, top: 30, bottom: -30 })
  draw()[0]!.add(own)
  const see = () => {
    draw()
    return Array.from({ length: 28 }, (_, i) => at(18 + i, 32)[0]!)
  }
  const bare = see()
  own.castShadow = true
  // With both sides in the map and no bias, the ball would have stripes.
  see().forEach((red, i) => expect(Math.abs(red - bare[i]!)).toBeLessThan(3))
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("a floor straight below a light does not darken itself by what is lost to rounding", () => Effect.gen(function*() {
  let shadow: Three.Shadow | undefined
  class Hall extends Node.Service<Hall>()("Hall", {
    make: Effect.fnUntraced(function*() {
      yield* Eye.add("Eye")
      // Turned together, so that the numbers are not even.
      yield* Three.paint(h => h.group("hall", { rotation: [0.4, 0.3, 0] },
        h.spotLight("lamp", { position: [0, 0, 30], reach: 100, angle: 0.8, intensity: 500, shadow }),
        h.plane("floor", { scale: 64, lit: true, castShadow: true, receiveShadow: true })))
    })
  }) {}
  const { draw, at } = yield* painted({}, Browser.surface(Hall, { size }))
  const see = () => {
    draw()
    return Array.from({ length: 400 }, (_, i) => at(12 + i % 20 * 2, 12 + Math.floor(i / 20) * 2)[0]!)
  }
  const bare = see()
  shadow = {}
  see().forEach((red, i) => expect(Math.abs(red - bare[i]!)).toBeLessThan(3))
}).pipe(Effect.scoped, Effect.provide(services)))
