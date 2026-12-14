import { strict as assert } from "node:assert"
import { test } from "node:test"
import { Deferred, Effect, Fiber, Schema, type Scope, Stream } from "effect"
import { Game, Input, Policy, Scene, Tick } from "arcadekit"
import { Multiplayer } from "arcadekit/multiplayer"
import { Query, World } from "arcadekit/ecs"
import { Body, Physics2D, Rapier2D, Shape } from "arcadekit/physics2d"
import { Replay } from "arcadekit/replay"
import { Dash, Dashed, Race, Track } from "../examples/multiplayer.ts"

const run = <E>(program: Effect.Effect<void, E, Scope.Scope>) =>
  Effect.runPromise(Effect.scoped(program).pipe(Effect.timeout("10 seconds")))
const options = { match: "one", seed: 17 }
const pair = Effect.gen(function*() {
  const host = yield* Multiplayer.host(Race, {}, options)
  const snapshot = yield* host.snapshot
  const coral = yield* Multiplayer.client(Race, "coral", snapshot)
  const mint = yield* Multiplayer.client(Race, "mint", snapshot)
  return { host, coral, mint }
})

test("late inputs replace only the dependent suffix and matching actual controls pin their tick", () =>
  run(Effect.gen(function*() {
    const { host, coral, mint } = yield* pair
    const first = yield* mint.step({ input: { move: 1 }, commands: ["dash"] })
    const second = yield* mint.step()
    const local = yield* coral.step({ input: { move: -1 } })
    yield* coral.step({ input: { move: 1 } })
    yield* coral.step({ input: { move: 1 } })
    for (let i = 0; i < 3; i++) yield* host.step()
    const before = yield* host.read(s => s.predicted)
    assert.equal((yield* host.receive("mint", second.packet)).rollback, undefined)
    assert.equal(yield* host.read(s => s.predicted), before)
    const corrected = yield* host.receive("mint", first.packet)
    assert.deepEqual(corrected.rollback, { from: 1, through: 3 })
    assert.equal((yield* host.receive("mint", first.packet))._tag, "Duplicate")
    assert.equal(yield* host.read(s => s.predicted.model.mint), first.frame.state.model.mint)
    yield* host.receive("coral", local.packet)
    const firstFrame = yield* host.confirm()
    const applied = yield* coral.receive(firstFrame)
    assert.deepEqual(applied.rollback, { from: 1, through: 3 })
    assert.equal(yield* coral.read(s => s.predicted.model.coral), 1)
    assert.equal(yield* coral.read(s => s.predicted.model.mint), first.frame.state.model.mint + 2)
    const next = yield* coral.receive(yield* host.confirm())
    assert.deepEqual(next.rollback, { from: 2, through: 3 })
    yield* coral.receive(yield* host.confirm())
    assert.equal(yield* coral.checkpoint, yield* host.checkpoint)
    assert.equal((yield* host.receive("mint", second.packet))._tag, "Stale")
    assert.equal((yield* coral.receive(firstFrame))._tag, "Stale")
    assert.ok((yield* Effect.flip(host.confirm())) instanceof Multiplayer.NothingToConfirm)
  })))

