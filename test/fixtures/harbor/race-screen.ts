import { Effect } from "effect"
import { Node, Seat, Session } from "arcadekit"
import { App } from "./contracts.ts"
import { Hud } from "./hud.ts"
import { Pause } from "./pause.ts"
import { RaceGame, RaceOver } from "./race.ts"

/** The page while a race is on: the match, a HUD per seat and the pause menu. */
export class RaceScreen extends Node.Service<RaceScreen>()("RaceScreen", {
  make: Effect.fnUntraced(function*({ players }: { readonly players: number }) {
    const match = yield* Session.add("Match", RaceGame, {
      props: { laps: 3 }, at: Session.here({ seed: 7 }), playing: Effect.map(Seat.all, seats => seats.slice(0, players))
    })
    const huds = yield* Seat.each("Huds", Hud, { in: match, props: () => ({ match }) })
    yield* Pause.add("Pause")
    yield* Node.connect(match.heard(RaceOver), Effect.fnUntraced(function*({ winner }) {
      yield* (yield* App).toTitle(winner)
    }))
    return { match, huds: huds.all }
  })
}) {}
