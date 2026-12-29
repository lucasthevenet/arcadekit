import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect } from "effect"
import { Input, Mode, Node, Player, Session } from "arcadekit"
import { Story } from "arcadekit/testing"
import { Controls, MeadowGame, Select } from "./fixtures/ai/ai.ts"
import { Behavior } from "arcadekit/ai"
import { Inspect } from "arcadekit/inspect"
import { present } from "../src/internal/kernel/players.js"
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
  // A tree that stands at its root holds nothing, and one from before held how long its task had run.
  assert.match(saved, /\{"active":"Look","since":\d+\}/)
  assert.throws(() => other.restore(saved.replace(/\{"active":"Look","since":\d+\}/, '{"active":"Look","elapsed":2}')))
  assert.throws(() => other.restore(saved.replace(/\{"active":"Look","since":\d+\}/, '{"active":null,"elapsed":0}')))
}))

it.effect("the tasks of a node run as that node, whoever starts its tree over", () => Effect.gen(function*() {
  const story = yield* Story.simulate(WatchGame, { roster: [player] })
  story.tick(5)
  assert.deepEqual(story.read(watch => watch.guards)[0], { x: 4, active: "Look" })
  push(story, "Restart")
  assert.deepEqual(story.read(watch => watch.guards)[0], { x: 5.5, active: "Walk" })
}))

/** A tree that thinks in one tick of `every`, in a world whose time goes as these percents say, tick by tick. */
const thinker = (every: number, percents: readonly number[] = [], apart = false) => {
  class Thinker extends Node.Service<Thinker>()("Thinker", {
    make: Effect.gen(function*() {
      const at = yield* Node.state<number | null>(null)
      const tree = Behavior.make(Behavior.sequence(
        Behavior.wait("Wait", ticks(60)), Behavior.action("Note", Effect.flatMap(Node.tick, tick => at.update(now => now ?? tick)))
      ), { turn: Effect.map(Node.tick, tick => tick % every === 0) })
      const mind = yield* (apart ? Node.unscaled(tree) : tree)
      if (apart) yield* Node.timeScale(0)
      return { at: at.get, elapsed: Effect.map(mind.elapsed, time => Math.round(time * 60 * 100) / 100) }
    })
  }) {}
  class Lab extends Node.Service<Lab>()("Lab", {
    make: Effect.gen(function*() {
      const next = yield* Node.state(0)
      yield* Node.process(next.update(n => n + 1))
      return yield* Node.box("World", Node.timeScale(Effect.map(next.get, n => (percents[n] ?? 100) / 100)), Thinker.add("Thinker"))
    })
  }) {}
  return { Lab, game: Node.simulation(Lab, { input: [Pad], players: 1 }) }
}
/** The tick at which what comes after a wait of 60 ticks runs, worked out with whole percents and nothing of the engine. */
function waited(every: number, percents: readonly number[]) {
  const pace = (tick: number) => percents[tick - 1] ?? 100, thinks = (tick: number) => tick % every === 0 && pace(tick) > 0
  let tick = 1
  // It begins in the first tick in which the tree thinks, and is over in the first such tick after its time.
  while (!thinks(tick)) tick++
  for (let left = 6000; left > 0 || !thinks(tick); tick++) left -= pace(tick)
  return tick
}

it("a wait takes as long as it says, however often the tree thinks", () => {
  const due = (every: number, percents: readonly number[] = []) => {
    const { Lab, game } = thinker(every, percents)
    return through(game, Lab, quiet(400), thinker => thinker.at).at(-1)
  }
  // It counted the times it was gone through before: 61, 122, 244 and 488 ticks.
  assert.deepEqual([1, 2, 4, 8].map(every => due(every)), [61, 62, 64, 72])
  for (const every of [1, 3, 7, 8, 60, 100]) assert.equal(due(every), waited(every, []), `every ${every}`)
  // Its time is that of its node: slower, faster, standing still for a while, and all of them in turn.
  const still = Array.from({ length: 50 }, (_, tick) => tick < 20 ? 100 : 0)
  const mixed = Array.from({ length: 90 }, (_, tick) => [50, 200, 0, 100, 30, 170][Math.floor(tick / 15)]!)
  for (const percents of [[50], Array.from({ length: 400 }, () => 50), Array.from({ length: 400 }, () => 200), still, mixed]) {
    for (const every of [1, 4, 8]) assert.equal(due(every, percents), waited(every, percents), `every ${every} at ${percents.slice(0, 3)}`)
  }
  assert.equal(due(8, Array.from({ length: 400 }, () => 50)), 128)
  assert.equal(due(8, Array.from({ length: 400 }, () => 200)), 40)

  // What `elapsed` says goes on between two turns of the tree, and not while the time of the node stands still.
  const { Lab, game } = thinker(8, Array.from({ length: 16 }, (_, tick) => tick < 12 ? 100 : 0))
  assert.deepEqual(through(game, Lab, quiet(20), thinker => thinker.elapsed).slice(6),
    [0, 1, 2, 3, 4, 5, 5, 5, 5, 5, 6, 7, 8, 9])
  // A tree that is unscaled goes with the time around its node.
  const free = thinker(1, [], true)
  assert.equal(through(free.game, free.Lab, quiet(70), thinker => thinker.at).at(-1), 61)
  everywhere(thinker(4, mixed).game, quiet(120))
})

