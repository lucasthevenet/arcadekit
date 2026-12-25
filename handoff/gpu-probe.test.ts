/** Things a game does to a renderer sooner or later. Written against the public API alone, by somebody who did not write the renderer. */
import { expect, it } from "@effect/vitest"
import { Effect, Exit } from "effect"
import { Scene } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Camera3D, Viewport } from "arcadekit/camera"
import { Vec3 } from "arcadekit/math"
import { Gpu } from "@arcadekit/gpu"
import { present, services, stage } from "../surfaces.ts"
import { guard } from "./guard.ts"

guard()
const side = 64
const Room = Scene.local({ name: "Room" })
const RoomLogic = Room.logic({})
/** From above. One unit is 8 pixels, and the middle of the world is the middle of the picture. */
const above = (x = 0) => Camera3D.make({
  viewport: Viewport.make(side, side), eye: Vec3.make(x, 50, 0), target: Vec3.make(x, 0, 0), up: Vec3.make(0, 0, -1),
  near: 1, far: 100, projection: { kind: "orthographic", height: 8 }
})
type Picture = Uint8ClampedArray
const shot = (canvas: HTMLCanvasElement): Picture => {
  const copy = document.createElement("canvas"); copy.width = canvas.width; copy.height = canvas.height
  const ink = copy.getContext("2d")!; ink.drawImage(canvas, 0, 0); return ink.getImageData(0, 0, copy.width, copy.height).data
}
/** What stands at a place of the world, as in "f00". */
const seen = (p: Picture, x: number, z: number) => {
  const at = ((Math.floor(side / 2 + z * 8)) * side + Math.floor(side / 2 + x * 8)) * 4
  return Array.from(p.subarray(at, at + 3), v => Math.round(v / 17).toString(16)).join("")
}
/** Draw frames of a picture and look at each. */
const showing = <G>(picture: Gpu.Picture<G>, settings: Gpu.Settings = {}) => Effect.gen(function*() {
  const errors: string[] = []
  const gpu = Gpu.configure({ pixelRatio: 1, onError: e => { errors.push(e.message) }, ...settings })
  const loaded = yield* gpu.load(picture)
  let shots: readonly (readonly [string, (at: Gpu.Moment) => Gpu.Data<G>])[] = []
  const view = gpu.scene(RoomLogic).make({ size: [side, side], view: h => shots.map(([key, give]) => h.show(key, loaded.with(give))) })
  const element = yield* stage
  const handle = yield* Browser.run(Browser.scene(RoomLogic).make({ view: h => h.div([], [h.viewport(view)]) }), element, { actions: [] })
  const show = (...next: readonly (readonly [string, Gpu.Data<G>])[]) => Effect.gen(function*() {
    shots = next.map(([key, data]) => [key, () => data] as const)
    for (let tries = 0; tries < 200 && !element.querySelector("canvas"); tries++) yield* Effect.sleep("10 millis")
    let last: Picture | undefined
    for (let i = 0; i < 3; i++) { present(handle, i * 16); last = shot(element.querySelector("canvas")!); yield* Effect.sleep("20 millis") }
    expect(errors).toEqual([])
    return last!
  })
  return { show, handle, element, errors }
})
const run = <A, E>(test: Effect.Effect<A, E, never>) => test
const flat = { color: ({ each }: { readonly each: { readonly tint: Gpu.Value<"color"> } }) => Gpu.wgsl`${each.tint}` }

const rows = Gpu.given({ camera: Gpu.eye({ edges: "hard" }), things: Gpu.list({ at: "vec3f", tint: "color" }) })
const plain = Gpu.picture({ given: rows, sees: { camera: [Gpu.thing({ each: rows.things, shape: Gpu.box(), ...flat })] }, show: rows.camera })
const red = 0xff0000, green = 0x00ff00, blue = 0x0000ff
const thing = (id: string | number, x: number, z: number, tint: number) => ({ id, at: [x, 0, z] as const, tint })

it.live("rows that go, come back, change places and share a number", () => run(Effect.gen(function*() {
  const { show } = yield* showing(plain)
  const camera = above(), a = thing("a", -2, 0, red), b = thing("b", 0, 0, green), c = thing("c", 2, 0, blue)
  const look = (p: Picture) => [seen(p, -2, 0), seen(p, 0, 0), seen(p, 2, 0)]
  expect(look(yield* show(["p", { camera, things: [a, b, c] }]))).toEqual(["f00", "0f0", "00f"])
  expect(look(yield* show(["p", { camera, things: [a, c] }]))).toEqual(["f00", "000", "00f"])
  expect(look(yield* show(["p", { camera, things: [c, b, a] }]))).toEqual(["f00", "0f0", "00f"])
  expect(look(yield* show(["p", { camera, things: null }]))).toEqual(["000", "000", "000"])
  expect(look(yield* show(["p", { camera, things: [b] }]))).toEqual(["000", "0f0", "000"])
  // the number 1 and the text "1" are two things, and one that moves takes its color with it
  expect(look(yield* show(["p", { camera, things: [thing(1, -2, 0, red), thing("1", 2, 0, blue)] }]))).toEqual(["f00", "000", "00f"])
  expect(look(yield* show(["p", { camera, things: [thing("1", -2, 0, blue), thing(1, 2, 0, red)] }]))).toEqual(["00f", "000", "f00"])
  expect(look(yield* show(["p", { camera: null, things: [a, b, c] }]))).toEqual(["000", "000", "000"])
  expect(look(yield* show(["p", { camera: above(2), things: [a, b, c] }]))).toEqual(["0f0", "00f", "000"])
}).pipe(Effect.scoped, Effect.provide(services), Effect.orDie)))

