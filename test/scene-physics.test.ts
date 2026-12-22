import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Actions, Message, Player, Scene, Session } from "arcadekit"
import { Component, Prefab, Query, World } from "arcadekit/ecs"
import { Body, Physics2D, Shape } from "arcadekit/physics/2d"
import { Rapier2D } from "@arcadekit/rapier/2d"

/** A ball on a floor that one player can shove sideways. Small enough to drive a whole match by hand. */
class Shove extends Message.player("Shove") {}
const Ball = Component.tag("Ball")
const Rolling = Prefab.make("Rolling", { ...Body.parts, ball: Ball })
const balls = Query.make({ read: { pose: Body.Pose, ball: Ball } })
const settings = Physics2D.define({ gravity: { x: 0, y: -9.81 }, substeps: 2 })
const ball = Body.dynamic({ shape: Shape.circle(0.25), friction: 0.4 })
const floor = Body.fixed({ shape: Shape.box(12, 0.5) })
const shove = { x: 0.4, y: 0, angular: 0 }

const nudge = (physics: Physics2D.Integration) => {
  const Nudge = Scene.simulation({
    name: "Nudge",
    world: World.define({ ...physics, components: [...physics.components, Ball] }),
    model: Schema.Struct({ shoves: Schema.Int }),
    messages: [Shove],
    shares: ({ model }) => model
  })
  return Nudge.logic({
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
}

const pusher = Player.Id.make("pusher")
const idle = Player.Id.make("idle")
const empty: Actions.Frame = { actions: {}, groups: [], messages: [] }
const roster = [pusher, idle]

it.effect("a prediction the solver has to re-simulate lands on the same bytes as a match that never guessed", () =>
  Effect.scoped(Effect.gen(function*() {
    const physics = yield* Rapier2D.make(settings)
    const NudgeLogic = nudge(physics)
    const open = () =>
      Session.run(Session.online(NudgeLogic, { room: "yard", seats: 2 }), { role: "client", authority: idle })
    const framed = (): Actions.Frame => {
      const source = open()
      source.send(pusher, "Nudge", new Shove())
      return JSON.parse(JSON.stringify(source.outgoing(pusher, empty)))
    }
    const push = framed()
    const shoved = 8
    const length = 18
    const play = (game: ReturnType<typeof open>, through: number) => {
      for (let tick = 1; tick <= through; tick++) {
        game.line.enroll(tick, roster)
        game.line.submit(tick, idle, empty)
        game.line.submit(tick, pusher, tick === shoved ? push : empty)
        game.line.advance()
        Effect.runSync(game.confirm(tick))
      }
    }
    const clean = open()
    play(clean, length)

    // The same match, with the shove and everything after it predicted before the pusher's frame lands.
    const slow = open()
    play(slow, shoved - 1)
    for (let tick = shoved; tick <= length; tick++) {
      slow.line.enroll(tick, roster)
      slow.line.submit(tick, idle, empty)
      slow.line.advance()
    }
    const predicted = slow.checkpoint()
    for (let tick = shoved; tick <= length; tick++) {
      slow.line.submit(tick, pusher, tick === shoved ? push : empty)
    }
    Effect.runSync(slow.confirm(length))
    assert.ok(slow.progress().rollbacks > 0)
    // Every tick from the shove on was simulated twice. The second pass is byte for byte the first match's.
    assert.notEqual(predicted, slow.checkpoint())
    assert.equal(slow.checkpoint(), clean.checkpoint())
  })))

it.effect("a world restored from a format 5 checkpoint keeps simulating the same bytes", () =>
  Effect.scoped(Effect.gen(function*() {
    const physics = yield* Rapier2D.make(settings)
    const NudgeLogic = nudge(physics)
    const first = Session.run(Session.local(NudgeLogic))
    for (let tick = 1; tick <= 12; tick++) yield* first.tick()
    first.send(Player.Id.make("0"), "Nudge", new Shove())
    for (let tick = 13; tick <= 20; tick++) yield* first.tick()
    const saved = first.checkpoint()
    const second = Session.run(Session.local(NudgeLogic, { resume: saved }))
    assert.equal(second.checkpoint(), saved)
    for (let tick = 21; tick <= 60; tick++) {
      yield* first.tick()
      yield* second.tick()
      assert.equal(second.checkpoint(), first.checkpoint())
    }
  })))

it.effect("the native world goes with the engine's scope, not with the session", () =>
  Effect.gen(function*() {
    const outside = yield* Effect.scoped(Effect.gen(function*() {
      const physics = yield* Rapier2D.make(settings)
      const NudgeLogic = nudge(physics)
      const game = Session.run(Session.local(NudgeLogic))
      for (let tick = 1; tick <= 5; tick++) yield* game.tick()
      // A scene that unmounts and a prediction that is thrown away leave the solver with nothing to free: the
      // node holds its world as bytes, and the engine keeps one live native world behind them.
      return game
    }))
    const failure = yield* Effect.flip(outside.tick())
    assert.equal(failure._tag, "TickFailed")
    assert.match(String(failure.cause), /Rapier scope has closed/)
  }))
