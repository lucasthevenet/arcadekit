import { strict as assert } from "node:assert"
import { Result, Schema } from "effect"
import { Crafting, Inventory } from "arcadekit/inventory"

const Pack = Inventory.define({
  name: "Pack", slots: 32,
  items: { Clay: { stack: 16 }, Glaze: { stack: 8 }, Mold: { stack: 1 }, Cup: { stack: 8 } }
})
const Book = Crafting.define(Pack, {
  fire: { take: { Clay: 2, Glaze: 1 }, keep: { Mold: 1 }, give: { Cup: 1 } },
  recycle: { take: { Cup: 1 }, give: { Clay: 2, Glaze: 1 } }
})
const market = Schema.Array(Schema.Struct({ workshop: Pack.schema, stall: Pack.schema }))
type Market = typeof market.Type

// Alternate direction to exercise repeated inbound and outbound transfers without resetting stock.
function trade(owners: Market, turn: number): Market {
  return owners.map(({ workshop, stall }, i) => {
    const batches = 1 + (i % 4)
    if (turn % 2 === 0) {
      const fired = Result.getOrThrow(Book.craft(workshop, "fire", batches))
      const next = Result.getOrThrow(Pack.transfer(fired, stall, { Cup: batches }))
      return { workshop: next.source, stall: next.target }
    }
    const next = Result.getOrThrow(Pack.transfer(stall, workshop, { Cup: batches }))
    return { workshop: Result.getOrThrow(Book.craft(next.target, "recycle", batches)), stall: next.source }
  })
}

let owners: Market = Array.from({ length: 128 }, () => ({
  workshop: Pack.initial({ Clay: 143, Glaze: 72, Mold: 1 }), stall: Pack.initial({ Cup: 45 })
}))
for (let turn = 0; turn < 40; turn++) owners = trade(owners, turn)
const checkpoint = JSON.stringify(Schema.encodeSync(market)(owners))
const times: number[] = []
for (let turn = 0; turn < 300; turn++) {
  const start = performance.now()
  owners = trade(owners, turn)
  times.push(performance.now() - start)
}
let restored = Schema.decodeUnknownSync(market)(JSON.parse(checkpoint))
for (let turn = 0; turn < times.length; turn++) restored = trade(restored, turn)
assert.deepEqual(owners, restored)
assert.equal(JSON.stringify(Schema.encodeSync(market)(owners)), checkpoint)
times.sort((a, b) => a - b)
const percentile = (p: number) => +times[Math.ceil(times.length * p) - 1]!.toFixed(3)
console.table({
  inventories: 2 * owners.length, turns: times.length, transactionsPerTurn: owners.length * 2,
  p50ms: percentile(0.5), p95ms: percentile(0.95), p99ms: percentile(0.99),
  checkpointBytes: Buffer.byteLength(checkpoint)
})
