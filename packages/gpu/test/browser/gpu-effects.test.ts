/** Depth, motion and memory of `@arcadekit/gpu`, read back as numbers and pixels from a real WebGPU device. */
import { expect, it, vi } from "@effect/vitest"
import { Effect } from "effect"
import { Node, Node3D } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Gpu } from "@arcadekit/gpu"
import { present, presentUntil, services, stage } from "../../../arcadekit/test/surfaces.ts"
import { apart, census, painted, play, room, screen, Shot } from "./gpu-pictures.ts"
import { type Three, wide, high, four, told, tells, middleOf, near, straight, lens, drift, plain } from "./gpu-numbers.ts"
import { guard } from "../../../arcadekit/test/browser/guard.ts"

guard()

// ---- Depth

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
