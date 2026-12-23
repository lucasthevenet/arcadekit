/** Who is in a match: the shape of a member and of a roster, wherever one is read back from outside. */
import { Effect, Schema } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Player, Scene, Session } from "arcadekit"
import { Replay } from "arcadekit/replay"

const Seat = Scene.simulation({ name: "Seat", key: Player.Id, model: Schema.Struct({ since: Schema.Int }) })
const SeatLogic = Seat.logic({
  init: () => ({ since: 0 }),
  step: $ => $.model.since === 0 ? $.set({ since: $.tick }) : $
})
const Table = Scene.simulation({ name: "Table" })
const TableLogic = Table.logic({
  children: ({ players }) => ({ seats: players.map(key => Scene.child(SeatLogic, { key })) })
})

/** One member, a second who joins at tick 3, and the recording of it. */
const table = Effect.gen(function*() {
  const session = yield* Session.run(Session.local(TableLogic, { seats: 1 }), { record: true })
  yield* session.tick()
  yield* session.tick()
  session.seat(2)
  yield* session.tick()
  yield* session.tick()
  return session
})

describe("a member", () => {
  it("has a name of 1 to 256 characters that keeps its string form", () => {
    expect(() => Player.Id.make("")).toThrow()
    expect(() => Player.Id.make("x".repeat(257))).toThrow()
    const id = Schema.decodeUnknownSync(Player.Id)("alice")
    expect(Schema.encodeSync(Player.Id)(id)).toBe("alice")
  })

  it.effect("is in the roster from the tick it joins on, and its scene takes its first step on the next", () => Effect.gen(function*() {
    const session = yield* table
    expect(session.confirmed.roster).toEqual(["0", "1"])
    const since = session.confirmed.nodes.flatMap(({ path, model }) =>
      path.endsWith(":0") || path.endsWith(":1") ? [(model as { since: number }).since] : [])
    expect(since).toEqual([1, 4])
  }))
})

describe("a roster read back from outside", () => {
  it.effect("is refused in a checkpoint that seats a member twice", () => Effect.gen(function*() {
    const saved = JSON.parse((yield* table).checkpoint()) as { roster: string[] }
    const twice = JSON.stringify({ ...saved, roster: ["0", "0"] })
    expect(yield* Effect.flip(Session.run(Session.local(TableLogic, { resume: twice }))))
      .toBeInstanceOf(Session.InvalidCheckpoint)
  }))

  it.effect("is refused in a checkpoint whose members and scenes disagree", () => Effect.gen(function*() {
    const saved = JSON.parse((yield* table).checkpoint()) as { roster: string[] }
    const alone = JSON.stringify({ ...saved, roster: ["0"] })
    expect(yield* Effect.flip(Session.run(Session.local(TableLogic, { resume: alone }))))
      .toBeInstanceOf(Session.InvalidCheckpoint)
  }))

  it.effect("is refused in a recording that seats a member twice, or whose changes do not line up with its ticks", () => Effect.gen(function*() {
    const tape = JSON.parse(Replay.encode((yield* table).recording()!)) as { roster: { at: number; members: string[] }[] }
    expect(tape.roster).toEqual([{ at: 1, members: ["0"] }, { at: 3, members: ["0", "1"] }])
    const [first, second] = tape.roster as [typeof tape.roster[0], typeof tape.roster[0]]
    const damaged = {
      "a member twice": [first, { at: 3, members: ["0", "0"] }],
      "no opening roster": [{ ...first, at: 2 }, second],
      "two changes on one tick": [first, { ...second, at: 1 }],
      "a change past the end": [first, { ...second, at: 9 }],
      "no roster at all": []
    }
    for (const [why, roster] of Object.entries(damaged)) {
      const error = yield* Effect.flip(Replay.decode(JSON.stringify({ ...tape, roster })))
      expect(error, why).toBeInstanceOf(Replay.InvalidReplay)
    }
    expect((yield* Replay.decode(JSON.stringify(tape))).roster).toEqual(tape.roster)
  }))
})
