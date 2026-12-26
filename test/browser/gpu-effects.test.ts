/** Depth, motion, memory and rows from shaders of `@arcadekit/gpu`, read back as numbers and pixels from a real WebGPU device. */
import { expect, it, vi } from "@effect/vitest"
import { Effect } from "effect"
import { Node, Node3D } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Gpu } from "@arcadekit/gpu"
import { present, presentUntil, services, stage } from "../surfaces.ts"
import { type data, fountain, picture } from "../gpu-effects.contract.ts"
import { apart, below, bitmap, census, devices, facing, fault, painted, play, refused, room, screen, Shot, white } from "./gpu-pictures.ts"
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
/** The size of the canvas for `told`: four pictures of `screen` beside each other. */
const four = [wide * 4, high] as const
/**
 * Shows four numbers for each pixel of `screen`, one in each quarter of the canvas. A pixel has 24 bits for a number between
 * `-most` and `most`. `value` is a function of `uv` that returns a `vec4f`. The first pixel says how far `camera` has shifted.
 */
const told = (value: Gpu.Hole, most: number, camera?: Gpu.Eye) => Gpu.paint({ name: "told", color: ({ pixel }) => Gpu.wgsl`
  let size = vec2u(${Gpu.constant(screen)});
  let uv = (vec2f(${pixel} % size) + .5) / vec2f(size); let part = ${pixel}.x / size.x;
  var n = ${value}(uv)[part] / ${Gpu.constant(most)};
  if (all(${pixel} % size == vec2u(0u))) { n = vec4f(${camera ? camera.shift : Gpu.constant([0, 0])} * 64., 0., 0.)[part]; }
  let k = u32(clamp(round(n * 8388607.) + 8388608., 0., 16777215.));
  return vec4f(${byte}(k >> 16u), ${byte}((k >> 8u) & 255u), ${byte}(k & 255u), 1.);` })
/** What `told` says at a place of `screen`. */
const tells = (shot: Shot, most: number) => (x: number, y: number) =>
  [0, 1, 2, 3].map(k => {
    const [r, g, b] = shot.at((Math.floor(x * wide) + 0.5 + k * wide) / shot.width, (Math.floor(y * high) + 0.5) / shot.height)
    return ((r! * 65536 + g! * 256 + b!) - 8388608) / 8388607 * most
  }) as unknown as Four
/** What place a pixel shows, for the pixel that `x` and `y` lie in. That is its middle, unless the image is shifted. */
function middleOf(x: number, y: number, shot?: Shot) {
  const [right, down] = shot ? tells(shot, 1 / 64)(0, 0) : [0, 0]
  return [(Math.floor(x * wide) + 0.5) / wide - right, (Math.floor(y * high) + 0.5) / high - down] as const
}
function near(found: readonly number[], right: readonly number[], off: number) {
  expect(found.map((n, i) => Math.abs(n - right[i]!) <= off ? "" : `${n} is not ${right[i]}`).join(" ").trim()).toBe("")
}

// ---- Depth

/** Straight along -z, so a wall that faces it is equally deep everywhere. */
const straight = (at: Three, projection: Gpu.Camera["projection"], near = 0.5): Gpu.Camera => ({
  eye: at, target: [at[0], at[1], at[2] - 1], near, far: 200, projection
})
const lens = { kind: "perspective", fov: 1 } as const

