/**
 * What a kernel tick costs with 512 timers on one node, each rescheduling itself as it comes due.
 *
 * The kernel has one-shot timers, so a repeating timer is a handler that asks for the next one. Every timer that
 * comes due turns into a message the scene handles in round 0, which is what this measures, together with the random
 * draw each handler makes and the commit around them. The same ticks replayed from a checkpoint must land on the
 * same commit, timers and all.
 *
 * Run with `node bench/timers.ts`.
 */
import { strict as assert } from "node:assert"
import { Effect, Schema } from "effect"
import { Event, Message, Scene, Session } from "arcadekit"

class Drew extends Event.make("Drew", { stream: Schema.String }) {}
class Draw extends Message.make("Draw", { input: { key: Schema.String, stream: Schema.String, period: Schema.Int } }) {}

const Timers = Scene.simulation({ name: "Timers", model: Schema.Finite, messages: [Draw], events: [Drew] })
const TimersLogic = Timers.logic({
  init($) {
    for (let i = 0; i < 512; i++) {
      const period = 12 + i % 60
      $.after(String(i), period, new Draw({ key: String(i), stream: String(i % 16), period }))
    }
    return 0
  },
  update: {
    Draw: ($, message) =>
      $.set($.model + $.random()).emit(new Drew({ stream: message.stream }))
        .after(message.key, message.period, message)
  }
})

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runSync(effect as Effect.Effect<A, never>)
const open = (checkpoint?: string) =>
  run(Session.run(Session.local(TimersLogic, { seats: 1, seed: 7 }), checkpoint === undefined ? {} : { checkpoint }))

const game = open()
for (let i = 0; i < 120; i++) run(game.tick())
const checkpoint = game.checkpoint()

const times: number[] = []
let draws = 0
for (let i = 0; i < 600; i++) {
  const next = game.state.tick + 1
  draws += game.state.nodes[0]!.timers.filter(timer => timer.due <= next).length
  const start = performance.now()
  run(game.tick())
  times.push(performance.now() - start)
}

const copy = open(checkpoint)
for (let i = 0; i < times.length; i++) run(copy.tick())
assert.equal(copy.checkpoint(), game.checkpoint())

times.sort((a, b) => a - b)
const ms = (p: number) => +times[Math.ceil(p * times.length) - 1]!.toFixed(3)
console.table({
  timers: game.state.nodes[0]!.timers.length,
  draws,
  p50ms: ms(.5),
  p95ms: ms(.95),
  p99ms: ms(.99)
})
