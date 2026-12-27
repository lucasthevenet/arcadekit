import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect } from "effect"
import { Input, Mode, Node, Player, Session } from "arcadekit"
import { Story } from "arcadekit/testing"
import { Controls, MeadowGame } from "./fixtures/ai/ai.ts"
import { Behavior } from "arcadekit/ai"
import { nodesOf } from "../packages/arcadekit/dist/inspector/source.js"
import { present } from "../packages/arcadekit/src/internal/kernel/players.js"
import { does, everywhere, quiet, through } from "./everywhere.ts"
import { many, shared } from "./hosting.ts"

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
      yield* Node.connect(Input.pressed(Pad.Toggle), () => on.update(now => !now))
      yield* Node.connect(Input.pressed(Pad.Restart), () => mind.restart)
      return { active: mind.active, elapsed: mind.elapsed, lines: lines.get }
    })
  }) {}
  return Node.simulation(Agent, { input: [Pad], players: 1 })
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
    return { step: by => at.update(x => x + by), x: at.get, active: mind.active, restart: mind.restart }
  })
})
const WatchScene = Node.implement(Watch, {
  make: Effect.gen(function*() {
    const alarm = yield* Node.state(false), guards = yield* Node.group("Guards", GuardScene)
    yield* Node.connect(Input.pressed(Pad.Toggle), () => alarm.update(on => !on))
    // The guard runs its own tasks, whoever starts it over.
    yield* Node.connect(Input.pressed(Pad.Restart), () => Effect.flatMap(guards.all, all => all[0]!.restart))
    yield* Node.connect(Player.joined, () => guards.spawn({ x: 0 }))
    yield* Node.after("50 millis", guards.spawn({ x: 100 }))
    return {
      alarm: alarm.get,
      guards: Effect.flatMap(guards.all, Effect.forEach(({ x, active }) => Effect.all({ x, active })))
    }
  })
})
const WatchGame = Node.simulation(WatchScene, { input: [Pad], players: 1 })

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

it("a tree stands still while it is told to, and goes on from there", () => {
  class Sleeper extends Node.Service<Sleeper>()("Sleeper", {
    make: Effect.gen(function*() {
      const awake = yield* Node.state(true), lines = yield* Node.state<readonly string[]>([])
      const log = (line: string) => lines.update(all => [...all, line])
      const mind = yield* Behavior.make(Behavior.sequence(
        Behavior.action("Begin", log("begin")), Behavior.ensuring(Behavior.wait("Work", ticks(3)), log("over"))
      ), { while: awake.get })
      yield* Node.connect(Input.pressed(Pad.Toggle), () => awake.update(on => !on))
      yield* Node.connect(Input.pressed(Pad.Restart), () => mind.restart)
      return { doing: mind.active, elapsed: Effect.map(mind.elapsed, time => Math.round(time * 60)), lines: lines.get }
    })
  }) {}
  const game = Node.simulation(Sleeper, { input: [Pad], players: 1 })
  const script = [...quiet(2), does(Pad.Toggle), ...quiet(5), does(Pad.Toggle), ...quiet(1), does(Pad.Toggle), does(Pad.Restart), ...quiet(2), does(Pad.Toggle)]
  const seen = through(game, Sleeper, script, sleeper => Effect.all(sleeper))
  assert.deepEqual(seen.map(it => it.elapsed), [1, 2, 2, 2, 2, 2, 2, 2, 3, 0, 0, 0, 0, 0, 1])
  assert.deepEqual(seen.at(-1)!.lines, ["begin", "over", "begin"])
  everywhere(game, script)
})

it("a tree in a mode begins anew with it, and a task may leave the mode", () => {
  class Sentry extends Node.Service<Sentry>()("Sentry", {
    make: Effect.gen(function*() {
      const lines = yield* Node.state<readonly string[]>([])
      const log = (line: string) => lines.update(all => [...all, line])
      const duty = yield* Mode.make<{ Guard: void; Sleep: void }>()("Duty", "Guard", duty => ({
        Guard: Effect.gen(function*() {
          yield* Behavior.make(Behavior.sequence(
            Behavior.action("Begin", log("begin")),
            Behavior.ensuring(Behavior.wait("Watch", ticks(3)), log("watched")),
            Behavior.action("Retire", duty.go("Sleep")),
            Behavior.action("Late", log("late"))
          ))
          yield* Node.connect(Input.pressed(Pad.Toggle), () => duty.go("Sleep"))
        }),
        Sleep: Node.after(ticks(2), duty.go("Guard"))
      }))
      return { duty: duty.now, lines: lines.get }
    })
  }) {}
  const game = Node.simulation(Sentry, { input: [Pad], players: 1 })
  const script = [...quiet(2), does(Pad.Toggle), ...quiet(12)]
  const seen = through(game, Sentry, script, sentry => Effect.all(sentry))
  // It was sent to sleep in its first watch, so that one was not over. The second one ended by itself.
  // The tick in which a task leaves goes on to the end, as the rest of a handler does.
  assert.deepEqual(seen.at(-1)!.lines.slice(0, 5), ["begin", "begin", "watched", "late", "begin"])
  assert.deepEqual(seen.slice(8, 11).map(it => it.duty), ["Sleep", "Sleep", "Guard"])
  everywhere(game, script)
})

it.effect("a tool shows the running task under the name that the node offers it as", () => Effect.gen(function*() {
  const session = yield* Session.run(mindOf(() => Behavior.wait("Idle", "1 second")))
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
  assert.equal(story.read(meadow => meadow.sky), "Drizzle")
  assert.equal(bee().nectar, 1)
  story.tick(160)
  assert.equal(story.read(meadow => meadow.sky), "Sunny")
  assert.equal(bee().honey, 1)
  assert.equal(bee().nectar, null)
  assert.equal(story.read(meadow => meadow.flower), 2)
}))

it.effect("late rain rolls a predicted harvest back and matches an in-order game", () =>
  Effect.gen(function*() {
    // The keeper's machine sends its frames to this one, which is the authority and predicts what has not arrived.
    // The window is wider than the stretch below, so the authority waits for the keeper instead of confirming a
    // prediction after the default grace of six ticks.
    const game = yield* shared(many(MeadowGame, { room: "pollination", seats: 1 }), {
      role: "authority", checkpointInterval: 1, maxPrediction: 24, confirmationDelay: 12
    })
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
    assert.equal(game.read(meadow => meadow.bee).nectar, null)

    // A game that heard the same press in order from the start stands exactly where the corrected one does.
    const story = yield* Story.simulate(MeadowGame, { roster: [keeper] })
    story.tick(104)
    story.raise(keeper, Controls.Weather)
    story.tick(8)
    assert.deepEqual(story.read(Effect.all), game.read(Effect.all))
  }))
