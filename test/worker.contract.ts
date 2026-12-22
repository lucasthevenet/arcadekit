import type { Effect } from "effect"
import { Session } from "arcadekit"
import { SessionHost } from "arcadekit/server"
import type { Transport } from "arcadekit/transport"
import { CurrentLogic, Dive, room, signature, Turn } from "../examples/worker/worker.ts"

declare const link: Transport.Connection
const joining = SessionHost.join(CurrentLogic, link, { match: room, signature, player: "0", dt: 1 / 30 })
declare const client: Effect.Success<typeof joining>
client.session.send("0", "LittleCurrent", new Turn())
client.session.send("0", "LittleCurrent", new Dive({ by: 1 }))
Session.online(CurrentLogic, { room, seats: 1 })
// @ts-expect-error A spectator plays no member, and `player` says which one this peer is
SessionHost.join(CurrentLogic, link, { match: room, signature, dt: 1 / 30 })