test("matching inputs reuse predictions, commands last one tick and reordering waits for a contiguous prefix", () =>
  run(Effect.gen(function*() {
    const { host, coral, mint } = yield* pair
    const one = yield* coral.step({ input: { move: 1 }, commands: ["dash"] })
    const two = yield* coral.step({ input: { move: 1 } })
    assert.equal(two.frame.receipts.length, 0)
    assert.equal((yield* host.receive("coral", one.packet))._tag, "Buffered")
    assert.equal((yield* host.receive("coral", one.packet))._tag, "Duplicate")
    const frame = yield* host.step()
    assert.deepEqual(frame.missing, ["mint"])
    assert.equal((yield* host.step()).frame.receipts.length, 0)
    const first = yield* host.confirm()
    const second = yield* host.confirm()
    assert.equal((yield* coral.receive(second))._tag, "Buffered")
    assert.equal((yield* coral.receive(second))._tag, "Duplicate")
    assert.equal(yield* coral.read(s => s.confirmed.tick), 0)
    assert.deepEqual(yield* coral.receive(first), { _tag: "Applied", confirmed: 2, predicted: 2, rollback: undefined })
    assert.equal(yield* coral.read(s => s.confirmed), two.frame.state)
    // A client that has never predicted can also catch up from the same frames.
    yield* mint.receive(second)
    yield* mint.receive(first)
    assert.equal(yield* mint.checkpoint, yield* host.checkpoint)
    assert.equal(yield* mint.read(s => s.rollbacks), 0)
    const late = yield* Multiplayer.client(Race, "mint", yield* host.snapshot)
    const forecast = yield* late.step()
    assert.equal(forecast.frame.input.coral, 1)
    assert.equal(forecast.frame.receipts.length, 0)
    assert.deepEqual(forecast.frame.state.model, (yield* host.step()).frame.state.model)
  })))

test("deterministic packet jitter converges against an independent in-order simulation and identical replay", () =>
  run(Effect.gen(function*() {
    const { host, coral, mint } = yield* pair
    const authority = yield* Replay.record(host)
    const observed = yield* Replay.record(coral)
    let reference = Track.initial({}, { seed: options.seed })
    for (let group = 0; group < 30; group++) {
      const inputs: [typeof Race.players[number], string][] = []
      for (let i = 1; i <= 6; i++) {
        const tick = group * 6 + i
        const actions: Dash[] = []
        const input = { coral: 0, mint: 0 }
        for (const [player, client] of [["coral", coral], ["mint", mint]] as const) {
          const move = ((tick * (player === "coral" ? 3 : 7)) % 11 - 5) / 5
          input[player] = move
          const dash = tick % (player === "coral" ? 10 : 15) === 1
          if (dash) actions.push(new Dash({ player }))
          const result = yield* client.step({ input: { move }, commands: dash ? ["dash"] : [] })
          inputs.push([player, result.packet])
        }
        reference = Track.step(reference, { actions, input }).state
        yield* host.step()
      }
      for (const [player, packet] of inputs.reverse()) yield* host.receive(player, packet)
      assert.equal(Track.checkpoint(yield* host.read(s => s.predicted)), Track.checkpoint(reference))
      const frames: string[] = []
      for (let i = 0; i < 6; i++) frames.push(yield* host.confirm())
      for (const i of [3, 1, 0, 1, 2, 5, 4, 5]) yield* coral.receive(frames[i]!)
      for (const packet of frames.reverse()) yield* mint.receive(packet)
      assert.equal(yield* host.checkpoint, Track.checkpoint(reference))
      assert.equal(yield* coral.checkpoint, yield* host.checkpoint)
      assert.equal(yield* mint.checkpoint, yield* host.checkpoint)
    }
    const tape = yield* observed.stop
    assert.equal(Replay.diff(yield* authority.stop, tape), undefined)
    assert.equal(tape.ticks.length, 180)
    assert.equal((yield* Replay.verify(Race.game, tape)).checkpoint, Track.checkpoint(reference))
    assert.ok((yield* coral.read(s => s.rollbacks)) > 0)
  })))

