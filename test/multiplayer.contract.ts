import { WindRelay } from "../examples/relay/relay.ts"
import { Effect, Schema, type Scope } from "effect"
import { Session, Input, Scene } from "arcadekit"
import { Multiplayer } from "arcadekit/multiplayer"
import { Replay } from "arcadekit/replay"
import { Ranked, type Scores, type Unavailable } from "../examples/race/ranked.ts"
import { Boost } from "../examples/race/race.ts"
import { Race, Dash } from "../examples/multiplayer/multiplayer.ts"

const net = Multiplayer.bind(Multiplayer.define(Ranked, {
  maxPlayers: 2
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
  Check<Equal<keyof Receipt, "tick" | "message" | "player">>,
  Check<Equal<Effect.Error<typeof ticket.awaitConfirmed>, Session.Closed | Multiplayer.Expired>>
]
client.step({})
// @ts-expect-error the player layout is declared on the scene
Multiplayer.define(Ranked, { maxPlayers: 2, input: Input.layout({ axis: Input.axis() }) })
// @ts-expect-error no manual packing of per-player controls
Multiplayer.define(Ranked, { maxPlayers: 2, controls: () => ({}) })
// @ts-expect-error trusted messages are not player requests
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
// @ts-expect-error a command needs the message it stands for
Multiplayer.define(Ranked, { maxPlayers: 1, command: Schema.Literal("boost") })
// @ts-expect-error an intent needs a command schema
Multiplayer.define(Ranked, { maxPlayers: 1, intent: () => new Boost() })
// @ts-expect-error scene props are retained
Multiplayer.host(net, {}, { match: "id" })
// @ts-expect-error authority policy services must be provided
Effect.runPromise(Effect.scoped(open))

// A scene with conditional children is a valid rollback root.
Multiplayer.rollback(WindRelay, { maxPlayers: 2 })

const Prepared = Scene.define({ name: "Prepared", prepared: Schema.Int }).logic({})
const asyncChild = Prepared.pipe(Scene.withPreparation(Scene.prepare(Prepared, Effect.succeed(7))))
const asyncParent = Scene.define({
  name: "AsyncParent", children: () => ({ counter: Scene.child(asyncChild, {}) })
}).logic({})
Session.open(asyncParent, {})
// @ts-expect-error rollback cannot await a loader when a child enters during prediction
Multiplayer.rollback(asyncParent, { maxPlayers: 2 })
