/**
 * What an agent reads of the games: `packages/devtools/src/agent`, over sessions and rooms. A page, which has a clock to
 * stop, is in `packages/devtools/test/browser/agent.test.ts`, and the server in `packages/devtools/test/server.test.ts`.
 */
import { Effect, Exit, Fiber, Redacted } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Node, Session } from "arcadekit"
import { Inspect } from "arcadekit/inspect"
import { Room } from "arcadekit/server"
import { CouriersGame, Dispatch } from "../../arcadekit/test/fixtures/couriers/couriers.ts"
import { answers } from "../dist/agent/answers.js"
import { at, changes, fit, plain, room } from "../dist/agent/json.js"
import { games } from "../dist/games.js"

/** Counts its age, says so, and breaks at an age when it is told to. */
class Lamp extends Node.Service<Lamp>()("Lamp", {
  make: ({ lasts }: { readonly lasts: number }) => Effect.gen(function*() {
    const age = yield* Node.state(0)
    yield* Node.process(Effect.gen(function*() {
      yield* age.update(n => n + 1)
      const now = yield* age.get
      if (now === lasts) return yield* Effect.die(new Error("burnt out"))
      yield* now % 2 ? Effect.log("tick", now) : Effect.logWarning("tock", now)
    }))
  })
}) {}
class Street extends Node.Service<Street>()("Street", { make: () => Lamp.add("First", { lasts: 1000 }) }) {}
class Short extends Node.Service<Short>()("Short", { make: () => Lamp.add("First", { lasts: 3 }) }) {}
const StreetGame = Node.simulation(Street), ShortGame = Node.simulation(Short)

const tools = () => {
  const all = games({}, { came() {}, left() {} })
  const inside = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.provideService(effect, Inspect.Sources, all.sources)
  return { all, inside, from: answers(all, () => false) }
}
/** The message of an answer that failed. */
const why = <A>(answer: Effect.Effect<A, { readonly message: string }>) => Effect.map(Effect.flip(answer), ({ message }) => message)

