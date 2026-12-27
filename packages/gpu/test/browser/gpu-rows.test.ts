/** Tables and rows from shaders of `@arcadekit/gpu`, read back as numbers and pixels from a real WebGPU device. */
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Gpu } from "@arcadekit/gpu"
import { services } from "../../../arcadekit/test/surfaces.ts"
import { type data, fountain, picture } from "../gpu-effects.contract.ts"
import {
  apart, below, bitmap, census, devices, facing, fault,
  play, refused, screen, Shot, white
} from "./gpu-pictures.ts"
import { type Four, four, told, tells, near, straight, lens, drift, plain } from "./gpu-numbers.ts"
import { guard } from "../../../arcadekit/test/browser/guard.ts"

guard()

// ---- Tables

it.live("Gpu reads every kind of number out of a table, and 0 past its end", () => Effect.gen(function*() {
  const kinds = {
    f: "f32", i: "i32", u: "u32", two: "vec2f", three: "vec3f", four: "vec4f", pair: "vec2u", quad: "vec4u", matrix: "mat4x4f",
    color: "color", angle: "angle", turn: "quat"
  } as const
  const world = Gpu.given({ all: Gpu.table(kinds), row: "u32" })
  const { read, count } = world.all, row = world.row
  // Each kind is one line of the picture, and the matrix is two.
  const lines = [
    Gpu.wgsl`vec4f(${read.f}(${row}), f32(${count}), 0., 0.)`, Gpu.wgsl`vec4f(f32(${read.i}(${row})), 0., 0., 0.)`,
    Gpu.wgsl`vec4f(f32(${read.u}(${row})), 0., 0., 0.)`, Gpu.wgsl`vec4f(${read.two}(${row}), 0., 0.)`, Gpu.wgsl`vec4f(${read.three}(${row}), 0.)`,
    Gpu.wgsl`${read.four}(${row})`, Gpu.wgsl`vec4f(vec2f(${read.pair}(${row})), 0., 0.)`, Gpu.wgsl`vec4f(${read.quad}(${row}))`,
    Gpu.wgsl`${read.matrix}(${row})[0]`, Gpu.wgsl`${read.matrix}(${row})[3]`, Gpu.wgsl`vec4f(${read.color}(${row}), 0.)`,
    Gpu.wgsl`vec4f(${read.angle}(${row}), 0., 0., 0.)`, Gpu.wgsl`${read.turn}(${row})`
  ]
  const line = lines.reduceRight((rest, value, i) => Gpu.wgsl`select(${rest}, ${value}, line == ${Gpu.constant(i)})`, Gpu.wgsl`vec4f(0.)`)
  const all = census()
  const game = yield* play(Gpu.picture({
    given: world, sees: {}, show: told(Gpu.wgsl`fn value(uv: vec2f) -> vec4f { let line = floor(uv.y * 16.); return ${line}; }`, 1024)
  }), { size: four })
  const table = (rows: number, plus = 0) => {
    const numbers = (each: number) => Float32Array.from({ length: rows * each }, (_, i) => Math.floor(i / each) * 10 + i % each + plus)
    return {
      f: numbers(1), i: Int32Array.from(numbers(1), n => -n), u: Uint32Array.from(numbers(1)), two: numbers(2), three: numbers(3), four: numbers(4),
      pair: Uint32Array.from(numbers(2)), quad: Uint32Array.from(numbers(4)), matrix: numbers(16),
      color: Uint32Array.from({ length: rows }, (_, i) => i % 2 ? 0xff0080 : 0x0000ff), angle: numbers(1), turn: numbers(4)
    }
  }
  const check = (data: Gpu.Data<typeof world>, rows: number, plus = 0) => {
    const says = tells(game.show(data), 1024), from = data.row * 10 + plus, there = data.row < rows
    const several = (count: number, first = 0) => [0, 1, 2, 3].map(i => i < count && there ? from + first + i : 0)
    const half = 0.2158605
    const right = [
      [there ? from : 0, rows, 0, 0], several(1).map(n => -n), several(1), several(2), several(3), several(4), several(2), several(4),
      several(4), several(4, 12), !there ? [0, 0, 0, 0] : data.row % 2 ? [1, 0, half, 0] : [0, 0, 1, 0], several(1), several(4)
    ]
    for (const [i, numbers] of right.entries()) near(says(0.5, (i + 0.5) / 16), numbers, 1e-3)
  }
  yield* game.ready({ all: null, row: 0 })
  check({ all: null, row: 0 }, 0)
  const few = table(3)
  for (const row of [0, 1, 2, 3, 0xffffffff]) check({ all: few, row }, 3)
  // Longer than any room it had, shorter, and gone.
  const many = table(70, 1)
  for (const row of [0, 69, 70]) check({ all: many, row }, 70, 1)
  for (const row of [0, 1, 2]) check({ all: few, row }, 3)
  check({ all: null, row: 1 }, 0)

  // The same arrays in another object send nothing, and one new array sends only itself.
  check({ all: many, row: 5 }, 70, 1)
  all.since()
  game.show({ all: { ...many }, row: 5 })
  expect(all.since()).toMatchObject({ uploaded: 0, submits: 0 })
  game.show({ all: { ...many, three: Float32Array.from(many.three) }, row: 5 })
  expect(all.since()).toMatchObject({ uploaded: 70 * 12, submits: 1, made: 0 })
  // Numbers of another type mean the same, but for what is no whole number.
  const other = { ...many, f: Uint32Array.from(many.f), i: Float32Array.from(many.i), u: Int32Array.from(many.u), color: Float32Array.from(many.color) }
  for (const row of [0, 69]) check({ all: other, row }, 70, 1)

  // What nobody needs any more is given back.
  const large = all.bytes
  for (let i = 0; i < 70; i++) game.show({ all: few, row: 1 })
  expect(all.bytes).toBeLessThan(large)
  check({ all: few, row: 2 }, 3)
  expect(game.errors).toEqual([])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu says which field of a table does not fit", () => Effect.gen(function*() {
  const world = Gpu.given({ land: Gpu.table({ height: "f32", slope: "vec2f" }) })
  const show = Gpu.paint({ name: "land", color: () => Gpu.wgsl`vec4f(${world.land.read.height}(0u))` })
  const game = yield* play(Gpu.picture({ given: world, sees: {}, show }))
  const give = (height: number, slope: number) => () => game.show({ land: { height: new Float32Array(height), slope: new Float32Array(slope) } })
  yield* game.ready({ land: null })
  give(2, 4)()
  expect(fault(give(2, 6))).toContain('The field "slope" of the table "land" has 3 rows, and "height" has 2')
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu knows how far a skin has moved that follows a table", () => Effect.gen(function*() {
  const world = Gpu.given({ camera: Gpu.eye({ edges: "hard", size: screen }), bones: Gpu.table({ size: "f32", move: "vec3f" }), which: "u32" })
  const skin = Gpu.thing({
    shape: Gpu.box(), moves: 9, color: () => Gpu.wgsl`vec3f(1.)`,
    corner: ({ mesh }) => Gpu.wgsl`${mesh.position} * ${world.bones.read.size}(${world.which}) + ${world.bones.read.move}(${world.which})`
  })
  const all = census(), game = yield* play(Gpu.picture({
    given: world, sees: { camera: [skin] }, show: told(drift(world.camera), 64, world.camera)
  }), { size: four })
  const bones = (...rows: readonly (readonly [size: number, x: number, y: number])[]) =>
    ({ size: Float32Array.from(rows, row => row[0]), move: Float32Array.from(rows.flatMap(([, x, y]) => [x, y, 0])) })
  let data: Gpu.Data<typeof world> = { camera: plain(), bones: bones([1, 0, 0], [2, 1, 0]), which: 1 }
  const show = (next: Partial<typeof data>) => tells(game.show(data = { ...data, ...next }), 64)(0.5 + 1 / 12, 0.5)
  yield* game.ready(data)
  near(show({}), [0, 0, 1, 1], 1e-4)
  near(show({ bones: bones([1, 0, 0], [2, 1.25, -0.5]) }), [2, 4, 1, 1], 5e-3)
  // Now there are more rows, so all fields but the first begin somewhere else.
  near(show({ bones: bones([1, 0, 0], [2, 1.5, -0.5], [1, 0, 0], [1, 0, 0]) }), [2, 0, 1, 1], 5e-3)
  near(show({}), [0, 0, 1, 1], 1e-4)
  all.since()
  show({})
  expect(all.since()).toMatchObject({ submits: 0, uploaded: 0 })
  near(show({ bones: bones([1, 0, 0], [2, 1, -0.5]) }), [-4, 0, 1, 1], 5e-3)
  // `which` has a past too, so it goes from one row to the other.
  near(show({ which: 0, bones: bones([2, 0.5, -0.5], [2, 9, 9]) }), [-4, 0, 1, 1], 5e-3)
  // A row that was not there has not moved.
  near(show({ which: 2 }), [0, 0, 0, 0], 1e-4)
  near(show({ bones: bones([2, 0.5, -0.5], [2, 9, 9], [2, 1, 0]) }), [0, 0, 1, 1], 1e-4)
  expect(game.errors).toEqual([])
}).pipe(Effect.scoped, Effect.provide(services)))

