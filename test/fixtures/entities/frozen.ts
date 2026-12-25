/** What is true of an entity for a second: it is frozen, it is slow, or nothing can hurt it. */
import { Behavior, Entity, Field, Input, Scene } from "arcadekit"
import { Move } from "./driving.ts"
import { Heading, Position, Velocity } from "./parts.ts"
import { Bullet, Gun, Health, Hurt, Wrecked } from "./turret.ts"

export const Walk = Behavior.make("Walk", {
  state: { speed: Field.f32(2) },
  write: [Velocity],
  step: ({ state, velocity }) => { velocity.x = state.speed }
})

/** Stops the legs and the gun. The gun does not reload in the ice either, because its timer stands still. */
export const Frozen = Behavior.make("Frozen", {
  state: { left: Field.timer(60) },
  write: [Velocity],
  suspends: [Walk, Gun],
  on: { left: ({ detach }) => detach() },
  step: ({ velocity }) => { velocity.x = 0 }
})

/** No hit reaches the health behind a shield, because a rule that sleeps hears nothing. */
export const Shielded = Behavior.make("Shielded", {
  state: { left: Field.timer(60) },
  suspends: [Health],
  on: { left: ({ detach }) => detach() }
})

/** Halves whatever speed another rule decided. That rule does not know. */
export const Tired = Behavior.make("Tired", {
  change: [Velocity],
  step: ({ velocity }) => { velocity.x /= 2 }
})

export const Guard = Entity.make("Guard", {
  has: [Position, Heading, Velocity, Walk, Move, Health, Gun({ every: 40, reload: 40 })],
  // It may have these for a while. Nothing else can be attached to a guard.
  can: [Frozen, Shielded, Tired]
})

export const Magic = Input.actions("Magic", {
  Freeze: Input.button([Input.key("KeyF")]),
  Shield: Input.button([Input.key("KeyG")]),
  Strike: Input.button([Input.key("KeyH")])
})

export const Gate = Scene.simulation({ name: "Gate", entities: [Guard, Bullet], input: Magic, emits: [Wrecked] })
export const GateLogic = Gate.logic({
  init: ({ world }) => {
    world.spawn(Guard, { position: { x: 0, y: 0 } })
    world.spawn(Guard, { position: { x: 0, y: 5 }, tired: true })
  },
  on: {
    Freeze: $ => $.write(world => world.rows(Guard).forEach(guard => world.attach(guard.entity, Frozen))),
    Shield: $ => $.write(world => world.rows(Guard).slice(0, 1).forEach(guard => world.attach(guard.entity, Shielded, { left: 30 }))),
    Strike: $ => $.write(world => world.send(Guard, new Hurt({ points: 3 })))
  }
})
