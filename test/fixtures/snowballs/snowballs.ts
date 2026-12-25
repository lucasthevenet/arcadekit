import { Schema } from "effect"
import { Behavior, Component, Entity, Field, Input, Message, Query, Scene, System } from "arcadekit"

export const Position = Component.make("Position", { x: Field.i32() })
export const Velocity = Component.make("Velocity", { x: Field.i32() })
export const Strength = Component.make("Strength", { left: Field.u8() })

export class Toppled extends Message.make("Toppled", { tick: Schema.Int }) {}

/** The players stand at the two ends of the yard, and the wall halfway between them. */
const width = 24
export const Yard = Input.actions("Yard", {
  Toss: Input.choice({ from: Schema.Literals(["left", "right"]) })
})

export const Fly = Behavior.make("Fly", {
  read: { velocity: Velocity }, write: { at: Position }, phase: "motion",
  step: ({ at, velocity }) => { at.x += velocity.x }
})

/** Clears what `Splat` wore down, in a later phase. */
export const Collapse = Behavior.make("Collapse", {
  read: { strength: Strength }, phase: "cleanup", emits: [Toppled],
  step: ({ strength, despawn, emit, tick }) => {
    if (strength.left > 0) return
    despawn()
    emit(new Toppled({ tick }))
  }
})

export const Snowball = Entity.make("Snowball", { has: { at: Position, velocity: Velocity, fly: Fly } })
export const Wall = Entity.make("Wall", { has: { at: Position, strength: Strength, collapse: Collapse } })

export const Balls = Query.make({ read: { at: Position }, with: [Velocity] })
export const Walls = Query.make({ read: { at: Position }, write: { strength: Strength } })

/** Each ball finds the walls as the ball before it left them. */
export const Splat = System.make("Splat", {
  phase: "contacts", queries: { balls: Balls, walls: Walls },
  step: ({ queries, despawn }) => queries.balls.forEach(ball => {
    let spent = ball.at.x < 0 || ball.at.x > width
    queries.walls.forEach(wall => {
      if (spent || wall.strength.left === 0 || wall.at.x !== ball.at.x) return
      wall.strength.left--
      spent = true
    })
    if (spent) despawn(ball.entity)
  })
})

export const Snowballs = Scene.simulation({
  name: "Snowballs",
  entities: [Snowball, Wall],
  systems: [Splat],
  input: Yard,
  emits: [Toppled]
})

export const SnowballsLogic = Snowballs.logic({
  init({ world }) {
    world.spawn(Wall, { at: { x: width / 2 }, strength: { left: 2 } })
  },
  on: {
    Toss: ($, { from }) => $.write(world => {
      world.spawn(Snowball, from === "left"
        ? { at: { x: 0 }, velocity: { x: 3 } }
        : { at: { x: width }, velocity: { x: -3 } })
    })
  }
})
