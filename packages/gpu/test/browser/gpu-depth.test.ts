/** What is seen where two surfaces are close to each other, or at the same place. */
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Gpu } from "@arcadekit/gpu"
import { Quat, Vec3 } from "arcadekit/math"
import { services } from "../../../arcadekit/test/surfaces.ts"
import { guard } from "../../../arcadekit/test/browser/guard.ts"
import { drift, four, near, tells, told } from "./gpu-numbers.ts"
import { apart, play, screen, type Shot } from "./gpu-pictures.ts"

guard()

const size = [240, 160] as const
const row = { at: "vec3f", size: "vec3f", turn: "quat" } as const
const yardOf = (edges: "hard" | "smooth" | "shifting") => Gpu.given({
  camera: Gpu.eye({ edges }), ground: Gpu.list(row), stripes: Gpu.list(row), stains: Gpu.list(row)
})
const yard = yardOf("hard")
type Sheet = Gpu.Data<typeof yard>["ground"]
const red = () => Gpu.wgsl`vec3f(1., 0., 0.)`, green = () => Gpu.wgsl`vec3f(0., 1., 0.)`, blue = () => Gpu.wgsl`vec3f(0., 0., 1.)`
const shape = Gpu.square()
/** Ground, stripes and stains, listed the wrong way round, so that the order cannot help. */
const layers = (steps: readonly [number, number, number], { blend = false, given = yard } = {}) => Gpu.picture({
  given, show: given.camera, sees: { camera: [
    blend ? Gpu.thing({ each: given.stains, shape, above: steps[2], blend: "over", color: () => Gpu.wgsl`vec4f(0., 0., 1., 1.)` })
      : Gpu.thing({ each: given.stains, shape, above: steps[2], color: blue }),
    Gpu.thing({ each: given.stripes, shape, above: steps[1], color: green }),
    Gpu.thing({ each: given.ground, shape, above: steps[0], color: red })
  ] }
})
/** How many pixels are mostly red, green and blue. */
function count({ data }: Shot) {
  const sums = [0, 0, 0]
  for (let i = 0; i < data.length; i += 4) for (const k of [0, 1, 2]) if (data[i + k]! > 127) sums[k]!++
  return sums as [red: number, green: number, blue: number]
}

