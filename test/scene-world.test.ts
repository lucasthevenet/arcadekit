/** An ECS world inside a kernel simulation scene: it is the scene's own, and it is saved, replayed and corrected. */
import { strict as assert } from "node:assert"
import { describe, expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Input, Message, Player, Scene, Session } from "arcadekit"
import { Component, Field, Phase, Prefab, Query, Resource, System, World } from "arcadekit/ecs"
import { Story } from "arcadekit/testing"

const Position = Component.struct("Position", { x: Field.f32() })
const Mover = Prefab.make("Mover", { position: Position })
const movers = Query.make({ write: { position: Position } })
const seen = Query.make({ read: { position: Position } })
const Clicks = Resource.make("Clicks", Schema.Int, () => 0)

const Pad = Input.actions("Drive", {
  Push: Input.axis([Input.keys("KeyA", "KeyD")], { steps: 4 }),
  Honk: Input.button([Input.key("KeyH")]),
  Spawn: Input.button()
})
const you = Player.Id.make("0")

class Moved extends Message.make("Moved", { far: Schema.Finite }) {}
class Counted extends Message.make("Counted", { total: Schema.Int }) {}

const Drift = System.define("Drift", { phase: Phase.motion, query: movers })
  .make(({ rows }) => { rows.forEach(row => { row.position.x += 1 }) })

/** One entry per roster slot: a system reads each member's own actions. */
const Push = System.define("Push", { phase: Phase.intent, query: movers, actions: { Push: Pad.Push } })
  .make(({ rows, seats }) => {
    const total = seats.reduce((sum, seat) => sum + seat.input.Push, 0)
    rows.forEach(row => { row.position.x += total })
  })

const Tally = System.define("Tally", { phase: Phase.commit, write: { clicks: Clicks }, sends: [Counted] })
  .make($ => {
    $.resources.clicks += 1
    $.send(new Counted({ total: $.resources.clicks }))
  })

const world = World.define({ components: [Position], resources: [Clicks], systems: [Push, Drift, Tally] })

const Track = Scene.simulation({
  name: "Track",
  world,
  input: Pad,
  model: Schema.Struct({ far: Schema.Finite, counted: Schema.Int, movers: Schema.Int }),
  accepts: [Counted],
  emits: [Moved],
  shares: ({ model }) => ({ far: model.far })
})

const TrackLogic = Track.logic({
  init: ({ world }) => {
    world.spawn(Mover, { position: { x: 0 } })
    return { far: 0, counted: 0, movers: 1 }
  },
  on: {
    // The edit lands once this transition is the one the handler keeps, so `$.world` still shows the tick's start.
    Spawn: $ => $.write(world => void world.spawn(Mover, { position: { x: 100 } }))
      .evolve({ movers: () => $.world.rows(seen).length + 1 }),
    Counted: ($, { total }) => $.evolve({ counted: total })
  },
  step: $ => {
    const far = $.world.rows(seen).reduce((best, row) => Math.max(best, row.position.x), 0)
    return far === $.model.far ? $.evolve({ far }) : $.evolve({ far }).emit(new Moved({ far }))
  }
})

/** A listener outside the scene can only ever see what `shares` projects. */
const Watch = Scene.simulation({ name: "Watch", model: Schema.Struct({ heard: Schema.Int, keys: Schema.Array(Schema.String) }) })
const WatchLogic = Watch.logic({
  uses: [Track],
  init: () => ({ heard: 0, keys: [] }),
  on: { Track: { Moved: $ => $.evolve({ heard: n => n + 1, keys: () => Object.keys($.get(Track) ?? {}) }) } }
})

const Field_ = Scene.simulation({ name: "Field" })
const FieldLogic = Field_.logic({
  children: () => ({ track: Scene.child(TrackLogic), watch: Scene.child(WatchLogic) })
})

