/** Depth, motion, memory and rows from shaders of `@arcadekit/gpu`, read back as numbers and pixels from a real WebGPU device. */
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Camera3D, Viewport } from "arcadekit/camera"
import { Vec3 } from "arcadekit/math"
import { Gpu } from "@arcadekit/gpu"
import { services } from "../surfaces.ts"
import { apart, play, screen, type Shot } from "./gpu-pictures.ts"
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