it.live.each(["smooth", "hard", "shifting"] as const)("Gpu knows how far away it is and where, with %s edges", edges => Effect.gen(function*() {
  const room = Gpu.given({ camera: Gpu.eye({ edges, size: screen }), middle: "vec3f", walls: Gpu.list({ at: "vec3f" }) })
  const wall = Gpu.thing({ each: room.walls, shape: Gpu.box([100, 200, 1]), color: () => Gpu.wgsl`vec3f(1.)` })
  // What is very far is brought near again, so that it fits.
  const value = Gpu.wgsl`fn value(uv: vec2f) -> vec4f {
    let away = ${room.camera.away}(uv); let there = ${room.camera.point}(uv) - ${room.middle};
    return vec4f(there, away) / select(1., 1e8, away > 1e8);
  }`
  const game = yield* play(Gpu.picture({ given: room, sees: { camera: [wall] }, show: told(value, 64, room.camera) }), { size: four })
  yield* game.ready({ camera: null, middle: [0, 0, 0], walls: null })
  const flat = { kind: "orthographic", height: 20 } as const
  for (const middle of [[0, 0, 0], [5000.25, 0, -5000.5]] as const) for (const projection of [lens, flat]) {
    // The front of the wall is 15 before the camera, and it covers what is left of the middle.
    const [x, y, z] = middle, camera = straight([x + 3, y + 2, z + 10], projection)
    const shot = game.show({ camera, middle, walls: [{ at: [x + 3 - 50, y, z - 5.5] }] }), says = tells(shot, 64)
    for (const [u, v] of [[0.02, 0.03], [0.3, 0.7], [0.49, 0.5], [0.6, 0.2], [0.97, 0.98]] as const) {
      const [a, b] = middleOf(u, v, shot), right = (2 * a - 1) * wide / high, above = 1 - 2 * b, k = Math.tan(0.5), wall = u < 0.5
      // Where the way through this pixel is after 15, and how long that way is.
      const [side, up, long] = projection === lens ? [right * k * 15, above * k * 15, Math.hypot(right * k, above * k, 1) * 15] : [right * 10, above * 10, 15]
      const right10 = projection === lens ? [side * 10 / long, up * 10 / long, -150 / long] : [0, 0, -10]
      near(says(u, v), wall ? [3 + side, 2 + up, -5, Math.hypot(side, up, 15)] : [...right10, 10], x ? 0.01 : 1e-4)
    }
  }
  expect(game.errors).toEqual([])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live.each(["smooth", "hard", "shifting"] as const)("Gpu tells smoke how far behind it a wall is, with %s edges", edges => Effect.gen(function*() {
  const yard = Gpu.given({
    camera: Gpu.eye({ edges, size: screen }), boxes: Gpu.list({ at: "vec3f", size: "vec3f" }), puffs: Gpu.list({ at: "vec3f" }),
    mist: Gpu.list({ at: "vec3f" })
  })
  const box = Gpu.thing({ each: yard.boxes, shape: Gpu.box(), color: ({ uv }) => Gpu.wgsl`vec3f(0., ${uv}.x, .5)` })
  const smoke = Gpu.thing({ each: yard.puffs, shape: Gpu.square(), blend: "over", color: ({ behind }) => Gpu.wgsl`vec4f(1., 0., 0., saturate(${behind} / 8.))` })
  const mist = Gpu.thing({ each: yard.mist, shape: Gpu.square(), blend: "over", color: ({ mesh }) => Gpu.wgsl`vec4f(1., 0., 0., ${mesh.uv}.x)` })
  const see = (...things: readonly Gpu.Thing[]) => play(Gpu.picture({
    given: yard, sees: { camera: things }, show: told(Gpu.wgsl`fn value(uv: vec2f) -> vec4f { return ${yard.camera.pixel}(vec2u(uv * vec2f(96., 64.))); }`, 2, yard.camera)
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
  const k = Math.tan(0.5), [a, b] = middleOf(0.3, 0.3)
  const wall = [{ at: [0, 0, -4.5], size: [100, 100, 1] }] as const, puffs = [{ at: [(2 * a - 1) * k * 15, (1 - 2 * b) * k * 10, 0] }] as const
  const shot = game.show({ ...data, camera: straight([0, 0, 10], lens), boxes: wall, puffs }), [c, d] = middleOf(0.3, 0.3, shot)
  const long = Math.hypot((2 * c - 1) * k * wide / high, (1 - 2 * d) * k, 1)
  near(tells(shot, 2)(0.3, 0.3).slice(0, 1), [4 * long / 8], 2e-3)
  expect(game.errors).toEqual([])
  // To be painted in two passes changes nothing for a thing that does not ask.
  const [one, two] = [yield* see(box, mist), yield* see(box, mist, smoke)], both = { ...data, puffs: null, mist: [{ at: [-2.6, 0.2, -2] }, { at }] } as const
  expect(apart(yield* one.ready(both), yield* two.ready(both), 0)).toBe(0)
  expect(two.errors).toEqual([])
}).pipe(Effect.scoped, Effect.provide(services)))

// ---- Motion

/** What an eye says of motion, in pixels, and then the alpha and the red of its color. */
const drift = (camera: Gpu.Eye) => Gpu.wgsl`fn value(uv: vec2f) -> vec4f {
  return vec4f(${camera.moved}(uv) * vec2f(${Gpu.constant(screen)}), ${camera.pixel}(vec2u(uv * vec2f(${Gpu.constant(screen)}))).ar);
}`
/** Twelve of the world across the image and eight down it, so a unit is 8 pixels. */
const plain = (at: Three = [0, 0, 10]) => straight(at, { kind: "orthographic", height: 8 })

it.live.each(["smooth", "hard", "shifting"] as const)("Gpu knows how far a camera has moved, with %s edges", edges => Effect.gen(function*() {
  const room = Gpu.given({ camera: Gpu.eye({ edges, size: screen }), walls: Gpu.list({ at: "vec3f" }) })
  const wall = Gpu.thing({ each: room.walls, shape: Gpu.box([100, 200, 1]), color: () => Gpu.wgsl`vec3f(1.)` })
  const game = yield* play(Gpu.picture({ given: room, sees: { camera: [wall] }, show: told(drift(room.camera), 64, room.camera) }), { size: four })
  const look = (at: Three, turn = 0): Gpu.Camera => ({
    eye: at, target: [at[0] + Math.sin(turn), at[1], at[2] - Math.cos(turn)],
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
    const closer = game.show({ camera: look([x + 0.5, 0.25, z - 3]), walls })
    const [u, v] = middleOf(0.2, 0.3, closer), at = (u - 0.5) * wide, down = (v - 0.5) * high
    near(tells(closer, 64)(0.2, 0.3), [at * (1 - 12 / 15), down * (1 - 12 / 15), 1, 1], off)
    // Around the upright. What is `x` pixels right of the middle was 0.1 further to the right before, near or far.
    const turned = game.show({ camera: look([x + 0.5, 0.25, z - 3], 0.1), walls })
    for (const [u, v, covered] of [[0.15, 0.3, 1], [0.8, 0.7, 0], [0.98, 0.02, 0]] as const) {
      const [a, b] = middleOf(u, v, turned), x = (a - 0.5) * wide, y = (b - 0.5) * high, angle = Math.atan2(x, focal) + 0.1
      const before = [Math.tan(angle) * focal, y * Math.cos(angle - 0.1) / Math.cos(angle)]
      near(tells(turned, 64)(u, v), [x - before[0]!, y - before[1]!, covered, covered], off)
    }
  }
  expect(game.errors).toEqual([])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live.each(["smooth", "hard", "shifting"] as const)("Gpu knows how far each thing has moved, with %s edges", edges => Effect.gen(function*() {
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
    given: yard, sees: { camera: things }, show: told(drift(yard.camera), 64, yard.camera)
  }), { size: four })
  const used = census(), game = yield* see(box, flag, smoke("over"))
  type Data = Gpu.Data<typeof yard>
  const row = (id: string, at: Three, more: { turn?: number; size?: Three } = {}) => ({ id, at, turn: 0, size: [1, 1, 1] as const, ...more })
  const a = row("a", [-4, 0, 0]), b = row("b", [-1, 0, 0]), c = row("c", [2, 0, 0], { size: [2, 2, 1] })
  let data: Data = { camera: null, sway: 0, puff: 0, boxes: [a, b, c], flags: [{ at: [-4, -2, 0] }], puffs: null }
  yield* game.ready(data)
  let shot!: Shot
  const show = (next: Partial<Data>) => tells(shot = game.show(data = { ...data, ...next }), 64)
  /** What is seen at a place of the world. */
  const at = (says: ReturnType<typeof tells>, x: number, y: number) => says(0.5 + x / 12, 0.5 - y / 8)
  const still = [0, 0, 1, 1]
  let says = show({ camera: plain() })
  for (const x of [-4, -1, 2]) near(at(says, x, 0), still, 1e-4)
  // One moves, one grows, and one stays.
  const b2 = row("b", [-0.75, 0.5, 0]), c2 = row("c", [2, 0, 0], { turn: 0, size: [3, 2, 1] })
  says = show({ boxes: [a, b2, c2] })
  near(at(says, -4, 0), still, 1e-4)
  near(at(says, -0.75, 0.5), [2, -4, 1, 1], 5e-3)
  // Right of its middle at 2 by `x`, it was two thirds of that.
  const [u] = middleOf(0.5 + 2.9 / 12, 0.5, shot), x = u * 12 - 6 - 2
  near(at(says, 2.9, 0), [x * 8 / 3, 0, 1, 1], 5e-3)
  // One turns by 0.5, and shows its front half a unit before its middle.
  says = show({ boxes: [row("a", [-4, 0, 0], { turn: 0.5 }), b2, c2] })
  const x2 = middleOf(0.5 - 4 / 12, 0.5, shot)[0] * 12 - 6 + 4
  near(at(says, -4, 0), [(x2 - (x2 - 0.5 * Math.sin(0.5)) / Math.cos(0.5)) * 8, 0, 1, 1], 5e-3)
  show({ boxes: [a, b2, c2] })
  // When all has stopped, it is painted once more to say so, and then not again.
  says = show({})
  for (const [x, y] of [[-4, 0], [-0.75, 0.5], [2.9, 0]] as const) near(at(says, x, y), still, 1e-4)
  const rests = () => {
    used.since()
    game.show(data)
    // Shifting edges never rest.
    if (edges !== "shifting") expect(used.since()).toMatchObject({ submits: 0, uploaded: 0 })
  }
  rests()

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
  rests()

  // Smoke that covers a quarter. It moves over a box, and then the camera moves past the box and past smoke before nothing.
  show({ puffs: [{ at: [2, 0, 3] }, { at: [-2, 3, 3] }] })
  near(at(show({ puff: 0.25 }), 2.25, 0), [0.25 * 2, 0, 1, 1], 5e-3)
  says = show({ camera: plain([0.5, 0, 10]) })
  near(at(says, 1.75, 0), [-4, 0, 1, 1], 5e-3)
  near(at(says, -2.25, 3), [-4, 0, 0.25, 0.25], 5e-3)
  show({ puffs: null, camera: plain() })
  show({})
  // What only shines leaves the motion of what is behind it alone.
  const bright = yield* see(box, smoke("add"))
  yield* bright.ready({ ...data, puffs: [{ at: [2, 0, 3] }] })
  near(at(tells(bright.show({ ...data, puffs: [{ at: [2, 0, 3] }], puff: 0.5, boxes: [b2, c3] }), 64), 2.75, 0), [-2, 0, 1, 1.25], 5e-3)
  expect([...game.errors, ...bright.errors]).toEqual([])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu knows how far the row of a node has moved with it", () => Effect.gen(function*() {
  const yard = Gpu.given({ camera: Gpu.eye({ edges: "hard", size: screen }), boxes: Gpu.list({ at: "vec3f" }) })
  const box = Gpu.thing({ each: yard.boxes, shape: Gpu.box(), color: () => Gpu.wgsl`vec3f(1.)` })
  const loaded = yield* Gpu.load(Gpu.picture({ given: yard, sees: { camera: [box] }, show: told(drift(yard.camera), 64) }))
  const element = yield* stage, at = { cart: [-3, 0, 0], tree: [3, 0, 0] } as Record<"cart" | "tree", Three>
  let gone = false
  class Stands extends Node.Service<Stands>()("Stands", { make: Effect.fnUntraced(function*({ name }: { readonly name: "cart" | "tree" }) {
    const place = yield* Node3D.place({ x: at[name][0], y: at[name][1], z: at[name][2] })
    yield* Node.process(Effect.suspend(() => place.update(pose => ({ ...pose, x: at[name][0], y: at[name][1], z: at[name][2] }))))
    yield* Gpu.row(yard.boxes, {})
  }) }) {}
  const handle = yield* Browser.attach(Browser.surface(room(Effect.gen(function*() {
    const carts = yield* Node.group("Carts", Stands)
    yield* carts.spawn({ name: "cart" })
    yield* Stands.add("Tree", { name: "tree" })
    yield* Node.process(Effect.suspend(() => gone ? carts.free() : Effect.void))
    yield* Gpu.show(loaded, { camera: plain(), boxes: Gpu.fromNodes })
  })), { size: four }), element)
  const canvas = () => element.querySelector("canvas")
  yield* presentUntil(handle, () => painted(canvas()) > 0)
  let time = 1000
  const show = Effect.gen(function*() {
    yield* handle.tick
    present(handle, time += 1000)
    const says = tells(Shot.of(canvas()!), 64)
    return (x: number, y: number) => says(0.5 + x / 12, 0.5 - y / 8)
  })
  yield* show
  at.cart = [-2.75, 0.5, 0]
  let says = yield* show
  near(says(-2.75, 0.5), [2, -4, 1, 1], 5e-3)
  near(says(3, 0), [0, 0, 1, 1], 1e-4)
  // The tree takes the place of the cart in the list, and has not moved.
  gone = true
  says = yield* show
  near(says(-2.75, 0.5), [0, 0, 0, 0], 1e-4)
  near(says(3, 0), [0, 0, 1, 1], 1e-4)
  gone = false
  at.tree = [3, 0.25, 0]
  near((yield* show)(3, 0), [0, -2, 1, 1], 5e-3)
}).pipe(Effect.provide(Gpu.layer), Effect.scoped, Effect.provide(services)))

it.live("Gpu knows how far a particle has moved, also when another one before it is gone", () => Effect.gen(function*() {
  const yard = Gpu.given({ camera: Gpu.eye({ edges: "hard", size: screen }), sparks: Gpu.list({ at: "vec3f" }) })
  const box = Gpu.thing({ each: yard.sparks, shape: Gpu.box(), color: () => Gpu.wgsl`vec3f(1.)` })
  const loaded = yield* Gpu.load(Gpu.picture({ given: yard, sees: { camera: [box] }, show: told(drift(yard.camera), 64) }))
  const element = yield* stage
  let burst: (x: number, y: number) => Effect.Effect<void>
  const handle = yield* Browser.attach(Browser.surface(room(Effect.gen(function*() {
    const sparks = yield* Gpu.particles(yard.sparks, {
      capacity: 9, lifetime: [6, 6], speed: [0.25, 0.25], direction: { x: 1, y: 0, z: 0 }, spread: 0, size: [1, 1], row: at => ({ at })
    })
    burst = (x, y) => sparks.burst(1, { x, y, z: 0 })
    yield* Gpu.show(loaded, { camera: plain(), sparks: Gpu.fromNodes })
  })), { size: four }), element)
  const canvas = () => element.querySelector("canvas")
  yield* presentUntil(handle, () => painted(canvas()) > 0)
  let time = 1000, dies = 0
  const show = Effect.gen(function*() {
    yield* handle.tick
    present(handle, time += 1000)
    const says = tells(Shot.of(canvas()!), 64)
    return (x: number, y: number) => says(0.5 + x / 12, 0.5 - y / 8)
  })
  yield* burst!(-4, 2)
  yield* show
  yield* burst!(-4, -2)
  let says = yield* show
  for (let step = 1; step < 6; step++) {
    says = yield* show
    near(says(-4 + step / 4, -2), [2, 0, 1, 1], 5e-3)
    if (says(-3.75 + step / 4, 2)[2] === 0) dies++
  }
  expect(dies).toBeGreaterThan(0)
}).pipe(Effect.provide(Gpu.layer), Effect.scoped, Effect.provide(services)))

it.live("Gpu does not ask what a row that is new was before", () => Effect.gen(function*() {
  const room = Gpu.given({
    camera: Gpu.eye({ edges: "hard", size: screen }), time: "f32", bones: Gpu.table({ off: "vec3f" }),
    puffs: Gpu.list({ at: "vec3f", born: "f32", bone: "u32" })
  })
  const made = Gpu.rows({
    name: "made", many: 1, fields: { at: "vec3f", born: "f32", bone: "u32" },
    make: ({ row }) => Gpu.wgsl`${row.at} = vec3f(3., 0., 0.); ${row.born} = 3.; ${row.bone} = 1u; return ${room.time} >= 3.;`
  })
  // Before it was born, the root of its age is no number, and its bone belonged to something else.
  const corner = (position: Gpu.Value<"vec3f">, each: { readonly at: Gpu.Value<"vec3f">; readonly born: Gpu.Value<"f32">; readonly bone: Gpu.Value<"u32"> }) =>
    Gpu.wgsl`return ${position} * 4. + ${each.at} + vec3f(sqrt(${room.time} - ${each.born}), 0., 0.) + ${room.bones.read.off}(${each.bone});`
  const shape = Gpu.square(), color = () => Gpu.wgsl`vec3f(1.)`
  const puffs = Gpu.thing({ each: room.puffs, shape, color, moves: "anywhere", corner: ({ mesh, each }) => corner(mesh.position, each) })
  const drops = Gpu.thing({ each: made, shape, color, moves: "anywhere", corner: ({ mesh, each }) => corner(mesh.position, each) })
  const game = yield* play(Gpu.picture({ given: room, sees: { camera: [puffs, drops] }, show: told(drift(room.camera), 64) }), { size: four })
  const at = (time: number, x: number, there = true): Gpu.Data<typeof room> => ({
    camera: plain([x, 0, 10]), time, bones: { off: Float32Array.of(0, 0, 0, there ? 0 : 9, 0, 0) },
    puffs: there ? [{ at: [-3, 0, 0], born: 3, bone: 1 }] : []
  })
  yield* game.ready(at(2, 0, false))
  const both = (data: ReturnType<typeof at>, right: readonly number[]) => {
    const says = tells(game.show(data), 64)
    for (const x of [0.25, 0.75]) near(says(x, 0.5), right, 5e-3)
  }
  // Only the eye has moved, by half a meter, and then only they have.
  both(at(3, 0.5), [-4, 0, 1, 1])
  both(at(3.25, 0.5), [4, 0, 1, 1])
  both(at(3.25, 0.5), [0, 0, 1, 1])
  expect(game.errors).toEqual([])
}).pipe(Effect.scoped, Effect.provide(services)))

// ---- Shifting edges, and what was before

it.live("Gpu shifts an image by less than a pixel, each time to another place, and says how far", () => Effect.gen(function*() {
  const room = Gpu.given({ camera: Gpu.eye({ edges: "shifting", size: screen }), sun: Gpu.eye({ size: [64, 64] }), walls: Gpu.list({ at: "vec3f" }) })
  // Its color says where it is in the world.
  const wall = Gpu.thing({
    each: room.walls, shape: Gpu.box([100, 100, 1]), color: ({ at, normal }) => Gpu.wgsl`vec3f(${at}.xy, ${room.sun.lit}(${at}, ${normal}))`
  })
  const seen = (value: Gpu.Wgsl, most: number) => Effect.gen(function*() {
    const game = yield* play(Gpu.picture({ given: room, sees: { camera: [wall], sun: [wall] }, show: told(value, most) }), { size: four })
    const data = { camera: plain(), sun: { sun: [0, 0, 1], around: [0, 0, 0], reach: 8 }, walls: [{ at: [0, 0, -0.5] }] } as const
    yield* game.ready(data)
    return { ...game, next: (more: Partial<Gpu.Data<typeof room>> = {}) => tells(game.show({ ...data, ...more }), most) }
  })
  const all = census(), still = Gpu.paint({ name: "still", size: [4, 4], color: () => Gpu.wgsl`vec4f(${room.camera.at}, 1.)` })
  const shifts = yield* seen(Gpu.wgsl`fn value(uv: vec2f) -> vec4f {
    return vec4f(${room.camera.shift} * ${room.camera.size}, ${room.camera}(uv).b, ${still}(uv).a);
  }`, 1)
  shifts.next()
  all.since()
  const places = Array.from({ length: 17 }, () => shifts.next()(0.5, 0.5).slice(0, 2))
  // Painted are what the camera sees, the paint that shows it and the canvas. No shift changes the map of the sun, or a paint
  // that only wants to know where the camera is.
  expect(all.since()).toMatchObject({ maps: 0, passes: 17 * 3, made: 0, groups: 0, bundles: 0, submits: 17 })
  near(places[16]!, places[0]!, 1e-6)
  expect(new Set(places.slice(0, 16).map(place => place.map(n => n.toFixed(4)).join(" "))).size).toBe(16)
  for (const axis of [0, 1]) {
    const along = places.slice(0, 16).map(place => place[axis]!)
    expect(Math.max(...along.map(Math.abs))).toBeLessThanOrEqual(0.5)
    // They fill the pixel evenly.
    for (const part of [0, 1, 2, 3]) expect(Math.abs(along.filter(n => Math.floor((n + 0.5) * 4) === part).length - 4)).toBeLessThan(2)
  }
  // An eye that is not there has no shift, and nothing is painted for it.
  near(shifts.next({ camera: null })(0.5, 0.5), [0, 0, 0, 1], 1e-6)
  all.since()
  shifts.next({ camera: null })
  expect(all.since().submits).toBe(0)

  // What would be at `u` is at `u + shift`, and `point` knows it.
  const world = yield* seen(Gpu.wgsl`fn value(uv: vec2f) -> vec4f {
    let here = ${room.camera.pixel}(vec2u(uv * ${room.camera.size})).xy;
    return vec4f(${room.camera}(uv + ${room.camera.shift}).xy, ${room.camera.point}(uv).xy - here);
  }`, 8)
  const [u, v] = middleOf(0.3, 0.7), place = [u * 12 - 6, 4 - v * 8]
  for (let i = 0; i < 6; i++) near(world.next()(0.3, 0.7), [...place, 0, 0], 4e-3)
  expect([...shifts.errors, ...world.errors]).toEqual([])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu makes smooth edges out of many shifted pictures", () => Effect.gen(function*() {
  const [eyes, fine] = [{ edges: "shifting", size: screen }, { edges: "hard", size: [wide * 8, high * 8] }] as const
  const room = Gpu.given({ camera: Gpu.eye(eyes), large: Gpu.eye(fine), tries: "f32", boxes: Gpu.list({ at: "vec3f", turn: "quat", size: "vec3f" }) })
  const box = Gpu.thing({ each: room.boxes, shape: Gpu.box(), color: () => Gpu.wgsl`vec3f(1.)` })
  const settled = Gpu.paint({
    name: "settled", size: screen,
    color: ({ pixel, before }) => Gpu.wgsl`mix(${before.pixel}(${pixel}), ${room.camera.pixel}(${pixel}), 1. / ${room.tries})`
  })
  const shrunk = Gpu.paint({ name: "shrunk", size: screen, color: ({ pixel }) => Gpu.wgsl`
    var sum = vec4f(0.);
    for (var i = 0u; i < 64u; i++) { sum += ${room.large.pixel}(${pixel} * 8u + vec2u(i % 8u, i / 8u)); }
    return sum / 64.;` })
  const value = Gpu.wgsl`fn value(uv: vec2f) -> vec4f { return vec4f(${settled}(uv).a, ${shrunk}(uv).a, ${room.camera}(uv).a, 0.); }`
  const game = yield* play(Gpu.picture({ given: room, sees: { camera: [box], large: [box] }, show: told(value, 1) }), { size: four })
  const tilted = (angle: number) => ({ x: 0, y: 0, z: Math.sin(angle / 2), w: Math.cos(angle / 2) })
  const data = (tries: number) => ({
    camera: plain(), large: plain(), tries,
    boxes: [{ at: [-2, 0, 0], turn: tilted(0.2), size: [5, 5, 1] }, { at: [3, 0.3, 0], turn: tilted(-0.9), size: [3, 0.2, 1] }] as const
  })
  yield* game.ready({ ...data(1), camera: null })
  let shot!: Shot
  for (let i = 1; i <= 64; i++) shot = game.show(data(i))
  const says = tells(shot, 1)
  let [worst, rough, all, allRough] = [0, 0, 0, 0]
  for (let y = 0; y < high; y++) for (let x = 0; x < wide; x++) {
    const [settled, right, hard] = says((x + 0.5) / wide, (y + 0.5) / high)
    worst = Math.max(worst, Math.abs(settled - right))
    rough = Math.max(rough, Math.abs(hard - right))
    all += Math.abs(settled - right)
    allRough += Math.abs(hard - right)
  }
  expect(rough).toBeGreaterThan(0.4)
  expect(worst).toBeLessThan(0.2)
  expect(all).toBeLessThan(allRough / 5)
  expect(game.errors).toEqual([])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu remembers what a paint was before, until its size changes", () => Effect.gen(function*() {
  const all = census(), world = Gpu.given({ light: "f32" })
  const counts = Gpu.paint({ name: "counts", color: ({ pixel, before }) => Gpu.wgsl`${before.pixel}(${pixel}) + vec4f(1., f32(${pixel}.x), 0., 0.)` })
  // One pixel that comes closer to the light by half each time.
  const eased = Gpu.paint({
    name: "eased", size: [1, 1], color: ({ uv, before }) => Gpu.wgsl`vec4f(vec3f(mix(${before}(${uv}).r, ${world.light}, .5)), 1.)`
  })
  const show = told(Gpu.wgsl`fn value(uv: vec2f) -> vec4f {
    return vec4f(${counts.pixel}(vec2u(1u, 0u)).xy, ${eased}(uv).r, ${counts.size}.x);
  }`, 1024)
  const game = yield* play(Gpu.picture({ given: world, sees: {}, show }), { size: "fill" })
  const resize = (width: number) => { game.element.style.cssText = `position:fixed;left:0;top:0;width:${width}px;height:${high}px` }
  resize(four[0])
  let count = 0, light = 0
  const look = (to: number) => tells(game.show({ light: to }), 1024)(0.5, 0.5)
  const next = (to: number) => {
    const [n, sum, eased] = look(to)
    light = (light + to) / 2
    near([n, sum, eased], [++count, count, light], 2e-2)
  }
  near(tells(yield* game.ready({ light: 0 }), 1024)(0.5, 0.5).slice(0, 3), [1, 1, 0], 1e-3)
  // A canvas that fills its element paints again by itself when that has another size, so more pictures may come in between.
  const sized = (width: number) => Effect.promise(() => vi.waitFor(() => {
    const [n, sum, , size] = look(0)
    near([size, sum], [width, n], 2e-3)
  }))
  const begin = () => {
    const [n, , eased] = look(0)
    count = Math.round(n)
    light = eased
  }
  yield* sized(four[0])
  begin()
  for (let i = 0; i < 100; i++) next(16)
  resize(four[0] + 60)
  yield* sized(four[0] + 60)
  begin()
  expect(count).toBeLessThan(50)
  all.since()
  for (let i = 0; i < 20; i++) next(4)
  // Its two images swap, so nothing new is needed for that.
  expect(all.since()).toMatchObject({ submits: 20, groups: 0, made: 0 })
  expect(game.errors).toEqual([])
}).pipe(Effect.scoped, Effect.provide(services)))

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
  expect(says).toMatch(/gpu-effects\.test\.ts/)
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
