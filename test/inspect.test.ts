/**
 * What the inspector and the profiler read from a session, tick by tick.
 *
 * These checks are about what the panel reads, not about the panel: the probe the tracker installs, the window it
 * keeps, the exclusivity the kernel enforces, and the cost of a tick nobody watches. The panel itself is checked in
 * `test/browser/inspect.test.ts`, where there is a document to mount it in.
 */
import { Effect, Schema } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Message, Scene, Session } from "arcadekit"
import { Collisions, Profiler } from "arcadekit/inspector"
import { track } from "../packages/arcadekit/src/inspector/tracking.js"
import { Couriers, CouriersLogic, Orders } from "../examples/couriers/couriers.ts"

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runSync(effect as Effect.Effect<A, never>)
const sail = (session: Session.Running, ticks: number) => {
  for (let i = 0; i < ticks; i++) run(session.tick())
}
const racing = (options: Session.OpenOptions = {}) =>
  Session.run(Session.local(CouriersLogic, { seats: 2, seed: 7, props: { distance: 12 } }), options)

/** One tick in which a seat dispatches a courier, which is what puts entities in the world. */
const dispatch = (game: Session.Running, parcel: string, speed: number) =>
  run(game.tick({ "0": Input.raise(Input.neutral, Orders.Dispatch({ parcel, speed })) }))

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

  it.effect("measures the ECS systems of each node that ran, under the path of that node", () => Effect.gen(function*() {
    const game = yield* racing()
    const log = track(game)
    sail(game, 3)
    const nodes = log.entries().at(-1)!.nodes
    expect(nodes.map(node => node.path)).toContain("Couriers")
    const race = nodes.find(node => node.path === "Couriers")!
    expect(race.scene).toBe("Couriers")
    expect(race.systems.length).toBeGreaterThan(0)
    for (const system of race.systems) {
      expect(system.ms).toBeGreaterThanOrEqual(0)
      expect(system.offsetMs).toBeGreaterThanOrEqual(0)
    }
    expect(race.ms).toBeGreaterThanOrEqual(0)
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

  it.effect("lets go of what it took when a part of the host refuses it", () => Effect.gen(function*() {
    const watching = { tree: false, sessions: 0 }
    const game = yield* racing()
    const host = {
      shell: {
        ...{ state: game.state, snapshots: () => new Map(), nodes: () => [], links: new Map(), seats: [] },
        watch: (open: unknown) => { watching.tree = open !== undefined },
        sessions: new Map([["Shell/Couriers", {
          ...game, watch: (open: unknown) => { watching.sessions += open === undefined ? -1 : 1 }
        }]])
      },
      clock: {
        hz: 60, paused: false, pause() {}, resume() {}, step() {},
        watch() { throw new Error("A tool already watches this host") }
      }
    }
    expect(() => track(host as never)).toThrow("A tool already watches this host")
    expect(watching).toEqual({ tree: false, sessions: 0 })
  }))

  it.effect("lets one tool watch a session at a time", () => Effect.gen(function*() {
    const game = yield* racing()
    const log = track(game)
    expect(() => track(game)).toThrow("already watches")
    log.close()
    const second = track(game)
    sail(game, 2)
    expect(second.entries().map(entry => entry.tick)).toEqual([1, 2])
    second.close()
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
    log.close()
  }))

  it.effect("reports how far a session predicts and how often it rolled back", () => Effect.gen(function*() {
    const game = yield* racing()
    const log = track(game)
    sail(game, 3)
    expect(log.report().ticks.at(-1)!.network).toMatchObject({ lead: 0, rollbacks: 0 })
    log.close()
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
    expect(report.format).toBe(2)
    expect(report.summary.budgetMs).toBe(20)
    expect(report.ticks).toHaveLength(6)
    expect(report.ticks.every(tick => tick.ms !== null)).toBe(true)
    expect(report.summary.sampleErrors).toBe(0)
    expect(report.frames).toHaveLength(0)
  }))

  it.effect("stops watching at the end of its scope", () => Effect.gen(function*() {
    const game = yield* racing()
    yield* Effect.scoped(Effect.gen(function*() {
      yield* Profiler.attach(game)
      sail(game, 2)
    }))
    // The session is free again, which is only true if the probe was taken away.
    const log = track(game)
    log.close()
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
  it.effect("answers with the solvers of a world, and with nothing at all without one", () => Effect.gen(function*() {
    const game = yield* racing()
    dispatch(game, "a", 2)
    const node = game.program.nodes(game.state).find(live => live.scene.name === "Couriers")!
    // The courier world has no physics solver, so there is nothing to draw and nothing to throw.
    expect(Collisions.lines(Couriers, node.node.world as never)).toEqual([])
    expect(Collisions.lines(Couriers, undefined)).toEqual([])
  }))
})

class Ping extends Message.make("Ping", { n: Schema.Int }) {}
const Bell = Scene.simulation({ name: "Bell", model: Schema.Struct({ rings: Schema.Int }), accepts: [Ping] })
const BellLogic = Bell.logic({ init: () => ({ rings: 0 }), on: { Ping: $ => $.evolve({ rings: r => r + 1 }) } })
const Tower = Scene.simulation({ name: "Tower", model: Schema.Struct({ beat: Schema.Int }) })
const TowerLogic = Tower.logic({
  uses: [Bell],
  children: ({ model }) => ({ bell: Scene.child(BellLogic), late: model.beat >= 2 && Scene.child(BellLogic, { key: "late" }) }),
  init: () => ({ beat: 0 }),
  step: $ => $.evolve({ beat: beat => beat + 1 }).send(Bell, new Ping({ n: 1 }))
})

describe("the activity log", () => {
  it.effect("stamps each row with the tick it happened in", () => Effect.gen(function*() {
    const game = yield* racing()
    const log = track(game, { log: true })
    dispatch(game, "a", 12)
    sail(game, 3)
    const rows = log.entries().flatMap(entry => entry.rows)
    expect(rows.filter(row => row.kind === "Emitted").map(row => row.name)).toEqual(["Dispatched", "Delivered"])
    // What the player asked for comes first, and what the scene said about it after.
    expect(rows[0]).toMatchObject({ tick: 1, kind: "Input", name: "Orders.Dispatch", scene: "player 0" })
    expect(rows[1]).toMatchObject({ tick: 1, kind: "Emitted", name: "Dispatched", scene: "Couriers", at: "" })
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

  it.effect("records the message one node sent to another, with the round it was delivered in", () => Effect.gen(function*() {
    const game = yield* Session.run(Session.local(TowerLogic, { seats: 1, seed: 1 }))
    const log = track(game, { log: true })
    sail(game, 3)
    const mail = log.entries().flatMap(entry => entry.rows).filter(row => row.kind === "Sent")
    expect(mail.map(row => row.name)).toEqual(["Ping", "Ping", "Ping"])
    expect(mail[0]).toMatchObject({ tick: 1, scene: "Tower" })
    expect(mail[0]!.value).toMatchObject({ from: "Tower", to: "Tower/Bell", round: 1 })
    log.close()
  }))

  it.effect("marks the tick a node was mounted in", () => Effect.gen(function*() {
    const game = yield* Session.run(Session.local(TowerLogic, { seats: 1, seed: 1 }))
    const log = track(game, { log: true })
    sail(game, 5)
    const rows = log.entries().flatMap(entry => entry.rows).filter(row => row.kind === "Transition")
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ tick: 2, kind: "Transition", name: "Mounted", scene: "Bell" })
    expect(rows[0]!.value).toMatchObject({ path: "Tower/Bell:late" })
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

describe("a world the tracker cannot read", () => {
  it.effect("counts nothing for a scene with no world and still times the tick", () => Effect.gen(function*() {
    const Plain = Scene.simulation({ name: "Plain", model: Schema.Struct({ n: Schema.Int }) })
    const PlainLogic = Plain.logic({ init: () => ({ n: 0 }), step: $ => $.evolve({ n: n => n + 1 }) })
    const game = yield* Session.run(Session.local(PlainLogic, { seats: 1, seed: 1 }))
    const log = track(game)
    sail(game, 3)
    const entry = log.entries().at(-1)!
    expect(entry.nodes).toEqual([])
    expect(entry.ms).toBeNull()
    expect(entry.memory.entities).toBe(0)
    log.close()
  }))
})

