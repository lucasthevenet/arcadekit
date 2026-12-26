import { Gpu } from "@arcadekit/gpu"
import { Node, Node3D } from "arcadekit"
import { Vec3 } from "arcadekit/math"
import { Effect } from "effect"
import type { Course } from "../road/courses.ts"
import { clamp, crown, place } from "../road/road.ts"
import { garage, parked } from "./car/garage.ts"
import type { Model } from "./car/model.ts"
import { pickup } from "./car/pickup.ts"
import { pack } from "./car/shape.ts"
import { van } from "./car/van.ts"
import { wagon } from "./car/wagon.ts"
import { code, library } from "./code.ts"
import { world } from "./given.ts"
import { pull, spring } from "./math.ts"
import { add, cross, scale, sub, unit, type Vec } from "./mesh.ts"
import { noise } from "./noise.ts"
import type { CarState } from "./scene.ts"
import carCode from "./shaders/car.wgsl?raw"
import haloCode from "./shaders/carhalo.wgsl?raw"
import shapeCode from "./shaders/carshape.wgsl?raw"
import { common, scope, sun, surfaces } from "./shared.ts"
import { corners, rowOf, shapeOf, type Copy } from "./solid.ts"

const woody = wagon()
const models: Record<(typeof garage)[number]["model"], Model> = {
  woody,
  wagon: { ...woody, shapes: woody.shapes.filter(({ style }) => style !== "wood") },
  pickup: pickup(),
  van: van()
}
const names = Object.keys(models) as (keyof typeof models)[]
/** What car.wgsl reads of each model, one after the other, and at which line each begins. */
const sheets = names.map(name => {
  const { shapes, axles, tone, wipers } = models[name]
  return [...tone, shapes.length, ...axles.flatMap(({ z, y, opening }) => [z, y, opening, 0]), ...wipers, ...pack(shapes)]
})
const starts = names.map((_, i) => sheets.slice(0, i).reduce((sum, sheet) => sum + sheet.length / 4, 0))

/** The panes of all models in one mesh, since what one sees through has to be. A car leaves out those that are not its own. */
const panes = (() => {
  const all = names.map(name => shapeOf(models[name].glass))
  const joined = (key: "position" | "facing" | "paint" | "traits" | "uv") => all.flatMap(shape => [...shape[key]])
  let first = 0
  return Gpu.mesh({ position: "vec3f", facing: "vec2u", paint: "u32", traits: "u32", uv: "u32", model: "u32" }, {
    position: Float32Array.from(joined("position")),
    facing: Uint32Array.from(joined("facing")),
    paint: Uint32Array.from(joined("paint")),
    traits: Uint32Array.from(joined("traits")),
    uv: Uint32Array.from(joined("uv")),
    model: Uint32Array.from(all.flatMap(({ uv }, i) => Array.from(uv, () => starts[i]!))),
    indices: Uint32Array.from(all.flatMap(({ indices, uv }) => {
      const from = first
      first += uv.length
      return Array.from(indices, i => i + from)
    }))
  })
})()
const square = Gpu.mesh({ position: "vec3f" }, {
  position: Float32Array.of(-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0),
  indices: Uint16Array.of(0, 1, 2, 2, 1, 3)
})

const shape = library(shapeCode, scope)
const file = library(carCode, scope, corners, shape, sun, surfaces)
const halo = library(haloCode, scope, common)
const carry = { n: "vec3f", paint: "vec3f", traits: "vec4f", uv: "vec2f" } as const
const corner = `let axes = Axes(each.x, each.y, each.z); let facing = vec3f(unpack2x16snorm(mesh.facing.x), unpack2x16snorm(mesh.facing.y).x);
  let root = unpack4x8unorm(mesh.paint).rgb; carry.n = facing; carry.paint = root * root;
  carry.traits = unpack4x8unorm(mesh.traits); carry.uv = unpack2x16unorm(mesh.uv); normal = normalize(along(axes, facing));`
const point = `at_pixel = uv * size; model = each.model; let axes = Axes(each.x, each.y, each.z);
  let in = Point(at, carry.n, mesh.position, dot(normal, along(axes, carry.n)) > 0., carry.paint, carry.traits, carry.uv,
    each.tint, axes, each.road);`

