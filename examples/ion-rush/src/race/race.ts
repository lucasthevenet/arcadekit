import { Node, Player } from "arcadekit"
import { Effect } from "effect"
import { Pilot as Controls } from "./controls.ts"
import { Boosted, Countdown, Finished, Impact, Race } from "./craft.ts"
import { Pilot } from "./pilot.ts"
import { grid, Rival } from "./rival.ts"

// One pilot against five rivals. The rivals move first, so they react to where
// the pilot was, and the finish line sees everybody where they are now.
export const RaceScene = Node.implement(Race, {
  make: Effect.fnUntraced(function* () {
    const clock = yield* Node.state(-180)
    const rivals = yield* Effect.forEach(grid, (_, slot) => Rival.add(`Rival ${slot + 1}`, { slot }))
    const pilot = yield* Pilot.add("Pilot", { player: Player.Id.make("0") })

    yield* Node.process(
      Effect.gen(function* () {
        if ((yield* pilot.flight).finished) return
        const ticks = (yield* clock.get) + 1
        yield* clock.set(ticks)
        if (ticks <= 0 && ticks % 60 === 0) yield* Node.announce(new Countdown({ seconds: -ticks / 60 }))
      })
    )
    const crafts = Effect.forEach(rivals, rival => rival.craft)
    return {
      clock: clock.get,
      pilot: pilot.flight,
      rivals: crafts,
      place: Effect.gen(function* () {
        const { distance } = yield* pilot.flight
        return 1 + (yield* crafts).filter(rival => rival.distance > distance).length
      })
    }
  })
})

export const RaceGame = Node.simulation(RaceScene, {
  input: [Controls],
  emits: [Countdown, Boosted, Impact, Finished]
})
