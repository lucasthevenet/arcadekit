/** What `@arcadekit/gpu` says when something goes wrong, on a real WebGPU device. */
import { expect, it, vi } from "@effect/vitest"
import { Cause, Effect, Exit } from "effect"
import { Browser } from "arcadekit/browser"
import { Gpu } from "@arcadekit/gpu"
import { present, presentUntil, services, stage } from "../../../arcadekit/test/surfaces.ts"
import {
  above, below, bitmap, blue, devices, facing, fault, green, painted, play,
  red, refused, room, screen, Shot, usage, yard, field, fieldPicture, crowd, calm
} from "./gpu-pictures.ts"
import { guard } from "../../../arcadekit/test/browser/guard.ts"

guard()

// ---- What goes wrong

it.live("Gpu says which thing or paint the browser refuses, why, and where it stands", () => Effect.gen(function*() {
  const room = Gpu.given({ camera: Gpu.eye(), sun: Gpu.eye({ size: [8, 8] }), dots: Gpu.list({ at: "vec3f", heat: "f32" }) })
  const good = Gpu.thing({ shape: Gpu.box(), color: () => Gpu.wgsl`vec3f(1.)` })
  const picture = (thing: Gpu.Thing, show: Gpu.Image = room.camera) => Gpu.picture({ given: room, sees: { camera: [good, thing], sun: [] }, show })
  let where = ""
  const thing = Gpu.thing({
    each: room.dots, shape: Gpu.box(),
    color: ({ each }) => {
      where = below(3)
      return Gpu.wgsl`
        let heat = ${each.heat};
        return vec3f(heat) * nothing;`
    }
  })
  const message = yield* refused(picture(thing))
  expect(message).toContain('Thing 2 that "camera" sees, for each of "dots",')
  expect(message).toContain("unresolved value 'nothing'")
  expect(message).toMatch(/gpu-errors\.test\.ts/)
  expect(message).toContain(where)
  // In the corner, and in a function of another piece.
  const wrong = () => {
    where = below(1)
    return Gpu.wgsl`fn wrong(p: vec3f) -> vec3f { return p * vec2f(1.); }`
  }
  const bent = yield* refused(picture(Gpu.thing({
    each: room.dots, shape: Gpu.box(), moves: 1, corner: ({ mesh }) => Gpu.wgsl`${wrong()}(${mesh.position})`, color: () => Gpu.wgsl`vec3f(1.)`
  })))
  expect(bent).toContain(where)
  const paint = Gpu.paint({
    name: "lens",
    color: ({ uv }) => {
      where = below(1)
      return Gpu.wgsl`${room.camera}(${uv}).rgb`
    }
  })
  const says = yield* refused(picture(good, paint))
  expect(says).toContain('The paint "lens"')
  expect(says).toContain(where)
}))

