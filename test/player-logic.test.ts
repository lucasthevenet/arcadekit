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
class Bump extends Message.make("Bump") {}
class Dashed extends Event.make("Dashed") {}
class Tired extends Event.make("Tired") {}
class Moved extends Event.make("Moved") {}
class Hit extends Message.make("Hit", { input: { slot: Schema.Int, member: Schema.String } }) {}
class ReadSpeed extends Message.player("ReadSpeed") {}
class Scored extends Event.make("Scored", { slot: Schema.Int }) {}

const Pilot = Player.define({
  name: "Pilot", input: Input.layout({ move: Input.axis() }),
  props: Schema.Struct({ start: Schema.Int }),
  model: Schema.Struct({ x: Schema.Finite, ready: Schema.Boolean, time: Schema.Finite }),
  messages: [Dash, Bump, Recover], events: [Dashed, Tired, Moved]
})
const rules = Pilot.logic({
  init: $ => ({ x: $.props.start, ready: true, time: 0 }),
  update: {
    Dash($) {
      if (!$.model.ready) return $.emit(new Tired())
      $.after("recharge", 2, new Recover())
      return $.evolve({ x: x => x + 5, ready: false }).emit(new Dashed())
    },
    Recover: $ => $.evolve({ ready: true }),
    Bump: $ => $.evolve({ x: x => x - 3 }).emit(new Moved())
  },
  step: $ => $.evolve({ x: x => x + $.input.move, time: $.tick * $.dt })
})
const Arena = Scene.define({
  name: "Arena", clock: Tick.fixed(20), players: Pilot,
  messages: [Hit, ReadSpeed, Player.RosterChanged], events: [Scored],
  model: Schema.Array(Schema.Finite)
})
const bind = (onEmit?: Scene.PlayerOptions<typeof Pilot.spec, {}, Hit>["onEmit"]) => Arena.logic({
  players: Scene.player(rules, {
    props: (_, slot) => ({ start: slot * 10 }),
    onEmit
  }),
  init: $ => $.players.map(p => p.model?.x ?? -1),
  update: {
    Hit($, { slot, member }) {
      const attacker = $.players[slot]
      if (!attacker?.present || attacker.member !== member) return $.model
      const hit = $.players[slot ^ 1]
      return hit?.present ? $.send(hit.slot, new Bump()).emit(new Scored({ slot })) : $.model
    },
    ReadSpeed: $ => [...$.model, $.player.model!.x],
    RosterChanged($, { changes }) {
      assert.equal("model" in changes[0].previous, false)
      return $.players.map(p => p.model?.x ?? -1)
    }
  },
  step: $ => [...$.model, ...$.players.map(p => p.model?.x ?? -1)]
})
const game = bind((event, { slot, member }) => event._tag === "Dashed" ? new Hit({ slot, member }) : undefined)
const byTag = bind({
  Dashed: (_, { slot, member }) => new Hit({ slot, member }),
  Tired: () => undefined,
  Moved: () => undefined
})
const roster = (member: string | null, present = false): readonly Player.Status[] =>
  [{ slot: 0, member: "0", present: true }, present && member
    ? { slot: 1, member, present: true } : { slot: 1, member, present: false }]
const dash = { player: { slot: 1 }, message: new Dash() }

it("routes mixed submissions, mapped facts and sends immediately, then steps players before the arena", () => {
  assert.equal(game.spec.input, Pilot.spec.input)
  const start = game.initial({}, { players: 2 })
  const frame = game.step(start, { players: [
    { input: { move: 1 }, commands: [new Dash(), new Dash()] },
    { input: { move: -1 }, commands: [new ReadSpeed()] }
  ] })
  assert.deepEqual(frame.playerEvents, [[new Dashed(), new Tired()], [new Moved()]])
  assert.deepEqual(frame.events, [new Scored({ slot: 0 })])
  assert.deepEqual(frame.receipts.map(r => r.message._tag), ["Dash", "Dash", "ReadSpeed"])
  assert.deepEqual(frame.state.model, [0, 10, 7, 6, 6])
  assert.equal(frame.state.players[0]!.model!.time, 0.05)
  assert.equal(start.players[1]!.model!.x, 10)
  assert.equal(frame.roster, undefined)
  assert.ok(Object.isFrozen(frame.state.players[0]!.model))
  assert.throws(() => game.local(new Bump() as never), /Unknown game message/)
})

