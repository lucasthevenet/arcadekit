/** Depth, motion, memory and rows from shaders of `@arcadekit/gpu`, read back as numbers and pixels from a real WebGPU device. */
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Camera3D, Viewport } from "arcadekit/camera"
import { Vec3 } from "arcadekit/math"
import { Gpu } from "@arcadekit/gpu"
import { services } from "../surfaces.ts"
import { apart, census, play, screen, type Shot } from "./gpu-pictures.ts"
import { guard } from "./guard.ts"

guard()

// ---- Numbers out of a picture

type Four = readonly [number, number, number, number]
type Three = readonly [number, number, number]
const [wide, high] = screen
const byte = Gpu.wgsl`fn byte(n: u32) -> f32 {
  let c = f32(n) / 255.;
  return select(pow((c + .055) / 1.055, 2.4), c / 12.92, c <= .04045);
}`
/** The panel for `told`: four pictures of `screen` beside each other. */
const four = [wide * 4, high] as const
/**
 * Shows four numbers for each pixel of `screen`, one in each quarter of the panel. A pixel has 24 bits for a number between
 * `-most` and `most`. `value` is a function of `uv` that returns a `vec4f`.
 */
const told = (value: Gpu.Hole, most: number) => Gpu.paint({ name: "told", color: ({ pixel }) => Gpu.wgsl`
  let size = vec2u(${Gpu.constant(screen)});
  let uv = (vec2f(${pixel} % size) + .5) / vec2f(size);
  let n = ${value}(uv)[${pixel}.x / size.x] / ${Gpu.constant(most)};
  let k = u32(clamp(round(n * 8388607.) + 8388608., 0., 16777215.));
  return vec4f(${byte}(k >> 16u), ${byte}((k >> 8u) & 255u), ${byte}(k & 255u), 1.);` })
/** What `told` says at a place of `screen`. */
const tells = (shot: Shot, most: number) => (x: number, y: number) =>
  [0, 1, 2, 3].map(k => {
    const [r, g, b] = shot.at((Math.floor(x * wide) + 0.5 + k * wide) / four[0], y)
    return ((r! * 65536 + g! * 256 + b!) - 8388608) / 8388607 * most
  }) as unknown as Four
/** The middle of the pixel that a place lies in. */
const middleOf = (x: number, y: number) => [(Math.floor(x * wide) + 0.5) / wide, (Math.floor(y * high) + 0.5) / high] as const
function near(found: readonly number[], right: readonly number[], off: number) {
  expect(found.map((n, i) => Math.abs(n - right[i]!) <= off ? "" : `${n} is not ${right[i]}`).join(" ").trim()).toBe("")
}

// ---- Depth

/** Straight along -z, so a wall that faces it is equally deep everywhere. */
const straight = (at: Three, projection: Camera3D.Options["projection"], near = 0.5) => Camera3D.make({
  viewport: Viewport.make(...screen), eye: Vec3.make(...at), target: Vec3.make(at[0], at[1], at[2] - 1), near, far: 200, projection
})
const lens = { kind: "perspective", fov: 1 } as const

