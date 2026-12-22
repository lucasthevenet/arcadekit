import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Actions, Message, Event, Player, Session, Scene, Tick } from "arcadekit"
import { Replay } from "arcadekit/replay"
import { Story } from "arcadekit/testing"
import {
  Catch, Go, Keys, letters, Night, NightView, Paint, period, rounds, Sky, Starfall, StarfallLogic
} from "../examples/timers/timers.ts"

class Added extends Event.make("Added", { value: Schema.Int }) {}
class Zero extends Event.make("Zero") {}
class Add extends Message.make("Add", { input: { value: Schema.NumberFromString } }) {}
const add = (value: number) => new Add({ value })
const clock = Tick.fixed(30)
const Counter = Scene.define({
  name: "Counter", clock, model: Schema.Array(Schema.Int), messages: [Add],
  events: [Added, Zero]
}).logic({
  init($) {
    $.every("b", 2, add(2))
    $.after("a", 4, add(99))
    $.after("a", 2, add(1))
    $.after("c", 2, add(0))
    return []
  },
  update: {
    Add($, { value }) {
      if (!value) return $.emit(new Zero())
      if (value === 2 && $.tick === 4) assert.equal($.cancel("b"), true)
      if (value === 1) $.after("d", 1, add(4))
      return $.set([...$.model, value]).emit(new Added({ value }))
    }
  }
})

it("one-shot and recurring timers run in key order before player messages and restore typed payloads", () => {
  const start = Counter.initial({})
  const json = Counter.checkpoint(start)
  assert.equal(JSON.parse(json).timers[0].message.value, "1")
  const saved = Effect.runSync(Counter.restore(json))
  assert.ok(saved.timers[0]!.message instanceof Add)
  assert.deepEqual(saved, start)
  const first = Counter.step(saved)
  assert.equal(first.state.timers, saved.timers)
  const due = Counter.step(first.state, { messages: [add(3)] })
  assert.deepEqual(due.scheduled.map(t => [t.key, t.receipt.message.value]), [["a", 1], ["b", 2], ["c", 0]])
  assert.deepEqual(due.events.map(e => e._tag), ["Added", "Added", "Zero", "Added"])
  assert.deepEqual(due.state.model, [1, 2, 3])
  assert.deepEqual(due.state.timers.map(t => [t.at, t.key]), [[3, "d"], [4, "b"]])
  const end = Counter.step(Counter.step(due.state).state)
  assert.deepEqual(end.state.model, [1, 2, 3, 4, 2])
  assert.equal(end.state.timers.length, 0)
  assert.equal(Counter.checkpoint(start), json)
})

it.effect("scheduled messages are replay evidence and never consume an input ticket", () =>
  Effect.gen(function*() {
    const program = Counter
    const session = yield* Session.open(program, {})
    const recorder = yield* Replay.record(session, { checkpointInterval: 2 })
    yield* session.step()
    const t = yield* session.send(add(3))
    const frame = yield* session.step()
    assert.equal(yield* t.awaitConfirmed, frame.receipts[0])
    yield* session.step()
    yield* session.step()
    const tape = yield* Replay.decode(Replay.encode(yield* recorder.stop))
    assert.equal(tape.ticks[1]!.frames[0]!.receipts.length, 1)
    assert.equal(tape.ticks[1]!.frames[0]!.scheduled?.length, 3)
    assert.equal((yield* Replay.verify(program, tape)).checkpoint, yield* session.checkpoint)
    assert.deepEqual((yield* Replay.seek(program, tape, 3)).state.model, [1, 2, 3, 4])
  }))

it("malformed timer queues and random cursors fail checkpoint validation", () => {
  const data = JSON.parse(Counter.checkpoint(Counter.initial({})))
  const [first] = data.timers
  for (const patch of [
    { timers: [first, first] }, { timers: [...data.timers].reverse() },
    { timers: [{ ...first, at: 0 }] }, { timers: [{ ...first, interval: 1 }] },
    { timers: [{ ...first, message: { _tag: "Other" } }] }, { timers: [{ ...first, message: { _tag: "Add", value: 3 } }] },
    { streams: [["a", 1], ["a", 2]] }, { streams: [["", 1]] }, { streams: [["k", 2 ** 32]] }
  ]) assert.ok(Effect.runSync(Effect.flip(Counter.restore(JSON.stringify({ ...data, ...patch })))) instanceof Scene.InvalidCheckpoint)
})