const lens = (fov: number) => ({ near: 0.1, far: 3000, projection: { kind: "perspective", fov } }) as const
const none = { x: 0, y: 0, z: 0, w: 1 }, up = Quat.normalize({ x: -1, y: 0, z: 0, w: 1 })
interface View { readonly camera: Gpu.Camera; readonly ground: Sheet; readonly stripes: Sheet; readonly stains: Sheet }
/** Three sheets in one plane, each with other corners, so each comes to depths of its own. */
function sheets(turn: Quat.Quat, side: number, away: number, projection: Gpu.Camera["projection"]): View {
  const wide = projection.kind === "perspective" ? away * projection.fov * 1.2 : projection.height
  const at = (x: number, y: number) => Vec3.add(Vec3.make(3, 1, -7), Quat.rotate(turn, Vec3.make(x * wide, y * wide, 0)))
  const way = Vec3.normalize(Quat.rotate(turn, Vec3.make(side, side ? 0.2 : 0, 1)))
  return {
    camera: { eye: Vec3.add(at(0, 0), Vec3.scale(way, away)), target: at(0, 0), near: 0.1, far: 3000, projection },
    ground: [{ at: at(0, 0), size: [1.7 * wide, 1.3 * wide, 1], turn }],
    stripes: [{ at: at(0.1, 0.07), size: [0.8 * wide, 0.6 * wide, 1], turn }],
    stains: [{ at: at(0.03, 0.09), size: [0.3 * wide, 0.4 * wide, 1], turn }]
  }
}
/** A street of stripes that a man looks along. */
const street: View = {
  camera: { eye: [0, 1.7, 0], target: [0.2, 0, -28], ...lens(1) },
  ground: Array.from({ length: 600 }, (_, i) => ({ at: [(i % 20 - 10) * 20, 0, 20 - 20 * Math.floor(i / 20)], size: [20, 20, 1], turn: up })),
  stripes: Array.from({ length: 60 }, (_, i) => ({ at: [i % 3 - 1, 0, -3 - 9 * Math.floor(i / 3)], size: [0.3, 4.1, 1], turn: up })),
  stains: Array.from({ length: 40 }, (_, i) => ({ at: [i % 2 - 0.4, 0, -4.3 - 13 * Math.floor(i / 2)], size: [1.3, 2.7, 1], turn: up }))
}
/** A slope of more than a kilometer. Half as much for the change from pixel to pixel is not enough here. */
const slopeTurn = Quat.normalize({ x: 0.3181414924731718, y: -0.8417660989284712, z: -0.08649724374533348, w: -0.4274740369731786 })
const slope: View = {
  camera: { eye: [-1.7759554024483577, 82.30200121158884, 31.44784282337731], target: [0, 1, 0], ...lens(1.1330721861394544), far: 5000 },
  ground: [{ at: [0, 1, 0], size: [1209.2241744146572, 1138.09334062556, 1], turn: slopeTurn }],
  stripes: [{ at: [-10.181078888258964, 2.0216179104886347, -10.232935362402117], size: [569.04667031278, 82.98597275394707, 1], turn: slopeTurn }],
  stains: [{ at: [0, 1, 0], size: [20, 20, 1], turn: slopeTurn }]
}
const views = [
  street, slope,
  // Straight on, from a little to the side, and along the sheets.
  ...[0, 0.3, 6].flatMap(side => [0, 1, 2].flatMap(k => {
    const turn = Quat.normalize({ x: 0.13 * k, y: 0.3 - 0.1 * k, z: 0.07 * k, w: 1 })
    return [
      ...[5, 300, 1000].map(away => sheets(turn, side, away, { kind: "perspective", fov: 1 })),
      sheets(turn, side, 1000, { kind: "perspective", fov: 0.05 }), sheets(turn, side, 1500, { kind: "orthographic", height: 20 })
    ]
  }))
]

it.live("Gpu keeps close surfaces apart that are far away", () => Effect.gen(function*() {
  const game = yield* play(layers([0, 0, 0]), { size })
  yield* game.ready({ camera: null, ground: null, stripes: null, stains: null })
  // Seen from the side, a wide lens needs more, because the card moves corners by a part of a pixel.
  for (const [away, gap, fov] of [[50, 0.001, 0.05], [200, 0.01, 0.05], [1000, 0.01, 0.05], [200, 0.1, 0.9], [1000, 0.3, 0.9]] as const) {
    for (let k = 0; k < 4; k++) {
      const z = -away - k * 0.137, wall = { size: [away * 1.2, away * 1.2, 1], turn: none } as const
      const [behind, before] = count(game.show({
        camera: { eye: [0.3 * away, 0.3 * away, 0], target: [0, 0, z], ...lens(fov) },
        ground: [{ at: [0, 0, z - gap], ...wall }], stripes: [{ at: [0, 0, z], ...wall }], stains: null
      }))
      expect([behind, before], `${gap} apart at ${away} with a lens of ${fov}`).toEqual([0, before])
      expect(before).toBeGreaterThan(size[0] * size[1] / 2)
    }
  }
  expect(game.errors).toEqual([])
}).pipe(Effect.scoped, Effect.provide(services)))

for (const [name, blend, given] of [
  ["", false, yard], [", also when it lets light through", true, yard],
  [" with smooth edges", false, yardOf("smooth")], [" with edges that shift", false, yardOf("shifting")]
] as const) {
  it.live(`Gpu shows what lies on something at the same place by its steps${name}`, () => Effect.gen(function*() {
    const game = yield* play(layers([0, 1, 2], { blend, given }), { size })
    yield* game.ready({ camera: null, ground: null, stripes: null, stains: null })
    for (const [i, view] of views.entries()) {
      const all = count(game.show(view)), stains = count(game.show({ ...view, ground: null, stripes: null }))[2]
      if (given === yard) {
        expect(all[2], `the stains of view ${i}`).toBe(stains)
        expect(all[1], `the stripes of view ${i}`).toBe(count(game.show({ ...view, ground: null }))[1])
      } else {
        // An edge is a mix of two colors here, so only what lies within the sheets counts.
        expect(all[2], `the stains of view ${i}`).toBeGreaterThan(stains * 0.9)
      }
      expect(Math.min(...all)).toBeGreaterThan(50)
    }
    expect(game.errors).toEqual([])
  }).pipe(Effect.scoped, Effect.provide(services)))
}

