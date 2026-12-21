import { Multiplayer } from "arcadekit/multiplayer"
import { Arena as Relay, Lap, Sprint, duel } from "../examples/players/arena.ts"
import { WorkerHost } from "arcadekit/worker"
import { Replay } from "arcadekit/replay"
import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Event, Input, Message, Player, Scene, Tick } from "arcadekit"

class Dash extends Message.player("Dash") {}
class Recover extends Message.make("Recover") {}
class Dashed extends Event.make("Dashed", { distance: Schema.Int }) {}
class Tired extends Event.make("Tired") {}
class Hit extends Message.make("Hit", { input: { distance: Schema.Int } }) {}
class Scored extends Event.make("Scored", { distance: Schema.Int }) {}

const pilot = Scene.define({
  name: "Pilot", props: Schema.Struct({ start: Schema.Int }),
  model: Schema.Struct({ x: Schema.Int, ready: Schema.Boolean, time: Schema.Finite }),
  messages: [Recover], events: [Dashed, Tired]
}).logic({
  init: $ => ({ x: $.props.start, ready: true, time: 0 }),
  update: { Recover: $ => $.evolve({ ready: true }) },
  step($) {
    const time = $.tick * $.dt
    if (!$.model.ready) return $.evolve({ time }).emit(new Tired())
    $.after("recharge", 2, new Recover())
    const x = $.model.x + 5
    return $.set({ x, ready: false, time }).emit(new Dashed({ distance: x }))
  }
})

type Reaction = (event: Scene.Fact<typeof pilot.spec>) => Hit | undefined
const react: Reaction = event => event._tag === "Dashed" ? new Hit({ distance: event.distance }) : undefined
const bind = (listener?: Reaction | "map") => Scene.define({
  name: "Arena", clock: Tick.fixed(20), input: Input.layout({ move: Input.axis() }),
  messages: [Dash, Hit], events: [Scored], model: Schema.Array(Schema.Finite),
  children: () => ({
    lane: Scene.child(pilot, {
      props: { start: 10 },
      onEmit: listener === "map"
        ? { Dashed: ({ distance }) => new Hit({ distance }), Tired: () => undefined }
        : listener
    })
  })
}).logic({
  init: () => [],
  update: {
    Dash: $ => [...$.model, $.inputOf($.player.member).move],
    Hit: ($, { distance }) => $.set([...$.model, distance]).emit(new Scored({ distance }))
  },
  step: $ => [...$.model, $.tick]
})
const game = bind(react)
const byTag = bind("map")
const dash = { player: { slot: 1 }, message: new Dash() }

it("maps child events into parent messages before the parent step and preserves ignored facts", () => {
  for (const arena of [game, byTag]) {
    const start = arena.initial({}, { players: 2 })
    const frame = arena.step(start, { players: [
      { input: { move: 1 }, commands: [new Dash()] },
      { input: { move: -1 }, commands: [new Dash()] }
    ] })
    assert.deepEqual(frame.childEvents?.[0]?.events, [{ _tag: "Dashed", distance: 15 }])
    assert.deepEqual(frame.events, [new Scored({ distance: 15 })])
    assert.equal(frame.receipts.length, 2)
    assert.deepEqual(frame.state.model, [1, -1, 15, 1])
    assert.equal(frame.state.children.lane.model.time, 0.05)
    assert.equal(start.children.lane.model.x, 10)
    assert.ok(Object.isFrozen(frame.state.children.lane.model))
    const second = arena.step(frame.state)
    assert.deepEqual(second.events, [])
    assert.deepEqual(second.childEvents?.[0]?.events, [{ _tag: "Tired" }])
  }
  const silent = bind()
  const frame = silent.step(silent.initial({}))
  assert.deepEqual(frame.childEvents?.[0]?.events, [{ _tag: "Dashed", distance: 15 }])
  assert.deepEqual(frame.events, [])
})

it("an untyped event map with a missing handler fails only when that tag is emitted", () => {
  const arena = bind({ Dashed: () => undefined } as never)
  const first = arena.step(arena.initial({}))
  assert.throws(() => arena.step(first.state), TypeError)
  assert.equal(first.state.children.lane.tick, 1)
})