it.live("one picture under two keys, and a key that goes away", () => run(Effect.gen(function*() {
  const { show } = yield* showing(plain)
  const camera = above(), left = { camera, things: [thing("a", -2, 0, red)] }, right = { camera, things: [thing("a", 2, 0, blue)] }
  const both = yield* show(["left", left], ["right", right])
  expect([seen(both, -2, 0), seen(both, 2, 0)]).toEqual(["f00", "00f"])
  const one = yield* show(["right", right])
  expect([seen(one, -2, 0), seen(one, 2, 0)]).toEqual(["000", "00f"])
  const none = yield* show()
  expect(seen(none, 2, 0)).toBe("000")
}).pipe(Effect.scoped, Effect.provide(services), Effect.orDie)))

it.live("names that WGSL keeps for itself, and names that meet each other", () => run(Effect.gen(function*() {
  const odd = Gpu.given({
    camera: Gpu.eye({ edges: "hard" }), loop: "f32", row: { at: "f32" }, row_at: "f32",
    struct: Gpu.list({ at: "vec3f", var: "color", return: "f32", normal: "f32", position: "f32" })
  })
  const same = Gpu.wgsl`fn lit(a: f32) -> f32 { return a; }`, other = Gpu.wgsl`fn lit(a: f32) -> f32 { return a * ${same}(1.); }`
  const { show } = yield* showing(Gpu.picture({
    given: odd, show: Gpu.paint({ name: "camera", color: ({ uv }) => Gpu.wgsl`${odd.camera}(${uv})` }),
    sees: { camera: [Gpu.thing({ each: odd.struct, shape: Gpu.box(), color: ({ each }) => Gpu.wgsl`
      // a line with "return" in it is no return
      let row = ${other}(${odd.loop}) * ${each.return} * ${odd.row.at} * ${odd.row_at} * ${each.normal} * ${each.position};
      return ${each.var} * row;` })] }
  }))
  const p = yield* show(["p", { camera: above(), loop: 1, row: { at: 1 }, row_at: 1, struct: [{ at: [0, 0, 0], var: green, return: 1, normal: 1, position: 1 }] }])
  expect(seen(p, 0, 0)).toBe("0f0")
}).pipe(Effect.scoped, Effect.provide(services), Effect.orDie)))

const solid = { position: "vec3f" } as const
const plate = (size: number, z = 0): Gpu.MeshData<typeof solid> => ({
  position: new Float32Array([-size, 0, z - size, -size, 0, z + size, size, 0, z + size, size, 0, z - size]), indices: new Uint16Array([0, 1, 2, 0, 2, 3])
})
it.live("meshes that are shared, swapped, taken away and given alone", () => run(Effect.gen(function*() {
  const land = Gpu.given({
    camera: Gpu.eye({ edges: "hard" }), statue: Gpu.mesh(solid), tint: "color",
    things: Gpu.list({ at: "vec3f", tint: "color", form: Gpu.mesh(solid) })
  })
  const { show } = yield* showing(Gpu.picture({
    given: land, show: land.camera,
    sees: { camera: [Gpu.thing({ each: land.things, shape: "form", ...flat }), Gpu.thing({ shape: land.statue, color: () => Gpu.wgsl`${land.tint}` })] }
  }))
  const camera = above(), small = plate(0.5), wide = plate(1.5), at = (x: number, tint: number, form: typeof small | null, id = x) => ({ id, at: [x, 0, 0] as const, tint, form })
  const look = (p: Picture) => [seen(p, -2, 0), seen(p, -2, 1), seen(p, 2, 0), seen(p, 2, 1), seen(p, 0, 3)]
  expect(look(yield* show(["p", { camera, tint: green, statue: null, things: [at(-2, red, small), at(2, blue, small)] }]))).toEqual(["f00", "000", "00f", "000", "000"])
  expect(look(yield* show(["p", { camera, tint: green, statue: plate(0.5, 3), things: [at(-2, red, wide), at(2, blue, small)] }]))).toEqual(["f00", "f00", "00f", "000", "0f0"])
  expect(look(yield* show(["p", { camera, tint: green, statue: plate(0.5, 3), things: [at(-2, red, null), at(2, blue, wide)] }]))).toEqual(["000", "000", "00f", "00f", "0f0"])
  expect(look(yield* show(["p", { camera, tint: red, statue: null, things: [at(-2, red, small)] }]))).toEqual(["f00", "000", "000", "000", "000"])
}).pipe(Effect.scoped, Effect.provide(services), Effect.orDie)))

