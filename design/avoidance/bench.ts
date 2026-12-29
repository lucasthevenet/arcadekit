/**
 * Milliseconds of processor time for one tick of a whole session, with units that cross an open field at one unit per 8 square units.
 * `alone` is the same game without `Avoidance`, so the difference is what it costs.
 *
 *     node --experimental-strip-types design/avoidance/bench.ts <counts> <rounds>
 */
import { loadavg } from "node:os"
import { Effect } from "effect"
import { Node, Node2D, Session } from "arcadekit"
import { Vec2 } from "arcadekit/math"
import { Avoidance, Steering } from "arcadekit/navigation"
import { rnd, seed } from "./scenes.ts"

interface Props { readonly at: Vec2.Vec2; readonly goal: Vec2.Vec2; readonly minds: boolean }
class Walker extends Node.Service<Walker>()("Walker", {
  make: Effect.fnUntraced(function*({ at, goal, minds }: Props) {
    const place = yield* Node2D.place(at), unit = minds ? yield* Avoidance.unit({ radius: 0.4 }) : undefined
    yield* Node.process(Effect.gen(function*() {
      const now = yield* place.get, delta = yield* Node.delta, wanted = Steering.seek(now, goal, 2)
      const velocity = unit ? yield* unit.steer(wanted) : wanted
      yield* place.set({ ...now, x: now.x + velocity.x * delta, y: now.y + velocity.y * delta })
    }))
  })
}) {}
class Root extends Node.Service<Root>()("Root", {
  make: Effect.fnUntraced(function*({ units }: { readonly units: readonly Props[] }) {
    for (const [i, unit] of units.entries()) yield* Walker.add(`unit${i}`, unit)
  })
}) {}
/** The machine is shared, so this is the time of this process and not of the wall. */
const clock = () => { const { user, system } = process.cpuUsage(); return (user + system) / 1000 }
const Game = Node.simulation(Root), Warm = 30, Ticks = 90

const round = (count: number, minds: boolean) => Effect.runSync(Effect.scoped(Effect.gen(function*() {
  seed(1)
  const side = Math.sqrt(count * 8), at: Vec2.Vec2[] = []
  while (at.length < count) {
    const p = Vec2.make(rnd() * side, rnd() * side)
    if (at.every(q => Vec2.distance(p, q) > 1)) at.push(p)
  }
  const session = yield* Session.run(Game, { props: { units: at.map(at => ({ at, goal: Vec2.make(rnd() * side, rnd() * side), minds })) } })
  for (let i = 0; i < Warm; i++) yield* session.tick()
  const start = clock()
  for (let i = 0; i < Ticks; i++) yield* session.tick()
  return (clock() - start) / Ticks
})))

const [, , counts = "100,300,500,1000", rounds = "5"] = process.argv, rows: Record<string, unknown> = {}
const say = (all: number[]) => { const s = all.sort((a, b) => a - b); return `${s[s.length >> 1]!.toFixed(2)} (${s[0]!.toFixed(2)} to ${s.at(-1)!.toFixed(2)})` }
console.log("load before", loadavg().map(n => n.toFixed(1)).join(" "))
for (const count of counts.split(",").map(Number)) {
  round(count, true)
  rows[count] = Object.fromEntries([true, false].map(minds => [minds ? "with" : "alone", say(Array.from({ length: +rounds }, () => round(count, minds)))]))
}
console.table(rows)
console.log("load after", loadavg().map(n => n.toFixed(1)).join(" "))
