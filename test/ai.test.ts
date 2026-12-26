import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Input, Message, Node, Player, Session } from "arcadekit"
import { Component, Phase, Prefab, Query, System, World } from "arcadekit/ecs"
import { Story } from "arcadekit/testing"
import { Controls, MeadowGame } from "./fixtures/ai/ai.ts"
import { Behavior, Statechart } from "arcadekit/ai"
import { nodesOf } from "../packages/arcadekit/dist/inspector/source.js"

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

/** A node with a tree of its own, and a log of what its tasks did. */
const mindOf = <Name extends string, R>(
  build: (kit: {
    readonly log: (line: string) => Effect.Effect<void>
    readonly on: Effect.Effect<boolean>
  }) => Behavior.Task<Name, R>
) => {
  class Agent extends Node.Service<Agent>()("Agent", {
    make: Effect.gen(function*() {
      const on = yield* Node.state(false), lines = yield* Node.state<readonly string[]>([])
      const log = (line: string) => lines.update(all => [...all, line])
      const mind = yield* Behavior.make(build({ log, on: on.get }))
      yield* Node.connect(Node.pressed(Pad.Toggle), () => on.update(now => !now))
      yield* Node.connect(Node.pressed(Pad.Restart), () => mind.restart)
      yield* Node.process(mind.tick)
      return { active: mind.active, elapsed: mind.elapsed, lines: lines.get }
    })
  }) {}
  return Node.simulation(Agent, { input: [Pad] })
}
const Pad = Input.actions("Mind", { Toggle: Input.button(), Restart: Input.button() })
const player = Player.Id.make("0")
/** One tick in which the player pushes a button down. */
const push = (story: { readonly raise: (player: Player.Id, input: typeof Pad.Toggle) => void; readonly tick: () => void }, button: "Toggle" | "Restart") => {
  story.raise(player, Pad[button] as typeof Pad.Toggle)
  story.tick()
}
const ticks = (n: number) => `${n * 1000 / 60} millis` as const

it.effect("sequences resume a wait without repeating prior actions and start fresh after completion", () => Effect.gen(function*() {
  const story = yield* Story.simulate(mindOf(({ log }) => Behavior.sequence(
    Behavior.action("Collect", log("collect")), Behavior.wait("Sort", ticks(2)), Behavior.action("Finish", log("finish"))
  )))
  const active = () => story.read(agent => agent.active)
  assert.equal(active(), null)
  story.tick()
  assert.equal(active(), "Sort")
  assert.equal(story.read(agent => agent.elapsed), 1 / 60)
  story.tick()
  assert.deepEqual(story.read(agent => agent.lines), ["collect"])
  assert.equal(story.read(agent => agent.elapsed), 2 / 60)
  story.tick()
  assert.equal(active(), null)
  assert.equal(story.read(agent => agent.elapsed), 0)
  assert.deepEqual(story.read(agent => agent.lines), ["collect", "finish"])
  story.tick()
  assert.equal(active(), "Sort")
  assert.deepEqual(story.read(agent => agent.lines), ["collect", "finish", "collect"])
}))

it.effect("a selector remembers its task while a priority starts from the first", () => Effect.gen(function*() {
  const play = Effect.fnUntraced(function*(choose: typeof Behavior.selector) {
    const story = yield* Story.simulate(mindOf(({ log, on }) => choose(
      Behavior.sequence(Behavior.condition(on), Behavior.action("Shortcut", log("shortcut"))),
      Behavior.action("Try", Effect.as(log("try"), "Failure")),
      Behavior.action("Work", elapsed => Effect.as(log(`work ${Math.round(elapsed * 60)}`), "Running"))
    )), { roster: [player] })
    story.tick()
    story.tick()
    push(story, "Toggle")
    return story.read(agent => agent.lines)
  })
  assert.deepEqual(yield* play(Behavior.selector), ["try", "work 0", "work 1", "work 2"])
  assert.deepEqual(yield* play(Behavior.priority), ["try", "work 0", "try", "work 1", "shortcut"])
}))