it("onEmit uses the new member when a slot changes hands and preserves ignored events", () => {
  for (const arena of [game, byTag]) {
    const start = arena.initial({}, { players: roster("first", true) })
    const frame = arena.step(start, { roster: roster("next", true), messages: [dash, dash] })
    assert.deepEqual(frame.events, [new Scored({ slot: 1 })])
    assert.deepEqual(frame.playerEvents, [[new Moved()], [new Dashed(), new Tired()]])
    assert.equal(frame.receipts.length, 2)
  }
  const silent = bind()
  const frame = silent.step(silent.initial({}, { players: 2 }), { messages: [dash] })
  assert.deepEqual(frame.playerEvents, [[], [new Dashed()]])
  assert.deepEqual(frame.events, [])
})

it("checks player onEmit handlers and returned messages for untyped callers", () => {
  const props = () => ({ start: 0 })
  assert.throws(() => Scene.player(rules, { props, onEmit: { Dash: () => undefined } as never }), /Invalid player event Pilot.Dash/)
  assert.throws(() => Scene.player(rules, { props, onEmit: { Dashed: 1 } as never }), /Invalid player event Pilot.Dashed/)
  assert.throws(() => Scene.player(rules, { props, onEmit: { Dashed: () => undefined } as never }), /one onEmit handler per event/)
  for (const message of [new Bump(), new Dash(), new ReadSpeed(), { _tag: "RosterChanged" }]) {
    const arena = bind(() => message as never)
    assert.throws(() => arena.step(arena.initial({}), { messages: [arena.local(new Dash())] }), /Invalid parent message from onEmit/)
  }
  const arena = bind((async () => undefined) as never)
  assert.throws(() => arena.step(arena.initial({}), { messages: [arena.local(new Dash())] }), /must be synchronous/)
})

it.effect("reservations preserve remaining timer duration, vacancy and replacement discard the prior state", () =>
  Effect.gen(function*() {
    const start = game.initial({}, { players: 2 })
    const moved = game.step(start, { messages: [dash] }).state
    const paused = game.step(moved, { roster: roster("1") }).state
    const stored = game.checkpoint(game.step(paused).state)
    const restored = yield* game.restore(stored)
    assert.equal(game.checkpoint(restored), stored)
    assert.equal(restored.players[1]!.model!.time, 0.05)
    const back = game.step(restored, { roster: roster("1", true), messages: [dash] })
    assert.deepEqual(back.playerEvents?.[1], [new Tired()])
    assert.deepEqual(game.step(back.state, { messages: [dash] }).playerEvents?.[1], [new Dashed()])
    const replacement = game.step(restored, { roster: roster("new", true) })
    assert.equal(replacement.state.players[1]!.model!.ready, true)
    assert.equal(replacement.state.players[1]!.model!.x, 10)
    assert.equal(replacement.state.players[1]!.model!.time, 0.2)
    assert.equal(game.step(moved, { roster: roster(null) }).state.players[1]!.model, undefined)
    const corrupt = JSON.parse(stored)
    corrupt.playerState.slots[1].member = "new"
    assert.ok((yield* Effect.flip(game.restore(JSON.stringify(corrupt)))) instanceof Scene.InvalidCheckpoint)
  }))

it.effect("random draws require opt-in and named streams resume from an admission checkpoint", () =>
  Effect.gen(function*() {
    const Die = Player.define({ name: "Die", input: Input.empty, model: Schema.Finite })
    const roll = Die.logic({ init: $ => $.random(), step: $ => $.random.for("roll")() })
    const build = (random: boolean) => Scene.define({ name: "Table", clock: Tick.fixed(60), players: Die }).logic({
      players: Scene.player(roll, { random, props: () => ({}) })
    })
    assert.throws(() => build(false).initial({}), /Enable random/)
    const table = build(true)
    const state = table.step(table.initial({}, { seed: 42 })).state
    const next = yield* table.restore(table.checkpoint(state))
    assert.deepEqual(table.step(next), table.step(state))
    assert.notEqual(table.step(next).state.players[0]!.model, state.players[0]!.model)
  }))

it("checks overlapping tags, input ownership and exact definition identity at runtime", () => {
  for (const extra of [{ input: Input.empty }, { messages: [Dash] }, { messages: [Bump] }]) {
    assert.throws(() => Scene.define({ name: "Invalid", clock: Tick.fixed(60), players: Pilot, ...extra } as never), TypeError)
  }
  const Copy = Player.define(Pilot.spec)
  const arena = Scene.define({ name: "Copy", clock: Tick.fixed(60), players: Copy })
  assert.throws(() => arena.logic({ players: Scene.player(rules, { props: () => ({ start: 0 }) }) }), /definition/)
})

it("bounds cyclic player and arena messages and leaves the previous state usable", () => {
  const loop = Scene.define({ name: "Loop", clock: Tick.fixed(60), players: Pilot, messages: [Hit] }).logic({
    players: Scene.player(rules, {
      props: () => ({ start: 0 }),
      onEmit: {
        Dashed: (_, { slot, member }) => new Hit({ slot, member }),
        Tired: () => undefined,
        Moved: (_, { slot, member }) => new Hit({ slot, member })
      }
    }),
    update: { Hit: ($, { slot }) => $.send(slot, new Bump()) }
  })
  const before = loop.initial({})
  assert.throws(() => loop.step(before, { messages: [loop.local(new Dash())] }), /nesting limit/)
  assert.equal(loop.step(before).state.players[0]!.model!.x, 0)
})

