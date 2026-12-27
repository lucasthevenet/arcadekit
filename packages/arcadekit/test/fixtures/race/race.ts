/** A short race: one metre a tick, a hundred to go, and two boosts to save time with. */
import { Effect, Schema } from "effect"
import { Input, Message, Node, Player } from "arcadekit"

export const Pad = Input.actions("Race", { Boost: Input.button() })
export const PadKeys = Input.bind(Pad, { Boost: [Input.key("Space")] })

export class Boosted extends Message.make("Boosted", {
  readyAt: Schema.Int
}) {}

export class CoolingDown extends Message.make("CoolingDown", {
  remaining: Schema.Int
}) {}
export class Empty extends Message.make("Empty") {}
export class RaceOver extends Message.make("RaceOver") {}

export class Finished extends Message.make("Finished", {
  runId: Schema.String,
  ticks: Schema.Int
}) {}

const line = 100, cooldown = 30

export class Race extends Node.Service<Race>()("Race", {
  make: Effect.fnUntraced(function*({ runId }: { readonly runId: string }) {
    const race = yield* Node.state({ ticks: 0, distance: 0, charges: 2, readyAt: 0, finished: false })

    yield* Node.connect(Player.anyone.pressed(Pad.Boost), Effect.fnUntraced(function*() {
      const { ticks, distance, charges, finished, readyAt } = yield* race.get
      // Input is heard before the race moves on, so this is the tick that is about to run.
      const tick = ticks + 1
      if (finished) return yield* Node.announce(new RaceOver())
      // Several players may press in one tick, and that is one boost.
      if (readyAt === tick + cooldown) return
      if (charges === 0) return yield* Node.announce(new Empty())
      if (tick < readyAt) return yield* Node.announce(new CoolingDown({ remaining: readyAt - tick }))
      yield* race.update(now => ({ ...now, charges: charges - 1, readyAt: tick + cooldown, distance: distance + 12 }))
      yield* Node.announce(new Boosted({ readyAt: tick + cooldown }))
    }))

    yield* Node.process(Effect.gen(function*() {
      const now = yield* race.get
      if (now.finished) return
      const ticks = now.ticks + 1, distance = Math.min(line, now.distance + 1), finished = distance === line
      yield* race.set({ ...now, ticks, distance, finished })
      if (finished) yield* Node.announce(new Finished({ runId, ticks }))
    }))
    return { now: race.get }
  })
}) {}

export const RaceGame = Node.simulation(Race, { input: [Pad], emits: [Boosted, CoolingDown, Empty, RaceOver, Finished] })
