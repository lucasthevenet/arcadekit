/**
 * Sessions, the rollback timeline and recordings.
 *
 * `node-kernel.test.ts` already drives the timeline through `peer`. These checks are about what sits around it: the
 * session values, the confirm path for policies, and a recording that replays without the policy.
 */
import { Effect, Schema } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Message, Node, Player, Policy, Session } from "arcadekit"
import { Replay } from "arcadekit/replay"
import { RaceGame, Sail } from "./fixtures/harbor/index.ts"

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runSync(effect as Effect.Effect<A, never>)

// A choice whose data has a schema of its own: it travels as JSON and must arrive as the class it was.
class Crate extends Schema.Class<Crate>("Crate")({ id: Schema.String, weight: Schema.Int }) {
  get heavy() {
    return this.weight > 3
  }
}
const Dock = Input.actions("Dock", { Stow: Input.choice({ crates: Schema.Array(Crate) }) })
class Hold extends Node.Service<Hold>()("Hold", {
  make: Effect.fnUntraced(function*() {
    const weight = yield* Node.state(0), heavy = yield* Node.state(0)
    yield* Node.connect(Node.pressed(Dock.Stow), ({ data: { crates } }) => Effect.all([
      weight.update(weight => weight + crates.reduce((total, crate) => total + crate.weight, 0)),
      heavy.update(count => count + crates.filter(crate => crate.heavy).length)
    ]))
    return { cargo: Effect.all({ weight: weight.get, heavy: heavy.get }) }
  })
}) {}
const Holds = Node.simulation(Hold, { input: [Dock] })

const sail = (session: Session.Running, ticks: number) => {
  for (let i = 0; i < ticks; i++) run(session.tick())
}
const race = (options: { readonly seats: number; readonly seed?: number; readonly frozen?: boolean }) =>
  Session.local(RaceGame, { ...options, props: { laps: 1 } })

