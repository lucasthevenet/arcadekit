import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Input, Message, Player, Scene, Session } from "arcadekit"
import { Component, Prefab, Query, World } from "arcadekit/ecs"
import { Body, Physics2D, Shape } from "arcadekit/physics/2d"
import { Rapier2D } from "@arcadekit/rapier/2d"

/** A ball on a floor that one player can shove sideways. Small enough to drive a whole match by hand. */
class Shove extends Message.player("Shove") {}
const Ball = Component.tag("Ball")
const Rolling = Prefab.make("Rolling", { ...Body.parts, ball: Ball })
const balls = Query.make({ read: { pose: Body.Pose, ball: Ball } })
const physics = Physics2D.define({ gravity: { x: 0, y: -9.81 }, substeps: 2 })
const ball = Body.dynamic({ shape: Shape.circle(0.25), friction: 0.4 })
const floor = Body.fixed({ shape: Shape.box(12, 0.5) })
const shove = { x: 0.4, y: 0, angular: 0 }

const Nudge = Scene.simulation({
  name: "Nudge",
  world: World.define({ ...physics, components: [...physics.components, Ball] }),
  model: Schema.Struct({ shoves: Schema.Int }),
  messages: [Shove],
  shares: ({ model }) => model
})
const NudgeLogic = Nudge.logic({
  init: $ => {
    $.world.spawn(Body.prefab, Body.at(floor, { x: 0, y: -0.25 }))
    $.world.spawn(Rolling, Body.at(ball, { x: 0, y: 0.25 }))
    return { shoves: 0 }
  },
  update: {
    Shove: $ => $.write(world => {
      world.set(world.rows(balls)[0]!.entity, Body.Impulse, shove)
    }).evolve({ shoves: $.model.shoves + 1 })
  }
})

const pusher = Player.Id.make("pusher")
const idle = Player.Id.make("idle")
const empty: Input.Frame = { actions: {}, groups: [], messages: [] }
const roster = [pusher, idle]

it.effect("a prediction the solver has to re-simulate lands on the same bytes as a match that never guessed", () =>
  Effect.gen(function*() {
    const open = Session.run(Session.online(NudgeLogic, { room: "yard", seats: 2 }), {
      role: "client", authority: idle
    })
    const framed = Effect.gen(function*() {
      const source = yield* open
      source.send(pusher, "Nudge", new Shove())
      return JSON.parse(JSON.stringify(source.outgoing(pusher, empty))) as Input.Frame
    })
    const push = yield* framed
    const shoved = 8
    const length = 18
    const play = (game: Session.Running, through: number) => Effect.gen(function*() {
      for (let tick = 1; tick <= through; tick++) {
        game.line.enroll(tick, roster)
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
      slow.line.enroll(tick, roster)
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
  }).pipe(Effect.provide(Rapier2D.layer)))

it.effect("a world restored from a format 5 checkpoint keeps simulating the same bytes", () =>
  Effect.gen(function*() {
    const first = yield* Session.run(Session.local(NudgeLogic))
    for (let tick = 1; tick <= 12; tick++) yield* first.tick()
    first.send(Player.Id.make("0"), "Nudge", new Shove())
    for (let tick = 13; tick <= 20; tick++) yield* first.tick()
    const saved = first.checkpoint()
    const second = yield* Session.run(Session.local(NudgeLogic, { resume: saved }))
    assert.equal(second.checkpoint(), saved)
    for (let tick = 21; tick <= 60; tick++) {
      yield* first.tick()
      yield* second.tick()
      assert.equal(second.checkpoint(), first.checkpoint())
    }
  }).pipe(Effect.provide(Rapier2D.layer)))

it.effect("the native world goes with the engine's scope, not with the session", () =>
  Effect.gen(function*() {
    const outside = yield* Effect.gen(function*() {
      const game = yield* Session.run(Session.local(NudgeLogic))
      for (let tick = 1; tick <= 5; tick++) yield* game.tick()
      // A scene that unmounts and a prediction that is thrown away leave the solver with nothing to free: the
      // node holds its world as bytes, and the engine keeps one live native world behind them.
      return game
    }).pipe(Effect.provide(Rapier2D.layer))
    const failure = yield* Effect.flip(outside.tick())
    assert.equal(failure._tag, "TickFailed")
    assert.match(String(failure.cause), /Rapier scope has closed/)
  }))
