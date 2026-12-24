import { Schema } from "effect"
import { Input, Message, Scene } from "arcadekit"
import { Component, Field, Phase, Prefab, Query, System, World } from "arcadekit/ecs"

export const Position = Component.struct("Position", { x: Field.i32() })
export const Velocity = Component.struct("Velocity", { x: Field.i32() })
export const Strength = Component.struct("Strength", { left: Field.u8() })
export const Snowball = Prefab.make("Snowball", { at: Position, velocity: Velocity })
export const Wall = Prefab.make("Wall", { at: Position, strength: Strength })

export class Toppled extends Message.make("Toppled", { tick: Schema.Int }) {}

/** The players stand at the two ends of the yard, and the wall halfway between them. */
const width = 24
export const Yard = Input.actions("Yard", {
  Toss: Input.choice({ from: Schema.Literals(["left", "right"]) })
})

export const Fly = System.define("Fly", {
  phase: Phase.motion, query: Query.make({ read: { velocity: Velocity }, write: { at: Position } })
}).make(({ rows }) => {
  rows.forEach(({ at, velocity }) => { at.x += velocity.x })
})

export const Balls = Query.make({ read: { at: Position }, with: [Velocity] })
export const Walls = Query.make({ read: { at: Position }, write: { strength: Strength } })

/** Each ball finds the walls as the ball before it left them. A spent ball stays in the queries until the phase ends. */
export const Splat = System.define("Splat", {
  phase: Phase.contacts, queries: { balls: Balls, walls: Walls }, commands: true
}).make(({ queries, despawn }) => {
  queries.balls.forEach(ball => {
    let spent = ball.at.x < 0 || ball.at.x > width
    queries.walls.forEach(wall => {
      if (spent || wall.strength.left === 0 || wall.at.x !== ball.at.x) return
      wall.strength.left--
      spent = true
    })
    if (spent) despawn(ball.entity)
  })
})

/** Clears what `Splat` wore down, in a later phase. */
export const Collapse = System.define("Collapse", {
  phase: Phase.cleanup, query: Query.make({ read: { strength: Strength } }), commands: true, emits: [Toppled]
}).make(({ rows, despawn, emit, tick }) => {
  rows.forEach(({ entity, strength }) => {
    if (strength.left > 0) return
    despawn(entity)
    emit(new Toppled({ tick }))
  })
})

export const Snowballs = Scene.simulation({
  name: "Snowballs",
  world: World.define({ components: [Position, Velocity, Strength], systems: [Fly, Splat, Collapse] }),
  input: Yard,
  emits: [Toppled]
})

export const SnowballsLogic = Snowballs.logic({
  init({ world }) {
    world.spawn(Wall, { at: { x: width / 2 }, strength: { left: 2 } })
    return {}
  },
  on: {
    Toss: ($, { from }) => $.write(world => {
      world.spawn(Snowball, from === "left"
        ? { at: { x: 0 }, velocity: { x: 3 } }
        : { at: { x: width }, velocity: { x: -3 } })
    })
  }
})