describe("sessions", () => {
  it.effect("runs a local session headless and records every confirmed tick", () => Effect.gen(function*() {
    const game = yield* Session.run(race({ seats: 2, seed: 7 }), { record: true })
    expect(game.plan).toMatchObject({ mode: "local", seats: 2, seed: 7, frozen: false })
    sail(game, 200)

    // A local session confirms every tick at once, so nothing is ever predicted.
    expect(game.progress()).toMatchObject({ confirmed: 200, predicted: 200, rollbacks: 0, mispredicted: 0 })
    expect(game.state.roster).toEqual(["0", "1"])
    expect(game.read(race => race.fleet).map(boat => boat.player)).toEqual(["0", "1"])
    // The countdown is over, and the boats may sail.
    expect(game.read(race => race.phase)).toBe("Racing")
    const tape = game.recording()!
    expect(tape.format).toBe(11)
    expect(tape.ticks).toHaveLength(200)
    expect(tape.roster).toEqual([{ at: 1, members: ["0", "1"] }])
  }))

  it.effect("gives the root its props in the session and in its replay", () => Effect.gen(function*() {
    class Drift extends Node.Service<Drift>()("Drift", {
      make: Effect.fnUntraced(function*({ speed }: { readonly speed: number }) {
        const x = yield* Node.state(0)
        yield* Node.process(x.update(x => x + speed))
        return { x: x.get }
      })
    }) {}
    const Drifts = Node.simulation(Drift)
    const game = yield* Session.run(Session.local(Drifts, { props: { speed: 3 } }), { record: true })
    sail(game, 10)
    expect(game.confirmed.game.read(drift => drift.x)).toBe(30)
    // The recording carries the props, so a replay needs nothing but the game.
    const again = yield* Replay.run(Drifts, yield* Replay.decode(Replay.encode(game.recording()!)))
    expect(again.checkpoint).toEqual(game.checkpoint())
  }))

  it.effect("replays a recording with props that JSON cannot hold as they are", () => Effect.gen(function*() {
    class Vault extends Node.Service<Vault>()("Vault", {
      props: Schema.Struct({ rate: Schema.BigInt, space: Schema.Number }),
      make: Effect.fnUntraced(function*({ rate, space }) {
        const coins = yield* Node.state("0"), full = yield* Node.state(false)
        yield* Node.process(Effect.gen(function*() {
          const now = BigInt(yield* coins.get) + rate
          yield* coins.set(String(now))
          yield* full.set(Number(now) >= space)
        }))
        return { held: Effect.all({ coins: coins.get, full: full.get }) }
      })
    }) {}
    const Vaults = Node.simulation(Vault)
    const game = yield* Session.run(Session.local(Vaults, { props: { rate: 3n, space: Infinity } }), { record: true })
    sail(game, 10)
    const tape = game.recording()!
    expect(tape.props).toEqual({ rate: "3", space: "Infinity" })
    // It replays as the session hands it out, and after a trip through a file.
    for (const read of [tape, yield* Replay.decode(Replay.encode(tape))]) {
      const again = yield* Replay.verify(Vaults, read)
      expect(again.checkpoint).toEqual(game.checkpoint())
      expect(again.read(vault => vault.held)).toEqual({ coins: "30", full: false })
    }

    // Props that do not fit the game are a fault of the recording. Those of another game are not looked at.
    const damaged = yield* Effect.flip(Replay.run(Vaults, { ...tape, props: { rate: "many", space: 1 } }))
    expect(damaged).toBeInstanceOf(Replay.InvalidReplay)
    const foreign = yield* Effect.flip(Replay.run(Vaults, { ...tape, game: "Bank", props: {} }))
    expect(String((foreign as Replay.InvalidReplay).cause)).toContain("Expected Bank, found Vault")
  }))

  it.effect("replays a recording of state that JSON cannot hold as it is, from any anchor", () => Effect.gen(function*() {
    class Purse extends Node.Service<Purse>()("Purse", {
      make: Effect.fnUntraced(function*() {
        const coins = yield* Node.state(0n, { schema: Schema.BigInt })
        const space = yield* Node.state(Infinity, { schema: Schema.Number })
        yield* Node.process(coins.update(coins => coins + 2n))
        return { held: Effect.all({ coins: coins.get, space: space.get }) }
      })
    }) {}
    const Purses = Node.simulation(Purse)
    const game = yield* Session.run(Session.local(Purses), { record: true, checkpointInterval: 4 })
    sail(game, 10)
    const tape = yield* Replay.decode(Replay.encode(game.recording()!))
    expect((yield* Replay.verify(Purses, tape)).checkpoint).toEqual(game.checkpoint())
    expect((yield* Replay.run(Purses, tape, { at: 9, seek: true })).read(purse => purse.held))
      .toEqual({ coins: 18n, space: Infinity })
  }))

  it.effect("a frozen local session does not advance", () => Effect.gen(function*() {
    const game = yield* Session.run(race({ seats: 1, frozen: true }))
    sail(game, 5)
    expect(game.state.tick).toBe(0)
  }))

  it.effect("raising the seat count admits a player and lowering it lets one leave", () => Effect.gen(function*() {
    const game = yield* Session.run(race({ seats: 1 }))
    const fleet = () => game.read(race => race.fleet).map(boat => boat.player)
    sail(game, 2)
    expect(fleet()).toEqual(["0"])
    game.seat(2)
    yield* game.tick()
    expect(fleet()).toEqual(["0", "1"])
    game.seat(1)
    yield* game.tick()
    expect(fleet()).toEqual(["0"])
  }))

  it.effect("only a local session owns its clock and its seats", () => Effect.gen(function*() {
    const online = yield* Session.run(Session.online(RaceGame, { room: "harbor", seats: 2, props: { laps: 1 } }))
    expect(online.plan).toMatchObject({ mode: "online", room: "harbor", frozen: false })
    expect(() => online.seat(3)).toThrow(/local session/)
  }))

  it.effect("replays a recording and a serialized checkpoint back to the same commit", () => Effect.gen(function*() {
    const game = yield* Session.run(race({ seats: 2, seed: 7 }), { record: true, checkpointInterval: 20 })
    sail(game, 120)
    const tape = yield* Replay.decode(Replay.encode(game.recording()!))

    const whole = yield* Replay.run(RaceGame, tape)
    expect(whole.checkpoint).toEqual(game.checkpoint())
    expect(whole.diverged).toEqual([])

    // The same tick reached from the newest anchor at or before it, without re-running everything in front.
    const sought = yield* Replay.run(RaceGame, tape, { at: 95, seek: true })
    const straight = yield* Replay.run(RaceGame, tape, { at: 95 })
    expect(sought.checkpoint).toEqual(straight.checkpoint)
    expect(sought.hash).toEqual(straight.hash)
  }))

  it.effect("carries a choice whose data has a schema of its own through a recording", () => Effect.gen(function*() {
    const game = yield* Session.run(Session.local(Holds, { seats: 1 }), { record: true })
    const crates = [new Crate({ id: "a", weight: 3 }), new Crate({ id: "b", weight: 4 })]
    game.press("0", Dock.Stow({ crates }))
    sail(game, 2)
    expect(game.read(hold => hold.cargo)).toEqual({ weight: 7, heavy: 1 })

    // The data left as JSON in the tape, so a replay only reaches the same commit if the kernel reads it back.
    const tape = yield* Replay.decode(Replay.encode(game.recording()!))
    const again = yield* Replay.run(Holds, tape)
    expect(again.checkpoint).toEqual(game.checkpoint())
    expect(again.diverged).toEqual([])
  }))

  it.effect("records which axis a wheel turned beside how far", () => Effect.gen(function*() {
    const game = yield* Session.run(race({ seats: 1 }), { record: true })
    const turn: Input.Frame = { ...Input.neutral, actions: { [Sail.Steer.id]: 0.5 }, turned: { [Sail.Steer.id]: 0 } }
    yield* game.tick({ "0": turn })
    const tape = yield* Replay.decode(Replay.encode(game.recording()!))
    expect(tape.ticks[0]!.frames["0"]).toEqual(turn)
    expect((yield* Replay.run(RaceGame, tape)).checkpoint).toEqual(game.checkpoint())
  }))

  it.effect("drops a choice whose data does not fit its schema and goes on with the tick", () => Effect.gen(function*() {
    const peer = Player.Id.make("1")
    const game = yield* Session.run(Session.online(Holds, { room: "hold", seats: 2 }), {
      role: "authority", authority: Player.Id.make("0"), confirmationDelay: 2
    })
    game.line.enroll(1, [Player.Id.make("0"), peer])
    // A field missing, another choice's data, no data at all, and data that is not even an object.
    const picks = [{ crates: [{ id: "a" }] }, { slot: 1 }, undefined, null, 7, "Stow", [[]]]
    const broken = { actions: { [Dock.Stow.id]: picks }, groups: [], messages: [] } as unknown as Input.Frame
    const frames = { "0": Input.neutral, "1": broken }
    for (let tick = 1; tick <= 3; tick++) {
      yield* game.tick(frames)
      yield* game.confirm(tick)
    }
    expect(game.progress()).toMatchObject({ confirmed: 3 })
    expect(game.read(hold => hold.cargo)).toEqual({ weight: 0, heavy: 0 })

    // Data the game can read is still heard, in the same frame as the picks it drops.
    game.press(peer, Dock.Stow({ crates: [new Crate({ id: "a", weight: 2 })] }))
    yield* game.tick(frames)
    expect(game.read(hold => hold.cargo)).toEqual({ weight: 2, heavy: 0 })
  }))

  it.effect("rejects a recording that belongs to another game", () => Effect.gen(function*() {
    const game = yield* Session.run(race({ seats: 1 }), { record: true })
    sail(game, 2)
    expect(yield* Effect.flip(Replay.run(Scores, game.recording()!))).toBeInstanceOf(Replay.InvalidReplay)
  }))
})