it.live.each(["smooth", "hard"] as const)("Gpu knows how far away it is and where, with %s edges", edges => Effect.gen(function*() {
  const room = Gpu.given({ camera: Gpu.eye({ edges, size: screen }), middle: "vec3f", walls: Gpu.list({ at: "vec3f" }) })
  const wall = Gpu.thing({ each: room.walls, shape: Gpu.box([100, 200, 1]), color: () => Gpu.wgsl`vec3f(1.)` })
  // What is very far is brought near again, so that it fits.
  const value = Gpu.wgsl`fn value(uv: vec2f) -> vec4f {
    let away = ${room.camera.away}(uv); let there = ${room.camera.point}(uv) - ${room.middle};
    return vec4f(there, away) / select(1., 1e8, away > 1e8);
  }`
  const game = yield* play(Gpu.picture({ given: room, sees: { camera: [wall] }, show: told(value, 64) }), { size: four })
  yield* game.ready({ camera: null, middle: [0, 0, 0], walls: null })
  const flat = { kind: "orthographic", height: 20 } as const
  for (const middle of [[0, 0, 0], [5000.25, 0, -5000.5]] as const) for (const projection of [lens, flat]) {
    // The front of the wall is 15 before the camera, and it covers what is left of the middle.
    const [x, y, z] = middle, camera = straight([x + 3, y + 2, z + 10], projection)
    const says = tells(game.show({ camera, middle, walls: [{ at: [x + 3 - 50, y, z - 5.5] }] }), 64)
    for (const [u, v] of [[0.02, 0.03], [0.3, 0.7], [0.49, 0.5], [0.6, 0.2], [0.97, 0.98]] as const) {
      const [a, b] = middleOf(u, v), right = (2 * a - 1) * wide / high, above = 1 - 2 * b, k = Math.tan(0.5), wall = u < 0.5
      // Where the way through this pixel is after 15, and how long that way is.
      const [side, up, long] = projection === lens ? [right * k * 15, above * k * 15, Math.hypot(right * k, above * k, 1) * 15] : [right * 10, above * 10, 15]
      const right10 = projection === lens ? [side * 10 / long, up * 10 / long, -150 / long] : [0, 0, -10]
      near(says(u, v), wall ? [3 + side, 2 + up, -5, Math.hypot(side, up, 15)] : [...right10, 10], x ? 0.01 : 1e-4)
    }
  }
  expect(game.errors).toEqual([])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live.each(["smooth", "hard"] as const)("Gpu tells smoke how far behind it a wall is, with %s edges", edges => Effect.gen(function*() {
  const yard = Gpu.given({
    camera: Gpu.eye({ edges, size: screen }), boxes: Gpu.list({ at: "vec3f", size: "vec3f" }), puffs: Gpu.list({ at: "vec3f" }),
    mist: Gpu.list({ at: "vec3f" })
  })
  const box = Gpu.thing({ each: yard.boxes, shape: Gpu.box(), color: ({ uv }) => Gpu.wgsl`vec3f(0., ${uv}.x, .5)` })
  const smoke = Gpu.thing({ each: yard.puffs, shape: Gpu.square(), blend: "over", color: ({ behind }) => Gpu.wgsl`vec4f(1., 0., 0., saturate(${behind} / 8.))` })
  const mist = Gpu.thing({ each: yard.mist, shape: Gpu.square(), blend: "over", color: ({ mesh }) => Gpu.wgsl`vec4f(1., 0., 0., ${mesh.uv}.x)` })
  const see = (...things: readonly Gpu.Thing[]) => play(Gpu.picture({
    given: yard, sees: { camera: things }, show: told(Gpu.wgsl`fn value(uv: vec2f) -> vec4f { return ${yard.camera.pixel}(vec2u(uv * vec2f(96., 64.))); }`, 2)
  }), { size: four })
  // Steps of 1, 3 and 6 behind the smoke, one before it, and nothing at the right.
  const boxes = [[-4, -1], [-2, -3], [0, -6], [2, 2]].map(([x, front]) => ({ at: [x!, 0, front! - 0.5] as const, size: [2, 20, 1] as const }))
  const camera = straight([0, 0, 10], { kind: "orthographic", height: 8 }), at = [0, 0, 0] as const
  const game = yield* see(box, smoke), data = { camera, boxes, puffs: [{ at }], mist: null }
  yield* game.ready({ ...data, camera: null })
  // The smoke is one by one, so it is moved to each of them.
  for (const [x, alpha] of [[-4, 1 / 8], [-2, 3 / 8], [0, 6 / 8], [2, 0], [4, 1]] as const) {
    const says = tells(game.show({ ...data, puffs: [{ at: [x, 0, 0] }] }), 2), u = 0.5 + x / 12, [a] = middleOf(u, 0.5)
    const [green, blue, covered] = x === 4 ? [0, 0, 1] : [a, 0.5, 1]
    near(says(u, 0.5), [alpha, green * (1 - alpha), blue * (1 - alpha), covered], 2e-3)
  }
  // Away from the middle of a lens the way to the wall is longer.
  const [a, b] = middleOf(0.3, 0.3), k = Math.tan(0.5), long = Math.hypot((2 * a - 1) * k * wide / high, (1 - 2 * b) * k, 1)
  const wall = [{ at: [0, 0, -4.5], size: [100, 100, 1] }] as const, puffs = [{ at: [(2 * a - 1) * k * 15, (1 - 2 * b) * k * 10, 0] }] as const
  near(tells(game.show({ ...data, camera: straight([0, 0, 10], lens), boxes: wall, puffs }), 2)(0.3, 0.3).slice(0, 1), [4 * long / 8], 2e-3)
  expect(game.errors).toEqual([])
  // To be painted in two passes changes nothing for a thing that does not ask.
  const [one, two] = [yield* see(box, mist), yield* see(box, mist, smoke)], both = { ...data, puffs: null, mist: [{ at: [-2.6, 0.2, -2] }, { at }] } as const
  expect(apart(yield* one.ready(both), yield* two.ready(both), 0)).toBe(0)
  expect(two.errors).toEqual([])
}).pipe(Effect.scoped, Effect.provide(services)))

// ---- Motion

/** What an eye says of motion, in pixels, and how much its color covers. */
const drift = (camera: Gpu.Eye) => Gpu.wgsl`fn value(uv: vec2f) -> vec4f {
  return vec4f(${camera.moved}(uv) * vec2f(${Gpu.constant(screen)}), ${camera.pixel}(vec2u(uv * vec2f(${Gpu.constant(screen)}))).ar);
}`
/** Twelve of the world across the image and eight down it, so a unit is 8 pixels. */
const plain = (at: Three = [0, 0, 10]) => straight(at, { kind: "orthographic", height: 8 })

it.live.each(["smooth", "hard"] as const)("Gpu knows how far a camera has moved, with %s edges", edges => Effect.gen(function*() {
  const room = Gpu.given({ camera: Gpu.eye({ edges, size: screen }), walls: Gpu.list({ at: "vec3f" }) })
  const wall = Gpu.thing({ each: room.walls, shape: Gpu.box([100, 200, 1]), color: () => Gpu.wgsl`vec3f(1.)` })
  const game = yield* play(Gpu.picture({ given: room, sees: { camera: [wall] }, show: told(drift(room.camera), 64) }), { size: four })
  const look = (at: Three, turn = 0) => Camera3D.make({
    viewport: Viewport.make(...screen), eye: Vec3.make(...at), target: Vec3.make(at[0] + Math.sin(turn), at[1], at[2] - Math.cos(turn)),
    near: 0.5, far: 200, projection: lens
  })
  const focal = high / 2 / Math.tan(0.5), wallAt = (x: number, z: number) => [{ at: [x - 50, 0, z - 15.5] }] as const
  yield* game.ready({ camera: null, walls: null })
  for (const [x, z] of [[0, 0], [5000.25, -5000.5]] as const) {
    // Motion is kept in 16 bits, and 5,000 away from the origin the numbers of a place are rough.
    const off = x ? 0.02 : 5e-3, walls = wallAt(x, z)
    // What the first picture shows has not moved, and neither has what an eye sees that was not there.
    game.show({ camera: null, walls })
    near(tells(game.show({ camera: look([x, 0, z]), walls }), 64)(0.2, 0.3), [0, 0, 1, 1], 1e-3)
    // To the right and up. The wall goes left and down, and what is very far away stays.
    const says = tells(game.show({ camera: look([x + 0.5, 0.25, z]), walls }), 64)
    near(says(0.2, 0.3), [-0.5 * focal / 15, 0.25 * focal / 15, 1, 1], off)
    near(says(0.8, 0.3), [0, 0, 0, 0], off)
    // Towards it, so all of it goes away from the middle.
    const [u, v] = middleOf(0.2, 0.3), at = (u - 0.5) * wide, down = (v - 0.5) * high
    near(tells(game.show({ camera: look([x + 0.5, 0.25, z - 3]), walls }), 64)(0.2, 0.3), [at * (1 - 12 / 15), down * (1 - 12 / 15), 1, 1], off)
    // Around the upright. A place `at` pixels right of the middle was seen 0.1 further to the left before, near or far.
    const turned = tells(game.show({ camera: look([x + 0.5, 0.25, z - 3], 0.1), walls }), 64)
    for (const [u, v, covered] of [[0.15, 0.3, 1], [0.8, 0.7, 0], [0.98, 0.02, 0]] as const) {
      const [a, b] = middleOf(u, v), x = (a - 0.5) * wide, y = (b - 0.5) * high, angle = Math.atan2(x, focal) + 0.1
      const before = [Math.tan(angle) * focal, y * Math.cos(angle - 0.1) / Math.cos(angle)]
      near(turned(u, v), [x - before[0]!, y - before[1]!, covered, covered], off)
    }
  }
  expect(game.errors).toEqual([])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live.each(["smooth", "hard"] as const)("Gpu knows how far each thing has moved, with %s edges", edges => Effect.gen(function*() {
  const yard = Gpu.given({
    camera: Gpu.eye({ edges, size: screen }), sway: "f32", puff: "f32",
    boxes: Gpu.list({ at: "vec3f", turn: "angle", size: "vec3f" }), flags: Gpu.list({ at: "vec3f" }), puffs: Gpu.list({ at: "vec3f" })
  })
  const box = Gpu.thing({ each: yard.boxes, shape: Gpu.box(), color: () => Gpu.wgsl`vec3f(1.)` })
  const flag = Gpu.thing({
    each: yard.flags, shape: Gpu.box(), moves: 9, color: () => Gpu.wgsl`vec3f(1.)`,
    corner: ({ mesh, place }) => Gpu.wgsl`${place}(${mesh.position}) + vec3f(0., ${yard.sway}, 0.)`
  })
  const smoke = (blend: "over" | "add") => Gpu.thing({
    each: yard.puffs, shape: Gpu.square(), blend, moves: 9, color: () => Gpu.wgsl`vec4f(1., 1., 1., .25)`,
    corner: ({ mesh, place }) => Gpu.wgsl`${place}(${mesh.position}) + vec3f(${yard.puff}, 0., 0.)`
  })
  const see = (...things: readonly Gpu.Thing[]) => play(Gpu.picture({
    given: yard, sees: { camera: things }, show: told(drift(yard.camera), 64)
  }), { size: four })
  const used = census(), game = yield* see(box, flag, smoke("over"))
  type Data = Gpu.Data<typeof yard>
  const row = (id: string, at: Three, more: { turn?: number; size?: Three } = {}) => ({ id, at, turn: 0, size: [1, 1, 1] as const, ...more })
  const a = row("a", [-4, 0, 0]), b = row("b", [-1, 0, 0]), c = row("c", [2, 0, 0], { size: [2, 2, 1] })
  let data: Data = { camera: null, sway: 0, puff: 0, boxes: [a, b, c], flags: [{ at: [-4, -2, 0] }], puffs: null }
  yield* game.ready(data)
  const show = (next: Partial<Data>) => tells(game.show(data = { ...data, ...next }), 64)
  /** What is seen at a place of the world. */
  const at = (says: ReturnType<typeof tells>, x: number, y: number) => says(0.5 + x / 12, 0.5 - y / 8)
  const still = [0, 0, 1, 1]
  let says = show({ camera: plain() })
  for (const x of [-4, -1, 2]) near(at(says, x, 0), still, 1e-4)
  // One moves, one turns by 0.1 and grows, and one stays.
  const b2 = row("b", [-0.75, 0.5, 0]), c2 = row("c", [2, 0, 0], { turn: 0, size: [3, 2, 1] })
  says = show({ boxes: [a, b2, c2] })
  near(at(says, -4, 0), still, 1e-4)
  near(at(says, -0.75, 0.5), [2, -4, 1, 1], 5e-3)
  // Right of its middle at 2 by `x`, it was two thirds of that.
  const [u] = middleOf(0.5 + 2.9 / 12, 0.5), x = u * 12 - 6 - 2
  near(at(says, 2.9, 0), [x * 8 / 3, 0, 1, 1], 5e-3)
  // When all has stopped, it is painted once more to say so, and then not again.
  says = show({})
  for (const [x, y] of [[-4, 0], [-0.75, 0.5], [2.9, 0]] as const) near(at(says, x, y), still, 1e-4)
  used.since()
  game.show(data)
  expect(used.since()).toMatchObject({ submits: 0, uploaded: 0 })

  // The first row goes and the last one takes its place, while it moves. The one between them stays.
  const c3 = row("c", [2, -0.5, 0], { size: [3, 2, 1] })
  says = show({ boxes: [b2, c3] })
  near(at(says, 2, 0), [0, 4, 1, 1], 5e-3)
  near(at(says, -0.75, 0.5), still, 1e-4)
  near(at(says, -4, 0), [0, 0, 0, 0], 1e-4)
  // It moves again right after it has got its new number. One that is new has not moved.
  const c4 = row("c", [2.25, -0.5, 0], { size: [3, 2, 1] }), d = row("d", [-4, 1, 0])
  says = show({ boxes: [b2, c4, d] })
  near(at(says, 2, 0), [2, 0, 1, 1], 5e-3)
  near(at(says, -4, 1), still, 1e-4)
  says = show({})
  for (const [x, y] of [[2, 0], [-4, 1]] as const) near(at(says, x, y), still, 1e-4)

  // A corner that follows a number.
  says = show({ sway: 0.25 })
  near(at(says, -4, -2), [0, -2, 1, 1], 5e-3)
  near(at(says, -0.75, 0.5), still, 1e-4)
  near(at(show({ sway: 0.75 }), -4, -1.5), [0, -4, 1, 1], 5e-3)
  near(at(show({}), -4, -1.5), still, 1e-4)
  used.since()
  game.show(data)
  expect(used.since()).toMatchObject({ submits: 0, uploaded: 0 })

  // Smoke that covers a quarter: over a box that stands still, and over nothing while the camera moves.
  show({ puffs: [{ at: [2, 0, 3] }, { at: [-2, 3, 3] }] })
  near(at(show({ puff: 0.25 }), 2.25, 0), [0.25 * 2, 0, 1, 1], 5e-3)
  near(at(show({ camera: plain([0.5, 0, 10]) }), 1.75, 0), [-4, 0, 1, 1], 5e-3)
  show({ puffs: null, camera: plain() })
  show({})
  // What only shines does not say how what is behind it moves.
  const bright = yield* see(box, smoke("add"))
  yield* bright.ready({ ...data, puffs: [{ at: [2, 0, 3] }] })
  near(at(tells(bright.show({ ...data, puffs: [{ at: [2, 0, 3] }], puff: 0.5, boxes: [b2, c3] }), 64), 2.75, 0), [-2, 0, 1, 1.25], 5e-3)
  expect([...game.errors, ...bright.errors]).toEqual([])
}).pipe(Effect.scoped, Effect.provide(services)))
