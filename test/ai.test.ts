import { strict as assert } from "node:assert"
import { test } from "node:test"
import { Effect, Schema } from "effect"
import { Event, Game, Scene, Tick } from "arcadekit"
import { Component, Phase, Prefab, Query, System, World } from "arcadekit/ecs"
import { Multiplayer } from "arcadekit/multiplayer"
import { Meadow, Select, Weather } from "../examples/ai.ts"
import { Behavior, Statechart } from "arcadekit/ai"

class Alert extends Event.make("Alert", { level: Schema.Int }) {}
class Leave extends Event.make("Leave") {}
class Wake extends Event.make("Wake") {}
const duty = Statechart.make({
  name: "Duty", initial: "Working", events: [Alert, Leave, Wake],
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

test("statecharts descend to the initial leaf, try guards in order and bubble unmatched events", () => {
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

test("parent timers survive sibling switches, checkpoints and independent branches", () => {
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

test("a simultaneous child timeout wins, then the overdue parent fires on the next tick", () => {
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

test("malformed statecharts and dynamic handler errors fail at the boundary", () => {
  const compile = (states: object) => Statechart.make({ name: "X", initial: "A", events: [Wake], states: states as never })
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

test("sequences resume a wait without repeating prior actions and start fresh after completion", () => {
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

test("priority interrupts an entire branch, forgets its cursor and preserves board changes", () => {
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

test("selectors remember their child and actions see prior writes, including failures", () => {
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

test("guards can abort running work and the completed sibling starts a fresh cursor", () => {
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

test("snapshots support transformed boards and reject bad leaf names, elapsed ticks and inputs", () => {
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

test("invalid trees, asynchronous actions and invalid board updates are rejected", () => {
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

test("agents sharing a tree keep independent ECS cursors after checkpoint and restore", async () => {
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
  const factory = Scene.define({
    name: "Factory", clock: Tick.fixed(60), model: Schema.Struct({}),
    world: World.define({ components: [Brain, Mode], systems: [decide] })
  }).logic({
    init({ world }) {
      for (let i = 0; i < 32; i++) world.spawn(Worker, { brain: newWorker(), mode: duty.initial() })
      return {}
    }
  })
  const first = factory.step(factory.initial({})).state
  const saved = factory.checkpoint(first)
  let restored = await Effect.runPromise(factory.restore(saved))
  let live = first
  for (let i = 0; i < 5; i++) {
    live = factory.step(live).state
    restored = factory.step(restored).state
    assert.equal(factory.checkpoint(restored), factory.checkpoint(live))
  }
  for (const row of restored.world.rows(agents)) {
    assert.equal(row.mode.value, "Asleep")
    assert.equal(row.brain.board.paid, row.entity.index % 2 ? 2 : 1)
  }
  assert.equal(factory.checkpoint(first), saved)
})

test("retargeting mid-gather cancels that wait and carrying keeps its load through rain", () => {
  let state = Meadow.initial({})
  for (let i = 0; i < 95; i++) state = Meadow.step(state).state
  assert.equal(state.model.bee.active, "Gather")
  state = Meadow.step(state, { actions: [new Select({ flower: 1 })] }).state
  assert.equal(state.model.bee.active, "Fly")
  assert.equal(state.model.bee.board.nectar, null)
  for (let i = 0; i < 120; i++) state = Meadow.step(state).state
  assert.equal(state.model.bee.active, "Carry")
  assert.equal(state.model.bee.board.nectar, 1)
  state = Meadow.step(state, { actions: [new Weather(), new Select({ flower: 2 })] }).state
  assert.equal(state.model.bee.active, "Shelter")
  for (let i = 0; i < 239; i++) state = Meadow.step(state).state
  assert.equal(state.model.sky.value, "Drizzle")
  assert.equal(state.model.bee.board.nectar, 1)
  for (let i = 0; i < 160; i++) state = Meadow.step(state).state
  assert.equal(state.model.sky.value, "Sunny")
  assert.equal(state.model.bee.board.honey, 1)
  assert.equal(state.model.bee.board.nectar, null)
  assert.equal(state.model.flower, 2)
})

test("late rain rolls a predicted harvest back and matches an in-order scene and client", () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const rules = Multiplayer.define(Game.fromScene(Meadow), {
      players: ["keeper"], input: {}, command: Schema.Literal("rain"),
      batch: ({ players }) => ({ actions: players.keeper.commands.map(() => new Weather()) })
    })
    const host = yield* Multiplayer.host(rules, {}, { match: "pollination" })
    const client = yield* Multiplayer.client(rules, "keeper", yield* host.snapshot)
    let expected = Meadow.initial({})
    for (let i = 0; i < 104; i++) {
      yield* host.receive("keeper", (yield* client.step()).packet)
      yield* host.step()
      yield* client.receive(yield* host.confirm())
      expected = Meadow.step(expected).state
    }
    assert.equal(expected.model.bee.active, "Gather")
    const packets: string[] = []
    for (let i = 0; i < 8; i++) {
      packets.push((yield* client.step({ commands: i === 0 ? ["rain"] : [] })).packet)
      yield* host.step()
      expected = Meadow.step(expected, { actions: i === 0 ? [new Weather()] : [] }).state
    }
    assert.equal(yield* host.read(s => s.predicted.model.bee.active), "Carry")
    const correction = yield* host.receive("keeper", packets[0]!)
    assert.deepEqual(correction.rollback, { from: 105, through: 112 })
    for (const packet of packets.slice(1)) yield* host.receive("keeper", packet)
    for (let i = 0; i < packets.length; i++) yield* client.receive(yield* host.confirm())
    assert.equal(expected.model.bee.active, "Shelter")
    assert.equal(expected.model.bee.board.nectar, null)
    assert.equal(yield* host.checkpoint, Meadow.checkpoint(expected))
    assert.equal(yield* client.checkpoint, yield* host.checkpoint)
  }))))
