import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Input, Event, Message, Player, Scene, Session } from "arcadekit"
import { Story } from "arcadekit/testing"
import {
  Catch, Go, Keys, letters, Night, NightView, Paint, period, rounds, Sky, Starfall, StarfallLogic
} from "../examples/timers/timers.ts"



const empty: Input.Frame = { actions: {}, groups: [], messages: [] }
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

class Added extends Event.make("Added", { value: Schema.Int }) {}
class Add extends Message.make("Add", { input: { value: Schema.NumberFromString } }) {}
const add = (value: number) => new Add({ value })

const Counter = Scene.simulation({
  name: "Counter", model: Schema.Array(Schema.Int), messages: [Add], events: [Added]
})
const CounterLogic = Counter.logic({
  init($) {
    $.after("a", 2, add(1))
    $.after("b", 3, add(2))
    return []
  },
  update: {
    Add($, { value }) {
      if (value === 1) return $.after("c", 1, add(4)).set([...$.model, value]).emit(new Added({ value }))
      return $.set([...$.model, value]).emit(new Added({ value }))
    }
  }
})

it.effect("a timer payload crosses a checkpoint through its own codec", () => Effect.gen(function*() {
  const story = yield* Story.simulate(CounterLogic)
  // The queue holds the encoded body, so a non-identity codec is written and read exactly once.
  assert.deepEqual(JSON.parse(story.checkpoint()).nodes[0].timers, [
    { key: "a", due: 2, tag: "Add", body: { _tag: "Add", value: "1" } },
    { key: "b", due: 3, tag: "Add", body: { _tag: "Add", value: "2" } }
  ])
  const waiting = story.checkpoint()
  const copy = yield* Story.simulate(CounterLogic)
  copy.restore(waiting)
  copy.tick(2)
  story.tick(2)
  // A timer the restored node never set still arrives decoded, as the number its codec names.
  assert.deepEqual(copy.model(Counter), [1])
  assert.deepEqual(copy.events.map(fact => fact.body), [new Added({ value: 1 })])
  assert.equal(copy.checkpoint(), story.checkpoint())
  copy.tick(2)
  // Tick 3 is due two timers, and they run in key order: "b" before the "c" the first one set.
  assert.deepEqual(copy.model(Counter), [1, 2, 4])
  assert.equal(JSON.parse(copy.checkpoint()).nodes[0].timers.length, 0)
}))

it.effect("every star is catchable once across different skies and the last timer stops", () => Effect.gen(function*() {
  const plain = yield* Story.simulate(StarfallLogic, { roster: [me] })
  const colored = yield* Story.simulate(StarfallLogic, { roster: [me] })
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
}))

it.effect("a repaint that arrives late replays the same scheduled star and stream cursor", () => Effect.gen(function*() {
  const open = () =>
    Session.run(Session.online(StarfallLogic, { room: "sky", seats: 2 }), { role: "client", authority: me })
  const painted = period - 1

  /** What one member's frame looks like once it has crossed a network. */
  const received = (frame: Input.Frame): Input.Frame => JSON.parse(JSON.stringify(frame))
  const source = yield* open()
  source.send(other, "Sky", new Paint())
  const repaint = received(source.outgoing(other, empty))

  /** One whole match, with the repaint in the frame of the tick it was sent on. */
  const straight = (paint: boolean) => Effect.gen(function*() {
    const game = yield* open()
    for (let tick = 1; tick <= period; tick++) {
      game.line.enroll(tick, both)
      game.line.submit(tick, me, empty)
      game.line.submit(tick, other, paint && tick === painted ? repaint : empty)
      game.line.advance()
      yield* game.confirm(tick)
    }
    return game
  })
  const bare = yield* straight(false)
  const clean = yield* straight(true)

  const late = yield* open()
  for (let tick = 1; tick < painted; tick++) {
    late.line.enroll(tick, both)
    late.line.submit(tick, me, empty)
    late.line.submit(tick, other, empty)
    late.line.advance()
    yield* late.confirm(tick)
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
  yield* late.confirm(period)

  assert.ok(late.progress().rollbacks > 0)
  assert.equal(late.checkpoint(), clean.checkpoint())
  // The rollback changed the sky and nothing else: the star and the timers come from their own stream and queue.
  const after = nodes(late.checkpoint()).get("Starfall")!
  assert.notEqual(after.model.sky, predicted.model.sky)
  assert.deepEqual({ ...after.model, sky: predicted.model.sky }, predicted.model)
  assert.deepEqual(after.timers, predicted.timers)
}))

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
