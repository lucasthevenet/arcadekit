/** Who is in a match: the shape of a member and of a roster, wherever one is read back from outside. */
import { Effect, Schema } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Node, Player, Seat, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Replay } from "arcadekit/replay"
import { Story } from "arcadekit/testing"
import { present } from "../src/internal/kernel/players.js"
import { many, shared } from "./hosting.ts"

/** Counts the ticks its player has been here. */
class Chair extends Node.Service<Chair>()("Chair", {
  make: Effect.fnUntraced(function*(_: { readonly player: Player.Id }) {
    const ticks = yield* Node.state(0)
    yield* Node.process(ticks.update(n => n + 1))
    return { ticks: ticks.get }
  })
}) {}
class Table extends Node.Service<Table>()("Table", {
  make: Effect.fnUntraced(function*() {
    const chairs = yield* Node.group("Chairs", Chair)
    yield* Node.connect(Player.joined, ({ id: player }) => chairs.spawn({ player }))
    yield* Node.connect(Player.left, ({ id: player }) => chairs.free(chair => chair.player === player))
    return { ticks: Effect.flatMap(chairs.all, all => Effect.forEach(all, chair => chair.ticks)), players: Effect.map(Player.all, all => all.map(({ id }) => id)) }
  })
}) {}
const Tables = Node.simulation(Table)

/** One member, a second who joins at tick 3, and the recording of it. */
const table = Effect.gen(function*() {
  const session = yield* Session.run(Tables, { record: true })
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

  it.effect("is in the roster from the tick it joins on, and its node processes from the next one on", () => Effect.gen(function*() {
    const session = yield* table
    expect(session.confirmed.roster).toEqual(["0", "1"])
    expect(session.read(table => table.players)).toEqual(["0", "1"])
    expect(session.read(table => table.ticks)).toEqual([3, 1])
  }))
})

describe("a roster read back from outside", () => {
  it.effect("is refused in a checkpoint that seats a member twice, or others than the game does", () => Effect.gen(function*() {
    const saved = JSON.parse((yield* table).checkpoint()) as { players: { id: string; slot: number; here: boolean }[] }
    const [first, second] = saved.players as [typeof saved.players[0], typeof saved.players[0]]
    expect([first, second]).toEqual([{ id: "0", slot: 0, here: true }, { id: "1", slot: 1, here: true }])
    for (const players of [
      [first, first], [first], [second, first], [first, { ...second, id: "0" }], [first, { ...second, slot: 0 }],
      [first, { ...second, slot: 2 }], [first, { ...second, here: false }]
    ]) {
      const resume = JSON.stringify({ ...saved, players })
      expect(yield* Effect.flip(Session.run(Tables, { resume }))).toBeInstanceOf(Session.InvalidCheckpoint)
    }
  }))

  it.effect("is refused in a recording that seats a member twice, or whose changes do not line up with its ticks", () => Effect.gen(function*() {
    const tape = JSON.parse(Replay.encode((yield* table).recording()!)) as Replay.Recording
    expect(tape.players).toEqual([{ at: 1, players: present(["0"]) }, { at: 3, players: present(["0", "1"]) }])
    const [first, second] = tape.players as readonly [typeof tape.players[0], typeof tape.players[0]]
    const damaged = {
      "a member twice": [first, { at: 3, players: present(["0", "0"]) }],
      "no opening roster": [{ ...first, at: 2 }, second],
      "two changes on one tick": [first, { ...second, at: 1 }],
      "a change past the end": [first, { ...second, at: 9 }],
      "no roster at all": []
    }
    for (const [why, players] of Object.entries(damaged)) {
      const error = yield* Effect.flip(Replay.decode(JSON.stringify({ ...tape, players })))
      expect(error, why).toBeInstanceOf(Replay.InvalidReplay)
    }
    expect((yield* Replay.decode(JSON.stringify(tape))).players).toEqual(tape.players)
  }))
})

