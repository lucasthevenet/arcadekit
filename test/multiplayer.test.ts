import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Deferred, Effect, Fiber, Schema, Stream } from "effect"
import { Action, Event, Simulation, Session, Input, Policy, Scene, Tick } from "arcadekit"
import { Multiplayer } from "arcadekit/multiplayer"
import { Query, World } from "arcadekit/ecs"
import { Body, Physics2D, Shape } from "arcadekit/physics/2d"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { Replay } from "arcadekit/replay"
import { Dash, Dashed, Race, Tired, Track } from "../examples/multiplayer.ts"

const options = { match: "one", seed: 17 }
const pair = Effect.gen(function*() {
  const host = yield* Multiplayer.host(Race, {}, options)
  const snapshot = yield* host.snapshot("coral")
  const coral = yield* Multiplayer.client(Race, "coral", snapshot)
  const mint = yield* Multiplayer.client(Race, "mint", yield* host.snapshot("mint"))
  return { host, coral, mint }
})

it.effect("late inputs replace only the dependent suffix and matching actual controls pin their tick", () =>
  Effect.gen(function*() {
    const { host, coral, mint } = yield* pair
    const first = yield* mint.step({ move: 1 })
    const second = yield* mint.step()
    const local = yield* coral.step({ move: -1 })
    yield* coral.step({ move: 1 })
    yield* coral.step({ move: 1 })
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
  }), 10000)

it.effect("matching inputs reuse predictions, commands apply once and reordering waits for a contiguous prefix", () =>
  Effect.gen(function*() {
    const { host, coral, mint } = yield* pair
    yield* coral.player.send(new Dash())
    const one = yield* coral.step({ move: 1 })
    const two = yield* coral.step({ move: 1 })
    assert.equal(two.frame.receipts.length, 0)
    assert.equal((yield* host.receive("coral", one.packet))._tag, "Buffered")
    assert.equal((yield* host.receive("coral", one.packet))._tag, "Duplicate")
    const frame = yield* host.step()
    assert.deepEqual(frame.missing, ["mint"])
    assert.equal((yield* host.receive("coral", two.packet))._tag, "Buffered")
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
    const late = yield* Multiplayer.client(Race, "mint", yield* host.snapshot("mint"))
    const forecast = yield* late.step()
    assert.equal(forecast.frame.input.coral, 1)
    assert.equal(forecast.frame.receipts.length, 0)
    assert.deepEqual(forecast.frame.state.model, (yield* host.step()).frame.state.model)
  }), 10000)

