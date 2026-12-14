import { Effect, Schema, type Scope } from "effect"
import { Game, Input } from "arcadekit"
import { Multiplayer } from "arcadekit/multiplayer"
import { Replay } from "arcadekit/replay"
import { Ranked, type Scores, type Unavailable } from "../examples/ranked.ts"
import { Boost } from "../examples/race.ts"

const net = Multiplayer.define(Ranked, {
  players: ["blue", "gold"],
  input: { turbo: Input.button(), axis: Input.axis() },
  command: Schema.Struct({ amount: Schema.NumberFromString }),
  predict: ({ previous }) => ({ axis: previous.axis }),
  batch: ({ players }) => {
    const amount: number | undefined = players.gold.commands[0]?.amount
    // @ts-expect-error only registered players have input
    players.red
    // @ts-expect-error samples cannot be changed by the game
    players.blue.input.turbo = true
    return { actions: amount && players.blue.input.turbo ? [new Boost()] : [] }
  }
})
const open = Multiplayer.host(net, { runId: "r1" }, { match: "match" })
const join = Multiplayer.client(net, "blue", "snapshot")
type Check<T extends true> = T
type Equal<X, Y> = [X, Y] extends [Y, X] ? true : false
export type Checks = [
  Check<Equal<Effect.Services<typeof open>, Scores | Scope.Scope>>,
  Check<Equal<Effect.Services<typeof join>, Scope.Scope>>,
  Check<Equal<Effect.Error<Effect.Success<typeof open>["awaitExit"]>, Unavailable | Game.TickFailed>>,
  Check<Equal<Effect.Error<Effect.Success<typeof join>["awaitExit"]>, Game.TickFailed>>
]
declare const host: Effect.Success<typeof open>
declare const client: Effect.Success<typeof join>
client.step({ input: { axis: 1 }, commands: [{ amount: 3 }] })
client.read(s => s.predicted.model.distance - s.confirmed.model.distance)
Replay.record(host)
Replay.record(client)
// @ts-expect-error the protocol has a closed roster
Multiplayer.client(net, "red", "snapshot")
// @ts-expect-error join does not grant authority
client.confirm()
// @ts-expect-error only players in the roster may submit packets
host.receive("red", "packet")
// @ts-expect-error commands use decoded types
client.step({ commands: [{ amount: "4" }] })
// @ts-expect-error player buttons are boolean
client.step({ input: { turbo: 1 } })
// @ts-expect-error scene props are retained
Multiplayer.host(net, {}, { match: "id" })
// @ts-expect-error authority policy services must be provided
Effect.runPromise(Effect.scoped(open))
