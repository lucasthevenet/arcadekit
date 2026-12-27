import { strict as assert } from "node:assert"
import { Effect, Schema } from "effect"
import { Node } from "arcadekit"
import { Animation } from "arcadekit/animation"
import { Story } from "arcadekit/testing"
import { Pip } from "../packages/arcadekit/test/fixtures/animation/animation.ts"

const count = 512
const quantiles = (times: number[]) => {
  times.sort((a, b) => a - b)
  const ms = (p: number) => +times[Math.ceil(p * times.length) - 1]!.toFixed(3)
  return { p50ms: ms(.5), p95ms: ms(.95), p99ms: ms(.99) }
}

// The functions alone, as the entities of an ECS world use them.
const flock = Schema.Array(Pip.schema)
function step(actors: typeof flock.Type, tick: number) {
  let catches = 0, weight = 0
  const next = actors.map((s, i) => {
    const change = Pip.step((tick + i) % 60 === 0 ? Pip.play(s, "Leap") : s)
    catches += change.markers.length
    for (const layer of Pip.pose(change.state)) weight += layer.weight
    return change.state
  })
  return { next, catches, weight }
}
let actors: typeof flock.Type = Array.from({ length: count }, () => Pip.initial)
for (let i = 0; i < 60; i++) actors = step(actors, i).next
const saved = JSON.stringify(Schema.encodeSync(flock)(actors))
const times: number[] = []
let markers = 0
for (let i = 0; i < 180; i++) {
  const start = performance.now()
  const result = step(actors, i)
  times.push(performance.now() - start)
  assert.ok(Math.abs(result.weight - count) < 1e-6)
  markers += result.catches
  actors = result.next
}
let copy = Schema.decodeUnknownSync(flock)(JSON.parse(saved))
for (let i = 0; i < times.length; i++) copy = step(copy, i).next
assert.deepEqual(actors, copy)
assert.equal(markers, count * 3)

// A node for each, with a signal that its parent hears.
class Bird extends Node.Service<Bird>()("Bird", {
  make: Effect.fnUntraced(function*({ i }: { readonly i: number }) {
    const caught = yield* Node.state(0), body = yield* Animation.add("Body", Pip)
    yield* Node.connect(body.markers.Catch, () => caught.update(n => n + 1))
    yield* Node.process(Effect.flatMap(Node.tick, tick => (tick + i) % 60 === 0 ? body.play("Leap") : Effect.void))
    return { caught: caught.get }
  })
}) {}
class Flock extends Node.Service<Flock>()("Flock", {
  make: Effect.gen(function*() {
    const birds = yield* Effect.forEach(Array.from({ length: count }, (_, i) => i), i => Bird.add(`Bird${i}`, { i }))
    return { caught: Effect.map(Effect.all(birds.map(bird => bird.caught)), all => all.reduce((a, b) => a + b, 0)) }
  })
}) {}
const story = await Effect.runPromise(Story.simulate(Node.simulation(Flock)))
story.tick(60)
const before = story.read(flock => flock.caught), nodes: number[] = []
for (let i = 0; i < 180; i++) {
  const start = performance.now()
  story.tick()
  nodes.push(performance.now() - start)
}
assert.equal(story.read(flock => flock.caught) - before, count * 3)
console.table({ functions: { actors: count, ...quantiles(times) }, nodes: { actors: count, ...quantiles(nodes) } })
