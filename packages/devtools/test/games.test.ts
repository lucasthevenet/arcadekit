/**
 * What the tools keep of every running game: the names, the logs and the tick they look at. No panel is needed for any
 * of it. What the panel shows of it is checked in `packages/devtools/test/browser/inspect.test.ts`.
 */
import { Effect, Exit, Redacted } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Node, Session } from "arcadekit"
import { Inspect } from "arcadekit/inspect"
import { Room } from "arcadekit/server"
import { CouriersGame } from "../../arcadekit/test/fixtures/couriers/couriers.ts"
import { present } from "../../arcadekit/src/internal/kernel/players.js"
import { overheard } from "../../arcadekit/dist/internal/sources.js"
import { many, shared } from "../../arcadekit/test/hosting.ts"
import { type Game, games } from "../dist/games.js"

/** Says when it is made, and which tick it runs. */
class Lamp extends Node.Service<Lamp>()("Lamp", {
  make: () => Effect.gen(function*() {
    const age = yield* Node.state(0)
    yield* Effect.log("lit")
    yield* Node.process(Effect.gen(function*() {
      yield* age.update(n => n + 1)
      yield* Effect.log("tick", yield* age.get)
    }))
  })
}) {}
class Street extends Node.Service<Street>()("Street", { make: () => Lamp.add("First") }) {}
const StreetGame = Node.simulation(Street, { players: 2 })

const tools = (options: Parameters<typeof games>[0] = {}) => {
  const left: string[] = []
  const all = games(options, { came() {}, left: (game, rest) => left.push(game.name + " > " + rest.map(it => it.name).join()) })
  const inside = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.provideService(effect, Inspect.Sources, all.sources)
  return { all, inside, left }
}
const kept = (game: Game | undefined) => {
  if (game === undefined || "broken" in game.kept) throw new Error("Expected a game that is tracked")
  return game.kept
}
const only = (all: ReturnType<typeof games>) => kept([...all.all][0])

