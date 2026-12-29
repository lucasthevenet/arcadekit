/** What lets light through is painted far to near, also between things. */
import { expect, it, vi } from "@effect/vitest"
import { Effect } from "effect"
import { Gpu } from "@arcadekit/gpu"
import { services } from "../../../arcadekit/test/surfaces.ts"
import { drift, four, near as close, plain, straight, tells, told } from "./gpu-numbers.ts"
import { blue, census, facing, green, play, red, type Shot, shown, white } from "./gpu-pictures.ts"
import { guard } from "../../../arcadekit/test/browser/guard.ts"

guard()

const shop = Gpu.given({
  camera: Gpu.eye(), panes: Gpu.list({ at: "vec3f", color: "color" }), puffs: Gpu.list({ at: "vec3f", color: "color" })
})
const half = { shape: Gpu.square(), sides: "both", blend: "over" } as const
const pane = Gpu.thing({ ...half, each: shop.panes, color: ({ each }) => Gpu.wgsl`vec4f(${each.color}, .5)` })
const puff = Gpu.thing({ ...half, each: shop.puffs, color: ({ each }) => Gpu.wgsl`vec4f(${each.color}, .5)` })
const picture = (...things: readonly Gpu.Thing[]) => Gpu.picture({ given: shop, sees: { camera: things }, show: shop.camera })
const middle = (shot: Shot) => shot.at(0.5, 0.5)
const near = (a: readonly number[], b: readonly number[]) => expect(a.map((n, i) => Math.abs(n - b[i]!) < 3 || [a, b])).toEqual([true, true, true])
const [first, second, third] = [shown(0.5), shown(0.25), shown(0.125)]

for (const [name, things] of [["panes, puffs", [pane, puff]], ["puffs, panes", [puff, pane]]] as const) {
  it.live(`two lists that stand between each other, with sees: ${name}`, () => Effect.gen(function*() {
    const game = yield* play(picture(...things))
    // Red and blue are panes, and the green puff is between them.
    const data = { panes: [{ id: 1, at: [0, 0, -1], color: red }, { id: 2, at: [0, 0, 1], color: blue }], puffs: [{ id: 1, at: [0, 0, 0], color: green }] } as const
    yield* game.ready({ camera: null, ...data })
    near(middle(game.show({ camera: facing(4), ...data })), [third, second, first])
    near(middle(game.show({ camera: facing(4, -10), ...data })), [first, second, third])
    expect(game.errors).toEqual([])
  }).pipe(Effect.scoped, Effect.provide(services)))
}

// ---- Light and shade

/** Everything that stands in a hall. Each thing is a square of 1 by 1 that the eye sees in the middle. */
const hall = Gpu.given({
  camera: Gpu.eye(), tone: "f32", panes: Gpu.list({ at: "vec3f", color: "color" }), puffs: Gpu.list({ at: "vec3f", color: "color" }),
  sparks: Gpu.list({ at: "vec3f", color: "color" }), shades: Gpu.list({ at: "vec3f", color: "color" }), walls: Gpu.list({ at: "vec3f", color: "color" })
})
type Hall = Gpu.Data<typeof hall>
const square = { shape: Gpu.square(), sides: "both" } as const
const cover = ({ each }: { readonly each: { readonly color: Gpu.Value<"color"> } }) => Gpu.wgsl`vec4f(${each.color}, .5)`
const things = {
  panes: Gpu.thing({ ...square, each: hall.panes, blend: "over", color: cover }),
  puffs: Gpu.thing({ ...square, each: hall.puffs, shape: Gpu.square(2), blend: "over", color: cover }),
  sparks: Gpu.thing({ ...square, each: hall.sparks, blend: "add", color: cover }),
  shades: Gpu.thing({ ...square, each: hall.shades, blend: "multiply", color: cover }),
  walls: Gpu.thing({ ...square, each: hall.walls, color: ({ each }) => Gpu.wgsl`${each.color}` })
}
const see = (...sees: readonly (Gpu.Thing | readonly Gpu.Thing[])[]) => play(Gpu.picture({ given: hall, sees: { camera: sees }, show: hall.camera }))
const none = { camera: facing(4), tone: 1, panes: null, puffs: null, sparks: null, shades: null, walls: null } satisfies Hall
const one = (color: number, z = 0) => [{ id: 1, at: [0, 0, z], color }] as const
const back = facing(4, -10)

