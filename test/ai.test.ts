import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Input, Message, Node, Player } from "arcadekit"
import { Component, Phase, Prefab, Query, System, World } from "arcadekit/ecs"
import { Story } from "arcadekit/testing"
import { Controls, MeadowGame } from "./fixtures/ai/ai.ts"
import { Behavior, Statechart } from "arcadekit/ai"
import { present } from "../packages/arcadekit/src/internal/kernel/players.js"
import { many, shared } from "./hosting.ts"

class Alert extends Message.make("Alert", { level: Schema.Int }) {}
class Leave extends Message.make("Leave") {}
class Wake extends Message.make("Wake") {}
const duty = Statechart.make({
  name: "Duty", initial: "Working", accepts: [Alert, Leave, Wake],
  states: {
    Working: { initial: "Patrol", on: { Alert: "Asleep", Leave: "Asleep" }, after: { ticks: 6, target: "Asleep" } },
    Patrol: { parent: "Working", initial: "Look", on: { Wake: "Patrol" } },
    Look: { parent: "Patrol", on: { Alert: [
      { target: "Look", when: e => e.level >= 5 },
      { target: "Move", when: (e, s) => e.level > 0 && s.elapsed >= 1 }
    ] } },
    Move: { parent: "Patrol", after: { ticks: 2, target: "Look" } },
    Asleep: { on: { Wake: "Working" } }
  }
})
const decodeMode = Schema.decodeUnknownSync(duty.schema)

it("statecharts descend to the initial leaf, try guards in order and bubble unmatched messages", () => {
  const start = duty.initial()
  assert.ok(duty.matches(start, "Working") && duty.matches(start, "Patrol") && duty.matches(start, "Look"))
  assert.equal(duty.matches(start, "Move"), false)
  assert.equal(duty.send(start, new Alert({ level: 2 })).state.value, "Asleep")
  const one = duty.step(start).state
  const reentry = duty.send(one, new Alert({ level: 5 }))
  assert.deepEqual(reentry.entered, ["Look"])
  assert.deepEqual(reentry.exited, ["Look"])
  assert.equal(reentry.state.elapsed, 0)
  const change = duty.send(one, new Alert({ level: 2 }))
  assert.deepEqual(change.exited, ["Look"])
  assert.deepEqual(change.entered, ["Move"])
  const reset = duty.send(change.state, new Wake())
  assert.deepEqual(reset.exited, ["Move", "Patrol"])
  assert.deepEqual(reset.entered, ["Patrol", "Look"])
  assert.deepEqual(reset.state.parents.map(p => p.elapsed), [1, 0])
  const sleep = duty.send(one, new Alert({ level: 0 }))
  assert.deepEqual(sleep.exited, ["Look", "Patrol", "Working"])
  assert.deepEqual(sleep.entered, ["Asleep"])
  assert.equal(duty.send(sleep.state, new Leave()).state, sleep.state)
  assert.deepEqual(duty.send(sleep.state, new Wake()).state, start)
  assert.ok(Object.isFrozen(start.parents[0]) && Object.isFrozen(change.entered))
})

it("parent timers survive sibling switches, checkpoints and independent branches", () => {
  const one = duty.step(duty.initial()).state
  const move = duty.send(one, new Alert({ level: 2 })).state
  const two = duty.step(move).state
  assert.equal(two.value, "Move")
  assert.equal(two.elapsed, 1)
  const restored = decodeMode(JSON.parse(JSON.stringify(Schema.encodeSync(duty.schema)(two))))
  const three = duty.step(restored)
  assert.deepEqual(three, duty.step(two))
  assert.deepEqual(three.entered, ["Look"])
  assert.deepEqual(three.state.parents.map(p => p.elapsed), [3, 3])
  const five = duty.step(duty.step(three.state).state).state
  assert.equal(five.elapsed, 2)
  const six = duty.step(five)
  assert.deepEqual(six.entered, ["Asleep"])
  assert.deepEqual(six.exited, ["Look", "Patrol", "Working"])
  assert.equal(duty.step(one).state.elapsed, 2)
  assert.equal(one.elapsed, 1)
  assert.throws(() => decodeMode({ ...two, parents: [] }))
  assert.throws(() => decodeMode({ ...two, value: "Patrol" }))
  assert.throws(() => decodeMode({ ...two, elapsed: 2 }))
  assert.throws(() => decodeMode({ ...two, parents: [...two.parents].reverse() }))
  assert.throws(() => duty.step({ ...two, elapsed: -1 }))
  assert.throws(() => duty.send(one, { _tag: "Alert", level: NaN }))
})

