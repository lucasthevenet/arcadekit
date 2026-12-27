/**
 * What a streamed world costs its authority: a tick of the game of `guides/level.md`, with the message that carries the
 * maps, and a checkpoint of the match. Four players cross a world of 10,000 sections.
 */
import { strict as assert } from "node:assert"
import { performance } from "node:perf_hooks"
import { Effect, Schema } from "effect"
import { Message, Node, Node2D } from "arcadekit"
import { Level, Partition, Region } from "arcadekit/level"
import { Bounds2, Vec2 } from "arcadekit/math"
import { Story } from "arcadekit/testing"

const Terrain = Level.define({ Tree: Schema.Struct({}) }, { tiles: ["Floor"] })
// 16 maps with 4,096 cells and four trees each. Importing them is not part of a tick.
const maps = Array.from({ length: 16 }, (_, i) => Effect.runSync(Level.decode(Terrain, "tiled", {
  orientation: "orthogonal", tilewidth: 1, tileheight: 1,
  layers: [{
    type: "tilelayer", name: "Floor", width: 64, height: 64,
    data: Array.from({ length: 4096 }, (_, j) => (j * 47 + i) % 9)
  }, {
    type: "objectgroup", name: "Trees",
    objects: Array.from({ length: 4 }, (_, j) => ({ id: j + 1, type: "Tree", x: j * 9, y: j * 7 }))
  }]
})))
const catalog = Partition.make(Array.from({ length: 10_000 }, (_, i) => ({
  id: String(i), bounds: Bounds2.fromCenter(Vec2.make(i % 100 * 64, Math.floor(i / 100) * 64), Vec2.make(64, 64)),
  value: maps[i % maps.length]!
})))
const players = [0, 1, 2, 3], lead = 4
const near = (tick: number) => Partition.interest(catalog, players.map(i =>
  Bounds2.fromCenter(Vec2.make(200 + tick * (i + 2), 900 + i * 1250 + tick), Vec2.make(144, 144))))

class Announced extends Message.authority("Announced", { change: Region.changeSchema(Terrain.schema) }) {}

class Tree extends Node.Service<Tree>()("Tree", {
  make: ({ at }: { readonly at: Node2D.At }) => Effect.as(Node2D.place(at), {})
}) {}
class Section extends Node.Service<Section>()("Section", {
  props: Schema.Struct({ id: Schema.String, plan: Terrain.schema }),
  make: Effect.fnUntraced(function*({ id, plan }) {
    yield* Level.add(plan, { Tree: (item, at) => Tree.add(item.id, { at }) })
    return { id }
  })
}) {}
class Land extends Node.Service<Land>()("Land", {
  make: Effect.gen(function*() {
    const state = yield* Node.state(Region.initial<typeof Terrain.schema.Type>(), { schema: Region.schema(Terrain.schema) })
    const sections = yield* Node.group("Sections", Section)
    yield* Node.connect(Node.told(Announced), ({ change }) => state.update(now => Region.schedule(now, change)))
    yield* Node.process(Effect.gen(function*() {
      const next = Region.activate(yield* state.get, yield* Node.tick)
      yield* state.set(next.state)
      yield* sections.free(({ id }) => next.exited.some(chunk => chunk.id === id))
      for (const { id, value } of next.entered) yield* sections.spawn({ id, plan: value })
    }))
    return {
      active: Effect.map(sections.all, all => all.map(({ id }) => id).sort()),
      trees: Effect.map(Node.all(Tree), all => all.length),
      missing: (wanted: readonly string[]) => Effect.map(state.get, now => Region.diff(now, wanted))
    }
  })
}) {}
const Game = Node.simulation(Land, { accepts: [Announced] })

const open = () => Effect.runSync(Story.simulate(Game))
/** What an authority does for a tick, with every map already in memory. */
function advance(story: ReturnType<typeof open>, tick: number) {
  const { enter, leave } = story.read(({ missing }) => missing(near(tick)))
  if (enter.length || leave.length) {
    story.submit(new Announced({
      change: { tick: tick + lead, enter: enter.map(id => ({ id, value: catalog.get(id) })), leave }
    }))
  }
  story.tick()
}

const story = open()
for (let tick = 1; tick <= 100; tick++) advance(story, tick)
const checkpoint = story.checkpoint()
const times: number[] = []
for (let tick = 101; tick <= 700; tick++) {
  const start = performance.now()
  advance(story, tick)
  times.push(performance.now() - start)
  const active = near(tick - lead)
  assert.deepEqual(story.read(({ active }) => active), active)
  assert.equal(story.read(({ trees }) => trees), active.length * 4)
}

// Another machine goes on from the checkpoint and ends in the same match.
const resumed = open()
resumed.restore(checkpoint)
for (let tick = 101; tick <= 700; tick++) advance(resumed, tick)
assert.equal(resumed.checkpoint(), story.checkpoint())

times.sort((a, b) => a - b)
const percentile = (p: number) => +times[Math.ceil(times.length * p) - 1]!.toFixed(3)
console.table({
  sections: catalog.ids.length, players: players.length, ticks: times.length,
  p50ms: percentile(0.5), p95ms: percentile(0.95), p99ms: percentile(0.99),
  checkpointBytes: Buffer.byteLength(checkpoint)
})
