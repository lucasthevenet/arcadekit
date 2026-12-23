/**
 * What a world costs and what it keeps: a prediction that still holds is not run again, a keyed scene gets one world
 * per member, a dropped transition never reaches the world, and a checkpoint whose systems moved on is refused.
 */
import { strict as assert } from "node:assert"
import { Effect, Schema } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Message, Player, Scene, Session } from "arcadekit"
import { Component, Field, Phase, Prefab, Query, System, World } from "arcadekit/ecs"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"

const Position = Component.struct("Position", { x: Field.f32() })
const Mover = Prefab.make("Mover", { position: Position })
const movers = Query.make({ write: { position: Position } })
const seen = Query.make({ read: { position: Position } })

const Pad = Input.actions("world-rollback", { push: Input.axis([Input.keys("KeyA", "KeyD")], { steps: 4 }) })
const push = (value: number): Input.Frame => ({ actions: { [Pad.push.id]: value }, groups: [], messages: [] })

class Spawn extends Message.player("Spawn") {}

/** Counts its own runs, so a tick that runs twice is visible from outside the simulation. */
const runs = { count: 0 }
const Drift = System.define("Drift", { phase: Phase.motion, query: movers, actions: { push: Pad.push } })
  .make(({ rows, seats }) => {
    runs.count++
    const total = seats.reduce((sum, seat) => sum + seat.input.push, 0)
    rows.forEach(row => { row.position.x += 1 + total })
  })

const world = World.define({ components: [Position], systems: [Drift] })

const Patch = Scene.simulation({
  name: "Patch",
  world,
  input: { push: Pad.push },
  model: Schema.Struct({ far: Schema.Finite }),
  messages: [Spawn]
})
const PatchLogic = Patch.logic({
  init: ({ world }) => {
    world.spawn(Mover, { position: { x: 0 } })
    return { far: 0 }
  },
  update: { Spawn: $ => $.write(world => void world.spawn(Mover, { position: { x: 50 } })) },
  step: $ => $.evolve({ far: $.world.rows(seen).reduce((best, row) => Math.max(best, row.position.x), 0) })
})

describe("the cost of confirming a tick that carries a world", () => {
  it.effect("runs a predicted tick once when the frames it guessed turn out to be the real ones", () => Effect.gen(function*() {
    const session = yield* Session.run(Session.online(PatchLogic, { room: "patch", seats: 2 }), {
      role: "client", authority: "0"
    })
    session.line.submit(1, "1", push(1))
    runs.count = 0
    session.line.advance()
    expect(runs.count).toBe(1)

    // Both frames of tick 1 arrive, and they are the ones the prediction ran with: the commit cannot differ, so
    // running the tick again and encoding both worlds to prove it would be pure cost.
    session.line.enroll(1, ["0", "1"])
    session.line.submit(1, "0", Input.neutral)
    session.line.submit(1, "1", push(1))
    yield* session.confirm(1)
    expect(runs.count).toBe(1)
    expect(session.progress()).toMatchObject({ confirmed: 1, rollbacks: 0, mispredicted: 0 })
  }))

  it.effect("runs it again, once, when a frame contradicts the guess", () => Effect.gen(function*() {
    const session = yield* Session.run(Session.online(PatchLogic, { room: "patch", seats: 2 }), {
      role: "client", authority: "0"
    })
    session.line.submit(1, "1", push(1))
    session.line.advance()
    const predicted = session.model(Patch)!.far
    // The prediction is ahead of what the peers agree on, and each commit is read by the same contract.
    expect(predicted).toBeGreaterThan(Session.at(session.confirmed).model(Patch)!.far)
    runs.count = 0

    session.line.enroll(1, ["0", "1"])
    session.line.submit(1, "0", push(4))
    session.line.submit(1, "1", push(1))
    yield* session.confirm(1)
    expect(runs.count).toBe(1)
    expect(Session.at(session.confirmed).model(Patch)!.far).toBeGreaterThan(predicted)
    expect(session.progress()).toMatchObject({ rollbacks: 1, mispredicted: 1 })
  }))

  it.effect("leaves a tail that rested on a prediction that held exactly where it was", () => Effect.gen(function*() {
    const session = yield* Session.run(Session.online(PatchLogic, { room: "patch", seats: 2 }), {
      role: "client", authority: "0"
    })
    for (let at = 1; at <= 5; at++) {
      session.line.submit(at, "1", push(1))
      session.line.advance()
    }
    const tip = (session.state.nodes.at(-1)!.model as { far: number }).far
    runs.count = 0
    for (let at = 1; at <= 3; at++) {
      session.line.enroll(at, ["0", "1"])
      session.line.submit(at, "0", Input.neutral)
      session.line.submit(at, "1", push(1))
    }
    yield* session.confirm(3)
    // Three ticks confirmed and no tick re-run: the predictions already held, and so does everything above them.
    expect(runs.count).toBe(0)
    expect((session.state.nodes.at(-1)!.model as { far: number }).far).toBe(tip)
    expect(session.progress()).toMatchObject({ confirmed: 3, predicted: 5, rollbacks: 0 })
  }))
})

