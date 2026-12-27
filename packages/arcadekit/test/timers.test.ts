import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect } from "effect"
import { Input, Player } from "arcadekit"
import { Story } from "arcadekit/testing"
import { Catch, Hand, Keys, NightView, StarfallGame, letters, period, rounds, DefaultKeys, HandKeys } from "./fixtures/timers/timers.ts"
import { present } from "../src/internal/kernel/players.js"
import { many, shared } from "./hosting.ts"

const me = Player.Id.make("P")
const other = Player.Id.make("Q")
const both = [me, other]

it.effect("every star is catchable once across different skies and the last timer stops", () => Effect.gen(function*() {
  const plain = yield* Story.simulate(StarfallGame, { roster: [me] })
  const colored = yield* Story.simulate(StarfallGame, { roster: [me] })
  for (let i = 0; i < rounds * period; i++) {
    const cell = plain.read(game => game.star)
    assert.equal(cell, colored.read(game => game.star))
    const hit = i % period === 0
    if (hit) {
      assert.ok(cell !== null)
      // Twice, because only the first of them may score.
      for (const story of [plain, colored]) {
        story.raise(me, new Catch({ cell }))
        story.raise(me, new Catch({ cell }))
      }
    }
    colored.raise(me, Hand.Paint)
    const seen = plain.emitted.length
    plain.tick()
    colored.tick()
    if (hit) assert.deepEqual(plain.emitted.slice(seen).map(fact => fact.tag), ["Caught", "Miss"])
  }
  assert.equal(plain.read(game => game.left), 0)
  assert.equal(plain.state.model.finished, true)
  assert.equal(colored.state.model.score, rounds)
  assert.equal(colored.state.model.round, rounds)
  assert.notEqual(colored.state.model.sky, 0)
  const settled = plain.state.model
  plain.tick(period)
  assert.deepEqual(plain.state.model, settled)
  assert.equal(plain.emitted.filter(fact => fact.tag === "Finished").length, 1)
}))

it.effect("a repaint that arrives late replays the same stars and the same timer", () => Effect.gen(function*() {
  const open = () =>
    shared(many(StarfallGame, { room: "sky", seats: 2 }))
  const painted = period - 1

  /** What one member's frame looks like once it has crossed a network. */
  const received = (frame: Input.Frame): Input.Frame => JSON.parse(JSON.stringify(frame))
  const source = yield* open()
  source.press(other, Hand.Paint)
  const repaint = received(source.outgoing(other, Input.neutral))

  /** One whole match, with the repaint in the frame of the tick it was sent on. */
  const straight = (paint: boolean) => Effect.gen(function*() {
    const game = yield* open()
    for (let tick = 1; tick <= period; tick++) {
      game.line.enroll(tick, present(both))
      game.line.submit(tick, me, Input.neutral)
      game.line.submit(tick, other, paint && tick === painted ? repaint : Input.neutral)
      game.line.advance()
      yield* game.confirm(tick)
    }
    return game
  })
  const bare = yield* straight(false)
  const clean = yield* straight(true)

  const late = yield* open()
  for (let tick = 1; tick < painted; tick++) {
    late.line.enroll(tick, present(both))
    late.line.submit(tick, me, Input.neutral)
    late.line.submit(tick, other, Input.neutral)
    late.line.advance()
    yield* late.confirm(tick)
  }
  // The repaint's own tick and the ones after it are predicted before its frame lands.
  for (let tick = painted; tick <= period; tick++) {
    late.line.enroll(tick, present(both))
    late.line.submit(tick, me, Input.neutral)
    late.line.advance()
  }
  late.line.submit(painted, other, repaint)
  for (let tick = painted + 1; tick <= period; tick++) late.line.submit(tick, other, Input.neutral)
  yield* late.confirm(period)

  assert.ok(late.progress().rollbacks > 0)
  assert.equal(late.checkpoint(), clean.checkpoint())
  // The rollback changed the sky and nothing else: the stars were drawn before anybody could paint.
  const before = bare.confirmed, after = late.confirmed
  assert.notEqual(after.model.sky, before.model.sky)
  assert.deepEqual({ ...after.model, sky: before.model.sky }, before.model)
  assert.equal(after.game.read(game => game.left), before.game.read(game => game.left))
}))

it.effect("pausing stops the night's clock, resuming keeps the run, and dawn offers a new one", () =>
  Effect.gen(function*() {
    const story = yield* Story.run(NightView).pipe(Effect.provide(Input.layer(DefaultKeys, HandKeys)))
    const seen = story.read(night => night.seen)
    const running = story.read(night => night.running), played = story.read(night => night.played)
    const round = Effect.map(seen, game => game?.round)
    // A night that has not started yet never advances, however long the page runs.
    yield* story.tick(40)
    assert.deepEqual([yield* running, yield* played], [false, false])
    assert.equal(yield* round, 1)

    yield* story.press(0, Keys.Go)
    yield* story.tick(period)
    assert.equal(yield* round, 2)
    // Escape pauses, and the stars stand still until the player asks for them again.
    yield* story.press(0, Keys.Pause)
    const held = yield* seen
    yield* story.tick(period * 2)
    assert.deepEqual(yield* seen, held)
    yield* story.press(0, Keys.Go)
    yield* story.tick(period)
    assert.equal(yield* round, 3)
    assert.equal(yield* played, true)

    // Catching the star that is up scores it, and a letter reaches the game as the tile does.
    const lit = (yield* seen)!.star!
    yield* story.press(0, Keys[letters[lit]!.toUpperCase() as "Q"])
    yield* story.tick(2)
    assert.equal((yield* seen)?.score, 1)

    // Dawn stops the clock by itself, and playing again is a new session of the same game.
    yield* story.tick(period * rounds)
    assert.equal((yield* seen)?.finished, true)
    assert.equal(yield* running, false)
    yield* story.press(0, Keys.Go)
    assert.deepEqual([yield* running, yield* played], [true, true])
    assert.equal((yield* seen)?.score, 0)
    assert.equal((yield* seen)?.finished, false)
  }))