it("a tree that is told not to think keeps its task, and the time of the task goes on", () => {
  class Sleeper extends Node.Service<Sleeper>()("Sleeper", {
    make: Effect.gen(function*() {
      const awake = yield* Node.state(true), lines = yield* Node.state<readonly string[]>([])
      const log = (line: string) => lines.update(all => [...all, line])
      const mind = yield* Behavior.make(Behavior.sequence(
        Behavior.action("Begin", log("begin")), Behavior.ensuring(Behavior.wait("Work", ticks(3)), log("over"))
      ), { turn: awake.get })
      yield* Node.connect(Input.pressed(Pad.Toggle), () => awake.update(on => !on))
      yield* Node.connect(Input.pressed(Pad.Restart), () => mind.restart)
      return { doing: mind.active, elapsed: Effect.map(mind.elapsed, time => Math.round(time * 60)), lines: lines.get }
    })
  }) {}
  const game = Node.simulation(Sleeper, { input: [Pad], players: 1 })
  const script = [...quiet(2), does(Pad.Toggle), ...quiet(5), does(Pad.Toggle), ...quiet(1), does(Pad.Toggle), does(Pad.Restart), ...quiet(2), does(Pad.Toggle)]
  const seen = through(game, Sleeper, script, sleeper => Effect.all(sleeper))
  // The work was over while it slept, and it learns that when it wakes up.
  assert.deepEqual(seen.map(it => it.elapsed), [1, 2, 3, 4, 5, 6, 7, 8, 0, 1, 2, 0, 0, 0, 1])
  assert.deepEqual(seen.slice(2, 8).map(it => it.doing), Array.from({ length: 6 }, () => "Work"))
  assert.deepEqual(seen.at(-1)!.lines, ["begin", "over", "begin", "over", "begin"])
  everywhere(game, script)
})

it("what a task, a handler and a page read of the time of a task agree, also between two turns", () => {
  class Worker extends Node.Service<Worker>()("Worker", {
    make: Effect.gen(function*() {
      const seen = yield* Node.state<readonly string[]>([])
      const note = (line: string) => seen.update(all => [...all, line])
      const mind: Behavior.Mind<"Work"> = yield* Behavior.make(Behavior.action("Work", elapsed => Effect.gen(function*() {
        yield* note(`task ${Math.round(elapsed * 60)} ${Math.round((yield* mind.elapsed) * 60)}`)
        return "Running" as const
      })), { turn: Effect.map(Node.tick, tick => tick % 4 === 1) })
      // A press comes before the tree has its turn, so for the handler the tick has not gone by yet.
      yield* Node.connect(Input.pressed(Pad.Toggle), () => Effect.flatMap(mind.elapsed, time => note(`press ${Math.round(time * 60)}`)))
      return { seen: seen.get, elapsed: Effect.map(mind.elapsed, time => Math.round(time * 60)) }
    })
  }) {}
  const game = Node.simulation(Worker, { input: [Pad], players: 1 })
  const script = [...quiet(2), does(Pad.Toggle), ...quiet(1), does(Pad.Toggle), ...quiet(4)]
  const seen = through(game, Worker, script, worker => Effect.all(worker))
  assert.deepEqual(seen.map(it => it.elapsed), [1, 2, 3, 4, 5, 6, 7, 8, 9])
  assert.deepEqual(seen.at(-1)!.seen, ["task 0 0", "press 2", "press 4", "task 4 4", "task 8 8"])
  everywhere(game, script)
})

