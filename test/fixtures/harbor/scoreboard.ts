import { Effect } from "effect"
import { Node, type Player } from "arcadekit"

/** The laps each player has done. */
export class Scoreboard extends Node.Service<Scoreboard>()("Scoreboard", {
  make: Effect.fnUntraced(function*() {
    const laps = yield* Node.state<Readonly<Record<string, number>>>({})
    return {
      laps: laps.get,
      done: (player: Player.Id, lap: number) => laps.update(all => ({ ...all, [player]: lap }))
    }
  })
}) {}