const traffic = Gpu.given({
  camera: Gpu.eye({ edges: "hard" }), ground: Gpu.list(row), stripes: Gpu.list(row), cars: Gpu.list(row)
})
/** A road of one piece with stripes in its own plane and cars on it, tilted as a whole. The eye drives along it. */
function road(turn: Quat.Quat, middle: Vec3.Vec3, high: number, ahead: number, projection: Gpu.Camera["projection"], step: number) {
  const put = (x: number, y: number, z: number) => Vec3.add(middle, Quat.rotate(turn, Vec3.make(x, y, z)))
  const flat = Quat.multiply(turn, up)
  const places = Array.from({ length: 540 }, (_, i) => [(i % 9 - 4) * 3.7, Math.floor(i / 9) * -17.3] as const)
  return {
    camera: {
      eye: put(step * 0.13, high, 5 - step), target: put(0, 1, -ahead), up: Quat.rotate(turn, Vec3.unitY), near: 0.1, far: 2000, projection
    },
    ground: [{ at: middle, size: [400, 400, 1], turn: flat }],
    stripes: places.map(([x, z]) => ({ at: put(x, 0, z), size: [2.1, 11, 1], turn: flat } as const)),
    cars: places.flatMap(([x, z], i) => i % 4 ? [] : [{ at: put(x, 0.8, z - 7), size: [1.7, 1.6, 3], turn } as const])
  } satisfies Gpu.Data<typeof traffic>
}
const slanted = Quat.normalize({ x: 0.31, y: 0.17, z: -0.23, w: 0.9 }), hill = Vec3.make(31.7, -12.9, 77.7)
for (const [name, turn, middle, high, ahead, projection] of [
  ["a walker", none, Vec3.zero, 1.7, 100, { kind: "perspective", fov: 1 }],
  ["somebody on a roof", slanted, hill, 30, 100, { kind: "perspective", fov: 1 }],
  ["a telescope", slanted, hill, 60, 300, { kind: "perspective", fov: 0.1 }],
  ["a walker 10 km from the origin", slanted, Vec3.make(9031.7, -12.9, 5077.7), 5, 100, { kind: "perspective", fov: 1 }],
  ["an eye without perspective", slanted, hill, 60, 100, { kind: "orthographic", height: 80 }]
] as const) {
  it.live(`Gpu shows ${name} all of the stripes on a road, and cars hide them`, () => Effect.gen(function*() {
    const things = [
      Gpu.thing({ each: traffic.ground, shape, color: red }), Gpu.thing({ each: traffic.stripes, shape, above: 1, color: green }),
      Gpu.thing({ each: traffic.cars, shape: Gpu.box(), color: blue })
    ]
    const game = yield* play(Gpu.picture({ given: traffic, sees: { camera: things }, show: traffic.camera }), { size })
    yield* game.ready({ camera: null, ground: null, stripes: null, cars: null })
    const colors = ({ data }: Shot) => Array.from({ length: data.length / 4 }, (_, i) => [0, 1, 2].findIndex(k => data[i * 4 + k]! > 127))
    let stripes = 0, lost = 0, hidden = 0, leaked = 0
    for (let step = 0; step < 4; step++) {
      const data = road(turn, middle, high, ahead, projection, step), seen = colors(game.show(data))
      // Without the ground nothing lies at the same place, so this is what there is to see.
      for (const [i, right] of colors(game.show({ ...data, ground: null })).entries()) {
        if (right === 1) {
          stripes++
          if (seen[i] === 0) lost++
        } else if (right === 2) {
          hidden++
          if (seen[i] === 1) leaked++
        }
      }
    }
    expect(stripes).toBeGreaterThan(500)
    expect(hidden).toBeGreaterThan(100)
    expect(lost).toBe(0)
    // Only the lowest pixels of a car.
    expect(leaked / hidden).toBeLessThan(0.1)
    expect(game.errors).toEqual([])
  }).pipe(Effect.scoped, Effect.provide(services)))
}

