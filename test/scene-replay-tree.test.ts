/** A replay taken from a running tree: record one of its sessions, write it out, read it back and scrub. */
import { Effect, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { Actions, Message, Scene, Session } from "arcadekit"
import { Replay, Snapshot } from "arcadekit/replay"
import { Screen } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { Boost, Race, RaceLogic } from "../examples/race/race.ts"
import { Couriers, CouriersLogic, Dispatch, Packages } from "../examples/couriers/couriers.ts"

const Pad = Actions.actions("replay-tree", { step: Actions.button([Actions.key("Space")]) })

class Bump extends Message.player("Bump") {}

const Tally = Scene.simulation({
  name: "Tally",
  input: { step: Pad.step },
  model: Schema.Struct({ ticks: Schema.Int, bumps: Schema.Int, pressed: Schema.Int }),
  messages: [Bump]
})
const TallyLogic = Tally.logic({
  init: () => ({ ticks: 0, bumps: 0, pressed: 0 }),
  update: { Bump: $ => $.evolve({ bumps: n => n + 1 }) },
  step: $ => $.evolve({ ticks: n => n + 1, pressed: n => $.input.step ? n + 1 : n })
})

const Desk = Scene.local({ name: "Desk" })
const DeskLogic = Desk.logic({ children: () => ({ game: Session.local(TallyLogic) }) })
const DeskView = Screen.scene(DeskLogic).make({ view: h => h.div.children("desk") })

describe("a replay recorded from a local tree", () => {
  it("reads back and lands on the same commit the tree reached", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(DeskView, { actions: [Pad] })
      yield* story.tick(2)
      yield* story.press(0, Pad.step)
      yield* story.send(Tally, new Bump())
      yield* story.tick(1)
      yield* story.tick(3)

      // A press holds for one tick and releases on the next, so the tree ran eight ticks in all.
      const live = yield* story.model(Tally)
      expect(live).toEqual({ ticks: 8, bumps: 1, pressed: 1 })

      // What a download writes: one string, which is what `decodeSession` takes back.
      const taken = yield* story.recording(Tally)
      expect(taken).toBeDefined()
      const written = Replay.encodeSession(taken!)
      const read = yield* Replay.decodeSession(written)

      const end = yield* Replay.run(TallyLogic, read)
      expect(end.tick).toBe(8)
      expect(end.state.nodes.at(-1)!.model).toEqual(live)
      expect(end.diverged).toEqual([])
      // The replay lands on the same bytes the session would have saved.
      expect(end.checkpoint).toEqual(yield* story.checkpoint(Tally))
    }))))

  it("scrubs to any tick, and seeking there agrees with replaying up to it", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(DeskView, { actions: [Pad] })
      for (let round = 0; round < 3; round++) {
        yield* story.press(0, Pad.step)
        yield* story.tick(3)
      }
      const read = yield* Replay.decodeSession(Replay.encodeSession((yield* story.recording(Tally))!))

      // Scrubbing backwards and forwards reaches the same commit either way round.
      for (const at of [1, 4, 7, 2, 15]) {
        const walked = yield* Replay.run(TallyLogic, read, { at })
        const sought = yield* Replay.run(TallyLogic, read, { at, seek: true })
        expect(walked.tick).toBe(at)
        expect(sought.checkpoint).toEqual(walked.checkpoint)
        expect((walked.state.nodes.at(-1)!.model as { ticks: number }).ticks).toBe(at)
      }
      // Every press the seat made is in the recording, so the tally at the end counts all three.
      const end = yield* Replay.run(TallyLogic, read)
      expect((end.state.nodes.at(-1)!.model as { pressed: number }).pressed).toBe(3)
    }))))

  it("refuses a tick the recording does not hold and logic the recording is not of", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(DeskView, { actions: [Pad] })
      yield* story.tick(2)
      const read = yield* Replay.decodeSession(Replay.encodeSession((yield* story.recording(Tally))!))

      const past = yield* Effect.flip(Replay.run(TallyLogic, read, { at: 99 }))
      expect(past._tag).toBe("InvalidReplay")

      const Other = Scene.simulation({ name: "Other", model: Schema.Struct({ ticks: Schema.Int }) })
      const OtherLogic = Other.logic({ init: () => ({ ticks: 0 }) })
      const wrong = yield* Effect.flip(Replay.run(OtherLogic, read))
      expect(wrong._tag).toBe("InvalidReplay")
    }))))
})

/** A race recorded with an anchor on every tick, so a difference names the tick it began at. */
const raced = (boosts: readonly number[], ticks: number, checkpointInterval = 1) => {
  const race = Session.run(Session.local(RaceLogic, { props: { runId: "r7" } }), { record: true, checkpointInterval })
  for (let tick = 1; tick <= ticks; tick++) {
    if (boosts.includes(tick)) race.send("0", Race, new Boost())
    Effect.runSync(race.tick())
  }
  return race.recording()!
}

