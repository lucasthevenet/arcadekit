/**
 * Peg Drop: eighty marbles, one solver and a feeder that never stops, which is what the profiler is for.
 *
 * A node of the game holds the world, so every marble is checkpointed, rolled back and replayed with the score beside
 * it. The page that shows it is in `profiling-view.ts`. The clock lives on the host, not in the game.
 */
import { Effect, Random, Schema } from "effect"
import { Input, Message, Node } from "arcadekit"
import { Component, Field, Phase, Prefab, Query, System, World } from "arcadekit/ecs"
import { Body, Physics2D, Shape } from "arcadekit/physics/2d"

export const scores = [10, 25, 50, 100, 50, 25, 10]
export const scale = 50
const physics = Physics2D.define({ gravity: { x: 0, y: 18 }, substeps: 2 })
const ball = Body.dynamic({ shape: Shape.circle(.17), restitution: .54, friction: .08, ccd: true })
const peg = Body.fixed({ shape: Shape.circle(.1), restitution: .55 })
const wall = Body.fixed({ shape: Shape.box(.2, 11) })
const divider = Body.fixed({ shape: Shape.box(.08, 1.1) })
/** How many ticks a marble may still roll before it is taken off the board. */
const Life = Component.struct("Life", { left: Field.u32() })
const Marble = Prefab.make("Marble", { ...Body.parts, life: Life })
export const marbles = Query.make({ read: { pose: Body.Pose }, write: { life: Life } })
const fresh = { left: 480 }
export const pegs = Array.from({ length: 6 }, (_, row) =>
  Array.from({ length: row % 2 ? 8 : 9 }, (_, i) => ({ x: 1.2 + 1.1 * i + (row % 2) * .55, y: 1.65 + row * .99 }))).flat()

class AddScore extends Message.make("AddScore", { points: Schema.Int }) {}
export class Scored extends Message.make("Scored", { points: Schema.Int }) {}
export class Released extends Message.make("Released", { x: Schema.Number, burst: Schema.Boolean }) {}

/** A marble dropped at `x`, or a burst of twenty across the board. */
export const Feed = Input.actions("Feed", { Drop: Input.choice({ x: Schema.Number, burst: Schema.Boolean }) })

const collect = System.define("Collect", {
  query: marbles, phase: Phase.contacts, sends: [AddScore], commands: true
}).make(({ rows, despawn, send }) => {
  rows.forEach(({ pose, entity, life }) => {
    if (pose.y >= 7.78) {
      const bin = Math.max(0, Math.min(6, Math.floor(pose.x / 1.6)))
      send(new AddScore({ points: scores[bin]! }))
      despawn(entity)
    } else if (life.left === 0) despawn(entity)
    else life.left -= 1
  })
})

// A slow feed keeps the profiler busy between player drops.
const feeder = System.define("Feeder", { phase: Phase.intent, every: 42, commands: true }).make(({ spawn, random }) => {
  spawn(Marble, { ...Body.at(ball, { x: 1 + random() * 9.2, y: .36, vx: random() - .5 }), life: fresh })
})

const Board = World.define({
  ...physics, components: [...physics.components, Life], systems: [feeder, ...physics.systems, collect]
})

export class PegDrop extends Node.Service<PegDrop>()("PegDrop", {
  make: Effect.fnUntraced(function*() {
    const board = yield* World.add("Board", Board, world => {
      for (const x of [0, 11.2]) world.spawn(Body.prefab, Body.at(wall, { x, y: 4 }))
      for (const point of pegs) world.spawn(Body.prefab, Body.at(peg, point))
      for (let i = 1; i < 7; i++) world.spawn(Body.prefab, Body.at(divider, { x: i * 1.6, y: 7.8 }))
    })
    const score = yield* Node.state(0)
    yield* Node.connect(Input.pressed(Feed.Drop), Effect.fnUntraced(function*({ x, burst }) {
      const count = Math.min(burst ? 20 : 1, 80 - (yield* board.view).count(marbles))
      if (count <= 0) return
      const falling = yield* Effect.forEach(Array.from({ length: count }, (_, i) => i), Effect.fnUntraced(function*(i) {
        const at = burst ? .6 + (i % 10) * 1.1 + (yield* Random.next) * .14 : Math.max(.4, Math.min(10.8, x))
        return { x: at, y: i < 10 ? .91 : .3, vx: (yield* Random.next) * 2 - 1 }
      }))
      yield* board.change(world => {
        for (const at of falling) world.spawn(Marble, { ...Body.at(ball, at), life: fresh })
      })
      yield* Node.announce(new Released({ x, burst }))
    }))
    yield* Node.connect(board.heard(AddScore), Effect.fnUntraced(function*({ points }) {
      yield* score.update(n => n + points)
      yield* Node.announce(new Scored({ points }))
    }))
    return { score: score.get, marbles: Effect.map(board.view, world => world.rows(marbles)) }
  })
}) {}

export const PegDropGame = Node.simulation(PegDrop, { input: [Feed], players: 1, emits: [Released, Scored] })
