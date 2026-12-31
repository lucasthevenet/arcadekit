/**
 * What a tool reads through `arcadekit/inspect`, without a tool. The panel and the profiler that are built on it are
 * checked in `packages/devtools/test`.
 */
import { Cause, Effect, Exit, Logger } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Node, Session } from "arcadekit"
import { Inspect } from "arcadekit/inspect"
import { Replay } from "arcadekit/replay"
import { Room } from "arcadekit/server"
import { CouriersGame, Dispatch } from "./fixtures/couriers/couriers.ts"

/** A session with one courier under way, and its commit before that courier was sent. */
const sent = Effect.gen(function*() {
  const game = yield* Session.run(CouriersGame, { people: 1, seed: 7, props: { distance: 60 }, record: true })
  yield* game.tick()
  const before = game.state
  yield* game.tick({ "0": Input.raise(Input.neutral, new Dispatch({ parcel: "a", speed: 2 })) })
  for (let i = 0; i < 4; i++) yield* game.tick()
  return { game, before }
})

const entities = (state: Session.State) =>
  Inspect.nodes(state.game).flatMap(({ world }) => world ? [Inspect.world(world)?.size] : [])

describe("Inspect", () => {
  it.effect("reads a commit of the past and leaves the game where it is", () => Effect.gen(function*() {
    const { before, game } = yield* sent
    const { tick } = game.state
    expect(entities(before)).toEqual([0])
    expect(entities(game.state)).toEqual([1])
    expect(Inspect.metrics(before.game).entities).toBe(0)
    expect(Inspect.metrics(game.state.game).entities).toBe(1)
    expect(game.state.tick).toBe(tick)
  }))

  it.effect("opens the checkpoint of an earlier commit", () => Effect.gen(function*() {
    const { before, game } = yield* sent
    const text = Inspect.save(game, before)
    const opened = yield* Inspect.open(game, text)
    expect(opened).toMatchObject({ _tag: "Checkpoint", first: before.tick, last: before.tick })
    expect(Inspect.save(game, yield* opened.state(before.tick))).toBe(text)
  }))

  it.effect("computes every tick of a recording again, in any order", () => Effect.gen(function*() {
    const { before, game } = yield* sent
    const opened = yield* Inspect.open(game, Replay.encode(game.recording()!))
    expect(opened).toMatchObject({ _tag: "Recording", first: 0, last: game.state.tick })
    expect(Inspect.save(game, yield* opened.state(opened.last))).toBe(game.checkpoint())
    expect(Inspect.save(game, yield* opened.state(before.tick))).toBe(Inspect.save(game, before))
    const failed = yield* Effect.flip(opened.state(opened.last + 1))
    expect(failed.message).toBe("Cannot replay tick " + (opened.last + 1))
  }))

  it.effect("fails with one error for a text that is neither", () => Effect.gen(function*() {
    const { game } = yield* sent
    for (const text of ["", "null", "{}", JSON.stringify({ format: 10 })]) {
      expect((yield* Effect.flip(Inspect.open(game, text)))._tag).toBe("InvalidFile")
    }
  }))
})

