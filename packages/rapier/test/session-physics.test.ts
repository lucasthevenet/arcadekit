import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect } from "effect"
import { Input, Node, Player, Session } from "arcadekit"
import { Component, Prefab, Query, World } from "arcadekit/ecs"
import { Body, Physics2D, Shape } from "arcadekit/physics/2d"
import { engines } from "./engines.ts"
import { present } from "../../arcadekit/src/internal/kernel/players.js"
import { many, shared } from "../../arcadekit/test/hosting.ts"

/** A ball on a floor that one player can shove sideways. Small enough to drive a whole match by hand. */
const Hands = Input.actions("Hands", { Shove: Input.button() })
const Ball = Component.tag("Ball")
const Rolling = Prefab.make("Rolling", { ...Body.parts, ball: Ball })
const balls = Query.make({ read: { pose: Body.Pose, ball: Ball } })
const physics = Physics2D.define({ gravity: { x: 0, y: -9.81 }, substeps: 2 })
const ball = Body.dynamic({ shape: Shape.circle(0.25), friction: 0.4 })
const floor = Body.fixed({ shape: Shape.box(12, 0.5) })
const shove = { x: 0.4, y: 0, angular: 0 }

const Yard = World.define({ ...physics, components: [...physics.components, Ball] })
class Nudge extends Node.Service<Nudge>()("Nudge", {
  make: Effect.fnUntraced(function*() {
    const yard = yield* World.add("Yard", Yard, world => {
      world.spawn(Body.prefab, Body.at(floor, { x: 0, y: -0.25 }))
      world.spawn(Rolling, Body.at(ball, { x: 0, y: 0.25 }))
    })
    const shoves = yield* Node.state(0)
    yield* Node.connect(Player.anyone.pressed(Hands.Shove), Effect.fnUntraced(function*() {
      yield* yard.change(world => world.set(world.rows(balls)[0]!.entity, Body.Impulse, shove))
      yield* shoves.update(n => n + 1)
    }))
  })
}) {}
const Game = Node.simulation(Nudge, { input: [Hands] })

const pusher = Player.Id.make("pusher")
const idle = Player.Id.make("idle")
const empty: Input.Frame = { actions: {}, groups: [] }
const roster = [pusher, idle]

it.effect.each(engines)("a prediction the solver has to re-simulate lands on the same bytes as a match that never guessed, on $name", ({ layer }) =>
  Effect.gen(function*() {
    const open = shared(many(Game, { room: "yard", seats: 2 }))
    const framed = Effect.gen(function*() {
      const source = yield* open
      source.press(pusher, Hands.Shove)
      return JSON.parse(JSON.stringify(source.outgoing(pusher, empty))) as Input.Frame
    })
    const push = yield* framed
    const shoved = 8
    const length = 18
    const play = (game: Session.Running, through: number) => Effect.gen(function*() {
      for (let tick = 1; tick <= through; tick++) {
        game.line.enroll(tick, present(roster))
        game.line.submit(tick, idle, empty)
        game.line.submit(tick, pusher, tick === shoved ? push : empty)
        game.line.advance()
        yield* game.confirm(tick)
      }
    })
    const clean = yield* open
    yield* play(clean, length)

    // The same match, with the shove and everything after it predicted before the pusher's frame lands.
    const slow = yield* open
    yield* play(slow, shoved - 1)
    for (let tick = shoved; tick <= length; tick++) {
      slow.line.enroll(tick, present(roster))
      slow.line.submit(tick, idle, empty)
      slow.line.advance()
    }
    const predicted = slow.checkpoint()
    for (let tick = shoved; tick <= length; tick++) {
      slow.line.submit(tick, pusher, tick === shoved ? push : empty)
    }
    yield* slow.confirm(length)
    assert.ok(slow.progress().rollbacks > 0)
    // Every tick from the shove on was simulated twice. The second pass is byte for byte the first match's.
    assert.notEqual(predicted, slow.checkpoint())
    assert.equal(slow.checkpoint(), clean.checkpoint())
  }).pipe(Effect.provide(layer)))

it.effect.each(engines)("a world restored from a checkpoint keeps simulating the same bytes, on $name", ({ layer }) =>
  Effect.gen(function*() {
    const first = yield* Session.run(Game)
    for (let tick = 1; tick <= 12; tick++) yield* first.tick()
    first.press("0", Hands.Shove)
    for (let tick = 13; tick <= 20; tick++) yield* first.tick()
    const saved = first.checkpoint()
    const second = yield* Session.run(Game, { resume: saved })
    assert.equal(second.checkpoint(), saved)
    for (let tick = 21; tick <= 60; tick++) {
      yield* first.tick()
      yield* second.tick()
      assert.equal(second.checkpoint(), first.checkpoint())
    }
  }).pipe(Effect.provide(layer)))

it.effect.each(engines)("the native world goes with the engine's scope, not with the session, on $name", ({ layer }) =>
  Effect.gen(function*() {
    const outside = yield* Effect.gen(function*() {
      const game = yield* Session.run(Game)
      for (let tick = 1; tick <= 5; tick++) yield* game.tick()
      // A node that is freed and a prediction that is thrown away leave the solver with nothing to free: the
      // node holds its world as bytes, and the engine keeps one live native world behind them.
      return game
    }).pipe(Effect.provide(layer))
    const failure = yield* Effect.flip(outside.tick())
    assert.equal(failure._tag, "TickFailed")
    assert.match(String(failure.cause), /scope has closed/)
  }))
