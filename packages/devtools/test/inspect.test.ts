/**
 * What the inspector and the profiler read from a session, tick by tick.
 *
 * These checks are about what the panel reads, not about the panel: the probe the tracker installs, the window it
 * keeps, how several tools share a session, and the cost of a tick nobody watches. The panel itself is checked in
 * `packages/devtools/test/browser/inspect.test.ts`, where there is a document to mount it in.
 */
import { Effect, Layer } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Node, Session } from "arcadekit"
import { Inspect } from "arcadekit/inspect"
import { Collisions, DevTools, Profiler } from "@arcadekit/devtools"
import { track } from "../dist/tracking.js"
import { CouriersGame, Dispatch } from "../../arcadekit/test/fixtures/couriers/couriers.ts"
import { present } from "../../arcadekit/src/internal/kernel/players.js"
import { many, shared } from "../../arcadekit/test/hosting.ts"

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runSync(effect as Effect.Effect<A, never>)
const sail = (session: Session.Running, ticks: number) => {
  for (let i = 0; i < ticks; i++) run(session.tick())
}
const racing = (options: Session.RunOptions = {}) =>
  Session.run(CouriersGame, { people: 2, seed: 7, props: { distance: 12 }, ...options })

/** One tick in which a seat dispatches a courier, which is what puts entities in the world. */
const dispatch = (game: Session.Running, parcel: string, speed: number) =>
  run(game.tick({ "0": Input.raise(Input.neutral, new Dispatch({ parcel, speed })) }))