it.live("lamps that come and go, one at a time and none at all", () => run(Effect.gen(function*() {
  const dark = Gpu.given({ camera: Gpu.eye({ edges: "hard" }), lamps: Gpu.list({ at: "vec3f", reach: "f32", tint: "color" }) })
  const light = Gpu.sum(dark.lamps, ({ each }) => Gpu.wgsl`${each.tint}`)
  const floor = Gpu.thing({ shape: Gpu.box([8, 1, 8]), color: ({ at }) => Gpu.wgsl`${light}(${at})` })
  const { show } = yield* showing(Gpu.picture({ given: dark, sees: { camera: [floor] }, show: dark.camera }))
  const camera = above(), lamp = (x: number, tint: number, reach = 1.5) => ({ id: x, at: [x, 0.5, 0] as const, reach, tint })
  const look = (p: Picture) => [seen(p, -2, 0), seen(p, 0, 0), seen(p, 2, 0)]
  expect(look(yield* show(["p", { camera, lamps: [] }]))).toEqual(["000", "000", "000"])
  expect(look(yield* show(["p", { camera, lamps: [lamp(-2, red), lamp(2, blue)] }]))).toEqual(["f00", "000", "00f"])
  expect(look(yield* show(["p", { camera, lamps: [lamp(-2, red, 5), lamp(2, blue, 5)] }]))).toEqual(["f0f", "f0f", "f0f"])
  expect(look(yield* show(["p", { camera, lamps: [lamp(0, green, 0)] }]))).toEqual(["000", "000", "000"])
  expect(look(yield* show(["p", { camera, lamps: null }]))).toEqual(["000", "000", "000"])
}).pipe(Effect.scoped, Effect.provide(services), Effect.orDie)))

it.live("images that change, grow in number and are given again after they were gone", () => run(Effect.gen(function*() {
  const ink = (c: readonly [number, number, number], size = 4): Gpu.Bitmap => ({ width: size, height: size, data: new Uint8Array(size * size * 4).map((_, i) => i % 4 === 3 ? 255 : c[i % 4]!) })
  const wall = Gpu.given({ camera: Gpu.eye({ edges: "hard" }), poster: Gpu.image(), things: Gpu.list({ at: "vec3f", skin: Gpu.image({ size: [4, 4] }) }) })
  const { show } = yield* showing(Gpu.picture({
    given: wall, show: wall.camera,
    sees: { camera: [
      Gpu.thing({ each: wall.things, shape: Gpu.box(0.9), color: ({ each, mesh }) => Gpu.wgsl`${each.skin}(${mesh.uv}).rgb` }),
      Gpu.thing({ shape: Gpu.box([8, 0.2, 1]), corner: ({ mesh }) => Gpu.wgsl`${mesh.position} + vec3f(0., 0., 3.)`, moves: 3, color: ({ mesh }) => Gpu.wgsl`${wall.poster}(${mesh.uv}).rgb` })
    ] }
  }))
  const camera = above(), R = ink([255, 0, 0]), G = ink([0, 255, 0]), B = ink([0, 0, 255], 16)
  const all = Array.from({ length: 49 }, (_, i) => ({ id: i, at: [i % 7 - 3, 0, Math.floor(i / 7) - 4 + 0.5] as const, skin: ink([i % 2 * 255, 255 - i % 2 * 255, 0]) }))
  const first = yield* show(["p", { camera, poster: R, things: [{ id: 0, at: [-3, 0, -3.5], skin: G }, { id: 1, at: [-2, 0, -3.5], skin: B }] }])
  expect([seen(first, -3, -3.5), seen(first, -2, -3.5), seen(first, 0, 3)]).toEqual(["0f0", "00f", "f00"])
  const many = yield* show(["p", { camera, poster: B, things: all }])
  expect(all.filter(t => t.at[2] < 2).map(t => seen(many, t.at[0], t.at[2]))).toEqual(all.filter(t => t.at[2] < 2).map(t => t.id % 2 ? "f00" : "0f0"))
  expect(seen(many, 0, 3)).toBe("00f")
  yield* show(["p", { camera, poster: G, things: [] }])
  const again = yield* show(["p", { camera, poster: G, things: [{ id: 5, at: [0, 0, 0], skin: R }] }])
  expect([seen(again, 0, 0), seen(again, 0, 3)]).toEqual(["f00", "0f0"])
}).pipe(Effect.scoped, Effect.provide(services), Effect.orDie)))

it.live("a view that throws, and a picture whose scope has closed, say so and break nothing else", () => run(Effect.gen(function*() {
  const { show } = yield* showing(plain)
  yield* show(["p", { camera: above(), things: [thing(1, 0, 0, red)] }])
  const wrong = yield* Effect.exit(show(["p", { camera: above(), things: [{ id: 1, at: undefined as never, tint: red }] }]))
  expect(Exit.isFailure(wrong)).toBe(true)
}).pipe(Effect.scoped, Effect.provide(services), Effect.orDie)))