describe("Sources", () => {
  /** Says when it is made, and each tick. */
  class Bell extends Node.Service<Bell>()("Bell", {
    make: () => Effect.andThen(Effect.log("hung"), Node.process(Effect.log("rung")))
  }) {}
  class Tower extends Node.Service<Tower>()("Tower", { make: () => Bell.add("Top") }) {}
  const TowerGame = Node.simulation(Tower)

  /** A tool that writes down which games there are and what they log. */
  const listening = () => {
    const names: (string | undefined)[] = [], heard: { readonly message: unknown; readonly from: Inspect.Origin | undefined }[] = []
    const sources: Inspect.Sources = {
      register(_, name) {
        names.push(name)
        return () => names.push(name + " left")
      },
      logger: Logger.make(({ fiber, message }) => {
        heard.push({ message, from: Inspect.originOf(fiber.context) })
      })
    }
    return { names, heard, inside: Effect.provideService(Inspect.Sources, sources) }
  }

  it.effect("hear which node logs, and in which session", () => Effect.gen(function*() {
    const { heard, inside } = listening()
    const session = yield* Session.run(TowerGame).pipe(inside)
    yield* session.tick()
    const home = Inspect.homeOf(session), node = Inspect.nodes(session.state.game)[1]!
    const from = { home, id: node.id, path: "Tower/Top", type: "Bell", again: false }
    expect(node.path).toBe(from.path)
    expect(heard).toEqual([
      { message: ["hung"], from: { ...from, tick: 0 } }, { message: ["rung"], from: { ...from, tick: 1 } }
    ])
  }))

  it.effect("can tell a node that is only made again from one that is new", () => Effect.gen(function*() {
    const { heard, inside } = listening()
    const session = yield* Session.run(TowerGame).pipe(inside)
    const { state } = session
    yield* session.tick()
    heard.length = 0
    expect(Inspect.nodes(state.game)).toHaveLength(2)
    expect(heard).toMatchObject([{ message: ["hung"], from: { again: true } }])
  }))

  it.effect("hear nothing of a file that is read", () => Effect.gen(function*() {
    const { heard, inside } = listening()
    const session = yield* Session.run(TowerGame, { record: true }).pipe(inside)
    yield* session.tick()
    heard.length = 0
    for (const text of [session.checkpoint(), Replay.encode(session.recording()!)]) {
      const opened = yield* Inspect.open(session, text)
      expect(Inspect.nodes((yield* opened.state(opened.last)).game)).toHaveLength(2)
    }
    expect(heard).toEqual([])
  }))

  it.effect("leave the loggers of the program as they are", () => Effect.gen(function*() {
    const { heard, inside } = listening(), own: unknown[] = []
    yield* Session.run(TowerGame).pipe(
      inside, Effect.provide(Logger.layer([Logger.make(({ message }) => { own.push(message) })]))
    )
    expect(own).toEqual([["hung"]])
    expect(heard).toHaveLength(1)
  }))

  it.effect("that are installed get the games that are provided with none, and how each ended", () => Effect.gen(function*() {
    const { heard, inside, names } = listening(), left: unknown[] = []
    const leave = Inspect.install({
      register: (_, name) => exit => left.push([name, Exit.isSuccess(exit) || Cause.pretty(exit.cause)]),
      logger: Logger.make(({ message }) => { left.push(message) })
    })
    yield* Effect.scoped(Room.open(TowerGame, { name: "quiet" }))
    yield* Effect.exit(Effect.scoped(Effect.andThen(Room.open(TowerGame, { name: "loud" }), Effect.die(new Error("cracked")))))
    expect(left).toEqual([["hung"], ["quiet", true], ["hung"], ["loud", expect.stringContaining("cracked")]])
    yield* Effect.scoped(Room.open(TowerGame, { name: "own" })).pipe(inside)
    expect(names).toEqual(["own", "own left"])
    expect(heard).toHaveLength(1)
    leave()
    yield* Effect.scoped(Room.open(TowerGame, { name: "late" }))
    expect(left).toHaveLength(4)
  }))

  it.effect("have a room by its name for as long as it is open", () => Effect.gen(function*() {
    const { heard, inside, names } = listening()
    yield* Effect.scoped(Effect.gen(function*() {
      yield* Room.open(TowerGame, { name: "north" })
      expect(names).toEqual(["north"])
    })).pipe(inside)
    expect(names).toEqual(["north", "north left"])
    expect(heard).toMatchObject([{ message: ["hung"] }])
  }))

  it.effect("read how fast a session runs", () => Effect.gen(function*() {
    for (const rate of [30, 49, 60, 128]) {
      expect(Inspect.hz(yield* Session.run(Node.simulation(Tower, { rate })))).toBe(rate)
    }
  }))
})