it("checks messages returned by child onEmit for untyped callers", () => {
  for (const message of [new Recover(), new Dash(), { _tag: "RosterChanged" }]) {
    const arena = bind(() => message as never)
    assert.throws(() => arena.step(arena.initial({})), /Invalid parent message from onEmit/)
  }
  const arena = bind((async () => undefined) as never)
  assert.throws(() => arena.step(arena.initial({})), /must be synchronous/)
})

it.effect("a paused lane keeps its remaining timer duration across restore", () =>
  Effect.gen(function*() {
    class Pause extends Message.make("Pause") {}
    const board = Scene.define({
      name: "Board", messages: [Pause], model: Schema.Boolean,
      children: ({ model }) => ({
        lane: Scene.child(pilot, { props: { start: 0 }, status: model ? "paused" : "active" })
      })
    }).logic({ init: () => false, update: { Pause: $ => !$.model } })
    const first = board.step(board.initial({}), { messages: [new Pause()] })
    const paused = board.step(first.state)
    const stored = yield* board.restore(board.checkpoint(paused.state))
    const resumed = board.step(stored, { messages: [new Pause()] })
    assert.equal(resumed.state.children.lane.tick, 1)
    const second = board.step(resumed.state)
    assert.equal(second.state.children.lane.model.x, 5)
    assert.equal(board.step(second.state).state.children.lane.model.x, 10)
  }))

it.effect("the relay preserves a disconnected runner and replaces it on a fresh admission", () =>
  Effect.gen(function*() {
    const initial = Relay.initial({ length: 30 }, { players: 2 })
    const sprint = { player: { slot: 1 }, message: new Sprint() }
    const moved = Relay.step(initial, { messages: [sprint, sprint] }).state
    const [left, right] = moved.players
    const paused = Relay.step(moved, { roster: [left!, { ...right!, present: false }] }).state
    const stored = Relay.checkpoint(Relay.step(paused).state)
    const restored = yield* Relay.restore(stored)
    assert.equal(Relay.checkpoint(restored), stored)
    assert.deepEqual(restored.model.runners[1], { owner: "1", distance: 5, cooldown: 11 })
    const back = Relay.step(restored, { roster: moved.players, messages: [sprint] })
    assert.deepEqual(back.state.model.runners[1], { owner: "1", distance: 5, cooldown: 10 })
    const vacant = Relay.step(restored, { roster: [left!, { slot: 1, member: null, present: false }] }).state
    assert.deepEqual(vacant.model.runners, [moved.model.runners[0]])
    const fresh = { slot: 1, member: Player.Id.make("fresh"), present: true } as const
    const replacement = Relay.step(restored, {
      roster: [left!, fresh], players: [undefined, { input: { move: 1 }, commands: [new Sprint()] }]
    })
    assert.deepEqual(replacement.state.model.runners[1], { owner: "fresh", distance: 6, cooldown: 11 })
  }))