// A policy that answers a confirmed message with a `Message.authority` ---------------------------------------------

class Scored extends Message.make("Scored", { points: Schema.Int }) {}
class Awarded extends Message.authority("Awarded", { total: Schema.Int }) {}

/** Scores on its third tick, and is told what that is worth. */
class Score extends Node.Service<Score>()("Score", {
  make: Effect.fnUntraced(function*() {
    const points = yield* Node.state(0), awarded = yield* Node.state(0)
    yield* Node.connect(Node.told(Awarded), ({ total }) => awarded.set(total))
    yield* Node.after("0.05 seconds", Effect.andThen(points.set(5), Node.announce(new Scored({ points: 5 }))))
    return { tally: Effect.all({ points: points.get, awarded: awarded.get }) }
  })
}) {}
const Scores = Node.simulation(Score, { accepts: [Awarded], emits: [Scored] })

describe("the confirm path", () => {
  const award = (log: number[]) =>
    Policy.onConfirmed(Scores, Scored, ({ message, tick }) => {
      log.push(tick)
      return Effect.succeed([new Awarded({ total: message.points * 2 })])
    })

  it.effect("submits a policy result as a Message.authority on the next tick", () => Effect.gen(function*() {
    const log: number[] = []
    const game = yield* Session.run(Session.local(Scores, { seats: 1 }), { policies: [award(log)], record: true })
    sail(game, 3)
    expect(log).toEqual([3])
    // The result is an input, so it lands on the tick after the message it answers, never inside it.
    expect(game.read(score => score.tally)).toEqual({ points: 5, awarded: 0 })
    yield* game.tick()
    expect(game.read(score => score.tally)).toEqual({ points: 5, awarded: 10 })
  }))

  it.effect("records the result as an input and replays it without running the policy", () => Effect.gen(function*() {
    const log: number[] = []
    const game = yield* Session.run(Session.local(Scores, { seats: 1 }), { policies: [award(log)], record: true })
    sail(game, 6)
    const tape = yield* Replay.decode(Replay.encode(game.recording()!))

    expect(tape.authority).toBe("0")
    const carried = tape.ticks.flatMap(entry => Object.values(entry.frames).flatMap(frame => frame.messages))
    expect(carried).toEqual([{ tag: "Awarded", body: { _tag: "Awarded", total: 10 } }])

    const replayed = yield* Replay.run(Scores, tape)
    expect(replayed.checkpoint).toEqual(game.checkpoint())
    expect(replayed.diverged).toEqual([])
    // Nothing added to the log, so the replay never asked the policy again.
    expect(log).toEqual([3])
  }))

  it.effect("drops an authority message that arrives from an ordinary player", () => Effect.gen(function*() {
    const game = yield* Session.run(Session.local(Scores, { seats: 2 }))
    sail(game, 1)
    const forged = { tag: "Awarded", body: { _tag: "Awarded", total: 99 } }
    yield* game.tick({ "1": { ...Input.neutral, messages: [forged] } })
    expect(game.read(score => score.tally)).toEqual({ points: 0, awarded: 0 })
  }))
})