describe("the logs of the games", () => {
  it.effect("are those of every node, with the game, the node and the tick", () => Effect.gen(function*() {
    const { all, inside } = tools()
    const session = yield* inside(Session.run(StreetGame))
    // It was made before anyone knew of the game.
    expect(all.logs()).toMatchObject([{ message: "lit", game: undefined }])
    all.sources.register(session, "Main")
    yield* session.tick()
    yield* session.tick()
    const node = { path: "Street/First", type: "Lamp" }
    expect(all.logs()).toMatchObject([
      { message: "lit", level: "Info", game: "Main", at: "", tick: 0, node },
      { message: ["tick", 1], game: "Main", tick: 1, node },
      { message: ["tick", 2], game: "Main", tick: 2, node }
    ])
    const [first] = all.logs()
    expect(Inspect.nodes(session.state.game).find(({ id }) => id === first!.node!.id)?.path).toBe(first!.node!.path)
    // The clock of a test stands at zero, and so does that of a match. An entry has the time on the wall.
    expect(Math.abs(first!.time - Date.now())).toBeLessThan(60_000)
  }))

  it.effect("have each tick once when a rollback runs it again", () => Effect.gen(function*() {
    const { all, inside } = tools()
    const game = yield* inside(overheard(shared(many(StreetGame, { room: "street", seats: 2 }))))
    all.sources.register(game)
    const { line } = game
    for (let at = 1; at <= 4; at++) line.advance()
    const before = all.logs()
    expect(before.map(({ tick }) => tick)).toEqual([0, 1, 2, 3, 4])
    // Player 1 leaves on tick 2, which this machine did not know of when it ran the tick.
    for (let at = 1; at <= 4; at++) {
      line.enroll(at, present(at === 1 ? ["0", "1"] : ["0"]))
      line.submit(at, "0", Input.neutral)
      if (at === 1) line.submit(at, "1", Input.neutral)
    }
    yield* game.confirm(4)
    expect(game.progress().rollbacks).toBeGreaterThan(0)
    const after = all.logs()
    expect(after.map(({ message, tick }) => [tick, message])).toEqual(before.map(({ message, tick }) => [tick, message]))
    expect(after.at(-1)!.id).toBeGreaterThan(before.at(-1)!.id)
  }))

  it.effect("do not repeat what a node said when a tool reads a tick of the past", () => Effect.gen(function*() {
    const { all, inside } = tools()
    const session = yield* inside(Session.run(StreetGame))
    all.sources.register(session)
    const { state } = session
    yield* session.tick()
    const before = all.logs()
    expect(Inspect.nodes(state.game)).toHaveLength(2)
    expect(all.logs()).toEqual(before)
  }))

  it.effect("have the failure, the annotations and no secret", () => Effect.gen(function*() {
    class Door extends Node.Service<Door>()("Door", {
      make: () => Effect.logError("stuck", Redacted.make("code"), new Error("jammed")).pipe(Effect.annotateLogs("floor", 3))
    }) {}
    const { all, inside } = tools()
    yield* inside(Session.run(Node.simulation(Door)))
    const [entry] = all.logs()
    expect(entry).toMatchObject({ level: "Error", annotations: { floor: 3 } })
    expect(JSON.stringify(entry)).toContain("stuck")
    expect(JSON.stringify(entry)).not.toContain("code")
  }))

  it.effect("stay when the game is over, and go with the window of the game when it is cleared", () => Effect.gen(function*() {
    const { all, inside, left } = tools()
    const first = yield* inside(Session.run(StreetGame)), second = yield* inside(Session.run(StreetGame))
    const leave = all.sources.register(first, "A")
    all.sources.register(second, "A")
    yield* first.tick()
    yield* second.tick()
    leave(Exit.void)
    expect(left).toEqual(["A > A 2"])
    const names = () => all.logs().map(({ game }) => game)
    expect(names()).toEqual(["A", "A 2", "A", "A 2"])
    only(all).clear()
    expect(names()).toEqual(["A", "A"])
    expect(only(all).logs()).toEqual([])
    yield* second.tick()
    expect(only(all).logs()).toMatchObject([{ game: "A 2", tick: 2 }])
  }))

  it.effect("keep the newest thousand", () => Effect.gen(function*() {
    const { all, inside } = tools()
    const session = yield* inside(Session.run(StreetGame))
    all.sources.register(session)
    for (let i = 0; i < 1005; i++) yield* session.tick()
    expect(all.logs()).toHaveLength(1000)
    expect(all.logs()[0]).toMatchObject({ tick: 6 })
  }))

  it.effect("have a room under its name", () => Effect.gen(function*() {
    const { all, inside } = tools()
    yield* Effect.scoped(Effect.gen(function*() {
      const room = yield* Room.open(Node.simulation(Street, { rate: 30 }), { name: "lobby" })
      yield* room.advance
      expect([...all.all].map(({ name }) => name)).toEqual(["lobby"])
      expect(all.logs().map(({ game, message }) => [game, message])).toEqual([["lobby", "lit"], ["lobby", ["tick", 1]]])
      // It runs 30 ticks a second, so a tick has twice the time that one of a page has.
      expect(only(all).tracked.report().summary.budgetMs).toBeCloseTo(1000 / 30)
    })).pipe(inside)
    expect(all.all.size).toBe(0)
  }))

  it.live("have why a match ended, which no node said", () => Effect.gen(function*() {
    class Fuse extends Node.Service<Fuse>()("Fuse", { make: () => Node.process(Effect.die(new Error("blown"))) }) {}
    const { all, inside } = tools()
    yield* Effect.scoped(Effect.gen(function*() {
      const room = yield* Room.open(Node.simulation(Fuse), { name: "cellar" })
      yield* Effect.exit(Room.pace(room))
    })).pipe(inside)
    expect(all.logs()).toMatchObject([{ level: "Error", game: undefined, node: undefined }])
    expect(JSON.stringify(all.logs())).toContain("blown")
  }))
})

describe("the cursor of a game", () => {
  it.effect("holds a bare session on a tick while the session runs on", () => Effect.gen(function*() {
    const { all } = tools({ maxTicks: 3 })
    const session = yield* Session.run(CouriersGame, { people: 1, props: { distance: 60 } })
    all.sources.register(session)
    const { cursor } = only(all)
    for (let i = 0; i < 3; i++) yield* session.tick()
    expect(cursor).toMatchObject({ held: undefined, paused: false })
    cursor.step("panel", -1)
    expect(cursor).toMatchObject({ held: 2, paused: true })
    expect(cursor.hold("panel", 9)).toBe(false)
    expect(cursor.held).toBe(2)
    // The window leaves tick 2 behind, and the oldest one it has takes over.
    for (let i = 0; i < 2; i++) yield* session.tick()
    expect(cursor.held).toBe(3)
    cursor.release()
    expect(cursor).toMatchObject({ held: undefined, paused: false })
  }))
})
