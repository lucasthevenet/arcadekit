/**
 * What a streamed world costs its authority: a tick of the game of `guides/level.md`, with the message that carries the
 * maps, and a checkpoint of the match. Four players cross a world of 10,000 sections.
 */
import { strict as assert } from "node:assert"
import { performance } from "node:perf_hooks"
import { Effect, Schema } from "effect"
import { Node, Node2D } from "arcadekit"
import { Level } from "arcadekit/level"
import { Bounds2, Vec2 } from "arcadekit/math"
import { Spatial2D } from "arcadekit/spatial"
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
const ids = Array.from({ length: 10_000 }, (_, i) => String(i)), mapOf = (id: string) => maps[Number(id) % maps.length]!
const places = Object.fromEntries(ids.map((id, i) => [id, {
  bounds: Bounds2.fromCenter(Vec2.make(i % 100 * 64, Math.floor(i / 100) * 64), Vec2.make(64, 64)),
  // The maps are in memory, so nothing loads these.
  map: Level.asset(Terrain, "tiled", `${id}.tmj`)
}]))
const World = Level.world("World", Terrain, places), index = Spatial2D.bvh(ids, id => places[id]!.bounds)
const players = [0, 1, 2, 3]
const areas = (tick: number) => players.map(i =>
  Bounds2.fromCenter(Vec2.make(200 + tick * (i + 2), 900 + i * 1250 + tick), Vec2.make(144, 144)))
const near = (tick: number) => [...new Set(areas(tick).flatMap(area => index.overlap(area)))].sort()

class Tree extends Node.Service<Tree>()("Tree", {
  make: ({ at }: { readonly at: Node2D.At }) => Effect.as(Node2D.place(at), {})
}) {}
class Section extends Node.Service<Section>()("Section", {
  props: Schema.Struct(World.props),
  make: Effect.fnUntraced(function*({ id, map }) {
    yield* Level.add(map, { Tree: (item, at) => Tree.add(item.id, { at }) })
    return { id }
  })
}) {}
class Land extends Node.Service<Land>()("Land", {
  make: Effect.gen(function*() {
    const sections = yield* World.stream("Sections", Section, { around: Effect.map(Node.tick, areas) })
    return {
      active: Effect.map(sections.all, all => all.map(({ id }) => id).sort()),
      trees: Effect.map(Node.all(Tree), all => all.length)
    }
  })
}) {}
const Game = Node.simulation(Land, { emits: [World.Wanted], accepts: [World.Arrived] })

const open = () => Effect.runSync(Story.simulate(Game))
/** The sections that the authority tells each tick of, for the machine that goes on from the checkpoint. */
const told: (readonly string[])[] = []
let answered = 0
/** What an authority does for a tick, with every map already in memory. */
function advance(tick: number) {
  const questions = story.emitted.slice(answered)
  answered = story.emitted.length
  told[tick] = questions.flatMap(({ message }) => (message as typeof World.Wanted.Type).ids)
  tell(story, tick)
}
function tell(story: ReturnType<typeof open>, tick: number) {
  for (const id of told[tick]!) story.submit(new World.Arrived({ id, map: mapOf(id) }))
  story.tick()
}

const story = open()
for (let tick = 1; tick <= 100; tick++) advance(tick)
const checkpoint = story.checkpoint()
const times: number[] = []
for (let tick = 101; tick <= 700; tick++) {
  const start = performance.now()
  advance(tick)
  times.push(performance.now() - start)
  const active = story.read(({ active }) => active), now = near(tick)
  assert.ok(active.every(id => now.includes(id)))
  // A map takes a tick, and more when the players uncover more than four sections at once.
  const seen = [1, 2, 3].map(ago => near(tick - ago))
  assert.deepEqual(now.filter(id => !active.includes(id) && seen.every(ids => ids.includes(id))), [])
  assert.equal(story.read(({ trees }) => trees), active.length * 4)
}

// Another machine goes on from the checkpoint and ends in the same match.
const resumed = open()
resumed.restore(checkpoint)
for (let tick = 101; tick <= 700; tick++) tell(resumed, tick)
assert.equal(resumed.checkpoint(), story.checkpoint())

times.sort((a, b) => a - b)
const percentile = (p: number) => +times[Math.ceil(times.length * p) - 1]!.toFixed(3)
console.table({
  sections: ids.length, players: players.length, ticks: times.length,
  p50ms: percentile(0.5), p95ms: percentile(0.95), p99ms: percentile(0.99),
  checkpointBytes: Buffer.byteLength(checkpoint)
})
