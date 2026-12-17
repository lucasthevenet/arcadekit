import { Effect, Schema, type Scope } from "effect"
import { Game, Input, type Scene } from "arcadekit"
import { Multiplayer } from "arcadekit/multiplayer"
import { Replay } from "arcadekit/replay"
import { Ranked, type Scores, type Unavailable } from "../examples/ranked.ts"
import { Boost, type CoolingDown, type Empty, type RaceOver } from "../examples/race.ts"

const net = Multiplayer.define(Ranked, {
  players: ["blue", "gold"],
  input: { turbo: Input.button(), axis: Input.axis() },
  command: Schema.Struct({ amount: Schema.NumberFromString }),
  predict: ({ previous }) => ({ axis: previous.axis }),
  controls: ({ players }) => {
    // @ts-expect-error only registered players have input
    players.red
    // @ts-expect-error samples cannot be changed by the game
    players.blue.turbo = true
    return {}
  },
  intent: ({ player, command }) => {
    // @ts-expect-error commands arrive decoded
    command.amount.length
    // @ts-expect-error only registered players send commands
    player === "red"
    return new Boost()
  }
})
const open = Multiplayer.host(net, { runId: "r1" }, { match: "match" })
const join = Multiplayer.client(net, "blue", "snapshot")
declare const host: Effect.Success<typeof open>
declare const client: Effect.Success<typeof join>
declare const ticket: Effect.Success<ReturnType<typeof client.send>>
type Check<T extends true> = T
type Equal<X, Y> = [X, Y] extends [Y, X] ? true : false
type Receipt = Effect.Success<typeof ticket.awaitConfirmed>
export type Checks = [
  Check<Equal<Effect.Services<typeof open>, Scores | Scope.Scope>>,
  Check<Equal<Effect.Services<typeof join>, Scope.Scope>>,
  Check<Equal<Effect.Error<Effect.Success<typeof open>["awaitExit"]>, Unavailable | Game.TickFailed>>,
  Check<Equal<Effect.Error<Effect.Success<typeof join>["awaitExit"]>, Game.TickFailed>>,
  Check<Equal<Receipt, Scene.Receipt<typeof Boost>>>,
  Check<Equal<Extract<Receipt, { _tag: "Rejected" }>["reason"], CoolingDown | Empty | RaceOver>>,
  Check<Equal<Effect.Error<typeof ticket.awaitConfirmed>, Game.Closed | Multiplayer.Expired>>
]
client.step({ axis: 1 })
client.send({ amount: 3 }, { within: 4 })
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
client.send({ amount: "4" })
// @ts-expect-error commands do not ride the control sample
client.step({ commands: [{ amount: 3 }] })
// @ts-expect-error player buttons are boolean
client.step({ turbo: 1 })
// @ts-expect-error a command needs the action it stands for
Multiplayer.define(Ranked, { players: ["blue"], input: {}, command: Schema.Literal("boost") })
// @ts-expect-error an intent needs a command schema
Multiplayer.define(Ranked, { players: ["blue"], input: {}, intent: () => new Boost() })
// @ts-expect-error scene props are retained
Multiplayer.host(net, {}, { match: "id" })
// @ts-expect-error authority policy services must be provided
Effect.runPromise(Effect.scoped(open))