it("a simultaneous child timeout wins, then the overdue parent fires on the next tick", () => {
  const chart = Statechart.make({
    name: "Shift", initial: "Day",
    states: {
      Day: { initial: "Morning", after: { ticks: 1, target: "Night" } },
      Morning: { parent: "Day", after: { ticks: 1, target: "Evening" } },
      Evening: { parent: "Day" }, Night: {}
    }
  })
  const first = chart.step(chart.initial())
  assert.equal(first.state.value, "Evening")
  assert.equal(chart.step(first.state).state.value, "Night")
})

it("malformed statecharts and dynamic handler errors fail at the boundary", () => {
  const compile = (states: object) => Statechart.make({ name: "X", initial: "A", accepts: [Wake], states: states as never })
  for (const states of [
    {}, { A: { parent: "Missing" } }, { A: { initial: "A" } }, { A: {}, B: { parent: "A" } },
    { A: { parent: "B", initial: "B" }, B: { parent: "A", initial: "A" } },
    { A: { on: { Other: "A" } } }, { A: { on: { Wake: "Z" } } }, { A: { on: { Wake: [] } } },
    { A: { on: { Wake: ["A", "A"] } } }, { A: { after: { ticks: 0, target: "A" } } }
  ]) assert.throws(() => compile(states))
  const bad = compile({ A: { on: { Wake: { target: "A", when: () => Promise.resolve(true) } } } })
  assert.throws(() => bad.send(bad.initial(), new Wake()), /boolean/)
})

const work = Behavior.tree({
  name: "Work", board: Schema.Struct({ count: Schema.Int, paid: Schema.Int }), input: Schema.Boolean
}, b => b.priority(
  b.when(({ input }) => input, b.action("Shelter", ({ running }) => running())),
  b.sequence(
    b.action("Collect", ({ board, success }) => success({ ...board, count: board.count + 1 })),
    b.wait("Sort", 2),
    b.action("Finish", ({ board, success }) => success({ ...board, paid: board.paid + 1 }))
  )
))
const newWorker = () => work.initial({ count: 0, paid: 0 })

it("sequences resume a wait without repeating prior actions and start fresh after completion", () => {
  const start = newWorker()
  const one = work.step(start, false)
  assert.equal(one.status, "Running")
  assert.deepEqual(one.visited, ["Collect", "Sort"])
  assert.equal(one.state.active, "Sort")
  assert.equal(one.state.elapsed, 1)
  const two = work.step(one.state, false)
  assert.deepEqual(two.visited, ["Sort"])
  assert.equal(two.state.elapsed, 2)
  const three = work.step(two.state, false)
  assert.equal(three.status, "Success")
  assert.deepEqual(three.visited, ["Sort", "Finish"])
  assert.equal(three.interrupted, null)
  assert.equal(three.state.active, null)
  assert.equal(three.state.elapsed, 0)
  assert.deepEqual(three.state.board, { count: 1, paid: 1 })
  assert.deepEqual(work.step(three.state, false).state.board, { count: 2, paid: 1 })
  assert.deepEqual(work.step(start, false), one)
  assert.ok(Object.isFrozen(three.state.board) && Object.isFrozen(three.visited))
})

it("priority interrupts an entire branch, forgets its cursor and preserves board changes", () => {
  const prior = work.step(newWorker(), false).state
  const interrupted = work.step(prior, true)
  assert.equal(interrupted.interrupted, "Sort")
  assert.deepEqual(interrupted.visited, ["Shelter"])
  assert.equal(interrupted.state.elapsed, 1)
  const shelter = work.step(interrupted.state, true)
  assert.equal(shelter.interrupted, null)
  assert.equal(shelter.state.elapsed, 2)
  const back = work.step(shelter.state, false)
  assert.equal(back.interrupted, "Shelter")
  assert.equal(back.state.active, "Sort")
  assert.equal(back.state.elapsed, 1)
  assert.deepEqual(back.state.board, { count: 2, paid: 0 })
  assert.equal(work.step(prior, false).state.elapsed, 2)
})