describe("the inspector's tracker", () => {
  it.effect("keeps one entry per tick, with the commit of the session in it", () => Effect.gen(function*() {
    const game = yield* racing()
    const log = track(game)
    sail(game, 5)
    const entries = log.entries()
    expect(entries.map(entry => entry.tick)).toEqual([1, 2, 3, 4, 5])
    expect(entries.at(-1)!.commits.get("")!.tick).toBe(5)
    expect(log.latest).toBe(5)
    log.close()
  }))

  it.effect("measures the nodes and the ECS systems of a session, under the path of that session", () => Effect.gen(function*() {
    const game = yield* racing()
    // Each question to this clock takes a millisecond.
    let time = 0
    const log = track(game, { now: () => ++time })
    sail(game, 3)
    const { ms, nodes } = log.entries().at(-1)!
    expect(nodes.map(part => part.at)).toEqual([""])
    const [part] = nodes
    const rows = new Map(part!.timings.map(row => [row.name, row]))
    expect([...rows.keys()].sort()).toEqual(["Delivery", "Drift", "World"])
    expect(rows.get("World")).toMatchObject({ phase: "process", count: 1 })
    expect(rows.get("Drift")).toMatchObject({ phase: "motion", count: 1 })
    // The systems run inside the node that holds their world, so its row covers theirs.
    expect(rows.get("World")!.ms).toBeGreaterThan(rows.get("Drift")!.ms + rows.get("Delivery")!.ms)
    expect(part!.ms).toBeGreaterThanOrEqual(rows.get("World")!.ms)
    expect(ms).toBe(part!.ms)
    log.close()
  }))

  it.effect("asks the clock for nothing once it has closed, and nothing at all before it opens", () => Effect.gen(function*() {
    const game = yield* racing()
    let calls = 0
    const now = () => {
      calls++
      return 0
    }
    sail(game, 3)
    expect(calls).toBe(0)
    const log = track(game, { now })
    sail(game, 3)
    const watched = calls
    expect(watched).toBeGreaterThan(0)
    log.close()
    sail(game, 3)
    expect(calls).toBe(watched)
  }))

  it.effect("tells every tool the same of a session", () => Effect.gen(function*() {
    const game = yield* racing()
    // Each question to the clock takes a millisecond. The tools share one, so neither pays for the other.
    let time = 0
    const now = () => ++time
    const first = track(game, { now, log: true }), second = track(game, { now, log: true })
    dispatch(game, "a", 12)
    sail(game, 2)
    const entries = first.entries()
    expect(entries.map(entry => entry.tick)).toEqual([1, 2, 3])
    expect(entries[0]!.rows.map(row => row.name)).toEqual(["Orders.Dispatch", "Dispatched", "Delivered"])
    expect(entries[0]!.nodes[0]!.timings.map(row => row.name).sort()).toEqual(["Delivery", "Drift", "World"])
    // Six questions, two for the world and two for each system in it, are five milliseconds from the first to the last.
    expect(entries.map(entry => entry.ms)).toEqual([5, 5, 5])
    const seen = (log: typeof first) => log.entries().map(({ ms, nodes, rows, tick }) => ({ ms, nodes, rows, tick }))
    expect(seen(second)).toEqual(seen(first))
    first.close()
    second.close()
  }))

  it.effect("counts from the first node that ran to the last, for every tool", () => Effect.gen(function*() {
    class Lamp extends Node.Service<Lamp>()("Lamp", { make: () => Node.process(Effect.void) }) {}
    class Street extends Node.Service<Street>()("Street", {
      make: () => Effect.andThen(Lamp.add("Lamp"), Node.process(Effect.void))
    }) {}
    const game = yield* Session.run(Node.simulation(Street))
    let time = 0
    const tools = [1, 2].map(() => track(game, { now: () => ++time }))
    sail(game, 1)
    for (const tool of tools) {
      const { nodes } = tool.entries()[0]!
      expect(nodes[0]!.timings.map(({ ms, name }) => [name, ms])).toEqual([["Street", 1], ["Lamp", 1]])
      expect(nodes[0]!.ms).toBe(3)
      tool.close()
    }
  }))

  it.effect("goes on for one tool when another one comes or leaves", () => Effect.gen(function*() {
    const game = yield* racing()
    const first = track(game)
    sail(game, 1)
    const second = track(game)
    sail(game, 1)
    first.close()
    first.close()
    sail(game, 2)
    const ticks = (log: typeof first) => log.entries().map(entry => entry.tick)
    expect(ticks(first)).toEqual([1, 2])
    expect(ticks(second)).toEqual([2, 3, 4])
    expect(second.entries().every(entry => entry.ms !== null)).toBe(true)
    second.close()
  }))

  it.effect("takes back one registration, however often it is asked to", () => Effect.gen(function*() {
    const game = yield* racing()
    let asked = 0
    const open = () => {
      asked++
      return undefined
    }
    // The same function twice is two tools.
    const leave = game.watch(open), stay = game.watch(open)
    sail(game, 1)
    expect(asked).toBe(2)
    leave()
    leave()
    sail(game, 1)
    expect(asked).toBe(3)
    stay()
    sail(game, 1)
    expect(asked).toBe(3)
  }))

  it.effect("keeps the window to its size and no more", () => Effect.gen(function*() {
    const game = yield* racing()
    const log = track(game, { maxTicks: 4 })
    sail(game, 20)
    const entries = log.entries()
    expect(entries).toHaveLength(4)
    expect(entries.at(-1)!.tick).toBe(20)
    log.close()
  }))

  it.effect("keeps the newest ticks when a rollback runs older ones than it has seen", () => Effect.gen(function*() {
    const match = many(CouriersGame, { room: "route", seats: 2, props: { distance: 100 } })
    const game = yield* shared(match)
    const { line } = game
    for (let at = 1; at <= 4; at++) line.advance()
    const log = track(game, { maxTicks: 3 })
    line.advance()
    for (let at = 1; at <= 5; at++) {
      line.enroll(at, present(["0", "1"]))
      line.submit(at, "0", at === 1 ? Input.raise(Input.neutral, new Dispatch({ parcel: "a", speed: 3 })) : Input.neutral)
      line.submit(at, "1", Input.neutral)
    }
    yield* game.confirm(5)
    expect(game.progress().rollbacks).toBeGreaterThan(0)
    expect(log.entries().map(entry => entry.tick)).toEqual([3, 4, 5])
    expect(log.entries().at(-1)!.commits.get("")).toBe(game.state)
    log.close()
  }))

  it.effect("clears the tick that has just committed with the rest", () => Effect.gen(function*() {
    const game = yield* racing()
    const log = track(game)
    sail(game, 3)
    log.clear()
    expect(log.report().ticks).toHaveLength(0)
    sail(game, 1)
    expect(log.entries().map(entry => entry.tick)).toEqual([4])
    log.close()
  }))

  it.effect("reads the memory of the worlds in the commit", () => Effect.gen(function*() {
    const game = yield* racing()
    const log = track(game)
    dispatch(game, "a", 2)
    sail(game, 3)
    const { memory } = log.entries().at(-1)!
    expect(memory.entities).toBeGreaterThan(0)
    expect(memory.columnBytes).toBeGreaterThan(0)
    expect(memory.slots).toBeGreaterThanOrEqual(memory.entities)
    // The game itself and the world it holds.
    expect(memory.nodes).toBe(2)
    log.close()
  }))

  it.effect("reports how far a session predicts and how often it rolled back", () => Effect.gen(function*() {
    const game = yield* racing()
    const log = track(game)
    sail(game, 3)
    expect(log.report().ticks.at(-1)!.network).toMatchObject({ lead: 0, rollbacks: 0 })
    log.close()
  }))

  it.effect("writes a tick anew when a rollback runs it again", () => Effect.gen(function*() {
    const match = many(CouriersGame, { room: "route", seats: 2, props: { distance: 100 } })
    const game = yield* shared(match)
    const log = track(game, { log: true })
    const { line } = game, send = (speed: number) => Input.raise(Input.neutral, new Dispatch({ parcel: "a", speed }))
    line.submit(1, "1", send(2))
    for (let at = 1; at <= 4; at++) line.advance()
    const names = () => log.entries().map(entry => entry.rows.map(row => row.name))
    expect(names()).toEqual([["Orders.Dispatch", "Dispatched"], [], [], []])
    // The authority sent a parcel on tick 2, which this machine did not know of when it ran the tick.
    for (let at = 1; at <= 4; at++) {
      line.enroll(at, present(["0", "1"]))
      line.submit(at, "0", at === 2 ? send(3) : Input.neutral)
      line.submit(at, "1", at === 1 ? send(2) : Input.neutral)
    }
    yield* game.confirm(4)
    expect(game.progress().rollbacks).toBeGreaterThan(0)
    expect(log.entries().map(entry => entry.tick)).toEqual([1, 2, 3, 4])
    expect(names()).toEqual([["Orders.Dispatch", "Dispatched"], ["Orders.Dispatch", "Dispatched"], [], []])
    expect(log.entries().at(-1)!.commits.get("")).toBe(game.state)
    expect(log.entries().at(-1)!.nodes[0]!.timings.every(row => row.count === 1)).toBe(true)
    log.close()
  }))
})

