/**
 * The old-runtime Peg Drop, kept only for the tests of the old inspector and the old runtime.
 *
 * `examples/profiling` moved to the scene kernel in phase 5 of `design/rendering-api/PLAN.md`. Phase 6 deletes this
 * file with the runtime it belongs to.
 */
import { Effect, Schema } from "effect"
import { Message, Event, Scene, Tick } from "arcadekit"
import { Component, Field, Phase, Prefab, Query, System, World } from "arcadekit/ecs"
import { Body, Shape } from "arcadekit/physics/2d"
import { Rapier2D } from "@arcadekit/rapier/2d"

export const scores = [10, 25, 50, 100, 50, 25, 10]
export const scale = 50
const ball = Body.dynamic({ shape: Shape.circle(.17), restitution: .54, friction: .08, ccd: true })
const peg = Body.fixed({ shape: Shape.circle(.1), restitution: .55 })
const wall = Body.fixed({ shape: Shape.box(.2, 11) })
const divider = Body.fixed({ shape: Shape.box(.08, 1.1) })
const Born = Component.struct("Born", { tick: Field.u32() })
const Marble = Prefab.make("Marble", { ...Body.parts, born: Born })
export const marbles = Query.make({ read: { pose: Body.Pose, born: Born } })
export const pegs = Array.from({ length: 6 }, (_, row) =>
  Array.from({ length: row % 2 ? 8 : 9 }, (_, i) => ({ x: 1.2 + 1.1 * i + (row % 2) * .55, y: 1.65 + row * .99 }))).flat()

class AddScore extends Message.make("AddScore", { input: { points: Schema.Int } }) {}
export class Scored extends Event.make("Scored", { points: Schema.Int }) {}
class Released extends Event.make("Released", { x: Schema.Number, burst: Schema.Boolean }) {}
export class Drop extends Message.make("Drop", { input: { x: Schema.Number, burst: Schema.Boolean } }) {}

const collect = System.define("Collect", {
  query: marbles, phase: Phase.contacts, messages: [AddScore], commands: true
}).make(({ rows, despawn, send, tick }) => {
  rows.forEach(({ pose, entity, born }) => {
    if (pose.y >= 7.78) {
      const bin = Math.max(0, Math.min(6, Math.floor(pose.x / 1.6)))
      send(new AddScore({ points: scores[bin]! }))
      despawn(entity)
    } else if (tick - born.tick > 480) despawn(entity)
  })
})

// A slow feed keeps the profiler active between player drops.
const feeder = System.define("Feeder", { phase: Phase.intent, every: 42, commands: true }).make(({ spawn, tick, random }) => {
  spawn(Marble, { ...Body.at(ball, { x: 1 + random() * 9.2, y: .36, vx: random() - .5 }), born: { tick } })
})

export const pegDrop = Effect.gen(function*() {
  const physics = yield* Rapier2D.make({ gravity: { x: 0, y: 18 }, substeps: 2 })
  const world = World.define({
    ...physics, components: [...physics.components, Born], systems: [feeder, ...physics.systems, collect]
  })
  return Scene.define({
    name: "PegDrop", clock: Tick.fixed(60), world, messages: [Drop, AddScore], events: [Released, Scored],
    model: Schema.Struct({ score: Schema.Int, landed: Schema.Int })
  }).logic({
    init({ world }) {
      for (const x of [0, 11.2]) world.spawn(Body.prefab, Body.at(wall, { x, y: 4 }))
      for (const point of pegs) world.spawn(Body.prefab, Body.at(peg, point))
      for (let i = 1; i < 7; i++) world.spawn(Body.prefab, Body.at(divider, { x: i * 1.6, y: 7.8 }))
      return { score: 0, landed: 0 }
    },
    update: {
      Drop($, { x, burst }) {
        const { random, tick } = $
        const count = Math.min(burst ? 20 : 1, 80 - $.world.count(marbles))
        if (count <= 0) return $.model
        return $.write(world => {
          for (let i = 0; i < count; i++) {
            const at = burst ? .6 + (i % 10) * 1.1 + random() * .14 : Math.max(.4, Math.min(10.8, x))
            const y = i < 10 ? .91 : .3
            world.spawn(Marble, { ...Body.at(ball, { x: at, y, vx: random() * 2 - 1 }), born: { tick } })
          }
        }).emit(new Released({ x, burst }))
      },
      AddScore: ($, { points }) => $.evolve({ score: n => n + points, landed: n => n + 1 }).emit(new Scored({ points }))
    }
  })
})