it("selectors remember their child and actions see prior writes, including failures", () => {
  const tree = Behavior.tree({ name: "Counter", board: Schema.Int, input: Schema.Boolean }, b =>
    b.selector(
      b.condition("Shortcut", ({ input }) => input),
      b.action("Try", ({ failure, board }) => failure(board + 3)),
      b.invert(b.action("Repeat", ({ board, elapsed, running, failure }) =>
        elapsed === 2 ? failure(board + 1) : running(board + 2)))
    ))
  const first = tree.step(tree.initial(0), false)
  assert.equal(first.state.board, 5)
  const second = tree.step(first.state, true)
  assert.deepEqual(second.visited, ["Repeat"])
  assert.equal(second.state.board, 7)
  const third = tree.step(second.state, true)
  assert.equal(third.status, "Success")
  assert.equal(third.state.board, 8)
  assert.deepEqual(tree.step(third.state, true).visited, ["Shortcut"])
})

it("guards can abort running work and the completed sibling starts a fresh cursor", () => {
  const tree = Behavior.tree({ name: "Gate", board: Schema.Int, input: Schema.Boolean }, b =>
    b.sequence(b.when(({ input }) => input, b.wait("Gate", 1)), b.wait("Finish", 2)))
  const one = tree.step(tree.initial(0), true)
  const two = tree.step(one.state, false)
  assert.equal(two.interrupted, "Gate")
  assert.equal(two.status, "Failure")
  const complete = tree.step(one.state, true)
  assert.equal(complete.interrupted, null)
  assert.equal(complete.state.active, "Finish")
  assert.equal(complete.state.elapsed, 1)
})

it("snapshots support transformed boards and reject bad leaf names, elapsed ticks and inputs", () => {
  const tree = Behavior.tree({ name: "Timer", board: Schema.FiniteFromString }, b => b.wait("Sleep", 2))
  const one = tree.step(tree.initial(7)).state
  const encoded = Schema.encodeSync(tree.schema)(one)
  assert.equal(encoded.board, "7")
  const decode = Schema.decodeUnknownSync(tree.schema)
  assert.deepEqual(tree.step(decode(encoded)), tree.step(one))
  for (const change of [{ active: "other" }, { active: null }, { elapsed: 0 }, { elapsed: 3 }, { tree: "foreign" }]) {
    assert.throws(() => decode({ ...encoded, ...change }))
  }
  assert.throws(() => tree.step({ ...one, elapsed: -1 }))
  assert.throws(() => tree.initial(NaN))
  assert.throws(() => work.step(newWorker(), 1 as never))
  const condition = Behavior.tree({ name: "Check", board: Schema.Int }, b => b.condition("Test", () => true))
  assert.throws(() => condition.step({ ...condition.initial(0), active: "Test", elapsed: 1 }))
})

it("invalid trees, asynchronous actions and invalid board updates are rejected", () => {
  const spec = { name: "Runner", board: Schema.Int }
  assert.throws(() => Behavior.tree(spec, b => b.wait("Short", 0)))
  assert.throws(() => Behavior.tree(spec, b => b.selector(b.wait("X", 1), b.wait("X", 2))))
  let other: Behavior.Node
  Behavior.tree(spec, b => other = b.wait("Other", 1))
  assert.throws(() => Behavior.tree(spec, b => b.invert(other)))
  const wrong = Behavior.tree(spec, b => b.action("Bad", ({ running }) => running(0.5)))
  assert.throws(() => wrong.step(wrong.initial(1)), /Invalid board/)
  const asyncAction = Behavior.tree(spec, b => b.action("Late", () => Promise.resolve(1) as never))
  assert.throws(() => asyncAction.step(asyncAction.initial(0)), /synchronous/)
  const asyncGuard = Behavior.tree(spec, b => b.condition("Late", () => Promise.resolve(true) as never))
  assert.throws(() => asyncGuard.step(asyncGuard.initial(0)), /boolean/)
})