describe("what a replay says when it differs", () => {
  const Roll = Scene.simulation({ name: "Roll", model: Schema.Struct({ x: Schema.Finite }), messages: [Bump] })
  const roll = (change: "none" | "model" | "throw" = "none") => Roll.logic({
    init: () => ({ x: 0 }),
    update: { Bump: $ => $.evolve({ x: x => x + 10 }) },
    step: $ => {
      if (change === "throw" && $.tick === 4) throw new Error("oops")
      return $.evolve({ x: x => x + $.random() + (change === "model" && $.tick === 4 ? 1 : 0) })
    }
  })
  const rolled = (checkpointInterval: number) => {
    const game = Session.run(Session.local(roll(), { seed: 55 }), { record: true, checkpointInterval })
    for (let tick = 1; tick <= 12; tick++) Effect.runSync(game.tick())
    return { game, tape: game.recording()! }
  }

  it("names the first tick, scene and field a changed rule moves", () => {
    const { game, tape } = rolled(1)
    expect(Effect.runSync(Replay.verifySession(roll(), tape)).checkpoint).toBe(game.checkpoint())
    const error = Effect.runSync(Effect.flip(Replay.verifySession(roll("model"), tape)))
    expect(error).toBeInstanceOf(Replay.Diverged)
    const { tick, scene, path, expected, actual } = error as Replay.Diverged
    expect({ tick, scene, path }).toEqual({ tick: 4, scene: "Roll", path: ["nodes", 0, "model", "x"] })
    expect(Number(actual) - Number(expected)).toBeCloseTo(1, 10)
  })

  it("names the anchor when it has nothing closer, and a tick that throws by its tick", () => {
    const { game, tape } = rolled(5)
    expect(Effect.runSync(Effect.flip(Replay.verifySession(roll("model"), tape)))).toMatchObject({ _tag: "Diverged", tick: 5 })
    expect(Effect.runSync(Effect.flip(Replay.verifySession(roll("throw"), tape))))
      .toMatchObject({ _tag: "SimulationFailed", tick: 4, scene: "Roll" })
    // A seek runs only the tail after the nearest anchor, so it never reaches the tick that throws.
    const end = Effect.runSync(Replay.run(roll("throw"), tape, { seek: true }))
    expect(end.checkpoint).toBe(game.checkpoint())
  })

  it("leaves a tick that failed, and what was queued for it, out of the recording", () => {
    const game = Session.run(Session.local(roll("throw")), { record: true })
    for (let tick = 1; tick <= 3; tick++) Effect.runSync(game.tick())
    game.send("0", Roll, new Bump())
    expect(Effect.runSync(Effect.flip(game.tick()))).toBeInstanceOf(Session.TickFailed)
    const tape = game.recording()!
    expect(tape.ticks).toHaveLength(3)
    expect(JSON.stringify(tape)).not.toContain("Bump")
    expect(Effect.runSync(Replay.verifySession(roll(), tape)).checkpoint).toBe(game.checkpoint())
  })

  it("finds the first input two recordings do not share, whatever their anchors", () => {
    expect(Replay.diffSession(raced([1, 31], 40), raced([1, 31], 40, 7))).toBeUndefined()
    expect(Replay.diffSession(raced([1, 31], 40), raced([1, 33], 40))).toMatchObject({
      tick: 31, path: ["frames", "0", "messages", 0], actual: undefined
    })
    expect(Replay.diffSession(raced([], 3), raced([], 5))).toMatchObject({ tick: 4, path: ["tick"], actual: 4 })
    // A decoded recording compares like the one it was written from.
    const tape = raced([1], 5)
    const read = Effect.runSync(Replay.decodeSession(Replay.encodeSession(tape)))
    expect(Replay.diffSession(tape, read)).toBeUndefined()
  })

  it("compares snapshots by field and not by the order they were written in", () => {
    const { game } = rolled(1)
    const left = game.checkpoint()
    const turned = JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(left) as object).reverse()))
    expect(turned).not.toBe(left)
    expect(Snapshot.hash(turned)).toBe(Snapshot.hash(left))
    expect(Snapshot.diff(left, turned)).toBeUndefined()
  })

  it("pinpoints one component field of an ECS world, past the ticks its entity lived", () => {
    const game = Session.run(Session.local(CouriersLogic, { props: { distance: 12 } }), {
      record: true, checkpointInterval: 1
    })
    game.send("0", Couriers, new Dispatch({ parcel: "first", speed: 2 }))
    for (let tick = 1; tick <= 7; tick++) Effect.runSync(game.tick())
    const tape = game.recording()!
    const before = Effect.runSync(Replay.run(CouriersLogic, tape, { at: 4 }))
    expect(before.world(Couriers)!.rows(Packages)[0]!.at.x).toBe(8)
    const end = Effect.runSync(Replay.verifySession(CouriersLogic, tape))
    expect(end.model(Couriers)).toEqual({ delivered: 1 })
    expect(end.world(Couriers)!.size).toBe(0)

    const edited = JSON.parse(Replay.encodeSession(tape)) as { ticks: { checkpoint: string; hash: string }[] }
    const state = JSON.parse(edited.ticks[1]!.checkpoint) as { nodes: { world: { rows: [number, { x: number }][][] } }[] }
    state.nodes[0]!.world.rows[0]![0]![1].x = 5
    edited.ticks[1]!.checkpoint = JSON.stringify(state)
    edited.ticks[1]!.hash = Snapshot.hash(edited.ticks[1]!.checkpoint)
    const changed = Effect.runSync(Replay.decodeSession(JSON.stringify(edited)))
    expect(Effect.runSync(Effect.flip(Replay.verifySession(CouriersLogic, changed)))).toMatchObject({
      tick: 2, scene: "Couriers", path: ["nodes", 0, "world", "rows", 0, 0, 1, "x"], expected: 5, actual: 4
    })
  })
})

describe("scrubbing a race", () => {
  it("starts another timeline from any tick without touching the first", () => {
    const tape = raced([1, 31], 76)
    const point = Effect.runSync(Replay.run(RaceLogic, tape, { at: 30 }))
    expect(point.facts).toEqual([])
    const branch = Session.run(Session.local(RaceLogic, { props: { runId: "r7" }, resume: point.checkpoint }))
    while (!branch.model(Race)!.finished) Effect.runSync(branch.tick())
    // Without the second boost the line is twelve ticks further away.
    expect(branch.model(Race)!.ticks).toBe(88)
    expect(Effect.runSync(Replay.run(RaceLogic, tape)).model(Race)!.ticks).toBe(76)
  })
})
