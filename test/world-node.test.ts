/** An ECS world that a node holds: it is the node's own, and it is saved, replayed and corrected with the game. */
import { describe, expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Input, Message, Node, Player, Session } from "arcadekit"
import { Component, Field, Phase, Prefab, Query, Resource, System, World } from "arcadekit/ecs"
import { Body, Physics2D, Shape } from "arcadekit/physics/2d"
import { Story } from "arcadekit/testing"
import { Rapier2D } from "@arcadekit/rapier/2d"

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
const you = Player.Id.make("0"), other = Player.Id.make("1")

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

const Tally = System.define("Tally", { phase: Phase.commit, write: { clicks: Clicks }, sends: [Counted], emits: [Moved] })
  .make($ => {
    $.resources.clicks += 1
    $.send(new Counted({ total: $.resources.clicks }))
    $.emit(new Moved({ far: $.resources.clicks }))
  })

const Movers = World.define({ components: [Position], resources: [Clicks], systems: [Push, Drift, Tally] })

/** Holds the world, and a brake that a player can put on it. */
class Track extends Node.Service<Track>()("Track", {
  make: Effect.fnUntraced(function*() {
    const world = yield* World.add("Movers", Movers, world => void world.spawn(Mover, { position: { x: 0 } }))
    const counted = yield* Node.state(0), sizes = yield* Node.state<readonly number[]>([])
    yield* Node.connect(world.heard(Counted), ({ total }) => counted.set(total))
    yield* Node.connect(Node.pressed(Pad.Spawn), Effect.fnUntraced(function*() {
      yield* world.change(world => void world.spawn(Mover, { position: { x: 100 } }))
      const { size } = yield* world.view
      yield* sizes.update(all => [...all, size])
    }))
    return {
      counted: counted.get, sizes: sizes.get, world: world.view,
      at: Effect.map(world.view, world => world.rows(seen).map(row => row.position.x))
    }
  })
}) {}
const Game = Node.simulation(Track, { input: [Pad], emits: [Moved] })