it.effect("agents sharing a tree keep independent ECS cursors after checkpoint and restore", () => Effect.gen(function*() {
  const Brain = Component.value("Brain", work.schema)
  const Mode = Component.value("Mode", duty.schema)
  const Worker = Prefab.make("Worker", { brain: Brain, mode: Mode })
  const agents = Query.make({ write: { brain: Brain, mode: Mode } })
  const decide = System.define("Decide", { phase: Phase.intent, query: agents })
    .make(({ rows, tick }) => {
      rows.forEach(row => {
        row.brain = work.step(row.brain, row.entity.index % 2 === 0 && tick < 4).state
        row.mode = duty.step(row.mode).state
      })
    })
  const Plant = World.define({ components: [Brain, Mode], systems: [decide] })
  class Factory extends Node.Service<Factory>()("Factory", {
    make: Effect.fnUntraced(function*() {
      const floor = yield* World.add("Floor", Plant, world => {
        for (let i = 0; i < 32; i++) world.spawn(Worker, { brain: newWorker(), mode: duty.initial() })
      })
      return { agents: Effect.map(floor.view, world => world.rows(agents)) }
    })
  }) {}
  const FactoryGame = Node.simulation(Factory)
  const live = yield* Story.simulate(FactoryGame)
  live.tick()
  const saved = live.checkpoint()
  const restored = yield* Story.simulate(FactoryGame)
  restored.restore(saved)
  for (let i = 0; i < 5; i++) {
    live.tick()
    restored.tick()
    assert.equal(restored.checkpoint(), live.checkpoint())
  }
  for (const row of restored.read(factory => factory.agents)) {
    assert.equal(row.mode.value, "Asleep")
    assert.equal(row.brain.board.paid, row.entity.index % 2 ? 2 : 1)
  }
  const again = yield* Story.simulate(FactoryGame)
  again.restore(saved)
  assert.equal(again.checkpoint(), saved)
}))

const keeper = Player.Id.make("0")

it.effect("retargeting mid-gather cancels that wait and carrying keeps its load through rain", () => Effect.gen(function*() {
  const story = yield* Story.simulate(MeadowGame, { roster: [keeper] })
  const bee = () => story.read(meadow => meadow.bee)
  story.tick(95)
  assert.equal(bee().active, "Gather")
  story.press(keeper, Controls.Select({ flower: 1 }))
  assert.equal(bee().active, "Fly")
  assert.equal(bee().board.nectar, null)
  story.tick(120)
  assert.equal(bee().active, "Carry")
  assert.equal(bee().board.nectar, 1)
  for (const input of [Controls.Weather, Controls.Select({ flower: 2 })]) story.raise(keeper, input)
  story.tick()
  assert.equal(bee().active, "Shelter")
  story.tick(239)
  assert.equal(story.read(meadow => meadow.sky).value, "Drizzle")
  assert.equal(bee().board.nectar, 1)
  story.tick(160)
  assert.equal(story.read(meadow => meadow.sky).value, "Sunny")
  assert.equal(bee().board.honey, 1)
  assert.equal(bee().board.nectar, null)
  assert.equal(story.read(meadow => meadow.flower), 2)
}))

it.effect("late rain rolls a predicted harvest back and matches an in-order game", () =>
  Effect.gen(function*() {
    // The keeper's machine sends its frames to this one, which is the authority and predicts what has not arrived.
    // The window is wider than the stretch below, so the authority waits for the keeper instead of confirming a
    // prediction after the default grace of six ticks.
    const game = yield* shared(many(MeadowGame, { room: "pollination", seats: 1 }), { role: "authority", checkpointInterval: 1, maxPrediction: 24, confirmationDelay: 12 })
    game.line.enroll(1, present([keeper]))
    for (let tick = 1; tick <= 104; tick++) {
      yield* game.tick({ [keeper]: Input.neutral })
      yield* game.confirm(tick)
    }
    assert.equal(game.read(meadow => meadow.bee).active, "Gather")

    // Eight ticks the keeper's frames have not reached yet, so the harvest below is a prediction.
    for (let i = 0; i < 8; i++) yield* game.tick()
    assert.equal(game.read(meadow => meadow.bee).active, "Carry")
    assert.deepEqual(game.progress().missing, [keeper])

    // The rain the keeper called for on the first of them arrives late and the whole stretch runs again.
    game.press(keeper, Controls.Weather)
    game.line.submit(105, keeper, game.outgoing(keeper, Input.neutral))
    for (let tick = 106; tick <= 112; tick++) game.line.submit(tick, keeper, Input.neutral)
    yield* game.confirm(112)
    assert.deepEqual(game.progress(), {
      confirmed: 112, predicted: 112, rollbacks: 1, mispredicted: 1, corrected: { tick: 105, depth: 8 }, missing: []
    })
    assert.equal(game.read(meadow => meadow.bee).active, "Shelter")
    assert.equal(game.read(meadow => meadow.bee).board.nectar, null)

    // A game that heard the same press in order from the start stands exactly where the corrected one does.
    const story = yield* Story.simulate(MeadowGame, { roster: [keeper] })
    story.tick(104)
    story.raise(keeper, Controls.Weather)
    story.tick(8)
    assert.deepEqual(story.read(Effect.all), game.read(Effect.all))
  }))
