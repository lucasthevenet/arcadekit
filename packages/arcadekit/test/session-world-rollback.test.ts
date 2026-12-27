/**
 * What a world costs and what it keeps: a prediction that still holds is not run again, each node has a world of its
 * own, and a checkpoint whose systems moved on is refused.
 */
import { strict as assert } from "node:assert"
import { Effect, Option, Schema } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Message, Node, Player, Session } from "arcadekit"
import { Component, Field, Phase, Prefab, Query, System, World } from "arcadekit/ecs"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { present } from "../src/internal/kernel/players.js"
import { many, shared } from "./hosting.ts"

const Position = Component.struct("Position", { x: Field.f32() })
const Mover = Prefab.make("Mover", { position: Position })
const movers = Query.make({ write: { position: Position } })
const seen = Query.make({ read: { position: Position } })

const Pad = Input.actions("WorldRollback", {
  Push: Input.axis({ steps: 4 })
})
const PadKeys = Input.bind(Pad, { Push: [Input.keys("KeyA", "KeyD")] })
class Plant extends Message.player("WorldRollback.Plant", { plot: Schema.String }) {}
const you = Player.Id.make("0")
const push = (value: number): Input.Frame => ({ actions: { [Pad.Push.id]: value }, groups: [] })

/** Counts its own runs, so a tick that runs twice is visible from outside the simulation. */
const runs = { count: 0 }
const Drift = System.define("Drift", { phase: Phase.motion, query: movers, actions: { Push: Pad.Push } })
  .make(({ rows, seats }) => {
    runs.count++
    const total = seats.reduce((sum, seat) => sum + seat.input.Push, 0)
    rows.forEach(row => { row.position.x += 1 + total })
  })

const Ground = World.define({ components: [Position], systems: [Drift] })

/** A game named `Patch` that holds one world, whatever its systems are. */
const patch = (ground: typeof Ground) => {
  class Patch extends Node.Service<Patch>()("Patch", {
    make: Effect.fnUntraced(function*() {
      const { view } = yield* World.add("Ground", ground, world => void world.spawn(Mover, { position: { x: 0 } }))
      return { far: Effect.map(view, world => world.rows(seen).reduce((best, row) => Math.max(best, row.position.x), 0)) }
    })
  }) {}
  return Node.simulation(Patch, { input: [Pad] })
}
const Patches = patch(Ground)

describe("the cost of confirming a tick that carries a world", () => {
  const open = shared(many(Patches, { room: "patch", seats: 2 }))

  it.effect("runs a predicted tick once when the frames it guessed turn out to be the real ones", () => Effect.gen(function*() {
    const session = yield* open
    session.line.submit(1, "1", push(1))
    runs.count = 0
    session.line.advance()
    expect(runs.count).toBe(1)

    // Both frames of tick 1 arrive, and they are the ones the prediction ran with: the commit cannot differ, so
    // running the tick again and encoding both worlds to prove it would be pure cost.
    session.line.enroll(1, present(["0", "1"]))
    session.line.submit(1, "0", Input.neutral)
    session.line.submit(1, "1", push(1))
    yield* session.confirm(1)
    expect(runs.count).toBe(1)
    expect(session.progress()).toMatchObject({ confirmed: 1, rollbacks: 0, mispredicted: 0 })
  }))

  it.effect("runs it again, once, when a frame contradicts the guess", () => Effect.gen(function*() {
    const session = yield* open
    session.line.submit(1, "1", push(1))
    session.line.advance()
    const predicted = session.read(patch => patch.far)
    // The prediction is ahead of what the peers agree on, and each commit is read by the same contract.
    expect(predicted).toBeGreaterThan(session.confirmed.game.read(patch => patch.far))
    runs.count = 0

    session.line.enroll(1, present(["0", "1"]))
    session.line.submit(1, "0", push(4))
    session.line.submit(1, "1", push(1))
    yield* session.confirm(1)
    expect(runs.count).toBe(1)
    expect(session.confirmed.game.read(patch => patch.far)).toBeGreaterThan(predicted)
    expect(session.progress()).toMatchObject({ rollbacks: 1, mispredicted: 1 })
  }))

  it.effect("leaves a tail that rested on a prediction that held exactly where it was", () => Effect.gen(function*() {
    const session = yield* open
    for (let at = 1; at <= 5; at++) {
      session.line.submit(at, "1", push(1))
      session.line.advance()
    }
    const tip = session.read(patch => patch.far)
    runs.count = 0
    for (let at = 1; at <= 3; at++) {
      session.line.enroll(at, present(["0", "1"]))
      session.line.submit(at, "0", Input.neutral)
      session.line.submit(at, "1", push(1))
    }
    yield* session.confirm(3)
    // Three ticks confirmed and no tick re-run: the predictions already held, and so does everything above them.
    expect(runs.count).toBe(0)
    expect(session.read(patch => patch.far)).toBe(tip)
    expect(session.progress()).toMatchObject({ confirmed: 3, predicted: 5, rollbacks: 0 })
  }))
})