it("named streams start from the seed and are isolated from other streams and default draws", () => {
  const make = (noise: number) => Scene.define({ name: "Draw", clock, model: Schema.Array(Schema.Finite) }).logic({
    init({ random }) {
      for (let i = 0; i < noise; i++) random()
      return []
    },
    step($) {
      const loot = $.random.for("loot")
      const n = loot()
      for (let i = 0; i < noise; i++) $.random.for("effects")()
      return [n, $.random.for("loot")(), loot()]
    }
  })
  const a = make(0), b = make(50)
  const fresh = a.step(a.initial({}, { seed: 123 })).state
  const original = b.initial({}, { seed: 123 })
  const first = b.step(Effect.runSync(b.restore(b.checkpoint(original)))).state
  assert.deepEqual(first.model, fresh.model)
  assert.equal(new Set(fresh.model).size, 3)
  assert.notDeepEqual(first.model, b.step(b.initial({}, { seed: 124 })).state.model)
  assert.deepEqual(b.step(Effect.runSync(b.restore(b.checkpoint(first)))).state.model, a.step(fresh).state.model)
  assert.deepEqual(first.streams.map(([k]) => k), ["effects", "loot"])
})

it("invalid delays, leaks and failed ticks cannot mutate a published queue or cursor", () => {
  let draw: () => number, cancel: () => boolean
  const test = Scene.define({
    name: "Clock", clock, model: Schema.Int, messages: [Add],
    events: [Added, Zero]
  }).logic({
    init($) {
      for (const n of [0, -1, 1.5, Infinity, NaN]) assert.throws(() => $.after("x", n, add(1)))
      assert.throws(() => $.every("", 1, add(2)))
      assert.throws(() => $.random.for(" "))
      $.after("a", 1, add(3))
      draw = $.random.for("spin")
      cancel = () => $.cancel("a")
      return 0
    },
    update: { Add($) {
      $.random.for("spin")()
      $.every("b", 2, add(4))
      return $.emit(new Added({ value: 3 }))
    } },
    step($) { $.after("x", Number.MAX_SAFE_INTEGER, add(1)); return 1 }
  })
  const start = test.initial({})
  assert.throws(() => draw(), /ended/)
  assert.throws(() => cancel(), /ended/)
  const before = test.checkpoint(start)
  assert.throws(() => test.step(start), RangeError)
  assert.equal(test.checkpoint(start), before)
})


const empty: Actions.Frame = { actions: {}, groups: [], messages: [] }
const me = Player.Id.make("P")
const other = Player.Id.make("Q")
const both = [me, other]

interface Saved {
  readonly path: string
  readonly model: Record<string, number | boolean>
  readonly timers: readonly { readonly key: string; readonly due: number }[]
}

/** The saved nodes of a commit, by path, which is the one place a test can read a predicted tree from. */
const nodes = (checkpoint: string): Map<string, Saved> =>
  new Map((JSON.parse(checkpoint).nodes as readonly Saved[]).map(node => [node.path, node]))

it("every star is catchable once across different skies and the last timer stops", () => {
  const plain = Story.simulate(StarfallLogic, { roster: [me] })
  const colored = Story.simulate(StarfallLogic, { roster: [me] })
  for (let i = 0; i < rounds * period; i++) {
    assert.equal(plain.model(Starfall)!.star, colored.model(Starfall)!.star)
    const cell = plain.model(Starfall)!.star
    const hit = i % period === 0
    if (hit) {
      // Twice, because only the first of them may score.
      for (const story of [plain, colored]) {
        story.submit(me, Starfall, new Catch({ cell }))
        story.submit(me, Starfall, new Catch({ cell }))
      }
    }
    colored.submit(me, Sky, new Paint())
    const seen = plain.events.length
    plain.tick()
    colored.tick()
    if (hit) assert.deepEqual(plain.events.slice(seen).map(fact => fact.tag), ["Caught", "Miss"])
  }
  assert.deepEqual(nodes(plain.checkpoint()).get("Starfall")!.timers, [])
  assert.equal(plain.model(Starfall)!.finished, true)
  assert.equal(colored.model(Starfall)!.score, rounds)
  assert.equal(colored.model(Starfall)!.round, rounds)
  assert.notEqual(colored.model(Sky)!.palette, 0)
  const settled = plain.model(Starfall)
  plain.tick()
  assert.deepEqual(plain.model(Starfall), settled)
})

