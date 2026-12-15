import { Schema } from "effect"
import { Action, Event, Input, Scene, Tick } from "arcadekit"
import { Component, Field, Prefab, Query, World } from "arcadekit/ecs"
import { Bounds2, Mat3, Vec2 } from "arcadekit/math"
import { Spatial2D, Transform2D } from "arcadekit/spatial"

export const size = [960, 480] as const
export const systems = [
  [153, 163, 101], [320, 348, 81], [474, 171, 121], [688, 326, 107], [837, 120, 72]
] as const
const { Local, Parent, local } = Transform2D
const Orbit = Component.struct("Orbit", { speed: Field.f64(), offset: Field.f64(), radius: Field.f64() })
const Center = Prefab.make("Center", { local: Local })
const Satellite = Prefab.make("Satellite", { local: Local, orbit: Orbit })
const moving = Query.make({ read: { orbit: Orbit } })
const space = World.define({ components: [Local, Orbit], relations: [Parent] })
const point = Bounds2.point(Vec2.zero)

const radius = Schema.Finite.check(Schema.isBetween({ minimum: 25, maximum: 300 }))
const config = { paused: Schema.Boolean, radius, mode: Schema.Literals(["grid", "bvh"]) }
class Changed extends Event.make("Changed", config) {}
export class Configure extends Action.make("Configure", { input: config, events: [Changed] }) {}
class Selected extends Event.make("Selected", { point: Vec2.schema }) {}
export class Select extends Action.make("Select", { events: [Selected] }) {}

const screenPoint = (x: number, y: number) => Vec2.make(size[0] * (1 + x) / 2, size[1] * (1 + y) / 2)
function orbitAt(orbit: Component.Data<typeof Orbit>, time: number) {
  const angle = orbit.offset + time * orbit.speed
  return local({ ...Vec2.scale(Vec2.fromAngle(angle), orbit.radius), angle })
}

export const Survey = Scene.define({
  name: "OrbitSurvey", clock: Tick.fixed(60), world: space, actions: [Configure, Select],
  input: {
    x: Input.axis(), y: Input.axis(), drag: Input.button(), touching: Input.button(), touchX: Input.axis(), touchY: Input.axis()
  },
  model: Schema.Struct({
    ...config, elapsed: Schema.Int, cursor: Vec2.schema, hits: Schema.Array(Schema.Int),
    closest: Schema.Int, distance: Schema.Finite
  })
}).logic({
  init({ world }) {
    for (const [x, y, radius] of systems) {
      const center = world.spawn(Center, { local: local({ x, y }) })
      for (let i = 0; i < 8; i++) {
        const orbit = { radius: radius * (i < 3 ? 0.54 : 1), speed: i < 3 ? 0.48 : -0.24, offset: i * 2.4 }
        const satellite = world.spawn(Satellite, { local: orbitAt(orbit, 0), orbit })
        world.relate(satellite, Parent, center)
        if (i % 2 === 0) {
          const path = { radius: 16, speed: 1.6, offset: i }
          const moon = world.spawn(Satellite, { local: orbitAt(path, 0), orbit: path })
          world.relate(moon, Parent, satellite)
        }
      }
    }
    return {
      paused: false, radius: 125, mode: "grid", elapsed: 0, cursor: Vec2.make(480, 240),
      hits: [], closest: -1, distance: 0
    }
  },
  decide: {
    Configure: (_, { paused, radius, mode }) => [new Changed({ paused, radius, mode })],
    Select: ({ input }) => [new Selected({ point: screenPoint(input.x, input.y) })]
  },
  evolve: {
    Changed: (m, { paused, radius, mode }) => ({ ...m, paused, radius, mode }),
    Selected: (m, { point }) => ({ ...m, cursor: point })
  },
  step({ input, world, model, dt }) {
    const elapsed = model.elapsed + Number(!model.paused)
    if (!model.paused) {
      for (const { entity, orbit } of world.rows(moving)) {
        world.set(entity, Local, orbitAt(orbit, elapsed * dt))
      }
    }

    const cursor = input.touching ? screenPoint(input.touchX, input.touchY)
      : input.drag ? screenPoint(input.x, input.y) : model.cursor
    const tree = Transform2D.hierarchy(world)
    const entries = tree.bounds(entity => world.has(entity, Orbit) ? point : undefined)
    const index = model.mode === "grid" ? Spatial2D.grid(entries, { cellSize: 64 }) : Spatial2D.bvh(entries)
    const matches = index.within(cursor, model.radius)
    return {
      ...model, elapsed, cursor, hits: matches.map(hit => hit.entity.index),
      closest: matches[0]?.entity.index ?? -1, distance: matches[0]?.distance ?? 0
    }
  }
})

export function positions(world: Scene.State<typeof Survey.spec>["world"]) {
  return Transform2D.hierarchy(world).entries.filter(({ entity }) => world.has(entity, Orbit)).map(({ entity, matrix }) =>
    ({ id: entity.index, at: Mat3.position(matrix), moon: world.has(world.targets(entity, Parent)[0]!, Orbit) }))
}
