/**
 * Phase 3 of `design/rendering-api/PLAN.md`: sessions, the rollback timeline and replay format 9 on the kernel.
 *
 * The conformance suite already drives the timeline through `peer`. These checks are about what sits around it: the
 * session values, the confirm path for policies, and a recording that replays without the policy.
 */
import { Effect, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { Actions, Event, Message, Player, Policy, Scene, Session } from "arcadekit"
import { Replay } from "arcadekit/replay"
import { Boat, Course, Race, RaceLogic, Scoreboard } from "../examples/harbor/index.ts"

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runSync(effect as Effect.Effect<A, never>)

// A message whose body has a schema of its own: it travels as JSON and must arrive as the message it was.
class Crate extends Schema.Class<Crate>("Crate")({ id: Schema.String, weight: Schema.Int }) {
  get heavy() {
    return this.weight > 3
  }
}
class Stow extends Message.player("Stow", { input: { crates: Schema.Array(Crate) } }) {}
const Hold = Scene.simulation({
  name: "Hold", model: Schema.Struct({ weight: Schema.Int, heavy: Schema.Int }), messages: [Stow]
})
const HoldLogic = Hold.logic({
  init: () => ({ weight: 0, heavy: 0 }),
  update: {
    Stow: ($, { crates }) =>
      $.evolve({
        weight: weight => weight + crates.reduce((total, crate) => total + crate.weight, 0),
        heavy: count => count + crates.filter(crate => crate.heavy).length
      })
  }
})

const sail = (session: Session.Running, ticks: number) => {
  for (let i = 0; i < ticks; i++) run(session.tick())
}

describe("kernel sessions", () => {
  it("runs a local session headless and records every confirmed tick", () => {
    const game = Session.run(Session.local(RaceLogic, { seats: 2, seed: 7, props: { laps: 1 } }), { record: true })
    expect(game.plan).toMatchObject({ mode: "local", seats: 2, seed: 7, frozen: false })
    sail(game, 200)

    // A local session confirms every tick at once, so nothing is ever predicted.
    expect(game.progress()).toMatchObject({ confirmed: 200, predicted: 200, rollbacks: 0, mispredicted: 0 })
    expect(game.state.roster).toEqual(["0", "1"])
    expect(game.state.nodes.map(node => node.path)).toContain("Race/Boat:0")
    const tape = game.recording()!
    expect(tape.format).toBe(9)
    expect(tape.ticks).toHaveLength(200)
    expect(tape.roster).toEqual([{ at: 1, members: ["0", "1"] }])
  })

  it("gives the root its props in the session and in its replay", () => {
    const Drift = Scene.simulation({
      name: "Drift", model: Schema.Struct({ x: Schema.Int }), props: Schema.Struct({ speed: Schema.Int })
    })
    const DriftLogic = Drift.logic({ init: () => ({ x: 0 }), step: $ => $.evolve({ x: x => x + $.props.speed }) })
    const game = Session.run(Session.local(DriftLogic, { props: { speed: 3 } }), { record: true })
    sail(game, 10)
    expect(game.confirmed.nodes[0]!.model).toEqual({ x: 30 })
    // The recording carries the props, so a replay needs nothing but the logic.
    const again = run(Replay.run(DriftLogic, run(Replay.decodeSession(Replay.encodeSession(game.recording()!)))))
    expect(again.state).toEqual(game.confirmed)
  })

  it("a frozen local session does not advance", () => {
    const game = Session.run(Session.local(RaceLogic, { seats: 1, frozen: true, props: { laps: 1 } }))
    sail(game, 5)
    expect(game.state.tick).toBe(0)
  })

  it("raising the seat count admits a player and lowering it lets one leave", () => {
    const game = Session.run(Session.local(RaceLogic, { seats: 1, props: { laps: 1 } }))
    sail(game, 2)
    expect(game.state.nodes.filter(node => node.path.startsWith("Race/Boat")).map(node => node.path))
      .toEqual(["Race/Boat:0"])

    game.seat(2)
    run(game.tick())
    const joined = game.state.nodes.find(node => node.path === "Race/Boat:1")
    expect(joined?.mounted).toBe(game.state.tick)

    game.seat(1)
    run(game.tick())
    expect(game.state.nodes.some(node => node.path === "Race/Boat:1")).toBe(false)
  })

  it("only a local session owns its clock and its seats", () => {
    const online = Session.run(Session.online(RaceLogic, { room: "harbor", seats: 2, props: { laps: 1 } }))
    expect(online.plan).toMatchObject({ mode: "online", room: "harbor", frozen: false })
    expect(() => online.seat(3)).toThrow(/local session/)
  })

  it("replays a recording and a serialized checkpoint back to the same commit", () => {
    const game = Session.run(Session.local(RaceLogic, { seats: 2, seed: 7, props: { laps: 1 } }), {
      record: true, checkpointInterval: 20
    })
    sail(game, 120)
    const tape = run(Replay.decodeSession(Replay.encodeSession(game.recording()!)))

    const whole = run(Replay.run(RaceLogic, tape))
    expect(whole.state).toEqual(game.confirmed)
    expect(whole.diverged).toEqual([])

    // The same tick reached from the newest anchor at or before it, without re-running everything in front.
    const sought = run(Replay.run(RaceLogic, tape, { at: 95, seek: true }))
    const straight = run(Replay.run(RaceLogic, tape, { at: 95 }))
    expect(sought.checkpoint).toEqual(straight.checkpoint)
    expect(sought.hash).toEqual(straight.hash)
  })

  it("carries a message body with a schema of its own through a recording", () => {
    const game = Session.run(Session.local(HoldLogic, { seats: 1 }), { record: true })
    const crates = [new Crate({ id: "a", weight: 3 }), new Crate({ id: "b", weight: 4 })]
    game.send(Player.Id.make("0"), Hold.name, new Stow({ crates }))
    sail(game, 2)
    expect(game.model(Hold)).toEqual({ weight: 7, heavy: 1 })

    // The body left as JSON in the tape, so a replay only reaches the same commit if the kernel reads it back.
    const tape = run(Replay.decodeSession(Replay.encodeSession(game.recording()!)))
    const again = run(Replay.run(HoldLogic, tape))
    expect(again.state).toEqual(game.confirmed)
    expect(again.diverged).toEqual([])
  })

  it("drops a message body that does not fit its schema and goes on with the tick", () => {
    const peer = Player.Id.make("1")
    const game = Session.run(Session.online(HoldLogic, { room: "hold", seats: 2 }), {
      role: "authority", authority: Player.Id.make("0"), confirmationDelay: 2
    })
    game.line.enroll(1, [Player.Id.make("0"), peer])
    // A field missing, another message's body, no body at all, and a body that is not even an object.
    const bodies = [{ _tag: "Stow", crates: [{ id: "a" }] }, { _tag: "Tip" }, undefined, null, 7, "Stow", [[]]]
    const broken = {
      actions: {}, groups: [], messages: bodies.map(body => ({ to: Hold.name, tag: "Stow", body }))
    } as Actions.Frame
    const frames = { "0": Actions.neutral, "1": broken }
    for (let tick = 1; tick <= 3; tick++) {
      run(game.tick(frames))
      run(game.confirm(tick))
    }
    expect(game.progress()).toMatchObject({ confirmed: 3 })
    expect(game.model(Hold)).toEqual({ weight: 0, heavy: 0 })

    // A body the scene can read is still heard, in the frame right after the one it dropped.
    game.send(peer, Hold.name, new Stow({ crates: [new Crate({ id: "a", weight: 2 })] }))
    run(game.tick(frames))
    expect(game.model(Hold)).toEqual({ weight: 2, heavy: 0 })
  })

  it("rejects a recording that belongs to another scene", () => {
    const game = Session.run(Session.local(RaceLogic, { seats: 1, props: { laps: 1 } }), { record: true })
    sail(game, 2)
    const tape = game.recording()!
    const result = Effect.runSync(Effect.result(Replay.run(ScoreLogic, tape)))
    expect(result._tag).toBe("Failure")
  })
})

// A policy that answers a confirmed event with a `Message.authority`, which is decision D2 of the plan ---------------

class Scored extends Event.make("Scored", { points: Schema.Int }) {}
class Awarded extends Message.authority("Awarded", { input: { total: Schema.Int } }) {}

const Score = Scene.simulation({
  name: "Score",
  model: Schema.Struct({ points: Schema.Int, awarded: Schema.Int }),
  messages: [Awarded],
  events: [Scored]
})

const ScoreLogic = Score.logic({
  init: () => ({ points: 0, awarded: 0 }),
  update: { Awarded: ($, { total }) => $.evolve({ awarded: total }) },
  step: $ => $.tick === 3 ? $.evolve({ points: 5 }).emit(new Scored({ points: 5 })) : $
})

describe("the confirm path", () => {
  const award = (log: number[]) =>
    Policy.onConfirmed(Score, Scored).make(({ event, tick }) => {
      log.push(tick)
      return Effect.succeed([Policy.submit(Score, new Awarded({ total: event.points * 2 }))])
    })

  it("submits a policy result as a Message.authority on the next tick", () => {
    const log: number[] = []
    const game = Session.run(Session.local(ScoreLogic, { seats: 1 }), { policies: [award(log)], record: true })
    sail(game, 3)
    expect(log).toEqual([3])
    // The result is an input, so it lands on the tick after the event, never inside it.
    expect(game.state.nodes[0]!.model).toEqual({ points: 5, awarded: 0 })
    run(game.tick())
    expect(game.state.nodes[0]!.model).toEqual({ points: 5, awarded: 10 })
  })

  it("records the result as an input and replays it without running the policy", () => {
    const log: number[] = []
    const game = Session.run(Session.local(ScoreLogic, { seats: 1 }), { policies: [award(log)], record: true })
    sail(game, 6)
    const tape = run(Replay.decodeSession(Replay.encodeSession(game.recording()!)))

    expect(tape.authority).toBe("0")
    const carried = tape.ticks.flatMap(entry => Object.values(entry.frames).flatMap(frame => frame.messages))
    expect(carried).toHaveLength(1)
    expect(carried[0]).toMatchObject({ to: "Score", tag: "Awarded" })

    const replayed = run(Replay.run(ScoreLogic, tape))
    expect(replayed.state).toEqual(game.confirmed)
    expect(replayed.diverged).toEqual([])
    // Nothing added to the log, so the replay never asked the policy again.
    expect(log).toEqual([3])
  })

  it("drops an authority message that arrives from an ordinary player", () => {
    const game = Session.run(Session.local(ScoreLogic, { seats: 2 }))
    sail(game, 1)
    game.send(Player.Id.make("1"), "Score", new Awarded({ total: 99 }))
    run(game.tick())
    expect(game.state.nodes[0]!.model).toEqual({ points: 0, awarded: 0 })
  })
})

describe("harbor on a session", () => {
  it("sails a whole race and keeps the scoreboard", () => {
    const game = Session.run(Session.local(RaceLogic, { seats: 2, seed: 7, props: { laps: 1 } }), { record: true })
    const model = (name: string) => game.state.nodes.find(node => node.path.endsWith(name))?.model as
      Readonly<Record<string, unknown>> | undefined
    sail(game, 181)
    expect(model("Race")).toEqual({ phase: "Racing" })
    expect(model(Course.name)).toBeDefined()
    expect(model(`${Boat.name}:0`)).toBeDefined()
    expect(model(Scoreboard.name)).toBeDefined()
    expect(Race.name).toBe("Race")
  })
})

// Rules of the timeline that only a session shows: what a prediction repeats, and what a recording carries ----------

const Taps = Scene.simulation({
  name: "Taps",
  model: Schema.Struct({ taps: Schema.Int, down: Schema.Int }),
  input: Actions.actions("taps", { go: Actions.button([Actions.key("Space")]) })
})
const TapsLogic = Taps.logic({
  init: () => ({ taps: 0, down: 0 }),
  press: { go: $ => $.evolve({ taps: n => n + 1 }) },
  step: $ => $.input.go ? $.evolve({ down: n => n + 1 }) : $
})

describe("prediction", () => {
  it("repeats a held button and never its press", () => {
    const game = Session.run(Session.online(TapsLogic, { room: "taps", seats: 1 }), { role: "client" })
    const held: Actions.Frame = {
      actions: { "taps.go": { held: true, pressed: true } }, groups: [], messages: []
    }
    game.line.submit(1, "0", held)
    for (let at = 0; at < 6; at++) game.line.advance()

    // One real frame, five predicted: the press counts once and the button stays down for all six.
    expect(game.progress()).toMatchObject({ confirmed: 0, predicted: 6 })
    expect(game.state.nodes[0]!.model).toEqual({ taps: 1, down: 6 })
  })
})

describe("the timeline", () => {
  it("corrects a tick that arrives after it was predicted", () => {
    const game = Session.run(Session.online(TapsLogic, { room: "taps", seats: 1 }), { role: "client" })
    const idle: Actions.Frame = {
      actions: { "taps.go": { held: false, pressed: false } }, groups: [], messages: []
    }
    game.line.submit(1, "0", idle)
    for (let at = 0; at < 3; at++) game.line.advance()
    expect(game.state.nodes[0]!.model).toEqual({ taps: 0, down: 0 })

    // The real frame for tick 2 lands after tick 3 was guessed, so the timeline re-runs from tick 2.
    game.line.submit(2, "0", {
      actions: { "taps.go": { held: true, pressed: true } }, groups: [], messages: []
    })
    game.line.advance()
    expect(game.state.nodes[0]!.model).toEqual({ taps: 1, down: 3 })
  })

  it("re-runs the predictions that rested on a confirmed tick", () => {
    const game = Session.run(Session.online(TapsLogic, { room: "taps", seats: 1 }), { role: "client" })
    for (let at = 0; at < 3; at++) game.line.advance()
    expect(game.state.nodes[0]!.model).toEqual({ taps: 0, down: 0 })

    // The authority confirms tick 1 with a press the guess missed, so ticks 2 and 3 run again on top of it.
    game.line.submit(1, "0", {
      actions: { "taps.go": { held: true, pressed: true } }, groups: [], messages: []
    })
    game.line.settle(1)
    expect(game.confirmed.nodes[0]!.model).toEqual({ taps: 1, down: 1 })
    expect(game.state.nodes[0]!.model).toEqual({ taps: 1, down: 3 })
    expect(game.progress()).toMatchObject({ rollbacks: 1, mispredicted: 1 })
  })
})

describe("a recording", () => {
  it("carries the roster changes a replay needs", () => {
    const game = Session.run(Session.local(RaceLogic, { seats: 1, seed: 3, props: { laps: 1 } }), { record: true })
    sail(game, 3)
    game.seat(2)
    sail(game, 3)
    game.seat(1)
    sail(game, 3)

    const tape = run(Replay.decodeSession(Replay.encodeSession(game.recording()!)))
    expect(tape.roster).toEqual([
      { at: 1, members: ["0"] },
      { at: 4, members: ["0", "1"] },
      { at: 7, members: ["0"] }
    ])
    const replayed = run(Replay.run(RaceLogic, tape))
    expect(replayed.state).toEqual(game.confirmed)
    expect(replayed.diverged).toEqual([])
    // The seat that came and went only shows while it was held, so the replay is read there too.
    expect(run(Replay.run(RaceLogic, tape, { at: 6 })).state.roster).toEqual(["0", "1"])
  })
})