it.effect("a task that fails before a running one does not interrupt it", () => Effect.gen(function*() {
  const story = yield* Story.simulate(mindOf(({ log }) => Behavior.priority(
    Behavior.ensuring(Behavior.action("Heal", Effect.succeed("Failure")), log("heal over")),
    Behavior.ensuring(Behavior.wait("Patrol", ticks(3)), log("patrol over"))
  )))
  story.tick(3)
  assert.equal(story.read(agent => agent.active), "Patrol")
  assert.deepEqual(story.read(agent => agent.lines), ["heal over", "heal over", "heal over"])
  story.tick()
  assert.equal(story.read(agent => agent.lines).at(-1), "patrol over")
}))

it.effect("what a task has to undo runs once: when it ends, when a guard fails and when another takes over", () => Effect.gen(function*() {
  const wait = Behavior.wait("Aim", ticks(2))
  const play = Effect.fnUntraced(function*(build: Parameters<typeof mindOf>[0], press: number, total: number) {
    const story = yield* Story.simulate(mindOf(build as never), { roster: [player] })
    for (let tick = 1; tick <= total; tick++) tick === press ? push(story, "Toggle") : story.tick()
    return story.read(agent => agent.lines)
  })
  const nested = (log: (line: string) => Effect.Effect<void>) =>
    Behavior.ensuring(Behavior.ensuring(wait, log("lower")), log("rest"))

  assert.deepEqual(yield* play(({ log }) => nested(log), 0, 3), ["lower", "rest"])
  // The guard fails from the second tick on. A task that has not begun has nothing to undo.
  assert.deepEqual(
    yield* play(({ log, on }) => Behavior.when(Effect.map(on, on => !on), nested(log)), 2, 4), ["lower", "rest"])
  assert.deepEqual(
    yield* play(({ log, on }) => Behavior.ensuring(Behavior.when(Effect.map(on, on => !on), nested(log)), log("done")), 2, 4),
    ["lower", "rest", "done"])
  assert.deepEqual(
    yield* play(({ log, on }) => Behavior.priority(
      Behavior.when(on, Behavior.action("Flee", Effect.as(log("flee"), "Running"))), nested(log)
    ), 2, 3), ["flee", "lower", "rest", "flee"])
}))

it.effect("a restart interrupts what runs, also when a task of the tree asks for it", () => Effect.gen(function*() {
  const outside = yield* Story.simulate(mindOf(({ log }) => Behavior.sequence(
    Behavior.action("Begin", log("begin")), Behavior.ensuring(Behavior.wait("Rest", "1 second"), log("over"))
  )), { roster: [player] })
  outside.tick(2)
  push(outside, "Restart")
  assert.deepEqual(outside.read(agent => agent.lines), ["begin", "over", "begin"])
  assert.equal(outside.read(agent => agent.elapsed), 1 / 60)

  class Restless extends Node.Service<Restless>()("Restless", {
    make: Effect.gen(function*() {
      const lines = yield* Node.state<readonly string[]>([]), again = yield* Node.signal()
      const log = (line: string) => lines.update(all => [...all, line])
      const mind = yield* Behavior.make(Behavior.sequence(
        Behavior.action("Ask", Effect.andThen(log("ask"), again.emit())),
        Behavior.ensuring(Behavior.wait("Rest", "1 second"), log("over"))
      ))
      yield* Node.connect(again, () => mind.restart)
      yield* Node.process(mind.tick)
      return { active: mind.active, lines: lines.get }
    })
  }) {}
  const inside = yield* Story.simulate(Node.simulation(Restless))
  inside.tick()
  assert.equal(inside.read(agent => agent.active), null)
  assert.deepEqual(inside.read(agent => agent.lines), ["ask", "over"])
  inside.tick()
  assert.deepEqual(inside.read(agent => agent.lines), ["ask", "over", "ask", "over"])
}))

