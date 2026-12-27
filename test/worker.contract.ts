import type { Effect } from "effect"
import type { Transport } from "arcadekit/transport"
import { Pad, room, ShoalGame } from "./fixtures/worker/worker.ts"
import { joinHost, many } from "./hosting.ts"

declare const link: Transport.Connection
const joining = joinHost(ShoalGame, link, { match: room, dt: 1 / 30 })
declare const client: Effect.Success<typeof joining>
client.session.press("0", Pad.Turn)
client.session.press("0", Pad.Steer({ by: 1 }))
many(ShoalGame, { room, seats: 1 })
// Without a `player` the host says on the link whom this peer plays.
joinHost(ShoalGame, link, { match: room, dt: 1 / 30 })
