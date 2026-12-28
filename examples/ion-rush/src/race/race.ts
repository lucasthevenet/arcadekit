import { Node } from "arcadekit"
import { Effect } from "effect"
import { type Contact, impactTicks, resolveContacts } from "./contacts.ts"
import { Pilot as Controls } from "./controls.ts"
import { Boosted, Countdown, Finished, Impact, Race } from "./craft.ts"
import { Pilot } from "./pilot.ts"
import { grid, Rival } from "./rival.ts"

// Each craft owns its motion. The race coordinates one common tick so every
// driver sees the same starting positions before any impulses are applied.
export const RaceScene = Node.implement(Race, {
  make: Effect.gen(function* () {
    const clock = yield* Node.state(-180)
    const contacts = yield* Node.state<readonly Contact[]>([])
    const rivals = yield* Effect.forEach(grid, (_, slot) => Rival.add(`Rival ${slot + 1}`, { slot }))
    const pilot = yield* Pilot.add("Pilot")

    const crafts = Effect.forEach(rivals, rival => rival.craft)
    const place = Effect.gen(function* () {
      const { distance } = yield* pilot.flight
      return 1 + (yield* crafts).filter(rival => rival.distance > distance).length
    })

    yield* Node.process(
      Effect.gen(function* () {
        const before = yield* pilot.flight
        if (before.finished) return
        const ticks = (yield* clock.get) + 1
        yield* clock.set(ticks)
        if (ticks <= 0) {
          if (ticks % 60 === 0) yield* Node.announce(new Countdown({ seconds: -ticks / 60 }))
          return
        }

        const dt = yield* Node.delta
        const field = yield* crafts
        const traffic = [before, ...field]
        const motion = yield* pilot.steer(before, dt)
        const others = rivals.map(rival => rival.drive(field[rival.slot]!, traffic, dt))
        const active = resolveContacts(traffic, [motion, ...others], yield* contacts.get, dt)
        yield* contacts.set(active)
        for (const rival of rivals) yield* rival.commit(others[rival.slot]!)
        const next = yield* pilot.commit(before, motion, ticks)

        if (next.finished) return yield* Node.announce(new Finished({ ticks, place: yield* place }))
        const bump = active.some(c => c.a === 0 && c.ticks === impactTicks)
        if (next.hit === impactTicks || bump) yield* Node.announce(new Impact())
        if (next.boost > before.boost) yield* Node.announce(new Boosted())
      })
    )
    return { clock: clock.get, pilot: pilot.flight, rivals: crafts, contacts: contacts.get, place }
  })
})

export const RaceGame = Node.simulation(RaceScene, {
  input: [Controls],
  emits: [Countdown, Boosted, Impact, Finished],
  players: 1
})