it.live("Gpu shows a long mark that passes below the eye through no more than the foot of a wall", () => Effect.gen(function*() {
  // The near plane cuts such a mark. A step that the card worked out from there would be far too large, as `depthBias` was on
  // an RTX 5090. SwiftShader does not do so, and `CARD=real` runs this on the card of the computer.
  const things = [
    Gpu.thing({ each: traffic.stripes, shape, above: 2, color: green }), Gpu.thing({ each: traffic.cars, shape: Gpu.box(), color: blue })
  ]
  const game = yield* play(Gpu.picture({ given: traffic, sees: { camera: things }, show: traffic.camera }), { size })
  yield* game.ready({ camera: null, ground: null, stripes: null, cars: null })
  for (const [high, away, fov] of [[1.7, 100, 0.2], [10, 200, 0.2], [30, 1000, 0.05]] as const) {
    const wide = away / 5
    const data = {
      camera: { eye: [0, high, 0], target: [0, 0, -away], ...lens(fov) }, ground: null,
      stripes: [{ at: [0, 0, 0], size: [2 * wide, 4 * away, 1], turn: up }],
      cars: [{ at: [0, wide / 4, -away], size: [wide / 2, wide / 2, wide / 20], turn: none }]
    } as const
    const seen = game.show(data).data, rows = new Array<number>(size[0]).fill(0)
    let wall = 0
    for (const [i, n] of game.show({ ...data, stripes: null }).data.entries()) {
      if (i % 4 !== 2 || n < 128) continue
      wall++
      if (seen[i - 1]! > 127) rows[(i >> 2) % size[0]]!++
    }
    expect(wall).toBeGreaterThan(500)
    expect(Math.max(...rows), `${high} m high and ${away} m away`).toBeLessThan(5)
  }
  expect(game.errors).toEqual([])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu leaves the place, the shadow and the light of a thing with steps alone", () => Effect.gen(function*() {
  const hall = Gpu.given({ camera: Gpu.eye(), sun: Gpu.eye({ size: [256, 256] }), marks: Gpu.list({ at: "vec3f" }) })
  const lit = ({ at, normal }: { readonly at: Gpu.Value; readonly normal: Gpu.Value }) => Gpu.wgsl`vec3f(.2 + .8 * ${hall.sun.lit}(${at}, ${normal}))`
  const picture = (above: number) => {
    const floor = Gpu.thing({ shape: Gpu.box([20, 0.1, 20]), color: lit })
    const mark = Gpu.thing({ each: hall.marks, shape: Gpu.box([1, 1, 1]), above, color: use => Gpu.wgsl`${lit(use)} * vec3f(1., .5, .1)` })
    return Gpu.picture({ given: hall, sees: { camera: [floor, mark], sun: [floor, mark] }, show: hall.camera })
  }
  // The sun is low, so the depth in its map changes fast from one pixel to the next.
  const data = {
    camera: { eye: [2, 7, 8], target: [0, 0, 0], ...lens(1) }, sun: { sun: [-1, 0.25, 0.3], around: [0, 0, 0], reach: 8 },
    marks: [{ at: [-2, 0.55, 0] }, { at: [2, 0.55, 1] }]
  } as const
  const shots: Shot[] = []
  for (const above of [0, 1, 8]) {
    const game = yield* play(picture(above))
    yield* game.ready({ ...data, camera: null })
    shots.push(game.show(data))
    expect(game.errors).toEqual([])
  }
  // Where a box stands on the floor, a step may move the edge by a pixel, and no more than that.
  expect(apart(shots[0]!, shots[1]!)).toBeLessThan(10)
  expect(apart(shots[0]!, shots[2]!)).toBeLessThan(40)
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu takes a sun and then a camera for the same map of shadows", () => Effect.gen(function*() {
  const hall = Gpu.given({ camera: Gpu.eye(), lamp: Gpu.eye({ size: [256, 256] }) })
  // All of it stands far from the origin, where a wrong sign in the numbers of a sun shows.
  const place = (x: number, y: number, z: number) => [x - 40, y + 40, z] as const
  const floor = Gpu.thing({ shape: Gpu.box([20, 0.1, 20]),
    corner: ({ mesh }) => Gpu.wgsl`${mesh.position} + ${Gpu.constant(place(0, 0, 0))}`, moves: 60,
    color: ({ at, normal }) => Gpu.wgsl`vec3f(${hall.lamp.lit}(${at}, ${normal}))`
  })
  const crate = Gpu.thing({ shape: Gpu.box(), corner: ({ mesh }) => Gpu.wgsl`${mesh.position} + ${Gpu.constant(place(0, 2, 0))}`, moves: 60, color: red })
  const game = yield* play(Gpu.picture({ given: hall, sees: { camera: [floor, crate], lamp: [floor, crate] }, show: hall.camera }))
  const camera = { eye: place(0, 12, 0), target: place(0, 0, 0), ...lens(1) } as const
  yield* game.ready({ camera: null, lamp: null })
  // The light falls to the right, and the shadow of the crate with it.
  const lamps = [
    { sun: [-1, 1, 0], around: place(0, 0, 0), reach: 8 },
    { eye: place(-6, 8, 0), target: place(0, 0, 0), near: 1, far: 30, projection: { kind: "perspective", fov: 1.4 } },
    { eye: place(-6, 8, 0), target: place(0, 0, 0), near: 1, far: 30, projection: { kind: "orthographic", height: 12 } }
  ] as const
  for (const lamp of lamps) {
    const shot = game.show({ camera, lamp })
    expect([shot.hex(0.58, 0.5), shot.hex(0.42, 0.5)], JSON.stringify(lamp)).toEqual(["000000", "ffffff"])
  }
  expect(game.errors).toEqual([])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu shows a marker through walls with a second eye", () => Effect.gen(function*() {
  const field = Gpu.given({ camera: Gpu.eye({ edges: "hard" }), marks: Gpu.eye({ edges: "hard" }) })
  const wall = Gpu.thing({ shape: Gpu.box([4, 4, 0.2]), color: red })
  const marker = Gpu.thing({ shape: Gpu.box(), corner: ({ mesh }) => Gpu.wgsl`${mesh.position} - vec3f(0., 0., 5.)`, moves: 6, color: green })
  const show = Gpu.paint({ name: "both", color: ({ uv }) =>
    Gpu.wgsl`let over = ${field.marks}(${uv}); return over + ${field.camera}(${uv}) * (1. - over.a);` })
  const game = yield* play(Gpu.picture({ given: field, sees: { camera: [wall], marks: [marker] }, show }))
  const camera = { eye: [0, 0, 8], target: [0, 0, 0], ...lens(1) } as const
  yield* game.ready({ camera: null, marks: null })
  expect(game.show({ camera, marks: null }).hex(0.5, 0.5)).toBe("ff0000")
  expect(game.show({ camera, marks: camera }).hex(0.5, 0.5)).toBe("00ff00")
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu sorts what lets light through also when an eye sees without an end", () => Effect.gen(function*() {
  const glass = Gpu.given({ camera: Gpu.eye(), panes: Gpu.list({ at: "vec3f", color: "color" }) })
  const pane = Gpu.thing({ each: glass.panes, shape, blend: "over", color: ({ each }) => Gpu.wgsl`vec4f(${each.color}, 1.)` })
  const game = yield* play(Gpu.picture({ given: glass, sees: { camera: [pane] }, show: glass.camera }))
  const camera = { eye: [0, 0, 3], target: [0, 0, 0], ...lens(0.2), far: 1e20 } as const
  yield* game.ready({ camera: null, panes: null })
  const shot = game.show({ camera, panes: [{ at: [0, 0, 1], color: 0x00ff00 }, { at: [0, 0, 0], color: 0xff0000 }] })
  expect(shot.hex(0.5, 0.5)).toBe("00ff00")
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu keeps a floor below a sun out of its own shadow, also where a game has no normal for it", () => Effect.gen(function*() {
  const hall = Gpu.given({ camera: Gpu.eye({ edges: "hard" }), sun: Gpu.eye({ size: [128, 128] }) })
  // Without a normal nothing but the depth keeps a surface out of its own shadow, and here that is the same all over.
  const floor = Gpu.thing({ shape: Gpu.box([12, 0.1, 8]), color: ({ at }) => Gpu.wgsl`vec3f(${hall.sun.lit}(${at}, vec3f(0.)))` })
  const game = yield* play(Gpu.picture({ given: hall, sees: { camera: [floor], sun: [floor] }, show: hall.camera }), { size })
  const data = {
    camera: { eye: [0, 8, 0], target: [0, 0, 0], near: 0.1, far: 100, projection: { kind: "orthographic", height: 6 } },
    sun: { sun: [0, 1, 0], around: [0, 0, 0], reach: 6 }
  } as const
  yield* game.ready({ ...data, camera: null })
  expect(game.show(data).data.every(n => n === 255)).toBe(true)
  expect(game.errors).toEqual([])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu knows how the far end of what an eye without perspective sees moves when it turns", () => Effect.gen(function*() {
  const room = Gpu.given({ camera: Gpu.eye({ edges: "hard", size: screen }), walls: Gpu.list({ at: "vec3f" }) })
  const wall = Gpu.thing({ each: room.walls, shape: Gpu.box(), color: red })
  const game = yield* play(Gpu.picture({ given: room, sees: { camera: [wall] }, show: told(drift(room.camera), 64, room.camera) }), { size: four })
  const look = (turn: number): Gpu.Camera => ({
    eye: [0, 0, 0], target: [Math.sin(turn), 0, -Math.cos(turn)], near: 0.5, far: 200, projection: { kind: "orthographic", height: 8 }
  })
  yield* game.ready({ camera: null, walls: null })
  game.show({ camera: look(0), walls: null })
  // The far end is 200 away, so what is in the middle now was 200 * sin(0.01) to the right before, and a unit is 8 pixels.
  near(tells(game.show({ camera: look(0.01), walls: null }), 64)(0.5, 0.5), [-200 * Math.sin(0.01) * 8, 0, 0, 0], 0.05)
  expect(game.errors).toEqual([])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu shows what lets light through at the very depth of a wall, without a step", () => Effect.gen(function*() {
  const stained = Gpu.thing({ each: yard.stains, shape, blend: "over", color: () => Gpu.wgsl`vec4f(0., 1., 0., 1.)` })
  const wall = Gpu.thing({ each: yard.ground, shape, color: red })
  const game = yield* play(Gpu.picture({ given: yard, sees: { camera: [wall, stained] }, show: yard.camera }), { size })
  yield* game.ready({ camera: null, ground: null, stripes: null, stains: null })
  // Straight on, so both have the same depth in every pixel.
  const all = {
    camera: { eye: [0, 0, 5], target: [0, 0, 0], ...lens(0.9) }, stripes: null,
    ground: [{ at: [0, 0, 0], size: [5, 5, 1], turn: none }], stains: [{ at: [0.05, 0, 0], size: [2.5, 2.5, 1], turn: none }]
  } as const
  expect(count(game.show(all))[1]).toBe(count(game.show({ ...all, ground: null }))[1])
  expect(game.errors).toEqual([])
}).pipe(Effect.scoped, Effect.provide(services)))

it("steps are whole numbers from 0 to 8", () => {
  for (const above of [0.01, -1, 9, Infinity, NaN]) expect(() => Gpu.thing({ shape, above, color: red })).toThrow("a whole number from 0 to 8")
})