it.effect("both onEmit forms agree on a late slot 63 correction and replay", () =>
  Effect.gen(function*() {
    const options = { maxPlayers: 64, hashInterval: 1 }
    const host = yield* Multiplayer.host(Multiplayer.bind(Multiplayer.define(game, options)), {}, { match: "arena" })
    const recording = yield* Replay.record(host)
    const client = yield* Multiplayer.client(Multiplayer.bind(Multiplayer.define(byTag, options)), "63", yield* host.snapshot("63"))
    const first = yield* client.player.send(new Dash())
    const second = yield* client.player.send(new Dash())
    const sample = yield* client.step({ move: 1 })
    yield* host.step()
    assert.equal((yield* host.receive("63", sample.packet)).rollback?.from, 1)
    yield* client.receive(yield* host.confirm())
    for (const ticket of [first, second]) assert.equal((yield* ticket.awaitConfirmed).player.slot, 63)
    assert.equal(yield* client.checkpoint, yield* host.checkpoint)
    const tape = yield* Replay.decode(Replay.encode(yield* recording.stop))
    const frame = tape.ticks[0]!.frames[0]!
    assert.deepEqual(frame.childEvents?.[0]?.path, [{ name: "lane", key: "" }])
    assert.equal(frame.childEvents?.[0]?.emissions[0]?.source, "Step")
    assert.equal(frame.emissions?.[0]?.source, "Reaction")
    assert.equal(frame.receipts.length, 2)
    const verified = yield* Replay.verify(byTag, tape)
    assert.deepEqual(verified.state.model, [1, 1, 15, 1])
    assert.equal(verified.state.children.lane.model.x, 15)
    assert.equal(byTag.checkpoint(verified.state), yield* host.checkpoint)
    const raw = JSON.parse(Replay.encode(tape))
    raw.ticks[0].frames[0].childEvents[0].emissions[0].index = 1
    const bad = yield* Replay.decode(JSON.stringify(raw))
    const failure = yield* Effect.flip(Replay.verify(game, bad))
    assert.equal(failure._tag, "Diverged")
    if (failure._tag === "Diverged") assert.deepEqual(failure.path, ["childEvents", 0, "emissions", 0, "index"])
  }))

it.effect("a child version mismatch fails at the rollback handshake", () =>
  Effect.gen(function*() {
    const build = (version: number) => {
      const Pilot = Scene.define({ name: "Pilot", version, input: Input.empty, model: Schema.Int })
      const pilot = Pilot.logic({ init: () => 0 })
      const arena = Scene.define({
        name: "Match", clock: Tick.fixed(60),
        children: () => ({ pilot: Scene.child(pilot, {}) })
      }).logic({})
      return Multiplayer.bind(Multiplayer.define(arena, { maxPlayers: 1 }))
    }
    const host = yield* Multiplayer.host(build(1), {}, { match: "version" })
    const result = yield* Effect.flip(Multiplayer.client(build(2), "0", yield* host.snapshot("0")))
    assert.ok(result instanceof Scene.InvalidCheckpoint)
  }))

it.live("worker frames keep named child events separate from arena facts and transfer checkpoint state", () =>
  Effect.gen(function*() {
    const { port1, port2 } = new MessageChannel()
    const detach = WorkerHost.serve(game, port1)
    yield* Effect.addFinalizer(() => Effect.sync(() => { detach(); port1.close() }))
    const worker = yield* WorkerHost.open(game, port2, { props: {}, players: 2 })
    const batch = { messages: [dash, dash] }
    const actual = yield* worker.step(batch)
    const local = game.step(game.initial({}, { players: 2 }), batch)
    assert.deepEqual(actual.events, local.events)
    assert.deepEqual(actual.childEvents, local.childEvents)
    assert.deepEqual(actual.childEvents?.[0]?.events, [{ _tag: "Dashed", distance: 15 }])
    assert.equal(yield* worker.checkpoint, game.checkpoint(local.state))
  }))

it("distinguishes player messages with the same tag and a different encoded payload", () => {
  const score = (amount: typeof Schema.String | typeof Schema.Int) => {
    class Claim extends Message.player("Claim", { input: { amount } }) {}
    const scene = Scene.define({ name: "Claim", clock: Tick.fixed(60), messages: [Claim] }).logic({
      update: { Claim: $ => $.model }
    })
    return Multiplayer.define(scene, { maxPlayers: 2 }).signature
  }
  assert.equal(score(Schema.Int), score(Schema.Int))
  assert.notEqual(score(Schema.Int), score(Schema.String))
})

it("the same relay rules run locally, reset the finisher and preserve the other runner", () => {
  assert.equal(duel.scene, Relay)
  const start = Relay.initial({ length: 5 }, { players: 2 })
  const result = Relay.step(start, { messages: [{ player: { slot: 1 }, message: new Sprint() }] })
  assert.deepEqual(result.events, [new Lap({ slot: 1, member: Player.Id.make("1") })])
  assert.equal(result.state.model.laps, 1)
  assert.deepEqual(result.state.model.runners, [
    { owner: "0", distance: 0, cooldown: 0 }, { owner: "1", distance: 0, cooldown: 11 }
  ])
})
