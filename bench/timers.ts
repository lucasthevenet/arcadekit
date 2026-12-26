/**
 * What a tick costs with 512 repeating timers on one node.
 *
 * Every timer that comes due runs a handler that draws a random number, writes one cell and announces it, which is
 * what this measures together with the commit around them. The same ticks from a checkpoint must land on the same
 * commit, timers and all.
 *
 * Run with `node bench/timers.ts`.
 */
import { strict as assert } from "node:assert"
import { Duration, Effect, Random, Schema } from "effect"
import { Message, Node, Session } from "arcadekit"

class Drew extends Message.make("Drew", { timer: Schema.Int }) {}

const count = 512
class Timers extends Node.Service<Timers>()("Timers", {
  make: Effect.fnUntraced(function*() {
    const sum = yield* Node.state(0)
    const timers = yield* Effect.forEach(Array.from({ length: count }, (_, i) => i), i =>
      Node.every(Duration.seconds((12 + i % 60) / 60), Effect.gen(function*() {
        const drawn = yield* Random.next
        yield* sum.update(n => n + drawn)
        yield* Node.announce(new Drew({ timer: i }))
      })))
    return { sum: sum.get, waiting: Effect.map(Effect.forEach(timers, timer => timer.left), left => left.filter(s => s > 0).length) }
  })
}) {}
const Game = Node.simulation(Timers, { emits: [Drew] })

const open = (checkpoint?: string) =>
  Session.run(Session.local(Game, { seats: 1, seed: 7 }), checkpoint === undefined ? {} : { checkpoint })

await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  const game = yield* open()
  for (let i = 0; i < 120; i++) yield* game.tick()
  game.drain()
  const checkpoint = game.checkpoint()

  const times: number[] = []
  let draws = 0
  for (let i = 0; i < 600; i++) {
    const start = performance.now()
    yield* game.tick()
    times.push(performance.now() - start)
    draws += game.drain().length
  }

  const copy = yield* open(checkpoint)
  for (let i = 0; i < times.length; i++) yield* copy.tick()
  assert.equal(copy.checkpoint(), game.checkpoint())

  times.sort((a, b) => a - b)
  const ms = (p: number) => +times[Math.ceil(p * times.length) - 1]!.toFixed(3)
  console.table({ timers: game.read(timers => timers.waiting), draws, p50ms: ms(.5), p95ms: ms(.95), p99ms: ms(.99) })
})))