it("between two turns nothing runs, a restart cleans up at once, and an urgent tree thinks at once", () => {
  class Brute extends Node.Service<Brute>()("Brute", {
    make: Effect.gen(function*() {
      const hurt = yield* Node.state(false), lines = yield* Node.state<readonly string[]>([])
      const log = (line: string) => Effect.flatMap(Node.tick, tick => lines.update(all => [...all, `${tick} ${line}`]))
      const mind = yield* Behavior.make(Behavior.priority(
        Behavior.when(hurt.get, Behavior.action("Flee", Effect.andThen(log("flee"), hurt.set(false)))),
        Behavior.ensuring(Behavior.action("Roam", Effect.as(log("roam"), "Running")), log("over"))
      ), { turn: Effect.zipWith(Node.tick, hurt.get, (tick, hurt) => hurt || tick % 4 === 1) })
      yield* Node.connect(Input.pressed(Pad.Toggle), () => hurt.set(true))
      yield* Node.connect(Input.pressed(Pad.Restart), () => mind.restart)
      return { doing: mind.active, lines: lines.get }
    })
  }) {}
  const game = Node.simulation(Brute, { input: [Pad], players: 1 })
  const script = [...quiet(5), does(Pad.Restart), ...quiet(4), does(Pad.Toggle), ...quiet(3)]
  const seen = through(game, Brute, script, brute => Effect.all(brute))
  assert.deepEqual(seen.at(-1)!.lines, ["1 roam", "5 roam", "6 over", "9 roam", "11 flee", "11 over", "13 roam"])
  everywhere(game, script)
})

it("what an unscaled tree cleans up is in the time of the tree, also when a handler starts it over", () => {
  class Free extends Node.Service<Free>()("Free", {
    make: Effect.gen(function*() {
      const lines = yield* Node.state<readonly string[]>([])
      const note = (what: string) => Effect.flatMap(Node.delta, dt => lines.update(all => [...all, `${what} ${Math.round(dt * 600) / 10}`]))
      yield* Node.timeScale(0)
      const mind = yield* Node.unscaled(Behavior.make(Behavior.ensuring(Behavior.wait("Wait", ticks(2)), note("over"))))
      // The handler itself belongs to the node, whose time stands still.
      yield* Node.connect(Input.pressed(Pad.Restart), () => Effect.andThen(mind.restart, note("press")))
      return lines.get
    })
  }) {}
  class Slow extends Node.Service<Slow>()("Slow", {
    make: Node.box("Half", Node.timeScale(0.5), Free.add("Free"))
  }) {}
  const game = Node.simulation(Slow, { input: [Pad], players: 1 })
  const script = [...quiet(1), does(Pad.Restart), ...quiet(5)]
  assert.deepEqual(through(game, Slow, script, lines => lines).at(-1), ["over 0.5", "press 0", "over 0.5"])
  everywhere(game, script)
})

it("what a tree cleans up is in the time of its node, also when an unscaled timer starts it over", () => {
  class Slow extends Node.Service<Slow>()("Slow", {
    make: Effect.gen(function*() {
      const seen = yield* Node.state<readonly number[]>([])
      yield* Node.timeScale(0.5)
      const mind = yield* Behavior.make(Behavior.ensuring(
        Behavior.wait("Wait", ticks(9)), Effect.flatMap(Node.delta, dt => seen.update(all => [...all, Math.round(dt * 600) / 10]))
      ))
      yield* Node.unscaled(Node.after(ticks(3), mind.restart))
      return seen.get
    })
  }) {}
  const game = Node.simulation(Slow)
  assert.deepEqual(through(game, Slow, quiet(4), seen => seen).at(-1), [0.5])
  everywhere(game, quiet(4))
})

it("a tree that thinks less often begins anew with its mode, in the time of the mode", () => {
  class Watchman extends Node.Service<Watchman>()("Watchman", {
    make: Effect.gen(function*() {
      const done = yield* Node.state<readonly number[]>([])
      yield* Mode.make<{ Guard: void; Rest: void }>()("Duty", "Guard", duty => ({
        Guard: Effect.gen(function*() {
          yield* Node.timeScale(0.5)
          yield* Behavior.make(Behavior.sequence(Behavior.wait("Patrol", ticks(2)), Behavior.action("Report", Effect.andThen(
            Effect.flatMap(Node.tick, tick => done.update(all => [...all, tick])), duty.go("Rest")
          ))), { turn: Effect.map(Node.tick, tick => tick % 2 === 1) })
        }),
        Rest: Node.after(ticks(2), duty.go("Guard"))
      }))
      return done.get
    })
  }) {}
  const game = Node.simulation(Watchman)
  // Two ticks take four at half speed: from 1 to 5. The mode comes back in tick 7, so the next watch is from 9 to 13.
  assert.deepEqual(through(game, Watchman, quiet(14), done => done).at(-1), [5, 13])
  everywhere(game, quiet(14))
})

