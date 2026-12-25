import { Option, Schema } from "effect"
import { Behavior, Entity, Input, Query, Resource, Scene } from "arcadekit"
import { Body, Groups, Joint, Physics2D, Shape } from "arcadekit/physics/2d"

export const direction = Schema.Literals([-1, 0, 1])
export const Hike = Input.actions("Hike", {
  Walk: Input.axis([Input.keys("ArrowLeft", "ArrowRight"), Input.keys("KeyA", "KeyD")]),
  /** An on-screen button is held or let go, which the walk reads beside the keys. */
  Steer: Input.choice({ by: direction })
})
export const Steering = Resource.make("Steering", Schema.Int, () => 0)
export const view = Query.make({ read: Body.parts() })
export const platforms = [[0, 3, 0], [3, 5, .2], [5, 10, .4]] as const
export const pin = { x: 8, y: 3.2 }
/** Where a moving body stands, copied out of the world on every tick for the page that draws it. */
const place = Schema.Struct({ x: Schema.Finite, y: Schema.Finite, angle: Schema.Finite })
const start = { x: 1, y: .46 }

const physics = Physics2D.define({ substeps: 2 })
const Walk = Behavior.make("Walk", {
  read: { frame: physics.frame, steering: Steering, pose: Body.Pose }, write: { v: Body.Velocity },
  input: { Walk: Hike.Walk }, phase: "motion",
  step({ entity, pose, v, frame, steering, input, dt }) {
    const x = Math.min(9.6 - pose.x, Math.max(.4 - pose.x, (input.Walk || steering) * 3.5 * dt))
    // The controller follows the steps. The velocity-driven body can still push the bell.
    const move = frame.moveCharacter(entity, { x, y: -.04 }, {
      groups: Groups.make(1, 1), step: { height: .25, width: .15 }, snap: .3
    })
    if (Option.isSome(move)) {
      v.x = move.value.movement.x / dt
      v.y = move.value.movement.y / dt
    }
  }
})
const Hiker = Entity.make("Hiker", { has: { ...Body.parts(Body.kinematic({ shape: Shape.box(.58, .9) })), walk: Walk } })
const Bell = Entity.make("Bell", { has: Body.parts() })
/** Whatever stands still: the ground and the pin the bell hangs from. */
const Fixture = Entity.make("Fixture", { has: Body.parts() })

export const BellWalk = Scene.simulation({
  name: "BellWalk", entities: [Hiker, Bell, Fixture], systems: [physics], input: Hike, accepts: [Physics2D.Contact],
  model: Schema.Struct({ rings: Schema.Int, hero: place, bell: place }),
  shares: ({ model }) => model
})

export const BellWalkLogic = BellWalk.logic({
  init: ({ world }) => {
    for (const [from, to, top] of platforms) {
      const block = Body.fixed({ shape: Shape.box(to - from, 1), groups: Groups.make(1) })
      world.spawn(Fixture, { body: block, pose: { x: (from + to) / 2, y: top - .5 } })
    }
    const parent = world.spawn(Fixture, { body: Body.fixed({ shape: Shape.circle(.1) }), pose: pin })
    const bell = Body.dynamic({
      shape: Shape.circle(.37), groups: Groups.make(2), angularDamping: .45,
      joints: [Joint.revolute({ parent, anchor: { x: 0, y: 2 } })]
    })
    world.spawn(Bell, { body: bell, pose: { x: pin.x, y: pin.y - 2 } })
    world.spawn(Hiker, { player: "anyone", pose: start })
    return { rings: 0, hero: { ...start, angle: 0 }, bell: { x: pin.x, y: pin.y - 2, angle: 0 } }
  },
  on: {
    Steer: ($, { by }) => $.write(world => { world.setResource(Steering, by) }),
    Contact: ($, { phase, a, b }) => {
      if (phase !== "begin") return $
      const met = (kind: typeof Bell | typeof Hiker) => $.world.has(a, kind) || $.world.has(b, kind)
      return met(Bell) && met(Hiker) ? $.evolve({ rings: n => n + 1 }) : $
    }
  },
  step($) {
    const at = (kind: typeof Bell | typeof Hiker) => {
      const { x, y, angle } = $.world.rows(kind)[0]!.pose
      return { x, y, angle }
    }
    return $.evolve({ hero: at(Hiker), bell: at(Bell) })
  }
})
