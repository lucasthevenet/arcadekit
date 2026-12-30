/** Recordings of a session: write one out, read it back, scrub, and say where two runs part. */
import { Effect, Option, Random } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Node, Player, Session } from "arcadekit"
import { Component, Field, Phase, Prefab, Query, System, World } from "arcadekit/ecs"
import { Replay, Snapshot } from "arcadekit/replay"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"

const Pad = Input.actions("ReplayPad", { Step: Input.button(), Bump: Input.button() })
const PadKeys = Input.bind(Pad, { Step: [Input.key("Space")], Bump: [] })
const me = Player.Id.make("0")

class Tally extends Node.Service<Tally>()("Tally", {
  make: Effect.fnUntraced(function*() {
    const ticks = yield* Node.state(0), bumps = yield* Node.state(0), pressed = yield* Node.state(0)
    yield* Node.connect(Player.anyone.pressed(Pad.Bump), () => bumps.update(n => n + 1))
    yield* Node.process(Effect.gen(function*() {
      yield* ticks.update(n => n + 1)
      if ((yield* Player.of(me).read(Pad)).Step) yield* pressed.update(n => n + 1)
    }))
    return { score: Effect.all({ ticks: ticks.get, bumps: bumps.get, pressed: pressed.get }) }
  })
}) {}
const Tallies = Node.simulation(Tally, { input: [Pad] })

class Desk extends Node.Service<Desk>()("Desk", {
  make: () => Effect.map(Session.add("Game", Tallies), game => ({ game }))
}) {}
const open = Story.run(Browser.node(Desk, h => h.div.children("desk"))).pipe(Effect.provide(Input.layer(PadKeys)))
const taken = (story: Effect.Success<typeof open>) =>
  Effect.map(story.read(desk => desk.game.recording), tape => Replay.encode(Option.getOrThrow(tape)))

describe("a replay recorded from a page", () => {
  it.effect("reads back and lands on the same commit the page reached", () => Effect.gen(function*() {
    const story = yield* open
    yield* story.tick(2)
    yield* story.press(0, Pad.Step)
    yield* story.click(Tally, Pad.Bump)
    yield* story.tick(4)

    // A press holds for one tick and releases on the next, so the page ran eight ticks in all.
    const live = yield* story.look(Tally, tally => tally.score)
    expect(live).toEqual({ ticks: 8, bumps: 1, pressed: 1 })

    // What a download writes is one string, which is what `decode` takes back.
    const read = yield* Replay.decode(yield* taken(story))
    const end = yield* Replay.run(Tallies, read)
    expect(end.tick).toBe(8)
    expect(end.read(tally => tally.score)).toEqual(live)
    expect(end.diverged).toEqual([])
    // The replay lands on the same bytes the session would have saved.
    expect(Option.some(end.checkpoint)).toEqual(yield* story.read(desk => desk.game.checkpoint))
  }))

  it.effect("scrubs to any tick, and seeking there agrees with replaying up to it", () => Effect.gen(function*() {
    const story = yield* open
    for (let round = 0; round < 3; round++) {
      yield* story.press(0, Pad.Step)
      yield* story.tick(3)
    }
    const read = yield* Replay.decode(yield* taken(story))

    // Scrubbing backwards and forwards reaches the same commit either way round.
    for (const at of [1, 4, 7, 2, 15]) {
      const walked = yield* Replay.run(Tallies, read, { at })
      const sought = yield* Replay.run(Tallies, read, { at, seek: true })
      expect(walked.tick).toBe(at)
      expect(sought.checkpoint).toEqual(walked.checkpoint)
      expect(walked.read(tally => tally.score).ticks).toBe(at)
    }
    // Every press the seat made is in the recording, so the tally at the end counts all three.
    expect((yield* Replay.run(Tallies, read)).read(tally => tally.score).pressed).toBe(3)
  }))

  it.effect("refuses a tick the recording does not hold, and a game or a version the recording is not of", () => Effect.gen(function*() {
    const story = yield* open
    yield* story.tick(2)
    const read = yield* Replay.decode(yield* taken(story))
    expect((yield* Effect.flip(Replay.run(Tallies, read, { at: 99 })))._tag).toBe("InvalidReplay")

    class Other extends Node.Service<Other>()("Other", { make: () => Effect.succeed({}) }) {}
    expect((yield* Effect.flip(Replay.run(Node.simulation(Other), read)))._tag).toBe("InvalidReplay")
    const changed = yield* Effect.flip(Replay.run(Node.simulation(Tally, { input: [Pad], version: 2 }), read))
    expect(String((changed as Replay.InvalidReplay).cause)).toContain("expected version 2 of Tally, found version 1")
  }))
})