test("only confirmed events reach streams and only the host runs policies, even after multiple rewinds", () =>
  run(Effect.gen(function*() {
    const delivered: unknown[] = []
    const done = yield* Deferred.make<void>()
    const policy = Policy.on(Track, Dashed).make(({ event, confirmation }) => Effect.gen(function*() {
      delivered.push({ player: event.player, ...confirmation })
      if (delivered.length === 2) yield* Deferred.succeed(done, undefined)
    }))
    const rules = Multiplayer.define(Race.game.pipe(Game.withPolicy(policy)), Race)
    const host = yield* Multiplayer.host(rules, {}, options)
    const snapshot = yield* host.snapshot
    const mint = yield* Multiplayer.client(rules, "mint", snapshot)
    const coral = yield* Multiplayer.client(rules, "coral", snapshot)
    const events = yield* Effect.forkScoped(Stream.runCollect(mint.events), { startImmediately: true })
    const frames = yield* Effect.forkScoped(Stream.runCollect(mint.frames), { startImmediately: true })
    const tape = yield* Replay.record(host)
    // Reverse arrival order. Each re-simulation must use roster order, including the rejected command.
    const m = yield* mint.step({ commands: ["dash", "dash"] })
    const c = yield* coral.step({ commands: ["dash"] })
    yield* host.step()
    yield* host.receive("mint", m.packet)
    yield* host.receive("coral", c.packet)
    yield* Effect.yieldNow
    assert.deepEqual(delivered, [])
    assert.equal((yield* tape.snapshot).endTick, 0)
    const packet = yield* host.confirm()
    yield* mint.receive(packet)
    yield* mint.receive(packet)
    yield* coral.receive(packet)
    yield* Deferred.await(done)
    yield* mint.stop
    yield* Effect.yieldNow
    assert.deepEqual(delivered, [
      { player: "coral", tick: 1, index: 0, instance: 0 },
      { player: "mint", tick: 1, index: 1, instance: 0 }
    ])
    const confirmed = yield* Fiber.join(events)
    assert.deepEqual(confirmed.map(e => e.event.player), ["coral", "mint"])
    const results = yield* Fiber.join(frames)
    assert.equal(results.length, 1)
    assert.deepEqual(results[0]!.receipts.map(r => r._tag), ["Accepted", "Accepted", "Rejected"])
    const receipts = (yield* tape.stop).ticks[0]!.frames[0]!.receipts
    assert.deepEqual(receipts.map(r => r._tag), ["Accepted", "Accepted", "Rejected"])
    assert.equal(yield* mint.checkpoint, yield* host.checkpoint)
  })))

test("window limits, invalid wire values, spoofed senders, stale sessions and conflicting resends", () =>
  run(Effect.gen(function*() {
    const host = yield* Multiplayer.host(Race, {}, { ...options, maxPrediction: 2 })
    const snapshot = yield* host.snapshot
    const client = yield* Multiplayer.client(Race, "mint", snapshot, { maxPrediction: 2 })
    const bad = (s: string) => Effect.flip(Multiplayer.client(Race, "mint", s))
    assert.ok((yield* bad("invalid")) instanceof Multiplayer.InvalidPacket)
    assert.ok((yield* bad(JSON.stringify({ ...JSON.parse(snapshot), match: "other" }))) instanceof Multiplayer.InvalidPacket)
    const wrong = Multiplayer.define(Race.game, { ...Race, build: "v2" })
    assert.ok((yield* Effect.flip(Multiplayer.client(wrong, "mint", snapshot))) instanceof Multiplayer.InvalidPacket)
    assert.ok((yield* Effect.flip(client.step({ input: { move: 2 } }))) instanceof Multiplayer.InvalidPacket)
    const { packet } = yield* client.step({ input: { move: 1 } })
    const data = JSON.parse(packet)
    const edit = (fields: object) => JSON.stringify({ ...data, ...fields })
    const spoof = yield* Effect.flip(host.receive("coral", packet))
    assert.ok(spoof instanceof Multiplayer.InvalidPacket)
    for (const value of ["", "a".repeat(65_537), edit({ tick: -1 }), edit({ tick: 1.2 }),
      edit({ version: 2 }), edit({ match: "two" }), edit({ extra: "no" }),
      edit({ sample: { input: { move: 2 }, commands: [] } }),
      edit({ sample: { input: { move: 0 }, commands: ["not-dash"] } })]) {
      assert.ok((yield* Effect.flip(host.receive("mint", value))) instanceof Multiplayer.InvalidPacket)
    }
    assert.ok((yield* Effect.flip(host.receive("mint", edit({ tick: 3 })))) instanceof Multiplayer.WindowExceeded)
    yield* host.receive("mint", packet)
    const changed = edit({ sample: { input: { move: -1 }, commands: [] } })
    assert.ok((yield* Effect.flip(host.receive("mint", changed))) instanceof Multiplayer.Conflict)
    assert.equal((yield* host.step()).frame.input.mint, 1)
    assert.ok((yield* Effect.flip(host.receive("mint", changed))) instanceof Multiplayer.Conflict)
    yield* client.step()
    yield* host.step()
    for (const handle of [host, client]) {
      assert.ok((yield* Effect.flip(handle.step())) instanceof Multiplayer.WindowExceeded)
      assert.equal(yield* handle.read(s => s.predicted.tick), 2)
    }
    const frame = yield* host.confirm()
    const future = JSON.stringify({ ...JSON.parse(frame), tick: 3 })
    assert.ok((yield* Effect.flip(client.receive(future))) instanceof Multiplayer.WindowExceeded)
    yield* client.receive(frame)
    yield* client.step()
    yield* host.step()
    yield* host.stop
    yield* host.awaitExit
    assert.ok((yield* Effect.flip(host.receive("mint", packet))) instanceof Game.Closed)
    assert.ok((yield* Effect.flip(host.confirm())) instanceof Game.Closed)
    assert.ok((yield* Effect.flip(host.snapshot)) instanceof Game.Closed)
  })))