/** Bodies and wheels. */
const coach = Gpu.thing({
  each: world.cars,
  shape: "shape",
  sides: "both",
  carry,
  moves: 0.1,
  corner: ({ each, mesh, normal, carry }) =>
    code(`${corner} return each.at + along(axes, mesh.position);`, { each, mesh, normal, carry }, [corners]),
  holes: ({ each, mesh, carry }) => code(
    "model = each.model; return cut(mesh.position, carry.uv, u32(carry.traits.w * 255. + .5));", { each, mesh, carry }, [shape]
  ),
  color: ({ each, mesh, at, normal, uv, carry }) =>
    code(`${point} return car(in);`, { each, mesh, at, normal, uv, carry, size: world.camera.size }, [file])
})
const glass = Gpu.thing({
  each: world.glass,
  shape: panes,
  blend: "over",
  carry,
  moves: 0.1,
  corner: ({ each, mesh, normal, carry }) => code(
    `if (mesh.model != each.model) { return each.at; } ${corner} return each.at + along(axes, mesh.position);`,
    { each, mesh, normal, carry }, [corners]
  ),
  color: ({ each, mesh, at, normal, uv, away, carry }) => code(
    `if (away > view.away(uv)) { return vec4f(0.); } ${point} return pane(in);`,
    { each, mesh, at, normal, uv, away, carry, size: world.camera.size, view: world.camera },
    [file]
  )
})
const halos = Gpu.thing({
  each: world.lamps,
  shape: square,
  sides: "both",
  blend: "add",
  carry: { corner: "vec2f", color: "vec3f" },
  // One far away is drawn larger than it is.
  moves: "anywhere",
  corner: ({ each, mesh, carry }) => code(
    `let glow = halo(each.at, each.size, each.way, each.color, mesh.position.xy);
    carry.corner = mesh.position.xy; carry.color = glow.color; return glow.p;`,
    { each, mesh, carry },
    [halo]
  ),
  color: ({ uv, away, carry }) => code(
    "if (away > view.away(uv)) { return vec4f(0.); } return bloom(carry.corner, carry.color);",
    { uv, away, carry, view: world.camera },
    [halo]
  )
})

/** The meshes and paints are shared by all the cars on every road. */
export const cars = { solid: [coach], clear: [glass, halos], models: { line: Float32Array.from(sheets.flat()) } }

const rest = () => ({ pitch: spring(), roll: spring(), lift: spring() })

interface Passing {
  readonly car: CarState
  readonly dt: number
  readonly cut: boolean
}

/** All the parts move with the body. The wheels also move relative to it as its springs give way. */
function parts(road: Course["road"], { car, dt, cut }: Passing, springs: ReturnType<typeof rest>, fresh: boolean) {
  const { model: name, color } = parked(car.paint)
  const model = models[name]
  const pose = stand(road, model, car, springs, dt, fresh || cut)
  const braking = clamp(car.brake / 5, 0, 1)
  const [x, y, z] = pose.axes
  const turn = ([a, b, c]: Vec): Vec => add(add(scale(x, a), scale(y, b)), scale(z, c))
  const shine = (at: Vec, way: Vec, color: Vec) =>
    [-1, 1].map(side => ({
      at: turn([at[0] * side, at[1], at[2]]),
      way: turn([way[0] * side, way[1], way[2]]),
      color
    }))
  return {
    model: starts[names.indexOf(name)]!,
    shell: rowOf({ at: pose.at, x, y, z, tint: color, lamp: braking }),
    body: shapeOf(model.body),
    wheel: shapeOf(model.wheel),
    wheels: pose.wheels.map(wheel => rowOf({ ...wheel, at: sub(wheel.at, pose.at) })),
    lamps: model.lamps.flatMap(({ at, way }) => shine(at, way, [2.3, 1.5, 0.75])),
    tails: braking > 0.02 ? model.tails.flatMap(at => shine(at, [0, 0, 1], scale([1.7, 0.09, 0.03], braking))) : []
  }
}