describe("an agent", () => {
  it.effect("reads the nodes of a session, now and at an earlier tick", () => Effect.gen(function*() {
    const { all, from, inside } = tools()
    const session = yield* inside(Session.run(StreetGame))
    all.sources.register(session, "Main")
    for (let i = 0; i < 4; i++) yield* session.tick()
    expect(yield* from.list_games({})).toMatchObject([{ game: "Main", kind: "session", tick: 4, kept: { from: 1, to: 4 }, hz: 60 }])
    expect(yield* from.list_nodes({})).toMatchObject({ total: 2, tick: 4, nodes: [{ path: "Street" }, { path: "Street/First", type: "Lamp" }] })
    expect(yield* from.list_nodes({ type: "Lamp" })).toMatchObject({ total: 1 })
    expect(yield* from.list_nodes({ under: "Stre" })).toMatchObject({ total: 0 })
    const age = (node: unknown) => JSON.stringify((node as { state: unknown }).state)
    expect(age(yield* from.get_node({ node: "Street/First" }))).toContain("4")
    expect(age(yield* from.get_node({ node: "Street/First", tick: 2 }))).toContain("2")
    expect(yield* from.diff_nodes({ from: 1 })).toMatchObject({ from: 1, to: 4, came: [], gone: [], total: 1, changed: [{ node: "Street/First", from: 1, to: 4 }] })
    expect(yield* from.get_tick({ tick: 3 })).toMatchObject({ tick: 3, logs: [{ message: ["tick", 3] }] })
    expect(yield* from.get_profile({})).toMatchObject({ game: "Main", ticks: { from: 1, to: 4 } })
  }))

  it.effect("is told what to do when a question has no answer", () => Effect.gen(function*() {
    const { all, from, inside } = tools()
    expect(yield* why(from.list_nodes({}))).toBe("No game runs.")
    const session = yield* inside(Session.run(StreetGame))
    all.sources.register(session, "A")
    yield* session.tick()
    expect(yield* why(from.get_node({ node: "Nope" }))).toContain("list_nodes")
    expect(yield* why(from.get_node({ node: "Street", tick: 9 }))).toBe("Tick 9 is not kept. The ticks 1 to 1 are.")
    expect(yield* why(from.get_node({ node: "Street", path: ["nope"] }))).toContain("\"nope\" is missing")
    expect(yield* why(from.pause({}))).toContain("no clock to stop")
    expect(yield* why(from.wait({}))).toContain("Give one of")
    all.sources.register(yield* inside(Session.run(StreetGame)), "B")
    expect(yield* why(from.list_nodes({}))).toBe("Say which `game`: \"A\", \"B\".")
    expect(yield* why(from.list_nodes({ game: "C" }))).toBe("There is no game \"C\". There is \"A\", \"B\".")
  }))

  it.effect("reads the logs from the newest back, or on from an id", () => Effect.gen(function*() {
    const { all, from, inside } = tools()
    const session = yield* inside(Session.run(StreetGame))
    all.sources.register(session)
    for (let i = 0; i < 6; i++) yield* session.tick()
    const messages = Effect.map((answer: unknown) => (answer as { rows: readonly { message: readonly [string, number] }[] }).rows.map(({ message }) => message[1]))
    expect(yield* messages(from.read_logs({ limit: 2 }))).toEqual([5, 6])
    expect(yield* messages(from.read_logs({ level: "Warn" }))).toEqual([2, 4, 6])
    expect(yield* messages(from.read_logs({ text: "TOCK", from: 3, to: 5 }))).toEqual([4])
    expect(yield* messages(from.read_logs({ node: "Street" }))).toHaveLength(6)
    expect(yield* messages(from.read_logs({ node: "Lam" }))).toEqual([])
    const [first] = ((yield* from.read_logs({ limit: 500 })) as unknown as { rows: readonly { id: number }[] }).rows
    expect(yield* messages(from.read_logs({ after: first!.id, limit: 2 }))).toEqual([2, 3])
  }))

  it.live("reads a room, and what broke it after it is gone", () => Effect.gen(function*() {
    const { from, inside } = tools()
    yield* Effect.exit(Effect.scoped(Effect.gen(function*() {
      const it = yield* Room.open(ShortGame, { name: "lobby" })
      for (let i = 0; i < 3; i++) yield* it.advance
    })).pipe(inside))
    expect(yield* from.list_games({})).toMatchObject([{ game: "lobby", ended: { cause: expect.stringContaining("burnt out") } }])
    expect(yield* from.get_node({ node: "Short/First", tick: 1 })).toMatchObject({ tick: 1, type: "Lamp" })
    expect(yield* from.diff_nodes({ from: 1, to: 2 })).toMatchObject({ total: 1 })
    expect(yield* why(from.pause({}))).toContain("burnt out")
  }))

  it.effect("keeps the last three games that ended, and none whose name was taken", () => Effect.gen(function*() {
    const { all, from, inside } = tools()
    const run = (name: string) => Effect.map(inside(Session.run(StreetGame)), session => all.sources.register(session, name)(Exit.void))
    for (const name of ["A", "B", "C", "D", "C"]) yield* run(name)
    expect(((yield* from.list_games({})) as unknown as { game: string }[]).map(({ game }) => game)).toEqual(["B", "D", "C"])
  }))

  it.live("waits for a log, and gives up in time", () => Effect.gen(function*() {
    const { all, from, inside } = tools()
    const session = yield* inside(Session.run(StreetGame))
    all.sources.register(session)
    yield* session.tick()
    yield* session.tick()
    const found = yield* Effect.forkChild(from.wait({ log: { level: "Warn" } }))
    yield* Effect.sleep(30)
    yield* session.tick()
    yield* session.tick()
    expect(yield* Fiber.join(found)).toMatchObject({ met: true, found: { message: ["tock", 4], tick: 4 } })
    expect(yield* from.wait({ log: { level: "Warn" }, since: 0 })).toMatchObject({ met: true, found: { tick: 2 } })
    expect(yield* from.wait({ tick: 100, timeout: 30 })).toMatchObject({ met: false, tick: 4 })
  }))

  it.effect("reads the entities of a world", () => Effect.gen(function*() {
    const { all, from, inside } = tools()
    const session = yield* inside(Session.run(CouriersGame, { people: 1, props: { distance: 60 } }))
    all.sources.register(session)
    yield* session.tick({ "0": Input.raise(Input.neutral, new Dispatch({ parcel: "a", speed: 2 })) })
    const every = (yield* from.query_world({})) as unknown as { live: number; entities: { index: number; components: object }[] }
    expect(every.entities).toHaveLength(every.live)
    const named = Object.keys(every.entities[0]!.components)[0]!
    expect(yield* from.query_world({ with: [named], limit: 1 })).toMatchObject({ entities: [{ index: every.entities[0]!.index }] })
    expect(yield* from.query_world({ with: ["Nothing"] })).toMatchObject({ entities: [] })
    expect(yield* from.query_world({ after: every.entities.at(-1)!.index })).toMatchObject({ entities: [] })
  }))

  it.effect("gets a checkpoint that resumes at the tick it asked for", () => Effect.gen(function*() {
    const { all, from, inside } = tools()
    const session = yield* inside(Session.run(StreetGame))
    all.sources.register(session)
    for (let i = 0; i < 4; i++) yield* session.tick()
    const file = yield* from.file({ kind: "checkpoint", tick: 2 })
    const opened = yield* Inspect.open(session, file.text)
    expect(opened.first).toBe(2)
    expect(yield* why(from.file({ kind: "recording" }))).toContain("record: true")
  }))
})

describe("the JSON of an answer", () => {
  it("names what JSON has no word for, and runs no getter", () => {
    const loop: { self?: unknown } = {}
    loop.self = loop
    expect(plain({
      a: NaN, b: 1n, c: undefined, d: Redacted.make("secret"), e: new Map([["k", new Set([1])]]), f: new Float32Array([1, 2]),
      g: new Uint8Array(1000), h: () => 1, loop, get boom() { throw new Error("ran") }
    })).toEqual({
      a: "NaN", b: "1n", d: "<redacted>", e: { "~map": [["k", { "~set": [1] }]] }, f: [1, 2], g: "<Uint8Array of 1000>",
      h: "<function>", loop: { self: "<circular>" }
    })
  })

  it("is an outline when it is too long, and a path leads into it", () => {
    const long = { items: Array.from({ length: 5000 }, (_, n) => "item " + n), brief: 1 }
    expect(fit(long)).toMatchObject({ "~outline": { items: "<array of 5000>", brief: 1 } })
    expect(at(long, ["items", 7])).toEqual({ value: "item 7" })
    expect(at(long, ["items", "length"])).toEqual({ missing: "length" })
    const rows = room(long.items, true)
    expect(rows.at(-1)).toBe("item 4999")
    expect(JSON.stringify(rows).length).toBeLessThan(30_000)
  })

  it("tells where two values differ", () => {
    expect([...changes({ a: 1, b: [1, 2], c: 3 }, { a: 1, b: [1, 5, 6], d: null })]).toEqual([
      { path: ["b", 1], from: 2, to: 5 }, { path: ["b", 2], to: 6 }, { path: ["c"], from: 3 }, { path: ["d"], to: null }
    ])
  })
})