/** A boat that drifts by chance to a line. A bump throws it ten further. */
const drifting = (change: "none" | "drift" | "throw" = "none") => {
  class Boat extends Node.Service<Boat>()("Boat", {
    make: Effect.fnUntraced(function*() {
      const x = yield* Node.state(0), ticks = yield* Node.state(0)
      yield* Node.connect(Player.anyone.pressed(Pad.Bump), () => x.update(x => x + 10))
      yield* Node.process(Effect.gen(function*() {
        if ((yield* x.get) >= 100) return
        yield* ticks.update(n => n + 1)
        const now = yield* ticks.get
        if (change === "throw" && now === 4) throw new Error("oops")
        const by = yield* Random.nextBetween(0.5, 1.5)
        yield* x.update(x => x + by + (change === "drift" && now === 4 ? 1 : 0))
      }))
      return { x: x.get, ticks: ticks.get }
    })
  }) {}
  class River extends Node.Service<River>()("River", { make: () => Boat.add("Boat") }) {}
  return Node.simulation(River, { input: [Pad] })
}
const River = drifting()

/** Recorded with an anchor on every tick by default, so a difference names the tick it began at. */
const drifted = (bumps: readonly number[], ticks: number, checkpointInterval = 1) => Effect.gen(function*() {
  const game = yield* Session.run(River, { seed: 55, record: true, checkpointInterval })
  for (let tick = 1; tick <= ticks; tick++) {
    if (bumps.includes(tick)) game.press("0", Pad.Bump)
    yield* game.tick()
  }
  return { game, tape: game.recording()! }
})