describe("a world in each member of a group", () => {
  class Plot extends Node.Service<Plot>()("Plot", {
    make: Effect.fnUntraced(function*({ name }: { readonly name: string }) {
      const ground = yield* World.add("Ground", Ground, world => void world.spawn(Mover, { position: { x: 0 } }))
      // Every plot hears the message, so the plot it is about is in its data.
      yield* Node.connect(Player.anyone.told(Plant), ({ data: { plot } }) => plot !== name ? Effect.void
        : ground.change(world => void world.spawn(Mover, { position: { x: 7 } })))
      return { movers: Effect.map(ground.view, world => world.rows(seen).length) }
    })
  }) {}
  class Farm extends Node.Service<Farm>()("Farm", {
    make: Effect.fnUntraced(function*() {
      const plots = yield* Node.group("Plots", Plot)
      yield* plots.spawn({ name: "north" })
      yield* plots.spawn({ name: "south" })
      return { movers: Effect.flatMap(plots.all, all => Effect.forEach(all, plot => plot.movers)) }
    })
  }) {}
  const Farms = Node.simulation(Farm, { input: [Pad], accepts: [Plant] })

  it.effect("gives each member its own world", () => Effect.gen(function*() {
    const story = yield* Story.simulate(Farms)
    story.tick()
    expect(story.read(farm => farm.movers)).toEqual([1, 1])
    // The edit belongs to the member that made it. The world of the other one never saw it.
    story.tell(you, new Plant({ plot: "north" }))
    expect(story.read(farm => farm.movers)).toEqual([2, 1])
  }))

  it.effect("saves and restores one world per member", () => Effect.gen(function*() {
    const story = yield* Story.simulate(Farms)
    story.raise(you, new Plant({ plot: "south" }))
    story.tick(2)
    const resumed = yield* Story.simulate(Farms)
    resumed.restore(story.checkpoint())
    expect(resumed.read(farm => farm.movers)).toEqual([1, 2])
  }))
})

describe("restoring a world", () => {
  const Extra = System.define("Extra", { phase: Phase.commit, query: movers })
    .make(({ rows }) => rows.forEach(row => { row.position.x += 0 }))
  const Later = patch(World.define({ components: [Position], systems: [Drift, Extra] }))

  it.effect("refuses a checkpoint whose systems are no longer the ones that saved it", () => Effect.gen(function*() {
    const story = yield* Story.simulate(Patches)
    story.tick(3)
    const resumed = yield* Story.simulate(Later)
    assert.throws(() => resumed.restore(story.checkpoint()), /World layout or version mismatch/)
  }))

  it("leaves the match closed and says why when a page resumes such a checkpoint", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const saved = yield* Story.simulate(Patches)
      saved.tick(2)
      const resume = saved.checkpoint()
      class Dock extends Node.Service<Dock>()("Dock", {
        make: () => Effect.map(Session.add("Sea", Later, { at: Session.here({ resume }) }), sea => ({ sea }))
      }) {}
      const story = yield* Story.run(Browser.node(Dock, h => h.p.children("dock"))).pipe(Effect.provide(Input.layer(PadKeys)))
      yield* story.tick(2)
      expect(yield* story.read(dock => dock.sea.read(patch => patch.far))).toEqual(Option.none())
      const link = yield* story.read(dock => dock.sea.link)
      expect(link).toMatchObject({
        status: "refused", reason: "checkpoint", detail: expect.stringContaining("World layout or version mismatch")
      })
    }))))
})
