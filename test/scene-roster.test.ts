/** Who is in a match: the shape of a member and of a roster, wherever one is read back from outside. */
import { Effect, Schema } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Player, Scene, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Replay } from "arcadekit/replay"
import { Story } from "arcadekit/testing"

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

describe("the controls of each member in one scene", () => {
  const Pad = Input.actions("Bout", {
    Lean: Input.axis([Input.keys("KeyA", "KeyD")]),
    Guard: Input.button([Input.key("KeyG")]),
    Taunt: Input.choice({ line: Schema.String })
  })
  const Hands = Schema.Struct({
    seats: Schema.Array(Schema.Struct({
      slot: Schema.Int, player: Player.Id, input: Schema.Struct({ Lean: Schema.Finite, Guard: Schema.Boolean })
    }))
  })
  const Bout = Scene.simulation({ name: "Bout", input: Pad, model: Hands })
  const BoutLogic = Bout.logic({ init: () => ({ seats: [] }), step: $ => $.set({ seats: $.seats }) })
  const [ann, bob, cat] = ["0", "1", "2"].map(id => Player.Id.make(id)) as [Player.Id, Player.Id, Player.Id]
  const idle = { Lean: 0, Guard: false }

  it.effect("reach one step side by side, each with its own values", () => Effect.gen(function*() {
    const story = yield* Story.simulate(BoutLogic)
    story.hold(ann, Pad.Lean, 0.5)
    story.hold(ann, Pad.Guard, true)
    story.hold(bob, Pad.Lean, -1)
    story.tick()
    expect(story.model(Bout)?.seats).toEqual([
      { slot: 0, player: ann, input: { Lean: 0.5, Guard: true } },
      { slot: 1, player: bob, input: { Lean: -1, Guard: false } }
    ])
    expect(story.input(Bout)).toEqual({ Lean: -1, Guard: true })
  }))

  it.effect("follow the roster in slot order, with neutral values for a member who sends nothing", () => Effect.gen(function*() {
    const story = yield* Story.simulate(BoutLogic)
    story.hold(ann, Pad.Lean, 1)
    story.tick()
    expect(story.model(Bout)?.seats).toEqual([
      { slot: 0, player: ann, input: { Lean: 1, Guard: false } }, { slot: 1, player: bob, input: idle }
    ])

    story.roster([ann, bob, cat])
    story.hold(cat, Pad.Guard, true)
    story.tick()
    expect(story.model(Bout)?.seats).toEqual([
      { slot: 0, player: ann, input: { Lean: 1, Guard: false } }, { slot: 1, player: bob, input: idle },
      { slot: 2, player: cat, input: { Lean: 0, Guard: true } }
    ])

    story.roster([bob, cat])
    story.tick()
    expect(story.model(Bout)?.seats).toEqual([
      { slot: 0, player: bob, input: idle }, { slot: 1, player: cat, input: { Lean: 0, Guard: true } }
    ])
  }))

  it.effect("are neutral for the member another scene captures them from", () => Effect.gen(function*() {
    const Menu = Scene.simulation({ name: "Menu", key: Player.Id, captures: [Pad.Guard] })
    const Ring = Scene.simulation({ name: "Ring" })
    const RingLogic = Ring.logic({
      children: () => ({ bout: Scene.child(BoutLogic), menu: Scene.child(Menu.logic({}), { key: bob }) })
    })
    const story = yield* Story.simulate(RingLogic)
    for (const player of [ann, bob]) {
      story.hold(player, Pad.Lean, 1)
      story.hold(player, Pad.Guard, true)
    }
    story.tick()
    expect(story.model(Bout)?.seats.map(seat => seat.input)).toEqual([
      { Lean: 1, Guard: true }, { Lean: 1, Guard: false }
    ])
  }))

  it.effect("are read again from the frame that corrects a prediction", () => Effect.gen(function*() {
    const lean = (value: number): Input.Frame => ({ actions: { [Pad.Lean.id]: value }, groups: [], messages: [] })
    const session = yield* Session.run(Session.online(BoutLogic, { room: "bout", seats: 2 }), {
      role: "client", authority: ann
    })
    session.line.submit(1, bob, lean(1))
    session.line.advance()
    expect(session.model(Bout)?.seats.map(seat => seat.input.Lean)).toEqual([0, 1])

    session.line.enroll(1, [ann, bob])
    session.line.submit(1, ann, lean(-1))
    session.line.submit(1, bob, lean(1))
    yield* session.confirm(1)
    expect(session.model(Bout)?.seats.map(seat => seat.input.Lean)).toEqual([-1, 1])
    expect(session.progress()).toMatchObject({ rollbacks: 1, mispredicted: 1 })
  }))

  it.effect("are those of each seat of the machine in a local scene", () => Effect.gen(function*() {
    const Select = Scene.local({ name: "Select", input: Pad, model: Hands })
    const SelectLogic = Select.logic({ init: () => ({ seats: [] }), step: $ => $.set({ seats: $.seats }) })
    const story = yield* Story.run(Browser.scene(SelectLogic).make({ view: h => h.p.children("select") }), {
      actions: [Pad], seats: 2
    })
    yield* story.hold(0, Pad.Lean, -1)
    yield* story.hold(1, Pad.Guard, true)
    yield* story.tick()
    expect((yield* story.model(Select))?.seats).toEqual([
      { slot: 0, player: ann, input: { Lean: -1, Guard: false } },
      { slot: 1, player: bob, input: { Lean: 0, Guard: true } }
    ])
  }))
})