it("a repaint that arrives late replays the same scheduled star and stream cursor", () => {
  const open = () =>
    Session.run(Session.online(StarfallLogic, { room: "sky", seats: 2 }), { role: "client", authority: me })
  const painted = period - 1

  /** What one member's frame looks like once it has crossed a network. */
  const received = (frame: Actions.Frame): Actions.Frame => JSON.parse(JSON.stringify(frame))
  const source = open()
  source.send(other, "Sky", new Paint())
  const repaint = received(source.outgoing(other, empty))

  /** One whole match, with the repaint in the frame of the tick it was sent on. */
  const straight = (paint: boolean) => {
    const game = open()
    for (let tick = 1; tick <= period; tick++) {
      game.line.enroll(tick, both)
      game.line.submit(tick, me, empty)
      game.line.submit(tick, other, paint && tick === painted ? repaint : empty)
      game.line.advance()
      Effect.runSync(game.confirm(tick))
    }
    return game
  }
  const bare = straight(false)
  const clean = straight(true)

  const late = open()
  for (let tick = 1; tick < painted; tick++) {
    late.line.enroll(tick, both)
    late.line.submit(tick, me, empty)
    late.line.submit(tick, other, empty)
    late.line.advance()
    Effect.runSync(late.confirm(tick))
  }
  // The repaint's own tick and the ones after it are predicted before its frame lands.
  for (let tick = painted; tick <= period; tick++) {
    late.line.enroll(tick, both)
    late.line.submit(tick, me, empty)
    late.line.advance()
  }
  const predicted = nodes(bare.checkpoint()).get("Starfall")!
  late.line.submit(painted, other, repaint)
  for (let tick = painted + 1; tick <= period; tick++) late.line.submit(tick, other, empty)
  Effect.runSync(late.confirm(period))

  assert.ok(late.progress().rollbacks > 0)
  assert.equal(late.checkpoint(), clean.checkpoint())
  // The rollback changed the sky and nothing else: the star and the timers come from their own stream and queue.
  const after = nodes(late.checkpoint()).get("Starfall")!
  assert.notEqual(after.model.sky, predicted.model.sky)
  assert.deepEqual({ ...after.model, sky: predicted.model.sky }, predicted.model)
  assert.deepEqual(after.timers, predicted.timers)
})

it.effect("pausing stops the night's clock, resuming keeps the run, and dawn offers a new one", () =>
  Effect.gen(function*() {
    const story = yield* Story.run(NightView, { actions: [Keys], roster: [me] })
    const at = () => Effect.map(story.model(Starfall), game => game?.round ?? 0)
    // A night that has not started yet never advances, however long the page runs.
    yield* story.tick(40)
    assert.deepEqual(yield* story.model(Night), { game: 0, running: false, played: false })
    assert.equal(yield* at(), 1)

    yield* story.send(Night, new Go())
    yield* story.tick(period + 2)
    assert.equal(yield* at(), 2)
    // Escape pauses, and the stars stand still until the player asks for them again.
    yield* story.press(0, Keys.pause)
    const held = yield* story.model(Starfall)
    yield* story.tick(period * 2)
    assert.deepEqual(yield* story.model(Starfall), held)
    yield* story.send(Night, new Go())
    yield* story.tick(period)
    assert.equal(yield* at(), 3)
    assert.equal((yield* story.model(Night))?.played, true)

    // Catching the star that is up scores it, and a letter reaches the simulation as the tile does.
    const lit = (yield* story.model(Starfall))!.star
    yield* story.press(0, Keys[letters[lit]! as "q"])
    yield* story.tick(2)
    assert.equal((yield* story.model(Starfall))?.score, 1)

    // Dawn stops the clock by itself, and playing again is a new session of the same logic.
    yield* story.tick(period * rounds)
    assert.equal((yield* story.model(Starfall))?.finished, true)
    assert.equal((yield* story.model(Night))?.running, false)
    yield* story.send(Night, new Go())
    yield* story.tick(2)
    assert.deepEqual(yield* story.model(Night), { game: 1, running: true, played: true })
    assert.equal((yield* story.model(Starfall))?.score, 0)
    assert.equal((yield* story.model(Starfall))?.finished, false)
  }))