describe("DevTools.layer", () => {
  it.effect("is unavailable without a browser document", () => Effect.gen(function*() {
    const missing = yield* Effect.flip(Effect.scoped(Layer.build(DevTools.layer())))
    expect(missing).toBeInstanceOf(DevTools.Unavailable)
  }))
})

describe("Profiler.attach", () => {
  it.effect("summarizes the ticks it watched", () => Effect.gen(function*() {
    const game = yield* racing()
    const report = yield* Effect.scoped(Effect.gen(function*() {
      const profile = yield* Profiler.attach(game, { hz: 50 })
      sail(game, 6)
      return yield* profile.snapshot
    }))
    expect(report.format).toBe(3)
    expect(report.summary.budgetMs).toBe(20)
    expect(report.ticks).toHaveLength(6)
    expect(report.ticks.every(tick => tick.ms !== null)).toBe(true)
    expect(report.summary.sampleErrors).toBe(0)
    expect(report.frames).toHaveLength(0)
  }))

  it.effect("stops watching at the end of its scope, and leaves another profiler to go on", () => Effect.gen(function*() {
    const game = yield* racing()
    let asked = 0
    const now = () => ++asked
    const ticks = Effect.map((report: Profiler.Report) => report.ticks.map(({ tick }) => tick))
    yield* Effect.scoped(Effect.gen(function*() {
      const profile = yield* Profiler.attach(game, { now })
      yield* Effect.scoped(Effect.gen(function*() {
        const other = yield* Profiler.attach(game)
        sail(game, 2)
        expect(yield* ticks(profile.snapshot)).toEqual([1, 2])
        expect(yield* ticks(other.snapshot)).toEqual([1, 2])
      }))
      sail(game, 1)
      expect(yield* ticks(profile.snapshot)).toEqual([1, 2, 3])
    }))
    const before = asked
    expect(before).toBeGreaterThan(0)
    sail(game, 1)
    expect(asked).toBe(before)
  }))

  it.effect("adds the traffic a reader counts to what the session knows", () => Effect.gen(function*() {
    const game = yield* racing()
    const tally = Profiler.traffic()
    tally.packet("sent", "hello")
    tally.packet("received", "hi")
    const report = yield* Effect.scoped(Effect.gen(function*() {
      const profile = yield* Profiler.attach(game, { network: tally.read })
      sail(game, 3)
      return yield* profile.snapshot
    }))
    expect(report.ticks.at(-1)!.network).toMatchObject({ sentBytes: 5, receivedBytes: 2, sentPackets: 1, lead: 0 })
  }))

  it.effect("counts a reader that throws as a sample error instead of failing the panel", () => Effect.gen(function*() {
    const game = yield* racing()
    const report = yield* Effect.scoped(Effect.gen(function*() {
      const profile = yield* Profiler.attach(game, {
        network: () => {
          throw new Error("no link")
        }
      })
      sail(game, 3)
      return yield* profile.snapshot
    }))
    expect(report.summary.sampleErrors).toBeGreaterThan(0)
    expect(report.ticks).toHaveLength(3)
  }))
})