it.effect("both onEmit forms agree on a late slot 63 correction, nested sends and replay", () =>
  Effect.gen(function*() {
    const options = { maxPlayers: 64, hashInterval: 1 }
    const host = yield* Multiplayer.host(Multiplayer.bind(Multiplayer.define(game, options)), {}, { match: "arena" })
    const recording = yield* Replay.record(host)
    const client = yield* Multiplayer.client(Multiplayer.bind(Multiplayer.define(byTag, options)), "63", yield* host.snapshot("63"))
    const first = yield* client.player.send(new Dash())
    const second = yield* client.player.send(new Dash())
    const read = yield* client.player.send(new ReadSpeed())
    const sample = yield* client.step({ move: 1 })
    yield* host.step()
    assert.equal((yield* host.receive("63", sample.packet)).rollback?.from, 1)
    yield* client.receive(yield* host.confirm())
    for (const ticket of [first, second, read]) assert.equal((yield* ticket.awaitConfirmed).player.slot, 63)
    assert.equal(yield* client.checkpoint, yield* host.checkpoint)
    const tape = yield* Replay.decode(Replay.encode(yield* recording.stop))
    const frame = tape.ticks[0]!.frames[0]!
    assert.deepEqual(frame.playerEvents?.[63], [{ _tag: "Dashed" }, { _tag: "Tired" }])
    assert.deepEqual(frame.playerEvents?.[62], [{ _tag: "Moved" }])
    assert.deepEqual(frame.playerEmissions?.[63]?.map(e => e.index), [0, 1])
    assert.equal(frame.playerEmissions?.[62]?.[0]?.source, "Send")
    assert.equal(frame.emissions?.[0]?.source, "Player")
    assert.equal(frame.receipts.length, 3)
    const verified = yield* Replay.verify(byTag, tape)
    assert.equal(verified.state.players[63]!.model!.x, 636)
    assert.equal(verified.state.players[62]!.model!.x, 617)
    assert.equal(byTag.checkpoint(verified.state), yield* host.checkpoint)
    const raw = JSON.parse(Replay.encode(tape))
    raw.ticks[0].frames[0].playerEmissions[63][1].index = 0
    const bad = yield* Replay.decode(JSON.stringify(raw))
    const failure = yield* Effect.flip(Replay.verify(game, bad))
    assert.equal(failure._tag, "Diverged")
    if (failure._tag === "Diverged") assert.deepEqual(failure.path, ["playerEmissions", 63, 1, "index"])
  }))

it.effect("a player version mismatch fails at the rollback handshake", () =>
  Effect.gen(function*() {
    const build = (version: number) => {
      const Pilot = Player.define({ name: "Pilot", version, input: Input.empty, model: Schema.Int })
      const arena = Scene.define({ name: "Match", clock: Tick.fixed(60), players: Pilot }).logic({
        players: Scene.player(Pilot.logic({ init: () => 0 }), { props: () => ({}) })
      })
      return Multiplayer.bind(Multiplayer.define(arena, { maxPlayers: 1 }))
    }
    const host = yield* Multiplayer.host(build(1), {}, { match: "version" })
    const result = yield* Effect.flip(Multiplayer.client(build(2), "0", yield* host.snapshot("0")))
    assert.ok(result instanceof Multiplayer.InvalidPacket)
  }))

it.live("worker frames keep player events separate from arena facts and transfer checkpoint state", () =>
  Effect.gen(function*() {
    const { port1, port2 } = new MessageChannel()
    const detach = WorkerHost.serve(game, port1)
    yield* Effect.addFinalizer(() => Effect.sync(() => { detach(); port1.close() }))
    const worker = yield* WorkerHost.open(game, port2, { props: {}, players: 2 })
    const batch = { messages: [dash, dash] }
    const actual = yield* worker.step(batch)
    const local = game.step(game.initial({}, { players: 2 }), batch)
    assert.deepEqual(actual.events, local.events)
    assert.deepEqual(actual.playerEvents, local.playerEvents)
    assert.ok(actual.playerEvents?.[1]?.[0] instanceof Dashed)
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
  assert.deepEqual(result.events, [new Lap({ slot: 1, member: "1" })])
  assert.equal(result.state.model, 1)
  assert.deepEqual(result.state.players.map(p => p.model), [
    { distance: 0, ready: true }, { distance: 0, ready: false }
  ])
})