test("a bad hash in a buffered frame cannot partially confirm a prefix or poison a retransmission", () =>
  run(Effect.gen(function*() {
    const rules = Multiplayer.define(Race.game, { ...Race, hashInterval: 2 })
    const host = yield* Multiplayer.host(rules, {}, options)
    const client = yield* Multiplayer.client(rules, "coral", yield* host.snapshot)
    const tape = yield* Replay.record(client)
    yield* client.step({ commands: ["dash"] })
    yield* client.step()
    const predicted = yield* client.read(s => s.predicted)
    yield* host.step()
    yield* host.step()
    const first = yield* host.confirm()
    const second = yield* host.confirm()
    const corrupted = JSON.stringify({ ...JSON.parse(second), hash: "0000000000000000" })
    yield* client.receive(corrupted)
    assert.ok((yield* Effect.flip(client.receive(second))) instanceof Multiplayer.Conflict)
    const failed = yield* Effect.flip(client.receive(first))
    assert.ok(failed instanceof Multiplayer.Desync)
    assert.equal(failed.tick, 2)
    assert.equal(yield* client.read(s => s.predicted), predicted)
    assert.equal((yield* tape.snapshot).endTick, 0)
    yield* client.receive(first)
    yield* client.receive(second)
    assert.equal(yield* client.checkpoint, yield* host.checkpoint)
    assert.equal((yield* tape.stop).endTick, 2)
  })))