describe("an ECS world in a node", () => {
  it.effect("runs its systems once per tick, and its node hears what they send", () => Effect.gen(function*() {
    const story = yield* Story.simulate(Game)
    story.tick()
    expect(story.read(track => Effect.all([track.at, track.counted]))).toEqual([[1], 1])
    story.tick(2)
    expect(story.read(track => Effect.all([track.at, track.counted]))).toEqual([[3], 3])
    expect(story.emitted.map(({ message }) => message)).toEqual([1, 2, 3].map(far => new Moved({ far })))
  }))

  it.effect("changes when its node says so, and shows the change at once", () => Effect.gen(function*() {
    const story = yield* Story.simulate(Game), before = story.state.game
    story.raise(you, Pad.Spawn)
    story.tick()
    expect(story.read(track => Effect.all([track.at, track.sizes]))).toEqual([[1, 101], [2]])
    // A commit that was kept still shows what it showed.
    expect(before.read(track => track.at)).toEqual([0])
  }))

  it.effect("gives every system the routed actions of each member", () => Effect.gen(function*() {
    const story = yield* Story.simulate(Game, { roster: [you, other] })
    story.hold(you, Pad.Push, 1)
    story.hold(other, Pad.Push, 0.5)
    story.tick()
    // 1 from Drift, plus 1 + 0.5 quantized to four steps from Push.
    expect(story.read(track => track.at)).toEqual([2.5])
  }))

  it.effect("gets no action that another node holds back", () => Effect.gen(function*() {
    class Gate extends Node.Service<Gate>()("Gate", { make: () => Node.capture([Pad.Push], you) }) {}
    class Yard extends Node.Service<Yard>()("Yard", {
      make: Effect.fnUntraced(function*() {
        yield* Gate.add("Gate")
        return yield* Track.add("Track")
      })
    }) {}
    const story = yield* Story.simulate(Node.simulation(Yard, { input: [Pad], emits: [Moved] }), { roster: [you, other] })
    story.hold(you, Pad.Push, 1)
    story.hold(other, Pad.Push, 0.5)
    story.tick()
    expect(story.read(track => track.at)).toEqual([1.5])
  }))

  it.effect("is saved, restored and replayed with the game", () => Effect.gen(function*() {
    const story = yield* Story.simulate(Game)
    story.raise(you, Pad.Spawn)
    story.tick(4)
    const checkpoint = story.checkpoint()
    story.tick(3)

    const resumed = yield* Story.simulate(Game)
    resumed.restore(checkpoint)
    expect(resumed.read(track => track.at)).toEqual([4, 104])
    resumed.tick(3)
    expect(resumed.checkpoint()).toBe(story.checkpoint())
  }))

  it.effect("saves what JSON cannot hold as it is, in its components and its resources", () => Effect.gen(function*() {
    const Purse = Component.value("Purse", Schema.Struct({ coins: Schema.BigInt, limit: Schema.NullOr(Schema.Number) }))
    const Bank = Resource.make("Bank", Schema.Struct({ coins: Schema.BigInt, rate: Schema.Number }), () => ({ coins: 5n, rate: Infinity }))
    const Holder = Prefab.make("Holder", { purse: Purse })
    const holders = Query.make({ read: { purse: Purse } })
    const Pay = System.define("Pay", { phase: Phase.commit, write: { bank: Bank } })
      .make($ => { $.resources.bank = { ...$.resources.bank, coins: $.resources.bank.coins + 1n } })
    const Money = World.define({ components: [Purse], resources: [Bank], systems: [Pay] })
    class Town extends Node.Service<Town>()("Town", {
      make: Effect.fnUntraced(function*() {
        return yield* World.add("Money", Money, world => {
          world.spawn(Holder, { purse: { coins: 3n, limit: Infinity } })
          world.spawn(Holder, { purse: { coins: 4n, limit: null } })
        })
      })
    }) {}
    const Economy = Node.simulation(Town)
    const story = yield* Story.simulate(Economy), resumed = yield* Story.simulate(Economy)
    story.tick(2)
    const checkpoint = story.checkpoint()
    resumed.tick(5)
    resumed.restore(checkpoint)
    expect(resumed.checkpoint()).toBe(checkpoint)
    const world = resumed.read(town => town.view)
    expect(world.resource(Bank)).toEqual({ coins: 7n, rate: Infinity })
    expect(world.rows(holders).map(row => row.purse)).toEqual([{ coins: 3n, limit: Infinity }, { coins: 4n, limit: null }])
  }))

  it("is corrected when a late frame contradicts what was predicted", () =>
    Effect.runSync(Effect.scoped(Effect.gen(function*() {
      const peer = Session.run(Session.online(Game, { room: "track", seats: 2 }), { role: "client", authority: "0" })
      const session = yield* peer, prompt = yield* peer
      const push = (value: number): Input.Frame => ({ actions: { [Pad.Push.id]: value }, groups: [], messages: [] })
      // The client predicts four ticks of its own pushing while the authority's frames are still in flight.
      for (let at = 1; at <= 4; at++) {
        session.line.submit(at, "1", push(1))
        session.line.advance()
      }
      const predicted = session.read(track => track.at)[0]!
      // The truth: the authority pushed too, so every mover travelled further than this peer guessed.
      for (const { line, confirm } of [session, prompt]) {
        for (let at = 1; at <= 4; at++) {
          line.enroll(at, ["0", "1"])
          line.submit(at, "0", push(1))
          line.submit(at, "1", push(1))
        }
        yield* confirm(4)
      }
      expect(session.confirmed.game.read(track => track.at)[0]).toBeGreaterThan(predicted)
      // It ends exactly where a peer is that never had to guess.
      expect(session.checkpoint()).toBe(prompt.checkpoint())
      // The first correction runs the tail again, so only tick 1 was ever mispredicted.
      expect(session.progress().mispredicted).toBe(1)
      expect(session.progress().rollbacks).toBeGreaterThan(0)
    }))))

  it.effect("refuses a system that reads or emits what the game does not list", () => Effect.gen(function*() {
    expect(String(yield* Effect.exit(Effect.suspend(() => Story.simulate(Node.simulation(Track, { emits: [Moved] }) as never)))))
      .toContain("The game does not list Drive.Push in input, which Push reads")
    expect(String(yield* Effect.exit(Effect.suspend(() => Story.simulate(Node.simulation(Track, { input: [Pad] }) as never)))))
      .toContain("The game does not list Moved in emits, which Tally emits")
  }))

  it("runs a solver of its own, and reports what it touches", () => Effect.runPromise(Effect.provide(Effect.gen(function*() {
    const physics = World.define(Physics2D.define({ gravity: { x: 0, y: -9.81 }, substeps: 2 }))
    class Landing extends Node.Service<Landing>()("Landing", {
      make: Effect.fnUntraced(function*() {
        const world = yield* World.add("Ball", physics, world => {
          world.spawn(Body.prefab, Body.at(Body.fixed({ shape: Shape.box(12, 0.5) }), { x: 0, y: -0.25 }))
          world.spawn(Body.prefab, Body.at(Body.dynamic({ shape: Shape.circle(0.25), ccd: true }), { x: 0, y: 2 }))
        })
        const landed = yield* Node.state(0)
        yield* Node.connect(world.heard(Physics2D.Contact), ({ phase }) => phase === "begin" ? landed.update(n => n + 1) : Effect.void)
        return landed.get
      })
    }) {}
    const Fall = Node.simulation(Landing), story = yield* Story.simulate(Fall)
    story.tick(10)
    const checkpoint = story.checkpoint()
    story.tick(80)
    expect(story.read(landed => landed)).toBeGreaterThan(0)
    const again = yield* Story.simulate(Fall)
    again.restore(checkpoint)
    again.tick(80)
    expect(again.checkpoint()).toBe(story.checkpoint())
  }), Rapier2D.layer)))
})