it.live("Gpu tells apart eyes that are seen from eyes that shine", () => Effect.gen(function*() {
  const room = Gpu.given({ camera: Gpu.eye(), sun: Gpu.eye({ size: [8, 8] }) })
  const reads = (eye: Gpu.Eye) => Gpu.thing({ shape: Gpu.box(), color: ({ uv }) => Gpu.wgsl`${eye}(${uv}).rgb` })
  const lit = Gpu.thing({ shape: Gpu.box(), color: ({ at, normal }) => Gpu.wgsl`vec3f(${room.sun.lit}(${at}, ${normal}))` })
  const both = yield* refused(Gpu.picture({ given: room, sees: { camera: [lit, reads(room.sun)], sun: [] }, show: room.camera }))
  expect(both).toContain('"sun"')
  expect(both).toContain("Declare two eyes")
  const circle = yield* refused(Gpu.picture({ given: room, sees: { camera: [reads(room.sun)], sun: [reads(room.camera)] }, show: room.camera }))
  expect(circle).toMatch(/"camera" and "sun" read each other's image.*Declare two eyes/)
}))

it.live("Gpu fails to load without WebGPU", () => Effect.gen(function*() {
  const picture = Gpu.picture({ given: yard, sees: { camera: [], sun: [] }, show: yard.camera })
  const gpu = vi.spyOn(navigator, "gpu", "get").mockReturnValue(undefined as never)
  expect(yield* refused(picture)).toBe("This browser has no WebGPU")
  gpu.mockRestore()
  const request = vi.spyOn(GPU.prototype, "requestAdapter").mockResolvedValue(null)
  expect(yield* refused(picture)).toBe("This browser has no graphics card for WebGPU")
  request.mockRestore()
  // Trying again works.
  yield* Effect.scoped(Gpu.load(picture))
}))

it.live("Gpu refuses only rows with meshes of their own on a card without `indirect-first-instance`", () => Effect.gen(function*() {
  vi.spyOn(GPUAdapter.prototype, "features", "get").mockReturnValue(new Set() as never)
  const land = Gpu.given({ camera: Gpu.eye(), tiles: Gpu.list({ at: "vec3f", form: Gpu.mesh({ position: "vec3f" }) }) })
  const tile = Gpu.thing({ each: land.tiles, shape: "form", color: () => Gpu.wgsl`vec3f(1.)` })
  const message = yield* refused(Gpu.picture({ given: land, sees: { camera: [tile] }, show: land.camera }))
  expect(message).toContain('Thing 1 that "camera" sees, for each of "tiles",')
  expect(message).toContain("indirect-first-instance")
  // Rows that share a mesh are all there.
  const opened = devices(), game = yield* play(fieldPicture)
  const shot = yield* game.ready({ ...calm, camera: above(4), dots: [{ at: [-1, 0, 0], color: red }, { at: [1, 0, 0], color: blue }] })
  expect([1 / 3, 2 / 3].map(x => shot.hex(x, 0.5))).toEqual(["ff0000", "0000ff"])
  expect(opened.map(({ features }) => features.has("indirect-first-instance"))).toEqual([false])
  expect(game.errors).toEqual([])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu ends the page with the reason when it cannot replace a lost device", () => Effect.gen(function*() {
  const opened = devices(), game = yield* play(fieldPicture)
  yield* game.ready({ ...calm, dots: crowd(1) })
  vi.spyOn(GPU.prototype, "requestAdapter").mockResolvedValue(null)
  opened[0]!.destroy()
  yield* Effect.promise(() => opened[0]!.lost)
  // The game goes on until it is known that there is no other one.
  game.draw({ ...calm, dots: crowd(1) })
  yield* Effect.sleep("20 millis")
  expect(fault(() => game.draw({ ...calm, dots: crowd(1) }))).toContain("This browser has no graphics card for WebGPU")
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu refuses a picture of another renderer, or one whose scope has closed", () => Effect.gen(function*() {
  const one = Gpu.configure({ pixelRatio: 1 }), other = Gpu.configure({ pixelRatio: 1 })
  const show = (loaded: Gpu.Loaded<typeof field>, options = {}) => Effect.gen(function*() {
    const handle = yield* Browser.attach(Browser.surface(room(Gpu.show(loaded, { ...calm, dots: null })), { size: screen, ...options }), yield* stage)
    yield* presentUntil(handle, () => false)
  }).pipe(Effect.provide(one.layer), Effect.scoped, Effect.exit, Effect.map(exit => Exit.isFailure(exit) ? Cause.pretty(exit.cause) : "It goes on"))
  const ours = yield* one.load(fieldPicture)
  expect(yield* show(yield* other.load(fieldPicture))).toContain("loaded in a scope that has closed, or by another renderer")
  expect(yield* show(yield* Effect.scoped(one.load(fieldPicture)))).toContain("loaded in a scope that has closed, or by another renderer")
  expect(yield* show(ours, { crossfadeMs: 100 })).toContain("Crossfades")
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu names the list that has outgrown the card", () => Effect.gen(function*() {
  const wall = Gpu.given({ camera: Gpu.eye(), heat: "f32", cards: Gpu.list({ at: "vec3f", skin: Gpu.image({ size: [1, 1] }) }) })
  const card = Gpu.thing({ each: wall.cards, shape: Gpu.square(), color: ({ each, uv }) => Gpu.wgsl`${each.skin}(${uv}).rgb * ${wall.heat}` })
  const game = yield* play(Gpu.picture({ given: wall, sees: { camera: [card] }, show: wall.camera })), base = { camera: facing(), heat: 1 }
  yield* game.ready({ ...base, cards: [] })
  const many = Array.from({ length: 257 }, (_, id) => ({ id, at: [0, 0, 0] as const, skin: bitmap(1, 1, () => id) }))
  expect(fault(() => game.show({ ...base, cards: many }))).toMatch(/"skin" of "cards" has 257 different ones, .* takes 256/)
  // As if this card took no more than a million bytes for one list.
  vi.spyOn(GPUSupportedLimits.prototype, "maxBufferSize", "get").mockReturnValue(1e6)
  const crowded = yield* play(fieldPicture), rows = (count: number) => ({ ...calm, dots: crowd(count) })
  yield* crowded.ready(rows(20_000))
  expect(fault(() => crowded.show(rows(40_000)))).toContain('The list "dots" needs 1.2 MB, and this graphics card has 1 MB for one list')
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu says what is wrong with what a picture is shown with", () => Effect.gen(function*() {
  const wrong = [{ at: undefined as never, color: red }], right = { ...calm, camera: above(4) }
  const twins = [{ id: 1, at: [0, 0, 0], color: red }, { id: 1, at: [1, 0, 0], color: red }] as const
  for (const [data, says] of [
    [{ ...right, dots: wrong }, 'Row 0 of the list "dots": "at" is missing'],
    [{ ...right, dots: [{ at: [0, 0, 0], color: "red" as never }] }, "is no color"],
    [{ ...right, dots: twins }, 'Two things of the list "dots" have the id 1'],
    [{ ...right, night: undefined as never, dots: [] }, '"night" is missing']
  ] as const) {
    const game = yield* play(fieldPicture)
    yield* game.ready({ ...right, dots: [] })
    expect(fault(() => game.show(data))).toContain(says)
  }
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu drops a picture that was broken off half way, and other canvases go on", () => Effect.gen(function*() {
  const wall = Gpu.given({ camera: Gpu.eye({ edges: "hard" }), poster: Gpu.image() }), errors: string[] = []
  const box = Gpu.thing({ shape: Gpu.box(), color: ({ mesh }) => Gpu.wgsl`${wall.poster}(${mesh.uv}).rgb` })
  const renderer = Gpu.configure({ pixelRatio: 1, onError: error => { errors.push(error.message) } })
  const loaded = yield* renderer.load(Gpu.picture({ given: wall, sees: { camera: [box] }, show: wall.camera }))
  const panel = (view: () => { readonly tint: number; readonly breaks?: true }) => Effect.gen(function*() {
    const poster = Effect.sync(() => bitmap(8, 8, () => view().tint))
    const Page = room(Effect.gen(function*() {
      yield* Gpu.show(loaded, { camera: facing(), poster })
      yield* Gpu.show(loaded, { camera: facing(), poster: Effect.map(poster, poster => view().breaks ? undefined as never : poster) })
    }))
    const element = yield* stage, handle = yield* Browser.attach(Browser.surface(Page, { size: screen }), element)
    yield* presentUntil(handle, () => painted(element.querySelector("canvas")) > 0)
    return () => {
      present(handle)
      return Shot.of(element.querySelector("canvas")!).hex(0.5, 0.5)
    }
  }).pipe(Effect.provide(renderer.layer))
  const other = yield* panel(() => ({ tint: green }))
  yield* Effect.scoped(Effect.gen(function*() {
    let breaks = false
    const broken = yield* panel(() => ({ tint: red, ...breaks && { breaks } }))
    expect(broken()).toBe("ff0000")
    breaks = true
    expect(fault(broken)).toContain('"poster" is missing')
  }))
  expect(other()).toBe("00ff00")
  yield* Effect.sleep("50 millis")
  expect(errors).toEqual([])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu reports what the card refuses while the game goes on", () => Effect.gen(function*() {
  const opened = devices(), game = yield* play(fieldPicture), data = { ...calm, camera: above(4), dots: [{ at: [0, 0, 0], color: red }] } as const
  yield* game.ready(data)
  opened[0]!.createBuffer({ size: 7, usage: usage.read | usage.uniform })
  yield* Effect.promise(() => vi.waitFor(() => { expect(game.errors.length).toBe(1) }))
  opened[0]!.dispatchEvent(new GPUUncapturedErrorEvent("uncapturederror", { error: new GPUOutOfMemoryError("The card is full") }))
  expect(game.errors[1]).toContain("The card is full")
  expect(game.show({ ...data, dots: [{ at: [0, 0, 0], color: blue }] }).hex(0.5, 0.5)).toBe("0000ff")
}).pipe(Effect.scoped, Effect.provide(services)))