test("late thrust rewinds ECS columns, solver bytes and contact history in Rapier", () =>
  run(Effect.gen(function*() {
    const engine = yield* Physics2D.Engine
    const balls = Query.make({ read: { body: Body.Config, pose: Body.Pose } })
    const ball = Body.dynamic({ shape: Shape.circle(0.25) })
    const floor = Body.fixed({ shape: Shape.box(12, 0.5) })
    const scene = Scene.define({
      name: "Bounce", clock: Tick.fixed(60), world: World.define(engine),
      input: { thrust: Input.axis() }, events: [Physics2D.Contact], model: Schema.Int
    }).logic({
      init({ world }) {
        world.spawn(Body.prefab, Body.at(floor, { x: 0, y: -0.25 }))
        world.spawn(Body.prefab, Body.at(ball, { x: 0, y: 0.34 }))
        return 0
      },
      evolve: { Contact: (n, e) => e.phase === "begin" ? n + 1 : n },
      step({ model, world, input }) {
        if (input.thrust !== 0) {
          for (const { entity, body } of world.rows(balls)) {
            if (body.kind === "dynamic") world.set(entity, Body.Impulse, { x: input.thrust, y: 1, angular: 0 })
          }
        }
        return model
      }
    })
    const rules = Multiplayer.define(Game.fromScene(scene), {
      players: ["left", "right"], input: { power: Input.axis() }, predict: () => ({}), hashInterval: 1,
      batch: ({ players }) => ({ input: { thrust: players.right.input.power } })
    })
    const host = yield* Multiplayer.host(rules, {}, options)
    const first = yield* host.snapshot
    const left = yield* Multiplayer.client(rules, "left", first)
    const right = yield* Multiplayer.client(rules, "right", first)
    const send = yield* right.step({ input: { power: 1 } })
    const replay = yield* Replay.record(left)
    let target = scene.initial({}, { seed: options.seed })
    for (let i = 1; i <= 10; i++) {
      yield* host.step()
      yield* left.step()
      target = scene.step(target, { input: { thrust: i === 1 ? 1 : 0 } }).state
    }
    assert.equal(yield* host.read(s => s.predicted.model), 1)
    yield* host.receive("right", send.packet)
    assert.equal(yield* host.read(s => s.predicted.model), 0)
    for (let i = 0; i < 10; i++) yield* left.receive(yield* host.confirm())
    const expected = scene.checkpoint(target)
    assert.equal(yield* left.checkpoint, expected)
    assert.equal(yield* host.checkpoint, expected)
    assert.equal((yield* Replay.verify(rules.game, yield* replay.stop)).checkpoint, expected)
  }).pipe(Effect.provide(Rapier2D.layer(Physics2D.define({ substeps: 2, events: true }))))))

test("a failed resimulation publishes no partial prediction and leaves the tick open for another input", () =>
  run(Effect.gen(function*() {
    const rules = Multiplayer.define(Race.game, {
      ...Race,
      batch: context => {
        if (context.tick === 2 && context.state.model.mint > 0) throw new Error("Simulated failure")
        return Race.batch(context)
      }
    })
    const host = yield* Multiplayer.host(rules, {}, options)
    const data = yield* host.snapshot
    const bad = yield* Multiplayer.client(rules, "mint", data)
    const good = yield* Multiplayer.client(rules, "mint", data)
    yield* host.step()
    const second = yield* host.step()
    const error = yield* Effect.flip(host.receive("mint", (yield* bad.step({ input: { move: 1 } })).packet))
    assert.ok(error instanceof Game.TickFailed)
    assert.equal(error.tick, 2)
    assert.equal(yield* host.read(s => s.predicted), second.frame.state)
    assert.equal(yield* host.read(s => s.rollbacks), 0)
    yield* host.receive("mint", (yield* good.step({ input: { move: -1 } })).packet)
    assert.equal(yield* host.read(s => s.predicted.model.mint), -2)
  })))

test("policy backpressure refuses confirmation without losing the frame", () =>
  run(Effect.gen(function*() {
    const started = yield* Deferred.make<void>()
    const resume = yield* Deferred.make<void>()
    const finished = yield* Deferred.make<void>()
    const policy = Policy.on(Track, Dashed).make(({ tick }) => tick === 1
      ? Effect.andThen(Deferred.succeed(started, undefined), Deferred.await(resume))
      : Effect.asVoid(Deferred.succeed(finished, undefined)))
    const rules = Multiplayer.define(Race.game.pipe(Game.withPolicy(policy)), Race)
    const host = yield* Multiplayer.host(rules, {}, { ...options, policyCapacity: 1 })
    const start = yield* host.snapshot
    const coral = yield* Multiplayer.client(rules, "coral", start)
    const mint = yield* Multiplayer.client(rules, "mint", start)
    yield* host.receive("coral", (yield* coral.step({ commands: ["dash"] })).packet)
    yield* host.step()
    yield* mint.receive(yield* host.confirm())
    yield* Deferred.await(started)
    yield* host.receive("mint", (yield* mint.step({ commands: ["dash"] })).packet)
    yield* host.step()
    yield* host.confirm()
    const frame = yield* host.step()
    assert.ok((yield* Effect.flip(host.confirm())) instanceof Game.PolicyBusy)
    assert.equal(yield* host.read(s => s.confirmed.tick), 2)
    yield* Deferred.succeed(resume, undefined)
    yield* Deferred.await(finished)
    yield* host.confirm()
    assert.equal(yield* host.read(s => s.confirmed), frame.frame.state)
  })))

