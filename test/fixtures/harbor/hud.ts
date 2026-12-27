import { Effect, Option } from "effect"
import { Input, Node, Player, type Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { LapCompleted } from "./boat.ts"
import { Sail } from "./controls.ts"
import type { RaceGame } from "./race.ts"

/** One for each person at this machine. It watches the boat of the player that they play. */
export class Hud extends Node.Service<Hud>()("Hud", {
  make: Effect.fnUntraced(function*({ match }: { readonly match: Session.MatchOf<typeof RaceGame> }) {
    const { id: player } = yield* Player.Me
    const banner = yield* Node.state<number | null>(null)
    const laps = yield* Node.state(0)
    const hide = yield* Node.timer("1.5 seconds", banner.set(null))
    // A lap arrives once, when it is confirmed, so a counter is the plainest check that nothing is replayed twice.
    yield* Node.connect(match.heard(LapCompleted), Effect.fnUntraced(function*(done) {
      if (done.player !== player) return
      yield* banner.set(done.lap)
      yield* laps.update(n => n + 1)
      yield* hide.start()
    }))
    const sailing = match.predicted(race => Effect.gen(function*() {
      const boat = (yield* race.fleet).find(boat => boat.player === player)
      if (!boat || (yield* race.phase) === "Start") return null
      return { speed: boat.speed, lap: Math.min(race.lapOf(boat.rounded) + 1, race.laps), laps: race.laps }
    }))
    return { player, banner: banner.get, laps: laps.get, sailing: Effect.map(sailing, Option.getOrNull), push: Input.press(Sail.Boost) }
  })
}) {}

export const HudView = Browser.node(Hud, Effect.fnUntraced(function*(h, hud) {
  const sailing = yield* hud.sailing, banner = yield* hud.banner
  const aside = h.aside.key(hud.player).attrs({ class: "hud", "data-seat": hud.player })
  if (!sailing) return aside.children("Get ready")
  return aside.children(
    h.p.attrs({ class: "speed" }).children(`${sailing.speed.toFixed(1)} kn`),
    h.p.attrs({ class: "lap" }).children(`Lap ${sailing.lap}/${sailing.laps}`),
    h.button.attrs({ class: "boost" }).on("click", hud.push).children("Boost"),
    banner !== null && h.strong(`Lap ${banner}!`)
  )
}))
