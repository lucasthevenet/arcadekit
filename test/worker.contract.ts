import type { Effect } from "effect"
import { Session } from "arcadekit"
import { SessionHost } from "arcadekit/server"
import type { Transport } from "arcadekit/transport"
import { Pad, room, ShoalGame, signature } from "./fixtures/worker/worker.ts"

declare const link: Transport.Connection
const joining = SessionHost.join(ShoalGame, link, { match: room, signature, player: "0", dt: 1 / 30 })
declare const client: Effect.Success<typeof joining>
client.session.press("0", Pad.Turn)
client.session.press("0", Pad.Steer({ by: 1 }))
Session.online(ShoalGame, { room, seats: 1 })
// Without a `player` the host says on the link whom this peer plays.
SessionHost.join(ShoalGame, link, { match: room, signature, dt: 1 / 30 })