// ---- Rows that a shader makes

const tilt = 0.25
it.live("Gpu paints rows that a shader makes like a list with the same rows, with their shadows", () => Effect.gen(function*() {
  const room = Gpu.given({
    camera: Gpu.eye({ size: screen }), sun: Gpu.eye({ size: [256, 256] }), many: "u32", floor: Gpu.list({ at: "vec3f", size: "vec3f" }),
    boxes: Gpu.list({ at: "vec3f", turn: "angle", size: "vec3f", color: "vec3f" })
  })
  // One makes the places, the other goes on from there and leaves out every third.
  const places = Gpu.rows({
    name: "places", many: room.many, fields: { p: "vec3f", big: "f32" },
    make: ({ index, row }) => Gpu.wgsl`
      ${row.p} = vec3f(f32(${index} % 12u) - 5.5, f32(${index} / 12u) - 2.5, 0.);
      ${row.big} = .5 + f32(${index} % 4u) * .125;
      return true;`
  })
  const made = Gpu.rows({
    name: "boxes", many: room.many, fields: { at: "vec3f", turn: "angle", size: "vec3f", color: "vec3f" },
    make: ({ index, row }) => Gpu.wgsl`
      ${row.at} = ${places.read.p}(${index});
      ${row.turn} = ${Gpu.constant(tilt)};
      ${row.size} = vec3f(${places.read.big}(${index}), .5, .5);
      ${row.color} = vec3f(f32(${index}) / 72., 1., .25);
      return ${index} % 3u != 1u;`
  })
  const lit = (at: Gpu.Hole, normal: Gpu.Hole) => Gpu.wgsl`(.2 + ${room.sun.lit}(${at}, ${normal}))`
  const wall = Gpu.thing({ each: room.floor, shape: Gpu.box(), color: ({ at, normal }) => Gpu.wgsl`vec3f(.5) * ${lit(at, normal)}` })
  const [mine, theirs] = [
    Gpu.thing({ each: made, shape: Gpu.box(), color: ({ each, at, normal }) => Gpu.wgsl`${each.color} * ${lit(at, normal)}` }),
    Gpu.thing({ each: room.boxes, shape: Gpu.box(), color: ({ each, at, normal }) => Gpu.wgsl`${each.color} * ${lit(at, normal)}` })
  ]
  const see = (box: Gpu.Thing) => play(Gpu.picture({ given: room, sees: { camera: [wall, box], sun: [wall, box] }, show: room.camera }))
  const all = census(), [one, two] = [yield* see(mine), yield* see(theirs)]
  const data = (many: number): Gpu.Data<typeof room> => ({
    camera: straight([1, 1, 12], lens), sun: { sun: [0.5, 0.7, 1], around: [0, 0, 0], reach: 9 }, many, floor: [{ at: [0, 0, -2], size: [16, 10, 1] }],
    boxes: Array.from({ length: many }, (_, i) => ({
      id: i, at: [i % 12 - 5.5, Math.floor(i / 12) - 2.5, 0] as const, turn: tilt, size: [0.5 + i % 4 * 0.125, 0.5, 0.5] as const, color: [i / 72, 1, 0.25] as const
    })).filter((_, i) => i % 3 !== 1)
  })
  const blank = yield* one.ready(data(0))
  expect(apart(blank, yield* two.ready(data(0)), 0)).toBe(0)
  for (const many of [72, 1, 0, 65, 72, 7]) {
    const shot = one.show(data(many))
    expect(apart(shot, two.show(data(many)), 0)).toBe(0)
    if (many > 60) expect(apart(shot, blank)).toBeGreaterThan(1000)
  }
  // What does not change is made once: both kinds of rows, and what each of two eyes sees of the boxes and of the wall.
  one.show(data(7))
  all.since()
  one.show(data(7))
  expect(all.since()).toMatchObject({ dispatches: 0, submits: 0 })
  one.show({ ...data(7), camera: straight([1.5, 1, 12], lens) })
  expect(all.since()).toMatchObject({ dispatches: 2, bundles: 0, maps: 0 })
  // Both kinds of rows, what the camera sees of both things, and what the sun sees of the boxes. The wall stands still, so its part of the map stays.
  one.show(data(8))
  expect(all.since().dispatches).toBe(2 + 2 + 1)
  expect([...one.errors, ...two.errors]).toEqual([])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu goes on from what rows were before, and forgets those that are gone", () => Effect.gen(function*() {
  const world = Gpu.given({ many: "u32", at: "vec4u", step: "f32" })
  const ages = Gpu.rows({
    name: "ages", many: world.many, fields: { n: "f32", place: "u32" },
    make: ({ index, row, before }) => Gpu.wgsl`
      ${row.n} = ${before.n}(${index}) + ${world.step};
      ${row.place} = ${index} + 1000u * u32(${before.place}(${index}) != 0u && ${before.place}(${index}) % 1000u != ${index});
      // Whoever is there for 200 pictures goes, and comes back as a new one.
      return ${row.n} < 200.;`
  })
  const { n, place } = ages.read, at = world.at
  const game = yield* play(Gpu.picture({
    given: world, sees: {}, show: told(Gpu.wgsl`fn value(uv: vec2f) -> vec4f {
      return select(vec4f(${n}(${at}.x), ${n}(${at}.y), ${n}(${at}.z), ${n}(${at}.w)),
        vec4f(vec4u(${place}(${at}.x), ${place}(${at}.y), ${place}(${at}.z), ${place}(${at}.w))), uv.y > .5);
    }`, 4096)
  }), { size: four })
  const all = census()
  const born = new Map<number, number>()
  let picture = 0
  const next = (many: number, at: Four) => {
    picture++
    for (const row of born.keys()) if (row >= many) born.delete(row)
    for (const row of at) if (row < many && !born.has(row)) throw new Error(`Row ${row} was not there from the start`)
    const says = tells(game.show({ many, at, step: 1 }), 4096)
    near(says(0.5, 0.2), at.map(row => row < many ? (picture - born.get(row)! + 1) % 200 : 0), 1e-2)
    near(says(0.5, 0.8), at.map(row => row < many && (picture - born.get(row)! + 1) % 200 ? row : 0), 1e-2)
  }
  const grow = (many: number) => { for (let row = 0; row < many; row++) if (!born.has(row)) born.set(row, picture + 1) }
  yield* game.ready({ many: 0, at: [0, 0, 0, 0], step: 1 })
  grow(10)
  for (let i = 0; i < 5; i++) next(10, [0, 4, 9, 10])
  // Fewer, and as many again: the first ones went on all the time, and the others begin anew.
  for (let i = 0; i < 3; i++) next(5, [0, 4, 5, 9])
  grow(10)
  for (let i = 0; i < 3; i++) next(10, [0, 4, 5, 9])
  // One picture is enough to forget them.
  next(3, [0, 2, 3, 9])
  grow(12)
  next(12, [2, 3, 9, 11])
  // So many that they need another buffer, and what the first ones were goes along.
  grow(1000)
  for (let i = 0; i < 3; i++) next(1000, [2, 3, 11, 999])
  const large = all.bytes
  // After a while they get a smaller one again.
  for (let i = 0; i < 130; i++) next(12, [0, 3, 11, 12])
  expect(all.bytes).toBeLessThan(large)
  all.since()
  for (let i = 0; i < 10; i++) next(12, [0, 3, 11, 0xffffffff])
  expect(all.since()).toMatchObject({ dispatches: 10, submits: 10, groups: 0, made: 0 })
  // Until the first of them are 200 pictures old.
  for (let i = 0; i < 60; i++) next(12, [0, 3, 11, 12])
  expect(game.errors).toEqual([])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu makes rows only when something that they read has changed, and knows how far they have moved", () => Effect.gen(function*() {
  const world = Gpu.given({
    camera: Gpu.eye({ edges: "hard", size: screen }), many: "u32", wind: "f32", land: Gpu.table({ x: "f32", y: "f32", stands: "u32" }),
    hue: Gpu.image({ size: [2, 1], pixels: true })
  })
  const { x, y, stands } = world.land.read
  const tiles = Gpu.rows({
    name: "tiles", many: world.many, fields: { at: "vec3f", red: "f32" },
    make: ({ index, row }) => Gpu.wgsl`
      ${row.at} = vec3f(${x}(${index}), ${y}(${index}), 0.);
      ${row.red} = ${world.hue}(vec2f(.75, .5)).r;
      return ${stands}(${index}) == 1u;`
  })
  const tile = Gpu.thing({
    each: tiles, shape: Gpu.box(), moves: 4, color: ({ each }) => Gpu.wgsl`vec3f(${each.red})`,
    corner: ({ mesh, place }) => Gpu.wgsl`${place}(${mesh.position}) + vec3f(${world.wind}, 0., 0.)`
  })
  const all = census(), game = yield* play(Gpu.picture({
    given: world, sees: { camera: [tile] }, show: told(drift(world.camera), 64, world.camera)
  }), { size: four })
  const land = (...rows: readonly (readonly [x: number, y: number, stands: number])[]) => ({
    x: Float32Array.from(rows, row => row[0]), y: Float32Array.from(rows, row => row[1]), stands: Uint32Array.from(rows, row => row[2])
  })
  const hue = bitmap(2, 1, x => x ? white : 0), dark = bitmap(2, 1, x => x ? 0 : white)
  let data: Gpu.Data<typeof world> = { camera: plain(), many: 2, wind: 0, hue, land: land([-1.5, 0, 1], [1.5, 0, 1]) }
  yield* game.ready(data)
  /** The tile that stands at the left, the one at the right, and whether they are made again. Gives how much was painted. */
  const show = (next: Partial<typeof data>, left: Four, right: Four, made: boolean) => {
    all.since()
    const at = tells(game.show(data = { ...data, ...next }), 64)
    near([...at(0.5 - 1.5 / 12, 0.5), ...at(0.5 + 1.5 / 12, 0.5)], [...left, ...right], 5e-3)
    const { passes, dispatches } = all.since()
    // Whenever the camera is painted, a shader finds out first what it sees.
    expect(dispatches - (passes ? 1 : 0)).toBe(made ? 1 : 0)
    return passes
  }
  const none = [0, 0, 0, 0] as const, still = [0, 0, 1, 1] as const
  /** What moved is painted once more, then nothing. */
  const calm = (left: Four, right: Four) => {
    expect(show({}, left, right, false)).toBeGreaterThan(0)
    expect(show({}, left, right, false)).toBe(0)
  }
  show({}, still, still, false)
  show({ land: land([-1.25, 0, 1], [1.5, -0.25, 1]) }, [2, 0, 1, 1], [0, 2, 1, 1], true)
  calm(still, still)
  // A number that only a corner reads moves them too, but they are the same rows.
  show({ wind: 0.25 }, [2, 0, 1, 1], [2, 0, 1, 1], false)
  calm(still, still)
  // Both at once.
  show({ wind: 0, land: land([-1.5, 0, 1], [1.5, 0, 1]) }, [-4, 0, 1, 1], [-2, -2, 1, 1], true)
  calm(still, still)
  // One goes, and comes back somewhere else. It has not moved.
  show({ land: land([-1.5, 0, 1], [1.5, 0, 0]) }, still, none, true)
  show({ land: land([-1.5, 0, 1], [1.25, 0, 1]) }, still, still, true)
  // The same with fewer rows.
  show({ many: 1 }, still, none, true)
  show({ many: 2 }, still, still, true)
  calm(still, still)
  // An image that they read.
  show({ hue: dark }, [0, 0, 1, 0], [0, 0, 1, 0], true)
  show({ hue }, still, still, true)
  // Now there are many for a moment. The memory for them goes after a while, and the rows that stand still go along.
  show({ many: 5000 }, still, still, true)
  const large = all.bytes
  show({ many: 2 }, still, still, true)
  show({ land: land([-1.5, 0, 1], [1.5, 0, 1]) }, still, [2, 0, 1, 1], true)
  for (let i = 0; i < 70; i++) show({}, still, still, false)
  expect(all.bytes).toBeLessThan(large - 5000 * 20)
  show({ wind: 0.25 }, [2, 0, 1, 1], [2, 0, 1, 1], false)
  show({ land: land([-1.75, 0, 1], [1.25, 0, 1]) }, [-2, 0, 1, 1], [-2, 0, 1, 1], true)
  calm(still, still)
  expect(game.errors).toEqual([])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu names the rows and the line of a shader that is wrong", () => Effect.gen(function*() {
  const room = Gpu.given({ camera: Gpu.eye() })
  let where = ""
  const rows = Gpu.rows({
    name: "tufts", many: 3, fields: { at: "vec3f" },
    make: ({ row }) => {
      where = below(3)
      return Gpu.wgsl`
        ${row.at} = vec3f(1.);
        ${row.at} += nothing;
        return true;`
    }
  })
  const says = yield* refused(Gpu.picture({
    given: room, sees: { camera: [Gpu.thing({ each: rows, shape: Gpu.box(), color: () => Gpu.wgsl`vec3f(1.)` })] }, show: room.camera
  }))
  expect(says).toContain('The rows "tufts"')
  expect(says).toContain("unresolved value 'nothing'")
  expect(says).toMatch(/gpu-rows\.test\.ts/)
  expect(says).toContain(where)
}))