describe("an ECS world in a kernel simulation scene", () => {
  it.effect("runs its systems in round 0, around the messages and the step", () => Effect.gen(function*() {
    const story = yield* Story.simulate(FieldLogic)
    story.tick()
    // Drift moved the one mover by 1, and `Tally` sent `Counted` to the scene it runs in.
    expect(story.model(Track)).toEqual({ far: 1, counted: 1, movers: 1 })
    story.tick(2)
    expect(story.model(Track)).toEqual({ far: 3, counted: 3, movers: 1 })
  }))

  it.effect("edits the world only when the handler's transition is the one it keeps", () => Effect.gen(function*() {
    const story = yield* Story.simulate(FieldLogic)
    story.raise(you, Pad.Spawn)
    story.tick()
    expect(story.model(Track)?.movers).toBe(2)
    expect(story.model(Track)?.far).toBe(101)
  }))

  it.effect("gives every system the routed actions of each member", () => Effect.gen(function*() {
    const story = yield* Story.simulate(FieldLogic, { roster: [you, Player.Id.make("1")] })
    story.hold(you, Pad.Push, 1)
    story.hold(Player.Id.make("1"), Pad.Push, 0.5)
    story.tick()
    // 1 from Drift, plus 1 + 0.5 quantized to four steps from Push.
    expect(story.model(Track)?.far).toBeCloseTo(2.5, 5)
  }))

  it.effect("keeps the world inside the scene: `shares` projects the model alone", () => Effect.gen(function*() {
    const story = yield* Story.simulate(FieldLogic)
    story.tick(2)
    expect(story.model(Watch)).toEqual({ heard: 2, keys: ["far"] })
  }))

  it.effect("saves, restores and replays the world with its node", () => Effect.gen(function*() {
    const story = yield* Story.simulate(FieldLogic)
    story.raise(you, Pad.Spawn)
    story.tick(4)
    const checkpoint = story.checkpoint()
    const far = story.model(Track)?.far
    story.tick(3)
    const later = story.state

    const resumed = yield* Story.simulate(FieldLogic)
    resumed.restore(checkpoint)
    expect(resumed.model(Track)?.far).toBe(far)
    resumed.tick(3)
    expect(resumed.model(Track)).toEqual(story.model(Track))
    expect(resumed.state.nodes.map(node => node.path)).toEqual(later.nodes.map(node => node.path))
  }))

  it.effect("saves what JSON cannot hold as it is, in its components and its resources", () => Effect.gen(function*() {
    const Purse = Component.value("Purse", Schema.Struct({ coins: Schema.BigInt, limit: Schema.NullOr(Schema.Number) }))
    const Bank = Resource.make("Bank", Schema.Struct({ coins: Schema.BigInt, rate: Schema.Number }), () => ({ coins: 5n, rate: Infinity }))
    const Holder = Prefab.make("Holder", { purse: Purse })
    const holders = Query.make({ read: { purse: Purse } })
    const Pay = System.define("Pay", { phase: Phase.commit, write: { bank: Bank } })
      .make($ => { $.resources.bank = { ...$.resources.bank, coins: $.resources.bank.coins + 1n } })
    const Town = Scene.simulation({
      name: "Town", world: World.define({ components: [Purse], resources: [Bank], systems: [Pay] })
    })
    const TownLogic = Town.logic({
      init: ({ world }) => {
        world.spawn(Holder, { purse: { coins: 3n, limit: Infinity } })
        world.spawn(Holder, { purse: { coins: 4n, limit: null } })
        return {}
      }
    })
    const story = yield* Story.simulate(TownLogic), resumed = yield* Story.simulate(TownLogic)
    story.tick(2)
    const checkpoint = story.checkpoint()
    resumed.tick(5)
    resumed.restore(checkpoint)
    expect(resumed.checkpoint()).toBe(checkpoint)
    const world = resumed.world(Town)!
    expect(world.resource(Bank)).toEqual({ coins: 7n, rate: Infinity })
    expect(world.rows(holders).map(row => row.purse)).toEqual([{ coins: 3n, limit: Infinity }, { coins: 4n, limit: null }])
  }))

  it("corrects a predicted world when a late frame contradicts it", () =>
    Effect.runSync(Effect.scoped(Effect.gen(function*() {
      const session = yield* Session.run(Session.online(FieldLogic, { room: "track", seats: 2 }), {
        role: "client", authority: "0"
      })
      const push = (value: number): Input.Frame => ({ actions: { [Pad.Push.id]: value }, groups: [], messages: [] })
      // The client predicts four ticks of its own pushing while the authority's frames are still in flight.
      for (let at = 1; at <= 4; at++) {
        session.line.submit(at, "1", push(1))
        session.line.advance()
      }
      const predicted = (session.state.nodes.find(node => node.path.endsWith("/Track"))!.model as { far: number }).far
      // The truth: the authority pushed too, so every mover travelled further than this peer guessed.
      for (let at = 1; at <= 4; at++) {
        session.line.enroll(at, ["0", "1"])
        session.line.submit(at, "0", push(1))
        session.line.submit(at, "1", push(1))
      }
      yield* session.confirm(4)
      const confirmed =
        (session.confirmed.nodes.find(node => node.path.endsWith("/Track"))!.model as { far: number }).far
      expect(confirmed).toBeGreaterThan(predicted)
      // The first correction re-runs the tail, so only tick 1 was ever mispredicted.
      expect(session.progress().mispredicted).toBe(1)
      expect(session.progress().rollbacks).toBeGreaterThan(0)
    }))))

  it.effect("notices a world that a rollback changed, even when the models agree", () => Effect.gen(function*() {
    const bare = World.define({ components: [Position], systems: [Push] })
    const Quiet = Scene.simulation({ name: "Quiet", world: bare, input: { Push: Pad.Push } })
    const QuietLogic = Quiet.logic({
      init: ({ world }) => {
        world.spawn(Mover, { position: { x: 0 } })
        return {}
      }
    })
    const session = yield* Session.run(Session.online(QuietLogic, { room: "quiet", seats: 2 }), {
      role: "client", authority: "0"
    })
    const push = (value: number): Input.Frame => ({ actions: { [Pad.Push.id]: value }, groups: [], messages: [] })
    session.line.submit(1, "1", push(0))
    session.line.advance()
    session.line.enroll(1, ["0", "1"])
    session.line.submit(1, "0", push(1))
    session.line.submit(1, "1", push(0))
    yield* session.confirm(1)
    // The model is empty, so only the world can tell the corrected tick from the predicted one.
    expect(session.progress().mispredicted).toBe(1)
  }))

  it.effect("refuses a world on a local scene and a system that reads an action the scene does not list", () => Effect.gen(function*() {
    assert.throws(() => Scene.local({ name: "Shelf", world } as never), /Only a simulation scene/)
    // A scene that declares no world has no `$.write`. Reaching for one anyway is a tick failure, never a silent drop.
    const Bare = Scene.simulation({ name: "Bare", input: { Spawn: Pad.Spawn }, model: Schema.Struct({ n: Schema.Int }) })
    const BareLogic = Bare.logic({
      init: () => ({ n: 0 }),
      on: { Spawn: ($: { readonly write: (change: () => undefined) => unknown }) => $.write(() => undefined) }
    } as never)
    const bare = yield* Story.simulate(BareLogic)
    bare.raise(you, Pad.Spawn)
    assert.throws(() => bare.tick(), /has no world to write/)
    const Hidden = System.define("Hidden", { phase: Phase.input, actions: { Honk: Pad.Honk } }).make(() => {})
    const unlisted = World.define({ components: [Position], systems: [Hidden] })
    assert.throws(
      () => Scene.simulation({ name: "Quiet", world: unlisted }).logic({}),
      /does not list Drive\.Honk/
    )
  }))

  it.effect("a headless story reads the committed world of a node", () => Effect.gen(function*() {
    const story = yield* Story.simulate(TrackLogic)
    story.tick()
    // `model` only ever shows what the scene chose to project; the rows themselves need the world.
    const before = story.world(Track)
    assert.ok(before, "the node declares a world, so the story has one")
    expect(before.rows(seen).map(row => row.position.x)).toEqual([1])
    story.raise(you, Pad.Spawn)
    story.tick()
    const after = story.world(Track)
    assert.ok(after)
    // Two movers now, each advanced by Drift, which no field of the model records.
    expect(after.rows(seen).map(row => row.position.x).sort((a, b) => a - b)).toEqual([2, 101])
    // A node that declared no world reads `undefined`, as does a contract that is not in this tree at all.
    expect(story.world(Watch)).toBe(undefined)
    expect(story.world(Scene.simulation({ name: "Elsewhere" }))).toBe(undefined)
  }))
})