// Tasks name the node by its class, so every guard shares this one tree.
class Watch extends Node.Contract<Watch, { readonly alarm: Effect.Effect<boolean> }>()("Watch") {}
class Guard extends Node.Contract<Guard, { readonly step: (by: number) => Effect.Effect<void> }>()("Guard") {}
const step = (by: number) => Effect.flatMap(Guard, guard => guard.step(by))
const rounds = Behavior.priority(
  Behavior.when(Effect.flatMap(Watch, watch => watch.alarm), Behavior.action("Run", Effect.as(step(-3), "Running"))),
  Behavior.sequence(Behavior.action("Walk", elapsed => Effect.as(step(1), elapsed < 0.05 ? "Running" : "Success")),
    Behavior.ensuring(Behavior.wait("Look", "100 millis"), step(0.5)))
)
const GuardScene = Node.implement(Guard, {
  make: Effect.fnUntraced(function*({ x }: { readonly x: number }) {
    const at = yield* Node.state(x), mind = yield* Behavior.make(rounds)
    yield* Node.process(mind.tick)
    return { step: by => at.update(x => x + by), x: at.get, active: mind.active, restart: mind.restart }
  })
})
const WatchScene = Node.implement(Watch, {
  make: Effect.gen(function*() {
    const alarm = yield* Node.state(false), guards = yield* Node.group("Guards", GuardScene)
    yield* Node.connect(Node.pressed(Pad.Toggle), () => alarm.update(on => !on))
    // The guard runs its own tasks, whoever starts it over.
    yield* Node.connect(Node.pressed(Pad.Restart), () => Effect.flatMap(guards.all, all => all[0]!.restart))
    yield* Node.connect(Node.joined, () => guards.spawn({ x: 0 }))
    yield* Node.after("50 millis", guards.spawn({ x: 100 }))
    return {
      alarm: alarm.get,
      guards: Effect.flatMap(guards.all, Effect.forEach(({ x, active }) => Effect.all({ x, active })))
    }
  })
})
const WatchGame = Node.simulation(WatchScene, { input: [Pad] })

it.effect("nodes that share a tree each stand where they are, also after a checkpoint", () => Effect.gen(function*() {
  const live = yield* Story.simulate(WatchGame, { roster: [player] })
  live.tick(5)
  assert.deepEqual(live.read(watch => watch.guards), [{ x: 4, active: "Look" }, { x: 102, active: "Walk" }])
  const saved = live.checkpoint()
  const restored = yield* Story.simulate(WatchGame, { roster: [player] })
  restored.restore(saved)
  for (let i = 0; i < 20; i++) {
    for (const story of [live, restored]) i === 8 ? push(story, "Toggle") : story.tick()
    assert.equal(restored.checkpoint(), live.checkpoint())
  }
  assert.deepEqual(live.read(watch => watch.guards).map(guard => guard.active), ["Run", "Run"])

  const other = yield* Story.simulate(WatchGame, { roster: [player] })
  assert.throws(() => other.restore(saved.replace('"active":"Look"', '"active":"Sleep"')), /Sleep/)
  assert.throws(() => other.restore(saved.replace('"active":"Look"', '"active":null')))
}))

it.effect("the tasks of a node run as that node, whoever starts its tree over", () => Effect.gen(function*() {
  const story = yield* Story.simulate(WatchGame, { roster: [player] })
  story.tick(5)
  assert.deepEqual(story.read(watch => watch.guards)[0], { x: 4, active: "Look" })
  push(story, "Restart")
  assert.deepEqual(story.read(watch => watch.guards)[0], { x: 5.5, active: "Walk" })
}))

it.effect("a tool shows the running task under the name that the node offers it as", () => Effect.gen(function*() {
  const session = yield* Session.run(Session.local(mindOf(() => Behavior.wait("Idle", "1 second"))))
  yield* session.tick()
  const [agent] = nodesOf(session.state)
  assert.deepEqual(agent!.state.at(-1), { name: "active", value: { active: "Idle", elapsed: 1 } })
}))

