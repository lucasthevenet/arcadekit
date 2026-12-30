/**
 * A whole room with 100 links in the zone of `games/zone.ts`: input comes in as packets, the match runs, and every link is
 * told what its player may know. `LATE=0.01 node bench/crowded.ts [zone|crowd] [ticks]` lets one frame in a hundred come late.
 */
import { Effect } from "effect"
import { Transport } from "arcadekit/transport"
import { declare } from "../packages/arcadekit/dist/internal/kernel/session.js"
import { sessionProtocol } from "../packages/arcadekit/dist/internal/kernel/wire.js"
import { authority } from "../packages/arcadekit/dist/server/authority.js"
import { Fight, Walk, ZoneGame } from "./games/zone.ts"

const [which = "zone", count = "300"] = process.argv.slice(2), last = Number(count), late = Number(process.env.LATE ?? 0), links = 100
const noise = (...words: number[]) => {
  let h = 2166136261
  for (const w of words) {
    h = Math.imul(h ^ w, 16777619)
    h = Math.imul(h ^ h >>> 15, 0x2c1b3c6d)
    h ^= h >>> 12
  }
  return (h >>> 0) / 2 ** 32
}
const grid = (n: number) => Math.round((n * 2 - 1) * 100) / 100
const frameOf = (slot: number, tick: number) => {
  const turn = Math.floor((tick + slot * 7) / 60), strike = tick % 30 === slot % 30
  return { actions: { [Walk.X.id]: grid(noise(slot, turn, 1)), [Walk.Y.id]: grid(noise(slot, turn, 2)), [Fight.Strike.id]: { held: strike, pressed: strike } }, groups: [] }
}
const stat = (all: readonly number[], digits = 2) => {
  const sorted = [...all].sort((a, b) => a - b), at = (p: number) => sorted[Math.floor(p * (sorted.length - 1))]!.toFixed(digits)
  return `mean ${(all.reduce((a, b) => a + b, 0) / all.length).toFixed(digits)}   median ${at(0.5)}   p95 ${at(0.95)}   p99 ${at(0.99)}   most ${at(1)}`
}

await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  const child = declare(ZoneGame as never, "online", { room: "zone", props: { monsters: 1000, gap: which === "crowd" ? 2 : 30 }, seats: 0, seed: 5 })
  const host = yield* authority(child, { match: "zone", places: links, fill: 0, grace: 0, saved: { next: 0, keys: [], players: 0 },
    ...(process.env.PACKETS && { packets: Number(process.env.PACKETS) }),
    ...(process.env.WAIT && { confirmationDelay: Number(process.env.WAIT) })
  } as never)
  const wire = sessionProtocol({ game: "Zone", rules: 0, dt: 1 / 60 })
  let bytes = 0
  const peers = yield* Effect.forEach(Array.from({ length: links }, (_, i) => i), slot => Effect.gen(function*() {
    const [here, there] = yield* Transport.pair({ capacity: 512 })
    yield* Effect.forkScoped(host.enter(there, { key: `k${slot}`, players: 1, playing: [0], wait: false }))
    yield* Effect.forkScoped(Effect.ignore(Effect.forever(Effect.map(here.receive, packet => void (bytes += packet.length)))))
    return { slot, here }
  }))
  for (let i = 0; i < 50; i++) yield* Effect.yieldNow
  /** How many ticks what the links are told is behind the newest one. */
  const behind: number[] = []
  const beats: number[] = [], input: number[] = [], waiting: { readonly due: number; readonly send: Effect.Effect<void, unknown> }[] = []
  for (let tick = 1; tick <= last; tick++) {
    if (tick === 90) bytes = 0
    const next = host.session.progress().predicted + 1
    let at = performance.now()
    for (const { slot, here } of peers) {
      const send = here.send(wire.input("zone", next, { [String(slot)]: frameOf(slot, next) as never }))
      if (noise(slot, tick, 9) < late) waiting.push({ due: tick + 1 + Math.floor(noise(slot, tick, 10) * 4), send })
      else yield* send
    }
    for (const one of waiting.filter(({ due }) => due === tick)) yield* one.send
    for (let i = 0; i < 5; i++) yield* Effect.yieldNow
    if (tick >= 90) input.push(performance.now() - at)
    at = performance.now()
    yield* host.advance
    if (tick >= 90) {
      beats.push(performance.now() - at)
      const { predicted, confirmed } = host.session.progress()
      behind.push(predicted - confirmed)
    }
    // A room rests between two ticks.
    yield* Effect.promise(() => new Promise(resolve => setImmediate(resolve)))
  }
  const { rollbacks } = host.session.progress()
  console.log(`${which}: ${links} links, ${late * 100}% of the frames late, ${beats.length} ticks, ${rollbacks} rollbacks, ${host.peers.length} links left`)
  console.log(`A beat, ms        ${stat(beats)}`)
  console.log(`Taking input, ms  ${stat(input)}`)
  console.log(`Ticks behind      ${stat(behind, 1)}`)
  console.log(`Bytes a link a tick ${(bytes / links / beats.length).toFixed(0)}`)
})) as Effect.Effect<void>)
