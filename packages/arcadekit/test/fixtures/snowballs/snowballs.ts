import { Effect, Schema } from "effect"
import { Input, Message, Node, Player } from "arcadekit"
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
  phase: Phase.cleanup, query: Query.make({ read: { strength: Strength } }), commands: true, sends: [Toppled]
}).make(({ rows, despawn, send, tick }) => {
  rows.forEach(({ entity, strength }) => {
    if (strength.left > 0) return
    despawn(entity)
    send(new Toppled({ tick }))
  })
})

const Battle = World.define({ components: [Position, Velocity, Strength], systems: [Fly, Splat, Collapse] })

export class Snowballs extends Node.Service<Snowballs>()("Snowballs", {
  make: Effect.fnUntraced(function*() {
    const battle = yield* World.add("Battle", Battle, world => void world.spawn(Wall, {
      at: { x: width / 2 }, strength: { left: 2 }
    }))
    yield* Node.connect(Player.anyone.pressed(Yard.Toss), ({ data: { from } }) => battle.change(world => void world.spawn(
      Snowball, from === "left" ? { at: { x: 0 }, velocity: { x: 3 } } : { at: { x: width }, velocity: { x: -3 } }
    )))
    yield* Node.connect(battle.heard(Toppled), Node.announce)
    return { battle: battle.view }
  })
}) {}

export const SnowballsGame = Node.simulation(Snowballs, { input: [Yard], emits: [Toppled] })
