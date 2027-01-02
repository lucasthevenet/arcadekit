import assert from "node:assert/strict"
import { Effect, Schema } from "effect"
import { Node, Session } from "arcadekit"
import { Interest, Replica } from "arcadekit/replication"

class Spot extends Node.Contract<Spot>()("Spot", { x: Schema.Int, y: Schema.Int }) {}
const listing = Replica.define({ name: "grid", version: 1, nodes: [Spot] })

const visible = Interest.box({ x: 0, y: 0 }, { x: 15, y: 15 })
/** A grid in which the first rows move. Without a `box` everybody sees all of it. */
const grid = (moving: number, box?: typeof visible) => {
  const Rules = Node.implement(Spot, {
    make: Effect.fnUntraced(function*({ x, y }: { readonly x: number; readonly y: number }) {
      const steps = yield* Node.state(0)
      if (y < moving) yield* Node.process(steps.update(n => (n + 1) % 20))
      if (box) yield* Replica.visibleTo(() => box({ x, y }))
      return { x: y < moving ? Effect.map(steps.get, steps => x + steps) : Effect.succeed(x), y: Effect.succeed(y) }
    })
  })
  class Grid extends Node.Service<Grid>()("Grid", {
    make: () => Effect.forEach(Array.from({ length: 1024 }, (_, i) => i), i =>
      Rules.add(`Spot ${i}`, { x: i % 32, y: i >> 5 }), { discard: true })
  }) {}
  return Node.simulation(Grid)
}

const session = Effect.runSync(Session.run(grid(1, visible), { people: 2 }))
const count = 1000
const peer = { player: "0", match: "bench" }
const publisher = Replica.publisher(listing, peer), full = Replica.publisher(listing, peer)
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

/** What a room spends in one tick on all of its viewers, who see the same and answer at once. */
const crowd = (viewers: number) => {
  const match = Effect.runSync(Session.run(grid(32), { people: 1 })), player = null
  const all = Array.from({ length: viewers }, () => ({
    publisher: Replica.publisher(listing, { player, match: "crowd" }), client: Replica.receiver(listing, { player, match: "crowd" })
  }))
  const times: number[] = []
  for (let tick = 0; tick < 220; tick++) {
    Effect.runSync(match.tick())
    const start = performance.now(), packets = all.map(({ publisher }) => publisher.snapshot(match.confirmed)!)
    const elapsed = performance.now() - start
    for (const [i, { publisher, client }] of all.entries()) publisher.control(client.receive(packets[i]!).reply)
    if (tick >= 20) times.push(elapsed)
  }
  return times.sort((a, b) => a - b)[100]!
}
console.log("Publish 1,024 nodes that all move, for everybody (ms per tick)")
for (const viewers of [1, 4, 16]) console.log(`  ${String(viewers).padStart(2)} viewers   median ${crowd(viewers).toFixed(2)}`)
