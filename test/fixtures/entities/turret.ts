/** A turret aims and fires. Its bullets fly, wear down what they hit, and are gone after a while. */
import { Schema } from "effect"
import { Behavior, Entity, Field, Message, Scene, System } from "arcadekit"
import { Vec2 } from "arcadekit/math"
import { Move } from "./driving.ts"
import { Heading, Position, Velocity } from "./parts.ts"

/** Flies until it hits something, or its time is over. */
export const Bullet = Entity.make("Bullet", {
  has: [Position, Velocity, Move],
  state: { from: Field.entity(), damage: Field.u8(2), left: Field.timer(90) },
  on: { left: ({ despawn }) => despawn() }
})

/** Looks at its target, as long as it has one. */
export const Aim = Behavior.make("Aim", {
  state: { target: Field.entity() },
  read: [Position],
  write: [Heading],
  phase: "decide",
  step: ({ state, position, heading, get }) => {
    const target = state.target && get(state.target, Position)
    if (target) heading.angle = Vec2.angle(Vec2.subtract(target, position))
  }
})

/** Fires where it faces, again and again. */
export const Gun = Behavior.make("Gun", {
  state: { every: Field.u16(20), reload: Field.timer(20), speed: Field.f32(12) },
  read: [Position, Heading],
  spawns: [Bullet],
  on: {
    reload: ({ state, position, heading, entity, spawn }) => {
      state.reload = state.every
      spawn(Bullet, {
        position, velocity: Vec2.scale(Vec2.fromAngle(heading.angle), state.speed), state: { from: entity }
      })
    }
  }
})

export class Hurt extends Message.make("Hurt", { points: Schema.Int }) {}
export class Wrecked extends Message.make("Wrecked") {}
/** Takes damage, and takes its entity along when there is nothing left. */
export const Health = Behavior.make("Health", {
  state: { points: Field.u8(10) },
  accepts: [Hurt],
  emits: [Wrecked],
  on: {
    Hurt: ({ state, despawn, emit }, { points }) => {
      state.points = Math.max(0, state.points - points)
      if (state.points > 0) return
      emit(new Wrecked())
      despawn()
    }
  }
})

/** Tell what a bullet hits. How a thing takes it is up to that thing. */
export const Strike = System.make("Strike", {
  queries: { bullets: Bullet, targets: { read: [Position], with: [Health] } },
  sends: [Hurt],
  step: ({ queries, send, despawn }) => {
    queries.bullets.forEach(({ entity, position, bullet }) => {
      let hit = false
      queries.targets.forEach(target => {
        const own = bullet.from !== null && Entity.same(target.entity, bullet.from)
        if (hit || own || Vec2.distance(position, target.position) > 0.7) return
        hit = true
        send(target.entity, new Hurt({ points: bullet.damage }))
        despawn(entity)
      })
    })
  }
})

export const Turret = Entity.make("Turret", { has: [Position, Heading, Aim, Gun] })
export const Target = Entity.make("Target", { has: [Position, Health] })

export const Range = Scene.simulation({
  name: "Range",
  entities: [Turret, Target],
  systems: [Strike],
  model: Schema.Struct({ wrecks: Schema.Int }),
  accepts: [Wrecked]
})
export const RangeLogic = Range.logic({
  init: ({ world }) => {
    const target = world.spawn(Target, { position: { x: 6, y: 0 }, health: { points: 5 } })
    world.spawn(Turret, { position: { x: 0, y: 0 }, aim: { target } })
    world.spawn(Turret, { position: { x: 0, y: 9 }, gun: { every: 30 } })
    return { wrecks: 0 }
  },
  on: { Wrecked: $ => $.evolve({ wrecks: n => n + 1 }) }
})
