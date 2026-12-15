import { strict as assert } from "node:assert"
import { Effect, Schema } from "effect"
import { Level, Partition, Region } from "arcadekit/level"
import { Bounds2, Vec2 } from "arcadekit/math"

// A terrain atlas with 4,096 cells per section. Keep import and I/O outside the timed loop.
const terrain = Level.define({})
const maps = Array.from({ length: 16 }, (_, i) => Effect.runSync(Level.decode(terrain, "tiled", {
  orientation: "orthogonal", tilewidth: 1, tileheight: 1,
  layers: [{
    type: "tilelayer", name: "Floor", width: 64, height: 64,
    data: Array.from({ length: 4096 }, (_, j) => (j * 47 + i) % 9)
  }]
})))
const catalog = Partition.make(Array.from({ length: 10_000 }, (_, i) => ({
  id: String(i), bounds: Bounds2.fromCenter(Vec2.make(i % 100 * 64, Math.floor(i / 100) * 64), Vec2.make(64, 64)),
  value: maps[i % maps.length]!
})))
type Plan = typeof terrain.schema.Type
const codec = Region.schema(terrain.schema)
const check = Schema.decodeUnknownSync(Schema.toType(codec))
const encode = Schema.encodeSync(codec)
const decode = Schema.decodeUnknownSync(codec)
const players = [0, 1, 2, 3]
const areas = (tick: number) => players.map(i =>
  Bounds2.fromCenter(Vec2.make(200 + tick * (i + 2), 900 + i * 1250 + tick), Vec2.make(144, 144)))

function advance(state: Region.State<Plan>, tick: number) {
  const wanted = Partition.interest(catalog, areas(tick))
  const { enter, leave } = Region.diff(state, wanted)
  if (enter.length || leave.length) state = Region.schedule(state, {
    tick: tick + 4, enter: enter.map(id => ({ id, value: catalog.get(id) })), leave
  })
  const next = Region.activate(state, tick).state
  check(next)
  return next
}

let world = Region.initial<Plan>()
for (let tick = 1; tick <= 100; tick++) world = advance(world, tick)
const checkpoint = JSON.stringify(encode(world))
const times: number[] = []
for (let tick = 101; tick <= 700; tick++) {
  const start = performance.now()
  world = advance(world, tick)
  times.push(performance.now() - start)
  assert.deepEqual(world.active.map(c => c.id), Partition.interest(catalog, areas(tick - 4)))
}
let replay = decode(JSON.parse(checkpoint))
for (let tick = 101; tick <= 700; tick++) replay = advance(replay, tick)
assert.deepEqual(replay, world)
times.sort((a, b) => a - b)
const percentile = (p: number) => +times[Math.ceil(times.length * p) - 1]!.toFixed(3)
console.table({
  regions: catalog.ids.length, players: players.length, ticks: times.length,
  p50ms: percentile(0.5), p95ms: percentile(0.95), p99ms: percentile(0.99),
  checkpointBytes: Buffer.byteLength(checkpoint)
})
