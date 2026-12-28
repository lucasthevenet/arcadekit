/**
 * What a tool reads through `arcadekit/inspect`, without a tool. The panel and the profiler that are built on it are
 * checked in `packages/devtools/test`.
 */
import { Effect } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Session } from "arcadekit"
import { Inspect } from "arcadekit/inspect"
import { Replay } from "arcadekit/replay"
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
    for (const text of ["", "null", "{}", JSON.stringify({ format: 7 })]) {
      expect((yield* Effect.flip(Inspect.open(game, text)))._tag).toBe("InvalidFile")
    }
  }))
})