test("prepared scenes, command codecs and custom prediction work across a join without replaying commands", () =>
  run(Effect.gen(function*() {
    const Counter = Scene.define({
      name: "Counter", model: Schema.Int, prepared: Schema.Int, clock: Tick.fixed(30),
      input: { total: Input.axis() }
    }).logic({
      init: ({ prepared }) => prepared,
      step: $ => $.model + $.input.total * 10
    })
    const rules = Multiplayer.define(Game.fromScene(Counter, { prepared: 10, seed: 7 }), {
      players: ["one", "two"], input: { held: Input.button() }, command: Schema.NumberFromString,
      predict: () => ({ held: false }),
      batch: ({ players }) => ({ input: { total: players.one.input.held ? (players.one.commands[0] ?? 1) / 10 : 0 } })
    })
    const host = yield* Multiplayer.host(rules, {}, { match: "count" })
    const client = yield* Multiplayer.client(rules, "one", yield* host.snapshot)
    const input = yield* client.step({ input: { held: true }, commands: [3] })
    assert.deepEqual(JSON.parse(input.packet).sample.commands, ["3"])
    yield* host.receive("one", input.packet)
    yield* host.step()
    yield* host.confirm()
    const late = yield* Multiplayer.client(rules, "two", yield* host.snapshot)
    assert.equal((yield* late.step()).frame.state.model, 13)
    assert.equal((yield* host.step()).frame.state.model, 13)
    assert.equal(yield* host.read(s => s.confirmed.randomState), 7)
  })))

test("a client with divergent rules detects drift and can rejoin from a fresh host snapshot", () =>
  run(Effect.gen(function*() {
    const rules = Multiplayer.define(Race.game, { ...Race, hashInterval: 1 })
    const drift = Multiplayer.define(Race.game, { ...rules, batch: () => ({ input: { coral: -1 } }) })
    const host = yield* Multiplayer.host(rules, {}, options)
    const client = yield* Multiplayer.client(drift, "mint", yield* host.snapshot)
    yield* host.step()
    const error = yield* Effect.flip(client.receive(yield* host.confirm()))
    assert.ok(error instanceof Multiplayer.Desync)
    assert.equal(error.tick, 1)
    assert.equal(yield* client.read(s => s.confirmed.tick), 0)
    yield* client.stop
    const replacement = yield* Multiplayer.client(rules, "mint", yield* host.snapshot)
    yield* host.step()
    yield* replacement.receive(yield* host.confirm())
    assert.equal(yield* replacement.checkpoint, yield* host.checkpoint)
  })))

test("network rules must be synchronous and predicted controls use wire number semantics", () =>
  run(Effect.gen(function*() {
    const rules = Multiplayer.define(Race.game, {
      ...Race, predict: () => ({ move: -0 }), batch: ({ players }) => ({
        input: { coral: Object.is(players.coral.input.move, -0) ? 1 : 0 }
      })
    })
    const host = yield* Multiplayer.host(rules, {}, options)
    assert.equal((yield* host.step()).frame.input.coral, 0)
    const bad = Multiplayer.define(Race.game, { ...Race, batch: () => Effect.void as never })
    const session = yield* Multiplayer.host(bad, {}, options)
    assert.ok((yield* Effect.flip(session.step())) instanceof Game.TickFailed)
    assert.equal(yield* session.read(s => s.predicted.tick), 0)
  })))