describe("Collisions.lines", () => {
  it.effect("answers with nothing for a game without a solver, whether it holds a world or not", () => Effect.gen(function*() {
    const game = yield* racing()
    dispatch(game, "a", 2)
    // The courier world has no physics solver, so there is nothing to draw and nothing to throw.
    expect(Collisions.lines(game.state.game)).toEqual([])
    const tower = yield* Session.run(TowerGame)
    expect(Collisions.lines(tower.state.game)).toEqual([])
  }))
})

/** The bell rings in the second tick, and the fourth takes it down. */
class Bell extends Node.Service<Bell>()("Bell", { make: () => Effect.asVoid(Node.state(0)) }) {}
class Tower extends Node.Service<Tower>()("Tower", {
  make: Effect.fnUntraced(function*() {
    const beat = yield* Node.state(0), bells = yield* Node.group("Bells", Bell)
    yield* Node.process(Effect.gen(function*() {
      yield* beat.update(n => n + 1)
      const now = yield* beat.get
      if (now === 2) yield* bells.spawn()
      if (now === 4) yield* bells.free()
    }))
  })
}) {}
const TowerGame = Node.simulation(Tower)

describe("the activity log", () => {
  it.effect("stamps each row with the tick it happened in", () => Effect.gen(function*() {
    const game = yield* racing()
    const log = track(game, { log: true })
    dispatch(game, "a", 12)
    sail(game, 3)
    const rows = log.entries().flatMap(entry => entry.rows)
    expect(rows.filter(row => row.kind === "Emitted").map(row => row.name)).toEqual(["Dispatched", "Delivered"])
    // What the player asked for comes first, and what the game said about it after.
    expect(rows[0]).toMatchObject({ tick: 1, kind: "Input", name: "Orders.Dispatch", from: "player 0" })
    expect(rows[1]).toMatchObject({ tick: 1, kind: "Emitted", name: "Dispatched", from: "Couriers", at: "" })
    expect(rows[1]!.value).toMatchObject({ parcel: "a", speed: 12 })
    // The courier crosses the line in the same tick it was dispatched, so both messages belong to tick 1.
    expect(rows.find(row => row.name === "Delivered")!.tick).toBe(1)
    log.close()
  }))

  it.effect("leaves what the session confirmed for itself alone while it watches", () => Effect.gen(function*() {
    const watched = yield* racing()
    const plain = yield* racing()
    const log = track(watched, { log: true })
    dispatch(watched, "kite", 3)
    dispatch(plain, "kite", 3)
    sail(watched, 3)
    sail(plain, 3)
    const facts = watched.drain().map(fact => fact.tag)
    expect(facts.length).toBeGreaterThan(0)
    expect(facts).toEqual(plain.drain().map(fact => fact.tag))
    expect(log.entries().some(entry => entry.rows.some(row => row.kind === "Emitted"))).toBe(true)
    log.close()
  }))

  it.effect("marks the ticks a node came and went in", () => Effect.gen(function*() {
    const game = yield* Session.run(TowerGame)
    const log = track(game, { log: true })
    sail(game, 5)
    const rows = log.entries().flatMap(entry => entry.rows)
    expect(rows.map(({ from, kind, name, tick }) => ({ from, kind, name, tick }))).toEqual([
      { from: "Bell", kind: "Transition", name: "Mounted", tick: 2 },
      { from: "Bell", kind: "Transition", name: "Unmounted", tick: 4 }
    ])
    const [came, went] = rows
    // A member of a group has no name, so its path ends in its id.
    expect((came!.value as { readonly path: string }).path).toMatch(/^Tower\/Bells\/\d+$/)
    expect(went!.value).toEqual(came!.value)
    log.close()
  }))

  it.effect("keeps no rows when nobody asked for them", () => Effect.gen(function*() {
    const game = yield* racing()
    const log = track(game)
    dispatch(game, "a", 12)
    sail(game, 4)
    expect(log.entries().flatMap(entry => entry.rows)).toEqual([])
    log.close()
  }))
})

