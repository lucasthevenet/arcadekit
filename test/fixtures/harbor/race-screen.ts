import { Effect } from "effect"
import { Node, type Player, Session } from "arcadekit"
import { App } from "./contracts.ts"
import { Hud } from "./hud.ts"
import { Pause } from "./pause.ts"
import { RaceGame, RaceOver } from "./race.ts"

/** The page while a race is on: the match, a HUD per seat and the pause menu. */
export class RaceScreen extends Node.Service<RaceScreen>()("RaceScreen", {
  make: Effect.fnUntraced(function*({ players }: { readonly players: readonly Player.Id[] }) {
    const match = yield* Session.add("Match", Session.local(RaceGame, { props: { laps: 3 }, seats: players.length, seed: 7 }))
    const huds = yield* Effect.forEach(players, player => Hud.add(`Hud ${player}`, { match, player }))
    yield* Pause.add("Pause")
    yield* Node.connect(match.heard(RaceOver), Effect.fnUntraced(function*({ winner }) {
      yield* (yield* App).toTitle(winner)
    }))
    return { match, huds }
  })
}) {}