/** One driver carries the body, its glass, four wheels and the lights. The springs live as long as this node. */
export const carView = Effect.fnUntraced(function* ({ road }: Course, read: Node.Reading<Passing | undefined>) {
  const springs = rest()
  let last: CarState | undefined
  let now: ReturnType<typeof parts>
  // The renderer places the car once, before asking it and its children for their rows.
  yield* Node3D.bind(Effect.map(read, moment => {
    if (!moment) {
      last = undefined
      return
    }
    now = parts(road, moment, springs, last?.id !== moment.car.id || last.paint !== moment.car.paint)
    last = moment.car
    return Vec3.fromTuple(now.shell.at)
  }))

  const copy = (get: () => ReturnType<typeof rowOf>) => ({
    model: Effect.sync(() => now.model),
    road: Effect.sync(() => now.shell.at[1]),
    x: Effect.sync(() => get().x),
    y: Effect.sync(() => get().y),
    z: Effect.sync(() => get().z),
    size: Effect.sync(() => get().size),
    tint: Effect.sync(() => get().tint)
  })
  const shell = copy(() => now.shell)
  yield* Gpu.row(world.cars, { ...shell, shape: Effect.sync(() => now.body) })
  yield* Gpu.row(world.glass, shell)
  for (let i = 0; i < 4; i++) {
    const wheel = () => now.wheels[i]!
    yield* Gpu.row(world.cars, { ...copy(wheel), at: Effect.sync(() => wheel().at), shape: Effect.sync(() => now.wheel) })
  }

  // A wagon has more headlamps than a van. Brake lights appear only when the driver slows down.
  for (const kind of ["lamps", "tails"] as const) {
    const count = 2 * Math.max(...names.map(name => models[name][kind].length))
    for (let i = 0; i < count; i++) {
      const light = () => now[kind][i]
      const place = Node3D.bind(Effect.sync(() => {
        const lamp = light()
        return lamp && Vec3.fromTuple(lamp.at)
      }))
      const glow = Gpu.row(world.lamps, {
        size: kind === "lamps" ? 0.5 : 0.36,
        way: Effect.sync(() => light()!.way),
        color: Effect.sync(() => light()!.color)
      })
      yield* Node.box(`${kind} ${i}`, Effect.andThen(place, glow), Effect.void)
    }
  }
})

/** Stand a car on the road under its four wheels, and let the body lean on its springs. */
function stand(
  road: Course["road"],
  { axles: [front, back], track, radius }: Model,
  car: CarState,
  springs: ReturnType<typeof rest>,
  dt: number,
  fresh: boolean
) {
  const { s, u, v, direction, id, brake } = car
  const touch = (x: number, z: number): Vec => {
    const across = u + direction * x
    return place(road, s - direction * z, across, crown(across))
  }
  const [nose, tail] = [front.z, back.z].map(z => scale(add(touch(-track, z), touch(track, z)), 0.5)) as [Vec, Vec]
  const forward = unit(sub(nose, tail))
  const up = unit(cross(sub(touch(track, 0), touch(-track, 0)), forward))
  const right = cross(forward, up)
  const middle = add(nose, scale(sub(tail, nose), front.z / (front.z - back.z)))

  const bend = road.curvature(s) * direction
  const goals = {
    pitch: clamp(brake * 0.0058, -0.03, 0.055),
    roll: clamp(-v * v * bend * 0.0065, -0.06, 0.06),
    lift: noise(s * 0.3, id * 7.7) * 0.014
  }
  if (fresh) {
    for (const key of ["pitch", "roll", "lift"] as const) Object.assign(springs[key], spring(goals[key]))
  } else {
    pull(springs.pitch, goals.pitch, 1.5, 0.32, dt)
    pull(springs.roll, goals.roll, 1.2, 0.4, dt)
    pull(springs.lift, goals.lift, 1.9, 0.3, dt)
  }
  const [cp, sp] = [Math.cos(springs.pitch.value), Math.sin(springs.pitch.value)]
  const [cr, sr] = [Math.cos(springs.roll.value), Math.sin(springs.roll.value)]
  const ahead = add(scale(forward, cp), scale(up, -sp))
  const high = add(scale(up, cp), scale(forward, sp))
  const x = add(scale(right, cr), scale(high, -sr))
  const y = add(scale(high, cr), scale(right, sr))
  // The body tips about a point between the axles, not about the road.
  const pivot = 0.35
  const at = add(add(middle, scale(up, pivot + springs.lift.value)), scale(y, -pivot))

  const lock = Math.atan((back.z - front.z) * bend)
  const turned = (direction * s) / radius
  const wheels = [front.z, back.z].flatMap(z =>
    [-1, 1].map((side): Copy => {
      const steer = z === front.z ? lock : 0
      const [c, s] = [Math.cos(steer), Math.sin(steer)]
      const ways = [add(scale(forward, c), scale(right, s)), add(scale(right, c), scale(forward, -s))]
      const out = scale(ways[1]!, side)
      const spoke = add(scale(ways[0]!, Math.cos(turned)), scale(up, -Math.sin(turned)))
      return { at: add(touch(track * side, z), scale(up, radius)), x: spoke, y: out, z: cross(spoke, out) }
    })
  )
  return { at, axes: [x, y, scale(ahead, -1)] as const, wheels }
}