it.effect("trees that cannot work are refused", () => Effect.gen(function*() {
  assert.throws(() => Behavior.action(" ", Effect.void), /name/)
  assert.throws(() => Behavior.selector(Behavior.wait("X", 1), Behavior.wait("X", 2)), /named X/)
  assert.throws(() => (Behavior.sequence as unknown as () => void)(), /at least one/)
  const fails = Effect.fnUntraced(function*(build: Parameters<typeof mindOf>[0], says: RegExp) {
    const story = yield* Story.simulate(mindOf(build as never))
    assert.throws(() => story.tick(), says)
  })
  yield* fails(() => Behavior.action("Late", Effect.promise(async () => {})), /cannot wait/)
  yield* fails(() => Behavior.action("Odd", Effect.succeed(1) as never), /Odd gave 1/)
}))

it.effect("statecharts keep independent modes in an ECS world after checkpoint and restore", () => Effect.gen(function*() {
  const Mode = Component.value("Mode", duty.schema)
  const Worker = Prefab.make("Worker", { mode: Mode })
  const agents = Query.make({ write: { mode: Mode } })
  const decide = System.define("Decide", { phase: Phase.intent, query: agents })
    .make(({ rows }) => {
      rows.forEach(row => { row.mode = duty.step(row.mode).state })
    })
  const Plant = World.define({ components: [Mode], systems: [decide] })
  class Factory extends Node.Service<Factory>()("Factory", {
    make: Effect.fnUntraced(function*() {
      const floor = yield* World.add("Floor", Plant, world => {
        for (let i = 0; i < 32; i++) world.spawn(Worker, { mode: duty.initial() })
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
  for (const row of restored.read(factory => factory.agents)) assert.equal(row.mode.value, "Asleep")
}))

const keeper = Player.Id.make("0")

it.effect("retargeting mid-gather cancels that wait and carrying keeps its load through rain", () => Effect.gen(function*() {
  const story = yield* Story.simulate(MeadowGame, { roster: [keeper] })
  const bee = () => story.read(meadow => meadow.bee)
  story.tick(95)
  assert.equal(bee().active, "Gather")
  story.press(keeper, Controls.Select({ flower: 1 }))
  // The guard on the wait fails in one tick, and the tree begins again in the next.
  assert.equal(bee().active, null)
  story.tick()
  assert.equal(bee().active, "Fly")
  assert.equal(bee().nectar, null)
  story.tick(120)
  assert.equal(bee().active, "Carry")
  assert.equal(bee().nectar, 1)
  for (const input of [Controls.Weather, Controls.Select({ flower: 2 })]) story.raise(keeper, input)
  story.tick()
  assert.equal(bee().active, "Shelter")
  story.tick(239)
  assert.equal(story.read(meadow => meadow.sky).value, "Drizzle")
  assert.equal(bee().nectar, 1)
  story.tick(160)
  assert.equal(story.read(meadow => meadow.sky).value, "Sunny")
  assert.equal(bee().honey, 1)
  assert.equal(bee().nectar, null)
  assert.equal(story.read(meadow => meadow.flower), 2)
}))

it.effect("late rain rolls a predicted harvest back and matches an in-order game", () =>
  Effect.gen(function*() {
    // The keeper's machine sends its frames to this one, which is the authority and predicts what has not arrived.
    // The window is wider than the stretch below, so the authority waits for the keeper instead of confirming a
    // prediction after the default grace of six ticks.
    const game = yield* Session.run(Session.online(MeadowGame, { room: "pollination", seats: 1 }), {
      role: "authority", authority: keeper, checkpointInterval: 1, maxPrediction: 24, confirmationDelay: 12
    })
    game.line.enroll(1, [keeper])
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
    assert.equal(game.read(meadow => meadow.bee).nectar, null)

    // A game that heard the same press in order from the start stands exactly where the corrected one does.
    const story = yield* Story.simulate(MeadowGame, { roster: [keeper] })
    story.tick(104)
    story.raise(keeper, Controls.Weather)
    story.tick(8)
    assert.deepEqual(story.read(Effect.all), game.read(Effect.all))
  }))
