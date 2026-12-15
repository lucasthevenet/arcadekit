import { strict as assert } from "node:assert"
import { Effect, Schema } from "effect"
import { Action, Event, Scene, Tick } from "arcadekit"

class Drew extends Event.make("Drew", { stream: Schema.String }) {}
class Draw extends Action.make("Draw", { input: { stream: Schema.String }, events: [Drew] }) {}
const scene = Scene.define({
  name: "Timers", clock: Tick.fixed(60), model: Schema.Finite, actions: [Draw]
}).logic({
  init($) {
    for (let i = 0; i < 512; i++) $.every(String(i), 12 + i % 60, new Draw({ stream: String(i % 16) }))
    return 0
  },
  decide: { Draw: (_, { stream }) => [new Drew({ stream })] },
  evolve: { Drew: (m, e, $) => m + $.random.for(e.stream)() }
})
let s = scene.initial({})
for (let i = 0; i < 120; i++) s = scene.step(s).state
const checkpoint = scene.checkpoint(s)
const times: number[] = []
let draws = 0
for (let i = 0; i < 600; i++) {
  const start = performance.now()
  const frame = scene.step(s)
  times.push(performance.now() - start)
  draws += frame.scheduled.length
  s = frame.state
}
let copy = Effect.runSync(scene.restore(checkpoint))
for (let i = 0; i < times.length; i++) copy = scene.step(copy).state
assert.equal(scene.checkpoint(copy), scene.checkpoint(s))
times.sort((a, b) => a - b)
const ms = (p: number) => +times[Math.ceil(p * times.length) - 1]!.toFixed(3)
console.table({ timers: s.timers.length, streams: s.streams.length, draws, p50ms: ms(.5), p95ms: ms(.95), p99ms: ms(.99) })