it("a tree stands still with the time of its node, also alone in a child of its own, and goes on from there", () => {
  class Brain extends Node.Service<Brain>()("Brain", {
    make: Effect.gen(function*() {
      const lines = yield* Node.state<readonly string[]>([])
      const log = (line: string) => lines.update(all => [...all, line])
      const mind = yield* Behavior.make(Behavior.sequence(
        Behavior.action("Begin", log("begin")), Behavior.ensuring(Behavior.wait("Work", ticks(3)), log("over"))
      ))
      return { doing: mind.active, elapsed: Effect.map(mind.elapsed, time => Math.round(time * 60)), lines: lines.get, restart: mind.restart }
    })
  }) {}
  class Sleeper extends Node.Service<Sleeper>()("Sleeper", {
    make: Effect.gen(function*() {
      const awake = yield* Node.state(true), beats = yield* Node.state(0)
      const brain = yield* Node.box("Mind", Node.timeScale(Effect.map(awake.get, on => on ? 1 : 0)), Brain.add("Brain"))
      yield* Node.connect(Input.pressed(Pad.Toggle), () => awake.update(on => !on))
      yield* Node.connect(Input.pressed(Pad.Restart), () => brain.restart)
      // The rest of the sleeper goes on.
      yield* Node.process(beats.update(n => n + 1))
      return { doing: brain.doing, elapsed: brain.elapsed, lines: brain.lines, beats: beats.get }
    })
  }) {}
  const game = Node.simulation(Sleeper, { input: [Pad], players: 1 })
  const script = [...quiet(2), does(Pad.Toggle), ...quiet(5), does(Pad.Toggle), ...quiet(1), does(Pad.Toggle), does(Pad.Restart), ...quiet(2), does(Pad.Toggle), ...quiet(1)]
  const seen = through(game, Sleeper, script, sleeper => Effect.all(sleeper))
  // A scale is asked at the start of a tick, so the tick of the press still goes as before.
  assert.deepEqual(seen.map(it => it.elapsed), [1, 2, 3, 3, 3, 3, 3, 3, 3, 0, 1, 0, 0, 0, 0, 1])
  assert.deepEqual(seen.at(-1)!.lines, ["begin", "over", "begin", "over", "begin"])
  assert.equal(seen.at(-1)!.beats, script.length)
  everywhere(game, script)
})

it.effect("a tree writes its cell when another task takes over, and not while one runs", () => Effect.gen(function*() {
  const session = yield* Session.run(mindOf(() => Behavior.sequence(Behavior.wait("Idle", ticks(30)), Behavior.wait("Rest", ticks(30)))))
  const agent = () => session.state.game.image.root
  yield* session.tick()
  const before = agent()
  for (let i = 0; i < 29; i++) yield* session.tick()
  assert.equal(agent(), before)
  yield* session.tick()
  assert.notEqual(agent(), before)
}))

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
  const [agent] = Inspect.nodes(session.state.game)
  assert.deepEqual(agent!.state.at(-1), { name: "active", value: { active: "Idle", elapsed: 1 } })
  // It goes on without a write, and a commit from before still says what it was then.
  const first = session.state.game
  yield* session.tick()
  const elapsed = (game: typeof first) => Inspect.nodes(game)[0]!.state.at(-1)!.value
  assert.deepEqual([elapsed(session.state.game), elapsed(first)], [{ active: "Idle", elapsed: 2 }, { active: "Idle", elapsed: 1 }])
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
  story.tell(keeper, new Select({ flower: 1 }))
  // The guard on the wait fails in one tick, and the tree begins again in the next.
  assert.equal(bee().active, null)
  story.tick()
  assert.equal(bee().active, "Fly")
  assert.equal(bee().nectar, null)
  story.tick(120)
  assert.equal(bee().active, "Carry")
  assert.equal(bee().nectar, 1)
  for (const input of [Controls.Weather, new Select({ flower: 2 })]) story.raise(keeper, input)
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

it.effect("a pause of the meadow stops the wait of the bee, and each Advance lets one tick through", () => Effect.gen(function*() {
  const story = yield* Story.simulate(MeadowGame, { roster: [keeper] })
  const now = () => story.read(meadow => Effect.all({ time: meadow.time, elapsed: Effect.map(meadow.bee, bee => Math.round(bee.elapsed * 60)) }))
  story.tick(95)
  story.raise(keeper, Controls.Pause)
  story.tick()
  const held = now()
  story.tick(10)
  assert.deepEqual(now(), held)
  for (let press = 0; press < 2; press++) {
    story.raise(keeper, Controls.Advance)
    story.tick()
  }
  story.tick(5)
  assert.deepEqual(now(), { time: held.time + 2, elapsed: held.elapsed + 2 })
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
