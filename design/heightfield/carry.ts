// What a ground costs in a checkpoint, and which size a player can still join with. Real rooms in one process.
import { gzipSync } from "node:zlib"
import { Effect, Exit } from "effect"
import { Node, Session } from "arcadekit"
import { Vec3 } from "arcadekit/math"
import { Snapshot } from "arcadekit/replay"
import { Body, Body3D, Shape } from "arcadekit/physics/3d"
import { Transport } from "arcadekit/transport"
import { Jolt3D } from "@arcadekit/jolt/3d"
import { joinHost, many, openHost } from "../../packages/arcadekit/test/hosting.ts"
import { asMesh, field, stats, time } from "./shared.ts"

class Crate extends Node.Service<Crate>()("Crate", {
  make: Effect.fnUntraced(function*({ index }: { readonly index: number }) {
    yield* Body3D.make(Body.dynamic({ shape: Shape.box(1, 1, 1) }), { x: index * 2, y: 14, z: 0 })
  })
}) {}
const land = (ground: Body.Definition) => {
  class Land extends Node.Service<Land>()("Land", { make: Effect.asVoid(Body3D.make(ground, Vec3.zero)) }) {}
  return Node.simulation(Node.Service<{ readonly Hike: true }>()("Hike", {
    make: () => Effect.gen(function*() {
      yield* Land.add("Land")
      for (let index = 0; index < 10; index++) yield* Crate.add(`Crate${index}`, { index })
    })
  }))
}
const run = <A, E>(effect: Effect.Effect<A, E, any>) => Effect.runPromise(Effect.scoped(effect).pipe(Effect.provide(Jolt3D.layer)) as Effect.Effect<A, E>)

const flat = Body.fixed({ shape: Shape.box(64, 1, 64) })
const table: Record<string, unknown> = {}
for (const [name, shape] of [["a box", flat.shape], ...[64, 128, 256, 440].flatMap(n => { const f = field(n); return [[`heightfield ${n} by ${n}`, f], ...(n < 200 ? [[`the same as a mesh`.padEnd(20 + n / 64), asMesh(f)]] : [])] })] as [string, Shape.Shape][]) {
  table[name] = await run(Effect.gen(function*() {
    const game = land(Body.fixed({ shape } as Body.Options)), session = yield* Session.run(game)
    for (let i = 0; i < 5; i++) yield* session.tick()
    const writes: number[] = [], prints: number[] = [], loads: number[] = [], ticks: number[] = []
    let text = ""
    for (let i = 0; i < 15; i++) {
      yield* session.tick()
      writes.push(time(() => { text = session.checkpoint() }))
      // A match does this once in 60 confirmed ticks, in `internal/kernel/timeline.ts`.
      prints.push(time(() => { Snapshot.hash(session.checkpoint()) }))
    }
    for (let i = 0; i < 100; i++) {
      const at = performance.now()
      yield* session.tick()
      ticks.push(performance.now() - at)
    }
    for (let i = 0; i < 5; i++) {
      const at = performance.now()
      yield* Session.run(game, { resume: text })
      loads.push(performance.now() - at)
    }
    return { KiB: +(text.length / 1024).toFixed(1), "gzip KiB": +(gzipSync(text).length / 1024).toFixed(1), "write ms": stats(writes), "fingerprint ms": stats(prints), "start from it ms": stats(loads), "tick ms": stats(ticks) }
  }))
}
console.table(table)

/** Whether a page that joins over a link with this limit gets into the match. */
const joins = (shape: Shape.Shape, maxPacketBytes: number) => run(Effect.gen(function*() {
  const game = land(Body.fixed({ shape } as Body.Options)), host = yield* openHost(many(game, { room: "hills" }))
  for (let i = 0; i < 3; i++) yield* host.advance()
  const [ours, theirs] = yield* Transport.pair({ maxPacketBytes })
  yield* host.serve("0", theirs)
  const exit = yield* Effect.exit(joinHost(game, ours, { match: "hills" }))
  return Exit.isSuccess(exit)
}))
for (const [name, limit] of [["1 MiB", 1_048_576], ["256 KiB", 262_144]] as const) {
  for (const [kind, make] of [["heightfield", (n: number) => field(n)], ["mesh", (n: number) => asMesh(field(n))]] as const) {
    let good = 4, bad = 1024
    while (bad - good > 1) {
      const n = good + bad >> 1
      if (await joins(make(n), limit)) good = n
      else bad = n
    }
    console.log(`${name}: a ${kind} of ${good} by ${good} cells joins, and ${bad} by ${bad} does not`)
  }
}

console.log("\nOther ways to write the heights of 256 by 256 cells, in characters")
const varints = (ground: Shape.Heightfield) => {
  const n = ground.columns + 1, h = Array.from(Shape.heights(ground), v => Math.round(v / ground.step)), at = (x: number, z: number) => x < 0 || z < 0 ? 0 : h[z * n + x]!
  let bytes = 0
  for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) {
    const left = at(x, z) - at(x - 1, z) - at(x, z - 1) + at(x - 1, z - 1), zigzag = left < 0 ? -2 * left - 1 : 2 * left
    bytes += zigzag < 128 ? 1 : zigzag < 16384 ? 2 : 3
  }
  return Math.ceil(bytes / 3) * 4
}
const smooth = field(256), rough = field(256, 1, (x, z) => (Math.imul(x * 73 ^ z * 91, 0x9e3779b1) >>> 0) / 2 ** 32 * 10)
for (const [name, ground] of [["hills", smooth], ["noise of 10 m", rough]] as const) {
  console.log(name, { "32 bits": Math.ceil(257 * 257 * 4 / 3) * 4, "16 bits": ground.heights.length, "differences": varints(ground) })
}