describe("the controls of each member in one node", () => {
  const Pad = Input.actions("Bout", {
    Lean: Input.axis(),
    Guard: Input.button()
  })
  const PadKeys = Input.bind(Pad, { Lean: [Input.keys("KeyA", "KeyD")], Guard: [Input.key("KeyG")] })
  interface Hands {
    readonly player: Player.Id
    readonly Lean: number
    readonly Guard: boolean
  }
  /** Shows what every member holds, in slot order. */
  class Bout extends Node.Service<Bout>()("Bout", {
    make: Effect.fnUntraced(function*() {
      const hands = yield* Node.state<readonly Hands[]>([])
      yield* Node.process(Effect.gen(function*() {
        yield* hands.set(yield* Effect.forEach(yield* Player.all, ({ id: player }) =>
          Effect.map(Player.of(player).read(Pad), input => ({ player, ...input }))))
      }))
      return { hands: hands.get }
    })
  }) {}
  const Bouts = Node.simulation(Bout, { input: [Pad] })
  const [ann, bob, cat] = ["0", "1", "2"].map(id => Player.Id.make(id)) as [Player.Id, Player.Id, Player.Id]
  const idle = { Lean: 0, Guard: false }

  it.effect("are read side by side, each with its own values", () => Effect.gen(function*() {
    const story = yield* Story.simulate(Bouts)
    story.hold(ann, Pad.Lean, 0.5)
    story.hold(ann, Pad.Guard, true)
    story.hold(bob, Pad.Lean, -1)
    story.tick()
    expect(story.read(bout => bout.hands))
      .toEqual([{ player: ann, Lean: 0.5, Guard: true }, { player: bob, Lean: -1, Guard: false }])
  }))

  it.effect("follow the roster in slot order, with neutral values for a member who sends nothing", () => Effect.gen(function*() {
    const story = yield* Story.simulate(Bouts)
    story.hold(ann, Pad.Lean, 1)
    story.tick()
    expect(story.read(bout => bout.hands)).toEqual([{ player: ann, Lean: 1, Guard: false }, { player: bob, ...idle }])

    story.roster([ann, bob, cat])
    story.hold(cat, Pad.Guard, true)
    story.tick()
    expect(story.read(bout => bout.hands)).toEqual([
      { player: ann, Lean: 1, Guard: false }, { player: bob, ...idle }, { player: cat, Lean: 0, Guard: true }
    ])

    story.roster([bob, cat])
    story.tick()
    expect(story.read(bout => bout.hands)).toEqual([{ player: bob, ...idle }, { player: cat, Lean: 0, Guard: true }])
  }))

  it.effect("are neutral for the member another node captures them from", () => Effect.gen(function*() {
    class Menu extends Node.Service<Menu>()("Menu", { make: () => Player.of(bob).capture([Pad.Guard]) }) {}
    class Ring extends Node.Service<Ring>()("Ring", {
      make: () => Effect.andThen(Menu.add("Menu"), Bout.add("Bout"))
    }) {}
    const story = yield* Story.simulate(Node.simulation(Ring, { input: [Pad] }))
    for (const player of [ann, bob]) {
      story.hold(player, Pad.Lean, 1)
      story.hold(player, Pad.Guard, true)
    }
    story.tick()
    expect(story.read(bout => bout.hands))
      .toEqual([{ player: ann, Lean: 1, Guard: true }, { player: bob, Lean: 1, Guard: false }])
  }))

  it.effect("are read again from the frame that corrects a prediction", () => Effect.gen(function*() {
    const lean = (value: number): Input.Frame => ({ actions: { [Pad.Lean.id]: value }, groups: [] })
    const session = yield* shared(many(Bouts, { room: "bout", seats: 2 }))
    const leaning = () => session.read(bout => bout.hands).map(hand => hand.Lean)
    session.line.submit(1, bob, lean(1))
    session.line.advance()
    expect(leaning()).toEqual([0, 1])

    session.line.enroll(1, present([ann, bob]))
    session.line.submit(1, ann, lean(-1))
    session.line.submit(1, bob, lean(1))
    yield* session.confirm(1)
    expect(leaning()).toEqual([-1, 1])
    expect(session.progress()).toMatchObject({ rollbacks: 1, mispredicted: 1 })
  }))

  it.effect("are those of each seat of the machine on a page", () => Effect.gen(function*() {
    class Desk extends Node.Service<Desk>()("Desk", {
      make: Effect.gen(function*() {
        const hands = yield* Node.state<readonly unknown[]>([])
        yield* Node.process(Effect.gen(function*() {
          yield* hands.set(yield* Effect.forEach(yield* Seat.all, seat => Seat.of(seat).read(Pad)))
        }))
        return { hands: hands.get }
      })
    }) {}
    const story = yield* Story.run(Browser.node(Desk, h => h.p.children("desk"))).pipe(Effect.provide(Input.layerSeats([{ controls: [PadKeys] }, { controls: [PadKeys] }])))
    yield* story.hold(0, Pad.Lean, -1)
    yield* story.hold(1, Pad.Guard, true)
    yield* story.tick()
    expect(yield* story.read(desk => desk.hands)).toEqual([{ Lean: -1, Guard: false }, { Lean: 0, Guard: true }])
  }))
})