// Rules of the timeline that only a session shows: what a prediction repeats, and what a recording carries ----------

const Pad = Input.actions("Taps", { Go: Input.button([Input.key("Space")]) })
/** Counts the presses of everybody, and the ticks somebody held the button for. */
class Taps extends Node.Service<Taps>()("Taps", {
  make: Effect.fnUntraced(function*() {
    const taps = yield* Node.state(0), down = yield* Node.state(0)
    yield* Node.connect(Node.pressed(Pad.Go), () => taps.update(n => n + 1))
    yield* Node.process(Effect.gen(function*() {
      const held = yield* Effect.forEach(yield* Node.players, player => Node.input(Pad, player))
      if (held.some(({ Go }) => Go)) yield* down.update(n => n + 1)
    }))
    return { count: Effect.all({ taps: taps.get, down: down.get }) }
  })
}) {}
const Tapping = Node.simulation(Taps, { input: [Pad] })
const alone = Session.run(Session.online(Tapping, { room: "taps", seats: 1 }), { role: "client" })
const pressed: Input.Frame = { actions: { "Taps.Go": { held: true, pressed: true } }, groups: [], messages: [] }

describe("prediction", () => {
  it.effect("repeats a held button and never its press", () => Effect.gen(function*() {
    const game = yield* alone
    game.line.submit(1, "0", pressed)
    for (let at = 0; at < 6; at++) game.line.advance()

    // One real frame, five predicted: the press counts once and the button stays down for all six.
    expect(game.progress()).toMatchObject({ confirmed: 0, predicted: 6 })
    expect(game.read(taps => taps.count)).toEqual({ taps: 1, down: 6 })
  }))

  it.effect("makes up nothing for a member another machine plays", () => Effect.gen(function*() {
    const game = yield* Session.run(Session.online(Tapping, { room: "taps", seats: 2 }), { role: "client" })
    // Only the authority may act for somebody else. Here it would still count beside the frame that member sent.
    game.press("1", Pad.Go)
    yield* game.tick({ "0": Input.neutral })
    game.line.submit(1, "1", Input.neutral)
    yield* game.confirm(1)
    expect(game.confirmed.game.read(taps => taps.count)).toEqual({ taps: 0, down: 0 })
  }))
})

