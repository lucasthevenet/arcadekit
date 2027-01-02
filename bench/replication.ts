import assert from "node:assert/strict"
import { Effect, Schema } from "effect"
import { Node, Session } from "arcadekit"
import { Interest, Replica } from "arcadekit/replication"

class Grid extends Node.Service<Grid>()("Grid", { make: () => Effect.void }) {}
const GridGame = Node.simulation(Grid)
const contract = Replica.Contract("grid", {
  version: 1, shared: Schema.Int, entity: Schema.Struct({ x: Schema.Int, y: Schema.Int })
})
const grid = Array.from({ length: 1024 }, (_, i) => ({ id: String(i), x: i % 32, y: i >> 5, moved: 0 }))
const visible = Interest.box({ x: 0, y: 0 }, { x: 15, y: 15 })
const projector = Replica.implement(contract, GridGame, {
  shared: () => 42,
  entities: {
    from: () => Effect.map(Node.tick, tick => grid.map(item => item.y === 0 ? { ...item, moved: tick % 20 } : item)),
    id: item => item.id, value: ({ x, y, moved }) => ({ x: x + moved, y })
  },
  interest: () => Interest.everybody(visible)
})
const session = Effect.runSync(Session.run(GridGame, { people: 2 }))
const count = 1000
const publisher = projector.open("bench", "1"), full = projector.open("bench", "1")
const peer = { player: "1", match: "bench" }
const client = Replica.receiver(contract, peer), reference = Replica.receiver(contract, peer)
const times: number[] = []
let payload = 0, baseline = 0, deltas = 0
for (let tick = 0; tick < count + 100; tick++) {
  Effect.runSync(session.tick())
  const frame = session.confirmed
  const start = performance.now()
  const packet = publisher.snapshot(frame)!
  const update = client.receive(packet)
  publisher.control(update.reply)
  const elapsed = performance.now() - start
  const complete = full.snapshot(frame)!
  reference.receive(complete)
  assert.deepEqual(client.latest, reference.latest)
  if (tick < 100) continue
  times.push(elapsed)
  if (update._tag === "Delta") deltas++
  payload += Buffer.byteLength(packet)
  baseline += Buffer.byteLength(complete)
}
times.sort((a, b) => a - b)
console.log(`${count} confirmed views, 1,024 candidates, 256 visible, 16 moving, ${deltas} deltas`)
console.log(`Publish, receive and ACK (ms)   median ${times[500]!.toFixed(3)}   p95 ${times[950]!.toFixed(3)}`)
console.log(`UTF-8 payload   ${payload} bytes vs ${baseline} full   ${(100 - 100 * payload / baseline).toFixed(1)}% smaller`)
