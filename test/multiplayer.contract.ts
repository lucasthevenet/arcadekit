import { WindRelay } from "../examples/relay/relay.ts"
import { Effect, Schema, type Scope } from "effect"
import { Session, Input, type Scene } from "arcadekit"
import { Multiplayer } from "arcadekit/multiplayer"
import { Replay } from "arcadekit/replay"
import { Ranked, type Scores, type Unavailable } from "../examples/race/ranked.ts"
import { Boost } from "../examples/race/race.ts"
import { Race, Dash, type Tired } from "../examples/multiplayer/multiplayer.ts"

const net = Multiplayer.bind(Multiplayer.define(Ranked, {
  maxPlayers: 2,
  input: { turbo: Input.button(), axis: Input.axis() },
  predict: ({ previous }) => ({ axis: previous.axis }),
  controls: ({ seats }) => {
    // @ts-expect-error seat inputs are ordered by the bound roster
    seats.red
    // @ts-expect-error samples cannot be changed by the game
    seats[1]!.turbo = true
    return {}
  }
}), ["blue", "gold"])
const open = Multiplayer.host(net, { runId: "r1" }, { match: "match" })
const join = Multiplayer.client(net, "blue", "snapshot")
declare const host: Effect.Success<typeof open>
declare const client: Effect.Success<typeof join>
const openRace = Multiplayer.client(Race, "mint", "snapshot")
declare const racer: Effect.Success<typeof openRace>
const submitted = racer.player.send(new Dash(), { within: 4 })
declare const ticket: Effect.Success<typeof submitted>
type Check<T extends true> = T
type Equal<X, Y> = [X, Y] extends [Y, X] ? true : false
type Receipt = Effect.Success<typeof ticket.awaitConfirmed>
export type Checks = [
  Check<Equal<Effect.Services<typeof open>, Scores | Scope.Scope>>,
  Check<Equal<Effect.Services<typeof join>, Scope.Scope>>,
  Check<Equal<Effect.Error<Effect.Success<typeof open>["awaitExit"]>, Unavailable | Session.TickFailed>>,
  Check<Equal<Effect.Error<Effect.Success<typeof join>["awaitExit"]>, Session.TickFailed>>,
  Check<Equal<Receipt, Scene.Receipt<typeof Dash>>>,
  Check<Equal<Extract<Receipt, { _tag: "Rejected" }>["reason"], Tired>>,
  Check<Equal<Effect.Error<typeof ticket.awaitConfirmed>, Session.Closed | Multiplayer.Expired>>
]
client.step({ axis: 1 })
// @ts-expect-error trusted actions are not player requests
client.player.send(new Boost())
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
client.player.send({ _tag: "Unregistered" })
// @ts-expect-error commands do not ride the control sample
client.step({ commands: [{ amount: 3 }] })
// @ts-expect-error player buttons are boolean
client.step({ turbo: 1 })
// @ts-expect-error a command needs the action it stands for
Multiplayer.define(Ranked, { maxPlayers: 1, input: {}, command: Schema.Literal("boost") })
// @ts-expect-error an intent needs a command schema
Multiplayer.define(Ranked, { maxPlayers: 1, input: {}, intent: () => new Boost() })
// @ts-expect-error scene props are retained
Multiplayer.host(net, {}, { match: "id" })
// @ts-expect-error authority policy services must be provided
Effect.runPromise(Effect.scoped(open))

// @ts-expect-error replicate a single scene, such as the arena owned by the local parent
Multiplayer.define(WindRelay, { maxPlayers: 2, input: {} })