describe("the timeline", () => {
  it.effect("corrects a tick that arrives after it was predicted", () => Effect.gen(function*() {
    const game = yield* alone
    const idle: Input.Frame = {
      actions: { "Taps.Go": { held: false, pressed: false } }, groups: [], messages: []
    }
    game.line.submit(1, "0", idle)
    for (let at = 0; at < 3; at++) game.line.advance()
    expect(game.read(taps => taps.count)).toEqual({ taps: 0, down: 0 })

    // The real frame for tick 2 lands after tick 3 was guessed, so the timeline re-runs from tick 2.
    game.line.submit(2, "0", pressed)
    game.line.advance()
    expect(game.read(taps => taps.count)).toEqual({ taps: 1, down: 3 })
  }))

  it.effect("re-runs the predictions that rested on a confirmed tick", () => Effect.gen(function*() {
    const game = yield* alone
    for (let at = 0; at < 3; at++) game.line.advance()
    expect(game.read(taps => taps.count)).toEqual({ taps: 0, down: 0 })

    // The authority confirms tick 1 with a press the guess missed, so ticks 2 and 3 run again on top of it.
    game.line.submit(1, "0", pressed)
    game.line.settle(1)
    expect(game.confirmed.game.read(taps => taps.count)).toEqual({ taps: 1, down: 1 })
    expect(game.read(taps => taps.count)).toEqual({ taps: 1, down: 3 })
    expect(game.progress()).toMatchObject({ rollbacks: 1, mispredicted: 1 })
  }))

  it.effect("tells a corrected tick from its guess by values that JSON does not hold", () => Effect.gen(function*() {
    interface Held {
      readonly coins: bigint
      readonly space: number | null
    }
    const after = (on: Partial<Held>) => Effect.gen(function*() {
      class Purse extends Node.Service<Purse>()("Purse", {
        make: Effect.fnUntraced(function*() {
          const schema = Schema.Struct({ coins: Schema.BigInt, space: Schema.NullOr(Schema.Number) })
          const held = yield* Node.state<Held>({ coins: 0n, space: null }, { schema })
          yield* Node.connect(Node.pressed(Pad.Go), () => held.update(held => ({ ...held, ...on })))
          return { held: held.get }
        })
      }) {}
      const Purses = Node.simulation(Purse, { input: [Pad] })
      const game = yield* Session.run(Session.online(Purses, { room: "purse", seats: 1 }), { role: "client" })
      game.line.advance()
      game.line.submit(1, "0", pressed)
      game.line.settle(1)
      return [game.confirmed.game.read(purse => purse.held), game.progress().mispredicted]
    })
    expect(yield* after({ coins: 1n })).toEqual([{ coins: 1n, space: null }, 1])
    expect(yield* after({ space: Infinity })).toEqual([{ coins: 0n, space: Infinity }, 1])
    expect(yield* after({})).toEqual([{ coins: 0n, space: null }, 0])
  }))

  it.effect("tells how deep the latest correction went, and where it started", () => Effect.gen(function*() {
    const game = yield* alone
    const down: Input.Frame = { actions: { "Taps.Go": { held: true, pressed: false } }, groups: [], messages: [] }
    for (let at = 0; at < 12; at++) game.line.advance()
    for (let tick = 1; tick <= 4; tick++) game.line.submit(tick, "0", Input.neutral)
    game.line.settle(4)
    expect(game.progress()).toMatchObject({ confirmed: 4, predicted: 12, rollbacks: 0 })
    expect(game.progress().corrected).toBeUndefined()

    // The frame of tick 5 is seven ticks late, so that tick runs again and the seven after it.
    game.line.submit(5, "0", down)
    game.line.advance()
    expect(game.progress()).toMatchObject({ predicted: 13, rollbacks: 1, corrected: { tick: 5, depth: 8 } })

    // A late frame that says what was guessed corrects nothing, however late it is.
    game.line.submit(6, "0", down)
    game.line.advance()
    expect(game.progress()).toMatchObject({ predicted: 14, rollbacks: 1, corrected: { tick: 5, depth: 8 } })

    // Two frames that are news before the next tick are one correction, from the older of them.
    game.line.submit(13, "0", Input.neutral)
    game.line.submit(11, "0", Input.neutral)
    game.line.advance()
    expect(game.progress()).toMatchObject({ predicted: 15, rollbacks: 2, corrected: { tick: 11, depth: 4 } })

    // Confirming a tick whose guess was wrong corrects it too, and only the newest tick may have to run again.
    for (let tick = 5; tick <= 14; tick++) game.line.submit(tick, "0", tick > 10 ? Input.neutral : down)
    game.line.settle(14)
    const before = game.progress()
    game.line.submit(15, "0", down)
    game.line.settle(15)
    expect(game.progress())
      .toMatchObject({ confirmed: 15, rollbacks: before.rollbacks + 1, corrected: { tick: 15, depth: 1 } })
  }))

  it.effect("keeps a guess that says what the frame says, and records the frame", () => Effect.gen(function*() {
    const game = yield* alone
    // The page has a button for Go and no device drives it, so only the frame of the click names it.
    const click = Input.raise(Input.neutral, Pad.Go)
    game.line.submit(1, "0", click)
    for (let at = 0; at < 4; at++) game.line.advance()
    // The guess for tick 2 holds a released button, and the frame of tick 2 holds none. A stick at rest is no news either.
    const rest = { ...Input.neutral, actions: { "Taps.Steer": 0 } }
    game.line.submit(2, "0", Input.neutral)
    game.line.submit(3, "0", rest)
    game.line.advance()
    expect(game.progress()).toMatchObject({ predicted: 5, rollbacks: 0 })

    game.line.settle(3)
    expect([1, 2, 3].map(tick => game.line.inputAt(tick)!.frames["0"])).toEqual([click, Input.neutral, rest])
    // A second click is news.
    game.line.submit(4, "0", click)
    game.line.advance()
    expect(game.progress()).toMatchObject({ rollbacks: 1 })
    expect(game.read(taps => taps.count)).toEqual({ taps: 2, down: 2 })
  }))

  it.effect("counts a late choice beside the same choice made in time", () => Effect.gen(function*() {
    const game = yield* Session.run(Session.online(Holds, { room: "hold", seats: 1 }), { role: "client" })
    const stow = Input.raise(Input.neutral, Dock.Stow({ crates: [new Crate({ id: "a", weight: 3 })] }))
    // The first came too late for its own tick and happens in tick 1. The frame of tick 1 then brings the second.
    game.line.add(1, "0", stow)
    game.line.advance()
    expect(game.read(hold => hold.cargo)).toEqual({ weight: 3, heavy: 0 })
    game.line.submit(1, "0", stow)
    game.line.settle(1)
    expect(game.read(hold => hold.cargo)).toEqual({ weight: 6, heavy: 0 })
  }))
})

describe("a recording", () => {
  it.effect("carries the roster changes a replay needs", () => Effect.gen(function*() {
    const game = yield* Session.run(race({ seats: 1, seed: 3 }), { record: true })
    sail(game, 3)
    game.seat(2)
    sail(game, 3)
    game.seat(1)
    sail(game, 3)

    const tape = yield* Replay.decode(Replay.encode(game.recording()!))
    expect(tape.roster).toEqual([
      { at: 1, members: ["0"] },
      { at: 4, members: ["0", "1"] },
      { at: 7, members: ["0"] }
    ])
    const replayed = yield* Replay.run(RaceGame, tape)
    expect(replayed.checkpoint).toEqual(game.checkpoint())
    expect(replayed.diverged).toEqual([])
    // The seat that came and went only shows while it was held, so the replay is read there too.
    expect((yield* Replay.run(RaceGame, tape, { at: 6 })).state.roster).toEqual(["0", "1"])
  }))
})
