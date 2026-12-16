import { Effect, Option, Schema } from "effect"
import { Input, Scene, Tick } from "arcadekit"
import { Phase, Query, System, World } from "arcadekit/ecs"
import { Body, Groups, Joint, Physics2D, Shape } from "arcadekit/physics/2d"

const input = { walk: Input.axis() }
export const view = Query.make({ read: Body.parts })
export const platforms = [[0, 3, 0], [3, 5, .2], [5, 10, .4]] as const
export const pin = { x: 8, y: 3.2 }
export const bellWalk = Effect.gen(function*() {
  const physics = yield* Physics2D.Engine
  const walk = System.define("Walk", {
    phase: Phase.motion, input, read: { frame: physics.frame },
    query: Query.make({ read: { body: Body.Config, pose: Body.Pose }, write: { v: Body.Velocity } })
  }).make(({ rows, resources, input, dt }) => {
    rows.forEach(({ entity, pose, body, v }) => {
      if (body.kind !== "kinematic") return
      const x = Math.min(9.6 - pose.x, Math.max(.4 - pose.x, input.walk * 3.5 * dt))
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
  const world = World.define({ ...physics, systems: [walk, ...physics.systems] })
  return Scene.define({
    name: "BellWalk", world, input, clock: Tick.fixed(60), model: Schema.Int, events: [Physics2D.Contact]
  }).logic({
    init({ world }) {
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
      world.spawn(Body.prefab, Body.at(walker, { x: 1, y: .46 }))
      return 0
    },
    evolve: {
      Contact(count, { phase, a, b }, $) {
        if (phase !== "begin") return count
        const bodies = $.world.rows(view)
        const kinds = bodies.filter(row => row.entity.index === a.index || row.entity.index === b.index)
          .map(row => row.body.kind)
        return count + Number(kinds.includes("dynamic") && kinds.includes("kinematic"))
      }
    }
  })
})
