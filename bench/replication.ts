import assert from "node:assert/strict"
import { Effect, Schema } from "effect"
import { Node, Session } from "arcadekit"
import { Interest, Replica } from "arcadekit/replication"

class Spot extends Node.Contract<Spot>()("Spot", { x: Schema.Int, y: Schema.Int }) {}
const listing = Replica.define({ name: "grid", version: 1, nodes: [Spot] })

/** The ones in the first row move. */
class SpotRules extends Node.Service<SpotRules>()("SpotRules", {
  make: Effect.fnUntraced(function*({ x, y }: { readonly x: number; readonly y: number }) {
    const steps = yield* Node.state(0)
    if (y === 0) yield* Node.process(steps.update(n => (n + 1) % 20))
    return { at: { x, y }, x: y === 0 ? Effect.map(steps.get, steps => x + steps) : x }
  })
}) {}
class Grid extends Node.Service<Grid>()("Grid", {
  make: () => Effect.forEach(Array.from({ length: 1024 }, (_, i) => i), i =>
    SpotRules.add(`Spot ${i}`, { x: i % 32, y: i >> 5 }), { discard: true })
}) {}
const GridGame = Node.simulation(Grid)
const visible = Interest.box({ x: 0, y: 0 }, { x: 15, y: 15 })
const projector = listing.project(GridGame, [
  Replica.implement(Spot, SpotRules, ({ at, x }) => visible(at) ? { x, y: at.y } : null)
])
const session = Effect.runSync(Session.run(GridGame, { people: 2 }))
const plan = projector.bind()
const count = 1000
const publisher = plan.open("bench", "0"), full = plan.open("bench", "0")
const peer = { player: "0", match: "bench" }
const client = Replica.receiver(listing, peer), reference = Replica.receiver(listing, peer)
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
