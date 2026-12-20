import { Multiplayer } from "arcadekit/multiplayer"
import { Arena as Relay, Lap, Sprint, duel } from "../examples/players/arena.ts"
import { WorkerHost } from "arcadekit/worker"
import { Replay } from "arcadekit/replay"
import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Event, Input, Message, Player, Scene, Tick } from "arcadekit"

class Dash extends Message.player("Dash") {}
class Boost extends Message.make("Boost") {}
class Recover extends Message.make("Recover") {}
class Bump extends Message.make("Bump") {}
class Dashed extends Event.make("Dashed") {}
class Tired extends Event.make("Tired") {}
class Moved extends Event.make("Moved") {}
class Hit extends Message.make("Hit", { input: { slot: Schema.Int, member: Schema.String } }) {}
class ReadSpeed extends Message.player("ReadSpeed") {}
class Scored extends Event.make("Scored", { slot: Schema.Int }) {}

const Pilot = Scene.define({
  name: "Pilot", input: Input.layout({ move: Input.axis() }),
  props: Schema.Struct({ start: Schema.Int }),
  model: Schema.Struct({ x: Schema.Finite, ready: Schema.Boolean, time: Schema.Finite }),
  messages: [Boost, Bump, Recover], events: [Dashed, Tired, Moved]
})
const rules = Pilot.logic({
  init: $ => ({ x: $.props.start, ready: true, time: 0 }),
  update: {
    Boost($) {
      if (!$.model.ready) return $.emit(new Tired())
      $.after("recharge", 2, new Recover())
      return $.evolve({ x: x => x + 5, ready: false }).emit(new Dashed())
    },
    Recover: $ => $.evolve({ ready: true }),
    Bump: $ => $.evolve({ x: x => x - 3 }).emit(new Moved())
  },
  step: $ => $.evolve({ x: x => x + $.input.move, time: $.tick * $.dt })
})
type Reaction = (event: Scene.Fact<typeof Pilot.spec>, member: string) => Hit | undefined
const bind = (handler?: Reaction | "callback" | "map") => Scene.define({
  name: "Arena", clock: Tick.fixed(20), input: Pilot.spec.input,
  messages: [Dash, Hit, ReadSpeed, Player.RosterChanged], events: [Scored],
  model: Schema.Array(Schema.Finite),
  children: ({ roster }) => {
    const hit = (member: string) => new Hit({ slot: roster.get(member)!.slot, member })
    const placement = {
      keys: roster.members,
      props: (id: string) => ({ start: roster.get(id)!.slot * 10 }),
      status: (id: string) => roster.present(id) ? "active" as const : "paused" as const,
      input: (frame: Scene.InputFrame<Scene.Controls<typeof Pilot.spec>>, id: string) => frame.inputOf(id)
    }
    const pilots = handler === "map"
      ? Scene.childMany(rules, {
          ...placement,
          onEmit: { Dashed: (_, id) => hit(id), Tired: () => undefined, Moved: () => undefined }
        })
      : Scene.childMany(rules, {
          ...placement,
          ...(handler && { onEmit: handler === "callback"
            ? (event, id) => event._tag === "Dashed" ? hit(id) : undefined
            : handler })
        })
    return { pilots }
  }
}).logic({
  init: $ => $.players.map(p => p.slot * 10),
  update: {
    Dash: $ => $.children.pilots.send($.player.member, new Boost()),
    Hit($, { slot, member }) {
      const attacker = $.players[slot]
      if (!attacker?.present || attacker.member !== member) return $.model
      const hit = $.players[slot ^ 1]
      return hit?.present ? $.children.pilots.send(hit.member, new Bump()).emit(new Scored({ slot })) : $.model
    },
    ReadSpeed: $ => [...$.model, $.children.pilots.get($.player.member)!.x],
    RosterChanged($, { changes }) {
      assert.equal("model" in changes[0].previous, false)
      return $.players.map(p => p.member ? $.children.pilots.get(p.member)!.x : -1)
    }
  },
  step: $ => [...$.model, ...$.players.map(p => p.member ? $.children.pilots.get(p.member)!.x : -1)]
})
const game = bind("callback")
const byTag = bind("map")
const facts = (frame: Pick<Scene.Frame<typeof game.spec>, "childEvents">, id: string) =>
  frame.childEvents?.find(group => group.path[0].key === id)?.events.map(event => event._tag)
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
  assert.deepEqual(facts(frame, "0"), ["Dashed", "Tired"])
  assert.deepEqual(facts(frame, "1"), ["Moved"])
  assert.deepEqual(frame.events, [new Scored({ slot: 0 })])
  assert.deepEqual(frame.receipts.map(r => r.message._tag), ["Dash", "Dash", "ReadSpeed"])
  assert.deepEqual(frame.state.model, [0, 10, 7, 6, 6])
  assert.equal(frame.state.children.pilots["0"]!.model.time, 0.05)
  assert.equal(start.children.pilots["1"]!.model.x, 10)
  assert.equal(frame.roster, undefined)
  assert.ok(Object.isFrozen(frame.state.children.pilots["0"]!.model))
  assert.throws(() => game.local(new Bump() as never), /Unknown game message/)
})