it.live("a spark behind glass is covered by it, and shade behind a spark leaves it alone", () => Effect.gen(function*() {
  const game = yield* see(things.sparks, things.panes), data = { ...none, panes: one(green), sparks: one(red, 1) }
  yield* game.ready({ ...data, camera: null })
  near(middle(game.show(data)), [first, first, 0])
  near(middle(game.show({ ...data, camera: back })), [second, first, 0])
  // Shade takes half of the red and all of the blue.
  const other = yield* see(things.shades, things.sparks), dark = { ...none, shades: one(white - 0xffff), sparks: one(red | blue, 1) }
  yield* other.ready({ ...dark, camera: null })
  near(middle(other.show(dark)), [first, 0, first])
  near(middle(other.show({ ...dark, shades: one(red), camera: back })), [first, 0, second])
  expect([...game.errors, ...other.errors]).toEqual([])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("at the same depth the order of `sees` decides, from every side and in every picture", () => Effect.gen(function*() {
  const game = yield* see(things.panes, things.puffs), data = { ...none, panes: one(red), puffs: one(blue) }
  yield* game.ready({ ...data, camera: null })
  for (const camera of [facing(4), back, facing(4), facing(5), back]) near(middle(game.show({ ...data, camera })), [second, 0, first])
  // Two of them beside each other, both as far away as the origin.
  for (const camera of [facing(4), back]) {
    for (const [x, y] of [[0.1, -0.1], [-0.1, 0.1]] as const) {
      near(middle(game.show({ ...data, camera, panes: [{ id: 1, at: [x, x, 0], color: red }], puffs: [{ id: 1, at: [y, y, 0], color: blue }] })), [second, 0, first])
    }
  }
  // Where it went in between leaves nothing behind.
  near(middle(game.show({ ...data, puffs: one(blue, -1) })), [first, 0, second])
  near(middle(game.show(data)), [second, 0, first])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("what stands nowhere is painted where `sees` has it, and parts what is before it from what is after", () => Effect.gen(function*() {
  const all = { ...none, panes: one(red, -1), puffs: one(blue, 1) }
  const lake = Gpu.thing({ ...square, blend: "over", color: () => Gpu.wgsl`vec4f(0., ${hall.tone}, 0., .5)` })
  const made = Gpu.rows({ name: "made", many: 1, fields: { at: "vec3f" }, make: () => Gpu.wgsl`return true;` })
  const glow = Gpu.thing({ ...square, each: made, blend: "add", color: () => Gpu.wgsl`vec4f(0., ${hall.tone}, 0., .5)` })
  for (const [sees, right] of [
    [[lake, things.puffs, things.panes], [second, third, first]],
    [[things.puffs, things.panes, lake], [third, first, second]],
    [[things.puffs, lake, things.panes], [first, second, third]],
    [[things.puffs, glow, things.panes], [first, second, second]],
    // The same, asked for in a list.
    [[things.puffs, things.panes], [second, 0, first]],
    [[things.puffs, [things.panes]], [first, 0, second]],
    [[[things.panes, things.puffs], lake], [third, first, second]]
  ] as const) {
    const game = yield* see(...sees)
    yield* game.ready({ ...all, camera: null })
    near(middle(game.show(all)), right)
    expect(game.errors).toEqual([])
  }
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("what counts is how far ahead a row is, so a camera that turns keeps the smoke before the glass", () => Effect.gen(function*() {
  const game = yield* play(picture(puff, pane))
  const data = { panes: [{ id: 1, at: [0, 0, -5], color: red }], puffs: [{ id: 1, at: [0, 0, -4.9], color: green }] } as const
  yield* game.ready({ camera: null, ...data })
  const from = straight([0, 0, -3], { kind: "perspective", fov: 0.5 })
  near(middle(game.show({ camera: from, ...data })), [second, first, 0])
  near(middle(game.show({ camera: { ...from, eye: [0.2, 0.1, -3], target: [0, 0, -5] }, ...data })), [second, first, 0])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("a wide mark on the ground is sorted by its middle, and a list of its own puts it below the smoke on its far half", () => Effect.gen(function*() {
  const yard = Gpu.given({ camera: Gpu.eye(), marks: Gpu.list({ at: "vec3f", size: "f32", color: "color" }), puffs: Gpu.list({ at: "vec3f", color: "color" }) })
  const mark = Gpu.thing({ ...half, each: yard.marks, color: cover }), smoke = Gpu.thing({ ...half, each: yard.puffs, color: cover })
  // The ground is where z is 0.
  const data = {
    camera: { eye: [0, -8, 5], target: [0, 4, 0.3], near: 0.5, far: 60, projection: { kind: "perspective", fov: 0.9 } },
    marks: [{ id: 1, at: [0, 0, 0], size: 14, color: red }], puffs: [{ id: 1, at: [0, 4, 0.3], color: green }]
  } as const
  for (const [sees, right] of [[[[mark], smoke], [second, first, 0]], [[mark, smoke], [first, second, 0]]] as const) {
    const game = yield* play(Gpu.picture({ given: yard, sees: { camera: sees }, show: yard.camera }))
    near(middle(yield* game.ready(data)), right)
    // Its middle is out of sight, and the eye still sees a part of it.
    near(middle(game.show({ ...data, camera: facing(4), marks: [{ id: 1, at: [6, 0, -1], size: 14, color: red }], puffs: one(green) })), [second, first, 0])
    expect(game.errors).toEqual([])
  }
}).pipe(Effect.scoped, Effect.provide(services)))

// ---- Many of them

/** Numbers that look random and are the same in each run. */
function dice(seed: number) {
  let n = seed
  return () => {
    n = Math.imul(n ^ n >>> 15, n | 1)
    n ^= n + Math.imul(n ^ n >>> 7, n | 61)
    return ((n ^ n >>> 14) >>> 0) / 2 ** 32
  }
}
type Light = readonly [number, number, number]
/** What one thing after the other makes of the light behind it. */
const blends: { readonly [K in keyof typeof things]: (light: Light, color: Light) => Light } = {
  panes: (light, color) => [0, 1, 2].map(i => light[i]! * 0.5 + color[i]! * 0.5) as unknown as Light,
  puffs: (light, color) => blends.panes(light, color),
  sparks: (light, color) => [0, 1, 2].map(i => light[i]! + color[i]! * 0.5) as unknown as Light,
  shades: (light, color) => [0, 1, 2].map(i => light[i]! * (0.5 + color[i]! * 0.5)) as unknown as Light,
  walls: (_, color) => color
}
const colors = [red, green, blue, 0xffff00, 0x00ffff, 0xff00ff]
const lightOf = (color: number) => [color >> 16 & 1, color >> 8 & 1, color & 1] as const
const names = Object.keys(things) as (keyof typeof things)[]

it.live("many rows of five things come out as if each was painted alone, far to near, from anywhere", () => Effect.gen(function*() {
  const random = dice(7), pick = (most: number) => Math.floor(random() * most)
  const game = yield* see(...names.toReversed().map(name => things[name]))
  yield* game.ready(none)
  for (let round = 0; round < 40; round++) {
    // They stand on a line that the eye looks along, or past some of them. Rows come and go in each round.
    const rows = Array.from({ length: 5 + pick(40) }, (_, i) => {
      const name = names[pick(round % 4 ? 4 : 5)]!, z = random() * 8 - 4
      return { name, id: i % 2 ? i : `${name}${round}${i}`, at: [0, 0, z] as const, color: colors[pick(6)]! }
    })
    const listed = Object.fromEntries(names.map(name => [name, rows.filter(row => row.name === name)]))
    const eye = [0, 0, (3 + random() * 9) * (round % 2 ? 1 : -1)] as const
    const camera: Gpu.Camera = {
      eye, target: [0, 0, eye[2] - Math.sign(eye[2])], near: 0.5, far: 40,
      projection: round % 3 ? { kind: "perspective", fov: 0.9 } : { kind: "orthographic", height: 3 }
    }
    const away = (row: typeof rows[number]) => (eye[2] - row.at[2]) * Math.sign(eye[2])
    const seen = rows.filter(row => away(row) > 0.5).sort((a, b) => away(b) - away(a))
    const light = seen.reduce<Light>((light, row) => blends[row.name](light, lightOf(row.color)), [0, 0, 0])
    near(middle(game.show({ ...none, ...listed, camera })), light.map(shown))
  }
  expect(game.errors).toEqual([])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("only what needs an order is sorted by the page, and lights between two panes go in one draw for each thing", () => Effect.gen(function*() {
  const random = dice(3), crowd = (count: number, from: number, to: number) => Array.from({ length: count }, (_, id) =>
    ({ id, at: [random() - 0.5, 0, from + (to - from) * random()] as const, color: colors[id % 6]! }))
  const all = census(), draws = vi.spyOn(GPURenderPassEncoder.prototype, "drawIndexed")
  const lights = yield* see(things.sparks, things.walls), many = { ...none, sparks: crowd(300, -3, 3) }
  yield* lights.ready(many)
  all.since()
  lights.draw({ ...many, camera: facing(5) })
  // The card finds out alone which sparks and which walls are seen.
  expect(all.since()).toMatchObject({ dispatches: 1, bundles: 0, groups: 0, submits: 1 })
  lights.draw({ ...many, camera: facing(5) })
  expect(all.since()).toMatchObject({ passes: 0, submits: 0 })
  expect(draws).not.toHaveBeenCalled()

  const other = Gpu.thing({ ...square, each: hall.shades, blend: "add", color: cover })
  const game = yield* see(things.sparks, other, things.panes)
  const mixed = { ...many, shades: crowd(300, -3, 3), panes: [...one(red, 1), { id: 2, at: [0, 0, -1], color: blue }] } as const
  yield* game.ready(mixed)
  all.since()
  draws.mockClear()
  game.draw({ ...mixed, camera: facing(5) })
  expect(all.since()).toMatchObject({ dispatches: 0, bundles: 0, groups: 0, made: 0, submits: 1 })
  // Both lights before, between and behind the panes, and each pane.
  expect(draws).toHaveBeenCalledTimes(3 * 2 + 2)
  game.draw({ ...mixed, camera: facing(5) })
  expect(all.since()).toMatchObject({ passes: 0, submits: 0 })
  expect([...lights.errors, ...game.errors]).toEqual([])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("rows with nothing between them go in one draw, and the order is made only when something has moved", () => Effect.gen(function*() {
  const yard = Gpu.given({
    camera: Gpu.eye({ edges: "shifting" }), light: "f32", panes: Gpu.list({ at: "vec3f", color: "color" }), puffs: Gpu.list({ at: "vec3f", color: "color" })
  })
  const thing = (each: typeof yard.panes) => Gpu.thing({ ...half, each, color: ({ each }) => Gpu.wgsl`vec4f(${each.color} * ${yard.light}, .5)` })
  const game = yield* play(Gpu.picture({ given: yard, sees: { camera: [thing(yard.panes), thing(yard.puffs)] }, show: yard.camera }))
  const line = (count: number, z: number) => Array.from({ length: count }, (_, id) => ({ id, at: [0, 0, z + id * 1e-3] as const, color: white }))
  const camera = facing(4), many = { camera, light: 1, panes: line(300, 0), puffs: line(300, -1) }
  yield* game.ready(many)
  const all = census(), draw = vi.spyOn(GPURenderPassEncoder.prototype, "drawIndexed"), sort = vi.spyOn(Float64Array.prototype, "sort")
  // What is out of sight is not drawn.
  game.draw({ ...many, puffs: [...line(300, -1.5), { id: "far", at: [100, 0, 0], color: white }] })
  expect(draw.mock.calls.map(([, rows]) => rows)).toEqual([300, 300])
  expect(sort).toHaveBeenCalledTimes(1)
  // Edges that shift are painted in every picture, and so is another light. The order is still what it was.
  for (let i = 0; i < 5; i++) game.draw({ ...many, light: i })
  expect(sort).toHaveBeenCalledTimes(2)
  expect(all.since()).toMatchObject({ groups: 0, bundles: 0, made: 0, dispatches: 0, submits: 6 })
  // Rows of which one is between each two of the others.
  draw.mockClear()
  game.draw({ ...many, puffs: line(300, 5e-4) })
  expect(draw).toHaveBeenCalledTimes(600)
  // The room for many goes back after a while. What is left is still there then, although nothing has sorted it again.
  const few = {
    camera, light: 1, panes: [{ id: "a", at: [0, 0, 0], color: red }, { id: "b", at: [0, 0, -1], color: blue }], puffs: [{ id: "a", at: [0, 0, 1], color: green }]
  } as const
  sort.mockClear()
  for (let i = 0; i < 70; i++) near(middle(game.show(few)), [second, first, third])
  expect(sort.mock.calls.length).toBeLessThanOrEqual(2)
  expect(all.since().made).toBeGreaterThan(0)
  expect(game.errors).toEqual([])
}).pipe(Effect.scoped, Effect.provide(services)))

// ---- With all that an eye knows

const corners = { position: "vec3f" } as const
const sheets = [1, 2].map(size => ({
  position: Float32Array.of(-size, -size, 0, size, -size, 0, size, size, 0, -size, size, 0), indices: Uint32Array.of(0, 1, 2, 0, 2, 3)
}))
const sheet = (size: number) => sheets[size - 1]!

it.live("rows beside each other in the order keep the mesh that each has", () => Effect.gen(function*() {
  const room = Gpu.given({ camera: Gpu.eye(), panes: Gpu.list({ at: "vec3f", color: "color" }), sparks: Gpu.list({ at: "vec3f", mesh: Gpu.mesh(corners) }) })
  const pane = Gpu.thing({ ...half, each: room.panes, color: cover })
  const spark = Gpu.thing({ each: room.sparks, shape: "mesh", sides: "both", blend: "add", color: () => Gpu.wgsl`vec4f(0., .5, 0., .5)` })
  const game = yield* play(Gpu.picture({ given: room, sees: { camera: [pane, spark] }, show: room.camera }))
  const shot = yield* game.ready({
    camera: { ...facing(4), projection: { kind: "orthographic", height: 5 } }, panes: one(red),
    sparks: [{ id: 1, at: [0, 0, -1], mesh: sheet(1) }, { id: 2, at: [0, 0, -1.1], mesh: null }, { id: 3, at: [0, 0, -1.2], mesh: sheet(2) }]
  })
  near(middle(shot), [first, second, 0])
  // This is 1.5 to the right, where only the large one is.
  near(shot.at(0.7, 0.5), [0, second, 0])
  expect(game.errors).toEqual([])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("rows with meshes of their own, soft edges and the motion of what covers the rest", () => Effect.gen(function*() {
  const room = Gpu.given({
    camera: Gpu.eye({ edges: "hard", size: [96, 64] }), walls: Gpu.list({ at: "vec3f" }),
    shapes: Gpu.list({ at: "vec3f", mesh: Gpu.mesh(corners) }), puffs: Gpu.list({ at: "vec3f", cover: "f32" }), panes: Gpu.list({ at: "vec3f", cover: "f32" })
  })
  const wall = Gpu.thing({ each: room.walls, shape: Gpu.square(), color: () => Gpu.wgsl`vec3f(0.)` })
  const flare = Gpu.thing({ each: room.shapes, shape: "mesh", blend: "add", color: () => Gpu.wgsl`vec4f(1., 0., 0., .5)` })
  // It is as thick as the way to what is behind it, half for each unit.
  const puff = Gpu.thing({ each: room.puffs, shape: Gpu.box([8, 8, 0]), blend: "over", color: ({ each, behind }) => Gpu.wgsl`vec4f(vec3f(0.), ${each.cover} * saturate(${behind} / 2.))` })
  const pane = Gpu.thing({ each: room.panes, shape: Gpu.box([8, 8, 0]), blend: "over", color: ({ each }) => Gpu.wgsl`vec4f(vec3f(0.), ${each.cover})` })
  const game = yield* play(Gpu.picture({ given: room, sees: { camera: [pane, puff, flare, wall] }, show: told(drift(room.camera), 64) }), { size: four })
  const data = (x: number, y: number): Gpu.Data<typeof room> => ({
    camera: plain(), walls: [{ at: [0, 0, 0] }], panes: [{ id: 1, at: [x, 0, 1], cover: 1 }], puffs: [{ id: 1, at: [y, 0, 2], cover: 0.5 }],
    shapes: [{ id: 1, at: [-3, 0, 0.5], mesh: sheet(1) }, { id: 2, at: [-3, 0, 1.5], mesh: sheet(2) }, { id: 3, at: [-3, 0, 3], mesh: sheet(1) }]
  })
  yield* game.ready(data(0, 0))
  game.show(data(0, 0))
  // The pane hides the light behind it, and the puff takes half of the one in front of the pane.
  const says = tells(game.show(data(0.5, 0)), 64)
  close(says(0.25, 0.5), [2, 0, 1, 0.5 * 0.5 + 0.5], 0.02)
  // Over the wall it is as thick as half of the way to it.
  close(says(0.5, 0.5), [2, 0, 1, 0], 0.02)
  // The puff is in front, so half of the motion is its own.
  close(tells(game.show(data(0.5, 1)), 64)(0.75, 0.5), [4, 0, 1, 0], 0.02)
  expect(game.errors).toEqual([])
}).pipe(Effect.scoped, Effect.provide(services)))