// ---- All of it together

type Ride = Parameters<typeof data>[0]
const at = 14, metres = 20
/** Eight corners of a box, of which each of twelve triangles names three. */
const sides = [0, 2, 1, 1, 2, 3, 4, 5, 6, 5, 7, 6, 0, 1, 4, 1, 5, 4, 2, 6, 3, 3, 6, 7, 0, 4, 2, 2, 4, 6, 1, 3, 5, 3, 7, 5]
const box = Array.from({ length: 8 }, (_, i) => [(i & 1 ? 0.5 : -0.5), i & 2 ? 1.8 : 0, i & 4 ? 0.4 : -0.4] as const)
/** The other two corners of every triangle that a point is in, one point after the other. */
const fans = box.map((_, point) => sides.flatMap((corner, i) => {
  const first = i - i % 3
  return corner === point ? [[sides[first + (i + 1) % 3]!, sides[first + (i + 2) % 3]!] as const] : []
}))
const standing = {
  sun: { sun: [0.4, 0.7, 0.6], around: [45, 0, at], reach: 16 }, tries: metres * 200, first: 0, wind: [0.3, 0, 0.1],
  land: {
    height: Float32Array.from({ length: metres }, (_, z) => Math.sin(z) * 0.1),
    dense: Float32Array.from({ length: metres }, (_, z) => z > at ? 0.4 : 0.9)
  },
  body: {
    rest: Float32Array.from(box.flat()), owners: Uint32Array.from(box.flatMap(() => [0, 1, 0, 0])),
    shares: Float32Array.from(box.flatMap(([, y]) => y ? [0.2, 0.8, 0, 0] : [1, 0, 0, 0]))
  },
  fans: { from: Uint32Array.from(fans, (_, i) => fans.slice(0, i).flat().length), many: Uint32Array.from(fans, fan => fan.length) },
  around: { a: Uint32Array.from(fans.flat(), ([a]) => a), b: Uint32Array.from(fans.flat(), ([, b]) => b) },
  suit: { position: Float32Array.from(box.flat()), point: Uint32Array.from(box.keys()), indices: Uint32Array.from(sides) },
  puffs: [0, 1, 2].map(id => ({ id, at: [46 + id * 0.6, 0.6, at + 0.6] as const, speed: [0.1, 0.05, 0] as const, born: 0, size: 1.5 }))
} satisfies Partial<Ride>
/** A field of grass, somebody in it who leans to the side, and smoke. */
const ride = (time: number, more: Partial<Ride> = {}): Ride => ({
  ...standing, time, dt: 1 / 60, cut: 0,
  camera: {
    eye: [45 + time * 0.1, 2.5, at + 6], target: [45, 1, at], near: 0.1, far: 400, projection: { kind: "perspective", fov: 0.9 }
  },
  bones: {
    turn: Float32Array.from([0, 0, 0, 1, 0, 0, Math.sin(0.1 + time * 0.1), Math.cos(0.1 + time * 0.1)]),
    move: Float32Array.from([45, 0, at, 45, 0, at])
  },
  ...more
})