it.effect("deterministic packet jitter converges against an independent in-order simulation and identical replay", () =>
  Effect.gen(function*() {
    const { host, coral, mint } = yield* pair
    const authority = yield* Replay.record(host)
    const observed = yield* Replay.record(coral)
    let reference = Track.initial({}, { seed: options.seed })
    for (let group = 0; group < 30; group++) {
      const inputs: [typeof Race.players[number], string][] = []
      // Every unconfirmed command rides each packet. Reversed delivery applies the group's commands at its last tick.
      const actions: Scene.Dispatch<typeof Track.spec>[] = []
      for (let i = 1; i <= 6; i++) {
        const tick = group * 6 + i
        const input = { coral: 0, mint: 0 }
        for (const [player, client] of [["coral", coral], ["mint", mint]] as const) {
          const move = ((tick * (player === "coral" ? 3 : 7)) % 11 - 5) / 5
          input[player] = move
          if (tick % (player === "coral" ? 10 : 15) === 1) {
            actions.push({ player: { slot: Race.players.indexOf(player) }, action: new Dash() })
            yield* client.player.send(new Dash())
          }
          const result = yield* client.step({ move })
          inputs.push([player, result.packet])
        }
        reference = Track.step(reference, { actions: i === 6 ? actions : [], input }).state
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
    assert.equal((yield* Replay.verify(Race.simulation, tape)).checkpoint, Track.checkpoint(reference))
    assert.ok((yield* coral.read(s => s.rollbacks)) > 0)
  }), 10000)

it.effect("only confirmed events reach streams and only the host runs policies, even after multiple rewinds", () =>
  Effect.gen(function*() {
    const delivered: unknown[] = []
    const done = yield* Deferred.make<void>()
    const policy = Policy.on(Track, Dashed).make(({ event, confirmation }) => Effect.gen(function*() {
      delivered.push({ player: event.player, ...confirmation })
      if (delivered.length === 2) yield* Deferred.succeed(done, undefined)
    }))
    const rules = Multiplayer.bind(Multiplayer.define(Race.simulation.pipe(Simulation.withPolicy(policy)), Race.definition), Race.players)
    const host = yield* Multiplayer.host(rules, {}, options)
    const snapshot = yield* host.snapshot("mint")
    const mint = yield* Multiplayer.client(rules, "mint", snapshot)
    const coral = yield* Multiplayer.client(rules, "coral", yield* host.snapshot("coral"))
    const events = yield* Effect.forkScoped(Stream.runCollect(mint.events), { startImmediately: true })
    const frames = yield* Effect.forkScoped(Stream.runCollect(mint.frames), { startImmediately: true })
    const tape = yield* Replay.record(host)
    // Reverse arrival order. Each re-simulation must use roster order, including the rejected command.
    yield* mint.player.send(new Dash())
    yield* mint.player.send(new Dash())
    const m = yield* mint.step()
    yield* coral.player.send(new Dash())
    const c = yield* coral.step()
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
  }), 10000)

it.effect("window limits, invalid wire values, spoofed senders, stale sessions and conflicting resends", () =>
  Effect.gen(function*() {
    const host = yield* Multiplayer.host(Race, {}, { ...options, maxPrediction: 2 })
    const snapshot = yield* host.snapshot("mint")
    const client = yield* Multiplayer.client(Race, "mint", snapshot, { maxPrediction: 2 })
    const bad = (s: string) => Effect.flip(Multiplayer.client(Race, "mint", s))
    assert.ok((yield* bad("invalid")) instanceof Multiplayer.InvalidPacket)
    assert.ok((yield* bad(JSON.stringify({ ...JSON.parse(snapshot), match: "other" }))) instanceof Multiplayer.InvalidPacket)
    const wrong = Multiplayer.bind(Multiplayer.define(Race.simulation, { ...Race.definition, build: "v2" }), Race.players)
    assert.ok((yield* Effect.flip(Multiplayer.client(wrong, "mint", snapshot, { maxPrediction: 2 }))) instanceof Multiplayer.InvalidPacket)
    assert.ok((yield* Effect.flip(client.step({ move: 2 }))) instanceof Multiplayer.InvalidPacket)
    const { packet } = yield* client.step({ move: 1 })
    const data = JSON.parse(packet)
    const edit = (fields: object) => JSON.stringify({ ...data, ...fields })
    const spoof = yield* Effect.flip(host.receive("coral", packet))
    assert.ok(spoof instanceof Multiplayer.InvalidPacket)
    for (const value of ["", "a".repeat(65_537), edit({ tick: -1 }), edit({ tick: 1.2 }),
      edit({ version: 1 }), edit({ match: "two" }), edit({ extra: "no" }), edit({ input: { move: 2 } }),
      edit({ commands: [{ id: 1, value: "not-dash" }] }), edit({ commands: [{ id: 0, value: { _tag: "Dash" } }] }),
      edit({ commands: [{ id: 2, value: { _tag: "Dash" } }, { id: 2, value: { _tag: "Dash" } }] })]) {
      assert.ok((yield* Effect.flip(host.receive("mint", value))) instanceof Multiplayer.InvalidPacket)
    }
    assert.ok((yield* Effect.flip(host.receive("mint", edit({ tick: 3 })))) instanceof Multiplayer.WindowExceeded)
    yield* host.receive("mint", packet)
    const changed = edit({ input: { move: -1 } })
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
    assert.ok((yield* Effect.flip(host.receive("mint", packet))) instanceof Session.Closed)
    assert.ok((yield* Effect.flip(host.confirm())) instanceof Session.Closed)
    assert.ok((yield* Effect.flip(host.snapshot())) instanceof Session.Closed)
  }), 10000)

it.effect("a bad hash in a buffered frame cannot partially confirm a prefix or poison a retransmission", () =>
  Effect.gen(function*() {
    const rules = Multiplayer.bind(Multiplayer.define(Race.simulation, { ...Race.definition, hashInterval: 2 }), Race.players)
    const host = yield* Multiplayer.host(rules, {}, options)
    const client = yield* Multiplayer.client(rules, "coral", yield* host.snapshot("coral"))
    const tape = yield* Replay.record(client)
    yield* client.player.send(new Dash())
    yield* client.step()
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
  }), 10000)

it.effect("late thrust rewinds ECS columns, solver bytes and contact history in Rapier", () =>
  Effect.gen(function*() {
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
    const rules = Multiplayer.bind(Multiplayer.define(Simulation.fromScene(scene), {
      maxPlayers: 2, input: { power: Input.axis() }, predict: () => ({}), hashInterval: 1,
      controls: ({ seats }) => ({ thrust: seats[1]!.power })
    }), ["left", "right"])
    const host = yield* Multiplayer.host(rules, {}, options)
    const first = yield* host.snapshot("left")
    const left = yield* Multiplayer.client(rules, "left", first)
    const right = yield* Multiplayer.client(rules, "right", yield* host.snapshot("right"))
    const send = yield* right.step({ power: 1 })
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
    assert.equal((yield* Replay.verify(rules.simulation, yield* replay.stop)).checkpoint, expected)
  }).pipe(Effect.provide(Rapier2D.layer(Physics2D.define({ substeps: 2, events: true })))), 10000)

it.effect("a failed resimulation publishes no partial prediction and leaves the tick open for another input", () =>
  Effect.gen(function*() {
    const rules = Multiplayer.bind(Multiplayer.define(Race.simulation, {
      ...Race.definition,
      controls: context => {
        if (context.tick === 2 && context.state.model.mint > 0) throw new Error("Simulated failure")
        return Race.controls(context)
      }
    }), Race.players)
    const host = yield* Multiplayer.host(rules, {}, options)
    const data = yield* host.snapshot("mint")
    const bad = yield* Multiplayer.client(rules, "mint", data)
    const good = yield* Multiplayer.client(rules, "mint", data)
    yield* host.step()
    const second = yield* host.step()
    const error = yield* Effect.flip(host.receive("mint", (yield* bad.step({ move: 1 })).packet))
    assert.ok(error instanceof Simulation.TickFailed)
    assert.equal(error.tick, 2)
    assert.equal(yield* host.read(s => s.predicted), second.frame.state)
    assert.equal(yield* host.read(s => s.rollbacks), 0)
    yield* host.receive("mint", (yield* good.step({ move: -1 })).packet)
    assert.equal(yield* host.read(s => s.predicted.model.mint), -2)
  }), 10000)

it.effect("policy backpressure refuses confirmation without losing the frame", () =>
  Effect.gen(function*() {
    const started = yield* Deferred.make<void>()
    const resume = yield* Deferred.make<void>()
    const finished = yield* Deferred.make<void>()
    const policy = Policy.on(Track, Dashed).make(({ tick }) => tick === 1
      ? Effect.andThen(Deferred.succeed(started, undefined), Deferred.await(resume))
      : Effect.asVoid(Deferred.succeed(finished, undefined)))
    const rules = Multiplayer.bind(Multiplayer.define(Race.simulation.pipe(Simulation.withPolicy(policy)), Race.definition), Race.players)
    const host = yield* Multiplayer.host(rules, {}, { ...options, policyCapacity: 1 })
    const start = yield* host.snapshot("coral")
    const coral = yield* Multiplayer.client(rules, "coral", start)
    const mint = yield* Multiplayer.client(rules, "mint", yield* host.snapshot("mint"))
    yield* coral.player.send(new Dash())
    yield* host.receive("coral", (yield* coral.step()).packet)
    yield* host.step()
    yield* mint.receive(yield* host.confirm())
    yield* Deferred.await(started)
    yield* mint.player.send(new Dash())
    yield* host.receive("mint", (yield* mint.step()).packet)
    yield* host.step()
    yield* host.confirm()
    const frame = yield* host.step()
    assert.ok((yield* Effect.flip(host.confirm())) instanceof Session.PolicyBusy)
    assert.equal(yield* host.read(s => s.confirmed.tick), 2)
    yield* Deferred.succeed(resume, undefined)
    yield* Deferred.await(finished)
    yield* host.confirm()
    assert.equal(yield* host.read(s => s.confirmed), frame.frame.state)
  }), 10000)

it.effect("prepared scenes, command codecs and custom prediction work across a join without replaying commands", () =>
  Effect.gen(function*() {
    class Added extends Event.make("Added", { amount: Schema.NumberFromString }) {}
    class Add extends Action.player("Add", { input: { amount: Schema.NumberFromString }, events: [Added] }) {}
    const Counter = Scene.define({
      name: "Counter", model: Schema.Int, prepared: Schema.Int, clock: Tick.fixed(30),
      input: { total: Input.axis() }, actions: [Add]
    }).logic({
      init: ({ prepared }) => prepared,
      decide: { Add: (_, { amount }) => [new Added({ amount })] },
      evolve: { Added: (model, { amount }) => model + amount },
      step: $ => $.set($.model + $.input.total * 10)
    })
    const rules = Multiplayer.bind(Multiplayer.define(Simulation.fromScene(Counter, { prepared: 10, seed: 7 }), {
      maxPlayers: 2, input: { held: Input.button() },
      predict: () => ({ held: false }),
      controls: ({ seats }) => ({ total: seats[0]!.held ? 0.1 : 0 })
    }), ["one", "two"])
    const host = yield* Multiplayer.host(rules, {}, { match: "count" })
    const client = yield* Multiplayer.client(rules, "one", yield* host.snapshot("one"))
    yield* client.player.send(new Add({ amount: 3 }))
    const input = yield* client.step({ held: true })
    assert.deepEqual(JSON.parse(input.packet).commands, [{ id: 1, value: { _tag: "Add", amount: "3" } }])
    assert.equal(input.frame.state.model, 14)
    yield* host.receive("one", input.packet)
    yield* host.step()
    yield* host.confirm()
    const late = yield* Multiplayer.client(rules, "two", yield* host.snapshot("two"))
    assert.equal((yield* late.step()).frame.state.model, 14)
    assert.equal((yield* host.step()).frame.state.model, 14)
    assert.equal(yield* host.read(s => s.confirmed.randomState), 7)
  }), 10000)

it.effect("a client with divergent rules detects drift and can rejoin from a fresh host snapshot", () =>
  Effect.gen(function*() {
    const rules = Multiplayer.bind(Multiplayer.define(Race.simulation, { ...Race.definition, hashInterval: 1 }), Race.players)
    const drift = Multiplayer.bind(Multiplayer.define(Race.simulation, { ...rules.definition, controls: () => ({ coral: -1 }) }), Race.players)
    const host = yield* Multiplayer.host(rules, {}, options)
    const client = yield* Multiplayer.client(drift, "mint", yield* host.snapshot("mint"))
    yield* host.step()
    const error = yield* Effect.flip(client.receive(yield* host.confirm()))
    assert.ok(error instanceof Multiplayer.Desync)
    assert.equal(error.tick, 1)
    assert.equal(yield* client.read(s => s.confirmed.tick), 0)
    yield* client.stop
    const replacement = yield* Multiplayer.client(rules, "mint", yield* host.snapshot("mint"))
    yield* host.step()
    yield* replacement.receive(yield* host.confirm())
    assert.equal(yield* replacement.checkpoint, yield* host.checkpoint)
  }), 10000)

it.effect("network rules must be synchronous and predicted controls use wire number semantics", () =>
  Effect.gen(function*() {
    const rules = Multiplayer.bind(Multiplayer.define(Race.simulation, {
      ...Race.definition, predict: () => ({ move: -0 }),
      controls: ({ seats }) => ({ coral: Object.is(seats[0]!.move, -0) ? 1 : 0 })
    }), Race.players)
    const host = yield* Multiplayer.host(rules, {}, options)
    assert.equal((yield* host.step()).frame.input.coral, 0)
    const bad = Multiplayer.bind(Multiplayer.define(Race.simulation, { ...Race.definition, controls: () => Effect.void as never }), Race.players)
    const session = yield* Multiplayer.host(bad, {}, options)
    assert.ok((yield* Effect.flip(session.step())) instanceof Simulation.TickFailed)
    assert.equal(yield* session.read(s => s.predicted.tick), 0)
  }), 10000)

const collect = <A, E>(stream: Stream.Stream<A, E>) =>
  Effect.forkScoped(Stream.runCollect(stream), { startImmediately: true })

it.effect("a command whose packet misses its tick applies at the earliest open tick and resolves its ticket once", () =>
  Effect.gen(function*() {
    const { host, coral, mint } = yield* pair
    const facts = yield* collect(mint.events)
    const ticket = yield* coral.player.send(new Dash())
    const late = yield* coral.step()
    yield* host.step()
    yield* host.step()
    const first = yield* host.confirm()
    const update = yield* host.receive("coral", late.packet)
    assert.deepEqual(update.rollback, { from: 2, through: 2 })
    const second = yield* host.confirm()
    yield* host.step()
    const third = yield* host.confirm()
    for (const frame of [first, second, third]) {
      yield* coral.receive(frame)
      yield* mint.receive(frame)
    }
    const receipt = yield* ticket.awaitConfirmed
    assert.equal(receipt._tag, "Accepted")
    assert.equal(receipt.tick, 2)
    assert.deepEqual(receipt._tag === "Accepted" && receipt.events, [new Dashed({ player: "coral" })])
    assert.equal(ticket.id, 1)
    yield* mint.stop
    const confirmed = yield* Fiber.join(facts)
    assert.deepEqual(confirmed.map(fact => [fact.tick, fact.event._tag]), [[2, "Dashed"]])
    assert.equal(yield* coral.checkpoint, yield* host.checkpoint)
  }), 10000)

it.effect("duplicated, reordered and stale packets never apply a command twice, even across a host rollback", () =>
  Effect.gen(function*() {
    const { host, coral, mint } = yield* pair
    const frames = yield* collect(coral.frames)
    const ticket = yield* coral.player.send(new Dash())
    const one = yield* coral.step({ move: 1 })
    const two = yield* coral.step()
    const three = yield* coral.step()
    for (let i = 0; i < 3; i++) yield* host.step()
    assert.equal((yield* host.receive("coral", two.packet))._tag, "Applied")
    assert.equal((yield* host.receive("coral", two.packet))._tag, "Duplicate")
    assert.deepEqual((yield* host.receive("coral", one.packet)).rollback, { from: 1, through: 3 })
    assert.equal((yield* host.receive("coral", three.packet))._tag, "Applied")
    // A late input from another player re-simulates the tick that holds the command.
    const other = yield* mint.step({ move: -1 })
    assert.deepEqual((yield* host.receive("mint", other.packet)).rollback, { from: 1, through: 3 })
    const packets = [yield* host.confirm(), yield* host.confirm(), yield* host.confirm()]
    for (const packet of [one, two, three]) assert.equal((yield* host.receive("coral", packet.packet))._tag, "Stale")
    yield* host.step()
    packets.push(yield* host.confirm())
    for (const packet of [packets[1]!, ...packets, packets[2]!]) yield* coral.receive(packet)
    const receipt = yield* ticket.awaitConfirmed
    assert.equal(receipt._tag, "Accepted")
    assert.equal(receipt.tick, 2)
    yield* coral.stop
    const confirmed = yield* Fiber.join(frames)
    assert.deepEqual(confirmed.map(frame => frame.receipts.length), [0, 1, 0, 0])
  }), 10000)

it.effect("a rejected command resolves with its typed reason and stops riding later packets", () =>
  Effect.gen(function*() {
    const { host, coral } = yield* pair
    const accepted = yield* coral.player.send(new Dash())
    const rejected = yield* coral.player.send(new Dash())
    const sent = yield* coral.step()
    assert.deepEqual(JSON.parse(sent.packet).commands, [{ id: 1, value: { _tag: "Dash" } }, { id: 2, value: { _tag: "Dash" } }])
    yield* host.receive("coral", sent.packet)
    yield* host.step()
    yield* coral.receive(yield* host.confirm())
    assert.equal((yield* accepted.awaitConfirmed)._tag, "Accepted")
    const refusal = yield* rejected.awaitConfirmed
    assert.ok(refusal._tag === "Rejected" && refusal.reason instanceof Tired)
    assert.strictEqual(yield* rejected.awaitConfirmed, refusal)
    assert.deepEqual(JSON.parse((yield* coral.step()).packet).commands, [])
  }), 10000)

it.effect("a command that misses its deadline expires once and the host never applies it later", () =>
  Effect.gen(function*() {
    const { host, coral } = yield* pair
    const frames = yield* collect(coral.frames)
    const ticket = yield* coral.player.send(new Dash(), { within: 2 })
    const one = yield* coral.step()
    const two = yield* coral.step()
    assert.deepEqual(JSON.parse(two.packet).commands, [{ id: 1, until: 2, value: { _tag: "Dash" } }])
    yield* host.step()
    yield* host.step()
    const confirmed = [yield* host.confirm(), yield* host.confirm()]
    yield* coral.receive(confirmed[0]!)
    assert.equal(yield* coral.read(s => s.predicted.tick), 2)
    yield* coral.receive(confirmed[1]!)
    const error = yield* Effect.flip(ticket.awaitConfirmed)
    assert.ok(error instanceof Multiplayer.Expired)
    assert.deepEqual({ id: error.id, tick: error.tick }, { id: 1, tick: 2 })
    assert.equal((yield* host.receive("coral", two.packet))._tag, "Stale")
    assert.equal((yield* host.receive("coral", one.packet))._tag, "Stale")
    assert.deepEqual(JSON.parse((yield* coral.step()).packet).commands, [])
    yield* host.step()
    yield* coral.receive(yield* host.confirm())
    assert.ok((yield* Effect.flip(ticket.awaitConfirmed)) instanceof Multiplayer.Expired)
    yield* coral.stop
    assert.deepEqual((yield* Fiber.join(frames)).map(frame => frame.receipts.length), [0, 0, 0])
    assert.throws(() => Effect.runSync(coral.player.send(new Dash(), { within: 0 })), RangeError)
  }), 10000)

it.effect("a client rejoining from a snapshot numbers above the host's cursor and ignores its old commands", () =>
  Effect.gen(function*() {
    const { host, coral } = yield* pair
    const old = yield* coral.player.send(new Dash())
    yield* host.receive("coral", (yield* coral.step()).packet)
    assert.equal(yield* host.accepted("coral"), 1)
    const snapshot = yield* host.snapshot("coral")
    yield* coral.stop
    assert.ok((yield* Effect.flip(old.awaitConfirmed)) instanceof Session.Closed)
    const fresh = yield* Multiplayer.client(Race, "coral", snapshot)
    const ticket = yield* fresh.player.send(new Dash())
    assert.equal(ticket.id, 2)
    assert.equal((yield* host.receive("coral", (yield* fresh.step()).packet))._tag, "Buffered")
    yield* host.step()
    yield* fresh.receive(yield* host.confirm())
    // The previous incarnation's dash takes the first receipt of the tick, so this one is refused.
    const receipt = yield* ticket.awaitConfirmed
    assert.ok(receipt._tag === "Rejected" && receipt.reason instanceof Tired)
    assert.equal(yield* host.accepted("coral"), 2)
  }), 10000)

it.effect("stopping a client fails pending tickets with Closed and a full command queue refuses more", () =>
  Effect.gen(function*() {
    const host = yield* Multiplayer.host(Race, {}, options)
    const client = yield* Multiplayer.client(Race, "mint", yield* host.snapshot("mint"), { commandCapacity: 2 })
    const tickets = [yield* client.player.send(new Dash()), yield* client.player.send(new Dash())]
    assert.ok((yield* Effect.flip(client.player.send(new Dash()))) instanceof Session.InputFull)
    yield* client.step()
    yield* client.stop
    for (const ticket of tickets) assert.ok((yield* Effect.flip(ticket.awaitConfirmed)) instanceof Session.Closed)
    assert.ok((yield* Effect.flip(client.player.send(new Dash()))) instanceof Session.Closed)
    assert.ok((yield* Effect.flip(client.lead)) instanceof Session.Closed)
  }), 10000)

it.effect("receipts follow roster order when both players command the same tick", () =>
  Effect.gen(function*() {
    const { host, coral, mint } = yield* pair
    const mints = [yield* mint.player.send(new Dash()), yield* mint.player.send(new Dash())]
    const corals = [yield* coral.player.send(new Dash())]
    const m = yield* mint.step()
    const c = yield* coral.step()
    yield* host.receive("mint", m.packet)
    yield* host.receive("coral", c.packet)
    yield* host.step()
    const frame = yield* host.confirm()
    yield* mint.receive(frame)
    yield* coral.receive(frame)
    const outcome = (ticket: Multiplayer.Ticket<Scene.Receipt<typeof Dash>>) =>
      Effect.map(ticket.awaitConfirmed, receipt => [Race.players[receipt.player.slot], receipt._tag])
    assert.deepEqual(yield* Effect.forEach(corals, outcome), [["coral", "Accepted"]])
    assert.deepEqual(yield* Effect.forEach(mints, outcome), [["mint", "Accepted"], ["mint", "Rejected"]])
  }), 10000)