describe("a world on a keyed scene", () => {
  const Plot = Scene.simulation({
    name: "Plot",
    key: Schema.String,
    world,
    input: { push: Pad.push },
    model: Schema.Struct({ movers: Schema.Int }),
    messages: [Spawn]
  })
  const PlotLogic = Plot.logic({
    init: ({ world }) => {
      world.spawn(Mover, { position: { x: 0 } })
      return { movers: 1 }
    },
    update: { Spawn: $ => $.write(world => void world.spawn(Mover, { position: { x: 7 } })) },
    step: $ => $.evolve({ movers: $.world.rows(seen).length })
  })
  const Rows = Scene.simulation({ name: "Rows" })
  const RowsLogic = Rows.logic({
    children: () => ({ plots: ["north", "south"].map(key => Scene.child(PlotLogic, { key })) })
  })

  it.effect("gives each member its own world", () => Effect.gen(function*() {
    const story = yield* Story.simulate(RowsLogic)
    story.tick()
    expect(story.model(Plot, "north")).toEqual({ movers: 1 })
    expect(story.model(Plot, "south")).toEqual({ movers: 1 })

    story.submit(Player.Id.make("0"), Plot, new Spawn(), "north")
    story.tick()
    // The edit belongs to the member it was sent to; its sibling's world never saw it.
    expect(story.model(Plot, "north")).toEqual({ movers: 2 })
    expect(story.model(Plot, "south")).toEqual({ movers: 1 })
  }))

  it.effect("saves and restores one world per member", () => Effect.gen(function*() {
    const story = yield* Story.simulate(RowsLogic)
    story.submit(Player.Id.make("0"), Plot, new Spawn(), "south")
    story.tick(2)
    const checkpoint = story.checkpoint()

    const resumed = yield* Story.simulate(RowsLogic)
    resumed.restore(checkpoint)
    expect(resumed.model(Plot, "north")).toEqual({ movers: 1 })
    expect(resumed.model(Plot, "south")).toEqual({ movers: 2 })
  }))
})

describe("restoring a world", () => {
  it.effect("refuses a checkpoint whose systems are no longer the ones that saved it", () => Effect.gen(function*() {
    const story = yield* Story.simulate(PatchLogic)
    story.tick(3)
    const checkpoint = story.checkpoint()

    const Extra = System.define("Extra", { phase: Phase.commit, query: movers })
      .make(({ rows }) => rows.forEach(row => { row.position.x += 0 }))
    const changed = World.define({ components: [Position], systems: [Drift, Extra] })
    const Later = Scene.simulation({
      name: "Patch",
      world: changed,
      input: { push: Pad.push },
      model: Schema.Struct({ far: Schema.Finite }),
      messages: [Spawn]
    })
    const LaterLogic = Later.logic({
      init: ({ world }) => {
        world.spawn(Mover, { position: { x: 0 } })
        return { far: 0 }
      },
      update: { Spawn: $ => $ },
      step: $ => $
    })

    const resumed = yield* Story.simulate(LaterLogic)
    assert.throws(() => resumed.restore(checkpoint), /World layout or version mismatch/)
  }))

  it("leaves the session unmounted and says why when a tree resumes such a checkpoint", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const saved = yield* Story.simulate(PatchLogic)
      saved.tick(2)
      const checkpoint = saved.checkpoint()

      const bare = World.define({ components: [Position], systems: [] })
      const Other = Scene.simulation({ name: "Patch", world: bare, model: Schema.Struct({ far: Schema.Finite }) })
      const OtherLogic = Other.logic({
        init: ({ world }) => {
          world.spawn(Mover, { position: { x: 0 } })
          return { far: 0 }
        }
      })
      const Dock = Scene.local({ name: "Dock" })
      const DockLogic = Dock.logic({ children: () => ({ sea: Session.local(OtherLogic, { resume: checkpoint }) }) })

      const story = yield* Story.run(Browser.scene(DockLogic).make({ view: h => h.p.children("dock") }))
      yield* story.tick(2)
      expect(yield* story.model(Other)).toBeUndefined()
      const link = (yield* story.view(Dock))?.links.get("sea")
      expect(link?.status).toBe("rejected")
      expect(link?.reason).toContain("World layout or version mismatch")
    }))))
})

describe("a transition the handler drops", () => {
  it.effect("never reaches the world, and is a tick failure rather than a silent loss", () => Effect.gen(function*() {
    const Loose = Scene.simulation({
      name: "Loose",
      world,
      input: { push: Pad.push },
      model: Schema.Struct({ far: Schema.Finite }),
      messages: [Spawn]
    })
    const LooseLogic = Loose.logic({
      init: ({ world }) => {
        world.spawn(Mover, { position: { x: 0 } })
        return { far: 0 }
      },
      update: {
        // The write goes into one transition and the handler returns another, so the spawn would be lost.
        Spawn: $ => {
          $.write(world => void world.spawn(Mover, { position: { x: 900 } }))
          return $.evolve({ far: 1 })
        }
      },
      step: $ => $.evolve({ far: $.world.rows(seen).reduce((best, row) => Math.max(best, row.position.x), 0) })
    })

    const story = yield* Story.simulate(LooseLogic)
    story.submit(Player.Id.make("0"), Loose, new Spawn())
    assert.throws(() => story.tick(), /Loose\..* discarded a transition/)
  }))
})