it("onEmit uses the new member when a slot changes hands and preserves ignored events", () => {
  for (const arena of [game, byTag]) {
    const start = arena.initial({}, { players: roster("first", true) })
    const frame = arena.step(start, { roster: roster("next", true), messages: [dash, dash] })
    assert.deepEqual(frame.events, [new Scored({ slot: 1 })])
    assert.deepEqual(facts(frame, "0"), ["Moved"])
    assert.deepEqual(facts(frame, "next"), ["Dashed", "Tired"])
    assert.equal(frame.receipts.length, 2)
  }
  const silent = bind()
  const frame = silent.step(silent.initial({}, { players: 2 }), { messages: [dash] })
  assert.deepEqual(facts(frame, "1"), ["Dashed"])
  assert.deepEqual(frame.events, [])
})

it("an untyped player map with a missing handler fails only when that tag is emitted", () => {
  const arena = bind({ Dashed: () => undefined } as never)
  const first = arena.step(arena.initial({}, { players: 2 }), { messages: [dash] })
  assert.deepEqual(facts(first, "1"), ["Dashed"])
  assert.throws(() => arena.step(first.state, { messages: [dash] }), TypeError)
})

it("checks messages returned by player onEmit for untyped callers", () => {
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
    assert.equal(restored.children.pilots["1"]!.model.time, 0.05)
    const back = game.step(restored, { roster: roster("1", true), messages: [dash] })
    assert.deepEqual(facts(back, "1"), ["Tired"])
    assert.deepEqual(facts(game.step(back.state, { messages: [dash] }), "1"), ["Dashed"])
    const replacement = game.step(restored, { roster: roster("new", true) })
    assert.equal(replacement.state.children.pilots.new!.model.ready, true)
    assert.equal(replacement.state.children.pilots.new!.model.x, 10)
    assert.equal(replacement.state.children.pilots.new!.model.time, 0.05)
    assert.equal(game.step(moved, { roster: roster(null) }).state.children.pilots["1"], undefined)
    const corrupt = JSON.parse(stored)
    corrupt.children[1].key = "new"
    assert.ok((yield* Effect.flip(game.restore(JSON.stringify(corrupt)))) instanceof Scene.InvalidCheckpoint)
  }))

it("bounds cyclic child messages and leaves the previous state usable", () => {
  const loop = Scene.define({
    name: "Loop", clock: Tick.fixed(60), input: Pilot.spec.input, messages: [Hit],
    children: () => ({
      pilot: Scene.child(rules, {
        props: { start: 0 },
        onEmit: () => new Hit({ slot: 0, member: "0" })
      })
    })
  }).logic({ update: { Hit: $ => $.children.pilot.send(new Bump()) } })
  const before = loop.initial({})
  assert.throws(() => loop.step(before, { messages: [new Hit({ slot: 0, member: "0" })] }), /cycle/)
  assert.equal(loop.step(before).state.children.pilot.model.x, 0)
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
    assert.deepEqual(facts(frame, "63"), ["Dashed", "Tired"])
    assert.deepEqual(facts(frame, "62"), ["Moved"])
    assert.deepEqual(frame.childEvents?.[1]?.emissions.map(e => e.index), [0, 2])
    assert.equal(frame.childEvents?.[0]?.emissions[0]?.source, "Send")
    assert.equal(frame.emissions?.[0]?.source, "Reaction")
    assert.equal(frame.receipts.length, 3)
    const verified = yield* Replay.verify(byTag, tape)
    assert.equal(verified.state.children.pilots["63"]!.model.x, 636)
    assert.equal(verified.state.children.pilots["62"]!.model.x, 617)
    assert.equal(byTag.checkpoint(verified.state), yield* host.checkpoint)
    const raw = JSON.parse(Replay.encode(tape))
    raw.ticks[0].frames[0].childEvents[1].emissions[1].index = 0
    const bad = yield* Replay.decode(JSON.stringify(raw))
    const failure = yield* Effect.flip(Replay.verify(game, bad))
    assert.equal(failure._tag, "Diverged")
    if (failure._tag === "Diverged") assert.deepEqual(failure.path, ["childEvents", 1, "emissions", 1, "index"])
  }))

it.effect("a player version mismatch fails at the rollback handshake", () =>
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

it.live("worker frames keep keyed child events separate from arena facts and transfer checkpoint state", () =>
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
    assert.deepEqual(facts(actual, "1"), ["Dashed", "Tired"])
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
  assert.deepEqual(Object.values(result.state.children.runners).map(p => p!.model), [
    { distance: 0, ready: true }, { distance: 0, ready: false }
  ])
})
