// End-to-end ticks of a game that is one world, including copy-on-write, queries, and snapshot publication.
import { strict as assert } from "node:assert"
import { performance } from "node:perf_hooks"
import { Effect } from "effect"
import { Node, Session } from "arcadekit"
import { Phase, Prefab, System, World } from "arcadekit/ecs"
import { Drift, Frozen, Movers, Position, Velocity } from "../packages/arcadekit/test/fixtures/couriers/couriers.ts"

const Particle = Prefab.make("Particle", { p: Position, v: Velocity })
const Bulk = System.define("Bulk", { phase: Phase.motion, query: Movers }).make(({ rows }) => {
  rows.chunks(({ p, v, length }) => {
    for (let i = 0; i < length; i++) {
      p.x[i] = p.x[i]! + v.x[i]!
      p.y[i] = p.y[i]! + v.y[i]!
    }
  })
})

function movement(count: number, system: typeof Drift | typeof Bulk) {
  const world = World.define({ components: [Position, Velocity, Frozen], systems: [system] })
  class Movement extends Node.Service<Movement>()("Movement", {
    make: () => Effect.map(World.add("World", world, world => {
      for (let i = 0; i < count; i++) {
        world.spawn(Particle, {
          p: { x: i % 101, y: i % 113 },
          v: { x: i % 11 - 5, y: i % 13 - 6 }
        })
      }
    }), held => held.view)
  }) {}
  const session = Effect.runSync(Session.run(Node.simulation(Movement)))
  const times: number[] = []
  return {
    run(measure: boolean) {
      const start = performance.now()
      Effect.runSync(session.tick())
      if (measure) times.push(performance.now() - start)
    },
    verify() {
      const state = session.read(view => view), { tick } = session.state
      assert.equal(state.size, count)
      assert.equal(state.count(Movers), count)
      for (const { p, entity: { index: i } } of state.rows(Movers)) {
        assert.equal(p.x, i % 101 + tick * (i % 11 - 5))
        assert.equal(p.y, i % 113 + tick * (i % 13 - 6))
      }
      times.sort((a, b) => a - b)
      const percentile = (p: number) => +times[Math.ceil(times.length * p) - 1]!.toFixed(3)
      return { count, system: system.name, p50ms: percentile(0.50), p95ms: percentile(0.95), p99ms: percentile(0.99) }
    }
  }
}

for (const count of [10_000, 100_000]) {
  const paths = [movement(count, Drift), movement(count, Bulk)]
  for (let tick = -40; tick < 120; tick++) {
    paths.reverse()
    for (const path of paths) path.run(tick >= 0)
  }
  console.table(paths.map(path => path.verify()))
}
