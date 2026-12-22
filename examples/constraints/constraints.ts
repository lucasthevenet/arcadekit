import { Effect, Option, Schema } from "effect"
import { Input, Message, Scene } from "arcadekit"
import { Phase, Query, Resource, System, World } from "arcadekit/ecs"
import { Body, Groups, Joint, Physics2D, Shape } from "arcadekit/physics/2d"

export const Hike = Input.actions("hike", {
  walk: Input.axis([Input.keys("ArrowLeft", "ArrowRight"), Input.keys("KeyA", "KeyD")])
})
export const direction = Schema.Literals([-1, 0, 1])
/** An on-screen button is held or let go, which the walk reads beside the keys. */
export class Steer extends Message.player("Steer", { input: { by: direction } }) {}
export const Steering = Resource.make("Steering", Schema.Int, () => 0)
export const view = Query.make({ read: Body.parts })
export const platforms = [[0, 3, 0], [3, 5, .2], [5, 10, .4]] as const
export const pin = { x: 8, y: 3.2 }
/** Where a moving body stands, copied out of the world on every tick for the page that draws it. */
const place = Schema.Struct({ x: Schema.Finite, y: Schema.Finite, angle: Schema.Finite })
const start = { x: 1, y: .46 }
export const bellWalk = Effect.gen(function*() {
  const physics = yield* Physics2D.Engine
  const walk = System.define("Walk", {
    phase: Phase.motion, actions: { walk: Hike.walk }, read: { frame: physics.frame, steering: Steering },
    query: Query.make({ read: { body: Body.Config, pose: Body.Pose }, write: { v: Body.Velocity } })
  }).make(({ rows, resources, input, dt }) => {
    rows.forEach(({ entity, pose, body, v }) => {
      if (body.kind !== "kinematic") return
      const x = Math.min(9.6 - pose.x, Math.max(.4 - pose.x, (input.walk || resources.steering) * 3.5 * dt))
      // The controller follows the steps. The velocity-driven body can still push the bell.
      const move = resources.frame.moveCharacter(entity, { x, y: -.04 }, {
        groups: Groups.make(1, 1), step: { height: .25, width: .15 }, snap: .3
      })
      if (Option.isSome(move)) {
        v.x = move.value.movement.x / dt
        v.y = move.value.movement.y / dt
      }
    })
  })
  const world = World.define({ ...physics, resources: [...physics.resources, Steering], systems: [walk, ...physics.systems] })
  const BellWalk = Scene.simulation({
    name: "BellWalk", world, input: { walk: Hike.walk },
    model: Schema.Struct({ rings: Schema.Int, hero: place, bell: place }), messages: [Physics2D.Contact, Steer],
    shares: ({ model }) => model
  })
  const BellWalkLogic = BellWalk.logic({
    init: ({ world }) => {
      for (const [from, to, top] of platforms) {
        const block = Body.fixed({ shape: Shape.box(to - from, 1), groups: Groups.make(1) })
        world.spawn(Body.prefab, Body.at(block, { x: (from + to) / 2, y: top - .5 }))
      }
      const parent = world.spawn(Body.prefab, Body.at(Body.fixed({ shape: Shape.circle(.1) }), pin))
      const bell = Body.dynamic({
        shape: Shape.circle(.37), groups: Groups.make(2), angularDamping: .45,
        joints: [Joint.revolute({ parent, anchor: { x: 0, y: 2 } })]
      })
      world.spawn(Body.prefab, Body.at(bell, { x: pin.x, y: pin.y - 2 }))
      const walker = Body.kinematic({ shape: Shape.box(.58, .9) })
      world.spawn(Body.prefab, Body.at(walker, start))
      return { rings: 0, hero: { ...start, angle: 0 }, bell: { x: pin.x, y: pin.y - 2, angle: 0 } }
    },
    update: {
      Steer: ($, { by }) => $.write(world => { world.setResource(Steering, by) }),
      Contact: ($, { phase, a, b }) => {
        if (phase !== "begin") return $
        const kinds = $.world.rows(view).filter(row => row.entity.index === a.index || row.entity.index === b.index)
          .map(row => row.body.kind)
        return kinds.includes("dynamic") && kinds.includes("kinematic") ? $.evolve({ rings: n => n + 1 }) : $
      }
    },
    step($) {
      const rows = $.world.rows(view)
      const at = (kind: "kinematic" | "dynamic") => {
        const { x, y, angle } = rows.find(row => row.body.kind === kind)!.pose
        return { x, y, angle }
      }
      return $.evolve({ hero: at("kinematic"), bell: at("dynamic") })
    }
  })
  return { BellWalk, BellWalkLogic }
})
