import { Effect } from "effect"
import { Node } from "arcadekit"
import { Ability } from "arcadekit/abilities"
import { Timeline } from "arcadekit/timeline"
import { measure } from "./measure.ts"

const { call, repeat, sequence, wait } = Timeline
const actors = 512
// Casts are staggered, so every tick has new ones, some that play and some that cool down.
class Gardener extends Node.Service<Gardener>()("Gardener", {
  make: Effect.fnUntraced(function*({ index }: { readonly index: number }) {
    const grown = yield* Node.state(0)
    const spells = yield* Ability.make<{ Sunbeam: number }>()("Spells", {
      pools: { light: { max: 6 } }, groups: { weather: "200 millis" }
    }, () => ({
      Sunbeam: {
        cost: { light: 2 }, cooldown: "400 millis", charges: { max: 2, every: "500 millis" }, group: "weather",
        cast: by => sequence(wait("100 millis"), repeat(3, sequence(call(grown.update(n => n + by)), wait("50 millis"))))
      }
    }))
    yield* Node.process(Effect.gen(function*() {
      const phase = ((yield* Node.tick) + index) % 30
      if (phase === 0) yield* Effect.orDie(spells.cast("Sunbeam", index))
      if (phase === 20) yield* spells.pools.light.add(2)
    }))
  })
}) {}
class Garden extends Node.Service<Garden>()("Garden", {
  make: Effect.gen(function*() {
    const gardeners = yield* Node.group("Gardeners", Gardener)
    for (let index = 0; index < actors; index++) yield* gardeners.spawn({ index })
  })
}) {}

await measure(Node.simulation(Garden), { warm: 60, ticks: 300 }, { actors })
