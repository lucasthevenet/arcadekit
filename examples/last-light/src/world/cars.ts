import type { Course } from "../road/courses.ts"
import type { Ground } from "../road/ground.ts"
import { clamp, crown, place } from "../road/road.ts"
import type { Model } from "./car/model.ts"
import { pickup } from "./car/pickup.ts"
import { pack } from "./car/shape.ts"
import { van } from "./car/van.ts"
import { wagon } from "./car/wagon.ts"
import type { Base, Layer, Picture } from "./layer.ts"
import { pull, spring } from "./math.ts"
import { add, cross, layout, scale, sub, unit, type Vec } from "./mesh.ts"
import { noise } from "./noise.ts"
import type { CarState } from "./scene.ts"
import code from "./shaders/car.wgsl?raw"
import haloCode from "./shaders/carhalo.wgsl?raw"
import { moving, type Copy, type SolidPipelines } from "./solid.ts"

const most = 4
const lampFloats = 12
type Placed = Copy & { readonly id: number }

/** What people drove here for thirty years. `paint` counts through this list. */
const garage = [
  { model: "woody", color: [0.23, 0.25, 0.17] },
  { model: "pickup", color: [0.05, 0.2, 0.22] },
  { model: "van", color: [0.33, 0.1, 0.025] },
  { model: "wagon", color: [0.07, 0.13, 0.2] },
  { model: "pickup", color: [0.27, 0.035, 0.022] },
  { model: "van", color: [0.09, 0.17, 0.13] },
  { model: "wagon", color: [0.17, 0.09, 0.05] }
] as const satisfies readonly { readonly model: string; readonly color: Vec }[]

const instance = (first: number, count: number): GPUVertexBufferLayout => ({
  arrayStride: 64,
  stepMode: "instance",
  attributes: Array.from({ length: count }, (_, i) => ({ shaderLocation: first + i, offset: i * 16, format: "float32x4" }))
})

/** Cars that come up the road or roll down it. */
export async function cars(base: Base, course: Course, _ground: Ground, solid: SolidPipelines): Promise<Layer> {
  const { kit } = base
  const { road } = course
  const own = kit.layout("car", ["read"])
  const buffers = [layout, instance(5, 4), instance(9, 3)]
  const [body, pane, shade, halo] = await Promise.all([
    base.scene({ label: "car", code, own, buffers, cull: "none" }),
    base.scene({
      label: "car panes",
      code,
      own,
      buffers,
      fragment: "pane",
      blend: {
        color: { srcFactor: "one", dstFactor: "one-minus-src-alpha" },
        alpha: { srcFactor: "zero", dstFactor: "one" }
      }
    }),
    base.shade({ label: "car", code, own, buffers: buffers.slice(0, 2), fragment: "cut" }),
    base.scene({
      label: "car lamps",
      code: haloCode,
      own,
      topology: "triangle-strip",
      cull: "none",
      blend: { color: { srcFactor: "one", dstFactor: "one" }, alpha: { srcFactor: "zero", dstFactor: "one" } }
    })
  ])
  const painted: SolidPipelines = { still: solid.still, moving: body, shade }
  const glazed: SolidPipelines = { still: solid.still, moving: pane, shade }

  const woody = wagon()
  const models: Record<(typeof garage)[number]["model"], Model> = {
    woody,
    wagon: { ...woody, shapes: woody.shapes.filter(({ style }) => style !== "wood") },
    pickup: pickup(),
    van: van()
  }
  const kinds = Object.entries(models).map(([name, model]) => {
    const { shapes, axles, tone, wipers } = model
    const head = [...tone, shapes.length, ...axles.flatMap(({ z, y, opening }) => [z, y, opening, 0]), ...wipers]
    const detail = kit.storage(name, new Float32Array([...head, ...pack(shapes)]))
    return {
      name,
      model,
      group: kit.group(name, own, [detail]),
      body: moving(base, painted, `${name} body`, model.body, most, 3),
      glass: moving(base, glazed, `${name} glass`, model.glass, most, 3),
      wheels: moving(base, painted, `${name} wheels`, model.wheel, most * 4, 0.5)
    }
  })

  const lamps = new Float32Array(most * 6 * lampFloats)
  const lampBuffer = kit.storage("car lamps", lamps)
  const lampGroup = kit.group("car lamps", own, [lampBuffer])
  let lampCount = 0
  let sprung = new Map<number, ReturnType<typeof rest>>()

  function prepare(picture: Picture) {
    const { state, dt, cut } = picture
    const shown = state.cars.slice(0, most)
    const next: typeof sprung = new Map()
    lampCount = 0
    const placed = shown.map(car => {
      const { model: name, color } = garage[((car.paint % garage.length) + garage.length) % garage.length]!
      const model = models[name]
      const known = cut ? undefined : sprung.get(car.id)
      const springs = known ?? rest()
      next.set(car.id, springs)
      const pose = stand(road, model, car, springs, dt, known === undefined)
      const braking = clamp(car.brake / 5, 0, 1)
      const [x, y, z] = pose.axes
      const world = ([a, b, c]: Vec): Vec => add(pose.at, add(add(scale(x, a), scale(y, b)), scale(z, c)))
      const turn = ([a, b, c]: Vec): Vec => add(add(scale(x, a), scale(y, b)), scale(z, c))
      const shine = (at: Vec, way: Vec, size: number, color: Vec) => {
        for (const side of [-1, 1]) {
          const data = [...world([at[0] * side, at[1], at[2]]), size, ...turn([way[0] * side, way[1], way[2]]), 0, ...color, 0]
          lamps.set(data, lampCount++ * lampFloats)
        }
      }
      for (const { at, way } of model.lamps) shine(at, way, 0.5, [2.3, 1.5, 0.75])
      if (braking > 0.02) for (const at of model.tails) shine(at, [0, 0, 1], 0.36, scale([1.7, 0.09, 0.03], braking))
      const shell: Placed = { id: car.id, at: pose.at, x, y, z, tint: color, lamp: braking }
      return { name, shell, wheels: pose.wheels.map((wheel, i): Placed => ({ ...wheel, id: car.id * 4 + i })) }
    })
    sprung = next
    if (lampCount) kit.write(lampBuffer, lamps)
    for (const { name, body, glass, wheels } of kinds) {
      const mine = placed.filter(car => car.name === name)
      body.place(picture, mine.map(car => car.shell))
      glass.place(picture, mine.map(car => car.shell))
      wheels.place(picture, mine.flatMap(car => car.wheels))
    }
  }

  return {
    prepare,
    cast: (pass, map) => {
      for (const { group, body, wheels } of kinds) {
        pass.setBindGroup(1, group)
        body.layer.cast!(pass, map)
        wheels.layer.cast!(pass, map)
      }
      pass.setBindGroup(1, base.nothing)
    },
    solid: pass => {
      for (const { group, body, wheels } of kinds) {
        pass.setBindGroup(1, group)
        body.layer.solid!(pass)
        wheels.layer.solid!(pass)
      }
      pass.setBindGroup(1, base.nothing)
    },
    clear: pass => {
      for (const { group, glass } of kinds) {
        pass.setBindGroup(1, group)
        glass.layer.solid!(pass)
      }
      if (lampCount) {
        pass.setPipeline(halo)
        pass.setBindGroup(1, lampGroup)
        pass.draw(4, lampCount)
      }
      pass.setBindGroup(1, base.nothing)
    }
  }
}

const rest = () => ({ pitch: spring(), roll: spring(), lift: spring() })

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