it.live("Gpu paints the effects of a game that looks close to a photo", () => Effect.gen(function*() {
  const opened = devices(), all = census()
  yield* Effect.scoped(Effect.gen(function*() {
    const game = yield* play(picture)
    // It gets used to the light at once, and nothing is left of the picture before.
    const cut = (more: Partial<Ride> = {}) => ride(1, { cut: 1, dt: 9, ...more })
    const first = yield* game.ready(cut())
    const grass = ({ data }: Shot) => Array.from({ length: data.length / 4 }, (_, i) => data[i * 4 + 1]! > data[i * 4 + 2]! + 20).filter(Boolean).length
    const lit = (more: Partial<Ride>, x: number, y: number) => game.show(cut(more)).at(x, y)[0]!
    expect(grass(first)).toBeGreaterThan(300)
    expect(grass(game.show(cut({ tries: 0 })))).toBe(0)
    expect(grass(game.show(cut({ land: { ...standing.land, dense: new Float32Array(metres) } })))).toBe(0)
    // Somebody dark in front of the haze, and bright smoke. His bones carry him out of the picture.
    expect(lit({ suit: null }, 0.45, 0.55)).toBeGreaterThan(lit({}, 0.45, 0.55) + 20)
    expect(lit({ bones: { turn: ride(1).bones!.turn, move: new Float32Array(6) } }, 0.45, 0.55)).toBeGreaterThan(lit({}, 0.45, 0.55) + 20)
    expect(lit({}, 0.7, 0.6)).toBeGreaterThan(lit({ puffs: null }, 0.7, 0.6) + 10)

    // While it goes on nothing is made and nothing is laid out again. The grass is sown once, so in each picture there are two
    // shaders for the skin, and one for each eye that finds out which grass it sees.
    let time = 1
    const go = (pictures: number) => { for (let i = 0; i < pictures; i++) game.show(ride(time += 1 / 60)) }
    go(8)
    all.since()
    go(20)
    expect(all.since()).toMatchObject({ made: 0, late: 0, groups: 0, bundles: 0, submits: 20, dispatches: 80 })

    opened[0]!.destroy()
    yield* Effect.promise(() => opened[0]!.lost)
    expect(apart(first, yield* game.ready(cut()), 0)).toBe(0)
    expect(opened.length).toBe(2)
    go(8)
    expect(game.errors).toEqual([])
  }))
  expect(all.things).toBe(0)
}).pipe(Effect.provide(services)))

it.live("Gpu lets sparks fly that go on from where they were", () => Effect.gen(function*() {
  const game = yield* play(fountain), step = 1 / 30, height = 6
  const data = ride(0, { camera: facing(height), dt: step })
  yield* game.ready(data)
  let y = 0, speed = 5
  for (let i = 1; i < 20; i++) {
    const shot = game.show(data)
    speed -= 9.8 * step
    y += speed * step
    // All of them start together. They are just large enough for the pixel in the middle, wherever the image has shifted.
    expect(shot.hex(0.5, 0.5 - y / height)).toBe("ffffff")
    expect(shot.hex(0.5, 0.5 - (y + 0.3) / height)).toBe("000000")
    expect(shot.hex(0.5, 0.5 - (y - 0.3) / height)).toBe("000000")
  }
  for (let i = 0; i < 40; i++) game.show(data)
  // Now they are all along the way.
  const shot = game.show(data)
  expect([0, 0.4, 0.8, 1.2].map(y => shot.hex(0.5, 0.5 - y / height))).toEqual(["ffffff", "ffffff", "ffffff", "ffffff"])
  expect(game.errors).toEqual([])
}).pipe(Effect.scoped, Effect.provide(services)))