describe("what a replay says when it differs", () => {
  it.effect("names the first tick, node and value a changed rule moves", () => Effect.gen(function*() {
    const { game, tape } = yield* drifted([], 12)
    expect((yield* Replay.verify(River, tape)).checkpoint).toBe(game.checkpoint())
    const error = yield* Effect.flip(Replay.verify(drifting("drift"), tape))
    expect(error).toBeInstanceOf(Replay.Diverged)
    const { tick, node, path, expected, actual } = error as Replay.Diverged
    expect({ tick, node, path })
      .toEqual({ tick: 4, node: "River/Boat", path: ["tree", "root", "children", 0, "cells", 0] })
    expect(Number(actual) - Number(expected)).toBeCloseTo(1, 10)
  }))

  it.effect("names the anchor when it has nothing closer, and a tick that throws by its tick", () => Effect.gen(function*() {
    const { game, tape } = yield* drifted([], 12, 5)
    expect(yield* Effect.flip(Replay.verify(drifting("drift"), tape))).toMatchObject({ _tag: "Diverged", tick: 5 })
    expect(yield* Effect.flip(Replay.verify(drifting("throw"), tape)))
      .toMatchObject({ _tag: "SimulationFailed", tick: 4, game: "River", cause: { node: "River/Boat" } })
    // A seek runs only the tail after the nearest anchor, so it never reaches the tick that throws.
    const end = yield* Replay.run(drifting("throw"), tape, { seek: true })
    expect(end.checkpoint).toBe(game.checkpoint())
  }))

  it.effect("leaves a tick that failed, and what was queued for it, out of the recording", () => Effect.gen(function*() {
    const game = yield* Session.run(drifting("throw"), { record: true })
    for (let tick = 1; tick <= 3; tick++) yield* game.tick()
    game.press("0", Pad.Bump)
    expect(yield* Effect.flip(game.tick())).toBeInstanceOf(Session.TickFailed)
    const tape = game.recording()!
    expect(tape.ticks).toHaveLength(3)
    expect(JSON.stringify(tape)).not.toContain("Bump")
    expect((yield* Replay.verify(River, tape)).checkpoint).toBe(game.checkpoint())
  }))

  it.effect("finds the first input two recordings do not share, whatever their anchors", () => Effect.gen(function*() {
    const { tape } = yield* drifted([1, 31], 40)
    expect(Replay.diff(tape, (yield* drifted([1, 31], 40, 7)).tape)).toBeUndefined()
    expect(Replay.diff(tape, (yield* drifted([1, 33], 40)).tape)).toMatchObject({
      tick: 31, path: ["frames", "0", "actions", "ReplayPad.Bump"], actual: undefined
    })
    expect(Replay.diff((yield* drifted([], 3)).tape, (yield* drifted([], 5)).tape))
      .toMatchObject({ tick: 4, path: ["tick"], actual: 4 })
    // A decoded recording compares like the one it was written from.
    expect(Replay.diff(tape, yield* Replay.decode(Replay.encode(tape)))).toBeUndefined()
  }))

  it.effect("compares snapshots by field and not by the order they were written in", () => Effect.gen(function*() {
    const { game } = yield* drifted([], 12)
    const left = game.checkpoint()
    const turned = JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(left) as object).reverse()))
    expect(turned).not.toBe(left)
    expect(Snapshot.hash(turned)).toBe(Snapshot.hash(left))
    expect(Snapshot.diff(left, turned)).toBeUndefined()
  }))

  it.effect("pinpoints one component field of an ECS world, past the ticks its entity lived", () => Effect.gen(function*() {
    const Position = Component.struct("Position", { x: Field.f32() })
    const Van = Prefab.make("Van", { position: Position })
    const Vans = Query.make({ read: { position: Position } })
    const Drive = System.define("Drive", {
      phase: Phase.motion, query: Query.make({ write: { position: Position } }), commands: true
    }).make(({ rows, despawn }) => {
      rows.forEach(({ entity, position }) => {
        position.x += 2
        if (position.x >= 12) despawn(entity)
      })
    })
    const Plan = World.define({ components: [Position], systems: [Drive] })
    class Road extends Node.Service<Road>()("Road", {
      make: Effect.fnUntraced(function*() {
        const { view } = yield* World.add("Traffic", Plan, world => void world.spawn(Van, { position: { x: 0 } }))
        return { vans: Effect.map(view, world => world.rows(Vans).map(row => row.position.x)) }
      })
    }) {}
    const Roads = Node.simulation(Road)
    const game = yield* Session.run(Roads, { record: true, checkpointInterval: 1 })
    for (let tick = 1; tick <= 7; tick++) yield* game.tick()
    const tape = game.recording()!
    expect((yield* Replay.run(Roads, tape, { at: 4 })).read(road => road.vans)).toEqual([8])
    expect((yield* Replay.verify(Roads, tape)).read(road => road.vans)).toEqual([])

    interface Saved { readonly tree: { readonly root: { readonly children: { cells: { rows: [number, { x: number }][][] }[] }[] } } }
    const edited = JSON.parse(Replay.encode(tape)) as { ticks: { checkpoint: string; hash: string }[] }
    const state = JSON.parse(edited.ticks[1]!.checkpoint) as Saved
    state.tree.root.children[0]!.cells[0]!.rows[0]![0]![1].x = 5
    edited.ticks[1]!.checkpoint = JSON.stringify(state)
    edited.ticks[1]!.hash = Snapshot.hash(edited.ticks[1]!.checkpoint)
    const changed = yield* Replay.decode(JSON.stringify(edited))
    expect(yield* Effect.flip(Replay.verify(Roads, changed))).toMatchObject({
      tick: 2, node: "Road/Traffic", expected: 5, actual: 4,
      path: ["tree", "root", "children", 0, "cells", 0, "rows", 0, 0, 1, "x"]
    })
  }))
})

describe("scrubbing a match", () => {
  it.effect("starts another timeline from any tick without touching the first", () => Effect.gen(function*() {
    const { game, tape } = yield* drifted([1, 31], 120)
    const point = yield* Replay.run(River, tape, { at: 30 })
    expect(point.facts).toEqual([])
    const branch = yield* Session.run(River, { resume: point.checkpoint })
    while (branch.read(boat => boat.x) < 100) yield* branch.tick()
    // Without the second bump the line is about ten ticks further away.
    const first = game.read(boat => boat.ticks)
    expect(branch.read(boat => boat.ticks) - first).toBeGreaterThan(5)
    expect((yield* Replay.run(River, tape)).read(boat => boat.ticks)).toBe(first)
  }))
})
