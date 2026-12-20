import assert from "node:assert/strict"
import { Schema } from "effect"
import { Interest, Replica } from "arcadekit/replication"
import { Race, Track } from "../examples/multiplayer/multiplayer.ts"

const contract = Replica.define({
  name: "grid", version: 1, shared: Schema.Int, entity: Schema.Struct({ x: Schema.Int, y: Schema.Int }),
  interpolate: (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
})
const grid = Array.from({ length: 1024 }, (_, i) => ({ id: String(i), x: i % 32, y: i >> 5 }))
const visible = Interest.box({ x: 0, y: 0 }, { x: 15, y: 15 })
const plan = contract.make({ game: Race,
  shared: () => 42, entities: () => grid, interest: () => visible, id: item => item.id,
  entity: ({ x, y }, state) => ({ x: x + (y === 0 ? state.tick % 20 : 0), y })
})
const initial = Track.initial({}, { players: Race.players.length })
const count = 1000
const publisher = plan.open("bench", "mint"), full = plan.open("bench", "mint")
const client = Replica.receiver(contract, { player: "mint" }), reference = Replica.receiver(contract, { player: "mint" })
const times: number[] = []
let payload = 0, baseline = 0, deltas = 0
for (let tick = 0; tick < count + 100; tick++) {
  const frame = { ...initial, tick }
  const start = performance.now()
  const packet = publisher.snapshot(frame)!
  const update = client.receive(packet)
  publisher.control(update.reply)
  client.sample(tick - 0.5)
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
console.log(`Publish, receive, ACK and interpolate (ms)   median ${times[500]!.toFixed(3)}   p95 ${times[950]!.toFixed(3)}`)
console.log(`UTF-8 payload   ${payload} bytes vs ${baseline} full   ${(100 - 100 * payload / baseline).toFixed(1)}% smaller`)
