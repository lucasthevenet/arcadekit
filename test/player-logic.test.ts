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
const game = Arena.logic({
  players: Scene.player(rules, {
    props: (_, slot) => ({ start: slot * 10 }),
    onEmit: { Dashed: (_, { slot, member }) => new Hit({ slot, member }) }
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
        Moved: (_, { slot, member }) => new Hit({ slot, member })
      }
    }),
    update: { Hit: ($, { slot }) => $.send(slot, new Bump()) }
  })
  const before = loop.initial({})
  assert.throws(() => loop.step(before, { messages: [loop.local(new Dash())] }), /nesting limit/)
  assert.equal(loop.step(before).state.players[0]!.model!.x, 0)
})