describe("a game without a world", () => {
  it.effect("counts nothing for it and still times the tick", () => Effect.gen(function*() {
    const game = yield* Session.run(TowerGame)
    const log = track(game)
    sail(game, 3)
    const entry = log.entries().at(-1)!
    expect(entry.nodes[0]!.timings.map(row => row.name)).toEqual(["Tower"])
    expect(entry.ms).not.toBeNull()
    expect(entry.memory.entities).toBe(0)
    log.close()
  }))

  it.effect("has no time to show when no node of it processes", () => Effect.gen(function*() {
    const game = yield* Session.run(Node.simulation(Bell))
    const log = track(game)
    sail(game, 3)
    const entry = log.entries().at(-1)!
    expect(entry.nodes).toEqual([])
    expect(entry.ms).toBeNull()
    expect(entry.memory).toMatchObject({ nodes: 1, entities: 0 })
    log.close()
  }))
})

describe("what a node holds", () => {
  class Turret extends Node.Service<Turret>()("Turret", {
    make: Effect.fnUntraced(function*() {
      const angle = yield* Node.state(30), ammo = yield* Node.state(5), hidden = yield* Node.state("x")
      yield* Node.timer("1 second")
      yield* Node.process(hidden.set("y"))
      return { heading: angle.get, ammo }
    })
  }) {}
  it.effect("goes by the name the node offers it under", () => Effect.gen(function*() {
    const game = yield* Session.run(Node.simulation(Turret))
    sail(game, 1)
    expect(Inspect.nodes(game.state.game)[0]!.state).toEqual([
      { name: "heading", value: 30 }, { name: "ammo", value: 5 }, { name: "State 2", value: "y" }, { name: "Timer", value: null }
    ])
  }))
  it.effect("says how fast its time goes, and not how that is counted", () => Effect.gen(function*() {
    class Fan extends Node.Service<Fan>()("Fan", { make: Effect.asVoid(Node.timeScale(0.5)) }) {}
    class Hall extends Node.Service<Hall>()("Hall", {
      make: Effect.gen(function*() {
        const speed = yield* Node.timeScale(0.5)
        yield* Fan.add("Fan")
        return { speed }
      })
    }) {}
    const game = yield* Session.run(Node.simulation(Hall))
    sail(game, 1)
    expect(Inspect.nodes(game.state.game).map(({ state }) => state)).toEqual([[{ name: "speed", value: 0.5 }], [{ name: "Pace", value: 0.25 }]])
  }))
})
