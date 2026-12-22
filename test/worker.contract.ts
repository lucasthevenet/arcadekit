import type { Effect } from "effect"
import { Schema } from "effect"
import { Input, Message, Scene, Session, Tick } from "arcadekit"
import { SessionHost } from "arcadekit/server"
import type { Transport } from "arcadekit/transport"
import { WorkerHost } from "arcadekit/worker"
import { CurrentLogic, Dive, room, signature, Turn } from "../examples/worker/worker.ts"
import { Boost } from "../examples/race/race.ts"

declare const link: Transport.Connection
const joining = SessionHost.join(CurrentLogic, link, { match: room, signature, player: "0", dt: 1 / 30 })
declare const client: Effect.Success<typeof joining>
client.session.send("0", "LittleCurrent", new Turn())
client.session.send("0", "LittleCurrent", new Dive({ by: 1 }))
Session.online(CurrentLogic, { room, seats: 1 })
// @ts-expect-error A spectator plays no member, and `player` says which one this peer is
SessionHost.join(CurrentLogic, link, { match: room, signature, dt: 1 / 30 })

// `WorkerHost` still serves scenes of the old runtime, which phase 6 deletes.
class Dip extends Message.make("Dip") {}
const Drift = Scene.define({
  name: "Drift", clock: Tick.fixed(30), input: Input.layout({ dive: Input.axis() }), messages: [Dip],
  model: Schema.Struct({ depth: Schema.Int })
}).logic({ init: () => ({ depth: 0 }), update: { Dip: $ => $.evolve({ depth: n => n + 1 }) } })
declare const worker: Worker
declare const handle: WorkerHost.Handle<typeof Drift.spec>
WorkerHost.open(Drift, worker, { props: {} })
handle.step({ input: { dive: 1 }, messages: [new Dip()] })
// @ts-expect-error wrong message protocol
handle.step({ messages: [new Boost()] })
// @ts-expect-error axes require numeric input
handle.step({ input: { dive: false } })
// @ts-expect-error projection must transfer an ArrayBuffer
WorkerHost.serve(Drift, worker, { project: () => [42] })
