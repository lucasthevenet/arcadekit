/**
 * What a match of a game with `authority: "server"` costs a room and a page, with every player on a link of 50 ms each way:
 * a shooter for 64 players and a zone with 100 heroes and 1,000 monsters.
 * `node bench/authority.ts [shooter|teams|zone|crowd] [ticks] [ticks between two packets]`
 */
import { Context, Effect } from "effect"
import { Jolt2D } from "@arcadekit/jolt/2d"
import type { Input } from "arcadekit"
import type { Game } from "../packages/arcadekit/dist/internal/kernel/game.js"
import { present } from "../packages/arcadekit/dist/internal/kernel/players.js"
import { program } from "../packages/arcadekit/dist/internal/kernel/program.js"
import type { Fact, State } from "../packages/arcadekit/dist/internal/kernel/records.js"
import type { View } from "../packages/arcadekit/dist/internal/node/tree.js"
import { Showing } from "../packages/arcadekit/dist/server/showing.js"
import { Telling } from "../packages/arcadekit/dist/server/telling.js"
import { Drive, Shooter } from "../packages/arcadekit/test/known-games.ts"
import { Fight, Walk, ZoneGame } from "./games/zone.ts"

const [which = "zone", ticks = "300", between = "1"] = process.argv.slice(2), last = Number(ticks), every = Number(between), warm = 90, delay = 3, dt = 1 / 60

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
const press = (held: boolean) => ({ held, pressed: held })
/** Every player holds what it does for a second or so, and now and then presses something. */
const drive = (slot: number, tick: number): Input.Frame["actions"] => {
  const turn = Math.floor((tick + slot * 7) / 40)
  return {
    [Drive.Steer.id]: grid(noise(slot, turn, 1)), [Drive.Gas.id]: noise(slot, turn, 2) < 0.85 ? 1 : -0.5,
    [Drive.Fire.id]: press(tick % 20 === slot % 20)
  }
}
const walk = (slot: number, tick: number): Input.Frame["actions"] => {
  const turn = Math.floor((tick + slot * 7) / 60)
  return { [Walk.X.id]: grid(noise(slot, turn, 1)), [Walk.Y.id]: grid(noise(slot, turn, 2)), [Fight.Strike.id]: press(tick % 30 === slot % 30) }
}
const cases: Record<string, { readonly game: Game<any, any>; readonly players: number; readonly props: unknown; readonly play: typeof drive }> = {
  shooter: { game: Shooter as never, players: 64, props: { squad: 4 }, play: drive },
  teams: { game: Shooter as never, players: 64, props: { squad: 32 }, play: drive },
  zone: { game: ZoneGame as never, players: 100, props: { monsters: 1000, gap: 30 }, play: walk },
  crowd: { game: ZoneGame as never, players: 100, props: { monsters: 1000, gap: 2 }, play: walk }
}
const chosen = cases[which]
if (!chosen) throw new Error(`There is no ${which}. Take ${Object.keys(cases).join(", ")}`)

const stat = (all: readonly number[], digits = 2) => {
  const sorted = [...all].sort((a, b) => a - b), at = (p: number) => (sorted[Math.floor(p * (sorted.length - 1))] ?? 0).toFixed(digits)
  return `mean ${(all.reduce((a, b) => a + b, 0) / Math.max(1, all.length)).toFixed(digits)}   median ${at(0.5)}   p95 ${at(0.95)}   p99 ${at(0.99)}`
}
/** Where everything is that joined a group, by its id in the room. */
const placesIn = (view: View<unknown>, idOf: (id: number) => number | undefined) => new Map(view.tree.lease(view).root.children.flatMap(group =>
  group.children.flatMap(({ id, freed, place, cells }) =>
    freed || place?.cell === undefined ? [] : [[idOf(id), cells[place.cell] as { x: number; y: number }] as const])))

await Effect.runPromise(Effect.gen(function*() {
  const services = yield* Effect.context<never>(), { game, players, props, play } = chosen
  const ids = Array.from({ length: players }, (_, i) => String(i))
  const run = program(game, { services, props })
  const links = ids.map((id, slot) => ({ id, slot, telling: new Telling(run.compiled.emits, dt, 12) }))
  const pages = [0, Math.floor(players * 0.45)].map(slot => ({
    link: links[slot]!, showing: new Showing(program(game, { services }), dt), way: [] as { readonly at: number; readonly packet: Uint8Array }[],
    shown: new Map<number, Map<number | undefined, { x: number; y: number }>>()
  }))
  const frame = (slot: number, tick: number): Input.Frame => ({ actions: play(slot, tick), groups: [] })
  let state: State = run.start([], "ab".repeat(32))
  const rules: number[] = [], tell: number[] = [], both: number[] = [], bytes: number[] = [], work: number[] = [], off: number[] = [], plain: number[] = []
  for (let tick = 1; tick <= last; tick++) {
    const facts: Fact[] = [], before = state, counts = tick > warm, start = performance.now()
    state = run.tick(state, { players: present(ids), frames: Object.fromEntries(ids.map((id, slot) => [id, frame(slot, tick)])) } as never,
      { emitted: fact => void facts.push(fact) })
    const mid = performance.now()
    const packets = links.map(({ id, slot, telling }) => {
      telling.hear([{ before, now: state, facts }], [id], state)
      return (tick + slot) % every === 0 || tick === 1 ? telling.packet(state, tick) : undefined
    })
    const end = performance.now()
    if (counts) {
      rules.push(mid - start)
      tell.push(end - mid)
      both.push(end - start)
      bytes.push(packets.reduce((sum, packet) => sum + (packet?.length ?? 0), 0) / players)
    }
    const truth = placesIn(state.game, id => id)
    for (const { link, showing, way, shown } of pages) {
      const packet = packets[link.slot]
      if (packet) way.push({ at: tick + delay, packet })
      const start = performance.now()
      while (way[0] && way[0].at <= tick) showing.read(way.shift()!.packet)
      if (showing.tick === 0) continue
      showing.correct()
      while (showing.head < tick + delay + 1) showing.run(new Map([[link.id, frame(link.slot, showing.head + 1)]]))
      if (counts) work.push(performance.now() - start)
      const { view, sure } = showing.eye([link.id])!
      const named = (id: number) => { const number = showing.named(id); return number === undefined ? undefined : link.telling.meant(number) }
      shown.set(showing.head, placesIn(view, named))
      for (const [seen, all] of [[shown.get(tick), off], [placesIn(sure, named), plain]] as const) for (const [id, at] of seen ?? []) {
        const real = id === undefined ? undefined : truth.get(id)
        if (!counts || !real) continue
        const far = Math.hypot(real.x - at.x, real.y - at.y)
        // Somebody who came back to life elsewhere was not walked there.
        if (far < 10) all.push(far)
      }
    }
  }
  console.log(`${which}: ${players} players, a packet every ${every} ticks, ${last - warm} ticks`)
  console.log(`Room, ms a tick       ${stat(both)}`)
  console.log(`  the rules           ${stat(rules)}`)
  console.log(`  telling everybody   ${stat(tell)}`)
  console.log(`Bytes a player a tick ${stat(bytes, 0)}`)
  console.log(`Page, ms a tick       ${stat(work)}`)
  console.log(`Others off by, m      ${stat(off, 3)}`)
  console.log(`  without a guess     ${stat(plain, 3)}`)
}).pipe(Effect.provide(Jolt2D.layer), Effect.provide(Context.empty())) as Effect.Effect<void, any, never>)
